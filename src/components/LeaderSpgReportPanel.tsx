import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Edit3,
  MapPin,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Snowflake,
  Sparkles,
  Store,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { GpsPosition } from '../hooks/useGeolocation';
import { QueuedAction } from '../hooks/useOfflineQueue';
import {
  getRoleRank,
  LeaderSpgAsmReviewStatus,
  LeaderSpgCompetitorInfo,
  LeaderSpgDailyReport,
  LeaderSpgEvaluationItem,
  LeaderSpgEventSummary,
  LeaderSpgFollowUpPriority,
  LeaderSpgFreezerIssueStatus,
  LeaderSpgRatingLevel,
  LeaderSpgStockIssueStatus,
  LeaderSpgStoreAvailStatus,
  LeaderSpgStoreCheckItem,
  LeaderSpgStorePlacement,
  LeaderSpgSubordinateAttendanceSnapshot,
  LeaderSpgSubordinateInfo,
  LeaderSpgSubordinateTarget,
  LeaderSpgWorkspaceResponse,
  LightboxPhoto,
  User,
} from '../types';
import { apiFetch } from '../utils/api';
import { shouldTreatAsOfflineError } from '../utils/apiError';
import { formatDateTimeWIB, formatRupiah, getTodayDateKeyJakarta } from '../utils/format';
import { CompressedPhotoResult } from '../utils/watermark';
import { CameraCaptureModal } from './CameraCaptureModal';
import { ClickableEmployeeName, ClickableStoreName } from './EntityDrilldownContext';
import { MultiPhotoPicker, StagedPhoto } from './MultiPhotoPicker';

interface PlacementDraftRow extends LeaderSpgStorePlacement {
  _rowId: string;
}

interface StoreCheckDraftRow extends LeaderSpgStoreCheckItem {
  _rowId: string;
}

function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey || '').trim());
  if (!m) return dateKey;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  const y = dt.getUTCFullYear();
  const mo = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${mo}-${d}`;
}

export function getAsmReviewMeta(status: LeaderSpgAsmReviewStatus): {
  label: string;
  textClass: string;
  boxClass: string;
} {
  if (status === 'approved') {
    return {
      label: 'Disetujui ASM',
      textClass: 'text-emerald-800 dark:text-emerald-300',
      boxClass: 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30',
    };
  }
  if (status === 'revision_needed') {
    return {
      label: 'Perlu Perbaikan',
      textClass: 'text-rose-800 dark:text-rose-300',
      boxClass: 'border-rose-300 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30',
    };
  }
  return {
    label: 'Menunggu Review ASM',
    textClass: 'text-amber-800 dark:text-amber-300',
    boxClass: 'border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30',
  };
}

export function countReportCriticalIssues(report: LeaderSpgDailyReport): {
  freezerIssues: number;
  stockIssues: number;
} {
  let freezerIssues = 0;
  let stockIssues = 0;
  for (const sc of report.storeChecks || []) {
    if (
      sc.freezerIssueStatus === 'Freezer Rusak/Mati' ||
      sc.freezerIssueStatus === 'Tidak Ada Freezer' ||
      sc.freezerStatus === 'Tidak Tersedia'
    ) {
      freezerIssues += 1;
    }
    if (
      sc.stockIssueStatus === 'Stok Habis' ||
      sc.stockIssueStatus === 'Stok Menipis' ||
      sc.stockStatus === 'Tidak Tersedia'
    ) {
      stockIssues += 1;
    }
  }
  return { freezerIssues, stockIssues };
}

interface LeaderSpgReportCardProps {
  report: LeaderSpgDailyReport;
  currentUser: User;
  canAsmReview?: boolean;
  onReviewSubmit?: (
    reportId: number,
    status: LeaderSpgAsmReviewStatus,
    note: string
  ) => Promise<void>;
  onEdit?: (report: LeaderSpgDailyReport) => void;
  onDelete?: (report: LeaderSpgDailyReport) => void;
  onOpenPhoto?: (photo: LightboxPhoto) => void;
  defaultExpanded?: boolean;
}

export const LeaderSpgReportCard: React.FC<LeaderSpgReportCardProps> = ({
  report,
  currentUser,
  canAsmReview = false,
  onReviewSubmit,
  onEdit,
  onDelete,
  onOpenPhoto,
  defaultExpanded = false,
}) => {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewNote, setReviewNote] = useState(report.asmReviewNote || '');
  const [submittingReview, setSubmittingReview] = useState(false);

  const reviewMeta = getAsmReviewMeta(report.asmReviewStatus);
  const issues = countReportCriticalIssues(report);
  const isOwner = Number(currentUser.id) === Number(report.userId);
  const isSuperAdmin = currentUser.role === 'Super Admin';
  const canEditThis =
    Boolean(onEdit) &&
    (isSuperAdmin || (isOwner && report.asmReviewStatus !== 'approved'));
  const canDeleteThis =
    Boolean(onDelete) &&
    (isSuperAdmin || (isOwner && report.asmReviewStatus !== 'approved'));

  const handleReviewAction = async (nextStatus: LeaderSpgAsmReviewStatus) => {
    if (!onReviewSubmit) return;
    setSubmittingReview(true);
    try {
      await onReviewSubmit(report.id, nextStatus, reviewNote);
      setReviewOpen(false);
    } finally {
      setSubmittingReview(false);
    }
  };

  const placementsBySpg = useMemo(() => {
    const map = new Map<string, LeaderSpgStorePlacement[]>();
    for (const p of report.placements || []) {
      const k = p.subordinateName || `SPG #${p.subordinateId}`;
      const arr = map.get(k) || [];
      arr.push(p);
      map.set(k, arr);
    }
    return Array.from(map.entries());
  }, [report.placements]);

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
      {/* Summary Header Row */}
      <div className="p-3.5 sm:p-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-bold text-slate-950 dark:text-slate-100">
            <ClickableEmployeeName
              userId={report.userId}
              name={report.userName}
              className="font-extrabold text-slate-950 dark:text-white"
            />
            <span className="text-slate-400">·</span>
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">
              {report.userRole}
              {report.areaName ? ` · Area ${report.areaName}` : ''}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
            <span>{report.dateKey}</span>
            <span>·</span>
            <span>Call Plan {report.callPlanRealizedCount}/{report.callPlanTargetCount} toko</span>
            <span>·</span>
            <span>{(report.placements || []).length} penempatan SPG</span>
            <span>·</span>
            <span>{(report.storeChecks || []).length} cek toko</span>
            {report.salesTargetAmount > 0 && (
              <>
                <span>·</span>
                <span>Target {formatRupiah(report.salesTargetAmount)}</span>
              </>
            )}
          </div>
          {(issues.freezerIssues > 0 || issues.stockIssues > 0) && (
            <div className="flex flex-wrap items-center gap-3 pt-0.5 text-xs font-bold text-rose-700 dark:text-rose-400">
              {issues.freezerIssues > 0 && (
                <span className="inline-flex items-center gap-1">
                  <Snowflake className="h-3.5 w-3.5" />
                  {issues.freezerIssues} Kendala Freezer
                </span>
              )}
              {issues.stockIssues > 0 && (
                <span className="inline-flex items-center gap-1">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  {issues.stockIssues} Stok Menipis/Habis
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className={`rounded-lg border px-2.5 py-1 text-xs font-bold ${reviewMeta.boxClass} ${reviewMeta.textClass}`}>
            {reviewMeta.label}
          </div>
          {canEditThis && (
            <button
              type="button"
              onClick={() => onEdit?.(report)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Edit3 className="h-3.5 w-3.5" />
              <span>Edit</span>
            </button>
          )}
          {canDeleteThis && (
            <button
              type="button"
              onClick={() => onDelete?.(report)}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 dark:border-rose-800 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 text-xs font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
          >
            <span>{expanded ? 'Tutup Detail' : 'Lihat Detail'}</span>
            {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {/* Expanded Details */}
      {expanded && (
        <div className="border-t border-slate-200 dark:border-slate-800 p-3.5 sm:p-4 space-y-4 bg-slate-50/50 dark:bg-[#0B1220]/50 text-xs">
          {/* 1. Call Plan & Sales Target + Rekap Kehadiran SPG */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <div className="font-extrabold text-slate-900 dark:text-slate-100">
                1. Kunjungan / Call Plan &amp; Target Penjualan
              </div>
              <div className="text-slate-700 dark:text-slate-300 space-y-1">
                <div>
                  Realisasi Kunjungan:{' '}
                  <strong className="font-mono tabular-nums">
                    {report.callPlanRealizedCount} / {report.callPlanTargetCount} toko
                  </strong>
                </div>
                {report.callPlanStores.length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-slate-500 dark:text-slate-400">Toko:</span>
                    {report.callPlanStores.map((st, idx) => (
                      <React.Fragment key={`${st}_${idx}`}>
                        {idx > 0 && <span className="text-slate-400">·</span>}
                        <ClickableStoreName name={st} className="font-semibold text-blue-800 dark:text-blue-300" />
                      </React.Fragment>
                    ))}
                  </div>
                )}
                {report.callPlanNotes && (
                  <div className="text-slate-600 dark:text-slate-400">Catatan: {report.callPlanNotes}</div>
                )}
                {(report.salesTargetAmount > 0 || report.salesRealizedAmount > 0) && (
                  <div className="pt-1 font-mono tabular-nums">
                    Target ({report.salesTargetPeriodLabel || 'Harian'}):{' '}
                    <strong>{formatRupiah(report.salesTargetAmount)}</strong>
                    {report.salesRealizedAmount > 0 && (
                      <> · Realisasi: <strong>{formatRupiah(report.salesRealizedAmount)}</strong></>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="font-extrabold text-slate-900 dark:text-slate-100">
                2. Rekap Kehadiran SPG Bawahan ({report.dateKey})
              </div>
              {(report.spgAttendanceSnapshot || []).length === 0 ? (
                <div className="text-slate-500 dark:text-slate-400">Tidak ada snapshot kehadiran SPG.</div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827]">
                  {report.spgAttendanceSnapshot.map((att) => (
                    <div key={att.userId} className="px-2.5 py-1.5 flex items-center justify-between gap-2">
                      <ClickableEmployeeName
                        userId={att.userId}
                        name={att.fullName}
                        className="font-semibold text-slate-800 dark:text-slate-200 truncate"
                      />
                      <span className="font-mono text-[11px] font-bold text-slate-700 dark:text-slate-300 shrink-0">
                        {att.attendanceStatus}
                        {att.storeName ? ` · ${att.storeName}` : ''}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* 3. Multi-Penempatan Toko & Jadwal SPG */}
          {placementsBySpg.length > 0 && (
            <div className="space-y-1.5">
              <div className="font-extrabold text-slate-900 dark:text-slate-100">
                3. Daftar SPG Bawahan, Penjadwalan &amp; Multi-Penempatan Toko
              </div>
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827]">
                {placementsBySpg.map(([spgName, rows]) => (
                  <div key={spgName} className="p-2.5 space-y-1">
                    <div className="font-bold text-slate-900 dark:text-slate-100">{spgName}</div>
                    <div className="space-y-1 pl-2 border-l-2 border-slate-200 dark:border-slate-700">
                      {rows.map((p, idx) => (
                        <div key={`${p.storeName}_${idx}`} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-slate-700 dark:text-slate-300">
                          <ClickableStoreName name={p.storeName} className="font-semibold text-slate-900 dark:text-white" />
                          <span className="font-mono tabular-nums font-bold text-orange-700 dark:text-orange-400">
                            {p.durationDays} hari
                          </span>
                          <span className="text-slate-400">·</span>
                          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {p.startDate || '-'} s.d. {p.endDate || '-'} ({p.schedulePattern || 'Harian'})
                          </span>
                          {p.scheduleNotes && (
                            <span className="text-slate-500 dark:text-slate-400">· {p.scheduleNotes}</span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 4. Target & Penilaian 3 Aspek + Coaching SPG */}
          {((report.subordinateTargets || []).length > 0 ||
            (report.evaluations || []).length > 0 ||
            report.coachingNotes) && (
            <div className="space-y-2">
              <div className="font-extrabold text-slate-900 dark:text-slate-100">
                4. Target, Penilaian SPG (Kedisiplinan / Kerapihan / Attitude) &amp; Coaching
              </div>
              {report.coachingNotes && (
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-2.5 space-y-1">
                  <div className="font-bold text-slate-900 dark:text-slate-100">
                    Catatan Coaching SPG
                    {report.coachingSubordinateNames.length > 0
                      ? ` (${report.coachingSubordinateNames.join(', ')})`
                      : ''}
                  </div>
                  <div className="text-slate-700 dark:text-slate-300 whitespace-pre-line">
                    {report.coachingNotes}
                  </div>
                </div>
              )}

              {(report.evaluations || []).length > 0 && (
                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#111827]">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                        <th className="py-2 px-2.5 font-bold">Nama SPG</th>
                        <th className="py-2 px-2.5 font-bold">Kedisiplinan</th>
                        <th className="py-2 px-2.5 font-bold">Kerapihan</th>
                        <th className="py-2 px-2.5 font-bold">Attitude</th>
                        <th className="py-2 px-2.5 font-bold">Target SPG</th>
                        <th className="py-2 px-2.5 font-bold">Catatan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {report.evaluations.map((ev) => {
                        const tgt = (report.subordinateTargets || []).find(
                          (t) => Number(t.subordinateId) === Number(ev.subordinateId)
                        );
                        return (
                          <tr key={ev.subordinateId}>
                            <td className="py-2 px-2.5 font-semibold text-slate-900 dark:text-slate-100">
                              <ClickableEmployeeName userId={ev.subordinateId} name={ev.subordinateName} />
                            </td>
                            <td className="py-2 px-2.5 font-semibold">{ev.discipline}</td>
                            <td className="py-2 px-2.5 font-semibold">{ev.neatness}</td>
                            <td className="py-2 px-2.5 font-semibold">{ev.attitude}</td>
                            <td className="py-2 px-2.5 font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-300">
                              {tgt
                                ? [
                                    tgt.targetSalesAmount > 0 ? formatRupiah(tgt.targetSalesAmount) : '',
                                    tgt.targetVisits > 0 ? `${tgt.targetVisits} toko` : '',
                                    tgt.targetWorkNote || '',
                                  ]
                                    .filter(Boolean)
                                    .join(' · ') || '-'
                                : '-'}
                            </td>
                            <td className="py-2 px-2.5 text-slate-600 dark:text-slate-400">
                              {ev.notes || '-'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* 5. Cek Kondisi Toko */}
          {(report.storeChecks || []).length > 0 && (
            <div className="space-y-1.5">
              <div className="font-extrabold text-slate-900 dark:text-slate-100">
                5. Cek Kondisi Toko (Freezer, Spanduk/Banner, Stok Barang)
              </div>
              <div className="space-y-2">
                {report.storeChecks.map((sc, idx) => {
                  const hasFreezerIssue =
                    sc.freezerIssueStatus !== 'Normal' || sc.freezerStatus === 'Tidak Tersedia';
                  const hasStockIssue =
                    sc.stockIssueStatus !== 'Aman' || sc.stockStatus === 'Tidak Tersedia';
                  return (
                    <div
                      key={`${sc.storeName}_${idx}`}
                      className={`rounded-lg border p-2.5 bg-white dark:bg-[#111827] space-y-1.5 ${
                        hasFreezerIssue || hasStockIssue
                          ? 'border-rose-300 dark:border-rose-800'
                          : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <div className="font-bold text-slate-950 dark:text-white flex items-center gap-2">
                        <Store className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                        <ClickableStoreName name={sc.storeName} />
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                        <div>
                          <div className="font-semibold text-slate-800 dark:text-slate-200">
                            Freezer: {sc.freezerStatus}
                            {sc.freezerIssueStatus !== 'Normal' && (
                              <span className="ml-1 text-rose-700 dark:text-rose-400">
                                ({sc.freezerIssueStatus})
                              </span>
                            )}
                          </div>
                          {sc.freezerNote && (
                            <div className="text-slate-600 dark:text-slate-400">Ket: {sc.freezerNote}</div>
                          )}
                        </div>
                        <div>
                          <div className="font-semibold text-slate-800 dark:text-slate-200">
                            Spanduk / Banner: {sc.bannerStatus}
                          </div>
                          {sc.bannerNote && (
                            <div className="text-slate-600 dark:text-slate-400">Ket: {sc.bannerNote}</div>
                          )}
                        </div>
                        <div>
                          <div className="font-semibold text-slate-800 dark:text-slate-200">
                            Stok Barang: {sc.stockStatus}
                            {sc.stockIssueStatus !== 'Aman' && (
                              <span className="ml-1 text-rose-700 dark:text-rose-400">
                                ({sc.stockIssueStatus})
                              </span>
                            )}
                          </div>
                          {sc.stockNote && (
                            <div className="text-slate-600 dark:text-slate-400">Ket: {sc.stockNote}</div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 6. Informasi Kompetitor & Ringkasan Event */}
          {(report.competitorInfo?.hasCompetitorActivity || report.eventSummary?.hasEvent) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {report.competitorInfo?.hasCompetitorActivity && (
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-2.5 space-y-1">
                  <div className="font-extrabold text-slate-900 dark:text-slate-100">
                    Informasi Kompetitor: {report.competitorInfo.brandName || '-'}
                  </div>
                  {report.competitorInfo.priceInfo && (
                    <div>Harga: {report.competitorInfo.priceInfo}</div>
                  )}
                  {report.competitorInfo.promoInfo && (
                    <div>Promo: {report.competitorInfo.promoInfo}</div>
                  )}
                  {report.competitorInfo.displayAndStockInfo && (
                    <div>Display/Stok: {report.competitorInfo.displayAndStockInfo}</div>
                  )}
                  {report.competitorInfo.notes && (
                    <div className="text-slate-600 dark:text-slate-400">{report.competitorInfo.notes}</div>
                  )}
                </div>
              )}

              {report.eventSummary?.hasEvent && (
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-2.5 space-y-1">
                  <div className="font-extrabold text-slate-900 dark:text-slate-100">
                    Ringkasan Event: {report.eventSummary.eventName || '-'}
                  </div>
                  {(report.eventSummary.participatingSpgNames || []).length > 0 && (
                    <div>SPG Bertugas: {report.eventSummary.participatingSpgNames.join(', ')}</div>
                  )}
                  {report.eventSummary.activitiesSummary && (
                    <div>Aktivitas: {report.eventSummary.activitiesSummary}</div>
                  )}
                  {report.eventSummary.samplingAndSalesResult && (
                    <div>Hasil Sampling/Penjualan: {report.eventSummary.samplingAndSalesResult}</div>
                  )}
                  {report.eventSummary.obstacles && (
                    <div className="text-rose-700 dark:text-rose-400">Kendala: {report.eventSummary.obstacles}</div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 7. Foto Dokumentasi & Tindak Lanjut + Review ASM */}
          {(report.photos || []).length > 0 && (
            <div className="space-y-1.5">
              <div className="font-extrabold text-slate-900 dark:text-slate-100">
                Bukti Foto Kondisi Toko &amp; Kegiatan ({report.photos.length})
              </div>
              <div className="flex flex-wrap gap-2">
                {report.photos.map((ph, idx) => (
                  <button
                    key={`${ph.photoFilename}_${idx}`}
                    type="button"
                    onClick={() =>
                      onOpenPhoto?.({
                        url: ph.photoUrl,
                        title: `Laporan Leader SPG · ${report.userName}`,
                        subtitle: `${report.dateKey}${ph.caption ? ` · ${ph.caption}` : ''}`,
                      })
                    }
                    className="h-16 w-16 rounded-lg overflow-hidden border border-slate-300 dark:border-slate-700 hover:opacity-90"
                  >
                    <img
                      src={ph.photoUrl}
                      alt={ph.caption || `Foto ${idx + 1}`}
                      className="h-full w-full object-cover"
                    />
                  </button>
                ))}
              </div>
            </div>
          )}

          {(report.followUpActionPlan || report.asmReviewNote || canAsmReview) && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3 space-y-2">
              {report.followUpActionPlan && (
                <div>
                  <span className="font-extrabold text-slate-900 dark:text-slate-100">
                    Tindak Lanjut ({report.followUpPriority}):
                  </span>{' '}
                  <span className="text-slate-700 dark:text-slate-300">{report.followUpActionPlan}</span>
                </div>
              )}
              {report.asmReviewNote && (
                <div className={`rounded-lg border p-2 ${reviewMeta.boxClass}`}>
                  <div className={`font-bold ${reviewMeta.textClass}`}>
                    Review ASM ({reviewMeta.label})
                    {report.asmReviewedByName ? ` · oleh ${report.asmReviewedByName}` : ''}
                    {report.asmReviewedAt ? ` · ${formatDateTimeWIB(report.asmReviewedAt)}` : ''}
                  </div>
                  <div className="text-slate-800 dark:text-slate-200 mt-0.5">{report.asmReviewNote}</div>
                </div>
              )}

              {canAsmReview && onReviewSubmit && (
                <div className="pt-1">
                  {!reviewOpen ? (
                    <button
                      type="button"
                      onClick={() => {
                        setReviewNote(report.asmReviewNote || '');
                        setReviewOpen(true);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-blue-900 dark:border-blue-500 bg-blue-900 dark:bg-blue-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-800"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      <span>Proses Review ASM</span>
                    </button>
                  ) : (
                    <div className="space-y-2 pt-1 border-t border-slate-200 dark:border-slate-800">
                      <textarea
                        rows={2}
                        value={reviewNote}
                        onChange={(e) => setReviewNote(e.target.value)}
                        placeholder="Tulis catatan atau arahan ASM untuk Leader SPG..."
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={submittingReview}
                          onClick={() => handleReviewAction('approved')}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-60"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>Setujui Laporan</span>
                        </button>
                        <button
                          type="button"
                          disabled={submittingReview}
                          onClick={() => handleReviewAction('revision_needed')}
                          className="inline-flex items-center gap-1 rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-800 disabled:opacity-60"
                        >
                          <AlertTriangle className="h-3.5 w-3.5" />
                          <span>Minta Perbaikan</span>
                        </button>
                        <button
                          type="button"
                          disabled={submittingReview}
                          onClick={() => setReviewOpen(false)}
                          className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300"
                        >
                          Batal
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
            Dilaporkan: {formatDateTimeWIB(report.reportedAt)}
            {report.updatedAt ? ` · Diperbarui: ${formatDateTimeWIB(report.updatedAt)}` : ''}
          </div>
        </div>
      )}
    </div>
  );
};

interface LeaderSpgReportPanelProps {
  user: User;
  gpsPosition: GpsPosition | null;
  refreshPosition: () => Promise<GpsPosition>;
  isOnline: boolean;
  enqueueOffline: (item: Omit<QueuedAction, 'id' | 'queuedAt'>) => void;
  onSubmitted: () => Promise<void>;
  onFeedback: (fb: { type: 'ok' | 'err'; text: string } | null) => void;
  onOpenPhoto: (photo: LightboxPhoto) => void;
  existingPhotoCountToday?: number;
}

export const LeaderSpgReportPanel: React.FC<LeaderSpgReportPanelProps> = ({
  user,
  gpsPosition,
  isOnline,
  enqueueOffline,
  onSubmitted,
  onFeedback,
  onOpenPhoto,
  existingPhotoCountToday = 0,
}) => {
  const todayKey = useMemo(() => getTodayDateKeyJakarta(), []);
  const [dateKey, setDateKey] = useState(todayKey);
  const [workspace, setWorkspace] = useState<LeaderSpgWorkspaceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [editingReportId, setEditingReportId] = useState<number | null>(null);
  const [storeSuggestions, setStoreSuggestions] = useState<string[]>([]);

  // Form states: 1. Call Plan & Sales Target
  const [callPlanTargetCount, setCallPlanTargetCount] = useState('5');
  const [callPlanRealizedCount, setCallPlanRealizedCount] = useState('0');
  const [callPlanStores, setCallPlanStores] = useState<string[]>([]);
  const [callPlanStoreInput, setCallPlanStoreInput] = useState('');
  const [callPlanNotes, setCallPlanNotes] = useState('');
  const [salesTargetAmount, setSalesTargetAmount] = useState('0');
  const [salesRealizedAmount, setSalesRealizedAmount] = useState('0');
  const [salesTargetPeriodLabel, setSalesTargetPeriodLabel] = useState('Harian');

  // Form states: 2. Multi-Penempatan & Penjadwalan SPG
  const [placements, setPlacements] = useState<PlacementDraftRow[]>([]);

  // Form states: 3. Target & Penilaian 3 Aspek SPG + Coaching SPG
  const [subTargetsById, setSubTargetsById] = useState<Record<number, LeaderSpgSubordinateTarget>>({});
  const [evalsById, setEvalsById] = useState<Record<number, LeaderSpgEvaluationItem>>({});
  const [coachingSubIds, setCoachingSubIds] = useState<number[]>([]);
  const [coachingNotes, setCoachingNotes] = useState('');

  // Form states: 4. Cek Kondisi Toko
  const [storeChecks, setStoreChecks] = useState<StoreCheckDraftRow[]>([]);

  // Form states: 5. Kompetitor & Event Summary
  const [competitorInfo, setCompetitorInfo] = useState<LeaderSpgCompetitorInfo>({
    hasCompetitorActivity: false,
    brandName: '',
    priceInfo: '',
    promoInfo: '',
    displayAndStockInfo: '',
    notes: '',
  });
  const [eventSummary, setEventSummary] = useState<LeaderSpgEventSummary>({
    hasEvent: false,
    eventName: '',
    participatingSpgNames: [],
    activitiesSummary: '',
    samplingAndSalesResult: '',
    obstacles: '',
  });
  const [eventParticipantIds, setEventParticipantIds] = useState<number[]>([]);

  // Form states: 6. Photos + Tindak Lanjut
  const [photos, setPhotos] = useState<StagedPhoto[]>([]);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [followUpActionPlan, setFollowUpActionPlan] = useState('');
  const [followUpPriority, setFollowUpPriority] = useState<LeaderSpgFollowUpPriority>('Normal');

  // Section expansion toggles for clean layout
  const [showAttendanceRoster, setShowAttendanceRoster] = useState(true);
  const [showSpgRosterAndSchedule, setShowSpgRosterAndSchedule] = useState(true);

  const onFeedbackRef = useRef(onFeedback);
  onFeedbackRef.current = onFeedback;
  const editingReportIdRef = useRef<number | null>(null);
  editingReportIdRef.current = editingReportId;
  const salesTargetInitializedRef = useRef(false);

  const wsCacheKey = useMemo(
    () => `pbs_leader_spg_ws_${user.id}_${dateKey}`,
    [user.id, dateKey]
  );

  const syncSubordinatesDraftState = useCallback(
    (subs: LeaderSpgSubordinateInfo[]) => {
      if (!Array.isArray(subs) || subs.length === 0) return;
      setSubTargetsById((prev) => {
        const next = { ...prev };
        for (const sub of subs) {
          if (!next[sub.id]) {
            next[sub.id] = {
              subordinateId: sub.id,
              subordinateName: sub.fullName,
              targetSalesAmount: sub.activeTargetAmount || 0,
              targetVisits: 0,
              targetWorkNote: '',
            };
          }
        }
        return next;
      });
      setEvalsById((prev) => {
        const next = { ...prev };
        for (const sub of subs) {
          if (!next[sub.id]) {
            next[sub.id] = {
              subordinateId: sub.id,
              subordinateName: sub.fullName,
              discipline: 'Baik',
              neatness: 'Baik',
              attitude: 'Baik',
              notes: '',
            };
          }
        }
        return next;
      });
    },
    []
  );

  const loadWorkspace = useCallback(
    async (targetDateKey: string) => {
      setLoading(true);
      const key = `pbs_leader_spg_ws_${user.id}_${targetDateKey}`;
      try {
        const rawCached = localStorage.getItem(key);
        if (rawCached) {
          const cached = JSON.parse(rawCached) as LeaderSpgWorkspaceResponse;
          if (cached && Array.isArray(cached.subordinates)) {
            setWorkspace((prev) =>
              prev && prev.diagnostics?.viewerId === Number(user.id) ? prev : cached
            );
            if (!editingReportIdRef.current) {
              syncSubordinatesDraftState(cached.subordinates);
            }
          }
        } else {
          setWorkspace((prev) =>
            prev && prev.diagnostics?.viewerId === Number(user.id) ? prev : null
          );
        }
      } catch {
        // Ignore corrupted local cache
      }

      try {
        const [wsRes, custRes] = await Promise.all([
          apiFetch<LeaderSpgWorkspaceResponse>(
            `/api/leader-spg/workspace?dateKey=${encodeURIComponent(targetDateKey)}`
          ),
          apiFetch<{ customers: Array<{ name: string }> }>('/api/customers').catch(() => ({
            customers: [],
          })),
        ]);
        setWorkspace(wsRes);
        try {
          localStorage.setItem(key, JSON.stringify(wsRes));
        } catch {
          // Ignore quota exceeded
        }

        const custNames = Array.from(
          new Set(
            (custRes.customers || [])
              .map((c) => String(c.name || '').trim())
              .filter(Boolean)
          )
        ).sort((a, b) => a.localeCompare(b));
        setStoreSuggestions(custNames);

        if (!editingReportIdRef.current) {
          if (wsRes.leaderSalesTargetAmount > 0 && !salesTargetInitializedRef.current) {
            salesTargetInitializedRef.current = true;
            setSalesTargetAmount(String(wsRes.leaderSalesTargetAmount));
            setSalesTargetPeriodLabel(
              wsRes.leaderSalesTargetPeriod === 'bulanan'
                ? 'Bulanan'
                : wsRes.leaderSalesTargetPeriod === 'mingguan'
                ? 'Mingguan'
                : 'Harian'
            );
          }
          syncSubordinatesDraftState(wsRes.subordinates || []);
        }
      } catch (err: any) {
        let hadCache = false;
        try {
          const rawCached = localStorage.getItem(wsCacheKey);
          if (rawCached) {
            const cached = JSON.parse(rawCached) as LeaderSpgWorkspaceResponse;
            if (cached && Array.isArray(cached.subordinates)) {
              setWorkspace(cached);
              syncSubordinatesDraftState(cached.subordinates);
              hadCache = true;
            }
          }
        } catch {
          // Ignore cache error
        }
        if (!hadCache) {
          onFeedbackRef.current({
            type: 'err',
            text: err?.message || 'Gagal memuat workspace Leader SPG.',
          });
        }
      } finally {
        setLoading(false);
      }
    },
    [user.id, wsCacheKey, syncSubordinatesDraftState]
  );

  useEffect(() => {
    salesTargetInitializedRef.current = false;
    loadWorkspace(dateKey);
  }, [dateKey, loadWorkspace]);

  const subordinates: LeaderSpgSubordinateInfo[] = workspace?.subordinates || [];
  const subById = useMemo(
    () => new Map<number, LeaderSpgSubordinateInfo>(subordinates.map((s) => [s.id, s])),
    [subordinates]
  );

  const resetForm = useCallback(() => {
    setEditingReportId(null);
    setCallPlanTargetCount('5');
    setCallPlanRealizedCount('0');
    setCallPlanStores([]);
    setCallPlanStoreInput('');
    setCallPlanNotes('');
    setSalesTargetAmount(String(workspace?.leaderSalesTargetAmount || 0));
    setSalesRealizedAmount('0');
    setPlacements([]);
    setCoachingSubIds([]);
    setCoachingNotes('');
    setStoreChecks([]);
    setCompetitorInfo({
      hasCompetitorActivity: false,
      brandName: '',
      priceInfo: '',
      promoInfo: '',
      displayAndStockInfo: '',
      notes: '',
    });
    setEventSummary({
      hasEvent: false,
      eventName: '',
      participatingSpgNames: [],
      activitiesSummary: '',
      samplingAndSalesResult: '',
      obstacles: '',
    });
    setEventParticipantIds([]);
    setPhotos([]);
    setFollowUpActionPlan('');
    setFollowUpPriority('Normal');
  }, [workspace?.leaderSalesTargetAmount]);

  const startEditReport = (r: LeaderSpgDailyReport) => {
    setEditingReportId(r.id);
    setDateKey(r.dateKey || todayKey);
    setCallPlanTargetCount(String(r.callPlanTargetCount || 0));
    setCallPlanRealizedCount(String(r.callPlanRealizedCount || 0));
    setCallPlanStores(r.callPlanStores || []);
    setCallPlanNotes(r.callPlanNotes || '');
    setSalesTargetAmount(String(r.salesTargetAmount || 0));
    setSalesRealizedAmount(String(r.salesRealizedAmount || 0));
    setSalesTargetPeriodLabel(r.salesTargetPeriodLabel || 'Harian');
    setPlacements(
      (r.placements || []).map((p, idx) => ({
        ...p,
        _rowId: `edit_pl_${idx}_${Date.now()}`,
      }))
    );
    const nextTargets: Record<number, LeaderSpgSubordinateTarget> = {};
    for (const sub of subordinates) {
      nextTargets[sub.id] = {
        subordinateId: sub.id,
        subordinateName: sub.fullName,
        targetSalesAmount: sub.activeTargetAmount || 0,
        targetVisits: 0,
        targetWorkNote: '',
      };
    }
    for (const t of r.subordinateTargets || []) {
      nextTargets[t.subordinateId] = { ...t };
    }
    setSubTargetsById(nextTargets);

    const nextEvals: Record<number, LeaderSpgEvaluationItem> = {};
    for (const sub of subordinates) {
      nextEvals[sub.id] = {
        subordinateId: sub.id,
        subordinateName: sub.fullName,
        discipline: 'Baik',
        neatness: 'Baik',
        attitude: 'Baik',
        notes: '',
      };
    }
    for (const ev of r.evaluations || []) {
      nextEvals[ev.subordinateId] = { ...ev };
    }
    setEvalsById(nextEvals);

    setCoachingSubIds(r.coachingSubordinateIds || []);
    setCoachingNotes(r.coachingNotes || '');
    setStoreChecks(
      (r.storeChecks || []).map((sc, idx) => ({
        ...sc,
        _rowId: `edit_sc_${idx}_${Date.now()}`,
      }))
    );
    setCompetitorInfo(
      r.competitorInfo || {
        hasCompetitorActivity: false,
        brandName: '',
        priceInfo: '',
        promoInfo: '',
        displayAndStockInfo: '',
        notes: '',
      }
    );
    const evSum = r.eventSummary || {
      hasEvent: false,
      eventName: '',
      participatingSpgNames: [],
      activitiesSummary: '',
      samplingAndSalesResult: '',
      obstacles: '',
    };
    setEventSummary(evSum);
    const matchedIds = subordinates
      .filter((s) => (evSum.participatingSpgNames || []).includes(s.fullName))
      .map((s) => s.id);
    setEventParticipantIds(matchedIds);
    setPhotos(
      (r.photos || []).map((ph) => ({
        dataUrl: ph.photoUrl,
        existingFilename: ph.photoFilename,
        capturedAt: ph.capturedAt || r.reportedAt,
      }))
    );
    setFollowUpActionPlan(r.followUpActionPlan || '');
    setFollowUpPriority(r.followUpPriority || 'Normal');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const addCallPlanStore = () => {
    const clean = callPlanStoreInput.trim();
    if (!clean) return;
    if (!callPlanStores.includes(clean)) {
      const next = [...callPlanStores, clean];
      setCallPlanStores(next);
      if (Number(callPlanRealizedCount) < next.length) {
        setCallPlanRealizedCount(String(next.length));
      }
    }
    setCallPlanStoreInput('');
  };

  const addPlacementForSpg = (sub: LeaderSpgSubordinateInfo) => {
    const rowId = `pl_${sub.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const defaultDuration = 2;
    setPlacements((prev) => [
      ...prev,
      {
        id: rowId,
        _rowId: rowId,
        subordinateId: sub.id,
        subordinateName: sub.fullName,
        storeName: sub.checkInStoreName && sub.checkInStoreName !== 'Absen Masuk Lapangan' ? sub.checkInStoreName : '',
        durationDays: defaultDuration,
        startDate: dateKey,
        endDate: addDaysToDateKey(dateKey, defaultDuration - 1),
        schedulePattern: 'Harian',
        scheduleNotes: '',
      },
    ]);
  };

  const updatePlacementRow = (rowId: string, patch: Partial<PlacementDraftRow>) => {
    setPlacements((prev) =>
      prev.map((row) => {
        if (row._rowId !== rowId) return row;
        const next = { ...row, ...patch };
        if (patch.durationDays !== undefined || patch.startDate !== undefined) {
          const dur = Math.max(1, Number(next.durationDays || 1));
          next.durationDays = dur;
          if (next.startDate) {
            next.endDate = addDaysToDateKey(next.startDate, dur - 1);
          }
        }
        return next;
      })
    );
  };

  const addStoreCheckRow = (storeName = '') => {
    const rowId = `sc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setStoreChecks((prev) => [
      ...prev,
      {
        id: rowId,
        _rowId: rowId,
        storeName,
        freezerStatus: 'Tersedia',
        freezerIssueStatus: 'Normal',
        freezerNote: '',
        bannerStatus: 'Tersedia',
        bannerNote: '',
        stockStatus: 'Tersedia',
        stockIssueStatus: 'Aman',
        stockNote: '',
      },
    ]);
  };

  const syncStoresToChecklist = () => {
    const candidateNames = Array.from(
      new Set([
        ...callPlanStores,
        ...placements.map((p) => p.storeName.trim()).filter(Boolean),
      ])
    );
    if (candidateNames.length === 0) {
      addStoreCheckRow('');
      return;
    }
    setStoreChecks((prev) => {
      const existing = new Set(prev.map((s) => s.storeName.trim().toLowerCase()));
      const appended: StoreCheckDraftRow[] = candidateNames
        .filter((name) => !existing.has(name.toLowerCase()))
        .map((name, idx) => {
          const rowId = `sc_sync_${Date.now()}_${idx}`;
          return {
            id: rowId,
            _rowId: rowId,
            storeName: name,
            freezerStatus: 'Tersedia',
            freezerIssueStatus: 'Normal',
            freezerNote: '',
            bannerStatus: 'Tersedia',
            bannerNote: '',
            stockStatus: 'Tersedia',
            stockIssueStatus: 'Aman',
            stockNote: '',
          };
        });
      return [...prev, ...appended];
    });
  };

  const handleCameraConfirm = (
    dataUrl: string,
    capturedAt: string,
    meta?: CompressedPhotoResult
  ) => {
    if (photos.length >= 8) return;
    setPhotos((prev) => [
      ...prev,
      {
        dataUrl,
        capturedAt,
        sizeKb: meta?.sizeKb,
        compressionTier: meta?.tier,
        photoNumberToday: meta?.photoNumberToday,
      },
    ]);
    if (meta?.tier === 'extra') {
      onFeedback({
        type: 'ok',
        text: `Foto ke-${meta.photoNumberToday} hari ini dikompresi ekstra otomatis (${meta.sizeKb} KB).`,
      });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    onFeedback(null);

    const validPlacements: LeaderSpgStorePlacement[] = placements
      .filter((p) => p.storeName.trim())
      .map(({ _rowId: _omit, ...rest }) => ({
        ...rest,
        storeName: rest.storeName.trim(),
        durationDays: Math.max(1, Math.round(Number(rest.durationDays || 1))),
      }));

    const validStoreChecks: LeaderSpgStoreCheckItem[] = storeChecks
      .filter((sc) => sc.storeName.trim())
      .map(({ _rowId: _omit, ...rest }) => ({
        ...rest,
        storeName: rest.storeName.trim(),
      }));

    const targetCount = Math.max(0, Math.round(Number(callPlanTargetCount || 0)));
    const realizedCount = Math.max(0, Math.round(Number(callPlanRealizedCount || 0)));

    const activeEvals = Object.values(evalsById).filter((ev) => subById.has(ev.subordinateId));
    const activeTargets = Object.values(subTargetsById).filter(
      (t) =>
        subById.has(t.subordinateId) &&
        (t.targetSalesAmount > 0 || t.targetVisits > 0 || t.targetWorkNote.trim() !== '')
    );

    if (
      targetCount === 0 &&
      realizedCount === 0 &&
      validStoreChecks.length === 0 &&
      validPlacements.length === 0 &&
      activeEvals.length === 0 &&
      !coachingNotes.trim()
    ) {
      onFeedback({
        type: 'err',
        text: 'Mohon isi minimal Call Plan, Penempatan Toko SPG, Cek Kondisi Toko, Penilaian, atau Coaching.',
      });
      return;
    }

    const spgAttendanceSnapshot: LeaderSpgSubordinateAttendanceSnapshot[] = subordinates.map(
      (s) => ({
        userId: s.id,
        fullName: s.fullName,
        employeeCategory: s.employeeCategory,
        attendanceStatus: s.attendanceStatus,
        checkInTime: s.checkInTime,
        storeName: s.checkInStoreName,
      })
    );

    const participatingSpgNames = Array.from(
      new Set([
        ...eventParticipantIds.map((id) => subById.get(id)?.fullName || '').filter(Boolean),
        ...(eventSummary.participatingSpgNames || []).filter((n) => !subordinates.some((s) => s.fullName === n)),
      ])
    );

    const payload = {
      dateKey,
      reportedAt: new Date().toISOString(),
      callPlanTargetCount: targetCount,
      callPlanRealizedCount: realizedCount,
      callPlanStores,
      callPlanNotes: callPlanNotes.trim(),
      salesTargetAmount: Math.max(0, Math.round(Number(salesTargetAmount || 0))),
      salesRealizedAmount: Math.max(0, Math.round(Number(salesRealizedAmount || 0))),
      salesTargetPeriodLabel,
      coachingSubordinateIds: coachingSubIds,
      coachingSubordinateNames: coachingSubIds
        .map((id) => subById.get(id)?.fullName || '')
        .filter(Boolean),
      coachingNotes: coachingNotes.trim(),
      spgAttendanceSnapshot,
      placements: validPlacements,
      subordinateTargets: activeTargets,
      evaluations: activeEvals,
      competitorInfo,
      eventSummary: {
        ...eventSummary,
        participatingSpgNames,
      },
      storeChecks: validStoreChecks,
      photos: photos.map((p) => ({
        dataUrl: p.existingFilename ? '' : p.dataUrl,
        existingFilename: p.existingFilename,
        photoUrl: p.existingFilename ? p.dataUrl : undefined,
        capturedAt: p.capturedAt,
      })),
      followUpActionPlan: followUpActionPlan.trim(),
      followUpPriority,
    };

    if (!isOnline && !editingReportId) {
      enqueueOffline({
        kind: 'leader_spg_daily_report',
        label: `Laporan Harian Leader SPG (${dateKey})`,
        payload,
      });
      onFeedback({
        type: 'ok',
        text: 'Sedang offline. Laporan Harian Leader SPG disimpan ke antrean dan akan tersinkron otomatis saat online.',
      });
      resetForm();
      return;
    }

    setSubmitting(true);
    try {
      if (editingReportId) {
        await apiFetch(`/api/leader-spg/daily-reports/${editingReportId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        onFeedback({
          type: 'ok',
          text: 'Laporan Harian Leader SPG berhasil diperbarui.',
        });
      } else {
        await apiFetch('/api/leader-spg/daily-reports', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onFeedback({
          type: 'ok',
          text: 'Laporan Harian Leader SPG berhasil disimpan dan dikirim ke monitoring ASM.',
        });
      }
      resetForm();
      await Promise.all([loadWorkspace(dateKey), onSubmitted()]);
    } catch (err: any) {
      if (!editingReportId && shouldTreatAsOfflineError(err)) {
        enqueueOffline({
          kind: 'leader_spg_daily_report',
          label: `Laporan Harian Leader SPG (${dateKey})`,
          payload,
        });
        onFeedback({
          type: 'ok',
          text: 'Koneksi bermasalah. Laporan Harian Leader SPG disimpan ke antrean offline.',
        });
        resetForm();
      } else {
        console.error('[LeaderSpgReportPanel] Gagal menyimpan laporan:', {
          status: err?.status,
          code: err?.code,
          message: err?.message,
          details: err?.details,
        });
        const prefix = err?.status ? `Gagal (${err.status}): ` : '';
        onFeedback({
          type: 'err',
          text: `${prefix}${err?.message || 'Gagal menyimpan Laporan Harian Leader SPG.'}`,
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteReport = async (r: LeaderSpgDailyReport) => {
    try {
      await apiFetch(`/api/leader-spg/daily-reports/${r.id}`, { method: 'DELETE' });
      onFeedback({ type: 'ok', text: `Laporan tanggal ${r.dateKey} berhasil dihapus.` });
      await Promise.all([loadWorkspace(dateKey), onSubmitted()]);
    } catch (err: any) {
      onFeedback({ type: 'err', text: err?.message || 'Gagal menghapus laporan.' });
    }
  };

  const handleAsmReviewSubmit = async (
    reportId: number,
    status: LeaderSpgAsmReviewStatus,
    note: string
  ) => {
    try {
      await apiFetch(`/api/leader-spg/daily-reports/${reportId}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision: status, reviewNote: note }),
      });
      onFeedback({
        type: 'ok',
        text:
          status === 'approved'
            ? 'Laporan Leader SPG disetujui.'
            : 'Status review ASM diperbarui (Perlu Perbaikan).',
      });
      await Promise.all([loadWorkspace(dateKey), onSubmitted()]);
    } catch (err: any) {
      onFeedback({ type: 'err', text: err?.message || 'Gagal menyimpan review ASM.' });
    }
  };

  const counts = workspace?.attendanceCounts || {
    hadir: 0,
    izin: 0,
    sakit: 0,
    libur: 0,
    cuti: 0,
    belumAbsen: 0,
  };

  const canAsmReview = getRoleRank(user.role) >= 3;

  return (
    <div className="space-y-4">
      <datalist id="leader-spg-store-list">
        {storeSuggestions.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>

      {/* Header & Tanggal */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base sm:text-lg font-extrabold text-slate-950 dark:text-white flex items-center gap-2">
            <ClipboardCheck className="h-5 w-5 text-orange-600 shrink-0" />
            <span>
              {editingReportId ? `Edit Laporan Harian Leader SPG (#${editingReportId})` : 'Laporan Harian Leader SPG'}
            </span>
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
            {workspace?.scopeDescription || `${user.role}${user.areaName ? ` · Area ${user.areaName}` : ''}`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5">
            <Calendar className="h-3.5 w-3.5 text-slate-500" />
            <input
              type="date"
              value={dateKey}
              onChange={(e) => setDateKey(e.target.value || todayKey)}
              className="bg-transparent text-xs font-bold text-slate-900 dark:text-slate-100 font-mono focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={() => loadWorkspace(dateKey)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Muat Ulang</span>
          </button>
          {editingReportId && (
            <button
              type="button"
              onClick={resetForm}
              className="rounded-lg border border-rose-300 dark:border-rose-800 px-3 py-1.5 text-xs font-bold text-rose-700 dark:text-rose-300"
            >
              Batal Edit
            </button>
          )}
        </div>
      </div>

      {/* Rekap Kehadiran SPG Bawahan Hari Ini */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
        <button
          type="button"
          onClick={() => setShowAttendanceRoster((v) => !v)}
          className="w-full p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-2 text-left hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
        >
          <div>
            <div className="text-sm font-extrabold text-slate-950 dark:text-white flex items-center gap-2">
              <Users className="h-4 w-4 text-blue-700 dark:text-blue-400" />
              <span>Rekap Kehadiran SPG Bawahan ({dateKey})</span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
              <span>Total SPG: <strong className="text-slate-900 dark:text-white">{subordinates.length}</strong></span>
              <span>· Hadir: <strong className="text-emerald-700 dark:text-emerald-400">{counts.hadir}</strong></span>
              <span>· Izin: <strong className="text-amber-700 dark:text-amber-400">{counts.izin}</strong></span>
              <span>· Sakit: <strong className="text-rose-700 dark:text-rose-400">{counts.sakit}</strong></span>
              <span>· Libur/Cuti: <strong>{counts.libur + counts.cuti}</strong></span>
              <span>· Belum Absen: <strong className="text-slate-800 dark:text-slate-200">{counts.belumAbsen}</strong></span>
            </div>
          </div>
          {showAttendanceRoster ? <ChevronUp className="h-4 w-4 text-slate-500" /> : <ChevronDown className="h-4 w-4 text-slate-500" />}
        </button>

        {showAttendanceRoster && (
          <div className="border-t border-slate-200 dark:border-slate-800 p-3.5 sm:p-4">
            {subordinates.length === 0 ? (
              <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/20 p-3 text-xs space-y-1">
                <div className="font-bold text-amber-900 dark:text-amber-200">
                  Belum ada SPG bawahan yang terhubung ke akun {user.fullName} ({user.role} · ID #{user.id}).
                </div>
                <div className="text-amber-800 dark:text-amber-300/90">
                  {workspace?.diagnostics?.hint ||
                    'Pastikan di menu Admin -> Kelola Karyawan, akun SPG/SPB sudah dipilih kolom "Atasan Langsung" ke akun Leader SPG ini atau berada di area kerja yang sama.'}
                </div>
                {workspace?.diagnostics && (
                  <div className="font-mono text-[11px] text-amber-800/80 dark:text-amber-300/80 pt-0.5">
                    Info cakupan: Akun terbaca {workspace.diagnostics.totalUsersCount} · Relasi atasan langsung{' '}
                    {workspace.diagnostics.directLeaderMatchCount} · Area sama {workspace.diagnostics.areaMatchCount}
                    {workspace.diagnostics.viewerAreaIds.length > 0
                      ? ` · Area ID [${workspace.diagnostics.viewerAreaIds.join(', ')}]`
                      : ' · Area belum diatur'}
                  </div>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                      <th className="py-1.5 pr-3 font-bold">Nama SPG</th>
                      <th className="py-1.5 pr-3 font-bold">Kategori / Area</th>
                      <th className="py-1.5 pr-3 font-bold">Status Kehadiran</th>
                      <th className="py-1.5 pr-3 font-bold">Lokasi Check-In</th>
                      <th className="py-1.5 font-bold text-right">Target Aktif</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {subordinates.map((sub) => (
                      <tr key={sub.id}>
                        <td className="py-2 pr-3 font-semibold text-slate-900 dark:text-slate-100">
                          <ClickableEmployeeName userId={sub.id} name={sub.fullName} />
                        </td>
                        <td className="py-2 pr-3 text-slate-600 dark:text-slate-400">
                          {sub.employeeCategory} · {sub.areaName || '-'}
                        </td>
                        <td className="py-2 pr-3 font-bold">
                          <span
                            className={
                              sub.attendanceStatus === 'Hadir'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : sub.attendanceStatus === 'Sakit'
                                ? 'text-rose-700 dark:text-rose-400'
                                : sub.attendanceStatus === 'Izin'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-slate-600 dark:text-slate-400'
                            }
                          >
                            {sub.attendanceStatus}
                          </span>
                        </td>
                        <td className="py-2 pr-3 text-slate-700 dark:text-slate-300">
                          {sub.checkInStoreName ? (
                            <ClickableStoreName name={sub.checkInStoreName} />
                          ) : (
                            '-'
                          )}
                        </td>
                        <td className="py-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {sub.activeTargetAmount > 0 ? formatRupiah(sub.activeTargetAmount) : '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Main Form */}
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* SECTION A: Kunjungan / Call Plan & Target Penjualan */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2.5">
            <h3 className="text-sm font-extrabold text-slate-950 dark:text-white flex items-center gap-2">
              <MapPin className="h-4 w-4 text-orange-600" />
              <span>1. Kunjungan / Call Plan &amp; Target Penjualan</span>
            </h3>
            <span className="text-xs font-mono tabular-nums font-bold text-slate-600 dark:text-slate-300">
              Capaian Call Plan: {callPlanRealizedCount || 0} / {callPlanTargetCount || 0} toko
            </span>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
              gap: '12px',
              alignItems: 'end',
            }}
          >
            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                Target Kunjungan (Toko)
              </label>
              <input
                type="number"
                min={0}
                value={callPlanTargetCount}
                onChange={(e) => setCallPlanTargetCount(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                Realisasi Kunjungan (Toko)
              </label>
              <input
                type="number"
                min={0}
                value={callPlanRealizedCount}
                onChange={(e) => setCallPlanRealizedCount(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                Target Penjualan Tim (Rp)
              </label>
              <input
                type="number"
                min={0}
                value={salesTargetAmount}
                onChange={(e) => setSalesTargetAmount(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                Realisasi Penjualan &amp; Periode
              </label>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <input
                  type="number"
                  min={0}
                  value={salesRealizedAmount}
                  onChange={(e) => setSalesRealizedAmount(e.target.value)}
                  placeholder="Rp 0"
                  className="w-full min-w-0 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                />
                <select
                  value={salesTargetPeriodLabel}
                  onChange={(e) => setSalesTargetPeriodLabel(e.target.value)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-1.5 text-xs font-bold text-slate-800 dark:text-slate-200 shrink-0"
                >
                  <option value="Harian">Harian</option>
                  <option value="Mingguan">Mingguan</option>
                  <option value="Bulanan">Bulanan</option>
                </select>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
              Daftar Toko yang Dikunjungi (Call Plan)
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                list="leader-spg-store-list"
                value={callPlanStoreInput}
                onChange={(e) => setCallPlanStoreInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addCallPlanStore();
                  }
                }}
                placeholder="Ketik atau pilih nama toko..."
                className="flex-1 min-w-[200px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={addCallPlanStore}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 dark:bg-orange-600 px-3 py-2 text-xs font-bold text-white hover:opacity-95"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Tambah Toko</span>
              </button>
            </div>
            {callPlanStores.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {callPlanStores.map((st) => (
                  <span
                    key={st}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 text-xs font-semibold text-slate-800 dark:text-slate-200"
                  >
                    <span>{st}</span>
                    <button
                      type="button"
                      onClick={() => setCallPlanStores((prev) => prev.filter((x) => x !== st))}
                      className="text-slate-500 hover:text-rose-600"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              Catatan Call Plan / Kunjungan
            </label>
            <textarea
              rows={2}
              value={callPlanNotes}
              onChange={(e) => setCallPlanNotes(e.target.value)}
              placeholder="Ringkasan rute kunjungan, kendala perjalanan, atau hasil supervisi toko..."
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        {/* SECTION B: Daftar SPG Bawahan, Multi-Penempatan Toko (Durasi) & Penjadwalan */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
          <button
            type="button"
            onClick={() => setShowSpgRosterAndSchedule((v) => !v)}
            className="w-full p-4 flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 text-left"
          >
            <div>
              <h3 className="text-sm font-extrabold text-slate-950 dark:text-white flex items-center gap-2">
                <Calendar className="h-4 w-4 text-orange-600" />
                <span>2. Daftar SPG Bawahan, Penjadwalan &amp; Multi-Penempatan Toko (Beserta Durasi)</span>
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                Atur penempatan 1 SPG ke lebih dari satu toko beserta durasi hari, jadwal rotasi, target kerja, dan penilaian 3 aspek.
              </p>
            </div>
            {showSpgRosterAndSchedule ? <ChevronUp className="h-4 w-4 text-slate-500" /> : <ChevronDown className="h-4 w-4 text-slate-500" />}
          </button>

          {showSpgRosterAndSchedule && (
            <div className="p-4 space-y-5">
              {subordinates.length === 0 ? (
                <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/20 p-3 text-xs space-y-1">
                  <div className="font-bold text-amber-900 dark:text-amber-200">
                    Daftar SPG bawahan kosong untuk {user.fullName} (ID #{user.id} · Area: {user.areaName || 'Belum diatur'}).
                  </div>
                  <div className="text-amber-800 dark:text-amber-300/90">
                    {workspace?.diagnostics?.hint ||
                      'Tetapkan SPG/SPB di menu Admin -> Kelola Karyawan dengan mengisi "Atasan Langsung" ke akun Leader SPG ini, lalu klik Muat Ulang.'}
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  {subordinates.map((sub) => {
                    const subPlacements = placements.filter((p) => p.subordinateId === sub.id);
                    const tgt = subTargetsById[sub.id] || {
                      subordinateId: sub.id,
                      subordinateName: sub.fullName,
                      targetSalesAmount: sub.activeTargetAmount || 0,
                      targetVisits: 0,
                      targetWorkNote: '',
                    };
                    const ev = evalsById[sub.id] || {
                      subordinateId: sub.id,
                      subordinateName: sub.fullName,
                      discipline: 'Baik' as LeaderSpgRatingLevel,
                      neatness: 'Baik' as LeaderSpgRatingLevel,
                      attitude: 'Baik' as LeaderSpgRatingLevel,
                      notes: '',
                    };

                    return (
                      <div
                        key={sub.id}
                        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-[#0B1220]/40 p-3.5 space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="text-sm font-extrabold text-slate-950 dark:text-white">
                              {sub.fullName}
                            </div>
                            <div className="text-[11px] text-slate-600 dark:text-slate-400">
                              {sub.employeeCategory} · {sub.areaName || '-'} · Status Hari Ini:{' '}
                              <strong>{sub.attendanceStatus}</strong>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => addPlacementForSpg(sub)}
                            className="inline-flex items-center gap-1 rounded-lg border border-orange-300 dark:border-orange-700 bg-orange-50 dark:bg-orange-950/40 px-2.5 py-1.5 text-xs font-bold text-orange-800 dark:text-orange-300 hover:bg-orange-100 dark:hover:bg-orange-900/40"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            <span>Tambah Penempatan Toko</span>
                          </button>
                        </div>

                        {/* Multi-Store Placements for this SPG */}
                        {subPlacements.length > 0 && (
                          <div className="space-y-2">
                            <div className="text-[11px] font-bold text-slate-600 dark:text-slate-400">
                              Penempatan Multi-Toko &amp; Jadwal ({subPlacements.length} toko)
                            </div>
                            {subPlacements.map((pl) => (
                              <div
                                key={pl._rowId}
                                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] p-2.5 grid grid-cols-1 sm:grid-cols-12 gap-2 items-end"
                              >
                                <div className="sm:col-span-4">
                                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                                    Nama Toko
                                  </label>
                                  <input
                                    type="text"
                                    list="leader-spg-store-list"
                                    value={pl.storeName}
                                    onChange={(e) =>
                                      updatePlacementRow(pl._rowId, { storeName: e.target.value })
                                    }
                                    placeholder="Contoh: Toko A"
                                    className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                                  />
                                </div>
                                <div className="sm:col-span-2">
                                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                                    Durasi (Hari)
                                  </label>
                                  <input
                                    type="number"
                                    min={1}
                                    max={90}
                                    value={pl.durationDays}
                                    onChange={(e) =>
                                      updatePlacementRow(pl._rowId, {
                                        durationDays: Math.max(1, Number(e.target.value || 1)),
                                      })
                                    }
                                    className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                                  />
                                </div>
                                <div className="sm:col-span-2">
                                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                                    Mulai
                                  </label>
                                  <input
                                    type="date"
                                    value={pl.startDate}
                                    onChange={(e) =>
                                      updatePlacementRow(pl._rowId, { startDate: e.target.value })
                                    }
                                    className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                                  />
                                </div>
                                <div className="sm:col-span-2">
                                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                                    Pola Jadwal
                                  </label>
                                  <select
                                    value={pl.schedulePattern || 'Harian'}
                                    onChange={(e) =>
                                      updatePlacementRow(pl._rowId, {
                                        schedulePattern: e.target.value as 'Harian' | 'Mingguan' | 'Rotasi',
                                      })
                                    }
                                    className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                                  >
                                    <option value="Harian">Harian</option>
                                    <option value="Mingguan">Mingguan</option>
                                    <option value="Rotasi">Rotasi</option>
                                  </select>
                                </div>
                                <div className="sm:col-span-2 flex items-center justify-between gap-1.5">
                                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                                    s.d {pl.endDate || '-'}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPlacements((prev) => prev.filter((x) => x._rowId !== pl._rowId))
                                    }
                                    className="rounded-md p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                                    title="Hapus penempatan"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                                <div className="sm:col-span-12">
                                  <input
                                    type="text"
                                    value={pl.scheduleNotes || ''}
                                    onChange={(e) =>
                                      updatePlacementRow(pl._rowId, { scheduleNotes: e.target.value })
                                    }
                                    placeholder="Catatan jadwal shift/jam masuk SPG di toko ini (opsional)..."
                                    className="w-full rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-2.5 py-1 text-[11px] text-slate-800 dark:text-slate-200"
                                  />
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        {/* Target & Penilaian SPG Bawahan (Table Format - Horizontal) */}
                        <div className="overflow-x-auto pt-1">
                          <table className="w-full text-left border-collapse text-xs min-w-[720px]">
                            <thead>
                              <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                                <th className="pb-1 pr-2 font-bold w-36">Target Penjualan</th>
                                <th className="pb-1 pr-2 font-bold w-24">Target Toko</th>
                                <th className="pb-1 pr-2 font-bold w-40">Fokus / Target Kerja</th>
                                <th className="pb-1 pr-2 font-bold w-24">Kedisiplinan</th>
                                <th className="pb-1 pr-2 font-bold w-24">Kerapihan</th>
                                <th className="pb-1 pr-2 font-bold w-24">Attitude</th>
                                <th className="pb-1 font-bold">Catatan Penilaian</th>
                              </tr>
                            </thead>
                            <tbody>
                              <tr>
                                <td className="py-1.5 pr-2 align-top">
                                  <input
                                    type="number"
                                    min={0}
                                    value={tgt.targetSalesAmount}
                                    onChange={(e) =>
                                      setSubTargetsById((prev) => ({
                                        ...prev,
                                        [sub.id]: {
                                          ...tgt,
                                          targetSalesAmount: Math.max(0, Number(e.target.value || 0)),
                                        },
                                      }))
                                    }
                                    placeholder="Rp 0"
                                    className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                                  />
                                </td>
                                <td className="py-1.5 pr-2 align-top">
                                  <input
                                    type="number"
                                    min={0}
                                    value={tgt.targetVisits}
                                    onChange={(e) =>
                                      setSubTargetsById((prev) => ({
                                        ...prev,
                                        [sub.id]: {
                                          ...tgt,
                                          targetVisits: Math.max(0, Number(e.target.value || 0)),
                                        },
                                      }))
                                    }
                                    placeholder="0 toko"
                                    className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                                  />
                                </td>
                                <td className="py-1.5 pr-2 align-top">
                                  <input
                                    type="text"
                                    value={tgt.targetWorkNote}
                                    onChange={(e) =>
                                      setSubTargetsById((prev) => ({
                                        ...prev,
                                        [sub.id]: { ...tgt, targetWorkNote: e.target.value },
                                      }))
                                    }
                                    placeholder="Fokus produk..."
                                    className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs text-slate-900 dark:text-slate-100"
                                  />
                                </td>
                                <td className="py-1.5 pr-2 align-top">
                                  <select
                                    value={ev.discipline}
                                    onChange={(e) =>
                                      setEvalsById((prev) => ({
                                        ...prev,
                                        [sub.id]: {
                                          ...ev,
                                          discipline: e.target.value as LeaderSpgRatingLevel,
                                        },
                                      }))
                                    }
                                    className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-1 text-xs font-bold text-slate-900 dark:text-slate-100"
                                  >
                                    <option value="Baik">Baik</option>
                                    <option value="Cukup">Cukup</option>
                                    <option value="Kurang">Kurang</option>
                                  </select>
                                </td>
                                <td className="py-1.5 pr-2 align-top">
                                  <select
                                    value={ev.neatness}
                                    onChange={(e) =>
                                      setEvalsById((prev) => ({
                                        ...prev,
                                        [sub.id]: {
                                          ...ev,
                                          neatness: e.target.value as LeaderSpgRatingLevel,
                                        },
                                      }))
                                    }
                                    className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-1 text-xs font-bold text-slate-900 dark:text-slate-100"
                                  >
                                    <option value="Baik">Baik</option>
                                    <option value="Cukup">Cukup</option>
                                    <option value="Kurang">Kurang</option>
                                  </select>
                                </td>
                                <td className="py-1.5 pr-2 align-top">
                                  <select
                                    value={ev.attitude}
                                    onChange={(e) =>
                                      setEvalsById((prev) => ({
                                        ...prev,
                                        [sub.id]: {
                                          ...ev,
                                          attitude: e.target.value as LeaderSpgRatingLevel,
                                        },
                                      }))
                                    }
                                    className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-1 text-xs font-bold text-slate-900 dark:text-slate-100"
                                  >
                                    <option value="Baik">Baik</option>
                                    <option value="Cukup">Cukup</option>
                                    <option value="Kurang">Kurang</option>
                                  </select>
                                </td>
                                <td className="py-1.5 align-top">
                                  <input
                                    type="text"
                                    value={ev.notes}
                                    onChange={(e) =>
                                      setEvalsById((prev) => ({
                                        ...prev,
                                        [sub.id]: { ...ev, notes: e.target.value },
                                      }))
                                    }
                                    placeholder="Catatan..."
                                    className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs text-slate-900 dark:text-slate-100"
                                  />
                                </td>
                              </tr>
                            </tbody>
                          </table>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Coaching SPG */}
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-3.5 space-y-2.5">
                <div className="text-xs font-extrabold text-slate-900 dark:text-white">
                  Coaching / Pembinaan SPG Hari Ini
                </div>
                {subordinates.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {subordinates.map((sub) => {
                      const checked = coachingSubIds.includes(sub.id);
                      return (
                        <label
                          key={sub.id}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                            checked
                              ? 'border-blue-700 bg-blue-50 dark:bg-blue-950/50 text-blue-900 dark:text-blue-200'
                              : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setCoachingSubIds((prev) =>
                                e.target.checked
                                  ? [...prev, sub.id]
                                  : prev.filter((id) => id !== sub.id)
                              )
                            }
                            className="h-3.5 w-3.5 accent-blue-800"
                          />
                          <span>{sub.fullName}</span>
                        </label>
                      );
                    })}
                  </div>
                )}
                <textarea
                  rows={2}
                  value={coachingNotes}
                  onChange={(e) => setCoachingNotes(e.target.value)}
                  placeholder="Tuliskan materi coaching, arahan product knowledge, teknik selling, atau evaluasi harian SPG..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
          )}
        </div>

        {/* SECTION C: Cek Kondisi Toko (Freezer, Spanduk/Banner, Stok Barang + Status Kendala) */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2.5">
            <div>
              <h3 className="text-sm font-extrabold text-slate-950 dark:text-white flex items-center gap-2">
                <Store className="h-4 w-4 text-orange-600" />
                <span>3. Cek Kondisi Toko (Freezer, Spanduk/Banner &amp; Stok Barang)</span>
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Catat ketersediaan, status kendala/kritis, dan keterangan lapangan tiap toko yang dikunjungi.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={syncStoresToChecklist}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-100"
              >
                Ambil dari Call Plan / Penempatan
              </button>
              <button
                type="button"
                onClick={() => addStoreCheckRow('')}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 dark:bg-orange-600 px-3 py-1.5 text-xs font-bold text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Tambah Cek Toko</span>
              </button>
            </div>
          </div>

          {storeChecks.length === 0 ? (
            <div className="text-xs text-slate-500 dark:text-slate-400 py-2">
              Belum ada toko ditambahkan pada cek kondisi. Klik "Tambah Cek Toko" atau "Ambil dari Call Plan / Penempatan".
            </div>
          ) : (
            <div className="space-y-3">
              {storeChecks.map((sc, idx) => {
                const freezerCritical =
                  sc.freezerIssueStatus !== 'Normal' || sc.freezerStatus === 'Tidak Tersedia';
                const stockCritical =
                  sc.stockIssueStatus !== 'Aman' || sc.stockStatus === 'Tidak Tersedia';
                return (
                  <div
                    key={sc._rowId}
                    className={`rounded-xl border p-3.5 space-y-3 ${
                      freezerCritical || stockCritical
                        ? 'border-rose-300 dark:border-rose-800 bg-rose-50/30 dark:bg-rose-950/10'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-[#0B1220]/40'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex-1 min-w-[200px]">
                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-0.5">
                          Toko #{idx + 1}
                        </label>
                        <input
                          type="text"
                          list="leader-spg-store-list"
                          value={sc.storeName}
                          onChange={(e) =>
                            setStoreChecks((prev) =>
                              prev.map((row) =>
                                row._rowId === sc._rowId ? { ...row, storeName: e.target.value } : row
                              )
                            )
                          }
                          placeholder="Nama toko yang dicek..."
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-bold text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setStoreChecks((prev) => prev.filter((row) => row._rowId !== sc._rowId))
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-200 dark:border-rose-800 px-2.5 py-1.5 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Hapus</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      {/* Freezer */}
                      <div className="space-y-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-2.5">
                        <div className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center justify-between">
                          <span>Freezer</span>
                          {freezerCritical && (
                            <span className="text-[11px] font-bold text-rose-700 dark:text-rose-400">
                              Perlu Perhatian
                            </span>
                          )}
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <select
                            value={sc.freezerStatus}
                            onChange={(e) => {
                              const val = e.target.value as LeaderSpgStoreAvailStatus;
                              setStoreChecks((prev) =>
                                prev.map((row) =>
                                  row._rowId === sc._rowId
                                    ? {
                                        ...row,
                                        freezerStatus: val,
                                        freezerIssueStatus:
                                          val === 'Tidak Tersedia' && row.freezerIssueStatus === 'Normal'
                                            ? 'Tidak Ada Freezer'
                                            : val === 'Tersedia' && row.freezerIssueStatus === 'Tidak Ada Freezer'
                                            ? 'Normal'
                                            : row.freezerIssueStatus,
                                      }
                                    : row
                                )
                              );
                            }}
                            className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100"
                          >
                            <option value="Tersedia">Tersedia</option>
                            <option value="Tidak Tersedia">Tidak Tersedia</option>
                          </select>
                          <select
                            value={sc.freezerIssueStatus}
                            onChange={(e) =>
                              setStoreChecks((prev) =>
                                prev.map((row) =>
                                  row._rowId === sc._rowId
                                    ? {
                                        ...row,
                                        freezerIssueStatus: e.target.value as LeaderSpgFreezerIssueStatus,
                                      }
                                    : row
                                )
                              )
                            }
                            className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100"
                          >
                            <option value="Normal">Kondisi Normal</option>
                            <option value="Freezer Rusak/Mati">Freezer Rusak/Mati</option>
                            <option value="Tidak Ada Freezer">Tidak Ada Freezer</option>
                          </select>
                        </div>
                        <input
                          type="text"
                          value={sc.freezerNote}
                          onChange={(e) =>
                            setStoreChecks((prev) =>
                              prev.map((row) =>
                                row._rowId === sc._rowId ? { ...row, freezerNote: e.target.value } : row
                              )
                            )
                          }
                          placeholder="Catatan kondisi freezer (suhu, kebersihan, kendala)..."
                          className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                        />
                      </div>

                      {/* Spanduk / Banner */}
                      <div className="space-y-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-2.5">
                        <div className="text-xs font-extrabold text-slate-900 dark:text-white">
                          Spanduk / Banner
                        </div>
                        <select
                          value={sc.bannerStatus}
                          onChange={(e) =>
                            setStoreChecks((prev) =>
                              prev.map((row) =>
                                row._rowId === sc._rowId
                                  ? { ...row, bannerStatus: e.target.value as LeaderSpgStoreAvailStatus }
                                  : row
                              )
                            )
                          }
                          className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100"
                        >
                          <option value="Tersedia">Tersedia</option>
                          <option value="Tidak Tersedia">Tidak Tersedia</option>
                        </select>
                        <input
                          type="text"
                          value={sc.bannerNote}
                          onChange={(e) =>
                            setStoreChecks((prev) =>
                              prev.map((row) =>
                                row._rowId === sc._rowId ? { ...row, bannerNote: e.target.value } : row
                              )
                            )
                          }
                          placeholder="Catatan posisi/kelayakan spanduk atau banner..."
                          className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                        />
                      </div>

                      {/* Stok Barang */}
                      <div className="space-y-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-2.5">
                        <div className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center justify-between">
                          <span>Stok Barang</span>
                          {stockCritical && (
                            <span className="text-[11px] font-bold text-rose-700 dark:text-rose-400">
                              Stok Kritis
                            </span>
                          )}
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <select
                            value={sc.stockStatus}
                            onChange={(e) => {
                              const val = e.target.value as LeaderSpgStoreAvailStatus;
                              setStoreChecks((prev) =>
                                prev.map((row) =>
                                  row._rowId === sc._rowId
                                    ? {
                                        ...row,
                                        stockStatus: val,
                                        stockIssueStatus:
                                          val === 'Tidak Tersedia' && row.stockIssueStatus === 'Aman'
                                            ? 'Stok Habis'
                                            : val === 'Tersedia' && row.stockIssueStatus === 'Stok Habis'
                                            ? 'Aman'
                                            : row.stockIssueStatus,
                                      }
                                    : row
                                )
                              );
                            }}
                            className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100"
                          >
                            <option value="Tersedia">Tersedia</option>
                            <option value="Tidak Tersedia">Tidak Tersedia</option>
                          </select>
                          <select
                            value={sc.stockIssueStatus}
                            onChange={(e) =>
                              setStoreChecks((prev) =>
                                prev.map((row) =>
                                  row._rowId === sc._rowId
                                    ? {
                                        ...row,
                                        stockIssueStatus: e.target.value as LeaderSpgStockIssueStatus,
                                      }
                                    : row
                                )
                              )
                            }
                            className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100"
                          >
                            <option value="Aman">Stok Aman</option>
                            <option value="Stok Menipis">Stok Menipis</option>
                            <option value="Stok Habis">Stok Habis</option>
                          </select>
                        </div>
                        <input
                          type="text"
                          value={sc.stockNote}
                          onChange={(e) =>
                            setStoreChecks((prev) =>
                              prev.map((row) =>
                                row._rowId === sc._rowId ? { ...row, stockNote: e.target.value } : row
                              )
                            )
                          }
                          placeholder="Catatan varian produk kosong / sisa stok / estimasi PO..."
                          className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* SECTION D: Informasi Kompetitor & Ringkasan Event */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Kompetitor */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3">
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span className="text-sm font-extrabold text-slate-950 dark:text-white">
                4. Informasi Kompetitor
              </span>
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={competitorInfo.hasCompetitorActivity}
                  onChange={(e) =>
                    setCompetitorInfo((prev) => ({
                      ...prev,
                      hasCompetitorActivity: e.target.checked,
                    }))
                  }
                  className="h-4 w-4 accent-orange-600"
                />
                <span>Ada Temuan Pesaing</span>
              </span>
            </label>

            {competitorInfo.hasCompetitorActivity && (
              <div className="space-y-2.5 pt-1">
                <input
                  type="text"
                  value={competitorInfo.brandName}
                  onChange={(e) =>
                    setCompetitorInfo((prev) => ({ ...prev, brandName: e.target.value }))
                  }
                  placeholder="Nama Brand / Produk Kompetitor"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={competitorInfo.priceInfo}
                    onChange={(e) =>
                      setCompetitorInfo((prev) => ({ ...prev, priceInfo: e.target.value }))
                    }
                    placeholder="Info Harga Kompetitor"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  />
                  <input
                    type="text"
                    value={competitorInfo.promoInfo}
                    onChange={(e) =>
                      setCompetitorInfo((prev) => ({ ...prev, promoInfo: e.target.value }))
                    }
                    placeholder="Program Promo / Diskon"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <input
                  type="text"
                  value={competitorInfo.displayAndStockInfo}
                  onChange={(e) =>
                    setCompetitorInfo((prev) => ({ ...prev, displayAndStockInfo: e.target.value }))
                  }
                  placeholder="Kondisi Display / Freezer / Stok Kompetitor"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                />
                <textarea
                  rows={2}
                  value={competitorInfo.notes}
                  onChange={(e) =>
                    setCompetitorInfo((prev) => ({ ...prev, notes: e.target.value }))
                  }
                  placeholder="Catatan aktivitas SPG/MD kompetitor di toko..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
            )}
          </div>

          {/* Ringkasan Event */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3">
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span className="text-sm font-extrabold text-slate-950 dark:text-white flex items-center gap-1.5">
                <Sparkles className="h-4 w-4 text-orange-600" />
                <span>5. Ringkasan Event SPG (Bila Ada)</span>
              </span>
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={eventSummary.hasEvent}
                  onChange={(e) =>
                    setEventSummary((prev) => ({ ...prev, hasEvent: e.target.checked }))
                  }
                  className="h-4 w-4 accent-orange-600"
                />
                <span>SPG Ikut Event</span>
              </span>
            </label>

            {eventSummary.hasEvent && (
              <div className="space-y-2.5 pt-1">
                <input
                  type="text"
                  value={eventSummary.eventName}
                  onChange={(e) =>
                    setEventSummary((prev) => ({ ...prev, eventName: e.target.value }))
                  }
                  placeholder="Nama Event / Lokasi Acara"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                />
                {subordinates.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {subordinates.map((sub) => {
                      const checked = eventParticipantIds.includes(sub.id);
                      return (
                        <label
                          key={sub.id}
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold cursor-pointer ${
                            checked
                              ? 'border-orange-600 bg-orange-50 dark:bg-orange-950/40 text-orange-900 dark:text-orange-200'
                              : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setEventParticipantIds((prev) =>
                                e.target.checked
                                  ? [...prev, sub.id]
                                  : prev.filter((id) => id !== sub.id)
                              )
                            }
                            className="h-3 w-3 accent-orange-600"
                          />
                          <span>{sub.fullName}</span>
                        </label>
                      );
                    })}
                  </div>
                )}
                <input
                  type="text"
                  value={eventSummary.activitiesSummary}
                  onChange={(e) =>
                    setEventSummary((prev) => ({ ...prev, activitiesSummary: e.target.value }))
                  }
                  placeholder="Ringkasan aktivitas SPG di event..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                />
                <input
                  type="text"
                  value={eventSummary.samplingAndSalesResult}
                  onChange={(e) =>
                    setEventSummary((prev) => ({
                      ...prev,
                      samplingAndSalesResult: e.target.value,
                    }))
                  }
                  placeholder="Hasil sampling / penjualan event..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                />
                <input
                  type="text"
                  value={eventSummary.obstacles}
                  onChange={(e) =>
                    setEventSummary((prev) => ({ ...prev, obstacles: e.target.value }))
                  }
                  placeholder="Kendala event (cuaca, listrik, stok, izin)..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
            )}
          </div>
        </div>

        {/* SECTION E: Bukti Foto Kondisi Toko / Event & Tindak Lanjut */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-4">
          <h3 className="text-sm font-extrabold text-slate-950 dark:text-white">
            6. Bukti Foto Kondisi Toko / Event &amp; Rencana Tindak Lanjut
          </h3>

          <MultiPhotoPicker
            label="Foto Bukti Kunjungan, Freezer, Banner & Kegiatan SPG"
            helperText="Otomatis diberi watermark waktu & GPS serta kompresi bertingkat."
            photos={photos}
            onChange={setPhotos}
            maxPhotos={8}
            userName={user.fullName}
            activityLabel={`Leader SPG · ${dateKey}`}
            gpsPosition={gpsPosition}
            existingPhotoCountToday={existingPhotoCountToday}
            onExtraCompressionTriggered={(num, kb) =>
              onFeedback({
                type: 'ok',
                text: `Foto ke-${num} dikompresi ekstra otomatis (${kb} KB).`,
              })
            }
            onOpenCamera={() => setCameraOpen(true)}
            onOpenPhoto={onOpenPhoto}
          />

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-1">
            <div className="md:col-span-3">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Rencana Tindak Lanjut (Action Item) untuk ASM / Tim
              </label>
              <textarea
                rows={2}
                value={followUpActionPlan}
                onChange={(e) => setFollowUpActionPlan(e.target.value)}
                placeholder="Contoh: Butuh teknisi perbaikan freezer Toko X besok pagi, atau kirim tambahan stok nugget ke Toko Y..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Prioritas Tindak Lanjut
              </label>
              <select
                value={followUpPriority}
                onChange={(e) =>
                  setFollowUpPriority(e.target.value as LeaderSpgFollowUpPriority)
                }
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-bold text-slate-900 dark:text-slate-100"
              >
                <option value="Normal">Normal</option>
                <option value="Penting">Penting</option>
                <option value="Mendesak">Mendesak</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            {editingReportId && (
              <button
                type="button"
                onClick={resetForm}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2.5 text-xs font-bold text-slate-700 dark:text-slate-300"
              >
                Batalkan Edit
              </button>
            )}
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 rounded-lg bg-orange-600 px-5 py-2.5 text-xs sm:text-sm font-extrabold text-white hover:bg-orange-700 disabled:opacity-60"
            >
              <Send className="h-4 w-4" />
              <span>
                {submitting
                  ? 'Menyimpan...'
                  : editingReportId
                  ? 'Simpan Perubahan Laporan'
                  : 'Kirim Laporan Harian Leader SPG'}
              </span>
            </button>
          </div>
        </div>
      </form>

      {/* Daftar Laporan Leader SPG */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold text-slate-950 dark:text-white">
            Daftar Laporan Harian Leader SPG ({(workspace?.reports || []).length})
          </h3>
        </div>
        {(workspace?.reports || []).length === 0 ? (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 text-center text-xs text-slate-500 dark:text-slate-400">
            Belum ada Laporan Harian Leader SPG tersimpan pada cakupan Anda.
          </div>
        ) : (
          <div className="space-y-2.5">
            {(workspace?.reports || []).map((rep) => (
              <LeaderSpgReportCard
                key={rep.id}
                report={rep}
                currentUser={user}
                canAsmReview={canAsmReview}
                onReviewSubmit={handleAsmReviewSubmit}
                onEdit={startEditReport}
                onDelete={handleDeleteReport}
                onOpenPhoto={onOpenPhoto}
              />
            ))}
          </div>
        )}
      </div>

      <CameraCaptureModal
        isOpen={cameraOpen}
        title="Ambil Foto Kondisi Toko / Kegiatan Leader SPG"
        userName={user.fullName}
        activityLabel={`Leader SPG · ${dateKey}`}
        gpsPosition={gpsPosition}
        allowFileUpload={true}
        existingPhotoCountToday={
          existingPhotoCountToday + photos.filter((p) => !p.existingFilename).length
        }
        onConfirm={handleCameraConfirm}
        onClose={() => setCameraOpen(false)}
      />
    </div>
  );
};
