import React, { useEffect, useState } from 'react';
import { DEFAULT_FROZEN_FOOD_QUESTIONS, EventQuestionnaireConfig, EventSurveyQuestion } from '../types';
import { apiFetch } from '../utils/api';

interface PublicSurveyData {
  sessionCode: string;
  eventTitle: string;
  eventLocation: string;
  eventCategory: string;
  eventDateKey: string;
  questionnaire: EventQuestionnaireConfig;
}

interface PublicEventSurveyScreenProps {
  initialCode?: string;
  logoUrl?: string | null;
  onGoToLogin?: () => void;
}

export const PublicEventSurveyScreen: React.FC<PublicEventSurveyScreenProps> = ({
  initialCode = '',
  logoUrl,
  onGoToLogin,
}) => {
  const [loading, setLoading] = useState(true);
  const [surveyData, setSurveyData] = useState<PublicSurveyData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Form states
  const [respondentName, setRespondentName] = useState('');
  const [respondentPhone, setRespondentPhone] = useState('');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const sessionCode = (initialCode || new URLSearchParams(window.location.search).get('survey') || new URLSearchParams(window.location.search).get('code') || 'GENERAL').trim().toUpperCase();

  const loadSurvey = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await apiFetch<PublicSurveyData>(`/api/public/event-survey?code=${encodeURIComponent(sessionCode)}`);
      setSurveyData(res);
      // Pre-fill answers with empty strings for all active questions
      const init: Record<string, string> = {};
      const questions = res.questionnaire?.questions || DEFAULT_FROZEN_FOOD_QUESTIONS;
      questions.forEach((q) => {
        init[q.id] = '';
      });
      setAnswers(init);
    } catch (err: any) {
      console.warn('Fallback to default questionnaire:', err);
      // Fallback data if server returns 404 or connection issue
      setSurveyData({
        sessionCode: sessionCode || 'GENERAL',
        eventTitle: 'Kuesioner Pengunjung Frozen Food',
        eventLocation: 'Booth / Lokasi Acara CV. Pangan Berkah Sentosa',
        eventCategory: 'Event',
        eventDateKey: new Date().toISOString().split('T')[0],
        questionnaire: {
          title: 'Kuesioner Pengunjung Frozen Food',
          subtitle: 'Bantu kami memberikan produk frozen food terbaik dengan mengisi kuesioner singkat ini.',
          description: 'Bantu kami memberikan produk frozen food terbaik dengan mengisi kuesioner singkat ini.',
          updatedAt: new Date().toISOString(),
          questions: [...DEFAULT_FROZEN_FOOD_QUESTIONS],
        },
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSurvey();
  }, [sessionCode]);

  const handleSelectOption = (questionId: string, optionValue: string) => {
    setAnswers((prev) => ({
      ...prev,
      [questionId]: optionValue,
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!surveyData) return;

    // Validation
    const questions = surveyData.questionnaire.questions.filter((q) => q.isActive);
    for (const q of questions) {
      if (q.required && !answers[q.id]?.trim()) {
        setSubmitError(`Pertanyaan #${q.order} ("${q.question}") wajib diisi.`);
        const el = document.getElementById(`question-card-${q.id}`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        return;
      }
    }

    setSubmitting(true);
    setSubmitError(null);
    try {
      await apiFetch('/api/public/event-survey/submit', {
        method: 'POST',
        body: JSON.stringify({
          sessionCode: surveyData.sessionCode,
          respondentName: respondentName.trim() || 'Pengunjung',
          respondentPhone: respondentPhone.trim(),
          answers,
        }),
      });
      setSubmitted(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err: any) {
      setSubmitError(err?.message || 'Gagal mengirim kuesioner. Periksa koneksi internet Anda.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetForm = () => {
    setRespondentName('');
    setRespondentPhone('');
    const init: Record<string, string> = {};
    const questions = surveyData?.questionnaire?.questions || DEFAULT_FROZEN_FOOD_QUESTIONS;
    questions.forEach((q) => {
      init[q.id] = '';
    });
    setAnswers(init);
    setSubmitError(null);
    setSubmitted(false);
  };

  const questions: EventSurveyQuestion[] = (surveyData?.questionnaire?.questions || DEFAULT_FROZEN_FOOD_QUESTIONS).filter(
    (q) => q.isActive
  );

  return (
    <div className="min-h-screen bg-gradient-to-b from-orange-50 via-slate-50 to-slate-100 dark:from-slate-950 dark:via-slate-900 dark:to-slate-950 text-slate-900 dark:text-slate-100 flex flex-col items-center py-6 px-4">
      <div className="w-full max-w-xl">
        {/* Header Card */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-orange-200/80 dark:border-slate-800 p-5 mb-5 relative overflow-hidden">
          <div className="absolute -right-8 -top-8 w-28 h-28 bg-orange-500/10 rounded-full blur-2xl pointer-events-none" />
          <div className="flex items-center gap-3.5 mb-3">
            {logoUrl ? (
              <img src={logoUrl} alt="Logo" className="h-12 w-12 rounded-xl object-contain bg-slate-100 p-1 border border-slate-200 dark:border-slate-800" />
            ) : (
              <div className="h-12 w-12 rounded-xl bg-orange-600 flex items-center justify-center text-white font-bold text-lg shadow-sm">
                PBS
              </div>
            )}
            <div>
              <div className="text-[11px] font-bold tracking-wider uppercase text-orange-600 dark:text-orange-400">
                CV. Pangan Berkah Sentosa
              </div>
              <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white leading-tight">
                {surveyData?.eventTitle || 'Kuesioner Pengunjung Frozen Food'}
              </h1>
            </div>
          </div>

          {surveyData && (
            <div className="flex flex-wrap gap-2 text-xs text-slate-600 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800/80">
              {surveyData.eventCategory && (
                <span className="px-2 py-0.5 rounded-md bg-orange-50 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300 font-semibold border border-orange-200/60 dark:border-orange-900/50">
                  {surveyData.eventCategory}
                </span>
              )}
              {surveyData.eventLocation && (
                <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                  📍 {surveyData.eventLocation}
                </span>
              )}
              {surveyData.sessionCode && surveyData.sessionCode !== 'GENERAL' && (
                <span className="px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-mono text-[11px] border border-blue-200/60 dark:border-blue-900/50">
                  Sesi: #{surveyData.sessionCode}
                </span>
              )}
            </div>
          )}

          <p className="text-xs text-slate-500 dark:text-slate-400 mt-2.5 leading-relaxed">
            {surveyData?.questionnaire?.subtitle ||
              surveyData?.questionnaire?.description ||
              'Terima kasih telah mengunjungi booth kami! Mohon kesediaan Anda mengisi 10 pertanyaan singkat ini untuk perbaikan kualitas rasa, kemasan, dan pelayanan frozen food kami.'}
          </p>
        </div>

        {/* Success Banner */}
        {submitted ? (
          <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-md border border-emerald-300 dark:border-emerald-800/80 p-7 text-center">
            <div className="w-16 h-16 rounded-full bg-emerald-100 dark:bg-emerald-950/80 text-emerald-600 dark:text-emerald-400 flex items-center justify-center text-3xl mx-auto mb-4">
              ✓
            </div>
            <h2 className="text-xl font-extrabold text-slate-900 dark:text-white mb-2">
              Terima Kasih Banyak!
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed mb-6">
              Tanggapan kuesioner Anda telah berhasil tersimpan dalam sistem kami. Masukan dan penilaian Anda sangat berarti bagi pengembangan produk frozen food kami selanjutnya.
            </p>
            <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 rounded-xl border border-emerald-200 dark:border-emerald-900/60 text-xs text-emerald-800 dark:text-emerald-300 mb-6">
              Semoga Anda menikmati hidangan dan sajian frozen food CV. Pangan Berkah Sentosa!
            </div>
            <div className="flex flex-col sm:flex-row gap-2.5 justify-center">
              <button
                type="button"
                onClick={handleResetForm}
                className="px-5 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white font-semibold text-xs transition shadow-sm"
              >
                Isi Kuesioner Baru
              </button>
              {onGoToLogin && (
                <button
                  type="button"
                  onClick={onGoToLogin}
                  className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-xs transition"
                >
                  Portal Karyawan
                </button>
              )}
            </div>
          </div>
        ) : loading ? (
          <div className="bg-white dark:bg-slate-900 rounded-2xl p-8 text-center border border-slate-200 dark:border-slate-800">
            <div className="inline-block animate-spin rounded-full h-8 w-8 border-3 border-orange-500 border-t-transparent mb-3" />
            <p className="text-xs text-slate-500 dark:text-slate-400">Memuat formulir kuesioner...</p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Respondent Identity (Optional/Recommended) */}
            <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-xs font-bold text-slate-800 dark:text-slate-200 mb-3 flex items-center justify-between">
                <span>Informasi Pengunjung (Opsional)</span>
                <span className="text-[10px] text-slate-400 font-normal">Privasi Terjaga</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Nama / Inisial
                  </label>
                  <input
                    type="text"
                    value={respondentName}
                    onChange={(e) => setRespondentName(e.target.value)}
                    placeholder="Contoh: Ibu Rina / Pak Budi"
                    maxLength={100}
                    className="w-full text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    No. WhatsApp / HP
                  </label>
                  <input
                    type="tel"
                    value={respondentPhone}
                    onChange={(e) => setRespondentPhone(e.target.value)}
                    placeholder="Contoh: 08123456789"
                    maxLength={20}
                    className="w-full text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500"
                  />
                </div>
              </div>
            </div>

            {/* Questions List */}
            {questions.map((q) => {
              const currentVal = answers[q.id] || '';
              const isFilled = Boolean(currentVal.trim());

              return (
                <div
                  key={q.id}
                  id={`question-card-${q.id}`}
                  className={`bg-white dark:bg-slate-900 rounded-2xl shadow-sm border p-4.5 transition-all ${
                    isFilled
                      ? 'border-orange-300/80 dark:border-orange-900/60 ring-1 ring-orange-400/20'
                      : q.required
                      ? 'border-slate-200 dark:border-slate-800'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 mb-2.5">
                    <div className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-start gap-1.5 leading-snug">
                      <span className="w-5 h-5 rounded-full bg-orange-100 dark:bg-orange-950/80 text-orange-700 dark:text-orange-300 text-[11px] font-bold flex items-center justify-center shrink-0">
                        {q.order}
                      </span>
                      <span>{q.question}</span>
                    </div>
                    {q.required ? (
                      <span className="text-[10px] font-bold text-red-600 dark:text-red-400 shrink-0 bg-red-50 dark:bg-red-950/50 px-1.5 py-0.5 rounded border border-red-200 dark:border-red-900">
                        Wajib
                      </span>
                    ) : (
                      <span className="text-[10px] text-slate-400 shrink-0">Opsional</span>
                    )}
                  </div>

                  {/* Rating Scale (1 - 5) */}
                  {q.type === 'rating_scale' && (
                    <div className="space-y-1.5">
                      <div className="grid grid-cols-5 gap-1.5 sm:gap-2">
                        {q.options.map((opt, idx) => {
                          const isSelected = currentVal === opt;
                          const starNum = idx + 1;
                          return (
                            <button
                              key={opt}
                              type="button"
                              onClick={() => handleSelectOption(q.id, opt)}
                              className={`flex flex-col items-center justify-center py-2.5 px-1 rounded-xl border text-center transition-all ${
                                isSelected
                                  ? 'bg-orange-600 border-orange-600 text-white shadow-sm font-bold scale-[1.02]'
                                  : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-orange-300 hover:bg-orange-50/50 dark:hover:bg-slate-700/60'
                              }`}
                            >
                              <span className="text-base sm:text-lg mb-0.5 leading-none">
                                {starNum <= 2 ? '😐' : starNum === 3 ? '🙂' : starNum === 4 ? '😋' : '⭐'}
                              </span>
                              <span className="text-[11px] font-bold">{starNum}</span>
                            </button>
                          );
                        })}
                      </div>
                      <div className="flex justify-between items-center text-[10px] text-slate-500 dark:text-slate-400 px-1">
                        <span>1: Kurang</span>
                        <span>3: Enak</span>
                        <span>5: Istimewa</span>
                      </div>
                    </div>
                  )}

                  {/* Single Choice Radio Options */}
                  {q.type === 'single_choice' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {q.options.map((opt) => {
                        const isSelected = currentVal === opt;
                        return (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => handleSelectOption(q.id, opt)}
                            className={`flex items-center text-left gap-2.5 p-3 rounded-xl border text-xs transition-all ${
                              isSelected
                                ? 'bg-orange-50 dark:bg-orange-950/50 border-orange-500 dark:border-orange-500 text-orange-950 dark:text-orange-100 font-semibold shadow-xs ring-1 ring-orange-500/30'
                                : 'bg-slate-50 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-orange-300 hover:bg-orange-50/30 dark:hover:bg-slate-800'
                            }`}
                          >
                            <span
                              className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 text-[9px] ${
                                isSelected
                                  ? 'border-orange-600 bg-orange-600 text-white font-bold'
                                  : 'border-slate-400 dark:border-slate-600 bg-white dark:bg-slate-900'
                              }`}
                            >
                              {isSelected ? '✓' : ''}
                            </span>
                            <span className="leading-snug">{opt}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Short Text / Suggestions */}
                  {q.type === 'short_text' && (
                    <div>
                      <textarea
                        rows={3}
                        value={currentVal}
                        onChange={(e) => handleSelectOption(q.id, e.target.value)}
                        placeholder="Tuliskan saran, kritik, atau varian frozen food baru yang Anda sukai di sini..."
                        maxLength={500}
                        className="w-full text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-3 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500 leading-relaxed"
                      />
                      <div className="text-[10px] text-slate-400 text-right mt-1">
                        {currentVal.length}/500 karakter
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            {submitError && (
              <div className="p-3 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900 rounded-xl text-xs text-red-700 dark:text-red-300 font-medium">
                ⚠️ {submitError}
              </div>
            )}

            {/* Submit Button */}
            <div className="pt-2 sticky bottom-4 z-10">
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3.5 px-5 rounded-2xl bg-orange-600 hover:bg-orange-700 active:bg-orange-800 disabled:opacity-60 text-white font-bold text-sm shadow-lg shadow-orange-600/30 transition flex items-center justify-center gap-2"
              >
                {submitting ? (
                  <>
                    <span className="inline-block animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent" />
                    <span>Mengirim Kuesioner...</span>
                  </>
                ) : (
                  <>
                    <span>Kirim Kuesioner Frozen Food</span>
                    <span>→</span>
                  </>
                )}
              </button>
            </div>
          </form>
        )}

        {/* Footer info */}
        <div className="text-center mt-6 text-[11px] text-slate-500 dark:text-slate-400 space-y-1">
          <div>© {new Date().getFullYear()} CV. Pangan Berkah Sentosa — Field Event System</div>
          {onGoToLogin && !submitted && (
            <div>
              <button
                type="button"
                onClick={onGoToLogin}
                className="text-orange-600 hover:underline font-semibold"
              >
                Masuk ke Aplikasi Karyawan
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
