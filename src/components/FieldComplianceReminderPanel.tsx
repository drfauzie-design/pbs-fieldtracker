import React, { useMemo, useState } from 'react';
import {
  BellRing,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Copy,
  Eye,
  EyeOff,
  MessageCircle,
  RotateCcw,
  Search,
  Send,
  UserCheck,
  UserX,
  AlertCircle,
} from 'lucide-react';
import {
  AdminMonitoringResponse,
  Area,
  requiresAbsenceApproval,
  SubArea,
  User,
} from '../types';
import { formatDateID, formatTimeWIB, getTodayDateKeyJakarta } from '../utils/format';

export type ComplianceRoleKey = 'SPG/SPB' | 'SMD' | 'Event';
type RoleFilterOption = 'all' | ComplianceRoleKey;
type StatusFilterOption =
  | 'incomplete'
  | 'missing_checkin'
  | 'missing_daily'
  | 'complete'
  | 'excused';

const TARGET_ROLES: readonly ComplianceRoleKey[] = ['SPG/SPB', 'SMD', 'Event'] as const;

interface EmployeeComplianceItem {
  user: User;
  roleCategory: ComplianceRoleKey;
  hasCheckIn: boolean;
  checkInTime: string | null;
  dailyReportCount: number;
  hasDailyReport: boolean;
  absenceTypes: string[];
  isExcused: boolean;
  status: 'missing_both' | 'missing_checkin' | 'missing_daily' | 'complete' | 'excused';
}

interface RoleSummaryStats {
  role: ComplianceRoleKey;
  totalActive: number;
  expectedCount: number;
  excusedCount: number;
  completeCount: number;
  incompleteCount: number;
  missingCheckInCount: number;
  missingDailyCount: number;
  compliancePct: number;
}

interface FieldComplianceReminderPanelProps {
  monitoring: AdminMonitoringResponse | null;
  startDate: string;
  endDate: string;
  filterAreaId: string;
  filterSubAreaId: string;
  filterLeaderId: string;
  filterUserId: string;
  filterReportType?: string;
  filterStatus?: string;
  areas: Area[];
  subAreas: SubArea[];
  leaders: User[];
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  onResetNarrowingFilters?: () => void;
  onSelectEmployeeFilter?: (userId: string) => void;
  onShowFeedback?: (type: 'ok' | 'err', text: string) => void;
}

function normalizeWhatsAppPhone(phone?: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/[^\d]/g, '');
  if (!digits || digits.length < 8) return null;
  if (digits.startsWith('62')) return digits;
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('8')) return `62${digits}`;
  return digits;
}

function getMissingLabel(status: EmployeeComplianceItem['status']): string {
  switch (status) {
    case 'missing_both':
      return 'Belum Absen & Belum Laporan Harian';
    case 'missing_checkin':
      return 'Belum Absen (Check-In)';
    case 'missing_daily':
      return 'Belum Laporan Harian';
    case 'excused':
      return 'Tidak Masuk (Izin/Libur)';
    default:
      return 'Lengkap';
  }
}

export const FieldComplianceReminderPanel: React.FC<FieldComplianceReminderPanelProps> = ({
  monitoring,
  startDate,
  endDate,
  filterAreaId,
  filterSubAreaId,
  filterLeaderId,
  filterUserId,
  filterReportType = '',
  filterStatus = '',
  areas,
  subAreas,
  leaders,
  collapsed = false,
  onToggleCollapse,
  onResetNarrowingFilters,
  onSelectEmployeeFilter,
  onShowFeedback,
}) => {
  const [roleFilter, setRoleFilter] = useState<RoleFilterOption>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilterOption>('incomplete');
  const [searchQuery, setSearchQuery] = useState('');
  const [showAllRows, setShowAllRows] = useState(false);
  const [showMessagePreview, setShowMessagePreview] = useState(false);
  const [copied, setCopied] = useState(false);

  const isSingleDay = startDate === endDate;
  const periodLabel = useMemo(() => {
    if (!startDate) return 'Hari Ini';
    if (isSingleDay) return formatDateID(startDate);
    return `${formatDateID(startDate)} – ${formatDateID(endDate)}`;
  }, [startDate, endDate, isSingleDay]);

  const activeScopeLabel = useMemo(() => {
    const parts: string[] = [];
    if (filterAreaId) {
      const a = areas.find((item) => String(item.id) === String(filterAreaId));
      if (a) parts.push(`Area ${a.name}`);
    }
    if (filterSubAreaId) {
      const sa = subAreas.find((item) => String(item.id) === String(filterSubAreaId));
      if (sa) parts.push(`Sub Area ${sa.name}`);
    }
    if (filterLeaderId) {
      const l = leaders.find((item) => String(item.id) === String(filterLeaderId));
      if (l) parts.push(`Tim ${l.fullName}`);
    }
    return parts.join(' · ');
  }, [filterAreaId, filterSubAreaId, filterLeaderId, areas, subAreas, leaders]);

  const hasNarrowingFilter = Boolean(filterReportType || filterStatus);

  const items = useMemo<EmployeeComplianceItem[]>(() => {
    const scopeUsers = monitoring?.scopeUsers || [];
    const records = monitoring?.records || [];
    const dailyReports = monitoring?.dailyReports || [];
    const absenceReports = monitoring?.absenceReports || [];
    const empSummary = monitoring?.employeeSummary || [];
    const livePins = monitoring?.livePins || [];
    const todayKey = getTodayDateKeyJakarta();
    const isTodayFilter = startDate === todayKey && endDate === todayKey;

    // Index check-in records by userId
    const checkInTimeByUser = new Map<number, string>();
    const hasCheckInSet = new Set<number>();
    for (const r of records) {
      if (r.recordType === 'check_in' || Boolean(r.checkInTime)) {
        hasCheckInSet.add(r.userId);
        const candidate = r.checkInTime || r.capturedAt;
        if (candidate && !checkInTimeByUser.has(r.userId)) {
          checkInTimeByUser.set(r.userId, candidate);
        }
      }
    }
    if (isTodayFilter) {
      for (const pin of livePins) {
        if (pin.checkedInToday) {
          hasCheckInSet.add(pin.userId);
          if (pin.lastGpsAt && !checkInTimeByUser.has(pin.userId)) {
            checkInTimeByUser.set(pin.userId, pin.lastGpsAt);
          }
        }
      }
    }

    // Index daily report counts by userId
    const dailyCountByUser = new Map<number, number>();
    for (const d of dailyReports) {
      dailyCountByUser.set(d.userId, (dailyCountByUser.get(d.userId) || 0) + 1);
    }
    for (const row of empSummary) {
      if (row.dailyReportCount > (dailyCountByUser.get(row.userId) || 0)) {
        dailyCountByUser.set(row.userId, row.dailyReportCount);
      }
    }

    // Index absence reports by userId (exclude rejected Sakit/Izin so rejected requests are not treated as excused)
    const absenceTypesByUser = new Map<number, Set<string>>();
    for (const ab of absenceReports) {
      if (requiresAbsenceApproval(ab.absenceType) && ab.approvalStatus === 'rejected') {
        continue;
      }
      if (!absenceTypesByUser.has(ab.userId)) {
        absenceTypesByUser.set(ab.userId, new Set());
      }
      const label =
        requiresAbsenceApproval(ab.absenceType) && ab.approvalStatus !== 'approved'
          ? `${ab.absenceType} (Menunggu)`
          : ab.absenceType || 'Izin';
      absenceTypesByUser.get(ab.userId)!.add(label);
    }

    const filteredUsers = scopeUsers.filter((u) => {
      if (u.isActive === false) return false;
      if (u.role === 'Super Admin') return false;
      const cat = u.employeeCategory;
      if (cat !== 'SPG/SPB' && cat !== 'SMD' && cat !== 'Event') return false;
      if (filterUserId && String(u.id) !== String(filterUserId)) return false;
      if (filterLeaderId && String(u.leaderId || '') !== String(filterLeaderId)) return false;
      if (filterAreaId) {
        const matchesPrimary = String(u.areaId || '') === String(filterAreaId);
        const matchesMulti = Array.isArray(u.areaIds)
          ? u.areaIds.some((aid) => String(aid) === String(filterAreaId))
          : false;
        if (!matchesPrimary && !matchesMulti) return false;
      }
      if (filterSubAreaId && String(u.subAreaId || '') !== String(filterSubAreaId)) return false;
      return true;
    });

    const priorityWeight: Record<EmployeeComplianceItem['status'], number> = {
      missing_both: 0,
      missing_checkin: 1,
      missing_daily: 2,
      excused: 3,
      complete: 4,
    };

    return filteredUsers
      .map((u) => {
        const roleCategory = u.employeeCategory as ComplianceRoleKey;
        const hasCheckIn = hasCheckInSet.has(u.id);
        const dailyReportCount = dailyCountByUser.get(u.id) || 0;
        const hasDailyReport = dailyReportCount > 0;
        const absenceTypes = Array.from(absenceTypesByUser.get(u.id) || []);
        const isExcused = absenceTypes.length > 0 && !hasCheckIn && !hasDailyReport;

        let status: EmployeeComplianceItem['status'] = 'complete';
        if (isExcused) {
          status = 'excused';
        } else if (!hasCheckIn && !hasDailyReport) {
          status = 'missing_both';
        } else if (!hasCheckIn) {
          status = 'missing_checkin';
        } else if (!hasDailyReport) {
          status = 'missing_daily';
        }

        return {
          user: u,
          roleCategory,
          hasCheckIn,
          checkInTime: checkInTimeByUser.get(u.id) || null,
          dailyReportCount,
          hasDailyReport,
          absenceTypes,
          isExcused,
          status,
        };
      })
      .sort((a, b) => {
        const diff = priorityWeight[a.status] - priorityWeight[b.status];
        if (diff !== 0) return diff;
        if (a.roleCategory !== b.roleCategory) {
          return TARGET_ROLES.indexOf(a.roleCategory) - TARGET_ROLES.indexOf(b.roleCategory);
        }
        return a.user.fullName.localeCompare(b.user.fullName, 'id-ID');
      });
  }, [
    monitoring,
    startDate,
    endDate,
    filterAreaId,
    filterSubAreaId,
    filterLeaderId,
    filterUserId,
  ]);

  const roleSummaries = useMemo<RoleSummaryStats[]>(() => {
    return TARGET_ROLES.map((role) => {
      const roleItems = items.filter((item) => item.roleCategory === role);
      const totalActive = roleItems.length;
      const excusedCount = roleItems.filter((item) => item.status === 'excused').length;
      const expectedCount = Math.max(0, totalActive - excusedCount);
      const completeCount = roleItems.filter((item) => item.status === 'complete').length;
      const incompleteCount = roleItems.filter(
        (item) =>
          item.status === 'missing_both' ||
          item.status === 'missing_checkin' ||
          item.status === 'missing_daily'
      ).length;
      const missingCheckInCount = roleItems.filter(
        (item) => item.status === 'missing_both' || item.status === 'missing_checkin'
      ).length;
      const missingDailyCount = roleItems.filter(
        (item) => item.status === 'missing_both' || item.status === 'missing_daily'
      ).length;
      const compliancePct =
        expectedCount > 0 ? Math.round((completeCount / expectedCount) * 100) : 100;

      return {
        role,
        totalActive,
        expectedCount,
        excusedCount,
        completeCount,
        incompleteCount,
        missingCheckInCount,
        missingDailyCount,
        compliancePct,
      };
    });
  }, [items]);

  const totals = useMemo(() => {
    const totalActive = items.length;
    const excusedCount = items.filter((i) => i.status === 'excused').length;
    const completeCount = items.filter((i) => i.status === 'complete').length;
    const incompleteCount = items.filter(
      (i) =>
        i.status === 'missing_both' ||
        i.status === 'missing_checkin' ||
        i.status === 'missing_daily'
    ).length;
    const missingCheckInCount = items.filter(
      (i) => i.status === 'missing_both' || i.status === 'missing_checkin'
    ).length;
    const missingDailyCount = items.filter(
      (i) => i.status === 'missing_both' || i.status === 'missing_daily'
    ).length;
    return {
      totalActive,
      excusedCount,
      completeCount,
      incompleteCount,
      missingCheckInCount,
      missingDailyCount,
    };
  }, [items]);

  const visibleItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (roleFilter !== 'all' && item.roleCategory !== roleFilter) return false;
      if (statusFilter === 'incomplete') {
        if (
          item.status !== 'missing_both' &&
          item.status !== 'missing_checkin' &&
          item.status !== 'missing_daily'
        ) {
          return false;
        }
      } else if (statusFilter === 'missing_checkin') {
        if (item.status !== 'missing_both' && item.status !== 'missing_checkin') return false;
      } else if (statusFilter === 'missing_daily') {
        if (item.status !== 'missing_both' && item.status !== 'missing_daily') return false;
      } else if (statusFilter === 'complete') {
        if (item.status !== 'complete') return false;
      } else if (statusFilter === 'excused') {
        if (item.status !== 'excused') return false;
      }

      if (!q) return true;
      return (
        item.user.fullName.toLowerCase().includes(q) ||
        item.roleCategory.toLowerCase().includes(q) ||
        (item.user.areaName || '').toLowerCase().includes(q) ||
        (item.user.subAreaName || '').toLowerCase().includes(q) ||
        (item.user.leaderName || '').toLowerCase().includes(q)
      );
    });
  }, [items, roleFilter, statusFilter, searchQuery]);

  // Items targeted by the broadcast WhatsApp reminder (respects roleFilter & pending statusFilter)
  const reminderTargetItems = useMemo(() => {
    return items.filter((item) => {
      if (roleFilter !== 'all' && item.roleCategory !== roleFilter) return false;
      if (statusFilter === 'missing_checkin') {
        return item.status === 'missing_both' || item.status === 'missing_checkin';
      }
      if (statusFilter === 'missing_daily') {
        return item.status === 'missing_both' || item.status === 'missing_daily';
      }
      return (
        item.status === 'missing_both' ||
        item.status === 'missing_checkin' ||
        item.status === 'missing_daily'
      );
    });
  }, [items, roleFilter, statusFilter]);

  const whatsAppMessage = useMemo(() => {
    const scopeLine = activeScopeLabel ? `\nWilayah/Tim: ${activeScopeLabel}` : '';
    const roleHeaderLabel =
      roleFilter === 'all' ? 'SPG/SPB, SMD & Event' : roleFilter;
    const focusLabel =
      statusFilter === 'missing_checkin'
        ? 'Belum Absen (Check-In)'
        : statusFilter === 'missing_daily'
        ? 'Belum Laporan Harian'
        : 'Belum Absen / Belum Laporan Harian';

    if (reminderTargetItems.length === 0) {
      return [
        `*REKAP KELENGKAPAN ABSENSI & LAPORAN HARIAN*`,
        `Periode: ${periodLabel}${scopeLine}`,
        `Peran: ${roleHeaderLabel}`,
        ``,
        `Seluruh tim ${roleHeaderLabel} aktif sudah melengkapi Absensi dan Laporan Harian. Terima kasih atas kedisiplinannya!`,
      ].join('\n');
    }

    const lines: string[] = [
      `*PENGINGAT ABSENSI & LAPORAN HARIAN*`,
      `Periode: ${periodLabel}${scopeLine}`,
      `Fokus: ${focusLabel} (${roleHeaderLabel})`,
      ``,
    ];

    const rolesToInclude: ComplianceRoleKey[] =
      roleFilter === 'all' ? [...TARGET_ROLES] : [roleFilter];

    // Summary counts per role
    lines.push(`*Ringkasan Per Peran:*`);
    for (const r of rolesToInclude) {
      const stat = roleSummaries.find((s) => s.role === r);
      if (!stat || stat.totalActive === 0) continue;
      lines.push(
        `• ${r}: ${stat.incompleteCount}/${stat.expectedCount} belum lengkap (Belum Absen: ${stat.missingCheckInCount}, Belum Lapor: ${stat.missingDailyCount})`
      );
    }

    // Grouped employee list
    for (const r of rolesToInclude) {
      const group = reminderTargetItems.filter((item) => item.roleCategory === r);
      if (group.length === 0) continue;
      lines.push(``);
      lines.push(`*${r} (${group.length} orang):*`);
      group.forEach((item, idx) => {
        const areaText = item.user.areaName
          ? ` — ${item.user.areaName}${item.user.subAreaName ? ` › ${item.user.subAreaName}` : ''}`
          : '';
        const badge =
          item.status === 'missing_both'
            ? 'Belum Absen & Belum Lapor'
            : item.status === 'missing_checkin'
            ? 'Belum Absen'
            : 'Belum Laporan Harian';
        lines.push(`${idx + 1}. ${item.user.fullName}${areaText} (${badge})`);
      });
    }

    lines.push(``);
    lines.push(
      `Mohon segera melengkapi Absensi Check-In dan Laporan Harian melalui aplikasi Field Tracker sebelum batas waktu operasional hari ini. Terima kasih.`
    );

    return lines.join('\n');
  }, [
    reminderTargetItems,
    periodLabel,
    activeScopeLabel,
    roleFilter,
    statusFilter,
    roleSummaries,
  ]);

  const whatsAppShareUrl = useMemo(
    () => `https://api.whatsapp.com/send?text=${encodeURIComponent(whatsAppMessage)}`,
    [whatsAppMessage]
  );

  const handleCopyMessage = async () => {
    try {
      await navigator.clipboard.writeText(whatsAppMessage);
      setCopied(true);
      onShowFeedback?.(
        'ok',
        `Pesan pengingat WhatsApp (${reminderTargetItems.length} karyawan) berhasil disalin.`
      );
      window.setTimeout(() => setCopied(false), 2400);
    } catch {
      onShowFeedback?.(
        'err',
        'Gagal menyalin otomatis. Buka Pratinjau Pesan untuk menyalin secara manual.'
      );
      setShowMessagePreview(true);
    }
  };

  const buildPersonalWaUrl = (item: EmployeeComplianceItem): string | null => {
    const waPhone = normalizeWhatsAppPhone(item.user.phone);
    if (!waPhone) return null;
    const missingText =
      item.status === 'missing_both'
        ? 'Absensi (Check-In) dan Laporan Harian'
        : item.status === 'missing_checkin'
        ? 'Absensi (Check-In)'
        : 'Laporan Harian';
    const text = `Halo ${item.user.fullName} (${item.roleCategory}), pengingat untuk periode ${periodLabel}: data ${missingText} Anda belum tercatat di aplikasi Field Tracker. Mohon segera dilengkapi ya. Terima kasih.`;
    return `https://wa.me/${waPhone}?text=${encodeURIComponent(text)}`;
  };

  const ROW_LIMIT = 10;
  const displayedItems = showAllRows ? visibleItems : visibleItems.slice(0, ROW_LIMIT);

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] shadow-xs">
      {/* Compact Navy Header Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 bg-[#0f172a] px-4 py-3 text-white border-b border-slate-800">
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-expanded={!collapsed}
          className="flex flex-1 min-w-0 items-center gap-2.5 text-left cursor-pointer group"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/15 border border-amber-400/35 shrink-0">
            <BellRing className="h-4 w-4 text-amber-400" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <h2 className="text-xs sm:text-sm font-extrabold tracking-tight text-white">
                Pengingat Absensi &amp; Laporan Harian
              </h2>
              <span className="text-[11px] font-semibold text-amber-300 whitespace-nowrap">
                SPG/SPB · SMD · Event
              </span>
            </div>
            <p className="text-[11px] text-slate-300 truncate">
              Periode {periodLabel}
              {activeScopeLabel ? ` · ${activeScopeLabel}` : ''}
              {' · '}
              <span className="font-mono tabular-nums text-white font-bold">
                {totals.incompleteCount}
              </span>{' '}
              belum lengkap dari{' '}
              <span className="font-mono tabular-nums text-white font-bold">
                {totals.totalActive}
              </span>{' '}
              personel aktif
              {totals.excusedCount > 0 ? ` (${totals.excusedCount} izin/libur)` : ''}
            </p>
          </div>
        </button>

        <div className="flex items-center gap-2 shrink-0">
          {!collapsed && totals.incompleteCount > 0 && (
            <span className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-orange-500/40 bg-orange-600/20 px-2.5 py-1 text-[11px] font-bold text-orange-200 font-mono tabular-nums whitespace-nowrap">
              {totals.missingCheckInCount} blm absen · {totals.missingDailyCount} blm lapor
            </span>
          )}
          {onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-[11px] font-bold text-slate-200 hover:bg-slate-700 transition whitespace-nowrap cursor-pointer"
            >
              <span>{collapsed ? 'Buka' : 'Tutup'}</span>
              {collapsed ? (
                <ChevronDown className="h-3.5 w-3.5 text-amber-400" />
              ) : (
                <ChevronUp className="h-3.5 w-3.5 text-slate-300" />
              )}
            </button>
          )}
        </div>
      </div>

      {!collapsed && (
        <div>
          {/* Warning if narrowing filters are active */}
          {hasNarrowingFilter && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 px-4 py-2 text-[11px] text-slate-700 dark:text-slate-300">
              <div className="flex items-center gap-1.5 min-w-0">
                <AlertCircle className="h-3.5 w-3.5 text-orange-600 dark:text-amber-400 shrink-0" />
                <span>
                  Filter <strong>Jenis Laporan</strong> atau <strong>Status Aktivitas</strong> sedang aktif sehingga sebagian catatan mungkin tidak ikut terhitung.
                </span>
              </div>
              {onResetNarrowingFilters && (
                <button
                  type="button"
                  onClick={onResetNarrowingFilters}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-0.5 text-[11px] font-bold text-slate-800 dark:text-slate-100 hover:border-orange-500 transition whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3 text-orange-600" />
                  <span>Reset Filter Laporan</span>
                </button>
              )}
            </div>
          )}

          {/* Per-Role Summary Strip (3 clean columns separated by hairline dividers) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800 border-b border-slate-200 dark:border-slate-800">
            {roleSummaries.map((stat) => {
              const isSelected = roleFilter === stat.role;
              const allDone = stat.totalActive > 0 && stat.incompleteCount === 0;
              return (
                <button
                  key={stat.role}
                  type="button"
                  onClick={() =>
                    setRoleFilter((prev) => (prev === stat.role ? 'all' : stat.role))
                  }
                  className={`relative flex flex-col justify-between p-3.5 sm:px-4 sm:py-3.5 text-left transition cursor-pointer ${
                    isSelected
                      ? 'bg-orange-50/70 dark:bg-orange-950/25'
                      : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                  }`}
                >
                  {isSelected && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 top-0 h-0.5 bg-orange-600"
                    />
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold tracking-tight text-slate-900 dark:text-white">
                      {stat.role}
                    </span>
                    <span className="font-mono text-[11px] font-bold text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                      {stat.totalActive} aktif
                    </span>
                  </div>

                  <div className="mt-1.5 flex items-baseline justify-between gap-2">
                    <div className="font-mono tabular-nums">
                      {stat.totalActive === 0 ? (
                        <span className="text-sm font-bold text-slate-400 dark:text-slate-500">
                          Tidak ada personel
                        </span>
                      ) : allDone ? (
                        <span className="inline-flex items-center gap-1 text-sm font-extrabold text-emerald-700 dark:text-emerald-400">
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          <span>Semua Lengkap</span>
                        </span>
                      ) : (
                        <>
                          <span className="text-lg sm:text-xl font-extrabold text-orange-600 dark:text-orange-400">
                            {stat.incompleteCount}
                          </span>
                          <span className="ml-1 text-xs font-bold text-slate-600 dark:text-slate-300">
                            belum lengkap
                          </span>
                        </>
                      )}
                    </div>
                    {stat.expectedCount > 0 && (
                      <span className="font-mono text-[11px] font-extrabold text-slate-700 dark:text-amber-300 tabular-nums">
                        {stat.compliancePct}%
                      </span>
                    )}
                  </div>

                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        stat.totalActive === 0
                          ? 'bg-slate-300 dark:bg-slate-700'
                          : allDone
                          ? 'bg-emerald-500'
                          : stat.compliancePct >= 60
                          ? 'bg-amber-500'
                          : 'bg-orange-600'
                      }`}
                      style={{
                        width: `${stat.totalActive === 0 ? 0 : Math.max(stat.compliancePct, 4)}%`,
                      }}
                    />
                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                    <span>
                      Blm Absen:{' '}
                      <strong
                        className={
                          stat.missingCheckInCount > 0
                            ? 'text-red-700 dark:text-red-400'
                            : 'text-slate-800 dark:text-slate-200'
                        }
                      >
                        {stat.missingCheckInCount}
                      </strong>
                    </span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                      ·
                    </span>
                    <span>
                      Blm Lapor:{' '}
                      <strong
                        className={
                          stat.missingDailyCount > 0
                            ? 'text-orange-700 dark:text-amber-300'
                            : 'text-slate-800 dark:text-slate-200'
                        }
                      >
                        {stat.missingDailyCount}
                      </strong>
                    </span>
                    {stat.excusedCount > 0 && (
                      <>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                          ·
                        </span>
                        <span>Izin/Libur: {stat.excusedCount}</span>
                      </>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Quick Role/Status Filter Bar + WhatsApp Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 px-3.5 py-2.5 sm:px-4">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              {/* Role Quick Filter */}
              <div
                role="group"
                aria-label="Filter Peran Cepat"
                className="inline-flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5"
              >
                {(
                  [
                    { id: 'all', label: 'Semua' },
                    { id: 'SPG/SPB', label: 'SPG/SPB' },
                    { id: 'SMD', label: 'SMD' },
                    { id: 'Event', label: 'Event' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setRoleFilter(opt.id)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition whitespace-nowrap cursor-pointer ${
                      roleFilter === opt.id
                        ? 'bg-[#0f172a] dark:bg-orange-600 text-white shadow-xs'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {/* Status Quick Filter */}
              <div
                role="group"
                aria-label="Filter Status Kelengkapan"
                className="inline-flex flex-wrap items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5"
              >
                {(
                  [
                    { id: 'incomplete', label: `Belum Lengkap (${totals.incompleteCount})` },
                    { id: 'missing_checkin', label: `Belum Absen (${totals.missingCheckInCount})` },
                    { id: 'missing_daily', label: `Belum Lapor (${totals.missingDailyCount})` },
                    { id: 'complete', label: `Lengkap (${totals.completeCount})` },
                    ...(totals.excusedCount > 0
                      ? [{ id: 'excused' as const, label: `Izin/Libur (${totals.excusedCount})` }]
                      : []),
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setStatusFilter(opt.id)}
                    className={`rounded-lg px-2 py-1 text-[11px] font-bold transition whitespace-nowrap cursor-pointer ${
                      statusFilter === opt.id
                        ? 'bg-orange-600 text-white shadow-xs'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {items.length > 6 && (
                <div className="relative min-w-[155px] sm:w-44">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cari nama / area..."
                    className="w-full min-h-[30px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-8 pr-2.5 text-[11px] font-semibold text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-orange-500 focus:outline-none"
                  />
                </div>
              )}
            </div>

            {/* WhatsApp Broadcast Actions */}
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setShowMessagePreview((v) => !v)}
                className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:border-orange-500 transition whitespace-nowrap shrink-0 cursor-pointer"
                title="Lihat pratinjau teks pengingat WhatsApp"
              >
                {showMessagePreview ? (
                  <EyeOff className="h-3.5 w-3.5 text-slate-500" />
                ) : (
                  <Eye className="h-3.5 w-3.5 text-slate-500" />
                )}
                <span className="hidden sm:inline">Pratinjau</span>
              </button>

              <button
                type="button"
                onClick={handleCopyMessage}
                className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border px-3 py-1 text-[11px] font-extrabold transition whitespace-nowrap shrink-0 cursor-pointer ${
                  copied
                    ? 'border-emerald-600 bg-emerald-600 text-white'
                    : 'border-[#0f172a] bg-[#0f172a] text-white hover:bg-slate-800 dark:border-amber-500/60 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400'
                }`}
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 shrink-0" />
                    <span>Tersalin</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 shrink-0" />
                    <span>Salin Pesan WA</span>
                  </>
                )}
              </button>

              <a
                href={whatsAppShareUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg bg-[#15803d] hover:bg-[#166534] px-3 py-1 text-[11px] font-extrabold text-white transition whitespace-nowrap shrink-0 shadow-xs"
              >
                <MessageCircle className="h-3.5 w-3.5 shrink-0" />
                <span>Bagikan WA</span>
              </a>
            </div>
          </div>

          {/* Optional Collapsible WhatsApp Message Preview */}
          {showMessagePreview && (
            <div className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0b0f19] px-4 py-3">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-amber-300">
                  Pratinjau Pesan Pengingat WhatsApp
                </span>
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                  {reminderTargetItems.length} personel ditargetkan
                </span>
              </div>
              <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3 font-sans text-xs leading-relaxed text-slate-800 dark:text-slate-200">
                {whatsAppMessage}
              </pre>
            </div>
          )}

          {/* Employee Compliance List */}
          {items.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              Tidak ada karyawan aktif dengan peran <strong>SPG/SPB</strong>, <strong>SMD</strong>, atau{' '}
              <strong>Event</strong> pada cakupan filter saat ini.
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-1.5 px-4 py-6 text-center">
              <CheckCircle2 className="h-6 w-6 text-emerald-600 dark:text-emerald-400" />
              <div className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white">
                {statusFilter === 'incomplete' ||
                statusFilter === 'missing_checkin' ||
                statusFilter === 'missing_daily'
                  ? 'Semua personel pada filter ini sudah lengkap!'
                  : 'Tidak ada data yang cocok dengan filter ini.'}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Ganti filter peran atau status di atas untuk meninjau kelompok lainnya.
              </p>
            </div>
          ) : (
            <div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800/90 max-h-[360px] overflow-y-auto">
                {displayedItems.map((item) => {
                  const personalWaUrl = buildPersonalWaUrl(item);
                  const isPending =
                    item.status === 'missing_both' ||
                    item.status === 'missing_checkin' ||
                    item.status === 'missing_daily';

                  return (
                    <div
                      key={item.user.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 sm:px-4 hover:bg-slate-50/80 dark:hover:bg-slate-800/35 transition"
                    >
                      <div className="flex items-start gap-2.5 min-w-0 flex-1">
                        <span
                          className={`mt-0.5 flex h-7 w-7 items-center justify-center rounded-lg shrink-0 ${
                            item.status === 'missing_both'
                              ? 'bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-400'
                              : item.status === 'missing_checkin'
                              ? 'bg-orange-50 dark:bg-orange-950/40 text-orange-700 dark:text-orange-400'
                              : item.status === 'missing_daily'
                              ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                              : item.status === 'complete'
                              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400'
                              : 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                          }`}
                        >
                          {item.status === 'complete' ? (
                            <UserCheck className="h-3.5 w-3.5" />
                          ) : item.status === 'missing_daily' ? (
                            <ClipboardList className="h-3.5 w-3.5" />
                          ) : (
                            <UserX className="h-3.5 w-3.5" />
                          )}
                        </span>

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            {onSelectEmployeeFilter ? (
                              <button
                                type="button"
                                onClick={() => onSelectEmployeeFilter(String(item.user.id))}
                                className="text-xs sm:text-[13px] font-extrabold text-slate-900 dark:text-white hover:text-orange-600 dark:hover:text-orange-400 transition text-left truncate cursor-pointer"
                                title="Filter monitoring untuk karyawan ini"
                              >
                                {item.user.fullName}
                              </button>
                            ) : (
                              <span className="text-xs sm:text-[13px] font-extrabold text-slate-900 dark:text-white truncate">
                                {item.user.fullName}
                              </span>
                            )}
                            <span className="text-[11px] font-bold text-[#1e3a8a] dark:text-amber-300 whitespace-nowrap">
                              {item.roleCategory}
                            </span>
                            {item.user.areaName && (
                              <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                · {item.user.areaName}
                                {item.user.subAreaName ? ` › ${item.user.subAreaName}` : ''}
                              </span>
                            )}
                            {item.user.leaderName && (
                              <span className="hidden md:inline text-[11px] text-slate-400 dark:text-slate-500 truncate">
                                · SPV: {item.user.leaderName}
                              </span>
                            )}
                          </div>

                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                            <span
                              className={`font-bold ${
                                item.status === 'missing_both'
                                  ? 'text-red-700 dark:text-red-400'
                                  : item.status === 'missing_checkin'
                                  ? 'text-orange-700 dark:text-orange-400'
                                  : item.status === 'missing_daily'
                                  ? 'text-amber-800 dark:text-amber-300'
                                  : item.status === 'complete'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-blue-700 dark:text-blue-300'
                              }`}
                            >
                              {item.status === 'excused'
                                ? `Tidak Masuk: ${item.absenceTypes.join(', ')}`
                                : getMissingLabel(item.status)}
                            </span>

                            {item.hasCheckIn && item.checkInTime && (
                              <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                                · Check-In {formatTimeWIB(item.checkInTime)}
                              </span>
                            )}
                            {item.hasDailyReport && (
                              <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                                · {item.dailyReportCount} lap harian
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {isPending && personalWaUrl && (
                          <a
                            href={personalWaUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-emerald-600/30 bg-emerald-50 dark:bg-emerald-950/50 px-2.5 py-1 text-[11px] font-bold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-600 hover:text-white dark:hover:bg-emerald-600 dark:hover:text-white transition whitespace-nowrap"
                            title={`Kirim pengingat WhatsApp langsung ke ${item.user.fullName}`}
                          >
                            <Send className="h-3 w-3 shrink-0" />
                            <span>Ingatkan WA</span>
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {visibleItems.length > ROW_LIMIT && (
                <div className="flex items-center justify-between border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 px-4 py-2 text-[11px]">
                  <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                    Menampilkan {displayedItems.length} dari {visibleItems.length} personel
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowAllRows((v) => !v)}
                    className="font-extrabold text-orange-600 dark:text-amber-400 hover:underline cursor-pointer"
                  >
                    {showAllRows
                      ? 'Ringkas Daftar'
                      : `Tampilkan Semua (${visibleItems.length})`}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
