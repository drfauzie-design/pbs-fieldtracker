import React, { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { downloadMonitoringExcel } from '../services/excelExport';
import {
  AlertTriangle,
  Archive,
  ArrowUpDown,
  Building2,
  Calendar,
  CalendarOff,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ClipboardList,
  Clock,
  CreditCard,
  Database,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FolderArchive,
  HardDrive,
  Home,
  Image as ImageIcon,
  ImageOff,
  LayoutGrid,
  Map as MapIcon,
  MapPin,
  Megaphone,
  MessageSquare,
  Package,
  Paperclip,
  Pin,
  Plus,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  ShoppingCart,
  SlidersHorizontal,
  Sparkles,
  Store,
  Target,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import {
  AbsenceReport,
  AdminAttachment,
  AdminMonitoringResponse,
  Announcement,
  AnnouncementPriority,
  Area,
  AttachmentTargetType,
  ClosingStatus,
  Customer,
  DailyReportType,
  EmployeeCategory,
  getDefaultCategoryForRole,
  getManagementCreatorBadgeLabel,
  getRoleDisplayLabel,
  getRoleRank,
  getRoleShortBadge,
  Invoice,
  KARYAWAN_CATEGORY_OPTIONS,
  LightboxPhoto,
  MONITORING_SORT_OPTIONS,
  MonitoringSortBy,
  MyTodayResponse,
  NOO_REGISTRATION_STATUS_LABELS,
  NOO_REGISTRATION_STATUS_OPTIONS,
  NooRegistrationStatus,
  Product,
  QuickPeriodMode,
  requiresAbsenceApproval,
  StorageUsageStatus,
  StoreRecapSummaryItem,
  StoreSortBy,
  SubArea,
  TargetProductInfo,
  USER_ROLE_OPTIONS,
  User,
  UserRole,
  WhatsAppRecapMode,
  WhatsAppStoreDetailMode,
} from '../types';
import { apiFetch, getAuthToken } from '../utils/api';
import { useGeolocation } from '../hooks/useGeolocation';
import { useOfflineQueue } from '../hooks/useOfflineQueue';
import { compressImageFileClientSide } from '../utils/watermark';
import { getSupabaseClient, isSupabaseConfigured } from '../services/supabaseClient';
import {
  buildCustomerNameAreaKey,
  buildCustomerNameAreaSubKey,
  calculatePoLineItemWeightGrams,
  countLogicalAttendanceVisits,
  detectQuickPeriodMode,
  formatDateID,
  formatDateTimeWIB,
  formatLineItemQtyText,
  formatOrderItemsQtySummary,
  formatRupiah,
  formatTargetScopeLabel,
  formatTimeForZipFilename,
  formatTimeWIB,
  formatWeightKg,
  formatWeightTons,
  getQuickPeriodRange,
  getTodayDateKeyJakarta,
  gramsToKg,
  gramsToTons,
  normalizeCustomerPhoneComparable,
  parseGramasiGrams,
  phoneToDummyEmailClient,
  resolveProductGramasiGrams,
  sanitizeFilenamePart,
} from '../utils/format';
import {
  getMonitoringSortLabel,
  MonitoringEmployeeSortStat,
  sortEmployeeSummaryRows,
  sortMonitoringRowsByPerson,
} from '../utils/monitoringSort';
import { formatWaQtyText } from '../utils/whatsappReport';
import { AbsenceApprovalModal, AbsenceApprovalStatusBlock, resolveEffectiveApprovalStatus } from './AbsenceApprovalModal';
import { AdminLiveMap } from './AdminLiveMap';
import { AreaRecapSection } from './AreaRecapSection';
import { AttendanceRecapPanel } from './AttendanceRecapPanel';
import { CompanyLogo } from './CompanyLogo';
import { CustomerImportModal } from './CustomerImportModal';
import { ClickableEmployeeName, ClickableStoreName } from './EntityDrilldownContext';
import { EventTeamWorkspacePanel } from './EventTeamWorkspacePanel';
import { FieldComplianceReminderPanel } from './FieldComplianceReminderPanel';
import { FieldWorkspace } from './FieldWorkspace';
import { countReportCriticalIssues, LeaderSpgReportCard } from './LeaderSpgReportPanel';
import { MultiProductTargetPicker } from './MultiProductTargetPicker';
import { NooOutletsPanel } from './NooOutletsPanel';
import { SalesRepPanel } from './SalesRepPanel';
import { SpgSmdChecklistDisplay } from './SpgSmdChecklistCard';
import { SpreadingCustomersPanel } from './SpreadingCustomersPanel';
import { StoreRecapSection } from './StoreRecapSection';
import { TargetEvaluationPanel } from './TargetEvaluationPanel';
import { WhatsAppReportPanel } from './WhatsAppReportPanel';
import {
  CUSTOMER_OUTLET_TYPES,
  downloadCustomerImportTemplate,
} from '../services/customerExcel';

interface AdminDashboardProps {
  currentUser: User;
  logoUrl?: string | null;
  onLogoUpdated: (url: string | null) => void;
  onOpenPhoto: (photo: LightboxPhoto) => void;
}

type AdminTab =
  | 'monitoring'
  | 'attendance_recap'
  | 'users'
  | 'areas'
  | 'products'
  | 'customers'
  | 'spreading_customers'
  | 'noo_outlets'
  | 'targets'
  | 'event_module'
  | 'announcements'
  | 'sales_rep_po'
  | 'my_workspace';

type MonitoringModuleKey =
  | 'area'
  | 'store'
  | 'employee'
  | 'daily'
  | 'leaderSpg'
  | 'salesRep'
  | 'collector'
  | 'absence';

function reportTypeLabel(rt: DailyReportType): string {
  if (rt === 'spg_stay') return 'SPG/SPB';
  if (rt === 'spg_mobile') return 'SMD / Lapangan';
  return 'Event';
}

interface ParsedImportRow {
  rowNum: number;
  sku: string;
  name: string;
  category: string;
  unit: string;
  unitPrice: number;
  packsPerCarton?: number | null;
  gramasiGrams?: number | null;
  error?: string;
  isDuplicateInFile?: boolean;
  existsInDb?: boolean;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  currentUser,
  logoUrl,
  onLogoUpdated,
  onOpenPhoto,
}) => {
  const isSuperAdmin = currentUser.role === 'Super Admin';
  const currentUserRank = getRoleRank(currentUser.role);
  const canManageSubordinateTargets = currentUserRank >= 3;
  const [activeTab, setActiveTab] = useState<AdminTab>('monitoring');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Filters
  const todayKey = getTodayDateKeyJakarta();
  const [isFilterPending, startFilterTransition] = useTransition();
  const [draftStartDate, setDraftStartDate] = useState(todayKey);
  const [draftEndDate, setDraftEndDate] = useState(todayKey);
  const [startDate, setStartDate] = useState(todayKey);
  const [endDate, setEndDate] = useState(todayKey);
  const [filterUserId, setFilterUserId] = useState('');
  const [filterLeaderId, setFilterLeaderId] = useState('');
  const [filterAreaId, setFilterAreaId] = useState('');
  const [filterSubAreaId, setFilterSubAreaId] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterReportType, setFilterReportType] = useState('');
  const [filterRole, setFilterRole] = useState('');
  const [filterTransactionType, setFilterTransactionType] = useState<'all' | 'sell_in' | 'sell_out'>('all');
  const [sortBy, setSortBy] = useState<MonitoringSortBy>('latest');
  const [storeSearch, setStoreSearch] = useState('');
  const [storeSortBy, setStoreSortBy] = useState<StoreSortBy>('sales_desc');
  const [activeMonitoringModule, setActiveMonitoringModule] =
    useState<MonitoringModuleKey | null>(null);
  const [showAllMonitoringModules, setShowAllMonitoringModules] = useState<boolean>(false);
  const monitoringPanelAnchorRef = useRef<HTMLDivElement | null>(null);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [updatingNooId, setUpdatingNooId] = useState<number | null>(null);
  const [showWaReportModal, setShowWaReportModal] = useState(false);
  const [waInitialRecapMode, setWaInitialRecapMode] = useState<WhatsAppRecapMode>('combined');
  const [waInitialAreaId, setWaInitialAreaId] = useState<string>('');
  const [waInitialSubAreaId, setWaInitialSubAreaId] = useState<string>('');
  const [waInitialStoreDetailMode, setWaInitialStoreDetailMode] =
    useState<WhatsAppStoreDetailMode>('detail');
  const [waInitialStoreSearch, setWaInitialStoreSearch] = useState<string>('');
  const [showAllAttendanceRows, setShowAllAttendanceRows] = useState(false);
  const [expandedAttendanceDayKeys, setExpandedAttendanceDayKeys] = useState<Set<string>>(
    () => new Set()
  );
  const toggleAttendanceDay = useCallback((groupKey: string) => {
    setExpandedAttendanceDayKeys((prev) => {
      const next = new Set(prev);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });
  }, []);
  const [activeTargetSettingPanel, setActiveTargetSettingPanel] = useState<
    'global' | 'employee' | null
  >(null);
  const [showAllDailyRows, setShowAllDailyRows] = useState(false);
  const [showAllSalesRepRows, setShowAllSalesRepRows] = useState(false);
  const [expandedSalesRepIds, setExpandedSalesRepIds] = useState<Set<number>>(() => new Set());
  const toggleSalesRepRow = useCallback((id: number) => {
    setExpandedSalesRepIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const [showAllCollectionRows, setShowAllCollectionRows] = useState(false);
  const [showAllAbsenceRows, setShowAllAbsenceRows] = useState(false);
  const [absenceApprovalFilter, setAbsenceApprovalFilter] = useState<
    'all' | 'pending' | 'approved' | 'rejected'
  >('all');
  const [absenceApprovalModal, setAbsenceApprovalModal] = useState<{
    report: AbsenceReport;
    initialDecision: 'approved' | 'rejected';
  } | null>(null);
  const absenceSectionRef = useRef<HTMLElement | null>(null);
  const [showMonitoringFilterBar, setShowMonitoringFilterBar] = useState(false);
  const [collapsedSections, setCollapsedSections] = useState<{
    reminder: boolean;
    area: boolean;
    store: boolean;
    employee: boolean;
    daily: boolean;
    leaderSpg: boolean;
    salesRep: boolean;
    collector: boolean;
    absence: boolean;
  }>({
    reminder: false,
    area: false,
    store: false,
    employee: false,
    daily: false,
    leaderSpg: false,
    salesRep: false,
    collector: false,
    absence: false,
  });

  const activeMonitoringFilterCount = useMemo(() => {
    let count = 0;
    if (filterAreaId) count += 1;
    if (filterSubAreaId) count += 1;
    if (filterLeaderId) count += 1;
    if (filterUserId) count += 1;
    if (filterStatus) count += 1;
    if (filterReportType) count += 1;
    if (filterRole) count += 1;
    if (filterTransactionType !== 'all') count += 1;
    if (sortBy !== 'latest') count += 1;
    return count;
  }, [
    filterAreaId,
    filterSubAreaId,
    filterLeaderId,
    filterUserId,
    filterStatus,
    filterReportType,
    filterRole,
    filterTransactionType,
    sortBy,
  ]);

  const toggleMonitoringSection = useCallback(
    (
      key:
        | 'reminder'
        | 'area'
        | 'store'
        | 'employee'
        | 'daily'
        | 'leaderSpg'
        | 'salesRep'
        | 'collector'
        | 'absence'
    ) => {
      setCollapsedSections((prev) => ({ ...prev, [key]: !prev[key] }));
    },
    []
  );

  const openMonitoringModule = useCallback((key: MonitoringModuleKey) => {
    setShowAllMonitoringModules(false);
    setCollapsedSections((prev) => ({ ...prev, [key]: false }));
    setActiveMonitoringModule((prev) => {
      const next = prev === key ? null : key;
      if (next !== null) {
        window.setTimeout(() => {
          monitoringPanelAnchorRef.current?.scrollIntoView({
            behavior: 'smooth',
            block: 'nearest',
          });
        }, 60);
      }
      return next;
    });
  }, []);

  const closeAllMonitoringModules = useCallback(() => {
    setActiveMonitoringModule(null);
    setShowAllMonitoringModules(false);
  }, []);

  const toggleOpenAllMonitoringModules = useCallback(() => {
    setShowAllMonitoringModules((prev) => {
      const nextOpenAll = !prev;
      if (nextOpenAll) {
        setActiveMonitoringModule(null);
        setCollapsedSections((curr) => ({
          ...curr,
          area: false,
          store: false,
          employee: false,
          daily: false,
          leaderSpg: false,
          salesRep: false,
          collector: false,
          absence: false,
        }));
        window.setTimeout(() => {
          monitoringPanelAnchorRef.current?.scrollIntoView({
            behavior: 'smooth',
            block: 'nearest',
          });
        }, 60);
      }
      return nextOpenAll;
    });
  }, []);

  // Data
  const [monitoring, setMonitoring] = useState<AdminMonitoringResponse | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [areas, setAreas] = useState<Area[]>([]);
  const [subAreas, setSubAreas] = useState<SubArea[]>([]);
  const [subAreaFilterParentId, setSubAreaFilterParentId] = useState('');
  const [loadingAreas, setLoadingAreas] = useState(false);
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [settingsData, setSettingsData] = useState<{
    settings: {
      allowPriceAdjustment: boolean;
      globalTargetPeriod: 'harian' | 'mingguan' | 'bulanan';
      globalTargetAmount: number;
      globalTargetQty: number;
      globalTargetTons?: number;
      closingReminderDays?: number;
      storageQuotaMb?: number;
    };
    storageStatus?: StorageUsageStatus;
    closingStatus?: ClosingStatus;
    employeeTargets: Array<{
      id: number;
      userId: number;
      userName: string;
      userRole: UserRole;
      employeeCategory?: EmployeeCategory;
      areaName?: string;
      period: 'harian' | 'mingguan' | 'bulanan';
      transactionType?: 'all' | 'sell_in' | 'sell_out';
      targetAmount: number;
      targetQty: number;
      targetTons?: number;
      productId: number | null;
      productIds?: number[];
      targetProducts?: TargetProductInfo[];
      productName: string | null;
      productSku: string | null;
      productUnit: string | null;
      category: string | null;
      actualAmount: number;
      actualQty: number;
      actualGrams?: number;
      actualKg?: number;
      actualTons?: number;
      pctAmount?: number | null;
      pctQty?: number | null;
      pctTonnage?: number | null;
      effectivePct?: number;
      isAchieved?: boolean;
    }>;
    manageableEmployees?: Array<{
      id: number;
      fullName: string;
      role: UserRole;
      employeeCategory: EmployeeCategory;
      areaId: number | null;
      areaName: string;
      isActive: boolean;
    }>;
    categories: string[];
    leaderAreaMissing?: boolean;
  } | null>(null);

  const [loadingMonitoring, setLoadingMonitoring] = useState(true);
  const [zipping, setZipping] = useState(false);
  const [purgeModalMode, setPurgeModalMode] = useState<'photos_only' | 'all' | null>(null);
  const [purging, setPurging] = useState(false);
  const [confirmItemDelete, setConfirmItemDelete] = useState<{
    mode: 'photo' | 'data';
    targetType: AttachmentTargetType;
    targetId: number;
    label: string;
    photoCount: number;
  } | null>(null);
  const [deletingItemAction, setDeletingItemAction] = useState(false);

  // Master Area Modal state
  const [areaModalOpen, setAreaModalOpen] = useState(false);
  const [editingArea, setEditingArea] = useState<Area | null>(null);
  const [areaCode, setAreaCode] = useState('');
  const [areaName, setAreaName] = useState('');
  const [areaDesc, setAreaDesc] = useState('');
  const [areaActive, setAreaActive] = useState(true);
  const [savingArea, setSavingArea] = useState(false);
  const [deletingAreaId, setDeletingAreaId] = useState<number | null>(null);
  const [confirmDeleteArea, setConfirmDeleteArea] = useState<Area | null>(null);

  // Master Sub Area Modal state
  const [subAreaModalOpen, setSubAreaModalOpen] = useState(false);
  const [editingSubArea, setEditingSubArea] = useState<SubArea | null>(null);
  const [saAreaId, setSaAreaId] = useState('');
  const [saCode, setSaCode] = useState('');
  const [saName, setSaName] = useState('');
  const [saDesc, setSaDesc] = useState('');
  const [saActive, setSaActive] = useState(true);
  const [savingSubArea, setSavingSubArea] = useState(false);
  const [deletingSubAreaId, setDeletingSubAreaId] = useState<number | null>(null);
  const [confirmDeleteSubArea, setConfirmDeleteSubArea] = useState<SubArea | null>(null);

  // User Modal state
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [uName, setUName] = useState('');
  const [uPhone, setUPhone] = useState('');
  const [uPassword, setUPassword] = useState('');
  const [uRole, setURole] = useState<UserRole>('Karyawan');
  const [uCategory, setUCategory] = useState<EmployeeCategory>('Sales Representatif');
  const [uLeaderId, setULeaderId] = useState('');
  const [uAreaIds, setUAreaIds] = useState<string[]>([]);
  const [uSubAreaId, setUSubAreaId] = useState('');
  const [showQuickAreaInput, setShowQuickAreaInput] = useState(false);
  const [quickAreaName, setQuickAreaName] = useState('');
  const [savingQuickArea, setSavingQuickArea] = useState(false);
  const [uActive, setUActive] = useState(true);
  const [savingUser, setSavingUser] = useState(false);

  // Admin Form Attachment Modal state
  const [attachmentTarget, setAttachmentTarget] = useState<{
    targetType: AttachmentTargetType;
    targetId: number;
    title: string;
  } | null>(null);
  const [attStagedFiles, setAttStagedFiles] = useState<Array<{ name: string; dataUrl: string }>>([]);
  const [attNote, setAttNote] = useState('');
  const [savingAtt, setSavingAtt] = useState(false);
  const attFileInputRef = useRef<HTMLInputElement | null>(null);

  // Customer & Invoice Modal states
  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [customerImportModalOpen, setCustomerImportModalOpen] = useState(false);
  const [customerTableSearch, setCustomerTableSearch] = useState('');
  const [customerTableAreaFilter, setCustomerTableAreaFilter] = useState('');
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [cCode, setCCode] = useState('');
  const [cName, setCName] = useState('');
  const [cPhone, setCPhone] = useState('');
  const [cAddress, setCAddress] = useState('');
  const [cAreaId, setCAreaId] = useState('');
  const [cSubAreaId, setCSubAreaId] = useState('');
  const [cOutletType, setCOutletType] = useState('');
  const [cTerminDays, setCTerminDays] = useState('');
  const [cCreditLimit, setCCreditLimit] = useState('');
  const [cActive, setCActive] = useState(true);
  const [savingCustomer, setSavingCustomer] = useState(false);
  const savingCustomerRef = useRef(false);
  const [customerModalError, setCustomerModalError] = useState<string | null>(null);
  const [confirmDeleteCustomer, setConfirmDeleteCustomer] = useState<Customer | null>(null);
  const [deletingCustomer, setDeletingCustomer] = useState(false);
  const deletingCustomerRef = useRef(false);
  const [deleteCustomerError, setDeleteCustomerError] = useState<string | null>(null);
  const [deleteCustomerNeedsDeactivate, setDeleteCustomerNeedsDeactivate] = useState(false);

  const [invoiceModalOpen, setInvoiceModalOpen] = useState(false);
  const [editingInvoice, setEditingInvoice] = useState<Invoice | null>(null);
  const [iCustomerId, setICustomerId] = useState('');
  const [iNumber, setINumber] = useState('');
  const [iTotalAmount, setITotalAmount] = useState('');
  const [iPaidAmount, setIPaidAmount] = useState('0');
  const [iDueDate, setIDueDate] = useState('');
  const [iNotes, setINotes] = useState('');
  const [savingInvoice, setSavingInvoice] = useState(false);

  // Product Manual Modal & Excel Import Preview
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [pSku, setPSku] = useState('');
  const [pName, setPName] = useState('');
  const [pCategory, setPCategory] = useState('Sembako');
  const [pUnit, setPUnit] = useState('pcs');
  const [pPrice, setPPrice] = useState('');
  const [pPacksPerCarton, setPPacksPerCarton] = useState('');
  const [pGramasi, setPGramasi] = useState('');
  const [pActive, setPActive] = useState(true);
  const [savingProduct, setSavingProduct] = useState(false);

  const excelInputRef = useRef<HTMLInputElement | null>(null);
  const [importPreview, setImportPreview] = useState<ParsedImportRow[] | null>(null);
  const [importFileName, setImportFileName] = useState('');
  const [importMode, setImportMode] = useState<'skip' | 'update'>('update');
  const [importingProducts, setImportingProducts] = useState(false);
  const [importSummary, setImportSummary] = useState<{
    fileName: string;
    totalRows: number;
    inserted: number;
    updated: number;
    skipped: number;
    failed: number;
  } | null>(null);

  // Product Filter & Bulk Selection state
  const [productSearch, setProductSearch] = useState('');
  const [productFilterCategory, setProductFilterCategory] = useState('');
  const [productFilterStatus, setProductFilterStatus] = useState<'all' | 'active' | 'inactive'>('all');
  const [selectedProductIds, setSelectedProductIds] = useState<number[]>([]);
  const [showDeleteProductsModal, setShowDeleteProductsModal] = useState(false);
  const [deletingProducts, setDeletingProducts] = useState(false);
  const selectAllProductsRef = useRef<HTMLInputElement | null>(null);

  // Target & Settings form state
  const [gPeriod, setGPeriod] = useState<'harian' | 'mingguan' | 'bulanan'>('bulanan');
  const [gAmount, setGAmount] = useState('50000000');
  const [gQty, setGQty] = useState('500');
  const [gTons, setGTons] = useState('0');
  const [gClosingDays, setGClosingDays] = useState('5');
  const [gStorageQuotaMb, setGStorageQuotaMb] = useState('1000');
  const [allowPriceAdj, setAllowPriceAdj] = useState(false);
  const [savingGlobal, setSavingGlobal] = useState(false);
  const [targetEvalRefreshKey, setTargetEvalRefreshKey] = useState(0);

  const [editingTargetId, setEditingTargetId] = useState<number | null>(null);
  const [tUserId, setTUserId] = useState('');
  const [tPeriod, setTPeriod] = useState<'harian' | 'mingguan' | 'bulanan'>('bulanan');
  const [tTransactionType, setTTransactionType] = useState<'all' | 'sell_in' | 'sell_out'>('all');
  const [tAmount, setTAmount] = useState('');
  const [tQty, setTQty] = useState('');
  const [tTons, setTTons] = useState('');
  const [tScopeType, setTScopeType] = useState<'all' | 'product' | 'category'>('all');
  const [tProductIds, setTProductIds] = useState<number[]>([]);
  const [tCategory, setTCategory] = useState('');
  const [savingEmpTarget, setSavingEmpTarget] = useState(false);
  const [confirmDeleteTargetId, setConfirmDeleteTargetId] = useState<number | null>(null);
  const [deletingTargetId, setDeletingTargetId] = useState<number | null>(null);

  // Announcements state
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [editingAnnId, setEditingAnnId] = useState<number | null>(null);
  const [annTitle, setAnnTitle] = useState('');
  const [annContent, setAnnContent] = useState('');
  const [annPriority, setAnnPriority] = useState<AnnouncementPriority>('Normal');
  const [annPinned, setAnnPinned] = useState(false);
  const [savingAnn, setSavingAnn] = useState(false);

  // Company Logo Modal state
  const [logoModalOpen, setLogoModalOpen] = useState(false);
  const [logoPreviewDataUrl, setLogoPreviewDataUrl] = useState<string | null>(null);
  const [savingLogo, setSavingLogo] = useState(false);
  const logoFileInputRef = useRef<HTMLInputElement | null>(null);

  const loadMonitoring = useCallback(async (options?: { silent?: boolean }) => {
    const silent = Boolean(options?.silent);
    if (!silent) {
      setLoadingMonitoring(true);
    }
    try {
      const params = new URLSearchParams({
        startDate,
        endDate,
      });
      if (filterUserId) params.set('userId', filterUserId);
      if (filterLeaderId) params.set('leaderId', filterLeaderId);
      if (filterAreaId) params.set('areaId', filterAreaId);
      if (filterSubAreaId) params.set('subAreaId', filterSubAreaId);
      if (filterStatus) params.set('status', filterStatus);
      if (filterReportType) params.set('reportType', filterReportType);
      if (filterRole) params.set('role', filterRole);
      if (filterTransactionType !== 'all') params.set('transactionType', filterTransactionType);
      if (sortBy) params.set('sortBy', sortBy);

      const data = await apiFetch<AdminMonitoringResponse>(
        `/api/admin/monitoring?${params.toString()}`
      );
      setMonitoring(data);
    } catch (err: any) {
      if (!silent) {
        setFeedback({ type: 'err', text: err.message || 'Gagal memuat data monitoring.' });
      }
    } finally {
      if (!silent) {
        setLoadingMonitoring(false);
      }
    }
  }, [
    startDate,
    endDate,
    filterUserId,
    filterLeaderId,
    filterAreaId,
    filterSubAreaId,
    filterStatus,
    filterReportType,
    filterRole,
    filterTransactionType,
    sortBy,
  ]);

  const loadAdminMasterData = useCallback(async () => {
    try {
      if (isSuperAdmin) {
        const [uRes, pRes, stRes, annRes, cRes, iRes, aRes, saRes] = await Promise.all([
          apiFetch<{ users: User[] }>('/api/admin/users'),
          apiFetch<{ products: Product[] }>('/api/products?includeInactive=1'),
          apiFetch<NonNullable<typeof settingsData>>('/api/admin/settings-targets'),
          apiFetch<{ announcements: Announcement[] }>('/api/admin/announcements'),
          apiFetch<{ customers: Customer[] }>('/api/customers?includeInactive=1'),
          apiFetch<{ invoices: Invoice[] }>('/api/invoices'),
          apiFetch<{ areas: Area[] }>('/api/areas?includeInactive=1'),
          apiFetch<{ subAreas: SubArea[] }>('/api/sub-areas?includeInactive=1'),
        ]);
        setUsers(uRes.users);
        setProducts(pRes.products);
        const existingProductIds = new Set(pRes.products.map((p) => p.id));
        setSelectedProductIds((prev) => prev.filter((id) => existingProductIds.has(id)));
        setSettingsData(stRes);
        setAnnouncements(annRes.announcements);
        setCustomers(cRes.customers);
        setInvoices(iRes.invoices);
        setAreas(aRes.areas);
        setSubAreas(saRes.subAreas);
        setGPeriod(stRes.settings.globalTargetPeriod);
        setGAmount(String(stRes.settings.globalTargetAmount));
        setGQty(String(stRes.settings.globalTargetQty));
        setGTons(String(stRes.settings.globalTargetTons ?? 0));
        setGClosingDays(String(stRes.settings.closingReminderDays ?? 5));
        setGStorageQuotaMb(String(stRes.settings.storageQuotaMb ?? 1000));
        setAllowPriceAdj(stRes.settings.allowPriceAdjustment);
      } else {
        const [pRes, stRes, annRes, cRes, iRes, aRes, saRes] = await Promise.all([
          apiFetch<{ products: Product[] }>('/api/products'),
          canManageSubordinateTargets
            ? apiFetch<NonNullable<typeof settingsData>>('/api/admin/settings-targets')
            : Promise.resolve(null),
          apiFetch<{ announcements: Announcement[] }>('/api/announcements'),
          apiFetch<{ customers: Customer[] }>('/api/customers'),
          apiFetch<{ invoices: Invoice[] }>('/api/invoices'),
          apiFetch<{ areas: Area[] }>('/api/areas'),
          apiFetch<{ subAreas: SubArea[] }>('/api/sub-areas'),
        ]);
        setProducts(pRes.products);
        if (stRes) setSettingsData(stRes);
        setAnnouncements(annRes.announcements);
        setCustomers(cRes.customers);
        setInvoices(iRes.invoices);
        setAreas(aRes.areas);
        setSubAreas(saRes.subAreas);
      }
      setTargetEvalRefreshKey((k) => k + 1);
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Gagal memuat data master.' });
    }
  }, [isSuperAdmin, canManageSubordinateTargets]);

  useEffect(() => {
    if (
      !isSuperAdmin &&
      (activeTab === 'users' ||
        activeTab === 'areas' ||
        activeTab === 'products' ||
        activeTab === 'announcements')
    ) {
      setActiveTab('monitoring');
    } else if (activeTab === 'spreading_customers' && currentUserRank < 3) {
      setActiveTab('monitoring');
    }
  }, [isSuperAdmin, currentUserRank, activeTab]);

  // Debounce manual start/end date changes (~250ms) inside non-blocking React transition
  useEffect(() => {
    if (!draftStartDate || !draftEndDate) return;
    if (draftStartDate === startDate && draftEndDate === endDate) return;
    const timer = window.setTimeout(() => {
      const normalizedEnd = draftEndDate < draftStartDate ? draftStartDate : draftEndDate;
      if (normalizedEnd !== draftEndDate) {
        setDraftEndDate(normalizedEnd);
      }
      startFilterTransition(() => {
        setStartDate(draftStartDate);
        setEndDate(normalizedEnd);
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [draftStartDate, draftEndDate, startDate, endDate]);

  // Reset paginated row caps whenever active monitoring filters or sort change
  useEffect(() => {
    setShowAllAttendanceRows(false);
    setShowAllDailyRows(false);
    setShowAllSalesRepRows(false);
    setShowAllCollectionRows(false);
    setShowAllAbsenceRows(false);
  }, [
    startDate,
    endDate,
    filterUserId,
    filterLeaderId,
    filterAreaId,
    filterSubAreaId,
    filterStatus,
    filterReportType,
    filterRole,
    filterTransactionType,
    sortBy,
  ]);

  const [myTodayForSales, setMyTodayForSales] = useState<MyTodayResponse | null>(null);
  const gpsForSales = useGeolocation(activeTab === 'sales_rep_po', false);
  const loadMyTodayForSales = useCallback(async () => {
    if (isSuperAdmin || currentUserRank < 3) return;
    try {
      const res = await apiFetch<MyTodayResponse>('/api/attendance/my-today');
      setMyTodayForSales(res);
    } catch {
      // ignore initial fetch failure for management sales tab
    }
  }, [isSuperAdmin, currentUserRank]);

  const offlineForSales = useOfflineQueue(
    !isSuperAdmin && currentUserRank >= 3 ? currentUser.id : null,
    () => {
      void loadMyTodayForSales();
      void loadMonitoring({ silent: true });
    }
  );

  useEffect(() => {
    if (activeTab === 'sales_rep_po') {
      void loadMyTodayForSales();
    }
  }, [activeTab, loadMyTodayForSales]);

  useEffect(() => {
    loadMonitoring();
  }, [loadMonitoring]);

  useEffect(() => {
    loadAdminMasterData();
  }, [loadAdminMasterData]);

  // Auto refresh live map & monitoring every 30s + immediately when returning to Monitoring tab
  useEffect(() => {
    if (activeTab !== 'monitoring') return;
    void loadMonitoring({ silent: true });
    const timer = window.setInterval(() => {
      void loadMonitoring({ silent: true });
    }, 30000);
    return () => window.clearInterval(timer);
  }, [activeTab, loadMonitoring]);

  // Supabase Realtime subscription + local event invalidation so Check-In/Check-Out photos appear immediately
  useEffect(() => {
    let debounceTimer: number | null = null;
    const triggerSilentRefresh = () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      debounceTimer = window.setTimeout(() => {
        void loadMonitoring({ silent: true });
      }, 300);
    };

    const handleLocalUpdate = () => {
      triggerSilentRefresh();
    };
    window.addEventListener('pbs:monitoring-updated', handleLocalUpdate);

    let channel: ReturnType<ReturnType<typeof getSupabaseClient>['channel']> | null = null;
    if (isSupabaseConfigured()) {
      try {
        const supabase = getSupabaseClient();
        channel = supabase
          .channel(`pbs-monitoring-realtime-${currentUser.id}`)
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'attendance_visits' },
            triggerSilentRefresh
          )
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'daily_reports' },
            triggerSilentRefresh
          )
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'daily_report_photos' },
            triggerSilentRefresh
          )
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'sales_reports' },
            triggerSilentRefresh
          )
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'sales_rep_reports' },
            triggerSilentRefresh
          )
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'collection_reports' },
            triggerSilentRefresh
          )
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'absence_reports' },
            triggerSilentRefresh
          )
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'report_attachments' },
            triggerSilentRefresh
          )
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'employee_targets' },
            () => {
              void loadAdminMasterData();
              setTargetEvalRefreshKey((k) => k + 1);
            }
          )
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'app_settings' },
            () => {
              void loadAdminMasterData();
              setTargetEvalRefreshKey((k) => k + 1);
            }
          )
          .subscribe();
      } catch {
        // Fallback to 30s polling if realtime channel is unavailable
      }
    }

    return () => {
      window.removeEventListener('pbs:monitoring-updated', handleLocalUpdate);
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      if (channel && isSupabaseConfigured()) {
        try {
          void getSupabaseClient().removeChannel(channel);
        } catch {
          // Ignore cleanup errors
        }
      }
    };
  }, [currentUser.id, loadMonitoring, loadAdminMasterData]);

  const activeQuickPeriod: QuickPeriodMode = useMemo(
    () => detectQuickPeriodMode(draftStartDate, draftEndDate, todayKey),
    [draftStartDate, draftEndDate, todayKey]
  );

  const applyQuickPeriod = useCallback(
    (mode: 'today' | 'weekly' | 'monthly' | 'yearly') => {
      const range = getQuickPeriodRange(mode, todayKey);
      setDraftStartDate(range.startDate);
      setDraftEndDate(range.endDate);
      startFilterTransition(() => {
        setStartDate(range.startDate);
        setEndDate(range.endDate);
      });
    },
    [todayKey]
  );

  const effectiveUsers = useMemo(
    () => (isSuperAdmin ? users : monitoring?.scopeUsers || []),
    [isSuperAdmin, users, monitoring?.scopeUsers]
  );

  const effectiveAreas = useMemo(
    () =>
      isSuperAdmin
        ? areas
        : monitoring?.scopeAreas && monitoring.scopeAreas.length > 0
        ? monitoring.scopeAreas
        : areas,
    [isSuperAdmin, areas, monitoring?.scopeAreas]
  );

  const effectiveSubAreas = useMemo(
    () =>
      isSuperAdmin
        ? subAreas
        : monitoring?.scopeSubAreas && monitoring.scopeSubAreas.length > 0
        ? monitoring.scopeSubAreas
        : subAreas,
    [isSuperAdmin, subAreas, monitoring?.scopeSubAreas]
  );

  const filterSubAreaCandidates = useMemo(() => {
    if (!filterAreaId) return effectiveSubAreas;
    return effectiveSubAreas.filter((sa) => String(sa.areaId) === String(filterAreaId));
  }, [effectiveSubAreas, filterAreaId]);

  const userModalSubAreaCandidates = useMemo(() => {
    if (!uAreaIds || uAreaIds.length === 0) return [];
    return subAreas.filter((sa) => uAreaIds.includes(String(sa.areaId)));
  }, [subAreas, uAreaIds]);

  const customerModalSubAreaCandidates = useMemo(() => {
    if (!cAreaId) return [];
    return effectiveSubAreas.filter((sa) => String(sa.areaId) === String(cAreaId));
  }, [effectiveSubAreas, cAreaId]);

  const filteredMasterCustomers = useMemo(() => {
    const allowedAreaIdSet = new Set(effectiveAreas.map((a) => Number(a.id)));
    const q = customerTableSearch.trim().toLowerCase();
    return customers.filter((c) => {
      if (!isSuperAdmin && allowedAreaIdSet.size > 0 && c.areaId && !allowedAreaIdSet.has(Number(c.areaId))) {
        return false;
      }
      if (customerTableAreaFilter && String(c.areaId || '') !== customerTableAreaFilter) {
        return false;
      }
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        (c.address || '').toLowerCase().includes(q) ||
        (c.areaName || '').toLowerCase().includes(q) ||
        (c.subAreaName || '').toLowerCase().includes(q) ||
        (c.outletType || '').toLowerCase().includes(q)
      );
    });
  }, [customers, isSuperAdmin, effectiveAreas, customerTableAreaFilter, customerTableSearch]);

  const duplicateCustomerInfoMap = useMemo(() => {
    const byNameArea = new Map<string, Customer[]>();
    const byPhone = new Map<string, Customer[]>();
    for (const c of customers) {
      if (!c.isActive) continue;
      const naKey = buildCustomerNameAreaKey(c.name, c.areaId);
      if (naKey) {
        const list = byNameArea.get(naKey) || [];
        list.push(c);
        byNameArea.set(naKey, list);
      }
      const pKey = normalizeCustomerPhoneComparable(c.phone);
      if (pKey) {
        const list = byPhone.get(pKey) || [];
        list.push(c);
        byPhone.set(pKey, list);
      }
    }
    const infoMap = new Map<number, { reasons: string[]; otherCodes: string[] }>();
    const register = (group: Customer[], reason: string) => {
      if (group.length < 2) return;
      for (const item of group) {
        const prev = infoMap.get(item.id) || { reasons: [], otherCodes: [] };
        if (!prev.reasons.includes(reason)) prev.reasons.push(reason);
        for (const other of group) {
          if (other.id !== item.id && !prev.otherCodes.includes(other.code)) {
            prev.otherCodes.push(other.code);
          }
        }
        infoMap.set(item.id, prev);
      }
    };
    byNameArea.forEach((group) => register(group, 'nama & area sama'));
    byPhone.forEach((group) => register(group, 'nomor HP sama'));
    return infoMap;
  }, [customers]);

  const duplicateVisibleCount = useMemo(() => {
    let count = 0;
    for (const c of filteredMasterCustomers) {
      if (duplicateCustomerInfoMap.has(c.id)) count += 1;
    }
    return count;
  }, [filteredMasterCustomers, duplicateCustomerInfoMap]);

  const filteredSubAreasForTab = useMemo(() => {
    if (!subAreaFilterParentId) return subAreas;
    return subAreas.filter((sa) => String(sa.areaId) === String(subAreaFilterParentId));
  }, [subAreas, subAreaFilterParentId]);

  const filterLeadersList = useMemo(() => {
    if (!isSuperAdmin && monitoring?.scopeLeaders) {
      return [...monitoring.scopeLeaders].sort(
        (a, b) => getRoleRank(b.role) - getRoleRank(a.role) || a.fullName.localeCompare(b.fullName)
      );
    }
    return effectiveUsers
      .filter((u) => getRoleRank(u.role) >= 2 && getRoleRank(u.role) < 6)
      .sort(
        (a, b) =>
          Number(b.isActive) - Number(a.isActive) ||
          getRoleRank(b.role) - getRoleRank(a.role) ||
          a.fullName.localeCompare(b.fullName)
      );
  }, [isSuperAdmin, monitoring?.scopeLeaders, effectiveUsers]);

  const downlineCountByLeader = useMemo(() => {
    const map = new Map<number, number>();
    users.forEach((u) => {
      if (u.leaderId) {
        map.set(u.leaderId, (map.get(u.leaderId) || 0) + 1);
      }
    });
    return map;
  }, [users]);

  const fieldEmployeesList = useMemo(
    () => effectiveUsers.filter((u) => getRoleRank(u.role) < 6),
    [effectiveUsers]
  );

  const targetSubordinatesList = useMemo(() => {
    if (settingsData?.manageableEmployees) {
      return settingsData.manageableEmployees;
    }
    return effectiveUsers
      .filter((u) => {
        if (!u.isActive) return false;
        if (isSuperAdmin) return getRoleRank(u.role) < 6;
        return u.id !== currentUser.id && getRoleRank(u.role) < currentUserRank;
      })
      .sort(
        (a, b) =>
          getRoleRank(b.role) - getRoleRank(a.role) || a.fullName.localeCompare(b.fullName)
      );
  }, [settingsData?.manageableEmployees, effectiveUsers, isSuperAdmin, currentUser.id, currentUserRank]);

  const empSortStatsMap = useMemo(() => {
    const map = new Map<number, MonitoringEmployeeSortStat>();
    for (const emp of monitoring?.employeeSummary || []) {
      map.set(emp.userId, {
        userId: emp.userId,
        userName: emp.userName,
        totalSalesAmount: emp.totalSalesAmount,
        totalCollectedAmount: emp.totalCollectedAmount,
        activityCount: emp.activityCount,
      });
    }
    return map;
  }, [monitoring?.employeeSummary]);

  const displayedEmployeeSummary = useMemo(() => {
    const raw = monitoring?.employeeSummary || [];
    const narrowedByAttr = Boolean(
      filterStatus || filterReportType || filterRole || filterTransactionType !== 'all'
    );
    const filtered = narrowedByAttr
      ? raw.filter(
          (e) =>
            e.activityCount > 0 ||
            e.totalSalesAmount > 0 ||
            e.totalCollectedAmount > 0
        )
      : raw;
    return sortEmployeeSummaryRows(filtered, sortBy);
  }, [
    monitoring?.employeeSummary,
    sortBy,
    filterStatus,
    filterReportType,
    filterRole,
    filterTransactionType,
  ]);

  const displayedRecords = useMemo(() => {
    const raw = monitoring?.records || [];
    const map = new Map<string, any>();
    for (const r of raw) {
      const key = `${r.userId}:${r.dateKey}`;
      const rInName =
        String(r.checkInClientName || '').trim() ||
        (r.recordType === 'check_in'
          ? String(r.clientName || '').trim() || 'Absen Masuk Lapangan'
          : '');
      if (!map.has(key)) {
        map.set(key, {
          ...r,
          checkInTime: r.checkInTime || (r.recordType === 'check_in' ? r.capturedAt : null),
          checkOutTime: r.checkOutTime || (r.recordType === 'check_out' ? r.capturedAt : null),
          checkInClientName: rInName || null,
          adminAttachments: [...(r.adminAttachments || [])],
        });
      } else {
        const existing = map.get(key);
        if (r.checkInTime && (!existing.checkInTime || r.checkInTime < existing.checkInTime)) {
          existing.checkInTime = r.checkInTime;
        } else if (r.recordType === 'check_in' && (!existing.checkInTime || r.capturedAt < existing.checkInTime)) {
          existing.checkInTime = r.capturedAt;
        }
        if (rInName) {
          if (
            !existing.checkInClientName ||
            (existing.checkInClientName === 'Absen Masuk Lapangan' &&
              rInName !== 'Absen Masuk Lapangan')
          ) {
            existing.checkInClientName = rInName;
          }
        }
        if (r.checkOutTime && (!existing.checkOutTime || r.checkOutTime > existing.checkOutTime)) {
          existing.checkOutTime = r.checkOutTime;
        } else if (r.recordType === 'check_out' && (!existing.checkOutTime || r.capturedAt > existing.checkOutTime)) {
          existing.checkOutTime = r.capturedAt;
        }
        if (r.capturedAt && (!existing.capturedAt || r.capturedAt > existing.capturedAt)) {
          existing.capturedAt = r.capturedAt;
          if (r.photoUrl) existing.photoUrl = r.photoUrl;
          if (r.recordType !== 'check_out' && String(r.clientName || '').trim()) {
            existing.clientName = r.clientName;
          }
          if (r.notes) existing.notes = r.notes;
          if (r.lat) existing.lat = r.lat;
          if (r.lng) existing.lng = r.lng;
        }
        if (r.adminAttachments?.length) {
          existing.adminAttachments = [...existing.adminAttachments, ...r.adminAttachments];
        }
      }
    }

    const consolidated = Array.from(map.values()).map((r) => {
      const hasIn = Boolean(r.checkInTime);
      const hasOut = Boolean(r.checkOutTime);
      let visitStatus = 'Belum Absen';
      let statusColor = 'text-slate-600 bg-slate-100 border-slate-200';
      if (hasIn && hasOut) {
        visitStatus = 'Check-Out (Selesai)';
        statusColor = 'text-blue-700 bg-blue-50 border-blue-200';
      } else if (hasIn) {
        visitStatus = 'Aktif (Check-In)';
        statusColor = 'text-emerald-700 bg-emerald-50 border-emerald-200';
      } else {
        visitStatus = r.visitStatus || 'Hadir';
        statusColor = 'text-slate-800 bg-slate-100 border-slate-200';
      }

      const rawClient = String(r.clientName || '').trim();
      const checkInClient = String(r.checkInClientName || '').trim();
      const resolvedClientName =
        r.recordType === 'visit' && rawClient && rawClient !== 'Absen Pulang Lapangan'
          ? rawClient
          : checkInClient ||
            (rawClient && rawClient !== 'Absen Pulang Lapangan' ? rawClient : '') ||
            'Absen Masuk Lapangan';

      return {
        ...r,
        clientName: resolvedClientName,
        visitStatus,
        statusColor,
      };
    });

    return sortMonitoringRowsByPerson(
      consolidated,
      sortBy,
      empSortStatsMap,
      (r) => r.capturedAt,
      (r) => 0
    );
  }, [monitoring?.records, sortBy, empSortStatsMap]);

  const groupedAttendanceDays = useMemo(() => {
    const raw = monitoring?.records || [];
    type VisitRow = AdminMonitoringResponse['records'][number];
    const map = new Map<
      string,
      {
        groupKey: string;
        userId: number;
        userName: string;
        userRole: string;
        employeeCategory?: string;
        leaderName: string | null;
        areaName?: string | null;
        subAreaName?: string | null;
        dateKey: string;
        visits: VisitRow[];
        firstInTime: string | null;
        lastOutTime: string | null;
        firstPhotoUrl: string | null;
        firstPhotoTitle: string;
        firstPhotoSubtitle: string;
        firstPhotoNotes: string;
        firstPhotoLat: number;
        firstPhotoLng: number;
        totalAttachments: number;
        latestCapturedAt: string;
        visitStatus: string;
        statusColor: string;
      }
    >();

    for (const r of raw) {
      const groupKey = `${r.dateKey}::${r.userId}::${String(r.userName || '').trim().toLowerCase()}`;
      const existing = map.get(groupKey);
      const rIn = r.checkInTime || (r.recordType === 'check_in' ? r.capturedAt : null);
      const rOut = r.checkOutTime || (r.recordType === 'check_out' ? r.capturedAt : null);
      const attCount = r.adminAttachments?.length ?? 0;

      if (!existing) {
        map.set(groupKey, {
          groupKey,
          userId: r.userId,
          userName: r.userName,
          userRole: r.userRole,
          employeeCategory: r.employeeCategory,
          leaderName: r.leaderName,
          areaName: r.areaName,
          subAreaName: r.subAreaName,
          dateKey: r.dateKey,
          visits: [r],
          firstInTime: rIn,
          lastOutTime: rOut,
          firstPhotoUrl: r.photoUrl || null,
          firstPhotoTitle: `${r.userName} · ${String(r.clientName || '').trim() || 'Absen Masuk Lapangan'}`,
          firstPhotoSubtitle: `${r.visitStatus} · ${formatDateTimeWIB(r.capturedAt)}`,
          firstPhotoNotes: r.notes || '',
          firstPhotoLat: r.lat,
          firstPhotoLng: r.lng,
          totalAttachments: attCount,
          latestCapturedAt: r.capturedAt,
          visitStatus: r.visitStatus || 'Hadir',
          statusColor: 'text-slate-800 bg-slate-100 border-slate-200',
        });
      } else {
        existing.visits.push(r);
        existing.totalAttachments += attCount;
        if (rIn && (!existing.firstInTime || rIn < existing.firstInTime)) {
          existing.firstInTime = rIn;
        }
        if (rOut && (!existing.lastOutTime || rOut > existing.lastOutTime)) {
          existing.lastOutTime = rOut;
        }
        if (r.capturedAt && (!existing.latestCapturedAt || r.capturedAt > existing.latestCapturedAt)) {
          existing.latestCapturedAt = r.capturedAt;
          if (r.visitStatus) existing.visitStatus = r.visitStatus;
        }
        if (!existing.firstPhotoUrl && r.photoUrl) {
          existing.firstPhotoUrl = r.photoUrl;
          existing.firstPhotoTitle = `${r.userName} · ${String(r.clientName || '').trim() || 'Absen Masuk Lapangan'}`;
          existing.firstPhotoSubtitle = `${r.visitStatus} · ${formatDateTimeWIB(r.capturedAt)}`;
          existing.firstPhotoNotes = r.notes || '';
          existing.firstPhotoLat = r.lat;
          existing.firstPhotoLng = r.lng;
        }
        if (!existing.areaName && r.areaName) existing.areaName = r.areaName;
        if (!existing.subAreaName && r.subAreaName) existing.subAreaName = r.subAreaName;
        if (!existing.leaderName && r.leaderName) existing.leaderName = r.leaderName;
      }
    }

    const visitDir = sortBy === 'oldest' ? 1 : -1;
    const groups = Array.from(map.values()).map((g) => {
      const sortedVisits = [...g.visits].sort((a, b) => {
        const aT = a.capturedAt ? new Date(a.capturedAt).getTime() : 0;
        const bT = b.capturedAt ? new Date(b.capturedAt).getTime() : 0;
        return (aT - bT) * visitDir;
      });

      const earliestVisit = [...g.visits].sort((a, b) =>
        String(a.capturedAt || '').localeCompare(String(b.capturedAt || ''))
      )[0];
      const firstPhotoVisit = sortedVisits.find((v) => Boolean(v.photoUrl)) || earliestVisit;

      const hasIn = Boolean(g.firstInTime);
      const hasOut = Boolean(g.lastOutTime);
      let visitStatus = g.visitStatus || 'Hadir';
      let statusColor = 'text-slate-800 bg-slate-100 border-slate-200';
      if (hasIn && hasOut) {
        visitStatus = 'Check-Out (Selesai)';
        statusColor = 'text-blue-900 bg-blue-50 border-blue-200';
      } else if (hasIn) {
        visitStatus = 'Aktif (Check-In)';
        statusColor = 'text-emerald-800 bg-emerald-50 border-emerald-200';
      }

      const firstDispLoc = firstPhotoVisit
        ? String(firstPhotoVisit.clientName || '').trim() || 'Absen Masuk Lapangan'
        : 'Absen Masuk Lapangan';

      return {
        ...g,
        visits: sortedVisits,
        visitCount: countLogicalAttendanceVisits(sortedVisits),
        firstPhotoUrl: firstPhotoVisit?.photoUrl || g.firstPhotoUrl,
        firstPhotoTitle: firstPhotoVisit ? `${g.userName} · ${firstDispLoc}` : g.firstPhotoTitle,
        firstPhotoSubtitle: firstPhotoVisit
          ? `${firstPhotoVisit.visitStatus} · ${formatDateTimeWIB(firstPhotoVisit.capturedAt)}`
          : g.firstPhotoSubtitle,
        firstPhotoNotes: firstPhotoVisit?.notes || g.firstPhotoNotes,
        firstPhotoLat: firstPhotoVisit?.lat ?? g.firstPhotoLat,
        firstPhotoLng: firstPhotoVisit?.lng ?? g.firstPhotoLng,
        visitStatus,
        statusColor,
        capturedAt: g.latestCapturedAt,
      };
    });

    return sortMonitoringRowsByPerson(
      groups,
      sortBy,
      empSortStatsMap,
      (g) => g.latestCapturedAt,
      () => 0
    );
  }, [monitoring?.records, sortBy, empSortStatsMap]);

  const totalLogicalAttendanceVisits = useMemo(
    () => groupedAttendanceDays.reduce((sum, g) => sum + g.visitCount, 0),
    [groupedAttendanceDays]
  );

  useEffect(() => {
    setExpandedAttendanceDayKeys(new Set());
  }, [
    startDate,
    endDate,
    sortBy,
    filterUserId,
    filterLeaderId,
    filterAreaId,
    filterSubAreaId,
    filterStatus,
    filterReportType,
    filterRole,
  ]);

  const allAttendanceDaysExpanded = useMemo(() => {
    if (!groupedAttendanceDays.length) return false;
    return groupedAttendanceDays.every((g) => expandedAttendanceDayKeys.has(g.groupKey));
  }, [groupedAttendanceDays, expandedAttendanceDayKeys]);

  const toggleAllAttendanceDays = useCallback(() => {
    setExpandedAttendanceDayKeys((prev) => {
      if (
        groupedAttendanceDays.length > 0 &&
        groupedAttendanceDays.every((g) => prev.has(g.groupKey))
      ) {
        return new Set();
      }
      return new Set(groupedAttendanceDays.map((g) => g.groupKey));
    });
  }, [groupedAttendanceDays]);

  const displayedDailyReports = useMemo(
    () =>
      sortMonitoringRowsByPerson(
        monitoring?.dailyReports || [],
        sortBy,
        empSortStatsMap,
        (dr) => dr.reportedAt,
        (dr) => (dr.reportType === 'event' ? dr.realizedSalesAmount : dr.totalSalesAmount)
      ),
    [monitoring?.dailyReports, sortBy, empSortStatsMap]
  );

  const displayedLeaderSpgReports = useMemo(
    () =>
      sortMonitoringRowsByPerson(
        monitoring?.leaderSpgReports || [],
        sortBy,
        empSortStatsMap,
        (r) => r.reportedAt,
        (r) => r.salesRealizedAmount || r.salesTargetAmount || 0
      ),
    [monitoring?.leaderSpgReports, sortBy, empSortStatsMap]
  );

  const displayedSalesRepReports = useMemo(
    () =>
      sortMonitoringRowsByPerson(
        monitoring?.salesRepReports || [],
        sortBy,
        empSortStatsMap,
        (sr) => sr.reportedAt,
        (sr) => sr.poTotalAmount
      ),
    [monitoring?.salesRepReports, sortBy, empSortStatsMap]
  );

  const displayedCollectionReports = useMemo(
    () =>
      sortMonitoringRowsByPerson(
        monitoring?.collectionReports || [],
        sortBy,
        empSortStatsMap,
        (cr) => cr.visitedAt,
        (cr) => cr.collectedAmount
      ),
    [monitoring?.collectionReports, sortBy, empSortStatsMap]
  );

  const displayedAbsenceReports = useMemo(
    () =>
      sortMonitoringRowsByPerson(
        monitoring?.absenceReports || [],
        sortBy,
        empSortStatsMap,
        (ab) => ab.submittedAt
      ),
    [monitoring?.absenceReports, sortBy, empSortStatsMap]
  );

  const absenceApprovalCounts = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let rejected = 0;
    for (const ab of displayedAbsenceReports) {
      if (!requiresAbsenceApproval(ab.absenceType)) continue;
      const status = resolveEffectiveApprovalStatus(ab);
      if (status === 'pending') pending += 1;
      else if (status === 'approved') approved += 1;
      else if (status === 'rejected') rejected += 1;
    }
    return {
      all: displayedAbsenceReports.length,
      pending,
      approved,
      rejected,
    };
  }, [displayedAbsenceReports]);

  const pendingApprovalAbsenceReports = useMemo(
    () =>
      displayedAbsenceReports.filter(
        (ab) =>
          Boolean(ab.canApprove) &&
          requiresAbsenceApproval(ab.absenceType) &&
          resolveEffectiveApprovalStatus(ab) === 'pending'
      ),
    [displayedAbsenceReports]
  );

  const filteredMonitoringAbsenceReports = useMemo(() => {
    if (absenceApprovalFilter === 'all') return displayedAbsenceReports;
    return displayedAbsenceReports.filter((ab) => {
      if (!requiresAbsenceApproval(ab.absenceType)) return false;
      return resolveEffectiveApprovalStatus(ab) === absenceApprovalFilter;
    });
  }, [displayedAbsenceReports, absenceApprovalFilter]);

  const displayedStoreSummary = useMemo(() => {
    const raw = monitoring?.storeSummary || [];
    const q = storeSearch.trim().toLowerCase();
    const filtered = q
      ? raw.filter((st) => {
          const teamHit = st.handledByUsers.some(
            (u) =>
              u.fullName.toLowerCase().includes(q) ||
              u.employeeCategory.toLowerCase().includes(q)
          );
          return (
            st.storeName.toLowerCase().includes(q) ||
            (st.customerCode || '').toLowerCase().includes(q) ||
            (st.areaName || '').toLowerCase().includes(q) ||
            (st.subAreaName || '').toLowerCase().includes(q) ||
            teamHit
          );
        })
      : raw;

    const sorted = [...filtered];
    sorted.sort((a, b) => {
      const nameCmp = a.storeName.localeCompare(b.storeName, 'id', { sensitivity: 'base' });
      if (storeSortBy === 'name_asc') return nameCmp;
      if (storeSortBy === 'sales_asc') return a.totalAmount - b.totalAmount || nameCmp;
      if (storeSortBy === 'qty_desc') {
        return b.totalPackQty - a.totalPackQty || b.totalAmount - a.totalAmount || nameCmp;
      }
      if (storeSortBy === 'weight_desc') {
        return b.totalWeightGrams - a.totalWeightGrams || b.totalAmount - a.totalAmount || nameCmp;
      }
      if (storeSortBy === 'visits_desc') {
        return b.visitCount - a.visitCount || b.totalAmount - a.totalAmount || nameCmp;
      }
      return b.totalAmount - a.totalAmount || b.visitCount - a.visitCount || nameCmp;
    });
    return sorted;
  }, [monitoring?.storeSummary, storeSearch, storeSortBy]);

  const superiorCandidatesForModal = useMemo(
    () =>
      users
        .filter((l) => {
          const lRank = getRoleRank(l.role);
          const targetRank = getRoleRank(uRole);
          return lRank > targetRank && lRank < 6 && (!editingUser || l.id !== editingUser.id);
        })
        .sort(
          (a, b) =>
            Number(b.isActive) - Number(a.isActive) ||
            getRoleRank(b.role) - getRoleRank(a.role) ||
            a.fullName.localeCompare(b.fullName)
        ),
    [users, uRole, editingUser]
  );

  const activeAttachments = useMemo<AdminAttachment[]>(() => {
    if (!attachmentTarget || !monitoring) return [];
    const { targetType, targetId } = attachmentTarget;
    if (targetType === 'attendance') {
      return monitoring.records.find((r) => r.id === targetId)?.adminAttachments || [];
    }
    if (targetType === 'daily_report') {
      return monitoring.dailyReports.find((r) => r.id === targetId)?.adminAttachments || [];
    }
    if (targetType === 'collection') {
      return monitoring.collectionReports.find((r) => r.id === targetId)?.adminAttachments || [];
    }
    if (targetType === 'sales_rep') {
      return monitoring.salesRepReports.find((r) => r.id === targetId)?.adminAttachments || [];
    }
    return monitoring.absenceReports.find((r) => r.id === targetId)?.adminAttachments || [];
  }, [attachmentTarget, monitoring]);

  const openAttachmentModal = (
    targetType: AttachmentTargetType,
    targetId: number,
    title: string
  ) => {
    setAttStagedFiles([]);
    setAttNote('');
    setAttachmentTarget({ targetType, targetId, title });
  };

  const handleAttFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    const validResults: Array<{ name: string; dataUrl: string }> = [];
    for (let idx = 0; idx < files.length; idx++) {
      const file = files[idx];
      if (file.size > 5 * 1024 * 1024) {
        setFeedback({
          type: 'err',
          text: `File "${file.name}" melebihi batas maksimal 5MB.`,
        });
        continue;
      }
      let dataUrl = '';
      if (file.type.startsWith('image/')) {
        try {
          const compressed = await compressImageFileClientSide(file, {
            photoNumberToday: attStagedFiles.length + idx + 1,
          });
          dataUrl = compressed.dataUrl;
        } catch {
          dataUrl = '';
        }
      }
      if (!dataUrl) {
        dataUrl = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => resolve('');
          reader.readAsDataURL(file);
        });
      }
      if (dataUrl) {
        validResults.push({ name: file.name, dataUrl });
      }
    }
    if (validResults.length > 0) {
      setAttStagedFiles((prev) => [...prev, ...validResults].slice(0, 10));
    }
  };

  const handleUploadAttachments = async () => {
    if (!attachmentTarget || attStagedFiles.length === 0) return;
    setSavingAtt(true);
    setFeedback(null);
    try {
      await apiFetch('/api/admin/attachments', {
        method: 'POST',
        body: JSON.stringify({
          targetType: attachmentTarget.targetType,
          targetId: attachmentTarget.targetId,
          photos: attStagedFiles.map((f) => ({ dataUrl: f.dataUrl, note: attNote.trim() })),
          note: attNote.trim(),
        }),
      });
      setAttStagedFiles([]);
      setAttNote('');
      setFeedback({
        type: 'ok',
        text: `${attStagedFiles.length} foto lampiran form berhasil diunggah.`,
      });
      await loadMonitoring();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Gagal mengunggah lampiran form.' });
    } finally {
      setSavingAtt(false);
    }
  };

  const handleDeleteAttachment = async (attId: number) => {
    try {
      await apiFetch(`/api/admin/attachments/${attId}`, { method: 'DELETE' });
      setFeedback({ type: 'ok', text: 'Lampiran foto form berhasil dihapus.' });
      await loadMonitoring();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Gagal menghapus lampiran.' });
    }
  };

  const handleUpdateNooRecord = async (
    reportId: number,
    patch: Partial<{
      formFilled: boolean;
      ktpCompleted: boolean;
      npwpCompleted: boolean;
      siupCompleted: boolean;
      registrationStatus: NooRegistrationStatus;
    }>
  ) => {
    setUpdatingNooId(reportId);
    setFeedback(null);
    try {
      await apiFetch(`/api/sales-rep/reports/${reportId}/noo-status`, {
        method: 'PUT',
        body: JSON.stringify(patch),
      });
      setFeedback({ type: 'ok', text: 'Status berkas & pendaftaran NOO berhasil diperbarui.' });
      await loadMonitoring({ silent: true });
    } catch (err: any) {
      setFeedback({
        type: 'err',
        text: err.message || 'Gagal memperbarui status berkas / pendaftaran NOO.',
      });
    } finally {
      setUpdatingNooId(null);
    }
  };

  // ==================== CSV EXPORT ====================
  const handleDownloadStoreCsv = (stores: StoreRecapSummaryItem[]) => {
    if (stores.length === 0) {
      setFeedback({ type: 'err', text: 'Belum ada data rekap toko untuk diekspor ke CSV.' });
      return;
    }
    const csvEscape = (val: any) => {
      const str = String(val ?? '');
      if (/[",\n\r]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };
    const headers = [
      'No',
      'Kode Customer',
      'Nama Toko / Customer / Outlet',
      'Area / Wilayah',
      'Sub Area',
      'No. HP Toko',
      'Jumlah Kunjungan / Laporan',
      'Kunjungan Terakhir',
      'Tim Penangan',
      'Sell In (Rp)',
      'Sell Out (Rp)',
      'Omzet Gabungan (Rp)',
      'Total Qty',
      'Total Pack',
      'Total Tonase (kg)',
      'Total Tonase (ton)',
      'Total Nilai Faktur (Rp)',
      'Nilai Tertagih Kolektor (Rp)',
      'Sisa Tagihan (Rp)',
      'Status Pembayaran Terbaru',
    ];
    const rows = stores.map((st, idx) =>
      [
        idx + 1,
        st.customerCode || '-',
        st.storeName,
        st.areaName || '-',
        st.subAreaName || '-',
        st.customerPhone || '-',
        st.visitCount,
        st.lastVisitAt
          ? formatDateTimeWIB(st.lastVisitAt)
          : st.lastVisitDateKey
          ? formatDateID(st.lastVisitDateKey)
          : '-',
        st.handledByUsers.length > 0
          ? st.handledByUsers.map((u) => `${u.fullName} (${u.employeeCategory})`).join('; ')
          : '-',
        st.sellIn.amount,
        st.sellOut.amount,
        st.totalAmount,
        formatWaQtyText({
          ctnOrderQty: st.totalCtnOrderQty,
          packOrderQty: st.totalPackOrderQty,
          packQty: st.totalPackQty,
        }),
        st.totalPackQty,
        st.totalWeightKg,
        st.totalWeightTons,
        st.totalInvoiceAmount,
        st.totalCollectedAmount,
        st.totalRemainingAmount,
        st.latestPaymentStatus,
      ]
        .map(csvEscape)
        .join(',')
    );
    const csvContent = '\uFEFF' + [headers.map(csvEscape).join(','), ...rows].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Rekap_Per_Toko_${startDate}_sd_${endDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadCsv = () => {
    const records = displayedRecords;
    const dailyReports = displayedDailyReports;
    const salesRepReports = displayedSalesRepReports;
    const collectionReports = displayedCollectionReports;
    const absenceReports = displayedAbsenceReports;
    const storeRecapRows = displayedStoreSummary;
    if (
      records.length === 0 &&
      dailyReports.length === 0 &&
      salesRepReports.length === 0 &&
      collectionReports.length === 0 &&
      absenceReports.length === 0 &&
      storeRecapRows.length === 0
    ) {
      setFeedback({ type: 'err', text: 'Tidak ada data pada filter aktif untuk diunduh.' });
      return;
    }

    const origin = window.location.origin;
    const headers = [
      'Tanggal',
      'Nama Karyawan',
      'Nomor HP',
      'Peran',
      'Role Pembuat',
      'Kategori Karyawan',
      'Leader/SPV',
      'Wilayah / Area',
      'Sub Area',
      'Jenis Aktivitas / Laporan',
      'Jenis Transaksi (Sell In / Sell Out)',
      'Waktu Check-In',
      'Waktu Check-Out',
      'Waktu Tercatat',
      'Nama Lokasi / Klien / Customer / Event / Outlet',
      'Status',
      'Nomor Invoice',
      'Total Tagihan (Rp)',
      'Nominal Tertagih (Rp)',
      'Sisa Tagihan (Rp)',
      'Metode Pembayaran',
      'Tanggal Janji Bayar / Periode',
      'Alasan / Kendala / Saran',
      'Catatan Lapangan',
      'Detail Penjualan / PO / Penawaran / NOO / Event',
      'Total Qty Terjual',
      'Total Penjualan / PO / Realisasi (Rp)',
      'Total Tonase (kg)',
      'Total Tonase (ton)',
      'Koordinat GPS',
      'Link Google Maps',
      'Link Foto Check-In',
      'Link Foto Check-Out',
      'Link Foto Bukti / Kegiatan / Lampiran Admin',
      'Kode Toko (Rekap)',
      'Omzet Toko Periode Aktif (Rp)',
      'Sisa Tagihan Toko (Rp)',
      'Status Pembayaran Toko Terbaru',
    ];

    const productLookupMap = new Map(products.map((p) => [p.id, p]));
    const storeById = new Map<number, StoreRecapSummaryItem>();
    const storeByName = new Map<string, StoreRecapSummaryItem>();
    for (const st of monitoring?.storeSummary || []) {
      if (st.customerId !== null) storeById.set(st.customerId, st);
      storeByName.set(st.storeName.trim().toLowerCase(), st);
    }
    const resolveStoreMeta = (customerId?: number | null, name?: string | null) => {
      if (customerId && storeById.has(customerId)) return storeById.get(customerId)!;
      const k = String(name || '').trim().toLowerCase();
      if (k && storeByName.has(k)) return storeByName.get(k)!;
      return null;
    };

    const csvEscape = (val: any) => {
      const str = String(val ?? '');
      if (/[",\n\r]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    const formatPhotoLink = (url?: string | null) => {
      if (!url) return '';
      if (/^https?:\/\//i.test(url) || url.startsWith('data:')) return url;
      return `${origin}${url.startsWith('/') ? '' : '/'}${url}`;
    };

    const rows: string[] = [];

    for (const r of records) {
      const mapsUrl = `https://www.google.com/maps?q=${r.lat},${r.lng}`;
      const adminAttLinks = (r.adminAttachments || []).map((a: any) => formatPhotoLink(a.photoUrl));
      const photoCombined = [formatPhotoLink(r.photoUrl), ...adminAttLinks]
        .filter(Boolean)
        .join(' | ');
      const exportLocation =
        String(r.clientName || '').trim() ||
        (r.recordType === 'check_in'
          ? 'Absen Masuk Lapangan'
          : r.recordType === 'check_out'
          ? 'Absen Pulang Lapangan'
          : '-');
      const stMeta = resolveStoreMeta(null, exportLocation);
      rows.push(
        [
          formatDateID(r.dateKey),
          r.userName,
          r.userPhone,
          r.userRole,
          getRoleDisplayLabel(r.userRole),
          r.employeeCategory || 'Sales Representatif',
          r.leaderName || '-',
          r.areaName || '-',
          r.subAreaName || '-',
          r.recordType === 'check_in'
            ? 'Absen Check-In'
            : r.recordType === 'check_out'
            ? 'Absen Check-Out'
            : 'Kunjungan',
          '-',
          r.checkInTime ? formatTimeWIB(r.checkInTime) : '-',
          r.checkOutTime ? formatTimeWIB(r.checkOutTime) : '-',
          formatTimeWIB(r.capturedAt),
          exportLocation,
          r.visitStatus,
          '-',
          0,
          0,
          0,
          '-',
          '-',
          r.notes || '-',
          '-',
          r.salesDetailText || '-',
          r.salesQty,
          r.salesAmount,
          0,
          0,
          `${r.lat}, ${r.lng}`,
          mapsUrl,
          formatPhotoLink(r.checkInPhotoUrl) || '-',
          formatPhotoLink(r.checkOutPhotoUrl) || '-',
          photoCombined || '-',
          stMeta?.customerCode || '-',
          stMeta?.totalAmount ?? 0,
          stMeta?.totalRemainingAmount ?? 0,
          stMeta?.latestPaymentStatus || '-',
        ]
          .map(csvEscape)
          .join(',')
      );
    }

    for (const dr of dailyReports) {
      const hasGps = dr.lat !== null && dr.lng !== null;
      const mapsUrl = hasGps ? `https://www.google.com/maps?q=${dr.lat},${dr.lng}` : '-';
      const detail =
        dr.reportType === 'event'
          ? `Target Sales: Rp${dr.targetSalesAmount}, Realisasi: Rp${dr.realizedSalesAmount}, Pengunjung: ${dr.realizedVisitors}/${dr.targetVisitors}, Biaya Event: Rp${dr.totalExpense} (${dr.expenses.map((e) => `${e.name}: Rp${e.amount}`).join('; ')})`
          : [
              dr.salesItems
                .map((it) => `${it.productName} (${formatLineItemQtyText(it)} = Rp${it.totalAmount})`)
                .join('; '),
              dr.offerNotes ? `Penawaran: ${dr.offerNotes}` : '',
            ]
              .filter(Boolean)
              .join(' | ');
      const drWeightGrams = dr.salesItems.reduce(
        (sum, it) => sum + calculatePoLineItemWeightGrams(it, productLookupMap),
        0
      );
      const extraNote =
        dr.reportType === 'event'
          ? [dr.obstacles ? `Kendala: ${dr.obstacles}` : '', dr.suggestions ? `Saran: ${dr.suggestions}` : '']
              .filter(Boolean)
              .join(' | ')
          : dr.notes || '-';
      const photoLinks = [
        ...dr.photos.map((p) => formatPhotoLink(p.photoUrl)),
        ...(dr.adminAttachments || []).map((a) => formatPhotoLink(a.photoUrl)),
      ]
        .filter(Boolean)
        .join(' | ') || '-';

      const drTxLabel =
        dr.transactionType === 'sell_in'
          ? 'SELL IN'
          : dr.transactionType === 'sell_out'
          ? 'SELL OUT'
          : dr.transactionType === 'mixed'
          ? 'SELL IN & SELL OUT'
          : dr.reportType === 'event' || dr.reportType === 'spg_stay'
          ? 'SELL OUT'
          : '-';

      const drStoreName = dr.reportType === 'event' ? dr.eventName : dr.clientName;
      const stMeta = resolveStoreMeta(null, drStoreName);

      rows.push(
        [
          formatDateID(dr.dateKey),
          dr.userName || '-',
          dr.userPhone || '-',
          dr.userRole || 'Karyawan',
          getRoleDisplayLabel(dr.userRole || 'Karyawan'),
          dr.employeeCategory || 'Sales Representatif',
          dr.leaderName || '-',
          dr.areaName || '-',
          dr.subAreaName || '-',
          `Laporan Harian - ${reportTypeLabel(dr.reportType)}`,
          drTxLabel,
          '-',
          '-',
          formatTimeWIB(dr.reportedAt),
          drStoreName,
          dr.visitStatus,
          '-',
          0,
          0,
          0,
          '-',
          '-',
          extraNote || '-',
          dr.fieldNotes || '-',
          detail || '-',
          dr.totalQty,
          dr.reportType === 'event' ? dr.realizedSalesAmount : dr.totalSalesAmount,
          gramsToKg(drWeightGrams),
          gramsToTons(drWeightGrams),
          hasGps ? `${dr.lat}, ${dr.lng}` : '-',
          mapsUrl,
          '-',
          '-',
          photoLinks,
          stMeta?.customerCode || '-',
          stMeta?.totalAmount ?? 0,
          stMeta?.totalRemainingAmount ?? 0,
          stMeta?.latestPaymentStatus || '-',
        ]
          .map(csvEscape)
          .join(',')
      );
    }

    for (const sr of salesRepReports) {
      const hasGps = sr.lat !== null && sr.lng !== null;
      const mapsUrl = hasGps ? `https://www.google.com/maps?q=${sr.lat},${sr.lng}` : '-';
      const customerSummary =
        sr.subType === 'po' && (sr.customerCode || sr.customerAreaName || sr.customerPhone || sr.customerAddress)
          ? [
              sr.customerCode ? `Kode: ${sr.customerCode}` : '',
              sr.customerAreaName ? `Wilayah: ${sr.customerAreaName}` : '',
              sr.customerPhone ? `HP: ${sr.customerPhone}` : '',
              sr.customerAddress ? `Alamat: ${sr.customerAddress}` : '',
            ]
              .filter(Boolean)
              .join(' | ')
          : '';
      const detail =
        sr.subType === 'po'
          ? [
              customerSummary,
              sr.poItems
                .map((it) => `${it.productName} (${formatLineItemQtyText(it)} = Rp${it.totalAmount})`)
                .join('; '),
            ]
              .filter(Boolean)
              .join(' || ')
          : sr.subType === 'noo'
          ? `${sr.outletType} | Pemilik: ${sr.outletOwner || '-'} (${sr.outletPhone || '-'}) | Alamat: ${sr.outletAddress || '-'} | Potensi: ${sr.outletPotential || '-'} | Status: ${
              NOO_REGISTRATION_STATUS_LABELS[
                sr.registrationStatus === 'telah_disetujui'
                  ? 'telah_disetujui'
                  : 'sedang_proses_registrasi'
              ]
            } | Berkas: Form(${sr.formFilled ? 'Ya' : 'Belum'}), KTP(${sr.ktpCompleted ? 'Ya' : 'Belum'}), NPWP(${sr.npwpCompleted ? 'Ya' : 'Belum'}), SIUP(${sr.siupCompleted ? 'Ya' : 'Belum'})`
          : sr.offerNotes || '-';
      const srWeightGrams =
        sr.subType === 'po'
          ? sr.poItems.reduce(
              (sum, it) => sum + calculatePoLineItemWeightGrams(it, productLookupMap),
              0
            )
          : 0;
      const photoLinks = [
        ...sr.photos.map((p) => formatPhotoLink(p.photoUrl)),
        ...(sr.adminAttachments || []).map((a) => formatPhotoLink(a.photoUrl)),
      ]
        .filter(Boolean)
        .join(' | ') || '-';
      const srStoreName = sr.subType === 'noo' ? sr.outletName : sr.clientName;
      const stMeta = resolveStoreMeta(sr.customerId, srStoreName);

      rows.push(
        [
          formatDateID(sr.dateKey),
          sr.userName || '-',
          sr.userPhone || '-',
          sr.userRole || 'Karyawan',
          getRoleDisplayLabel(sr.userRole || 'Karyawan'),
          sr.employeeCategory || 'Sales Representatif',
          sr.leaderName || '-',
          sr.areaName || '-',
          sr.subAreaName || sr.customerSubAreaName || '-',
          `Sales Rep - ${sr.subType.toUpperCase()}`,
          sr.subType === 'po' ? 'SELL IN' : '-',
          '-',
          '-',
          formatTimeWIB(sr.reportedAt),
          sr.subType === 'noo'
            ? sr.outletName
            : sr.customerCode
            ? `${sr.clientName} (${sr.customerCode})`
            : sr.clientName,
          sr.subType === 'penawaran' ? sr.offerStatus : sr.subType.toUpperCase(),
          '-',
          0,
          0,
          0,
          '-',
          sr.followUpDate ? formatDateID(sr.followUpDate) : '-',
          sr.notes || '-',
          sr.fieldNotes || '-',
          detail || '-',
          sr.poTotalQty,
          sr.poTotalAmount,
          gramsToKg(srWeightGrams),
          gramsToTons(srWeightGrams),
          hasGps ? `${sr.lat}, ${sr.lng}` : '-',
          mapsUrl,
          '-',
          '-',
          photoLinks,
          stMeta?.customerCode || sr.customerCode || '-',
          stMeta?.totalAmount ?? 0,
          stMeta?.totalRemainingAmount ?? 0,
          stMeta?.latestPaymentStatus || '-',
        ]
          .map(csvEscape)
          .join(',')
      );
    }

    for (const cr of collectionReports) {
      const hasGps = cr.lat !== null && cr.lng !== null;
      const mapsUrl = hasGps ? `https://www.google.com/maps?q=${cr.lat},${cr.lng}` : '-';
      const photoLinks = [
        formatPhotoLink(cr.photoUrl),
        ...(cr.adminAttachments || []).map((a) => formatPhotoLink(a.photoUrl)),
      ]
        .filter(Boolean)
        .join(' | ') || '-';
      const stMeta = resolveStoreMeta(cr.customerId, cr.customerName);
      rows.push(
        [
          formatDateID(cr.dateKey),
          cr.userName || '-',
          cr.userPhone || '-',
          cr.userRole || 'Karyawan',
          getRoleDisplayLabel(cr.userRole || 'Karyawan'),
          'Kolektor',
          cr.leaderName || '-',
          cr.areaName || '-',
          cr.subAreaName || '-',
          'Laporan Kolektor',
          '-',
          '-',
          '-',
          formatTimeWIB(cr.visitedAt),
          cr.customerName,
          cr.visitStatus,
          cr.invoiceNumber,
          cr.invoiceTotal,
          cr.collectedAmount,
          cr.remainingAmount,
          cr.paymentMethod,
          cr.promiseDate ? formatDateID(cr.promiseDate) : '-',
          [cr.reason, cr.notes].filter(Boolean).join(' · ') || '-',
          cr.fieldNotes || '-',
          '-',
          0,
          0,
          0,
          0,
          hasGps ? `${cr.lat}, ${cr.lng}` : '-',
          mapsUrl,
          '-',
          '-',
          photoLinks,
          stMeta?.customerCode || '-',
          stMeta?.totalAmount ?? 0,
          stMeta?.totalRemainingAmount ?? cr.remainingAmount,
          stMeta?.latestPaymentStatus || cr.visitStatus,
        ]
          .map(csvEscape)
          .join(',')
      );
    }

    for (const ab of absenceReports) {
      const hasGps = ab.lat !== null && ab.lng !== null;
      const mapsUrl = hasGps ? `https://www.google.com/maps?q=${ab.lat},${ab.lng}` : '-';
      const photoLinks = [
        formatPhotoLink(ab.photoUrl),
        ...(ab.adminAttachments || []).map((a) => formatPhotoLink(a.photoUrl)),
      ]
        .filter(Boolean)
        .join(' | ') || '-';
      rows.push(
        [
          formatDateID(ab.dateKey),
          ab.userName || '-',
          ab.userPhone || '-',
          ab.userRole || 'Karyawan',
          getRoleDisplayLabel(ab.userRole || 'Karyawan'),
          ab.employeeCategory || 'Sales Representatif',
          ab.leaderName || '-',
          ab.areaName || '-',
          ab.subAreaName || '-',
          `Tidak Masuk Kerja (${ab.absenceType})`,
          '-',
          '-',
          '-',
          formatTimeWIB(ab.submittedAt),
          '-',
          ab.absenceType,
          '-',
          0,
          0,
          0,
          '-',
          `${formatDateID(ab.startDate)} s.d. ${formatDateID(ab.endDate)}`,
          ab.reason || '-',
          ab.fieldNotes || '-',
          '-',
          0,
          0,
          0,
          0,
          hasGps ? `${ab.lat}, ${ab.lng}` : '-',
          mapsUrl,
          '-',
          '-',
          photoLinks,
          '-',
          0,
          0,
          '-',
        ]
          .map(csvEscape)
          .join(',')
      );
    }

    // Append Rekap Per Toko / Customer / Outlet summary table at the bottom of CSV
    const storeSectionLines: string[] = [];
    if (storeRecapRows.length > 0) {
      storeSectionLines.push('');
      storeSectionLines.push(
        [
          '=== REKAP PER TOKO / CUSTOMER / OUTLET ===',
          `Periode: ${formatDateID(startDate)} s.d. ${formatDateID(endDate)}`,
        ]
          .map(csvEscape)
          .join(',')
      );
      storeSectionLines.push(
        [
          'No',
          'Kode Customer',
          'Nama Toko / Customer / Outlet',
          'Area / Wilayah',
          'Sub Area',
          'Jumlah Kunjungan / Laporan',
          'Kunjungan Terakhir',
          'Tim Penangan',
          'Sell In (Rp)',
          'Sell Out (Rp)',
          'Omzet Gabungan (Rp)',
          'Total Qty',
          'Total Pack',
          'Total Tonase (kg)',
          'Total Tonase (ton)',
          'Total Nilai Faktur (Rp)',
          'Nilai Tertagih Kolektor (Rp)',
          'Sisa Tagihan (Rp)',
          'Status Pembayaran Terbaru',
        ]
          .map(csvEscape)
          .join(',')
      );
      storeRecapRows.forEach((st, idx) => {
        storeSectionLines.push(
          [
            idx + 1,
            st.customerCode || '-',
            st.storeName,
            st.areaName || '-',
            st.subAreaName || '-',
            st.visitCount,
            st.lastVisitAt
              ? formatDateTimeWIB(st.lastVisitAt)
              : st.lastVisitDateKey
              ? formatDateID(st.lastVisitDateKey)
              : '-',
            st.handledByUsers.length > 0
              ? st.handledByUsers.map((u) => `${u.fullName} (${u.employeeCategory})`).join('; ')
              : '-',
            st.sellIn.amount,
            st.sellOut.amount,
            st.totalAmount,
            formatWaQtyText({
              ctnOrderQty: st.totalCtnOrderQty,
              packOrderQty: st.totalPackOrderQty,
              packQty: st.totalPackQty,
            }),
            st.totalPackQty,
            st.totalWeightKg,
            st.totalWeightTons,
            st.totalInvoiceAmount,
            st.totalCollectedAmount,
            st.totalRemainingAmount,
            st.latestPaymentStatus,
          ]
            .map(csvEscape)
            .join(',')
        );
      });
    }

    const attendanceSummaryLines: string[] = [];
    if (groupedAttendanceDays.length > 0) {
      attendanceSummaryLines.push('');
      attendanceSummaryLines.push(
        [
          '=== RINGKASAN ABSENSI & KUNJUNGAN LAPANGAN (PER ORANG / HARI) ===',
          `Periode: ${formatDateID(startDate)} s.d. ${formatDateID(endDate)}`,
          `Total Kunjungan (In+Out = 1): ${totalLogicalAttendanceVisits}`,
        ]
          .map(csvEscape)
          .join(',')
      );
      attendanceSummaryLines.push(
        [
          'No',
          'Tanggal',
          'Nama Karyawan',
          'Peran / Jabatan',
          'Leader / SPV',
          'Area / Wilayah',
          'Sub Area',
          'Jam Check-In',
          'Jam Check-Out',
          'Status',
          'Jumlah Kunjungan',
        ]
          .map(csvEscape)
          .join(',')
      );
      groupedAttendanceDays.forEach((g, idx) => {
        attendanceSummaryLines.push(
          [
            idx + 1,
            formatDateID(g.dateKey),
            g.userName,
            g.employeeCategory || g.userRole,
            g.leaderName || '-',
            g.areaName || '-',
            g.subAreaName || '-',
            g.firstInTime ? formatTimeWIB(g.firstInTime) : '-',
            g.lastOutTime ? formatTimeWIB(g.lastOutTime) : '-',
            g.visitStatus,
            g.visitCount,
          ]
            .map(csvEscape)
            .join(',')
        );
      });
    }

    const csvContent =
      '\uFEFF' +
      [
        headers.map(csvEscape).join(','),
        ...rows,
        ...attendanceSummaryLines,
        ...storeSectionLines,
      ].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Laporan_Lapangan_${startDate}_sd_${endDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // ==================== EXCEL (.XLSX) SELL IN & SELL OUT EXPORT ====================
  const handleDownloadMonitoringExcel = () => {
    setExportingExcel(true);
    setFeedback(null);
    try {
      const availableAreas = monitoring?.scopeAreas?.length ? monitoring.scopeAreas : areas;
      const areaLabel = filterAreaId
        ? availableAreas.find((a) => a.id === Number(filterAreaId))?.name || 'Area Terpilih'
        : monitoring?.scopeDescription || 'Semua Area / Nasional';

      const productBySku = new Map<string, Product>();
      for (const p of products) {
        if (p.sku) productBySku.set(p.sku.trim().toLowerCase(), p);
      }

      const empMetaById = new Map<number, (typeof displayedEmployeeSummary)[number]>();
      for (const e of displayedEmployeeSummary) {
        empMetaById.set(e.userId, e);
      }

      const salesRowsRaw = monitoring?.salesRows || [];
      const perEmpTxAgg = new Map<
        number,
        {
          sellInQty: number;
          sellInGrams: number;
          sellInAmount: number;
          sellOutQty: number;
          sellOutGrams: number;
          sellOutAmount: number;
        }
      >();

      const enrichedTxRows = salesRowsRaw.map((s) => {
        const emp = empMetaById.get(s.userId);
        const prod = s.productSku ? productBySku.get(s.productSku.trim().toLowerCase()) : undefined;
        const packQty = Number(s.quantity || 0);
        const weightGrams = packQty * Number(prod?.gramasiGrams || 0);
        const totalAmount = Number(s.totalAmount || 0);
        const txType = s.transactionType === 'sell_out' ? 'sell_out' : 'sell_in';

        const cur = perEmpTxAgg.get(s.userId) || {
          sellInQty: 0,
          sellInGrams: 0,
          sellInAmount: 0,
          sellOutQty: 0,
          sellOutGrams: 0,
          sellOutAmount: 0,
        };
        if (txType === 'sell_out') {
          cur.sellOutQty += packQty;
          cur.sellOutGrams += weightGrams;
          cur.sellOutAmount += totalAmount;
        } else {
          cur.sellInQty += packQty;
          cur.sellInGrams += weightGrams;
          cur.sellInAmount += totalAmount;
        }
        perEmpTxAgg.set(s.userId, cur);

        const sourceLabel =
          s.sourceType === 'sales_rep_po'
            ? 'Sales Rep (PO)'
            : s.sourceType === 'daily_report'
            ? 'Laporan Harian'
            : s.sourceType || 'Penjualan Langsung';

        const orderQtyText =
          s.orderQty && s.orderUnit
            ? `${s.orderQty} ${s.orderUnit}`
            : `${packQty} ${s.productUnit || 'pack'}`;

        return {
          dateKey: s.dateKey,
          reportedAt: s.reportedAt,
          userName: s.userName || emp?.userName || '-',
          userRole: s.userRole || emp?.userRole || '-',
          employeeCategory: emp?.employeeCategory || s.employeeCategory || '-',
          areaName: s.areaName || emp?.areaName || '-',
          subAreaName: s.subAreaName || emp?.subAreaName || '-',
          transactionType: txType,
          sourceLabel,
          clientName: s.clientName || '-',
          sku: s.productSku || '-',
          productName: s.productName || '-',
          orderQtyText,
          packQty,
          weightGrams,
          totalAmount,
          notes: s.notes || '-',
        };
      });

      const enrichedEmpSummaries = displayedEmployeeSummary.map((e) => {
        const agg = perEmpTxAgg.get(e.userId);
        return {
          userName: e.userName,
          userRole: e.userRole || '-',
          employeeCategory: e.employeeCategory || e.userRole,
          areaName: e.areaName || '-',
          subAreaName: e.subAreaName || '-',
          sellInQty: agg ? agg.sellInQty : 0,
          sellInGrams: agg ? agg.sellInGrams : 0,
          sellInAmount: agg ? agg.sellInAmount : Number(e.sellInAmount || 0),
          sellOutQty: agg ? agg.sellOutQty : 0,
          sellOutGrams: agg ? agg.sellOutGrams : 0,
          sellOutAmount: agg ? agg.sellOutAmount : Number(e.sellOutAmount || 0),
          totalSalesAmount: Number(e.totalSalesAmount || 0),
          totalWeightGrams: Number(e.totalWeightGrams || 0),
        };
      });

      const filename = downloadMonitoringExcel({
        startDate,
        endDate,
        areaLabel,
        txFilter: filterTransactionType,
        txRows: enrichedTxRows,
        empSummaries: enrichedEmpSummaries,
        storeSummaryRows:
          displayedStoreSummary.length > 0
            ? displayedStoreSummary
            : monitoring?.storeSummary || [],
      });
      setFeedback({ type: 'ok', text: `Laporan Excel "${filename}" berhasil diunduh.` });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Gagal mengunduh file Excel.' });
    } finally {
      setExportingExcel(false);
    }
  };

  // ==================== ZIP BULK PHOTO DOWNLOAD ====================
  const handleDownloadZip = async () => {
    const records = monitoring?.records || [];
    const dailyReports = monitoring?.dailyReports || [];
    const salesRepReports = monitoring?.salesRepReports || [];
    const collectionReports = monitoring?.collectionReports || [];
    const absenceReports = monitoring?.absenceReports || [];

    const photoItems: Array<{ url: string; fileName: string }> = [];

    const getExtFromUrl = (url: string) => {
      const m = url.match(/\.(png|webp|jpeg|jpg)(\?|$)/i);
      return m ? `.${m[1].toLowerCase()}` : '.jpg';
    };

    const pushAdminAttachments = (
      atts: AdminAttachment[] | undefined,
      prefix: string
    ) => {
      (atts || []).forEach((att, idx) => {
        photoItems.push({
          url: att.photoUrl,
          fileName: `${prefix}_LampiranAdmin_${idx + 1}${getExtFromUrl(att.photoUrl)}`,
        });
      });
    };

    for (const r of records) {
      const basePrefix = `${sanitizeFilenamePart(r.userName)}_${r.dateKey}_${formatTimeForZipFilename(r.capturedAt)}`;
      if (r.photoUrl) {
        const suffix =
          r.recordType === 'check_in'
            ? 'CheckIn'
            : r.recordType === 'check_out'
            ? 'CheckOut'
            : `Kunjungan_${r.id}`;
        photoItems.push({
          url: r.photoUrl,
          fileName: `${basePrefix}_${suffix}${getExtFromUrl(r.photoUrl)}`,
        });
      }
      pushAdminAttachments(r.adminAttachments, `${basePrefix}_Absen_${r.id}`);
    }

    for (const dr of dailyReports) {
      const basePrefix = `${sanitizeFilenamePart(dr.userName || 'User')}_${dr.dateKey}_${dr.reportType}_${dr.id}`;
      dr.photos.forEach((ph, idx) => {
        photoItems.push({
          url: ph.photoUrl,
          fileName: `${basePrefix}_${formatTimeForZipFilename(ph.capturedAt)}_${idx + 1}${getExtFromUrl(ph.photoUrl)}`,
        });
      });
      pushAdminAttachments(dr.adminAttachments, basePrefix);
    }

    for (const sr of salesRepReports) {
      const basePrefix = `${sanitizeFilenamePart(sr.userName || 'SalesRep')}_${sr.dateKey}_${sr.subType}_${sr.id}`;
      sr.photos.forEach((ph, idx) => {
        photoItems.push({
          url: ph.photoUrl,
          fileName: `${basePrefix}_${formatTimeForZipFilename(ph.capturedAt)}_${idx + 1}${getExtFromUrl(ph.photoUrl)}`,
        });
      });
      pushAdminAttachments(sr.adminAttachments, basePrefix);
    }

    for (const cr of collectionReports) {
      const basePrefix = `${sanitizeFilenamePart(cr.userName || 'Kolektor')}_${cr.dateKey}_Kolektor_${sanitizeFilenamePart(cr.invoiceNumber)}_${cr.id}`;
      if (cr.photoUrl) {
        photoItems.push({
          url: cr.photoUrl,
          fileName: `${basePrefix}_${formatTimeForZipFilename(cr.visitedAt)}${getExtFromUrl(cr.photoUrl)}`,
        });
      }
      pushAdminAttachments(cr.adminAttachments, basePrefix);
    }

    for (const ab of absenceReports) {
      const basePrefix = `${sanitizeFilenamePart(ab.userName || 'Karyawan')}_${ab.dateKey}_TidakMasuk_${ab.absenceType}_${ab.id}`;
      if (ab.photoUrl) {
        photoItems.push({
          url: ab.photoUrl,
          fileName: `${basePrefix}${getExtFromUrl(ab.photoUrl)}`,
        });
      }
      pushAdminAttachments(ab.adminAttachments, basePrefix);
    }

    if (photoItems.length === 0) {
      setFeedback({ type: 'err', text: 'Tidak ada foto bukti pada filter aktif untuk diunduh.' });
      return;
    }

    setZipping(true);
    setFeedback(null);
    try {
      const zip = new JSZip();
      const usedNames = new Set<string>();

      for (const item of photoItems) {
        const res = await fetch(item.url);
        if (!res.ok) continue;
        const blob = await res.blob();

        let finalName = item.fileName;
        let counter = 2;
        while (usedNames.has(finalName)) {
          finalName = item.fileName.replace(/(\.[a-z0-9]+)$/i, `_${counter}$1`);
          counter++;
        }
        usedNames.add(finalName);
        zip.file(finalName, blob);
      }

      const content = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(content);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Foto_Bukti_${startDate}_sd_${endDate}.zip`;
      a.click();
      URL.revokeObjectURL(url);
      setFeedback({
        type: 'ok',
        text: `Berhasil mengunduh ${usedNames.size} foto bukti dalam arsip ZIP.`,
      });
    } catch (err: any) {
      setFeedback({ type: 'err', text: 'Gagal membuat arsip ZIP foto: ' + (err.message || '') });
    } finally {
      setZipping(false);
    }
  };

  // ==================== PERMANENT PURGE (SEPARATED PHOTO VS DATA) ====================
  const totalFilteredMonitoringRecords = useMemo(() => {
    return (
      (monitoring?.records.length ?? 0) +
      (monitoring?.dailyReports?.length ?? 0) +
      (monitoring?.salesRepReports?.length ?? 0) +
      (monitoring?.collectionReports?.length ?? 0) +
      (monitoring?.absenceReports?.length ?? 0)
    );
  }, [monitoring]);

  const totalFilteredMonitoringPhotos = useMemo(() => {
    if (!monitoring) return 0;
    let count = 0;
    for (const r of monitoring.records || []) {
      if (r.photoUrl) count += 1;
      count += r.adminAttachments?.length ?? 0;
    }
    for (const dr of monitoring.dailyReports || []) {
      count += dr.photos?.length ?? 0;
      count += dr.adminAttachments?.length ?? 0;
    }
    for (const sr of monitoring.salesRepReports || []) {
      count += sr.photos?.length ?? 0;
      count += sr.adminAttachments?.length ?? 0;
    }
    for (const cr of monitoring.collectionReports || []) {
      if (cr.photoUrl) count += 1;
      count += cr.adminAttachments?.length ?? 0;
    }
    for (const ab of monitoring.absenceReports || []) {
      if (ab.photoUrl) count += 1;
      count += ab.adminAttachments?.length ?? 0;
    }
    return count;
  }, [monitoring]);

  const handleConfirmPurge = async () => {
    if (!purgeModalMode) return;
    setPurging(true);
    setFeedback(null);
    const activeMode = purgeModalMode;
    try {
      const res = await apiFetch<{
        mode?: 'photos_only' | 'all';
        deletedRecords: number;
        affectedRecords?: number;
        deletedPhotos: number;
      }>('/api/admin/monitoring/purge', {
        method: 'DELETE',
        body: JSON.stringify({
          mode: activeMode,
          startDate,
          endDate,
          userId: filterUserId || null,
          leaderId: filterLeaderId || null,
          areaId: filterAreaId ? Number(filterAreaId) : null,
          subAreaId: filterSubAreaId ? Number(filterSubAreaId) : null,
          status: filterStatus || null,
          reportType: filterReportType || null,
        }),
      });
      setPurgeModalMode(null);
      setFeedback({
        type: 'ok',
        text:
          activeMode === 'photos_only'
            ? `Berhasil menghapus ${res.deletedPhotos} lampiran foto dari Storage & database. Seluruh data laporan tetap tersimpan utuh.`
            : `Berhasil menghapus permanen ${res.deletedRecords} data laporan dan ${res.deletedPhotos} file foto terkait.`,
      });
      await loadMonitoring();
    } catch (err: any) {
      setFeedback({
        type: 'err',
        text:
          err.message ||
          (activeMode === 'photos_only'
            ? 'Gagal menghapus foto terfilter.'
            : 'Gagal menghapus data terfilter.'),
      });
    } finally {
      setPurging(false);
    }
  };

  const handleConfirmItemDelete = async () => {
    if (!confirmItemDelete) return;
    setDeletingItemAction(true);
    setFeedback(null);
    const current = confirmItemDelete;
    try {
      const endpoint =
        current.mode === 'photo'
          ? '/api/admin/monitoring/item-photo'
          : '/api/admin/monitoring/item';
      const res = await apiFetch<{ ok: boolean; deletedPhotos: number }>(endpoint, {
        method: 'DELETE',
        body: JSON.stringify({
          targetType: current.targetType,
          targetId: current.targetId,
        }),
      });
      setConfirmItemDelete(null);
      setFeedback({
        type: 'ok',
        text:
          current.mode === 'photo'
            ? `Berhasil menghapus ${res.deletedPhotos || current.photoCount} foto pada "${current.label}". Data teks & nominal tetap aman.`
            : `Data "${current.label}" berhasil dihapus permanen dari database.`,
      });
      await loadMonitoring();
    } catch (err: any) {
      setFeedback({
        type: 'err',
        text:
          err.message ||
          (current.mode === 'photo'
            ? 'Gagal menghapus foto item ini.'
            : 'Gagal menghapus data item ini.'),
      });
    } finally {
      setDeletingItemAction(false);
    }
  };

  // ==================== MASTER AREA CRUD ====================
  const openAddAreaModal = () => {
    setEditingArea(null);
    setAreaCode('');
    setAreaName('');
    setAreaDesc('');
    setAreaActive(true);
    setAreaModalOpen(true);
  };

  const openEditAreaModal = (a: Area) => {
    setEditingArea(a);
    setAreaCode(a.code || '');
    setAreaName(a.name);
    setAreaDesc(a.description || '');
    setAreaActive(a.isActive);
    setAreaModalOpen(true);
  };

  const handleSaveArea = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!areaName.trim()) return;
    setSavingArea(true);
    setFeedback(null);
    try {
      if (editingArea) {
        await apiFetch(`/api/admin/areas/${editingArea.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            code: areaCode.trim().toUpperCase() || undefined,
            name: areaName.trim(),
            description: areaDesc.trim() || undefined,
            isActive: areaActive,
          }),
        });
        setFeedback({ type: 'ok', text: `Area ${areaName} berhasil diperbarui.` });
      } else {
        await apiFetch('/api/admin/areas', {
          method: 'POST',
          body: JSON.stringify({
            code: areaCode.trim().toUpperCase() || undefined,
            name: areaName.trim(),
            description: areaDesc.trim() || undefined,
          }),
        });
        setFeedback({ type: 'ok', text: `Area ${areaName} berhasil ditambahkan.` });
      }
      setAreaModalOpen(false);
      await loadAdminMasterData();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Gagal menyimpan area.' });
    } finally {
      setSavingArea(false);
    }
  };

  const handleToggleAreaActive = async (area: Area) => {
    try {
      await apiFetch(`/api/admin/areas/${area.id}`, {
        method: 'PUT',
        body: JSON.stringify({ isActive: !area.isActive }),
      });
      await loadAdminMasterData();
      setFeedback({
        type: 'ok',
        text: `Status Area ${area.name} diubah menjadi ${!area.isActive ? 'Aktif' : 'Nonaktif'}.`,
      });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Gagal mengubah status area.' });
    }
  };

  const handleDeleteArea = (area: Area) => {
    const userCount = users.filter((u) => u.areaId === area.id || (u.areaIds && u.areaIds.includes(area.id))).length;
    const custCount = customers.filter((c) => c.areaId === area.id).length;
    const subCount = subAreas.filter((sa) => sa.areaId === area.id).length;
    if (userCount > 0 || custCount > 0 || subCount > 0) {
      setFeedback({
        type: 'err',
        text: `Area ${area.name} tidak dapat dihapus karena masih memiliki ${subCount} sub area, ${userCount} karyawan, dan ${custCount} customer. Nonaktifkan area atau pindahkan penugasan terlebih dahulu.`,
      });
      return;
    }
    setConfirmDeleteArea(area);
  };

  const handleConfirmDeleteArea = async () => {
    if (!confirmDeleteArea) return;
    const area = confirmDeleteArea;
    setDeletingAreaId(area.id);
    try {
      await apiFetch(`/api/admin/areas/${area.id}`, { method: 'DELETE' });
      setConfirmDeleteArea(null);
      setFeedback({ type: 'ok', text: `Area ${area.name} berhasil dihapus.` });
      await loadAdminMasterData();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Gagal menghapus area.' });
    } finally {
      setDeletingAreaId(null);
    }
  };

  // ==================== MASTER SUB AREA CRUD ====================
  const openAddSubAreaModal = (presetAreaId?: number) => {
    setEditingSubArea(null);
    setSaAreaId(
      presetAreaId
        ? String(presetAreaId)
        : subAreaFilterParentId || (areas[0] ? String(areas[0].id) : '')
    );
    setSaCode('');
    setSaName('');
    setSaDesc('');
    setSaActive(true);
    setSubAreaModalOpen(true);
  };

  const openEditSubAreaModal = (sa: SubArea) => {
    setEditingSubArea(sa);
    setSaAreaId(String(sa.areaId));
    setSaCode(sa.code || '');
    setSaName(sa.name);
    setSaDesc(sa.description || '');
    setSaActive(sa.isActive);
    setSubAreaModalOpen(true);
  };

  const handleSaveSubArea = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!saAreaId || !saName.trim()) return;
    setSavingSubArea(true);
    setFeedback(null);
    try {
      if (editingSubArea) {
        await apiFetch(`/api/admin/sub-areas/${editingSubArea.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            areaId: Number(saAreaId),
            code: saCode.trim().toUpperCase() || undefined,
            name: saName.trim(),
            description: saDesc.trim(),
            isActive: saActive,
          }),
        });
        setFeedback({ type: 'ok', text: `Sub Area ${saName.trim()} berhasil diperbarui.` });
      } else {
        await apiFetch('/api/admin/sub-areas', {
          method: 'POST',
          body: JSON.stringify({
            areaId: Number(saAreaId),
            code: saCode.trim().toUpperCase() || undefined,
            name: saName.trim(),
            description: saDesc.trim() || undefined,
          }),
        });
        setFeedback({ type: 'ok', text: `Sub Area ${saName.trim()} berhasil ditambahkan.` });
      }
      setSubAreaModalOpen(false);
      await Promise.all([loadAdminMasterData(), loadMonitoring()]);
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Gagal menyimpan Sub Area.' });
    } finally {
      setSavingSubArea(false);
    }
  };

  const handleToggleSubAreaActive = async (sa: SubArea) => {
    try {
      await apiFetch(`/api/admin/sub-areas/${sa.id}`, {
        method: 'PUT',
        body: JSON.stringify({ isActive: !sa.isActive }),
      });
      await loadAdminMasterData();
      setFeedback({
        type: 'ok',
        text: `Status Sub Area ${sa.name} diubah menjadi ${!sa.isActive ? 'Aktif' : 'Nonaktif'}.`,
      });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Gagal mengubah status Sub Area.' });
    }
  };

  const handleConfirmDeleteSubArea = async () => {
    if (!confirmDeleteSubArea) return;
    const sa = confirmDeleteSubArea;
    setDeletingSubAreaId(sa.id);
    try {
      await apiFetch(`/api/admin/sub-areas/${sa.id}`, { method: 'DELETE' });
      setConfirmDeleteSubArea(null);
      if (filterSubAreaId === String(sa.id)) {
        setFilterSubAreaId('');
      }
      setFeedback({ type: 'ok', text: `Sub Area ${sa.name} berhasil dihapus.` });
      await Promise.all([loadAdminMasterData(), loadMonitoring()]);
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Gagal menghapus Sub Area.' });
    } finally {
      setDeletingSubAreaId(null);
    }
  };

  const handleQuickCreateArea = async () => {
    if (!quickAreaName.trim()) return;
    setSavingQuickArea(true);
    try {
      const res = await apiFetch<{ area: Area }>('/api/admin/areas', {
        method: 'POST',
        body: JSON.stringify({
          name: quickAreaName.trim(),
        }),
      });
      await loadAdminMasterData();
      setUAreaIds((prev) => Array.from(new Set([...prev, String(res.area.id)])));
      setUSubAreaId('');
      setQuickAreaName('');
      setShowQuickAreaInput(false);
      setFeedback({
        type: 'ok',
        text: `Area ${res.area.name} berhasil dibuat dan otomatis dipilih.`,
      });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Gagal membuat area baru.' });
    } finally {
      setSavingQuickArea(false);
    }
  };

  // ==================== USER CRUD ====================
  const openAddUserModal = () => {
    setEditingUser(null);
    setUName('');
    setUPhone('');
    setUPassword('');
    setURole('Karyawan');
    setUCategory('Sales Representatif');
    setULeaderId('');
    setUAreaIds([]);
    setUSubAreaId('');
    setShowQuickAreaInput(false);
    setQuickAreaName('');
    setUActive(true);
    setUserModalOpen(true);
  };

  const openEditUserModal = (u: User) => {
    setEditingUser(u);
    setUName(u.fullName);
    setUPhone(u.phone);
    setUPassword('');
    setURole(u.role);
    setUCategory(u.employeeCategory || getDefaultCategoryForRole(u.role));
    setULeaderId(u.leaderId ? String(u.leaderId) : '');
    setUAreaIds(u.areaIds ? u.areaIds.map(String) : (u.areaId ? [String(u.areaId)] : []));
    setUSubAreaId(u.subAreaId ? String(u.subAreaId) : '');
    setShowQuickAreaInput(false);
    setQuickAreaName('');
    setUActive(u.isActive);
    setUserModalOpen(true);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingUser(true);
    setFeedback(null);
    const resolvedCategory: EmployeeCategory =
      uRole === 'Karyawan' ? uCategory : getDefaultCategoryForRole(uRole);
    const resolvedLeaderId =
      getRoleRank(uRole) < 5 && uLeaderId ? Number(uLeaderId) : null;
    const resolvedAreaIds = uRole !== 'Super Admin' ? uAreaIds.map(Number) : [];
    if (uRole !== 'Super Admin' && getRoleRank(uRole) <= 3 && resolvedAreaIds.length === 0) {
      setFeedback({ type: 'err', text: 'Pilih minimal satu area penugasan untuk karyawan.' });
      setSavingUser(false);
      return;
    }
    const resolvedAreaId = resolvedAreaIds[0] || null;
    const resolvedSubAreaId =
      resolvedAreaId && uSubAreaId ? Number(uSubAreaId) : null;
    try {
      if (editingUser) {
        await apiFetch(`/api/admin/users/${editingUser.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            fullName: uName,
            phone: uPhone,
            password: uPassword || undefined,
            role: uRole,
            employeeCategory: resolvedCategory,
            leaderId: resolvedLeaderId,
            areaId: resolvedAreaId,
            areaIds: resolvedAreaIds,
            subAreaId: resolvedSubAreaId,
            isActive: uActive,
          }),
        });
        setFeedback({ type: 'ok', text: `Akun ${uName} berhasil diperbarui.` });
      } else {
        const res = await apiFetch<{ id: number; emailAlias: string }>('/api/admin/users', {
          method: 'POST',
          body: JSON.stringify({
            fullName: uName,
            phone: uPhone,
            password: uPassword,
            role: uRole,
            employeeCategory: resolvedCategory,
            leaderId: resolvedLeaderId,
            areaId: resolvedAreaId,
            areaIds: resolvedAreaIds,
            subAreaId: resolvedSubAreaId,
          }),
        });
        setFeedback({
          type: 'ok',
          text: `Karyawan ${uName} berhasil ditambahkan (Akun internal: ${res.emailAlias}).`,
        });
      }
      setUserModalOpen(false);
      await Promise.all([loadAdminMasterData(), loadMonitoring()]);
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Gagal menyimpan data karyawan.' });
    } finally {
      setSavingUser(false);
    }
  };

  // ==================== CUSTOMER & INVOICE CRUD ====================
  useEffect(() => {
    const onCustomersUpdated = () => {
      void loadAdminMasterData();
    };
    window.addEventListener('pbs-customers-updated', onCustomersUpdated);
    return () => {
      window.removeEventListener('pbs-customers-updated', onCustomersUpdated);
    };
  }, [loadAdminMasterData]);

  const openAddCustomerModal = () => {
    setEditingCustomer(null);
    setCCode('');
    setCName('');
    setCPhone('');
    setCAddress('');
    setCAreaId(!isSuperAdmin && effectiveAreas.length === 1 ? String(effectiveAreas[0].id) : '');
    setCSubAreaId('');
    setCOutletType('');
    setCTerminDays('');
    setCCreditLimit('');
    setCActive(true);
    setCustomerModalError(null);
    setCustomerModalOpen(true);
  };

  const openEditCustomerModal = (c: Customer) => {
    setEditingCustomer(c);
    setCCode(c.code);
    setCName(c.name);
    setCPhone(c.phone);
    setCAddress(c.address);
    setCAreaId(c.areaId ? String(c.areaId) : '');
    setCSubAreaId(c.subAreaId ? String(c.subAreaId) : '');
    setCOutletType(c.outletType || '');
    setCTerminDays(c.terminDays !== null && c.terminDays !== undefined ? String(c.terminDays) : '');
    setCCreditLimit(c.creditLimit !== null && c.creditLimit !== undefined ? String(c.creditLimit) : '');
    setCActive(c.isActive);
    setCustomerModalError(null);
    setCustomerModalOpen(true);
  };

  const handleSaveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingCustomerRef.current) return;
    setCustomerModalError(null);
    const cleanName = cName.trim();
    if (!cleanName) {
      setCustomerModalError('Nama Customer / Toko wajib diisi.');
      return;
    }
    const rawPhone = cPhone.trim();
    if (rawPhone) {
      const digits = rawPhone.replace(/\D/g, '');
      if (/[^0-9+\-\s().]/.test(rawPhone) || digits.length < 8 || digits.length > 15) {
        setCustomerModalError('Format nomor HP tidak valid (8–15 digit angka).');
        return;
      }
    }
    const resolvedAreaId = cAreaId ? Number(cAreaId) : null;
    if (!isSuperAdmin && effectiveAreas.length > 0 && !resolvedAreaId) {
      setCustomerModalError('Area / wilayah customer wajib dipilih sesuai cakupan Anda.');
      return;
    }
    const resolvedSubAreaId = resolvedAreaId && cSubAreaId ? Number(cSubAreaId) : null;
    const cleanCode = cCode.trim().toUpperCase();
    const excludeId = editingCustomer ? editingCustomer.id : null;

    if (cleanCode) {
      const dupCode = customers.find(
        (c) => c.id !== excludeId && String(c.code || '').trim().toUpperCase() === cleanCode
      );
      if (dupCode) {
        setCustomerModalError(
          `Kode customer "${cleanCode}" sudah digunakan oleh "${dupCode.name}".`
        );
        return;
      }
    }
    const targetNasKey = buildCustomerNameAreaSubKey(
      cleanName,
      resolvedAreaId,
      resolvedSubAreaId
    );
    const dupByNas = customers.find(
      (c) =>
        c.id !== excludeId &&
        buildCustomerNameAreaSubKey(c.name, c.areaId, c.subAreaId) === targetNasKey
    );
    if (dupByNas) {
      const inactiveNote = dupByNas.isActive ? '' : ' (Nonaktif)';
      setCustomerModalError(
        `Customer "${dupByNas.name}" pada area & sub-area yang sama sudah terdaftar dengan kode ${dupByNas.code}${inactiveNote}.`
      );
      return;
    }
    const targetPhoneKey = normalizeCustomerPhoneComparable(rawPhone);
    if (targetPhoneKey) {
      const dupByPhone = customers.find(
        (c) => c.id !== excludeId && normalizeCustomerPhoneComparable(c.phone) === targetPhoneKey
      );
      if (dupByPhone) {
        const inactiveNote = dupByPhone.isActive ? '' : ' (Nonaktif)';
        setCustomerModalError(
          `Nomor HP "${rawPhone}" sudah terdaftar pada customer "${dupByPhone.name}" dengan kode ${dupByPhone.code}${inactiveNote}.`
        );
        return;
      }
    }

    savingCustomerRef.current = true;
    setSavingCustomer(true);
    setFeedback(null);
    const terminVal = cTerminDays.trim() !== '' ? Math.max(0, Math.round(Number(cTerminDays))) : null;
    const creditVal = cCreditLimit.trim() !== '' ? Math.max(0, Math.round(Number(cCreditLimit))) : null;
    try {
      if (editingCustomer) {
        await apiFetch(`/api/customers/${editingCustomer.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            code: cleanCode || undefined,
            name: cleanName,
            phone: rawPhone,
            address: cAddress.trim(),
            areaId: resolvedAreaId,
            subAreaId: resolvedSubAreaId,
            outletType: cOutletType.trim(),
            terminDays: terminVal,
            creditLimit: creditVal,
            isActive: cActive,
          }),
        });
        setFeedback({ type: 'ok', text: `Data customer ${cleanName} diperbarui.` });
      } else {
        await apiFetch('/api/customers', {
          method: 'POST',
          body: JSON.stringify({
            code: cleanCode || undefined,
            name: cleanName,
            phone: rawPhone,
            address: cAddress.trim(),
            areaId: resolvedAreaId,
            subAreaId: resolvedSubAreaId,
            outletType: cOutletType.trim(),
            terminDays: terminVal,
            creditLimit: creditVal,
          }),
        });
        setFeedback({ type: 'ok', text: `Customer ${cleanName} berhasil ditambahkan.` });
      }
      setCustomerModalOpen(false);
      await loadAdminMasterData();
      window.dispatchEvent(new CustomEvent('pbs-customers-updated'));
    } catch (err: any) {
      const msg = err?.message || 'Gagal menyimpan customer.';
      setCustomerModalError(msg);
      setFeedback({ type: 'err', text: msg });
    } finally {
      savingCustomerRef.current = false;
      setSavingCustomer(false);
    }
  };

  const openDeleteCustomerModal = (c: Customer) => {
    setConfirmDeleteCustomer(c);
    setDeleteCustomerError(null);
    setDeleteCustomerNeedsDeactivate(false);
  };

  const handleConfirmDeleteCustomer = async () => {
    if (!confirmDeleteCustomer || deletingCustomerRef.current) return;
    deletingCustomerRef.current = true;
    setDeletingCustomer(true);
    setDeleteCustomerError(null);
    setDeleteCustomerNeedsDeactivate(false);
    try {
      await apiFetch(`/api/customers/${confirmDeleteCustomer.id}`, {
        method: 'DELETE',
      });
      setFeedback({
        type: 'ok',
        text: `Customer "${confirmDeleteCustomer.name}" [${confirmDeleteCustomer.code}] berhasil dihapus permanen.`,
      });
      setConfirmDeleteCustomer(null);
      await loadAdminMasterData();
      window.dispatchEvent(new CustomEvent('pbs-customers-updated'));
    } catch (err: any) {
      const msg = err?.message || 'Gagal menghapus data customer.';
      setDeleteCustomerError(msg);
      if (err?.status === 409) {
        setDeleteCustomerNeedsDeactivate(true);
      }
    } finally {
      deletingCustomerRef.current = false;
      setDeletingCustomer(false);
    }
  };

  const handleDeactivateCustomerFromModal = async () => {
    if (!confirmDeleteCustomer || deletingCustomerRef.current) return;
    deletingCustomerRef.current = true;
    setDeletingCustomer(true);
    setDeleteCustomerError(null);
    try {
      await apiFetch(`/api/customers/${confirmDeleteCustomer.id}`, {
        method: 'PUT',
        body: JSON.stringify({ isActive: false }),
      });
      setFeedback({
        type: 'ok',
        text: `Customer "${confirmDeleteCustomer.name}" [${confirmDeleteCustomer.code}] berhasil dinonaktifkan.`,
      });
      setConfirmDeleteCustomer(null);
      setDeleteCustomerNeedsDeactivate(false);
      await loadAdminMasterData();
      window.dispatchEvent(new CustomEvent('pbs-customers-updated'));
    } catch (err: any) {
      setDeleteCustomerError(err?.message || 'Gagal menonaktifkan customer.');
    } finally {
      deletingCustomerRef.current = false;
      setDeletingCustomer(false);
    }
  };

  const openAddInvoiceModal = () => {
    setEditingInvoice(null);
    setICustomerId(customers[0] ? String(customers[0].id) : '');
    setINumber('');
    setITotalAmount('');
    setIPaidAmount('0');
    setIDueDate('');
    setINotes('');
    setInvoiceModalOpen(true);
  };

  const openEditInvoiceModal = (inv: Invoice) => {
    setEditingInvoice(inv);
    setICustomerId(String(inv.customerId));
    setINumber(inv.invoiceNumber);
    setITotalAmount(String(inv.totalAmount));
    setIPaidAmount(String(inv.paidAmount));
    setIDueDate(inv.dueDate || '');
    setINotes(inv.notes || '');
    setInvoiceModalOpen(true);
  };

  const handleSaveInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingInvoice(true);
    setFeedback(null);
    try {
      if (editingInvoice) {
        await apiFetch(`/api/invoices/${editingInvoice.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            invoiceNumber: iNumber,
            totalAmount: Number(iTotalAmount),
            paidAmount: Number(iPaidAmount || 0),
            dueDate: iDueDate,
            notes: iNotes,
          }),
        });
        setFeedback({ type: 'ok', text: `Invoice ${iNumber} diperbarui.` });
      } else {
        await apiFetch('/api/invoices', {
          method: 'POST',
          body: JSON.stringify({
            customerId: Number(iCustomerId),
            invoiceNumber: iNumber,
            totalAmount: Number(iTotalAmount),
            dueDate: iDueDate,
            notes: iNotes,
          }),
        });
        setFeedback({ type: 'ok', text: `Invoice ${iNumber} berhasil ditambahkan.` });
      }
      setInvoiceModalOpen(false);
      await loadAdminMasterData();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Gagal menyimpan invoice.' });
    } finally {
      setSavingInvoice(false);
    }
  };

  // ==================== PRODUCT CRUD & EXCEL IMPORT ====================
  const openAddProductModal = () => {
    setEditingProduct(null);
    setPSku('');
    setPName('');
    setPCategory('Sembako');
    setPUnit('pack');
    setPPrice('');
    setPPacksPerCarton('');
    setPGramasi('');
    setPActive(true);
    setProductModalOpen(true);
  };

  const openEditProductModal = (p: Product) => {
    setEditingProduct(p);
    setPSku(p.sku);
    setPName(p.name);
    setPCategory(p.category);
    setPUnit(p.unit);
    setPPrice(String(p.unitPrice));
    setPPacksPerCarton(p.packsPerCarton != null ? String(p.packsPerCarton) : '');
    const resolvedG = resolveProductGramasiGrams(p);
    setPGramasi(resolvedG != null ? String(resolvedG) : '');
    setPActive(p.isActive);
    setProductModalOpen(true);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedPacks = pPacksPerCarton.trim();
    let parsedPacks: number | null = null;
    if (trimmedPacks !== '') {
      const n = Number(trimmedPacks);
      if (!Number.isInteger(n) || n <= 0) {
        setFeedback({
          type: 'err',
          text: 'Isi per Ctn harus berupa bilangan bulat positif (atau kosongkan jika belum diatur).',
        });
        return;
      }
      parsedPacks = n;
    }

    const trimmedGramasi = pGramasi.trim();
    let parsedGramasi: number | null = null;
    if (trimmedGramasi !== '') {
      parsedGramasi = parseGramasiGrams(trimmedGramasi);
      if (!parsedGramasi) {
        setFeedback({
          type: 'err',
          text: 'Gramasi harus berupa angka positif (contoh: 375, 500 gr, atau 1 kg).',
        });
        return;
      }
    }

    setSavingProduct(true);
    setFeedback(null);
    try {
      if (editingProduct) {
        await apiFetch(`/api/products/${editingProduct.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            sku: pSku,
            name: pName,
            category: pCategory,
            unit: pUnit,
            unitPrice: Number(pPrice),
            packsPerCarton: parsedPacks,
            gramasiGrams: parsedGramasi,
            isActive: pActive,
          }),
        });
        setFeedback({ type: 'ok', text: `Produk ${pName} berhasil diperbarui.` });
      } else {
        await apiFetch('/api/products', {
          method: 'POST',
          body: JSON.stringify({
            sku: pSku,
            name: pName,
            category: pCategory,
            unit: pUnit,
            unitPrice: Number(pPrice),
            packsPerCarton: parsedPacks,
            gramasiGrams: parsedGramasi,
          }),
        });
        setFeedback({ type: 'ok', text: `Produk ${pName} berhasil ditambahkan.` });
      }
      setProductModalOpen(false);
      await loadAdminMasterData();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Gagal menyimpan produk.' });
    } finally {
      setSavingProduct(false);
    }
  };

  const handleDownloadTemplateExcel = () => {
    const templateRows = [
      {
        'Kode/SKU Barang': 'BRS-001',
        'Nama Produk': 'Beras Premium Berkah 5kg',
        Kategori: 'Beras & Pangan Pokok',
        Gramasi: '5 kg',
        Satuan: 'pack',
        'Isi per Ctn': 10,
        'Harga Satuan': 74000,
      },
      {
        'Kode/SKU Barang': 'MYK-002',
        'Nama Produk': 'Minyak Goreng Sentosa 2L',
        Kategori: 'Minyak Goreng',
        Gramasi: '2000 gr',
        Satuan: 'pack',
        'Isi per Ctn': 6,
        'Harga Satuan': 36500,
      },
      {
        'Kode/SKU Barang': 'GLA-003',
        'Nama Produk': 'Gula Pasir Kristal 1kg',
        Kategori: 'Gula & Tepung',
        Gramasi: '1000 gr',
        Satuan: 'pack',
        'Isi per Ctn': 15,
        'Harga Satuan': 17500,
      },
    ];
    const ws = XLSX.utils.json_to_sheet(templateRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'MasterProduk');
    XLSX.writeFile(wb, 'Template_Master_Produk_PBS.xlsx');
  };

  const productCategories = useMemo(() => {
    return Array.from(new Set(products.map((p) => p.category).filter(Boolean))).sort((a, b) =>
      a.localeCompare(b, 'id')
    );
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return products.filter((p) => {
      if (productFilterCategory && p.category !== productFilterCategory) return false;
      if (productFilterStatus === 'active' && !p.isActive) return false;
      if (productFilterStatus === 'inactive' && p.isActive) return false;
      if (q) {
        const hay = `${p.sku} ${p.name} ${p.category} ${p.unit}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [products, productSearch, productFilterCategory, productFilterStatus]);

  const selectedProductSet = useMemo(() => new Set(selectedProductIds), [selectedProductIds]);
  const allFilteredProductsSelected =
    filteredProducts.length > 0 && filteredProducts.every((p) => selectedProductSet.has(p.id));
  const someFilteredProductsSelected =
    filteredProducts.some((p) => selectedProductSet.has(p.id)) && !allFilteredProductsSelected;

  useEffect(() => {
    if (selectAllProductsRef.current) {
      selectAllProductsRef.current.indeterminate = someFilteredProductsSelected;
    }
  }, [someFilteredProductsSelected]);

  const toggleSelectProduct = (productId: number) => {
    setSelectedProductIds((prev) =>
      prev.includes(productId) ? prev.filter((id) => id !== productId) : [...prev, productId]
    );
  };

  const handleToggleSelectAllFilteredProducts = () => {
    if (filteredProducts.length === 0) return;
    const filteredIds = filteredProducts.map((p) => p.id);
    if (allFilteredProductsSelected) {
      const filteredSet = new Set(filteredIds);
      setSelectedProductIds((prev) => prev.filter((id) => !filteredSet.has(id)));
    } else {
      setSelectedProductIds((prev) => Array.from(new Set([...prev, ...filteredIds])));
    }
  };

  const handleConfirmBulkDeleteProducts = async () => {
    if (selectedProductIds.length === 0) return;
    setDeletingProducts(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ ok: boolean; deletedCount: number; notFoundCount: number }>(
        '/api/products/bulk-delete',
        {
          method: 'POST',
          body: JSON.stringify({ ids: selectedProductIds }),
        }
      );
      setShowDeleteProductsModal(false);
      setSelectedProductIds([]);
      setFeedback({
        type: 'ok',
        text: `${res.deletedCount} produk berhasil dihapus dari Master Data Produk.`,
      });
      await loadAdminMasterData();
    } catch (err: any) {
      setFeedback({
        type: 'err',
        text: err.message || 'Gagal menghapus produk terpilih.',
      });
    } finally {
      setDeletingProducts(false);
    }
  };

  const handleExcelFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const firstSheet = wb.Sheets[wb.SheetNames[0]];
      const rawRows = XLSX.utils.sheet_to_json<Record<string, any>>(firstSheet, { defval: '' });

      const normalizeHeader = (header: string) =>
        String(header || '')
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, ' ')
          .trim();

      const allHeaders: string[] = [];
      const seenHeaders = new Set<string>();
      for (const row of rawRows) {
        for (const key of Object.keys(row)) {
          if (!seenHeaders.has(key)) {
            seenHeaders.add(key);
            allHeaders.push(key);
          }
        }
      }

      const pickColumn = (
        exactAliases: string[],
        fallbackMatchers: Array<(norm: string) => boolean>,
        usedKeys: Set<string>,
        forbiddenTokens: string[]
      ): string | null => {
        const available = allHeaders.filter((h) => !usedKeys.has(h));
        for (const alias of exactAliases) {
          const found = available.find((h) => normalizeHeader(h) === alias);
          if (found) return found;
        }
        for (const matcher of fallbackMatchers) {
          const found = available.find((h) => {
            const norm = normalizeHeader(h);
            if (!norm) return false;
            if (forbiddenTokens.some((tok) => norm.split(' ').includes(tok) || norm.includes(tok))) {
              return false;
            }
            return matcher(norm);
          });
          if (found) return found;
        }
        return null;
      };

      const usedKeys = new Set<string>();
      const skuKey = pickColumn(
        [
          'kode sku barang',
          'kode sku',
          'sku barang',
          'kode barang',
          'kode produk',
          'sku',
          'kode',
          'code',
          'product code',
          'item code',
        ],
        [
          (n) => /\bsku\b/.test(n),
          (n) => /\bkode\b/.test(n) || /\bcode\b/.test(n),
        ],
        usedKeys,
        ['nama', 'name']
      );
      if (skuKey) usedKeys.add(skuKey);

      const nameKey = pickColumn(
        [
          'nama produk',
          'nama barang',
          'nama item',
          'product name',
          'item name',
          'nama',
          'name',
          'produk',
          'barang',
          'deskripsi produk',
        ],
        [
          (n) => /\bnama\b/.test(n) || /\bname\b/.test(n),
          (n) =>
            /\bproduk\b/.test(n) ||
            /\bproduct\b/.test(n) ||
            /\bbarang\b/.test(n) ||
            /\bitem\b/.test(n),
        ],
        usedKeys,
        [
          'sku',
          'kode',
          'code',
          'kategori',
          'category',
          'satuan',
          'unit',
          'harga',
          'price',
          'isi',
          'dus',
          'ctn',
          'carton',
          'karton',
          'gramasi',
          'weight',
          'berat',
        ]
      );
      if (nameKey) usedKeys.add(nameKey);

      const categoryKey = pickColumn(
        ['kategori', 'kategori produk', 'kategori barang', 'category', 'jenis', 'jenis barang'],
        [(n) => n.includes('kategori') || n.includes('category') || n.includes('jenis')],
        usedKeys,
        ['sku', 'kode', 'nama', 'harga', 'price', 'isi', 'dus', 'ctn', 'carton', 'karton', 'gramasi', 'berat', 'weight']
      );
      if (categoryKey) usedKeys.add(categoryKey);

      const unitKey = pickColumn(
        ['satuan', 'satuan barang', 'unit', 'uom', 'kemasan'],
        [(n) => n.includes('satuan') || n.includes('uom') || /\bunit\b/.test(n) || n.includes('kemasan')],
        usedKeys,
        ['harga', 'price', 'nominal', 'sku', 'kode', 'nama', 'isi', 'dus', 'ctn', 'carton', 'karton', 'gramasi', 'berat']
      );
      if (unitKey) usedKeys.add(unitKey);

      const priceKey = pickColumn(
        ['harga satuan', 'harga satuan rp', 'harga jual', 'harga', 'unit price', 'price', 'harga rp', 'nominal'],
        [(n) => n.includes('harga') || n.includes('price') || n.includes('nominal')],
        usedKeys,
        ['sku', 'kode', 'nama', 'kategori', 'isi', 'dus', 'ctn', 'carton', 'karton', 'gramasi', 'berat']
      );
      if (priceKey) usedKeys.add(priceKey);

      const packsKey = pickColumn(
        [
          'isi per dus',
          'isi dus',
          'isi karton',
          'isi per karton',
          'isi ctn',
          'isi per ctn',
          'pack ctn',
          'pack per ctn',
          'pack dus',
          'pack per dus',
          'qty per dus',
          'qty per ctn',
          'qty per karton',
          'packs per carton',
          'isi pack per dus',
          'pack per carton',
        ],
        [
          (n) =>
            (n.includes('isi') || n.includes('pack') || n.includes('qty')) &&
            (n.includes('dus') || n.includes('ctn') || n.includes('carton') || n.includes('karton')),
        ],
        usedKeys,
        ['harga', 'price', 'nominal', 'nama', 'sku', 'kode', 'kategori', 'gramasi', 'berat']
      );
      if (packsKey) usedKeys.add(packsKey);

      const gramasiKey = pickColumn(
        ['gramasi', 'gramasi gr', 'gramasi pack', 'berat', 'berat bersih', 'netto', 'gram', 'weight'],
        [
          (n) =>
            n.includes('gramasi') ||
            n.includes('netto') ||
            /\bberat\b/.test(n) ||
            /\bweight\b/.test(n) ||
            /\bgram\b/.test(n),
        ],
        usedKeys,
        ['harga', 'price', 'nominal', 'nama', 'sku', 'kode', 'kategori', 'isi', 'dus', 'ctn', 'carton', 'karton']
      );
      if (gramasiKey) usedKeys.add(gramasiKey);

      const parseExcelPrice = (rawVal: unknown): number => {
        if (typeof rawVal === 'number') {
          return Number.isFinite(rawVal) ? Math.round(rawVal) : NaN;
        }
        const cleaned = String(rawVal ?? '')
          .trim()
          .replace(/^(rp|idr)\s*/i, '')
          .replace(/\s+/g, '');
        if (!cleaned) return 0;
        if (/^-?\d{1,3}(\.\d{3})+$/.test(cleaned)) {
          return Math.round(Number(cleaned.replace(/\./g, '')));
        }
        if (/^-?\d{1,3}(,\d{3})+$/.test(cleaned)) {
          return Math.round(Number(cleaned.replace(/,/g, '')));
        }
        if (/^-?\d{1,3}(\.\d{3})+,\d{1,2}$/.test(cleaned)) {
          return Math.round(Number(cleaned.replace(/\./g, '').replace(',', '.')));
        }
        if (/^-?\d{1,3}(,\d{3})+\.\d{1,2}$/.test(cleaned)) {
          return Math.round(Number(cleaned.replace(/,/g, '')));
        }
        const numeric = cleaned.replace(/[^\d.-]/g, '');
        if (!numeric || numeric === '-' || numeric === '.') return NaN;
        return Math.round(Number(numeric));
      };

      const parseOptionalExcelPacks = (rawVal: unknown): number | null | 'INVALID' => {
        if (rawVal === null || rawVal === undefined) return null;
        if (typeof rawVal === 'number') {
          if (!Number.isFinite(rawVal)) return 'INVALID';
          return Number.isInteger(rawVal) && rawVal > 0 ? rawVal : 'INVALID';
        }
        const rawStr = String(rawVal).trim();
        if (!rawStr) return null;
        const stripped = rawStr
          .replace(/\s*(pack|pcs|bks|bungkus|sachet|btl|botol|pouch|sak)\s*(\/\s*(dus|ctn|karton))?$/i, '')
          .trim();
        if (!/^\d+$/.test(stripped)) return 'INVALID';
        const num = Number(stripped);
        return Number.isInteger(num) && num > 0 ? num : 'INVALID';
      };

      const parseOptionalExcelGramasi = (rawVal: unknown): number | null | 'INVALID' => {
        if (rawVal === null || rawVal === undefined) return null;
        if (typeof rawVal === 'string' && rawVal.trim() === '') return null;
        const g = parseGramasiGrams(rawVal);
        return g ? g : 'INVALID';
      };

      const nonEmptyRows = rawRows
        .map((row, idx) => ({ row, rowNum: idx + 2 }))
        .filter(({ row }) =>
          Object.entries(row).some(([k, v]) => !k.startsWith('__EMPTY') && String(v ?? '').trim() !== '')
        );

      const existingSkus = new Set(products.map((p) => p.sku.trim().toUpperCase()));
      const seenInFile = new Set<string>();

      const parsed: ParsedImportRow[] = nonEmptyRows.map(({ row, rowNum }) => {
        const sku = String(skuKey ? row[skuKey] : '').trim().toUpperCase();
        const name = String(nameKey ? row[nameKey] : '').trim();
        const category = String(categoryKey ? row[categoryKey] : '').trim() || 'Umum';
        const unit = String(unitKey ? row[unitKey] : '').trim() || 'pcs';
        const unitPrice = parseExcelPrice(priceKey ? row[priceKey] : 0);
        const rawPacks = packsKey ? parseOptionalExcelPacks(row[packsKey]) : undefined;
        const rawGramasi = gramasiKey ? parseOptionalExcelGramasi(row[gramasiKey]) : undefined;

        let error: string | undefined;
        if (!sku) error = 'Kode/SKU kosong';
        else if (!name) error = 'Nama Produk kosong';
        else if (!Number.isFinite(unitPrice) || unitPrice < 0) error = 'Harga Satuan tidak valid';
        else if (rawPacks === 'INVALID') error = 'Isi per Ctn harus bilangan bulat positif';
        else if (rawGramasi === 'INVALID') error = 'Gramasi tidak valid (contoh: 375 gr atau 1 kg)';

        const isDuplicateInFile = Boolean(sku && seenInFile.has(sku));
        if (sku) seenInFile.add(sku);
        const existsInDb = Boolean(sku && existingSkus.has(sku));

        const fallbackGramasi =
          rawGramasi === 'INVALID'
            ? null
            : rawGramasi ?? parseGramasiGrams(category) ?? parseGramasiGrams(name);

        return {
          rowNum,
          sku,
          name,
          category,
          unit,
          unitPrice: Number.isFinite(unitPrice) ? unitPrice : 0,
          packsPerCarton: rawPacks === 'INVALID' ? null : rawPacks,
          gramasiGrams: fallbackGramasi,
          error,
          isDuplicateInFile,
          existsInDb,
        };
      });

      setImportFileName(file.name);
      setImportSummary(null);
      setImportPreview(parsed);
      setFeedback(null);
    } catch {
      setFeedback({
        type: 'err',
        text: 'Gagal membaca file Excel/CSV. Pastikan format .xlsx, .xls, atau .csv valid.',
      });
    } finally {
      e.target.value = '';
    }
  };

  const handleConfirmImport = async () => {
    if (!importPreview) return;
    const validItems = importPreview.filter((r) => !r.error && !r.isDuplicateInFile);
    const invalidCount = importPreview.filter((r) => Boolean(r.error)).length;
    const inFileDupCount = importPreview.filter((r) => !r.error && Boolean(r.isDuplicateInFile)).length;

    if (validItems.length === 0) {
      setImportSummary({
        fileName: importFileName || 'File Impor',
        totalRows: importPreview.length,
        inserted: 0,
        updated: 0,
        skipped: inFileDupCount,
        failed: invalidCount,
      });
      setFeedback({
        type: 'err',
        text: `Tidak ada baris valid untuk diimpor (${invalidCount} gagal/tidak valid, ${inFileDupCount} duplikat di file).`,
      });
      return;
    }

    setImportingProducts(true);
    try {
      const res = await apiFetch<{ inserted: number; updated: number; skipped: number; failed?: number }>(
        '/api/products/bulk-import',
        {
          method: 'POST',
          body: JSON.stringify({
            mode: importMode,
            items: validItems,
          }),
        }
      );
      const totalSkipped = res.skipped + inFileDupCount;
      const totalFailed = (res.failed ?? 0) + invalidCount;

      setImportSummary({
        fileName: importFileName || 'File Impor',
        totalRows: importPreview.length,
        inserted: res.inserted,
        updated: res.updated,
        skipped: totalSkipped,
        failed: totalFailed,
      });
      setImportPreview(null);
      setFeedback({
        type: 'ok',
        text: `Impor selesai: ${res.inserted} ditambahkan, ${res.updated} diperbarui, ${totalSkipped} dilewati, ${totalFailed} gagal.`,
      });
      await loadAdminMasterData();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Gagal mengimpor produk.' });
    } finally {
      setImportingProducts(false);
    }
  };

  // ==================== TARGETS & SETTINGS ====================
  const handleSaveGlobalSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingGlobal(true);
    setFeedback(null);
    try {
      await apiFetch('/api/admin/settings-targets', {
        method: 'PUT',
        body: JSON.stringify({
          allowPriceAdjustment: allowPriceAdj,
          globalTargetPeriod: gPeriod,
          globalTargetAmount: Number(gAmount || 0),
          globalTargetQty: Number(gQty || 0),
          globalTargetTons: Number(String(gTons || '0').replace(',', '.')),
          closingReminderDays: Number(gClosingDays || 5),
          storageQuotaMb: Number(gStorageQuotaMb || 1000),
        }),
      });
      setFeedback({ type: 'ok', text: 'Target Global, pengaturan closing & batas kuota penyimpanan berhasil disimpan.' });
      await Promise.all([loadAdminMasterData(), loadMonitoring()]);
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Gagal menyimpan pengaturan.' });
    } finally {
      setSavingGlobal(false);
    }
  };

  const resetEmployeeTargetForm = () => {
    setEditingTargetId(null);
    setTUserId('');
    setTPeriod('bulanan');
    setTTransactionType('all');
    setTAmount('');
    setTQty('');
    setTTons('');
    setTScopeType('all');
    setTProductIds([]);
    setTCategory('');
  };

  const handleStartEditEmployeeTarget = (
    et: NonNullable<typeof settingsData>['employeeTargets'][number]
  ) => {
    setActiveTargetSettingPanel('employee');
    setEditingTargetId(et.id);
    setTUserId(String(et.userId));
    setTPeriod(et.period);
    setTTransactionType(et.transactionType || 'all');
    setTAmount(et.targetAmount > 0 ? String(et.targetAmount) : '');
    setTQty(et.targetQty > 0 ? String(et.targetQty) : '');
    setTTons((et.targetTons ?? 0) > 0 ? String(et.targetTons) : '');
    const existingIds =
      et.productIds && et.productIds.length > 0
        ? et.productIds
        : et.productId
        ? [et.productId]
        : [];
    if (existingIds.length > 0) {
      setTScopeType('product');
      setTProductIds(existingIds);
      setTCategory('');
    } else if (et.category) {
      setTScopeType('category');
      setTProductIds([]);
      setTCategory(et.category);
    } else {
      setTScopeType('all');
      setTProductIds([]);
      setTCategory('');
    }
    setFeedback(null);
  };

  const handleCreateEmployeeTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tUserId) {
      setFeedback({ type: 'err', text: 'Pilih karyawan bawahan terlebih dahulu.' });
      return;
    }
    if (tScopeType === 'product' && tProductIds.length === 0) {
      setFeedback({
        type: 'err',
        text: 'Pilih minimal 1 produk aktif untuk cakupan produk spesifik.',
      });
      return;
    }
    const parsedAmount = Number(tAmount || 0);
    const parsedQty = Number(tQty || 0);
    const parsedTons = Number(String(tTons || '0').replace(',', '.'));
    if (parsedAmount <= 0 && parsedQty <= 0 && parsedTons <= 0) {
      setFeedback({
        type: 'err',
        text: 'Isi minimal salah satu target: Nominal (Rp), Quantity (Unit), atau Tonase (Ton) lebih dari 0.',
      });
      return;
    }

    setSavingEmpTarget(true);
    setFeedback(null);
    try {
      const payload = {
        userId: Number(tUserId),
        period: tPeriod,
        transactionType: tTransactionType,
        targetAmount: parsedAmount,
        targetQty: parsedQty,
        targetTons: parsedTons,
        scopeType: tScopeType,
        productIds: tScopeType === 'product' ? tProductIds : [],
        category: tScopeType === 'category' && tCategory ? tCategory : null,
      };
      if (editingTargetId !== null) {
        await apiFetch(`/api/admin/employee-targets/${editingTargetId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setFeedback({ type: 'ok', text: 'Target spesifik bawahan berhasil diperbarui.' });
      } else {
        await apiFetch('/api/admin/employee-targets', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setFeedback({ type: 'ok', text: 'Target spesifik karyawan berhasil ditetapkan.' });
      }
      resetEmployeeTargetForm();
      await loadAdminMasterData();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Gagal menyimpan target karyawan.' });
    } finally {
      setSavingEmpTarget(false);
    }
  };

  const handleDeleteEmployeeTarget = async (id: number) => {
    setDeletingTargetId(id);
    setFeedback(null);
    try {
      await apiFetch(`/api/admin/employee-targets/${id}`, { method: 'DELETE' });
      if (editingTargetId === id) {
        resetEmployeeTargetForm();
      }
      setConfirmDeleteTargetId(null);
      setFeedback({ type: 'ok', text: 'Target spesifik karyawan berhasil dihapus.' });
      await loadAdminMasterData();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Gagal menghapus target.' });
    } finally {
      setDeletingTargetId(null);
    }
  };

  // ==================== ANNOUNCEMENT CRUD ====================
  const resetAnnouncementForm = () => {
    setEditingAnnId(null);
    setAnnTitle('');
    setAnnContent('');
    setAnnPriority('Normal');
    setAnnPinned(false);
  };

  const handleSaveAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAnn(true);
    setFeedback(null);
    try {
      if (editingAnnId) {
        await apiFetch(`/api/admin/announcements/${editingAnnId}`, {
          method: 'PUT',
          body: JSON.stringify({
            title: annTitle,
            content: annContent,
            priority: annPriority,
            isPinned: annPinned,
          }),
        });
        setFeedback({ type: 'ok', text: 'Pengumuman berhasil diperbarui.' });
      } else {
        await apiFetch('/api/admin/announcements', {
          method: 'POST',
          body: JSON.stringify({
            title: annTitle,
            content: annContent,
            priority: annPriority,
            isPinned: annPinned,
          }),
        });
        setFeedback({ type: 'ok', text: 'Pengumuman baru dipublikasikan ke seluruh karyawan.' });
      }
      resetAnnouncementForm();
      await loadAdminMasterData();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Gagal menyimpan pengumuman.' });
    } finally {
      setSavingAnn(false);
    }
  };

  const handleToggleAnnField = async (
    ann: Announcement,
    patch: { isPinned?: boolean; isActive?: boolean }
  ) => {
    try {
      await apiFetch(`/api/admin/announcements/${ann.id}`, {
        method: 'PUT',
        body: JSON.stringify(patch),
      });
      await loadAdminMasterData();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Gagal memperbarui status pengumuman.' });
    }
  };

  const handleDeleteAnnouncement = async (id: number) => {
    try {
      await apiFetch(`/api/admin/announcements/${id}`, { method: 'DELETE' });
      setFeedback({ type: 'ok', text: 'Pengumuman berhasil dihapus.' });
      await loadAdminMasterData();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Gagal menghapus pengumuman.' });
    }
  };

  const handleApproveAnnouncement = async (id: number) => {
    try {
      await apiFetch(`/api/admin/announcements/${id}/approval`, {
        method: 'POST',
        body: JSON.stringify({ decision: 'approved' }),
      });
      setFeedback({ type: 'ok', text: 'Pengumuman Tim Event berhasil disetujui dan aktif.' });
      await loadAdminMasterData();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Gagal menyetujui pengumuman.' });
    }
  };

  const handleRejectAnnouncement = async (id: number) => {
    const reason = window.prompt('Tuliskan alasan penolakan pengumuman Tim Event (wajib diisi):');
    if (reason === null) return;
    if (reason.trim().length < 3) {
      setFeedback({ type: 'err', text: 'Alasan penolakan wajib diisi minimal 3 karakter.' });
      return;
    }
    try {
      await apiFetch(`/api/admin/announcements/${id}/approval`, {
        method: 'POST',
        body: JSON.stringify({ decision: 'rejected', approvalNote: reason.trim() }),
      });
      setFeedback({ type: 'ok', text: 'Pengumuman Tim Event ditolak.' });
      await loadAdminMasterData();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Gagal menolak pengumuman.' });
    }
  };

  // ==================== COMPANY LOGO UPLOAD / RESET ====================
  const handleLogoFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) {
      setFeedback({ type: 'err', text: 'Ukuran file logo maksimal 3MB.' });
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setLogoPreviewDataUrl(String(reader.result || ''));
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleUploadCompanyLogo = async () => {
    if (!logoPreviewDataUrl) return;
    setSavingLogo(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ hasCustomLogo: boolean; logoUrl: string | null }>(
        '/api/admin/branding/logo',
        {
          method: 'POST',
          body: JSON.stringify({ dataUrl: logoPreviewDataUrl }),
        }
      );
      onLogoUpdated(res.logoUrl);
      setLogoPreviewDataUrl(null);
      setLogoModalOpen(false);
      setFeedback({
        type: 'ok',
        text: 'Logo asli perusahaan berhasil diperbarui di seluruh halaman.',
      });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Gagal mengunggah logo perusahaan.' });
    } finally {
      setSavingLogo(false);
    }
  };

  const handleResetCompanyLogo = async () => {
    setSavingLogo(true);
    setFeedback(null);
    try {
      await apiFetch('/api/admin/branding/logo', { method: 'DELETE' });
      onLogoUpdated(null);
      setLogoPreviewDataUrl(null);
      setLogoModalOpen(false);
      setFeedback({ type: 'ok', text: 'Logo perusahaan dikembalikan ke logo bawaan.' });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.message || 'Gagal mereset logo.' });
    } finally {
      setSavingLogo(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl px-3 py-5 sm:px-6">
      {/* Top Admin / Manager Workspace Navigation */}
      <div className="mb-5 flex flex-col gap-3 border-b border-slate-200 pb-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-1.5 overflow-x-auto max-w-full rounded-xl bg-slate-100 p-1 sm:flex-wrap">
          {[
            { id: 'monitoring', label: 'Monitoring & Peta', icon: <MapIcon className="h-4 w-4 shrink-0" />, show: true },
            { id: 'attendance_recap', label: 'Rekap Absensi', icon: <FileSpreadsheet className="h-4 w-4 shrink-0" />, show: true },
            { id: 'users', label: 'Karyawan & Tim', icon: <Users className="h-4 w-4 shrink-0" />, show: isSuperAdmin },
            { id: 'areas', label: 'Master Area & Sub Area', icon: <MapPin className="h-4 w-4 shrink-0" />, show: isSuperAdmin },
            { id: 'products', label: 'Master Produk', icon: <Package className="h-4 w-4 shrink-0" />, show: isSuperAdmin },
            { id: 'customers', label: 'Customer & Tagihan', icon: <Building2 className="h-4 w-4 shrink-0" />, show: true },
            {
              id: 'spreading_customers',
              label: 'Warung / Lapak / Pembakar',
              icon: <Store className="h-4 w-4 shrink-0" />,
              show: currentUserRank >= 3,
            },
            {
              id: 'noo_outlets',
              label: 'Outlet NOO',
              icon: <CheckCircle2 className="h-4 w-4 shrink-0" />,
              show: true,
            },
            {
              id: 'targets',
              label: isSuperAdmin ? 'Target & Pengaturan' : 'Evaluasi Target Tim',
              icon: <Target className="h-4 w-4 shrink-0" />,
              show: true,
            },
            {
              id: 'event_module',
              label: 'Tim Event',
              icon: <Sparkles className="h-4 w-4 shrink-0" />,
              show: true,
            },
            { id: 'announcements', label: 'Pengumuman', icon: <Megaphone className="h-4 w-4 shrink-0" />, show: isSuperAdmin },
            {
              id: 'sales_rep_po',
              label: 'PO & Penawaran',
              icon: <ShoppingCart className="h-4 w-4 shrink-0" />,
              show: currentUserRank >= 3 && !isSuperAdmin,
            },
            { id: 'my_workspace', label: 'Absensi & Data Saya', icon: <Home className="h-4 w-4 shrink-0" />, show: !isSuperAdmin },
          ]
            .filter((tab) => tab.show)
            .map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as AdminTab)}
                className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg px-3.5 py-2 text-xs sm:text-sm font-bold transition whitespace-nowrap shrink-0 ${
                  activeTab === tab.id
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-700 hover:text-slate-950'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            ))}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
          {isSuperAdmin && (
            <button
              type="button"
              onClick={() => {
                setLogoPreviewDataUrl(null);
                setLogoModalOpen(true);
              }}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-amber-400 bg-amber-50 px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-amber-100 whitespace-nowrap shrink-0"
            >
              <ImageIcon className="h-3.5 w-3.5 text-orange-600 shrink-0" />
              <span>Ganti Logo Perusahaan</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              loadMonitoring();
              loadAdminMasterData();
            }}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-900 hover:bg-slate-100 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5 shrink-0" />
            <span>Muat Ulang</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`mb-5 flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm font-bold ${
            feedback.type === 'ok'
              ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
              : 'border-red-300 bg-red-50 text-red-900'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs underline shrink-0"
          >
            Tutup
          </button>
        </div>
      )}

      {/* ==================== TAB 1: MONITORING & LIVE MAP ==================== */}
      {activeTab === 'monitoring' && (
        <div className="space-y-4 sm:space-y-5">
          {/* Hierarchy Monitoring Scope Info for ASM / RSM / NSM */}
          {!isSuperAdmin && (
            <div
              className={`rounded-2xl border px-4 py-2.5 text-xs sm:text-sm ${
                monitoring?.missingScope
                  ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/30 text-amber-950 dark:text-amber-200'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-slate-800 dark:text-slate-200'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-extrabold text-slate-950">
                    Cakupan Monitoring ({getRoleDisplayLabel(currentUser.role)}):
                  </span>{' '}
                  <span className="font-semibold text-slate-700">
                    {monitoring?.scopeDescription || 'Memuat cakupan hirarki & wilayah...'}
                  </span>
                </div>
                {currentUser.areaName && (
                  <span className="rounded-md border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-extrabold text-blue-900">
                    Area {currentUser.areaName}
                  </span>
                )}
              </div>
              {monitoring?.missingScope && (
                <p className="mt-1 text-xs font-semibold text-amber-900">
                  Akun Anda belum memiliki bawahan pada struktur hirarki atau penugasan wilayah kerja. Hubungi Super Admin untuk menetapkan area kerja atau bawahan langsung Anda.
                </p>
              )}
            </div>
          )}

          {/* Closing & Global Target Quick Alert Strip */}
          {settingsData?.closingStatus && (settingsData.closingStatus.isClosingWindow || (monitoring?.summary.globalTarget && !monitoring.summary.globalTarget.isAchieved && monitoring.summary.globalTarget.targetAmount > 0)) && (
            <div
              className={`global-target-alert-strip flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 px-4 py-3 text-xs sm:text-sm shadow-md ${
                settingsData.closingStatus.isClosingWindow
                  ? 'global-target-alert-closing border-[#f59e0b] bg-[#0f172a] text-[#f8fafc]'
                  : 'border-[#ef4444] bg-[#0f172a] text-[#f8fafc]'
              }`}
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle
                  className={`global-target-alert-icon mt-0.5 h-4 w-4 shrink-0 ${
                    settingsData.closingStatus.isClosingWindow ? 'text-[#fbbf24]' : 'text-[#f87171]'
                  }`}
                />
                <div>
                  <span className="global-target-alert-title font-extrabold text-[#f8fafc]">
                    {settingsData.closingStatus.isClosingWindow
                      ? settingsData.closingStatus.daysRemaining === 0
                        ? `Pengingat Closing Akhir Bulan (${settingsData.closingStatus.monthLabel}) — Hari Terakhir Closing!`
                        : `Pengingat Closing Akhir Bulan (${settingsData.closingStatus.monthLabel}) — Sisa ${settingsData.closingStatus.daysRemaining} Hari (H-${settingsData.closingStatus.daysRemaining})`
                      : `Target Global (${monitoring?.summary.globalTarget?.period || 'bulanan'}) Belum Tercapai`}
                  </span>
                  {monitoring?.summary.globalTarget && (monitoring.summary.globalTarget.shortfallAmount ?? 0) > 0 && (
                    <span className="global-target-alert-shortfall ml-2 font-mono text-xs font-extrabold text-[#fde047] tabular-nums">
                      · Kekurangan Global: {formatRupiah(monitoring.summary.globalTarget.shortfallAmount ?? 0)}
                    </span>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('targets')}
                className="global-target-alert-cta inline-flex min-h-[36px] items-center rounded-lg border border-orange-400/50 bg-[#ea580c] px-3 py-1.5 text-xs font-extrabold text-[#ffffff] hover:bg-[#c2410c] transition whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
              >
                Lihat Evaluasi &amp; Pengelompokan Target →
              </button>
            </div>
          )}

          {/* Storage Threshold Reminder Banner (Tahap Waspada >=75% & Tahap Kritis >=90%) */}
          {(() => {
            const st = monitoring?.storageStatus || settingsData?.storageStatus;
            if (!st || st.status === 'normal') return null;
            const isCritical = st.status === 'critical';
            return (
              <div
                className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 px-4 py-3 text-xs sm:text-sm shadow-sm ${
                  isCritical ? 'storage-banner-critical' : 'storage-banner-warning'
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <AlertTriangle className="storage-banner-icon mt-0.5 h-5 w-5 shrink-0" />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="storage-banner-title font-extrabold">
                        {isCritical
                          ? `Peringatan Kritis Penyimpanan (${st.usagePct.toFixed(1)}% Terpakai — Hampir Penuh!)`
                          : `Peringatan Tahap Waspada Penyimpanan (${st.usagePct.toFixed(1)}% Terpakai)`}
                      </span>
                      <span className="rounded-md bg-black/15 px-2 py-0.5 font-mono text-[11px] font-extrabold tabular-nums">
                        {st.usedMb.toFixed(2)} MB / {st.quotaMb.toLocaleString('id-ID')} MB · {st.totalPhotos.toLocaleString('id-ID')} foto
                      </span>
                    </div>
                    <p className="storage-banner-sub mt-0.5 text-[11px] sm:text-xs font-semibold">
                      {isCritical
                        ? 'Kapasitas penyimpanan mendekati batas aman (≥90%). Segera unduh arsip ZIP lalu gunakan tombol "Hapus Foto" untuk mengosongkan ruang tanpa menghapus data laporan.'
                        : 'Kapasitas penyimpanan mencapai tahap waspada (≥75%). Mulai jadwalkan arsip ZIP dan pembersihan foto lama secara berkala.'}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={zipping}
                    onClick={handleDownloadZip}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-extrabold text-white hover:bg-slate-800 disabled:opacity-60 transition cursor-pointer"
                  >
                    <FolderArchive className="h-3.5 w-3.5 text-amber-400" />
                    <span>{zipping ? 'Menyiapkan ZIP...' : 'Unduh Arsip ZIP'}</span>
                  </button>
                  {isSuperAdmin && (
                    <button
                      type="button"
                      disabled={totalFilteredMonitoringPhotos === 0}
                      onClick={() => setPurgeModalMode('photos_only')}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-extrabold text-white hover:bg-amber-700 disabled:opacity-50 transition cursor-pointer"
                    >
                      <ImageOff className="h-3.5 w-3.5" />
                      <span>Bersihkan Foto ({totalFilteredMonitoringPhotos})</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })()}

          {/* Interactive Live Map */}
          <AdminLiveMap
            pins={monitoring?.livePins || []}
            onOpenPhoto={onOpenPhoto}
            areas={effectiveAreas}
            selectedAreaId={filterAreaId}
            onAreaFilterChange={(nextAreaId) => {
              startFilterTransition(() => {
                setFilterAreaId(nextAreaId);
                if (
                  filterSubAreaId &&
                  nextAreaId &&
                  !effectiveSubAreas.some(
                    (sa) =>
                      String(sa.id) === String(filterSubAreaId) &&
                      String(sa.areaId) === String(nextAreaId)
                  )
                ) {
                  setFilterSubAreaId('');
                }
              });
            }}
            viewerRole={currentUser.role}
          />

          {/* Quick Period Selector Bar */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3.5 py-2.5 sm:px-4 sm:py-3 shadow-xs flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-slate-900 dark:text-white mr-1">
                <Calendar className="h-4 w-4 text-orange-600 dark:text-amber-400 shrink-0" />
                <span>Periode:</span>
              </div>
              <div className="inline-flex flex-wrap items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-0.5 gap-0.5">
                {(
                  [
                    { id: 'today', label: 'Hari Ini' },
                    { id: 'weekly', label: 'Mingguan' },
                    { id: 'monthly', label: 'Bulanan' },
                    { id: 'yearly', label: 'Tahunan' },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applyQuickPeriod(p.id)}
                    className={`min-h-[32px] rounded-lg px-2.5 sm:px-3 py-1 text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                      activeQuickPeriod === p.id
                        ? 'bg-orange-600 text-white shadow-xs'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              {activeQuickPeriod === 'custom' && (
                <span className="rounded-lg border border-amber-500/50 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1 text-[11px] font-bold text-amber-900 dark:text-amber-200 whitespace-nowrap">
                  Kustom: {formatDateID(draftStartDate)} – {formatDateID(draftEndDate)}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
              {(isFilterPending || loadingMonitoring) ? (
                <span className="font-sans font-bold text-orange-600 dark:text-amber-400">
                  Memperbarui data...
                </span>
              ) : (
                <span>
                  {startDate === endDate
                    ? formatDateID(startDate)
                    : `${formatDateID(startDate)} – ${formatDateID(endDate)}`}
                </span>
              )}
            </div>
          </section>

          {/* Primary KPI Summary Strip (Crisp White/Navy/Gold Surfaces) */}
          <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-2.5 sm:gap-3">
            <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 border-t-2 border-t-amber-500 bg-white dark:bg-[#111827] p-3 sm:p-3.5 shadow-xs">
              <div className="text-[11px] sm:text-xs font-bold text-slate-600 dark:text-slate-400 truncate">
                Check-In Hari Ini
              </div>
              <div className="mt-1 font-mono text-lg sm:text-2xl font-extrabold text-slate-950 dark:text-white tabular-nums whitespace-nowrap">
                {monitoring?.summary.checkedInToday ?? 0}
                <span className="text-xs sm:text-sm font-semibold text-slate-400 dark:text-slate-500">
                  {' '}
                  / {monitoring?.summary.totalFieldUsers ?? 0}
                </span>
              </div>
              <div className="mt-0.5 text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Karyawan lapangan
              </div>
            </div>

            <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 border-t-2 border-t-[#1e3a8a] dark:border-t-blue-500 bg-white dark:bg-[#111827] p-3 sm:p-3.5 shadow-xs">
              <div className="text-[11px] sm:text-xs font-bold text-slate-600 dark:text-slate-400 truncate">
                Kunjungan Selesai
              </div>
              <div className="mt-1 font-mono text-lg sm:text-2xl font-extrabold text-slate-950 dark:text-white tabular-nums whitespace-nowrap">
                {monitoring?.summary.completedVisits ?? 0}
              </div>
              <div className="mt-0.5 text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Sesuai filter tanggal
              </div>
            </div>

            <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 border-t-2 border-t-amber-500 bg-white dark:bg-[#111827] p-3 sm:p-3.5 shadow-xs">
              <div className="text-[11px] sm:text-xs font-bold text-slate-600 dark:text-slate-400 truncate">
                Total Qty Terjual
              </div>
              <div className="mt-1 font-mono text-lg sm:text-2xl font-extrabold text-slate-950 dark:text-white tabular-nums whitespace-nowrap">
                {monitoring?.summary.totalSalesQty ?? 0}
              </div>
              <div className="mt-0.5 text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Unit terjual terfilter
              </div>
            </div>

            <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 border-t-2 border-t-orange-600 bg-white dark:bg-[#111827] p-3 sm:p-3.5 shadow-xs">
              <div className="text-[11px] sm:text-xs font-bold text-slate-600 dark:text-slate-400 truncate">
                Total Penjualan (Rp)
              </div>
              <div className="mt-1 font-mono text-sm sm:text-xl font-extrabold text-orange-600 dark:text-orange-400 tabular-nums leading-tight break-keep whitespace-nowrap">
                {formatRupiah(monitoring?.summary.totalSalesAmount ?? 0)}
              </div>
              <div className="mt-0.5 text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Omzet filter aktif
              </div>
            </div>

            <div className="col-span-2 lg:col-span-2 xl:col-span-1 min-w-0 overflow-hidden rounded-2xl border border-amber-500/80 bg-[#0f172a] p-3 sm:p-3.5 text-white shadow-xs">
              <div className="flex items-center justify-between gap-2 text-[11px] sm:text-xs font-bold text-amber-400 min-w-0">
                <span className="truncate">
                  Target Global ({monitoring?.summary.globalTarget?.period || 'bulanan'})
                </span>
                <span className="font-mono tabular-nums whitespace-nowrap shrink-0">
                  {monitoring?.summary.globalTarget?.pct ?? 0}%
                </span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-orange-500 to-amber-400"
                  style={{
                    width: `${Math.min(100, monitoring?.summary.globalTarget?.pct ?? 0)}%`,
                  }}
                />
              </div>
              <div className="mt-1.5 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 font-mono text-[11px] sm:text-xs text-slate-300 tabular-nums">
                <span className="font-bold text-white whitespace-nowrap break-keep">
                  {formatRupiah(monitoring?.summary.globalTarget?.teamActualAmount ?? 0)}
                </span>
                <span>/</span>
                <span className="whitespace-nowrap break-keep">
                  {formatRupiah(monitoring?.summary.globalTarget?.targetAmount ?? 0)}
                </span>
              </div>
              <div className="mt-1 border-t border-slate-800 pt-1 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 font-mono text-[10px] sm:text-[11px] text-emerald-400 tabular-nums">
                <span className="whitespace-nowrap break-keep">
                  Tonase: {formatWeightTons(monitoring?.summary.globalTarget?.teamActualTons ?? 0)} (
                  {formatWeightKg(monitoring?.summary.globalTarget?.teamActualKg ?? 0)})
                </span>
                {(monitoring?.summary.globalTarget?.targetTons ?? 0) > 0 && (
                  <span className="whitespace-nowrap break-keep">
                    / {formatWeightTons(monitoring?.summary.globalTarget?.targetTons ?? 0)} (
                    {monitoring?.summary.globalTarget?.pctTonnage ?? 0}%)
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Separated Sell In & Sell Out KPI Breakdown Cards (Protected Dark Surfaces) */}
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
            <div className="sell-in-dark-card min-w-0 overflow-hidden rounded-2xl border border-[#3b82f6] bg-[#0c192e] p-3 sm:p-4 shadow-sm space-y-1 sm:space-y-1.5">
              <div className="flex items-center justify-between gap-1.5 min-w-0">
                <span className="sell-in-title text-[11px] sm:text-xs font-extrabold text-[#93c5fd] truncate">
                  Total Sell In
                </span>
                <span className="sell-in-badge rounded px-1.5 py-0.5 text-[9px] sm:text-[10px] font-extrabold uppercase tracking-wider border border-[#60a5fa]/60 bg-[#1d4ed8]/35 text-[#dbeafe] whitespace-nowrap shrink-0">
                  SELL IN
                </span>
              </div>
              <div className="sell-in-amount font-mono text-sm sm:text-xl font-extrabold text-[#ffffff] tabular-nums leading-tight break-keep whitespace-nowrap">
                {formatRupiah(monitoring?.summary.sellIn?.amount ?? 0)}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                <div className="sell-in-meta font-mono text-[10px] sm:text-xs font-bold text-[#bfdbfe] tabular-nums">
                  <span className="whitespace-nowrap">{monitoring?.summary.sellIn?.qty ?? 0} pack</span>
                  <span aria-hidden="true" className="sell-in-dot mx-1 text-[#60a5fa]">·</span>
                  <span className="whitespace-nowrap">
                    {formatWeightTons(monitoring?.summary.sellIn?.weightTons ?? 0)}
                  </span>
                  <span className="hidden sm:inline whitespace-nowrap">
                    {' '}({formatWeightKg(monitoring?.summary.sellIn?.weightKg ?? 0)})
                  </span>
                </div>
                <span className="sell-in-sub hidden sm:inline text-[11px] font-medium text-[#93c5fd]">
                  PO Sales Rep &amp; Sell In SMD
                </span>
              </div>
            </div>

            <div className="sell-out-dark-card min-w-0 overflow-hidden rounded-2xl border border-[#10b981] bg-[#07261e] p-3 sm:p-4 shadow-sm space-y-1 sm:space-y-1.5">
              <div className="flex items-center justify-between gap-1.5 min-w-0">
                <span className="sell-out-title text-[11px] sm:text-xs font-extrabold text-[#6ee7b7] truncate">
                  Total Sell Out
                </span>
                <span className="sell-out-badge rounded px-1.5 py-0.5 text-[9px] sm:text-[10px] font-extrabold uppercase tracking-wider border border-[#34d399]/60 bg-[#047857]/40 text-[#d1fae5] whitespace-nowrap shrink-0">
                  SELL OUT
                </span>
              </div>
              <div className="sell-out-amount font-mono text-sm sm:text-xl font-extrabold text-[#ffffff] tabular-nums leading-tight break-keep whitespace-nowrap">
                {formatRupiah(monitoring?.summary.sellOut?.amount ?? 0)}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                <div className="sell-out-meta font-mono text-[10px] sm:text-xs font-bold text-[#a7f3d0] tabular-nums">
                  <span className="whitespace-nowrap">{monitoring?.summary.sellOut?.qty ?? 0} pack</span>
                  <span aria-hidden="true" className="sell-out-dot mx-1 text-[#34d399]">·</span>
                  <span className="whitespace-nowrap">
                    {formatWeightTons(monitoring?.summary.sellOut?.weightTons ?? 0)}
                  </span>
                  <span className="hidden sm:inline whitespace-nowrap">
                    {' '}({formatWeightKg(monitoring?.summary.sellOut?.weightKg ?? 0)})
                  </span>
                </div>
                <span className="sell-out-sub hidden sm:inline text-[11px] font-medium text-[#6ee7b7]">
                  SPG/SPB, Event &amp; Sell Out SMD
                </span>
              </div>
            </div>
          </div>

          {/* Secondary Strip: Unified Operational Metrics */}
          <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-2.5 sm:gap-3">
            <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3 sm:p-3.5 shadow-xs space-y-0.5">
              <div className="flex items-center justify-between gap-1.5 min-w-0">
                <span className="text-[11px] sm:text-xs font-bold text-slate-600 dark:text-slate-400 truncate">
                  Laporan Harian
                </span>
                <Package className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-[#1e3a8a] dark:text-amber-400 shrink-0" />
              </div>
              <div className="font-mono text-base sm:text-xl font-extrabold text-slate-950 dark:text-white tabular-nums whitespace-nowrap">
                {monitoring?.summary.totalDailyReports ?? 0}{' '}
                <span className="text-[11px] sm:text-xs font-semibold text-slate-500 dark:text-slate-400">lap</span>
              </div>
              <div className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 truncate">
                SPG/SPB · SMD · Event
              </div>
            </div>

            <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3 sm:p-3.5 shadow-xs space-y-0.5">
              <div className="flex items-center justify-between gap-1.5 min-w-0">
                <span className="text-[11px] sm:text-xs font-bold text-slate-600 dark:text-slate-400 truncate">
                  Sales Rep ({monitoring?.summary.totalSalesRepReports ?? 0})
                </span>
                <ShoppingCart className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-orange-600 dark:text-orange-400 shrink-0" />
              </div>
              <div className="font-mono text-sm sm:text-xl font-extrabold text-orange-600 dark:text-orange-400 tabular-nums leading-tight break-keep whitespace-nowrap">
                {formatRupiah(monitoring?.summary.totalPoAmount ?? 0)}
              </div>
              <div className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Total nilai PO
              </div>
            </div>

            <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3 sm:p-3.5 shadow-xs space-y-0.5">
              <div className="flex items-center justify-between gap-1.5 min-w-0">
                <span className="text-[11px] sm:text-xs font-bold text-slate-600 dark:text-slate-400 truncate">
                  Total Tonase
                </span>
                <Target className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              </div>
              <div className="font-mono text-base sm:text-xl font-extrabold text-emerald-700 dark:text-emerald-400 tabular-nums leading-tight break-keep whitespace-nowrap">
                {formatWeightTons(monitoring?.summary.totalWeightTons ?? 0)}
              </div>
              <div className="text-[10px] sm:text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap truncate">
                {formatWeightKg(monitoring?.summary.totalWeightKg ?? 0)}
              </div>
            </div>

            <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3 sm:p-3.5 shadow-xs space-y-0.5">
              <div className="flex items-center justify-between gap-1.5 min-w-0">
                <span className="text-[11px] sm:text-xs font-bold text-slate-600 dark:text-slate-400 truncate">
                  Kolektor ({monitoring?.summary.totalCollectionCount ?? 0})
                </span>
                <CreditCard className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              </div>
              <div className="font-mono text-sm sm:text-xl font-extrabold text-emerald-700 dark:text-emerald-400 tabular-nums leading-tight break-keep whitespace-nowrap">
                {formatRupiah(monitoring?.summary.totalCollectedAmount ?? 0)}
              </div>
              <div className="text-[10px] sm:text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap truncate">
                Sisa: {formatRupiah(monitoring?.summary.totalCollectionRemaining ?? 0)}
              </div>
            </div>

            <div className="col-span-2 lg:col-span-2 xl:col-span-1 min-w-0 overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3 sm:p-3.5 shadow-xs">
              <div className="flex items-center justify-between gap-2 min-w-0">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[11px] sm:text-xs font-bold text-slate-600 dark:text-slate-400">
                    <CalendarOff className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span className="truncate">Tidak Masuk Kerja</span>
                  </div>
                  <div className="mt-0.5 text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    Libur · Sakit · Izin · Cuti
                  </div>
                </div>
                <div className="font-mono text-base sm:text-xl font-extrabold text-slate-950 dark:text-white tabular-nums whitespace-nowrap shrink-0">
                  {monitoring?.summary.totalAbsenceReports ?? 0}{' '}
                  <span className="text-[11px] sm:text-xs font-semibold text-slate-500 dark:text-slate-400">catatan</span>
                </div>
              </div>
            </div>
          </div>

          {/* Pending Supervisor Approval Quick Panel for Sakit & Izin */}
          {pendingApprovalAbsenceReports.length > 0 && (
            <section className="rounded-2xl border border-amber-500/60 bg-white dark:bg-[#111827] p-3.5 sm:p-4 shadow-xs space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300 shrink-0">
                    <Clock className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm sm:text-base font-extrabold text-slate-950 dark:text-white">
                        Persetujuan Sakit &amp; Izin Menunggu Atasan
                      </h2>
                      <span className="inline-flex items-center rounded-md border border-amber-500/60 bg-amber-50 dark:bg-amber-950/60 px-2 py-0.5 font-mono text-[11px] font-extrabold text-amber-900 dark:text-amber-200 tabular-nums">
                        {pendingApprovalAbsenceReports.length} menunggu
                      </span>
                    </div>
                    <p className="text-[11px] sm:text-xs text-slate-600 dark:text-slate-400">
                      Tinjau pengajuan Sakit dan Izin karyawan lalu berikan keputusan Setujui atau Tolak beserta catatan.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setAbsenceApprovalFilter('pending');
                    setShowAllMonitoringModules(false);
                    setCollapsedSections((prev) => ({ ...prev, absence: false }));
                    setActiveMonitoringModule('absence');
                    window.setTimeout(() => {
                      (absenceSectionRef.current || monitoringPanelAnchorRef.current)?.scrollIntoView({
                        behavior: 'smooth',
                        block: 'start',
                      });
                    }, 80);
                  }}
                  className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-1 text-xs font-bold text-slate-800 dark:text-slate-200 hover:border-orange-500 hover:text-orange-700 dark:hover:text-orange-300 transition whitespace-nowrap"
                >
                  <span>Lihat Tabel Lengkap</span>
                </button>
              </div>

              <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
                {pendingApprovalAbsenceReports.slice(0, 6).map((ab) => (
                  <div
                    key={`pending-absence-${ab.id}`}
                    className="flex flex-col justify-between gap-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/70 p-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-block rounded bg-slate-900 px-2 py-0.5 text-[11px] font-extrabold text-amber-400">
                            {ab.absenceType}
                          </span>
                          <span className="font-extrabold text-xs sm:text-sm text-slate-950 dark:text-white truncate">
                            {ab.userName || '-'}
                          </span>
                          <span className="text-[11px] text-slate-600 dark:text-slate-400">
                            ({ab.employeeCategory})
                          </span>
                        </div>
                        <div className="font-mono text-[11px] font-bold text-slate-700 dark:text-slate-300">
                          {formatDateID(ab.startDate)}
                          {ab.endDate !== ab.startDate ? ` s.d. ${formatDateID(ab.endDate)}` : ''}
                          {ab.areaName ? ` · ${ab.areaName}` : ''}
                        </div>
                        <p className="text-xs text-slate-700 dark:text-slate-300 line-clamp-2">
                          {ab.reason}
                        </p>
                      </div>
                      {ab.photoUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenPhoto({
                              url: ab.photoUrl,
                              title: `${ab.userName} · ${ab.absenceType}`,
                              subtitle: `${formatDateID(ab.startDate)} - ${formatDateID(ab.endDate)}`,
                              notes: ab.fieldNotes || ab.reason,
                            })
                          }
                          className="h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-slate-300 dark:border-slate-700 hover:border-orange-500"
                          title="Lihat foto bukti"
                        >
                          <img
                            src={ab.photoUrl}
                            alt="Bukti tidak masuk"
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/80 dark:border-slate-800">
                      <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                        Diajukan {formatDateTimeWIB(ab.submittedAt)}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setAbsenceApprovalModal({
                              report: ab,
                              initialDecision: 'approved',
                            })
                          }
                          className="inline-flex min-h-[30px] items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-extrabold text-white hover:bg-emerald-700 transition"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          <span>Setujui</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setAbsenceApprovalModal({
                              report: ab,
                              initialDecision: 'rejected',
                            })
                          }
                          className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-red-500/60 bg-red-50 dark:bg-red-950/60 px-2.5 py-1 text-xs font-extrabold text-red-700 dark:text-red-200 hover:bg-red-100 dark:hover:bg-red-950 transition"
                        >
                          <XCircle className="h-3.5 w-3.5 shrink-0" />
                          <span>Tolak</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              {pendingApprovalAbsenceReports.length > 6 && (
                <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                  +{pendingApprovalAbsenceReports.length - 6} pengajuan lainnya menunggu persetujuan di tabel Monitoring Tidak Masuk Kerja.
                </div>
              )}
            </section>
          )}

          {/* Dedicated Attendance & Daily Report Reminder Panel (SPG/SPB · SMD · Event) */}
          {!(() => {
            const roleLower = String(currentUser.role || '').toLowerCase();
            return (
              getRoleRank(currentUser.role) >= 3 ||
              roleLower.includes('asm') ||
              roleLower.includes('rsm') ||
              roleLower.includes('nsm') ||
              roleLower.includes('hrd') ||
              roleLower.includes('super') ||
              roleLower.includes('admin') ||
              roleLower.includes('national') ||
              roleLower.includes('regional') ||
              roleLower.includes('area sales')
            );
          })() && (
            <FieldComplianceReminderPanel
              monitoring={monitoring}
              startDate={startDate}
              endDate={endDate}
              filterAreaId={filterAreaId}
              filterSubAreaId={filterSubAreaId}
              filterLeaderId={filterLeaderId}
              filterUserId={filterUserId}
              filterReportType={filterReportType}
              filterStatus={filterStatus}
              areas={effectiveAreas}
              subAreas={effectiveSubAreas}
              leaders={filterLeadersList}
              collapsed={collapsedSections.reminder}
              onToggleCollapse={() => toggleMonitoringSection('reminder')}
              onResetNarrowingFilters={() =>
                startFilterTransition(() => {
                  setFilterReportType('');
                  setFilterRole('');
                  setFilterStatus('');
                })
              }
              onSelectEmployeeFilter={(uid) =>
                startFilterTransition(() =>
                  setFilterUserId((prev) => (prev === uid ? '' : uid))
                )
              }
              onShowFeedback={(type, text) => setFeedback({ type, text })}
            />
          )}

          {/* Colorful App-Style Tile Menu Grid for Recap & Monitoring */}
          {(() => {
            const pendingLeaderSpgCount = displayedLeaderSpgReports.filter(
              (r) => r.asmReviewStatus === 'pending_review'
            ).length;
            const hasAnyModuleOpen = showAllMonitoringModules || activeMonitoringModule !== null;
            const isModuleVisible = (key: MonitoringModuleKey) =>
              showAllMonitoringModules || activeMonitoringModule === key;

            const monitoringTiles: Array<{
              key: MonitoringModuleKey;
              title: string;
              subtitle: string;
              countText: string;
              icon: React.ReactNode;
              iconClass: string;
              badgeClass: string;
              activeCardClass: string;
              activeBadgeClass: string;
              hasAlert?: boolean;
            }> = [
              {
                key: 'area',
                title: 'Rekap Per Area',
                subtitle: 'Performa & target wilayah kerja',
                countText: `${monitoring?.areaSummary?.length ?? 0} area`,
                icon: <MapPin className="h-5 w-5" />,
                iconClass:
                  'bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 border-teal-200 dark:border-teal-800',
                badgeClass:
                  'bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-200 border-teal-200 dark:border-teal-800',
                activeCardClass:
                  'border-teal-500 ring-2 ring-teal-500/20 bg-teal-50/40 dark:bg-teal-950/20',
                activeBadgeClass: 'bg-teal-600 text-white border-teal-600',
              },
              {
                key: 'store',
                title: 'Rekap Per Toko / Outlet',
                subtitle: 'Omzet, qty & tagihan customer',
                countText: `${displayedStoreSummary.length} toko`,
                icon: <Store className="h-5 w-5" />,
                iconClass:
                  'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800',
                badgeClass:
                  'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-200 border-indigo-200 dark:border-indigo-800',
                activeCardClass:
                  'border-indigo-500 ring-2 ring-indigo-500/20 bg-indigo-50/40 dark:bg-indigo-950/20',
                activeBadgeClass: 'bg-indigo-600 text-white border-indigo-600',
              },
              {
                key: 'employee',
                title: 'Omzet Per Karyawan',
                subtitle: 'Aktivitas, Sell In/Out & tonase',
                countText: `${displayedEmployeeSummary.length} org`,
                icon: <Users className="h-5 w-5" />,
                iconClass:
                  'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
                badgeClass:
                  'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800',
                activeCardClass:
                  'border-emerald-500 ring-2 ring-emerald-500/20 bg-emerald-50/40 dark:bg-emerald-950/20',
                activeBadgeClass: 'bg-emerald-600 text-white border-emerald-600',
              },
              {
                key: 'daily',
                title: 'SPG/SPB, SMD & Event',
                subtitle: 'Laporan harian & checklist outlet',
                countText: `${displayedDailyReports.length} lap`,
                icon: <ClipboardList className="h-5 w-5" />,
                iconClass:
                  'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800',
                badgeClass:
                  'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 border-amber-200 dark:border-amber-800',
                activeCardClass:
                  'border-amber-500 ring-2 ring-amber-500/20 bg-amber-50/40 dark:bg-amber-950/20',
                activeBadgeClass: 'bg-amber-600 text-white border-amber-600',
              },
              {
                key: 'leaderSpg',
                title: 'Leader SPG & Review ASM',
                subtitle:
                  pendingLeaderSpgCount > 0
                    ? `${pendingLeaderSpgCount} menunggu review ASM`
                    : 'Call plan, freezer & stok',
                hasAlert: pendingLeaderSpgCount > 0,
                countText: `${displayedLeaderSpgReports.length} lap`,
                icon: <ShieldCheck className="h-5 w-5" />,
                iconClass:
                  'bg-orange-50 dark:bg-orange-950/50 text-orange-700 dark:text-orange-300 border-orange-200 dark:border-orange-800',
                badgeClass:
                  'bg-orange-50 dark:bg-orange-950/60 text-orange-800 dark:text-orange-200 border-orange-200 dark:border-orange-800',
                activeCardClass:
                  'border-orange-500 ring-2 ring-orange-500/20 bg-orange-50/40 dark:bg-orange-950/20',
                activeBadgeClass: 'bg-orange-600 text-white border-orange-600',
              },
              {
                key: 'salesRep',
                title: 'Sales Rep (PO / NOO)',
                subtitle: 'Penawaran, Purchase Order & NOO',
                countText: `${displayedSalesRepReports.length} lap`,
                icon: <ShoppingCart className="h-5 w-5" />,
                iconClass:
                  'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800',
                badgeClass:
                  'bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-200 border-blue-200 dark:border-blue-800',
                activeCardClass:
                  'border-blue-600 ring-2 ring-blue-600/20 bg-blue-50/40 dark:bg-blue-950/20',
                activeBadgeClass: 'bg-blue-600 text-white border-blue-600',
              },
              {
                key: 'collector',
                title: 'Kolektor & Piutang',
                subtitle: 'Penagihan faktur & janji bayar',
                countText: `${displayedCollectionReports.length} kunj`,
                icon: <CreditCard className="h-5 w-5" />,
                iconClass:
                  'bg-cyan-50 dark:bg-cyan-950/50 text-cyan-700 dark:text-cyan-300 border-cyan-200 dark:border-cyan-800',
                badgeClass:
                  'bg-cyan-50 dark:bg-cyan-950/60 text-cyan-800 dark:text-cyan-200 border-cyan-200 dark:border-cyan-800',
                activeCardClass:
                  'border-cyan-500 ring-2 ring-cyan-500/20 bg-cyan-50/40 dark:bg-cyan-950/20',
                activeBadgeClass: 'bg-cyan-600 text-white border-cyan-600',
              },
              {
                key: 'absence',
                title: 'Tidak Masuk Kerja',
                subtitle:
                  absenceApprovalCounts.pending > 0
                    ? `${absenceApprovalCounts.pending} tunggu persetujuan`
                    : 'Libur, Sakit, Izin & Cuti',
                hasAlert: absenceApprovalCounts.pending > 0,
                countText: `${displayedAbsenceReports.length} cat`,
                icon: <CalendarOff className="h-5 w-5" />,
                iconClass:
                  'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800',
                badgeClass:
                  'bg-rose-50 dark:bg-rose-950/60 text-rose-800 dark:text-rose-200 border-rose-200 dark:border-rose-800',
                activeCardClass:
                  'border-rose-500 ring-2 ring-rose-500/20 bg-rose-50/40 dark:bg-rose-950/20',
                activeBadgeClass: 'bg-rose-600 text-white border-rose-600',
              },
            ];

            const activeTileMeta = activeMonitoringModule
              ? monitoringTiles.find((t) => t.key === activeMonitoringModule) || null
              : null;

            return (
              <div className="space-y-3 sm:space-y-4">
                {/* Tile Grid Container */}
                <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3.5 sm:p-4 shadow-xs">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 shrink-0">
                        <LayoutGrid className="h-4 w-4 text-orange-600 dark:text-amber-400" />
                      </span>
                      <div className="min-w-0">
                        <h2 className="text-xs sm:text-sm font-extrabold text-slate-950 dark:text-white truncate">
                          Menu Rekap &amp; Monitoring Lapangan
                        </h2>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          Pilih salah satu ikon untuk membuka detail ·{' '}
                          {showAllMonitoringModules
                            ? 'Semua 8 modul terbuka'
                            : activeTileMeta
                            ? `Aktif: ${activeTileMeta.title}`
                            : '8 modul tersedia'}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {hasAnyModuleOpen && (
                        <button
                          type="button"
                          onClick={closeAllMonitoringModules}
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] sm:text-xs font-bold text-slate-700 dark:text-slate-200 hover:border-rose-400 hover:text-rose-700 dark:hover:text-rose-300 whitespace-nowrap transition cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5 shrink-0" />
                          <span>Tutup Semua</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={toggleOpenAllMonitoringModules}
                        className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] sm:text-xs font-bold whitespace-nowrap transition cursor-pointer ${
                          showAllMonitoringModules
                            ? 'border-orange-600 bg-orange-600 text-white hover:bg-orange-700'
                            : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-orange-500'
                        }`}
                      >
                        {showAllMonitoringModules ? (
                          <>
                            <ChevronUp className="h-3.5 w-3.5 shrink-0" />
                            <span>Mode Ikon Ringkas</span>
                          </>
                        ) : (
                          <>
                            <ChevronDown className="h-3.5 w-3.5 text-orange-600 dark:text-amber-400 shrink-0" />
                            <span>Buka Semua Bagian</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* 8 Colorful App-Style Tiles Grid (2 cols mobile, 3 cols tablet, 4 cols desktop) */}
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 sm:gap-3">
                    {monitoringTiles.map((tile) => {
                      const isActive =
                        !showAllMonitoringModules && activeMonitoringModule === tile.key;
                      return (
                        <button
                          key={tile.key}
                          type="button"
                          onClick={() => openMonitoringModule(tile.key)}
                          aria-pressed={isActive}
                          className={`group flex flex-col justify-between rounded-2xl border p-3 sm:p-3.5 text-left transition-all duration-150 cursor-pointer min-h-[104px] ${
                            isActive
                              ? tile.activeCardClass
                              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] hover:border-slate-300 dark:hover:border-slate-700 hover:bg-slate-50/80 dark:hover:bg-slate-900/60 shadow-2xs'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2 w-full">
                            <span
                              className={`flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-xl border transition-transform duration-150 group-hover:scale-105 shrink-0 ${tile.iconClass}`}
                            >
                              {tile.icon}
                            </span>
                            <span
                              className={`rounded-lg border px-2 py-0.5 font-mono text-[10px] sm:text-[11px] font-extrabold tabular-nums whitespace-nowrap shrink-0 ${
                                isActive ? tile.activeBadgeClass : tile.badgeClass
                              }`}
                            >
                              {tile.countText}
                            </span>
                          </div>

                          <div className="mt-2.5 min-w-0 w-full">
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white leading-snug line-clamp-2">
                                {tile.title}
                              </span>
                            </div>
                            <div className="mt-0.5 flex items-center justify-between gap-1.5">
                              <span
                                className={`text-[10px] sm:text-[11px] truncate ${
                                  tile.hasAlert
                                    ? 'font-bold text-amber-700 dark:text-amber-400'
                                    : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {tile.subtitle}
                              </span>
                              {isActive && (
                                <span className="text-[10px] font-extrabold uppercase tracking-wide text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0">
                                  Terbuka
                                </span>
                              )}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* Active Panel Anchor + Back/Close Bar */}
                {hasAnyModuleOpen && (
                  <div
                    ref={monitoringPanelAnchorRef}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-900 dark:bg-slate-900 px-3.5 py-2.5 text-white shadow-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0 text-xs sm:text-sm font-bold">
                      {activeTileMeta ? (
                        <>
                          <span
                            className={`flex h-7 w-7 items-center justify-center rounded-lg border shrink-0 ${activeTileMeta.iconClass}`}
                          >
                            {activeTileMeta.icon}
                          </span>
                          <span className="truncate">{activeTileMeta.title}</span>
                          <span className="font-mono text-[11px] text-amber-300 tabular-nums whitespace-nowrap">
                            · {activeTileMeta.countText}
                          </span>
                        </>
                      ) : (
                        <>
                          <LayoutGrid className="h-4 w-4 text-amber-400 shrink-0" />
                          <span className="truncate">Semua Bagian Rekap &amp; Monitoring (8 Modul)</span>
                        </>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={closeAllMonitoringModules}
                      className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1 text-xs font-bold text-white hover:bg-slate-700 whitespace-nowrap shrink-0 transition cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                      <span>Tutup &amp; Kembali ke Menu</span>
                    </button>
                  </div>
                )}

                {/* 1. Rekap Per Area / Wilayah Kerja */}
                {isModuleVisible('area') && (
                  <AreaRecapSection
                    areaSummary={monitoring?.areaSummary || []}
                    startDate={startDate}
                    endDate={endDate}
                    totalDays={monitoring?.periodDays ?? 1}
                    selectedAreaId={filterAreaId}
                    onSelectAreaId={(id) => {
                      startFilterTransition(() => {
                        setFilterAreaId(id);
                        if (
                          filterSubAreaId &&
                          id &&
                          !effectiveSubAreas.some(
                            (sa) =>
                              String(sa.id) === String(filterSubAreaId) &&
                              String(sa.areaId) === String(id)
                          )
                        ) {
                          setFilterSubAreaId('');
                        }
                      });
                    }}
                    subAreas={effectiveSubAreas}
                    selectedSubAreaId={filterSubAreaId}
                    onSelectSubAreaId={(id) => startFilterTransition(() => setFilterSubAreaId(id))}
                    transactionTypeFilter={filterTransactionType}
                    viewerRole={currentUser.role}
                    loading={loadingMonitoring}
                    collapsed={showAllMonitoringModules ? collapsedSections.area : false}
                    onToggleCollapse={() =>
                      showAllMonitoringModules
                        ? toggleMonitoringSection('area')
                        : setActiveMonitoringModule(null)
                    }
                    onOpenWaAreaReport={(areaIdForWa) => {
                      setWaInitialRecapMode('area');
                      setWaInitialAreaId(areaIdForWa || filterAreaId);
                      setWaInitialSubAreaId(filterSubAreaId);
                      setWaInitialStoreDetailMode('detail');
                      setWaInitialStoreSearch('');
                      setShowWaReportModal(true);
                    }}
                  />
                )}

                {/* 2. Rekap Per Toko / Customer / Outlet */}
                {isModuleVisible('store') && (
                  <StoreRecapSection
                    storeSummary={displayedStoreSummary}
                    areas={effectiveAreas}
                    selectedAreaId={filterAreaId}
                    onSelectAreaId={(id) => {
                      startFilterTransition(() => {
                        setFilterAreaId(id);
                        if (
                          filterSubAreaId &&
                          id &&
                          !effectiveSubAreas.some(
                            (sa) =>
                              String(sa.id) === String(filterSubAreaId) &&
                              String(sa.areaId) === String(id)
                          )
                        ) {
                          setFilterSubAreaId('');
                        }
                      });
                    }}
                    subAreas={effectiveSubAreas}
                    selectedSubAreaId={filterSubAreaId}
                    onSelectSubAreaId={(id) => startFilterTransition(() => setFilterSubAreaId(id))}
                    storeSearch={storeSearch}
                    onStoreSearchChange={(val) => startFilterTransition(() => setStoreSearch(val))}
                    storeSortBy={storeSortBy}
                    onStoreSortByChange={(val) => startFilterTransition(() => setStoreSortBy(val))}
                    startDate={startDate}
                    endDate={endDate}
                    totalDays={monitoring?.periodDays ?? 1}
                    transactionTypeFilter={filterTransactionType}
                    viewerRole={currentUser.role}
                    loading={loadingMonitoring}
                    collapsed={showAllMonitoringModules ? collapsedSections.store : false}
                    onToggleCollapse={() =>
                      showAllMonitoringModules
                        ? toggleMonitoringSection('store')
                        : setActiveMonitoringModule(null)
                    }
                    onOpenWaStoreReport={(detailMode, storeQuery) => {
                      setWaInitialRecapMode('store');
                      setWaInitialAreaId(filterAreaId);
                      setWaInitialSubAreaId(filterSubAreaId);
                      setWaInitialStoreDetailMode(detailMode || 'detail');
                      setWaInitialStoreSearch(storeQuery || '');
                      setShowWaReportModal(true);
                    }}
                    onDownloadStoreCsv={handleDownloadStoreCsv}
                    onDownloadExcel={handleDownloadMonitoringExcel}
                  />
                )}

                {/* 3. Ringkasan Aktivitas & Omzet Per Karyawan */}
                {isModuleVisible('employee') && (
                  <section
                    className={`rounded-2xl border border-slate-200 bg-white shadow-xs ${
                      showAllMonitoringModules && collapsedSections.employee
                        ? 'px-3.5 py-2.5 sm:px-5 sm:py-3'
                        : 'p-3.5 sm:p-5'
                    }`}
                  >
                    <div
                      className={`flex items-center justify-between gap-2 ${
                        showAllMonitoringModules && collapsedSections.employee ? '' : 'mb-3'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          showAllMonitoringModules
                            ? toggleMonitoringSection('employee')
                            : setActiveMonitoringModule(null)
                        }
                        aria-expanded={showAllMonitoringModules ? !collapsedSections.employee : true}
                        className="flex flex-1 min-w-0 items-center justify-between gap-2 text-left group"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                            <h2 className="text-sm sm:text-base font-extrabold text-slate-950 group-hover:text-orange-700 transition">
                              Ringkasan Aktivitas &amp; Omzet Per Karyawan
                            </h2>
                            <span className="font-mono text-[11px] sm:text-xs font-bold text-slate-600 tabular-nums whitespace-nowrap">
                              · {displayedEmployeeSummary.length} karyawan
                            </span>
                          </div>
                          {(!showAllMonitoringModules || !collapsedSections.employee) && (
                            <p className="text-[11px] sm:text-xs text-slate-600 mt-0.5">
                              Urutan aktif:{' '}
                              <strong className="text-slate-900">{getMonitoringSortLabel(sortBy)}</strong>
                            </p>
                          )}
                        </div>
                        <span className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-bold text-slate-700 group-hover:border-orange-300 group-hover:text-orange-700 whitespace-nowrap shrink-0 transition">
                          <span>
                            {!showAllMonitoringModules
                              ? 'Tutup'
                              : collapsedSections.employee
                              ? 'Buka'
                              : 'Tutup'}
                          </span>
                          {showAllMonitoringModules && collapsedSections.employee ? (
                            <ChevronDown className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronUp className="h-3.5 w-3.5" />
                          )}
                        </span>
                      </button>
                      {(!showAllMonitoringModules || !collapsedSections.employee) &&
                        sortBy !== 'latest' && (
                          <button
                            type="button"
                            onClick={() => setSortBy('latest')}
                            className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                          >
                            <RotateCcw className="h-3 w-3 text-orange-600" />
                            <span className="hidden sm:inline">Reset Urutan</span>
                            <span className="sm:hidden">Reset</span>
                          </button>
                        )}
                    </div>

                    {(!showAllMonitoringModules || !collapsedSections.employee) && (
            <div className="overflow-x-auto max-h-[380px] overflow-y-auto rounded-xl border border-slate-200">
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs sm:text-sm">
                <thead className="sticky top-0 z-10 bg-slate-900 text-white whitespace-nowrap">
                  <tr>
                    <th className="px-3.5 py-3 font-bold">Karyawan &amp; Wilayah</th>
                    <th className="px-3.5 py-3 font-bold text-right">Laporan / Aktivitas</th>
                    <th className="px-3.5 py-3 font-bold text-right">Sell In</th>
                    <th className="px-3.5 py-3 font-bold text-right">Sell Out</th>
                    <th className="px-3.5 py-3 font-bold text-right">Total Omzet &amp; Tonase</th>
                    <th className="px-3.5 py-3 font-bold text-right">Tertagih Kolektor</th>
                    <th className="px-3.5 py-3 font-bold">Aktivitas Terakhir</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {loadingMonitoring && !monitoring ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                        Memuat ringkasan per karyawan...
                      </td>
                    </tr>
                  ) : displayedEmployeeSummary.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                        Tidak ada data karyawan pada filter aktif.
                      </td>
                    </tr>
                  ) : (
                    displayedEmployeeSummary.map((emp) => (
                      <tr key={emp.userId} className="hover:bg-slate-50">
                        <td className="px-3.5 py-2.5 align-top">
                          <div className="font-bold text-slate-950">
                            <ClickableEmployeeName
                              userId={emp.userId}
                              name={emp.userName}
                              startDate={startDate}
                              endDate={endDate}
                              sortOrder={sortBy === 'oldest' ? 'asc' : 'desc'}
                              className="font-bold"
                            />
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px]">
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-700 whitespace-nowrap">
                              {emp.employeeCategory}
                            </span>
                            {getRoleRank(emp.userRole) >= 2 && (
                              <span className="rounded border border-purple-300 bg-purple-50 px-1.5 py-0.5 font-extrabold text-purple-800 whitespace-nowrap">
                                {getRoleShortBadge(emp.userRole)}
                              </span>
                            )}
                            {emp.areaName && (
                              <span className="rounded bg-blue-50 border border-blue-200 px-1.5 py-0.5 font-bold text-blue-900 whitespace-nowrap">
                                {emp.areaName}
                                {emp.subAreaName ? ` › ${emp.subAreaName}` : ''}
                              </span>
                            )}
                            {emp.leaderName && (
                              <span className="text-slate-500 whitespace-nowrap">
                                · SPV: {emp.leaderName}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5 align-top text-right whitespace-nowrap">
                          <div className="font-mono text-sm font-extrabold text-slate-950 tabular-nums">
                            {emp.activityCount} aktivitas
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                            Abs {emp.attendanceCount} · Har {emp.dailyReportCount} · Rep {emp.salesRepReportCount} · Kol {emp.collectionReportCount}
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5 align-top text-right font-mono text-xs font-bold text-blue-900 tabular-nums whitespace-nowrap break-keep">
                          {formatRupiah(emp.sellInAmount)}
                        </td>
                        <td className="px-3.5 py-2.5 align-top text-right font-mono text-xs font-bold text-emerald-800 tabular-nums whitespace-nowrap break-keep">
                          {formatRupiah(emp.sellOutAmount)}
                        </td>
                        <td className="px-3.5 py-2.5 align-top text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="text-xs font-extrabold text-orange-700 break-keep">
                            {formatRupiah(emp.totalSalesAmount)}
                          </div>
                          <div className="text-[11px] text-slate-600">
                            {emp.totalSalesQty} pack · {formatWeightTons(emp.totalWeightTons)} ({formatWeightKg(emp.totalWeightKg)})
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5 align-top text-right font-mono text-xs font-bold text-emerald-700 tabular-nums whitespace-nowrap break-keep">
                          {emp.totalCollectedAmount > 0 ? formatRupiah(emp.totalCollectedAmount) : '-'}
                        </td>
                        <td className="px-3.5 py-2.5 align-top font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                          {emp.latestActivityAt ? formatDateTimeWIB(emp.latestActivityAt) : '-'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            )}
          </section>
                )}

                {/* 4. Monitoring Laporan Harian SPG/SPB, SMD & Event */}
                {isModuleVisible('daily') && (
                  <section
                    className={`rounded-2xl border border-slate-200 bg-white shadow-xs ${
                      showAllMonitoringModules && collapsedSections.daily
                        ? 'px-3.5 py-2.5 sm:px-5 sm:py-3'
                        : 'p-3.5 sm:p-5'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        showAllMonitoringModules
                          ? toggleMonitoringSection('daily')
                          : setActiveMonitoringModule(null)
                      }
                      aria-expanded={showAllMonitoringModules ? !collapsedSections.daily : true}
                      className={`flex w-full items-center justify-between gap-2 text-left group ${
                        showAllMonitoringModules && collapsedSections.daily ? '' : 'mb-3'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <h2 className="text-sm sm:text-base font-extrabold text-slate-950 group-hover:text-orange-700 transition">
                            Monitoring Laporan Harian (SPG/SPB / SMD / Event)
                          </h2>
                          <span className="font-mono text-[11px] sm:text-xs font-bold text-slate-600 tabular-nums whitespace-nowrap">
                            · {displayedDailyReports.length} laporan
                          </span>
                        </div>
                        {(!showAllMonitoringModules || !collapsedSections.daily) && (
                          <p className="text-[11px] sm:text-xs text-slate-600 mt-0.5">
                            Laporan terstruktur sesuai filter aktif · {getMonitoringSortLabel(sortBy)}.
                          </p>
                        )}
                      </div>
                      <span className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-bold text-slate-700 group-hover:border-orange-300 group-hover:text-orange-700 whitespace-nowrap shrink-0 transition">
                        <span>
                          {!showAllMonitoringModules
                            ? 'Tutup'
                            : collapsedSections.daily
                            ? 'Buka'
                            : 'Tutup'}
                        </span>
                        {showAllMonitoringModules && collapsedSections.daily ? (
                          <ChevronDown className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronUp className="h-3.5 w-3.5" />
                        )}
                      </span>
                    </button>

                    {(!showAllMonitoringModules || !collapsedSections.daily) && (
            <>
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs sm:text-sm">
                <thead className="bg-slate-900 text-white">
                  <tr>
                    <th className="px-3.5 py-3 font-bold whitespace-nowrap">Karyawan &amp; Jenis</th>
                    <th className="px-3.5 py-3 font-bold whitespace-nowrap">Lokasi / Kegiatan</th>
                    <th className="px-3.5 py-3 font-bold min-w-[260px]">Detail Item &amp; Catatan Lapangan</th>
                    <th className="px-3.5 py-3 font-bold text-right whitespace-nowrap">Penjualan</th>
                    <th className="px-3.5 py-3 font-bold whitespace-nowrap">Foto &amp; Lampiran</th>
                    <th className="px-3.5 py-3 font-bold whitespace-nowrap">GPS &amp; Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {!displayedDailyReports.length ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-7 text-center text-slate-500">
                        Tidak ada laporan SPG/SPB, SMD, atau Event pada filter ini.
                      </td>
                    </tr>
                  ) : (
                    (showAllDailyRows
                      ? displayedDailyReports
                      : displayedDailyReports.slice(0, 60)
                    ).map((dr) => {
                      const drTx =
                        dr.transactionType ||
                        (dr.reportType === 'spg_stay' || dr.reportType === 'event' ? 'sell_out' : '');
                      return (
                      <tr key={dr.id} className="hover:bg-slate-50">
                        <td className="px-3.5 py-3 align-top whitespace-nowrap">
                          <div className="font-bold text-slate-950">
                            <ClickableEmployeeName
                              userId={dr.userId}
                              name={dr.userName || '-'}
                              startDate={startDate}
                              endDate={endDate}
                              sortOrder={sortBy === 'oldest' ? 'asc' : 'desc'}
                              className="font-bold"
                            />
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1">
                            <span className="inline-block rounded bg-slate-900 px-2 py-0.5 text-[10px] font-extrabold text-amber-400 whitespace-nowrap shrink-0">
                              {reportTypeLabel(dr.reportType)}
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
                          <div className="mt-1 font-mono text-[11px] text-slate-500">
                            {formatDateTimeWIB(dr.reportedAt)}
                          </div>
                          {dr.leaderName && (
                            <div className="text-[11px] text-slate-600">SPV: {dr.leaderName}</div>
                          )}
                          {(dr.areaName || dr.subAreaName) && (
                            <div className="text-[11px] font-semibold text-blue-800">
                              {dr.areaName || ''}
                              {dr.subAreaName ? ` › ${dr.subAreaName}` : ''}
                            </div>
                          )}
                        </td>
                        <td className="px-3.5 py-3 align-top min-w-[160px] max-w-[220px]">
                          <div className="font-bold text-slate-900">
                            <ClickableStoreName
                              name={dr.reportType === 'event' ? dr.eventName : dr.clientName}
                              startDate={startDate}
                              endDate={endDate}
                              sortOrder={sortBy === 'oldest' ? 'asc' : 'desc'}
                              className="font-bold text-left"
                            />
                          </div>
                          <div className="text-xs font-semibold text-orange-700">{dr.visitStatus}</div>
                          {dr.notes && <p className="mt-0.5 text-xs text-slate-600">{dr.notes}</p>}
                        </td>
                        <td className="px-3.5 py-3 align-top min-w-[260px] text-xs text-slate-700 space-y-1.5">
                          {dr.salesItems.length > 0 && (
                            <div className="space-y-1">
                              {dr.salesItems.map((it, idx) => (
                                <div key={idx} className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] tabular-nums">
                                  <span>
                                    • {it.productName}{' '}
                                    <span className="whitespace-nowrap">
                                      ({formatLineItemQtyText(it)} = {formatRupiah(it.totalAmount)})
                                    </span>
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
                          {dr.offerNotes && (
                            <div>
                              <strong>Penawaran:</strong> {dr.offerNotes}
                            </div>
                          )}
                          {dr.spgSmdChecklist && (
                            <SpgSmdChecklistDisplay checklist={dr.spgSmdChecklist} compact />
                          )}
                          {dr.reportType === 'event' && (
                            <div className="space-y-0.5">
                              <div className="flex flex-wrap gap-x-2">
                                <span className="whitespace-nowrap">
                                  Target Sales: {formatRupiah(dr.targetSalesAmount)}
                                </span>
                                <span className="whitespace-nowrap">
                                  Realisasi: <strong>{formatRupiah(dr.realizedSalesAmount)}</strong>
                                </span>
                              </div>
                              <div className="flex flex-wrap gap-x-2">
                                <span className="whitespace-nowrap">
                                  Pengunjung: {dr.realizedVisitors}/{dr.targetVisitors} orang
                                </span>
                                <span className="whitespace-nowrap">
                                  Biaya: <strong>{formatRupiah(dr.totalExpense)}</strong>
                                </span>
                              </div>
                              {dr.expenses.length > 0 && (
                                <div className="text-[11px] text-slate-500">
                                  Pos Biaya: {dr.expenses.map((e) => `${e.name} (${formatRupiah(e.amount)})`).join(', ')}
                                </div>
                              )}
                              {dr.obstacles && <div>Kendala: {dr.obstacles}</div>}
                              {dr.suggestions && <div>Saran: {dr.suggestions}</div>}
                            </div>
                          )}
                          {dr.fieldNotes && (
                            <div className="rounded bg-amber-50 px-2 py-1 text-[11px] text-amber-950 border border-amber-200">
                              <strong>Catatan Lapangan:</strong> {dr.fieldNotes}
                            </div>
                          )}
                        </td>
                        <td className="px-3.5 py-3 align-top text-right font-mono tabular-nums whitespace-nowrap">
                          {dr.totalQty > 0 && (
                            <div className="text-xs font-bold text-slate-800">{dr.totalQty} unit</div>
                          )}
                          <div className="text-xs font-extrabold text-orange-700 break-keep whitespace-nowrap">
                            {formatRupiah(
                              dr.reportType === 'event'
                                ? dr.realizedSalesAmount
                                : dr.totalSalesAmount
                            )}
                          </div>
                        </td>
                        <td className="px-3.5 py-3 align-top">
                          {dr.photos.length === 0 && !dr.adminAttachments?.length ? (
                            <span className="text-xs text-slate-400">-</span>
                          ) : (
                            <div className="flex flex-wrap gap-1.5 max-w-[150px]">
                              {dr.photos.map((ph) => (
                                <button
                                  key={ph.id}
                                  type="button"
                                  onClick={() =>
                                    onOpenPhoto({
                                      url: ph.photoUrl,
                                      title: `${dr.userName} · ${reportTypeLabel(dr.reportType)}`,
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
                                  className="h-10 w-10 overflow-hidden rounded-lg border border-slate-300 hover:border-orange-600"
                                >
                                  <img
                                    src={ph.photoUrl}
                                    alt="Foto laporan"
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
                                  title={att.note || 'Lampiran Admin'}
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
                        </td>
                        <td className="px-3.5 py-3 align-top whitespace-nowrap space-y-1.5">
                          {dr.lat !== null && dr.lng !== null && (
                            <div>
                              <a
                                href={`https://www.google.com/maps?q=${dr.lat},${dr.lng}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-900 hover:border-orange-600"
                              >
                                <ExternalLink className="h-3.5 w-3.5 text-orange-600" />
                                <span>Maps</span>
                              </a>
                            </div>
                          )}
                          {isSuperAdmin && (
                            <div className="space-y-1.5">
                              <div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    openAttachmentModal(
                                      'daily_report',
                                      dr.id,
                                      `${dr.userName} · ${reportTypeLabel(dr.reportType)} (${dr.eventName || dr.clientName})`
                                    )
                                  }
                                  className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-amber-400 bg-amber-50 px-2.5 py-1 text-xs font-extrabold text-slate-950 hover:bg-amber-100"
                                >
                                  <Paperclip className="h-3.5 w-3.5 text-orange-600" />
                                  <span>+ Foto Form ({dr.adminAttachments?.length ?? 0})</span>
                                </button>
                              </div>
                              <div className="flex flex-wrap items-center gap-1">
                                {(dr.photos.length > 0 || (dr.adminAttachments?.length ?? 0) > 0) && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setConfirmItemDelete({
                                        mode: 'photo',
                                        targetType: 'daily_report',
                                        targetId: dr.id,
                                        label: `${dr.userName} · ${dr.eventName || dr.clientName || reportTypeLabel(dr.reportType)}`,
                                        photoCount: dr.photos.length + (dr.adminAttachments?.length ?? 0),
                                      })
                                    }
                                    className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-amber-400 bg-amber-50 px-2 py-1 text-[11px] font-bold text-amber-900 hover:bg-amber-100"
                                    title="Hapus foto saja (data laporan harian tetap utuh)"
                                  >
                                    <ImageOff className="h-3 w-3 shrink-0" />
                                    <span>Hapus Foto</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmItemDelete({
                                      mode: 'data',
                                      targetType: 'daily_report',
                                      targetId: dr.id,
                                      label: `${dr.userName} · ${dr.eventName || dr.clientName || reportTypeLabel(dr.reportType)}`,
                                      photoCount: dr.photos.length + (dr.adminAttachments?.length ?? 0),
                                    })
                                  }
                                  className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-red-300 bg-red-50 px-2 py-1 text-[11px] font-bold text-red-700 hover:bg-red-100"
                                  title="Hapus seluruh data laporan harian ini"
                                >
                                  <Trash2 className="h-3 w-3 shrink-0" />
                                  <span>Hapus Data</span>
                                </button>
                              </div>
                            </div>
                          )}
                        </td>
                      </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            {displayedDailyReports.length > 60 && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-700">
                <span>
                  Menampilkan{' '}
                  <strong className="text-slate-950">
                    {showAllDailyRows ? displayedDailyReports.length : 60}
                  </strong>{' '}
                  dari <strong className="text-slate-950">{displayedDailyReports.length}</strong> laporan harian.
                </span>
                <button
                  type="button"
                  onClick={() => setShowAllDailyRows((v) => !v)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1 font-bold text-slate-900 hover:bg-slate-100"
                >
                  {showAllDailyRows
                    ? 'Ringkas ke 60 Baris Terbaru'
                    : `Tampilkan Semua (${displayedDailyReports.length})`}
                </button>
              </div>
            )}
            </>
            )}
          </section>
                )}

                {/* 5. Monitoring Laporan Harian Leader SPG & Review ASM */}
                {isModuleVisible('leaderSpg') && (
                  <section
                    className={`rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] shadow-xs ${
                      showAllMonitoringModules && collapsedSections.leaderSpg
                        ? 'px-3.5 py-2.5 sm:px-5 sm:py-3'
                        : 'p-3.5 sm:p-5'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        showAllMonitoringModules
                          ? toggleMonitoringSection('leaderSpg')
                          : setActiveMonitoringModule(null)
                      }
                      aria-expanded={showAllMonitoringModules ? !collapsedSections.leaderSpg : true}
                      className={`flex w-full items-center justify-between gap-2 text-left group ${
                        showAllMonitoringModules && collapsedSections.leaderSpg ? '' : 'mb-3'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                          <h2 className="text-sm sm:text-base font-extrabold text-slate-950 dark:text-white group-hover:text-orange-700 transition">
                            Monitoring Laporan Harian Leader SPG &amp; Review ASM
                          </h2>
                          <span className="font-mono text-[11px] sm:text-xs font-bold text-slate-600 dark:text-slate-400 tabular-nums whitespace-nowrap">
                            · {displayedLeaderSpgReports.length} laporan
                          </span>
                          {(() => {
                            const pendingCount = displayedLeaderSpgReports.filter(
                              (r) => r.asmReviewStatus === 'pending_review'
                            ).length;
                            let fIssues = 0;
                            let sIssues = 0;
                            for (const rep of displayedLeaderSpgReports) {
                              const c = countReportCriticalIssues(rep);
                              fIssues += c.freezerIssues;
                              sIssues += c.stockIssues;
                            }
                            return (
                              <>
                                {pendingCount > 0 && (
                                  <span className="font-mono text-[11px] font-bold text-amber-700 dark:text-amber-400">
                                    · {pendingCount} menunggu review
                                  </span>
                                )}
                                {fIssues > 0 && (
                                  <span className="font-mono text-[11px] font-bold text-rose-700 dark:text-rose-400">
                                    · {fIssues} kendala freezer
                                  </span>
                                )}
                                {sIssues > 0 && (
                                  <span className="font-mono text-[11px] font-bold text-rose-700 dark:text-rose-400">
                                    · {sIssues} stok kritis
                                  </span>
                                )}
                              </>
                            );
                          })()}
                        </div>
                        {(!showAllMonitoringModules || !collapsedSections.leaderSpg) && (
                          <p className="text-[11px] sm:text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                            Call plan, penjadwalan multi-toko SPG, penilaian 3 aspek, cek freezer/banner/stok, dan persetujuan ASM.
                          </p>
                        )}
                      </div>
                      <span className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-1 text-[11px] font-bold text-slate-700 dark:text-slate-200 group-hover:border-orange-300 group-hover:text-orange-700 whitespace-nowrap shrink-0 transition">
                        <span>
                          {!showAllMonitoringModules
                            ? 'Tutup'
                            : collapsedSections.leaderSpg
                            ? 'Buka'
                            : 'Tutup'}
                        </span>
                        {showAllMonitoringModules && collapsedSections.leaderSpg ? (
                          <ChevronDown className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronUp className="h-3.5 w-3.5" />
                        )}
                      </span>
                    </button>

                    {(!showAllMonitoringModules || !collapsedSections.leaderSpg) && (
              displayedLeaderSpgReports.length === 0 ? (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-5 text-center text-xs text-slate-500 dark:text-slate-400">
                  Belum ada Laporan Harian Leader SPG pada rentang tanggal dan filter aktif.
                </div>
              ) : (
                <div className="space-y-3">
                  {displayedLeaderSpgReports.map((rep) => (
                    <LeaderSpgReportCard
                      key={rep.id}
                      report={rep}
                      currentUser={currentUser}
                      canAsmReview={getRoleRank(currentUser.role) >= 3}
                      onReviewSubmit={async (reportId, status, note) => {
                        await apiFetch(`/api/leader-spg/daily-reports/${reportId}/review`, {
                          method: 'POST',
                          body: JSON.stringify({ status, note }),
                        });
                        setFeedback({
                          type: 'ok',
                          text:
                            status === 'approved'
                              ? 'Laporan Harian Leader SPG disetujui ASM.'
                              : 'Status review ASM diperbarui (Perlu Perbaikan).',
                        });
                        await loadMonitoring();
                      }}
                      onOpenPhoto={onOpenPhoto}
                    />
                  ))}
                </div>
              )
            )}
          </section>
                )}

                {/* 6. Monitoring Sales Representatif - Penawaran / PO / NOO */}
                {isModuleVisible('salesRep') && (
                  <section
                    className={`rounded-2xl border border-slate-200 bg-white shadow-xs ${
                      showAllMonitoringModules && collapsedSections.salesRep
                        ? 'px-3.5 py-2.5 sm:px-5 sm:py-3'
                        : 'p-3.5 sm:p-5'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        showAllMonitoringModules
                          ? toggleMonitoringSection('salesRep')
                          : setActiveMonitoringModule(null)
                      }
                      aria-expanded={showAllMonitoringModules ? !collapsedSections.salesRep : true}
                      className={`flex w-full items-center justify-between gap-2 text-left group ${
                        showAllMonitoringModules && collapsedSections.salesRep ? '' : 'mb-3'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <h2 className="text-sm sm:text-base font-extrabold text-slate-950 group-hover:text-orange-700 transition">
                            Monitoring Sales Representatif (Penawaran / PO / NOO)
                          </h2>
                          <span className="font-mono text-[11px] sm:text-xs font-bold text-slate-600 tabular-nums whitespace-nowrap">
                            · {displayedSalesRepReports.length} laporan
                          </span>
                        </div>
                        {(!showAllMonitoringModules || !collapsedSections.salesRep) && (
                          <p className="text-[11px] sm:text-xs text-slate-600 mt-0.5">
                            Penawaran Produk, Purchase Order, &amp; Outlet Baru (NOO) · {getMonitoringSortLabel(sortBy)}.
                          </p>
                        )}
                      </div>
                      <span className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-bold text-slate-700 group-hover:border-orange-300 group-hover:text-orange-700 whitespace-nowrap shrink-0 transition">
                        <span>
                          {!showAllMonitoringModules
                            ? 'Tutup'
                            : collapsedSections.salesRep
                            ? 'Buka'
                            : 'Tutup'}
                        </span>
                        {showAllMonitoringModules && collapsedSections.salesRep ? (
                          <ChevronDown className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronUp className="h-3.5 w-3.5" />
                        )}
                      </span>
                    </button>

                    {(!showAllMonitoringModules || !collapsedSections.salesRep) && (
            <>
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs sm:text-sm">
                <thead className="bg-slate-900 text-white">
                  <tr>
                    <th className="px-3.5 py-3 font-bold whitespace-nowrap">Sales Rep &amp; Jenis</th>
                    <th className="px-3.5 py-3 font-bold min-w-[170px]">Toko / Outlet</th>
                    <th className="px-3.5 py-3 font-bold min-w-[260px]">Rincian &amp; Catatan Lapangan</th>
                    <th className="px-3.5 py-3 font-bold text-right whitespace-nowrap">Nilai PO / Status</th>
                    <th className="px-3.5 py-3 font-bold whitespace-nowrap">Foto &amp; Lampiran</th>
                    <th className="px-3.5 py-3 font-bold whitespace-nowrap">GPS &amp; Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {!displayedSalesRepReports.length ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-7 text-center text-slate-500">
                        Tidak ada laporan Sales Representatif pada filter ini.
                      </td>
                    </tr>
                  ) : (
                    (showAllSalesRepRows
                      ? displayedSalesRepReports
                      : displayedSalesRepReports.slice(0, 60)
                    ).map((sr) => (
                      <tr key={sr.id} className="hover:bg-slate-50">
                        <td className="px-3.5 py-3 align-top whitespace-nowrap">
                          <div className="font-bold text-slate-950">
                            <ClickableEmployeeName
                              userId={sr.userId}
                              name={sr.userName || '-'}
                              startDate={startDate}
                              endDate={endDate}
                              sortOrder={sortBy === 'oldest' ? 'asc' : 'desc'}
                              className="font-bold"
                            />
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1">
                            <span className="inline-block rounded bg-slate-900 px-2 py-0.5 text-[10px] font-extrabold text-amber-400 whitespace-nowrap shrink-0">
                              {sr.subType === 'po'
                                ? 'PO'
                                : sr.subType === 'noo'
                                ? 'NOO'
                                : 'Penawaran'}
                            </span>
                            {sr.subType === 'po' && (
                              <span className="rounded px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 border border-blue-300 bg-blue-50 text-blue-900">
                                SELL IN
                              </span>
                            )}
                            {getManagementCreatorBadgeLabel(sr.userRole) && (
                              <span className="rounded border border-purple-300 bg-purple-50 px-1.5 py-0.5 text-[10px] font-extrabold text-purple-800 whitespace-nowrap shrink-0">
                                {getManagementCreatorBadgeLabel(sr.userRole)}
                              </span>
                            )}
                          </div>
                          <div className="mt-1 font-mono text-[11px] text-slate-500">
                            {formatDateTimeWIB(sr.reportedAt)}
                          </div>
                          {sr.leaderName && (
                            <div className="text-[11px] text-slate-600">SPV: {sr.leaderName}</div>
                          )}
                          {(sr.areaName || sr.subAreaName) && (
                            <div className="text-[11px] font-semibold text-blue-800">
                              {sr.areaName || ''}
                              {sr.subAreaName ? ` › ${sr.subAreaName}` : ''}
                            </div>
                          )}
                        </td>
                        <td className="px-3.5 py-3 align-top min-w-[170px] max-w-[230px]">
                          <div className="font-bold text-slate-900">
                            <ClickableStoreName
                              name={sr.subType === 'noo' ? sr.outletName : sr.clientName}
                              customerId={sr.customerId ?? undefined}
                              startDate={startDate}
                              endDate={endDate}
                              sortOrder={sortBy === 'oldest' ? 'asc' : 'desc'}
                              className="font-bold text-left"
                            />
                          </div>
                          {sr.subType === 'po' && (sr.customerCode || sr.customerAreaName || sr.customerSubAreaName) && (
                            <div className="mt-0.5 flex flex-wrap items-center gap-1">
                              {sr.customerCode && (
                                <span className="rounded bg-blue-50 border border-blue-200 px-1.5 py-0.5 font-mono text-[10px] font-bold text-blue-900 whitespace-nowrap">
                                  {sr.customerCode}
                                </span>
                              )}
                              {(sr.customerAreaName || sr.customerSubAreaName) && (
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-700 whitespace-nowrap">
                                  {sr.customerAreaName || ''}
                                  {sr.customerSubAreaName ? ` › ${sr.customerSubAreaName}` : ''}
                                </span>
                              )}
                            </div>
                          )}
                          {sr.subType === 'po' && (sr.customerPhone || sr.customerAddress) && (
                            <div className="mt-0.5 text-[11px] text-slate-600 leading-snug">
                              {sr.customerPhone && <span className="font-mono whitespace-nowrap">{sr.customerPhone}</span>}
                              {sr.customerPhone && sr.customerAddress ? ' · ' : ''}
                              {sr.customerAddress}
                            </div>
                          )}
                          {sr.subType === 'noo' && (
                            <div className="text-xs text-slate-600">
                              {sr.outletType}
                              {sr.outletOwner ? ` · ${sr.outletOwner}` : ''}
                            </div>
                          )}
                        </td>
                        <td className="px-3.5 py-3 align-top min-w-[260px] text-xs text-slate-700 space-y-1.5">
                          {(() => {
                            const isExpanded = expandedSalesRepIds.has(sr.id);
                            const hasPoDetails =
                              sr.subType === 'po' && (sr.poItems.length > 0 || Boolean(sr.notes));
                            const hasOfferDetails =
                              sr.subType === 'penawaran' &&
                              (Boolean(sr.offerNotes) || Boolean(sr.followUpDate));
                            const hasNooDetails =
                              sr.subType === 'noo' &&
                              (Boolean(sr.outletAddress) ||
                                Boolean(sr.outletPhone) ||
                                Boolean(sr.outletPotential) ||
                                true);
                            const hasAnyDetail =
                              hasPoDetails ||
                              hasOfferDetails ||
                              hasNooDetails ||
                              Boolean(sr.fieldNotes);

                            if (!hasAnyDetail) {
                              return <span className="text-slate-400">-</span>;
                            }

                            const toggleLabel = isExpanded
                              ? 'Tutup Rincian'
                              : sr.subType === 'po'
                              ? sr.poItems.length > 0
                                ? `Lihat Rincian (${sr.poItems.length} item)`
                                : 'Lihat Catatan PO'
                              : sr.subType === 'penawaran'
                              ? 'Lihat Rincian Penawaran'
                              : 'Lihat Rincian NOO';

                            return (
                              <>
                                <button
                                  type="button"
                                  aria-expanded={isExpanded}
                                  onClick={() => toggleSalesRepRow(sr.id)}
                                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition whitespace-nowrap ${
                                    isExpanded
                                      ? 'border-orange-300 bg-orange-50 text-orange-800 hover:bg-orange-100'
                                      : 'border-slate-200 bg-slate-50 text-slate-800 hover:border-orange-300 hover:bg-orange-50/60 hover:text-orange-800'
                                  }`}
                                >
                                  {isExpanded ? (
                                    <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                                  ) : (
                                    <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                                  )}
                                  <span>{toggleLabel}</span>
                                </button>

                                {isExpanded && (
                                  <div className="pt-1 space-y-1.5 border-t border-slate-100">
                                    {sr.subType === 'po' && (sr.poItems.length > 0 || sr.notes) && (
                                      <div className="space-y-1">
                                        {sr.poItems.map((it, idx) => (
                                          <div key={idx} className="font-mono text-[11px] tabular-nums">
                                            • {it.productName}{' '}
                                            <span className="whitespace-nowrap">
                                              ({formatLineItemQtyText(it)} = {formatRupiah(it.totalAmount)})
                                            </span>
                                          </div>
                                        ))}
                                        {sr.notes && (
                                          <div className="text-slate-600">Catatan PO: {sr.notes}</div>
                                        )}
                                      </div>
                                    )}
                                    {sr.subType === 'penawaran' && (
                                      <div className="space-y-0.5">
                                        {sr.offerNotes && <div>{sr.offerNotes}</div>}
                                        {sr.followUpDate && (
                                          <div className="text-amber-800 font-semibold">
                                            Follow-Up: {formatDateID(sr.followUpDate)}
                                          </div>
                                        )}
                                      </div>
                                    )}
                                    {sr.subType === 'noo' && (
                                      <div className="space-y-1">
                                        {sr.outletAddress && <div>Alamat: {sr.outletAddress}</div>}
                                        {sr.outletPhone && <div>HP: {sr.outletPhone}</div>}
                                        {sr.outletPotential && <div>Potensi: {sr.outletPotential}</div>}
                                        <div className="pt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px]">
                                          {(
                                            [
                                              { key: 'formFilled', label: 'Form', checked: Boolean(sr.formFilled) },
                                              { key: 'ktpCompleted', label: 'KTP', checked: Boolean(sr.ktpCompleted) },
                                              { key: 'npwpCompleted', label: 'NPWP', checked: Boolean(sr.npwpCompleted) },
                                              { key: 'siupCompleted', label: 'SIUP', checked: Boolean(sr.siupCompleted) },
                                            ] as const
                                          ).map((item) =>
                                            currentUserRank >= 2 ? (
                                              <label
                                                key={item.key}
                                                className={`inline-flex items-center gap-1 cursor-pointer select-none font-bold ${
                                                  item.checked ? 'text-emerald-700' : 'text-slate-500'
                                                }`}
                                              >
                                                <input
                                                  type="checkbox"
                                                  checked={item.checked}
                                                  disabled={updatingNooId === sr.id}
                                                  onChange={(e) =>
                                                    handleUpdateNooRecord(sr.id, { [item.key]: e.target.checked })
                                                  }
                                                  className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                                                />
                                                <span>{item.label}</span>
                                              </label>
                                            ) : (
                                              <span
                                                key={item.key}
                                                className={`font-mono font-bold ${
                                                  item.checked ? 'text-emerald-700' : 'text-slate-400'
                                                }`}
                                              >
                                                {item.label} {item.checked ? '✓' : '—'}
                                              </span>
                                            )
                                          )}
                                        </div>
                                      </div>
                                    )}
                                    {sr.fieldNotes && (
                                      <div className="rounded bg-amber-50 px-2 py-1 text-[11px] text-amber-950 border border-amber-200">
                                        <strong>Catatan Lapangan:</strong> {sr.fieldNotes}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </>
                            );
                          })()}
                        </td>
                        <td className="px-3.5 py-3 align-top text-right font-mono tabular-nums whitespace-nowrap">
                          {sr.subType === 'po' ? (
                            <>
                              <div className="text-xs font-bold text-slate-800">
                                {formatOrderItemsQtySummary(sr.poItems, sr.poTotalQty)}
                              </div>
                              <div className="text-xs font-extrabold text-orange-700 break-keep whitespace-nowrap">
                                {formatRupiah(sr.poTotalAmount)}
                              </div>
                            </>
                          ) : sr.subType === 'penawaran' ? (
                            <span className="font-sans text-xs font-extrabold text-blue-900">
                              {sr.offerStatus}
                            </span>
                          ) : currentUserRank >= 2 ? (
                            <div className="flex flex-col items-end gap-1 font-sans">
                              <select
                                aria-label="Status Pendaftaran NOO"
                                value={
                                  sr.registrationStatus === 'telah_disetujui'
                                    ? 'telah_disetujui'
                                    : 'sedang_proses_registrasi'
                                }
                                disabled={updatingNooId === sr.id}
                                onChange={(e) =>
                                  handleUpdateNooRecord(sr.id, {
                                    registrationStatus: e.target.value as NooRegistrationStatus,
                                  })
                                }
                                className={`rounded-lg border px-2 py-1 text-[11px] font-extrabold focus:outline-none ${
                                  sr.registrationStatus === 'telah_disetujui'
                                    ? 'border-emerald-400 bg-emerald-50 text-emerald-900'
                                    : 'border-amber-400 bg-amber-50 text-amber-900'
                                }`}
                              >
                                {NOO_REGISTRATION_STATUS_OPTIONS.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            </div>
                          ) : (
                            <span
                              className={`font-sans text-xs font-extrabold ${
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
                          )}
                        </td>
                        <td className="px-3.5 py-3 align-top">
                          {sr.photos.length === 0 && !sr.adminAttachments?.length ? (
                            <span className="text-xs text-slate-400">-</span>
                          ) : (
                            <div className="flex flex-wrap gap-1.5 max-w-[150px]">
                              {sr.photos.map((ph, idx) => (
                                <button
                                  key={idx}
                                  type="button"
                                  onClick={() =>
                                    onOpenPhoto({
                                      url: ph.photoUrl,
                                      title: `${sr.userName} · ${sr.subType.toUpperCase()}`,
                                      subtitle: sr.outletName || sr.clientName,
                                      notes: sr.fieldNotes || sr.notes,
                                      lat: sr.lat ?? undefined,
                                      lng: sr.lng ?? undefined,
                                    })
                                  }
                                  className="h-10 w-10 overflow-hidden rounded-lg border border-slate-300 hover:border-orange-600"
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
                                  title={att.note || 'Lampiran Admin'}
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
                        </td>
                        <td className="px-3.5 py-3 align-top whitespace-nowrap space-y-1.5">
                          {sr.lat !== null && sr.lng !== null && (
                            <div>
                              <a
                                href={`https://www.google.com/maps?q=${sr.lat},${sr.lng}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-900 hover:border-orange-600"
                              >
                                <ExternalLink className="h-3.5 w-3.5 text-orange-600" />
                                <span>Maps</span>
                              </a>
                            </div>
                          )}
                          {isSuperAdmin && (
                            <div className="space-y-1.5">
                              <div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    openAttachmentModal(
                                      'sales_rep',
                                      sr.id,
                                      `${sr.userName} · ${sr.subType.toUpperCase()} (${sr.outletName || sr.clientName})`
                                    )
                                  }
                                  className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-amber-400 bg-amber-50 px-2.5 py-1 text-xs font-extrabold text-slate-950 hover:bg-amber-100"
                                >
                                  <Paperclip className="h-3.5 w-3.5 text-orange-600" />
                                  <span>+ Foto Form ({sr.adminAttachments?.length ?? 0})</span>
                                </button>
                              </div>
                              <div className="flex flex-wrap items-center gap-1">
                                {(sr.photos.length > 0 || (sr.adminAttachments?.length ?? 0) > 0) && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setConfirmItemDelete({
                                        mode: 'photo',
                                        targetType: 'sales_rep',
                                        targetId: sr.id,
                                        label: `${sr.userName} · ${sr.outletName || sr.clientName || sr.subType.toUpperCase()}`,
                                        photoCount: sr.photos.length + (sr.adminAttachments?.length ?? 0),
                                      })
                                    }
                                    className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-amber-400 bg-amber-50 px-2 py-1 text-[11px] font-bold text-amber-900 hover:bg-amber-100"
                                    title="Hapus foto saja (data laporan Sales Rep tetap utuh)"
                                  >
                                    <ImageOff className="h-3 w-3 shrink-0" />
                                    <span>Hapus Foto</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmItemDelete({
                                      mode: 'data',
                                      targetType: 'sales_rep',
                                      targetId: sr.id,
                                      label: `${sr.userName} · ${sr.outletName || sr.clientName || sr.subType.toUpperCase()}`,
                                      photoCount: sr.photos.length + (sr.adminAttachments?.length ?? 0),
                                    })
                                  }
                                  className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-red-300 bg-red-50 px-2 py-1 text-[11px] font-bold text-red-700 hover:bg-red-100"
                                  title="Hapus seluruh data laporan Sales Rep ini"
                                >
                                  <Trash2 className="h-3 w-3 shrink-0" />
                                  <span>Hapus Data</span>
                                </button>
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
            {displayedSalesRepReports.length > 60 && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-700">
                <span>
                  Menampilkan{' '}
                  <strong className="text-slate-950">
                    {showAllSalesRepRows ? displayedSalesRepReports.length : 60}
                  </strong>{' '}
                  dari <strong className="text-slate-950">{displayedSalesRepReports.length}</strong> laporan Sales Rep.
                </span>
                <button
                  type="button"
                  onClick={() => setShowAllSalesRepRows((v) => !v)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1 font-bold text-slate-900 hover:bg-slate-100"
                >
                  {showAllSalesRepRows
                    ? 'Ringkas ke 60 Baris Terbaru'
                    : `Tampilkan Semua (${displayedSalesRepReports.length})`}
                </button>
              </div>
            )}
            </>
            )}
          </section>
                )}

                {/* 7. Monitoring Laporan Kolektor - Penagihan Piutang */}
                {isModuleVisible('collector') && (
                  <section
                    className={`rounded-2xl border border-slate-200 bg-white shadow-xs ${
                      showAllMonitoringModules && collapsedSections.collector
                        ? 'px-3.5 py-2.5 sm:px-5 sm:py-3'
                        : 'p-3.5 sm:p-5'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        showAllMonitoringModules
                          ? toggleMonitoringSection('collector')
                          : setActiveMonitoringModule(null)
                      }
                      aria-expanded={showAllMonitoringModules ? !collapsedSections.collector : true}
                      className={`flex w-full items-center justify-between gap-2 text-left group ${
                        showAllMonitoringModules && collapsedSections.collector ? '' : 'mb-3'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <h2 className="text-sm sm:text-base font-extrabold text-slate-950 group-hover:text-orange-700 transition">
                            Monitoring Laporan Kolektor (Penagihan Piutang)
                          </h2>
                          <span className="font-mono text-[11px] sm:text-xs font-bold text-slate-600 tabular-nums whitespace-nowrap">
                            · {displayedCollectionReports.length} kunjungan
                          </span>
                        </div>
                        {(!showAllMonitoringModules || !collapsedSections.collector) && (
                          <p className="text-[11px] sm:text-xs text-slate-600 mt-0.5">
                            Kunjungan penagihan sesuai filter aktif · {getMonitoringSortLabel(sortBy)}.
                          </p>
                        )}
                      </div>
                      <span className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-bold text-slate-700 group-hover:border-orange-300 group-hover:text-orange-700 whitespace-nowrap shrink-0 transition">
                        <span>
                          {!showAllMonitoringModules
                            ? 'Tutup'
                            : collapsedSections.collector
                            ? 'Buka'
                            : 'Tutup'}
                        </span>
                        {showAllMonitoringModules && collapsedSections.collector ? (
                          <ChevronDown className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronUp className="h-3.5 w-3.5" />
                        )}
                      </span>
                    </button>

                    {(!showAllMonitoringModules || !collapsedSections.collector) && (
            <>
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs sm:text-sm">
                <thead className="bg-slate-900 text-white whitespace-nowrap">
                  <tr>
                    <th className="px-3.5 py-3 font-bold">Kolektor &amp; Waktu</th>
                    <th className="px-3.5 py-3 font-bold min-w-[160px]">Customer &amp; Invoice</th>
                    <th className="px-3.5 py-3 font-bold">Status &amp; Metode</th>
                    <th className="px-3.5 py-3 font-bold text-right">Tertagih / Sisa</th>
                    <th className="px-3.5 py-3 font-bold min-w-[220px]">Tindak Lanjut &amp; Catatan Lapangan</th>
                    <th className="px-3.5 py-3 font-bold">Foto &amp; Lampiran</th>
                    <th className="px-3.5 py-3 font-bold">GPS &amp; Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {!displayedCollectionReports.length ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-7 text-center text-slate-500">
                        Tidak ada laporan kolektor pada filter ini.
                      </td>
                    </tr>
                  ) : (
                    (showAllCollectionRows
                      ? displayedCollectionReports
                      : displayedCollectionReports.slice(0, 60)
                    ).map((cr) => (
                      <tr key={cr.id} className="hover:bg-slate-50">
                        <td className="px-3.5 py-3 align-top">
                          <div className="font-bold text-slate-950">
                            <ClickableEmployeeName
                              userId={cr.userId}
                              name={cr.userName || '-'}
                              startDate={startDate}
                              endDate={endDate}
                              sortOrder={sortBy === 'oldest' ? 'asc' : 'desc'}
                              className="font-bold"
                            />
                          </div>
                          <div className="font-mono text-[11px] text-slate-500">
                            {formatDateTimeWIB(cr.visitedAt)}
                          </div>
                          {cr.leaderName && (
                            <div className="text-[11px] text-slate-600">SPV: {cr.leaderName}</div>
                          )}
                          {(cr.areaName || cr.subAreaName) && (
                            <div className="text-[11px] font-semibold text-blue-800">
                              {cr.areaName || ''}
                              {cr.subAreaName ? ` › ${cr.subAreaName}` : ''}
                            </div>
                          )}
                        </td>
                        <td className="px-3.5 py-3 align-top">
                          <div className="font-bold text-slate-900">
                            <ClickableStoreName
                              name={cr.customerName}
                              customerId={cr.customerId ?? undefined}
                              startDate={startDate}
                              endDate={endDate}
                              sortOrder={sortBy === 'oldest' ? 'asc' : 'desc'}
                              className="font-bold text-left"
                            />
                          </div>
                          <div className="font-mono text-xs text-slate-600">{cr.invoiceNumber}</div>
                        </td>
                        <td className="px-3.5 py-3 align-top whitespace-nowrap">
                          <div
                            className={`text-xs font-extrabold ${
                              cr.visitStatus === 'Bayar Lunas'
                                ? 'text-emerald-700'
                                : cr.visitStatus === 'Bayar Sebagian'
                                ? 'text-blue-900'
                                : cr.visitStatus === 'Janji Bayar'
                                ? 'text-amber-700'
                                : 'text-red-700'
                            }`}
                          >
                            {cr.visitStatus}
                          </div>
                          <div className="text-xs text-slate-600">{cr.paymentMethod}</div>
                        </td>
                        <td className="px-3.5 py-3 align-top text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="text-xs font-extrabold text-emerald-700">
                            Tertagih: {formatRupiah(cr.collectedAmount)}
                          </div>
                          <div className="text-[11px] text-slate-600">
                            Sisa: {formatRupiah(cr.remainingAmount)}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            Tagihan: {formatRupiah(cr.invoiceTotal)}
                          </div>
                        </td>
                        <td className="px-3.5 py-3 align-top max-w-[240px] text-xs text-slate-700 space-y-1">
                          {cr.promiseDate && (
                            <div className="font-bold text-amber-800">
                              Janji: {formatDateID(cr.promiseDate)}
                            </div>
                          )}
                          {cr.reason && <div className="font-semibold text-red-700">{cr.reason}</div>}
                          {cr.notes && <div className="text-slate-600">{cr.notes}</div>}
                          {cr.fieldNotes && (
                            <div className="rounded bg-amber-50 px-2 py-1 text-[11px] text-amber-950 border border-amber-200">
                              <strong>Catatan Lapangan:</strong> {cr.fieldNotes}
                            </div>
                          )}
                          {!cr.promiseDate && !cr.reason && !cr.notes && !cr.fieldNotes && '-'}
                        </td>
                        <td className="px-3.5 py-3 align-top">
                          {!cr.photoUrl && !cr.adminAttachments?.length ? (
                            <span className="text-xs text-slate-400">-</span>
                          ) : (
                            <div className="flex flex-wrap gap-1.5 max-w-[140px]">
                              {cr.photoUrl && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenPhoto({
                                      url: cr.photoUrl,
                                      title: `${cr.userName} · ${cr.customerName}`,
                                      subtitle: `${cr.invoiceNumber} (${cr.visitStatus}) · ${formatDateTimeWIB(cr.visitedAt)}`,
                                      notes: cr.fieldNotes || cr.notes || cr.reason,
                                      lat: cr.lat ?? undefined,
                                      lng: cr.lng ?? undefined,
                                    })
                                  }
                                  className="h-11 w-11 overflow-hidden rounded-lg border border-slate-300 hover:border-orange-600"
                                >
                                  <img
                                    src={cr.photoUrl}
                                    alt={cr.customerName}
                                    loading="lazy"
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
                                  className="h-11 w-11 overflow-hidden rounded-lg border-2 border-amber-500"
                                  title={att.note || 'Lampiran Admin'}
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
                        </td>
                        <td className="px-3.5 py-3 align-top whitespace-nowrap space-y-1.5">
                          {cr.lat !== null && cr.lng !== null && (
                            <div>
                              <a
                                href={`https://www.google.com/maps?q=${cr.lat},${cr.lng}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-900 hover:border-orange-600"
                              >
                                <ExternalLink className="h-3.5 w-3.5 text-orange-600" />
                                <span>Maps</span>
                              </a>
                            </div>
                          )}
                          {isSuperAdmin && (
                            <div className="space-y-1.5">
                              <div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    openAttachmentModal(
                                      'collection',
                                      cr.id,
                                      `${cr.userName} · ${cr.customerName} (${cr.invoiceNumber})`
                                    )
                                  }
                                  className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-amber-400 bg-amber-50 px-2.5 py-1 text-xs font-extrabold text-slate-950 hover:bg-amber-100"
                                >
                                  <Paperclip className="h-3.5 w-3.5 text-orange-600" />
                                  <span>+ Foto Form ({cr.adminAttachments?.length ?? 0})</span>
                                </button>
                              </div>
                              <div className="flex flex-wrap items-center gap-1">
                                {(Boolean(cr.photoUrl) || (cr.adminAttachments?.length ?? 0) > 0) && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setConfirmItemDelete({
                                        mode: 'photo',
                                        targetType: 'collection',
                                        targetId: cr.id,
                                        label: `${cr.userName} · ${cr.customerName} (${cr.invoiceNumber})`,
                                        photoCount: (cr.photoUrl ? 1 : 0) + (cr.adminAttachments?.length ?? 0),
                                      })
                                    }
                                    className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-amber-400 bg-amber-50 px-2 py-1 text-[11px] font-bold text-amber-900 hover:bg-amber-100"
                                    title="Hapus foto saja (data penagihan tetap utuh)"
                                  >
                                    <ImageOff className="h-3 w-3 shrink-0" />
                                    <span>Hapus Foto</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmItemDelete({
                                      mode: 'data',
                                      targetType: 'collection',
                                      targetId: cr.id,
                                      label: `${cr.userName} · ${cr.customerName} (${cr.invoiceNumber})`,
                                      photoCount: (cr.photoUrl ? 1 : 0) + (cr.adminAttachments?.length ?? 0),
                                    })
                                  }
                                  className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-red-300 bg-red-50 px-2 py-1 text-[11px] font-bold text-red-700 hover:bg-red-100"
                                  title="Hapus seluruh data laporan penagihan ini"
                                >
                                  <Trash2 className="h-3 w-3 shrink-0" />
                                  <span>Hapus Data</span>
                                </button>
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
            {displayedCollectionReports.length > 60 && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-700">
                <span>
                  Menampilkan{' '}
                  <strong className="text-slate-950">
                    {showAllCollectionRows ? displayedCollectionReports.length : 60}
                  </strong>{' '}
                  dari <strong className="text-slate-950">{displayedCollectionReports.length}</strong> laporan kolektor.
                </span>
                <button
                  type="button"
                  onClick={() => setShowAllCollectionRows((v) => !v)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1 font-bold text-slate-900 hover:bg-slate-100"
                >
                  {showAllCollectionRows
                    ? 'Ringkas ke 60 Baris Terbaru'
                    : `Tampilkan Semua (${displayedCollectionReports.length})`}
                </button>
              </div>
            )}
            </>
            )}
          </section>
                )}

                {/* 8. Monitoring Tidak Masuk Kerja - Libur / Sakit / Izin / Cuti */}
                {isModuleVisible('absence') && (
                  <section
                    ref={absenceSectionRef}
                    className={`rounded-2xl border border-slate-200 bg-white shadow-xs ${
                      showAllMonitoringModules && collapsedSections.absence
                        ? 'px-3.5 py-2.5 sm:px-5 sm:py-3'
                        : 'p-3.5 sm:p-5'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        showAllMonitoringModules
                          ? toggleMonitoringSection('absence')
                          : setActiveMonitoringModule(null)
                      }
                      aria-expanded={showAllMonitoringModules ? !collapsedSections.absence : true}
                      className={`flex w-full items-center justify-between gap-2 text-left group ${
                        showAllMonitoringModules && collapsedSections.absence ? '' : 'mb-3'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <h2 className="text-sm sm:text-base font-extrabold text-slate-950 group-hover:text-orange-700 transition">
                            Monitoring Tidak Masuk Kerja (Libur / Sakit / Izin / Cuti)
                          </h2>
                          <span className="font-mono text-[11px] sm:text-xs font-bold text-slate-600 tabular-nums whitespace-nowrap">
                            · {displayedAbsenceReports.length} catatan
                          </span>
                          {absenceApprovalCounts.pending > 0 && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/60 bg-amber-50 dark:bg-amber-950/60 px-2 py-0.5 text-[11px] font-extrabold text-amber-900 dark:text-amber-200 whitespace-nowrap">
                              <Clock className="h-3 w-3 shrink-0" />
                              <span>{absenceApprovalCounts.pending} menunggu persetujuan</span>
                            </span>
                          )}
                        </div>
                        {(!showAllMonitoringModules || !collapsedSections.absence) && (
                          <p className="text-[11px] sm:text-xs text-slate-600 mt-0.5">
                            Catatan tidak masuk kerja &amp; persetujuan Sakit/Izin sesuai filter aktif · {getMonitoringSortLabel(sortBy)}.
                          </p>
                        )}
                      </div>
                      <span className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-bold text-slate-700 group-hover:border-orange-300 group-hover:text-orange-700 whitespace-nowrap shrink-0 transition">
                        <span>
                          {!showAllMonitoringModules
                            ? 'Tutup'
                            : collapsedSections.absence
                            ? 'Buka'
                            : 'Tutup'}
                        </span>
                        {showAllMonitoringModules && collapsedSections.absence ? (
                          <ChevronDown className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronUp className="h-3.5 w-3.5" />
                        )}
                      </span>
                    </button>

                    {(!showAllMonitoringModules || !collapsedSections.absence) && (
            <>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { key: 'all', label: `Semua (${absenceApprovalCounts.all})` },
                    {
                      key: 'pending',
                      label: `Menunggu Persetujuan (${absenceApprovalCounts.pending})`,
                    },
                    {
                      key: 'approved',
                      label: `Disetujui (${absenceApprovalCounts.approved})`,
                    },
                    {
                      key: 'rejected',
                      label: `Ditolak (${absenceApprovalCounts.rejected})`,
                    },
                  ] as const
                ).map((opt) => {
                  const active = absenceApprovalFilter === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setAbsenceApprovalFilter(opt.key)}
                      className={`inline-flex min-h-[30px] items-center rounded-lg border px-2.5 py-1 text-xs font-bold transition ${
                        active
                          ? opt.key === 'pending'
                            ? 'border-amber-600 bg-amber-600 text-white'
                            : opt.key === 'approved'
                            ? 'border-emerald-600 bg-emerald-600 text-white'
                            : opt.key === 'rejected'
                            ? 'border-red-600 bg-red-600 text-white'
                            : 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-orange-400'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Persetujuan atasan berlaku khusus untuk kategori <strong>Sakit</strong> &amp; <strong>Izin</strong>.
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs sm:text-sm">
                <thead className="bg-slate-900 text-white">
                  <tr>
                    <th className="px-3.5 py-3 font-bold">Karyawan &amp; Kategori</th>
                    <th className="px-3.5 py-3 font-bold">Status &amp; Persetujuan</th>
                    <th className="px-3.5 py-3 font-bold">Rentang Tanggal</th>
                    <th className="px-3.5 py-3 font-bold">Keterangan &amp; Catatan Lapangan</th>
                    <th className="px-3.5 py-3 font-bold">Bukti &amp; Lampiran</th>
                    <th className="px-3.5 py-3 font-bold">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {!filteredMonitoringAbsenceReports.length ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-7 text-center text-slate-500">
                        {absenceApprovalFilter === 'all'
                          ? 'Tidak ada catatan Tidak Masuk Kerja pada filter ini.'
                          : 'Tidak ada pengajuan Sakit/Izin pada status persetujuan yang dipilih.'}
                      </td>
                    </tr>
                  ) : (
                    (showAllAbsenceRows
                      ? filteredMonitoringAbsenceReports
                      : filteredMonitoringAbsenceReports.slice(0, 60)
                    ).map((ab) => {
                      const needsApproval = requiresAbsenceApproval(ab.absenceType);
                      const effStatus = resolveEffectiveApprovalStatus(ab);
                      return (
                      <tr key={ab.id} className="hover:bg-slate-50">
                        <td className="px-3.5 py-3 align-top">
                          <div className="font-bold text-slate-950">
                            <ClickableEmployeeName
                              userId={ab.userId}
                              name={ab.userName || '-'}
                              startDate={startDate}
                              endDate={endDate}
                              sortOrder={sortBy === 'oldest' ? 'asc' : 'desc'}
                              className="font-bold"
                            />
                          </div>
                          <div className="text-xs text-slate-600">
                            {ab.employeeCategory}
                            {ab.leaderName ? ` · SPV: ${ab.leaderName}` : ''}
                          </div>
                          {(ab.areaName || ab.subAreaName) && (
                            <div className="text-[11px] font-semibold text-blue-800">
                              {ab.areaName || ''}
                              {ab.subAreaName ? ` › ${ab.subAreaName}` : ''}
                            </div>
                          )}
                          <div className="font-mono text-[11px] text-slate-500">
                            {formatDateTimeWIB(ab.submittedAt)}
                          </div>
                        </td>
                        <td className="px-3.5 py-3 align-top min-w-[200px] max-w-[270px] space-y-1.5">
                          <div>
                            <span className="inline-block rounded bg-slate-900 px-2.5 py-1 text-xs font-extrabold text-amber-400">
                              {ab.absenceType}
                            </span>
                          </div>
                          {needsApproval ? (
                            <AbsenceApprovalStatusBlock report={ab} compact />
                          ) : (
                            <div className="text-[11px] text-slate-500">
                              Tanpa persetujuan khusus
                            </div>
                          )}
                        </td>
                        <td className="px-3.5 py-3 align-top font-mono text-xs font-bold text-slate-900 whitespace-nowrap">
                          {formatDateID(ab.startDate)}
                          {ab.endDate !== ab.startDate ? ` s.d. ${formatDateID(ab.endDate)}` : ''}
                        </td>
                        <td className="px-3.5 py-3 align-top max-w-[280px] text-xs text-slate-700 space-y-1">
                          <div>{ab.reason}</div>
                          {ab.fieldNotes && (
                            <div className="rounded bg-amber-50 px-2 py-1 text-[11px] text-amber-950 border border-amber-200">
                              <strong>Catatan Lapangan:</strong> {ab.fieldNotes}
                            </div>
                          )}
                        </td>
                        <td className="px-3.5 py-3 align-top">
                          {!ab.photoUrl && !ab.adminAttachments?.length ? (
                            <span className="text-xs text-slate-400">-</span>
                          ) : (
                            <div className="flex flex-wrap gap-1.5 max-w-[140px]">
                              {ab.photoUrl && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenPhoto({
                                      url: ab.photoUrl,
                                      title: `${ab.userName} · ${ab.absenceType}`,
                                      subtitle: `${formatDateID(ab.startDate)} - ${formatDateID(ab.endDate)}`,
                                      notes: ab.fieldNotes || ab.reason,
                                    })
                                  }
                                  className="h-11 w-11 overflow-hidden rounded-lg border border-slate-300 hover:border-orange-600"
                                >
                                  <img
                                    src={ab.photoUrl}
                                    alt="Bukti tidak masuk"
                                    loading="lazy"
                                    className="h-full w-full object-cover"
                                  />
                                </button>
                              )}
                              {ab.adminAttachments?.map((att) => (
                                <button
                                  key={`att-${att.id}`}
                                  type="button"
                                  onClick={() =>
                                    onOpenPhoto({
                                      url: att.photoUrl,
                                      title: `Lampiran Admin · ${ab.userName}`,
                                      subtitle: formatDateTimeWIB(att.createdAt),
                                      notes: att.note || `Diunggah oleh ${att.uploadedByName}`,
                                    })
                                  }
                                  className="h-11 w-11 overflow-hidden rounded-lg border-2 border-amber-500"
                                  title={att.note || 'Lampiran Admin'}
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
                        </td>
                        <td className="px-3.5 py-3 align-top whitespace-nowrap">
                          {ab.canApprove || isSuperAdmin ? (
                            <div className="space-y-1.5">
                              {ab.canApprove && needsApproval && (
                                <div className="flex flex-wrap items-center gap-1">
                                  {effStatus === 'pending' ? (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setAbsenceApprovalModal({
                                            report: ab,
                                            initialDecision: 'approved',
                                          })
                                        }
                                        className="inline-flex min-h-[28px] items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-extrabold text-white hover:bg-emerald-700"
                                      >
                                        <CheckCircle2 className="h-3 w-3 shrink-0" />
                                        <span>Setujui</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setAbsenceApprovalModal({
                                            report: ab,
                                            initialDecision: 'rejected',
                                          })
                                        }
                                        className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-red-400 bg-red-50 px-2.5 py-1 text-[11px] font-extrabold text-red-700 hover:bg-red-100"
                                      >
                                        <XCircle className="h-3 w-3 shrink-0" />
                                        <span>Tolak</span>
                                      </button>
                                    </>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setAbsenceApprovalModal({
                                          report: ab,
                                          initialDecision:
                                            effStatus === 'approved' ? 'approved' : 'rejected',
                                        })
                                      }
                                      className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-[11px] font-bold text-slate-800 hover:border-orange-400 hover:text-orange-700"
                                    >
                                      <Edit3 className="h-3 w-3 shrink-0" />
                                      <span>Ubah Keputusan</span>
                                    </button>
                                  )}
                                </div>
                              )}
                              {isSuperAdmin && (
                                <>
                                  <div>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        openAttachmentModal(
                                          'absence',
                                          ab.id,
                                          `${ab.userName} · ${ab.absenceType} (${formatDateID(ab.startDate)})`
                                        )
                                      }
                                      className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-amber-400 bg-amber-50 px-2.5 py-1 text-xs font-extrabold text-slate-950 hover:bg-amber-100"
                                    >
                                      <Paperclip className="h-3.5 w-3.5 text-orange-600" />
                                      <span>+ Foto Form ({ab.adminAttachments?.length ?? 0})</span>
                                    </button>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1">
                                    {(Boolean(ab.photoUrl) || (ab.adminAttachments?.length ?? 0) > 0) && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setConfirmItemDelete({
                                            mode: 'photo',
                                            targetType: 'absence',
                                            targetId: ab.id,
                                            label: `${ab.userName} · ${ab.absenceType} (${formatDateID(ab.startDate)})`,
                                            photoCount: (ab.photoUrl ? 1 : 0) + (ab.adminAttachments?.length ?? 0),
                                          })
                                        }
                                        className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-amber-400 bg-amber-50 px-2 py-1 text-[11px] font-bold text-amber-900 hover:bg-amber-100"
                                        title="Hapus foto bukti saja (data ketidakhadiran tetap utuh)"
                                      >
                                        <ImageOff className="h-3 w-3 shrink-0" />
                                        <span>Hapus Foto</span>
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setConfirmItemDelete({
                                          mode: 'data',
                                          targetType: 'absence',
                                          targetId: ab.id,
                                          label: `${ab.userName} · ${ab.absenceType} (${formatDateID(ab.startDate)})`,
                                          photoCount: (ab.photoUrl ? 1 : 0) + (ab.adminAttachments?.length ?? 0),
                                        })
                                      }
                                      className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-red-300 bg-red-50 px-2 py-1 text-[11px] font-bold text-red-700 hover:bg-red-100"
                                      title="Hapus seluruh data ketidakhadiran ini"
                                    >
                                      <Trash2 className="h-3 w-3 shrink-0" />
                                      <span>Hapus Data</span>
                                    </button>
                                  </div>
                                </>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">-</span>
                          )}
                        </td>
                      </tr>
                    );
                    })
                  )}
                </tbody>
              </table>
            </div>
            {filteredMonitoringAbsenceReports.length > 60 && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-700">
                <span>
                  Menampilkan{' '}
                  <strong className="text-slate-950">
                    {showAllAbsenceRows ? filteredMonitoringAbsenceReports.length : 60}
                  </strong>{' '}
                  dari <strong className="text-slate-950">{filteredMonitoringAbsenceReports.length}</strong> catatan tidak masuk kerja.
                </span>
                <button
                  type="button"
                  onClick={() => setShowAllAbsenceRows((v) => !v)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1 font-bold text-slate-900 hover:bg-slate-100"
                >
                  {showAllAbsenceRows
                    ? 'Ringkas ke 60 Baris Terbaru'
                    : `Tampilkan Semua (${filteredMonitoringAbsenceReports.length})`}
                </button>
              </div>
            )}
            </>
            )}
          </section>
                )}
              </div>
            );
          })()}

          {/* Filter & Export / Purge Bar (Bottom) */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3.5 sm:p-4 shadow-xs">
            <div
              className={`flex flex-wrap items-center justify-between gap-2 ${
                showMonitoringFilterBar
                  ? 'mb-3 border-b border-slate-100 dark:border-slate-800 pb-2.5'
                  : ''
              }`}
            >
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <div className="flex items-center gap-2 text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-orange-600 dark:text-amber-400 shrink-0" />
                  <span>Filter &amp; Ekspor Data Monitoring</span>
                </div>
                {!showMonitoringFilterBar && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-0.5 font-mono text-[10px] sm:text-[11px] font-bold text-slate-600 dark:text-slate-300 tabular-nums">
                    {formatDateID(startDate)}
                    {startDate !== endDate ? ` – ${formatDateID(endDate)}` : ''}
                  </span>
                )}
                {activeMonitoringFilterCount > 0 && (
                  <span className="inline-flex items-center rounded-md border border-orange-300 dark:border-orange-800 bg-orange-50 dark:bg-orange-950/50 px-2 py-0.5 text-[10px] sm:text-[11px] font-extrabold text-orange-700 dark:text-orange-300 whitespace-nowrap">
                    {activeMonitoringFilterCount} filter aktif
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {showMonitoringFilterBar && (
                  <span className="hidden md:inline text-[11px] text-slate-500 dark:text-slate-400">
                    Sesuaikan rentang tanggal, wilayah, peran, atau ekspor laporan
                  </span>
                )}
                {activeMonitoringFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      startFilterTransition(() => {
                        setFilterAreaId('');
                        setFilterSubAreaId('');
                        setFilterLeaderId('');
                        setFilterUserId('');
                        setFilterStatus('');
                        setFilterReportType('');
                        setFilterRole('');
                        setFilterTransactionType('all');
                        setSortBy('latest');
                      })
                    }
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100 whitespace-nowrap cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3 shrink-0" />
                    <span>Reset</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowMonitoringFilterBar((prev) => !prev)}
                  aria-expanded={showMonitoringFilterBar}
                  className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                    showMonitoringFilterBar
                      ? 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-orange-400 hover:text-orange-700 dark:hover:text-amber-300'
                      : 'border-orange-500 bg-orange-600 text-white hover:bg-orange-700 shadow-2xs'
                  }`}
                >
                  {showMonitoringFilterBar ? (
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
            </div>

            {!showMonitoringFilterBar &&
              (monitoring?.storageStatus?.status === 'critical' ||
                settingsData?.storageStatus?.status === 'critical') && (
                <div className="mt-2.5 storage-banner-critical rounded-xl border-2 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 font-extrabold">
                    <HardDrive className="h-4 w-4 text-yellow-300 shrink-0" />
                    <span>
                      Kapasitas Foto Kritis (
                      {(monitoring?.storageStatus || settingsData?.storageStatus)?.usagePct.toFixed(1)}
                      %)
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowMonitoringFilterBar(true)}
                    className="underline underline-offset-2 font-extrabold text-[11px] cursor-pointer"
                  >
                    Kelola / Hapus Foto
                  </button>
                </div>
              )}

            {showMonitoringFilterBar && (
              <>
            <div className="grid grid-cols-2 gap-2 sm:gap-2.5 lg:grid-cols-5">
              {/* Baris 1: Tanggal Mulai | Tanggal Akhir */}
              <div className="min-w-0">
                <label className="block text-[11px] sm:text-xs font-bold text-slate-700 truncate">
                  Tanggal Mulai
                </label>
                <input
                  type="date"
                  value={draftStartDate}
                  onChange={(e) => setDraftStartDate(e.target.value)}
                  className="mt-1 w-full min-h-[38px] sm:min-h-[42px] rounded-xl border border-slate-300 px-2 sm:px-3 text-xs sm:text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
                />
              </div>
              <div className="min-w-0">
                <label className="block text-[11px] sm:text-xs font-bold text-slate-700 truncate">
                  Tanggal Akhir
                </label>
                <input
                  type="date"
                  value={draftEndDate}
                  onChange={(e) => setDraftEndDate(e.target.value)}
                  className="mt-1 w-full min-h-[38px] sm:min-h-[42px] rounded-xl border border-slate-300 px-2 sm:px-3 text-xs sm:text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
                />
              </div>

              {/* Baris 2: Area / Wilayah | Sub Area / Cakupan */}
              <div className="min-w-0">
                <label className="block text-[11px] sm:text-xs font-bold text-slate-700 truncate">
                  Area / Wilayah
                </label>
                <select
                  value={filterAreaId}
                  onChange={(e) => {
                    const nextArea = e.target.value;
                    startFilterTransition(() => {
                      setFilterAreaId(nextArea);
                      if (
                        filterSubAreaId &&
                        nextArea &&
                        !effectiveSubAreas.some(
                          (sa) =>
                            String(sa.id) === String(filterSubAreaId) &&
                            String(sa.areaId) === String(nextArea)
                        )
                      ) {
                        setFilterSubAreaId('');
                      }
                    });
                  }}
                  className="mt-1 w-full min-h-[38px] sm:min-h-[42px] rounded-xl border border-slate-300 bg-white px-2 sm:px-3 text-xs sm:text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
                >
                  <option value="">Semua Area</option>
                  {effectiveAreas.map((a) => (
                    <option key={a.id} value={String(a.id)}>
                      {a.name}{!a.isActive ? ' (Nonaktif)' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="min-w-0">
                <label className="block text-[11px] sm:text-xs font-bold text-slate-700 truncate">
                  Sub Area / Cakupan
                </label>
                <select
                  value={filterSubAreaId}
                  disabled={effectiveSubAreas.length === 0}
                  onChange={(e) => startFilterTransition(() => setFilterSubAreaId(e.target.value))}
                  className="mt-1 w-full min-h-[38px] sm:min-h-[42px] rounded-xl border border-slate-300 bg-white px-2 sm:px-3 text-xs sm:text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none disabled:bg-slate-50 disabled:text-slate-400"
                >
                  <option value="">
                    {effectiveSubAreas.length === 0
                      ? 'Belum ada Sub Area'
                      : filterAreaId
                      ? 'Semua Sub Area (Area)'
                      : 'Semua Sub Area'}
                  </option>
                  {filterSubAreaCandidates.map((sa) => (
                    <option key={sa.id} value={String(sa.id)}>
                      {!filterAreaId && sa.areaName ? `${sa.areaName} › ` : ''}
                      {sa.name}
                      {!sa.isActive ? ' (Nonaktif)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              {/* Baris 3: Jenis Laporan | Jenis Transaksi (Sell In / Out) */}
              <div className="min-w-0">
                <label className="block text-[11px] sm:text-xs font-bold text-slate-700 truncate">
                  Jenis Laporan
                </label>
                <select
                  value={filterReportType}
                  onChange={(e) => startFilterTransition(() => setFilterReportType(e.target.value))}
                  className="mt-1 w-full min-h-[38px] sm:min-h-[42px] rounded-xl border border-slate-300 bg-white px-2 sm:px-3 text-xs sm:text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
                >
                  <option value="">Semua Jenis Laporan</option>
                  <option value="attendance">Absensi &amp; Kunjungan</option>
                  <option value="sales_rep">Sales Representatif (Semua)</option>
                  <option value="sales_po">Sales Rep — PO</option>
                  <option value="sales_offer">Sales Rep — Penawaran</option>
                  <option value="sales_noo">Sales Rep — NOO</option>
                  <option value="spg_stay">Laporan SPG/SPB</option>
                  <option value="spg_mobile">Laporan SMD / Lapangan</option>
                  <option value="event">Laporan Event</option>
                  <option value="collector">Laporan Kolektor</option>
                  <option value="absence">Tidak Masuk Kerja</option>
                </select>
              </div>
              <div className="min-w-0">
                <label className="block text-[11px] sm:text-xs font-bold text-slate-700 truncate">
                  Jenis Transaksi (Sell In / Out)
                </label>
                <select
                  value={filterTransactionType}
                  onChange={(e) =>
                    startFilterTransition(() =>
                      setFilterTransactionType(e.target.value as 'all' | 'sell_in' | 'sell_out')
                    )
                  }
                  className="mt-1 w-full min-h-[38px] sm:min-h-[42px] rounded-xl border border-slate-300 bg-white px-2 sm:px-3 text-xs sm:text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
                >
                  <option value="all">Semua (Sell In &amp; Out)</option>
                  <option value="sell_in">Hanya Sell In</option>
                  <option value="sell_out">Hanya Sell Out</option>
                </select>
              </div>

              {/* Baris 4: Nama Karyawan | Leader / Atasan */}
              <div className="min-w-0">
                <label className="block text-[11px] sm:text-xs font-bold text-slate-700 truncate">
                  Nama Karyawan
                </label>
                <select
                  value={filterUserId}
                  onChange={(e) => startFilterTransition(() => setFilterUserId(e.target.value))}
                  className="mt-1 w-full min-h-[38px] sm:min-h-[42px] rounded-xl border border-slate-300 bg-white px-2 sm:px-3 text-xs sm:text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
                >
                  <option value="">Semua Karyawan</option>
                  {fieldEmployeesList.map((u) => (
                    <option key={u.id} value={String(u.id)}>
                      {u.fullName} ({u.employeeCategory || getRoleDisplayLabel(u.role)}){u.areaName ? ` · ${u.areaName}` : ''}{u.subAreaName ? ` › ${u.subAreaName}` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="min-w-0">
                <label className="block text-[11px] sm:text-xs font-bold text-slate-700 truncate">
                  Leader / Atasan
                </label>
                <select
                  value={filterLeaderId}
                  onChange={(e) => startFilterTransition(() => setFilterLeaderId(e.target.value))}
                  className="mt-1 w-full min-h-[38px] sm:min-h-[42px] rounded-xl border border-slate-300 bg-white px-2 sm:px-3 text-xs sm:text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
                >
                  <option value="">Semua Tim</option>
                  {filterLeadersList.map((l) => (
                    <option key={l.id} value={String(l.id)}>
                      {l.fullName} ({getRoleDisplayLabel(l.role)}){l.areaName ? ` · Area ${l.areaName}` : ''}
                    </option>
                  ))}
                </select>
              </div>

              {/* Baris 5: Status Aktivitas | Urutkan (Per Karyawan) */}
              <div className="min-w-0">
                <label className="block text-[11px] sm:text-xs font-bold text-slate-700 truncate">
                  Status Aktivitas
                </label>
                <select
                  value={filterStatus}
                  onChange={(e) => startFilterTransition(() => setFilterStatus(e.target.value))}
                  className="mt-1 w-full min-h-[38px] sm:min-h-[42px] rounded-xl border border-slate-300 bg-white px-2 sm:px-3 text-xs sm:text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
                >
                  <option value="">Semua Status</option>
                  <option value="Check-In">Check-In</option>
                  <option value="Check-Out">Check-Out</option>
                  <option value="Selesai">Selesai</option>
                  <option value="Tertunda">Tertunda</option>
                  <option value="Butuh Tindak Lanjut">Butuh Tindak Lanjut</option>
                  <option value="PO">PO</option>
                  <option value="NOO">NOO</option>
                  <option value="Diajukan">Penawaran: Diajukan</option>
                  <option value="Negosiasi">Penawaran: Negosiasi</option>
                  <option value="Tertarik / Follow-Up">Penawaran: Follow-Up</option>
                  <option value="Deal">Penawaran: Deal</option>
                  <option value="Ditolak">Penawaran: Ditolak</option>
                  <option value="Bayar Lunas">Bayar Lunas</option>
                  <option value="Bayar Sebagian">Bayar Sebagian</option>
                  <option value="Janji Bayar">Janji Bayar</option>
                  <option value="Toko Tutup">Toko Tutup</option>
                  <option value="Gagal Tagih">Gagal Tagih</option>
                  <option value="Libur">Libur</option>
                  <option value="Sakit">Sakit</option>
                  <option value="Izin">Izin</option>
                  <option value="Cuti">Cuti</option>
                </select>
              </div>
              <div className="min-w-0">
                <label
                  htmlFor="monitoring-sort-select"
                  className="flex items-center gap-1 text-[11px] sm:text-xs font-bold text-slate-700 min-w-0"
                >
                  <ArrowUpDown className="h-3 w-3 sm:h-3.5 sm:w-3.5 text-orange-600 shrink-0" />
                  <span className="truncate">Urutkan (Per Karyawan)</span>
                </label>
                <select
                  id="monitoring-sort-select"
                  value={sortBy}
                  onChange={(e) =>
                    startFilterTransition(() => setSortBy(e.target.value as MonitoringSortBy))
                  }
                  className="mt-1 w-full min-h-[38px] sm:min-h-[42px] rounded-xl border border-orange-300 bg-orange-50/40 px-2 sm:px-3 text-xs sm:text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
                >
                  {MONITORING_SORT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Peran / Role Pembuat */}
              <div className="min-w-0">
                <label className="block text-[11px] sm:text-xs font-bold text-slate-700 truncate">
                  Peran / Role Pembuat
                </label>
                <select
                  value={filterRole}
                  onChange={(e) => startFilterTransition(() => setFilterRole(e.target.value))}
                  className="mt-1 w-full min-h-[38px] sm:min-h-[42px] rounded-xl border border-slate-300 bg-white px-2 sm:px-3 text-xs sm:text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
                >
                  <option value="">Semua Role</option>
                  <option value="Karyawan">Sales / Tim Lapangan</option>
                  <option value="Leader/SPV">SPV / Leader</option>
                  <option value="Leader SPG">Leader SPG</option>
                  <option value="Area Sales Manager">ASM (Area Sales Manager)</option>
                  <option value="Regional Sales Manager">RSM (Regional Sales Manager)</option>
                  <option value="Nasional Sales Manager">NSM (National Sales Manager)</option>
                </select>
              </div>
            </div>

            {/* Compact Action & Export Buttons */}
            {/* Compact Photo Storage Usage Indicator Bar */}
            {(() => {
              const st = monitoring?.storageStatus || settingsData?.storageStatus;
              if (!st) return null;
              const barPct = Math.min(100, Math.max(0, st.usagePct));
              const isCritical = st.status === 'critical';
              const isWarning = st.status === 'warning';
              return (
                <div
                  className={`mt-3 rounded-xl border px-3.5 py-2.5 ${
                    isCritical
                      ? 'storage-banner-critical border-2'
                      : isWarning
                      ? 'storage-banner-warning border-2'
                      : 'border-slate-200 bg-slate-50/90'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <HardDrive
                        className={`h-4 w-4 shrink-0 ${
                          isCritical
                            ? 'text-yellow-300'
                            : isWarning
                            ? 'text-amber-600'
                            : 'text-sky-600'
                        }`}
                      />
                      <span className="font-extrabold">
                        Kapasitas Penyimpanan Foto
                      </span>
                      <span
                        className={`rounded-md px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide ${
                          isCritical
                            ? 'bg-red-950/70 text-yellow-200 border border-red-400/60'
                            : isWarning
                            ? 'bg-amber-600 text-white'
                            : 'bg-emerald-600 text-white'
                        }`}
                      >
                        {isCritical
                          ? 'Kritis ≥90%'
                          : isWarning
                          ? 'Waspada ≥75%'
                          : 'Aman'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] font-bold tabular-nums">
                      <span>
                        {st.usedMb.toFixed(2)} MB / {st.quotaMb.toLocaleString('id-ID')} MB ({st.usagePct.toFixed(1)}%)
                      </span>
                      <span className="opacity-60">·</span>
                      <span>{st.totalPhotos.toLocaleString('id-ID')} foto tersimpan</span>
                      {st.source === 'db_estimate' && (
                        <span className="font-sans text-[10px] opacity-80">(estimasi)</span>
                      )}
                      {isSuperAdmin && (
                        <button
                          type="button"
                          onClick={() => setActiveTab('targets')}
                          className="ml-1 underline underline-offset-2 font-sans text-[11px] font-extrabold cursor-pointer"
                        >
                          Atur Kuota
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-700/80">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        isCritical
                          ? 'bg-yellow-300'
                          : isWarning
                          ? 'bg-amber-500'
                          : 'bg-emerald-500'
                      }`}
                      style={{ width: `${Math.max(barPct, st.totalPhotos > 0 ? 2 : 0)}%` }}
                    />
                  </div>
                </div>
              );
            })()}

            <div
              className={`mt-3 grid gap-1.5 sm:gap-2 border-t border-slate-200 pt-3 sm:flex sm:flex-wrap sm:items-center ${
                isSuperAdmin ? 'grid-cols-3' : 'grid-cols-2'
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  setWaInitialRecapMode('combined');
                  setWaInitialAreaId(filterAreaId);
                  setWaInitialSubAreaId(filterSubAreaId);
                  setWaInitialStoreDetailMode('detail');
                  setWaInitialStoreSearch('');
                  setShowWaReportModal(true);
                }}
                className="inline-flex min-h-[36px] sm:min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-2 sm:px-3 py-1.5 text-[11px] sm:text-xs font-extrabold text-white hover:bg-emerald-700 whitespace-nowrap transition"
              >
                <MessageSquare className="h-3.5 w-3.5 shrink-0" />
                <span>
                  <span className="sm:hidden">Laporan WA</span>
                  <span className="hidden sm:inline">Buat Laporan WA</span>
                </span>
              </button>

              <button
                type="button"
                disabled={exportingExcel}
                onClick={handleDownloadMonitoringExcel}
                className="inline-flex min-h-[36px] sm:min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-emerald-800 px-2 sm:px-3 py-1.5 text-[11px] sm:text-xs font-bold text-white hover:bg-emerald-900 disabled:opacity-60 whitespace-nowrap transition"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {exportingExcel ? (
                    'Excel...'
                  ) : (
                    <>
                      <span className="sm:hidden">Excel</span>
                      <span className="hidden sm:inline">Unduh Excel (.xlsx)</span>
                    </>
                  )}
                </span>
              </button>

              <button
                type="button"
                onClick={handleDownloadCsv}
                className="inline-flex min-h-[36px] sm:min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-2 sm:px-3 py-1.5 text-[11px] sm:text-xs font-bold text-white hover:bg-slate-800 whitespace-nowrap transition"
              >
                <Download className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                <span>
                  <span className="sm:hidden">CSV</span>
                  <span className="hidden sm:inline">Unduh CSV</span>
                </span>
              </button>

              <button
                type="button"
                disabled={zipping}
                onClick={handleDownloadZip}
                className="inline-flex min-h-[36px] sm:min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-orange-600 px-2 sm:px-3 py-1.5 text-[11px] sm:text-xs font-bold text-white hover:bg-orange-700 disabled:opacity-60 whitespace-nowrap transition"
              >
                <FolderArchive className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {zipping ? (
                    'ZIP...'
                  ) : (
                    <>
                      <span className="sm:hidden">Foto ZIP</span>
                      <span className="hidden sm:inline">Unduh Foto (ZIP)</span>
                    </>
                  )}
                </span>
              </button>

              {isSuperAdmin && (
                <div className="col-span-2 sm:col-span-1 flex items-center gap-1.5 sm:ml-auto">
                  <button
                    type="button"
                    disabled={totalFilteredMonitoringPhotos === 0}
                    onClick={() => setPurgeModalMode('photos_only')}
                    title={
                      totalFilteredMonitoringPhotos === 0
                        ? 'Tidak ada lampiran foto pada data terfilter'
                        : `Hapus ${totalFilteredMonitoringPhotos} lampiran foto saja (data laporan tetap aman)`
                    }
                    className="flex-1 sm:flex-none inline-flex min-h-[36px] sm:min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-amber-500 bg-amber-600 px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap transition"
                  >
                    <ImageOff className="h-3.5 w-3.5 shrink-0" />
                    <span>Hapus Foto ({totalFilteredMonitoringPhotos})</span>
                  </button>
                  <button
                    type="button"
                    disabled={totalFilteredMonitoringRecords === 0}
                    onClick={() => setPurgeModalMode('all')}
                    title="Hapus permanen seluruh data laporan terfilter beserta fotonya"
                    className="flex-1 sm:flex-none inline-flex min-h-[36px] sm:min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-red-600 px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-bold text-white hover:bg-red-700 disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap transition"
                  >
                    <Trash2 className="h-3.5 w-3.5 shrink-0" />
                    <span>Hapus Data</span>
                  </button>
                </div>
              )}
            </div>
              </>
            )}
          </section>

          {/* Monitoring Table (Bottom — Grouped per Person per Day, Collapsed by Default) */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3.5 sm:p-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
                <h2 className="text-sm sm:text-base font-extrabold text-[#0f2447] dark:text-white">
                  Monitoring Absensi &amp; Kunjungan Lapangan
                </h2>
                <span className="font-mono text-[11px] sm:text-xs font-bold text-slate-600 dark:text-slate-400 tabular-nums whitespace-nowrap">
                  · {groupedAttendanceDays.length} orang/hari · {totalLogicalAttendanceVisits} kunjungan
                </span>
              </div>
              {groupedAttendanceDays.length > 0 && (
                <button
                  type="button"
                  onClick={toggleAllAttendanceDays}
                  className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-[#0f2447] dark:text-amber-300 hover:border-orange-500 hover:text-orange-700 whitespace-nowrap shrink-0 transition cursor-pointer"
                >
                  {allAttendanceDaysExpanded ? (
                    <>
                      <ChevronUp className="h-3.5 w-3.5" />
                      <span>Tutup Semua</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="h-3.5 w-3.5 text-orange-600" />
                      <span>Buka Semua</span>
                    </>
                  )}
                </button>
              )}
            </div>

            {loadingMonitoring && !monitoring ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/40 px-4 py-8 text-center text-xs sm:text-sm text-slate-500">
                Memuat data monitoring...
              </div>
            ) : !groupedAttendanceDays.length ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/40 px-4 py-8 text-center text-xs sm:text-sm text-slate-500">
                Tidak ada catatan kehadiran atau kunjungan pada filter tanggal ini.
              </div>
            ) : (
              <div className="space-y-2.5">
                {(showAllAttendanceRows
                  ? groupedAttendanceDays
                  : groupedAttendanceDays.slice(0, 60)
                ).map((group) => {
                  const isOpen = expandedAttendanceDayKeys.has(group.groupKey);
                  return (
                    <div
                      key={group.groupKey}
                      className={`overflow-hidden rounded-xl border transition-colors ${
                        isOpen
                          ? 'border-[#0f2447]/60 dark:border-amber-400/70 bg-white dark:bg-[#111827] shadow-xs'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 hover:border-orange-300'
                      }`}
                    >
                      {/* Summary Row (Collapsed by Default) */}
                      <div
                        role="button"
                        tabIndex={0}
                        aria-expanded={isOpen}
                        onClick={() => toggleAttendanceDay(group.groupKey)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            toggleAttendanceDay(group.groupKey);
                          }
                        }}
                        className="flex flex-col gap-2.5 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:px-4 sm:py-3 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-orange-500"
                      >
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                          <span
                            className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                              isOpen
                                ? 'border-[#0f2447] bg-[#0f2447] text-amber-300'
                                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0f2447] dark:text-amber-300'
                            }`}
                          >
                            {isOpen ? (
                              <ChevronDown className="h-4 w-4" />
                            ) : (
                              <ChevronRight className="h-4 w-4" />
                            )}
                          </span>

                          {group.firstPhotoUrl && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenPhoto({
                                  url: group.firstPhotoUrl!,
                                  title: group.firstPhotoTitle,
                                  subtitle: group.firstPhotoSubtitle,
                                  notes: group.firstPhotoNotes,
                                  lat: group.firstPhotoLat,
                                  lng: group.firstPhotoLng,
                                });
                              }}
                              className="h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-slate-300 bg-slate-100 hover:border-orange-500 cursor-pointer"
                              title="Lihat foto pertama"
                            >
                              <img
                                src={group.firstPhotoUrl}
                                alt={group.userName}
                                loading="lazy"
                                className="h-full w-full object-cover"
                              />
                            </button>
                          )}

                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span
                                onClick={(e) => e.stopPropagation()}
                                className="font-extrabold text-xs sm:text-sm text-[#0f2447] dark:text-white"
                              >
                                <ClickableEmployeeName
                                  userId={group.userId}
                                  name={group.userName}
                                  startDate={startDate}
                                  endDate={endDate}
                                  sortOrder={sortBy === 'oldest' ? 'asc' : 'desc'}
                                  className="font-extrabold text-xs sm:text-sm"
                                />
                              </span>
                              <span
                                className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] sm:text-[11px] font-bold whitespace-nowrap ${group.statusColor}`}
                              >
                                {group.visitStatus}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                              <span>{group.employeeCategory || group.userRole}</span>
                              {group.leaderName && (
                                <>
                                  <span aria-hidden="true" className="text-slate-300">·</span>
                                  <span>SPV: {group.leaderName}</span>
                                </>
                              )}
                              {(group.areaName || group.subAreaName) && (
                                <>
                                  <span aria-hidden="true" className="text-slate-300">·</span>
                                  <span className="font-semibold text-blue-900 dark:text-amber-300">
                                    {group.areaName || ''}
                                    {group.subAreaName ? ` › ${group.subAreaName}` : ''}
                                  </span>
                                </>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-slate-700 dark:text-slate-300 tabular-nums">
                              <span className="font-bold text-[#0f2447] dark:text-white">
                                {formatDateID(group.dateKey)}
                              </span>
                              <span aria-hidden="true" className="text-slate-300">·</span>
                              <span className="font-sans font-bold text-orange-700 dark:text-amber-400">
                                {group.visitCount} kunjungan
                              </span>
                              {group.totalAttachments > 0 && (
                                <>
                                  <span aria-hidden="true" className="text-slate-300">·</span>
                                  <span className="font-sans font-semibold text-slate-600 dark:text-slate-400">
                                    {group.totalAttachments} lampiran
                                  </span>
                                </>
                              )}
                              <span aria-hidden="true" className="text-slate-300">·</span>
                              <span>
                                In:{' '}
                                <strong className="text-emerald-700 dark:text-emerald-400">
                                  {group.firstInTime ? formatTimeWIB(group.firstInTime) : '-'}
                                </strong>
                              </span>
                              <span aria-hidden="true" className="text-slate-300">–</span>
                              <span>
                                Out:{' '}
                                <strong className="text-blue-800 dark:text-blue-300">
                                  {group.lastOutTime ? formatTimeWIB(group.lastOutTime) : '-'}
                                </strong>
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center justify-end pl-9 sm:pl-0 shrink-0">
                          <span
                            className={`inline-flex min-h-[30px] items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold whitespace-nowrap transition ${
                              isOpen
                                ? 'border-[#0f2447] bg-[#0f2447] text-amber-300'
                                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0f2447] dark:text-slate-200 hover:border-orange-500'
                            }`}
                          >
                            <span>{isOpen ? 'Tutup Rincian' : 'Lihat Rincian'}</span>
                            {isOpen ? (
                              <ChevronUp className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5 text-orange-600" />
                            )}
                          </span>
                        </div>
                      </div>

                      {/* Expanded Visit Details for this Person + Date */}
                      {isOpen && (
                        <div className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-x-auto">
                          <table className="min-w-full divide-y divide-slate-100 dark:divide-slate-800 text-left text-xs">
                            <thead className="bg-[#0f2447] text-white">
                              <tr>
                                <th className="px-3.5 py-2 font-bold whitespace-nowrap">Waktu</th>
                                <th className="px-3.5 py-2 font-bold">Lokasi / Klien</th>
                                <th className="px-3.5 py-2 font-bold whitespace-nowrap">Status</th>
                                <th className="px-3.5 py-2 font-bold whitespace-nowrap">Foto &amp; Lampiran</th>
                                <th className="px-3.5 py-2 font-bold whitespace-nowrap">GPS &amp; Aksi</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-[#111827]">
                              {group.visits.map((r) => {
                                const displayLocation =
                                  String(r.clientName || '').trim() ||
                                  (r.recordType === 'check_out'
                                    ? 'Absen Pulang Lapangan'
                                    : 'Absen Masuk Lapangan');
                                return (
                                  <tr key={r.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-900/50">
                                    <td className="px-3.5 py-2.5 align-top font-mono text-[11px] tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                                      <div className="font-bold text-[#0f2447] dark:text-white">
                                        {formatTimeWIB(r.capturedAt)}
                                      </div>
                                      <div className="text-[10px] text-slate-500">
                                        {r.recordType === 'check_in'
                                          ? 'Check-In'
                                          : r.recordType === 'check_out'
                                          ? 'Check-Out'
                                          : 'Kunjungan'}
                                      </div>
                                    </td>

                                    <td className="px-3.5 py-2.5 align-top max-w-[240px]">
                                      <div className="font-bold text-slate-900 dark:text-white">
                                        <ClickableStoreName
                                          name={displayLocation}
                                          startDate={startDate}
                                          endDate={endDate}
                                          sortOrder={sortBy === 'oldest' ? 'asc' : 'desc'}
                                          className="font-bold text-left"
                                        />
                                      </div>
                                      {r.notes && (
                                        <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                                          {r.notes}
                                        </p>
                                      )}
                                    </td>

                                    <td className="px-3.5 py-2.5 align-top whitespace-nowrap">
                                      <span className="inline-flex items-center rounded-md border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 font-bold text-[11px] text-slate-800 dark:text-slate-200">
                                        {r.visitStatus}
                                      </span>
                                    </td>

                                    <td className="px-3.5 py-2.5 align-top">
                                      {!r.photoUrl && !r.adminAttachments?.length ? (
                                        <span className="text-xs text-slate-400">-</span>
                                      ) : (
                                        <div className="flex flex-wrap gap-1.5 max-w-[140px]">
                                          {r.photoUrl && (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                onOpenPhoto({
                                                  url: r.photoUrl,
                                                  title: `${r.userName} · ${displayLocation}`,
                                                  subtitle: `${r.visitStatus} · ${formatDateTimeWIB(r.capturedAt)}`,
                                                  notes: r.notes,
                                                  lat: r.lat,
                                                  lng: r.lng,
                                                })
                                              }
                                              className="group relative h-11 w-11 overflow-hidden rounded-lg border border-slate-300 bg-slate-100 hover:border-orange-600 cursor-pointer"
                                              title="Klik untuk memperbesar foto"
                                            >
                                              <img
                                                src={r.photoUrl}
                                                alt={displayLocation}
                                                loading="lazy"
                                                className="h-full w-full object-cover"
                                              />
                                            </button>
                                          )}
                                          {r.adminAttachments?.map((att: any) => (
                                            <button
                                              key={`att-${att.id}`}
                                              type="button"
                                              onClick={() =>
                                                onOpenPhoto({
                                                  url: att.photoUrl,
                                                  title: `Lampiran Admin · ${r.userName}`,
                                                  subtitle: formatDateTimeWIB(att.createdAt),
                                                  notes: att.note || `Diunggah oleh ${att.uploadedByName}`,
                                                })
                                              }
                                              className="h-11 w-11 overflow-hidden rounded-lg border-2 border-amber-500 cursor-pointer"
                                              title={att.note || 'Lampiran Admin'}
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
                                    </td>

                                    <td className="px-3.5 py-2.5 align-top whitespace-nowrap space-y-1.5">
                                      <div>
                                        <a
                                          href={`https://www.google.com/maps?q=${r.lat},${r.lng}`}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-slate-900 dark:text-slate-100 hover:border-orange-600 hover:text-orange-700"
                                        >
                                          <ExternalLink className="h-3.5 w-3.5 text-orange-600" />
                                          <span>Maps</span>
                                        </a>
                                      </div>
                                      {isSuperAdmin && (
                                        <div className="space-y-1">
                                          <div>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                openAttachmentModal(
                                                  'attendance',
                                                  r.id,
                                                  `${r.userName} · ${r.visitStatus} (${formatDateID(r.dateKey)})`
                                                )
                                              }
                                              className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-amber-400 bg-amber-50 px-2 py-1 text-[11px] font-extrabold text-slate-950 hover:bg-amber-100 cursor-pointer"
                                            >
                                              <Paperclip className="h-3 w-3 text-orange-600" />
                                              <span>+ Foto Form ({r.adminAttachments?.length ?? 0})</span>
                                            </button>
                                          </div>
                                          <div className="flex flex-wrap items-center gap-1">
                                            {(Boolean(r.photoUrl) || (r.adminAttachments?.length ?? 0) > 0) && (
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  setConfirmItemDelete({
                                                    mode: 'photo',
                                                    targetType: 'attendance',
                                                    targetId: r.id,
                                                    label: `${r.userName} · ${displayLocation}`,
                                                    photoCount:
                                                      (r.photoUrl ? 1 : 0) +
                                                      (r.adminAttachments?.length ?? 0),
                                                  })
                                                }
                                                className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-amber-400 bg-amber-50 px-2 py-1 text-[11px] font-bold text-amber-900 hover:bg-amber-100 cursor-pointer"
                                                title="Hapus foto saja (data absensi tetap tersimpan)"
                                              >
                                                <ImageOff className="h-3 w-3 shrink-0" />
                                                <span>Hapus Foto</span>
                                              </button>
                                            )}
                                            <button
                                              type="button"
                                              onClick={() =>
                                                setConfirmItemDelete({
                                                  mode: 'data',
                                                  targetType: 'attendance',
                                                  targetId: r.id,
                                                  label: `${r.userName} · ${displayLocation}`,
                                                  photoCount:
                                                    (r.photoUrl ? 1 : 0) +
                                                    (r.adminAttachments?.length ?? 0),
                                                })
                                              }
                                              className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-red-300 bg-red-50 px-2 py-1 text-[11px] font-bold text-red-700 hover:bg-red-100 cursor-pointer"
                                              title="Hapus seluruh data absensi/kunjungan ini"
                                            >
                                              <Trash2 className="h-3 w-3 shrink-0" />
                                              <span>Hapus Data</span>
                                            </button>
                                          </div>
                                        </div>
                                      )}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {groupedAttendanceDays.length > 60 && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-700">
                <span>
                  Menampilkan{' '}
                  <strong className="text-slate-950">
                    {showAllAttendanceRows ? groupedAttendanceDays.length : 60}
                  </strong>{' '}
                  dari <strong className="text-slate-950">{groupedAttendanceDays.length}</strong> kelompok orang/hari.
                </span>
                <button
                  type="button"
                  onClick={() => setShowAllAttendanceRows((v) => !v)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1 font-bold text-slate-900 hover:bg-slate-100"
                >
                  {showAllAttendanceRows
                    ? 'Ringkas ke 60 Kelompok Terbaru'
                    : `Tampilkan Semua (${groupedAttendanceDays.length})`}
                </button>
              </div>
            )}
          </section>
        </div>
      )}

      {/* ==================== TAB 1B: REKAP ABSENSI PER KARYAWAN ==================== */}
      {activeTab === 'attendance_recap' && (
        <AttendanceRecapPanel
          viewerRole={currentUser.role}
          areas={effectiveAreas}
          onFeedback={setFeedback}
        />
      )}

      {/* ==================== TAB 2: KARYAWAN & TIM ==================== */}
      {activeTab === 'users' && isSuperAdmin && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-extrabold text-slate-950">
                Manajemen Akun Karyawan &amp; Struktur Tim
              </h2>
              <p className="text-xs sm:text-sm text-slate-600">
                Nomor HP otomatis dikonversi menjadi identitas internal <code className="font-mono">@app.local</code> tanpa OTP SMS.
              </p>
            </div>
            <button
              type="button"
              onClick={openAddUserModal}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-orange-600 px-4 py-2 text-sm font-extrabold text-white shadow-sm hover:bg-orange-700 transition"
            >
              <UserPlus className="h-4 w-4" />
              <span>+ Tambah Karyawan</span>
            </button>
          </div>

          <div className="mt-5 overflow-x-auto rounded-xl border border-slate-200">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs sm:text-sm">
              <thead className="bg-slate-900 text-white">
                <tr>
                  <th className="px-4 py-3 font-bold">Nama Lengkap</th>
                  <th className="px-4 py-3 font-bold">Nomor HP &amp; Alias Auth</th>
                  <th className="px-4 py-3 font-bold">Peran &amp; Kategori</th>
                  <th className="px-4 py-3 font-bold">Wilayah / Area</th>
                  <th className="px-4 py-3 font-bold">Atasan &amp; Struktur Tim</th>
                  <th className="px-4 py-3 font-bold">Status Akun</th>
                  <th className="px-4 py-3 font-bold text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {users.map((u) => {
                  const uRank = getRoleRank(u.role);
                  const directSubCount = downlineCountByLeader.get(u.id) || 0;
                  return (
                  <tr key={u.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-bold text-slate-950">
                      <ClickableEmployeeName
                        userId={u.id}
                        name={u.fullName}
                        startDate={startDate}
                        endDate={endDate}
                        className="font-bold"
                      />
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-700">
                      <div className="font-bold text-slate-950">{u.phone}</div>
                      <div className="text-slate-500">{u.emailAlias}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-bold text-slate-800">{getRoleDisplayLabel(u.role)}</div>
                      {u.role !== 'Super Admin' && (
                        <div className="mt-0.5 text-[11px] font-semibold text-orange-700">
                          Kategori: {u.employeeCategory || getDefaultCategoryForRole(u.role)}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs space-y-1">
                      {(() => {
                        const areaList = (u.areaIds && u.areaIds.length > 0)
                          ? u.areaIds.map((id) => areas.find((a) => a.id === id)?.name || (id === u.areaId ? u.areaName : null)).filter(Boolean) as string[]
                          : (u.areaName ? [u.areaName] : []);

                        if (areaList.length > 0) {
                          return (
                            <div className="flex flex-wrap items-center gap-1">
                              {areaList.map((an, i) => (
                                <span key={i} className="inline-block rounded-md bg-blue-50 border border-blue-200 px-2 py-0.5 font-bold text-blue-900">
                                  {an}
                                </span>
                              ))}
                              {u.subAreaName && (
                                <span className="inline-block rounded-md bg-indigo-50 border border-indigo-200 px-2 py-0.5 font-bold text-indigo-900">
                                  {u.subAreaName}
                                </span>
                              )}
                            </div>
                          );
                        }

                        if (u.role === 'Super Admin') {
                          return <span className="text-slate-500 font-semibold">Semua Wilayah</span>;
                        }
                        return <span className="text-amber-700 italic font-medium">Belum Ditugaskan</span>;
                      })()}
                    </td>
                    <td className="px-4 py-3 text-xs space-y-0.5">
                      {uRank < 5 && (
                        <div>
                          {u.leaderName ? (
                            <span className="font-bold text-slate-900">
                              Atasan: {u.leaderName}
                            </span>
                          ) : (
                            <span className="font-semibold text-amber-700">
                              Atasan: Belum ditentukan
                            </span>
                          )}
                        </div>
                      )}
                      {uRank >= 2 && uRank < 6 && (
                        <div className="font-semibold text-blue-900">
                          {directSubCount} bawahan langsung
                        </div>
                      )}
                      {u.role === 'Super Admin' && <span className="text-slate-400">-</span>}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`font-bold text-xs ${
                          u.isActive ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {u.isActive ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => openEditUserModal(u)}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-900 hover:bg-slate-100"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        <span>Edit / Mutasi</span>
                      </button>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* ==================== TAB: MASTER AREA & SUB AREA ==================== */}
      {activeTab === 'areas' && isSuperAdmin && (
        <div className="space-y-6">
          <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xs space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-extrabold text-slate-950">
                  Master Area &amp; Wilayah Kerja Lapangan
                </h2>
                <p className="text-xs sm:text-sm text-slate-600">
                  Super Admin dapat menambah, mengedit, mengaktifkan/menonaktifkan, atau menghapus area wilayah kerja kapan saja (Jakarta, Bekasi, Bogor, Bandung, Cikarang, dll.). Karyawan, Leader/SPV, dan Manager dibatasi sesuai cakupan wilayah pengawasan masing-masing.
                </p>
              </div>
              <button
                type="button"
                onClick={openAddAreaModal}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-orange-600 px-4 py-2 text-sm font-extrabold text-white shadow-sm hover:bg-orange-700 transition"
              >
                <Plus className="h-4 w-4" />
                <span>+ Tambah Area Baru</span>
              </button>
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs sm:text-sm">
                <thead className="bg-slate-900 text-white">
                  <tr>
                    <th className="px-4 py-3 font-bold">Kode Area</th>
                    <th className="px-4 py-3 font-bold">Nama Area / Wilayah</th>
                    <th className="px-4 py-3 font-bold">Cakupan / Keterangan</th>
                    <th className="px-4 py-3 font-bold text-center">Sub Area</th>
                    <th className="px-4 py-3 font-bold text-center">Jumlah Karyawan</th>
                    <th className="px-4 py-3 font-bold text-center">Jumlah Customer</th>
                    <th className="px-4 py-3 font-bold text-center">Status</th>
                    <th className="px-4 py-3 font-bold text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {areas.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                        Belum ada data Master Area. Klik tombol "+ Tambah Area Baru" untuk membuat area.
                      </td>
                    </tr>
                  ) : (
                    areas.map((a) => {
                      const assignedUsers = users.filter((u) => u.areaId === a.id || (u.areaIds && u.areaIds.includes(a.id)));
                      const assignedCustomers = customers.filter((c) => c.areaId === a.id);
                      const childSubAreasCount = subAreas.filter((sa) => sa.areaId === a.id).length;
                      return (
                        <tr key={a.id} className="hover:bg-slate-50">
                          <td className="px-4 py-3 font-mono font-bold text-slate-950">
                            {a.code || '-'}
                          </td>
                          <td className="px-4 py-3">
                            <span className="font-extrabold text-slate-950 text-sm">{a.name}</span>
                          </td>
                          <td className="px-4 py-3 text-slate-600 text-xs max-w-[260px]">
                            {a.description || '-'}
                          </td>
                          <td className="px-4 py-3 font-mono font-bold text-center text-indigo-900">
                            <button
                              type="button"
                              onClick={() => setSubAreaFilterParentId(String(a.id))}
                              className="rounded-full bg-indigo-50 border border-indigo-200 px-2.5 py-0.5 text-xs hover:bg-indigo-100"
                              title="Filter tabel Sub Area ke area ini"
                            >
                              {a.subAreaCount ?? childSubAreasCount} sub area
                            </button>
                          </td>
                          <td className="px-4 py-3 font-mono font-bold text-center text-slate-900">
                            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs">
                              {assignedUsers.length} orang
                            </span>
                          </td>
                          <td className="px-4 py-3 font-mono font-bold text-center text-slate-900">
                            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs">
                              {assignedCustomers.length} toko
                            </span>
                          </td>
                          <td className="px-4 py-3 text-center whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => handleToggleAreaActive(a)}
                              className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                                a.isActive
                                  ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                                  : 'bg-red-100 text-red-800 hover:bg-red-200'
                              }`}
                              title="Klik untuk ubah status aktif/nonaktif"
                            >
                              {a.isActive ? '● Aktif' : '○ Nonaktif'}
                            </button>
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openEditAreaModal(a)}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-800 hover:bg-slate-100"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                                <span>Edit</span>
                              </button>
                              <button
                                type="button"
                                disabled={deletingAreaId === a.id}
                                onClick={() => handleDeleteArea(a)}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1 text-xs font-bold text-red-600 hover:bg-red-50 disabled:opacity-50"
                                title="Hapus area (hanya bila tidak ada sub area/karyawan/customer yang terkait)"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>Hapus</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Master Sub Area Section */}
          <section className="rounded-2xl border border-indigo-200 bg-white p-4 sm:p-6 shadow-xs space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-extrabold text-slate-950">
                  Master Sub Area &amp; Zona Cakupan
                </h2>
                <p className="text-xs sm:text-sm text-slate-600">
                  Kelola Sub Area yang terhubung ke Area induk untuk memetakan rayon/zona lebih rinci pada karyawan, customer/toko, transaksi, rekap monitoring, dan laporan WhatsApp.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={subAreaFilterParentId}
                  onChange={(e) => setSubAreaFilterParentId(e.target.value)}
                  className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs sm:text-sm font-bold text-slate-800"
                >
                  <option value="">Semua Area Induk ({subAreas.length} Sub Area)</option>
                  {areas.map((a) => (
                    <option key={a.id} value={String(a.id)}>
                      {a.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={areas.length === 0}
                  onClick={() => openAddSubAreaModal()}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs sm:text-sm font-extrabold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50 transition"
                >
                  <Plus className="h-4 w-4" />
                  <span>+ Tambah Sub Area Baru</span>
                </button>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs sm:text-sm">
                <thead className="bg-slate-900 text-white">
                  <tr>
                    <th className="px-4 py-3 font-bold">Kode Sub Area</th>
                    <th className="px-4 py-3 font-bold">Nama Sub Area</th>
                    <th className="px-4 py-3 font-bold">Area Induk</th>
                    <th className="px-4 py-3 font-bold">Cakupan / Keterangan</th>
                    <th className="px-4 py-3 font-bold text-center">Karyawan</th>
                    <th className="px-4 py-3 font-bold text-center">Customer</th>
                    <th className="px-4 py-3 font-bold text-center">Status</th>
                    <th className="px-4 py-3 font-bold text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {filteredSubAreasForTab.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                        {subAreaFilterParentId
                          ? 'Belum ada Sub Area pada Area induk terpilih.'
                          : 'Belum ada data Sub Area. Klik "+ Tambah Sub Area Baru" untuk menambahkan sub area.'}
                      </td>
                    </tr>
                  ) : (
                    filteredSubAreasForTab.map((sa) => {
                      const assignedUserCount =
                        sa.userCount ?? users.filter((u) => u.subAreaId === sa.id).length;
                      const assignedCustomerCount =
                        sa.customerCount ?? customers.filter((c) => c.subAreaId === sa.id).length;
                      return (
                        <tr key={sa.id} className="hover:bg-slate-50">
                          <td className="px-4 py-3 font-mono font-bold text-slate-950">
                            {sa.code || '-'}
                          </td>
                          <td className="px-4 py-3 font-extrabold text-slate-950 text-sm">
                            {sa.name}
                          </td>
                          <td className="px-4 py-3">
                            <span className="inline-block rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-xs font-bold text-blue-900">
                              {sa.areaName || areas.find((a) => a.id === sa.areaId)?.name || '-'}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-slate-600 text-xs max-w-[260px]">
                            {sa.description || '-'}
                          </td>
                          <td className="px-4 py-3 font-mono font-bold text-center text-slate-900">
                            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs">
                              {assignedUserCount} orang
                            </span>
                          </td>
                          <td className="px-4 py-3 font-mono font-bold text-center text-slate-900">
                            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs">
                              {assignedCustomerCount} toko
                            </span>
                          </td>
                          <td className="px-4 py-3 text-center whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => handleToggleSubAreaActive(sa)}
                              className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                                sa.isActive
                                  ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                                  : 'bg-red-100 text-red-800 hover:bg-red-200'
                              }`}
                              title="Klik untuk ubah status aktif/nonaktif"
                            >
                              {sa.isActive ? '● Aktif' : '○ Nonaktif'}
                            </button>
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openEditSubAreaModal(sa)}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-800 hover:bg-slate-100"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                                <span>Edit</span>
                              </button>
                              <button
                                type="button"
                                disabled={deletingSubAreaId === sa.id}
                                onClick={() => setConfirmDeleteSubArea(sa)}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1 text-xs font-bold text-red-600 hover:bg-red-50 disabled:opacity-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>Hapus</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* ==================== TAB 3: MASTER PRODUK & EXCEL ==================== */}
      {activeTab === 'products' && isSuperAdmin && (
        <div className="space-y-5">
          <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-extrabold text-slate-950">
                  Master Data Produk &amp; Impor Excel
                </h2>
                <p className="text-xs sm:text-sm text-slate-600">
                  Kelola katalog produk CV. Pangan Berkah Sentosa. Mendukung file <code className="font-mono">.xlsx</code>, <code className="font-mono">.xls</code>, dan <code className="font-mono">.csv</code>.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleDownloadTemplateExcel}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs sm:text-sm font-bold text-slate-900 hover:bg-slate-100"
                >
                  <FileSpreadsheet className="h-4 w-4 text-emerald-700" />
                  <span>Unduh Template Excel</span>
                </button>

                <input
                  ref={excelInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={handleExcelFileChange}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => excelInputRef.current?.click()}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs sm:text-sm font-bold text-white hover:bg-slate-800"
                >
                  <Upload className="h-4 w-4 text-amber-400" />
                  <span>Upload Data Barang (Excel)</span>
                </button>

                <button
                  type="button"
                  onClick={openAddProductModal}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-orange-600 px-3.5 py-2 text-xs sm:text-sm font-bold text-white hover:bg-orange-700"
                >
                  <Plus className="h-4 w-4" />
                  <span>Tambah Produk</span>
                </button>

                <button
                  type="button"
                  disabled={selectedProductIds.length === 0}
                  onClick={() => setShowDeleteProductsModal(true)}
                  className={`inline-flex min-h-[42px] items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs sm:text-sm font-extrabold transition ${
                    selectedProductIds.length > 0
                      ? 'bg-red-600 text-white hover:bg-red-700 shadow-xs'
                      : 'cursor-not-allowed border border-slate-200 bg-slate-100 text-slate-400'
                  }`}
                >
                  <Trash2 className="h-4 w-4" />
                  <span>Hapus Terpilih ({selectedProductIds.length})</span>
                </button>
              </div>
            </div>

            {/* Post-Import Summary Panel */}
            {importSummary && (
              <div className="mt-5 rounded-2xl border border-emerald-300 bg-emerald-50/70 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" />
                    <div>
                      <h3 className="text-sm font-extrabold text-slate-950">
                        Ringkasan Hasil Impor ({importSummary.fileName})
                      </h3>
                      <p className="text-xs text-slate-700">
                        Total {importSummary.totalRows} baris diproses dari file Excel/CSV.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setImportSummary(null)}
                    aria-label="Tutup ringkasan impor"
                    className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 hover:bg-emerald-100"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <div className="rounded-xl border border-emerald-200 bg-white px-3 py-2.5">
                    <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                      Ditambahkan
                    </div>
                    <div className="mt-0.5 font-mono text-xl font-black text-emerald-700">
                      {importSummary.inserted}
                    </div>
                  </div>
                  <div className="rounded-xl border border-blue-200 bg-white px-3 py-2.5">
                    <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                      Diperbarui
                    </div>
                    <div className="mt-0.5 font-mono text-xl font-black text-blue-700">
                      {importSummary.updated}
                    </div>
                  </div>
                  <div className="rounded-xl border border-amber-200 bg-white px-3 py-2.5">
                    <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                      Dilewati
                    </div>
                    <div className="mt-0.5 font-mono text-xl font-black text-amber-700">
                      {importSummary.skipped}
                    </div>
                  </div>
                  <div className="rounded-xl border border-red-200 bg-white px-3 py-2.5">
                    <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                      Gagal / Tidak Valid
                    </div>
                    <div className="mt-0.5 font-mono text-xl font-black text-red-700">
                      {importSummary.failed}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Excel Import Preview Panel */}
            {importPreview && (
              <div className="mt-5 rounded-2xl border-2 border-amber-400 bg-amber-50/40 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-extrabold text-slate-950">
                      Preview Impor Produk ({importPreview.length} baris dibaca{importFileName ? ` — ${importFileName}` : ''})
                    </h3>
                    <p className="text-xs text-slate-700">
                      Baru:{' '}
                      <strong className="text-emerald-700">
                        {importPreview.filter((r) => !r.error && !r.isDuplicateInFile && !r.existsInDb).length}
                      </strong>{' '}
                      | SKU Sudah Ada:{' '}
                      <strong className="text-amber-700">
                        {importPreview.filter((r) => !r.error && !r.isDuplicateInFile && r.existsInDb).length}
                      </strong>{' '}
                      ({importMode === 'update' ? 'akan diperbarui' : 'akan dilewati'}) | Gagal/Duplikat:{' '}
                      <strong className="text-red-700">
                        {importPreview.filter((r) => Boolean(r.error) || Boolean(r.isDuplicateInFile)).length}
                      </strong>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={importMode}
                      onChange={(e) => setImportMode(e.target.value as 'skip' | 'update')}
                      className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900"
                    >
                      <option value="update">Jika SKU sudah ada: Perbarui Data</option>
                      <option value="skip">Jika SKU sudah ada: Lewati</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => setImportPreview(null)}
                      className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-100"
                    >
                      Batal
                    </button>
                    <button
                      type="button"
                      disabled={importingProducts}
                      onClick={handleConfirmImport}
                      className="min-h-[38px] rounded-lg bg-orange-600 px-4 text-xs font-extrabold text-white hover:bg-orange-700 disabled:opacity-60"
                    >
                      {importingProducts ? 'Menyimpan...' : 'Simpan Produk Valid'}
                    </button>
                  </div>
                </div>

                <div className="mt-3 max-h-72 overflow-auto rounded-xl border border-slate-200 bg-white">
                  <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                    <thead className="bg-slate-100 text-slate-900">
                      <tr>
                        <th className="px-3 py-2 font-bold">Baris</th>
                        <th className="px-3 py-2 font-bold">SKU</th>
                        <th className="px-3 py-2 font-bold">Nama Produk</th>
                        <th className="px-3 py-2 font-bold">Kategori</th>
                        <th className="px-3 py-2 font-bold">Gramasi</th>
                        <th className="px-3 py-2 font-bold">Satuan</th>
                        <th className="px-3 py-2 font-bold">Isi / Ctn</th>
                        <th className="px-3 py-2 font-bold text-right">Harga Satuan</th>
                        <th className="px-3 py-2 font-bold">Validasi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {importPreview.map((r) => (
                        <tr
                          key={r.rowNum}
                          className={r.error || r.isDuplicateInFile ? 'bg-red-50' : ''}
                        >
                          <td className="px-3 py-2 font-mono">{r.rowNum}</td>
                          <td className="px-3 py-2 font-mono font-bold">{r.sku || '-'}</td>
                          <td className="px-3 py-2 font-semibold">{r.name || '-'}</td>
                          <td className="px-3 py-2">{r.category}</td>
                          <td className="px-3 py-2 font-mono text-xs">
                            {r.gramasiGrams ? (
                              <span className="font-bold text-emerald-800">{r.gramasiGrams} gr</span>
                            ) : (
                              <span className="text-slate-400">-</span>
                            )}
                          </td>
                          <td className="px-3 py-2">{r.unit}</td>
                          <td className="px-3 py-2 font-mono text-xs">
                            {r.packsPerCarton != null ? (
                              <span className="font-bold text-amber-900">
                                {r.packsPerCarton} pack/ctn
                              </span>
                            ) : r.packsPerCarton === undefined ? (
                              <span className="text-slate-400">(Kolom tidak ada)</span>
                            ) : (
                              <span className="text-slate-400">-</span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {formatRupiah(r.unitPrice)}
                          </td>
                          <td className="px-3 py-2 font-bold">
                            {r.error ? (
                              <span className="text-red-700">{r.error}</span>
                            ) : r.isDuplicateInFile ? (
                              <span className="text-red-700">Duplikat SKU dalam file</span>
                            ) : r.existsInDb ? (
                              <span className="text-amber-700">
                                SKU sudah ada ({importMode === 'update' ? 'akan diperbarui' : 'akan dilewati'})
                              </span>
                            ) : (
                              <span className="text-emerald-700">Siap Impor</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Product Search & Filter Bar */}
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3">
              <div className="flex flex-1 flex-wrap items-center gap-2.5">
                <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={productSearch}
                    onChange={(e) => setProductSearch(e.target.value)}
                    placeholder="Cari SKU, nama produk, satuan..."
                    className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-xs sm:text-sm font-medium text-slate-900"
                  />
                </div>

                <select
                  value={productFilterCategory}
                  onChange={(e) => setProductFilterCategory(e.target.value)}
                  className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs sm:text-sm font-bold text-slate-800"
                >
                  <option value="">Semua Kategori</option>
                  {productCategories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>

                <select
                  value={productFilterStatus}
                  onChange={(e) => setProductFilterStatus(e.target.value as 'all' | 'active' | 'inactive')}
                  className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs sm:text-sm font-bold text-slate-800"
                >
                  <option value="all">Semua Status</option>
                  <option value="active">Aktif</option>
                  <option value="inactive">Nonaktif</option>
                </select>

                {(productSearch || productFilterCategory || productFilterStatus !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setProductSearch('');
                      setProductFilterCategory('');
                      setProductFilterStatus('all');
                    }}
                    className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-100"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Reset</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-3 text-xs font-bold text-slate-600">
                <span>
                  Menampilkan <strong className="text-slate-950">{filteredProducts.length}</strong> dari{' '}
                  <strong className="text-slate-950">{products.length}</strong> produk
                </span>
                {selectedProductIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedProductIds([])}
                    className="text-orange-700 underline hover:text-orange-800"
                  >
                    Bersihkan pilihan ({selectedProductIds.length})
                  </button>
                )}
              </div>
            </div>

            {/* Products Table */}
            <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200">
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs sm:text-sm">
                <thead className="bg-slate-900 text-white">
                  <tr>
                    <th className="w-px whitespace-nowrap px-2.5 py-2.5 text-center">
                      <input
                        ref={selectAllProductsRef}
                        type="checkbox"
                        checked={allFilteredProductsSelected}
                        disabled={filteredProducts.length === 0}
                        onChange={handleToggleSelectAllFilteredProducts}
                        aria-label="Pilih Semua produk sesuai filter"
                        title="Pilih Semua sesuai filter saat ini"
                        className="h-4 w-4 cursor-pointer rounded border-slate-300 accent-orange-500 disabled:cursor-not-allowed disabled:opacity-40"
                      />
                    </th>
                    <th className="w-px whitespace-nowrap px-2.5 py-2.5 font-bold">Kode / SKU</th>
                    <th className="min-w-[260px] sm:min-w-[300px] px-3 py-2.5 text-left font-bold">Nama Produk</th>
                    <th className="w-px whitespace-nowrap px-2.5 py-2.5 font-bold">Kategori</th>
                    <th className="w-px whitespace-nowrap px-2 py-2.5 font-bold">Gramasi</th>
                    <th className="w-px whitespace-nowrap px-2 py-2.5 font-bold">Satuan</th>
                    <th className="w-px whitespace-nowrap px-2 py-2.5 font-bold">Isi / Ctn</th>
                    <th className="w-px whitespace-nowrap px-2.5 py-2.5 font-bold text-right">Harga Satuan</th>
                    <th className="w-px whitespace-nowrap px-2 py-2.5 font-bold">Status</th>
                    <th className="w-px whitespace-nowrap px-2.5 py-2.5 font-bold text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {filteredProducts.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="px-4 py-8 text-center text-slate-500">
                        {products.length === 0
                          ? 'Belum ada produk di master data. Klik Upload Data Barang (Excel) atau Tambah Produk.'
                          : 'Tidak ada produk yang cocok dengan filter pencarian saat ini.'}
                      </td>
                    </tr>
                  ) : (
                    filteredProducts.map((p) => {
                      const isChecked = selectedProductSet.has(p.id);
                      const gramasiVal = resolveProductGramasiGrams(p);
                      return (
                        <tr
                          key={p.id}
                          className={isChecked ? 'bg-orange-50/70 hover:bg-orange-50' : 'hover:bg-slate-50'}
                        >
                          <td className="w-px whitespace-nowrap px-2.5 py-2.5 text-center">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleSelectProduct(p.id)}
                              aria-label={`Pilih produk ${p.sku} ${p.name}`}
                              className="h-4 w-4 cursor-pointer rounded border-slate-300 accent-orange-600"
                            />
                          </td>
                          <td className="w-px whitespace-nowrap px-2.5 py-2.5 font-mono font-bold text-slate-950">{p.sku}</td>
                          <td className="min-w-[260px] sm:min-w-[300px] px-3 py-2.5 text-left font-bold leading-snug text-slate-900">{p.name}</td>
                          <td className="w-px whitespace-nowrap px-2.5 py-2.5 text-slate-700">{p.category}</td>
                          <td className="w-px whitespace-nowrap px-2 py-2.5">
                            {gramasiVal ? (
                              <span className="inline-block whitespace-nowrap rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-xs font-bold text-emerald-900 tabular-nums">
                                {gramasiVal} gr
                              </span>
                            ) : (
                              <span className="text-xs text-slate-400">-</span>
                            )}
                          </td>
                          <td className="w-px whitespace-nowrap px-2 py-2.5 text-slate-700">{p.unit}</td>
                          <td className="w-px whitespace-nowrap px-2 py-2.5">
                            {p.packsPerCarton != null ? (
                              <span className="inline-block whitespace-nowrap rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 font-mono text-xs font-bold text-amber-900 tabular-nums">
                                Isi: {p.packsPerCarton} pack/ctn
                              </span>
                            ) : (
                              <span className="text-xs text-slate-400">-</span>
                            )}
                          </td>
                          <td className="w-px whitespace-nowrap px-2.5 py-2.5 text-right font-mono font-bold text-slate-950 tabular-nums">
                            {formatRupiah(p.unitPrice)}
                          </td>
                          <td className="w-px whitespace-nowrap px-2 py-2.5">
                            <span
                              className={`font-bold text-xs whitespace-nowrap ${
                                p.isActive ? 'text-emerald-700' : 'text-red-700'
                              }`}
                            >
                              {p.isActive ? 'Aktif' : 'Nonaktif'}
                            </span>
                          </td>
                          <td className="w-px whitespace-nowrap px-2.5 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => openEditProductModal(p)}
                              className="inline-flex min-h-[34px] items-center gap-1 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-900 hover:bg-slate-100"
                            >
                              <Edit3 className="h-3.5 w-3.5 shrink-0" />
                              <span>Edit</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* ==================== TAB 3B: MASTER CUSTOMER & TAGIHAN INVOICE ==================== */}
      {activeTab === 'customers' && (
        <div className="space-y-6">
          {/* Customer Master Section */}
          <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-extrabold text-slate-950">
                  Master Customer / Toko (Kolektor &amp; Sales Rep)
                </h2>
                <p className="text-xs sm:text-sm text-slate-600">
                  Daftar customer resmi yang muncul di kunjungan penagihan Kolektor dan wajib dipilih saat pembuatan PO Sales Representatif.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const filename = downloadCustomerImportTemplate({
                      areas: effectiveAreas,
                      subAreas: effectiveSubAreas,
                    });
                    setFeedback({
                      type: 'ok',
                      text: `Template Excel "${filename}" berhasil diunduh.`,
                    });
                  }}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs sm:text-sm font-bold text-emerald-900 hover:bg-emerald-100 transition whitespace-nowrap shrink-0"
                >
                  <Download className="h-4 w-4 shrink-0" />
                  <span>Download Template Excel</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCustomerImportModalOpen(true)}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs sm:text-sm font-bold text-slate-900 hover:bg-slate-100 transition whitespace-nowrap shrink-0"
                >
                  <Upload className="h-4 w-4 text-orange-600 shrink-0" />
                  <span>Upload Excel</span>
                </button>
                <button
                  type="button"
                  onClick={openAddCustomerModal}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2 text-xs sm:text-sm font-extrabold text-white hover:bg-orange-700 transition whitespace-nowrap shrink-0"
                >
                  <Plus className="h-4 w-4 shrink-0" />
                  <span>+ Tambah Customer</span>
                </button>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={customerTableSearch}
                  onChange={(e) => setCustomerTableSearch(e.target.value)}
                  placeholder="Cari kode, nama customer, HP, alamat, atau tipe outlet..."
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-xs sm:text-sm text-slate-950 focus:border-orange-600 focus:outline-none"
                />
              </div>
              {effectiveAreas.length > 0 && (
                <select
                  value={customerTableAreaFilter}
                  onChange={(e) => setCustomerTableAreaFilter(e.target.value)}
                  className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs sm:text-sm font-semibold text-slate-900 focus:border-orange-600 focus:outline-none"
                >
                  <option value="">Semua Area ({filteredMasterCustomers.length})</option>
                  {effectiveAreas.map((a) => (
                    <option key={a.id} value={String(a.id)}>
                      {a.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {duplicateVisibleCount > 0 && (
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <span>
                  Terdeteksi <strong>{duplicateVisibleCount}</strong> data customer aktif yang berpotensi duplikat (nama &amp; area sama atau nomor HP sama). Periksa badge{' '}
                  <strong>Kemungkinan Duplikat</strong> di bawah
                  {isSuperAdmin ? ' — gunakan tombol Hapus untuk membersihkan data ganda tanpa transaksi atau Nonaktifkan jika sudah memiliki riwayat.' : '.'}
                </span>
              </div>
            )}

            <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200">
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs sm:text-sm">
                <thead className="bg-slate-900 text-white">
                  <tr>
                    <th className="px-4 py-3 font-bold">Kode</th>
                    <th className="px-4 py-3 font-bold">Nama Customer / Toko</th>
                    <th className="px-4 py-3 font-bold">No. HP &amp; Alamat</th>
                    <th className="px-4 py-3 font-bold text-right">Faktur Belum Lunas</th>
                    <th className="px-4 py-3 font-bold">Status</th>
                    <th className="px-4 py-3 font-bold text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {filteredMasterCustomers.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-7 text-center text-slate-500">
                        {customers.length === 0
                          ? 'Belum ada data customer. Klik "+ Tambah Customer" atau "Upload Excel" untuk menambahkan data.'
                          : 'Tidak ada customer yang cocok dengan filter pencarian.'}
                      </td>
                    </tr>
                  ) : (
                    filteredMasterCustomers.map((c) => {
                      const dupInfo = duplicateCustomerInfoMap.get(c.id);
                      return (
                        <tr key={c.id} className={dupInfo ? 'bg-amber-50/40 hover:bg-amber-50/80' : 'hover:bg-slate-50'}>
                          <td className="px-4 py-3 font-mono font-bold text-slate-950">{c.code}</td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap items-center gap-1.5 font-bold text-slate-900">
                              <ClickableStoreName
                                name={c.name}
                                customerId={c.id}
                                allTime
                                className="font-bold text-left"
                              />
                              {dupInfo && (
                                <span
                                  title={`Terindikasi duplikat (${dupInfo.reasons.join(', ')}) dengan kode: ${dupInfo.otherCodes.join(', ')}`}
                                  className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900 whitespace-nowrap"
                                >
                                  <AlertTriangle className="h-3 w-3 shrink-0" />
                                  Kemungkinan Duplikat
                                </span>
                              )}
                            </div>
                            {(c.areaName || c.subAreaName || c.outletType) && (
                              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-600">
                                {c.areaName && <span className="font-semibold text-blue-900">{c.areaName}</span>}
                                {c.subAreaName && (
                                  <>
                                    <span aria-hidden="true" className="text-slate-300">·</span>
                                    <span className="font-semibold text-indigo-900">{c.subAreaName}</span>
                                  </>
                                )}
                                {c.outletType && (
                                  <>
                                    <span aria-hidden="true" className="text-slate-300">·</span>
                                    <span>{c.outletType}</span>
                                  </>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-600">
                            <div className="font-mono">{c.phone || '-'}</div>
                            <div>{c.address || '-'}</div>
                            {(c.terminDays !== null && c.terminDays !== undefined) ||
                            (c.creditLimit !== null && c.creditLimit !== undefined) ? (
                              <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                                {c.terminDays !== null && c.terminDays !== undefined
                                  ? `TOP ${c.terminDays} hari`
                                  : ''}
                                {c.terminDays !== null &&
                                c.terminDays !== undefined &&
                                c.creditLimit !== null &&
                                c.creditLimit !== undefined
                                  ? ' · '
                                  : ''}
                                {c.creditLimit !== null && c.creditLimit !== undefined
                                  ? `Limit ${formatRupiah(c.creditLimit)}`
                                  : ''}
                              </div>
                            ) : null}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                            <div className="font-bold text-slate-900">{c.unpaidCount || 0} faktur</div>
                            <div className="text-orange-700 font-bold">
                              {formatRupiah(c.totalRemaining || 0)}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`text-xs font-bold ${
                                c.isActive ? 'text-emerald-700' : 'text-red-700'
                              }`}
                            >
                              {c.isActive ? 'Aktif' : 'Nonaktif'}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => openEditCustomerModal(c)}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs font-bold text-slate-900 hover:bg-slate-100"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                                <span>Edit</span>
                              </button>
                              {isSuperAdmin && (
                                <button
                                  type="button"
                                  onClick={() => openDeleteCustomerModal(c)}
                                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-bold text-red-700 hover:bg-red-100"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  <span>Hapus</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Invoices Section */}
          <section className="rounded-2xl border border-amber-400 bg-white p-4 sm:p-6 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-extrabold text-slate-950">
                  Daftar Invoice / Tagihan Customer
                </h2>
                <p className="text-xs sm:text-sm text-slate-600">
                  Sisa tagihan otomatis berkurang dan status diperbarui setiap kali Kolektor mencatat pembayaran.
                </p>
              </div>
              <button
                type="button"
                disabled={customers.length === 0}
                onClick={openAddInvoiceModal}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs sm:text-sm font-extrabold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <Plus className="h-4 w-4 text-amber-400" />
                <span>+ Tambah Invoice</span>
              </button>
            </div>

            <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200">
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs sm:text-sm">
                <thead className="bg-slate-900 text-white">
                  <tr>
                    <th className="px-4 py-3 font-bold">No. Invoice</th>
                    <th className="px-4 py-3 font-bold">Customer</th>
                    <th className="px-4 py-3 font-bold text-right">Total Faktur</th>
                    <th className="px-4 py-3 font-bold text-right">Sudah Dibayar</th>
                    <th className="px-4 py-3 font-bold text-right">Sisa Tagihan</th>
                    <th className="px-4 py-3 font-bold">Jatuh Tempo &amp; Status</th>
                    <th className="px-4 py-3 font-bold text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {invoices.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-7 text-center text-slate-500">
                        Belum ada tagihan invoice. Tambahkan customer lalu klik "+ Tambah Invoice".
                      </td>
                    </tr>
                  ) : (
                    invoices.map((inv) => (
                      <tr key={inv.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-mono font-bold text-slate-950">
                          {inv.invoiceNumber}
                        </td>
                        <td className="px-4 py-3 font-semibold text-slate-900">
                          <ClickableStoreName
                            name={inv.customerName}
                            customerId={inv.customerId}
                            allTime
                            className="font-semibold text-left"
                          />
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700">
                          {formatRupiah(inv.totalAmount)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-700 font-bold">
                          {formatRupiah(inv.paidAmount)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-orange-700 font-extrabold">
                          {formatRupiah(inv.remainingAmount)}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <div className="font-mono text-slate-600">
                            {inv.dueDate ? formatDateID(inv.dueDate) : 'Tanpa JT'}
                          </div>
                          <span
                            className={`font-extrabold ${
                              inv.status === 'Lunas'
                                ? 'text-emerald-700'
                                : inv.status === 'Sebagian'
                                ? 'text-blue-900'
                                : 'text-red-700'
                            }`}
                          >
                            {inv.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => openEditInvoiceModal(inv)}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs font-bold text-slate-900 hover:bg-slate-100"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            <span>Edit</span>
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* ==================== TAB: WARUNG / LAPAK / PEMBAKAR (ASM KE ATAS) ==================== */}
      {activeTab === 'spreading_customers' && currentUserRank >= 3 && (
        <SpreadingCustomersPanel
          currentUser={currentUser}
          areas={effectiveAreas}
          onOpenPhoto={onOpenPhoto}
          onFeedback={setFeedback}
        />
      )}

      {/* ==================== TAB: OUTLET NOO (VISIBILITAS HIRARKI KETAT) ==================== */}
      {activeTab === 'noo_outlets' && (
        <NooOutletsPanel
          currentUser={currentUser}
          areas={effectiveAreas}
          onOpenPhoto={onOpenPhoto}
          onFeedback={setFeedback}
        />
      )}

      {/* ==================== TAB 4: TARGET PENJUALAN & PENGATURAN ==================== */}
      {activeTab === 'targets' && (
        <div className="space-y-6">
          <TargetEvaluationPanel
            viewerRole={currentUser.role}
            viewerAreaName={currentUser.areaName}
            areas={effectiveAreas}
            refreshKey={targetEvalRefreshKey}
            onFeedback={setFeedback}
          />

          {canManageSubordinateTargets && (
            <div className="space-y-4">
              {/* High-Contrast Icon Tile Grid for Target Settings (Collapsed by Default) */}
              <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3.5 sm:p-4 shadow-xs">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#0f2447] text-amber-300 shrink-0">
                      <LayoutGrid className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <h2 className="text-xs sm:text-sm font-extrabold text-[#0f2447] dark:text-white truncate">
                        Pengaturan Target &amp; Aturan
                      </h2>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {activeTargetSettingPanel === 'global'
                          ? 'Menampilkan: Target Global & Aturan Harga'
                          : activeTargetSettingPanel === 'employee'
                          ? isSuperAdmin
                            ? 'Menampilkan: Target Spesifik Per Karyawan'
                            : 'Menampilkan: Target Bawahan & Tim Area'
                          : 'Pilih salah satu menu untuk membuka form pengaturan'}
                      </p>
                    </div>
                  </div>
                  {activeTargetSettingPanel !== null && (
                    <button
                      type="button"
                      onClick={() => setActiveTargetSettingPanel(null)}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-[#0f2447] dark:text-amber-300 hover:border-orange-500 hover:text-orange-700 whitespace-nowrap shrink-0 transition cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                      <span>Tutup / Kembali ke Menu</span>
                    </button>
                  )}
                </div>

                <div className={`grid gap-2.5 sm:gap-3 ${isSuperAdmin ? 'grid-cols-2 md:grid-cols-2 lg:grid-cols-3' : 'grid-cols-1 sm:grid-cols-2'}`}>
                  {isSuperAdmin && (
                    <button
                      type="button"
                      onClick={() =>
                        setActiveTargetSettingPanel((prev) =>
                          prev === 'global' ? null : 'global'
                        )
                      }
                      aria-expanded={activeTargetSettingPanel === 'global'}
                      aria-pressed={activeTargetSettingPanel === 'global'}
                      className={`group flex flex-col justify-between rounded-2xl border p-3.5 sm:p-4 text-left transition-all duration-150 cursor-pointer min-h-[118px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 ${
                        activeTargetSettingPanel === 'global'
                          ? 'border-[#0f2447] bg-[#0f2447]/[0.05] ring-2 ring-amber-400/50 dark:border-amber-400 dark:bg-slate-800/80'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 hover:border-amber-400 hover:bg-slate-50/80 dark:hover:bg-slate-800/70 shadow-2xs'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2 w-full">
                        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0f2447] text-amber-300 border border-[#1d3969] shrink-0 transition-transform duration-150 group-hover:scale-105">
                          <SlidersHorizontal className="h-5 w-5" />
                        </span>
                        <span
                          className={`rounded-lg border px-2 py-0.5 font-mono text-[10px] sm:text-[11px] font-extrabold capitalize whitespace-nowrap shrink-0 ${
                            activeTargetSettingPanel === 'global'
                              ? 'bg-[#0f2447] text-amber-300 border-[#0f2447]'
                              : settingsData?.storageStatus?.status === 'critical'
                              ? 'bg-red-50 text-red-700 border-red-300'
                              : settingsData?.storageStatus?.status === 'warning'
                              ? 'bg-amber-50 text-amber-900 border-amber-300'
                              : 'bg-slate-100 text-[#0f2447] border-slate-300'
                          }`}
                        >
                          {gPeriod || settingsData?.settings?.globalTargetPeriod || 'bulanan'}
                        </span>
                      </div>
                      <div className="mt-3 min-w-0 w-full">
                        <div className="text-xs sm:text-sm font-extrabold text-[#0f2447] dark:text-white leading-snug">
                          Target Global &amp; Aturan Harga
                        </div>
                        <div className="mt-0.5 flex items-center justify-between gap-1.5">
                          <span className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            Periode, target omzet, qty, tonase &amp; izin harga promo
                          </span>
                          <span
                            className={`inline-flex items-center gap-0.5 text-[10px] font-extrabold whitespace-nowrap shrink-0 ${
                              activeTargetSettingPanel === 'global'
                                ? 'text-[#0f2447] dark:text-amber-300'
                                : 'text-slate-500 group-hover:text-orange-700'
                            }`}
                          >
                            {activeTargetSettingPanel === 'global' ? (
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
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      setActiveTargetSettingPanel((prev) =>
                        prev === 'employee' ? null : 'employee'
                      )
                    }
                    aria-expanded={activeTargetSettingPanel === 'employee'}
                    aria-pressed={activeTargetSettingPanel === 'employee'}
                    className={`group flex flex-col justify-between rounded-2xl border p-3.5 sm:p-4 text-left transition-all duration-150 cursor-pointer min-h-[118px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 ${
                      activeTargetSettingPanel === 'employee'
                        ? 'border-orange-600 bg-orange-50/70 ring-2 ring-orange-500/25 dark:border-orange-500 dark:bg-orange-950/25'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 hover:border-orange-400 hover:bg-slate-50/80 dark:hover:bg-slate-800/70 shadow-2xs'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2 w-full">
                      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-600 text-white border border-orange-700/30 shrink-0 transition-transform duration-150 group-hover:scale-105">
                        <Target className="h-5 w-5" />
                      </span>
                      <span
                        className={`rounded-lg border px-2 py-0.5 font-mono text-[10px] sm:text-[11px] font-extrabold tabular-nums whitespace-nowrap shrink-0 ${
                          activeTargetSettingPanel === 'employee'
                            ? 'bg-orange-600 text-white border-orange-600'
                            : 'bg-orange-50 text-orange-800 border-orange-200'
                        }`}
                      >
                        {settingsData?.employeeTargets?.length ?? 0} target
                      </span>
                    </div>
                    <div className="mt-3 min-w-0 w-full">
                      <div className="text-xs sm:text-sm font-extrabold text-[#0f2447] dark:text-white leading-snug">
                        {isSuperAdmin
                          ? 'Target Spesifik Per Karyawan'
                          : 'Target Bawahan & Tim Area'}
                      </div>
                      <div className="mt-0.5 flex items-center justify-between gap-1.5">
                        <span className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          Pengaturan target individu ({targetSubordinatesList.length} bawahan aktif)
                        </span>
                        <span
                          className={`inline-flex items-center gap-0.5 text-[10px] font-extrabold whitespace-nowrap shrink-0 ${
                            activeTargetSettingPanel === 'employee'
                              ? 'text-orange-700 dark:text-orange-300'
                              : 'text-slate-500 group-hover:text-orange-700'
                          }`}
                        >
                          {activeTargetSettingPanel === 'employee' ? (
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
                </div>
              </section>

              {/* Global Target & Price Rule (Super Admin only — shown on tile click) */}
              {isSuperAdmin && activeTargetSettingPanel === 'global' && (
                <section className="rounded-2xl border border-amber-400 dark:border-amber-600 bg-white dark:bg-[#111827] p-4 sm:p-5 shadow-xs">
                  <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                    <div className="flex items-start gap-2.5">
                      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0f2447] text-amber-300 shrink-0">
                        <SlidersHorizontal className="h-4 w-4" />
                      </span>
                      <div>
                        <h2 className="text-base sm:text-lg font-extrabold text-[#0f2447] dark:text-white">
                          Target Global &amp; Aturan Harga
                        </h2>
                        <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                          Tetapkan target penjualan keseluruhan tim dan izin penyesuaian harga promo.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTargetSettingPanel(null)}
                      className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1 text-xs font-bold text-[#0f2447] dark:text-amber-300 hover:border-orange-500 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                      <span>Tutup</span>
                    </button>
                  </div>

                  <form onSubmit={handleSaveGlobalSettings} className="mt-4 space-y-4">
                    <div>
                      <label className="block text-sm font-bold text-slate-900">Periode Target</label>
                      <select
                        value={gPeriod}
                        onChange={(e) => setGPeriod(e.target.value as any)}
                        className="mt-1.5 w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-bold text-slate-950"
                      >
                        <option value="harian">Harian</option>
                        <option value="mingguan">Mingguan</option>
                        <option value="bulanan">Bulanan</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-sm font-bold text-slate-900">
                        Target Omzet Global (Rp)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={gAmount}
                        onChange={(e) => setGAmount(e.target.value)}
                        className="mt-1.5 w-full min-h-[46px] rounded-xl border border-slate-300 px-3.5 font-mono text-sm font-bold text-slate-950 tabular-nums"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-bold text-slate-900">
                        Target Total Quantity Global (Unit)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={gQty}
                        onChange={(e) => setGQty(e.target.value)}
                        className="mt-1.5 w-full min-h-[46px] rounded-xl border border-slate-300 px-3.5 font-mono text-sm font-bold text-slate-950 tabular-nums"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-bold text-slate-900">
                        Target Tonase Global (Ton) — Opsional
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="0.001"
                        value={gTons}
                        onChange={(e) => setGTons(e.target.value)}
                        placeholder="Contoh: 15.5"
                        className="mt-1.5 w-full min-h-[46px] rounded-xl border border-slate-300 px-3.5 font-mono text-sm font-bold text-slate-950 tabular-nums"
                      />
                      <p className="mt-1 text-[11px] text-slate-500">
                        Isi target berat dalam satuan ton (misal 10 atau 2.5). Isi 0 jika hanya memantau tonase tercapai.
                      </p>
                    </div>

                    <div>
                      <label className="block text-sm font-bold text-slate-900">
                        Pengingat Closing Akhir Bulan (H-N Hari)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={15}
                        value={gClosingDays}
                        onChange={(e) => setGClosingDays(e.target.value)}
                        className="mt-1.5 w-full min-h-[46px] rounded-xl border border-slate-300 px-3.5 font-mono text-sm font-bold text-slate-950 tabular-nums"
                      />
                      <p className="mt-1 text-[11px] text-slate-500">
                        Jumlah hari menjelang tutup buku akhir bulan (default 5 hari, rentang 1–15 hari) untuk mengaktifkan pengingat otomatis.
                      </p>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                          <HardDrive className="h-4 w-4 text-sky-600" />
                          <span>Batas Kuota Penyimpanan Aman (MB)</span>
                        </label>
                        {settingsData?.storageStatus && (
                          <span
                            className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-extrabold tabular-nums ${
                              settingsData.storageStatus.status === 'critical'
                                ? 'bg-red-700 text-white'
                                : settingsData.storageStatus.status === 'warning'
                                ? 'bg-amber-600 text-white'
                                : 'bg-emerald-600 text-white'
                            }`}
                          >
                            Terpakai {settingsData.storageStatus.usedMb.toFixed(2)} MB ({settingsData.storageStatus.usagePct.toFixed(1)}%)
                          </span>
                        )}
                      </div>
                      <input
                        type="number"
                        min={50}
                        max={102400}
                        step={50}
                        value={gStorageQuotaMb}
                        onChange={(e) => setGStorageQuotaMb(e.target.value)}
                        className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 font-mono text-sm font-bold text-slate-950 tabular-nums"
                      />
                      <p className="text-[11px] text-slate-600">
                        Default <strong>1000 MB (1 GB)</strong>. Pengingat <strong>Waspada</strong> muncul otomatis saat ≥75% dan peringatan <strong>Kritis</strong> saat ≥90%. Kompresi foto otomatis aktif di perangkat karyawan (1–16 foto/hari maks 720px; foto ke-17+ kompresi ekstra maks 600px).
                      </p>
                      {settingsData?.storageStatus && (
                        <div className="space-y-1">
                          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                            <div
                              className={`h-full rounded-full ${
                                settingsData.storageStatus.status === 'critical'
                                  ? 'bg-red-600'
                                  : settingsData.storageStatus.status === 'warning'
                                  ? 'bg-amber-500'
                                  : 'bg-emerald-500'
                              }`}
                              style={{
                                width: `${Math.min(
                                  100,
                                  Math.max(
                                    settingsData.storageStatus.usagePct,
                                    settingsData.storageStatus.totalPhotos > 0 ? 2 : 0
                                  )
                                )}%`,
                              }}
                            />
                          </div>
                          <div className="flex justify-between font-mono text-[10.5px] font-semibold text-slate-500">
                            <span>{settingsData.storageStatus.totalPhotos.toLocaleString('id-ID')} foto tersimpan</span>
                            <span>Waspada 75% · Kritis 90%</span>
                          </div>
                        </div>
                      )}
                    </div>

                    <label className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={allowPriceAdj}
                        onChange={(e) => setAllowPriceAdj(e.target.checked)}
                        className="mt-0.5 h-4 w-4 accent-orange-600"
                      />
                      <span className="text-xs font-semibold text-slate-800">
                        Izinkan Karyawan / Leader menyesuaikan harga satuan promo atau diskon saat input laporan penjualan
                      </span>
                    </label>

                    <button
                      type="submit"
                      disabled={savingGlobal}
                      className="w-full min-h-[48px] rounded-xl bg-orange-600 px-4 py-2.5 text-sm font-extrabold text-white hover:bg-orange-700 disabled:opacity-60"
                    >
                      {savingGlobal ? 'Menyimpan...' : 'Simpan Target Global & Pengaturan'}
                    </button>
                  </form>
                </section>
              )}

              {/* Specific Per-Employee Targets (Super Admin, NSM, RSM, ASM — shown on tile click) */}
              {activeTargetSettingPanel === 'employee' && (
              <section className="rounded-2xl border border-orange-300 dark:border-orange-700 bg-white dark:bg-[#111827] p-4 sm:p-5 shadow-xs">
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-orange-600 text-white shrink-0">
                        <Target className="h-4 w-4" />
                      </span>
                      <h2 className="text-base sm:text-lg font-extrabold text-[#0f2447] dark:text-white">
                        {isSuperAdmin
                          ? 'Target Spesifik per Karyawan'
                          : 'Pengaturan Target Bawahan & Tim Area Anda'}
                      </h2>
                    </div>
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                      {isSuperAdmin
                        ? 'Tetapkan dan ubah target nominal (Rp), quantity, tonase (ton), jenis transaksi (Sell In/Out), atau multi-produk/kategori per karyawan.'
                        : `Tetapkan dan ubah target nominal (Rp), quantity, tonase (ton), serta jenis transaksi (Sell In / Sell Out) untuk bawahan di wilayah pengawasan Anda${
                            currentUser.areaName ? ` (${currentUser.areaName})` : ''
                          }.`}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-extrabold text-blue-900 whitespace-nowrap">
                      {targetSubordinatesList.length} Bawahan Aktif
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveTargetSettingPanel(null)}
                      className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1 text-xs font-bold text-[#0f2447] dark:text-amber-300 hover:border-orange-500 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                      <span>Tutup</span>
                    </button>
                  </div>
                </div>

                {settingsData?.leaderAreaMissing ? (
                  <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs font-semibold text-amber-950">
                    Area kerja Anda belum ditetapkan oleh Super Admin. Penetapan target bawahan akan aktif setelah Super Admin menetapkan area atau tim bawahan Anda.
                  </div>
                ) : targetSubordinatesList.length === 0 ? (
                  <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
                    Belum ada karyawan bawahan aktif di area/tim Anda untuk ditetapkan targetnya.
                  </div>
                ) : (
                  <form
                    onSubmit={handleCreateEmployeeTarget}
                    className={`mt-4 grid gap-3 rounded-xl border p-4 sm:grid-cols-2 ${
                      editingTargetId !== null
                        ? 'border-orange-400 bg-orange-50/40'
                        : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    {editingTargetId !== null && (
                      <div className="sm:col-span-2 flex items-center justify-between gap-2 rounded-lg border border-orange-200 bg-white px-3 py-2 text-xs font-bold text-orange-900">
                        <span>Sedang mengubah target #{editingTargetId}</span>
                        <button
                          type="button"
                          onClick={resetEmployeeTargetForm}
                          className="inline-flex items-center gap-1 text-slate-700 hover:text-slate-950"
                        >
                          <X className="h-3.5 w-3.5" />
                          <span>Batal Edit</span>
                        </button>
                      </div>
                    )}

                    <div>
                      <label className="block text-xs font-bold text-slate-800">
                        Pilih Karyawan Bawahan
                      </label>
                      <select
                        required
                        value={tUserId}
                        onChange={(e) => setTUserId(e.target.value)}
                        className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-950"
                      >
                        <option value="">-- Pilih Karyawan ({targetSubordinatesList.length}) --</option>
                        {targetSubordinatesList.map((u) => (
                          <option key={u.id} value={String(u.id)}>
                            {u.fullName} ({u.role} · {u.employeeCategory}
                            {u.areaName ? ` · ${u.areaName}` : ''})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-800">Periode</label>
                      <select
                        value={tPeriod}
                        onChange={(e) => setTPeriod(e.target.value as any)}
                        className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-950"
                      >
                        <option value="harian">Harian</option>
                        <option value="mingguan">Mingguan</option>
                        <option value="bulanan">Bulanan</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-800">Jenis Transaksi</label>
                      <select
                        value={tTransactionType}
                        onChange={(e) =>
                          setTTransactionType(e.target.value as 'all' | 'sell_in' | 'sell_out')
                        }
                        className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-950"
                      >
                        <option value="all">Semua (Sell In &amp; Sell Out)</option>
                        <option value="sell_in">Hanya Sell In</option>
                        <option value="sell_out">Hanya Sell Out</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-800">Cakupan Produk</label>
                      <select
                        value={tScopeType}
                        onChange={(e) => {
                          const next = e.target.value as 'all' | 'product' | 'category';
                          setTScopeType(next);
                          if (next !== 'product') setTProductIds([]);
                          if (next !== 'category') setTCategory('');
                        }}
                        className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-950"
                      >
                        <option value="all">Semua Produk</option>
                        <option value="product">Produk Spesifik (Multi-Produk)</option>
                        <option value="category">Kategori Spesifik</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-800">
                        Target Nominal Omzet (Rp)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={tAmount}
                        onChange={(e) => setTAmount(e.target.value)}
                        placeholder="Contoh: 10000000"
                        className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm font-bold text-slate-950 tabular-nums"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-800">
                        Target Quantity (Unit/Pack)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={tQty}
                        onChange={(e) => setTQty(e.target.value)}
                        placeholder="Contoh: 100"
                        className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm font-bold text-slate-950 tabular-nums"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-xs font-bold text-slate-800">
                        Target Tonase (Ton) — Opsional
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="0.001"
                        value={tTons}
                        onChange={(e) => setTTons(e.target.value)}
                        placeholder="Contoh: 2.5"
                        className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm font-bold text-slate-950 tabular-nums"
                      />
                    </div>

                    {tScopeType === 'product' && (
                      <div className="sm:col-span-2">
                        <MultiProductTargetPicker
                          products={products}
                          selectedIds={tProductIds}
                          onChange={setTProductIds}
                        />
                      </div>
                    )}

                    {tScopeType === 'category' && (
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-bold text-slate-800">Pilih Kategori</label>
                        <select
                          required
                          value={tCategory}
                          onChange={(e) => setTCategory(e.target.value)}
                          className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-950"
                        >
                          <option value="">-- Pilih Kategori --</option>
                          {(settingsData?.categories || []).map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <div className="sm:col-span-2 flex flex-wrap gap-2">
                      <button
                        type="submit"
                        disabled={savingEmpTarget}
                        className="flex-1 min-h-[44px] rounded-xl bg-slate-900 px-4 py-2 text-xs sm:text-sm font-bold text-white hover:bg-slate-800 disabled:opacity-60"
                      >
                        {savingEmpTarget
                          ? 'Menyimpan...'
                          : editingTargetId !== null
                          ? 'Simpan Perubahan Target'
                          : '+ Tetapkan Target Karyawan'}
                      </button>
                      {editingTargetId !== null && (
                        <button
                          type="button"
                          onClick={resetEmployeeTargetForm}
                          className="min-h-[44px] inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100"
                        >
                          <X className="h-4 w-4" />
                          <span>Batal</span>
                        </button>
                      )}
                    </div>
                  </form>
                )}

                {/* Existing Specific Targets List */}
                <div className="mt-5 space-y-3">
                  <div className="text-xs font-extrabold uppercase tracking-wide text-slate-700">
                    Daftar Target Aktif ({settingsData?.employeeTargets.length || 0})
                  </div>
                  {!settingsData?.employeeTargets.length ? (
                    <p className="text-sm text-slate-500">
                      Belum ada target spesifik per karyawan yang ditetapkan di cakupan Anda.
                    </p>
                  ) : (
                    settingsData.employeeTargets.map((et) => {
                      const pct =
                        typeof et.effectivePct === 'number'
                          ? et.effectivePct
                          : et.targetAmount > 0
                          ? Math.min(999, Math.round((et.actualAmount / et.targetAmount) * 100))
                          : et.targetQty > 0
                          ? Math.min(999, Math.round((et.actualQty / et.targetQty) * 100))
                          : (et.targetTons ?? 0) > 0
                          ? Math.min(
                              999,
                              Math.round(((et.actualTons ?? 0) / (et.targetTons ?? 1)) * 100)
                            )
                          : 0;
                      const targetProds = et.targetProducts || [];
                      const txLabel =
                        et.transactionType === 'sell_in'
                          ? 'Sell In'
                          : et.transactionType === 'sell_out'
                          ? 'Sell Out'
                          : 'Sell In & Out';
                      return (
                        <div
                          key={et.id}
                          className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3.5 ${
                            editingTargetId === et.id
                              ? 'border-orange-500 bg-orange-50/40'
                              : 'border-slate-200 bg-white'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <ClickableEmployeeName
                                userId={et.userId}
                                name={et.userName || '-'}
                                startDate={startDate}
                                endDate={endDate}
                                className="font-bold"
                              />
                              {et.employeeCategory && (
                                <span className="rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-700">
                                  {et.employeeCategory}
                                </span>
                              )}
                              {et.areaName && et.areaName !== '-' && (
                                <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                                  {et.areaName}
                                </span>
                              )}
                              <span
                                className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${
                                  et.transactionType === 'sell_in'
                                    ? 'border-blue-200 bg-blue-50 text-blue-800'
                                    : et.transactionType === 'sell_out'
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                    : 'border-amber-200 bg-amber-50 text-amber-900'
                                }`}
                              >
                                {txLabel}
                              </span>
                            </div>
                            <div className="mt-0.5 text-xs font-bold text-orange-700">
                              {et.period} · {formatTargetScopeLabel(et)}
                            </div>
                            {targetProds.length > 1 && (
                              <div className="mt-1.5 flex flex-wrap gap-1">
                                {targetProds.map((tp) => (
                                  <span
                                    key={tp.id}
                                    className="rounded border border-slate-300 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700"
                                  >
                                    {tp.name}
                                  </span>
                                ))}
                              </div>
                            )}
                            <div className="mt-1.5 h-2 w-full max-w-md overflow-hidden rounded-full bg-slate-200">
                              <div
                                className={`h-full rounded-full ${
                                  pct >= 100 ? 'bg-emerald-600' : 'bg-orange-600'
                                }`}
                                style={{ width: `${Math.min(100, pct)}%` }}
                              />
                            </div>
                            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-slate-700 tabular-nums">
                              {et.targetAmount > 0 && (
                                <span className="whitespace-nowrap break-keep">
                                  Omzet: {formatRupiah(et.actualAmount)} /{' '}
                                  {formatRupiah(et.targetAmount)}
                                </span>
                              )}
                              {et.targetQty > 0 && (
                                <span className="whitespace-nowrap">
                                  Qty: {et.actualQty} / {et.targetQty} {et.productUnit || 'unit'}
                                </span>
                              )}
                              <span className="text-emerald-800 font-bold whitespace-nowrap break-keep">
                                Tonase: {formatWeightTons(et.actualTons ?? 0)} (
                                {formatWeightKg(et.actualKg ?? 0)})
                                {(et.targetTons ?? 0) > 0
                                  ? ` / ${formatWeightTons(et.targetTons ?? 0)} (${
                                      et.pctTonnage ?? 0
                                    }%)`
                                  : ''}
                              </span>
                              <span
                                className={`font-bold whitespace-nowrap ${
                                  pct >= 100 ? 'text-emerald-700' : 'text-slate-950'
                                }`}
                              >
                                ({pct}%)
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleStartEditEmployeeTarget(et)}
                              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                              title="Edit target"
                            >
                              <Edit3 className="h-4 w-4" />
                            </button>
                            {confirmDeleteTargetId === et.id ? (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={deletingTargetId === et.id}
                                  onClick={() => handleDeleteEmployeeTarget(et.id)}
                                  className="rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-60"
                                >
                                  {deletingTargetId === et.id ? '...' : 'Hapus'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteTargetId(null)}
                                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                                >
                                  Batal
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteTargetId(et.id)}
                                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-red-200 text-red-600 hover:bg-red-50"
                                title="Hapus target"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </section>
              )}
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 5: PAPAN PENGUMUMAN ==================== */}
      {activeTab === 'announcements' && isSuperAdmin && (
        <div className="space-y-6">
          {/* Panel Persetujuan Khusus Pengumuman Tim Event */}
          {(() => {
            const pendingEventAnnouncements = announcements.filter(
              (a) => a.approvalStatus === 'pending'
            );
            if (pendingEventAnnouncements.length === 0) return null;
            return (
              <div className="rounded-2xl border-2 border-amber-400 bg-amber-50/70 p-4 sm:p-5 shadow-xs space-y-3">
                <div className="flex items-center justify-between gap-2 border-b border-amber-200 pb-2.5">
                  <div className="flex items-center gap-2">
                    <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-amber-200 text-amber-900 font-bold text-sm">
                      ⏳
                    </span>
                    <div>
                      <h3 className="text-sm sm:text-base font-extrabold text-amber-950">
                        Persetujuan Pengumuman Tim Event ({pendingEventAnnouncements.length} Menunggu Persetujuan)
                      </h3>
                      <p className="text-[11px] text-amber-900">
                        Pengumuman yang diajukan oleh Tim Event memerlukan verifikasi Super Admin sebelum ditayangkan ke beranda aplikasi.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="space-y-2.5">
                  {pendingEventAnnouncements.map((pAnn) => (
                    <div
                      key={pAnn.id}
                      className="rounded-xl border border-amber-300 bg-white p-3.5 shadow-xs space-y-2"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold text-amber-900 border border-amber-300">
                              Tim Event · {pAnn.priority}
                            </span>
                            <span className="text-xs font-mono text-slate-500">
                              Diajukan oleh: {pAnn.authorName} ({formatDateTimeWIB(pAnn.createdAt)})
                            </span>
                          </div>
                          <h4 className="text-sm font-extrabold text-slate-900 mt-1">
                            {pAnn.title}
                          </h4>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleApproveAnnouncement(pAnn.id)}
                            className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs shadow-xs transition"
                          >
                            ✓ Setujui
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRejectAnnouncement(pAnn.id)}
                            className="px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-extrabold text-xs shadow-xs transition"
                          >
                            ✕ Tolak
                          </button>
                        </div>
                      </div>

                      <p className="text-xs text-slate-700 whitespace-pre-line bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                        {pAnn.content}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}

          <div className="grid gap-6 lg:grid-cols-12">
          <section className="rounded-2xl border border-amber-400 bg-white p-5 shadow-xs lg:col-span-5">
            <h2 className="text-lg font-extrabold text-slate-950">
              {editingAnnId ? 'Edit Pengumuman' : 'Buat Pengumuman Baru'}
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Pengumuman aktif langsung tampil di beranda seluruh Karyawan dan Leader/SPV.
            </p>

            <form onSubmit={handleSaveAnnouncement} className="mt-4 space-y-4">
              <div>
                <label className="block text-sm font-bold text-slate-900">
                  Judul Pengumuman
                </label>
                <input
                  type="text"
                  required
                  value={annTitle}
                  onChange={(e) => setAnnTitle(e.target.value)}
                  placeholder="Contoh: Promo Harga Khusus Beras Minggu Ini"
                  className="mt-1.5 w-full min-h-[46px] rounded-xl border border-slate-300 px-3.5 text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-sm font-bold text-slate-900">
                  Prioritas
                </label>
                <select
                  value={annPriority}
                  onChange={(e) => setAnnPriority(e.target.value as AnnouncementPriority)}
                  className="mt-1.5 w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-bold text-slate-950 focus:border-orange-600 focus:outline-none"
                >
                  <option value="Normal">Normal</option>
                  <option value="Penting">Penting</option>
                  <option value="Mendesak">Mendesak</option>
                </select>
              </div>

              <div>
                <label className="block text-sm font-bold text-slate-900">
                  Isi Pengumuman
                </label>
                <textarea
                  rows={4}
                  required
                  value={annContent}
                  onChange={(e) => setAnnContent(e.target.value)}
                  placeholder="Tulis informasi, instruksi lapangan, atau pengingat target untuk tim..."
                  className="mt-1.5 w-full rounded-xl border border-slate-300 p-3.5 text-sm text-slate-950 focus:border-orange-600 focus:outline-none"
                />
              </div>

              <label className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={annPinned}
                  onChange={(e) => setAnnPinned(e.target.checked)}
                  className="h-4 w-4 accent-orange-600"
                />
                <span className="text-xs font-bold text-slate-800">
                  Sematkan di bagian paling atas papan pengumuman
                </span>
              </label>

              <div className="flex items-center gap-2.5">
                {editingAnnId && (
                  <button
                    type="button"
                    onClick={resetAnnouncementForm}
                    className="min-h-[46px] rounded-xl border border-slate-300 px-4 text-sm font-bold text-slate-700 hover:bg-slate-100"
                  >
                    Batal
                  </button>
                )}
                <button
                  type="submit"
                  disabled={savingAnn}
                  className="flex-1 min-h-[46px] rounded-xl bg-orange-600 px-4 py-2.5 text-sm font-extrabold text-white hover:bg-orange-700 disabled:opacity-60"
                >
                  {savingAnn
                    ? 'Menyimpan...'
                    : editingAnnId
                    ? 'Simpan Perubahan'
                    : 'Publikasikan Pengumuman'}
                </button>
              </div>
            </form>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-7">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg font-extrabold text-slate-950">
                Daftar Pengumuman ({announcements.length})
              </h2>
            </div>

            {announcements.length === 0 ? (
              <p className="mt-4 text-sm text-slate-500">
                Belum ada pengumuman yang dibuat. Gunakan formulir di samping untuk mempublikasikan pengumuman pertama.
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                {announcements.map((ann) => (
                  <div
                    key={ann.id}
                    className={`rounded-xl border p-4 ${
                      !ann.isActive
                        ? 'border-slate-200 bg-slate-100/70 opacity-75'
                        : ann.priority === 'Mendesak'
                        ? 'border-red-300 bg-red-50/50'
                        : ann.priority === 'Penting'
                        ? 'border-amber-300 bg-amber-50/40'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm sm:text-base font-extrabold text-slate-950">
                            {ann.title}
                          </h3>
                          <span
                            className={`text-xs font-bold ${
                              ann.priority === 'Mendesak'
                                ? 'text-red-700'
                                : ann.priority === 'Penting'
                                ? 'text-amber-800'
                                : 'text-slate-700'
                            }`}
                          >
                            · {ann.priority}
                          </span>
                          {ann.isPinned && (
                            <span className="text-xs font-bold text-orange-700">· Disematkan</span>
                          )}
                          {!ann.isActive && (
                            <span className="text-xs font-bold text-slate-600">· Diarsipkan</span>
                          )}
                          {ann.approvalStatus === 'pending' && (
                            <span className="rounded bg-amber-100 border border-amber-300 px-2 py-0.5 text-[10px] font-extrabold text-amber-900">
                              🟡 Menunggu Persetujuan
                            </span>
                          )}
                          {ann.approvalStatus === 'approved' && (
                            <span className="rounded bg-emerald-100 border border-emerald-300 px-2 py-0.5 text-[10px] font-extrabold text-emerald-800">
                              🟢 Disetujui
                            </span>
                          )}
                          {ann.approvalStatus === 'rejected' && (
                            <span className="rounded bg-red-100 border border-red-300 px-2 py-0.5 text-[10px] font-extrabold text-red-800" title={ann.approvalNote ? `Alasan: ${ann.approvalNote}` : ''}>
                              🔴 Ditolak {ann.approvalNote ? `(${ann.approvalNote})` : ''}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-xs font-mono text-slate-500">
                          {formatDateTimeWIB(ann.createdAt)} · oleh {ann.authorName}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {ann.approvalStatus === 'pending' && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleApproveAnnouncement(ann.id)}
                              className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs shadow-xs"
                            >
                              ✓ Setujui
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRejectAnnouncement(ann.id)}
                              className="px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-extrabold text-xs shadow-xs"
                            >
                              ✕ Tolak
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            handleToggleAnnField(ann, { isPinned: !ann.isPinned })
                          }
                          title={ann.isPinned ? 'Lepas Sematan' : 'Sematkan di Atas'}
                          className={`inline-flex h-9 w-9 items-center justify-center rounded-lg border ${
                            ann.isPinned
                              ? 'border-orange-400 bg-orange-50 text-orange-700'
                              : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          <Pin className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleToggleAnnField(ann, { isActive: !ann.isActive })
                          }
                          title={ann.isActive ? 'Arsipkan' : 'Aktifkan Kembali'}
                          className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                        >
                          <Archive className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingAnnId(ann.id);
                            setAnnTitle(ann.title);
                            setAnnContent(ann.content);
                            setAnnPriority(ann.priority);
                            setAnnPinned(ann.isPinned);
                          }}
                          title="Edit Pengumuman"
                          className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteAnnouncement(ann.id)}
                          title="Hapus Pengumuman"
                          className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-red-200 bg-white text-red-600 hover:bg-red-50"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    <p className="mt-2 whitespace-pre-line text-xs sm:text-sm text-slate-800">
                      {ann.content}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    )}

      {/* ==================== TAB: MODUL TIM EVENT (ASM / RSM / NSM / ADMIN / SUPER ADMIN) ==================== */}
      {activeTab === 'event_module' && (
        <EventTeamWorkspacePanel
          currentUser={currentUser}
          onFeedback={setFeedback}
          onOpenPhoto={onOpenPhoto}
        />
      )}

      {/* ==================== TAB: PO & PENAWARAN MANAJEMEN (ASM / RSM / NSM) ==================== */}
      {activeTab === 'sales_rep_po' && currentUserRank >= 3 && !isSuperAdmin && (
        <SalesRepPanel
          user={currentUser}
          products={products}
          todayData={myTodayForSales}
          gpsPosition={gpsForSales.position}
          refreshPosition={gpsForSales.refreshPosition}
          isOnline={offlineForSales.isOnline}
          enqueueOffline={offlineForSales.enqueue}
          onSubmitted={async () => {
            await Promise.all([loadMyTodayForSales(), loadMonitoring({ silent: true })]);
          }}
          onFeedback={setFeedback}
          onOpenPhoto={onOpenPhoto}
        />
      )}

      {/* ==================== TAB 6: ABSENSI & DATA SAYA (ASM / RSM / NSM) ==================== */}
      {activeTab === 'my_workspace' && !isSuperAdmin && (
        <FieldWorkspace
          user={currentUser}
          onOpenPhoto={onOpenPhoto}
          onAttendanceRecorded={() => {
            void loadMonitoring({ silent: true });
          }}
        />
      )}

      {/* ==================== MODAL: TAMBAH / EDIT KARYAWAN ==================== */}
      {userModalOpen && isSuperAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-4 overflow-y-auto">
          <div className="w-full max-w-lg max-h-[85vh] sm:max-h-[90vh] flex flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden my-auto">
            {/* Header Sticky */}
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-white shrink-0">
              <div>
                <h3 className="text-lg font-extrabold text-slate-950">
                  {editingUser ? 'Edit / Mutasi Akun Karyawan' : 'Tambah Karyawan Baru'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Atur profil, hak akses wilayah kerja (multi-area), dan struktur atasan
                </p>
              </div>
              <button
                type="button"
                onClick={() => setUserModalOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveUser} className="flex flex-col flex-1 min-h-0">
              {/* Scrollable Form Body */}
              <div className="overflow-y-auto px-6 py-4 space-y-4 flex-1">
                <div>
                  <label className="block text-xs font-bold text-slate-900">Nama Lengkap</label>
                  <input
                    type="text"
                    required
                    value={uName}
                    onChange={(e) => setUName(e.target.value)}
                    placeholder="Contoh: Ahmad Fauzi"
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm font-medium"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-900">Nomor HP</label>
                  <input
                    type="tel"
                    required
                    value={uPhone}
                    onChange={(e) => setUPhone(e.target.value)}
                    placeholder="Contoh: 081234567890"
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 font-mono text-sm font-medium"
                  />
                  {phoneToDummyEmailClient(uPhone) && (
                    <p className="mt-1 text-[11px] font-mono text-slate-600">
                      Email internal otomatis: <strong>{phoneToDummyEmailClient(uPhone)}</strong>
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-900">
                    {editingUser ? 'Kata Sandi Baru (Kosongkan jika tetap)' : 'Kata Sandi'}
                  </label>
                  <input
                    type="password"
                    required={!editingUser}
                    minLength={6}
                    value={uPassword}
                    onChange={(e) => setUPassword(e.target.value)}
                    placeholder="Minimal 6 karakter"
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-900">Peran Karyawan</label>
                  <select
                    value={uRole}
                    onChange={(e) => {
                      const nextRole = e.target.value as UserRole;
                      setURole(nextRole);
                      if (nextRole === 'Karyawan') {
                        setUCategory((prev) =>
                          KARYAWAN_CATEGORY_OPTIONS.some((opt) => opt.value === prev)
                            ? prev
                            : 'Sales Representatif'
                        );
                      } else {
                        setUCategory(getDefaultCategoryForRole(nextRole));
                      }
                      if (getRoleRank(nextRole) >= 5) {
                        setULeaderId('');
                      }
                      if (nextRole === 'Super Admin') {
                        setUAreaIds([]);
                        setUSubAreaId('');
                      }
                    }}
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-semibold"
                  >
                    {USER_ROLE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                {uRole === 'Karyawan' ? (
                  <div>
                    <label className="block text-xs font-bold text-slate-900">
                      Kategori Karyawan
                    </label>
                    <select
                      value={uCategory}
                      onChange={(e) => setUCategory(e.target.value as EmployeeCategory)}
                      className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-semibold"
                    >
                      {KARYAWAN_CATEGORY_OPTIONS.map((cat) => (
                        <option key={cat.value} value={cat.value}>
                          {cat.label}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-bold text-slate-900">
                      Kategori Karyawan
                    </label>
                    <div className="mt-1 flex min-h-[44px] items-center rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm font-semibold text-slate-700">
                      {getDefaultCategoryForRole(uRole)}
                    </div>
                  </div>
                )}

                {uRole !== 'Super Admin' && (
                  <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <label className="block text-xs font-bold text-slate-900">
                          Pilih Area Kerja (Multi-Wilayah){' '}
                          {getRoleRank(uRole) <= 3 ? (
                            <span className="text-red-500">*</span>
                          ) : (
                            <span className="text-slate-500 font-normal">(Opsional untuk RSM / NSM)</span>
                          )}
                        </label>
                        <span className="text-[11px] font-semibold text-blue-700">
                          {uAreaIds.length} area dipilih
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            const allIds = areas.map((a) => String(a.id));
                            setUAreaIds(allIds);
                          }}
                          className="text-[11px] font-bold text-blue-600 hover:underline"
                        >
                          Pilih Semua
                        </button>
                        <span className="text-slate-300">|</span>
                        <button
                          type="button"
                          onClick={() => {
                            setUAreaIds([]);
                            setUSubAreaId('');
                          }}
                          className="text-[11px] font-bold text-slate-500 hover:underline"
                        >
                          Hapus Semua
                        </button>
                        <span className="text-slate-300">|</span>
                        <button
                          type="button"
                          onClick={() => setShowQuickAreaInput((prev) => !prev)}
                          className="text-[11px] font-bold text-orange-600 hover:underline"
                        >
                          {showQuickAreaInput ? 'Tutup' : '+ Area Baru'}
                        </button>
                      </div>
                    </div>

                    {/* Multi-Area Checkbox List */}
                    <div className="max-h-44 overflow-y-auto rounded-lg border border-slate-200 bg-white p-2 divide-y divide-slate-100">
                      {areas.length === 0 ? (
                        <p className="p-2 text-xs text-slate-500 italic">Belum ada data area master.</p>
                      ) : (
                        areas.map((a) => {
                          const strId = String(a.id);
                          const isSelected = uAreaIds.includes(strId);
                          return (
                            <label
                              key={a.id}
                              className={`flex items-center gap-2.5 p-2 rounded-md cursor-pointer transition select-none ${
                                isSelected ? 'bg-orange-50/80 font-bold text-orange-950' : 'hover:bg-slate-50 text-slate-700'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setUAreaIds((prev) => [...prev, strId]);
                                  } else {
                                    setUAreaIds((prev) => prev.filter((id) => id !== strId));
                                  }
                                }}
                                className="h-4 w-4 rounded accent-orange-600 cursor-pointer"
                              />
                              <span className="text-xs flex-1">
                                {a.name}
                                {a.code ? <span className="ml-1 text-[11px] font-mono text-slate-400">({a.code})</span> : null}
                                {!a.isActive ? <span className="ml-1 text-[10px] text-red-500 font-semibold">[Nonaktif]</span> : null}
                              </span>
                              {isSelected && (
                                <span className="text-[10px] font-extrabold text-orange-600 bg-orange-100 px-1.5 py-0.5 rounded">
                                  Terpilih
                                </span>
                              )}
                            </label>
                          );
                        })
                      )}
                    </div>

                    {showQuickAreaInput && (
                      <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 space-y-2 mt-2">
                        <div className="text-xs font-extrabold text-amber-950">
                          Buat &amp; Pilih Area Baru Cepat
                        </div>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={quickAreaName}
                            onChange={(e) => setQuickAreaName(e.target.value)}
                            placeholder="Nama Area (e.g. Cikarang)"
                            className="flex-1 min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900"
                          />
                          <button
                            type="button"
                            disabled={savingQuickArea || !quickAreaName.trim()}
                            onClick={handleQuickCreateArea}
                            className="min-h-[38px] rounded-lg bg-orange-600 px-3 text-xs font-bold text-white hover:bg-orange-700 disabled:opacity-50"
                          >
                            {savingQuickArea ? 'Menyimpan...' : 'Simpan & Pilih'}
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="pt-2">
                      <label className="block text-xs font-bold text-slate-900">
                        Pilih Sub Area / Cakupan Khusus (Opsional)
                      </label>
                      <select
                        value={uSubAreaId}
                        disabled={uAreaIds.length === 0}
                        onChange={(e) => setUSubAreaId(e.target.value)}
                        className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-semibold disabled:bg-slate-100 disabled:text-slate-400"
                      >
                        <option value="">
                          {uAreaIds.length === 0
                            ? '-- Pilih Minimal Satu Area Terlebih Dahulu --'
                            : userModalSubAreaCandidates.length === 0
                            ? '-- Tanpa Sub Area Khusus (Semua Cakupan Area) --'
                            : '-- Semua Sub Area Terkait --'}
                        </option>
                        {userModalSubAreaCandidates.map((sa) => (
                          <option key={sa.id} value={String(sa.id)}>
                            {sa.areaName ? `${sa.areaName} › ` : ''}{sa.name}
                            {sa.code ? ` (${sa.code})` : ''}
                            {!sa.isActive ? ' (Nonaktif)' : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                {getRoleRank(uRole) < 5 && (
                  <div>
                    <label className="block text-xs font-bold text-slate-900">
                      Atasan Langsung (Hirarki Pengawasan)
                    </label>
                    <select
                      value={uLeaderId}
                      onChange={(e) => setULeaderId(e.target.value)}
                      className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-semibold"
                    >
                      <option value="">-- Tanpa Atasan Langsung --</option>
                      {superiorCandidatesForModal.map((l) => (
                        <option key={l.id} value={String(l.id)}>
                          {l.fullName} · {getRoleDisplayLabel(l.role)} ({l.phone}){l.areaName ? ` · ${l.areaName}` : ''}{!l.isActive ? ' [Nonaktif]' : ''}
                        </option>
                      ))}
                    </select>
                    {superiorCandidatesForModal.length === 0 && (
                      <p className="mt-1 text-[11px] font-medium text-amber-700">
                        Belum ada akun atasan dengan peran hirarki lebih tinggi (Leader SPG, Leader/SPV, ASM, RSM, atau NSM).
                      </p>
                    )}
                  </div>
                )}

                {editingUser && editingUser.id !== currentUser.id && (
                  <label className="flex items-center gap-2.5 pt-1 text-sm font-bold text-slate-800">
                    <input
                      type="checkbox"
                      checked={uActive}
                      onChange={(e) => setUActive(e.target.checked)}
                      className="h-4 w-4 accent-orange-600"
                    />
                    <span>Akun Aktif (dapat login)</span>
                  </label>
                )}
              </div>

              {/* Sticky Footer */}
              <div className="flex items-center gap-3 border-t border-slate-200 px-6 py-4 bg-slate-50 shrink-0">
                <button
                  type="button"
                  onClick={() => setUserModalOpen(false)}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-300 bg-white text-sm font-bold text-slate-700 hover:bg-slate-100 transition"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingUser}
                  className="flex-1 min-h-[44px] rounded-xl bg-orange-600 text-sm font-extrabold text-white hover:bg-orange-700 transition disabled:opacity-50 shadow-sm"
                >
                  {savingUser ? 'Menyimpan...' : 'Simpan Akun'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== MODAL: TAMBAH / EDIT PRODUK ==================== */}
      {productModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-4 overflow-y-auto">
          <div className="w-full max-w-md max-h-[85vh] sm:max-h-[90vh] flex flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden my-auto">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-white shrink-0">
              <h3 className="text-lg font-extrabold text-slate-950">
                {editingProduct ? 'Edit Produk' : 'Tambah Produk Baru'}
              </h3>
              <button
                type="button"
                onClick={() => setProductModalOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveProduct} className="flex flex-col flex-1 min-h-0">
              <div className="overflow-y-auto px-6 py-4 space-y-3.5 flex-1">
                <div>
                  <label className="block text-xs font-bold text-slate-900">Kode / SKU Barang</label>
                  <input
                    type="text"
                    required
                    value={pSku}
                    onChange={(e) => setPSku(e.target.value)}
                    placeholder="Contoh: BRS-001"
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 font-mono text-sm font-bold uppercase"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-900">Nama Produk</label>
                  <input
                    type="text"
                    required
                    value={pName}
                    onChange={(e) => setPName(e.target.value)}
                    placeholder="Contoh: Beras Premium 5kg"
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm font-medium"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-900">Kategori</label>
                    <input
                      type="text"
                      required
                      value={pCategory}
                      onChange={(e) => setPCategory(e.target.value)}
                      placeholder="Sembako"
                      className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-900">Satuan</label>
                    <input
                      type="text"
                      required
                      value={pUnit}
                      onChange={(e) => setPUnit(e.target.value)}
                      placeholder="pcs / karton / sak"
                      className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-900">Harga Satuan / Pack (Rp)</label>
                    <input
                      type="number"
                      required
                      min={0}
                      value={pPrice}
                      onChange={(e) => setPPrice(e.target.value)}
                      placeholder="75000"
                      className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 font-mono text-sm font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-900">
                      Isi per Ctn (Opsional)
                    </label>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      value={pPacksPerCarton}
                      onChange={(e) => setPPacksPerCarton(e.target.value)}
                      placeholder="Contoh: 15"
                      className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 font-mono text-sm font-bold"
                    />
                    <p className="mt-1 text-[11px] text-slate-500">
                      Jumlah pack dalam 1 ctn.
                    </p>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-900">
                    Gramasi per Pack (Opsional)
                  </label>
                  <input
                    type="text"
                    value={pGramasi}
                    onChange={(e) => setPGramasi(e.target.value)}
                    placeholder="Contoh: 500 gr atau 1 kg"
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 font-mono text-sm font-bold"
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    Digunakan untuk menghitung otomatis tonase penjualan (kg &amp; ton). Format: 375, 500 gr, atau 1 kg.
                  </p>
                </div>

                {editingProduct && (
                  <label className="flex items-center gap-2.5 pt-1 text-sm font-bold text-slate-800">
                    <input
                      type="checkbox"
                      checked={pActive}
                      onChange={(e) => setPActive(e.target.checked)}
                      className="h-4 w-4 accent-orange-600"
                    />
                    <span>Produk Aktif</span>
                  </label>
                )}
              </div>

              <div className="flex items-center gap-2.5 border-t border-slate-200 px-6 py-4 bg-slate-50 shrink-0">
                <button
                  type="button"
                  onClick={() => setProductModalOpen(false)}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-300 bg-white text-sm font-bold text-slate-700 hover:bg-slate-100 transition"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingProduct}
                  className="flex-1 min-h-[44px] rounded-xl bg-orange-600 text-sm font-extrabold text-white hover:bg-orange-700 transition disabled:opacity-50 shadow-sm"
                >
                  {savingProduct ? 'Menyimpan...' : 'Simpan Produk'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== MODAL: KONFIRMASI HAPUS PRODUK TERPILIH ==================== */}
      {showDeleteProductsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4">
          <div className="w-full max-w-md rounded-2xl border-2 border-red-500 bg-white p-6 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-red-100 text-red-700">
                <AlertTriangle className="h-6 w-6" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-lg font-extrabold text-slate-950">
                  Hapus {selectedProductIds.length} Produk Terpilih?
                </h3>
                <p className="mt-2 text-sm text-slate-700 leading-relaxed">
                  Produk yang dipilih akan dihapus permanen dari <strong>Master Data Produk</strong>. Riwayat laporan penjualan yang sudah tersimpan sebelumnya tetap aman.
                </p>
                <div className="mt-3 max-h-36 overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-800">
                  <ul className="space-y-1">
                    {products
                      .filter((p) => selectedProductSet.has(p.id))
                      .slice(0, 6)
                      .map((p) => (
                        <li key={p.id} className="truncate">
                          <span className="font-mono font-bold text-slate-950">{p.sku}</span> — {p.name}
                        </li>
                      ))}
                  </ul>
                  {selectedProductIds.length > 6 && (
                    <div className="mt-1.5 font-bold text-slate-600">
                      ...dan {selectedProductIds.length - 6} produk lainnya
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="mt-6 flex items-center gap-3">
              <button
                type="button"
                disabled={deletingProducts}
                onClick={() => setShowDeleteProductsModal(false)}
                className="flex-1 min-h-[46px] rounded-xl border border-slate-300 bg-white text-sm font-bold text-slate-800 hover:bg-slate-100"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deletingProducts}
                onClick={handleConfirmBulkDeleteProducts}
                className="flex-1 min-h-[46px] rounded-xl bg-red-600 text-sm font-extrabold text-white hover:bg-red-700 disabled:opacity-60"
              >
                {deletingProducts ? 'Menghapus...' : `Ya, Hapus (${selectedProductIds.length})`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: KONFIRMASI HAPUS PERMANEN ==================== */}
      {purgeModalMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4">
          <div
            className={`w-full max-w-md rounded-2xl border-2 bg-white p-6 shadow-2xl ${
              purgeModalMode === 'photos_only' ? 'border-amber-500' : 'border-red-500'
            }`}
          >
            <div className="flex items-start gap-3">
              <div
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${
                  purgeModalMode === 'photos_only'
                    ? 'bg-amber-100 text-amber-700'
                    : 'bg-red-100 text-red-700'
                }`}
              >
                {purgeModalMode === 'photos_only' ? (
                  <ImageOff className="h-6 w-6" />
                ) : (
                  <AlertTriangle className="h-6 w-6" />
                )}
              </div>
              <div>
                <h3 className="text-lg font-extrabold text-slate-950">
                  {purgeModalMode === 'photos_only'
                    ? 'Hapus Lampiran Foto Terfilter?'
                    : 'Hapus Permanen Data Terfilter?'}
                </h3>
                {purgeModalMode === 'photos_only' ? (
                  <>
                    <p className="mt-2 text-sm text-slate-700 leading-relaxed">
                      Tindakan ini akan menghapus <strong>hanya lampiran foto</strong> sebanyak{' '}
                      <strong className="text-amber-700 font-mono">
                        {totalFilteredMonitoringPhotos} foto
                      </strong>{' '}
                      pada rentang tanggal{' '}
                      <strong className="font-mono">
                        {formatDateID(startDate)} s.d. {formatDateID(endDate)}
                      </strong>{' '}
                      dari Storage dan mengosongkan kolom foto di database.
                    </p>
                    <p className="mt-2 text-xs font-bold text-emerald-700">
                      Seluruh data teks, nominal omzet, qty, tonase, status kehadiran, dan catatan tetap dipertahankan utuh.
                    </p>
                  </>
                ) : (
                  <>
                    <p className="mt-2 text-sm text-slate-700 leading-relaxed">
                      Tindakan ini akan menghapus <strong>permanen</strong> sebanyak{' '}
                      <strong className="text-red-700 font-mono">
                        {totalFilteredMonitoringRecords} data laporan
                      </strong>{' '}
                      (Absensi/Kunjungan, Laporan Harian, Sales Rep, Kolektor, &amp; Tidak Masuk Kerja beserta lampiran fotonya) pada rentang tanggal{' '}
                      <strong className="font-mono">
                        {formatDateID(startDate)} s.d. {formatDateID(endDate)}
                      </strong>{' '}
                      dari Database dan Storage.
                    </p>
                    <p className="mt-2 text-xs font-bold text-red-700">
                      Seluruh data yang dihapus tidak dapat dikembalikan. Jika hanya ingin mengosongkan ruang foto, gunakan tombol &quot;Hapus Foto&quot;.
                    </p>
                  </>
                )}
              </div>
            </div>

            <div className="mt-6 flex items-center gap-3">
              <button
                type="button"
                disabled={purging}
                onClick={() => setPurgeModalMode(null)}
                className="flex-1 min-h-[46px] rounded-xl border border-slate-300 bg-white text-sm font-bold text-slate-800 hover:bg-slate-100"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={purging}
                onClick={handleConfirmPurge}
                className={`flex-1 min-h-[46px] rounded-xl text-sm font-extrabold text-white disabled:opacity-60 ${
                  purgeModalMode === 'photos_only'
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-red-600 hover:bg-red-700'
                }`}
              >
                {purging
                  ? 'Menghapus...'
                  : purgeModalMode === 'photos_only'
                  ? 'Ya, Hapus Foto'
                  : 'Ya, Hapus Data'}
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmItemDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4">
          <div
            className={`w-full max-w-md rounded-2xl border-2 bg-white p-6 shadow-2xl ${
              confirmItemDelete.mode === 'photo' ? 'border-amber-500' : 'border-red-500'
            }`}
          >
            <div className="flex items-start gap-3">
              <div
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${
                  confirmItemDelete.mode === 'photo'
                    ? 'bg-amber-100 text-amber-700'
                    : 'bg-red-100 text-red-700'
                }`}
              >
                {confirmItemDelete.mode === 'photo' ? (
                  <ImageOff className="h-6 w-6" />
                ) : (
                  <Trash2 className="h-6 w-6" />
                )}
              </div>
              <div>
                <h3 className="text-base font-extrabold text-slate-950">
                  {confirmItemDelete.mode === 'photo'
                    ? 'Hapus Foto Laporan Ini?'
                    : 'Hapus Permanen Data Laporan Ini?'}
                </h3>
                {confirmItemDelete.mode === 'photo' ? (
                  <p className="mt-1.5 text-xs sm:text-sm text-slate-700 leading-relaxed">
                    Hanya <strong>{confirmItemDelete.photoCount} lampiran foto</strong> pada{' '}
                    <strong>{confirmItemDelete.label}</strong> yang akan dihapus dari Storage &amp; database.
                    Seluruh data teks, nominal, status, dan catatan tetap utuh.
                  </p>
                ) : (
                  <p className="mt-1.5 text-xs sm:text-sm text-slate-700 leading-relaxed">
                    Seluruh data laporan <strong>{confirmItemDelete.label}</strong> (beserta lampiran fotonya) akan dihapus permanen dari database dan tidak dapat dikembalikan.
                  </p>
                )}
              </div>
            </div>
            <div className="mt-5 flex items-center gap-3">
              <button
                type="button"
                disabled={deletingItemAction}
                onClick={() => setConfirmItemDelete(null)}
                className="flex-1 min-h-[42px] rounded-xl border border-slate-300 bg-white text-xs sm:text-sm font-bold text-slate-800 hover:bg-slate-100"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deletingItemAction}
                onClick={() => void handleConfirmItemDelete()}
                className={`flex-1 min-h-[42px] rounded-xl text-xs sm:text-sm font-extrabold text-white disabled:opacity-60 ${
                  confirmItemDelete.mode === 'photo'
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-red-600 hover:bg-red-700'
                }`}
              >
                {deletingItemAction
                  ? 'Menghapus...'
                  : confirmItemDelete.mode === 'photo'
                  ? 'Ya, Hapus Foto'
                  : 'Ya, Hapus Data'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: TAMBAH / EDIT CUSTOMER ==================== */}
      {customerModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-4 overflow-y-auto">
          <div className="w-full max-w-md max-h-[85vh] sm:max-h-[90vh] flex flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden my-auto">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-white shrink-0">
              <h3 className="text-lg font-extrabold text-slate-950">
                {editingCustomer ? 'Edit Customer' : 'Tambah Customer Baru'}
              </h3>
              <button
                type="button"
                disabled={savingCustomer}
                onClick={() => setCustomerModalOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 transition disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveCustomer} className="flex flex-col flex-1 min-h-0">
              <div className="overflow-y-auto px-6 py-4 space-y-3.5 flex-1">
                {customerModalError && (
                  <div className="rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-900">
                    {customerModalError}
                  </div>
                )}
                <div>
                  <label className="block text-xs font-bold text-slate-900">
                    Kode Customer (Opsional, otomatis jika kosong)
                  </label>
                  <input
                    type="text"
                    value={cCode}
                    onChange={(e) => setCCode(e.target.value)}
                    placeholder="CUST-001"
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 font-mono text-sm uppercase"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-900">
                    Nama Customer / Toko *
                  </label>
                  <input
                    type="text"
                    required
                    value={cName}
                    onChange={(e) => setCName(e.target.value)}
                    placeholder="Contoh: Toko Sembako Berkah"
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm font-medium"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-900">Nomor HP</label>
                  <input
                    type="tel"
                    value={cPhone}
                    onChange={(e) => setCPhone(e.target.value)}
                    placeholder="0812..."
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-900">Alamat</label>
                  <textarea
                    rows={2}
                    value={cAddress}
                    onChange={(e) => setCAddress(e.target.value)}
                    placeholder="Alamat toko / customer"
                    className="mt-1 w-full rounded-xl border border-slate-300 p-3 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-900">
                    Area / Wilayah {!isSuperAdmin && effectiveAreas.length > 0 ? '*' : ''}
                  </label>
                  <select
                    required={!isSuperAdmin && effectiveAreas.length > 0}
                    value={cAreaId}
                    onChange={(e) => {
                      setCAreaId(e.target.value);
                      setCSubAreaId('');
                    }}
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-semibold"
                  >
                    <option value="">-- Pilih Area Kerja --</option>
                    {effectiveAreas.map((a) => (
                      <option key={a.id} value={String(a.id)}>
                        {a.name}{!a.isActive ? ' (Nonaktif)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-900">
                    Sub Area / Zona Cakupan (Opsional)
                  </label>
                  <select
                    value={cSubAreaId}
                    disabled={!cAreaId}
                    onChange={(e) => setCSubAreaId(e.target.value)}
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-semibold disabled:bg-slate-100 disabled:text-slate-400"
                  >
                    <option value="">
                      {!cAreaId
                        ? '-- Pilih Area Terlebih Dahulu --'
                        : customerModalSubAreaCandidates.length === 0
                        ? '-- Tanpa Sub Area Khusus --'
                        : '-- Semua / Tidak Spesifik Sub Area --'}
                    </option>
                    {customerModalSubAreaCandidates.map((sa) => (
                      <option key={sa.id} value={String(sa.id)}>
                        {sa.name}
                        {sa.code ? ` (${sa.code})` : ''}
                        {!sa.isActive ? ' (Nonaktif)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-xs font-bold text-slate-900">Tipe Outlet</label>
                    <input
                      type="text"
                      list="admin-customer-outlet-types"
                      value={cOutletType}
                      onChange={(e) => setCOutletType(e.target.value)}
                      placeholder="Grosir / Retail"
                      className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-xs sm:text-sm"
                    />
                    <datalist id="admin-customer-outlet-types">
                      {CUSTOMER_OUTLET_TYPES.map((t) => (
                        <option key={t} value={t} />
                      ))}
                    </datalist>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-900">Termin (Hari)</label>
                    <input
                      type="number"
                      min={0}
                      max={3650}
                      value={cTerminDays}
                      onChange={(e) => setCTerminDays(e.target.value)}
                      placeholder="14"
                      className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 font-mono text-xs sm:text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-900">Limit Kredit (Rp)</label>
                    <input
                      type="number"
                      min={0}
                      value={cCreditLimit}
                      onChange={(e) => setCCreditLimit(e.target.value)}
                      placeholder="25000000"
                      className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3 font-mono text-xs sm:text-sm tabular-nums"
                    />
                  </div>
                </div>
                {editingCustomer && (
                  <label className="flex items-center gap-2 text-sm font-bold text-slate-800">
                    <input
                      type="checkbox"
                      checked={cActive}
                      onChange={(e) => setCActive(e.target.checked)}
                      className="h-4 w-4 accent-orange-600"
                    />
                    <span>Customer Aktif</span>
                  </label>
                )}
              </div>

              <div className="flex items-center gap-2.5 border-t border-slate-200 px-6 py-4 bg-slate-50 shrink-0">
                <button
                  type="button"
                  disabled={savingCustomer}
                  onClick={() => setCustomerModalOpen(false)}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-300 bg-white text-sm font-bold text-slate-700 hover:bg-slate-100 transition disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingCustomer}
                  className="flex-1 min-h-[44px] rounded-xl bg-orange-600 text-sm font-extrabold text-white hover:bg-orange-700 transition disabled:opacity-50 disabled:cursor-not-allowed shadow-sm"
                >
                  {savingCustomer ? 'Menyimpan...' : 'Simpan Customer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {confirmDeleteCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div className="flex items-center gap-2">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-red-100 text-red-700">
                  <Trash2 className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-950">
                    Hapus Customer
                  </h3>
                  <p className="text-xs text-slate-600">
                    Pemeriksaan relasi transaksi dilakukan otomatis sebelum menghapus.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={deletingCustomer}
                onClick={() => setConfirmDeleteCustomer(null)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-40"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="px-5 py-4 space-y-3 text-sm text-slate-700">
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs space-y-1">
                <div className="font-mono font-bold text-slate-950">
                  {confirmDeleteCustomer.code}
                </div>
                <div className="font-bold text-slate-900 text-sm">
                  {confirmDeleteCustomer.name}
                </div>
                {(confirmDeleteCustomer.areaName || confirmDeleteCustomer.subAreaName) && (
                  <div className="text-slate-600">
                    {[confirmDeleteCustomer.areaName, confirmDeleteCustomer.subAreaName]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                )}
                {confirmDeleteCustomer.phone && (
                  <div className="font-mono text-slate-600">
                    HP: {confirmDeleteCustomer.phone}
                  </div>
                )}
              </div>

              {deleteCustomerError ? (
                <div className="rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-900">
                  {deleteCustomerError}
                </div>
              ) : (
                <p className="text-xs text-slate-600">
                  Customer hanya dapat dihapus permanen jika belum memiliki faktur, laporan PO/Penawaran/NOO, maupun laporan penagihan. Jika masih dipakai transaksi, Anda akan diarahkan untuk menonaktifkannya.
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
              <button
                type="button"
                disabled={deletingCustomer}
                onClick={() => setConfirmDeleteCustomer(null)}
                className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-4 text-xs sm:text-sm font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              >
                Batal
              </button>
              {deleteCustomerNeedsDeactivate && confirmDeleteCustomer.isActive && (
                <button
                  type="button"
                  disabled={deletingCustomer}
                  onClick={handleDeactivateCustomerFromModal}
                  className="min-h-[40px] rounded-xl bg-amber-600 px-4 text-xs sm:text-sm font-extrabold text-white hover:bg-amber-700 disabled:opacity-50"
                >
                  {deletingCustomer ? 'Memproses...' : 'Nonaktifkan Saja'}
                </button>
              )}
              {!deleteCustomerNeedsDeactivate && (
                <button
                  type="button"
                  disabled={deletingCustomer}
                  onClick={handleConfirmDeleteCustomer}
                  className="min-h-[40px] rounded-xl bg-red-600 px-4 text-xs sm:text-sm font-extrabold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {deletingCustomer ? 'Menghapus...' : 'Hapus Permanen'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <CustomerImportModal
        isOpen={customerImportModalOpen}
        onClose={() => setCustomerImportModalOpen(false)}
        existingCustomers={customers}
        allowedAreas={effectiveAreas}
        allowedSubAreas={effectiveSubAreas}
        allAreas={areas}
        allSubAreas={subAreas}
        isSuperAdmin={isSuperAdmin}
        onImportSuccess={async ({ createdCount, updatedCount, skippedCount }) => {
          await loadAdminMasterData();
          window.dispatchEvent(new CustomEvent('pbs-customers-updated'));
          setFeedback({
            type: 'ok',
            text: `Import Excel selesai: ${createdCount} customer baru ditambahkan, ${updatedCount} diperbarui${
              skippedCount > 0 ? `, ${skippedCount} duplikat dilewati` : ''
            }.`,
          });
        }}
      />

      {/* ==================== MODAL: TAMBAH / EDIT INVOICE ==================== */}
      {invoiceModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-4 overflow-y-auto">
          <div className="w-full max-w-md max-h-[85vh] sm:max-h-[90vh] flex flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden my-auto">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-white shrink-0">
              <h3 className="text-lg font-extrabold text-slate-950">
                {editingInvoice ? 'Edit Invoice Tagihan' : 'Tambah Invoice Baru'}
              </h3>
              <button
                type="button"
                onClick={() => setInvoiceModalOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveInvoice} className="flex flex-col flex-1 min-h-0">
              <div className="overflow-y-auto px-6 py-4 space-y-3.5 flex-1">
                <div>
                  <label className="block text-xs font-bold text-slate-900">Customer *</label>
                  <select
                    required
                    disabled={Boolean(editingInvoice)}
                    value={iCustomerId}
                    onChange={(e) => setICustomerId(e.target.value)}
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-semibold disabled:bg-slate-100"
                  >
                    <option value="">-- Pilih Customer --</option>
                    {customers.map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        [{c.code}] {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-900">Nomor Invoice *</label>
                  <input
                    type="text"
                    required
                    value={iNumber}
                    onChange={(e) => setINumber(e.target.value)}
                    placeholder="INV-2026-001"
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 font-mono text-sm font-bold uppercase"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-900">
                      Total Tagihan (Rp) *
                    </label>
                    <input
                      type="number"
                      required
                      min={1}
                      value={iTotalAmount}
                      onChange={(e) => setITotalAmount(e.target.value)}
                      placeholder="2500000"
                      className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 font-mono text-sm font-bold"
                    />
                  </div>
                  {editingInvoice ? (
                    <div>
                      <label className="block text-xs font-bold text-slate-900">
                        Sudah Dibayar (Rp)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={iPaidAmount}
                        onChange={(e) => setIPaidAmount(e.target.value)}
                        className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 font-mono text-sm font-bold"
                      />
                    </div>
                  ) : (
                    <div>
                      <label className="block text-xs font-bold text-slate-900">Jatuh Tempo</label>
                      <input
                        type="date"
                        value={iDueDate}
                        onChange={(e) => setIDueDate(e.target.value)}
                        className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                      />
                    </div>
                  )}
                </div>

                {editingInvoice && (
                  <div>
                    <label className="block text-xs font-bold text-slate-900">Jatuh Tempo</label>
                    <input
                      type="date"
                      value={iDueDate}
                      onChange={(e) => setIDueDate(e.target.value)}
                      className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-slate-900">Catatan</label>
                  <input
                    type="text"
                    value={iNotes}
                    onChange={(e) => setINotes(e.target.value)}
                    placeholder="Keterangan tagihan (opsional)"
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2.5 border-t border-slate-200 px-6 py-4 bg-slate-50 shrink-0">
                <button
                  type="button"
                  onClick={() => setInvoiceModalOpen(false)}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-300 bg-white text-sm font-bold text-slate-700 hover:bg-slate-100 transition"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingInvoice}
                  className="flex-1 min-h-[44px] rounded-xl bg-orange-600 text-sm font-extrabold text-white hover:bg-orange-700 transition disabled:opacity-50 shadow-sm"
                >
                  {savingInvoice ? 'Menyimpan...' : 'Simpan Invoice'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== MODAL: UPLOAD / GANTI LOGO PERUSAHAAN ==================== */}
      {logoModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-lg font-extrabold text-slate-950">
                Upload / Ganti Logo Perusahaan
              </h3>
              <button
                type="button"
                onClick={() => setLogoModalOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Unggah logo resmi <strong>CV. Pangan Berkah Sentosa</strong> (PNG, JPG, WEBP, atau SVG, maks. 3MB). Logo langsung tampil di header semua halaman dan halaman Login.
            </p>

            <div className="mt-4 flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50 p-5">
              <div className="text-[11px] font-bold text-slate-500 mb-2">
                {logoPreviewDataUrl ? 'Preview Logo Baru' : 'Logo Aktif Saat Ini'}
              </div>
              <CompanyLogo
                size="lg"
                logoUrl={logoPreviewDataUrl || logoUrl}
              />
            </div>

            <input
              ref={logoFileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              onChange={handleLogoFileSelect}
              className="hidden"
            />

            <div className="mt-4 space-y-2.5">
              <button
                type="button"
                onClick={() => logoFileInputRef.current?.click()}
                className="flex w-full min-h-[46px] items-center justify-center gap-2 rounded-xl border-2 border-dashed border-orange-400 bg-orange-50/50 px-4 text-sm font-bold text-orange-800 hover:bg-orange-50"
              >
                <Upload className="h-4 w-4 text-orange-600" />
                <span>Pilih File Logo dari Perangkat</span>
              </button>

              <div className="flex items-center gap-2.5 pt-1">
                {logoUrl && (
                  <button
                    type="button"
                    disabled={savingLogo}
                    onClick={handleResetCompanyLogo}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 px-3.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Reset Default</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setLogoModalOpen(false)}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-300 text-sm font-bold text-slate-700 hover:bg-slate-100"
                >
                  Tutup
                </button>
                <button
                  type="button"
                  disabled={!logoPreviewDataUrl || savingLogo}
                  onClick={handleUploadCompanyLogo}
                  className="flex-1 min-h-[44px] rounded-xl bg-orange-600 text-sm font-extrabold text-white hover:bg-orange-700 disabled:opacity-50"
                >
                  {savingLogo ? 'Menyimpan...' : 'Simpan Logo'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: KELOLA LAMPIRAN FOTO FORM ADMIN ==================== */}
      {attachmentTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl max-h-[90vh] overflow-y-auto space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-lg font-extrabold text-slate-950">
                  Upload / Kelola Foto Lampiran Form
                </h3>
                <p className="mt-0.5 text-xs font-semibold text-orange-700">
                  {attachmentTarget.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAttachmentTarget(null)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Existing Admin Attachments */}
            <div className="space-y-2">
              <div className="text-xs font-extrabold text-slate-800">
                Lampiran Foto Tersimpan ({activeAttachments.length})
              </div>
              {activeAttachments.length === 0 ? (
                <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-500">
                  Belum ada foto lampiran tambahan dari Super Admin untuk form ini.
                </p>
              ) : (
                <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                  {activeAttachments.map((att) => (
                    <div
                      key={att.id}
                      className="flex items-center gap-3 rounded-xl border border-amber-300 bg-amber-50/40 p-2.5"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          onOpenPhoto({
                            url: att.photoUrl,
                            title: `Lampiran Admin · ${attachmentTarget.title}`,
                            subtitle: formatDateTimeWIB(att.createdAt),
                            notes: att.note || `Diunggah oleh ${att.uploadedByName}`,
                          })
                        }
                        className="h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-slate-300"
                      >
                        <img
                          src={att.photoUrl}
                          alt="Lampiran Admin"
                          className="h-full w-full object-cover"
                        />
                      </button>
                      <div className="min-w-0 flex-1 text-xs">
                        <div className="font-bold text-slate-900 truncate">
                          {att.note || 'Foto lampiran tambahan Admin'}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {formatDateTimeWIB(att.createdAt)} · {att.uploadedByName}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteAttachment(att.id)}
                        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-red-200 bg-white text-red-600 hover:bg-red-50"
                        title="Hapus lampiran"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Add New Attachments */}
            <div className="border-t border-slate-200 pt-4 space-y-3">
              <div className="text-xs font-extrabold text-slate-800">
                Tambah Foto Lampiran Baru (PNG / JPG / WEBP, maks. 5MB)
              </div>

              <input
                ref={attFileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                onChange={handleAttFileSelect}
                className="hidden"
              />

              <button
                type="button"
                onClick={() => attFileInputRef.current?.click()}
                className="flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl border-2 border-dashed border-orange-400 bg-orange-50/50 px-4 text-xs sm:text-sm font-bold text-orange-800 hover:bg-orange-50"
              >
                <Upload className="h-4 w-4 text-orange-600" />
                <span>Pilih 1 atau Lebih Foto dari Perangkat</span>
              </button>

              {attStagedFiles.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {attStagedFiles.map((f, idx) => (
                    <div
                      key={idx}
                      className="relative h-16 w-16 overflow-hidden rounded-xl border border-slate-300"
                    >
                      <img src={f.dataUrl} alt={f.name} className="h-full w-full object-cover" />
                      <button
                        type="button"
                        onClick={() =>
                          setAttStagedFiles((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="absolute right-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-red-600 text-white"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-800">
                  Catatan Lampiran (Opsional)
                </label>
                <input
                  type="text"
                  value={attNote}
                  onChange={(e) => setAttNote(e.target.value)}
                  placeholder="Contoh: Foto form revisi / bukti tambahan dari kantor"
                  className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3.5 text-sm text-slate-950 focus:border-orange-600 focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setAttachmentTarget(null)}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-300 text-sm font-bold text-slate-700 hover:bg-slate-100"
                >
                  Tutup
                </button>
                <button
                  type="button"
                  disabled={attStagedFiles.length === 0 || savingAtt}
                  onClick={handleUploadAttachments}
                  className="flex-1 min-h-[44px] rounded-xl bg-orange-600 text-sm font-extrabold text-white hover:bg-orange-700 disabled:opacity-50"
                >
                  {savingAtt
                    ? 'Mengunggah...'
                    : `Unggah (${attStagedFiles.length}) Foto`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* ==================== MODAL: TAMBAH / EDIT MASTER AREA ==================== */}
      {areaModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-extrabold text-slate-950">
                {editingArea ? 'Edit Master Area' : 'Tambah Master Area Baru'}
              </h3>
              <button
                type="button"
                onClick={() => setAreaModalOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveArea} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-900">
                  Kode Area (Opsional, e.g. BKS)
                </label>
                <input
                  type="text"
                  value={areaCode}
                  onChange={(e) => setAreaCode(e.target.value)}
                  placeholder="BKS"
                  className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 font-mono text-sm uppercase"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-900">
                  Nama Area / Wilayah *
                </label>
                <input
                  type="text"
                  required
                  value={areaName}
                  onChange={(e) => setAreaName(e.target.value)}
                  placeholder="Contoh: Bekasi"
                  className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm font-medium"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-900">
                  Cakupan / Keterangan (Opsional)
                </label>
                <textarea
                  rows={2}
                  value={areaDesc}
                  onChange={(e) => setAreaDesc(e.target.value)}
                  placeholder="Wilayah cakupan cabang atau gudang"
                  className="mt-1 w-full rounded-xl border border-slate-300 p-3 text-sm"
                />
              </div>

              {editingArea && (
                <label className="flex items-center gap-2 text-sm font-bold text-slate-800">
                  <input
                    type="checkbox"
                    checked={areaActive}
                    onChange={(e) => setAreaActive(e.target.checked)}
                    className="h-4 w-4 accent-orange-600"
                  />
                  <span>Area Aktif</span>
                </label>
              )}

              <div className="flex items-center gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setAreaModalOpen(false)}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-300 text-sm font-bold text-slate-700 hover:bg-slate-100"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingArea}
                  className="flex-1 min-h-[44px] rounded-xl bg-orange-600 text-sm font-extrabold text-white hover:bg-orange-700"
                >
                  {savingArea ? 'Menyimpan...' : 'Simpan Area'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* ==================== MODAL: MASTER SUB AREA ==================== */}
      {subAreaModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-extrabold text-slate-950">
                {editingSubArea ? 'Edit Master Sub Area' : 'Tambah Sub Area Baru'}
              </h3>
              <button
                type="button"
                onClick={() => setSubAreaModalOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveSubArea} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-900">
                  Area Induk / Wilayah *
                </label>
                <select
                  required
                  value={saAreaId}
                  onChange={(e) => setSaAreaId(e.target.value)}
                  className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-semibold"
                >
                  <option value="">-- Pilih Area Induk --</option>
                  {areas.map((a) => (
                    <option key={a.id} value={String(a.id)}>
                      {a.name}{!a.isActive ? ' (Nonaktif)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-900">
                  Kode Sub Area (Opsional, e.g. BKS-TMR)
                </label>
                <input
                  type="text"
                  value={saCode}
                  onChange={(e) => setSaCode(e.target.value)}
                  placeholder="BKS-TMR"
                  className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 font-mono text-sm uppercase"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-900">
                  Nama Sub Area *
                </label>
                <input
                  type="text"
                  required
                  value={saName}
                  onChange={(e) => setSaName(e.target.value)}
                  placeholder="Contoh: Bekasi Timur / Tambun"
                  className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm font-medium"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-900">
                  Cakupan / Keterangan (Opsional)
                </label>
                <textarea
                  rows={2}
                  value={saDesc}
                  onChange={(e) => setSaDesc(e.target.value)}
                  placeholder="Kecamatan, rayon pasar, atau koridor jalan"
                  className="mt-1 w-full rounded-xl border border-slate-300 p-3 text-sm"
                />
              </div>

              {editingSubArea && (
                <label className="flex items-center gap-2 text-sm font-bold text-slate-800">
                  <input
                    type="checkbox"
                    checked={saActive}
                    onChange={(e) => setSaActive(e.target.checked)}
                    className="h-4 w-4 accent-indigo-600"
                  />
                  <span>Sub Area Aktif</span>
                </label>
              )}

              <div className="flex items-center gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setSubAreaModalOpen(false)}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-300 text-sm font-bold text-slate-700 hover:bg-slate-100"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingSubArea}
                  className="flex-1 min-h-[44px] rounded-xl bg-indigo-600 text-sm font-extrabold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {savingSubArea ? 'Menyimpan...' : 'Simpan Sub Area'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== MODAL: KONFIRMASI HAPUS AREA ==================== */}
      {confirmDeleteArea && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md rounded-2xl border border-red-200 bg-white p-6 shadow-2xl space-y-4">
            <h3 className="text-lg font-extrabold text-slate-950">
              Hapus Master Area?
            </h3>
            <p className="text-sm text-slate-700">
              Anda yakin ingin menghapus area <span className="font-extrabold">{confirmDeleteArea.name}</span>? Data area yang dihapus tidak dapat dikembalikan.
            </p>
            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setConfirmDeleteArea(null)}
                className="flex-1 min-h-[42px] rounded-xl border border-slate-300 text-sm font-bold text-slate-700 hover:bg-slate-100"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deletingAreaId === confirmDeleteArea.id}
                onClick={handleConfirmDeleteArea}
                className="flex-1 min-h-[42px] rounded-xl bg-red-600 text-sm font-extrabold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {deletingAreaId === confirmDeleteArea.id ? 'Menghapus...' : 'Ya, Hapus Area'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: KONFIRMASI HAPUS SUB AREA ==================== */}
      {confirmDeleteSubArea && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md rounded-2xl border border-red-200 bg-white p-6 shadow-2xl space-y-4">
            <h3 className="text-lg font-extrabold text-slate-950">
              Hapus Sub Area?
            </h3>
            <p className="text-sm text-slate-700">
              Anda yakin ingin menghapus Sub Area <span className="font-extrabold">{confirmDeleteSubArea.name}</span>? Karyawan, customer/toko, dan riwayat transaksi tetap dipertahankan pada Area induk dengan sub area dilepas.
            </p>
            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setConfirmDeleteSubArea(null)}
                className="flex-1 min-h-[42px] rounded-xl border border-slate-300 text-sm font-bold text-slate-700 hover:bg-slate-100"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deletingSubAreaId === confirmDeleteSubArea.id}
                onClick={handleConfirmDeleteSubArea}
                className="flex-1 min-h-[42px] rounded-xl bg-red-600 text-sm font-extrabold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {deletingSubAreaId === confirmDeleteSubArea.id ? 'Menghapus...' : 'Ya, Hapus Sub Area'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: LAPORAN VERSI WHATSAPP ==================== */}
      {showWaReportModal && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/70 p-3 sm:p-6">
          <div className="my-4 w-full max-w-4xl">
            <WhatsAppReportPanel
              viewerRole={currentUser.role}
              viewerAreaName={currentUser.areaName}
              areas={effectiveAreas}
              subAreas={effectiveSubAreas}
              initialStartDate={startDate}
              initialEndDate={endDate}
              initialAreaId={waInitialAreaId || filterAreaId}
              initialSubAreaId={waInitialSubAreaId || filterSubAreaId}
              initialLeaderId={filterLeaderId}
              initialTransactionType={filterTransactionType}
              initialSortBy={sortBy}
              initialRecapMode={waInitialRecapMode}
              initialStoreDetailMode={waInitialStoreDetailMode}
              initialStoreSearch={waInitialStoreSearch}
              initialStoreSortBy={storeSortBy}
              onClose={() => setShowWaReportModal(false)}
              onFeedback={setFeedback}
            />
          </div>
        </div>
      )}

      {/* ==================== MODAL: PERSETUJUAN SAKIT / IZIN ATASAN ==================== */}
      <AbsenceApprovalModal
        report={absenceApprovalModal?.report ?? null}
        initialDecision={absenceApprovalModal?.initialDecision}
        onClose={() => setAbsenceApprovalModal(null)}
        onOpenPhoto={onOpenPhoto}
        onProcessed={async (decision, processedReport) => {
          setAbsenceApprovalModal(null);
          setFeedback({
            type: 'ok',
            text:
              decision === 'approved'
                ? `Pengajuan ${processedReport.absenceType} milik ${processedReport.userName || 'karyawan'} berhasil disetujui.`
                : `Pengajuan ${processedReport.absenceType} milik ${processedReport.userName || 'karyawan'} ditolak dengan alasan tercatat.`,
          });
          await loadMonitoring({ silent: true });
        }}
      />

    </div>
  );
};
