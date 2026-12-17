import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  RefreshCw,
  Search,
  Target,
} from 'lucide-react';
import {
  Area,
  EmployeeCategory,
  getRoleRank,
  TargetEvaluationEmployee,
  TargetEvaluationResponse,
  UserRole,
} from '../types';
import { apiFetch } from '../utils/api';
import {
  formatDateID,
  formatRupiah,
  formatTargetScopeLabel,
  formatWeightKg,
  formatWeightTons,
} from '../utils/format';
import { ClickableEmployeeName } from './EntityDrilldownContext';

interface TargetEvaluationPanelProps {
  viewerRole: UserRole;
  viewerAreaName?: string | null;
  areas?: Area[];
  refreshKey?: number;
  collapsible?: boolean;
  defaultCollapsed?: boolean;
  onFeedback?: (fb: { type: 'ok' | 'err'; text: string }) => void;
}

type StatusGroupTab = 'all' | 'not_achieved' | 'achieved';

export const TargetEvaluationPanel: React.FC<TargetEvaluationPanelProps> = ({
  viewerRole,
  viewerAreaName = null,
  areas = [],
  refreshKey = 0,
  collapsible = true,
  defaultCollapsed = true,
  onFeedback,
}) => {
  const [isCollapsed, setIsCollapsed] = useState<boolean>(collapsible ? defaultCollapsed : false);
  const isLeader = viewerRole === 'Leader/SPV' || viewerRole === 'Leader SPG';

  const [periodFilter, setPeriodFilter] = useState<'all' | 'harian' | 'mingguan' | 'bulanan'>('all');
  const [transactionTypeFilter, setTransactionTypeFilter] = useState<'all' | 'sell_in' | 'sell_out'>('all');
  const [areaId, setAreaId] = useState('');
  const [category, setCategory] = useState('');
  const [statusTab, setStatusTab] = useState<StatusGroupTab>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [data, setData] = useState<TargetEvaluationResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadEvaluation = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams();
      params.set('period', periodFilter);
      if (transactionTypeFilter !== 'all') params.set('transactionType', transactionTypeFilter);
      if (!isLeader && areaId) params.set('areaId', areaId);
      if (category) params.set('category', category);
      const res = await apiFetch<TargetEvaluationResponse>(
        `/api/targets/evaluation?${params.toString()}`
      );
      setData(res);
    } catch (err: any) {
      const msg = err?.message || 'Gagal memuat evaluasi pencapaian target karyawan.';
      setErrorMsg(msg);
      onFeedback?.({ type: 'err', text: msg });
    } finally {
      setLoading(false);
    }
  }, [periodFilter, transactionTypeFilter, isLeader, areaId, category, onFeedback]);

  useEffect(() => {
    loadEvaluation();
  }, [loadEvaluation, refreshKey]);

  useEffect(() => {
    const handleUpdated = () => {
      void loadEvaluation();
    };
    window.addEventListener('pbs:monitoring-updated', handleUpdated);
    return () => {
      window.removeEventListener('pbs:monitoring-updated', handleUpdated);
    };
  }, [loadEvaluation]);

  const viewerRank = getRoleRank(viewerRole);

  const categoryOptions = useMemo<EmployeeCategory[]>(() => {
    const opts: EmployeeCategory[] = [
      'Sales Representatif',
      'SPG/SPB',
      'SMD',
      'Event',
      'Kolektor',
    ];
    if (viewerRank >= 3) opts.push('Leader SPG', 'Leader/SPV');
    if (viewerRank >= 4) opts.push('Area Sales Manager');
    if (viewerRank >= 5) opts.push('Regional Sales Manager');
    if (viewerRank >= 6) opts.push('Nasional Sales Manager');
    return opts;
  }, [viewerRank]);

  const notAchievedEmployees = useMemo(
    () => (data?.employees || []).filter((e) => e.status === 'not_achieved'),
    [data]
  );

  const displayedEmployees = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (data?.employees || []).filter((emp) => {
      if (statusTab === 'achieved' && emp.status !== 'achieved') return false;
      if (statusTab === 'not_achieved' && emp.status !== 'not_achieved') return false;
      if (!q) return true;
      return (
        emp.fullName.toLowerCase().includes(q) ||
        emp.employeeCategory.toLowerCase().includes(q) ||
        emp.areaName.toLowerCase().includes(q) ||
        (emp.leaderName || '').toLowerCase().includes(q)
      );
    });
  }, [data, statusTab, searchQuery]);

  const closing = data?.closingStatus;
  const globalSummary = data?.globalSummary;

  const renderShortfallSummary = (emp: TargetEvaluationEmployee) => {
    if (!emp.hasTarget) {
      return <span className="text-xs text-slate-400">Belum ada target</span>;
    }
    if (emp.status === 'achieved') {
      return <span className="text-xs font-bold text-emerald-700">Terpenuhi (100%+)</span>;
    }
    const parts: string[] = [];
    if (emp.shortfallAmount > 0) parts.push(`Kurang ${formatRupiah(emp.shortfallAmount)}`);
    if (emp.shortfallQty > 0) parts.push(`Kurang ${emp.shortfallQty} unit`);
    if (emp.shortfallTons > 0) {
      parts.push(`Kurang ${formatWeightTons(emp.shortfallTons)} (${formatWeightKg(emp.shortfallTons * 1000)})`);
    }
    return (
      <div className="space-y-0.5 font-mono text-xs font-bold text-red-700 tabular-nums">
        {parts.length > 0 ? parts.map((p, idx) => <div key={idx}>{p}</div>) : <div>Belum tercapai</div>}
      </div>
    );
  };

  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] shadow-xs">
      {/* Header */}
      <div
        className={`flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 ${
          isCollapsed ? 'py-3' : 'border-b border-slate-200 dark:border-slate-800 py-4'
        }`}
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Target className="h-4 w-4 sm:h-5 sm:w-5 text-orange-600 shrink-0" />
            <h2 className="text-sm sm:text-base font-extrabold text-slate-950 dark:text-white">
              Evaluasi Target, Peringatan &amp; Pengelompokan Tim
            </h2>
            {data && (
              <span className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-0.5 font-mono text-[11px] font-bold text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                {data.counts.achieved} tercapai · {data.counts.notAchieved} belum
              </span>
            )}
          </div>
          {!isCollapsed && (
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
              <span>
                {isLeader
                  ? viewerAreaName
                    ? `Khusus Downline Area ${viewerAreaName}`
                    : 'Khusus Tim Downline Anda'
                  : data?.areaLabel || 'Semua Area'}
              </span>
              <span aria-hidden="true" className="mx-1.5">·</span>
              <span>{data?.categoryLabel || 'Semua Jabatan/Peran'}</span>
              <span aria-hidden="true" className="mx-1.5">·</span>
              <span>
                {transactionTypeFilter === 'sell_in'
                  ? 'Filter: Sell In'
                  : transactionTypeFilter === 'sell_out'
                  ? 'Filter: Sell Out'
                  : 'Sell In & Sell Out'}
              </span>
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!isCollapsed && (
            <button
              type="button"
              onClick={loadEvaluation}
              disabled={loading}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Muat Ulang Evaluasi</span>
            </button>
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
      {/* Closing End-of-Month Banner & Global Summary */}
      {closing && !data?.leaderAreaMissing && (
        <div
          className={`border-b px-4 py-4 sm:px-6 ${
            closing.isClosingWindow
              ? 'border-amber-300 bg-amber-50/90'
              : 'border-slate-200 bg-slate-50/70'
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5 max-w-2xl">
              <div className="flex flex-wrap items-center gap-2 text-sm font-extrabold text-slate-950">
                <Clock
                  className={`h-4 w-4 shrink-0 ${
                    closing.isClosingWindow ? 'text-red-600' : 'text-slate-700'
                  }`}
                />
                <span>
                  {closing.isClosingWindow
                    ? closing.daysRemaining === 0
                      ? `Pengingat Closing Akhir Bulan (${closing.monthLabel}) — Hari Terakhir Closing!`
                      : `Pengingat Closing Akhir Bulan (${closing.monthLabel}) — Sisa ${closing.daysRemaining} Hari (H-${closing.daysRemaining})`
                    : `Jadwal Closing ${closing.monthLabel}: ${formatDateID(closing.monthEndDateKey)} (Sisa ${closing.daysRemaining} Hari)`}
                </span>
              </div>
              <p className="text-xs text-slate-700">
                {closing.isClosingWindow
                  ? `Memasuki jendela pengingat closing (H-${closing.closingReminderDays} s.d. ${formatDateID(
                      closing.monthEndDateKey
                    )}). Segera percepat penutupan target dan rekap penjualan sebelum tutup buku.`
                  : `Pengingat closing akhir bulan akan aktif otomatis mulai H-${closing.closingReminderDays} sebelum ${formatDateID(
                      closing.monthEndDateKey
                    )}.`}
              </p>
            </div>

            {globalSummary?.hasTarget && (
              <div className="w-full lg:w-auto lg:min-w-[320px] min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                  <span className="font-bold text-slate-700">
                    Target Global {isLeader ? 'Area' : 'Tim'} ({globalSummary.period})
                  </span>
                  <span
                    className={`font-mono font-extrabold tabular-nums whitespace-nowrap shrink-0 ${
                      globalSummary.isAchieved ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {globalSummary.effectivePct}%
                  </span>
                </div>
                {globalSummary.targetAmount > 0 && (
                  <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 font-mono tabular-nums text-slate-800">
                    <span>Omzet:</span>
                    <span className="font-bold whitespace-nowrap break-keep">
                      {formatRupiah(globalSummary.actualAmount)}
                    </span>
                    <span>/</span>
                    <span className="whitespace-nowrap break-keep">
                      {formatRupiah(globalSummary.targetAmount)}
                    </span>
                    {globalSummary.shortfallAmount > 0 && (
                      <span className="font-bold text-red-700 whitespace-nowrap break-keep">
                        (Kurang {formatRupiah(globalSummary.shortfallAmount)})
                      </span>
                    )}
                  </div>
                )}
                {globalSummary.targetQty > 0 && (
                  <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 font-mono tabular-nums text-slate-800">
                    <span className="whitespace-nowrap">
                      Qty: {globalSummary.actualQty} / {globalSummary.targetQty} {globalSummary.targetQty > 0 ? 'unit' : ''}
                    </span>
                    {globalSummary.shortfallQty > 0 && (
                      <span className="font-bold text-red-700 whitespace-nowrap">
                        (Kurang {globalSummary.shortfallQty} unit)
                      </span>
                    )}
                  </div>
                )}
                {globalSummary.targetTons > 0 && (
                  <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 font-mono tabular-nums text-emerald-900">
                    <span>Tonase:</span>
                    <span className="font-bold whitespace-nowrap break-keep">
                      {formatWeightTons(globalSummary.actualTons)}
                    </span>
                    <span>/</span>
                    <span className="whitespace-nowrap break-keep">
                      {formatWeightTons(globalSummary.targetTons)}
                    </span>
                    {globalSummary.shortfallTons > 0 && (
                      <span className="font-bold text-red-700 whitespace-nowrap break-keep">
                        (Kurang {formatWeightTons(globalSummary.shortfallTons)})
                      </span>
                    )}
                  </div>
                )}
                <div className="mt-1.5 border-t border-slate-200 pt-2 flex flex-col gap-1.5 font-mono text-[11px] tabular-nums">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg border border-blue-200 bg-blue-50/70 px-2.5 py-1 text-blue-900">
                    <span className="font-sans font-extrabold uppercase text-[10px] tracking-wide whitespace-nowrap">Sell In:</span>
                    <span className="font-bold whitespace-nowrap break-keep">{formatRupiah(globalSummary.sellInAmount ?? 0)}</span>
                    <span aria-hidden="true" className="text-blue-400">·</span>
                    <span className="whitespace-nowrap">{globalSummary.sellInQty ?? 0} pack</span>
                    <span aria-hidden="true" className="text-blue-400">·</span>
                    <span className="whitespace-nowrap">{formatWeightTons(globalSummary.sellInTons ?? 0)}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-2.5 py-1 text-emerald-900">
                    <span className="font-sans font-extrabold uppercase text-[10px] tracking-wide whitespace-nowrap">Sell Out:</span>
                    <span className="font-bold whitespace-nowrap break-keep">{formatRupiah(globalSummary.sellOutAmount ?? 0)}</span>
                    <span aria-hidden="true" className="text-emerald-400">·</span>
                    <span className="whitespace-nowrap">{globalSummary.sellOutQty ?? 0} pack</span>
                    <span aria-hidden="true" className="text-emerald-400">·</span>
                    <span className="whitespace-nowrap">{formatWeightTons(globalSummary.sellOutTons ?? 0)}</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Leader / ASM missing area notice */}
      {data?.leaderAreaMissing && (
        <div className="m-4 sm:m-6 rounded-xl border border-amber-400 bg-amber-50 px-4 py-4 text-xs sm:text-sm font-semibold text-amber-950">
          Area kerja {viewerRole} belum ditetapkan oleh Super Admin. Evaluasi target bawahan akan muncul setelah Super Admin menetapkan area kerja atau tim bawahan Anda.
        </div>
      )}

      {/* Alert List: Employees Not Yet Achieving Target */}
      {!data?.leaderAreaMissing && notAchievedEmployees.length > 0 && (
        <div className="target-alert-surface mx-4 mt-4 sm:mx-6 rounded-xl border-2 border-[#991b1b] bg-[#ffffff] p-4 space-y-3 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="target-alert-heading flex items-center gap-2 text-xs sm:text-sm font-extrabold text-[#991b1b]">
              <AlertTriangle className="target-alert-icon h-4 w-4 text-[#991b1b] shrink-0" />
              <span>
                Pemberitahuan: {notAchievedEmployees.length} Karyawan Belum Mencapai Target
                {closing?.isClosingWindow ? ' — Menjelang Closing / Perlu Percepatan' : ''}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setStatusTab('not_achieved')}
              className="target-alert-cta inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[#991b1b] px-3 py-1.5 text-xs font-extrabold text-[#ffffff] hover:bg-[#7f1d1d] transition whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
            >
              Fokuskan Daftar Belum Tercapai →
            </button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {notAchievedEmployees.slice(0, 6).map((emp) => (
              <div
                key={`alert-${emp.userId}`}
                className="target-alert-item rounded-lg border border-[#b91c1c]/40 bg-[#ffffff] px-3 py-2 text-xs space-y-1 shadow-2xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <ClickableEmployeeName
                    userId={emp.userId}
                    name={emp.fullName}
                    className="target-alert-emp-name font-extrabold text-[#0f172a] truncate max-w-full"
                  />
                  <span className="target-alert-pct font-mono font-extrabold text-[#991b1b] tabular-nums shrink-0">
                    {emp.effectivePct}%
                  </span>
                </div>
                <div className="target-alert-meta text-[11px] font-medium text-[#475569]">
                  {emp.employeeCategory}
                  {emp.areaName && emp.areaName !== '-' ? ` · ${emp.areaName}` : ''}
                  {emp.isClosingUrgent ? ' · Perlu Percepatan Closing' : ''}
                </div>
                <div className="target-alert-shortfall">
                  {renderShortfallSummary(emp)}
                </div>
              </div>
            ))}
          </div>
          {notAchievedEmployees.length > 6 && (
            <p className="target-alert-footnote text-[11px] font-bold text-[#991b1b]">
              Dan {notAchievedEmployees.length - 6} karyawan lainnya pada tab &quot;Tidak Mencapai Target&quot; di bawah.
            </p>
          )}
        </div>
      )}

      {!data?.leaderAreaMissing && (
        <div className="p-4 sm:p-6 space-y-4">
          {/* Filters + Group Tabs */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <label className="block text-xs font-bold text-slate-700">Periode Target</label>
              <select
                value={periodFilter}
                onChange={(e) => setPeriodFilter(e.target.value as any)}
                className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
              >
                <option value="all">Semua Periode</option>
                <option value="harian">Harian</option>
                <option value="mingguan">Mingguan</option>
                <option value="bulanan">Bulanan</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700">Jenis Transaksi</label>
              <select
                value={transactionTypeFilter}
                onChange={(e) =>
                  setTransactionTypeFilter(e.target.value as 'all' | 'sell_in' | 'sell_out')
                }
                className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
              >
                <option value="all">Semua (Sell In &amp; Out)</option>
                <option value="sell_in">Hanya Sell In</option>
                <option value="sell_out">Hanya Sell Out</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700">Area / Wilayah</label>
              {isLeader ? (
                <div className="mt-1 flex min-h-[40px] items-center rounded-xl border border-slate-200 bg-slate-100 px-3 text-sm font-semibold text-slate-700">
                  {viewerAreaName ? `Area ${viewerAreaName}` : 'Area Wilayah Anda'}
                </div>
              ) : (
                <select
                  value={areaId}
                  onChange={(e) => setAreaId(e.target.value)}
                  className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
                >
                  <option value="">Semua Area</option>
                  {areas.map((a) => (
                    <option key={a.id} value={String(a.id)}>
                      {a.name}
                      {!a.isActive ? ' (Nonaktif)' : ''}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700">Jabatan / Peran</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
              >
                <option value="">Semua Jabatan/Peran</option>
                {categoryOptions.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700">Cari Karyawan</label>
              <div className="relative mt-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Nama / area / jabatan..."
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm font-medium text-slate-950 focus:border-orange-600 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Grouping Tabs: Semua Karyawan | Mencapai Target | Tidak Mencapai Target */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3">
            <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setStatusTab('all')}
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-bold transition whitespace-nowrap shrink-0 ${
                  statusTab === 'all'
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-700 hover:text-slate-950'
                }`}
              >
                <span>Semua Karyawan</span>
                <span className="font-mono tabular-nums opacity-85">({data?.counts.all ?? 0})</span>
              </button>

              <button
                type="button"
                onClick={() => setStatusTab('achieved')}
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-bold transition whitespace-nowrap shrink-0 ${
                  statusTab === 'achieved'
                    ? 'bg-emerald-700 text-white shadow-xs'
                    : 'text-emerald-800 hover:bg-emerald-50'
                }`}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Mencapai Target</span>
                <span className="font-mono tabular-nums">({data?.counts.achieved ?? 0})</span>
              </button>

              <button
                type="button"
                onClick={() => setStatusTab('not_achieved')}
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-bold transition whitespace-nowrap shrink-0 ${
                  statusTab === 'not_achieved'
                    ? 'bg-red-700 text-white shadow-xs'
                    : 'text-red-800 hover:bg-red-50'
                }`}
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                <span>Tidak Mencapai Target</span>
                <span className="font-mono tabular-nums">({data?.counts.notAchieved ?? 0})</span>
              </button>
            </div>

            {(data?.counts.noTarget ?? 0) > 0 && (
              <span className="text-xs text-slate-500">
                {data?.counts.noTarget} karyawan belum memiliki target spesifik pada periode ini
              </span>
            )}
          </div>

          {errorMsg && (
            <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs font-bold text-red-900">
              {errorMsg}
            </div>
          )}

          {/* Evaluation Table */}
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs sm:text-sm">
              <thead className="bg-slate-900 text-white">
                <tr>
                  <th className="px-3.5 py-3 font-bold whitespace-nowrap">Nama Karyawan</th>
                  <th className="px-3.5 py-3 font-bold whitespace-nowrap">Status Pencapaian</th>
                  <th className="px-3.5 py-3 font-bold">Rincian Target vs Realisasi</th>
                  <th className="px-3.5 py-3 font-bold whitespace-nowrap">Selisih Kekurangan</th>
                  <th className="px-3.5 py-3 font-bold whitespace-nowrap text-right">
                    Pencapaian
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {loading && !data ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                      Memuat evaluasi pencapaian target...
                    </td>
                  </tr>
                ) : displayedEmployees.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                      Tidak ada karyawan pada kelompok dan filter ini.
                    </td>
                  </tr>
                ) : (
                  displayedEmployees.map((emp) => (
                    <tr key={emp.userId} className="hover:bg-slate-50 align-top">
                      <td className="px-3.5 py-3 whitespace-nowrap">
                        <div className="font-bold text-slate-950">
                          <ClickableEmployeeName
                            userId={emp.userId}
                            name={emp.fullName}
                            className="font-bold"
                          />
                        </div>
                        <div className="text-xs text-slate-600">
                          {emp.employeeCategory}
                          {emp.areaName && emp.areaName !== '-' ? ` · ${emp.areaName}` : ''}
                          {emp.leaderName ? ` · SPV: ${emp.leaderName}` : ''}
                        </div>
                      </td>

                      <td className="px-3.5 py-3 whitespace-nowrap">
                        {emp.status === 'achieved' ? (
                          <div className="inline-flex items-center gap-1.5 text-xs font-extrabold text-emerald-700">
                            <CheckCircle2 className="h-4 w-4 shrink-0" />
                            <span>Mencapai Target</span>
                          </div>
                        ) : emp.status === 'not_achieved' ? (
                          <div className="space-y-0.5">
                            <div
                              className={`inline-flex items-center gap-1.5 text-xs font-extrabold ${
                                emp.isClosingUrgent ? 'text-red-700' : 'text-amber-700'
                              }`}
                            >
                              <AlertTriangle className="h-4 w-4 shrink-0" />
                              <span>
                                {emp.isClosingUrgent
                                  ? 'Menjelang Closing / Perlu Percepatan'
                                  : 'Belum Mencapai Target'}
                              </span>
                            </div>
                            {emp.isClosingUrgent && closing && (
                              <div className="text-[11px] font-mono text-red-700 tabular-nums">
                                Sisa {closing.daysRemaining} hari menuju closing
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">Belum Ada Target Spesifik</span>
                        )}
                      </td>

                      <td className="px-3.5 py-3 min-w-[300px]">
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums">
                            <span className="inline-flex flex-wrap items-center gap-x-1.5 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-blue-950 whitespace-nowrap">
                              <strong className="font-sans">Sell In:</strong>{' '}
                              <span className="font-bold">{formatRupiah(emp.sellInAmount ?? 0)}</span> ·{' '}
                              <span>{emp.sellInQty ?? 0} pack</span> ·{' '}
                              <span>{formatWeightTons(emp.sellInTons ?? 0)}</span>
                            </span>
                            <span className="inline-flex flex-wrap items-center gap-x-1.5 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-emerald-950 whitespace-nowrap">
                              <strong className="font-sans">Sell Out:</strong>{' '}
                              <span className="font-bold">{formatRupiah(emp.sellOutAmount ?? 0)}</span> ·{' '}
                              <span>{emp.sellOutQty ?? 0} pack</span> ·{' '}
                              <span>{formatWeightTons(emp.sellOutTons ?? 0)}</span>
                            </span>
                          </div>
                          {!emp.hasTarget ? (
                            <span className="text-xs text-slate-400">Belum ada target spesifik</span>
                          ) : (
                            emp.targets.map((t) => (
                              <div
                                key={t.id}
                                className="rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-xs space-y-0.5"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="font-bold text-slate-800">
                                      {t.period} · {formatTargetScopeLabel(t)}
                                    </span>
                                    {t.transactionType && t.transactionType !== 'all' && (
                                      <span
                                        className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${
                                          t.transactionType === 'sell_in'
                                            ? 'border-blue-200 bg-blue-50 text-blue-800'
                                            : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                        }`}
                                      >
                                        {t.transactionType === 'sell_in' ? 'Sell In' : 'Sell Out'}
                                      </span>
                                    )}
                                  </div>
                                  <span
                                    className={`font-mono font-extrabold tabular-nums whitespace-nowrap shrink-0 ${
                                      t.isAchieved ? 'text-emerald-700' : 'text-red-700'
                                    }`}
                                  >
                                    {t.effectivePct ?? 0}%
                                  </span>
                                </div>
                                <div className="flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[11px] text-slate-700 tabular-nums">
                                  {t.targetAmount > 0 && (
                                    <span className="whitespace-nowrap break-keep">
                                      Omzet: {formatRupiah(t.actualAmount)} /{' '}
                                      {formatRupiah(t.targetAmount)}
                                    </span>
                                  )}
                                  {t.targetQty > 0 && (
                                    <span className="whitespace-nowrap">
                                      Qty: {t.actualQty} / {t.targetQty} {t.productUnit || 'unit'}
                                    </span>
                                  )}
                                  {(t.targetTons ?? 0) > 0 && (
                                    <span className="text-emerald-800 font-bold whitespace-nowrap break-keep">
                                      Tonase: {formatWeightTons(t.actualTons ?? 0)} (
                                      {formatWeightKg(t.actualKg ?? 0)}) /{' '}
                                      {formatWeightTons(t.targetTons ?? 0)}
                                    </span>
                                  )}
                                </div>
                              </div>
                            ))
                          )}
                        </div>
                      </td>

                      <td className="px-3.5 py-3 whitespace-nowrap">
                        {renderShortfallSummary(emp)}
                      </td>

                      <td className="px-3.5 py-3 text-right whitespace-nowrap">
                        {!emp.hasTarget ? (
                          <span className="font-mono text-xs text-slate-400 tabular-nums">-</span>
                        ) : (
                          <div className="inline-flex flex-col items-end gap-1 min-w-[90px]">
                            <span
                              className={`font-mono text-sm font-extrabold tabular-nums ${
                                emp.status === 'achieved'
                                  ? 'text-emerald-700'
                                  : emp.isClosingUrgent
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {emp.effectivePct}%
                            </span>
                            <div className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-200">
                              <div
                                className={`h-full rounded-full ${
                                  emp.status === 'achieved'
                                    ? 'bg-emerald-600'
                                    : emp.isClosingUrgent
                                    ? 'bg-red-600'
                                    : 'bg-amber-500'
                                }`}
                                style={{ width: `${Math.min(100, emp.effectivePct)}%` }}
                              />
                            </div>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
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
