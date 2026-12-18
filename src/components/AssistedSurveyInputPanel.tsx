import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  MapPin,
  RefreshCw,
  Send,
  Store,
  UserCheck,
  X,
} from 'lucide-react';
import {
  DEFAULT_FROZEN_FOOD_QUESTIONS,
  EventActivityRecord,
  EventQuestionnaireConfig,
  EventSurveyResponse,
  getSurveySourceLabel,
  SURVEY_RESPONDENT_CATEGORIES,
  User,
} from '../types';
import { apiFetch } from '../utils/api';
import { shouldTreatAsOfflineError } from '../utils/apiError';

interface AssistedSessionOption {
  id: number;
  sessionCode: string;
  title: string;
  location: string;
  dateKey: string;
  areaName?: string;
}

interface AssistedContextResponse {
  questionnaire: EventQuestionnaireConfig;
  recentResponses: EventSurveyResponse[];
  todayCount: number;
  totalMyCount: number;
  activeSessions: AssistedSessionOption[];
}

interface AssistedSurveyInputPanelProps {
  currentUser: User;
  mode: 'event_team' | 'spg';
  activities?: EventActivityRecord[];
  initialSessionCode?: string;
  defaultLocationContext?: string;
  questionnaireOverride?: EventQuestionnaireConfig;
  isOnline?: boolean;
  enqueueOffline?: (action: any) => Promise<any> | any;
  onSubmitted?: () => void;
  onFeedback?: (msg: { type: 'ok' | 'err'; text: string }) => void;
  showMyRecentList?: boolean;
  onClose?: () => void;
}

export const AssistedSurveyInputPanel: React.FC<AssistedSurveyInputPanelProps> = ({
  currentUser,
  mode,
  activities = [],
  initialSessionCode,
  defaultLocationContext = '',
  questionnaireOverride,
  isOnline = true,
  enqueueOffline,
  onSubmitted,
  onFeedback,
  showMyRecentList = false,
  onClose,
}) => {
  const [loadingContext, setLoadingContext] = useState(false);
  const [questionnaire, setQuestionnaire] = useState<EventQuestionnaireConfig>(() =>
    questionnaireOverride?.questions?.length
      ? questionnaireOverride
      : {
          title: 'Kuesioner Pengunjung Frozen Food',
          subtitle: 'CV. Pangan Berkah Sentosa — Input kuesioner mewakili responden.',
          questions: [...DEFAULT_FROZEN_FOOD_QUESTIONS],
          updatedAt: new Date().toISOString(),
        }
  );
  const [fetchedSessions, setFetchedSessions] = useState<AssistedSessionOption[]>([]);
  const [recentResponses, setRecentResponses] = useState<EventSurveyResponse[]>([]);
  const [todayCount, setTodayCount] = useState(0);
  const [totalMyCount, setTotalMyCount] = useState(0);

  // Context & Respondent fields
  const [sessionCode, setSessionCode] = useState<string>(
    initialSessionCode || (mode === 'spg' ? 'SPG-STORE' : 'GENERAL')
  );
  const [locationContext, setLocationContext] = useState<string>(defaultLocationContext || '');
  const [respondentName, setRespondentName] = useState<string>('');
  const [respondentPhone, setRespondentPhone] = useState<string>('');
  const [respondentCategory, setRespondentCategory] = useState<string>('');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [lastSavedBanner, setLastSavedBanner] = useState<string | null>(null);
  const [missingQuestionId, setMissingQuestionId] = useState<string | null>(null);

  // Sync external override (e.g., after Event Team edits the 10 questions)
  useEffect(() => {
    if (questionnaireOverride?.questions?.length) {
      setQuestionnaire(questionnaireOverride);
    }
  }, [questionnaireOverride]);

  // Sync initialSessionCode when changed from QR panel
  useEffect(() => {
    if (mode === 'event_team' && initialSessionCode) {
      setSessionCode(initialSessionCode);
    }
  }, [initialSessionCode, mode]);

  // Pre-fill default store/location context if empty
  useEffect(() => {
    if (defaultLocationContext && !locationContext) {
      setLocationContext(defaultLocationContext);
    }
  }, [defaultLocationContext, locationContext]);

  const loadContext = useCallback(async () => {
    setLoadingContext(true);
    try {
      const res = await apiFetch<AssistedContextResponse>('/api/event/survey/assisted-context');
      if (res) {
        if (res.questionnaire?.questions?.length) {
          setQuestionnaire(res.questionnaire);
        }
        if (Array.isArray(res.recentResponses)) {
          setRecentResponses(res.recentResponses);
        }
        if (typeof res.todayCount === 'number') setTodayCount(res.todayCount);
        if (typeof res.totalMyCount === 'number') setTotalMyCount(res.totalMyCount);
        if (Array.isArray(res.activeSessions)) setFetchedSessions(res.activeSessions);
      }
    } catch (err: any) {
      console.warn('Gagal memuat konteks kuesioner mewakili responden:', err);
    } finally {
      setLoadingContext(false);
    }
  }, []);

  useEffect(() => {
    loadContext();
  }, [loadContext]);

  const sessionOptions = useMemo<AssistedSessionOption[]>(() => {
    if (activities.length > 0) {
      return activities.map((a) => ({
        id: a.id,
        sessionCode: a.sessionCode,
        title: a.title,
        location: a.location,
        dateKey: a.dateKey,
        areaName: a.areaName,
      }));
    }
    return fetchedSessions;
  }, [activities, fetchedSessions]);

  // When Event Team selects a specific session, auto-fill location if empty
  const handleSelectSession = (nextCode: string) => {
    setSessionCode(nextCode);
    const matched = sessionOptions.find((s) => s.sessionCode === nextCode);
    if (matched?.location) {
      setLocationContext(matched.location);
    }
  };

  const activeQuestions = useMemo(
    () => (questionnaire.questions || []).filter((q) => q.isActive),
    [questionnaire.questions]
  );

  const requiredQuestions = useMemo(
    () => activeQuestions.filter((q) => q.required),
    [activeQuestions]
  );

  const answeredRequiredCount = useMemo(
    () => requiredQuestions.filter((q) => Boolean((answers[q.id] || '').trim())).length,
    [requiredQuestions, answers]
  );

  const handleSetAnswer = (qId: string, value: string) => {
    setAnswers((prev) => ({ ...prev, [qId]: value }));
    if (missingQuestionId === qId) setMissingQuestionId(null);
  };

  const handleResetAnswersOnly = () => {
    setRespondentName('');
    setRespondentPhone('');
    setRespondentCategory('');
    setAnswers({});
    setMissingQuestionId(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMissingQuestionId(null);

    for (const q of activeQuestions) {
      const val = (answers[q.id] || '').trim();
      if (q.required && !val) {
        setMissingQuestionId(q.id);
        onFeedback?.({
          type: 'err',
          text: `Pertanyaan #${q.order} wajib diisi sebelum menyimpan jawaban responden.`,
        });
        const el = document.getElementById(`assisted-q-${q.id}`);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
    }

    setSubmitting(true);
    const payload = {
      submissionSource: mode,
      sessionCode: mode === 'spg' ? 'SPG-STORE' : sessionCode || 'GENERAL',
      locationContext: locationContext.trim(),
      respondentName: respondentName.trim() || 'Pengunjung',
      respondentPhone: respondentPhone.trim(),
      respondentCategory: respondentCategory.trim(),
      answers,
    };

    try {
      if (!isOnline && enqueueOffline) {
        await enqueueOffline({
          kind: 'event_survey_assisted',
          payload,
          label: `Kuesioner (${getSurveySourceLabel(mode)}) — ${payload.respondentName}`,
        });
        setLastSavedBanner(
          `Jawaban atas nama "${payload.respondentName}" masuk antrean offline dan akan otomatis terkirim saat online.`
        );
        onFeedback?.({
          type: 'ok',
          text: 'Kuesioner disimpan ke antrean offline. Siap input responden berikutnya.',
        });
        handleResetAnswersOnly();
        return;
      }

      await apiFetch('/api/event/survey/assisted', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      setLastSavedBanner(
        `Berhasil menyimpan jawaban responden "${payload.respondentName}" (${getSurveySourceLabel(mode)}). Form sudah direset untuk responden berikutnya.`
      );
      onFeedback?.({
        type: 'ok',
        text: `Kuesioner "${payload.respondentName}" tersimpan (${getSurveySourceLabel(mode)}).`,
      });
      handleResetAnswersOnly();
      await loadContext();
      onSubmitted?.();
    } catch (err: any) {
      if (shouldTreatAsOfflineError(err) && enqueueOffline) {
        await enqueueOffline({
          kind: 'event_survey_assisted',
          payload,
          label: `Kuesioner (${getSurveySourceLabel(mode)}) — ${payload.respondentName}`,
        });
        setLastSavedBanner(
          `Koneksi bermasalah. Jawaban atas nama "${payload.respondentName}" masuk antrean offline.`
        );
        onFeedback?.({
          type: 'ok',
          text: 'Koneksi bermasalah. Kuesioner disimpan ke antrean offline.',
        });
        handleResetAnswersOnly();
      } else {
        console.error('[AssistedSurveyInputPanel] Gagal menyimpan kuesioner:', {
          status: err?.status,
          code: err?.code,
          message: err?.message,
          details: err?.details,
        });
        const prefix = err?.status ? `Gagal (${err.status}): ` : '';
        onFeedback?.({
          type: 'err',
          text: `${prefix}${err?.message || 'Gagal menyimpan jawaban kuesioner.'}`,
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const isSpgMode = mode === 'spg';
  const sourceBadgeText = isSpgMode
    ? 'Diinput SPG · Mewakili Responden'
    : 'Diinput Tim Event · Mewakili Responden';

  return (
    <div className="space-y-4">
      <form
        onSubmit={handleSubmit}
        className="rounded-2xl border border-orange-200 dark:border-orange-900/60 bg-white dark:bg-[#111827] p-4 sm:p-5 shadow-xs space-y-4"
      >
        {/* Header & Source Identity */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-0.5 text-[11px] font-extrabold ${
                  isSpgMode
                    ? 'bg-blue-100 text-blue-900 dark:bg-blue-950/70 dark:text-blue-200 border border-blue-200 dark:border-blue-800'
                    : 'bg-orange-100 text-orange-900 dark:bg-orange-950/70 dark:text-orange-200 border border-orange-200 dark:border-orange-800'
                }`}
              >
                <UserCheck className="h-3.5 w-3.5" />
                <span>{sourceBadgeText}</span>
              </span>
              <span className="rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 px-2 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                Hari ini: {todayCount} · Total Anda: {totalMyCount}
              </span>
            </div>
            <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <ClipboardCheck className="h-4 w-4 text-orange-600 shrink-0" />
              <span>{questionnaire.title || 'Kuesioner Pengunjung Frozen Food'}</span>
            </h3>
            <p className="text-[11px] text-slate-600 dark:text-slate-400">
              {isSpgMode
                ? 'Isi langsung 10 pertanyaan Frozen Food aktif untuk mewakili pengunjung/pembeli di toko atau area yang tidak memiliki Tim Event.'
                : 'Mode pengisian langsung oleh Tim Event saat pengunjung tidak membawa HP atau berkenan diwawancarai langsung.'}
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={loadContext}
              disabled={loadingContext}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
              title="Muat ulang daftar pertanyaan aktif terbaru"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingContext ? 'animate-spin' : ''}`} />
              <span>Sinkron Soal</span>
            </button>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100"
              >
                <X className="h-3.5 w-3.5" />
                <span>Tutup</span>
              </button>
            )}
          </div>
        </div>

        {lastSavedBanner && (
          <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-3.5 py-2.5 flex items-start justify-between gap-2 text-xs text-emerald-900 dark:text-emerald-200">
            <div className="flex items-start gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
              <span className="font-semibold">{lastSavedBanner}</span>
            </div>
            <button
              type="button"
              onClick={() => setLastSavedBanner(null)}
              className="text-emerald-700 dark:text-emerald-300 hover:opacity-75"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Staff & Location Context Block */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-extrabold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              {isSpgMode ? (
                <Store className="h-3.5 w-3.5 text-blue-600" />
              ) : (
                <MapPin className="h-3.5 w-3.5 text-orange-600" />
              )}
              <span>Identitas Petugas &amp; Konteks Lokasi</span>
            </span>
            <span className="text-slate-500 dark:text-slate-400">
              Petugas: <strong className="text-slate-800 dark:text-slate-200">{currentUser.fullName}</strong>
              {currentUser.areaName ? ` · Area ${currentUser.areaName}` : ''}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {!isSpgMode && (
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Sesi / Acara Event Terkait
                </label>
                <select
                  value={sessionCode}
                  onChange={(e) => handleSelectSession(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white font-medium focus:outline-none focus:ring-2 focus:ring-orange-500"
                >
                  <option value="GENERAL">Kuesioner Umum / Booth Rutin (#GENERAL)</option>
                  {sessionOptions.map((s) => (
                    <option key={s.id} value={s.sessionCode}>
                      {s.title} ({s.dateKey}) — #{s.sessionCode}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className={isSpgMode ? 'sm:col-span-2' : ''}>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                {isSpgMode
                  ? 'Nama Toko / Outlet / Lokasi Sampling (Opsional)'
                  : 'Lokasi / Booth / Outlet (Opsional)'}
              </label>
              <input
                type="text"
                value={locationContext}
                onChange={(e) => setLocationContext(e.target.value)}
                placeholder={
                  isSpgMode
                    ? 'Contoh: Toko Frozen Berkah Jaya / Supermarket Mitra'
                    : 'Contoh: CFD Alun-alun / Kantin Sekolah'
                }
                maxLength={180}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500"
              />
            </div>
          </div>
        </div>

        {/* Brief Optional Respondent Identity */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/40 p-3.5 space-y-3">
          <div className="text-[11px] font-extrabold text-slate-800 dark:text-slate-200">
            Data Singkat Responden (Opsional)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                Nama / Inisial Responden
              </label>
              <input
                type="text"
                value={respondentName}
                onChange={(e) => setRespondentName(e.target.value)}
                placeholder="Kosongkan jika anonim (otomatis: Pengunjung)"
                maxLength={120}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                No. WhatsApp Responden (Opsional)
              </label>
              <input
                type="tel"
                value={respondentPhone}
                onChange={(e) => setRespondentPhone(e.target.value)}
                placeholder="08xxxxxxxxxx"
                maxLength={30}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              Kategori Responden (Opsional)
            </label>
            <div className="flex flex-wrap gap-1.5">
              {SURVEY_RESPONDENT_CATEGORIES.map((cat) => {
                const selected = respondentCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setRespondentCategory(selected ? '' : cat)}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
                      selected
                        ? 'border-orange-600 bg-orange-600 text-white shadow-2xs'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:border-orange-300'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Active Questions Header */}
        <div className="flex items-center justify-between pt-1">
          <div className="text-xs font-extrabold text-slate-900 dark:text-white">
            Daftar Pertanyaan Aktif ({activeQuestions.length} Pertanyaan)
          </div>
          <span className="text-[11px] font-bold text-orange-700 dark:text-orange-300">
            Terjawab wajib: {answeredRequiredCount} / {requiredQuestions.length}
          </span>
        </div>

        {/* Questions List */}
        <div className="space-y-3">
          {activeQuestions.map((q) => {
            const val = answers[q.id] || '';
            const isMissing = missingQuestionId === q.id;
            return (
              <div
                key={q.id}
                id={`assisted-q-${q.id}`}
                className={`rounded-xl border p-3.5 transition ${
                  isMissing
                    ? 'border-red-500 bg-red-50/50 dark:bg-red-950/20 ring-1 ring-red-400'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50'
                }`}
              >
                <div className="flex items-start gap-2.5 mb-2.5">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-orange-600 text-white text-[11px] font-extrabold">
                    {q.order}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white leading-snug">
                      {q.question}
                      {q.required && <span className="text-red-500 ml-1">*</span>}
                    </p>
                  </div>
                </div>

                {q.type === 'short_text' ? (
                  <textarea
                    rows={2}
                    value={val}
                    onChange={(e) => handleSetAnswer(q.id, e.target.value)}
                    placeholder="Tulis jawaban / saran responden di sini..."
                    maxLength={400}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500"
                  />
                ) : (
                  <div
                    className={`grid gap-1.5 ${
                      q.type === 'rating_scale'
                        ? 'grid-cols-1 sm:grid-cols-5'
                        : 'grid-cols-1 sm:grid-cols-2'
                    }`}
                  >
                    {q.options.map((opt) => {
                      const isSelected = val === opt;
                      return (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => handleSetAnswer(q.id, opt)}
                          className={`rounded-xl border px-3 py-2 text-left text-xs font-bold transition ${
                            isSelected
                              ? 'border-orange-600 bg-orange-600 text-white shadow-xs'
                              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-orange-400'
                          }`}
                        >
                          {opt}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800 pt-3">
          <button
            type="button"
            onClick={handleResetAnswersOnly}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100"
          >
            Bersihkan Jawaban
          </button>

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 rounded-xl bg-orange-600 hover:bg-orange-700 disabled:opacity-60 px-5 py-2.5 text-xs font-extrabold text-white shadow-xs transition"
          >
            <Send className="h-3.5 w-3.5" />
            <span>
              {submitting
                ? 'Menyimpan Jawaban...'
                : 'Simpan Jawaban Responden'}
            </span>
          </button>
        </div>
      </form>

      {/* Optional My Recent Submissions List (used in SPG workflow) */}
      {showMyRecentList && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 shadow-xs space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h4 className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white">
                Riwayat Kuesioner yang Anda Input ({recentResponses.length})
              </h4>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Otomatis terhubung ke rekap terpadu atasan, Tim Event, dan Admin/Super Admin.
              </p>
            </div>
          </div>

          {recentResponses.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-700 py-6 text-center text-xs text-slate-400">
              Belum ada kuesioner responden yang Anda input. Isi formulir di atas saat ada pengunjung/pembeli.
            </div>
          ) : (
            <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
              {recentResponses.slice(0, 20).map((r) => (
                <div
                  key={r.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3 flex flex-wrap items-start justify-between gap-2 text-xs"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-extrabold text-slate-900 dark:text-white">
                        {r.respondentName}
                      </span>
                      {r.respondentCategory && (
                        <span className="rounded bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-blue-200 px-1.5 py-0.5 text-[10px] font-bold">
                          {r.respondentCategory}
                        </span>
                      )}
                      <span className="rounded bg-orange-100 dark:bg-orange-950/60 text-orange-800 dark:text-orange-200 px-1.5 py-0.5 text-[10px] font-bold">
                        {getSurveySourceLabel(r.submissionSource)}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {r.locationContext || r.eventTitle} · {r.dateKey} {r.submittedAt.slice(11, 16)}
                    </div>
                    {(r.answers['q1'] || r.answers['q5']) && (
                      <div className="text-[11px] text-slate-700 dark:text-slate-300 pt-0.5">
                        {r.answers['q1'] && (
                          <span className="mr-2">
                            Rasa: <strong>{r.answers['q1']}</strong>
                          </span>
                        )}
                        {r.answers['q5'] && (
                          <span>
                            Favorit: <strong>{r.answers['q5']}</strong>
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
