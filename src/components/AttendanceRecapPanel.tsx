import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  CalendarRange,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  FileSpreadsheet,
  MapPin,
  RefreshCw,
  Search,
  Square,
  Users,
} from 'lucide-react';
import {
  Area,
  AttendanceDailyVisitItem,
  AttendanceRecapResponse,
  AttendanceRecapScopeMode,
  EmployeeCategory,
  getRoleRank,
  TimeSortOrder,
  UserRole,
} from '../types';
import { apiFetch } from '../utils/api';
import {
  formatDateID,
  formatTimeWIB,
  getRollingDateRange,
  getTodayDateKeyJakarta,
} from '../utils/format';
import { downloadAttendanceRecapExcel } from '../services/excelExport';
import { ClickableEmployeeName } from './EntityDrilldownContext';

interface AttendanceRecapPanelProps {
  viewerRole: UserRole;
  viewerAreaName?: string | null;
  areas?: Area[];
  collapsible?: boolean;
  defaultCollapsed?: boolean;
  onFeedback?: (fb: { type: 'ok' | 'err'; text: string }) => void;
}

type RecapPresetId = 'today' | 'yesterday' | '7d' | '14d' | '30d' | 'month' | 'last_month';

function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function getLastMonthRange(todayKey: string): { startDate: string; endDate: string } {
  const [y, m] = todayKey.split('-').map(Number);
  const firstOfThisMonth = new Date(Date.UTC(y, (m || 1) - 1, 1));
  const lastOfPrevMonth = new Date(firstOfThisMonth.getTime() - 86400000);
  const firstOfPrevMonth = new Date(
    Date.UTC(lastOfPrevMonth.getUTCFullYear(), lastOfPrevMonth.getUTCMonth(), 1)
  );
  return {
    startDate: firstOfPrevMonth.toISOString().slice(0, 10),
    endDate: lastOfPrevMonth.toISOString().slice(0, 10),
  };
}

function countDaysInclusive(start: string, end: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return 1;
  const s = new Date(`${start}T00:00:00Z`).getTime();
  const e = new Date(`${end}T00:00:00Z`).getTime();
  if (Number.isNaN(s) || Number.isNaN(e) || e < s) return 1;
  return Math.floor((e - s) / 86400000) + 1;
}

function getVisitSourceBadgeClass(source: AttendanceDailyVisitItem['source']): string {
  switch (source) {
    case 'sales_rep':
      return 'bg-orange-100 text-orange-800 border-orange-200 dark:bg-orange-950/70 dark:text-orange-300 dark:border-orange-800';
    case 'daily_report':
      return 'bg-blue-100 text-blue-900 border-blue-200 dark:bg-blue-950/70 dark:text-blue-300 dark:border-blue-800';
    case 'collection':
      return 'bg-emerald-100 text-emerald-900 border-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800';
    case 'event_activity':
      return 'bg-amber-100 text-amber-900 border-amber-200 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800';
    default:
      return 'bg-slate-100 text-slate-800 border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700';
  }
}

export const AttendanceRecapPanel: React.FC<AttendanceRecapPanelProps> = ({
  viewerRole,
  viewerAreaName = null,
  areas = [],
  collapsible = true,
  defaultCollapsed = true,
  onFeedback,
}) => {
  const [isCollapsed, setIsCollapsed] = useState<boolean>(collapsible ? defaultCollapsed : false);
  const isLeader = viewerRole === 'Leader/SPV' || viewerRole === 'Leader SPG';
  const todayKey = getTodayDateKeyJakarta();
  const yesterdayKey = useMemo(() => shiftDateKey(todayKey, -1), [todayKey]);
  const defaultMonthStart = `${todayKey.slice(0, 7)}-01`;
  const lastMonthRange = useMemo(() => getLastMonthRange(todayKey), [todayKey]);

  const [startDate, setStartDate] = useState(defaultMonthStart);
  const [endDate, setEndDate] = useState(todayKey);
  const [areaId, setAreaId] = useState('');
  const [category, setCategory] = useState('');
  const [scopeMode, setScopeMode] = useState<AttendanceRecapScopeMode>('all');
  const [singleUserId, setSingleUserId] = useState('');
  const [selectedUserIds, setSelectedUserIds] = useState<number[]>([]);
  const [employeeSearch, setEmployeeSearch] = useState('');
  const [viewMode, setViewMode] = useState<'summary' | 'daily_log'>('summary');
  const [logSortOrder, setLogSortOrder] = useState<TimeSortOrder>('desc');
  const [onlyWithVisits, setOnlyWithVisits] = useState(false);

  // Expanded state for drill-down visit details
  const [expandedSummaryUserIds, setExpandedSummaryUserIds] = useState<Record<number, boolean>>({});
  const [expandedDailyKeys, setExpandedDailyKeys] = useState<Record<string, boolean>>({});

  const [recap, setRecap] = useState<AttendanceRecapResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activePreset = useMemo<RecapPresetId | 'custom'>(() => {
    if (startDate === todayKey && endDate === todayKey) return 'today';
    if (startDate === yesterdayKey && endDate === yesterdayKey) return 'yesterday';
    if (startDate === defaultMonthStart && endDate === todayKey) return 'month';
    if (startDate === lastMonthRange.startDate && endDate === lastMonthRange.endDate) {
      return 'last_month';
    }
    const r7 = getRollingDateRange('7d', todayKey);
    if (startDate === r7.startDate && endDate === r7.endDate) return '7d';
    const r14Start = shiftDateKey(todayKey, -13);
    if (startDate === r14Start && endDate === todayKey) return '14d';
    const r30 = getRollingDateRange('30d', todayKey);
    if (startDate === r30.startDate && endDate === r30.endDate) return '30d';
    return 'custom';
  }, [startDate, endDate, todayKey, yesterdayKey, defaultMonthStart, lastMonthRange]);

  const rangeDayCount = useMemo(
    () => recap?.totals?.totalDaysInRange ?? countDaysInclusive(startDate, endDate),
    [recap?.totals?.totalDaysInRange, startDate, endDate]
  );

  const applyRecapPreset = (preset: RecapPresetId) => {
    if (preset === 'today') {
      setStartDate(todayKey);
      setEndDate(todayKey);
      return;
    }
    if (preset === 'yesterday') {
      setStartDate(yesterdayKey);
      setEndDate(yesterdayKey);
      return;
    }
    if (preset === '14d') {
      setStartDate(shiftDateKey(todayKey, -13));
      setEndDate(todayKey);
      return;
    }
    if (preset === 'month') {
      setStartDate(defaultMonthStart);
      setEndDate(todayKey);
      return;
    }
    if (preset === 'last_month') {
      setStartDate(lastMonthRange.startDate);
      setEndDate(lastMonthRange.endDate);
      return;
    }
    const r = getRollingDateRange(preset, todayKey);
    setStartDate(r.startDate);
    setEndDate(r.endDate);
  };

  const handleStartDateChange = (nextStart: string) => {
    if (!nextStart) return;
    setStartDate(nextStart);
    if (endDate && nextStart > endDate) {
      setEndDate(nextStart);
    }
  };

  const handleEndDateChange = (nextEnd: string) => {
    if (!nextEnd) return;
    setEndDate(nextEnd);
    if (startDate && nextEnd < startDate) {
      setStartDate(nextEnd);
    }
  };

  const sortedDailyLogs = useMemo(() => {
    let logs = [...(recap?.dailyLogs || [])];
    if (onlyWithVisits) {
      logs = logs.filter((l) => (l.visitCount ?? l.visits?.length ?? 0) > 0);
    }
    const dir = logSortOrder === 'asc' ? 1 : -1;
    logs.sort((a, b) => {
      const cmp = String(a.dateKey || '').localeCompare(String(b.dateKey || ''));
      if (cmp !== 0) return cmp * dir;
      return String(a.fullName || '').localeCompare(String(b.fullName || ''), 'id');
    });
    return logs.map((row, idx) => ({ ...row, no: idx + 1 }));
  }, [recap?.dailyLogs, logSortOrder, onlyWithVisits]);

  // Group dailyLogs by userId so Sheet 1 can expand per-employee daily visits cleanly
  const dailyLogsByUserId = useMemo(() => {
    const map = new Map<number, typeof sortedDailyLogs>();
    const allLogs = [...(recap?.dailyLogs || [])];
    const dir = logSortOrder === 'asc' ? 1 : -1;
    allLogs.sort((a, b) => String(a.dateKey || '').localeCompare(String(b.dateKey || '')) * dir);
    for (const log of allLogs) {
      const arr = map.get(log.userId) || [];
      arr.push(log);
      map.set(log.userId, arr);
    }
    return map;
  }, [recap?.dailyLogs, logSortOrder]);

  const effectiveUserIdsParam = useMemo(() => {
    if (scopeMode === 'single') {
      return singleUserId ? singleUserId : '';
    }
    if (scopeMode === 'multiple') {
      return selectedUserIds.join(',');
    }
    return '';
  }, [scopeMode, singleUserId, selectedUserIds]);

  const buildQueryParams = useCallback(() => {
    const params = new URLSearchParams();
    params.set('startDate', startDate);
    params.set('endDate', endDate);
    if (!isLeader && areaId) params.set('areaId', areaId);
    if (category) params.set('category', category);
    params.set('scopeMode', scopeMode);
    if (scopeMode !== 'all' && effectiveUserIdsParam) {
      params.set('userIds', effectiveUserIdsParam);
    }
    return params;
  }, [startDate, endDate, isLeader, areaId, category, scopeMode, effectiveUserIdsParam]);

  const loadRecap = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const params = buildQueryParams();
      const data = await apiFetch<AttendanceRecapResponse>(
        `/api/attendance/recap?${params.toString()}`
      );
      setRecap(data);

      // Keep single / multiple selection valid against current filtered employee list
      const validIds = new Set(data.availableEmployees.map((e) => e.id));
      if (scopeMode === 'single') {
        if (singleUserId && !validIds.has(Number(singleUserId))) {
          setSingleUserId(data.availableEmployees[0] ? String(data.availableEmployees[0].id) : '');
        } else if (!singleUserId && data.availableEmployees.length > 0) {
          setSingleUserId(String(data.availableEmployees[0].id));
        }
      } else if (scopeMode === 'multiple') {
        setSelectedUserIds((prev) => prev.filter((id) => validIds.has(id)));
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal memuat rekap absensi karyawan.');
    } finally {
      setLoading(false);
    }
  }, [buildQueryParams, scopeMode, singleUserId]);

  useEffect(() => {
    loadRecap();
  }, [loadRecap]);

  const availableEmployees = recap?.availableEmployees || [];

  const filteredChecklistEmployees = useMemo(() => {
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

  const handleScopeChange = (nextScope: AttendanceRecapScopeMode) => {
    setScopeMode(nextScope);
    if (nextScope === 'single' && !singleUserId && availableEmployees.length > 0) {
      setSingleUserId(String(availableEmployees[0].id));
    }
  };

  const toggleMultipleUser = (id: number) => {
    setSelectedUserIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const selectAllFilteredEmployees = () => {
    const ids = filteredChecklistEmployees.map((e) => e.id);
    setSelectedUserIds((prev) => Array.from(new Set([...prev, ...ids])));
  };

  const clearSelectedEmployees = () => {
    setSelectedUserIds([]);
  };

  const toggleSummaryExpand = (userId: number) => {
    setExpandedSummaryUserIds((prev) => ({ ...prev, [userId]: !prev[userId] }));
  };

  const toggleDailyExpand = (rowKey: string) => {
    setExpandedDailyKeys((prev) => ({ ...prev, [rowKey]: !prev[rowKey] }));
  };

  const logsWithVisitsCount = useMemo(
    () => sortedDailyLogs.filter((l) => (l.visitCount ?? l.visits?.length ?? 0) > 0).length,
    [sortedDailyLogs]
  );

  const allDailyVisitsExpanded = useMemo(() => {
    if (logsWithVisitsCount === 0) return false;
    return sortedDailyLogs
      .filter((l) => (l.visitCount ?? l.visits?.length ?? 0) > 0)
      .every((l) => Boolean(expandedDailyKeys[`${l.userId}-${l.dateKey}`]));
  }, [sortedDailyLogs, logsWithVisitsCount, expandedDailyKeys]);

  const handleToggleExpandAllDaily = () => {
    if (allDailyVisitsExpanded) {
      setExpandedDailyKeys({});
      return;
    }
    const next: Record<string, boolean> = {};
    for (const l of sortedDailyLogs) {
      if ((l.visitCount ?? l.visits?.length ?? 0) > 0) {
        next[`${l.userId}-${l.dateKey}`] = true;
      }
    }
    setExpandedDailyKeys(next);
  };

  const canExportExcel =
    !loading &&
    !downloading &&
    !recap?.leaderAreaMissing &&
    Boolean(recap && recap.summaryRows.length > 0);

  const handleDownloadExcel = () => {
    if (!canExportExcel || !recap) return;
    setDownloading(true);
    setErrorMsg(null);
    try {
      const filename = downloadAttendanceRecapExcel({
        startDate: recap.startDate || startDate,
        endDate: recap.endDate || endDate,
        areaLabel: recap.areaLabel || viewerAreaName || 'Semua Area',
        categoryLabel: recap.categoryLabel || 'Semua Jabatan/Peran',
        summaryRows: recap.summaryRows || [],
        dailyLogs: recap.dailyLogs || [],
      });

      onFeedback?.({
        type: 'ok',
        text: `File Excel "${filename}" (Rekap Absensi, Log Harian, & Rincian Visit) berhasil diunduh.`,
      });
    } catch (err: any) {
      const msg = err?.message || 'Gagal mengunduh file Excel.';
      setErrorMsg(msg);
      onFeedback?.({ type: 'err', text: msg });
    } finally {
      setDownloading(false);
    }
  };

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

  const totalVisitsOverall = recap?.totals.totalVisits ?? 0;
  const avgVisitsOverall = useMemo(() => {
    const masuk = recap?.totals.totalMasukKerja ?? 0;
    if (masuk > 0) return Number((totalVisitsOverall / masuk).toFixed(1));
    return 0;
  }, [recap?.totals.totalMasukKerja, totalVisitsOverall]);

  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] shadow-xs">
      {/* Header Row */}
      <div
        className={`flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 ${
          isCollapsed ? 'py-3' : 'border-b border-slate-200 dark:border-slate-800 py-4'
        }`}
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm sm:text-base font-extrabold text-slate-950 dark:text-white">
              Rekap Absensi &amp; Visit Lapangan
            </h2>
            <span className="rounded-lg border border-orange-200 dark:border-orange-800 bg-orange-50 dark:bg-orange-950/50 px-2 py-0.5 text-[11px] font-extrabold text-orange-800 dark:text-orange-300 whitespace-nowrap">
              {rangeDayCount} hari
            </span>
            {recap && (
              <span className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-0.5 font-mono text-[11px] font-bold text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                {recap.summaryRows.length} karyawan · {totalVisitsOverall} visit
              </span>
            )}
          </div>
          {!isCollapsed && (
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
              <span>{recap?.scopeDescription || 'Memuat cakupan karyawan...'}</span>
              <span aria-hidden="true" className="mx-1.5">·</span>
              <span>
                {isLeader
                  ? viewerAreaName
                    ? `Area ${viewerAreaName} (Khusus Tim Downline)`
                    : 'Khusus Tim Downline Anda'
                  : recap?.areaLabel || 'Semua Area'}
              </span>
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!isCollapsed && (
            <>
              <button
                type="button"
                onClick={loadRecap}
                disabled={loading}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>Perbarui</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadExcel}
                disabled={!canExportExcel}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50 transition whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="h-4 w-4" />
                <span>{downloading ? 'Menyiapkan Excel...' : 'Download Excel (.xlsx)'}</span>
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
      {/* Filters & Employee Scope Controls */}
      <div className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-4 py-4 sm:px-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'today', label: 'Hari Ini' },
                { id: 'yesterday', label: 'Kemarin' },
                { id: '7d', label: '7 Hari' },
                { id: '14d', label: '14 Hari' },
                { id: '30d', label: '30 Hari' },
                { id: 'month', label: 'Bulan Ini' },
                { id: 'last_month', label: 'Bulan Lalu' },
              ] as Array<{ id: RecapPresetId; label: string }>
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyRecapPreset(p.id)}
                className={`min-h-[30px] rounded-lg px-2.5 py-1 text-[11px] font-bold transition whitespace-nowrap ${
                  activePreset === p.id
                    ? 'bg-orange-600 text-white shadow-2xs'
                    : 'border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                }`}
              >
                {p.label}
              </button>
            ))}
            {activePreset === 'custom' && (
              <span className="rounded-lg bg-blue-900 text-white px-2.5 py-1 text-[11px] font-bold">
                Rentang Kustom
              </span>
            )}
          </div>
          <div className="inline-flex items-center gap-1.5">
            <ArrowUpDown className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
            <select
              aria-label="Urutkan Log Harian"
              value={logSortOrder}
              onChange={(e) => setLogSortOrder(e.target.value as TimeSortOrder)}
              className="min-h-[32px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 text-xs font-bold text-slate-800 dark:text-slate-200 focus:border-orange-600 focus:outline-none"
            >
              <option value="desc">Log: Terbaru ke Terlama</option>
              <option value="asc">Log: Terlama ke Terbaru</option>
            </select>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
              Tanggal Mulai
            </label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => handleStartDateChange(e.target.value)}
              className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-semibold text-slate-950 dark:text-white focus:border-orange-600 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
              Tanggal Akhir
            </label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => handleEndDateChange(e.target.value)}
              className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-semibold text-slate-950 dark:text-white focus:border-orange-600 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
              Area / Wilayah
            </label>
            {isLeader ? (
              <div className="mt-1 flex min-h-[40px] items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-3 text-sm font-semibold text-slate-700 dark:text-slate-300">
                {viewerAreaName ? `Area ${viewerAreaName}` : 'Belum Ada Area'}
              </div>
            ) : (
              <select
                value={areaId}
                onChange={(e) => setAreaId(e.target.value)}
                className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-semibold text-slate-950 dark:text-white focus:border-orange-600 focus:outline-none"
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
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
              Jabatan / Peran
            </label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-semibold text-slate-950 dark:text-white focus:border-orange-600 focus:outline-none"
            >
              <option value="">Semua Jabatan/Peran</option>
              {categoryOptions.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Scope Mode + Employee Picker */}
        <div className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                Cakupan Karyawan:
              </span>
              <div className="inline-flex items-center gap-1 rounded-lg bg-slate-200/80 dark:bg-slate-800 p-1">
                {(
                  [
                    { id: 'all', label: 'Seluruh Karyawan' },
                    { id: 'single', label: 'Satu Karyawan' },
                    { id: 'multiple', label: 'Beberapa Karyawan' },
                  ] as Array<{ id: AttendanceRecapScopeMode; label: string }>
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleScopeChange(opt.id)}
                    className={`min-h-[34px] rounded-md px-3 py-1 text-xs font-bold transition whitespace-nowrap shrink-0 ${
                      scopeMode === opt.id
                        ? 'bg-slate-900 dark:bg-orange-600 text-white shadow-xs'
                        : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
              {availableEmployees.length} karyawan tersedia sesuai filter
            </span>
          </div>

          {scopeMode === 'single' && (
            <div className="max-w-md">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                Pilih Satu Karyawan
              </label>
              <select
                value={singleUserId}
                onChange={(e) => setSingleUserId(e.target.value)}
                className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-semibold text-slate-950 dark:text-white focus:border-orange-600 focus:outline-none"
              >
                {availableEmployees.length === 0 ? (
                  <option value="">Tidak ada karyawan sesuai filter</option>
                ) : (
                  availableEmployees.map((emp) => (
                    <option key={emp.id} value={String(emp.id)}>
                      {emp.fullName} — {emp.employeeCategory}
                      {emp.areaName && emp.areaName !== '-' ? ` (${emp.areaName})` : ''}
                    </option>
                  ))
                )}
              </select>
            </div>
          )}

          {scopeMode === 'multiple' && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="relative flex-1 min-w-[200px] max-w-xs">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={employeeSearch}
                    onChange={(e) => setEmployeeSearch(e.target.value)}
                    placeholder="Cari nama / jabatan / area..."
                    className="w-full min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 pl-8 pr-3 text-xs font-medium text-slate-900 dark:text-white focus:border-orange-600 focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono font-bold text-slate-700 dark:text-slate-300 tabular-nums">
                    {selectedUserIds.length} dipilih
                  </span>
                  <button
                    type="button"
                    onClick={selectAllFilteredEmployees}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-100 whitespace-nowrap shrink-0"
                  >
                    <CheckSquare className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />
                    <span>Pilih Semua ({filteredChecklistEmployees.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={clearSelectedEmployees}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    <Square className="h-3.5 w-3.5 text-slate-500" />
                    <span>Bersihkan</span>
                  </button>
                </div>
              </div>

              {filteredChecklistEmployees.length === 0 ? (
                <div className="py-4 text-center text-xs text-slate-500 dark:text-slate-400">
                  Tidak ada karyawan yang cocok dengan filter saat ini.
                </div>
              ) : (
                <div className="grid max-h-48 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredChecklistEmployees.map((emp) => {
                    const checked = selectedIdSet.has(emp.id);
                    return (
                      <label
                        key={emp.id}
                        className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2 text-xs transition ${
                          checked
                            ? 'border-orange-500 bg-orange-50/70 dark:bg-orange-950/40 text-slate-950 dark:text-white'
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/60 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleMultipleUser(emp.id)}
                          className="h-4 w-4 rounded border-slate-300 text-orange-600 focus:ring-orange-500"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-bold">{emp.fullName}</div>
                          <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                            {emp.employeeCategory}
                            {emp.areaName && emp.areaName !== '-' ? ` · ${emp.areaName}` : ''}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Error Notice */}
      {errorMsg && (
        <div className="mx-4 mt-4 sm:mx-6 rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-xs sm:text-sm font-bold text-red-900 dark:text-red-200">
          {errorMsg}
        </div>
      )}

      {/* Leader missing area notice */}
      {recap?.leaderAreaMissing && (
        <div className="mx-4 my-4 sm:mx-6 rounded-xl border border-amber-400 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 px-4 py-4 text-xs sm:text-sm font-semibold text-amber-950 dark:text-amber-200">
          Area kerja akun {viewerRole} Anda belum ditetapkan oleh Super Admin. Rekap absensi downline akan tersedia setelah Super Admin menetapkan area kerja.
        </div>
      )}

      {/* Summary KPI Strip + View Toggle */}
      {!recap?.leaderAreaMissing && (
        <div className="px-4 py-4 sm:px-6 space-y-4">
          {/* Compact KPI Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 px-3 py-2">
              <div className="text-[10px] font-bold uppercase text-emerald-800 dark:text-emerald-300">
                Masuk Kerja
              </div>
              <div className="font-mono text-base font-extrabold text-emerald-700 dark:text-emerald-300 tabular-nums">
                {recap?.totals.totalMasukKerja ?? 0}
              </div>
            </div>
            <div className="rounded-xl border border-orange-200 dark:border-orange-900/60 bg-orange-50/80 dark:bg-orange-950/30 px-3 py-2">
              <div className="text-[10px] font-bold uppercase text-orange-800 dark:text-orange-300">
                Total Visit
              </div>
              <div className="font-mono text-base font-extrabold text-orange-700 dark:text-orange-300 tabular-nums">
                {totalVisitsOverall}
              </div>
            </div>
            <div className="rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/30 px-3 py-2">
              <div className="text-[10px] font-bold uppercase text-blue-900 dark:text-blue-300">
                Rata-rata Visit
              </div>
              <div className="font-mono text-base font-extrabold text-blue-900 dark:text-blue-200 tabular-nums">
                {avgVisitsOverall}
                <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400"> /hr</span>
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 px-3 py-2">
              <div className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">
                Libur / Off
              </div>
              <div className="font-mono text-base font-extrabold text-slate-900 dark:text-slate-100 tabular-nums">
                {recap?.totals.totalLibur ?? 0}
              </div>
            </div>
            <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 px-3 py-2">
              <div className="text-[10px] font-bold uppercase text-amber-800 dark:text-amber-300">
                Sakit
              </div>
              <div className="font-mono text-base font-extrabold text-amber-700 dark:text-amber-300 tabular-nums">
                {recap?.totals.totalSakit ?? 0}
              </div>
            </div>
            <div className="rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/50 dark:bg-blue-950/20 px-3 py-2">
              <div className="text-[10px] font-bold uppercase text-blue-800 dark:text-blue-300">
                Izin
              </div>
              <div className="font-mono text-base font-extrabold text-blue-800 dark:text-blue-300 tabular-nums">
                {recap?.totals.totalIzin ?? 0}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 px-3 py-2">
              <div className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">
                Cuti
              </div>
              <div className="font-mono text-base font-extrabold text-slate-900 dark:text-slate-100 tabular-nums">
                {recap?.totals.totalCuti ?? 0}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-600 dark:text-slate-400">
              <span className="font-medium">Periode Aktif:</span>{' '}
              <span className="font-mono font-bold text-slate-950 dark:text-white tabular-nums">
                {formatDateID(startDate)} s.d. {formatDateID(endDate)}
              </span>{' '}
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                ({rangeDayCount} hari)
              </span>
            </div>

            {/* Switch between Ringkasan (Sheet 1) and Rincian Log Harian (Sheet 2) */}
            <div className="flex flex-wrap items-center gap-2">
              {viewMode === 'daily_log' && (
                <>
                  <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={onlyWithVisits}
                      onChange={(e) => setOnlyWithVisits(e.target.checked)}
                      className="rounded border-slate-300 text-orange-600 focus:ring-orange-500"
                    />
                    <span>Hanya yang ada Visit</span>
                  </label>
                  {logsWithVisitsCount > 0 && (
                    <button
                      type="button"
                      onClick={handleToggleExpandAllDaily}
                      className="rounded-lg border border-orange-200 dark:border-orange-800 bg-orange-50 dark:bg-orange-950/40 px-2.5 py-1.5 text-xs font-bold text-orange-800 dark:text-orange-300 hover:bg-orange-100 dark:hover:bg-orange-950/70 transition"
                    >
                      {allDailyVisitsExpanded ? 'Tutup Semua Visit' : 'Buka Semua Visit'}
                    </button>
                  )}
                </>
              )}

              <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
                <button
                  type="button"
                  onClick={() => setViewMode('summary')}
                  className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-md px-3 py-1 text-xs font-bold transition whitespace-nowrap shrink-0 ${
                    viewMode === 'summary'
                      ? 'bg-white dark:bg-slate-950 text-slate-950 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white'
                  }`}
                >
                  <Users className="h-3.5 w-3.5" />
                  <span>Ringkasan Rentang (Sheet 1)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('daily_log')}
                  className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-md px-3 py-1 text-xs font-bold transition whitespace-nowrap shrink-0 ${
                    viewMode === 'daily_log'
                      ? 'bg-white dark:bg-slate-950 text-slate-950 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white'
                  }`}
                >
                  <CalendarRange className="h-3.5 w-3.5" />
                  <span>Log &amp; Visit Harian (Sheet 2)</span>
                </button>
              </div>
            </div>
          </div>

          {/* Sheet 1 Table: Summary Accumulated Over Date Range + Expandable Daily Visit Breakdown */}
          {viewMode === 'summary' ? (
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-left text-xs sm:text-sm">
                <thead className="bg-slate-900 dark:bg-slate-950 text-white">
                  <tr>
                    <th className="px-3 py-3 font-bold whitespace-nowrap w-12">No</th>
                    <th className="px-3 py-3 font-bold whitespace-nowrap">Nama Karyawan</th>
                    <th className="px-3 py-3 font-bold whitespace-nowrap">Jabatan/Peran</th>
                    <th className="px-3 py-3 font-bold whitespace-nowrap">Area/Wilayah</th>
                    <th className="px-3 py-3 font-bold whitespace-nowrap text-right">
                      Masuk Kerja
                    </th>
                    <th className="px-3 py-3 font-bold whitespace-nowrap text-right text-orange-300">
                      Total Visit
                    </th>
                    <th className="px-3 py-3 font-bold whitespace-nowrap text-right">
                      Visit / Hari
                    </th>
                    <th className="px-3 py-3 font-bold whitespace-nowrap text-right">Libur/Off</th>
                    <th className="px-3 py-3 font-bold whitespace-nowrap text-right">Sakit</th>
                    <th className="px-3 py-3 font-bold whitespace-nowrap text-right">Izin</th>
                    <th className="px-3 py-3 font-bold whitespace-nowrap text-right">Cuti</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-[#111827]">
                  {loading && !recap ? (
                    <tr>
                      <td colSpan={11} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                        Memuat rekap absensi &amp; visit lapangan karyawan...
                      </td>
                    </tr>
                  ) : !recap?.summaryRows.length ? (
                    <tr>
                      <td colSpan={11} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                        {scopeMode === 'multiple' && selectedUserIds.length === 0
                          ? 'Pilih minimal satu karyawan pada daftar di atas untuk menampilkan rekap absensi.'
                          : 'Tidak ada data karyawan sesuai filter dan rentang tanggal yang dipilih.'}
                      </td>
                    </tr>
                  ) : (
                    recap.summaryRows.map((row) => {
                      const empLogs = dailyLogsByUserId.get(row.userId) || [];
                      const isExpanded = Boolean(expandedSummaryUserIds[row.userId]);
                      const hasLogs = empLogs.length > 0;
                      const totalVisits = row.totalVisits ?? 0;
                      const avgVisits = row.avgVisitsPerWorkday ?? 0;

                      return (
                        <React.Fragment key={row.userId}>
                          <tr className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                            <td className="px-3 py-2.5 font-mono text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                              {row.no}
                            </td>
                            <td className="px-3 py-2.5 font-bold text-slate-950 dark:text-white whitespace-nowrap">
                              <ClickableEmployeeName
                                userId={row.userId}
                                name={row.fullName}
                                startDate={startDate}
                                endDate={endDate}
                                sortOrder={logSortOrder}
                                className="font-bold"
                              />
                            </td>
                            <td className="px-3 py-2.5 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {row.employeeCategory || row.role}
                            </td>
                            <td className="px-3 py-2.5 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {row.areaName || '-'}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono font-extrabold text-emerald-700 dark:text-emerald-400 tabular-nums">
                              {row.totalMasukKerja}
                            </td>
                            <td className="px-3 py-2.5 text-right whitespace-nowrap">
                              {hasLogs ? (
                                <button
                                  type="button"
                                  onClick={() => toggleSummaryExpand(row.userId)}
                                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 font-mono text-xs font-extrabold tabular-nums transition ${
                                    totalVisits > 0
                                      ? 'border-orange-300 dark:border-orange-800 bg-orange-50 dark:bg-orange-950/60 text-orange-800 dark:text-orange-300 hover:bg-orange-100'
                                      : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100'
                                  }`}
                                  title="Klik untuk lihat rincian absen & visit harian karyawan ini"
                                >
                                  <MapPin className="h-3 w-3 shrink-0" />
                                  <span>{totalVisits}</span>
                                  {isExpanded ? (
                                    <ChevronDown className="h-3 w-3" />
                                  ) : (
                                    <ChevronRight className="h-3 w-3" />
                                  )}
                                </button>
                              ) : (
                                <span className="font-mono text-xs text-slate-400">0</span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono text-xs font-bold text-blue-900 dark:text-blue-300 tabular-nums whitespace-nowrap">
                              {avgVisits > 0 ? avgVisits : '-'}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono font-bold text-slate-800 dark:text-slate-300 tabular-nums">
                              {row.totalLibur}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono font-bold text-amber-700 dark:text-amber-400 tabular-nums">
                              {row.totalSakit}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono font-bold text-blue-800 dark:text-blue-400 tabular-nums">
                              {row.totalIzin}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono font-bold text-slate-800 dark:text-slate-300 tabular-nums">
                              {row.totalCuti}
                            </td>
                          </tr>

                          {/* Expanded Per-Day Visit & Attendance Breakdown for This Employee */}
                          {isExpanded && hasLogs && (
                            <tr className="bg-orange-50/40 dark:bg-slate-900/70">
                              <td colSpan={11} className="px-4 py-3">
                                <div className="space-y-2">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
                                      <MapPin className="h-3.5 w-3.5 text-orange-600" />
                                      <span>
                                        Rincian Harian &amp; Visit Lapangan — {row.fullName} ({empLogs.length} hari tercatat, {totalVisits} visit)
                                      </span>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => toggleSummaryExpand(row.userId)}
                                      className="text-[11px] font-bold text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
                                    >
                                      Tutup
                                    </button>
                                  </div>

                                  <div className="grid gap-2 sm:grid-cols-2">
                                    {empLogs.map((dayLog) => {
                                      const dayVisits = dayLog.visits || [];
                                      return (
                                        <div
                                          key={`${dayLog.userId}-${dayLog.dateKey}`}
                                          className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950/70 p-3 space-y-2"
                                        >
                                          <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-slate-100 dark:border-slate-800 pb-1.5">
                                            <div className="flex items-center gap-2">
                                              <span className="font-mono text-xs font-extrabold text-slate-900 dark:text-white">
                                                {formatDateID(dayLog.dateKey)}
                                              </span>
                                              <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                                                {dayLog.statusLabel}
                                              </span>
                                            </div>
                                            <div className="flex items-center gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                              <span>
                                                In: {dayLog.checkInTime ? formatTimeWIB(dayLog.checkInTime) : '-'}
                                              </span>
                                              <span>
                                                Out: {dayLog.checkOutTime ? formatTimeWIB(dayLog.checkOutTime) : '-'}
                                              </span>
                                              <span className="rounded bg-orange-100 dark:bg-orange-950/70 px-1.5 py-0.5 font-bold text-orange-800 dark:text-orange-300">
                                                {dayVisits.length} visit
                                              </span>
                                            </div>
                                          </div>

                                          {dayVisits.length === 0 ? (
                                            <div className="text-[11px] text-slate-400 italic">
                                              Tidak ada catatan visit lapangan pada tanggal ini.
                                            </div>
                                          ) : (
                                            <div className="space-y-1.5">
                                              {dayVisits.map((v) => (
                                                <div
                                                  key={v.id}
                                                  className="rounded-lg bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5 text-[11px] flex flex-wrap items-start justify-between gap-1.5"
                                                >
                                                  <div className="min-w-0 flex-1">
                                                    <div className="flex flex-wrap items-center gap-1.5">
                                                      <span
                                                        className={`inline-block rounded border px-1.5 py-0.2 text-[10px] font-bold ${getVisitSourceBadgeClass(
                                                          v.source
                                                        )}`}
                                                      >
                                                        {v.sourceLabel}
                                                      </span>
                                                      <span className="font-bold text-slate-900 dark:text-white">
                                                        {v.clientName}
                                                      </span>
                                                      {v.visitStatus && (
                                                        <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                                                          · {v.visitStatus}
                                                        </span>
                                                      )}
                                                    </div>
                                                    {v.notes && (
                                                      <p className="mt-0.5 text-[10px] text-slate-600 dark:text-slate-400 line-clamp-2">
                                                        {v.notes}
                                                      </p>
                                                    )}
                                                  </div>
                                                  {v.time && (
                                                    <span className="font-mono text-[10px] font-bold text-slate-500 dark:text-slate-400 shrink-0 flex items-center gap-0.5">
                                                      <Clock className="h-2.5 w-2.5" />
                                                      {formatTimeWIB(v.time)}
                                                    </span>
                                                  )}
                                                </div>
                                              ))}
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
                {recap && recap.summaryRows.length > 0 && (
                  <tfoot className="bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 font-bold text-slate-950 dark:text-white">
                    <tr>
                      <td className="px-3 py-2.5 text-xs" colSpan={4}>
                        TOTAL ({recap.summaryRows.length} karyawan · {rangeDayCount} hari)
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                        {recap.totals.totalMasukKerja}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-orange-700 dark:text-orange-300">
                        {totalVisitsOverall}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-blue-900 dark:text-blue-300">
                        {avgVisitsOverall > 0 ? avgVisitsOverall : '-'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        {recap.totals.totalLibur}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                        {recap.totals.totalSakit}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-blue-800 dark:text-blue-400">
                        {recap.totals.totalIzin}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        {recap.totals.totalCuti}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          ) : (
            /* Sheet 2 Table Preview: Daily Check-In / Check-Out + Expandable Daily Visit Details */
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <div className="max-h-[540px] overflow-y-auto">
                <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-left text-xs sm:text-sm">
                  <thead className="sticky top-0 z-10 bg-slate-900 dark:bg-slate-950 text-white">
                    <tr>
                      <th className="px-3 py-3 font-bold whitespace-nowrap w-12">No</th>
                      <th className="px-3 py-3 font-bold whitespace-nowrap">Tanggal</th>
                      <th className="px-3 py-3 font-bold whitespace-nowrap">Nama Karyawan</th>
                      <th className="px-3 py-3 font-bold whitespace-nowrap">Jabatan/Peran</th>
                      <th className="px-3 py-3 font-bold whitespace-nowrap">Area/Wilayah</th>
                      <th className="px-3 py-3 font-bold whitespace-nowrap">Jam Masuk</th>
                      <th className="px-3 py-3 font-bold whitespace-nowrap">Jam Pulang</th>
                      <th className="px-3 py-3 font-bold whitespace-nowrap">Status Kehadiran</th>
                      <th className="px-3 py-3 font-bold whitespace-nowrap text-right text-orange-300">
                        Visit Harian
                      </th>
                      <th className="px-3 py-3 font-bold">Keterangan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-[#111827]">
                    {!sortedDailyLogs.length ? (
                      <tr>
                        <td colSpan={10} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                          Tidak ada rincian log harian untuk ditampilkan pada rentang tanggal ini.
                        </td>
                      </tr>
                    ) : (
                      sortedDailyLogs.map((log) => {
                        const rowKey = `${log.userId}-${log.dateKey}`;
                        const visits = log.visits || [];
                        const visitCount = log.visitCount ?? visits.length;
                        const isExpanded = Boolean(expandedDailyKeys[rowKey]);

                        return (
                          <React.Fragment key={rowKey}>
                            <tr className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                              <td className="px-3 py-2 font-mono text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                                {log.no}
                              </td>
                              <td className="px-3 py-2 font-mono text-xs text-slate-800 dark:text-slate-200 tabular-nums whitespace-nowrap">
                                {formatDateID(log.dateKey)}
                              </td>
                              <td className="px-3 py-2 font-bold text-slate-950 dark:text-white whitespace-nowrap">
                                <ClickableEmployeeName
                                  userId={log.userId}
                                  name={log.fullName}
                                  startDate={startDate}
                                  endDate={endDate}
                                  sortOrder={logSortOrder}
                                  className="font-bold"
                                />
                              </td>
                              <td className="px-3 py-2 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                                {log.employeeCategory || log.role}
                              </td>
                              <td className="px-3 py-2 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                                {log.areaName || '-'}
                              </td>
                              <td className="px-3 py-2 font-mono text-xs font-bold text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap">
                                {log.checkInTime ? formatTimeWIB(log.checkInTime) : '-'}
                              </td>
                              <td className="px-3 py-2 font-mono text-xs font-bold text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap">
                                {log.checkOutTime ? formatTimeWIB(log.checkOutTime) : '-'}
                              </td>
                              <td
                                className={`px-3 py-2 font-bold whitespace-nowrap ${
                                  log.statusLabel.startsWith('Masuk Kerja')
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : log.statusLabel === 'Sakit'
                                    ? 'text-amber-700 dark:text-amber-400'
                                    : log.statusLabel === 'Izin'
                                    ? 'text-blue-800 dark:text-blue-400'
                                    : log.statusLabel === 'Libur/Off' || log.statusLabel === 'Cuti'
                                    ? 'text-slate-700 dark:text-slate-300'
                                    : log.statusLabel.startsWith('Aktivitas Visit')
                                    ? 'text-orange-700 dark:text-orange-300'
                                    : 'text-slate-400'
                                }`}
                              >
                                {log.statusLabel}
                              </td>
                              <td className="px-3 py-2 text-right whitespace-nowrap">
                                {visitCount > 0 ? (
                                  <button
                                    type="button"
                                    onClick={() => toggleDailyExpand(rowKey)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-orange-300 dark:border-orange-800 bg-orange-50 dark:bg-orange-950/60 px-2 py-0.5 font-mono text-xs font-extrabold text-orange-800 dark:text-orange-300 hover:bg-orange-100 dark:hover:bg-orange-950 transition tabular-nums"
                                    title="Klik untuk membuka rincian kunjungan hari ini"
                                  >
                                    <MapPin className="h-3 w-3 shrink-0" />
                                    <span>{visitCount} visit</span>
                                    {isExpanded ? (
                                      <ChevronDown className="h-3 w-3" />
                                    ) : (
                                      <ChevronRight className="h-3 w-3" />
                                    )}
                                  </button>
                                ) : (
                                  <span className="font-mono text-xs text-slate-400">0</span>
                                )}
                              </td>
                              <td className="px-3 py-2 text-xs text-slate-600 dark:text-slate-400 max-w-xs">
                                {log.notes || '-'}
                              </td>
                            </tr>

                            {/* Expanded Daily Visits Detail Sub-row */}
                            {isExpanded && visits.length > 0 && (
                              <tr className="bg-orange-50/40 dark:bg-slate-900/70">
                                <td colSpan={10} className="px-4 py-3">
                                  <div className="space-y-2">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <div className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
                                        <MapPin className="h-3.5 w-3.5 text-orange-600" />
                                        <span>
                                          Rincian {visits.length} Visit — {log.fullName} ({formatDateID(log.dateKey)})
                                        </span>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => toggleDailyExpand(rowKey)}
                                        className="text-[11px] font-bold text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
                                      >
                                        Tutup
                                      </button>
                                    </div>
                                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                                      {visits.map((v, idx) => (
                                        <div
                                          key={v.id}
                                          className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950/70 p-2.5 text-xs space-y-1"
                                        >
                                          <div className="flex items-center justify-between gap-2">
                                            <span
                                              className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-extrabold ${getVisitSourceBadgeClass(
                                                v.source
                                              )}`}
                                            >
                                              #{idx + 1} · {v.sourceLabel}
                                            </span>
                                            {v.time && (
                                              <span className="font-mono text-[10px] font-bold text-slate-500 dark:text-slate-400 flex items-center gap-0.5">
                                                <Clock className="h-3 w-3" />
                                                {formatTimeWIB(v.time)}
                                              </span>
                                            )}
                                          </div>
                                          <div className="font-bold text-slate-900 dark:text-white leading-snug">
                                            {v.clientName}
                                          </div>
                                          {v.visitStatus && (
                                            <div className="text-[11px] font-semibold text-blue-800 dark:text-blue-300">
                                              Status: {v.visitStatus}
                                            </div>
                                          )}
                                          {v.notes && (
                                            <div className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                                              {v.notes}
                                            </div>
                                          )}
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Klik jumlah <strong>Visit</strong> pada baris karyawan atau log harian untuk melihat rincian kunjungan. File Excel (.xlsx) berisi 3 sheet lengkap: <strong>Sheet 1 (Rekap Absensi &amp; Total Visit)</strong>,{' '}
            <strong>Sheet 2 (Log Masuk Pulang &amp; Visit Harian)</strong>, dan <strong>Sheet 3 (Rincian Visit Lapangan)</strong> sesuai rentang tanggal dan cakupan yang dipilih.
          </p>
        </div>
      )}
      </>
      )}
    </section>
  );
};
