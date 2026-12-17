import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Building2,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Download,
  FileSpreadsheet,
  MapPin,
  MessageSquare,
  Package,
  Search,
  Store,
  Users,
  X,
} from 'lucide-react';
import {
  Area,
  STORE_SORT_OPTIONS,
  StoreRecapSummaryItem,
  StoreSortBy,
  SubArea,
  TransactionFilter,
  UserRole,
  WhatsAppStoreDetailMode,
} from '../types';
import {
  formatDateID,
  formatDateTimeWIB,
  formatRupiah,
  formatWeightKg,
  formatWeightTons,
} from '../utils/format';
import { formatWaQtyText } from '../utils/whatsappReport';
import { ClickableEmployeeName, ClickableStoreName } from './EntityDrilldownContext';

interface StoreRecapSectionProps {
  storeSummary: StoreRecapSummaryItem[];
  areas: Area[];
  selectedAreaId: string;
  onSelectAreaId: (areaId: string) => void;
  subAreas?: SubArea[];
  selectedSubAreaId?: string;
  onSelectSubAreaId?: (subAreaId: string) => void;
  storeSearch: string;
  onStoreSearchChange: (q: string) => void;
  storeSortBy: StoreSortBy;
  onStoreSortByChange: (sort: StoreSortBy) => void;
  startDate: string;
  endDate: string;
  totalDays: number;
  transactionTypeFilter: TransactionFilter;
  viewerRole: UserRole;
  loading?: boolean;
  onOpenWaStoreReport?: (detailMode?: WhatsAppStoreDetailMode, storeQuery?: string) => void;
  onDownloadStoreCsv?: (stores: StoreRecapSummaryItem[]) => void;
  onDownloadExcel?: () => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}

function paymentStatusBadgeClass(status: string): string {
  const s = String(status || '').toLowerCase();
  if (s.includes('lunas') && !s.includes('belum')) {
    return 'border-emerald-300 bg-emerald-50 text-emerald-800';
  }
  if (s.includes('sebagian') || s.includes('janji')) {
    return 'border-amber-300 bg-amber-50 text-amber-800';
  }
  if (s.includes('belum lunas') || s.includes('gagal') || s.includes('tutup')) {
    return 'border-red-300 bg-red-50 text-red-800';
  }
  return 'border-slate-200 bg-slate-100 text-slate-700';
}

const STORE_ROW_LIMIT = 60;

export const StoreRecapSection: React.FC<StoreRecapSectionProps> = ({
  storeSummary,
  areas,
  selectedAreaId,
  onSelectAreaId,
  subAreas = [],
  selectedSubAreaId = '',
  onSelectSubAreaId,
  storeSearch,
  onStoreSearchChange,
  storeSortBy,
  onStoreSortByChange,
  startDate,
  endDate,
  totalDays,
  transactionTypeFilter,
  viewerRole,
  loading = false,
  onOpenWaStoreReport,
  onDownloadStoreCsv,
  onDownloadExcel,
  collapsed,
  onToggleCollapse,
}) => {
  const [internalCollapsed, setInternalCollapsed] = useState(true);
  const isCollapsed = collapsed !== undefined ? collapsed : internalCollapsed;
  const handleToggleCollapse = () => {
    if (onToggleCollapse) {
      onToggleCollapse();
    } else {
      setInternalCollapsed((v) => !v);
    }
  };
  const canSwitchAreaFilter =
    viewerRole !== 'Leader/SPV' &&
    viewerRole !== 'Leader SPG' &&
    viewerRole !== 'Karyawan';
  const [viewMode, setViewMode] = useState<'table' | 'detail'>('table');
  const [focusedStoreKey, setFocusedStoreKey] = useState<string>('');
  const [showAllStores, setShowAllStores] = useState(false);

  const filteredSubAreas = useMemo(() => {
    if (!selectedAreaId) return subAreas;
    return subAreas.filter((sa) => String(sa.areaId) === String(selectedAreaId));
  }, [subAreas, selectedAreaId]);

  useEffect(() => {
    setShowAllStores(false);
  }, [storeSearch, storeSortBy, selectedAreaId, selectedSubAreaId, startDate, endDate, transactionTypeFilter]);

  const visibleStores = useMemo(
    () => (showAllStores ? storeSummary : storeSummary.slice(0, STORE_ROW_LIMIT)),
    [storeSummary, showAllStores]
  );

  useEffect(() => {
    if (storeSummary.length === 0) {
      setFocusedStoreKey('');
      return;
    }
    if (!storeSummary.some((s) => s.storeKey === focusedStoreKey)) {
      setFocusedStoreKey(storeSummary[0].storeKey);
    }
  }, [storeSummary, focusedStoreKey]);

  const focusedStore = useMemo(() => {
    if (storeSummary.length === 0) return null;
    return storeSummary.find((s) => s.storeKey === focusedStoreKey) || storeSummary[0];
  }, [storeSummary, focusedStoreKey]);

  const totals = useMemo(() => {
    let visitCount = 0;
    let totalAmount = 0;
    let sellInAmount = 0;
    let sellOutAmount = 0;
    let totalPackQty = 0;
    let totalCtnOrderQty = 0;
    let totalPackOrderQty = 0;
    let totalWeightKg = 0;
    let totalWeightTons = 0;
    let totalInvoiceAmount = 0;
    let totalCollectedAmount = 0;
    let totalRemainingAmount = 0;

    for (const st of storeSummary) {
      visitCount += st.visitCount;
      totalAmount += st.totalAmount;
      sellInAmount += st.sellIn.amount;
      sellOutAmount += st.sellOut.amount;
      totalPackQty += st.totalPackQty;
      totalCtnOrderQty += st.totalCtnOrderQty;
      totalPackOrderQty += st.totalPackOrderQty;
      totalWeightKg += st.totalWeightKg;
      totalWeightTons += st.totalWeightTons;
      totalInvoiceAmount += st.totalInvoiceAmount;
      totalCollectedAmount += st.totalCollectedAmount;
      totalRemainingAmount += st.totalRemainingAmount;
    }

    return {
      visitCount,
      totalAmount,
      sellInAmount,
      sellOutAmount,
      totalPackQty,
      totalCtnOrderQty,
      totalPackOrderQty,
      totalWeightKg,
      totalWeightTons,
      totalInvoiceAmount,
      totalCollectedAmount,
      totalRemainingAmount,
    };
  }, [storeSummary]);

  const periodStr =
    startDate === endDate
      ? formatDateID(startDate)
      : `${formatDateID(startDate)} s/d ${formatDateID(endDate)}`;

  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
      {/* Header */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 bg-slate-50 px-3.5 py-2.5 sm:px-5 sm:py-3.5 ${
          isCollapsed ? '' : 'border-b border-slate-200'
        }`}
      >
        <button
          type="button"
          onClick={handleToggleCollapse}
          aria-expanded={!isCollapsed}
          className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left group"
        >
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <Store className="h-4 w-4 sm:h-5 sm:w-5 text-orange-600 shrink-0" />
              <h3 className="text-xs sm:text-base font-extrabold text-slate-950 truncate">
                Rekap Per Toko / Customer / Outlet
              </h3>
              <span className="text-[11px] sm:text-xs font-bold text-slate-600 tabular-nums whitespace-nowrap">
                · {storeSummary.length} toko
              </span>
            </div>
            {!isCollapsed && (
              <p className="mt-0.5 text-[11px] sm:text-xs text-slate-600">
                Periode {periodStr} ({totalDays} hari) · Kunjungan &amp; Tim Penangan, Penjualan Sell In/Out, Tonase, serta Penagihan &amp; Piutang
              </p>
            )}
          </div>
          <span className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 group-hover:bg-slate-100 whitespace-nowrap shrink-0">
            <span>{isCollapsed ? 'Buka' : 'Tutup'}</span>
            {isCollapsed ? (
              <ChevronDown className="h-3.5 w-3.5 text-slate-600" />
            ) : (
              <ChevronUp className="h-3.5 w-3.5 text-slate-600" />
            )}
          </span>
        </button>

        {!isCollapsed && (
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 w-full sm:w-auto">
            {/* View mode toggle */}
            <div className="inline-flex rounded-xl border border-slate-300 bg-white p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`rounded-lg px-2.5 py-1 text-[11px] sm:text-xs font-bold transition whitespace-nowrap ${
                  viewMode === 'table'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                Semua Toko
              </button>
              <button
                type="button"
                onClick={() => setViewMode('detail')}
                className={`rounded-lg px-2.5 py-1 text-[11px] sm:text-xs font-bold transition whitespace-nowrap ${
                  viewMode === 'detail'
                    ? 'bg-orange-600 text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                Detail Toko
              </button>
            </div>

            {onOpenWaStoreReport && (
              <button
                type="button"
                onClick={() =>
                  onOpenWaStoreReport(
                    viewMode === 'detail' ? 'detail' : 'summary',
                    viewMode === 'detail' && focusedStore
                      ? focusedStore.storeName
                      : storeSearch.trim() || undefined
                  )
                }
                className="inline-flex min-h-[32px] items-center gap-1 rounded-xl bg-emerald-600 px-2.5 py-1 text-[11px] sm:text-xs font-extrabold text-white hover:bg-emerald-700 whitespace-nowrap"
              >
                <MessageSquare className="h-3.5 w-3.5" />
                <span>WA Toko</span>
              </button>
            )}

            {onDownloadStoreCsv && storeSummary.length > 0 && (
              <button
                type="button"
                onClick={() => onDownloadStoreCsv(storeSummary)}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-2.5 py-1 text-[11px] sm:text-xs font-bold text-slate-800 hover:bg-slate-100 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5 text-orange-600" />
                <span>CSV</span>
              </button>
            )}

            {onDownloadExcel && (
              <button
                type="button"
                onClick={onDownloadExcel}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-xl bg-emerald-800 px-2.5 py-1 text-[11px] sm:text-xs font-bold text-white hover:bg-emerald-900 whitespace-nowrap"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                <span>Excel</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Filter & Sort Controls */}
      {!isCollapsed && (
      <>
      <div className="border-b border-slate-200 bg-white px-3.5 py-2.5 sm:px-5 sm:py-3">
        <div
          className={`grid grid-cols-2 gap-2 sm:gap-2.5 ${
            canSwitchAreaFilter && onSelectSubAreaId && subAreas.length > 0
              ? 'lg:grid-cols-4'
              : 'lg:grid-cols-3'
          }`}
        >
          <div className="min-w-0">
            <label
              htmlFor="store-recap-search"
              className="block text-[11px] font-bold text-slate-700 mb-1"
            >
              Cari Nama Toko / Kode / Tim
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                id="store-recap-search"
                type="text"
                value={storeSearch}
                onChange={(e) => onStoreSearchChange(e.target.value)}
                placeholder="Ketik nama toko, kode customer, atau sales..."
                className="w-full min-h-[38px] rounded-xl border border-slate-300 bg-white pl-8 pr-8 text-xs sm:text-sm font-medium text-slate-950 focus:border-orange-600 focus:outline-none"
              />
              {storeSearch && (
                <button
                  type="button"
                  onClick={() => onStoreSearchChange('')}
                  aria-label="Hapus pencarian toko"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="min-w-0">
            <label
              htmlFor="store-recap-area"
              className="block text-[11px] font-bold text-slate-700 mb-1"
            >
              Filter Area / Wilayah Kerja
            </label>
            {canSwitchAreaFilter ? (
              <select
                id="store-recap-area"
                value={selectedAreaId}
                onChange={(e) => onSelectAreaId(e.target.value)}
                className="w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 text-xs sm:text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
              >
                <option value="">Semua Area</option>
                {areas.map((a) => (
                  <option key={a.id} value={String(a.id)}>
                    {a.name}
                    {!a.isActive ? ' (Nonaktif)' : ''}
                  </option>
                ))}
              </select>
            ) : (
              <div className="flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700">
                <MapPin className="h-3.5 w-3.5 text-orange-600 shrink-0" />
                <span className="truncate">Terkunci sesuai wilayah / tim Anda</span>
              </div>
            )}
          </div>

          {canSwitchAreaFilter && onSelectSubAreaId && subAreas.length > 0 && (
            <div className="min-w-0">
              <label
                htmlFor="store-recap-sub-area"
                className="block text-[11px] font-bold text-slate-700 mb-1"
              >
                Filter Sub Area
              </label>
              <select
                id="store-recap-sub-area"
                value={selectedSubAreaId}
                onChange={(e) => onSelectSubAreaId(e.target.value)}
                className="w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 text-xs sm:text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
              >
                <option value="">Semua Sub Area</option>
                {filteredSubAreas.map((sa) => (
                  <option key={sa.id} value={String(sa.id)}>
                    {!selectedAreaId && sa.areaName ? `${sa.areaName} › ` : ''}
                    {sa.name}
                    {!sa.isActive ? ' (Nonaktif)' : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="min-w-0">
            <label
              htmlFor="store-recap-sort"
              className="flex items-center gap-1 text-[11px] font-bold text-slate-700 mb-1"
            >
              <ArrowUpDown className="h-3 w-3 text-orange-600 shrink-0" />
              <span>Urutkan Toko</span>
            </label>
            <select
              id="store-recap-sort"
              value={storeSortBy}
              onChange={(e) => onStoreSortByChange(e.target.value as StoreSortBy)}
              className="w-full min-h-[38px] rounded-xl border border-orange-300 bg-orange-50/40 px-3 text-xs sm:text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
            >
              {STORE_SORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Body */}
      <div className="p-4 sm:p-5 space-y-4">
        {loading && storeSummary.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center text-xs font-semibold text-slate-500">
            Menyusun rekap penjualan, kunjungan, dan piutang per toko...
          </div>
        ) : storeSummary.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center text-xs sm:text-sm font-semibold text-slate-600">
            {storeSearch
              ? `Tidak ada toko yang cocok dengan pencarian "${storeSearch}".`
              : 'Belum ada transaksi atau aktivitas kunjungan toko pada filter dan periode ini.'}
          </div>
        ) : (
          <>
            {/* Aggregate KPI strip across filtered stores */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                <div className="text-[11px] font-bold text-slate-600">Toko &amp; Kunjungan Aktif</div>
                <div className="mt-0.5 font-mono text-base sm:text-lg font-extrabold text-slate-950 tabular-nums whitespace-nowrap">
                  {storeSummary.length} toko
                </div>
                <div className="text-[11px] font-semibold text-slate-600 tabular-nums whitespace-nowrap">
                  {totals.visitCount} kunjungan / laporan masuk
                </div>
              </div>

              <div className="min-w-0 overflow-hidden rounded-xl border border-blue-200 bg-blue-50/50 p-3">
                <div className="text-[11px] font-bold text-blue-900">Sell In vs Sell Out Toko</div>
                {transactionTypeFilter !== 'sell_out' && (
                  <div className="mt-0.5 font-mono text-xs sm:text-sm font-extrabold text-blue-950 tabular-nums whitespace-nowrap break-keep">
                    In: {formatRupiah(totals.sellInAmount)}
                  </div>
                )}
                {transactionTypeFilter !== 'sell_in' && (
                  <div className="font-mono text-xs sm:text-sm font-extrabold text-emerald-800 tabular-nums whitespace-nowrap break-keep">
                    Out: {formatRupiah(totals.sellOutAmount)}
                  </div>
                )}
              </div>

              <div className="min-w-0 overflow-hidden rounded-xl border border-amber-200 bg-amber-50/50 p-3">
                <div className="text-[11px] font-bold text-amber-950">Omzet Gabungan &amp; Tonase</div>
                <div className="mt-0.5 font-mono text-sm sm:text-base font-extrabold text-orange-700 tabular-nums whitespace-nowrap break-keep">
                  {formatRupiah(totals.totalAmount)}
                </div>
                <div className="font-mono text-[11px] font-bold text-slate-700 tabular-nums whitespace-nowrap">
                  {formatWaQtyText({
                    ctnOrderQty: totals.totalCtnOrderQty,
                    packOrderQty: totals.totalPackOrderQty,
                    packQty: totals.totalPackQty,
                  })}{' '}
                  · {formatWeightTons(totals.totalWeightTons)}
                </div>
              </div>

              <div className="min-w-0 overflow-hidden rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
                <div className="text-[11px] font-bold text-emerald-950">Penagihan &amp; Sisa Piutang</div>
                <div className="mt-0.5 font-mono text-sm font-extrabold text-emerald-800 tabular-nums whitespace-nowrap break-keep">
                  Tertagih: {formatRupiah(totals.totalCollectedAmount)}
                </div>
                <div className="font-mono text-[11px] font-bold text-slate-700 tabular-nums whitespace-nowrap break-keep">
                  Sisa: {formatRupiah(totals.totalRemainingAmount)} (Faktur: {formatRupiah(totals.totalInvoiceAmount)})
                </div>
              </div>
            </div>

            {viewMode === 'table' ? (
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                  <thead className="bg-slate-900 text-white">
                    <tr>
                      <th className="px-3.5 py-2.5 font-bold whitespace-nowrap">Toko / Customer / Outlet</th>
                      <th className="px-3.5 py-2.5 font-bold whitespace-nowrap">Kunjungan &amp; Tim</th>
                      {transactionTypeFilter !== 'sell_out' && (
                        <th className="px-3.5 py-2.5 font-bold whitespace-nowrap text-right">Sell In</th>
                      )}
                      {transactionTypeFilter !== 'sell_in' && (
                        <th className="px-3.5 py-2.5 font-bold whitespace-nowrap text-right">Sell Out</th>
                      )}
                      <th className="px-3.5 py-2.5 font-bold whitespace-nowrap text-right">
                        Omzet Gabungan &amp; Qty/Tonase
                      </th>
                      <th className="px-3.5 py-2.5 font-bold whitespace-nowrap text-right">
                        Penagihan &amp; Piutang
                      </th>
                      <th className="px-3.5 py-2.5 font-bold whitespace-nowrap text-center">Rincian</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white">
                    {visibleStores.map((st) => {
                      const qtyText = formatWaQtyText({
                        ctnOrderQty: st.totalCtnOrderQty,
                        packOrderQty: st.totalPackOrderQty,
                        packQty: st.totalPackQty,
                      });
                      const lastVisitStr = st.lastVisitAt
                        ? formatDateTimeWIB(st.lastVisitAt)
                        : st.lastVisitDateKey
                        ? formatDateID(st.lastVisitDateKey)
                        : '-';

                      return (
                        <tr key={st.storeKey} className="hover:bg-slate-50/80 transition">
                          <td className="px-3.5 py-3 align-top max-w-[260px]">
                            <div className="flex flex-wrap items-center gap-1.5 font-extrabold text-slate-950">
                              <Building2 className="h-3.5 w-3.5 text-orange-600 shrink-0" />
                              <ClickableStoreName
                                name={st.storeName}
                                customerId={st.customerId}
                                startDate={startDate}
                                endDate={endDate}
                                className="font-extrabold text-left break-words"
                              />
                              {st.customerCode && (
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-700 whitespace-nowrap">
                                  {st.customerCode}
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600">
                              <span className="inline-flex items-center gap-1 font-semibold text-slate-700">
                                <MapPin className="h-3 w-3 text-slate-400 shrink-0" />
                                {st.areaName || '-'}
                                {st.subAreaName && st.subAreaName !== '-' ? ` › ${st.subAreaName}` : ''}
                              </span>
                              {st.customerPhone && <span>· {st.customerPhone}</span>}
                            </div>
                          </td>

                          <td className="px-3.5 py-3 align-top max-w-[240px]">
                            <div className="font-mono text-xs font-extrabold text-slate-950 tabular-nums whitespace-nowrap">
                              {st.visitCount} kunjungan/laporan
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-600 whitespace-nowrap">
                              Terakhir: {lastVisitStr}
                            </div>
                            <div className="mt-1 text-[11px] text-slate-700 leading-snug">
                              <span className="font-bold text-slate-800">Tim: </span>
                              {st.handledByUsers.length > 0 ? (
                                <>
                                  {st.handledByUsers.slice(0, 3).map((u, uIdx) => (
                                    <React.Fragment key={u.userId}>
                                      {uIdx > 0 && ', '}
                                      <ClickableEmployeeName
                                        userId={u.userId}
                                        name={u.fullName}
                                        startDate={startDate}
                                        endDate={endDate}
                                        className="text-[11px] font-semibold"
                                      />{' '}
                                      <span className="text-slate-500">({u.employeeCategory})</span>
                                    </React.Fragment>
                                  ))}
                                  {st.handledByUsers.length > 3 && (
                                    <span> +{st.handledByUsers.length - 3} lainnya</span>
                                  )}
                                </>
                              ) : (
                                '-'
                              )}
                            </div>
                          </td>

                          {transactionTypeFilter !== 'sell_out' && (
                            <td className="px-3.5 py-3 align-top text-right">
                              <div className="font-mono text-xs font-bold text-blue-900 tabular-nums whitespace-nowrap">
                                {formatRupiah(st.sellIn.amount)}
                              </div>
                              <div className="font-mono text-[10px] text-slate-500 tabular-nums whitespace-nowrap">
                                {formatWaQtyText(st.sellIn)}
                              </div>
                              <div className="font-mono text-[10px] text-slate-500 tabular-nums whitespace-nowrap">
                                {formatWeightTons(st.sellIn.weightTons)}
                              </div>
                            </td>
                          )}

                          {transactionTypeFilter !== 'sell_in' && (
                            <td className="px-3.5 py-3 align-top text-right">
                              <div className="font-mono text-xs font-bold text-emerald-800 tabular-nums whitespace-nowrap">
                                {formatRupiah(st.sellOut.amount)}
                              </div>
                              <div className="font-mono text-[10px] text-slate-500 tabular-nums whitespace-nowrap">
                                {formatWaQtyText(st.sellOut)}
                              </div>
                              <div className="font-mono text-[10px] text-slate-500 tabular-nums whitespace-nowrap">
                                {formatWeightTons(st.sellOut.weightTons)}
                              </div>
                            </td>
                          )}

                          <td className="px-3.5 py-3 align-top text-right">
                            <div className="font-mono text-xs sm:text-sm font-extrabold text-slate-950 tabular-nums whitespace-nowrap break-keep">
                              {formatRupiah(st.totalAmount)}
                            </div>
                            <div className="font-mono text-[11px] text-slate-700 tabular-nums whitespace-nowrap">
                              {qtyText}
                            </div>
                            <div className="font-mono text-[10px] text-slate-500 tabular-nums whitespace-nowrap">
                              {formatWeightKg(st.totalWeightKg)} ({formatWeightTons(st.totalWeightTons)})
                            </div>
                          </td>

                          <td className="px-3.5 py-3 align-top text-right">
                            <div className="font-mono text-xs font-bold text-emerald-700 tabular-nums whitespace-nowrap">
                              Tagih: {formatRupiah(st.totalCollectedAmount)}
                            </div>
                            <div className="font-mono text-[10px] text-slate-600 tabular-nums whitespace-nowrap">
                              Faktur: {formatRupiah(st.totalInvoiceAmount)} · Sisa: {formatRupiah(st.totalRemainingAmount)}
                            </div>
                            <div className="mt-1">
                              <span
                                className={`inline-block rounded-md border px-2 py-0.5 text-[10px] font-bold whitespace-nowrap ${paymentStatusBadgeClass(
                                  st.latestPaymentStatus
                                )}`}
                              >
                                {st.latestPaymentStatus}
                              </span>
                            </div>
                          </td>

                          <td className="px-3.5 py-3 align-top text-center">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setFocusedStoreKey(st.storeKey);
                                  setViewMode('detail');
                                }}
                                className="inline-flex min-h-[30px] items-center rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-800 hover:bg-slate-100 whitespace-nowrap"
                              >
                                Detail
                              </button>
                              {onOpenWaStoreReport && (
                                <button
                                  type="button"
                                  title={`Kirim Laporan WA untuk ${st.storeName}`}
                                  onClick={() => onOpenWaStoreReport('detail', st.storeName)}
                                  className="inline-flex min-h-[30px] items-center justify-center rounded-lg border border-emerald-300 bg-emerald-50 px-2 py-1 text-emerald-700 hover:bg-emerald-100"
                                >
                                  <MessageSquare className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {storeSummary.length > STORE_ROW_LIMIT && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs">
                    <span className="font-semibold text-slate-600">
                      Menampilkan {visibleStores.length} dari {storeSummary.length} toko
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowAllStores((prev) => !prev)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-bold text-slate-800 hover:bg-slate-100"
                    >
                      {showAllStores
                        ? `Ringkas ke ${STORE_ROW_LIMIT} Baris`
                        : `Tampilkan Semua (${storeSummary.length} Toko)`}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              /* Detail view per selected store */
              <div className="space-y-4">
                {storeSummary.length > 1 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <label
                      htmlFor="store-detail-picker"
                      className="text-xs font-bold text-slate-700 whitespace-nowrap"
                    >
                      Pilih Toko Detail ({storeSummary.length}):
                    </label>
                    <select
                      id="store-detail-picker"
                      value={focusedStore?.storeKey || ''}
                      onChange={(e) => setFocusedStoreKey(e.target.value)}
                      className="min-h-[38px] max-w-full sm:max-w-md rounded-xl border border-slate-300 bg-white px-3 text-xs sm:text-sm font-bold text-slate-950 focus:border-orange-600 focus:outline-none"
                    >
                      {storeSummary.map((st, idx) => (
                        <option key={st.storeKey} value={st.storeKey}>
                          {idx + 1}. {st.storeName}
                          {st.customerCode ? ` (${st.customerCode})` : ''} —{' '}
                          {formatRupiah(st.totalAmount)} ({st.visitCount} kunj)
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {focusedStore && (
                  <div className="rounded-2xl border border-slate-200 bg-slate-50/50 p-4 sm:p-5 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Building2 className="h-5 w-5 text-orange-600 shrink-0" />
                          <h4 className="text-base sm:text-lg font-extrabold text-slate-950">
                            <ClickableStoreName
                              name={focusedStore.storeName}
                              customerId={focusedStore.customerId}
                              startDate={startDate}
                              endDate={endDate}
                              className="text-base sm:text-lg font-extrabold"
                            />
                          </h4>
                          {focusedStore.customerCode && (
                            <span className="rounded bg-slate-200 px-2 py-0.5 font-mono text-xs font-bold text-slate-800 whitespace-nowrap">
                              {focusedStore.customerCode}
                            </span>
                          )}
                          <span className="inline-flex items-center gap-1 rounded bg-white border border-slate-300 px-2 py-0.5 text-xs font-bold text-slate-700 whitespace-nowrap">
                            <MapPin className="h-3.5 w-3.5 text-orange-600" />
                            {focusedStore.areaName || '-'}
                            {focusedStore.subAreaName && focusedStore.subAreaName !== '-'
                              ? ` › ${focusedStore.subAreaName}`
                              : ''}
                          </span>
                        </div>
                        {(focusedStore.customerPhone || focusedStore.customerAddress) && (
                          <p className="text-xs text-slate-600">
                            {[focusedStore.customerPhone, focusedStore.customerAddress]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}
                      </div>

                      {onOpenWaStoreReport && (
                        <button
                          type="button"
                          onClick={() => onOpenWaStoreReport('detail', focusedStore.storeName)}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-extrabold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0"
                        >
                          <MessageSquare className="h-3.5 w-3.5" />
                          <span>Buat Laporan WA Toko Ini</span>
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                      {/* 1. Aktivitas & Kunjungan */}
                      <div className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white p-3.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold text-slate-800">
                            Aktivitas &amp; Kunjungan
                          </span>
                          <CalendarClock className="h-4 w-4 text-orange-600 shrink-0" />
                        </div>
                        <div className="font-mono text-xl font-extrabold text-slate-950 tabular-nums whitespace-nowrap">
                          {focusedStore.visitCount} kunjungan
                        </div>
                        <div className="text-[11px] text-slate-600">
                          Terakhir:{' '}
                          <span className="font-bold text-slate-900">
                            {focusedStore.lastVisitAt
                              ? formatDateTimeWIB(focusedStore.lastVisitAt)
                              : focusedStore.lastVisitDateKey
                              ? formatDateID(focusedStore.lastVisitDateKey)
                              : '-'}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-1 text-[11px] text-slate-700 pt-1">
                          <div className="rounded bg-slate-50 px-2 py-1">
                            Absen/Kunj: <span className="font-mono font-bold">{focusedStore.attendanceVisitCount}</span>
                          </div>
                          <div className="rounded bg-slate-50 px-2 py-1">
                            SPG/SMD/Event: <span className="font-mono font-bold">{focusedStore.dailyReportCount}</span>
                          </div>
                          <div className="rounded bg-slate-50 px-2 py-1">
                            Sales Rep: <span className="font-mono font-bold">{focusedStore.salesRepReportCount}</span>
                          </div>
                          <div className="rounded bg-slate-50 px-2 py-1">
                            Kolektor: <span className="font-mono font-bold">{focusedStore.collectionVisitCount}</span>
                          </div>
                        </div>
                        <div className="border-t border-slate-100 pt-2">
                          <div className="flex items-center gap-1 text-[11px] font-bold text-slate-800 mb-1">
                            <Users className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                            <span>Tim Penangan ({focusedStore.handledByUsers.length} orang):</span>
                          </div>
                          {focusedStore.handledByUsers.length > 0 ? (
                            <ul className="space-y-0.5 text-[11px] text-slate-700 max-h-24 overflow-y-auto">
                              {focusedStore.handledByUsers.map((u) => (
                                <li key={u.userId} className="truncate">
                                  •{' '}
                                  <ClickableEmployeeName
                                    userId={u.userId}
                                    name={u.fullName}
                                    startDate={startDate}
                                    endDate={endDate}
                                    className="text-[11px] font-semibold"
                                  />{' '}
                                  <span className="text-slate-500">({u.employeeCategory})</span>
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <div className="text-[11px] text-slate-400">Belum ada karyawan tercatat.</div>
                          )}
                        </div>
                      </div>

                      {/* 2. Sell In & Sell Out */}
                      <div className="min-w-0 overflow-hidden rounded-xl border border-blue-200 bg-white p-3.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold text-slate-800">
                            Sell In &amp; Sell Out Toko
                          </span>
                          <Package className="h-4 w-4 text-blue-600 shrink-0" />
                        </div>
                        {transactionTypeFilter !== 'sell_out' && (
                          <div className="sell-in-dark-card rounded-lg border border-[#3b82f6] bg-[#0c192e] p-2.5 space-y-0.5">
                            <div className="sell-in-title flex items-center justify-between gap-2 text-[11px] font-bold text-[#93c5fd]">
                              <span>SELL IN</span>
                              <span className="font-mono tabular-nums whitespace-nowrap text-[#bfdbfe]">
                                {formatWeightTons(focusedStore.sellIn.weightTons)}
                              </span>
                            </div>
                            <div className="sell-in-amount font-mono text-sm font-extrabold text-[#ffffff] tabular-nums whitespace-nowrap break-keep">
                              {formatRupiah(focusedStore.sellIn.amount)}
                            </div>
                            <div className="sell-in-meta font-mono text-[10px] text-[#bfdbfe] tabular-nums">
                              {formatWaQtyText(focusedStore.sellIn)} · {formatWeightKg(focusedStore.sellIn.weightKg)}
                            </div>
                          </div>
                        )}
                        {transactionTypeFilter !== 'sell_in' && (
                          <div className="sell-out-dark-card rounded-lg border border-[#10b981] bg-[#07261e] p-2.5 space-y-0.5">
                            <div className="sell-out-title flex items-center justify-between gap-2 text-[11px] font-bold text-[#6ee7b7]">
                              <span>SELL OUT</span>
                              <span className="font-mono tabular-nums whitespace-nowrap text-[#a7f3d0]">
                                {formatWeightTons(focusedStore.sellOut.weightTons)}
                              </span>
                            </div>
                            <div className="sell-out-amount font-mono text-sm font-extrabold text-[#ffffff] tabular-nums whitespace-nowrap break-keep">
                              {formatRupiah(focusedStore.sellOut.amount)}
                            </div>
                            <div className="sell-out-meta font-mono text-[10px] text-[#a7f3d0] tabular-nums">
                              {formatWaQtyText(focusedStore.sellOut)} · {formatWeightKg(focusedStore.sellOut.weightKg)}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* 3. Omzet Gabungan & Tonase */}
                      <div className="min-w-0 overflow-hidden rounded-xl border border-amber-300 bg-white p-3.5 space-y-2.5">
                        <div className="text-xs font-extrabold text-slate-800">
                          Omzet Gabungan &amp; Tonase
                        </div>
                        <div>
                          <div className="text-[11px] font-semibold text-slate-500">
                            Total Omzet Toko (Periode Aktif)
                          </div>
                          <div className="font-mono text-lg font-extrabold text-orange-700 tabular-nums whitespace-nowrap break-keep">
                            {formatRupiah(focusedStore.totalAmount)}
                          </div>
                        </div>
                        <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 space-y-1 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-600 font-semibold">Total Qty:</span>
                            <span className="font-mono font-bold text-slate-950 tabular-nums whitespace-nowrap">
                              {formatWaQtyText({
                                ctnOrderQty: focusedStore.totalCtnOrderQty,
                                packOrderQty: focusedStore.totalPackOrderQty,
                                packQty: focusedStore.totalPackQty,
                              })}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-600 font-semibold">Tonase (Kg):</span>
                            <span className="font-mono font-bold text-slate-950 tabular-nums whitespace-nowrap">
                              {formatWeightKg(focusedStore.totalWeightKg)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-600 font-semibold">Tonase (Ton):</span>
                            <span className="font-mono font-bold text-emerald-700 tabular-nums whitespace-nowrap">
                              {formatWeightTons(focusedStore.totalWeightTons)}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* 4. Penagihan & Piutang */}
                      <div className="min-w-0 overflow-hidden rounded-xl border border-slate-800 bg-slate-900 p-3.5 text-white space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-amber-400">
                            Penagihan &amp; Piutang Toko
                          </span>
                          <CreditCard className="h-4 w-4 text-emerald-400 shrink-0" />
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-300">Nilai Tertagih Kolektor</div>
                          <div className="font-mono text-lg font-extrabold text-emerald-400 tabular-nums whitespace-nowrap break-keep">
                            {formatRupiah(focusedStore.totalCollectedAmount)}
                          </div>
                        </div>
                        <div className="space-y-1 border-t border-slate-700 pt-2 text-[11px] font-mono tabular-nums">
                          <div className="flex items-center justify-between gap-2 text-slate-300">
                            <span>Total Nilai Faktur:</span>
                            <span className="font-bold text-white whitespace-nowrap">
                              {formatRupiah(focusedStore.totalInvoiceAmount)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-slate-300">
                            <span>Sisa Tagihan:</span>
                            <span className="font-bold text-amber-300 whitespace-nowrap">
                              {formatRupiah(focusedStore.totalRemainingAmount)}
                            </span>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <span
                            className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-bold whitespace-nowrap ${paymentStatusBadgeClass(
                              focusedStore.latestPaymentStatus
                            )}`}
                          >
                            {focusedStore.latestPaymentStatus}
                          </span>
                          {focusedStore.latestPaymentAt && (
                            <span className="text-[10px] text-slate-400">
                              {formatDateTimeWIB(focusedStore.latestPaymentAt)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
      </>
      )}
    </section>
  );
};
