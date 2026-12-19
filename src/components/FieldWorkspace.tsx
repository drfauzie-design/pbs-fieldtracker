import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { downloadMonitoringExcel } from '../services/excelExport';
import {
  AlertTriangle,
  ArrowUpDown,
  Bell,
  Briefcase,
  Calendar,
  CalendarOff,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ClipboardList,
  Clock,
  CreditCard,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  History,
  Home,
  LayoutGrid,
  MapPin,
  MessageSquare,
  Navigation,
  Receipt,
  RefreshCw,
  ShieldCheck,
  ShoppingCart,
  SlidersHorizontal,
  Store,
  Target,
  Users,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { useGeolocation } from '../hooks/useGeolocation';
import { useOfflineQueue } from '../hooks/useOfflineQueue';
import {
  AbsenceReport,
  Announcement,
  DailyReportType,
  DateRangePreset,
  EmployeeCategory,
  EmployeeTasksResponse,
  getManagementCreatorBadgeLabel,
  getRoleDisplayLabel,
  getRoleRank,
  LeaderEmployeeTarget,
  LeaderTeamMember,
  LightboxPhoto,
  LivePin,
  MONITORING_SORT_OPTIONS,
  MonitoringSortBy,
  MyTodayResponse,
  NOO_REGISTRATION_STATUS_LABELS,
  Product,
  requiresAbsenceApproval,
  TargetsProgress,
  TimeSortOrder,
  User,
} from '../types';
import { apiFetch, getAuthToken } from '../utils/api';
import { shouldTreatAsOfflineError } from '../utils/apiError';
import {
  detectRollingDatePreset,
  formatDateID,
  formatDateTimeWIB,
  formatLineItemQtyText,
  formatOrderItemsQtySummary,
  formatRupiah,
  formatTargetScopeLabel,
  formatTimeWIB,
  formatWeightKg,
  formatWeightTons,
  getRollingDateRange,
  getTodayDateKeyJakarta,
} from '../utils/format';
import { sortLeaderTeamMembers } from '../utils/monitoringSort';
import { CompressedPhotoResult, countTodayUploadedPhotos } from '../utils/watermark';
import { AbsenceApprovalModal, AbsenceApprovalStatusBlock, resolveEffectiveApprovalStatus } from './AbsenceApprovalModal';
import { AbsencePanel } from './AbsencePanel';
import { AdminLiveMap } from './AdminLiveMap';
import { AnnouncementBoard } from './AnnouncementBoard';
import { AttendanceRecapPanel } from './AttendanceRecapPanel';
import { CameraCaptureModal } from './CameraCaptureModal';
import { CollectorReportPanel } from './CollectorReportPanel';
import { DailyReportPanels } from './DailyReportPanels';
import { EmployeeTasksPanel } from './EmployeeTasksPanel';
import { ClickableEmployeeName, ClickableStoreName } from './EntityDrilldownContext';
import { LeaderTargetsPanel } from './LeaderTargetsPanel';
import { NooOutletsPanel } from './NooOutletsPanel';
import { SalesRepPanel } from './SalesRepPanel';
import { SpgSmdChecklistDisplay } from './SpgSmdChecklistCard';
import { TargetEvaluationPanel } from './TargetEvaluationPanel';
import { WhatsAppReportPanel } from './WhatsAppReportPanel';
import { EventTeamWorkspacePanel } from './EventTeamWorkspacePanel';
import { LeaderSubordinateEvaluationPanel } from './LeaderSubordinateEvaluationPanel';
import { AssistedSurveyInputPanel } from './AssistedSurveyInputPanel';
import { LeaderSpgReportCard, LeaderSpgReportPanel } from './LeaderSpgReportPanel';

import { getSupabaseClient, isSupabaseConfigured } from '../services/supabaseClient';

interface FieldWorkspaceProps {
  user: User;
  onOpenPhoto: (photo: LightboxPhoto) => void;
  onAttendanceRecorded?: () => void;
}

type FieldTab = 'home' | 'report' | 'tasks' | 'noo' | 'absence' | 'team' | 'history';

function reportTypeLabel(rt: DailyReportType): string {
  if (rt === 'spg_stay') return 'SPG/SPB';
  if (rt === 'spg_mobile') return 'SMD / Lapangan';
  return 'Event';
}

function quickReportLabel(cat?: EmployeeCategory): string {
  if (cat === 'Sales Representatif') return 'Laporan Sales Rep →';
  if (cat === 'Kolektor') return 'Penagihan Kolektor →';
  if (cat === 'SPG/SPB') return 'Laporan SPG/SPB →';
  if (cat === 'SMD') return 'Laporan SMD →';
  if (cat === 'Event') return 'Laporan Event →';
  return 'Laporan Kerja →';
}

type HistorySectionKey =
  | 'visits'
  | 'sales'
  | 'salesRep'
  | 'daily'
  | 'collector'
  | 'absence'
  | 'leaderSpgReports';

function getJakartaDateKeyFromIso(iso?: string | null): string {
  if (!iso) return 'unknown';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'unknown';
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(d);
}

function formatHistoryDateHeading(dateKey: string): string {
  if (!dateKey || dateKey === 'unknown' || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    return 'Tanggal Tidak Diketahui';
  }
  const d = new Date(`${dateKey}T12:00:00+07:00`);
  if (Number.isNaN(d.getTime())) return formatDateID(dateKey);
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

export const FieldWorkspace: React.FC<FieldWorkspaceProps> = ({
  user,
  onOpenPhoto,
  onAttendanceRecorded,
}) => {
  const isLeader = getRoleRank(user.role) >= 2;
  const [activeTab, setActiveTab] = useState<FieldTab>('home');
  const [leaderPreviewCategory, setLeaderPreviewCategory] = useState<EmployeeCategory>(() => {
    if (getRoleRank(user.role) >= 3) return 'Sales Representatif';
    if (user.role === 'Leader SPG' || user.role === 'Leader/SPV') {
      return user.employeeCategory === 'Sales Representatif'
        ? 'Sales Representatif'
        : 'Leader SPG';
    }
    return user.employeeCategory || 'Leader/SPV';
  });

  const isPersonalTargetOnly =
    getRoleRank(user.role) < 2 &&
    (user.employeeCategory === 'SPG/SPB' ||
      user.employeeCategory === 'SMD' ||
      user.employeeCategory === 'Event');
  const [teamViewMode, setTeamViewMode] = useState<'overview' | 'event'>('overview');
  const [spgReportSubTab, setSpgReportSubTab] = useState<'daily' | 'survey'>('daily');
  const [teamTxFilter, setTeamTxFilter] = useState<'all' | 'sell_in' | 'sell_out'>('all');
  const [teamSortBy, setTeamSortBy] = useState<MonitoringSortBy>('latest');
  const [teamExportStart, setTeamExportStart] = useState(() => getTodayDateKeyJakarta());
  const [teamExportEnd, setTeamExportEnd] = useState(() => getTodayDateKeyJakarta());
  const [exportingTeamExcel, setExportingTeamExcel] = useState(false);
  const [showWaReportModal, setShowWaReportModal] = useState(false);
  const [collapsedHistory, setCollapsedHistory] = useState<Record<HistorySectionKey, boolean>>({
    visits: true,
    sales: true,
    salesRep: true,
    daily: true,
    collector: true,
    absence: true,
    leaderSpgReports: true,
  });
  const [expandedSalesDates, setExpandedSalesDates] = useState<Set<string>>(() => new Set());

  const toggleHistorySection = useCallback((key: HistorySectionKey) => {
    setCollapsedHistory((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const toggleSalesDateGroup = useCallback((dateKey: string) => {
    setExpandedSalesDates((prev) => {
      const next = new Set(prev);
      if (next.has(dateKey)) next.delete(dateKey);
      else next.add(dateKey);
      return next;
    });
  }, []);

  const visibleHistoryKeys = useMemo<HistorySectionKey[]>(
    () =>
      isLeader
        ? ['visits', 'sales', 'salesRep', 'daily', 'collector', 'absence', 'leaderSpgReports']
        : ['visits', 'sales', 'salesRep', 'daily', 'collector', 'absence'],
    [isLeader]
  );

  const allHistoryCollapsed = useMemo(
    () => visibleHistoryKeys.every((k) => collapsedHistory[k]),
    [visibleHistoryKeys, collapsedHistory]
  );

  const toggleAllHistorySections = useCallback(() => {
    setCollapsedHistory((prev) => {
      const next = !visibleHistoryKeys.every((k) => prev[k]);
      return {
        visits: next,
        sales: next,
        salesRep: next,
        daily: next,
        collector: next,
        absence: next,
        leaderSpgReports: next,
      };
    });
  }, [visibleHistoryKeys]);

  const [todayData, setTodayData] = useState<MyTodayResponse | null>(null);
  const [targetCardCollapsed, setTargetCardCollapsed] = useState<boolean>(() => {
    try {
      const stored = localStorage.getItem('pbs_target_card_collapsed');
      return stored === 'true';
    } catch {
      return false;
    }
  });
  const [historyStartDate, setHistoryStartDate] = useState<string>(() => getTodayDateKeyJakarta());
  const [historyEndDate, setHistoryEndDate] = useState<string>(() => getTodayDateKeyJakarta());
  const [historyAllTime, setHistoryAllTime] = useState<boolean>(false);
  const [historySortOrder, setHistorySortOrder] = useState<TimeSortOrder>('desc');
  const [historyMemberId, setHistoryMemberId] = useState<string>('all');
  const [historyData, setHistoryData] = useState<MyTodayResponse | null>(null);
  const [loadingHistory, setLoadingHistory] = useState<boolean>(false);
  const [historyRefreshKey, setHistoryRefreshKey] = useState<number>(0);

  useEffect(() => {
    setTodayData(null);
    setHistoryData(null);
    setHistoryMemberId('all');
    setExpandedSalesDates(new Set());
  }, [user.id]);

  useEffect(() => {
    setExpandedSalesDates(new Set());
  }, [historyStartDate, historyEndDate, historyAllTime, historySortOrder, historyMemberId]);

  const [products, setProducts] = useState<Product[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [teamMembers, setTeamMembers] = useState<LeaderTeamMember[]>([]);
  const [leaderLivePins, setLeaderLivePins] = useState<LivePin[]>([]);
  const [leaderTargets, setLeaderTargets] = useState<LeaderEmployeeTarget[]>([]);
  const [leaderGlobalTarget, setLeaderGlobalTarget] = useState<TargetsProgress['globalTarget'] | null>(null);
  const [leaderAreaMissing, setLeaderAreaMissing] = useState(false);
  const [showTeamFilterBar, setShowTeamFilterBar] = useState(false);
  const [targetEvalRefreshKey, setTargetEvalRefreshKey] = useState(0);
  const [taskBadgeCount, setTaskBadgeCount] = useState<number>(0);
  const [taskHasDueToday, setTaskHasDueToday] = useState<boolean>(false);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [absenceApprovalModal, setAbsenceApprovalModal] = useState<{
    report: AbsenceReport;
    initialDecision: 'approved' | 'rejected';
  } | null>(null);

  const pendingTeamAbsences = useMemo(() => {
    const list: Array<{ member: LeaderTeamMember; report: AbsenceReport }> = [];
    for (const m of teamMembers) {
      for (const ab of m.absenceReports || []) {
        if (
          requiresAbsenceApproval(ab.absenceType) &&
          resolveEffectiveApprovalStatus(ab) === 'pending' &&
          ab.canApprove !== false
        ) {
          list.push({ member: m, report: ab });
        }
      }
    }
    return list;
  }, [teamMembers]);

  // GPS + 30-second auto-ping
  const gps = useGeolocation(true, true);

  const loadWorkspaceData = useCallback(async () => {
    try {
      const [myRes, prodRes, annRes] = await Promise.all([
        apiFetch<MyTodayResponse>('/api/attendance/my-today'),
        apiFetch<{ products: Product[] }>('/api/products'),
        apiFetch<{ announcements: Announcement[] }>('/api/announcements'),
      ]);
      setTodayData(myRes);
      setHistoryRefreshKey((k) => k + 1);
      setProducts(prodRes.products);
      setAnnouncements(annRes.announcements);

      // Fetch employee notes & reminders count for badge
      apiFetch<EmployeeTasksResponse>('/api/employee-tasks')
        .then((tasksRes) => {
          if (tasksRes?.counts) {
            setTaskBadgeCount(
              tasksRes.counts.jatuhTempoHariIni > 0
                ? tasksRes.counts.jatuhTempoHariIni
                : tasksRes.counts.aktif
            );
            setTaskHasDueToday(tasksRes.counts.jatuhTempoHariIni > 0);
          }
        })
        .catch((err) => {
          console.error('[FieldWorkspace] Gagal memuat ringkasan Catatan & Pengingat:', {
            status: err?.status,
            code: err?.code,
            message: err?.message,
            details: err?.details,
            hint: err?.hint,
          });
        });

      if (isLeader) {
        const teamParams = new URLSearchParams();
        if (teamTxFilter !== 'all') teamParams.set('transactionType', teamTxFilter);
        if (teamSortBy) teamParams.set('sortBy', teamSortBy);
        const teamQs = teamParams.toString();
        const [teamRes, targetsRes] = await Promise.all([
          apiFetch<{
            team: LeaderTeamMember[];
            livePins?: LivePin[];
            leaderAreaMissing?: boolean;
            globalTarget?: TargetsProgress['globalTarget'];
          }>(`/api/leader/team-overview${teamQs ? `?${teamQs}` : ''}`),
          apiFetch<{
            targets: LeaderEmployeeTarget[];
            leaderAreaMissing?: boolean;
          }>('/api/leader/employee-targets'),
        ]);
        setTeamMembers(teamRes.team);
        setLeaderLivePins(teamRes.livePins || []);
        setLeaderAreaMissing(Boolean(teamRes.leaderAreaMissing));
        setLeaderGlobalTarget(teamRes.globalTarget ?? null);
        setLeaderTargets(targetsRes.targets || []);
        setTargetEvalRefreshKey((k) => k + 1);
      }
    } catch {
      // Offline mode keeps last loaded data
    } finally {
      setLoading(false);
    }
  }, [isLeader, teamTxFilter, teamSortBy]);

  const loadHistoryData = useCallback(async () => {
    const todayKey = getTodayDateKeyJakarta();
    const isDefaultToday =
      !historyAllTime &&
      historyStartDate === todayKey &&
      historyEndDate === todayKey &&
      (!isLeader || historyMemberId === 'self');

    setLoadingHistory(true);
    try {
      const params = new URLSearchParams();
      if (historyAllTime) {
        params.set('allTime', '1');
      } else {
        if (historyStartDate) params.set('startDate', historyStartDate);
        if (historyEndDate) params.set('endDate', historyEndDate);
      }
      if (isLeader) {
        params.set('scope', 'history');
        if (historyMemberId === 'self') {
          params.set('memberId', String(user.id));
        } else if (historyMemberId !== 'all' && /^\d+$/.test(historyMemberId)) {
          params.set('memberId', historyMemberId);
        }
      }
      const qs = params.toString();
      const res = await apiFetch<MyTodayResponse>(
        `/api/attendance/my-today${qs ? `?${qs}` : ''}`
      );
      setHistoryData(res);
    } catch {
      if (isDefaultToday && todayData) {
        setHistoryData(todayData);
      }
    } finally {
      setLoadingHistory(false);
    }
  }, [
    historyAllTime,
    historyStartDate,
    historyEndDate,
    isLeader,
    historyMemberId,
    user.id,
    todayData,
  ]);

  useEffect(() => {
    if (activeTab === 'history') {
      void loadHistoryData();
    }
  }, [
    activeTab,
    historyAllTime,
    historyStartDate,
    historyEndDate,
    historyRefreshKey,
    isLeader,
    historyMemberId,
  ]);

  const applyHistoryPreset = useCallback((preset: DateRangePreset) => {
    if (preset === 'custom') return;
    if (preset === 'all') {
      setHistoryAllTime(true);
      setHistoryStartDate('');
      setHistoryEndDate('');
      return;
    }
    const r = getRollingDateRange(preset);
    setHistoryAllTime(false);
    setHistoryStartDate(r.startDate);
    setHistoryEndDate(r.endDate);
  }, []);

  const historyActivePreset = useMemo(
    () =>
      detectRollingDatePreset(historyStartDate, historyEndDate, historyAllTime),
    [historyStartDate, historyEndDate, historyAllTime]
  );

  const historyIsMultiDay = useMemo(() => {
    if (historyAllTime) return true;
    return Boolean(historyStartDate && historyEndDate && historyStartDate !== historyEndDate);
  }, [historyAllTime, historyStartDate, historyEndDate]);

  const formatHistoryTs = useCallback(
    (iso?: string | null) =>
      historyIsMultiDay ? formatDateTimeWIB(iso) : formatTimeWIB(iso),
    [historyIsMultiDay]
  );

  const historyTeamOptions = useMemo(() => {
    if (!isLeader) return [];
    const fromApi = historyData?.historyScope?.teamMembers;
    const base =
      Array.isArray(fromApi) && fromApi.length > 0
        ? fromApi
        : teamMembers.map((m) => ({
            id: m.id,
            fullName: m.fullName,
            role: m.role,
            employeeCategory: m.employeeCategory,
          }));
    return base
      .filter((m) => Number(m.id) !== Number(user.id))
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
  }, [isLeader, historyData?.historyScope?.teamMembers, teamMembers, user.id]);

  const selectedHistoryMember = useMemo(() => {
    if (!isLeader || !/^\d+$/.test(historyMemberId)) return null;
    const targetId = Number(historyMemberId);
    return historyTeamOptions.find((m) => Number(m.id) === targetId) || null;
  }, [isLeader, historyMemberId, historyTeamOptions]);

  const sortedHistory = useMemo(() => {
    const src =
      historyData ??
      (!isLeader || historyMemberId === 'self' || historyMemberId === 'all' ? todayData : null);
    const normalizedCurrentName = String(user.fullName || '').trim().toLowerCase();
    const targetMemberNumeric =
      isLeader && /^\d+$/.test(historyMemberId) ? Number(historyMemberId) : null;

    const isAllowedHistoryItem = (item: { userId?: number | null; userName?: string | null }) => {
      if (!isLeader) {
        if (item.userId != null && Number(item.userId) !== Number(user.id)) return false;
        const ownerName = String(item.userName || '').trim().toLowerCase();
        if (ownerName && normalizedCurrentName && ownerName !== normalizedCurrentName) {
          return false;
        }
        return true;
      }
      if (historyMemberId === 'self') {
        if (item.userId != null && Number(item.userId) !== Number(user.id)) return false;
        return true;
      }
      if (targetMemberNumeric !== null && item.userId != null) {
        return Number(item.userId) === targetMemberNumeric;
      }
      return true;
    };

    const dir = historySortOrder === 'asc' ? 1 : -1;
    const byIso = (aIso?: string | null, bIso?: string | null) => {
      const aT = aIso ? new Date(aIso).getTime() : 0;
      const bT = bIso ? new Date(bIso).getTime() : 0;
      return (aT - bT) * dir;
    };
    return {
      visits: [...(src?.visits || [])]
        .filter(isAllowedHistoryItem)
        .sort((a, b) => byIso(a.capturedAt, b.capturedAt)),
      sales: [...(src?.sales || [])]
        .filter(isAllowedHistoryItem)
        .sort((a, b) => byIso(a.reportedAt, b.reportedAt)),
      salesRepReports: [...(src?.salesRepReports || [])]
        .filter(isAllowedHistoryItem)
        .sort((a, b) => byIso(a.reportedAt, b.reportedAt)),
      dailyReports: [...(src?.dailyReports || [])]
        .filter(isAllowedHistoryItem)
        .sort((a, b) => byIso(a.reportedAt, b.reportedAt)),
      collectionReports: [...(src?.collectionReports || [])]
        .filter(isAllowedHistoryItem)
        .sort((a, b) => byIso(a.visitedAt, b.visitedAt)),
      absenceReports: [...(src?.absenceReports || [])]
        .filter(isAllowedHistoryItem)
        .sort((a, b) => byIso(a.submittedAt, b.submittedAt)),
      leaderSpgReports: isLeader
        ? [...(src?.leaderSpgReports || [])]
            .filter(isAllowedHistoryItem)
            .sort((a, b) => byIso(a.reportedAt, b.reportedAt))
        : [],
    };
  }, [historyData, todayData, historySortOrder, isLeader, historyMemberId, user.id, user.fullName]);

  const groupedHistorySales = useMemo(() => {
    const groups = new Map<
      string,
      {
        dateKey: string;
        items: typeof sortedHistory.sales;
        uniqueSkus: Set<string>;
        totalPacks: number;
        totalAmount: number;
        sellInCount: number;
        sellOutCount: number;
      }
    >();

    for (const s of sortedHistory.sales) {
      const dateKey = getJakartaDateKeyFromIso(s.reportedAt);
      let group = groups.get(dateKey);
      if (!group) {
        group = {
          dateKey,
          items: [],
          uniqueSkus: new Set<string>(),
          totalPacks: 0,
          totalAmount: 0,
          sellInCount: 0,
          sellOutCount: 0,
        };
        groups.set(dateKey, group);
      }
      group.items.push(s);
      const skuKey = String(s.productSku || s.productId || s.productName || '')
        .trim()
        .toLowerCase();
      if (skuKey) group.uniqueSkus.add(skuKey);
      group.totalPacks += Number(s.quantity) || 0;
      group.totalAmount += Number(s.totalAmount) || 0;
      if ((s.transactionType || 'sell_in') === 'sell_in') group.sellInCount += 1;
      else group.sellOutCount += 1;
    }

    const dir = historySortOrder === 'asc' ? 1 : -1;
    return Array.from(groups.values())
      .map((g) => ({
        dateKey: g.dateKey,
        items: g.items,
        itemCount: g.items.length,
        skuCount: g.uniqueSkus.size,
        totalPacks: g.totalPacks,
        totalAmount: g.totalAmount,
        sellInCount: g.sellInCount,
        sellOutCount: g.sellOutCount,
      }))
      .sort((a, b) => {
        if (a.dateKey === 'unknown' && b.dateKey !== 'unknown') return 1;
        if (b.dateKey === 'unknown' && a.dateKey !== 'unknown') return -1;
        return a.dateKey.localeCompare(b.dateKey) * dir;
      });
  }, [sortedHistory.sales, historySortOrder]);

  const allSalesDatesExpanded = useMemo(
    () =>
      groupedHistorySales.length > 0 &&
      groupedHistorySales.every((g) => expandedSalesDates.has(g.dateKey)),
    [groupedHistorySales, expandedSalesDates]
  );

  const toggleAllSalesDates = useCallback(() => {
    setExpandedSalesDates((prev) => {
      const allOpen =
        groupedHistorySales.length > 0 &&
        groupedHistorySales.every((g) => prev.has(g.dateKey));
      if (allOpen) return new Set();
      return new Set(groupedHistorySales.map((g) => g.dateKey));
    });
  }, [groupedHistorySales]);

  const sortedTeamMembers = useMemo(
    () => sortLeaderTeamMembers(teamMembers, teamSortBy),
    [teamMembers, teamSortBy]
  );

  useEffect(() => {
    loadWorkspaceData();
  }, [loadWorkspaceData]);

  const handleDownloadTeamExcel = () => {
    if (leaderAreaMissing) return;
    setExportingTeamExcel(true);
    setFeedback(null);
    try {
      const empSummaries = teamMembers.map((m: any) => ({
        userName: m.fullName,
        employeeCategory: m.employeeCategory,
        areaName: m.areaName,
        subAreaName: m.subAreaName,
        sellInQty: m.salesSummary?.sellIn?.qty || 0,
        sellInGrams: (m.salesSummary?.sellIn?.weightKg || 0) * 1000,
        sellInAmount: m.salesSummary?.sellIn?.amount || 0,
        sellOutQty: m.salesSummary?.sellOut?.qty || 0,
        sellOutGrams: (m.salesSummary?.sellOut?.weightKg || 0) * 1000,
        sellOutAmount: m.salesSummary?.sellOut?.amount || 0,
      }));
      const filename = downloadMonitoringExcel({
        startDate: teamExportStart || getTodayDateKeyJakarta(),
        endDate: teamExportEnd || teamExportStart || getTodayDateKeyJakarta(),
        areaLabel: user.areaName ? `Tim Wilayah ${user.areaName}` : 'Cakupan Tim',
        txFilter: teamTxFilter,
        txRows: [],
        empSummaries,
        storeSummaryRows: [],
        filenamePrefix: 'Rekap_Penjualan_Tim',
      });
      setFeedback({ type: 'ok', text: `File Excel "${filename}" berhasil diunduh.` });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Gagal mengunduh file Excel.' });
    } finally {
      setExportingTeamExcel(false);
    }
  };

  useEffect(() => {
    if (!isLeader || activeTab !== 'team') return;
    let cancelled = false;
    const refreshLeaderPins = async () => {
      try {
        const res = await apiFetch<{ livePins: LivePin[]; leaderAreaMissing?: boolean }>(
          '/api/leader/live-pins'
        );
        if (!cancelled) {
          setLeaderLivePins(res.livePins || []);
          setLeaderAreaMissing(Boolean(res.leaderAreaMissing));
        }
      } catch {
        // Ignore transient offline errors during polling
      }
    };
    refreshLeaderPins();
    const timer = window.setInterval(refreshLeaderPins, 30000);

    let realtimeDebounce: number | null = null;
    let channel: ReturnType<ReturnType<typeof getSupabaseClient>['channel']> | null = null;
    const scheduleRefresh = () => {
      if (realtimeDebounce !== null) window.clearTimeout(realtimeDebounce);
      realtimeDebounce = window.setTimeout(() => {
        if (!cancelled) {
          void refreshLeaderPins();
          void loadWorkspaceData();
        }
      }, 350);
    };

    if (isSupabaseConfigured()) {
      try {
        const supabase = getSupabaseClient();
        channel = supabase
          .channel(`pbs-leader-team-${user.id}`)
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'attendance_visits' },
            scheduleRefresh
          )
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'daily_reports' },
            scheduleRefresh
          )
          .subscribe();
      } catch {
        // Ignore realtime init failure and rely on 30s polling
      }
    }

    const onLocalUpdate = () => scheduleRefresh();
    window.addEventListener('pbs:monitoring-updated', onLocalUpdate);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('pbs:monitoring-updated', onLocalUpdate);
      if (realtimeDebounce !== null) window.clearTimeout(realtimeDebounce);
      if (channel && isSupabaseConfigured()) {
        try {
          void getSupabaseClient().removeChannel(channel);
        } catch {
          // Ignore cleanup errors
        }
      }
    };
  }, [isLeader, activeTab, user.id, loadWorkspaceData]);

  const offline = useOfflineQueue(user.id, loadWorkspaceData);

  // Camera modal state strictly for Check-In / Check-Out (camera-only)
  const [cameraMode, setCameraMode] = useState<{
    open: boolean;
    purpose: 'check_in' | 'check_out';
    title: string;
    activityLabel: string;
    clientName?: string;
  }>({
    open: false,
    purpose: 'check_in',
    title: '',
    activityLabel: '',
  });
  const [checkInLocation, setCheckInLocation] = useState('');
  const [checkInLocationError, setCheckInLocationError] = useState('');
  const checkInLocationInputRef = useRef<HTMLInputElement | null>(null);
  const [submittingAttendance, setSubmittingAttendance] = useState(false);

  const latestCheckInVisit = useMemo(
    () => todayData?.visits.find((v) => v.recordType === 'check_in') || null,
    [todayData?.visits]
  );
  const hasCheckedInToday = Boolean(latestCheckInVisit);
  const hasCheckedOutToday = Boolean(
    todayData?.visits.some((v) => v.recordType === 'check_out')
  );

  const triggerCheckInOut = async (type: 'check_in' | 'check_out') => {
    setFeedback(null);
    const trimmedLocation = checkInLocation.trim();
    if (type === 'check_in' && !trimmedLocation) {
      const msg = 'Nama Tempat / Lokasi / Klien wajib diisi sebelum Check-In.';
      setCheckInLocationError(msg);
      setFeedback({ type: 'err', text: msg });
      checkInLocationInputRef.current?.focus();
      return;
    }
    setCheckInLocationError('');

    try {
      await gps.refreshPosition();
    } catch {
      if (!gps.position) {
        setFeedback({
          type: 'err',
          text: 'Koordinat GPS wajib tersedia sebelum Check-In / Check-Out. Aktifkan GPS HP Anda.',
        });
        return;
      }
    }
    setCameraMode({
      open: true,
      purpose: type,
      title: type === 'check_in' ? 'Foto Bukti Check-In' : 'Foto Bukti Check-Out',
      activityLabel:
        type === 'check_in' ? `Check-In · ${trimmedLocation}` : 'Absen Check-Out',
      clientName: type === 'check_in' ? trimmedLocation : 'Absen Pulang Lapangan',
    });
  };

  const handleCameraConfirm = async (
    dataUrl: string,
    capturedAtIso: string,
    meta?: CompressedPhotoResult
  ) => {
    const purpose = cameraMode.purpose;
    const capturedClientName =
      purpose === 'check_in'
        ? (cameraMode.clientName || checkInLocation).trim() || 'Absen Masuk Lapangan'
        : 'Absen Pulang Lapangan';
    setCameraMode((prev) => ({ ...prev, open: false }));

    const pos = gps.position;
    if (!pos) {
      setFeedback({ type: 'err', text: 'Koordinat GPS belum terkunci. Coba muat ulang GPS.' });
      return;
    }

    const payload = {
      recordType: purpose,
      clientName: capturedClientName,
      visitStatus: purpose === 'check_in' ? 'Check-In' : 'Check-Out',
      notes: '',
      lat: pos.lat,
      lng: pos.lng,
      accuracy: pos.accuracy,
      photoBase64: dataUrl,
      capturedAt: capturedAtIso,
    };

    const extraNote =
      meta?.tier === 'extra'
        ? ` (Kompresi ekstra aktif untuk foto ke-${meta.photoNumberToday} hari ini · ${meta.sizeKb} KB)`
        : '';

    setSubmittingAttendance(true);
    try {
      if (!offline.isOnline) {
        offline.enqueue({
          kind: 'attendance',
          payload,
          label:
            purpose === 'check_in'
              ? `Check-In · ${capturedClientName}`
              : 'Check-Out Lapangan',
        });
        if (purpose === 'check_in') {
          setCheckInLocation('');
          setCheckInLocationError('');
        }
        setFeedback({
          type: 'ok',
          text: `Sinyal terputus. Data dan foto disimpan di antrean offline dan akan terkirim otomatis.${extraNote}`,
        });
      } else {
        await apiFetch('/api/attendance/record', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        if (purpose === 'check_in') {
          setCheckInLocation('');
          setCheckInLocationError('');
        }
        setFeedback({
          type: 'ok',
          text:
            (purpose === 'check_in'
              ? `Check-In di "${capturedClientName}" berhasil dicatat dengan foto GPS berstempel!`
              : 'Check-Out berhasil dicatat dengan foto GPS berstempel!') + extraNote,
        });
        await loadWorkspaceData();
        onAttendanceRecorded?.();
        window.dispatchEvent(
          new CustomEvent('pbs:monitoring-updated', {
            detail: { source: 'field-workspace', recordType: purpose },
          })
        );
      }
    } catch (err: any) {
      if (shouldTreatAsOfflineError(err)) {
        offline.enqueue({
          kind: 'attendance',
          payload,
          label:
            purpose === 'check_in'
              ? `Check-In · ${capturedClientName}`
              : 'Check-Out Lapangan',
        });
        if (purpose === 'check_in') {
          setCheckInLocation('');
          setCheckInLocationError('');
        }
        setFeedback({
          type: 'ok',
          text: 'Koneksi bermasalah. Disimpan sementara ke antrean offline.',
        });
      } else {
        console.error('[FieldWorkspace] Gagal mengirim data absen:', {
          status: err?.status,
          code: err?.code,
          message: err?.message,
          details: err?.details,
        });
        const prefix = err?.status ? `Gagal (${err.status}): ` : '';
        setFeedback({
          type: 'err',
          text: `${prefix}${err?.message || 'Gagal mengirim data absen.'}`,
        });
      }
    } finally {
      setSubmittingAttendance(false);
    }
  };

  const canShowNooTab =
    isLeader ||
    user.employeeCategory === 'Sales Representatif' ||
    (todayData?.salesRepReports || []).some((r) => r.subType === 'noo');

  const taskIconNode = (
    <div className="relative inline-flex items-center justify-center">
      <Bell className="h-5 w-5" />
      {taskBadgeCount > 0 && (
        <span
          className={`absolute -top-1 -right-2 flex h-3.5 min-w-[14px] items-center justify-center rounded-full px-0.5 text-[8.5px] font-black text-white shadow-xs ${
            taskHasDueToday ? 'bg-red-600 animate-pulse' : 'bg-amber-600'
          }`}
          title={taskHasDueToday ? `${taskBadgeCount} jatuh tempo hari ini` : `${taskBadgeCount} aktif`}
        >
          {taskBadgeCount > 99 ? '99+' : taskBadgeCount}
        </span>
      )}
    </div>
  );

  const navItems: Array<{
    id: FieldTab;
    label: string;
    mobileLabel?: string;
    icon: React.ReactNode;
  }> = isLeader
    ? [
        { id: 'home', label: 'Absen & GPS', mobileLabel: 'Absen', icon: <Home className="h-5 w-5" /> },
        { id: 'team', label: 'Tim Downline', mobileLabel: 'Tim', icon: <Users className="h-5 w-5" /> },
        { id: 'report', label: 'Laporan Kerja', mobileLabel: 'Laporan', icon: <ClipboardList className="h-5 w-5" /> },
        { id: 'tasks', label: 'Catatan & Pengingat', mobileLabel: 'Catatan', icon: taskIconNode },
        { id: 'noo', label: 'Outlet NOO', mobileLabel: 'NOO', icon: <Store className="h-5 w-5" /> },
        { id: 'absence', label: 'Tidak Masuk', mobileLabel: 'Tidak Masuk', icon: <CalendarOff className="h-5 w-5" /> },
        { id: 'history', label: 'Riwayat', mobileLabel: 'Riwayat', icon: <History className="h-5 w-5" /> },
      ]
    : [
        { id: 'home', label: 'Beranda', icon: <Home className="h-5 w-5" /> },
        { id: 'report', label: 'Laporan Kerja', mobileLabel: 'Laporan', icon: <ClipboardList className="h-5 w-5" /> },
        { id: 'tasks', label: 'Catatan & Pengingat', mobileLabel: 'Catatan', icon: taskIconNode },
        ...(canShowNooTab
          ? [{ id: 'noo' as FieldTab, label: 'Outlet NOO', mobileLabel: 'NOO', icon: <Store className="h-5 w-5" /> }]
          : []),
        { id: 'absence', label: 'Tidak Masuk', mobileLabel: 'Tidak Masuk', icon: <CalendarOff className="h-5 w-5" /> },
        { id: 'history', label: 'Riwayat', icon: <History className="h-5 w-5" /> },
      ];

  const effectiveReportCategory: EmployeeCategory = isLeader
    ? leaderPreviewCategory
    : user.employeeCategory || 'Sales Representatif';

  return (
    <div className="mx-auto w-full max-w-6xl min-w-0 overflow-x-clip px-3 pt-4 pb-24 sm:px-6 lg:pb-10">
      {/* Desktop Top Segmented Nav */}
      <div className="hidden lg:flex items-center justify-between gap-4 mb-5 border-b border-slate-200 dark:border-slate-800 pb-3 transition-colors duration-150">
        <div className="flex items-center gap-1 rounded-xl bg-slate-100 dark:bg-slate-900/90 dark:border dark:border-slate-800 p-1">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-bold transition whitespace-nowrap ${
                activeTab === item.id
                  ? 'bg-slate-900 text-white shadow-xs dark:bg-orange-600 dark:text-white'
                  : 'text-slate-700 hover:text-slate-950 dark:text-slate-300 dark:hover:text-white dark:hover:bg-slate-800/60'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowWaReportModal(true)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-emerald-700 transition"
          >
            <MessageSquare className="h-3.5 w-3.5" />
            <span>Laporan WA</span>
          </button>
          <button
            type="button"
            onClick={loadWorkspaceData}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Segarkan Data</span>
          </button>
        </div>
      </div>

      {/* Offline / Queue Banner */}
      {(!offline.isOnline || offline.queue.length > 0) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400 bg-amber-50 px-4 py-3 text-amber-950">
          <div className="flex items-center gap-2.5 text-sm font-semibold">
            <WifiOff className="h-5 w-5 shrink-0 text-amber-700" />
            <span>
              {!offline.isOnline
                ? 'Mode Offline Aktif — Laporan akan disimpan sementara hingga sinyal kembali.'
                : `${offline.queue.length} laporan menunggu sinkronisasi ke server.`}
            </span>
          </div>
          {offline.isOnline && offline.queue.length > 0 && (
            <button
              type="button"
              onClick={offline.flushQueue}
              disabled={offline.syncing}
              className="min-h-[40px] rounded-lg bg-orange-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-orange-700"
            >
              {offline.syncing ? 'Mengirim...' : 'Kirim Sekarang'}
            </button>
          )}
        </div>
      )}

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`mb-4 flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm font-bold ${
            feedback.type === 'ok'
              ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
              : 'border-red-300 bg-red-50 text-red-900'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs underline underline-offset-2 shrink-0"
          >
            Tutup
          </button>
        </div>
      )}

      {/* TAB: HOME / ABSEN & GPS */}
      {activeTab === 'home' && (
        <div className="space-y-5">
          <AnnouncementBoard announcements={announcements} loading={loading} />

          {/* Target Belum Tercapai & Pengingat Closing Akhir Bulan */}
          {(() => {
            const closing = todayData?.targets.closingStatus;
            const gTarget = isPersonalTargetOnly ? null : todayData?.targets.globalTarget;
            const sTargets = todayData?.targets.specificTargets || [];
            const unachievedSpecific = sTargets.filter(
              (st) =>
                (st.targetAmount > 0 || st.targetQty > 0 || (st.targetTons ?? 0) > 0) &&
                !st.isAchieved
            );
            const globalHasTarget = Boolean(
              gTarget &&
                (gTarget.targetAmount > 0 ||
                  gTarget.targetQty > 0 ||
                  (gTarget.targetTons ?? 0) > 0)
            );
            const globalNotAchieved = Boolean(globalHasTarget && gTarget && !gTarget.isAchieved);
            const showAlertBanner = Boolean(
              closing?.isClosingWindow || unachievedSpecific.length > 0 || globalNotAchieved
            );

            if (!showAlertBanner) return null;

            const isUrgentClosing = Boolean(
              closing?.isClosingWindow && (unachievedSpecific.length > 0 || globalNotAchieved)
            );

            return (
              <section
                className={`rounded-2xl border p-4 sm:p-5 shadow-xs space-y-3 ${
                  isUrgentClosing
                    ? 'border-red-300 bg-red-50/75'
                    : closing?.isClosingWindow || unachievedSpecific.length > 0
                    ? 'border-amber-400 bg-amber-50/80'
                    : 'border-slate-200 bg-white'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle
                      className={`mt-0.5 h-5 w-5 shrink-0 ${
                        isUrgentClosing ? 'text-red-600' : 'text-amber-700'
                      }`}
                    />
                    <div>
                      <h2 className="text-sm sm:text-base font-extrabold text-slate-950">
                        {isUrgentClosing
                          ? `Peringatan Target Belum Tercapai — Menjelang Closing Akhir Bulan (${
                              closing!.daysRemaining === 0
                                ? 'Hari Terakhir!'
                                : `Sisa ${closing!.daysRemaining} Hari`
                            })`
                          : closing?.isClosingWindow
                          ? `Pengingat Closing Akhir Bulan (${closing.monthLabel}) — ${
                              closing.daysRemaining === 0
                                ? 'Hari Terakhir Closing'
                                : `Sisa ${closing.daysRemaining} Hari`
                            }`
                          : 'Pemberitahuan Target Periode Berjalan Belum Tercapai'}
                      </h2>
                      <p className="mt-0.5 text-xs text-slate-700">
                        {closing?.isClosingWindow
                          ? `Batas akhir bulan ${formatDateID(
                              closing.monthEndDateKey
                            )}. Segera kejar kekurangan penjualan sebelum tutup buku.`
                          : 'Berikut rincian selisih target yang masih perlu dicapai pada periode aktif Anda.'}
                      </p>
                    </div>
                  </div>

                  {closing && (
                    <span className="font-mono text-xs font-extrabold text-slate-800 tabular-nums shrink-0">
                      Closing: {formatDateID(closing.monthEndDateKey)} (H-{closing.daysRemaining})
                    </span>
                  )}
                </div>

                {unachievedSpecific.length > 0 && (
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {unachievedSpecific.map((st) => {
                      const pct = st.effectivePct ?? st.pctAmount ?? st.pctQty ?? st.pctTonnage ?? 0;
                      const shortfallParts: string[] = [];
                      if ((st.shortfallAmount ?? 0) > 0) {
                        shortfallParts.push(formatRupiah(st.shortfallAmount ?? 0));
                      }
                      if ((st.shortfallQty ?? 0) > 0) {
                        shortfallParts.push(`${st.shortfallQty} ${st.productUnit || 'unit'}`);
                      }
                      if ((st.shortfallTons ?? 0) > 0) {
                        shortfallParts.push(
                          `${formatWeightTons(st.shortfallTons ?? 0)} (${formatWeightKg(
                            (st.shortfallTons ?? 0) * 1000
                          )})`
                        );
                      }
                      return (
                        <div
                          key={`warn-${st.id}`}
                          className="rounded-xl border border-red-200 bg-white p-3 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-extrabold text-slate-950">
                              Target {st.period} · {formatTargetScopeLabel(st)}
                            </span>
                            <span className="font-mono font-extrabold text-red-700 tabular-nums">
                              {pct}%
                            </span>
                          </div>
                          <div className="font-mono text-[11px] text-slate-700 tabular-nums space-y-0.5">
                            {st.targetAmount > 0 && (
                              <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                                <span>Realisasi:</span>
                                <span className="font-bold whitespace-nowrap break-keep">{formatRupiah(st.actualAmount)}</span>
                                <span>/ Target</span>
                                <span className="whitespace-nowrap break-keep">{formatRupiah(st.targetAmount)}</span>
                              </div>
                            )}
                            {st.targetQty > 0 && (
                              <div className="whitespace-nowrap">
                                Qty: {st.actualQty} / {st.targetQty} {st.productUnit || 'unit'}
                              </div>
                            )}
                            {(st.targetTons ?? 0) > 0 && (
                              <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                                <span>Tonase:</span>
                                <span className="whitespace-nowrap break-keep">{formatWeightTons(st.actualTons ?? 0)}</span>
                                <span>/</span>
                                <span className="whitespace-nowrap break-keep">{formatWeightTons(st.targetTons ?? 0)}</span>
                              </div>
                            )}
                          </div>
                          {shortfallParts.length > 0 && (
                            <div className="font-mono text-[11px] font-extrabold text-red-700 tabular-nums">
                              Kurang: {shortfallParts.join(' · ')}
                              {closing?.isClosingWindow ? ' · Perlu Percepatan' : ''}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {globalNotAchieved && gTarget && (
                  <div className="rounded-xl border border-amber-300 bg-white px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-extrabold text-slate-950">
                        Target Global ({gTarget.period}) · Tercapai {gTarget.effectivePct ?? gTarget.pct}%
                      </div>
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-mono text-[11px] text-slate-700 tabular-nums">
                        {gTarget.targetAmount > 0 && (
                          <span className="whitespace-nowrap break-keep">
                            Tim: {formatRupiah(gTarget.teamActualAmount)} /{' '}
                            {formatRupiah(gTarget.targetAmount)}
                            {(gTarget.shortfallAmount ?? 0) > 0
                              ? ` (Kurang ${formatRupiah(gTarget.shortfallAmount ?? 0)})`
                              : ''}
                          </span>
                        )}
                        {(gTarget.targetTons ?? 0) > 0 && (
                          <span className="whitespace-nowrap break-keep">
                            Tonase: {formatWeightTons(gTarget.teamActualTons ?? 0)} /{' '}
                            {formatWeightTons(gTarget.targetTons ?? 0)}
                            {(gTarget.shortfallTons ?? 0) > 0
                              ? ` (Kurang ${formatWeightTons(gTarget.shortfallTons ?? 0)})`
                              : ''}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="font-mono text-[11px] font-bold text-slate-800 tabular-nums whitespace-nowrap break-keep">
                      Kontribusi Saya: {formatRupiah(gTarget.myActualAmount)} (
                      {formatWeightTons(gTarget.myActualTons ?? 0)})
                    </div>
                  </div>
                )}
              </section>
            );
          })()}

          <div className="grid gap-5 lg:grid-cols-12">
            {/* Left Column: GPS + Check-In / Check-Out + Quick Access */}
            <div className="space-y-5 lg:col-span-7">
              {/* Real-Time GPS Status Card */}
              <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-extrabold text-slate-950">
                        Status GPS Real-Time
                      </h2>
                      <span className="rounded-md border border-amber-400 bg-amber-50 px-2 py-0.5 text-[11px] font-extrabold text-slate-900">
                        {user.employeeCategory}
                      </span>
                      <span className="rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-extrabold text-blue-900">
                        {user.areaName ? `Area ${user.areaName}` : 'Belum Ada Area'}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-600">
                      Pembaruan koordinat otomatis setiap 30 detik selama halaman terbuka
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => gps.refreshPosition().catch(() => {})}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-900 hover:bg-slate-200"
                  >
                    <Navigation className="h-3.5 w-3.5 text-orange-600" />
                    <span>Perbarui GPS</span>
                  </button>
                </div>

                <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                  <div className="flex items-center gap-2 text-sm font-bold">
                    {gps.status === 'active' ? (
                      <>
                        <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
                        <span className="text-emerald-800">GPS Aktif</span>
                      </>
                    ) : gps.status === 'locating' ? (
                      <>
                        <RefreshCw className="h-5 w-5 animate-spin text-orange-600 shrink-0" />
                        <span className="text-orange-800">Mengambil Koordinat GPS...</span>
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="h-5 w-5 text-red-600 shrink-0" />
                        <span className="text-red-800">
                          {gps.status === 'denied' ? 'Izin GPS Ditolak' : 'Kendala Sinyal GPS'}
                        </span>
                      </>
                    )}
                    {gps.position?.accuracy !== null && gps.position?.accuracy !== undefined && (
                      <span className="ml-auto font-mono text-xs font-bold text-slate-700 tabular-nums">
                        Akurasi ±{gps.position.accuracy} m
                      </span>
                    )}
                  </div>

                  {gps.errorMessage && (
                    <p className="mt-2 text-xs font-medium text-red-700">{gps.errorMessage}</p>
                  )}

                  {gps.position && (
                    <div className="mt-2.5 grid grid-cols-2 gap-2 border-t border-slate-200 pt-2.5 text-xs font-mono tabular-nums text-slate-800">
                      <div>
                        <span className="text-slate-500">Lat:</span>{' '}
                        <span className="font-bold">{gps.position.lat.toFixed(6)}</span>
                      </div>
                      <div>
                        <span className="text-slate-500">Lng:</span>{' '}
                        <span className="font-bold">{gps.position.lng.toFixed(6)}</span>
                      </div>
                    </div>
                  )}

                  {gps.lastPingAt && (
                    <p className="mt-2 text-[11px] font-medium text-slate-600">
                      Sinkronisasi peta terakhir: {formatTimeWIB(gps.lastPingAt)}
                    </p>
                  )}
                </div>
              </section>

              {/* Primary Check-In / Check-Out Action Panel */}
              <section className="rounded-2xl border border-amber-400 bg-white p-4 sm:p-5 shadow-xs">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-extrabold text-slate-950">
                    Kehadiran Lapangan Hari Ini
                  </h2>
                  <span className="text-xs font-bold text-slate-600">
                    Kamera Langsung + GPS
                  </span>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 p-3">
                    <div className="text-slate-600 dark:text-slate-400 font-medium">Status Check-In</div>
                    <div className="mt-1 text-sm font-extrabold text-slate-950 dark:text-white font-mono tabular-nums">
                      {hasCheckedInToday
                        ? formatTimeWIB(latestCheckInVisit?.capturedAt)
                        : 'Belum Absen'}
                    </div>
                    {hasCheckedInToday && (
                      <div className="mt-1 flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 truncate">
                        <MapPin className="h-3 w-3 shrink-0" />
                        <span className="truncate">
                          {latestCheckInVisit?.clientName?.trim() || 'Absen Masuk Lapangan'}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 p-3">
                    <div className="text-slate-600 dark:text-slate-400 font-medium">Status Check-Out</div>
                    <div className="mt-1 text-sm font-extrabold text-slate-950 dark:text-white font-mono tabular-nums">
                      {hasCheckedOutToday
                        ? formatTimeWIB(
                            todayData?.visits.find((v) => v.recordType === 'check_out')?.capturedAt
                          )
                        : 'Belum Pulang'}
                    </div>
                  </div>
                </div>

                {/* Required Place / Location / Client Input for Check-In */}
                <div className="mt-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/50 p-3">
                  <label
                    htmlFor="checkin-location-input"
                    className="block text-xs font-extrabold text-slate-900 dark:text-slate-100"
                  >
                    Nama Tempat / Lokasi / Klien <span className="text-red-600">*</span>
                  </label>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    Wajib diisi sebelum menekan tombol Check-In (Absen Masuk).
                  </p>
                  <div className="relative mt-2">
                    <MapPin className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-orange-600" />
                    <input
                      ref={checkInLocationInputRef}
                      id="checkin-location-input"
                      type="text"
                      required
                      maxLength={120}
                      value={checkInLocation}
                      onChange={(e) => {
                        setCheckInLocation(e.target.value);
                        if (checkInLocationError && e.target.value.trim()) {
                          setCheckInLocationError('');
                        }
                      }}
                      placeholder="Contoh: Toko Sumber Rezeki, Pasar Baru, atau Kantor Cabang"
                      className={`min-h-[44px] w-full rounded-xl border bg-white dark:bg-slate-900 pl-9 pr-3 py-2 text-xs sm:text-sm font-medium text-slate-950 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
                        checkInLocationError
                          ? 'border-red-500 focus:border-red-500 focus:ring-red-200 dark:focus:ring-red-900/40'
                          : 'border-slate-300 dark:border-slate-600 focus:border-orange-500 focus:ring-orange-200 dark:focus:ring-orange-900/40'
                      }`}
                    />
                  </div>
                  {checkInLocationError && (
                    <p className="mt-1.5 text-[11px] font-bold text-red-600 dark:text-red-400">
                      {checkInLocationError}
                    </p>
                  )}
                </div>

                <div className="mt-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    disabled={submittingAttendance}
                    onClick={() => triggerCheckInOut('check_in')}
                    className="flex min-h-[54px] items-center justify-center gap-2 rounded-xl bg-orange-600 px-4 py-3 text-sm font-extrabold text-white shadow-md hover:bg-orange-700 active:scale-[0.99] disabled:opacity-60 transition"
                  >
                    <Camera className="h-5 w-5" />
                    <span>{hasCheckedInToday ? 'Check-In Ulang' : 'Check-In Sekarang'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={submittingAttendance}
                    onClick={() => triggerCheckInOut('check_out')}
                    className="flex min-h-[54px] items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-3 text-sm font-extrabold text-white shadow-md hover:bg-slate-800 active:scale-[0.99] disabled:opacity-60 transition"
                  >
                    <Clock className="h-5 w-5 text-amber-400" />
                    <span>{hasCheckedOutToday ? 'Check-Out Ulang' : 'Check-Out Sekarang'}</span>
                  </button>
                </div>

                {/* Active Absence Notice if submitted today */}
                {todayData?.absenceReports && todayData.absenceReports.length > 0 && (
                  <div className="mt-3 rounded-xl border border-amber-500/70 bg-amber-50 dark:bg-amber-950/35 px-3.5 py-2.5 text-xs font-bold text-amber-950 dark:text-amber-100 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span>
                        Status Tidak Masuk Hari Ini:{' '}
                        <strong className="text-orange-700 dark:text-amber-300">
                          {todayData.absenceReports[0].absenceType}
                        </strong>{' '}
                        ({todayData.absenceReports[0].reason})
                      </span>
                      <button
                        type="button"
                        onClick={() => setActiveTab('absence')}
                        className="text-xs font-extrabold underline shrink-0 cursor-pointer"
                      >
                        Lihat
                      </button>
                    </div>
                    <AbsenceApprovalStatusBlock report={todayData.absenceReports[0]} compact />
                  </div>
                )}

                {/* Quick Jump Buttons */}
                <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5 border-t border-slate-100 pt-3">
                  <button
                    type="button"
                    onClick={() => setActiveTab('report')}
                    className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-amber-500 bg-amber-50 px-3 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-100 transition"
                  >
                    <ClipboardList className="h-4 w-4 text-orange-600" />
                    <span>{quickReportLabel(user.employeeCategory)}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('absence')}
                    className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-extrabold text-slate-900 hover:border-orange-500 hover:bg-orange-50 transition"
                  >
                    <CalendarOff className="h-4 w-4 text-orange-600" />
                    <span>Tidak Masuk (Libur/Sakit/Izin) →</span>
                  </button>
                </div>
              </section>

              {isLeader && (
                <section className="rounded-2xl border border-slate-300 bg-slate-900 p-4 text-white shadow-xs">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-bold text-amber-400">Ringkasan Leader / SPV</div>
                      <div className="mt-0.5 text-sm font-extrabold">
                        {teamMembers.length} Karyawan Downline Terdaftar
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('team')}
                      className="min-h-[40px] rounded-xl bg-orange-600 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-orange-700"
                    >
                      Pantau Tim Downline →
                    </button>
                  </div>
                </section>
              )}
            </div>

            {/* Right Column: Target Penjualan Saya & Ringkasan */}
            <div className="space-y-5 lg:col-span-5">
              <section className="rounded-2xl border border-amber-400 bg-white p-4 sm:p-5 shadow-xs dark:bg-slate-900 dark:border-amber-500/60 transition-colors duration-150">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Target className="h-5 w-5 text-amber-600 shrink-0" />
                    <h2 className="text-base font-extrabold text-slate-950 dark:text-white truncate">
                      Target &amp; Pencapaian Saya
                    </h2>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {/* Collapsed summary pill if collapsed */}
                    {targetCardCollapsed && !loading && todayData && (
                      <span className="inline-flex items-center gap-1.5 rounded-lg bg-amber-50 border border-amber-300 dark:bg-amber-950/40 dark:border-amber-600 px-2.5 py-1 font-mono text-xs font-extrabold text-amber-800 dark:text-amber-300">
                        <span>
                          {isPersonalTargetOnly
                            ? `${todayData.targets.specificTargets.length} Target`
                            : `${todayData.targets.globalTarget?.pct ?? 0}% Global`}
                        </span>
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const next = !targetCardCollapsed;
                        setTargetCardCollapsed(next);
                        try {
                          localStorage.setItem('pbs_target_card_collapsed', String(next));
                        } catch {
                          // ignore storage error
                        }
                      }}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 transition"
                      aria-label={targetCardCollapsed ? 'Tampilkan rincian target' : 'Sembunyikan rincian target'}
                    >
                      <span>{targetCardCollapsed ? 'Tampilkan' : 'Sembunyikan'}</span>
                      {targetCardCollapsed ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronUp className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                {loading && !todayData ? (
                  <p className="mt-4 text-sm text-slate-500">Memuat target...</p>
                ) : targetCardCollapsed ? null : (
                  <div className="mt-4 space-y-4">
                    {/* Global Target Card (disembunyikan untuk SPG/SPB, SMD, & Event) */}
                    {!isPersonalTargetOnly && todayData?.targets.globalTarget && (
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-3">
                        <div>
                          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                            <span className="text-xs font-bold text-slate-800">
                              Target Global ({todayData.targets.globalTarget.period})
                            </span>
                            <span className="font-mono text-xs font-extrabold text-orange-700 tabular-nums whitespace-nowrap shrink-0">
                              {todayData.targets.globalTarget.pct}%
                            </span>
                          </div>
                          <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
                            <div
                              className="h-full rounded-full bg-orange-600 transition-all"
                              style={{
                                width: `${Math.min(100, todayData.targets.globalTarget.pct)}%`,
                              }}
                            />
                          </div>
                          <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2 text-xs text-slate-700 font-mono tabular-nums">
                            <span className="whitespace-nowrap break-keep">
                              Tim: {formatRupiah(todayData.targets.globalTarget.teamActualAmount)} /{' '}
                              {formatRupiah(todayData.targets.globalTarget.targetAmount)}
                            </span>
                            <span className="whitespace-nowrap break-keep">
                              Saya:{' '}
                              <strong className="text-slate-950">
                                {formatRupiah(todayData.targets.globalTarget.myActualAmount)}
                              </strong>
                            </span>
                          </div>
                          {(todayData.targets.globalTarget.shortfallAmount ?? 0) > 0 && (
                            <div className="mt-1 font-mono text-[11px] font-bold text-red-700 tabular-nums whitespace-nowrap break-keep">
                              Kurang Global:{' '}
                              {formatRupiah(todayData.targets.globalTarget.shortfallAmount ?? 0)}
                            </div>
                          )}
                        </div>

                        {/* Tonase Tercapai & Target Tonase Global */}
                        <div className="border-t border-slate-200 pt-2.5 space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                            <span className="text-[11px] font-bold text-slate-700">
                              {(todayData.targets.globalTarget.targetTons ?? 0) > 0
                                ? `Target Tonase (${todayData.targets.globalTarget.period})`
                                : `Tonase Tercapai (${todayData.targets.globalTarget.period})`}
                            </span>
                            {(todayData.targets.globalTarget.targetTons ?? 0) > 0 && (
                              <span className="font-mono text-xs font-extrabold text-emerald-700 tabular-nums whitespace-nowrap shrink-0">
                                {todayData.targets.globalTarget.pctTonnage ?? 0}%
                              </span>
                            )}
                          </div>
                          {(todayData.targets.globalTarget.targetTons ?? 0) > 0 && (
                            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                              <div
                                className="h-full rounded-full bg-emerald-600 transition-all"
                                style={{
                                  width: `${Math.min(100, todayData.targets.globalTarget.pctTonnage ?? 0)}%`,
                                }}
                              />
                            </div>
                          )}
                          <div className="flex flex-wrap items-baseline justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-700">
                            <span className="whitespace-nowrap break-keep">
                              Tim:{' '}
                              <strong className="text-slate-950">
                                {formatWeightTons(todayData.targets.globalTarget.teamActualTons ?? 0)}
                              </strong>{' '}
                              ({formatWeightKg(todayData.targets.globalTarget.teamActualKg ?? 0)})
                              {(todayData.targets.globalTarget.targetTons ?? 0) > 0
                                ? ` / ${formatWeightTons(todayData.targets.globalTarget.targetTons ?? 0)}`
                                : ''}
                            </span>
                            <span className="whitespace-nowrap break-keep">
                              Saya:{' '}
                              <strong className="text-emerald-800">
                                {formatWeightTons(todayData.targets.globalTarget.myActualTons ?? 0)}
                              </strong>{' '}
                              ({formatWeightKg(todayData.targets.globalTarget.myActualKg ?? 0)})
                            </span>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Specific Personal Targets */}
                    {todayData?.targets.specificTargets.length ? (
                      todayData.targets.specificTargets.map((st) => {
                        const pct = st.effectivePct ?? st.pctAmount ?? st.pctQty ?? st.pctTonnage ?? 0;
                        const targetProds = st.targetProducts || [];
                        const isClosingUrgent = Boolean(
                          !st.isAchieved && todayData?.targets.closingStatus?.isClosingWindow
                        );
                        return (
                          <div
                            key={st.id}
                            className={`rounded-xl border p-3.5 ${
                              st.isAchieved
                                ? 'border-emerald-300 bg-emerald-50/40'
                                : isClosingUrgent
                                ? 'border-red-300 bg-red-50/40'
                                : 'border-amber-300 bg-amber-50/40'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-slate-950">
                                Target Spesifik ({st.period}) · {formatTargetScopeLabel(st)}
                              </span>
                              <span
                                className={`font-mono text-xs font-extrabold tabular-nums ${
                                  st.isAchieved
                                    ? 'text-emerald-700'
                                    : isClosingUrgent
                                    ? 'text-red-700'
                                    : 'text-amber-800'
                                }`}
                              >
                                {pct}%
                              </span>
                            </div>
                            {targetProds.length > 1 && (
                              <div className="mt-1.5 flex flex-wrap gap-1">
                                {targetProds.map((tp) => (
                                  <span
                                    key={tp.id}
                                    className="rounded border border-amber-300 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-800"
                                  >
                                    {tp.name}
                                  </span>
                                ))}
                              </div>
                            )}
                            <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-amber-200/70">
                              <div
                                className={`h-full rounded-full transition-all ${
                                  st.isAchieved
                                    ? 'bg-emerald-600'
                                    : isClosingUrgent
                                    ? 'bg-red-600'
                                    : 'bg-amber-600'
                                }`}
                                style={{ width: `${Math.min(100, pct)}%` }}
                              />
                            </div>
                            <div className="mt-2 space-y-1 text-xs font-mono tabular-nums text-slate-800">
                              {st.targetAmount > 0 && (
                                <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                                  <span>Omzet:</span>
                                  <span className="font-bold whitespace-nowrap break-keep">{formatRupiah(st.actualAmount)}</span>
                                  <span>/</span>
                                  <span className="whitespace-nowrap break-keep">{formatRupiah(st.targetAmount)}</span>
                                  {(st.shortfallAmount ?? 0) > 0 && (
                                    <span className="font-bold text-red-700 whitespace-nowrap break-keep">
                                      (Kurang {formatRupiah(st.shortfallAmount ?? 0)})
                                    </span>
                                  )}
                                </div>
                              )}
                              {st.targetQty > 0 && (
                                <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                                  <span className="whitespace-nowrap">
                                    Quantity: {st.actualQty} / {st.targetQty} {st.productUnit || 'unit'}
                                  </span>
                                  {(st.shortfallQty ?? 0) > 0 && (
                                    <span className="font-bold text-red-700 whitespace-nowrap">
                                      (Kurang {st.shortfallQty} {st.productUnit || 'unit'})
                                    </span>
                                  )}
                                </div>
                              )}
                              <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                                <span>Tonase:</span>
                                <strong className="text-emerald-800 whitespace-nowrap break-keep">
                                  {formatWeightTons(st.actualTons ?? 0)} ({formatWeightKg(st.actualKg ?? 0)})
                                </strong>
                                {(st.targetTons ?? 0) > 0 && (
                                  <>
                                    <span>/</span>
                                    <span className="whitespace-nowrap break-keep">
                                      {formatWeightTons(st.targetTons ?? 0)} ({st.pctTonnage ?? 0}%)
                                    </span>
                                    {(st.shortfallTons ?? 0) > 0 && (
                                      <span className="font-bold text-red-700 whitespace-nowrap break-keep">
                                        (Kurang {formatWeightTons(st.shortfallTons ?? 0)})
                                      </span>
                                    )}
                                  </>
                                )}
                              </div>
                              <div
                                className={`pt-0.5 font-sans text-[11px] font-extrabold ${
                                  st.isAchieved
                                    ? 'text-emerald-700'
                                    : isClosingUrgent
                                    ? 'text-red-700'
                                    : 'text-amber-800'
                                }`}
                              >
                                {st.isAchieved
                                  ? 'Status: Mencapai Target'
                                  : isClosingUrgent
                                  ? 'Status: Menjelang Closing / Perlu Percepatan'
                                  : 'Status: Belum Mencapai Target'}
                              </div>
                            </div>
                          </div>
                        );
                      })
                    ) : (
                      <p className="text-xs text-slate-600">
                        Belum ada target spesifik pribadi yang ditetapkan.
                      </p>
                    )}

                    {/* Today's Sales Quick Box */}
                    <div className="space-y-3 border-t border-slate-200 pt-3">
                      <div className="grid grid-cols-1 min-[380px]:grid-cols-2 gap-3">
                        <div className="min-[380px]:col-span-2 min-w-0 overflow-hidden rounded-xl border border-orange-200/80 bg-orange-50/50 px-3.5 py-2.5">
                          <div className="text-[11px] font-medium text-slate-600">
                            Omzet Hari Ini
                          </div>
                          <div className="mt-0.5 font-mono text-lg sm:text-xl font-bold text-orange-700 tabular-nums leading-tight break-keep whitespace-nowrap">
                            {formatRupiah(todayData?.salesSummary.totalAmount ?? 0)}
                          </div>
                        </div>
                        <div className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5">
                          <div className="text-[11px] font-medium text-slate-600">Qty Terjual</div>
                          <div className="mt-0.5 font-mono text-base sm:text-lg font-bold text-slate-950 tabular-nums whitespace-nowrap">
                            {todayData?.salesSummary.totalQty ?? 0} pack
                          </div>
                        </div>
                        <div className="min-w-0 overflow-hidden rounded-xl border border-emerald-200 bg-emerald-50/50 px-3 py-2.5">
                          <div className="text-[11px] font-medium text-slate-600">
                            Tonase Hari Ini
                          </div>
                          <div className="mt-0.5 font-mono text-base sm:text-lg font-bold text-emerald-700 tabular-nums whitespace-nowrap">
                            {formatWeightTons(todayData?.salesSummary.totalWeightTons ?? 0)}
                          </div>
                          <div className="font-mono text-[11px] text-slate-600 tabular-nums whitespace-nowrap">
                            {formatWeightKg(todayData?.salesSummary.totalWeightKg ?? 0)}
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2.5">
                        <div className="sell-in-dark-card min-w-0 overflow-hidden rounded-xl border border-[#3b82f6] bg-[#0c192e] px-3.5 py-3 shadow-sm space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                            <span className="sell-in-title text-xs font-extrabold text-[#93c5fd]">Total Sell In</span>
                            <span className="sell-in-badge rounded px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 border border-[#60a5fa]/60 bg-[#1d4ed8]/35 text-[#dbeafe]">
                              SELL IN
                            </span>
                          </div>
                          <div className="sell-in-amount font-mono text-lg sm:text-xl font-bold text-[#ffffff] tabular-nums leading-tight break-keep whitespace-nowrap">
                            {formatRupiah(todayData?.salesSummary.sellIn?.amount ?? 0)}
                          </div>
                          <div className="sell-in-chip inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg border border-[#3b82f6]/40 bg-[#16294a] px-2.5 py-1 font-mono text-[11px] font-bold text-[#bfdbfe] tabular-nums">
                            <span className="whitespace-nowrap">{todayData?.salesSummary.sellIn?.qty ?? 0} pack</span>
                            <span aria-hidden="true" className="sell-in-dot text-[#60a5fa]">·</span>
                            <span className="whitespace-nowrap">
                              {formatWeightTons(todayData?.salesSummary.sellIn?.weightTons ?? 0)} (
                              {formatWeightKg(todayData?.salesSummary.sellIn?.weightKg ?? 0)})
                            </span>
                          </div>
                        </div>
                        <div className="sell-out-dark-card min-w-0 overflow-hidden rounded-xl border border-[#10b981] bg-[#07261e] px-3.5 py-3 shadow-sm space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                            <span className="sell-out-title text-xs font-extrabold text-[#6ee7b7]">Total Sell Out</span>
                            <span className="sell-out-badge rounded px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 border border-[#34d399]/60 bg-[#047857]/40 text-[#d1fae5]">
                              SELL OUT
                            </span>
                          </div>
                          <div className="sell-out-amount font-mono text-lg sm:text-xl font-bold text-[#ffffff] tabular-nums leading-tight break-keep whitespace-nowrap">
                            {formatRupiah(todayData?.salesSummary.sellOut?.amount ?? 0)}
                          </div>
                          <div className="sell-out-chip inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg border border-[#34d399]/40 bg-[#0c3b2e] px-2.5 py-1 font-mono text-[11px] font-bold text-[#a7f3d0] tabular-nums">
                            <span className="whitespace-nowrap">{todayData?.salesSummary.sellOut?.qty ?? 0} pack</span>
                            <span aria-hidden="true" className="sell-out-dot text-[#34d399]">·</span>
                            <span className="whitespace-nowrap">
                              {formatWeightTons(todayData?.salesSummary.sellOut?.weightTons ?? 0)} (
                              {formatWeightKg(todayData?.salesSummary.sellOut?.weightKg ?? 0)})
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>

                    {(user.employeeCategory === 'Sales Representatif' ||
                      (todayData?.salesRepReports?.length ?? 0) > 0) && (
                      <div className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-3 border-t border-slate-200 pt-3">
                        <div className="min-w-0 overflow-hidden">
                          <div className="text-xs font-medium text-slate-600">
                            PO Sales Rep Hari Ini
                          </div>
                          <div className="mt-0.5 font-mono text-lg sm:text-xl font-bold text-orange-700 tabular-nums leading-tight break-keep whitespace-nowrap">
                            {formatRupiah(
                              (todayData?.salesRepReports || [])
                                .filter((r) => r.subType === 'po')
                                .reduce((s, r) => s + r.poTotalAmount, 0)
                            )}
                          </div>
                        </div>
                        <div className="min-w-0 overflow-hidden">
                          <div className="text-xs font-medium text-slate-600">
                            Outlet Baru (NOO)
                          </div>
                          <div className="mt-0.5 font-mono text-lg sm:text-xl font-bold text-slate-950 tabular-nums whitespace-nowrap">
                            {
                              (todayData?.salesRepReports || []).filter((r) => r.subType === 'noo')
                                .length
                            }{' '}
                            outlet
                          </div>
                        </div>
                      </div>
                    )}

                    {(user.employeeCategory === 'Kolektor' ||
                      (todayData?.collectionSummary?.count ?? 0) > 0) && (
                      <div className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-3 border-t border-slate-200 pt-3">
                        <div className="min-w-0 overflow-hidden">
                          <div className="text-xs font-medium text-slate-600">Penagihan Hari Ini</div>
                          <div className="mt-0.5 font-mono text-lg sm:text-xl font-bold text-slate-950 tabular-nums whitespace-nowrap">
                            {todayData?.collectionSummary?.count ?? 0} faktur
                          </div>
                        </div>
                        <div className="min-w-0 overflow-hidden">
                          <div className="text-xs font-medium text-slate-600">Total Tertagih</div>
                          <div className="mt-0.5 font-mono text-lg sm:text-xl font-bold text-emerald-700 tabular-nums leading-tight break-keep whitespace-nowrap">
                            {formatRupiah(todayData?.collectionSummary?.totalCollected ?? 0)}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </section>
            </div>
          </div>
        </div>
      )}

      {/* TAB: AUTO-ADAPTED REPORT FORM BY EMPLOYEE CATEGORY */}
      {activeTab === 'report' && (
        <div className="w-full max-w-full min-w-0 overflow-x-hidden space-y-4">
          {isLeader && (
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-extrabold text-slate-950 dark:text-white">
                  Mode Formulir {getRoleDisplayLabel(user.role)}
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  Pilih form laporan sesuai tugas, pembuatan PO / Penawaran, atau pendampingan tim hari ini.
                </p>
              </div>
              <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1">
                {(
                  [
                    { value: 'Leader SPG' as EmployeeCategory, label: 'Leader SPG' },
                    { value: 'SPG/SPB' as EmployeeCategory, label: 'SPG/SPB' },
                    { value: 'Sales Representatif' as EmployeeCategory, label: 'PO / Penawaran' },
                  ]
                ).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setLeaderPreviewCategory(opt.value)}
                    className={`rounded-lg px-3.5 py-1.5 text-xs transition-all whitespace-nowrap ${
                      leaderPreviewCategory === opt.value
                        ? 'bg-white text-slate-900 shadow-sm font-semibold'
                        : 'text-slate-600 hover:text-slate-900 font-medium'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {effectiveReportCategory === 'Sales Representatif' && (
            <SalesRepPanel
              user={user}
              products={products}
              todayData={todayData}
              gpsPosition={gps.position}
              refreshPosition={gps.refreshPosition}
              isOnline={offline.isOnline}
              enqueueOffline={offline.enqueue}
              onSubmitted={loadWorkspaceData}
              onFeedback={setFeedback}
              onOpenPhoto={onOpenPhoto}
            />
          )}

          {effectiveReportCategory === 'Kolektor' && (
            <CollectorReportPanel
              user={user}
              todayData={todayData}
              gpsPosition={gps.position}
              refreshPosition={gps.refreshPosition}
              isOnline={offline.isOnline}
              enqueueOffline={offline.enqueue}
              onSubmitted={loadWorkspaceData}
              onFeedback={setFeedback}
              onOpenPhoto={onOpenPhoto}
            />
          )}

          {(effectiveReportCategory === 'SPG/SPB' || effectiveReportCategory === 'SMD') && (() => {
            const latestDailyStore =
              todayData?.dailyReports?.[0]?.clientName ||
              todayData?.visits?.[0]?.clientName ||
              '';
            return (
              <div className="space-y-4">
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-2.5 shadow-xs flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSpgReportSubTab('daily')}
                      className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-extrabold transition ${
                        spgReportSubTab === 'daily'
                          ? 'bg-orange-600 text-white shadow-xs'
                          : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      <ClipboardList className="h-3.5 w-3.5" />
                      <span>
                        {effectiveReportCategory === 'SPG/SPB'
                          ? 'Laporan Harian SPG & Ceklis'
                          : 'Laporan Harian SMD & Ceklis'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSpgReportSubTab('survey')}
                      className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-extrabold transition ${
                        spgReportSubTab === 'survey'
                          ? 'bg-blue-900 text-white shadow-xs'
                          : 'bg-blue-50 dark:bg-blue-950/50 text-blue-900 dark:text-blue-200 border border-blue-200 dark:border-blue-800 hover:bg-blue-100'
                      }`}
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      <span>Kuesioner Frozen Food (Mewakili Responden)</span>
                    </button>
                  </div>
                  <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 px-1">
                    {spgReportSubTab === 'survey'
                      ? 'Terhubung ke Rekap Kuesioner Terpadu'
                      : `Kategori: ${effectiveReportCategory}`}
                  </span>
                </div>

                {spgReportSubTab === 'daily' ? (
                  <DailyReportPanels
                    user={user}
                    products={products}
                    todayData={todayData}
                    gpsPosition={gps.position}
                    refreshPosition={gps.refreshPosition}
                    isOnline={offline.isOnline}
                    enqueueOffline={offline.enqueue}
                    onSubmitted={loadWorkspaceData}
                    onFeedback={setFeedback}
                    onOpenPhoto={onOpenPhoto}
                    forcedMode={effectiveReportCategory === 'SPG/SPB' ? 'spg_stay' : 'spg_mobile'}
                    hideModeSelector={true}
                  />
                ) : (
                  <AssistedSurveyInputPanel
                    currentUser={user}
                    mode="spg"
                    defaultLocationContext={latestDailyStore}
                    isOnline={offline.isOnline}
                    enqueueOffline={(action) => offline.enqueue(action)}
                    onFeedback={setFeedback}
                    showMyRecentList={true}
                  />
                )}
              </div>
            );
          })()}

          {effectiveReportCategory === 'Event' && (
            <EventTeamWorkspacePanel
              currentUser={user}
              isOnline={offline.isOnline}
              enqueueOffline={(action) => offline.enqueue(action)}
              onFeedback={setFeedback}
              onOpenPhoto={(ph) =>
                onOpenPhoto({
                  url: ph.url || ph.src || '',
                  title: ph.title || 'Foto Event',
                  subtitle: ph.subtitle,
                })
              }
              todayPhotoCount={countTodayUploadedPhotos(todayData)}
            />
          )}

          {effectiveReportCategory === 'Leader SPG' && (
            <LeaderSpgReportPanel
              user={user}
              gpsPosition={gps.position}
              refreshPosition={gps.refreshPosition}
              isOnline={offline.isOnline}
              enqueueOffline={offline.enqueue}
              onSubmitted={loadWorkspaceData}
              onFeedback={setFeedback}
              onOpenPhoto={onOpenPhoto}
              existingPhotoCountToday={countTodayUploadedPhotos(todayData)}
            />
          )}

          {effectiveReportCategory === 'Leader/SPV' && (
            <DailyReportPanels
              user={user}
              products={products}
              todayData={todayData}
              gpsPosition={gps.position}
              refreshPosition={gps.refreshPosition}
              isOnline={offline.isOnline}
              enqueueOffline={offline.enqueue}
              onSubmitted={loadWorkspaceData}
              onFeedback={setFeedback}
              onOpenPhoto={onOpenPhoto}
              forcedMode="spg_mobile"
              hideModeSelector={false}
            />
          )}
        </div>
      )}

      {/* TAB: TIDAK MASUK KERJA (LIBUR / SAKIT / IZIN / CUTI) */}
      {activeTab === 'absence' && (
        <AbsencePanel
          user={user}
          todayData={todayData}
          gpsPosition={gps.position}
          refreshPosition={gps.refreshPosition}
          isOnline={offline.isOnline}
          enqueueOffline={offline.enqueue}
          onSubmitted={loadWorkspaceData}
          onFeedback={setFeedback}
          onOpenPhoto={onOpenPhoto}
        />
      )}

      {/* TAB: LEADER / SPV DOWNLINE TEAM */}
      {activeTab === 'team' && isLeader && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-extrabold text-slate-950">
                  Pemantauan Tim Downline Hari Ini
                </h2>
                <span className="rounded-md border border-blue-300 bg-blue-50 px-2 py-0.5 text-xs font-extrabold text-blue-900">
                  {user.areaName ? `Area ${user.areaName}` : 'Belum Ditugaskan Area'}
                </span>
              </div>
              <p className="mt-0.5 text-xs sm:text-sm text-slate-600">
                Pantau kehadiran, lokasi GPS, laporan harian (SPG Stay/Mobile/Event), penagihan kolektor, penjualan, dan target anggota tim wilayah Anda.
              </p>
            </div>
            <button
              type="button"
              onClick={loadWorkspaceData}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-900 hover:bg-slate-100"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Muat Ulang Tim</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-1.5 shadow-xs">
            <button
              type="button"
              onClick={() => setTeamViewMode('overview')}
              className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-extrabold transition ${
                teamViewMode === 'overview'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Users className="h-4 w-4 shrink-0" />
              <span>Monitoring &amp; Evaluasi Tim</span>
            </button>
            <button
              type="button"
              onClick={() => setTeamViewMode('event')}
              className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-extrabold transition ${
                teamViewMode === 'event'
                  ? 'bg-orange-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <span>🎪</span>
              <span>Laporan &amp; Kuesioner Tim Event</span>
            </button>
          </div>

          {leaderAreaMissing && (
            <div className="rounded-2xl border-2 border-amber-500 bg-amber-50 p-5 text-center space-y-2">
              <div className="text-sm sm:text-base font-extrabold text-amber-950">
                ⚠️ Akun {user.role} Belum Ditugaskan ke Master Area
              </div>
              <p className="text-xs sm:text-sm text-amber-900 max-w-xl mx-auto">
                Sesuai aturan keamanan wilayah kerja, {user.role} hanya dapat memantau aktivitas downline di area kerja masing-masing. Silakan hubungi Super Admin untuk menetapkan Master Area pada akun Anda.
              </p>
            </div>
          )}

          {!leaderAreaMissing && teamViewMode === 'event' && (
            <EventTeamWorkspacePanel
              currentUser={user}
              isOnline={offline.isOnline}
              enqueueOffline={(action) => offline.enqueue(action)}
              onFeedback={setFeedback}
              onOpenPhoto={(ph) =>
                onOpenPhoto({
                  url: ph.url || ph.src || '',
                  title: ph.title || 'Foto Event',
                  subtitle: ph.subtitle,
                })
              }
              todayPhotoCount={countTodayUploadedPhotos(todayData)}
            />
          )}

          {teamViewMode === 'overview' && (
          <>
          {/* Panel Persetujuan Sakit / Izin Tim Downline */}
          {!leaderAreaMissing && pendingTeamAbsences.length > 0 && (
            <section className="overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0f172a] px-4 py-2.5 text-white border-b border-slate-800">
                <div className="flex items-center gap-2 text-xs sm:text-sm font-extrabold">
                  <Clock className="h-4 w-4 text-amber-400 shrink-0" />
                  <span>
                    Persetujuan Sakit &amp; Izin Tim ({pendingTeamAbsences.length} menunggu)
                  </span>
                </div>
                <span className="text-[11px] text-amber-300 font-semibold">
                  Perlu tindakan persetujuan atasan
                </span>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {pendingTeamAbsences.map(({ member, report }) => (
                  <div
                    key={`pending-abs-${report.id}`}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-extrabold text-slate-950 dark:text-white">
                          {member.fullName}
                        </span>
                        <span className="rounded bg-[#0f172a] px-2 py-0.5 text-[10px] font-extrabold text-amber-400">
                          {report.absenceType}
                        </span>
                        <span className="font-mono text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                          {formatDateID(report.startDate)}
                          {report.endDate !== report.startDate ? ` s.d. ${formatDateID(report.endDate)}` : ''}
                        </span>
                      </div>
                      <div className="text-slate-700 dark:text-slate-300">{report.reason}</div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setAbsenceApprovalModal({
                            report: { ...report, userName: member.fullName, employeeCategory: member.employeeCategory },
                            initialDecision: 'approved',
                          })
                        }
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3 py-1 text-[11px] font-extrabold text-white transition cursor-pointer"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Setujui</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setAbsenceApprovalModal({
                            report: { ...report, userName: member.fullName, employeeCategory: member.employeeCategory },
                            initialDecision: 'rejected',
                          })
                        }
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-red-600 hover:bg-red-700 px-3 py-1 text-[11px] font-extrabold text-white transition cursor-pointer"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>Tolak</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Panel Evaluasi Bawahan oleh Leader */}
          {!leaderAreaMissing && (
            <LeaderSubordinateEvaluationPanel
              currentUser={user}
              isOnline={offline.isOnline}
              enqueueOffline={offline.enqueue}
              collapsible
              defaultCollapsed
              onFeedback={setFeedback}
            />
          )}

          {/* Filter Sell In / Sell Out, Sortir Per Karyawan & Export Excel Tim */}
          {!leaderAreaMissing && (
            <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3.5 sm:p-4 shadow-xs">
              <div
                className={`flex flex-wrap items-center justify-between gap-2 ${
                  showTeamFilterBar
                    ? 'mb-3 border-b border-slate-100 dark:border-slate-800 pb-2.5'
                    : ''
                }`}
              >
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <div className="flex items-center gap-2 text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white">
                    <SlidersHorizontal className="h-3.5 w-3.5 text-orange-600 dark:text-amber-400 shrink-0" />
                    <span>Filter &amp; Ekspor Data Monitoring Tim</span>
                  </div>
                  {!showTeamFilterBar && (
                    <span className="inline-flex items-center rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-0.5 font-mono text-[10px] sm:text-[11px] font-bold text-slate-600 dark:text-slate-300 tabular-nums">
                      {formatDateID(teamExportStart)}
                      {teamExportStart !== teamExportEnd ? ` – ${formatDateID(teamExportEnd)}` : ''}
                    </span>
                  )}
                  {(teamTxFilter !== 'all' || teamSortBy !== 'latest') && (
                    <span className="inline-flex items-center rounded-md border border-orange-300 dark:border-orange-800 bg-orange-50 dark:bg-orange-950/50 px-2 py-0.5 text-[10px] sm:text-[11px] font-extrabold text-orange-700 dark:text-orange-300 whitespace-nowrap">
                      {(teamTxFilter !== 'all' ? 1 : 0) + (teamSortBy !== 'latest' ? 1 : 0)} filter aktif
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setShowTeamFilterBar((prev) => !prev)}
                  aria-expanded={showTeamFilterBar}
                  className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                    showTeamFilterBar
                      ? 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-orange-400 hover:text-orange-700 dark:hover:text-amber-300'
                      : 'border-orange-500 bg-orange-600 text-white hover:bg-orange-700 shadow-2xs'
                  }`}
                >
                  {showTeamFilterBar ? (
                    <>
                      <EyeOff className="h-3.5 w-3.5 shrink-0" />
                      <span>Sembunyikan Filter</span>
                      <ChevronUp className="h-3.5 w-3.5 shrink-0" />
                    </>
                  ) : (
                    <>
                      <Eye className="h-3.5 w-3.5 shrink-0" />
                      <span>Tampilkan Filter &amp; Ekspor</span>
                      <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                    </>
                  )}
                </button>
              </div>

              {showTeamFilterBar && (
              <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-extrabold text-slate-700 dark:text-slate-300">Filter Transaksi:</span>
                  <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-900 p-1">
                    {[
                      { id: 'all', label: 'Semua' },
                      { id: 'sell_in', label: 'Sell In' },
                      { id: 'sell_out', label: 'Sell Out' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setTeamTxFilter(opt.id as 'all' | 'sell_in' | 'sell_out')}
                        className={`rounded-lg px-3 py-1.5 text-xs font-extrabold transition whitespace-nowrap shrink-0 ${
                          teamTxFilter === opt.id
                            ? opt.id === 'sell_in'
                              ? 'bg-blue-700 text-white shadow-xs'
                              : opt.id === 'sell_out'
                              ? 'bg-emerald-700 text-white shadow-xs'
                              : 'bg-slate-900 text-white shadow-xs'
                            : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label
                    htmlFor="team-sort-select"
                    className="inline-flex items-center gap-1 text-xs font-extrabold text-slate-700 dark:text-slate-300 whitespace-nowrap"
                  >
                    <ArrowUpDown className="h-3.5 w-3.5 text-orange-600 shrink-0" />
                    <span>Urutkan:</span>
                  </label>
                  <select
                    id="team-sort-select"
                    value={teamSortBy}
                    onChange={(e) => setTeamSortBy(e.target.value as MonitoringSortBy)}
                    className="min-h-[38px] rounded-xl border border-orange-300 dark:border-orange-800 bg-orange-50/40 dark:bg-slate-900 px-2.5 text-xs font-bold text-slate-950 dark:text-white focus:border-orange-600 focus:outline-none"
                  >
                    {MONITORING_SORT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  value={teamExportStart}
                  onChange={(e) => setTeamExportStart(e.target.value)}
                  aria-label="Tanggal mulai ekspor Excel tim"
                  className="min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-semibold text-slate-900 dark:text-white"
                />
                <span className="text-xs text-slate-500">s.d.</span>
                <input
                  type="date"
                  value={teamExportEnd}
                  onChange={(e) => setTeamExportEnd(e.target.value)}
                  aria-label="Tanggal akhir ekspor Excel tim"
                  className="min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-semibold text-slate-900 dark:text-white"
                />
                <button
                  type="button"
                  disabled={exportingTeamExcel}
                  onClick={handleDownloadTeamExcel}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-800 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-emerald-900 disabled:opacity-60 whitespace-nowrap shrink-0 transition"
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  <span>{exportingTeamExcel ? 'Menyiapkan...' : 'Unduh Excel (.xlsx)'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowWaReportModal(true)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0 transition"
                >
                  <MessageSquare className="h-4 w-4" />
                  <span>Buat Laporan WA</span>
                </button>
              </div>
              </div>
              )}
            </section>
          )}

          <div className="grid grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
            <div className="min-w-0 overflow-hidden rounded-xl border border-amber-400 bg-white p-3.5 shadow-xs">
              <div className="text-[11px] sm:text-xs font-bold text-slate-600">Total Downline</div>
              <div className="mt-1 font-mono text-xl sm:text-2xl font-extrabold text-slate-950 tabular-nums">
                {teamMembers.length}
              </div>
            </div>
            <div className="min-w-0 overflow-hidden rounded-xl border border-amber-400 bg-white p-3.5 shadow-xs">
              <div className="text-[11px] sm:text-xs font-bold text-slate-600">Check-In Hari Ini</div>
              <div className="mt-1 font-mono text-xl sm:text-2xl font-extrabold text-emerald-700 tabular-nums">
                {teamMembers.filter((m) => Boolean(m.checkInTime)).length}
              </div>
            </div>
            <div className="min-[420px]:col-span-2 lg:col-span-1 min-w-0 overflow-hidden rounded-xl border border-amber-400 bg-slate-900 p-3.5 text-white shadow-xs">
              <div className="text-[11px] sm:text-xs font-bold text-amber-400">Omzet Tim Hari Ini</div>
              <div className="mt-1 font-mono text-lg sm:text-xl font-bold tabular-nums leading-tight break-keep whitespace-nowrap">
                {formatRupiah(
                  teamMembers.reduce((sum, m) => sum + (m.salesSummary?.totalAmount || 0), 0)
                )}
              </div>
            </div>
            <div className="min-w-0 overflow-hidden rounded-xl border border-emerald-400 bg-emerald-50/70 p-3.5 shadow-xs">
              <div className="text-[11px] sm:text-xs font-bold text-emerald-900">Tonase Tim Hari Ini</div>
              <div className="mt-1 font-mono text-lg sm:text-xl font-bold text-emerald-800 tabular-nums leading-tight break-keep whitespace-nowrap">
                {formatWeightTons(
                  teamMembers.reduce((sum, m) => sum + (m.salesSummary?.totalWeightTons || 0), 0)
                )}
              </div>
              <div className="font-mono text-[11px] text-emerald-700 tabular-nums whitespace-nowrap">
                {formatWeightKg(
                  teamMembers.reduce((sum, m) => sum + (m.salesSummary?.totalWeightKg || 0), 0)
                )}
              </div>
            </div>
            <div className="min-[420px]:col-span-2 lg:col-span-2 xl:col-span-1 min-w-0 overflow-hidden rounded-xl border border-amber-400 bg-white p-3.5 shadow-xs">
              <div className="text-[11px] sm:text-xs font-bold text-slate-600">Tertagih Kolektor</div>
              <div className="mt-1 font-mono text-lg sm:text-xl font-bold text-emerald-700 tabular-nums leading-tight break-keep whitespace-nowrap">
                {formatRupiah(
                  teamMembers.reduce((sum, m) => sum + (m.collectionSummary?.totalCollected || 0), 0)
                )}
              </div>
            </div>
          </div>

          {/* Separated Sell In & Sell Out Team Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {(() => {
              const sellInAmt = teamMembers.reduce(
                (s, m) => s + (m.salesSummary?.sellIn?.amount || 0),
                0
              );
              const sellInQty = teamMembers.reduce(
                (s, m) => s + (m.salesSummary?.sellIn?.qty || 0),
                0
              );
              const sellInKg = teamMembers.reduce(
                (s, m) => s + (m.salesSummary?.sellIn?.weightKg || 0),
                0
              );
              const sellInTons = teamMembers.reduce(
                (s, m) => s + (m.salesSummary?.sellIn?.weightTons || 0),
                0
              );
              const sellOutAmt = teamMembers.reduce(
                (s, m) => s + (m.salesSummary?.sellOut?.amount || 0),
                0
              );
              const sellOutQty = teamMembers.reduce(
                (s, m) => s + (m.salesSummary?.sellOut?.qty || 0),
                0
              );
              const sellOutKg = teamMembers.reduce(
                (s, m) => s + (m.salesSummary?.sellOut?.weightKg || 0),
                0
              );
              const sellOutTons = teamMembers.reduce(
                (s, m) => s + (m.salesSummary?.sellOut?.weightTons || 0),
                0
              );
              return (
                <>
                  <div className="sell-in-dark-card min-w-0 overflow-hidden rounded-xl border border-[#3b82f6] bg-[#0c192e] p-4 shadow-sm space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                      <span className="sell-in-title text-xs font-extrabold text-[#93c5fd]">
                        Total Sell In Tim
                      </span>
                      <span className="sell-in-badge rounded px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 border border-[#60a5fa]/60 bg-[#1d4ed8]/35 text-[#dbeafe]">
                        SELL IN
                      </span>
                    </div>
                    <div className="sell-in-amount font-mono text-lg sm:text-xl font-bold text-[#ffffff] tabular-nums leading-tight break-keep whitespace-nowrap">
                      {formatRupiah(sellInAmt)}
                    </div>
                    <div className="sell-in-chip inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg border border-[#3b82f6]/40 bg-[#16294a] px-2.5 py-1 font-mono text-[11px] font-bold text-[#bfdbfe] tabular-nums">
                      <span className="whitespace-nowrap">{sellInQty} pack</span>
                      <span aria-hidden="true" className="sell-in-dot text-[#60a5fa]">·</span>
                      <span className="whitespace-nowrap">
                        {formatWeightTons(sellInTons)} ({formatWeightKg(sellInKg)})
                      </span>
                    </div>
                  </div>
                  <div className="sell-out-dark-card min-w-0 overflow-hidden rounded-xl border border-[#10b981] bg-[#07261e] p-4 shadow-sm space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                      <span className="sell-out-title text-xs font-extrabold text-[#6ee7b7]">
                        Total Sell Out Tim
                      </span>
                      <span className="sell-out-badge rounded px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 border border-[#34d399]/60 bg-[#047857]/40 text-[#d1fae5]">
                        SELL OUT
                      </span>
                    </div>
                    <div className="sell-out-amount font-mono text-lg sm:text-xl font-bold text-[#ffffff] tabular-nums leading-tight break-keep whitespace-nowrap">
                      {formatRupiah(sellOutAmt)}
                    </div>
                    <div className="sell-out-chip inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg border border-[#34d399]/40 bg-[#0c3b2e] px-2.5 py-1 font-mono text-[11px] font-bold text-[#a7f3d0] tabular-nums">
                      <span className="whitespace-nowrap">{sellOutQty} pack</span>
                      <span aria-hidden="true" className="sell-out-dot text-[#34d399]">·</span>
                      <span className="whitespace-nowrap">
                        {formatWeightTons(sellOutTons)} ({formatWeightKg(sellOutKg)})
                      </span>
                    </div>
                  </div>
                </>
              );
            })()}
          </div>

          {leaderGlobalTarget && (
            <div className="rounded-2xl border border-amber-400 bg-white p-4 shadow-xs space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                <span className="text-xs sm:text-sm font-extrabold text-slate-950">
                  Target &amp; Pencapaian Area ({leaderGlobalTarget.period})
                </span>
                <span className="font-mono text-xs font-bold text-slate-700 tabular-nums whitespace-nowrap break-keep">
                  Omzet Area: {formatRupiah(leaderGlobalTarget.teamActualAmount)} /{' '}
                  {formatRupiah(leaderGlobalTarget.targetAmount)} ({leaderGlobalTarget.pct}%)
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2 text-xs font-mono tabular-nums">
                <span className="font-bold text-emerald-800 whitespace-nowrap break-keep">
                  Tonase Tercapai Area: {formatWeightTons(leaderGlobalTarget.teamActualTons ?? 0)} (
                  {formatWeightKg(leaderGlobalTarget.teamActualKg ?? 0)})
                </span>
                {(leaderGlobalTarget.targetTons ?? 0) > 0 && (
                  <span className="font-extrabold text-emerald-700 whitespace-nowrap break-keep">
                    Target: {formatWeightTons(leaderGlobalTarget.targetTons ?? 0)} (
                    {leaderGlobalTarget.pctTonnage ?? 0}%)
                  </span>
                )}
              </div>
            </div>
          )}

          {!leaderAreaMissing && (
            <AdminLiveMap
              pins={leaderLivePins}
              onOpenPhoto={onOpenPhoto}
              viewerRole={user.role}
              viewerAreaName={user.areaName ?? null}
            />
          )}

          <LeaderTargetsPanel
            teamMembers={teamMembers}
            products={products}
            leaderTargets={leaderTargets}
            leaderAreaMissing={leaderAreaMissing}
            areaName={user.areaName}
            isOnline={offline.isOnline}
            onTargetsChanged={loadWorkspaceData}
            onFeedback={setFeedback}
          />

          <TargetEvaluationPanel
            viewerRole={user.role}
            viewerAreaName={user.areaName ?? null}
            refreshKey={targetEvalRefreshKey}
            onFeedback={setFeedback}
          />

          <AttendanceRecapPanel
            viewerRole={user.role}
            viewerAreaName={user.areaName ?? null}
            onFeedback={setFeedback}
          />

          {sortedTeamMembers.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
              {leaderAreaMissing
                ? 'Area kerja akun Anda belum ditetapkan oleh Super Admin. Setelah Super Admin menetapkan area, downline pada area tersebut akan muncul di sini.'
                : 'Belum ada karyawan yang ditetapkan sebagai downline Anda oleh Super Admin.'}
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {sortedTeamMembers.map((m) => (
                <div
                  key={m.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs space-y-3"
                >
                  <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-extrabold text-slate-950">
                          <ClickableEmployeeName
                            userId={m.id}
                            name={m.fullName}
                            startDate={teamExportStart}
                            endDate={teamExportEnd}
                            sortOrder={teamSortBy === 'oldest' ? 'asc' : 'desc'}
                            className="text-base font-extrabold"
                          />
                        </h3>
                        <span className="rounded-md border border-amber-400 bg-amber-50 px-2 py-0.5 text-[10px] font-extrabold text-slate-900">
                          {m.employeeCategory}
                        </span>
                        {m.areaName && (
                          <span className="rounded-md border border-slate-300 bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                            {m.areaName}
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-mono text-slate-600">
                        {m.phone} · {m.lastStatusLabel || 'Menunggu aktivitas'}
                      </p>
                    </div>
                    {m.lastLat !== null && m.lastLng !== null && (
                      <a
                        href={`https://www.google.com/maps?q=${m.lastLat},${m.lastLng}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-slate-800 shrink-0"
                      >
                        <MapPin className="h-3.5 w-3.5 text-amber-400" />
                        <span>Peta GPS</span>
                      </a>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 text-xs">
                    <div className="min-w-0 overflow-hidden rounded-lg bg-slate-50 p-2.5 border border-slate-200 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-slate-600 font-medium">Check-In / Out:</span>
                      <div className="font-mono font-bold text-slate-900 tabular-nums whitespace-nowrap">
                        {m.checkInTime ? formatTimeWIB(m.checkInTime) : '-'} /{' '}
                        {m.checkOutTime ? formatTimeWIB(m.checkOutTime) : '-'}
                      </div>
                    </div>
                    <div className="min-w-0 overflow-hidden rounded-lg bg-amber-50/60 p-3 border border-amber-300 space-y-1.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="text-slate-600 font-medium">Penjualan Hari Ini:</span>
                        <div className="font-mono text-lg sm:text-xl font-bold text-orange-700 tabular-nums leading-tight break-keep whitespace-nowrap">
                          {formatRupiah(m.salesSummary.totalAmount)}
                        </div>
                      </div>
                      <div className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md bg-white/80 px-2 py-0.5 font-mono text-[11px] font-bold text-slate-800 tabular-nums">
                        <span className="whitespace-nowrap">{m.salesSummary.totalQty} pack</span>
                        <span aria-hidden="true" className="text-slate-400">·</span>
                        <span className="text-emerald-800 whitespace-nowrap">
                          {formatWeightTons(m.salesSummary.totalWeightTons ?? 0)} (
                          {formatWeightKg(m.salesSummary.totalWeightKg ?? 0)})
                        </span>
                      </div>
                      <div className="border-t border-amber-200/80 pt-1.5 space-y-1 font-mono text-[11px] tabular-nums">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-blue-900">
                          <strong className="font-sans">Sell In:</strong>
                          <span className="font-bold whitespace-nowrap break-keep">{formatRupiah(m.salesSummary.sellIn?.amount ?? 0)}</span>
                          <span aria-hidden="true" className="text-blue-400">·</span>
                          <span className="whitespace-nowrap">{m.salesSummary.sellIn?.qty ?? 0} pack</span>
                          <span aria-hidden="true" className="text-blue-400">·</span>
                          <span className="whitespace-nowrap">{formatWeightTons(m.salesSummary.sellIn?.weightTons ?? 0)}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-emerald-900">
                          <strong className="font-sans">Sell Out:</strong>
                          <span className="font-bold whitespace-nowrap break-keep">{formatRupiah(m.salesSummary.sellOut?.amount ?? 0)}</span>
                          <span aria-hidden="true" className="text-emerald-400">·</span>
                          <span className="whitespace-nowrap">{m.salesSummary.sellOut?.qty ?? 0} pack</span>
                          <span aria-hidden="true" className="text-emerald-400">·</span>
                          <span className="whitespace-nowrap">{formatWeightTons(m.salesSummary.sellOut?.weightTons ?? 0)}</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {(m.collectionSummary?.count > 0 || m.employeeCategory === 'Kolektor') && (
                    <div className="min-w-0 overflow-hidden rounded-lg border border-emerald-200 bg-emerald-50/60 p-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-emerald-900">
                        Penagihan Kolektor ({m.collectionSummary?.count || 0} faktur):
                      </span>
                      <span className="font-mono font-extrabold text-emerald-800 tabular-nums whitespace-nowrap break-keep">
                        Tertagih {formatRupiah(m.collectionSummary?.totalCollected || 0)}
                      </span>
                    </div>
                  )}

                  {m.lastGpsAt && (
                    <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                      Update GPS terakhir: {formatTimeWIB(m.lastGpsAt)} (
                      {m.lastLat?.toFixed(5)}, {m.lastLng?.toFixed(5)})
                    </div>
                  )}

                  {m.specificTargets.length > 0 && (
                    <div className="space-y-1.5 border-t border-slate-100 pt-2">
                      <div className="text-xs font-bold text-slate-800">Target Spesifik:</div>
                      {m.specificTargets.map((st) => (
                        <div key={st.id} className="text-xs font-mono text-slate-700 tabular-nums">
                          {st.period} ({formatTargetScopeLabel(st)}):{' '}
                          {st.targetAmount > 0
                            ? `${formatRupiah(st.actualAmount)} / ${formatRupiah(st.targetAmount)}`
                            : ''}{' '}
                          {st.targetQty > 0 ? `(${st.actualQty}/${st.targetQty} ${st.productUnit || 'unit'})` : ''}{' '}
                          · {formatWeightTons(st.actualTons ?? 0)}
                          {(st.targetTons ?? 0) > 0
                            ? ` / ${formatWeightTons(st.targetTons ?? 0)}`
                            : ''}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Downline Absence Reports (Libur / Sakit / Izin / Cuti) */}
                  {m.absenceReports && m.absenceReports.length > 0 && (
                    <div className="space-y-1.5 border-t border-slate-100 dark:border-slate-800 pt-2">
                      <div className="text-xs font-bold text-amber-800 dark:text-amber-300">
                        Status Tidak Masuk ({m.absenceReports.length})
                      </div>
                      {m.absenceReports.map((ab) => {
                        const needsApproval = requiresAbsenceApproval(ab.absenceType);
                        const canAct = needsApproval && ab.canApprove !== false;
                        return (
                          <div
                            key={ab.id}
                            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-900/60 p-2.5 text-xs space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="rounded bg-slate-900 px-2 py-0.5 text-[10px] font-extrabold text-amber-400">
                                {ab.absenceType}
                              </span>
                              <span className="font-mono text-[11px] text-slate-700 dark:text-slate-300">
                                {formatDateID(ab.startDate)}
                                {ab.endDate !== ab.startDate ? ` - ${formatDateID(ab.endDate)}` : ''}
                              </span>
                            </div>

                            <AbsenceApprovalStatusBlock report={ab} compact />

                            <div className="text-slate-800 dark:text-slate-200">{ab.reason}</div>
                            {ab.fieldNotes && (
                              <div className="text-[11px] text-slate-600 dark:text-slate-400 italic">
                                Catatan Lapangan: {ab.fieldNotes}
                              </div>
                            )}
                            {(ab.photoUrl || (ab.adminAttachments?.length ?? 0) > 0) && (
                              <div className="flex flex-wrap gap-1.5 pt-1">
                                {ab.photoUrl && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onOpenPhoto({
                                        url: ab.photoUrl,
                                        title: `${m.fullName} · ${ab.absenceType}`,
                                        subtitle: `${formatDateID(ab.startDate)} s.d. ${formatDateID(ab.endDate)}`,
                                        notes: ab.fieldNotes || ab.reason,
                                      })
                                    }
                                    className="h-10 w-10 overflow-hidden rounded-md border border-slate-300"
                                  >
                                    <img src={ab.photoUrl} alt="Bukti tidak masuk" className="h-full w-full object-cover" />
                                  </button>
                                )}
                                {ab.adminAttachments?.map((att) => (
                                  <button
                                    key={`att-${att.id}`}
                                    type="button"
                                    onClick={() =>
                                      onOpenPhoto({
                                        url: att.photoUrl,
                                        title: `Lampiran Admin · ${m.fullName}`,
                                        subtitle: formatDateTimeWIB(att.createdAt),
                                        notes: att.note || `Diunggah oleh ${att.uploadedByName}`,
                                      })
                                    }
                                    className="h-10 w-10 overflow-hidden rounded-md border-2 border-amber-500"
                                  >
                                    <img src={att.photoUrl} alt="Lampiran Admin" className="h-full w-full object-cover" />
                                  </button>
                                ))}
                              </div>
                            )}
                            {canAct && (
                              <div className="flex flex-wrap items-center gap-1.5 pt-1.5 border-t border-slate-200 dark:border-slate-700">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setAbsenceApprovalModal({
                                      report: {
                                        ...ab,
                                        userName: m.fullName,
                                        employeeCategory: m.employeeCategory,
                                        areaName: m.areaName,
                                      },
                                      initialDecision: 'approved',
                                    })
                                  }
                                  className="inline-flex min-h-[28px] items-center gap-1 rounded-md bg-emerald-600 hover:bg-emerald-700 px-2.5 py-1 text-[11px] font-extrabold text-white transition cursor-pointer"
                                >
                                  <CheckCircle2 className="h-3 w-3" />
                                  <span>Setujui</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setAbsenceApprovalModal({
                                      report: {
                                        ...ab,
                                        userName: m.fullName,
                                        employeeCategory: m.employeeCategory,
                                        areaName: m.areaName,
                                      },
                                      initialDecision: 'rejected',
                                    })
                                  }
                                  className="inline-flex min-h-[28px] items-center gap-1 rounded-md bg-red-600 hover:bg-red-700 px-2.5 py-1 text-[11px] font-extrabold text-white transition cursor-pointer"
                                >
                                  <XCircle className="h-3 w-3" />
                                  <span>Tolak</span>
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Downline Sales Representatif Reports (Penawaran / PO / NOO) */}
                  {m.salesRepReports && m.salesRepReports.length > 0 && (
                    <div className="space-y-2 border-t border-slate-100 pt-2">
                      <div className="text-xs font-bold text-slate-800">
                        Laporan Sales Representatif ({m.salesRepReports.length})
                      </div>
                      <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                        {m.salesRepReports.map((sr) => (
                          <div
                            key={sr.id}
                            className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs space-y-1"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                <span className="font-extrabold text-slate-950">
                                  [{sr.subType.toUpperCase()}]{' '}
                                  <ClickableStoreName
                                    name={sr.subType === 'noo' ? sr.outletName : sr.clientName}
                                    customerId={sr.customerId ?? undefined}
                                    startDate={teamExportStart}
                                    endDate={teamExportEnd}
                                    sortOrder={teamSortBy === 'oldest' ? 'asc' : 'desc'}
                                    className="font-extrabold"
                                  />
                                </span>
                                {sr.subType === 'po' && (
                                  <span className="rounded px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 border border-blue-300 bg-blue-50 text-blue-900">
                                    SELL IN
                                  </span>
                                )}
                                {getManagementCreatorBadgeLabel(sr.userRole || m.role) && (
                                  <span className="rounded px-1.5 py-0.5 text-[9px] font-extrabold whitespace-nowrap shrink-0 border border-indigo-300 bg-indigo-50 text-indigo-900">
                                    {getManagementCreatorBadgeLabel(sr.userRole || m.role)}
                                  </span>
                                )}
                              </div>
                              {sr.subType === 'po' ? (
                                <span className="font-mono font-bold tabular-nums whitespace-nowrap shrink-0 text-orange-700">
                                  {formatRupiah(sr.poTotalAmount)}
                                </span>
                              ) : (
                                <span className="font-mono text-[11px] whitespace-nowrap shrink-0 text-slate-500">
                                  {formatTimeWIB(sr.reportedAt)}
                                </span>
                              )}
                            </div>
                            {sr.subType === 'po' && (sr.customerCode || sr.customerAreaName) && (
                              <div className="flex flex-wrap gap-1 text-[10px]">
                                {sr.customerCode && (
                                  <span className="rounded bg-blue-50 border border-blue-200 px-1.5 py-0.5 font-mono font-bold text-blue-900">
                                    {sr.customerCode}
                                  </span>
                                )}
                                {sr.customerAreaName && (
                                  <span className="rounded bg-slate-200 px-1.5 py-0.5 font-bold text-slate-800">
                                    {sr.customerAreaName}
                                  </span>
                                )}
                              </div>
                            )}
                            {sr.subType === 'po' && (
                              <div className="text-[11px] text-slate-600 font-mono space-y-0.5">
                                <div>
                                  {formatOrderItemsQtySummary(sr.poItems, sr.poTotalQty)} ({sr.poItems.length} SKU)
                                </div>
                                {sr.poItems.map((it, idx) => (
                                  <div key={idx}>
                                    • {it.productName} ({formatLineItemQtyText(it)})
                                  </div>
                                ))}
                              </div>
                            )}
                            {sr.subType === 'penawaran' && (
                              <div className="text-[11px] text-slate-700">
                                Status: <strong>{sr.offerStatus}</strong> · {sr.offerNotes}
                              </div>
                            )}
                            {sr.subType === 'noo' && (
                              <div className="space-y-0.5 text-[11px] text-slate-700">
                                <div>
                                  {sr.outletType}
                                  {sr.outletOwner ? ` · ${sr.outletOwner}` : ''}
                                  {sr.outletAddress ? ` · ${sr.outletAddress}` : ''}
                                </div>
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                  <span
                                    className={`font-extrabold ${
                                      sr.registrationStatus === 'telah_disetujui'
                                        ? 'text-emerald-700'
                                        : 'text-amber-700'
                                    }`}
                                  >
                                    {
                                      NOO_REGISTRATION_STATUS_LABELS[
                                        sr.registrationStatus === 'telah_disetujui'
                                          ? 'telah_disetujui'
                                          : 'sedang_proses_registrasi'
                                      ]
                                    }
                                  </span>
                                  <span aria-hidden="true" className="text-slate-300">·</span>
                                  <span className="font-mono text-[10px] text-slate-600">
                                    Form {sr.formFilled ? '✓' : '—'} · KTP {sr.ktpCompleted ? '✓' : '—'} · NPWP{' '}
                                    {sr.npwpCompleted ? '✓' : '—'} · SIUP {sr.siupCompleted ? '✓' : '—'}
                                  </span>
                                </div>
                              </div>
                            )}
                            {sr.fieldNotes && (
                              <div className="text-[11px] text-slate-600 italic">
                                Catatan Lapangan: {sr.fieldNotes}
                              </div>
                            )}
                            {(sr.photos.length > 0 || (sr.adminAttachments?.length ?? 0) > 0) && (
                              <div className="flex flex-wrap gap-1.5 pt-1">
                                {sr.photos.map((ph, idx) => (
                                  <button
                                    key={idx}
                                    type="button"
                                    onClick={() =>
                                      onOpenPhoto({
                                        url: ph.photoUrl,
                                        title: `${m.fullName} · ${sr.subType.toUpperCase()}`,
                                        subtitle: sr.clientName || sr.outletName,
                                        notes: sr.fieldNotes || sr.notes,
                                        lat: sr.lat ?? undefined,
                                        lng: sr.lng ?? undefined,
                                      })
                                    }
                                    className="h-10 w-10 overflow-hidden rounded-md border border-slate-300"
                                  >
                                    <img src={ph.photoUrl} alt="Foto Sales Rep" className="h-full w-full object-cover" />
                                  </button>
                                ))}
                                {sr.adminAttachments?.map((att) => (
                                  <button
                                    key={`att-${att.id}`}
                                    type="button"
                                    onClick={() =>
                                      onOpenPhoto({
                                        url: att.photoUrl,
                                        title: `Lampiran Admin · ${sr.clientName || sr.outletName}`,
                                        subtitle: formatDateTimeWIB(att.createdAt),
                                        notes: att.note || `Diunggah oleh ${att.uploadedByName}`,
                                      })
                                    }
                                    className="h-10 w-10 overflow-hidden rounded-md border-2 border-amber-500"
                                  >
                                    <img src={att.photoUrl} alt="Lampiran Admin" className="h-full w-full object-cover" />
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Downline Daily Reports (SPG/SPB / SMD / Event) */}
                  {m.dailyReports && m.dailyReports.length > 0 && (
                    <div className="space-y-2 border-t border-slate-100 pt-2">
                      <div className="text-xs font-bold text-slate-800">
                        Laporan Harian ({m.dailyReports.length})
                      </div>
                      <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                        {m.dailyReports.map((dr) => {
                          const drTx =
                            dr.transactionType ||
                            (dr.reportType === 'spg_stay' || dr.reportType === 'event'
                              ? 'sell_out'
                              : '');
                          return (
                          <div
                            key={dr.id}
                            className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs space-y-1"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                <span className="font-extrabold text-slate-950">
                                  {reportTypeLabel(dr.reportType)} ·{' '}
                                  <ClickableStoreName
                                    name={dr.reportType === 'event' ? dr.eventName : dr.clientName}
                                    startDate={teamExportStart}
                                    endDate={teamExportEnd}
                                    sortOrder={teamSortBy === 'oldest' ? 'asc' : 'desc'}
                                    className="font-extrabold"
                                  />
                                </span>
                                {(drTx === 'sell_in' || drTx === 'mixed') && (
                                  <span className="rounded px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 border border-blue-300 bg-blue-50 text-blue-900">
                                    SELL IN
                                  </span>
                                )}
                                {(drTx === 'sell_out' || drTx === 'mixed') && (
                                  <span className="rounded px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 border border-emerald-300 bg-emerald-50 text-emerald-900">
                                    SELL OUT
                                  </span>
                                )}
                              </div>
                              <span className="font-mono font-bold tabular-nums whitespace-nowrap shrink-0 text-orange-700">
                                {formatRupiah(
                                  dr.reportType === 'event'
                                    ? dr.realizedSalesAmount
                                    : dr.totalSalesAmount
                                )}
                              </span>
                            </div>
                            {dr.reportType === 'event' ? (
                              <div className="text-[11px] text-slate-600">
                                Pengunjung: {dr.realizedVisitors}/{dr.targetVisitors} · Biaya:{' '}
                                {formatRupiah(dr.totalExpense)}
                              </div>
                            ) : (
                              <div className="text-[11px] text-slate-600 space-y-0.5">
                                <div>
                                  {dr.totalQty} pack terjual
                                  {dr.offerNotes ? ` · Penawaran: ${dr.offerNotes}` : ''}
                                </div>
                                {dr.spgSmdChecklist && (
                                  <SpgSmdChecklistDisplay checklist={dr.spgSmdChecklist} compact />
                                )}

                                {dr.salesItems.length > 0 && (
                                  <div className="font-mono space-y-0.5">
                                    {dr.salesItems.map((it, idx) => (
                                      <div key={idx} className="flex items-center justify-between gap-1.5">
                                        <span>
                                          • {it.productName} ({formatLineItemQtyText(it)})
                                        </span>
                                        <span
                                          className={`rounded px-1.5 py-0.5 text-[9px] font-sans font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 border ${
                                            it.transactionType === 'sell_in'
                                              ? 'border-blue-300 bg-blue-50 text-blue-900'
                                              : 'border-emerald-300 bg-emerald-50 text-emerald-900'
                                          }`}
                                        >
                                          {it.transactionType === 'sell_in' ? 'SELL IN' : 'SELL OUT'}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            )}
                            {dr.fieldNotes && (
                              <div className="text-[11px] text-slate-600 italic">
                                Catatan Lapangan: {dr.fieldNotes}
                              </div>
                            )}
                            {(dr.photos.length > 0 || (dr.adminAttachments?.length ?? 0) > 0) && (
                              <div className="flex flex-wrap gap-1.5 pt-1">
                                {dr.photos.map((ph) => (
                                  <button
                                    key={ph.id}
                                    type="button"
                                    onClick={() =>
                                      onOpenPhoto({
                                        url: ph.photoUrl,
                                        title: `${m.fullName} · ${reportTypeLabel(dr.reportType)}`,
                                        subtitle: `${
                                          ph.photoKind === 'transaction_proof'
                                            ? 'Bukti Transaksi'
                                            : 'Foto Kegiatan'
                                        } · ${formatDateTimeWIB(ph.capturedAt)}`,
                                        notes: dr.fieldNotes || dr.notes || dr.obstacles,
                                        lat: dr.lat ?? undefined,
                                        lng: dr.lng ?? undefined,
                                      })
                                    }
                                    className="h-10 w-10 overflow-hidden rounded-md border border-slate-300"
                                  >
                                    <img
                                      src={ph.photoUrl}
                                      alt="Foto laporan"
                                      className="h-full w-full object-cover"
                                    />
                                  </button>
                                ))}
                                {dr.adminAttachments?.map((att) => (
                                  <button
                                    key={`att-${att.id}`}
                                    type="button"
                                    onClick={() =>
                                      onOpenPhoto({
                                        url: att.photoUrl,
                                        title: `Lampiran Admin · ${dr.eventName || dr.clientName}`,
                                        subtitle: formatDateTimeWIB(att.createdAt),
                                        notes: att.note || `Diunggah oleh ${att.uploadedByName}`,
                                      })
                                    }
                                    className="h-10 w-10 overflow-hidden rounded-md border-2 border-amber-500"
                                  >
                                    <img src={att.photoUrl} alt="Lampiran Admin" className="h-full w-full object-cover" />
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Downline Collector Reports */}
                  {m.collectionReports && m.collectionReports.length > 0 && (
                    <div className="space-y-2 border-t border-slate-100 pt-2">
                      <div className="text-xs font-bold text-slate-800">
                        Laporan Kolektor ({m.collectionReports.length})
                      </div>
                      <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                        {m.collectionReports.map((cr) => (
                          <div
                            key={cr.id}
                            className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2 text-xs"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-bold text-slate-900">
                                <ClickableStoreName
                                  name={cr.customerName}
                                  customerId={cr.customerId ?? undefined}
                                  startDate={teamExportStart}
                                  endDate={teamExportEnd}
                                  sortOrder={teamSortBy === 'oldest' ? 'asc' : 'desc'}
                                  className="font-bold"
                                />{' '}
                                · {cr.invoiceNumber}
                              </div>
                              <div className="text-[11px] font-mono text-slate-600">
                                {cr.visitStatus} ({cr.paymentMethod}) · Tertagih{' '}
                                <strong className="text-emerald-700">
                                  {formatRupiah(cr.collectedAmount)}
                                </strong>{' '}
                                · Sisa {formatRupiah(cr.remainingAmount)}
                              </div>
                              {cr.fieldNotes && (
                                <div className="text-[11px] text-slate-600 italic">
                                  Catatan Lapangan: {cr.fieldNotes}
                                </div>
                              )}
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              {cr.photoUrl && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenPhoto({
                                      url: cr.photoUrl,
                                      title: `${m.fullName} · ${cr.customerName}`,
                                      subtitle: `${cr.invoiceNumber} (${cr.visitStatus})`,
                                      notes: cr.fieldNotes || cr.notes || cr.reason,
                                      lat: cr.lat ?? undefined,
                                      lng: cr.lng ?? undefined,
                                    })
                                  }
                                  className="h-10 w-10 shrink-0 overflow-hidden rounded-md border border-slate-300"
                                >
                                  <img
                                    src={cr.photoUrl}
                                    alt={cr.customerName}
                                    className="h-full w-full object-cover"
                                  />
                                </button>
                              )}
                              {cr.adminAttachments?.map((att) => (
                                <button
                                  key={`att-${att.id}`}
                                  type="button"
                                  onClick={() =>
                                    onOpenPhoto({
                                      url: att.photoUrl,
                                      title: `Lampiran Admin · ${cr.customerName}`,
                                      subtitle: formatDateTimeWIB(att.createdAt),
                                      notes: att.note || `Diunggah oleh ${att.uploadedByName}`,
                                    })
                                  }
                                  className="h-10 w-10 shrink-0 overflow-hidden rounded-md border-2 border-amber-500"
                                >
                                  <img src={att.photoUrl} alt="Lampiran Admin" className="h-full w-full object-cover" />
                                </button>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Attendance / Check-in / Check-out */}
                  {m.visits.length > 0 && (
                    <div className="space-y-2 border-t border-slate-100 pt-2">
                      <div className="text-xs font-bold text-slate-800">
                        Absensi &amp; Foto Bukti ({m.visits.length})
                      </div>
                      <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                        {m.visits.map((v) => {
                          const visitLocationName =
                            v.clientName?.trim() ||
                            (v.recordType === 'check_in'
                              ? 'Absen Masuk Lapangan'
                              : v.recordType === 'check_out'
                              ? 'Absen Pulang Lapangan'
                              : '-');
                          return (
                          <div
                            key={v.id}
                            className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-xs font-bold text-slate-900">
                                <ClickableStoreName
                                  name={visitLocationName}
                                  startDate={teamExportStart}
                                  endDate={teamExportEnd}
                                  sortOrder={teamSortBy === 'oldest' ? 'asc' : 'desc'}
                                  className="text-xs font-bold"
                                />{' '}
                                ({v.visitStatus})
                              </div>
                              <div className="text-[11px] font-mono text-slate-500">
                                {formatTimeWIB(v.capturedAt)}
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenPhoto({
                                    url: v.photoUrl,
                                    title: `${m.fullName} · ${visitLocationName}`,
                                    subtitle: `${v.visitStatus} · ${formatDateTimeWIB(v.capturedAt)}`,
                                    notes: v.notes,
                                    lat: v.lat,
                                    lng: v.lng,
                                  })
                                }
                                className="h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-slate-300"
                              >
                                <img
                                  src={v.photoUrl}
                                  alt={visitLocationName}
                                  className="h-full w-full object-cover"
                                />
                              </button>
                              {v.adminAttachments?.map((att) => (
                                <button
                                  key={`att-${att.id}`}
                                  type="button"
                                  onClick={() =>
                                    onOpenPhoto({
                                      url: att.photoUrl,
                                      title: `Lampiran Admin · ${m.fullName}`,
                                      subtitle: formatDateTimeWIB(att.createdAt),
                                      notes: att.note || `Diunggah oleh ${att.uploadedByName}`,
                                    })
                                  }
                                  className="h-11 w-11 shrink-0 overflow-hidden rounded-lg border-2 border-amber-500"
                                >
                                  <img src={att.photoUrl} alt="Lampiran Admin" className="h-full w-full object-cover" />
                                </button>
                              ))}
                            </div>
                          </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
          </>
          )}
        </div>
      )}

      {/* TAB: PERSONAL HISTORY */}
      {activeTab === 'history' && (
        <div className="space-y-3 sm:space-y-4">
          {/* Compact Top Toolbar with Date Range, Sort & Tutup Semua / Buka Semua */}
          <div className="rounded-2xl border border-slate-200 bg-white px-3.5 py-3 sm:px-4 sm:py-3.5 shadow-xs space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <h2 className="text-sm sm:text-base font-extrabold text-slate-950">
                    Riwayat Aktivitas
                  </h2>
                  <span className="font-mono text-[11px] sm:text-xs font-bold text-slate-600 tabular-nums whitespace-nowrap">
                    ·{' '}
                    {sortedHistory.visits.length +
                      sortedHistory.sales.length +
                      sortedHistory.salesRepReports.length +
                      sortedHistory.dailyReports.length +
                      sortedHistory.collectionReports.length +
                      sortedHistory.absenceReports.length}{' '}
                    catatan
                  </span>
                  <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-700">
                    {isLeader
                      ? selectedHistoryMember
                        ? `Filter: ${selectedHistoryMember.fullName}`
                        : historyMemberId === 'self'
                        ? `Data Saya (${user.fullName})`
                        : 'Cakupan Saya & Tim'
                      : `Data Pribadi (${user.fullName})`}
                  </span>
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  Klik nama toko untuk Detail Toko, atau lihat{' '}
                  <ClickableEmployeeName
                    userId={
                      isLeader && selectedHistoryMember ? selectedHistoryMember.id : user.id
                    }
                    name={
                      isLeader && selectedHistoryMember
                        ? `Rekapan Kegiatan ${selectedHistoryMember.fullName}`
                        : 'Rekapan Kegiatan Saya'
                    }
                    startDate={historyStartDate}
                    endDate={historyEndDate}
                    allTime={historyAllTime}
                    sortOrder={historySortOrder}
                    className="text-[11px] font-bold"
                  />
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void loadHistoryData()}
                  disabled={loadingHistory}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] sm:text-xs font-bold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 transition disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingHistory ? 'animate-spin' : ''}`} />
                  <span className="hidden sm:inline">Muat Ulang</span>
                </button>
                <button
                  type="button"
                  onClick={toggleAllHistorySections}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-[11px] sm:text-xs font-bold text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0 transition"
                >
                  {allHistoryCollapsed ? (
                    <>
                      <ChevronDown className="h-3.5 w-3.5 text-orange-600" />
                      <span>Buka Semua</span>
                    </>
                  ) : (
                    <>
                      <ChevronUp className="h-3.5 w-3.5 text-slate-600" />
                      <span>Tutup Semua</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Quick Presets + Date Range + Time Sort (+ Team Scope for Leader+) */}
            <div className="space-y-2 border-t border-slate-100 pt-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'today', label: 'Hari Ini' },
                    { id: '7d', label: '7 Hari' },
                    { id: '30d', label: '30 Hari' },
                    { id: 'all', label: 'Semua' },
                  ] as { id: DateRangePreset; label: string }[]
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applyHistoryPreset(p.id)}
                    className={`min-h-[30px] rounded-lg px-2.5 py-1 text-[11px] font-bold transition whitespace-nowrap ${
                      historyActivePreset === p.id
                        ? 'bg-slate-900 text-white'
                        : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <div
                className={`grid grid-cols-2 gap-2 ${
                  isLeader ? 'sm:grid-cols-4' : 'sm:grid-cols-3'
                }`}
              >
                <div className="min-w-0">
                  <label className="mb-0.5 flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">
                    <Calendar className="h-3 w-3 shrink-0" />
                    <span>Tanggal Mulai</span>
                  </label>
                  <input
                    type="date"
                    value={historyAllTime ? '' : historyStartDate}
                    onChange={(e) => {
                      setHistoryAllTime(false);
                      setHistoryStartDate(e.target.value);
                      if (!historyEndDate && e.target.value) setHistoryEndDate(e.target.value);
                    }}
                    className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-semibold text-slate-900 focus:border-orange-500 focus:outline-none"
                  />
                </div>
                <div className="min-w-0">
                  <label className="mb-0.5 flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">
                    <Calendar className="h-3 w-3 shrink-0" />
                    <span>Tanggal Akhir</span>
                  </label>
                  <input
                    type="date"
                    value={historyAllTime ? '' : historyEndDate}
                    onChange={(e) => {
                      setHistoryAllTime(false);
                      setHistoryEndDate(e.target.value);
                      if (!historyStartDate && e.target.value) setHistoryStartDate(e.target.value);
                    }}
                    className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-semibold text-slate-900 focus:border-orange-500 focus:outline-none"
                  />
                </div>
                <div className={isLeader ? 'min-w-0' : 'col-span-2 sm:col-span-1 min-w-0'}>
                  <label className="mb-0.5 flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">
                    <ArrowUpDown className="h-3 w-3 shrink-0" />
                    <span>Urutkan Waktu</span>
                  </label>
                  <select
                    value={historySortOrder}
                    onChange={(e) => setHistorySortOrder(e.target.value as TimeSortOrder)}
                    className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-bold text-slate-900 focus:border-orange-500 focus:outline-none"
                  >
                    <option value="desc">Terbaru ke Terlama</option>
                    <option value="asc">Terlama ke Terbaru</option>
                  </select>
                </div>
                {isLeader && (
                  <div className="min-w-0">
                    <label className="mb-0.5 flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">
                      <Users className="h-3 w-3 shrink-0" />
                      <span>Filter Karyawan / Tim</span>
                    </label>
                    <select
                      value={historyMemberId}
                      onChange={(e) => setHistoryMemberId(e.target.value)}
                      className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-bold text-slate-900 focus:border-orange-500 focus:outline-none"
                    >
                      <option value="all">Semua Tim &amp; Saya</option>
                      <option value="self">Hanya Saya ({user.fullName})</option>
                      {historyTeamOptions.map((m) => (
                        <option key={m.id} value={String(m.id)}>
                          {m.fullName} ({m.employeeCategory})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Responsive High-Contrast History Category Tile Grid */}
          {(() => {
            const historyTiles: Array<{
              key: HistorySectionKey;
              title: string;
              subtitle: string;
              countText: string;
              icon: React.ReactNode;
              iconBoxClass: string;
              badgeClass: string;
              activeCardClass: string;
              activeBadgeClass: string;
              activeAccentText: string;
              hasData: boolean;
            }> = [
              {
                key: 'visits',
                title: 'Absensi & GPS',
                subtitle: 'Check-In, Check-Out & lokasi',
                countText: `${sortedHistory.visits.length} data`,
                icon: <MapPin className="h-5 w-5" />,
                iconBoxClass: 'bg-[#0f2447] text-amber-300 border border-[#1d3969]',
                badgeClass: 'bg-slate-100 text-[#0f2447] border-slate-300 dark:bg-slate-800 dark:text-amber-200 dark:border-slate-700',
                activeCardClass:
                  'border-[#0f2447] bg-[#0f2447]/[0.04] ring-2 ring-[#0f2447]/20 dark:border-amber-400 dark:bg-slate-800/80 dark:ring-amber-400/25',
                activeBadgeClass: 'bg-[#0f2447] text-amber-300 border-[#0f2447]',
                activeAccentText: 'text-[#0f2447] dark:text-amber-300',
                hasData: sortedHistory.visits.length > 0,
              },
              {
                key: 'sales',
                title: 'Item Penjualan',
                subtitle: 'Ringkasan per tanggal & SKU',
                countText: `${sortedHistory.sales.length} item`,
                icon: <ShoppingCart className="h-5 w-5" />,
                iconBoxClass: 'bg-orange-600 text-white border border-orange-700/30',
                badgeClass: 'bg-orange-50 text-orange-800 border-orange-200 dark:bg-orange-950/60 dark:text-orange-200 dark:border-orange-800',
                activeCardClass:
                  'border-orange-600 bg-orange-50/70 ring-2 ring-orange-500/25 dark:border-orange-500 dark:bg-orange-950/25',
                activeBadgeClass: 'bg-orange-600 text-white border-orange-600',
                activeAccentText: 'text-orange-700 dark:text-orange-300',
                hasData: sortedHistory.sales.length > 0,
              },
              {
                key: 'salesRep',
                title: 'Laporan Sales Rep',
                subtitle: 'Penawaran / PO / NOO',
                countText: `${sortedHistory.salesRepReports.length} lap`,
                icon: <Briefcase className="h-5 w-5" />,
                iconBoxClass: 'bg-blue-900 text-white border border-blue-950/30',
                badgeClass: 'bg-blue-50 text-blue-900 border-blue-200 dark:bg-blue-950/60 dark:text-blue-200 dark:border-blue-800',
                activeCardClass:
                  'border-blue-900 bg-blue-50/70 ring-2 ring-blue-900/20 dark:border-blue-400 dark:bg-blue-950/25',
                activeBadgeClass: 'bg-blue-900 text-white border-blue-900',
                activeAccentText: 'text-blue-900 dark:text-blue-300',
                hasData: sortedHistory.salesRepReports.length > 0,
              },
              {
                key: 'daily',
                title: 'Laporan Harian',
                subtitle: 'SPG/SPB / SMD / Event',
                countText: `${sortedHistory.dailyReports.length} lap`,
                icon: <ClipboardList className="h-5 w-5" />,
                iconBoxClass: 'bg-amber-400 text-[#0f2447] border border-amber-500/50',
                badgeClass: 'bg-amber-50 text-amber-900 border-amber-300 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-800',
                activeCardClass:
                  'border-amber-500 bg-amber-50/80 ring-2 ring-amber-400/35 dark:border-amber-400 dark:bg-amber-950/25',
                activeBadgeClass: 'bg-amber-500 text-[#0f2447] border-amber-500',
                activeAccentText: 'text-amber-800 dark:text-amber-300',
                hasData: sortedHistory.dailyReports.length > 0,
              },
              {
                key: 'collector',
                title: 'Penagihan Kolektor',
                subtitle: 'Kunjungan faktur & piutang',
                countText: `${sortedHistory.collectionReports.length} kunj`,
                icon: <CreditCard className="h-5 w-5" />,
                iconBoxClass: 'bg-teal-800 text-amber-200 border border-teal-900/40',
                badgeClass: 'bg-teal-50 text-teal-900 border-teal-200 dark:bg-teal-950/60 dark:text-teal-200 dark:border-teal-800',
                activeCardClass:
                  'border-teal-700 bg-teal-50/70 ring-2 ring-teal-600/20 dark:border-teal-400 dark:bg-teal-950/25',
                activeBadgeClass: 'bg-teal-800 text-white border-teal-800',
                activeAccentText: 'text-teal-800 dark:text-teal-300',
                hasData: sortedHistory.collectionReports.length > 0,
              },
              {
                key: 'absence',
                title: 'Tidak Masuk Kerja',
                subtitle: 'Libur / Sakit / Izin / Cuti',
                countText: `${sortedHistory.absenceReports.length} cat`,
                icon: <CalendarOff className="h-5 w-5" />,
                iconBoxClass: 'bg-rose-700 text-white border border-rose-800/30',
                badgeClass: 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/60 dark:text-rose-200 dark:border-rose-800',
                activeCardClass:
                  'border-rose-600 bg-rose-50/70 ring-2 ring-rose-500/20 dark:border-rose-400 dark:bg-rose-950/25',
                activeBadgeClass: 'bg-rose-700 text-white border-rose-700',
                activeAccentText: 'text-rose-700 dark:text-rose-300',
                hasData: sortedHistory.absenceReports.length > 0,
              },
            ];

            if (isLeader) {
              historyTiles.push({
                key: 'leaderSpgReports',
                title: 'Leader SPG',
                subtitle: 'Laporan harian tim SPG',
                countText: `${sortedHistory.leaderSpgReports.length} lap`,
                icon: <ShieldCheck className="h-5 w-5" />,
                iconBoxClass: 'bg-[#172554] text-amber-300 border border-amber-400/50',
                badgeClass: 'bg-indigo-50 text-indigo-950 border-indigo-200 dark:bg-indigo-950/60 dark:text-amber-200 dark:border-indigo-800',
                activeCardClass:
                  'border-indigo-900 bg-indigo-50/70 ring-2 ring-amber-400/35 dark:border-amber-400 dark:bg-indigo-950/30',
                activeBadgeClass: 'bg-[#172554] text-amber-300 border-[#172554]',
                activeAccentText: 'text-indigo-950 dark:text-amber-300',
                hasData: sortedHistory.leaderSpgReports.length > 0,
              });
            }

            const openCount = visibleHistoryKeys.filter((k) => !collapsedHistory[k]).length;

            return (
              <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3 sm:p-4 shadow-xs">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#0f2447] text-amber-300 shrink-0">
                      <LayoutGrid className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-xs sm:text-sm font-extrabold text-[#0f2447] dark:text-white truncate">
                        Kategori Riwayat
                      </h3>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {openCount === 0
                          ? 'Ketuk ikon untuk membuka rincian riwayat'
                          : `${openCount} dari ${historyTiles.length} kategori terbuka`}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3 sm:gap-3">
                  {historyTiles.map((tile) => {
                    const isOpen = !collapsedHistory[tile.key];
                    return (
                      <button
                        key={tile.key}
                        type="button"
                        onClick={() => toggleHistorySection(tile.key)}
                        aria-expanded={isOpen}
                        aria-pressed={isOpen}
                        className={`group flex flex-col justify-between rounded-2xl border p-3 sm:p-3.5 text-left transition-all duration-150 cursor-pointer min-h-[108px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 ${
                          isOpen
                            ? tile.activeCardClass
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 hover:border-amber-400/80 hover:bg-slate-50/80 dark:hover:bg-slate-800/70 shadow-2xs'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2 w-full">
                          <span
                            className={`flex h-10 w-10 items-center justify-center rounded-xl shrink-0 transition-transform duration-150 group-hover:scale-105 ${tile.iconBoxClass}`}
                          >
                            {tile.icon}
                          </span>
                          <span
                            className={`rounded-lg border px-2 py-0.5 font-mono text-[10px] sm:text-[11px] font-extrabold tabular-nums whitespace-nowrap shrink-0 ${
                              isOpen ? tile.activeBadgeClass : tile.badgeClass
                            }`}
                          >
                            {tile.countText}
                          </span>
                        </div>

                        <div className="mt-2.5 min-w-0 w-full">
                          <div className="text-xs sm:text-sm font-extrabold text-[#0f2447] dark:text-white leading-snug line-clamp-2">
                            {tile.title}
                          </div>
                          <div className="mt-0.5 flex items-center justify-between gap-1.5">
                            <span className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {tile.subtitle}
                            </span>
                            <span
                              className={`inline-flex items-center gap-0.5 text-[10px] font-extrabold whitespace-nowrap shrink-0 ${
                                isOpen
                                  ? tile.activeAccentText
                                  : tile.hasData
                                  ? 'text-slate-500 dark:text-slate-400 group-hover:text-orange-700'
                                  : 'text-slate-400 dark:text-slate-500'
                              }`}
                            >
                              {isOpen ? (
                                <>
                                  <span>Aktif</span>
                                  <ChevronUp className="h-3 w-3" />
                                </>
                              ) : (
                                <ChevronDown className="h-3 w-3" />
                              )}
                            </span>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })()}

          {allHistoryCollapsed && (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-900/40 px-4 py-3 text-center text-xs text-slate-600 dark:text-slate-400">
              Semua panel rincian sedang tertutup. Pilih salah satu ikon kategori di atas atau tekan{' '}
              <button
                type="button"
                onClick={toggleAllHistorySections}
                className="font-extrabold text-orange-700 dark:text-amber-400 hover:underline cursor-pointer"
              >
                Buka Semua
              </button>{' '}
              untuk menampilkan data.
            </div>
          )}

          {/* 1. Riwayat Absensi & GPS */}
          {!collapsedHistory.visits && (
            <section className="rounded-2xl border border-[#0f2447]/20 dark:border-slate-700 bg-white dark:bg-[#111827] shadow-xs p-3.5 sm:p-4">
              <div className="mb-3 flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0f2447] text-amber-300 shrink-0">
                    <MapPin className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <h2 className="text-sm sm:text-base font-extrabold text-[#0f2447] dark:text-white">
                      Riwayat Absensi &amp; GPS
                    </h2>
                    <span className="font-mono text-[11px] sm:text-xs font-bold text-slate-600 dark:text-slate-400 tabular-nums whitespace-nowrap">
                      · {sortedHistory.visits.length} data
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => toggleHistorySection('visits')}
                  className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:border-orange-400 hover:text-orange-700 whitespace-nowrap shrink-0 transition cursor-pointer"
                >
                  <span>Tutup</span>
                  <ChevronUp className="h-3.5 w-3.5" />
                </button>
              </div>

              {!sortedHistory.visits.length ? (
                <p className="text-xs sm:text-sm text-slate-500">
                  Belum ada catatan Check-In atau Check-Out pada rentang waktu ini.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {sortedHistory.visits.map((v) => {
                    const historyVisitName =
                      v.clientName?.trim() ||
                      (v.recordType === 'check_in'
                        ? 'Absen Masuk Lapangan'
                        : v.recordType === 'check_out'
                        ? 'Absen Pulang Lapangan'
                        : '-');
                    return (
                    <div key={v.id} className="flex items-start gap-2.5 py-2.5 first:pt-0 last:pb-0">
                      <button
                        type="button"
                        onClick={() =>
                          onOpenPhoto({
                            url: v.photoUrl,
                            title: `${v.userName || user.fullName} · ${historyVisitName}`,
                            subtitle: `${v.visitStatus} · ${formatDateTimeWIB(v.capturedAt)}`,
                            notes: v.notes,
                            lat: v.lat,
                            lng: v.lng,
                          })
                        }
                        className="h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-slate-300 bg-slate-200"
                      >
                        <img
                          src={v.photoUrl}
                          alt={historyVisitName}
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                      </button>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-baseline justify-between gap-2">
                          <ClickableStoreName
                            name={historyVisitName}
                            startDate={historyStartDate}
                            endDate={historyEndDate}
                            allTime={historyAllTime}
                            sortOrder={historySortOrder}
                            className="text-xs sm:text-sm font-bold truncate max-w-full"
                          />
                          <div className="flex items-baseline gap-1.5 shrink-0 whitespace-nowrap">
                            <span className="text-[11px] font-extrabold text-orange-700">
                              {v.visitStatus}
                            </span>
                            <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                              · {formatHistoryTs(v.capturedAt)}
                            </span>
                          </div>
                        </div>
                        {isLeader && v.userName && (
                          <div className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
                            <ClickableEmployeeName
                              userId={v.userId}
                              name={v.userName}
                              startDate={historyStartDate}
                              endDate={historyEndDate}
                              allTime={historyAllTime}
                              sortOrder={historySortOrder}
                              className="text-[11px] font-bold"
                            />
                          </div>
                        )}
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono text-slate-500 tabular-nums">
                          <span>
                            {v.lat.toFixed(5)}, {v.lng.toFixed(5)}
                          </span>
                          <a
                            href={`https://www.google.com/maps?q=${v.lat},${v.lng}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-0.5 font-sans font-bold text-blue-900 dark:text-amber-300 hover:underline whitespace-nowrap"
                          >
                            <ExternalLink className="h-3 w-3" />
                            <span>Maps</span>
                          </a>
                        </div>
                        {v.notes && (
                          <p className="text-xs text-slate-700 dark:text-slate-300 leading-snug">{v.notes}</p>
                        )}
                        {v.adminAttachments && v.adminAttachments.length > 0 && (
                          <div className="pt-1 flex flex-wrap gap-1.5">
                            {v.adminAttachments.map((att) => (
                              <button
                                key={`att-${att.id}`}
                                type="button"
                                onClick={() =>
                                  onOpenPhoto({
                                    url: att.photoUrl,
                                    title: `Lampiran Admin · ${v.clientName}`,
                                    subtitle: formatDateTimeWIB(att.createdAt),
                                    notes: att.note || `Diunggah oleh ${att.uploadedByName}`,
                                  })
                                }
                                className="h-8 w-8 overflow-hidden rounded-md border-2 border-amber-500"
                              >
                                <img
                                  src={att.photoUrl}
                                  alt="Lampiran Admin"
                                  loading="lazy"
                                  className="h-full w-full object-cover"
                                />
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* 2. Riwayat Item Penjualan (Grouped By Date Accordion) */}
          {!collapsedHistory.sales && (
            <section className="rounded-2xl border border-orange-200 dark:border-orange-900/60 bg-white dark:bg-[#111827] shadow-xs p-3.5 sm:p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-orange-600 text-white shrink-0">
                    <ShoppingCart className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <h2 className="text-sm sm:text-base font-extrabold text-[#0f2447] dark:text-white">
                      Riwayat Item Penjualan
                    </h2>
                    <span className="font-mono text-[11px] sm:text-xs font-bold text-slate-600 dark:text-slate-400 tabular-nums whitespace-nowrap">
                      · {sortedHistory.sales.length} item · {groupedHistorySales.length} tanggal
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {groupedHistorySales.length > 0 && (
                    <button
                      type="button"
                      onClick={toggleAllSalesDates}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-orange-200 dark:border-orange-800 bg-orange-50 dark:bg-orange-950/40 px-2.5 py-1 text-[11px] font-bold text-orange-800 dark:text-orange-200 hover:bg-orange-100 whitespace-nowrap shrink-0 transition cursor-pointer"
                    >
                      {allSalesDatesExpanded ? (
                        <>
                          <ChevronUp className="h-3.5 w-3.5" />
                          <span>Tutup Semua</span>
                        </>
                      ) : (
                        <>
                          <ChevronDown className="h-3.5 w-3.5" />
                          <span>Buka Semua</span>
                        </>
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => toggleHistorySection('sales')}
                    className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:border-orange-400 hover:text-orange-700 whitespace-nowrap shrink-0 transition cursor-pointer"
                  >
                    <span>Tutup</span>
                    <ChevronUp className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {!groupedHistorySales.length ? (
                <p className="text-xs sm:text-sm text-slate-500">
                  Belum ada item produk terjual pada rentang waktu ini.
                </p>
              ) : (
                <div className="space-y-2">
                  {groupedHistorySales.map((group) => {
                    const isDateOpen = expandedSalesDates.has(group.dateKey);
                    return (
                      <div
                        key={group.dateKey}
                        className={`overflow-hidden rounded-xl border transition-colors ${
                          isDateOpen
                            ? 'border-orange-400 dark:border-orange-500 bg-white dark:bg-slate-900/60'
                            : 'border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/40 hover:border-orange-300'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => toggleSalesDateGroup(group.dateKey)}
                          aria-expanded={isDateOpen}
                          className="flex w-full flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:px-3.5 sm:py-3 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-orange-500"
                        >
                          <div className="min-w-0 flex items-start gap-2.5">
                            <span
                              className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                                isDateOpen
                                  ? 'border-orange-600 bg-orange-600 text-white'
                                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0f2447] dark:text-amber-300'
                              }`}
                            >
                              {isDateOpen ? (
                                <ChevronDown className="h-4 w-4" />
                              ) : (
                                <ChevronRight className="h-4 w-4" />
                              )}
                            </span>
                            <div className="min-w-0">
                              <div className="text-xs sm:text-sm font-extrabold text-[#0f2447] dark:text-white leading-snug">
                                {formatHistoryDateHeading(group.dateKey)}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                                <span>
                                  {group.itemCount} item ({group.skuCount} SKU)
                                </span>
                                <span aria-hidden="true" className="text-slate-300">·</span>
                                <span className="font-bold text-slate-800 dark:text-slate-200">
                                  {group.totalPacks} pack
                                </span>
                                {group.sellOutCount > 0 && (
                                  <>
                                    <span aria-hidden="true" className="text-slate-300">·</span>
                                    <span className="font-sans font-bold text-emerald-700 dark:text-emerald-400">
                                      {group.sellOutCount} Sell Out
                                    </span>
                                  </>
                                )}
                                {group.sellInCount > 0 && (
                                  <>
                                    <span aria-hidden="true" className="text-slate-300">·</span>
                                    <span className="font-sans font-bold text-blue-900 dark:text-blue-300">
                                      {group.sellInCount} Sell In
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-3 pl-9 sm:pl-0 sm:justify-end shrink-0">
                            <div className="text-left sm:text-right">
                              <div className="font-mono text-xs sm:text-sm font-extrabold text-orange-700 dark:text-amber-400 tabular-nums whitespace-nowrap">
                                {formatRupiah(group.totalAmount)}
                              </div>
                              <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                {isDateOpen ? 'Tutup Rincian' : 'Lihat Rincian'}
                              </div>
                            </div>
                          </div>
                        </button>

                        {isDateOpen && (
                          <div className="border-t border-orange-200/80 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-1.5 sm:px-3.5 sm:py-2 divide-y divide-slate-100 dark:divide-slate-800">
                            {group.items.map((s) => {
                              const isSellIn = (s.transactionType || 'sell_in') === 'sell_in';
                              const isCarton =
                                (s.orderUnit === 'ctn' || s.orderUnit === 'dus') &&
                                Boolean(s.packsPerCarton && s.packsPerCarton > 0);
                              return (
                                <div key={s.id} className="py-2.5 first:pt-1.5 last:pb-1.5">
                                  <div className="flex items-start justify-between gap-2.5">
                                    <div className="min-w-0 flex-1">
                                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                        <span className="text-xs sm:text-sm font-bold text-[#0f2447] dark:text-white leading-snug">
                                          {s.productName}
                                        </span>
                                        <span
                                          className={`rounded-md px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 ${
                                            isSellIn
                                              ? 'bg-[#0f2447] text-white dark:bg-blue-900 dark:text-blue-100'
                                              : 'bg-emerald-700 text-white dark:bg-emerald-800 dark:text-emerald-100'
                                          }`}
                                        >
                                          {isSellIn ? 'SELL IN' : 'SELL OUT'}
                                        </span>
                                      </div>
                                      <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                                        <span className="font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap">
                                          {formatLineItemQtyText({
                                            quantity: s.orderQty ?? s.quantity,
                                            productUnit: s.productUnit,
                                            orderUnit: s.orderUnit,
                                            packsPerCarton: s.packsPerCarton,
                                            equivalentPacks: s.orderQty != null ? s.quantity : undefined,
                                          })}
                                        </span>
                                        <span className="font-mono text-slate-600 dark:text-slate-400 tabular-nums whitespace-nowrap">
                                          ×{' '}
                                          {isCarton
                                            ? `${formatRupiah(s.appliedUnitPrice * (s.packsPerCarton || 1))}/ctn`
                                            : `${formatRupiah(s.appliedUnitPrice)}/pack`}
                                        </span>
                                        {s.clientName && (
                                          <>
                                            <span aria-hidden="true" className="text-slate-300">·</span>
                                            <ClickableStoreName
                                              name={s.clientName}
                                              startDate={historyStartDate}
                                              endDate={historyEndDate}
                                              allTime={historyAllTime}
                                              sortOrder={historySortOrder}
                                              className="text-[11px] font-bold truncate max-w-full"
                                            />
                                          </>
                                        )}
                                        {isLeader && s.userName && (
                                          <>
                                            <span aria-hidden="true" className="text-slate-300">·</span>
                                            <ClickableEmployeeName
                                              userId={s.userId}
                                              name={s.userName}
                                              startDate={historyStartDate}
                                              endDate={historyEndDate}
                                              allTime={historyAllTime}
                                              sortOrder={historySortOrder}
                                              className="text-[11px] font-bold"
                                            />
                                          </>
                                        )}
                                      </div>
                                      {s.notes && (
                                        <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                                          {s.notes}
                                        </p>
                                      )}
                                    </div>
                                    <div className="text-right shrink-0">
                                      <div className="font-mono text-xs sm:text-sm font-extrabold text-orange-700 dark:text-amber-400 tabular-nums whitespace-nowrap">
                                        {formatRupiah(s.totalAmount)}
                                      </div>
                                      <div className="text-[10px] sm:text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                                        {formatTimeWIB(s.reportedAt)}
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* 3. Riwayat Laporan Sales Representatif (Penawaran / PO / NOO) */}
          {!collapsedHistory.salesRep && (
          <section className="rounded-2xl border border-blue-200 dark:border-blue-900/60 bg-white dark:bg-[#111827] shadow-xs p-3.5 sm:p-4">
            <div className="mb-3 flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-900 text-white shrink-0">
                  <Briefcase className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <h2 className="text-sm sm:text-base font-extrabold text-[#0f2447] dark:text-white">
                    Riwayat Laporan Sales Representatif (Penawaran / PO / NOO)
                  </h2>
                  <span className="font-mono text-[11px] sm:text-xs font-bold text-slate-600 dark:text-slate-400 tabular-nums whitespace-nowrap">
                    · {sortedHistory.salesRepReports.length} laporan
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => toggleHistorySection('salesRep')}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:border-orange-400 hover:text-orange-700 whitespace-nowrap shrink-0 transition cursor-pointer"
              >
                <span>Tutup</span>
                <ChevronUp className="h-3.5 w-3.5" />
              </button>
            </div>

            {!sortedHistory.salesRepReports.length ? (
                <p className="text-xs sm:text-sm text-slate-500">
                  Belum ada laporan Penawaran, PO, atau NOO pada rentang waktu ini.
                </p>
              ) : (
                <div className="grid gap-2.5 md:grid-cols-2">
                  {sortedHistory.salesRepReports.map((sr) => (
                    <div
                      key={sr.id}
                      className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="text-xs sm:text-sm font-extrabold text-slate-950 leading-snug truncate">
                            <ClickableStoreName
                              name={sr.subType === 'noo' ? sr.outletName : sr.clientName}
                              customerId={sr.customerId ?? undefined}
                              startDate={historyStartDate}
                              endDate={historyEndDate}
                              allTime={historyAllTime}
                              sortOrder={historySortOrder}
                              className="text-xs sm:text-sm font-extrabold truncate max-w-full"
                            />
                          </h3>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-600">
                            {isLeader && sr.userName && (
                              <>
                                <ClickableEmployeeName
                                  userId={sr.userId}
                                  name={sr.userName}
                                  startDate={historyStartDate}
                                  endDate={historyEndDate}
                                  allTime={historyAllTime}
                                  sortOrder={historySortOrder}
                                  className="text-[11px] font-bold"
                                />
                                <span aria-hidden="true" className="text-slate-300">·</span>
                              </>
                            )}
                            <span className="font-extrabold text-slate-900">
                              {sr.subType === 'po'
                                ? 'PO'
                                : sr.subType === 'noo'
                                ? 'NOO'
                                : 'Penawaran'}
                            </span>
                            {sr.subType === 'po' && (
                              <>
                                <span aria-hidden="true" className="text-slate-300">·</span>
                                <span className="font-extrabold text-blue-800">Sell In</span>
                              </>
                            )}
                            {getManagementCreatorBadgeLabel(sr.userRole || user.role) && (
                              <span className="rounded px-1.5 py-0.5 text-[9px] font-extrabold whitespace-nowrap shrink-0 border border-indigo-300 bg-indigo-50 text-indigo-900">
                                {getManagementCreatorBadgeLabel(sr.userRole || user.role)}
                              </span>
                            )}
                            {sr.subType === 'po' && sr.customerAreaName && (
                              <>
                                <span aria-hidden="true" className="text-slate-300">·</span>
                                <span>{sr.customerAreaName}</span>
                              </>
                            )}
                            {sr.subType === 'po' && sr.customerCode && (
                              <>
                                <span aria-hidden="true" className="text-slate-300">·</span>
                                <span className="font-mono text-slate-500">{sr.customerCode}</span>
                              </>
                            )}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          {sr.subType === 'po' && (
                            <div className="font-mono text-xs sm:text-sm font-extrabold tabular-nums whitespace-nowrap text-orange-700">
                              {formatRupiah(sr.poTotalAmount)}
                            </div>
                          )}
                          <div className="font-mono text-[10px] sm:text-[11px] tabular-nums whitespace-nowrap text-slate-500">
                            {formatHistoryTs(sr.reportedAt)}
                          </div>
                        </div>
                      </div>

                      {sr.subType === 'po' && (sr.customerPhone || sr.customerAddress) && (
                        <div className="text-[11px] text-slate-600 leading-snug">
                          {sr.customerPhone && <span className="font-mono">{sr.customerPhone}</span>}
                          {sr.customerPhone && sr.customerAddress ? ' · ' : ''}
                          {sr.customerAddress}
                        </div>
                      )}

                      {sr.subType === 'po' && sr.poItems.length > 0 && (
                        <div className="space-y-0.5 border-t border-slate-200/80 pt-1.5">
                          {sr.poItems.map((it, idx) => (
                            <div
                              key={idx}
                              className="flex items-baseline justify-between gap-2 text-[11px] text-slate-700"
                            >
                              <span className="min-w-0 truncate">
                                {it.productName}{' '}
                                <span className="font-mono font-bold text-slate-900">
                                  ({formatLineItemQtyText(it)})
                                </span>
                              </span>
                              <span className="font-mono font-semibold text-slate-800 tabular-nums shrink-0 whitespace-nowrap">
                                {formatRupiah(it.totalAmount)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {sr.subType === 'penawaran' && (
                        <div className="text-xs text-slate-700 leading-snug">
                          <strong className="text-blue-900">{sr.offerStatus}:</strong> {sr.offerNotes}
                          {sr.followUpDate ? ` · Follow-Up: ${formatDateID(sr.followUpDate)}` : ''}
                        </div>
                      )}

                      {sr.subType === 'noo' && (
                        <div className="text-[11px] text-slate-700 space-y-0.5">
                          <div>
                            {sr.outletType}
                            {sr.outletOwner ? ` · ${sr.outletOwner}` : ''}
                            {sr.outletPhone ? ` (${sr.outletPhone})` : ''}
                          </div>
                          {sr.outletAddress && <div>Alamat: {sr.outletAddress}</div>}
                          {sr.outletPotential && <div>Potensi: {sr.outletPotential}</div>}
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-0.5">
                            <span
                              className={`font-extrabold ${
                                sr.registrationStatus === 'telah_disetujui'
                                  ? 'text-emerald-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {
                                NOO_REGISTRATION_STATUS_LABELS[
                                  sr.registrationStatus === 'telah_disetujui'
                                    ? 'telah_disetujui'
                                    : 'sedang_proses_registrasi'
                                ]
                              }
                            </span>
                            <span aria-hidden="true" className="text-slate-300">·</span>
                            <span className="font-mono text-[10px] text-slate-600">
                              Form {sr.formFilled ? '✓' : '—'} · KTP {sr.ktpCompleted ? '✓' : '—'} · NPWP{' '}
                              {sr.npwpCompleted ? '✓' : '—'} · SIUP {sr.siupCompleted ? '✓' : '—'}
                            </span>
                          </div>
                        </div>
                      )}

                      {sr.notes && (
                        <div className="text-[11px] text-slate-600">
                          <strong>Catatan:</strong> {sr.notes}
                        </div>
                      )}
                      {sr.fieldNotes && (
                        <div className="text-[11px] text-amber-900 bg-amber-50/80 rounded-lg px-2 py-1 border border-amber-200">
                          <strong>Catatan Lapangan:</strong> {sr.fieldNotes}
                        </div>
                      )}

                      {(sr.photos.length > 0 ||
                        (sr.adminAttachments?.length ?? 0) > 0 ||
                        (sr.lat !== null && sr.lng !== null)) && (
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <div className="flex flex-wrap gap-1.5">
                            {sr.photos.map((ph, idx) => (
                              <button
                                key={idx}
                                type="button"
                                onClick={() =>
                                  onOpenPhoto({
                                    url: ph.photoUrl,
                                    title: `${sr.userName ? `${sr.userName} · ` : ''}${sr.subType.toUpperCase()} · ${sr.outletName || sr.clientName}`,
                                    subtitle: formatDateTimeWIB(ph.capturedAt),
                                    notes: sr.fieldNotes || sr.notes,
                                    lat: sr.lat ?? undefined,
                                    lng: sr.lng ?? undefined,
                                  })
                                }
                                className="h-10 w-10 overflow-hidden rounded-lg border border-slate-300 bg-black"
                              >
                                <img
                                  src={ph.photoUrl}
                                  alt="Foto Sales Rep"
                                  loading="lazy"
                                  className="h-full w-full object-cover"
                                />
                              </button>
                            ))}
                            {sr.adminAttachments?.map((att) => (
                              <button
                                key={`att-${att.id}`}
                                type="button"
                                onClick={() =>
                                  onOpenPhoto({
                                    url: att.photoUrl,
                                    title: `Lampiran Admin · ${sr.outletName || sr.clientName}`,
                                    subtitle: formatDateTimeWIB(att.createdAt),
                                    notes: att.note || `Diunggah oleh ${att.uploadedByName}`,
                                  })
                                }
                                className="h-10 w-10 overflow-hidden rounded-lg border-2 border-amber-500"
                              >
                                <img
                                  src={att.photoUrl}
                                  alt="Lampiran Admin"
                                  loading="lazy"
                                  className="h-full w-full object-cover"
                                />
                              </button>
                            ))}
                          </div>
                          {sr.lat !== null && sr.lng !== null && (
                            <a
                              href={`https://www.google.com/maps?q=${sr.lat},${sr.lng}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-900 hover:underline whitespace-nowrap"
                            >
                              <ExternalLink className="h-3 w-3" />
                              <span>Lokasi GPS</span>
                            </a>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
          </section>
          )}

          {/* 4. Riwayat Laporan Harian (SPG/SPB / SMD / Event) */}
          {!collapsedHistory.daily && (
          <section className="rounded-2xl border border-amber-300 dark:border-amber-800/70 bg-white dark:bg-[#111827] shadow-xs p-3.5 sm:p-4">
            <div className="mb-3 flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-400 text-[#0f2447] shrink-0">
                  <ClipboardList className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <h2 className="text-sm sm:text-base font-extrabold text-[#0f2447] dark:text-white">
                    Riwayat Laporan Harian (SPG/SPB / SMD / Event)
                  </h2>
                  <span className="font-mono text-[11px] sm:text-xs font-bold text-slate-600 dark:text-slate-400 tabular-nums whitespace-nowrap">
                    · {sortedHistory.dailyReports.length} laporan
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => toggleHistorySection('daily')}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:border-orange-400 hover:text-orange-700 whitespace-nowrap shrink-0 transition cursor-pointer"
              >
                <span>Tutup</span>
                <ChevronUp className="h-3.5 w-3.5" />
              </button>
            </div>

            {!sortedHistory.dailyReports.length ? (
                <p className="text-xs sm:text-sm text-slate-500">
                  Belum ada laporan harian terstruktur pada rentang waktu ini.
                </p>
              ) : (
                <div className="grid gap-2.5 md:grid-cols-2">
                  {sortedHistory.dailyReports.map((dr) => {
                    const drTx =
                      dr.transactionType ||
                      (dr.reportType === 'spg_stay' || dr.reportType === 'event' ? 'sell_out' : '');
                    return (
                      <div
                        key={dr.id}
                        className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-1.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h3 className="text-xs sm:text-sm font-extrabold text-slate-950 leading-snug truncate">
                              <ClickableStoreName
                                name={dr.reportType === 'event' ? dr.eventName : dr.clientName}
                                startDate={historyStartDate}
                                endDate={historyEndDate}
                                allTime={historyAllTime}
                                sortOrder={historySortOrder}
                                className="text-xs sm:text-sm font-extrabold truncate max-w-full"
                              />
                            </h3>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-600">
                              {isLeader && dr.userName && (
                                <>
                                  <ClickableEmployeeName
                                    userId={dr.userId}
                                    name={dr.userName}
                                    startDate={historyStartDate}
                                    endDate={historyEndDate}
                                    allTime={historyAllTime}
                                    sortOrder={historySortOrder}
                                    className="text-[11px] font-bold"
                                  />
                                  <span aria-hidden="true" className="text-slate-300">·</span>
                                </>
                              )}
                              <span className="font-extrabold text-slate-900">
                                {reportTypeLabel(dr.reportType)}
                              </span>
                              {(drTx === 'sell_in' || drTx === 'mixed') && (
                                <>
                                  <span aria-hidden="true" className="text-slate-300">·</span>
                                  <span className="font-extrabold text-blue-800">Sell In</span>
                                </>
                              )}
                              {(drTx === 'sell_out' || drTx === 'mixed') && (
                                <>
                                  <span aria-hidden="true" className="text-slate-300">·</span>
                                  <span className="font-extrabold text-emerald-800">Sell Out</span>
                                </>
                              )}
                              {dr.totalQty > 0 && (
                                <>
                                  <span aria-hidden="true" className="text-slate-300">·</span>
                                  <span className="font-mono font-semibold text-slate-700 tabular-nums">
                                    {dr.totalQty} pack
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="font-mono text-xs sm:text-sm font-extrabold tabular-nums whitespace-nowrap text-orange-700">
                              {formatRupiah(
                                dr.reportType === 'event'
                                  ? dr.realizedSalesAmount
                                  : dr.totalSalesAmount
                              )}
                            </div>
                            <div className="font-mono text-[10px] sm:text-[11px] tabular-nums whitespace-nowrap text-slate-500">
                              {formatHistoryTs(dr.reportedAt)}
                            </div>
                          </div>
                        </div>

                        {dr.salesItems.length > 0 && (
                          <div className="space-y-0.5 border-t border-slate-200/80 pt-1.5">
                            {dr.salesItems.map((it, idx) => (
                              <div
                                key={idx}
                                className="flex items-baseline justify-between gap-2 text-[11px] text-slate-700"
                              >
                                <span className="min-w-0 truncate">
                                  {it.productName}{' '}
                                  <span className="font-mono font-bold text-slate-900">
                                    ({formatLineItemQtyText(it)})
                                  </span>
                                  {drTx === 'mixed' && (
                                    <span
                                      className={`ml-1 font-bold ${
                                        it.transactionType === 'sell_in'
                                          ? 'text-blue-800'
                                          : 'text-emerald-800'
                                      }`}
                                    >
                                      · {it.transactionType === 'sell_in' ? 'In' : 'Out'}
                                    </span>
                                  )}
                                </span>
                                <span className="font-mono font-semibold text-slate-800 tabular-nums shrink-0 whitespace-nowrap">
                                  {formatRupiah(it.totalAmount)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}

                        {dr.offerNotes && (
                          <div className="text-[11px] text-slate-700">
                            <strong>Penawaran:</strong> {dr.offerNotes}
                          </div>
                        )}
                        {dr.notes && (
                          <div className="text-[11px] text-slate-600">
                            <strong>Catatan:</strong> {dr.notes}
                          </div>
                        )}
                        {dr.fieldNotes && (
                          <div className="text-[11px] text-amber-900 bg-amber-50/80 rounded-lg px-2 py-1 border border-amber-200">
                            <strong>Catatan Lapangan:</strong> {dr.fieldNotes}
                          </div>
                        )}

                        {dr.reportType === 'event' && (
                          <div className="text-[11px] text-slate-700 space-y-0.5 border-t border-slate-200/80 pt-1.5">
                            <div>
                              Target / Realisasi: {formatRupiah(dr.targetSalesAmount)} /{' '}
                              <strong className="font-mono">
                                {formatRupiah(dr.realizedSalesAmount)}
                              </strong>
                            </div>
                            <div>
                              Pengunjung: {dr.realizedVisitors}/{dr.targetVisitors} · Biaya:{' '}
                              <strong className="font-mono">{formatRupiah(dr.totalExpense)}</strong>
                            </div>
                            {dr.obstacles && <div>Kendala: {dr.obstacles}</div>}
                            {dr.suggestions && <div>Saran: {dr.suggestions}</div>}
                          </div>
                        )}

                        {(dr.photos.length > 0 ||
                          (dr.adminAttachments?.length ?? 0) > 0 ||
                          (dr.lat !== null && dr.lng !== null)) && (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <div className="flex flex-wrap gap-1.5">
                              {dr.photos.map((ph) => (
                                <button
                                  key={ph.id}
                                  type="button"
                                  onClick={() =>
                                    onOpenPhoto({
                                      url: ph.photoUrl,
                                      title: `${dr.userName ? `${dr.userName} · ` : ''}${reportTypeLabel(dr.reportType)} · ${
                                        dr.reportType === 'event' ? dr.eventName : dr.clientName
                                      }`,
                                      subtitle: `${
                                        ph.photoKind === 'transaction_proof'
                                          ? 'Bukti Transaksi'
                                          : 'Foto Kegiatan'
                                      } · ${formatDateTimeWIB(ph.capturedAt)}`,
                                      notes: dr.fieldNotes || dr.notes,
                                      lat: dr.lat ?? undefined,
                                      lng: dr.lng ?? undefined,
                                    })
                                  }
                                  className="h-10 w-10 overflow-hidden rounded-lg border border-slate-300 bg-black"
                                >
                                  <img
                                    src={ph.photoUrl}
                                    alt="Foto kegiatan"
                                    loading="lazy"
                                    className="h-full w-full object-cover"
                                  />
                                </button>
                              ))}
                              {dr.adminAttachments?.map((att) => (
                                <button
                                  key={`att-${att.id}`}
                                  type="button"
                                  onClick={() =>
                                    onOpenPhoto({
                                      url: att.photoUrl,
                                      title: `Lampiran Admin · ${dr.eventName || dr.clientName}`,
                                      subtitle: formatDateTimeWIB(att.createdAt),
                                      notes: att.note || `Diunggah oleh ${att.uploadedByName}`,
                                    })
                                  }
                                  className="h-10 w-10 overflow-hidden rounded-lg border-2 border-amber-500"
                                >
                                  <img
                                    src={att.photoUrl}
                                    alt="Lampiran Admin"
                                    loading="lazy"
                                    className="h-full w-full object-cover"
                                  />
                                </button>
                              ))}
                            </div>
                            {dr.lat !== null && dr.lng !== null && (
                              <a
                                href={`https://www.google.com/maps?q=${dr.lat},${dr.lng}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-900 hover:underline whitespace-nowrap"
                              >
                                <ExternalLink className="h-3 w-3" />
                                <span>Lokasi GPS</span>
                              </a>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
          </section>
          )}

          {/* 5. Riwayat Penagihan Kolektor */}
          {!collapsedHistory.collector && (
          <section className="rounded-2xl border border-teal-200 dark:border-teal-900/60 bg-white dark:bg-[#111827] shadow-xs p-3.5 sm:p-4">
            <div className="mb-3 flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-800 text-amber-200 shrink-0">
                  <CreditCard className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <h2 className="text-sm sm:text-base font-extrabold text-[#0f2447] dark:text-white">
                    Riwayat Penagihan Kolektor
                  </h2>
                  <span className="font-mono text-[11px] sm:text-xs font-bold text-slate-600 dark:text-slate-400 tabular-nums whitespace-nowrap">
                    · {sortedHistory.collectionReports.length} kunjungan
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => toggleHistorySection('collector')}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:border-orange-400 hover:text-orange-700 whitespace-nowrap shrink-0 transition cursor-pointer"
              >
                <span>Tutup</span>
                <ChevronUp className="h-3.5 w-3.5" />
              </button>
            </div>

            {!sortedHistory.collectionReports.length ? (
                <p className="text-xs sm:text-sm text-slate-500">
                  Belum ada riwayat penagihan kolektor pada rentang waktu ini.
                </p>
              ) : (
                <div className="grid gap-2.5 md:grid-cols-2">
                  {sortedHistory.collectionReports.map((cr) => (
                    <div
                      key={cr.id}
                      className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3"
                    >
                      {cr.photoUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenPhoto({
                              url: cr.photoUrl,
                              title: `${cr.userName ? `${cr.userName} · ` : ''}${cr.customerName} · ${cr.invoiceNumber}`,
                              subtitle: `${cr.visitStatus} · Tertagih ${formatRupiah(cr.collectedAmount)}`,
                              notes: cr.fieldNotes || cr.notes || cr.reason,
                              lat: cr.lat ?? undefined,
                              lng: cr.lng ?? undefined,
                            })
                          }
                          className="h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-slate-300 bg-black"
                        >
                          <img
                            src={cr.photoUrl}
                            alt={cr.customerName}
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                        </button>
                      )}
                      <div className="min-w-0 flex-1 text-xs space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs sm:text-sm font-extrabold text-slate-950 truncate">
                              <ClickableStoreName
                                name={cr.customerName}
                                customerId={cr.customerId ?? undefined}
                                startDate={historyStartDate}
                                endDate={historyEndDate}
                                allTime={historyAllTime}
                                sortOrder={historySortOrder}
                                className="text-xs sm:text-sm font-extrabold truncate max-w-full"
                              />
                            </div>
                            <div className="font-mono text-[11px] text-slate-600 truncate">
                              {isLeader && cr.userName && (
                                <>
                                  <ClickableEmployeeName
                                    userId={cr.userId}
                                    name={cr.userName}
                                    startDate={historyStartDate}
                                    endDate={historyEndDate}
                                    allTime={historyAllTime}
                                    sortOrder={historySortOrder}
                                    className="font-sans text-[11px] font-bold"
                                  />
                                  <span className="mx-1 text-slate-300">·</span>
                                </>
                              )}
                              {cr.invoiceNumber} · {cr.paymentMethod}
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="text-[11px] font-extrabold text-orange-700 whitespace-nowrap">
                              {cr.visitStatus}
                            </div>
                            <div className="font-mono text-[10px] text-slate-500 tabular-nums whitespace-nowrap">
                              {formatHistoryTs(cr.visitedAt)}
                            </div>
                          </div>
                        </div>
                        <div className="font-mono text-[11px] tabular-nums">
                          Tertagih:{' '}
                          <strong className="text-emerald-700">
                            {formatRupiah(cr.collectedAmount)}
                          </strong>{' '}
                          · Sisa: <strong>{formatRupiah(cr.remainingAmount)}</strong>
                        </div>
                        {cr.promiseDate && (
                          <div className="text-[11px] text-amber-800 font-semibold">
                            Janji Bayar: {formatDateID(cr.promiseDate)}
                          </div>
                        )}
                        {(cr.reason || cr.notes) && (
                          <div className="text-[11px] text-slate-600 leading-snug">
                            {cr.reason ? `[${cr.reason}] ` : ''}
                            {cr.notes}
                          </div>
                        )}
                        {cr.fieldNotes && (
                          <div className="text-[11px] text-amber-900 bg-amber-50/80 rounded-lg px-2 py-1 border border-amber-200">
                            <strong>Catatan Lapangan:</strong> {cr.fieldNotes}
                          </div>
                        )}
                        {((cr.adminAttachments && cr.adminAttachments.length > 0) ||
                          (cr.lat !== null && cr.lng !== null)) && (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                            <div className="flex flex-wrap gap-1.5">
                              {cr.adminAttachments?.map((att) => (
                                <button
                                  key={`att-${att.id}`}
                                  type="button"
                                  onClick={() =>
                                    onOpenPhoto({
                                      url: att.photoUrl,
                                      title: `Lampiran Admin · ${cr.customerName}`,
                                      subtitle: formatDateTimeWIB(att.createdAt),
                                      notes: att.note || `Diunggah oleh ${att.uploadedByName}`,
                                    })
                                  }
                                  className="h-8 w-8 overflow-hidden rounded-md border-2 border-amber-500"
                                >
                                  <img
                                    src={att.photoUrl}
                                    alt="Lampiran Admin"
                                    loading="lazy"
                                    className="h-full w-full object-cover"
                                  />
                                </button>
                              ))}
                            </div>
                            {cr.lat !== null && cr.lng !== null && (
                              <a
                                href={`https://www.google.com/maps?q=${cr.lat},${cr.lng}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-900 hover:underline whitespace-nowrap"
                              >
                                <ExternalLink className="h-3 w-3" />
                                <span>Peta GPS</span>
                              </a>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
          </section>
          )}

          {/* 6. Riwayat Tidak Masuk Kerja */}
          {!collapsedHistory.absence && (
          <section className="rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-white dark:bg-[#111827] shadow-xs p-3.5 sm:p-4">
            <div className="mb-3 flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-rose-700 text-white shrink-0">
                  <CalendarOff className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <h2 className="text-sm sm:text-base font-extrabold text-[#0f2447] dark:text-white">
                    Riwayat Tidak Masuk Kerja (Libur / Sakit / Izin / Cuti)
                  </h2>
                  <span className="font-mono text-[11px] sm:text-xs font-bold text-slate-600 dark:text-slate-400 tabular-nums whitespace-nowrap">
                    · {sortedHistory.absenceReports.length} catatan
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => toggleHistorySection('absence')}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:border-orange-400 hover:text-orange-700 whitespace-nowrap shrink-0 transition cursor-pointer"
              >
                <span>Tutup</span>
                <ChevronUp className="h-3.5 w-3.5" />
              </button>
            </div>

            {!sortedHistory.absenceReports.length ? (
                <p className="text-xs sm:text-sm text-slate-500">
                  Tidak ada catatan Tidak Masuk Kerja pada rentang waktu ini.
                </p>
              ) : (
                <div className="grid gap-2.5 md:grid-cols-2">
                  {sortedHistory.absenceReports.map((ab) => (
                    <div
                      key={ab.id}
                      className="flex items-start gap-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-3"
                    >
                      {ab.photoUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenPhoto({
                              url: ab.photoUrl,
                              title: `${ab.userName || user.fullName} · ${ab.absenceType}`,
                              subtitle: `${formatDateID(ab.startDate)} - ${formatDateID(ab.endDate)}`,
                              notes: ab.fieldNotes || ab.reason,
                            })
                          }
                          className="h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-slate-300 bg-black"
                        >
                          <img
                            src={ab.photoUrl}
                            alt={ab.absenceType}
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                        </button>
                      )}
                      <div className="min-w-0 flex-1 text-xs space-y-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 min-w-0">
                            <span className="text-xs sm:text-sm font-extrabold text-slate-950 dark:text-white">
                              {ab.absenceType}
                            </span>
                            {isLeader && ab.userName && (
                              <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
                                ·{' '}
                                <ClickableEmployeeName
                                  userId={ab.userId}
                                  name={ab.userName}
                                  startDate={historyStartDate}
                                  endDate={historyEndDate}
                                  allTime={historyAllTime}
                                  sortOrder={historySortOrder}
                                  className="text-[11px] font-bold"
                                />
                              </span>
                            )}
                            <span className="font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                              · {formatDateID(ab.startDate)}
                              {ab.endDate !== ab.startDate ? ` s.d. ${formatDateID(ab.endDate)}` : ''}
                            </span>
                          </div>
                          <span className="font-mono text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap shrink-0">
                            {formatHistoryTs(ab.submittedAt)}
                          </span>
                        </div>
                        <AbsenceApprovalStatusBlock report={ab} compact />
                        <div className="text-[11px] sm:text-xs text-slate-700 dark:text-slate-300 leading-snug">
                          {ab.reason}
                        </div>
                        {ab.fieldNotes && (
                          <div className="text-[11px] text-amber-900 dark:text-amber-300 italic">
                            Catatan Lapangan: {ab.fieldNotes}
                          </div>
                        )}
                        {ab.adminAttachments && ab.adminAttachments.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {ab.adminAttachments.map((att) => (
                              <button
                                key={`att-${att.id}`}
                                type="button"
                                onClick={() =>
                                  onOpenPhoto({
                                    url: att.photoUrl,
                                    title: `Lampiran Admin · ${ab.absenceType}`,
                                    subtitle: formatDateTimeWIB(att.createdAt),
                                    notes: att.note || `Diunggah oleh ${att.uploadedByName}`,
                                  })
                                }
                                className="h-8 w-8 overflow-hidden rounded-md border-2 border-amber-500"
                              >
                                <img
                                  src={att.photoUrl}
                                  alt="Lampiran Admin"
                                  loading="lazy"
                                  className="h-full w-full object-cover"
                                />
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
          </section>
          )}

          {isLeader && !collapsedHistory.leaderSpgReports && (
            <section className="rounded-2xl border border-indigo-200 dark:border-indigo-900/60 bg-white dark:bg-[#111827] shadow-xs p-3.5 sm:p-4">
              <div className="mb-3 flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#172554] text-amber-300 shrink-0">
                    <ShieldCheck className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <h2 className="text-sm sm:text-base font-extrabold text-[#0f2447] dark:text-white">
                      Riwayat Laporan Harian Leader SPG
                    </h2>
                    <span className="font-mono text-[11px] sm:text-xs font-bold text-slate-600 dark:text-slate-400 tabular-nums whitespace-nowrap">
                      · {sortedHistory.leaderSpgReports.length} laporan
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => toggleHistorySection('leaderSpgReports')}
                  className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:border-orange-400 hover:text-orange-700 whitespace-nowrap shrink-0 transition cursor-pointer"
                >
                  <span>Tutup</span>
                  <ChevronUp className="h-3.5 w-3.5" />
                </button>
              </div>

              {sortedHistory.leaderSpgReports.length === 0 ? (
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                  Belum ada Laporan Harian Leader SPG pada rentang waktu ini.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {sortedHistory.leaderSpgReports.map((rep) => (
                    <LeaderSpgReportCard
                      key={rep.id}
                      report={rep}
                      currentUser={user}
                      canAsmReview={getRoleRank(user.role) >= 3}
                      onReviewSubmit={async (reportId, status, note) => {
                        await apiFetch(`/api/leader-spg/daily-reports/${reportId}/review`, {
                          method: 'POST',
                          body: JSON.stringify({ status, note }),
                        });
                        setFeedback({
                          type: 'ok',
                          text:
                            status === 'approved'
                              ? 'Laporan Leader SPG disetujui.'
                              : 'Status review ASM diperbarui.',
                        });
                        await loadHistoryData();
                      }}
                      onOpenPhoto={onOpenPhoto}
                    />
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* ==================== TAB: CATATAN & PENGINGAT ==================== */}
      {activeTab === 'tasks' && (
        <EmployeeTasksPanel
          currentUser={user}
          onFeedback={setFeedback}
          onCountsChange={(c) => {
            setTaskBadgeCount(c.jatuhTempoHariIni > 0 ? c.jatuhTempoHariIni : c.aktif);
            setTaskHasDueToday(c.jatuhTempoHariIni > 0);
          }}
        />
      )}

      {/* ==================== TAB: OUTLET NOO (VISIBILITAS HIRARKI KETAT) ==================== */}
      {activeTab === 'noo' && canShowNooTab && (
        <NooOutletsPanel
          currentUser={user}
          onOpenPhoto={onOpenPhoto}
          onFeedback={setFeedback}
        />
      )}

      {/* Mobile Fixed Bottom Thumb Navigation Bar (56px height + safe area) */}
      <nav className="fixed bottom-0 left-0 right-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur-md lg:hidden dark:bg-slate-900/95 dark:border-slate-800 transition-colors duration-150">
        <div
          className="mx-auto grid h-14 max-w-lg items-center pb-safe"
          style={{ gridTemplateColumns: `repeat(${navItems.length}, minmax(0, 1fr))` }}
        >
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex h-full min-w-0 flex-col items-center justify-center gap-0.5 px-0.5 transition ${
                  active
                    ? 'text-orange-600 font-extrabold dark:text-orange-400'
                    : 'text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                {item.icon}
                <span className="max-w-full text-center text-[9px] sm:text-[10px] leading-[1.1] font-bold tracking-tight">
                  {item.mobileLabel || item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Camera Modal (Camera-Only for Check-In / Check-Out) */}
      <CameraCaptureModal
        isOpen={cameraMode.open}
        title={cameraMode.title}
        userName={user.fullName}
        activityLabel={cameraMode.activityLabel}
        gpsPosition={gps.position}
        allowFileUpload={false}
        existingPhotoCountToday={countTodayUploadedPhotos(todayData)}
        onConfirm={handleCameraConfirm}
        onClose={() => setCameraMode((prev) => ({ ...prev, open: false }))}
      />
      {/* Modal Laporan Versi WhatsApp */}
      {showWaReportModal && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/70 p-3 sm:p-6">
          <div className="my-4 w-full max-w-4xl">
            <WhatsAppReportPanel
              viewerRole={user.role}
              viewerAreaName={user.areaName}
              initialStartDate={isLeader ? teamExportStart : undefined}
              initialEndDate={isLeader ? teamExportEnd : undefined}
              initialTransactionType={isLeader ? teamTxFilter : 'all'}
              initialSortBy={isLeader ? teamSortBy : 'latest'}
              onClose={() => setShowWaReportModal(false)}
              onFeedback={setFeedback}
            />
          </div>
        </div>
      )}
      {/* Modal Persetujuan Sakit / Izin untuk Leader/SPV */}
      <AbsenceApprovalModal
        report={absenceApprovalModal?.report || null}
        initialDecision={absenceApprovalModal?.initialDecision || 'approved'}
        onClose={() => setAbsenceApprovalModal(null)}
        onOpenPhoto={onOpenPhoto}
        onProcessed={async (decision, report) => {
          setFeedback({
            type: 'ok',
            text: `Pengajuan ${report.absenceType} atas nama ${report.userName || 'karyawan'} berhasil ${
              decision === 'approved' ? 'disetujui' : 'ditolak'
            }.`,
          });
          await loadWorkspaceData();
        }}
      />
    </div>
  );
};
