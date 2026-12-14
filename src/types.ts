export type UserRole =
  | 'Karyawan'
  | 'Leader/SPV'
  | 'Area Sales Manager'
  | 'Regional Sales Manager'
  | 'Nasional Sales Manager'
  | 'Super Admin';

export const USER_ROLE_OPTIONS: ReadonlyArray<{
  value: UserRole;
  label: string;
  shortLabel: string;
  rank: number;
}> = [
  { value: 'Karyawan', label: 'Karyawan', shortLabel: 'Karyawan', rank: 1 },
  { value: 'Leader/SPV', label: 'Leader/SPV', shortLabel: 'Leader/SPV', rank: 2 },
  {
    value: 'Area Sales Manager',
    label: 'Area Sales Manager (ASM)',
    shortLabel: 'ASM',
    rank: 3,
  },
  {
    value: 'Regional Sales Manager',
    label: 'Regional Sales Manager (RSM)',
    shortLabel: 'RSM',
    rank: 4,
  },
  {
    value: 'Nasional Sales Manager',
    label: 'Nasional Sales Manager (NSM)',
    shortLabel: 'NSM',
    rank: 5,
  },
  { value: 'Super Admin', label: 'Super Admin', shortLabel: 'Super Admin', rank: 6 },
];

export const EMPLOYEE_CATEGORIES = [
  'SPG/SPB',
  'Kolektor',
  'Event',
  'Sales Representatif',
  'Leader/SPV',
  'Area Sales Manager',
  'Regional Sales Manager',
  'Nasional Sales Manager',
  'Super Admin',
] as const;

export type EmployeeCategory = (typeof EMPLOYEE_CATEGORIES)[number] | 'SMD';

export const KARYAWAN_CATEGORY_OPTIONS: ReadonlyArray<{
  value: EmployeeCategory;
  label: string;
}> = [
  { value: 'Sales Representatif', label: 'Sales Representatif' },
  { value: 'SPG/SPB', label: 'SPG/SPB (Stay / SPG/SMD)' },
  { value: 'SMD', label: 'SMD (SPG/SMD Mobile)' },
  { value: 'Event', label: 'Event' },
  { value: 'Kolektor', label: 'Kolektor' },
];

export function getRoleRank(role?: string | null): number {
  switch (role) {
    case 'Super Admin':
    case 'Admin':
      return 6;
    case 'Nasional Sales Manager':
      return 5;
    case 'Regional Sales Manager':
      return 4;
    case 'Area Sales Manager':
      return 3;
    case 'Leader/SPV':
      return 2;
    default:
      return 1;
  }
}

export function getRoleDisplayLabel(role?: string | null): string {
  if (!role) return 'Karyawan';
  if (role === 'Admin') return 'Super Admin';
  const match = USER_ROLE_OPTIONS.find((opt) => opt.value === role);
  return match ? match.label : role;
}

export function getDefaultCategoryForRole(role: UserRole): EmployeeCategory {
  switch (role) {
    case 'Super Admin':
      return 'Super Admin';
    case 'Nasional Sales Manager':
      return 'Nasional Sales Manager';
    case 'Regional Sales Manager':
      return 'Regional Sales Manager';
    case 'Area Sales Manager':
      return 'Area Sales Manager';
    case 'Leader/SPV':
      return 'Leader/SPV';
    default:
      return 'Sales Representatif';
  }
}

export type DailyReportType = 'spg_stay' | 'spg_mobile' | 'event';

export type SalesRepSubType = 'penawaran' | 'po' | 'noo';

export type TransactionType = 'sell_in' | 'sell_out';

export type ReportTransactionType = TransactionType | 'mixed' | '';

export interface TransactionBreakdownMetrics {
  qty: number;
  amount: number;
  weightGrams: number;
  weightKg: number;
  weightTons: number;
}

export type AbsenceType = 'Libur' | 'Sakit' | 'Izin' | 'Cuti';

export type AttachmentTargetType =
  | 'attendance'
  | 'daily_report'
  | 'collection'
  | 'sales_rep'
  | 'absence';

export interface AdminAttachment {
  id: number;
  targetType: AttachmentTargetType;
  targetId: number;
  photoFilename: string;
  photoUrl: string;
  note: string;
  uploadedByName: string;
  createdAt: string;
}

export type CollectionVisitStatus =
  | 'Bayar Lunas'
  | 'Bayar Sebagian'
  | 'Janji Bayar'
  | 'Toko Tutup'
  | 'Gagal Tagih';

export type PaymentMethod = 'Tunai' | 'Transfer' | 'Giro' | 'QRIS';

export type CollectionReason =
  | ''
  | 'Pemilik Tidak Ada'
  | 'Dana Belum Siap'
  | 'Barang Bermasalah'
  | 'Toko Tutup';

export interface Area {
  id: number;
  code: string;
  name: string;
  description: string;
  isActive: boolean;
  userCount?: number;
  customerCount?: number;
  subAreaCount?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface SubArea {
  id: number;
  areaId: number;
  areaCode?: string;
  areaName?: string;
  code: string;
  name: string;
  description: string;
  isActive: boolean;
  userCount?: number;
  customerCount?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface User {
  id: number;
  fullName: string;
  phone: string;
  emailAlias: string;
  role: UserRole;
  employeeCategory: EmployeeCategory;
  leaderId: number | null;
  leaderName?: string | null;
  areaId?: number | null;
  areaName?: string | null;
  areaIds?: number[];
  subAreaId?: number | null;
  subAreaName?: string | null;
  isActive: boolean;
  createdAt?: string;
}

export interface VisitRecord {
  id: number;
  userId?: number;
  recordType: 'check_in' | 'check_out' | 'visit';
  dateKey: string;
  clientName: string;
  visitStatus: string;
  notes: string;
  lat: number;
  lng: number;
  accuracy: number | null;
  photoFilename: string;
  photoUrl: string;
  areaId?: number | null;
  areaName?: string | null;
  subAreaId?: number | null;
  subAreaName?: string | null;
  adminAttachments?: AdminAttachment[];
  capturedAt: string;
}

export interface Product {
  id: number;
  sku: string;
  name: string;
  category: string;
  unit: string;
  unitPrice: number;
  packsPerCarton: number | null;
  gramasiGrams?: number | null;
  isActive: boolean;
  createdAt?: string;
}

export interface SalesReport {
  id: number;
  productId: number;
  productSku: string;
  productName: string;
  productCategory: string;
  productUnit: string;
  quantity: number;
  orderUnit?: string;
  orderQty?: number | null;
  packsPerCarton?: number | null;
  gramasiGrams?: number | null;
  unitPrice: number;
  appliedUnitPrice: number;
  totalAmount: number;
  clientName: string;
  notes: string;
  reportedAt: string;
  dailyReportId?: number | null;
  sourceType?: string;
  transactionType?: TransactionType;
}

export interface DailyReportPhoto {
  id: number;
  photoKind: 'activity' | 'transaction_proof';
  photoFilename: string;
  photoUrl: string;
  capturedAt: string;
}

export interface DailyReportSalesItem {
  productId: number;
  productSku: string;
  productName: string;
  productUnit: string;
  baseUnit?: string;
  orderUnit?: 'pack' | 'ctn' | 'dus';
  packsPerCarton?: number | null;
  quantity: number;
  equivalentPacks?: number;
  gramasiGrams?: number | null;
  unitPrice: number;
  totalAmount: number;
  transactionType?: TransactionType;
}

export interface EventExpenseItem {
  name: string;
  amount: number;
}

export interface DailyReport {
  id: number;
  userId: number;
  userName?: string;
  userPhone?: string;
  userRole?: UserRole;
  employeeCategory?: EmployeeCategory;
  leaderName?: string | null;
  areaId?: number | null;
  areaName?: string | null;
  subAreaId?: number | null;
  subAreaName?: string | null;
  reportType: DailyReportType;
  dateKey: string;
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  clientName: string;
  visitStatus: string;
  offerNotes: string;
  notes: string;
  fieldNotes: string;
  eventName: string;
  targetSalesAmount: number;
  realizedSalesAmount: number;
  targetVisitors: number;
  realizedVisitors: number;
  expenses: EventExpenseItem[];
  totalExpense: number;
  obstacles: string;
  suggestions: string;
  totalQty: number;
  totalSalesAmount: number;
  transactionType?: ReportTransactionType;
  sellInQty?: number;
  sellInAmount?: number;
  sellInWeightKg?: number;
  sellInWeightTons?: number;
  sellOutQty?: number;
  sellOutAmount?: number;
  sellOutWeightKg?: number;
  sellOutWeightTons?: number;
  salesItems: DailyReportSalesItem[];
  photos: DailyReportPhoto[];
  adminAttachments?: AdminAttachment[];
  reportedAt: string;
  isRevised?: boolean;
  isLocked?: boolean;
  updatedAt?: string | null;
}

export interface SalesRepPhoto {
  photoFilename: string;
  photoUrl: string;
  capturedAt: string;
}

export interface SalesRepReport {
  id: number;
  userId: number;
  userName?: string;
  userPhone?: string;
  userRole?: UserRole;
  employeeCategory?: EmployeeCategory;
  leaderName?: string | null;
  areaId?: number | null;
  areaName?: string | null;
  subAreaId?: number | null;
  subAreaName?: string | null;
  subType: SalesRepSubType;
  transactionType?: TransactionType;
  dateKey: string;
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  clientName: string;
  offerNotes: string;
  offerStatus: string;
  followUpDate: string;
  poItems: DailyReportSalesItem[];
  poTotalQty: number;
  poTotalAmount: number;
  customerId?: number | null;
  customerCode?: string;
  customerPhone?: string;
  customerAddress?: string;
  customerAreaName?: string;
  customerSubAreaName?: string;
  outletName: string;
  outletAddress: string;
  outletOwner: string;
  outletPhone: string;
  outletType: string;
  outletPotential: string;
  notes: string;
  fieldNotes: string;
  photos: SalesRepPhoto[];
  adminAttachments?: AdminAttachment[];
  reportedAt: string;
  isRevised?: boolean;
  isLocked?: boolean;
  updatedAt?: string | null;
}

export interface AbsenceReport {
  id: number;
  userId: number;
  userName?: string;
  userPhone?: string;
  userRole?: UserRole;
  employeeCategory?: EmployeeCategory;
  leaderName?: string | null;
  areaId?: number | null;
  areaName?: string | null;
  subAreaId?: number | null;
  subAreaName?: string | null;
  absenceType: AbsenceType;
  startDate: string;
  endDate: string;
  reason: string;
  fieldNotes: string;
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  photoFilename: string;
  photoUrl: string;
  adminAttachments?: AdminAttachment[];
  dateKey: string;
  submittedAt: string;
  isRevised?: boolean;
  isLocked?: boolean;
  updatedAt?: string | null;
}

export interface Customer {
  id: number;
  code: string;
  name: string;
  phone: string;
  address: string;
  areaId?: number | null;
  areaName?: string | null;
  subAreaId?: number | null;
  subAreaName?: string | null;
  isActive: boolean;
  unpaidCount?: number;
  totalRemaining?: number;
  createdAt?: string;
}

export interface Invoice {
  id: number;
  customerId: number;
  customerName?: string;
  customerCode?: string;
  areaId?: number | null;
  areaName?: string | null;
  subAreaId?: number | null;
  subAreaName?: string | null;
  invoiceNumber: string;
  totalAmount: number;
  paidAmount: number;
  remainingAmount: number;
  dueDate: string;
  status: 'Belum Lunas' | 'Sebagian' | 'Lunas';
  notes: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface CollectionReport {
  id: number;
  userId: number;
  userName?: string;
  userPhone?: string;
  userRole?: UserRole;
  employeeCategory?: EmployeeCategory;
  leaderName?: string | null;
  areaId?: number | null;
  areaName?: string | null;
  subAreaId?: number | null;
  subAreaName?: string | null;
  customerId: number;
  customerName: string;
  invoiceId: number;
  invoiceNumber: string;
  invoiceTotal: number;
  visitStatus: CollectionVisitStatus;
  collectedAmount: number;
  remainingAmount: number;
  paymentMethod: PaymentMethod;
  promiseDate: string;
  reason: string;
  notes: string;
  fieldNotes: string;
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  photoFilename: string;
  photoUrl: string;
  adminAttachments?: AdminAttachment[];
  dateKey: string;
  visitedAt: string;
  isRevised?: boolean;
  isLocked?: boolean;
  updatedAt?: string | null;
}

export interface TargetProductInfo {
  id: number;
  name: string;
  sku: string;
  unit: string;
}

export interface ClosingStatus {
  todayKey: string;
  monthEndDateKey: string;
  monthLabel: string;
  daysRemaining: number;
  closingReminderDays: number;
  isClosingWindow: boolean;
}

export interface SpecificTargetProgress {
  id: number;
  period: 'harian' | 'mingguan' | 'bulanan';
  transactionType?: 'all' | 'sell_in' | 'sell_out';
  startDate: string;
  endDate: string;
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
  pctAmount: number | null;
  pctQty: number | null;
  pctTonnage?: number | null;
  shortfallAmount?: number;
  shortfallQty?: number;
  shortfallTons?: number;
  effectivePct?: number;
  isAchieved?: boolean;
  createdBy?: number | null;
}

export interface LeaderEmployeeTarget extends SpecificTargetProgress {
  userId: number;
  userName: string;
  userRole: UserRole;
  employeeCategory: EmployeeCategory;
}

export interface TargetsProgress {
  allowPriceAdjustment: boolean;
  closingStatus?: ClosingStatus;
  globalTarget: {
    period: 'harian' | 'mingguan' | 'bulanan';
    startDate: string;
    endDate: string;
    targetAmount: number;
    targetQty: number;
    targetTons?: number;
    teamActualAmount: number;
    teamActualQty: number;
    teamActualGrams?: number;
    teamActualKg?: number;
    teamActualTons?: number;
    myActualAmount: number;
    myActualQty: number;
    myActualGrams?: number;
    myActualKg?: number;
    myActualTons?: number;
    pct: number;
    pctTonnage?: number | null;
    shortfallAmount?: number;
    shortfallQty?: number;
    shortfallTons?: number;
    effectivePct?: number;
    isAchieved?: boolean;
  } | null;
  specificTargets: SpecificTargetProgress[];
}

export interface TargetEvaluationEmployee {
  userId: number;
  fullName: string;
  phone: string;
  role: UserRole;
  employeeCategory: EmployeeCategory;
  areaId: number | null;
  areaName: string;
  leaderName: string | null;
  hasTarget: boolean;
  targetCount: number;
  status: 'achieved' | 'not_achieved' | 'no_target';
  isClosingUrgent: boolean;
  effectivePct: number;
  totalTargetAmount: number;
  totalActualAmount: number;
  shortfallAmount: number;
  totalTargetQty: number;
  totalActualQty: number;
  shortfallQty: number;
  totalTargetTons: number;
  totalActualTons: number;
  totalActualKg: number;
  shortfallTons: number;
  sellInAmount?: number;
  sellInQty?: number;
  sellInKg?: number;
  sellInTons?: number;
  sellOutAmount?: number;
  sellOutQty?: number;
  sellOutKg?: number;
  sellOutTons?: number;
  targets: SpecificTargetProgress[];
}

export interface TargetEvaluationResponse {
  periodFilter: 'all' | 'harian' | 'mingguan' | 'bulanan';
  transactionTypeFilter?: 'all' | 'sell_in' | 'sell_out';
  areaLabel: string;
  categoryLabel: string;
  leaderAreaMissing?: boolean;
  closingStatus: ClosingStatus;
  globalSummary: {
    hasTarget: boolean;
    period: 'harian' | 'mingguan' | 'bulanan';
    startDate: string;
    endDate: string;
    targetAmount: number;
    targetQty: number;
    targetTons: number;
    actualAmount: number;
    actualQty: number;
    actualKg: number;
    actualTons: number;
    sellInAmount?: number;
    sellInQty?: number;
    sellInKg?: number;
    sellInTons?: number;
    sellOutAmount?: number;
    sellOutQty?: number;
    sellOutKg?: number;
    sellOutTons?: number;
    shortfallAmount: number;
    shortfallQty: number;
    shortfallTons: number;
    pctAmount: number | null;
    pctQty: number | null;
    pctTonnage: number | null;
    effectivePct: number;
    isAchieved: boolean;
  };
  counts: {
    all: number;
    achieved: number;
    notAchieved: number;
    noTarget: number;
  };
  employees: TargetEvaluationEmployee[];
}

export interface MyTodayResponse {
  dateKey: string;
  visits: VisitRecord[];
  sales: SalesReport[];
  dailyReports: DailyReport[];
  salesRepReports: SalesRepReport[];
  collectionReports: CollectionReport[];
  absenceReports: AbsenceReport[];
  salesSummary: {
    totalQty: number;
    totalAmount: number;
    totalWeightGrams?: number;
    totalWeightKg?: number;
    totalWeightTons?: number;
    sellIn?: TransactionBreakdownMetrics;
    sellOut?: TransactionBreakdownMetrics;
  };
  collectionSummary: {
    count: number;
    totalCollected: number;
    totalRemaining: number;
  };
  targets: TargetsProgress;
}

export interface LeaderTeamMember {
  id: number;
  fullName: string;
  phone: string;
  role: UserRole;
  employeeCategory: EmployeeCategory;
  areaId?: number | null;
  areaName?: string | null;
  lastLat: number | null;
  lastLng: number | null;
  lastAccuracy: number | null;
  lastGpsAt: string | null;
  lastStatusLabel: string | null;
  checkInTime: string | null;
  checkOutTime: string | null;
  visits: Array<{
    id: number;
    recordType: 'check_in' | 'check_out' | 'visit';
    clientName: string;
    visitStatus: string;
    notes: string;
    lat: number;
    lng: number;
    photoUrl: string;
    adminAttachments?: AdminAttachment[];
    capturedAt: string;
  }>;
  sales: Array<{
    id: number;
    productName: string;
    productUnit: string;
    quantity: number;
    orderUnit?: string;
    orderQty?: number | null;
    packsPerCarton?: number | null;
    gramasiGrams?: number | null;
    totalAmount: number;
    clientName: string;
    reportedAt: string;
    transactionType?: TransactionType;
  }>;
  dailyReports: DailyReport[];
  salesRepReports: SalesRepReport[];
  collectionReports: CollectionReport[];
  absenceReports: AbsenceReport[];
  salesSummary: {
    totalQty: number;
    totalAmount: number;
    totalWeightGrams?: number;
    totalWeightKg?: number;
    totalWeightTons?: number;
    sellIn?: TransactionBreakdownMetrics;
    sellOut?: TransactionBreakdownMetrics;
  };
  collectionSummary: {
    count: number;
    totalCollected: number;
    totalRemaining: number;
  };
  specificTargets: SpecificTargetProgress[];
}

export interface LivePin {
  userId: number;
  fullName: string;
  role: UserRole;
  employeeCategory?: EmployeeCategory;
  phone: string;
  leaderName: string | null;
  areaId?: number | null;
  areaName?: string | null;
  lat: number;
  lng: number;
  accuracy: number | null;
  lastGpsAt: string | null;
  lastStatusLabel: string;
  lastPhotoUrl: string | null;
  lastPhotoCapturedAt: string | null;
  checkedInToday: boolean;
}

export interface MonitoringRecord {
  id: number;
  userId: number;
  userName: string;
  userPhone: string;
  userRole: UserRole;
  employeeCategory?: EmployeeCategory;
  leaderName: string | null;
  areaId?: number | null;
  areaName?: string | null;
  subAreaId?: number | null;
  subAreaName?: string | null;
  recordType: 'check_in' | 'check_out' | 'visit';
  dateKey: string;
  clientName: string;
  visitStatus: string;
  notes: string;
  lat: number;
  lng: number;
  accuracy: number | null;
  photoFilename: string;
  photoUrl: string;
  adminAttachments?: AdminAttachment[];
  capturedAt: string;
  checkInTime: string | null;
  checkOutTime: string | null;
  checkInPhotoUrl: string | null;
  checkOutPhotoUrl: string | null;
  salesQty: number;
  salesAmount: number;
  salesDetailText: string;
}

export type MonitoringSortBy =
  | 'latest'
  | 'name_asc'
  | 'name_desc'
  | 'sales_desc'
  | 'sales_asc'
  | 'activity_desc'
  | 'activity_asc';

export const MONITORING_SORT_OPTIONS: ReadonlyArray<{
  value: MonitoringSortBy;
  label: string;
}> = [
  { value: 'latest', label: 'Waktu Terbaru (Default)' },
  { value: 'name_asc', label: 'Nama Karyawan (A – Z)' },
  { value: 'name_desc', label: 'Nama Karyawan (Z – A)' },
  { value: 'sales_desc', label: 'Omzet Penjualan Tertinggi ke Terendah' },
  { value: 'sales_asc', label: 'Omzet Penjualan Terendah ke Tertinggi' },
  { value: 'activity_desc', label: 'Jumlah Laporan / Aktivitas Terbanyak' },
  { value: 'activity_asc', label: 'Jumlah Laporan / Aktivitas Terendah' },
];

export interface MonitoringEmployeeSummaryRow {
  userId: number;
  userName: string;
  userRole: UserRole;
  employeeCategory: EmployeeCategory;
  leaderName: string | null;
  areaId: number | null;
  areaName: string | null;
  subAreaId?: number | null;
  subAreaName?: string | null;
  activityCount: number;
  attendanceCount: number;
  dailyReportCount: number;
  salesRepReportCount: number;
  collectionReportCount: number;
  absenceReportCount: number;
  totalSalesAmount: number;
  totalSalesQty: number;
  totalWeightGrams: number;
  totalWeightKg: number;
  totalWeightTons: number;
  sellInAmount: number;
  sellOutAmount: number;
  totalCollectedAmount: number;
  latestActivityAt: string | null;
}

export interface AdminMonitoringResponse {
  scopeDescription?: string;
  missingScope?: boolean;
  sortBy?: MonitoringSortBy;
  periodDays?: number;
  scopeUsers?: User[];
  scopeLeaders?: User[];
  scopeAreas?: Area[];
  scopeSubAreas?: SubArea[];
  areaSummary?: AreaRecapSummaryItem[];
  storeSummary?: StoreRecapSummaryItem[];
  summary: {
    checkedInToday: number;
    totalFieldUsers: number;
    completedVisits: number;
    totalSalesQty: number;
    totalSalesAmount: number;
    totalDailyReports: number;
    totalSalesRepReports: number;
    totalPoAmount: number;
    totalWeightGrams?: number;
    totalWeightKg?: number;
    totalWeightTons?: number;
    sellIn?: TransactionBreakdownMetrics;
    sellOut?: TransactionBreakdownMetrics;
    totalAbsenceReports: number;
    totalCollectionCount: number;
    totalCollectedAmount: number;
    totalCollectionRemaining: number;
    globalTarget: TargetsProgress['globalTarget'];
  };
  livePins: LivePin[];
  employeeSummary?: MonitoringEmployeeSummaryRow[];
  records: MonitoringRecord[];
  dailyReports: DailyReport[];
  salesRepReports: SalesRepReport[];
  collectionReports: CollectionReport[];
  absenceReports: AbsenceReport[];
  salesRows: Array<{
    id: number;
    userId: number;
    userName: string;
    areaName?: string | null;
    dateKey: string;
    productSku: string;
    productName: string;
    productUnit: string;
    quantity: number;
    orderUnit?: string;
    orderQty?: number | null;
    packsPerCarton?: number | null;
    appliedUnitPrice: number;
    totalAmount: number;
    clientName: string;
    reportedAt: string;
    sourceType?: string;
    transactionType?: TransactionType;
  }>;
}

export interface LightboxPhoto {
  url: string;
  title: string;
  subtitle?: string;
  notes?: string;
  lat?: number;
  lng?: number;
}

export type AnnouncementPriority = 'Normal' | 'Penting' | 'Mendesak';

export interface Announcement {
  id: number;
  title: string;
  content: string;
  priority: AnnouncementPriority;
  isPinned: boolean;
  isActive: boolean;
  authorName: string;
  createdAt: string;
  updatedAt: string;
}

export type AttendanceRecapScopeMode = 'all' | 'single' | 'multiple';

export interface AttendanceRecapEmployeeOption {
  id: number;
  fullName: string;
  phone: string;
  role: UserRole;
  employeeCategory: EmployeeCategory;
  areaId: number | null;
  areaName: string;
  subAreaId?: number | null;
  subAreaName?: string;
}

export interface AttendanceRecapSummaryRow {
  no: number;
  userId: number;
  fullName: string;
  phone: string;
  role: UserRole;
  employeeCategory: EmployeeCategory;
  areaId: number | null;
  areaName: string;
  subAreaId?: number | null;
  subAreaName?: string;
  totalMasukKerja: number;
  totalLibur: number;
  totalSakit: number;
  totalIzin: number;
  totalCuti: number;
}

export interface AttendanceDailyLogRow {
  no: number;
  dateKey: string;
  userId: number;
  fullName: string;
  role: UserRole;
  employeeCategory: EmployeeCategory;
  areaName: string;
  subAreaName?: string;
  checkInTime: string | null;
  checkOutTime: string | null;
  statusLabel: string;
  notes: string;
}

export interface AttendanceRecapResponse {
  startDate: string;
  endDate: string;
  scopeMode: AttendanceRecapScopeMode;
  scopeDescription: string;
  areaLabel: string;
  categoryLabel: string;
  leaderAreaMissing?: boolean;
  availableEmployees: AttendanceRecapEmployeeOption[];
  summaryRows: AttendanceRecapSummaryRow[];
  dailyLogs: AttendanceDailyLogRow[];
  totals: {
    totalMasukKerja: number;
    totalLibur: number;
    totalSakit: number;
    totalIzin: number;
    totalCuti: number;
  };
}

export type TransactionFilter = 'all' | 'sell_in' | 'sell_out';
export type QuickPeriodMode = 'today' | 'weekly' | 'monthly' | 'yearly' | 'custom';
export type AreaViewMode = 'comparison' | 'detail';
export type StoreSortBy =
  | 'sales_desc'
  | 'sales_asc'
  | 'qty_desc'
  | 'weight_desc'
  | 'visits_desc'
  | 'name_asc';

export const STORE_SORT_OPTIONS: ReadonlyArray<{
  value: StoreSortBy;
  label: string;
}> = [
  { value: 'sales_desc', label: 'Omzet Tertinggi ke Terendah' },
  { value: 'sales_asc', label: 'Omzet Terendah ke Tertinggi' },
  { value: 'qty_desc', label: 'Qty Terbanyak (Pack/Ctn)' },
  { value: 'weight_desc', label: 'Tonase Terbanyak (Kg/Ton)' },
  { value: 'visits_desc', label: 'Kunjungan / Laporan Terbanyak' },
  { value: 'name_asc', label: 'Nama Toko (A – Z)' },
];

export type WhatsAppRecapMode = 'area' | 'store' | 'group' | 'person' | 'combined';
export type WhatsAppStoreDetailMode = 'summary' | 'detail';
export type WhatsAppDetailMode = 'attendance' | 'sales' | 'both';
export type WhatsAppGroupBy = 'area' | 'category' | 'leader';

export interface WhatsAppSalesMetricBucket {
  amount: number;
  packQty: number;
  ctnOrderQty: number;
  packOrderQty: number;
  weightGrams: number;
  weightKg: number;
  weightTons: number;
}

export interface AreaRecapSummaryItem {
  areaId: number | null;
  areaCode: string;
  areaName: string;
  subAreaId?: number | null;
  subAreaCode?: string;
  subAreaName?: string;
  memberCount: number;
  hadirMembers: number;
  izinSakitCutiMembers: number;
  liburMembers: number;
  alphaMembers: number;
  hadirDays: number;
  izinDays: number;
  sakitDays: number;
  cutiDays: number;
  liburDays: number;
  izinSakitCutiDays: number;
  alphaDays: number;
  attendancePct: number;
  sellIn: WhatsAppSalesMetricBucket;
  sellOut: WhatsAppSalesMetricBucket;
  totalAmount: number;
  totalPackQty: number;
  totalCtnOrderQty: number;
  totalPackOrderQty: number;
  totalWeightGrams: number;
  totalWeightKg: number;
  totalWeightTons: number;
  collectionCount: number;
  totalCollectedAmount: number;
  totalCollectionRemaining: number;
  targetAmount: number;
  targetTons: number;
  targetActualAmount: number;
  targetActualTons: number;
  targetPctAmount: number | null;
  targetPctTonnage: number | null;
  targetAchievementPct: number | null;
  targetSourceLabel: string;
}

export interface StoreRecapSummaryItem {
  storeKey: string;
  customerId: number | null;
  customerCode: string;
  storeName: string;
  customerPhone: string;
  customerAddress: string;
  areaId: number | null;
  areaName: string;
  subAreaId?: number | null;
  subAreaName?: string | null;
  visitCount: number;
  attendanceVisitCount: number;
  dailyReportCount: number;
  salesRepReportCount: number;
  collectionVisitCount: number;
  lastVisitAt: string | null;
  lastVisitDateKey: string | null;
  handledByUsers: Array<{
    userId: number;
    fullName: string;
    employeeCategory: EmployeeCategory;
  }>;
  sellIn: WhatsAppSalesMetricBucket;
  sellOut: WhatsAppSalesMetricBucket;
  totalAmount: number;
  totalPackQty: number;
  totalCtnOrderQty: number;
  totalPackOrderQty: number;
  totalWeightGrams: number;
  totalWeightKg: number;
  totalWeightTons: number;
  totalInvoiceAmount: number;
  totalCollectedAmount: number;
  totalRemainingAmount: number;
  collectionCount: number;
  latestPaymentStatus: string;
  latestPaymentAt: string | null;
}

export interface WhatsAppEmployeeReportItem {
  userId: number;
  fullName: string;
  phone: string;
  role: UserRole;
  employeeCategory: EmployeeCategory;
  areaId: number | null;
  areaName: string;
  subAreaId?: number | null;
  subAreaName?: string;
  leaderName: string | null;
  // Attendance breakdown
  daysHadir: number;
  daysIzin: number;
  daysSakit: number;
  daysCuti: number;
  daysLibur: number;
  daysAlpha: number;
  attendancePct: number;
  latestStatusLabel: string;
  firstCheckInTime: string | null;
  lastActivityTime: string | null;
  lastLocation: string;
  lastNote: string;
  // Sales & collection breakdown
  sellIn: WhatsAppSalesMetricBucket;
  sellOut: WhatsAppSalesMetricBucket;
  totalAmount: number;
  totalPackQty: number;
  totalCtnOrderQty: number;
  totalPackOrderQty: number;
  totalWeightGrams: number;
  totalWeightKg: number;
  totalWeightTons: number;
  collectionCount: number;
  totalCollectedAmount: number;
  activityCount: number;
  hideGlobalTarget: boolean;
  targetSummary: {
    period: 'harian' | 'mingguan' | 'bulanan';
    scopeLabel: string;
    targetAmount: number;
    actualAmount: number;
    pctAmount: number | null;
    targetTons: number;
    actualTons: number;
    pctTonnage: number | null;
    isAchieved: boolean;
  } | null;
}

export interface WhatsAppGroupReportItem {
  groupKey: string;
  groupLabel: string;
  memberCount: number;
  hadirMembers: number;
  izinSakitCutiMembers: number;
  liburMembers: number;
  alphaMembers: number;
  hadirDays: number;
  izinDays: number;
  sakitDays: number;
  cutiDays: number;
  liburDays: number;
  alphaDays: number;
  attendancePct: number;
  sellIn: WhatsAppSalesMetricBucket;
  sellOut: WhatsAppSalesMetricBucket;
  totalAmount: number;
  totalPackQty: number;
  totalCtnOrderQty: number;
  totalPackOrderQty: number;
  totalWeightKg: number;
  totalWeightTons: number;
  collectionCount: number;
  totalCollectedAmount: number;
  targetAmount?: number;
  targetTons?: number;
  targetAchievementPct?: number | null;
  members: WhatsAppEmployeeReportItem[];
}

export interface WhatsAppReportResponse {
  startDate: string;
  endDate: string;
  periodText: string;
  totalDays: number;
  recapMode: WhatsAppRecapMode;
  storeDetailMode?: WhatsAppStoreDetailMode;
  storeSortBy?: StoreSortBy;
  storeSearch?: string;
  detailMode: WhatsAppDetailMode;
  groupBy: WhatsAppGroupBy;
  transactionTypeFilter: TransactionFilter;
  sortBy: MonitoringSortBy;
  scopeDescription: string;
  areaLabel: string;
  subAreaLabel?: string;
  categoryLabel: string;
  leaderAreaMissing?: boolean;
  availableEmployees: AttendanceRecapEmployeeOption[];
  attendanceSummary: {
    totalTeamMembers: number;
    totalDays: number;
    hadirMembers: number;
    izinSakitCutiMembers: number;
    liburMembers: number;
    alphaMembers: number;
    hadirDays: number;
    izinDays: number;
    sakitDays: number;
    cutiDays: number;
    liburDays: number;
    izinSakitCutiDays: number;
    alphaDays: number;
    attendancePct: number;
  };
  salesSummary: {
    sellIn: WhatsAppSalesMetricBucket;
    sellOut: WhatsAppSalesMetricBucket;
    totalAmount: number;
    totalPackQty: number;
    totalCtnOrderQty: number;
    totalPackOrderQty: number;
    totalWeightGrams: number;
    totalWeightKg: number;
    totalWeightTons: number;
    collectionCount: number;
    totalCollectedAmount: number;
  };
  areaSummary?: AreaRecapSummaryItem[];
  storeSummary?: StoreRecapSummaryItem[];
  groups: WhatsAppGroupReportItem[];
  employees: WhatsAppEmployeeReportItem[];
  whatsappText: string;
}

export interface SimulationRoleEmployeeRecapItem {
  userId: number;
  fullName: string;
  phone: string;
  role: UserRole;
  employeeCategory: EmployeeCategory;
  areaId: number | null;
  areaName: string;
  subAreaId?: number | null;
  subAreaName?: string;
  leaderName: string | null;
  daysHadir: number;
  daysIzin: number;
  daysSakit: number;
  daysCuti: number;
  daysLibur: number;
  daysAlpha: number;
  attendancePct: number;
  sellIn: WhatsAppSalesMetricBucket;
  sellOut: WhatsAppSalesMetricBucket;
  totalAmount: number;
  totalPackQty: number;
  totalCtnOrderQty: number;
  totalPackOrderQty: number;
  totalWeightKg: number;
  totalWeightTons: number;
  collectionCount: number;
  totalCollectedAmount: number;
  totalInvoiceAmount: number;
  totalRemainingAmount: number;
  targetSummary: WhatsAppEmployeeReportItem['targetSummary'];
  roleMetrics: {
    reportCount: number;
    visitCount: number;
    photoCount: number;
    poCount: number;
    offerCount: number;
    nooCount: number;
    eventVisitors: number;
    eventTargetVisitors: number;
    eventExpense: number;
    latestClientName: string;
    latestStatus: string;
    sampleHighlight: string;
    downlineCount?: number;
    teamSellInAmount?: number;
    teamSellOutAmount?: number;
    teamTotalAmount?: number;
    teamCollectedAmount?: number;
    teamAttendancePct?: number;
  };
}

export interface SimulationSubPeriodBreakdownItem {
  key: string;
  label: string;
  startDate: string;
  endDate: string;
  attendancePct: number;
  sellInAmount: number;
  sellOutAmount: number;
  totalAmount: number;
  totalWeightTons: number;
  totalCollectedAmount: number;
  visitCount: number;
}

export interface DummySimulationPeriodPreview {
  key: 'weekly' | 'monthly' | 'yearly';
  label: string;
  startDate: string;
  endDate: string;
  areaSummary: AreaRecapSummaryItem[];
  storeSummary: StoreRecapSummaryItem[];
  roleRecaps: SimulationRoleEmployeeRecapItem[];
  subPeriods?: SimulationSubPeriodBreakdownItem[];
  attendanceSummary: WhatsAppReportResponse['attendanceSummary'];
  salesSummary: WhatsAppReportResponse['salesSummary'];
  whatsappText: string;
  whatsappTextStore?: string;
  whatsappTextTeam?: string;
}

export interface DummySimulationResult {
  message: string;
  seededCounts: {
    areasCreatedOrUpdated: number;
    subAreasCreatedOrUpdated?: number;
    usersCreatedOrUpdated: number;
    customers?: number;
    invoices?: number;
    attendanceVisits: number;
    absenceReports: number;
    salesReports: number;
    dailyReports: number;
    dailyReportPhotos?: number;
    salesRepReports: number;
    collectionReports: number;
    targets: number;
  };
  previews: {
    weekly: DummySimulationPeriodPreview;
    monthly: DummySimulationPeriodPreview;
    yearly: DummySimulationPeriodPreview;
  };
}


