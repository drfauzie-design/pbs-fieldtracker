import React, { useCallback, useEffect, useMemo, useState, useTransition } from 'react';
import {
  Building2,
  Calendar,
  Check,
  CheckSquare,
  Copy,
  MapPin,
  MessageSquare,
  RefreshCw,
  Search,
  Square,
  Users,
  X,
} from 'lucide-react';
import {
  Area,
  EmployeeCategory,
  getRoleRank,
  MONITORING_SORT_OPTIONS,
  MonitoringSortBy,
  QuickPeriodMode,
  STORE_SORT_OPTIONS,
  StoreSortBy,
  SubArea,
  TransactionFilter,
  UserRole,
  WhatsAppDetailMode,
  WhatsAppGroupBy,
  WhatsAppRecapMode,
  WhatsAppReportResponse,
  WhatsAppStoreDetailMode,
} from '../types';
import { apiFetch } from '../utils/api';
import {
  detectQuickPeriodMode,
  formatDateID,
  formatRupiah,
  formatWeightKg,
  formatWeightTons,
  getQuickPeriodRange,
  getTodayDateKeyJakarta,
} from '../utils/format';
import { buildWhatsAppMonitoringReportText, formatWaPct, formatWaQtyText } from '../utils/whatsappReport';

interface WhatsAppReportPanelProps {
  viewerRole: UserRole;
  viewerAreaName?: string | null;
  areas?: Area[];
  subAreas?: SubArea[];
  initialStartDate?: string;
  initialEndDate?: string;
  initialAreaId?: string;
  initialSubAreaId?: string;
  initialLeaderId?: string;
  initialTransactionType?: TransactionFilter;
  initialSortBy?: MonitoringSortBy;
  initialRecapMode?: WhatsAppRecapMode;
  initialStoreDetailMode?: WhatsAppStoreDetailMode;
  initialStoreSearch?: string;
  initialStoreSortBy?: StoreSortBy;
  onClose?: () => void;
  onFeedback?: (fb: { type: 'ok' | 'err'; text: string }) => void;
}

export const WhatsAppReportPanel: React.FC<WhatsAppReportPanelProps> = ({
  viewerRole,
  viewerAreaName = null,
  areas = [],
  subAreas = [],
  initialStartDate,
  initialEndDate,
  initialAreaId = '',
  initialSubAreaId = '',
  initialLeaderId = '',
  initialTransactionType = 'all',
  initialSortBy = 'latest',
  initialRecapMode,
  initialStoreDetailMode = 'detail',
  initialStoreSearch = '',
  initialStoreSortBy = 'sales_desc',
  onClose,
  onFeedback,
}) => {
  const todayKey = getTodayDateKeyJakarta();
  const viewerRank = getRoleRank(viewerRole);
  const isKaryawan = viewerRole === 'Karyawan';
  const isLeader = viewerRank === 2;
  const canSelectArea = viewerRank >= 3; // ASM, RSM, NSM, Super Admin

  const [isPending, startTransition] = useTransition();
  const [draftStartDate, setDraftStartDate] = useState(initialStartDate || todayKey);
  const [draftEndDate, setDraftEndDate] = useState(initialEndDate || initialStartDate || todayKey);
  const [startDate, setStartDate] = useState(initialStartDate || todayKey);
  const [endDate, setEndDate] = useState(initialEndDate || initialStartDate || todayKey);
  const [recapMode, setRecapMode] = useState<WhatsAppRecapMode>(
    isKaryawan ? 'person' : initialRecapMode || 'combined'
  );
  const activePeriodMode: QuickPeriodMode = useMemo(
    () => detectQuickPeriodMode(draftStartDate, draftEndDate, todayKey),
    [draftStartDate, draftEndDate, todayKey]
  );
  const applyQuickPeriod = (mode: 'today' | 'weekly' | 'monthly' | 'yearly') => {
    const r = getQuickPeriodRange(mode, todayKey);
    setDraftStartDate(r.startDate);
    setDraftEndDate(r.endDate);
    startTransition(() => {
      setStartDate(r.startDate);
      setEndDate(r.endDate);
    });
  };
  const [groupBy, setGroupBy] = useState<WhatsAppGroupBy>('area');
  const [detailMode, setDetailMode] = useState<WhatsAppDetailMode>('both');
  const [areaId, setAreaId] = useState(initialAreaId || '');
  const [subAreaId, setSubAreaId] = useState(initialSubAreaId || '');
  const [leaderId] = useState(initialLeaderId || '');
  const [category, setCategory] = useState('');
  const [transactionType, setTransactionType] = useState<TransactionFilter>(
    initialTransactionType || 'all'
  );
  const [sortBy, setSortBy] = useState<MonitoringSortBy>(initialSortBy || 'latest');
  const [storeDetailMode, setStoreDetailMode] = useState<WhatsAppStoreDetailMode>(
    initialStoreDetailMode || 'detail'
  );
  const [storeSortBy, setStoreSortBy] = useState<StoreSortBy>(
    initialStoreSortBy || 'sales_desc'
  );
  const [draftStoreSearch, setDraftStoreSearch] = useState(initialStoreSearch || '');
  const [storeSearch, setStoreSearch] = useState(initialStoreSearch || '');

  const [filterByEmployees, setFilterByEmployees] = useState(false);
  const [selectedUserIds, setSelectedUserIds] = useState<number[]>([]);
  const [employeeSearch, setEmployeeSearch] = useState('');
  const [customNote, setCustomNote] = useState('');

  const [report, setReport] = useState<WhatsAppReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const filteredSubAreas = useMemo(() => {
    if (!areaId) return subAreas;
    return subAreas.filter((sa) => String(sa.areaId) === String(areaId));
  }, [subAreas, areaId]);

  useEffect(() => {
    if (draftStartDate === startDate && draftEndDate === endDate) return;
    const t = window.setTimeout(() => {
      startTransition(() => {
        setStartDate(draftStartDate);
        setEndDate(draftEndDate < draftStartDate ? draftStartDate : draftEndDate);
      });
    }, 250);
    return () => window.clearTimeout(t);
  }, [draftStartDate, draftEndDate, startDate, endDate]);

  useEffect(() => {
    if (draftStoreSearch === storeSearch) return;
    const t = window.setTimeout(() => {
      startTransition(() => {
        setStoreSearch(draftStoreSearch);
      });
    }, 250);
    return () => window.clearTimeout(t);
  }, [draftStoreSearch, storeSearch]);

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

  const loadReport = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams();
      params.set('startDate', startDate || todayKey);
      params.set('endDate', endDate || startDate || todayKey);
      params.set('recapMode', isKaryawan ? 'person' : recapMode);
      params.set('detailMode', detailMode);
      params.set('groupBy', groupBy);
      params.set('transactionType', transactionType);
      params.set('sortBy', sortBy);
      if (recapMode === 'store') {
        params.set('storeDetailMode', storeDetailMode);
        params.set('storeSortBy', storeSortBy);
        if (storeSearch.trim()) params.set('storeSearch', storeSearch.trim());
      }
      if (canSelectArea && areaId) params.set('areaId', areaId);
      if (canSelectArea && subAreaId) params.set('subAreaId', subAreaId);
      if (canSelectArea && leaderId) params.set('leaderId', leaderId);
      if (!isKaryawan && category) params.set('category', category);
      if (!isKaryawan && filterByEmployees && selectedUserIds.length > 0) {
        params.set('userIds', selectedUserIds.join(','));
      }

      const data = await apiFetch<WhatsAppReportResponse>(
        `/api/monitoring/whatsapp-report?${params.toString()}`
      );
      setReport(data);

      const validSet = new Set(data.availableEmployees.map((e) => e.id));
      setSelectedUserIds((prev) => {
        const next = prev.filter((id) => validSet.has(id));
        if (next.length === prev.length && next.every((id, i) => id === prev[i])) {
          return prev;
        }
        return next;
      });
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menyusun laporan versi WhatsApp.');
    } finally {
      setLoading(false);
    }
  }, [
    startDate,
    endDate,
    todayKey,
    isKaryawan,
    recapMode,
    detailMode,
    groupBy,
    transactionType,
    sortBy,
    storeDetailMode,
    storeSortBy,
    storeSearch,
    canSelectArea,
    areaId,
    subAreaId,
    leaderId,
    category,
    filterByEmployees,
  ]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const availableEmployees = report?.availableEmployees || [];
  const filteredEmployees = useMemo(() => {
    const q = employeeSearch.trim().toLowerCase();
    if (!q) return availableEmployees;
    return availableEmployees.filter(
      (e) =>
        e.fullName.toLowerCase().includes(q) ||
        e.employeeCategory.toLowerCase().includes(q) ||
        e.areaName.toLowerCase().includes(q)
    );
  }, [availableEmployees, employeeSearch]);

  const selectedIdSet = useMemo(() => new Set(selectedUserIds), [selectedUserIds]);

  const formattedWhatsAppText = useMemo(() => {
    if (!report) return '';
    return buildWhatsAppMonitoringReportText(report, customNote);
  }, [report, customNote]);

  const handleCopyText = async () => {
    if (!formattedWhatsAppText) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(formattedWhatsAppText);
      } else {
        const textArea = document.createElement('textarea');
        textArea.value = formattedWhatsAppText;
        textArea.style.position = 'fixed';
        textArea.style.opacity = '0';
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        document.execCommand('copy');
        document.body.removeChild(textArea);
      }
      setCopied(true);
      onFeedback?.({
        type: 'ok',
        text: 'Teks laporan WhatsApp berhasil disalin ke clipboard.',
      });
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      onFeedback?.({
        type: 'err',
        text: 'Gagal menyalin otomatis. Silakan blok teks pratinjau lalu salin manual.',
      });
    }
  };

  const toggleEmployee = (id: number) => {
    setSelectedUserIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 shadow-xs overflow-hidden">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 bg-slate-900 px-4 py-4 text-white sm:px-6">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <MessageSquare className="h-5 w-5 text-emerald-400 shrink-0" />
            <h2 className="text-base sm:text-lg font-extrabold tracking-tight">
              Laporan Monitoring Versi WhatsApp (WA)
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-slate-300">
            <span>{report?.scopeDescription || 'Memuat cakupan data...'}</span>
            {report?.subAreaLabel && report.subAreaLabel !== 'Semua Sub Area'
              ? ` · Sub Area ${report.subAreaLabel}`
              : ''}
            {isLeader && viewerAreaName ? ` · Area ${viewerAreaName}` : ''}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={loadReport}
            disabled={loading}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-bold text-white hover:bg-slate-700 disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading || isPending ? 'animate-spin' : ''}`} />
            <span>Perbarui</span>
          </button>

          <button
            type="button"
            disabled={!formattedWhatsAppText || loading}
            onClick={handleCopyText}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-extrabold text-white hover:bg-emerald-500 disabled:opacity-50 whitespace-nowrap shrink-0 transition"
          >
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            <span>{copied ? 'Tersalin!' : 'Salin Teks WA'}</span>
          </button>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup panel laporan WhatsApp"
              className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      <div className="p-4 sm:p-6 space-y-5">
        {report?.leaderAreaMissing && (
          <div className="rounded-xl border-2 border-amber-400 bg-amber-50 p-4 text-xs sm:text-sm font-semibold text-amber-950">
            Akun Leader/SPV belum ditugaskan ke Master Area atau belum memiliki bawahan. Silakan hubungi Super Admin untuk menetapkan area kerja.
          </div>
        )}

        {errorMsg && (
          <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs sm:text-sm font-bold text-red-900">
            {errorMsg}
          </div>
        )}

        {/* Quick Period Selector */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
          <div className="flex items-center gap-1.5 text-xs font-extrabold text-slate-800">
            <Calendar className="h-4 w-4 text-orange-600 shrink-0" />
            <span>Pilihan Cepat Periode:</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'today', label: 'Hari Ini' },
                { id: 'weekly', label: 'Mingguan' },
                { id: 'monthly', label: 'Bulanan' },
                { id: 'yearly', label: 'Tahunan' },
              ] as const
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => applyQuickPeriod(btn.id)}
                className={`rounded-lg border px-2.5 py-1 text-xs font-bold transition whitespace-nowrap ${
                  activePeriodMode === btn.id
                    ? 'border-orange-600 bg-orange-600 text-white'
                    : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
                }`}
              >
                {btn.label}
              </button>
            ))}
            {activePeriodMode === 'custom' && (
              <span className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-900 whitespace-nowrap">
                Rentang Kustom
              </span>
            )}
          </div>
        </div>

        {/* Controls Grid */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="block text-xs font-bold text-slate-700">Tanggal Mulai</label>
            <input
              type="date"
              value={draftStartDate}
              onChange={(e) => {
                const v = e.target.value;
                setDraftStartDate(v);
                if (draftEndDate && v > draftEndDate) setDraftEndDate(v);
              }}
              className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700">Tanggal Akhir</label>
            <input
              type="date"
              value={draftEndDate}
              min={draftStartDate}
              onChange={(e) => setDraftEndDate(e.target.value)}
              className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
            />
          </div>

          {!isKaryawan && (
            <div>
              <label className="block text-xs font-bold text-slate-700">Mode Rekap</label>
              <select
                value={recapMode}
                onChange={(e) => setRecapMode(e.target.value as WhatsAppRecapMode)}
                className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
              >
                <option value="combined">Gabungan Kelompok &amp; Per Orang</option>
                <option value="area">Per Area / Wilayah Kerja (Perbandingan &amp; Rincian)</option>
                <option value="store">Per Toko / Customer / Outlet</option>
                <option value="group">Per Kelompok / Tim / Area</option>
                <option value="person">Per Orang / Karyawan</option>
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700">
              Mode Rincian Status
            </label>
            <select
              value={detailMode}
              onChange={(e) => setDetailMode(e.target.value as WhatsAppDetailMode)}
              className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
            >
              <option value="both">Gabungan Kehadiran &amp; Omzet</option>
              <option value="attendance">Berdasarkan Kehadiran Saja</option>
              <option value="sales">Berdasarkan Omzet / Penjualan Saja</option>
            </select>
          </div>

          {!isKaryawan &&
            recapMode !== 'person' &&
            recapMode !== 'area' &&
            recapMode !== 'store' && (
              <div>
                <label className="block text-xs font-bold text-slate-700">
                  Kelompokkan Berdasarkan
                </label>
                <select
                  value={groupBy}
                  onChange={(e) => setGroupBy(e.target.value as WhatsAppGroupBy)}
                  className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
                >
                  <option value="area">Area / Wilayah</option>
                  <option value="category">Peran / Kategori Karyawan</option>
                  <option value="leader">Tim Atasan (Leader/SPV)</option>
                </select>
              </div>
            )}

          {!isKaryawan && recapMode === 'store' && (
            <>
              <div>
                <label className="block text-xs font-bold text-slate-700">
                  Tampilan Rekap Toko
                </label>
                <select
                  value={storeDetailMode}
                  onChange={(e) =>
                    setStoreDetailMode(e.target.value as WhatsAppStoreDetailMode)
                  }
                  className="mt-1 w-full min-h-[40px] rounded-xl border border-orange-300 bg-orange-50/40 px-3 text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
                >
                  <option value="detail">Detail Per Toko (Kunjungan, Tim, Omzet, Piutang)</option>
                  <option value="summary">Ringkasan Semua Toko (Padat 1 Baris/Toko)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700">
                  Urutkan Toko
                </label>
                <select
                  value={storeSortBy}
                  onChange={(e) => setStoreSortBy(e.target.value as StoreSortBy)}
                  className="mt-1 w-full min-h-[40px] rounded-xl border border-orange-300 bg-orange-50/40 px-3 text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
                >
                  {STORE_SORT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700">
                  Cari Nama Toko / Customer
                </label>
                <div className="relative mt-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={draftStoreSearch}
                    onChange={(e) => setDraftStoreSearch(e.target.value)}
                    placeholder="Semua toko atau ketik nama..."
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white pl-8 pr-7 text-sm font-medium text-slate-950 focus:border-orange-600 focus:outline-none"
                  />
                  {draftStoreSearch && (
                    <button
                      type="button"
                      onClick={() => {
                        setDraftStoreSearch('');
                        startTransition(() => setStoreSearch(''));
                      }}
                      aria-label="Hapus pencarian toko"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </>
          )}

          {canSelectArea && (
            <div>
              <label className="block text-xs font-bold text-slate-700">Area / Wilayah</label>
              <select
                value={areaId}
                onChange={(e) => {
                  const nextArea = e.target.value;
                  startTransition(() => {
                    setAreaId(nextArea);
                    if (
                      subAreaId &&
                      nextArea &&
                      !subAreas.some(
                        (sa) => String(sa.id) === String(subAreaId) && String(sa.areaId) === String(nextArea)
                      )
                    ) {
                      setSubAreaId('');
                    }
                  });
                }}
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
            </div>
          )}

          {canSelectArea && subAreas.length > 0 && (
            <div>
              <label className="block text-xs font-bold text-slate-700">Sub Area</label>
              <select
                value={subAreaId}
                onChange={(e) => startTransition(() => setSubAreaId(e.target.value))}
                className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
              >
                <option value="">Semua Sub Area</option>
                {filteredSubAreas.map((sa) => (
                  <option key={sa.id} value={String(sa.id)}>
                    {!areaId && sa.areaName ? `${sa.areaName} › ` : ''}
                    {sa.name}
                    {!sa.isActive ? ' (Nonaktif)' : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          {!isKaryawan && (
            <div>
              <label className="block text-xs font-bold text-slate-700">
                Jabatan / Peran
              </label>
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
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700">
              Jenis Transaksi
            </label>
            <select
              value={transactionType}
              onChange={(e) => setTransactionType(e.target.value as TransactionFilter)}
              className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
            >
              <option value="all">Semua (Sell In &amp; Out)</option>
              <option value="sell_in">Khusus Sell In</option>
              <option value="sell_out">Khusus Sell Out</option>
            </select>
          </div>

          {!isKaryawan && (
            <div>
              <label className="block text-xs font-bold text-slate-700">
                Urutkan Karyawan
              </label>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as MonitoringSortBy)}
                className="mt-1 w-full min-h-[40px] rounded-xl border border-orange-300 bg-orange-50/40 px-3 text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
              >
                {MONITORING_SORT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Optional multi-select specific employees */}
        {!isKaryawan && availableEmployees.length > 0 && (
          <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs font-extrabold text-slate-900 cursor-pointer">
                <input
                  type="checkbox"
                  checked={filterByEmployees}
                  onChange={(e) => setFilterByEmployees(e.target.checked)}
                  className="h-4 w-4 accent-orange-600"
                />
                <Users className="h-3.5 w-3.5 text-orange-600" />
                <span>
                  Pilih Karyawan Tertentu ({filterByEmployees && selectedUserIds.length > 0 ? `${selectedUserIds.length} dipilih` : `Semua: ${availableEmployees.length} orang`})
                </span>
              </label>

              {filterByEmployees && (
                <div className="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setSelectedUserIds(filteredEmployees.map((e) => e.id))}
                    className="font-bold text-orange-700 hover:underline"
                  >
                    Pilih Semua
                  </button>
                  <span className="text-slate-300">|</span>
                  <button
                    type="button"
                    onClick={() => setSelectedUserIds([])}
                    className="font-bold text-slate-600 hover:underline"
                  >
                    Kosongkan
                  </button>
                </div>
              )}
            </div>

            {filterByEmployees && (
              <div className="space-y-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={employeeSearch}
                    onChange={(e) => setEmployeeSearch(e.target.value)}
                    placeholder="Cari nama, peran, atau area karyawan..."
                    className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white pl-8 pr-3 text-xs text-slate-900 focus:border-orange-600 focus:outline-none"
                  />
                </div>
                <div className="grid max-h-40 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
                  {filteredEmployees.map((emp) => {
                    const checked = selectedIdSet.has(emp.id);
                    return (
                      <button
                        key={emp.id}
                        type="button"
                        onClick={() => toggleEmployee(emp.id)}
                        className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition ${
                          checked
                            ? 'border-orange-500 bg-orange-50 text-slate-950 font-bold'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {checked ? (
                          <CheckSquare className="h-3.5 w-3.5 text-orange-600 shrink-0" />
                        ) : (
                          <Square className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        )}
                        <span className="truncate">
                          {emp.fullName} ({emp.employeeCategory})
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Mandatory Attendance Summary Strip + Sales Snapshot */}
        {report && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
              <div className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="text-[11px] font-bold text-slate-600">Total Anggota Tim</div>
                <div className="mt-0.5 font-mono text-lg font-extrabold text-slate-950 tabular-nums">
                  {report.attendanceSummary.totalTeamMembers} org
                </div>
              </div>
              <div className="min-w-0 overflow-hidden rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
                <div className="text-[11px] font-bold text-emerald-900">Hadir</div>
                <div className="mt-0.5 font-mono text-lg font-extrabold text-emerald-800 tabular-nums">
                  {report.attendanceSummary.hadirMembers} org
                </div>
                {report.totalDays > 1 && (
                  <div className="font-mono text-[10px] text-emerald-700 tabular-nums">
                    {report.attendanceSummary.hadirDays} hari hadir
                  </div>
                )}
              </div>
              <div className="min-w-0 overflow-hidden rounded-xl border border-amber-200 bg-amber-50/70 p-3">
                <div className="text-[11px] font-bold text-amber-900">Izin / Sakit / Cuti</div>
                <div className="mt-0.5 font-mono text-lg font-extrabold text-amber-800 tabular-nums">
                  {report.totalDays <= 1
                    ? `${report.attendanceSummary.izinSakitCutiMembers} org`
                    : `${report.attendanceSummary.izinSakitCutiDays} hr`}
                </div>
                <div className="font-mono text-[10px] text-amber-700 tabular-nums">
                  {report.attendanceSummary.izinDays}I · {report.attendanceSummary.sakitDays}S ·{' '}
                  {report.attendanceSummary.cutiDays}C
                </div>
              </div>
              <div className="min-w-0 overflow-hidden rounded-xl border border-red-200 bg-red-50/70 p-3">
                <div className="text-[11px] font-bold text-red-900">Alpha</div>
                <div className="mt-0.5 font-mono text-lg font-extrabold text-red-800 tabular-nums">
                  {report.totalDays <= 1
                    ? `${report.attendanceSummary.alphaMembers} org`
                    : `${report.attendanceSummary.alphaDays} hr`}
                </div>
              </div>
              <div className="col-span-2 sm:col-span-1 min-w-0 overflow-hidden rounded-xl border border-slate-900 bg-slate-900 p-3 text-white">
                <div className="text-[11px] font-bold text-amber-400">% Kehadiran</div>
                <div className="mt-0.5 font-mono text-lg font-extrabold tabular-nums">
                  {formatWaPct(report.attendanceSummary.attendancePct)}
                </div>
                <div className="text-[10px] text-slate-300">
                  {report.startDate === report.endDate
                    ? formatDateID(report.startDate)
                    : `${formatDateID(report.startDate)} – ${formatDateID(report.endDate)}`}
                </div>
              </div>
            </div>

            {(detailMode === 'sales' || detailMode === 'both') && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50/60 px-4 py-3 text-xs">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 min-w-0">
                  <span className="font-extrabold text-slate-950">Omzet Periode:</span>
                  {transactionType !== 'sell_out' && (
                    <span className="font-mono font-bold text-blue-900 tabular-nums whitespace-nowrap">
                      Sell In: {formatRupiah(report.salesSummary.sellIn.amount)}
                    </span>
                  )}
                  {transactionType !== 'sell_in' && (
                    <span className="font-mono font-bold text-emerald-900 tabular-nums whitespace-nowrap">
                      Sell Out: {formatRupiah(report.salesSummary.sellOut.amount)}
                    </span>
                  )}
                  <span className="font-mono font-extrabold text-orange-800 tabular-nums whitespace-nowrap">
                    Gabungan: {formatRupiah(report.salesSummary.totalAmount)}
                  </span>
                </div>
                <div className="font-mono font-bold text-slate-700 tabular-nums whitespace-nowrap">
                  {formatWaQtyText({
                    ctnOrderQty: report.salesSummary.totalCtnOrderQty,
                    packOrderQty: report.salesSummary.totalPackOrderQty,
                    packQty: report.salesSummary.totalPackQty,
                  })}{' '}
                  · {formatWeightKg(report.salesSummary.totalWeightKg)} (
                  {formatWeightTons(report.salesSummary.totalWeightTons)})
                </div>
              </div>
            )}

            {recapMode === 'area' && (report.areaSummary || []).length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                <div className="text-xs font-extrabold text-slate-900">
                  Ringkasan Per Area ({(report.areaSummary || []).length} area)
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {(report.areaSummary || []).map((ar) => (
                    <div
                      key={ar.areaName}
                      className="rounded-lg border border-slate-200 bg-white p-2.5 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 font-extrabold text-slate-950 truncate">
                          <MapPin className="h-3.5 w-3.5 text-orange-600 shrink-0" />
                          {ar.areaName}
                        </span>
                        <span className="font-mono text-[11px] font-bold text-emerald-700 whitespace-nowrap">
                          {formatWaPct(ar.attendancePct)} Hadir
                        </span>
                      </div>
                      <div className="font-mono font-extrabold text-orange-700 tabular-nums whitespace-nowrap">
                        {formatRupiah(ar.totalAmount)}
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 font-mono">
                        <span>{formatWeightTons(ar.totalWeightTons)}</span>
                        <span>
                          Target:{' '}
                          {ar.targetAchievementPct !== null ? formatWaPct(ar.targetAchievementPct) : '—'}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {recapMode === 'store' && (report.storeSummary || []).length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-extrabold text-slate-900">
                  <span>
                    Ringkasan Per Toko / Customer ({(report.storeSummary || []).length} toko)
                  </span>
                  {(report.storeSummary || []).length > 9 && (
                    <span className="text-[11px] font-semibold text-slate-500">
                      Menampilkan 9 teratas · daftar lengkap ada di pratinjau WA
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {(report.storeSummary || []).slice(0, 9).map((st) => (
                    <div
                      key={st.storeKey}
                      className="min-w-0 overflow-hidden rounded-lg border border-slate-200 bg-white p-2.5 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 font-extrabold text-slate-950 truncate">
                          <Building2 className="h-3.5 w-3.5 text-orange-600 shrink-0" />
                          {st.storeName}
                        </span>
                        <span className="font-mono text-[11px] font-bold text-slate-700 whitespace-nowrap">
                          {st.visitCount} kunj
                        </span>
                      </div>
                      <div className="font-mono font-extrabold text-orange-700 tabular-nums whitespace-nowrap">
                        {formatRupiah(st.totalAmount)}
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 font-mono">
                        <span className="truncate">
                          {st.areaName}
                          {st.subAreaName && st.subAreaName !== '-' ? ` › ${st.subAreaName}` : ''}
                        </span>
                        <span className="whitespace-nowrap">
                          Tagih: {formatRupiah(st.totalCollectedAmount)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Optional Custom Note */}
        <div>
          <label className="block text-xs font-bold text-slate-700">
            Catatan Tambahan / Arahan Penutup (Opsional)
          </label>
          <textarea
            rows={2}
            value={customNote}
            onChange={(e) => setCustomNote(e.target.value)}
            placeholder="Contoh: Mohon tim yang belum check-in segera melapor dan percepat follow-up PO menjelang closing."
            className="mt-1 w-full rounded-xl border border-slate-300 p-3 text-xs sm:text-sm text-slate-900 focus:border-orange-600 focus:outline-none"
          />
        </div>

        {/* WhatsApp Preview Box */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wide text-slate-700">
              Pratinjau Pesan Siap Kirim ke Grup WhatsApp
            </span>
            <button
              type="button"
              disabled={!formattedWhatsAppText || loading}
              onClick={handleCopyText}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-extrabold text-white hover:bg-emerald-800 disabled:opacity-50"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? 'Berhasil Disalin!' : 'Salin Teks Laporan WA'}</span>
            </button>
          </div>

          <div className="rounded-2xl border border-emerald-200 bg-[#efeae2] p-3 sm:p-4">
            <div className="mx-auto max-w-2xl rounded-xl bg-white p-3.5 sm:p-4 shadow-xs border border-emerald-100">
              {loading && !report ? (
                <div className="py-8 text-center text-xs text-slate-500">
                  Menyusun format laporan WhatsApp...
                </div>
              ) : (
                <pre className="whitespace-pre-wrap break-words font-sans text-xs sm:text-[13px] leading-relaxed text-slate-900 max-h-[420px] overflow-y-auto">
                  {formattedWhatsAppText || 'Belum ada data untuk ditampilkan.'}
                </pre>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
