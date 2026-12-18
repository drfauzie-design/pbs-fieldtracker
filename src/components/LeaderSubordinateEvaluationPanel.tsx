import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Download,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import { QueuedAction } from '../hooks/useOfflineQueue';
import {
  EvalAttributes,
  EvalNeatness,
  EvalServiceBehavior,
  EvalWorkHours,
  LeaderEvaluationsResponse,
  LeaderSubordinateEvaluation,
  User,
} from '../types';
import { apiFetch } from '../utils/api';
import { shouldTreatAsOfflineError } from '../utils/apiError';
import { formatDateID, formatDateTimeWIB, getTodayDateKeyJakarta } from '../utils/format';

interface DraftEvalRow {
  subordinateId: number;
  neatness: EvalNeatness;
  attributes: EvalAttributes;
  workHours: EvalWorkHours;
  serviceBehavior: EvalServiceBehavior;
  notes: string;
  touched: boolean;
}

interface LeaderSubordinateEvaluationPanelProps {
  currentUser: User;
  isOnline?: boolean;
  enqueueOffline?: (item: Omit<QueuedAction, 'id' | 'queuedAt'>) => void;
  startDate?: string;
  endDate?: string;
  defaultView?: 'fill' | 'recap';
  collapsible?: boolean;
  defaultCollapsed?: boolean;
  onFeedback?: (fb: { type: 'ok' | 'err'; text: string } | null) => void;
}

function isEvaluationAllGood(ev: {
  neatness: EvalNeatness;
  attributes: EvalAttributes;
  workHours: EvalWorkHours;
  serviceBehavior: EvalServiceBehavior;
}): boolean {
  return (
    ev.neatness === 'Rapi' &&
    ev.attributes === 'Lengkap' &&
    ev.workHours === 'Disiplin' &&
    ev.serviceBehavior === 'Baik'
  );
}

export const LeaderSubordinateEvaluationPanel: React.FC<
  LeaderSubordinateEvaluationPanelProps
> = ({
  currentUser,
  isOnline = true,
  enqueueOffline,
  startDate,
  endDate,
  defaultView = 'fill',
  collapsible = false,
  defaultCollapsed = false,
  onFeedback,
}) => {
  const [isCollapsed, setIsCollapsed] = useState<boolean>(collapsible ? defaultCollapsed : false);
  const todayKey = getTodayDateKeyJakarta();
  const [viewMode, setViewMode] = useState<'fill' | 'recap'>(defaultView);
  const [evalDateKey, setEvalDateKey] = useState<string>(todayKey);
  const [recapStart, setRecapStart] = useState<string>(startDate || todayKey);
  const [recapEnd, setRecapEnd] = useState<string>(endDate || todayKey);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'good' | 'attention'>('all');

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [data, setData] = useState<LeaderEvaluationsResponse | null>(null);
  const [drafts, setDrafts] = useState<Record<number, DraftEvalRow>>({});

  useEffect(() => {
    if (startDate) setRecapStart(startDate);
  }, [startDate]);
  useEffect(() => {
    if (endDate) setRecapEnd(endDate);
  }, [endDate]);

  const loadEvaluations = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (viewMode === 'fill') {
        params.set('startDate', evalDateKey);
        params.set('endDate', evalDateKey);
      } else {
        if (recapStart) params.set('startDate', recapStart);
        if (recapEnd) params.set('endDate', recapEnd);
      }
      const res = await apiFetch<LeaderEvaluationsResponse>(
        `/api/leader/evaluations?${params.toString()}`
      );
      setData(res);

      // Hydrate draft form for evalDateKey
      if (viewMode === 'fill') {
        const bySub = new Map<number, LeaderSubordinateEvaluation>();
        for (const ev of res.evaluations || []) {
          if (ev.dateKey === evalDateKey && ev.leaderId === currentUser.id) {
            bySub.set(ev.subordinateId, ev);
          }
        }
        const nextDrafts: Record<number, DraftEvalRow> = {};
        for (const sub of res.subordinates || []) {
          const existing = bySub.get(sub.id);
          nextDrafts[sub.id] = {
            subordinateId: sub.id,
            neatness: existing?.neatness || 'Rapi',
            attributes: existing?.attributes || 'Lengkap',
            workHours: existing?.workHours || 'Disiplin',
            serviceBehavior: existing?.serviceBehavior || 'Baik',
            notes: existing?.notes || '',
            touched: Boolean(existing),
          };
        }
        setDrafts(nextDrafts);
      }
    } catch (err: any) {
      onFeedback?.({
        type: 'err',
        text: err?.message || 'Gagal memuat data evaluasi bawahan.',
      });
    } finally {
      setLoading(false);
    }
  }, [viewMode, evalDateKey, recapStart, recapEnd, currentUser.id, onFeedback]);

  useEffect(() => {
    void loadEvaluations();
  }, [loadEvaluations]);

  const subordinates = data?.subordinates || [];
  const evaluations = data?.evaluations || [];

  const filteredSubordinates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return subordinates.filter((sub) => {
      if (
        q &&
        !sub.fullName.toLowerCase().includes(q) &&
        !sub.employeeCategory.toLowerCase().includes(q) &&
        !(sub.areaName || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      if (statusFilter !== 'all') {
        const d = drafts[sub.id];
        if (!d) return statusFilter === 'good';
        const good = isEvaluationAllGood(d);
        if (statusFilter === 'good' && !good) return false;
        if (statusFilter === 'attention' && good) return false;
      }
      return true;
    });
  }, [subordinates, searchQuery, statusFilter, drafts]);

  const filteredRecapEvaluations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return evaluations.filter((ev) => {
      if (
        q &&
        !ev.subordinateName.toLowerCase().includes(q) &&
        !ev.leaderName.toLowerCase().includes(q) &&
        !ev.subordinateCategory.toLowerCase().includes(q) &&
        !(ev.areaName || '').toLowerCase().includes(q) &&
        !(ev.notes || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      if (statusFilter !== 'all') {
        const good = isEvaluationAllGood(ev);
        if (statusFilter === 'good' && !good) return false;
        if (statusFilter === 'attention' && good) return false;
      }
      return true;
    });
  }, [evaluations, searchQuery, statusFilter]);

  const recapStats = useMemo(() => {
    const total = filteredRecapEvaluations.length;
    let allGood = 0;
    let neatOk = 0;
    let attrOk = 0;
    let hoursOk = 0;
    let behaviorOk = 0;
    for (const ev of filteredRecapEvaluations) {
      if (isEvaluationAllGood(ev)) allGood += 1;
      if (ev.neatness === 'Rapi') neatOk += 1;
      if (ev.attributes === 'Lengkap') attrOk += 1;
      if (ev.workHours === 'Disiplin') hoursOk += 1;
      if (ev.serviceBehavior === 'Baik') behaviorOk += 1;
    }
    return {
      total,
      allGood,
      needsAttention: total - allGood,
      neatPct: total > 0 ? Math.round((neatOk / total) * 100) : 0,
      attrPct: total > 0 ? Math.round((attrOk / total) * 100) : 0,
      hoursPct: total > 0 ? Math.round((hoursOk / total) * 100) : 0,
      behaviorPct: total > 0 ? Math.round((behaviorOk / total) * 100) : 0,
    };
  }, [filteredRecapEvaluations]);

  const updateDraft = (subId: number, patch: Partial<DraftEvalRow>) => {
    setDrafts((prev) => {
      const current = prev[subId] || {
        subordinateId: subId,
        neatness: 'Rapi' as EvalNeatness,
        attributes: 'Lengkap' as EvalAttributes,
        workHours: 'Disiplin' as EvalWorkHours,
        serviceBehavior: 'Baik' as EvalServiceBehavior,
        notes: '',
        touched: true,
      };
      return {
        ...prev,
        [subId]: { ...current, ...patch, touched: true },
      };
    });
  };

  const handleSetAllDefaultGood = () => {
    setDrafts((prev) => {
      const next = { ...prev };
      for (const sub of filteredSubordinates) {
        next[sub.id] = {
          subordinateId: sub.id,
          neatness: 'Rapi',
          attributes: 'Lengkap',
          workHours: 'Disiplin',
          serviceBehavior: 'Baik',
          notes: prev[sub.id]?.notes || '',
          touched: true,
        };
      }
      return next;
    });
    onFeedback?.({
      type: 'ok',
      text: `Default "Semua Baik/Aman" diterapkan untuk ${filteredSubordinates.length} karyawan. Sesuaikan item yang perlu catatan lalu klik Simpan.`,
    });
  };

  const handleSaveBatch = async () => {
    if (filteredSubordinates.length === 0) {
      onFeedback?.({ type: 'err', text: 'Belum ada bawahan dalam daftar evaluasi.' });
      return;
    }
    const entries = filteredSubordinates.map((sub) => {
      const d = drafts[sub.id];
      return {
        subordinateId: sub.id,
        neatness: d?.neatness || 'Rapi',
        attributes: d?.attributes || 'Lengkap',
        workHours: d?.workHours || 'Disiplin',
        serviceBehavior: d?.serviceBehavior || 'Baik',
        notes: (d?.notes || '').trim(),
      };
    });

    const payload = { dateKey: evalDateKey, entries };
    const label = `Evaluasi Tim (${entries.length} karyawan · ${formatDateID(evalDateKey)})`;

    setSaving(true);
    onFeedback?.(null);
    try {
      if (!isOnline && enqueueOffline) {
        enqueueOffline({ kind: 'leader_evaluation', payload, label });
        onFeedback?.({
          type: 'ok',
          text: `Mode Offline: ${label} dimasukkan ke antrean sinkronisasi otomatis.`,
        });
        return;
      }
      await apiFetch('/api/leader/evaluations/batch', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      onFeedback?.({
        type: 'ok',
        text: `${label} berhasil disimpan ke database.`,
      });
      await loadEvaluations();
    } catch (err: any) {
      if (shouldTreatAsOfflineError(err) && enqueueOffline) {
        enqueueOffline({ kind: 'leader_evaluation', payload, label });
        onFeedback?.({
          type: 'ok',
          text: `Koneksi tersendat: ${label} disimpan ke antrean offline.`,
        });
      } else {
        console.error('[LeaderSubordinateEvaluationPanel] Gagal menyimpan evaluasi tim:', {
          status: err?.status,
          code: err?.code,
          message: err?.message,
          details: err?.details,
        });
        const prefix = err?.status ? `Gagal (${err.status}): ` : '';
        onFeedback?.({
          type: 'err',
          text: `${prefix}${err?.message || 'Gagal menyimpan evaluasi tim.'}`,
        });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteEvaluation = async (evalId: number) => {
    setDeletingId(evalId);
    try {
      await apiFetch(`/api/leader/evaluations/${evalId}`, { method: 'DELETE' });
      onFeedback?.({ type: 'ok', text: 'Catatan evaluasi berhasil dihapus.' });
      await loadEvaluations();
    } catch (err: any) {
      onFeedback?.({ type: 'err', text: err?.message || 'Gagal menghapus evaluasi.' });
    } finally {
      setDeletingId(null);
    }
  };

  const handleExportRecapExcel = () => {
    if (filteredRecapEvaluations.length === 0) {
      onFeedback?.({ type: 'err', text: 'Belum ada data evaluasi untuk diunduh.' });
      return;
    }
    const rows = filteredRecapEvaluations.map((ev, idx) => ({
      No: idx + 1,
      Tanggal: ev.dateKey,
      Karyawan: ev.subordinateName,
      Kategori: ev.subordinateCategory,
      Area: ev.areaName || '-',
      'Penilai (Leader/SPV)': ev.leaderName,
      Kerapian: ev.neatness,
      'Kelengkapan Atribut': ev.attributes,
      'Jam Kerja': ev.workHours,
      'Perilaku & Pelayanan': ev.serviceBehavior,
      'Status Ringkas': isEvaluationAllGood(ev) ? 'Semua Baik' : 'Perlu Perhatian',
      Catatan: ev.notes || '-',
      'Waktu Simpan': formatDateTimeWIB(ev.updatedAt),
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Evaluasi Tim');
    XLSX.writeFile(wb, `Rekap_Evaluasi_Tim_${recapStart}_${recapEnd}.xlsx`);
    onFeedback?.({ type: 'ok', text: 'Rekap evaluasi tim berhasil diunduh (.xlsx).' });
  };

  const toggleBtn = (active: boolean, isGoodOption: boolean) =>
    active
      ? isGoodOption
        ? 'min-h-[36px] rounded-lg border border-emerald-600 bg-emerald-600 px-2.5 py-1 text-xs font-extrabold text-white transition whitespace-nowrap'
        : 'min-h-[36px] rounded-lg border border-red-600 bg-red-600 px-2.5 py-1 text-xs font-extrabold text-white transition whitespace-nowrap'
      : 'min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-bold text-slate-700 dark:text-slate-300 hover:border-orange-500 transition whitespace-nowrap';

  return (
    <section
      className={`rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] shadow-xs ${
        isCollapsed ? 'px-4 py-3 sm:px-5' : 'p-4 sm:p-5 space-y-4'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <ClipboardCheck className="h-4 w-4 sm:h-5 sm:w-5 text-orange-600 shrink-0" />
            <h2 className="text-sm sm:text-base font-extrabold text-slate-950 dark:text-white">
              Ceklis Evaluasi Bawahan oleh Leader
            </h2>
            <span className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-0.5 font-mono text-[11px] font-bold text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
              {subordinates.length} anggota · {evaluations.length} catatan
            </span>
          </div>
          {!isCollapsed && (
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
              Pantau kerapian, kelengkapan atribut, disiplin jam kerja, perilaku &amp; pelayanan, serta catatan khusus per karyawan.
              {data?.scopeDescription ? ` · ${data.scopeDescription}` : ''}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!isCollapsed && (
            <>
              <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 p-0.5">
                <button
                  type="button"
                  onClick={() => setViewMode('fill')}
                  className={`rounded-lg px-3 py-1.5 text-xs font-extrabold transition whitespace-nowrap ${
                    viewMode === 'fill'
                      ? 'bg-orange-600 text-white shadow-2xs'
                      : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                  }`}
                >
                  Isi Ceklis Tim
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('recap')}
                  className={`rounded-lg px-3 py-1.5 text-xs font-extrabold transition whitespace-nowrap ${
                    viewMode === 'recap'
                      ? 'bg-slate-900 dark:bg-orange-600 text-white shadow-2xs'
                      : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                  }`}
                >
                  Rekap &amp; Riwayat ({evaluations.length})
                </button>
              </div>

              <button
                type="button"
                onClick={() => void loadEvaluations()}
                disabled={loading}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>Segarkan</span>
              </button>
            </>
          )}

          {collapsible && (
            <button
              type="button"
              onClick={() => setIsCollapsed((prev) => !prev)}
              aria-expanded={!isCollapsed}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-1 text-xs font-bold text-slate-700 dark:text-slate-200 hover:border-orange-400 hover:text-orange-700 dark:hover:text-amber-300 whitespace-nowrap shrink-0 transition cursor-pointer"
            >
              <span>{isCollapsed ? 'Buka' : 'Tutup'}</span>
              {isCollapsed ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronUp className="h-3.5 w-3.5" />
              )}
            </button>
          )}
        </div>
      </div>

      {!isCollapsed && (
      <>
      {/* Filter & Efficiency Toolbar */}
      <div className="flex flex-wrap items-end justify-between gap-2.5 border-y border-slate-200 dark:border-slate-800 py-3">
        <div className="flex flex-wrap items-end gap-2">
          {viewMode === 'fill' ? (
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400">
                Tanggal Evaluasi
              </label>
              <input
                type="date"
                value={evalDateKey}
                onChange={(e) => setEvalDateKey(e.target.value)}
                className="mt-1 min-h-[38px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-bold text-slate-950 dark:text-white"
              />
            </div>
          ) : (
            <>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400">
                  Dari Tanggal
                </label>
                <input
                  type="date"
                  value={recapStart}
                  onChange={(e) => setRecapStart(e.target.value)}
                  className="mt-1 min-h-[38px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-bold text-slate-950 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400">
                  Sampai Tanggal
                </label>
                <input
                  type="date"
                  value={recapEnd}
                  onChange={(e) => setRecapEnd(e.target.value)}
                  className="mt-1 min-h-[38px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-bold text-slate-950 dark:text-white"
                />
              </div>
            </>
          )}

          <div className="relative min-w-[200px]">
            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400">
              Cari Karyawan / Area
            </label>
            <div className="relative mt-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Nama, kategori, area..."
                className="w-full min-h-[38px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-8 pr-3 text-xs text-slate-950 dark:text-white focus:border-orange-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-0.5">
            {(
              [
                { k: 'all', l: 'Semua' },
                { k: 'good', l: 'Semua Baik' },
                { k: 'attention', l: 'Perlu Catatan' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.k}
                type="button"
                onClick={() => setStatusFilter(opt.k)}
                className={`rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition whitespace-nowrap ${
                  statusFilter === opt.k
                    ? 'bg-slate-900 dark:bg-slate-700 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white'
                }`}
              >
                {opt.l}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {viewMode === 'fill' ? (
            <>
              <button
                type="button"
                onClick={handleSetAllDefaultGood}
                disabled={filteredSubordinates.length === 0}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-emerald-600/60 bg-emerald-50 dark:bg-emerald-950/50 px-3 py-1.5 text-xs font-extrabold text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-950 disabled:opacity-50 transition whitespace-nowrap"
              >
                <Sparkles className="h-3.5 w-3.5 shrink-0" />
                <span>Set Default Aman / Baik Semua</span>
              </button>
              <button
                type="button"
                onClick={handleSaveBatch}
                disabled={saving || filteredSubordinates.length === 0}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-orange-600 px-4 py-1.5 text-xs font-extrabold text-white hover:bg-orange-700 disabled:opacity-50 transition whitespace-nowrap"
              >
                <Save className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {saving
                    ? 'Menyimpan...'
                    : `Simpan Evaluasi (${filteredSubordinates.length})`}
                </span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={handleExportRecapExcel}
              disabled={filteredRecapEvaluations.length === 0}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-slate-900 dark:bg-orange-600 px-3.5 py-1.5 text-xs font-extrabold text-white hover:opacity-90 disabled:opacity-50 transition whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5 shrink-0" />
              <span>Unduh Excel (.xlsx)</span>
            </button>
          )}
        </div>
      </div>

      {/* MODE 1: ISI CEKLIS TIM */}
      {viewMode === 'fill' && (
        <div className="space-y-3">
          {loading && subordinates.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">
              Memuat daftar bawahan...
            </div>
          ) : filteredSubordinates.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center space-y-1">
              <Users className="h-6 w-6 text-slate-400 mx-auto" />
              <div className="text-sm font-bold text-slate-700 dark:text-slate-300">
                Belum ada anggota tim bawahan pada filter ini
              </div>
              <p className="text-xs text-slate-500">
                Pastikan akun bawahan berada dalam wilayah/hierarki akses Anda.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredSubordinates.map((sub) => {
                const row = drafts[sub.id] || {
                  subordinateId: sub.id,
                  neatness: 'Rapi' as EvalNeatness,
                  attributes: 'Lengkap' as EvalAttributes,
                  workHours: 'Disiplin' as EvalWorkHours,
                  serviceBehavior: 'Baik' as EvalServiceBehavior,
                  notes: '',
                  touched: false,
                };
                const allGood = isEvaluationAllGood(row);
                const alreadySavedToday = evaluations.some(
                  (e) =>
                    e.dateKey === evalDateKey &&
                    e.subordinateId === sub.id &&
                    e.leaderId === currentUser.id
                );

                return (
                  <div
                    key={sub.id}
                    className={`rounded-xl border p-3.5 sm:p-4 space-y-3 transition ${
                      allGood
                        ? 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50'
                        : 'border-amber-500/60 bg-amber-50/40 dark:bg-amber-950/20'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="text-sm font-extrabold text-slate-950 dark:text-white">
                            {sub.fullName}
                          </span>
                          <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                            · {sub.employeeCategory}
                            {sub.areaName ? ` · ${sub.areaName}` : ''}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 text-xs font-bold">
                        {alreadySavedToday && (
                          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
                            <CheckCheck className="h-3.5 w-3.5" />
                            <span>Tersimpan</span>
                          </span>
                        )}
                        <span
                          className={
                            allGood
                              ? 'inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300'
                              : 'inline-flex items-center gap-1 text-amber-800 dark:text-amber-300'
                          }
                        >
                          {allGood ? (
                            <>
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              <span>Semua Baik</span>
                            </>
                          ) : (
                            <>
                              <AlertTriangle className="h-3.5 w-3.5" />
                              <span>Perlu Perhatian</span>
                            </>
                          )}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                      {/* a. Kerapian */}
                      <div className="space-y-1">
                        <div className="text-[11px] font-bold text-slate-600 dark:text-slate-400">
                          a. Kerapian Karyawan
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => updateDraft(sub.id, { neatness: 'Rapi' })}
                            className={toggleBtn(row.neatness === 'Rapi', true)}
                          >
                            Rapi
                          </button>
                          <button
                            type="button"
                            onClick={() => updateDraft(sub.id, { neatness: 'Tidak Rapi' })}
                            className={toggleBtn(row.neatness === 'Tidak Rapi', false)}
                          >
                            Tidak Rapi
                          </button>
                        </div>
                      </div>

                      {/* b. Kelengkapan Atribut */}
                      <div className="space-y-1">
                        <div className="text-[11px] font-bold text-slate-600 dark:text-slate-400">
                          b. Kelengkapan Atribut
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => updateDraft(sub.id, { attributes: 'Lengkap' })}
                            className={toggleBtn(row.attributes === 'Lengkap', true)}
                          >
                            Lengkap
                          </button>
                          <button
                            type="button"
                            onClick={() => updateDraft(sub.id, { attributes: 'Tidak Lengkap' })}
                            className={toggleBtn(row.attributes === 'Tidak Lengkap', false)}
                          >
                            Tidak Lengkap
                          </button>
                        </div>
                      </div>

                      {/* c. Jam Kerja */}
                      <div className="space-y-1">
                        <div className="text-[11px] font-bold text-slate-600 dark:text-slate-400">
                          c. Jam Kerja
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => updateDraft(sub.id, { workHours: 'Disiplin' })}
                            className={toggleBtn(row.workHours === 'Disiplin', true)}
                          >
                            Disiplin
                          </button>
                          <button
                            type="button"
                            onClick={() => updateDraft(sub.id, { workHours: 'Tidak Disiplin' })}
                            className={toggleBtn(row.workHours === 'Tidak Disiplin', false)}
                          >
                            Tidak Disiplin
                          </button>
                        </div>
                      </div>

                      {/* d. Perilaku & Pelayanan */}
                      <div className="space-y-1">
                        <div className="text-[11px] font-bold text-slate-600 dark:text-slate-400">
                          d. Perilaku &amp; Pelayanan
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => updateDraft(sub.id, { serviceBehavior: 'Baik' })}
                            className={toggleBtn(row.serviceBehavior === 'Baik', true)}
                          >
                            Baik
                          </button>
                          <button
                            type="button"
                            onClick={() => updateDraft(sub.id, { serviceBehavior: 'Kurang' })}
                            className={toggleBtn(row.serviceBehavior === 'Kurang', false)}
                          >
                            Kurang
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* e. Catatan */}
                    <div>
                      <input
                        type="text"
                        maxLength={500}
                        value={row.notes}
                        onChange={(e) => updateDraft(sub.id, { notes: e.target.value })}
                        placeholder={`e. Catatan evaluasi khusus untuk ${sub.fullName} (opsional)...`}
                        className="w-full min-h-[38px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-slate-950 dark:text-white focus:border-orange-600 focus:outline-none"
                      />
                    </div>
                  </div>
                );
              })}

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={handleSaveBatch}
                  disabled={saving}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-orange-600 px-5 py-2.5 text-sm font-extrabold text-white shadow-sm hover:bg-orange-700 disabled:opacity-60 transition"
                >
                  <Save className="h-4 w-4" />
                  <span>
                    {saving
                      ? 'Menyimpan Evaluasi...'
                      : `Simpan Semua Evaluasi (${filteredSubordinates.length} Karyawan)`}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* MODE 2: REKAP & RIWAYAT */}
      {viewMode === 'recap' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-3">
              <div className="text-[11px] font-bold text-slate-600 dark:text-slate-400">Total Dinilai</div>
              <div className="mt-0.5 font-mono text-lg font-extrabold text-slate-950 dark:text-white tabular-nums">
                {recapStats.total}
              </div>
            </div>
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-50/70 dark:bg-emerald-950/30 p-3">
              <div className="text-[11px] font-bold text-emerald-800 dark:text-emerald-300">Semua Baik</div>
              <div className="mt-0.5 font-mono text-lg font-extrabold text-emerald-700 dark:text-emerald-200 tabular-nums">
                {recapStats.allGood}
              </div>
            </div>
            <div className="rounded-xl border border-amber-500/50 bg-amber-50/70 dark:bg-amber-950/30 p-3">
              <div className="text-[11px] font-bold text-amber-900 dark:text-amber-300">Perlu Catatan</div>
              <div className="mt-0.5 font-mono text-lg font-extrabold text-amber-800 dark:text-amber-200 tabular-nums">
                {recapStats.needsAttention}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
              <div className="text-[11px] font-bold text-slate-600 dark:text-slate-400">Kerapian</div>
              <div className="mt-0.5 font-mono text-lg font-extrabold text-slate-950 dark:text-white tabular-nums">
                {recapStats.neatPct}%
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
              <div className="text-[11px] font-bold text-slate-600 dark:text-slate-400">Atribut Lengkap</div>
              <div className="mt-0.5 font-mono text-lg font-extrabold text-slate-950 dark:text-white tabular-nums">
                {recapStats.attrPct}%
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
              <div className="text-[11px] font-bold text-slate-600 dark:text-slate-400">Jam &amp; Layanan</div>
              <div className="mt-0.5 font-mono text-base font-extrabold text-slate-950 dark:text-white tabular-nums">
                {recapStats.hoursPct}% / {recapStats.behaviorPct}%
              </div>
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
            <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-left text-xs">
              <thead className="bg-slate-900 text-white">
                <tr>
                  <th className="px-3 py-2.5 font-bold whitespace-nowrap">Tanggal</th>
                  <th className="px-3 py-2.5 font-bold">Karyawan &amp; Area</th>
                  <th className="px-3 py-2.5 font-bold whitespace-nowrap">Kerapian</th>
                  <th className="px-3 py-2.5 font-bold whitespace-nowrap">Atribut</th>
                  <th className="px-3 py-2.5 font-bold whitespace-nowrap">Jam Kerja</th>
                  <th className="px-3 py-2.5 font-bold whitespace-nowrap">Perilaku</th>
                  <th className="px-3 py-2.5 font-bold min-w-[180px]">Catatan &amp; Penilai</th>
                  <th className="px-3 py-2.5 font-bold text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-[#111827]">
                {filteredRecapEvaluations.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-7 text-center text-slate-500">
                      Belum ada rekaman evaluasi bawahan pada rentang tanggal ini.
                    </td>
                  </tr>
                ) : (
                  filteredRecapEvaluations.map((ev) => {
                    const canDelete =
                      currentUser.role === 'Super Admin' || ev.leaderId === currentUser.id;
                    return (
                      <tr key={ev.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/60">
                        <td className="px-3 py-2.5 font-mono font-bold text-slate-800 dark:text-slate-200 whitespace-nowrap tabular-nums">
                          {formatDateID(ev.dateKey)}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-extrabold text-slate-950 dark:text-white">
                            {ev.subordinateName}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {ev.subordinateCategory}
                            {ev.areaName ? ` · ${ev.areaName}` : ''}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span
                            className={
                              ev.neatness === 'Rapi'
                                ? 'font-bold text-emerald-700 dark:text-emerald-300'
                                : 'font-extrabold text-red-700 dark:text-red-300'
                            }
                          >
                            {ev.neatness}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span
                            className={
                              ev.attributes === 'Lengkap'
                                ? 'font-bold text-emerald-700 dark:text-emerald-300'
                                : 'font-extrabold text-red-700 dark:text-red-300'
                            }
                          >
                            {ev.attributes}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span
                            className={
                              ev.workHours === 'Disiplin'
                                ? 'font-bold text-emerald-700 dark:text-emerald-300'
                                : 'font-extrabold text-red-700 dark:text-red-300'
                            }
                          >
                            {ev.workHours}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span
                            className={
                              ev.serviceBehavior === 'Baik'
                                ? 'font-bold text-emerald-700 dark:text-emerald-300'
                                : 'font-extrabold text-red-700 dark:text-red-300'
                            }
                          >
                            {ev.serviceBehavior}
                          </span>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="text-slate-800 dark:text-slate-200">
                            {ev.notes || <span className="text-slate-400">-</span>}
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                            Oleh: {ev.leaderName} · {formatDateTimeWIB(ev.updatedAt)}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          {canDelete ? (
                            <button
                              type="button"
                              disabled={deletingId === ev.id}
                              onClick={() => void handleDeleteEvaluation(ev.id)}
                              className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 px-2 py-1 text-[11px] font-bold text-red-700 dark:text-red-300 hover:bg-red-100 disabled:opacity-50"
                            >
                              <Trash2 className="h-3 w-3" />
                              <span>Hapus</span>
                            </button>
                          ) : (
                            <span className="text-slate-400">-</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
      </>
      )}
    </section>
  );
};
