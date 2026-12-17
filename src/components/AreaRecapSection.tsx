import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CreditCard,
  MapPin,
  MessageSquare,
  Target,
  Users,
} from 'lucide-react';
import { AreaRecapSummaryItem, AreaViewMode, SubArea, TransactionFilter, UserRole } from '../types';
import { formatDateID, formatRupiah, formatWeightKg, formatWeightTons } from '../utils/format';
import { formatWaPct, formatWaQtyText } from '../utils/whatsappReport';

interface AreaRecapSectionProps {
  areaSummary: AreaRecapSummaryItem[];
  startDate: string;
  endDate: string;
  totalDays: number;
  selectedAreaId: string;
  onSelectAreaId: (areaId: string) => void;
  subAreas?: SubArea[];
  selectedSubAreaId?: string;
  onSelectSubAreaId?: (subAreaId: string) => void;
  transactionTypeFilter: TransactionFilter;
  viewerRole: UserRole;
  loading?: boolean;
  onOpenWaAreaReport?: (areaId?: string) => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}

export const AreaRecapSection: React.FC<AreaRecapSectionProps> = ({
  areaSummary,
  startDate,
  endDate,
  totalDays,
  selectedAreaId,
  onSelectAreaId,
  subAreas = [],
  selectedSubAreaId = '',
  onSelectSubAreaId,
  transactionTypeFilter,
  viewerRole,
  loading = false,
  onOpenWaAreaReport,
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
  const filteredSubAreas = useMemo(() => {
    if (!selectedAreaId) return subAreas;
    return subAreas.filter((sa) => String(sa.areaId) === String(selectedAreaId));
  }, [subAreas, selectedAreaId]);
  const [viewMode, setViewMode] = useState<AreaViewMode>(
    selectedAreaId || areaSummary.length <= 1 ? 'detail' : 'comparison'
  );
  const [focusedAreaKey, setFocusedAreaKey] = useState<string>('');

  const getAreaKey = (a: AreaRecapSummaryItem) =>
    a.areaId !== null ? String(a.areaId) : `none_${a.areaName}`;

  useEffect(() => {
    if (selectedAreaId) {
      setFocusedAreaKey(selectedAreaId);
      setViewMode('detail');
    } else if (areaSummary.length > 0 && !areaSummary.some((a) => getAreaKey(a) === focusedAreaKey)) {
      setFocusedAreaKey(getAreaKey(areaSummary[0]));
    }
  }, [selectedAreaId, areaSummary, focusedAreaKey]);

  const focusedArea = useMemo(() => {
    if (areaSummary.length === 0) return null;
    return (
      areaSummary.find((a) => getAreaKey(a) === focusedAreaKey) ||
      areaSummary[0]
    );
  }, [areaSummary, focusedAreaKey]);

  const totals = useMemo(() => {
    const memberCount = areaSummary.reduce((s, a) => s + a.memberCount, 0);
    const totalAmount = areaSummary.reduce((s, a) => s + a.totalAmount, 0);
    const sellInAmount = areaSummary.reduce((s, a) => s + a.sellIn.amount, 0);
    const sellOutAmount = areaSummary.reduce((s, a) => s + a.sellOut.amount, 0);
    const totalWeightTons = areaSummary.reduce((s, a) => s + a.totalWeightTons, 0);
    const totalCollectedAmount = areaSummary.reduce((s, a) => s + a.totalCollectedAmount, 0);
    const targetAmount = areaSummary.reduce((s, a) => s + a.targetAmount, 0);
    const hadirDays = areaSummary.reduce((s, a) => s + a.hadirDays, 0);
    const denom = Math.max(
      1,
      areaSummary.reduce((s, a) => s + a.hadirDays + a.izinSakitCutiDays + a.alphaDays, 0)
    );
    const avgAttendancePct = areaSummary.length > 0 ? Math.min(100, Math.round((hadirDays / denom) * 1000) / 10) : 0;
    const targetPct = targetAmount > 0 ? Math.min(999, Math.round((totalAmount / targetAmount) * 1000) / 10) : null;
    return {
      memberCount,
      totalAmount,
      sellInAmount,
      sellOutAmount,
      totalWeightTons,
      totalCollectedAmount,
      targetAmount,
      avgAttendancePct,
      targetPct,
    };
  }, [areaSummary]);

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
              <BarChart3 className="h-4 w-4 sm:h-5 sm:w-5 text-orange-600 shrink-0" />
              <h3 className="text-xs sm:text-base font-extrabold text-slate-950 truncate">
                Rekap Per Area / Wilayah Kerja
              </h3>
              <span className="text-[11px] sm:text-xs font-bold text-slate-600 tabular-nums whitespace-nowrap">
                · {areaSummary.length} area
              </span>
            </div>
            {!isCollapsed && (
              <p className="mt-0.5 text-[11px] sm:text-xs text-slate-600">
                Periode {periodStr} ({totalDays} hari) · Kehadiran, Sell In / Sell Out, Tonase, Penagihan &amp; Target per Area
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
            {canSwitchAreaFilter && onSelectSubAreaId && filteredSubAreas.length > 0 && (
              <select
                aria-label="Filter Sub Area Rekap Area"
                value={selectedSubAreaId}
                onChange={(e) => onSelectSubAreaId(e.target.value)}
                className="min-h-[34px] max-w-[200px] rounded-xl border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-900 focus:border-orange-600 focus:outline-none"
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
            )}

            {/* View mode toggle */}
            <div className="inline-flex rounded-xl border border-slate-300 bg-white p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('comparison')}
                className={`rounded-lg px-2.5 py-1 text-[11px] sm:text-xs font-bold transition whitespace-nowrap ${
                  viewMode === 'comparison'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                Semua Area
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
                Detail Area
              </button>
            </div>

            {onOpenWaAreaReport && (
              <button
                type="button"
                onClick={() =>
                  onOpenWaAreaReport(
                    viewMode === 'detail' && focusedArea?.areaId
                      ? String(focusedArea.areaId)
                      : selectedAreaId || undefined
                  )
                }
                className="inline-flex min-h-[32px] items-center gap-1 rounded-xl bg-emerald-600 px-2.5 py-1 text-[11px] sm:text-xs font-extrabold text-white hover:bg-emerald-700 whitespace-nowrap"
              >
                <MessageSquare className="h-3.5 w-3.5" />
                <span>WA Area</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Body */}
      {!isCollapsed && (
      <div className="p-3 sm:p-5 space-y-3 sm:space-y-4">
        {loading && areaSummary.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center text-xs font-semibold text-slate-500">
            Menyusun rekap perbandingan antar-area...
          </div>
        ) : areaSummary.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center text-xs sm:text-sm font-semibold text-slate-600">
            Belum ada data tim atau transaksi pada cakupan area dan filter yang dipilih.
          </div>
        ) : (
          <>
            {/* Cross-area aggregate summary strip */}
            {areaSummary.length > 1 && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                  <div className="text-[11px] font-bold text-slate-600">Total Kehadiran Cakupan</div>
                  <div className="mt-0.5 font-mono text-base sm:text-lg font-extrabold text-slate-950 tabular-nums whitespace-nowrap">
                    {formatWaPct(totals.avgAttendancePct)}
                  </div>
                  <div className="text-[11px] text-slate-500">{totals.memberCount} anggota aktif</div>
                </div>
                <div className="min-w-0 overflow-hidden rounded-xl border border-blue-200 bg-blue-50/50 p-3">
                  <div className="text-[11px] font-bold text-blue-900">Sell In / Sell Out</div>
                  <div className="mt-0.5 font-mono text-xs sm:text-sm font-extrabold text-blue-950 tabular-nums whitespace-nowrap">
                    In: {formatRupiah(totals.sellInAmount)}
                  </div>
                  <div className="font-mono text-xs font-bold text-emerald-800 tabular-nums whitespace-nowrap">
                    Out: {formatRupiah(totals.sellOutAmount)}
                  </div>
                </div>
                <div className="min-w-0 overflow-hidden rounded-xl border border-amber-200 bg-amber-50/50 p-3">
                  <div className="text-[11px] font-bold text-amber-950">Omzet Gabungan &amp; Tonase</div>
                  <div className="mt-0.5 font-mono text-sm sm:text-base font-extrabold text-orange-700 tabular-nums whitespace-nowrap break-keep">
                    {formatRupiah(totals.totalAmount)}
                  </div>
                  <div className="font-mono text-[11px] font-bold text-slate-600 tabular-nums whitespace-nowrap">
                    {formatWeightTons(totals.totalWeightTons)}
                  </div>
                </div>
                <div className="min-w-0 overflow-hidden rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
                  <div className="text-[11px] font-bold text-emerald-950">Tertagih &amp; Target Area</div>
                  <div className="mt-0.5 font-mono text-sm font-extrabold text-emerald-800 tabular-nums whitespace-nowrap break-keep">
                    {formatRupiah(totals.totalCollectedAmount)}
                  </div>
                  <div className="font-mono text-[11px] font-bold text-slate-700 tabular-nums whitespace-nowrap">
                    {totals.targetPct !== null ? `Capai Target: ${formatWaPct(totals.targetPct)}` : 'Target: —'}
                  </div>
                </div>
              </div>
            )}

            {/* Mode 1: Comparison across all accessible areas */}
            {viewMode === 'comparison' ? (
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                  <thead className="bg-slate-900 text-white">
                    <tr>
                      <th className="px-3.5 py-2.5 font-bold whitespace-nowrap">Area / Wilayah</th>
                      <th className="px-3.5 py-2.5 font-bold whitespace-nowrap">Kehadiran Tim</th>
                      {transactionTypeFilter !== 'sell_out' && (
                        <th className="px-3.5 py-2.5 font-bold whitespace-nowrap text-right">Sell In</th>
                      )}
                      {transactionTypeFilter !== 'sell_in' && (
                        <th className="px-3.5 py-2.5 font-bold whitespace-nowrap text-right">Sell Out</th>
                      )}
                      <th className="px-3.5 py-2.5 font-bold whitespace-nowrap text-right">
                        Omzet Gabungan &amp; Qty/Tonase
                      </th>
                      <th className="px-3.5 py-2.5 font-bold whitespace-nowrap text-right">Tertagih Kolektor</th>
                      <th className="px-3.5 py-2.5 font-bold whitespace-nowrap text-right">Pencapaian Target</th>
                      <th className="px-3.5 py-2.5 font-bold whitespace-nowrap text-center">Rincian</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white">
                    {areaSummary.map((ar) => {
                      const k = getAreaKey(ar);
                      const pctTarget = ar.targetAchievementPct;
                      const pctBadgeCls =
                        pctTarget === null
                          ? 'border-slate-200 bg-slate-100 text-slate-600'
                          : pctTarget >= 100
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                          : pctTarget >= 70
                          ? 'border-amber-300 bg-amber-50 text-amber-800'
                          : 'border-red-300 bg-red-50 text-red-800';
                      const qtyText = formatWaQtyText({
                        ctnOrderQty: ar.totalCtnOrderQty,
                        packOrderQty: ar.totalPackOrderQty,
                        packQty: ar.totalPackQty,
                      });

                      return (
                        <tr key={k} className="hover:bg-slate-50/80 transition">
                          <td className="px-3.5 py-3 align-top">
                            <div className="flex items-center gap-1.5 font-extrabold text-slate-950 whitespace-nowrap">
                              <MapPin className="h-3.5 w-3.5 text-orange-600 shrink-0" />
                              <span>{ar.areaName}</span>
                              {ar.areaCode && (
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-600">
                                  {ar.areaCode}
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-500">
                              {ar.memberCount} anggota tim
                            </div>
                          </td>
                          <td className="px-3.5 py-3 align-top">
                            <div className="font-mono text-xs font-extrabold text-slate-950 tabular-nums whitespace-nowrap">
                              {formatWaPct(ar.attendancePct)} Hadir
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-600 whitespace-nowrap">
                              {totalDays <= 1
                                ? `${ar.hadirMembers} H · ${ar.izinSakitCutiMembers} ISC · ${ar.alphaMembers} A`
                                : `${ar.hadirDays}h H · ${ar.izinSakitCutiDays}h ISC · ${ar.alphaDays}h A`}
                            </div>
                          </td>
                          {transactionTypeFilter !== 'sell_out' && (
                            <td className="px-3.5 py-3 align-top text-right">
                              <div className="font-mono text-xs font-bold text-blue-900 tabular-nums whitespace-nowrap">
                                {formatRupiah(ar.sellIn.amount)}
                              </div>
                              <div className="font-mono text-[10px] text-slate-500 tabular-nums whitespace-nowrap">
                                {formatWeightTons(ar.sellIn.weightTons)}
                              </div>
                            </td>
                          )}
                          {transactionTypeFilter !== 'sell_in' && (
                            <td className="px-3.5 py-3 align-top text-right">
                              <div className="font-mono text-xs font-bold text-emerald-800 tabular-nums whitespace-nowrap">
                                {formatRupiah(ar.sellOut.amount)}
                              </div>
                              <div className="font-mono text-[10px] text-slate-500 tabular-nums whitespace-nowrap">
                                {formatWeightTons(ar.sellOut.weightTons)}
                              </div>
                            </td>
                          )}
                          <td className="px-3.5 py-3 align-top text-right">
                            <div className="font-mono text-xs sm:text-sm font-extrabold text-slate-950 tabular-nums whitespace-nowrap break-keep">
                              {formatRupiah(ar.totalAmount)}
                            </div>
                            <div className="font-mono text-[11px] text-slate-600 tabular-nums whitespace-nowrap">
                              {qtyText} · {formatWeightTons(ar.totalWeightTons)}
                            </div>
                          </td>
                          <td className="px-3.5 py-3 align-top text-right">
                            <div className="font-mono text-xs font-bold text-emerald-700 tabular-nums whitespace-nowrap">
                              {formatRupiah(ar.totalCollectedAmount)}
                            </div>
                            <div className="text-[10px] text-slate-500 whitespace-nowrap">
                              {ar.collectionCount} faktur
                            </div>
                          </td>
                          <td className="px-3.5 py-3 align-top text-right">
                            <span
                              className={`inline-block rounded-md border px-2 py-0.5 font-mono text-xs font-extrabold tabular-nums whitespace-nowrap ${pctBadgeCls}`}
                            >
                              {pctTarget !== null ? formatWaPct(pctTarget) : '—'}
                            </span>
                            {ar.targetAmount > 0 && (
                              <div className="mt-0.5 font-mono text-[10px] text-slate-500 tabular-nums whitespace-nowrap">
                                / {formatRupiah(ar.targetAmount)}
                              </div>
                            )}
                          </td>
                          <td className="px-3.5 py-3 align-top text-center">
                            <button
                              type="button"
                              onClick={() => {
                                setFocusedAreaKey(k);
                                setViewMode('detail');
                              }}
                              className="inline-flex min-h-[30px] items-center rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-800 hover:bg-slate-100 whitespace-nowrap"
                            >
                              Detail
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              /* Mode 2: Detail per selected area */
              <div className="space-y-4">
                {areaSummary.length > 1 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-slate-700">Pilih Area Detail:</span>
                    {areaSummary.map((ar) => {
                      const k = getAreaKey(ar);
                      const active = focusedArea && getAreaKey(focusedArea) === k;
                      return (
                        <button
                          key={k}
                          type="button"
                          onClick={() => setFocusedAreaKey(k)}
                          className={`rounded-xl border px-3 py-1.5 text-xs font-bold transition whitespace-nowrap ${
                            active
                              ? 'border-orange-600 bg-orange-600 text-white'
                              : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
                          }`}
                        >
                          {ar.areaName} ({ar.memberCount})
                        </button>
                      );
                    })}
                  </div>
                )}

                {focusedArea && (
                  <div className="rounded-2xl border border-slate-200 bg-slate-50/50 p-4 sm:p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <MapPin className="h-5 w-5 text-orange-600 shrink-0" />
                          <h4 className="text-base sm:text-lg font-extrabold text-slate-950">
                            {focusedArea.areaName}
                          </h4>
                          {focusedArea.areaCode && (
                            <span className="rounded bg-slate-200 px-2 py-0.5 font-mono text-xs font-bold text-slate-800">
                              {focusedArea.areaCode}
                            </span>
                          )}
                          <span className="inline-flex items-center gap-1 rounded bg-white border border-slate-300 px-2 py-0.5 text-xs font-bold text-slate-700">
                            <Users className="h-3.5 w-3.5 text-slate-600" />
                            {focusedArea.memberCount} anggota
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-slate-600">
                          Sumber Target: {focusedArea.targetSourceLabel}
                        </p>
                      </div>

                      {canSwitchAreaFilter && focusedArea.areaId !== null && (
                        <div className="flex flex-wrap items-center gap-2">
                          {selectedAreaId === String(focusedArea.areaId) ? (
                            <button
                              type="button"
                              onClick={() => onSelectAreaId('')}
                              className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
                            >
                              Tampilkan Semua Area
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onSelectAreaId(String(focusedArea.areaId))}
                              className="rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-slate-800"
                            >
                              Fokuskan Filter Monitoring ke Area Ini
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                      {/* Attendance block */}
                      <div className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white p-3.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold text-slate-800">
                            Ringkasan Kehadiran
                          </span>
                          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                        </div>
                        <div className="font-mono text-xl font-extrabold text-slate-950 tabular-nums whitespace-nowrap">
                          {formatWaPct(focusedArea.attendancePct)}
                        </div>
                        <div className="grid grid-cols-2 gap-1.5 text-[11px] text-slate-700">
                          <div className="rounded-lg bg-emerald-50 px-2 py-1 font-semibold">
                            Hadir: <span className="font-mono font-bold">{totalDays <= 1 ? `${focusedArea.hadirMembers} org` : `${focusedArea.hadirDays} hari`}</span>
                          </div>
                          <div className="rounded-lg bg-amber-50 px-2 py-1 font-semibold">
                            I/S/C: <span className="font-mono font-bold">{totalDays <= 1 ? `${focusedArea.izinSakitCutiMembers} org` : `${focusedArea.izinSakitCutiDays} hari`}</span>
                          </div>
                          <div className="rounded-lg bg-slate-100 px-2 py-1 font-semibold">
                            Libur: <span className="font-mono font-bold">{totalDays <= 1 ? `${focusedArea.liburMembers} org` : `${focusedArea.liburDays} hari`}</span>
                          </div>
                          <div className="rounded-lg bg-red-50 px-2 py-1 font-semibold text-red-900">
                            Alpha: <span className="font-mono font-bold">{totalDays <= 1 ? `${focusedArea.alphaMembers} org` : `${focusedArea.alphaDays} hari`}</span>
                          </div>
                        </div>
                      </div>

                      {/* Sell In / Sell Out block */}
                      <div className="min-w-0 overflow-hidden rounded-xl border border-blue-200 bg-white p-3.5 space-y-2">
                        <div className="text-xs font-extrabold text-slate-800">
                          Rekap Sell In &amp; Sell Out
                        </div>
                        {transactionTypeFilter !== 'sell_out' && (
                          <div className="sell-in-dark-card rounded-lg border border-[#3b82f6] bg-[#0c192e] p-2">
                            <div className="sell-in-title flex items-center justify-between gap-2 text-[11px] font-bold text-[#93c5fd]">
                              <span>SELL IN</span>
                              <span className="font-mono tabular-nums whitespace-nowrap text-[#bfdbfe]">
                                {formatWeightTons(focusedArea.sellIn.weightTons)}
                              </span>
                            </div>
                            <div className="sell-in-amount font-mono text-sm font-extrabold text-[#ffffff] tabular-nums whitespace-nowrap break-keep">
                              {formatRupiah(focusedArea.sellIn.amount)}
                            </div>
                            <div className="sell-in-meta font-mono text-[10px] text-[#bfdbfe]">
                              {formatWaQtyText(focusedArea.sellIn)}
                            </div>
                          </div>
                        )}
                        {transactionTypeFilter !== 'sell_in' && (
                          <div className="sell-out-dark-card rounded-lg border border-[#10b981] bg-[#07261e] p-2">
                            <div className="sell-out-title flex items-center justify-between gap-2 text-[11px] font-bold text-[#6ee7b7]">
                              <span>SELL OUT</span>
                              <span className="font-mono tabular-nums whitespace-nowrap text-[#a7f3d0]">
                                {formatWeightTons(focusedArea.sellOut.weightTons)}
                              </span>
                            </div>
                            <div className="sell-out-amount font-mono text-sm font-extrabold text-[#ffffff] tabular-nums whitespace-nowrap break-keep">
                              {formatRupiah(focusedArea.sellOut.amount)}
                            </div>
                            <div className="sell-out-meta font-mono text-[10px] text-[#a7f3d0]">
                              {formatWaQtyText(focusedArea.sellOut)}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Combined Sales & Collector */}
                      <div className="min-w-0 overflow-hidden rounded-xl border border-amber-300 bg-white p-3.5 space-y-2.5">
                        <div className="text-xs font-extrabold text-slate-800">
                          Omzet Gabungan &amp; Kolektor
                        </div>
                        <div>
                          <div className="text-[11px] font-semibold text-slate-500">Total Omzet Gabungan</div>
                          <div className="font-mono text-base sm:text-lg font-extrabold text-orange-700 tabular-nums whitespace-nowrap break-keep">
                            {formatRupiah(focusedArea.totalAmount)}
                          </div>
                          <div className="font-mono text-[11px] font-bold text-slate-700 tabular-nums">
                            {formatWaQtyText({
                              ctnOrderQty: focusedArea.totalCtnOrderQty,
                              packOrderQty: focusedArea.totalPackOrderQty,
                              packQty: focusedArea.totalPackQty,
                            })}{' '}
                            · {formatWeightKg(focusedArea.totalWeightKg)} ({formatWeightTons(focusedArea.totalWeightTons)})
                          </div>
                        </div>
                        <div className="border-t border-slate-100 pt-2">
                          <div className="flex items-center gap-1 text-[11px] font-bold text-emerald-900">
                            <CreditCard className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                            <span>Tertagih Kolektor ({focusedArea.collectionCount} faktur)</span>
                          </div>
                          <div className="font-mono text-sm font-extrabold text-emerald-700 tabular-nums whitespace-nowrap">
                            {formatRupiah(focusedArea.totalCollectedAmount)}
                          </div>
                        </div>
                      </div>

                      {/* Target Achievement */}
                      <div className="min-w-0 overflow-hidden rounded-xl border border-slate-800 bg-slate-900 p-3.5 text-white space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-amber-400">
                            Pencapaian Target Area
                          </span>
                          <Target className="h-4 w-4 text-amber-400 shrink-0" />
                        </div>
                        <div className="font-mono text-2xl font-extrabold text-white tabular-nums whitespace-nowrap">
                          {focusedArea.targetAchievementPct !== null
                            ? formatWaPct(focusedArea.targetAchievementPct)
                            : '—'}
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-700">
                          <div
                            className={`h-full rounded-full ${
                              (focusedArea.targetAchievementPct ?? 0) >= 100
                                ? 'bg-emerald-500'
                                : 'bg-orange-500'
                            }`}
                            style={{
                              width: `${Math.min(100, focusedArea.targetAchievementPct ?? 0)}%`,
                            }}
                          />
                        </div>
                        {focusedArea.targetAmount > 0 ? (
                          <div className="font-mono text-[11px] text-slate-300 tabular-nums">
                            <div>Realisasi: {formatRupiah(focusedArea.targetActualAmount)}</div>
                            <div>Target: {formatRupiah(focusedArea.targetAmount)}</div>
                          </div>
                        ) : (
                          <div className="text-[11px] text-slate-400">
                            Target area belum dikonfigurasi.
                          </div>
                        )}
                        {focusedArea.targetTons > 0 && (
                          <div className="font-mono text-[11px] text-emerald-400 tabular-nums">
                            Tonase: {formatWeightTons(focusedArea.targetActualTons)} /{' '}
                            {formatWeightTons(focusedArea.targetTons)}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
      )}
    </section>
  );
};
