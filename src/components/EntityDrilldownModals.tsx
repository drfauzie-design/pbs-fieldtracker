import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Image as ImageIcon,
  MapPin,
  Phone,
  RefreshCw,
  ShieldCheck,
  Store,
  User as UserIcon,
  X,
} from 'lucide-react';
import {
  EmployeeRecapResponse,
  getRoleDisplayLabel,
  LightboxPhoto,
  NOO_REGISTRATION_STATUS_LABELS,
  StoreDetailResponse,
  TimeSortOrder,
} from '../types';
import { apiFetch } from '../utils/api';
import {
  copyTextToClipboard,
  detectRollingDatePreset,
  formatDateID,
  formatRupiah,
  formatTimeWIB,
  formatWeightKg,
  formatWeightTons,
  getRollingDateRange,
} from '../utils/format';
import {
  buildEmployeeRecapSummaryText,
  buildStoreDetailSummaryText,
  downloadEmployeeRecapCsv,
  downloadEmployeeRecapExcel,
  downloadStoreDetailCsv,
  downloadStoreDetailExcel,
} from '../services/excelExport';

export interface StoreDrilldownTarget {
  storeName: string;
  customerId?: number | null;
  nooId?: number | null;
  spreadingId?: number | null;
  startDate?: string;
  endDate?: string;
  allTime?: boolean;
  sortOrder?: TimeSortOrder;
}

export interface EmployeeDrilldownTarget {
  userId: number;
  userName?: string;
  startDate?: string;
  endDate?: string;
  allTime?: boolean;
  sortOrder?: TimeSortOrder;
}

function toSafeWaHref(phone: string | null | undefined): string | null {
  const digits = String(phone || '').replace(/\D+/g, '');
  if (digits.length < 8) return null;
  const normalized = digits.startsWith('0')
    ? `62${digits.slice(1)}`
    : digits.startsWith('62')
    ? digits
    : `62${digits}`;
  return `https://wa.me/${normalized}`;
}

function toSafeMapsHref(lat: number | null | undefined, lng: number | null | undefined): string | null {
  if (lat === null || lat === undefined || lng === null || lng === undefined) return null;
  const nLat = Number(lat);
  const nLng = Number(lng);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) return null;
  return `https://www.google.com/maps?q=${encodeURIComponent(`${nLat},${nLng}`)}`;
}

interface FilterBarProps {
  startDate: string;
  endDate: string;
  allTime: boolean;
  sortOrder: TimeSortOrder;
  loading: boolean;
  onApplyPreset: (preset: 'today' | '7d' | '30d' | 'all') => void;
  onStartDateChange: (val: string) => void;
  onEndDateChange: (val: string) => void;
  onSortOrderChange: (val: TimeSortOrder) => void;
  onRefresh: () => void;
}

const ModalDateSortBar: React.FC<FilterBarProps> = ({
  startDate,
  endDate,
  allTime,
  sortOrder,
  loading,
  onApplyPreset,
  onStartDateChange,
  onEndDateChange,
  onSortOrderChange,
  onRefresh,
}) => {
  const activePreset = detectRollingDatePreset(startDate, endDate, allTime);
  return (
    <div className="border-b border-slate-200 bg-slate-50/90 px-4 py-2.5 sm:px-5 space-y-2 dark:border-slate-800 dark:bg-slate-900/90">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 overflow-x-auto max-w-full rounded-lg bg-slate-200/70 dark:bg-slate-800 p-0.5">
          {(
            [
              { id: 'today', label: 'Hari Ini' },
              { id: '7d', label: '7 Hari' },
              { id: '30d', label: '30 Hari' },
              { id: 'all', label: 'Semua' },
            ] as const
          ).map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => onApplyPreset(p.id)}
              className={`min-h-[30px] rounded-md px-2.5 py-1 text-[11px] font-bold transition whitespace-nowrap shrink-0 ${
                activePreset === p.id
                  ? 'bg-slate-900 text-white dark:bg-orange-600'
                  : 'text-slate-700 hover:text-slate-950 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
          <span>Segarkan</span>
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <div className="min-w-0">
          <label className="block text-[10px] font-bold text-slate-600 dark:text-slate-400 mb-0.5">
            Tanggal Mulai
          </label>
          <input
            type="date"
            value={allTime ? '' : startDate}
            onChange={(e) => onStartDateChange(e.target.value)}
            className="w-full min-h-[34px] rounded-lg border border-slate-300 bg-white px-2 font-mono text-[11px] font-semibold text-slate-900 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
        </div>
        <div className="min-w-0">
          <label className="block text-[10px] font-bold text-slate-600 dark:text-slate-400 mb-0.5">
            Tanggal Akhir
          </label>
          <input
            type="date"
            value={allTime ? '' : endDate}
            onChange={(e) => onEndDateChange(e.target.value)}
            className="w-full min-h-[34px] rounded-lg border border-slate-300 bg-white px-2 font-mono text-[11px] font-semibold text-slate-900 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
        </div>
        <div className="col-span-2 sm:col-span-1 min-w-0">
          <label className="flex items-center gap-1 text-[10px] font-bold text-slate-600 dark:text-slate-400 mb-0.5">
            <ArrowUpDown className="h-3 w-3 text-orange-600 shrink-0" />
            <span>Urutkan Waktu</span>
          </label>
          <select
            value={sortOrder}
            onChange={(e) => onSortOrderChange(e.target.value as TimeSortOrder)}
            className="w-full min-h-[34px] rounded-lg border border-slate-300 bg-white px-2 text-[11px] font-bold text-slate-900 focus:border-orange-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          >
            <option value="desc">Terbaru ke Terlama</option>
            <option value="asc">Terlama ke Terbaru</option>
          </select>
        </div>
      </div>
    </div>
  );
};

interface StoreDetailModalProps {
  target: StoreDrilldownTarget;
  canGoBack?: boolean;
  onGoBack?: () => void;
  onClose: () => void;
  onOpenPhoto: (photo: LightboxPhoto) => void;
  onOpenEmployee: (emp: EmployeeDrilldownTarget) => void;
}

export const StoreDetailModal: React.FC<StoreDetailModalProps> = ({
  target,
  canGoBack,
  onGoBack,
  onClose,
  onOpenPhoto,
  onOpenEmployee,
}) => {
  const initialAllTime = target.allTime ?? (!target.startDate && !target.endDate);
  const [startDate, setStartDate] = useState(initialAllTime ? '' : target.startDate || '');
  const [endDate, setEndDate] = useState(
    initialAllTime ? '' : target.endDate || target.startDate || ''
  );
  const [allTime, setAllTime] = useState(initialAllTime);
  const [sortOrder, setSortOrder] = useState<TimeSortOrder>(target.sortOrder || 'desc');
  const [kindFilter, setKindFilter] = useState<string>('all');

  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [data, setData] = useState<StoreDetailResponse | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<'idle' | 'copied' | 'exported'>('idle');
  const [exportToast, setExportToast] = useState<string | null>(null);

  useEffect(() => {
    const nextAllTime = target.allTime ?? (!target.startDate && !target.endDate);
    setAllTime(nextAllTime);
    setStartDate(nextAllTime ? '' : target.startDate || '');
    setEndDate(nextAllTime ? '' : target.endDate || target.startDate || '');
    setSortOrder(target.sortOrder || 'desc');
    setKindFilter('all');
  }, [
    target.storeName,
    target.customerId,
    target.nooId,
    target.spreadingId,
    target.startDate,
    target.endDate,
    target.allTime,
    target.sortOrder,
  ]);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams();
      if (target.storeName) params.set('storeName', target.storeName);
      if (target.customerId) params.set('customerId', String(target.customerId));
      if (target.nooId) params.set('nooId', String(target.nooId));
      if (target.spreadingId) params.set('spreadingId', String(target.spreadingId));
      if (allTime || !startDate) {
        params.set('allTime', '1');
      } else {
        params.set('startDate', startDate);
        params.set('endDate', endDate || startDate);
      }
      params.set('sortOrder', sortOrder);

      const res = await apiFetch<StoreDetailResponse>(`/api/drilldown/store?${params.toString()}`);
      setData(res);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal memuat detail toko.');
    } finally {
      setLoading(false);
    }
  }, [target.storeName, target.customerId, target.nooId, target.spreadingId, startDate, endDate, allTime, sortOrder]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const filteredActivities = useMemo(() => {
    const list = data?.activities || [];
    if (kindFilter === 'all') return list;
    if (kindFilter === 'sales') {
      return list.filter(
        (a) =>
          a.sourceKind === 'sales_rep_po' ||
          a.sourceKind === 'sales_rep_offer' ||
          a.sourceKind === 'sales_rep_noo' ||
          a.sourceKind === 'sales_item'
      );
    }
    return list.filter((a) => a.sourceKind === kindFilter);
  }, [data?.activities, kindFilter]);

  const handleApplyPreset = (preset: 'today' | '7d' | '30d' | 'all') => {
    const r = getRollingDateRange(preset);
    setAllTime(r.allTime);
    setStartDate(r.startDate);
    setEndDate(r.endDate);
  };

  const handleCopySummary = async () => {
    if (!data) return;
    const text = buildStoreDetailSummaryText(data);
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopyFeedback('copied');
      setExportToast('Ringkasan detail toko berhasil disalin ke clipboard.');
      window.setTimeout(() => {
        setCopyFeedback('idle');
        setExportToast(null);
      }, 2400);
    }
  };

  const handleDownloadExcel = () => {
    if (!data) return;
    const fname = downloadStoreDetailExcel(data);
    setExportToast(`Excel diunduh: ${fname}`);
    window.setTimeout(() => setExportToast(null), 2600);
  };

  const handleDownloadCsv = () => {
    if (!data) return;
    const fname = downloadStoreDetailCsv(data);
    setExportToast(`CSV diunduh: ${fname}`);
    window.setTimeout(() => setExportToast(null), 2600);
  };

  const profile = data?.profile;
  const summary = data?.summary;
  const waHref = toSafeWaHref(profile?.phone);
  const mapsHref = toSafeMapsHref(profile?.lat, profile?.lng);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-2 sm:p-4 overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="my-auto flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3.5 sm:px-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              {canGoBack && onGoBack && (
                <button
                  type="button"
                  onClick={onGoBack}
                  aria-label="Kembali"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 shrink-0"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
              )}
              <Store className="h-5 w-5 text-orange-600 shrink-0" />
              <h2 className="text-base sm:text-lg font-extrabold text-slate-950 truncate">
                {profile?.storeName || target.storeName || 'Detail Toko'}
              </h2>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] sm:text-xs text-slate-600">
              <span className="font-semibold text-slate-800">
                {profile?.categoryLabel || 'Memuat profil toko...'}
              </span>
              {profile?.customerCode && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono font-bold text-slate-700">{profile.customerCode}</span>
                </>
              )}
              {profile?.areaName && profile.areaName !== '-' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    {profile.areaName}
                    {profile.subAreaName ? ` › ${profile.subAreaName}` : ''}
                  </span>
                </>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup Detail Toko"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-950 shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Action Toolbar: Excel / CSV / Copy Summary */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2 sm:px-5">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-600 min-w-0">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
            <span className="truncate">{data?.scopeDescription || 'Memverifikasi cakupan akses...'}</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={!data || loading}
              onClick={handleDownloadExcel}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-emerald-600 bg-emerald-50 px-2.5 py-1 text-[11px] font-extrabold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>Excel (.xlsx)</span>
            </button>
            <button
              type="button"
              disabled={!data || loading}
              onClick={handleDownloadCsv}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-800 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              <span>CSV</span>
            </button>
            <button
              type="button"
              disabled={!data || loading}
              onClick={() => void handleCopySummary()}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1 text-[11px] font-extrabold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {copyFeedback === 'copied' ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Tersalin</span>
                </>
              ) : (
                <>
                  <ClipboardCopy className="h-3.5 w-3.5 text-amber-400" />
                  <span>Salin Ringkasan</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Date Range & Sort Bar */}
        <ModalDateSortBar
          startDate={startDate}
          endDate={endDate}
          allTime={allTime}
          sortOrder={sortOrder}
          loading={loading}
          onApplyPreset={handleApplyPreset}
          onStartDateChange={(val) => {
            setAllTime(!val);
            setStartDate(val);
            if (val && (!endDate || endDate < val)) setEndDate(val);
          }}
          onEndDateChange={(val) => {
            setAllTime(!val && !startDate);
            setEndDate(val);
            if (val && (!startDate || startDate > val)) setStartDate(val);
          }}
          onSortOrderChange={setSortOrder}
          onRefresh={() => void loadDetail()}
        />

        {exportToast && (
          <div className="border-b border-emerald-200 bg-emerald-50 px-4 py-1.5 text-xs font-bold text-emerald-900 sm:px-5">
            {exportToast}
          </div>
        )}

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {errorMsg && (
            <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs font-bold text-red-900">
              {errorMsg}
            </div>
          )}

          {loading && !data ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-20 animate-pulse rounded-xl bg-slate-100" />
                ))}
              </div>
              <div className="h-32 animate-pulse rounded-xl bg-slate-100" />
              <div className="h-44 animate-pulse rounded-xl bg-slate-100" />
            </div>
          ) : data && profile && summary ? (
            <>
              {/* 4-Card KPI Strip */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <div className="text-[11px] font-semibold text-slate-600">Total Omzet</div>
                  <div className="mt-0.5 font-mono text-sm sm:text-base font-extrabold text-orange-700 tabular-nums">
                    {formatRupiah(summary.totalAmount)}
                  </div>
                  <div className="mt-0.5 text-[10px] font-mono text-slate-500 tabular-nums">
                    In {formatRupiah(summary.sellInAmount)} · Out {formatRupiah(summary.sellOutAmount)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <div className="text-[11px] font-semibold text-slate-600">Qty &amp; Tonase</div>
                  <div className="mt-0.5 font-mono text-sm sm:text-base font-extrabold text-slate-950 tabular-nums">
                    {summary.totalQty} pack
                  </div>
                  <div className="mt-0.5 text-[10px] font-mono text-slate-500 tabular-nums">
                    {formatWeightKg(summary.totalWeightKg)} · {formatWeightTons(summary.totalWeightTons)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <div className="text-[11px] font-semibold text-slate-600">Aktivitas &amp; PO</div>
                  <div className="mt-0.5 font-mono text-sm sm:text-base font-extrabold text-slate-950 tabular-nums">
                    {data.activities.length} catatan
                  </div>
                  <div className="mt-0.5 text-[10px] text-slate-500 tabular-nums">
                    PO: {summary.poCount} · Tawar: {summary.offerCount} · Harian: {summary.dailyReportCount}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <div className="text-[11px] font-semibold text-slate-600">Penagihan Kolektor</div>
                  <div className="mt-0.5 font-mono text-sm sm:text-base font-extrabold text-emerald-700 tabular-nums">
                    {formatRupiah(summary.totalCollectedAmount)}
                  </div>
                  <div className="mt-0.5 text-[10px] font-mono text-slate-500 tabular-nums">
                    {summary.collectionCount}x tagih · Sisa {formatRupiah(summary.totalRemainingAmount)}
                  </div>
                </div>
              </div>

              {/* Store Profile Info */}
              <section className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 sm:p-4 space-y-3">
                <h3 className="text-xs font-extrabold text-slate-900">Profil Toko / Outlet</h3>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 text-xs">
                  <div>
                    <div className="text-[10px] font-bold text-slate-500">Pemilik / PIC</div>
                    <div className="font-bold text-slate-900">{profile.ownerName || '-'}</div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold text-slate-500">No. HP / WhatsApp</div>
                    <div className="font-mono font-bold text-slate-900 flex items-center gap-2">
                      <span>{profile.phone || '-'}</span>
                      {waHref && (
                        <a
                          href={waHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-sans text-[11px] font-extrabold text-emerald-700 hover:underline inline-flex items-center gap-0.5"
                        >
                          <Phone className="h-3 w-3" />
                          <span>WA</span>
                        </a>
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold text-slate-500">Koordinat GPS</div>
                    <div className="font-mono text-[11px] font-semibold text-slate-800 flex items-center gap-2">
                      {profile.lat !== null && profile.lng !== null ? (
                        <>
                          <span>
                            {profile.lat.toFixed(5)}, {profile.lng.toFixed(5)}
                          </span>
                          {mapsHref && (
                            <a
                              href={mapsHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-sans font-extrabold text-blue-700 hover:underline inline-flex items-center gap-0.5"
                            >
                              <MapPin className="h-3 w-3" />
                              <span>Peta</span>
                            </a>
                          )}
                        </>
                      ) : (
                        <span>-</span>
                      )}
                    </div>
                  </div>
                  <div className="sm:col-span-2 lg:col-span-3">
                    <div className="text-[10px] font-bold text-slate-500">Alamat Lengkap</div>
                    <div className="font-medium text-slate-800">{profile.address || '-'}</div>
                  </div>
                </div>

                {/* NOO Checklist & Registration Info (strictly gated by hierarchy) */}
                {profile.nooInfo && (
                  <div className="border-t border-slate-200 pt-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="font-extrabold text-slate-900">
                        Status Registrasi NOO:{' '}
                        <span
                          className={
                            profile.nooInfo.registrationStatus === 'telah_disetujui'
                              ? 'text-emerald-700'
                              : 'text-amber-700'
                          }
                        >
                          {NOO_REGISTRATION_STATUS_LABELS[profile.nooInfo.registrationStatus]}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600">
                        Diajukan oleh:{' '}
                        {profile.nooInfo.createdByUserId ? (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenEmployee({
                                userId: profile.nooInfo!.createdByUserId!,
                                userName: profile.nooInfo!.createdByName,
                                startDate,
                                endDate,
                                allTime,
                                sortOrder,
                              })
                            }
                            className="font-bold text-blue-800 hover:underline cursor-pointer"
                          >
                            {profile.nooInfo.createdByName}
                          </button>
                        ) : (
                          <span className="font-bold text-slate-800">
                            {profile.nooInfo.createdByName}
                          </span>
                        )}
                        {profile.nooInfo.createdByLeaderName
                          ? ` · Atasan: ${profile.nooInfo.createdByLeaderName}`
                          : ''}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 text-[11px]">
                      {(
                        [
                          { label: 'Mengisi Form', ok: profile.nooInfo.formFilled },
                          { label: 'KTP', ok: profile.nooInfo.ktpCompleted },
                          { label: 'NPWP', ok: profile.nooInfo.npwpCompleted },
                          { label: 'SIUP (Opsional)', ok: profile.nooInfo.siupCompleted },
                        ] as const
                      ).map((chk) => (
                        <div
                          key={chk.label}
                          className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-bold ${
                            chk.ok
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                              : 'border-slate-200 bg-white text-slate-500'
                          }`}
                        >
                          <CheckCircle2
                            className={`h-3.5 w-3.5 shrink-0 ${
                              chk.ok ? 'text-emerald-600' : 'text-slate-300'
                            }`}
                          />
                          <span className="truncate">{chk.label}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Spreading Info */}
                {profile.spreadingInfo && (
                  <div className="border-t border-slate-200 pt-2.5 text-xs space-y-1">
                    <div className="font-bold text-slate-800">
                      Data Spreading ({profile.spreadingInfo.placeType})
                    </div>
                    {profile.spreadingInfo.productsText && (
                      <div className="text-slate-700">
                        Produk: <span className="font-semibold">{profile.spreadingInfo.productsText}</span>
                      </div>
                    )}
                    {profile.spreadingInfo.spreadingNotes && (
                      <div className="text-slate-600">{profile.spreadingInfo.spreadingNotes}</div>
                    )}
                  </div>
                )}

                {/* Handled By Team */}
                {summary.handledByUsers.length > 0 && (
                  <div className="border-t border-slate-200 pt-2.5 text-xs">
                    <span className="font-bold text-slate-700">Tim Penangan ({summary.handledByUsers.length}): </span>
                    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
                      {summary.handledByUsers.map((u, idx) => (
                        <React.Fragment key={u.userId}>
                          {idx > 0 && <span className="text-slate-300">·</span>}
                          <button
                            type="button"
                            onClick={() =>
                              onOpenEmployee({
                                userId: u.userId,
                                userName: u.fullName,
                                startDate,
                                endDate,
                                allTime,
                                sortOrder,
                              })
                            }
                            className="font-bold text-blue-800 hover:underline cursor-pointer"
                          >
                            {u.fullName}{' '}
                            <span className="font-normal text-slate-500">({u.employeeCategory})</span>
                          </button>
                        </React.Fragment>
                      ))}
                    </span>
                  </div>
                )}

                {/* Store Photos */}
                {profile.photos.length > 0 && (
                  <div className="border-t border-slate-200 pt-2.5">
                    <div className="text-[11px] font-bold text-slate-600 mb-1.5 flex items-center gap-1">
                      <ImageIcon className="h-3.5 w-3.5 text-slate-400" />
                      <span>Foto Lapangan ({profile.photos.length})</span>
                    </div>
                    <div className="flex gap-2 overflow-x-auto pb-1">
                      {profile.photos.slice(0, 12).map((ph, idx) => (
                        <button
                          key={`${ph.url}-${idx}`}
                          type="button"
                          onClick={() =>
                            onOpenPhoto({
                              url: ph.url,
                              title: profile.storeName,
                              subtitle: ph.label || 'Foto Toko',
                            })
                          }
                          className="h-16 w-20 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-100 hover:opacity-90"
                        >
                          <img
                            src={ph.url}
                            alt={ph.label || profile.storeName}
                            referrerPolicy="no-referrer"
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </section>

              {/* Activity & Transaction Timeline */}
              <section className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs sm:text-sm font-extrabold text-slate-950">
                    Rincian Transaksi &amp; Aktivitas ({filteredActivities.length})
                  </h3>
                  <div className="flex items-center gap-1 overflow-x-auto max-w-full rounded-lg bg-slate-100 p-0.5 text-[11px]">
                    {(
                      [
                        { id: 'all', label: 'Semua' },
                        { id: 'sales', label: 'PO / Penawaran' },
                        { id: 'daily_report', label: 'SPG/SMD/Event' },
                        { id: 'collection', label: 'Kolektor' },
                        { id: 'attendance', label: 'Kunjungan' },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setKindFilter(f.id)}
                        className={`rounded-md px-2 py-1 font-bold whitespace-nowrap shrink-0 transition ${
                          kindFilter === f.id
                            ? 'bg-white text-slate-950 shadow-xs'
                            : 'text-slate-600 hover:text-slate-950'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredActivities.length === 0 ? (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-8 text-center text-xs font-semibold text-slate-500">
                    Belum ada transaksi atau aktivitas tercatat untuk toko ini pada rentang waktu yang dipilih.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white overflow-hidden">
                    {filteredActivities.map((act) => {
                      const actMaps = toSafeMapsHref(act.lat, act.lng);
                      return (
                        <div key={act.id} className="p-3.5 space-y-2">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                                <span className="font-extrabold text-slate-950">
                                  {act.sourceLabel}
                                </span>
                                <span aria-hidden="true" className="text-slate-300">·</span>
                                <span className="font-bold text-orange-700">{act.statusLabel}</span>
                                {act.transactionType && (
                                  <>
                                    <span aria-hidden="true" className="text-slate-300">·</span>
                                    <span
                                      className={`font-bold ${
                                        act.transactionType === 'sell_out'
                                          ? 'text-emerald-700'
                                          : 'text-blue-700'
                                      }`}
                                    >
                                      {act.transactionType === 'sell_out'
                                        ? 'SELL OUT'
                                        : act.transactionType === 'sell_in'
                                        ? 'SELL IN'
                                        : 'CAMPURAN'}
                                    </span>
                                  </>
                                )}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-600">
                                <span className="font-mono tabular-nums">
                                  {formatDateID(act.dateKey)} {formatTimeWIB(act.timestamp)}
                                </span>
                                <span aria-hidden="true">·</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenEmployee({
                                      userId: act.userId,
                                      userName: act.userName,
                                      startDate,
                                      endDate,
                                      allTime,
                                      sortOrder,
                                    })
                                  }
                                  className="font-bold text-blue-800 hover:underline cursor-pointer"
                                >
                                  {act.userName}
                                </button>
                                {actMaps && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <a
                                      href={actMaps}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-0.5 font-semibold text-blue-700 hover:underline"
                                    >
                                      <ExternalLink className="h-3 w-3" />
                                      <span>Maps</span>
                                    </a>
                                  </>
                                )}
                              </div>
                            </div>

                            {act.totalAmount > 0 && (
                              <div className="text-right shrink-0">
                                <div className="font-mono text-xs sm:text-sm font-extrabold text-slate-950 tabular-nums">
                                  {formatRupiah(act.totalAmount)}
                                </div>
                                {(act.totalQty > 0 || act.totalWeightKg > 0) && (
                                  <div className="font-mono text-[10px] text-slate-500 tabular-nums">
                                    {act.totalQty} pack · {formatWeightKg(act.totalWeightKg)}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>

                          {/* Itemized Products */}
                          {act.items.length > 0 && (
                            <div className="overflow-x-auto rounded-lg border border-slate-200 bg-slate-50/70">
                              <table className="w-full text-left text-[11px]">
                                <thead>
                                  <tr className="border-b border-slate-200 text-[10px] font-bold text-slate-500">
                                    <th className="px-2.5 py-1.5">Produk</th>
                                    <th className="px-2 py-1.5 text-right whitespace-nowrap">Qty</th>
                                    <th className="px-2 py-1.5 text-right whitespace-nowrap">Harga/Pack</th>
                                    <th className="px-2.5 py-1.5 text-right whitespace-nowrap">Subtotal</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-200/70">
                                  {act.items.map((it, idx) => (
                                    <tr key={`${act.id}-it-${idx}`}>
                                      <td className="px-2.5 py-1.5 font-semibold text-slate-900">
                                        {it.productName}
                                        {it.weightKg > 0 && (
                                          <span className="ml-1.5 font-mono text-[10px] text-slate-500">
                                            ({formatWeightKg(it.weightKg)})
                                          </span>
                                        )}
                                      </td>
                                      <td className="px-2 py-1.5 text-right font-mono text-slate-700 tabular-nums whitespace-nowrap">
                                        {it.orderQtyText}
                                      </td>
                                      <td className="px-2 py-1.5 text-right font-mono text-slate-700 tabular-nums whitespace-nowrap">
                                        {formatRupiah(it.unitPrice)}
                                      </td>
                                      <td className="px-2.5 py-1.5 text-right font-mono font-bold text-slate-950 tabular-nums whitespace-nowrap">
                                        {formatRupiah(it.subtotal)}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}

                          {act.notes && (
                            <p className="text-xs text-slate-700 leading-snug">{act.notes}</p>
                          )}

                          {act.photos.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 pt-0.5">
                              {act.photos.map((ph, idx) => (
                                <button
                                  key={`${act.id}-ph-${idx}`}
                                  type="button"
                                  onClick={() =>
                                    onOpenPhoto({
                                      url: ph.url,
                                      title: `${profile.storeName} · ${act.sourceLabel}`,
                                      subtitle: `${act.userName} · ${formatDateID(act.dateKey)}`,
                                      notes: act.notes,
                                      lat: act.lat ?? undefined,
                                      lng: act.lng ?? undefined,
                                    })
                                  }
                                  className="h-11 w-11 overflow-hidden rounded-md border border-slate-200 bg-slate-100 hover:opacity-90"
                                >
                                  <img
                                    src={ph.url}
                                    alt={ph.label || 'Foto'}
                                    referrerPolicy="no-referrer"
                                    loading="lazy"
                                    className="h-full w-full object-cover"
                                  />
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};

interface EmployeeRecapModalProps {
  target: EmployeeDrilldownTarget;
  canGoBack?: boolean;
  onGoBack?: () => void;
  onClose: () => void;
  onOpenPhoto: (photo: LightboxPhoto) => void;
  onOpenStore: (store: StoreDrilldownTarget) => void;
}

export const EmployeeRecapModal: React.FC<EmployeeRecapModalProps> = ({
  target,
  canGoBack,
  onGoBack,
  onClose,
  onOpenPhoto,
  onOpenStore,
}) => {
  const initialAllTime = target.allTime ?? (!target.startDate && !target.endDate);
  const [startDate, setStartDate] = useState(initialAllTime ? '' : target.startDate || '');
  const [endDate, setEndDate] = useState(
    initialAllTime ? '' : target.endDate || target.startDate || ''
  );
  const [allTime, setAllTime] = useState(initialAllTime);
  const [sortOrder, setSortOrder] = useState<TimeSortOrder>(target.sortOrder || 'desc');
  const [kindFilter, setKindFilter] = useState<string>('all');

  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [data, setData] = useState<EmployeeRecapResponse | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<'idle' | 'copied'>('idle');
  const [exportToast, setExportToast] = useState<string | null>(null);
  const [expandedActivityIds, setExpandedActivityIds] = useState<Set<string>>(() => new Set());

  const toggleActivityExpanded = useCallback((id: string) => {
    setExpandedActivityIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  useEffect(() => {
    const nextAllTime = target.allTime ?? (!target.startDate && !target.endDate);
    setAllTime(nextAllTime);
    setStartDate(nextAllTime ? '' : target.startDate || '');
    setEndDate(nextAllTime ? '' : target.endDate || target.startDate || '');
    setSortOrder(target.sortOrder || 'desc');
    setKindFilter('all');
    setExpandedActivityIds(new Set());
  }, [target.userId, target.startDate, target.endDate, target.allTime, target.sortOrder]);

  const loadRecap = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams();
      params.set('userId', String(target.userId));
      if (allTime || !startDate) {
        params.set('allTime', '1');
      } else {
        params.set('startDate', startDate);
        params.set('endDate', endDate || startDate);
      }
      params.set('sortOrder', sortOrder);

      const res = await apiFetch<EmployeeRecapResponse>(
        `/api/drilldown/employee?${params.toString()}`
      );
      setData(res);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal memuat rekapan kegiatan karyawan.');
    } finally {
      setLoading(false);
    }
  }, [target.userId, startDate, endDate, allTime, sortOrder]);

  useEffect(() => {
    void loadRecap();
  }, [loadRecap]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const filteredActivities = useMemo(() => {
    const list = data?.activities || [];
    if (kindFilter === 'all') return list;
    if (kindFilter === 'sales') {
      return list.filter(
        (a) =>
          a.sourceKind === 'sales_rep_po' ||
          a.sourceKind === 'sales_rep_offer' ||
          a.sourceKind === 'sales_rep_noo' ||
          a.sourceKind === 'sales_item'
      );
    }
    return list.filter((a) => a.sourceKind === kindFilter);
  }, [data?.activities, kindFilter]);

  const expandableActivityIds = useMemo(
    () => filteredActivities.filter((a) => a.items.length > 0).map((a) => a.id),
    [filteredActivities]
  );

  const allExpandableOpen =
    expandableActivityIds.length > 0 &&
    expandableActivityIds.every((id) => expandedActivityIds.has(id));

  const handleToggleAllActivities = useCallback(() => {
    setExpandedActivityIds((prev) => {
      const next = new Set(prev);
      if (expandableActivityIds.every((id) => prev.has(id))) {
        expandableActivityIds.forEach((id) => next.delete(id));
      } else {
        expandableActivityIds.forEach((id) => next.add(id));
      }
      return next;
    });
  }, [expandableActivityIds]);

  const handleApplyPreset = (preset: 'today' | '7d' | '30d' | 'all') => {
    const r = getRollingDateRange(preset);
    setAllTime(r.allTime);
    setStartDate(r.startDate);
    setEndDate(r.endDate);
  };

  const handleCopySummary = async () => {
    if (!data) return;
    const text = buildEmployeeRecapSummaryText(data);
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopyFeedback('copied');
      setExportToast('Ringkasan rekapan kegiatan karyawan berhasil disalin.');
      window.setTimeout(() => {
        setCopyFeedback('idle');
        setExportToast(null);
      }, 2400);
    }
  };

  const handleDownloadExcel = () => {
    if (!data) return;
    const fname = downloadEmployeeRecapExcel(data);
    setExportToast(`Excel diunduh: ${fname}`);
    window.setTimeout(() => setExportToast(null), 2600);
  };

  const handleDownloadCsv = () => {
    if (!data) return;
    const fname = downloadEmployeeRecapCsv(data);
    setExportToast(`CSV diunduh: ${fname}`);
    window.setTimeout(() => setExportToast(null), 2600);
  };

  const emp = data?.employee;
  const summary = data?.summary;
  const waHref = toSafeWaHref(emp?.phone);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-2 sm:p-4 overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="my-auto flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3.5 sm:px-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              {canGoBack && onGoBack && (
                <button
                  type="button"
                  onClick={onGoBack}
                  aria-label="Kembali"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 shrink-0"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
              )}
              <UserIcon className="h-5 w-5 text-blue-700 shrink-0" />
              <h2 className="text-base sm:text-lg font-extrabold text-slate-950 truncate">
                {emp?.fullName || target.userName || 'Rekapan Kegiatan Karyawan'}
              </h2>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] sm:text-xs text-slate-600">
              <span className="font-semibold text-slate-800">
                {emp ? `${emp.employeeCategory} (${getRoleDisplayLabel(emp.role)})` : 'Memuat profil...'}
              </span>
              {emp?.areaName && emp.areaName !== '-' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    {emp.areaName}
                    {emp.subAreaName ? ` › ${emp.subAreaName}` : ''}
                  </span>
                </>
              )}
              {emp?.leaderName && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Atasan: {emp.leaderName}</span>
                </>
              )}
              {waHref && emp?.phone && (
                <>
                  <span aria-hidden="true">·</span>
                  <a
                    href={waHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-mono font-bold text-emerald-700 hover:underline inline-flex items-center gap-0.5"
                  >
                    <Phone className="h-3 w-3" />
                    <span>{emp.phone}</span>
                  </a>
                </>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup Rekapan Karyawan"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-950 shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Action Toolbar: Excel / CSV / Copy Summary */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2 sm:px-5">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-600 min-w-0">
            <Calendar className="h-3.5 w-3.5 text-orange-600 shrink-0" />
            <span className="truncate">
              {allTime || !startDate
                ? 'Menampilkan seluruh riwayat waktu'
                : `${formatDateID(startDate)} s.d. ${formatDateID(endDate || startDate)}`}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={!data || loading}
              onClick={handleDownloadExcel}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-emerald-600 bg-emerald-50 px-2.5 py-1 text-[11px] font-extrabold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>Excel (.xlsx)</span>
            </button>
            <button
              type="button"
              disabled={!data || loading}
              onClick={handleDownloadCsv}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-800 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              <span>CSV</span>
            </button>
            <button
              type="button"
              disabled={!data || loading}
              onClick={() => void handleCopySummary()}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1 text-[11px] font-extrabold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {copyFeedback === 'copied' ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Tersalin</span>
                </>
              ) : (
                <>
                  <ClipboardCopy className="h-3.5 w-3.5 text-amber-400" />
                  <span>Salin Ringkasan</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Date Range & Sort Bar */}
        <ModalDateSortBar
          startDate={startDate}
          endDate={endDate}
          allTime={allTime}
          sortOrder={sortOrder}
          loading={loading}
          onApplyPreset={handleApplyPreset}
          onStartDateChange={(val) => {
            setAllTime(!val);
            setStartDate(val);
            if (val && (!endDate || endDate < val)) setEndDate(val);
          }}
          onEndDateChange={(val) => {
            setAllTime(!val && !startDate);
            setEndDate(val);
            if (val && (!startDate || startDate > val)) setStartDate(val);
          }}
          onSortOrderChange={setSortOrder}
          onRefresh={() => void loadRecap()}
        />

        {exportToast && (
          <div className="border-b border-emerald-200 bg-emerald-50 px-4 py-1.5 text-xs font-bold text-emerald-900 sm:px-5">
            {exportToast}
          </div>
        )}

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {errorMsg && (
            <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs font-bold text-red-900">
              {errorMsg}
            </div>
          )}

          {loading && !data ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-20 animate-pulse rounded-xl bg-slate-100" />
                ))}
              </div>
              <div className="h-44 animate-pulse rounded-xl bg-slate-100" />
            </div>
          ) : data && emp && summary ? (
            <>
              {/* 4-Card KPI Strip */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <div className="text-[11px] font-semibold text-slate-600">Total Omzet</div>
                  <div className="mt-0.5 font-mono text-sm sm:text-base font-extrabold text-orange-700 tabular-nums">
                    {formatRupiah(summary.totalAmount)}
                  </div>
                  <div className="mt-0.5 text-[10px] font-mono text-slate-500 tabular-nums">
                    In {formatRupiah(summary.sellInAmount)} · Out {formatRupiah(summary.sellOutAmount)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <div className="text-[11px] font-semibold text-slate-600">Qty &amp; Tonase</div>
                  <div className="mt-0.5 font-mono text-sm sm:text-base font-extrabold text-slate-950 tabular-nums">
                    {summary.totalQty} pack
                  </div>
                  <div className="mt-0.5 text-[10px] font-mono text-slate-500 tabular-nums">
                    {formatWeightKg(summary.totalWeightKg)} · {formatWeightTons(summary.totalWeightTons)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <div className="text-[11px] font-semibold text-slate-600">Laporan &amp; Kolektor</div>
                  <div className="mt-0.5 font-mono text-sm sm:text-base font-extrabold text-slate-950 tabular-nums">
                    {summary.totalActivities} aktivitas
                  </div>
                  <div className="mt-0.5 text-[10px] text-slate-500 tabular-nums">
                    PO {summary.poCount} · Tawar {summary.offerCount} · NOO {summary.nooCount} · Harian {summary.dailyReportCount}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <div className="text-[11px] font-semibold text-slate-600">Kehadiran &amp; Absensi</div>
                  <div className="mt-0.5 font-mono text-sm sm:text-base font-extrabold text-emerald-700 tabular-nums">
                    {summary.daysHadir} hr hadir
                  </div>
                  <div className="mt-0.5 text-[10px] font-mono text-slate-500 tabular-nums">
                    Libur {summary.daysLibur} · Sakit {summary.daysSakit} · Izin {summary.daysIzin} · Cuti {summary.daysCuti}
                  </div>
                </div>
              </div>

              {summary.collectionCount > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2 text-xs">
                  <span className="font-bold text-emerald-950">
                    Total Penagihan Kolektor ({summary.collectionCount}x kunjungan)
                  </span>
                  <span className="font-mono font-extrabold text-emerald-800 tabular-nums">
                    {formatRupiah(summary.totalCollectedAmount)}
                  </span>
                </div>
              )}

              {/* Chronological Activities */}
              <section className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs sm:text-sm font-extrabold text-slate-950">
                    Log Kronologis Aktivitas &amp; Transaksi ({filteredActivities.length})
                  </h3>
                  <div className="flex flex-wrap items-center gap-2 max-w-full">
                    <div className="flex items-center gap-1 overflow-x-auto max-w-full rounded-lg bg-slate-100 p-0.5 text-[11px]">
                      {(
                        [
                          { id: 'all', label: 'Semua' },
                          { id: 'sales', label: 'PO / Tawar / NOO' },
                          { id: 'daily_report', label: 'SPG/SMD/Event' },
                          { id: 'collection', label: 'Kolektor' },
                          { id: 'attendance', label: 'Absen/GPS' },
                          { id: 'absence', label: 'Tidak Masuk' },
                        ] as const
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setKindFilter(f.id)}
                          className={`rounded-md px-2 py-1 font-bold whitespace-nowrap shrink-0 transition ${
                            kindFilter === f.id
                              ? 'bg-white text-slate-950 shadow-xs'
                              : 'text-slate-600 hover:text-slate-950'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                    {expandableActivityIds.length > 0 && (
                      <div className="inline-flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={handleToggleAllActivities}
                          className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:border-orange-300 hover:bg-orange-50 hover:text-orange-800 whitespace-nowrap transition"
                        >
                          {allExpandableOpen ? (
                            <>
                              <ChevronDown className="h-3 w-3 shrink-0" />
                              <span>Tutup Semua</span>
                            </>
                          ) : (
                            <>
                              <ChevronRight className="h-3 w-3 shrink-0" />
                              <span>Buka Semua</span>
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {filteredActivities.length === 0 ? (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-8 text-center text-xs font-semibold text-slate-500">
                    Belum ada aktivitas tercatat untuk karyawan ini pada rentang waktu yang dipilih.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white overflow-hidden">
                    {filteredActivities.map((act) => {
                      const actMaps = toSafeMapsHref(act.lat, act.lng);
                      const hasItems = act.items.length > 0;
                      const isExpanded = hasItems && expandedActivityIds.has(act.id);
                      return (
                        <div key={act.id} className="p-3.5 space-y-2">
                          <div
                            role={hasItems ? 'button' : undefined}
                            tabIndex={hasItems ? 0 : undefined}
                            aria-expanded={hasItems ? isExpanded : undefined}
                            onClick={hasItems ? () => toggleActivityExpanded(act.id) : undefined}
                            onKeyDown={
                              hasItems
                                ? (e) => {
                                    if (e.key === 'Enter' || e.key === ' ') {
                                      e.preventDefault();
                                      toggleActivityExpanded(act.id);
                                    }
                                  }
                                : undefined
                            }
                            className={`flex flex-wrap items-start justify-between gap-2 ${
                              hasItems
                                ? 'cursor-pointer select-none rounded-lg -mx-1.5 px-1.5 py-1 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500'
                                : ''
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                                <span className="font-extrabold text-slate-950">
                                  {act.sourceLabel}
                                </span>
                                <span aria-hidden="true" className="text-slate-300">·</span>
                                <span className="font-bold text-orange-700">{act.statusLabel}</span>
                                {act.transactionType && (
                                  <>
                                    <span aria-hidden="true" className="text-slate-300">·</span>
                                    <span
                                      className={`font-bold ${
                                        act.transactionType === 'sell_out'
                                          ? 'text-emerald-700'
                                          : 'text-blue-700'
                                      }`}
                                    >
                                      {act.transactionType === 'sell_out'
                                        ? 'SELL OUT'
                                        : act.transactionType === 'sell_in'
                                        ? 'SELL IN'
                                        : 'CAMPURAN'}
                                    </span>
                                  </>
                                )}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-600">
                                <span className="font-mono tabular-nums">
                                  {formatDateID(act.dateKey)} {formatTimeWIB(act.timestamp)}
                                </span>
                                {act.storeName && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onOpenStore({
                                          storeName: act.storeName,
                                          customerId: act.customerId ?? undefined,
                                          startDate,
                                          endDate,
                                          allTime,
                                          sortOrder,
                                        });
                                      }}
                                      className="inline-flex items-center gap-1 font-bold text-orange-700 hover:underline cursor-pointer"
                                    >
                                      <Building2 className="h-3 w-3 shrink-0" />
                                      <span>{act.storeName}</span>
                                    </button>
                                  </>
                                )}
                                {actMaps && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <a
                                      href={actMaps}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      onClick={(e) => e.stopPropagation()}
                                      className="inline-flex items-center gap-0.5 font-semibold text-blue-700 hover:underline"
                                    >
                                      <ExternalLink className="h-3 w-3" />
                                      <span>Maps</span>
                                    </a>
                                  </>
                                )}
                              </div>
                            </div>

                            <div className="flex flex-col items-end gap-1 shrink-0">
                              {act.totalAmount > 0 && (
                                <div className="text-right">
                                  <div className="font-mono text-xs sm:text-sm font-extrabold text-slate-950 tabular-nums">
                                    {formatRupiah(act.totalAmount)}
                                  </div>
                                  {(act.totalQty > 0 || act.totalWeightKg > 0) && (
                                    <div className="font-mono text-[10px] text-slate-500 tabular-nums">
                                      {act.totalQty} pack · {formatWeightKg(act.totalWeightKg)}
                                    </div>
                                  )}
                                </div>
                              )}
                              {hasItems && (
                                <span
                                  className={`inline-flex items-center gap-1 text-[11px] font-bold whitespace-nowrap transition ${
                                    isExpanded ? 'text-orange-700' : 'text-slate-600'
                                  }`}
                                >
                                  {isExpanded ? (
                                    <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                                  ) : (
                                    <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                                  )}
                                  <span>
                                    {isExpanded
                                      ? `Tutup Rincian (${act.items.length} produk)`
                                      : `Lihat Rincian (${act.items.length} produk)`}
                                  </span>
                                </span>
                              )}
                            </div>
                          </div>

                          {/* Itemized Products (Hidden by default, expands on click) */}
                          {hasItems && isExpanded && (
                            <div className="overflow-x-auto rounded-lg border border-slate-200 bg-slate-50/70">
                              <table className="w-full text-left text-[11px]">
                                <thead>
                                  <tr className="border-b border-slate-200 text-[10px] font-bold text-slate-500">
                                    <th className="px-2.5 py-1.5">Produk</th>
                                    <th className="px-2 py-1.5 text-right whitespace-nowrap">Qty</th>
                                    <th className="px-2 py-1.5 text-right whitespace-nowrap">Harga/Pack</th>
                                    <th className="px-2.5 py-1.5 text-right whitespace-nowrap">Subtotal</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-200/70">
                                  {act.items.map((it, idx) => (
                                    <tr key={`${act.id}-it-${idx}`}>
                                      <td className="px-2.5 py-1.5 font-semibold text-slate-900">
                                        {it.productName}
                                      </td>
                                      <td className="px-2 py-1.5 text-right font-mono text-slate-700 tabular-nums whitespace-nowrap">
                                        {it.orderQtyText}
                                      </td>
                                      <td className="px-2 py-1.5 text-right font-mono text-slate-700 tabular-nums whitespace-nowrap">
                                        {formatRupiah(it.unitPrice)}
                                      </td>
                                      <td className="px-2.5 py-1.5 text-right font-mono font-bold text-slate-950 tabular-nums whitespace-nowrap">
                                        {formatRupiah(it.subtotal)}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}

                          {act.notes && (
                            <p className="text-xs text-slate-700 leading-snug">{act.notes}</p>
                          )}

                          {act.photos.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 pt-0.5">
                              {act.photos.map((ph, idx) => (
                                <button
                                  key={`${act.id}-ph-${idx}`}
                                  type="button"
                                  onClick={() =>
                                    onOpenPhoto({
                                      url: ph.url,
                                      title: `${emp.fullName} · ${act.sourceLabel}`,
                                      subtitle: `${act.storeName || formatDateID(act.dateKey)}`,
                                      notes: act.notes,
                                      lat: act.lat ?? undefined,
                                      lng: act.lng ?? undefined,
                                    })
                                  }
                                  className="h-11 w-11 overflow-hidden rounded-md border border-slate-200 bg-slate-100 hover:opacity-90"
                                >
                                  <img
                                    src={ph.url}
                                    alt={ph.label || 'Foto'}
                                    referrerPolicy="no-referrer"
                                    loading="lazy"
                                    className="h-full w-full object-cover"
                                  />
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};
