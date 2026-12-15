import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  CalendarRange,
  CheckSquare,
  FileSpreadsheet,
  RefreshCw,
  Search,
  Square,
  Users,
} from 'lucide-react';
import {
  Area,
  AttendanceRecapResponse,
  AttendanceRecapScopeMode,
  EmployeeCategory,
  getRoleRank,
  TimeSortOrder,
  UserRole,
} from '../types';
import { apiFetch, getAuthToken } from '../utils/api';
import {
  detectRollingDatePreset,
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
  onFeedback?: (fb: { type: 'ok' | 'err'; text: string }) => void;
}

export const AttendanceRecapPanel: React.FC<AttendanceRecapPanelProps> = ({
  viewerRole,
  viewerAreaName = null,
  areas = [],
  onFeedback,
}) => {
  const isLeader = viewerRole === 'Leader/SPV';
  const todayKey = getTodayDateKeyJakarta();
  const defaultMonthStart = `${todayKey.slice(0, 7)}-01`;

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

  const [recap, setRecap] = useState<AttendanceRecapResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activePreset = useMemo(() => {
    if (startDate === defaultMonthStart && endDate === todayKey) return 'month';
    return detectRollingDatePreset(startDate, endDate, false);
  }, [startDate, endDate, defaultMonthStart, todayKey]);

  const applyRecapPreset = (preset: 'today' | '7d' | '30d' | 'month') => {
    if (preset === 'month') {
      setStartDate(defaultMonthStart);
      setEndDate(todayKey);
      return;
    }
    const r = getRollingDateRange(preset, todayKey);
    setStartDate(r.startDate);
    setEndDate(r.endDate);
  };

  const sortedDailyLogs = useMemo(() => {
    const logs = [...(recap?.dailyLogs || [])];
    const dir = logSortOrder === 'asc' ? 1 : -1;
    logs.sort((a, b) => {
      const cmp = String(a.dateKey || '').localeCompare(String(b.dateKey || ''));
      if (cmp !== 0) return cmp * dir;
      return String(a.fullName || '').localeCompare(String(b.fullName || ''), 'id');
    });
    return logs.map((row, idx) => ({ ...row, no: idx + 1 }));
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
        text: `File Excel "${filename}" (Sheet Rekap Absensi & Log Harian) berhasil diunduh.`,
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
    if (viewerRank >= 3) opts.push('Leader/SPV');
    if (viewerRank >= 4) opts.push('Area Sales Manager');
    if (viewerRank >= 5) opts.push('Regional Sales Manager');
    if (viewerRank >= 6) opts.push('Nasional Sales Manager');
    return opts;
  }, [viewerRank]);

  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-xs">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-4 py-4 sm:px-6">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base sm:text-lg font-extrabold text-slate-950">
              Rekap Absensi per Karyawan
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-slate-600">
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
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={loadRecap}
            disabled={loading}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Perbarui</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadExcel}
            disabled={!canExportExcel}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-xs sm:text-sm font-bold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50 transition whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="h-4 w-4" />
            <span>{downloading ? 'Menyiapkan Excel...' : 'Download Excel (.xlsx)'}</span>
          </button>
        </div>
      </div>

      {/* Filters & Employee Scope Controls */}
      <div className="border-b border-slate-200 bg-slate-50/70 px-4 py-4 sm:px-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'today', label: 'Hari Ini' },
                { id: '7d', label: '7 Hari' },
                { id: '30d', label: '30 Hari' },
                { id: 'month', label: 'Bulan Ini' },
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyRecapPreset(p.id)}
                className={`min-h-[30px] rounded-lg px-2.5 py-1 text-[11px] font-bold transition whitespace-nowrap ${
                  activePreset === p.id
                    ? 'bg-slate-900 text-white'
                    : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <div className="inline-flex items-center gap-1.5">
            <ArrowUpDown className="h-3.5 w-3.5 text-slate-500 shrink-0" />
            <select
              aria-label="Urutkan Log Harian"
              value={logSortOrder}
              onChange={(e) => setLogSortOrder(e.target.value as TimeSortOrder)}
              className="min-h-[32px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-800 focus:border-orange-600 focus:outline-none"
            >
              <option value="desc">Log: Terbaru ke Terlama</option>
              <option value="asc">Log: Terlama ke Terbaru</option>
            </select>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="block text-xs font-bold text-slate-700">Tanggal Mulai</label>
            <input
              type="date"
              value={startDate}
              max={endDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700">Tanggal Akhir</label>
            <input
              type="date"
              value={endDate}
              min={startDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700">Area / Wilayah</label>
            {isLeader ? (
              <div className="mt-1 flex min-h-[40px] items-center rounded-xl border border-slate-200 bg-slate-100 px-3 text-sm font-semibold text-slate-700">
                {viewerAreaName ? `Area ${viewerAreaName}` : 'Belum Ada Area'}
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
        </div>

        {/* Scope Mode + Employee Picker */}
        <div className="space-y-3 border-t border-slate-200 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-slate-700">Cakupan Karyawan:</span>
              <div className="inline-flex items-center gap-1 rounded-lg bg-slate-200/80 p-1">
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
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'text-slate-700 hover:text-slate-950'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <span className="text-xs font-medium text-slate-600">
              {availableEmployees.length} karyawan tersedia sesuai filter
            </span>
          </div>

          {scopeMode === 'single' && (
            <div className="max-w-md">
              <label className="block text-xs font-bold text-slate-700">Pilih Satu Karyawan</label>
              <select
                value={singleUserId}
                onChange={(e) => setSingleUserId(e.target.value)}
                className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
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
            <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="relative flex-1 min-w-[200px] max-w-xs">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={employeeSearch}
                    onChange={(e) => setEmployeeSearch(e.target.value)}
                    placeholder="Cari nama / jabatan / area..."
                    className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white pl-8 pr-3 text-xs font-medium text-slate-900 focus:border-orange-600 focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono font-bold text-slate-700 tabular-nums">
                    {selectedUserIds.length} dipilih
                  </span>
                  <button
                    type="button"
                    onClick={selectAllFilteredEmployees}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-2.5 font-bold text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0"
                  >
                    <CheckSquare className="h-3.5 w-3.5 text-emerald-700" />
                    <span>Pilih Semua ({filteredChecklistEmployees.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={clearSelectedEmployees}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 font-bold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    <Square className="h-3.5 w-3.5 text-slate-500" />
                    <span>Bersihkan</span>
                  </button>
                </div>
              </div>

              {filteredChecklistEmployees.length === 0 ? (
                <div className="py-4 text-center text-xs text-slate-500">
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
                            ? 'border-orange-500 bg-orange-50/70 text-slate-950'
                            : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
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
                          <div className="truncate text-[11px] text-slate-500">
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
        <div className="mx-4 mt-4 sm:mx-6 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs sm:text-sm font-bold text-red-900">
          {errorMsg}
        </div>
      )}

      {/* Leader missing area notice */}
      {recap?.leaderAreaMissing && (
        <div className="mx-4 my-4 sm:mx-6 rounded-xl border border-amber-400 bg-amber-50 px-4 py-4 text-xs sm:text-sm font-semibold text-amber-950">
          Area kerja akun Leader/SPV Anda belum ditetapkan oleh Super Admin. Rekap absensi downline akan tersedia setelah Super Admin menetapkan area kerja.
        </div>
      )}

      {/* Summary KPI Strip + View Toggle */}
      {!recap?.leaderAreaMissing && (
        <div className="px-4 py-4 sm:px-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
              <div>
                <span className="text-slate-500 font-medium">Periode:</span>{' '}
                <span className="font-mono font-bold text-slate-900 tabular-nums">
                  {formatDateID(startDate)} s.d. {formatDateID(endDate)}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums">
                <span>
                  Masuk: <strong className="text-emerald-700">{recap?.totals.totalMasukKerja ?? 0}</strong>
                </span>
                <span>
                  Libur/Off: <strong className="text-slate-900">{recap?.totals.totalLibur ?? 0}</strong>
                </span>
                <span>
                  Sakit: <strong className="text-amber-700">{recap?.totals.totalSakit ?? 0}</strong>
                </span>
                <span>
                  Izin: <strong className="text-blue-800">{recap?.totals.totalIzin ?? 0}</strong>
                </span>
                <span>
                  Cuti: <strong className="text-slate-900">{recap?.totals.totalCuti ?? 0}</strong>
                </span>
              </div>
            </div>

            {/* Switch between Ringkasan (Sheet 1) and Rincian Log Harian (Sheet 2) */}
            <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setViewMode('summary')}
                className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-md px-3 py-1 text-xs font-bold transition whitespace-nowrap shrink-0 ${
                  viewMode === 'summary'
                    ? 'bg-white text-slate-950 shadow-xs'
                    : 'text-slate-600 hover:text-slate-950'
                }`}
              >
                <Users className="h-3.5 w-3.5" />
                <span>Ringkasan Rekap (Sheet 1)</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('daily_log')}
                className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-md px-3 py-1 text-xs font-bold transition whitespace-nowrap shrink-0 ${
                  viewMode === 'daily_log'
                    ? 'bg-white text-slate-950 shadow-xs'
                    : 'text-slate-600 hover:text-slate-950'
                }`}
              >
                <CalendarRange className="h-3.5 w-3.5" />
                <span>Rincian Log Harian (Sheet 2)</span>
              </button>
            </div>
          </div>

          {/* Sheet 1 Table: Summary */}
          {viewMode === 'summary' ? (
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs sm:text-sm">
                <thead className="bg-slate-900 text-white">
                  <tr>
                    <th className="px-3 py-3 font-bold whitespace-nowrap w-12">No</th>
                    <th className="px-3 py-3 font-bold whitespace-nowrap">Nama Karyawan</th>
                    <th className="px-3 py-3 font-bold whitespace-nowrap">Jabatan/Peran</th>
                    <th className="px-3 py-3 font-bold whitespace-nowrap">Area/Wilayah</th>
                    <th className="px-3 py-3 font-bold whitespace-nowrap text-right">
                      Total Masuk Kerja
                    </th>
                    <th className="px-3 py-3 font-bold whitespace-nowrap text-right">Libur/Off</th>
                    <th className="px-3 py-3 font-bold whitespace-nowrap text-right">Sakit</th>
                    <th className="px-3 py-3 font-bold whitespace-nowrap text-right">Izin</th>
                    <th className="px-3 py-3 font-bold whitespace-nowrap text-right">Cuti</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {loading && !recap ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                        Memuat rekap absensi karyawan...
                      </td>
                    </tr>
                  ) : !recap?.summaryRows.length ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                        {scopeMode === 'multiple' && selectedUserIds.length === 0
                          ? 'Pilih minimal satu karyawan pada daftar di atas untuk menampilkan rekap absensi.'
                          : 'Tidak ada data karyawan sesuai filter dan rentang tanggal yang dipilih.'}
                      </td>
                    </tr>
                  ) : (
                    recap.summaryRows.map((row) => (
                      <tr key={row.userId} className="hover:bg-slate-50">
                        <td className="px-3 py-2.5 font-mono text-xs text-slate-600 tabular-nums">
                          {row.no}
                        </td>
                        <td className="px-3 py-2.5 font-bold text-slate-950 whitespace-nowrap">
                          <ClickableEmployeeName
                            userId={row.userId}
                            name={row.fullName}
                            startDate={startDate}
                            endDate={endDate}
                            sortOrder={logSortOrder}
                            className="font-bold"
                          />
                        </td>
                        <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                          {row.employeeCategory || row.role}
                        </td>
                        <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                          {row.areaName || '-'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-extrabold text-emerald-700 tabular-nums">
                          {row.totalMasukKerja}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-bold text-slate-800 tabular-nums">
                          {row.totalLibur}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-bold text-amber-700 tabular-nums">
                          {row.totalSakit}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-bold text-blue-800 tabular-nums">
                          {row.totalIzin}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-bold text-slate-800 tabular-nums">
                          {row.totalCuti}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                {recap && recap.summaryRows.length > 0 && (
                  <tfoot className="bg-slate-50 border-t border-slate-200 font-bold text-slate-950">
                    <tr>
                      <td className="px-3 py-2.5 text-xs" colSpan={4}>
                        TOTAL ({recap.summaryRows.length} karyawan)
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                        {recap.totals.totalMasukKerja}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        {recap.totals.totalLibur}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-amber-700">
                        {recap.totals.totalSakit}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-blue-800">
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
            /* Sheet 2 Table Preview: Daily Check-In / Check-Out Log */
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <div className="max-h-[460px] overflow-y-auto">
                <table className="min-w-full divide-y divide-slate-200 text-left text-xs sm:text-sm">
                  <thead className="sticky top-0 z-10 bg-slate-900 text-white">
                    <tr>
                      <th className="px-3 py-3 font-bold whitespace-nowrap w-12">No</th>
                      <th className="px-3 py-3 font-bold whitespace-nowrap">Tanggal</th>
                      <th className="px-3 py-3 font-bold whitespace-nowrap">Nama Karyawan</th>
                      <th className="px-3 py-3 font-bold whitespace-nowrap">Jabatan/Peran</th>
                      <th className="px-3 py-3 font-bold whitespace-nowrap">Area/Wilayah</th>
                      <th className="px-3 py-3 font-bold whitespace-nowrap">Jam Masuk</th>
                      <th className="px-3 py-3 font-bold whitespace-nowrap">Jam Pulang</th>
                      <th className="px-3 py-3 font-bold whitespace-nowrap">Status Kehadiran</th>
                      <th className="px-3 py-3 font-bold">Keterangan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {!sortedDailyLogs.length ? (
                      <tr>
                        <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                          Tidak ada rincian log harian untuk ditampilkan.
                        </td>
                      </tr>
                    ) : (
                      sortedDailyLogs.map((log) => (
                        <tr key={`${log.userId}-${log.dateKey}`} className="hover:bg-slate-50">
                          <td className="px-3 py-2 font-mono text-xs text-slate-600 tabular-nums">
                            {log.no}
                          </td>
                          <td className="px-3 py-2 font-mono text-xs text-slate-800 tabular-nums whitespace-nowrap">
                            {formatDateID(log.dateKey)}
                          </td>
                          <td className="px-3 py-2 font-bold text-slate-950 whitespace-nowrap">
                            <ClickableEmployeeName
                              userId={log.userId}
                              name={log.fullName}
                              startDate={startDate}
                              endDate={endDate}
                              sortOrder={logSortOrder}
                              className="font-bold"
                            />
                          </td>
                          <td className="px-3 py-2 text-slate-700 whitespace-nowrap">
                            {log.employeeCategory || log.role}
                          </td>
                          <td className="px-3 py-2 text-slate-700 whitespace-nowrap">
                            {log.areaName || '-'}
                          </td>
                          <td className="px-3 py-2 font-mono text-xs font-bold text-slate-900 tabular-nums whitespace-nowrap">
                            {log.checkInTime ? formatTimeWIB(log.checkInTime) : '-'}
                          </td>
                          <td className="px-3 py-2 font-mono text-xs font-bold text-slate-900 tabular-nums whitespace-nowrap">
                            {log.checkOutTime ? formatTimeWIB(log.checkOutTime) : '-'}
                          </td>
                          <td
                            className={`px-3 py-2 font-bold whitespace-nowrap ${
                              log.statusLabel.startsWith('Masuk Kerja')
                                ? 'text-emerald-700'
                                : log.statusLabel === 'Sakit'
                                ? 'text-amber-700'
                                : log.statusLabel === 'Izin'
                                ? 'text-blue-800'
                                : log.statusLabel === 'Libur/Off' || log.statusLabel === 'Cuti'
                                ? 'text-slate-700'
                                : 'text-slate-400'
                            }`}
                          >
                            {log.statusLabel}
                          </td>
                          <td className="px-3 py-2 text-xs text-slate-600 max-w-xs">
                            {log.notes || '-'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <p className="text-[11px] text-slate-500">
            File Excel (.xlsx) berisi 2 sheet lengkap: <strong>Sheet 1 (Rekap Absensi)</strong> dan{' '}
            <strong>Sheet 2 (Log Masuk Pulang Harian)</strong> sesuai rentang tanggal dan cakupan karyawan yang dipilih.
          </p>
        </div>
      )}
    </section>
  );
};
