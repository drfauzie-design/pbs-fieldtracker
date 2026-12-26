import { getSupabaseClient, getSupabaseRestConfig } from './supabaseClient';
import {
  ApiError,
  isNetworkOrTimeoutError,
  toSupabaseHttpStatus,
} from '../utils/apiError';
import {
  getJakartaDateKey,
  uploadDataUrlToStorage,
  uploadDataUrlWithPublicUrl,
  deletePhotoObjectsFromStorage,
  getActivePhotoStorageProvider,
  resolveStorageUrl,
  gramsToKg,
  gramsToTons,
} from './supabaseHelpers';
import { AbsenceApprovalStatus, getRoleRank, requiresAbsenceApproval } from '../types';
import {
  buildCustomerNameAreaSubKey,
  countGroupedLogicalAttendanceVisits,
  normalizeCustomerPhoneComparable,
} from '../utils/format';
import { buildWhatsAppMonitoringReportText } from '../utils/whatsappReport';
import {
  handleFieldModulesRoute,
  isAnnouncementVisibleToEmployees,
  loadAllLeaderSpgDailyReports,
  loadAnnouncementApprovalMetaMap,
  loadSpgSmdChecklistMap,
  mapAnnouncementWithApproval,
  persistSpgSmdChecklist,
  removeSpgSmdChecklistMeta,
  resolveSpgSmdChecklistFromRow,
  sanitizeSpgSmdChecklist,
} from './fieldModulesApi';

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw !== 'string') return raw as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function removeStoragePhotoPaths(supabase: any, rawValues: unknown[]): Promise<number> {
  const res = await deletePhotoObjectsFromStorage(supabase, rawValues);
  return Math.max(res.supabaseRemovedCount, res.r2RemovedCount, res.attemptedCount);
}

function collectPhotosJsonPaths(photosJson: unknown): string[] {
  const arr = safeJsonParse<any[]>(photosJson, []);
  if (!Array.isArray(arr)) return [];
  const out: string[] = [];
  for (const ph of arr) {
    if (typeof ph === 'string') {
      out.push(ph);
    } else if (ph && typeof ph === 'object') {
      if (ph.photoFilename) out.push(String(ph.photoFilename));
      if (ph.filename) out.push(String(ph.filename));
      if (ph.photoUrl) out.push(String(ph.photoUrl));
    }
  }
  return out;
}

const DEFAULT_STORAGE_QUOTA_MB = 1000;
const STORAGE_WARNING_THRESHOLD_PCT = 75;
const STORAGE_CRITICAL_THRESHOLD_PCT = 90;
const FALLBACK_ESTIMATE_BYTES_PER_PHOTO = 52 * 1024;
const PHOTO_STORAGE_FOLDERS = [
  '',
  'visit-photos',
  'daily-photos',
  'sales-rep-photos',
  'collection-photos',
  'absence-photos',
  'attachments',
  'spreading-photos',
  'noo-photos',
  'event-photos',
  'branding',
];

function parseStorageQuotaMb(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_STORAGE_QUOTA_MB;
  return Math.max(50, Math.min(102400, Math.round(n)));
}

async function computeStorageUsageStatus(
  supabase: any,
  rawQuotaValue: unknown
): Promise<{
  usedBytes: number;
  usedMb: number;
  quotaMb: number;
  usagePct: number;
  totalPhotos: number;
  source: 'storage_bucket' | 'db_estimate';
  warningThresholdPct: number;
  criticalThresholdPct: number;
  status: 'normal' | 'warning' | 'critical';
}> {
  const quotaMb = parseStorageQuotaMb(rawQuotaValue);

  // 1. Inspect Supabase Storage 'photos' bucket across all known folders for actual file sizes
  let bucketBytes = 0;
  let bucketFiles = 0;

  try {
    const folderResults = await Promise.all(
      PHOTO_STORAGE_FOLDERS.map(async (folder) => {
        let folderBytes = 0;
        let folderCount = 0;
        let offset = 0;
        const pageSize = 1000;
        for (let page = 0; page < 5; page++) {
          const { data, error } = await supabase.storage
            .from('photos')
            .list(folder, { limit: pageSize, offset });
          if (error || !Array.isArray(data) || data.length === 0) break;
          for (const entry of data) {
            // Folders have no id/metadata.size; only count real file objects
            const sizeVal = Number(entry?.metadata?.size ?? 0);
            const isFile = Boolean(entry?.id) || sizeVal > 0 || (entry?.name && /\.[a-z0-9]{2,5}$/i.test(entry.name));
            if (isFile) {
              folderCount += 1;
              folderBytes += Number.isFinite(sizeVal) && sizeVal > 0 ? sizeVal : FALLBACK_ESTIMATE_BYTES_PER_PHOTO;
            }
          }
          if (data.length < pageSize) break;
          offset += pageSize;
        }
        return { folderBytes, folderCount };
      })
    );
    for (const r of folderResults) {
      bucketBytes += r.folderBytes;
      bucketFiles += r.folderCount;
    }
  } catch {
    // Fall through to DB reference estimation below
  }

  // 2. Fallback / R2-aware accounting: count photo references across DB tables when Storage listing
  // returns 0 OR when Cloudflare R2 is active (so R2-hosted photos are counted in storage alerts too).
  let usedBytes = bucketBytes;
  let totalPhotos = bucketFiles;
  let source: 'storage_bucket' | 'db_estimate' = 'storage_bucket';
  const usingR2 = getActivePhotoStorageProvider() === 'r2';

  if (bucketFiles === 0 || usingR2) {
    try {
      const queries: PromiseLike<any>[] = [
        supabase.from('attendance_visits').select('id', { count: 'exact', head: true }).not('photo_filename', 'is', null).neq('photo_filename', ''),
        supabase.from('daily_report_photos').select('id', { count: 'exact', head: true }).not('photo_filename', 'is', null).neq('photo_filename', ''),
        supabase.from('sales_rep_reports').select('photos_json').not('photos_json', 'is', null),
        supabase.from('collection_reports').select('id', { count: 'exact', head: true }).not('photo_filename', 'is', null).neq('photo_filename', ''),
        supabase.from('absence_reports').select('id', { count: 'exact', head: true }).not('photo_filename', 'is', null).neq('photo_filename', ''),
        supabase.from('report_attachments').select('id', { count: 'exact', head: true }).not('photo_filename', 'is', null).neq('photo_filename', ''),
        supabase.from('noo_outlets').select('id', { count: 'exact', head: true }).not('photo_filename', 'is', null).neq('photo_filename', ''),
        supabase.from('spreading_customers').select('id', { count: 'exact', head: true }).not('photo_filename', 'is', null).neq('photo_filename', ''),
      ];
      const [vRes, drpRes, srRes, colRes, absRes, attRes, nooRes, spRes] = await Promise.all(queries);
      let dbPhotoCount =
        Number(vRes?.count || 0) +
        Number(drpRes?.count || 0) +
        Number(colRes?.count || 0) +
        Number(absRes?.count || 0) +
        Number(attRes?.count || 0) +
        Number(nooRes?.count || 0) +
        Number(spRes?.count || 0);

      for (const sr of srRes?.data || []) {
        const parsed = safeJsonParse<any[]>(sr?.photos_json, []);
        if (Array.isArray(parsed)) {
          dbPhotoCount += parsed.filter((p) =>
            typeof p === 'string'
              ? Boolean(p.trim())
              : Boolean(p?.photoFilename || p?.filename || p?.photoUrl)
          ).length;
        }
      }

      if (dbPhotoCount > totalPhotos) {
        const extraPhotos = dbPhotoCount - totalPhotos;
        totalPhotos = dbPhotoCount;
        usedBytes = bucketBytes + extraPhotos * FALLBACK_ESTIMATE_BYTES_PER_PHOTO;
        source = 'db_estimate';
      }
    } catch {
      // Keep current counts safely
    }
  }

  const usedMb = Math.round((usedBytes / (1024 * 1024)) * 100) / 100;
  const quotaBytes = quotaMb * 1024 * 1024;
  const usagePct = quotaBytes > 0 ? Math.min(999, Math.round((usedBytes / quotaBytes) * 1000) / 10) : 0;
  const status: 'normal' | 'warning' | 'critical' =
    usagePct >= STORAGE_CRITICAL_THRESHOLD_PCT
      ? 'critical'
      : usagePct >= STORAGE_WARNING_THRESHOLD_PCT
      ? 'warning'
      : 'normal';

  return {
    usedBytes,
    usedMb,
    quotaMb,
    usagePct,
    totalPhotos,
    source,
    warningThresholdPct: STORAGE_WARNING_THRESHOLD_PCT,
    criticalThresholdPct: STORAGE_CRITICAL_THRESHOLD_PCT,
    status,
  };
}

async function countUserTodayUploadedPhotos(
  supabase: any,
  userId: number,
  todayKey: string
): Promise<number> {
  try {
    const queries: PromiseLike<any>[] = [
      supabase
        .from('attendance_visits')
        .select('id, photo_filename, photo_url')
        .eq('user_id', userId)
        .eq('date_key', todayKey),
      supabase
        .from('daily_reports')
        .select('id')
        .eq('user_id', userId)
        .eq('date_key', todayKey),
      supabase
        .from('sales_rep_reports')
        .select('photos_json')
        .eq('user_id', userId)
        .eq('date_key', todayKey),
      supabase
        .from('collection_reports')
        .select('id, photo_filename')
        .eq('user_id', userId)
        .eq('date_key', todayKey),
      supabase
        .from('absence_reports')
        .select('id, photo_filename')
        .eq('user_id', userId)
        .eq('date_key', todayKey),
      supabase
        .from('spreading_customers')
        .select('id, photo_filename, photo_url, created_at')
        .eq('created_by', userId),
    ];

    const [vRes, drRes, srRes, colRes, absRes, spRes] = await Promise.all(queries);
    let total = 0;

    for (const v of vRes?.data || []) {
      if (String(v.photo_filename || v.photo_url || '').trim()) total += 1;
    }

    const dailyIds = (drRes?.data || []).map((d: any) => Number(d.id)).filter(Boolean);
    if (dailyIds.length > 0) {
      const { data: drPhotos } = await supabase
        .from('daily_report_photos')
        .select('id, photo_filename')
        .in('report_id', dailyIds);
      for (const p of drPhotos || []) {
        if (String(p.photo_filename || '').trim()) total += 1;
      }
    }

    for (const sr of srRes?.data || []) {
      const parsed = safeJsonParse<any[]>(sr.photos_json, []);
      if (Array.isArray(parsed)) {
        total += parsed.filter((p) =>
          typeof p === 'string'
            ? Boolean(p.trim())
            : Boolean(p?.photoFilename || p?.filename || p?.photoUrl)
        ).length;
      }
    }

    for (const cr of colRes?.data || []) {
      if (String(cr.photo_filename || '').trim()) total += 1;
    }

    for (const ar of absRes?.data || []) {
      if (String(ar.photo_filename || '').trim()) total += 1;
    }

    for (const sp of spRes?.data || []) {
      if (
        sp.created_at &&
        getJakartaDateKey(sp.created_at) === todayKey &&
        String(sp.photo_filename || sp.photo_url || '').trim()
      ) {
        total += 1;
      }
    }

    return total;
  } catch {
    return 0;
  }
}

function parseUserAreaIds(areaIdsJson: unknown, fallbackAreaId?: number | null): number[] {
  const parsed = safeJsonParse<unknown[]>(areaIdsJson, []);
  const ids = Array.isArray(parsed)
    ? parsed.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0)
    : [];
  if (ids.length === 0 && fallbackAreaId && Number.isFinite(Number(fallbackAreaId))) {
    ids.push(Number(fallbackAreaId));
  }
  return Array.from(new Set(ids));
}

function parseExcelPriceLoose(rawVal: unknown): number {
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
}

function parseOptionalIntPositive(rawVal: unknown): number | null | undefined {
  if (rawVal === undefined) return undefined;
  if (rawVal === null || rawVal === '') return null;
  const num = Number(rawVal);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num);
}

function parseOptionalFloatPositive(rawVal: unknown): number | null | undefined {
  if (rawVal === undefined) return undefined;
  if (rawVal === null || rawVal === '') return null;
  if (typeof rawVal === 'number') {
    return Number.isFinite(rawVal) && rawVal > 0 ? rawVal : null;
  }
  const raw = String(rawVal).trim().toLowerCase().replace(',', '.');
  if (!raw) return null;
  const match = /^(\d+(?:\.\d+)?)\s*(kg|kilogram|gr|gram|g)?$/i.exec(raw);
  if (!match) {
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  const val = Number(match[1]);
  if (!Number.isFinite(val) || val <= 0) return null;
  const unit = (match[2] || '').toLowerCase();
  if (unit === 'kg' || unit === 'kilogram') return Math.round(val * 1000 * 100) / 100;
  return Math.round(val * 100) / 100;
}

const USER_ROLE_OVERRIDES_SETTINGS_KEY = 'user_role_overrides_v1';

function parseUserRoleOverrides(rawValue: unknown): Record<string, string> {
  const parsed = safeJsonParse<Record<string, unknown>>(rawValue, {});
  if (!parsed || typeof parsed !== 'object') return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed)) {
    const val = String(v || '').trim();
    if (val) out[String(k)] = val;
  }
  return out;
}

async function loadUserRoleOverrides(supabase: any): Promise<Record<string, string>> {
  try {
    const { data } = await supabase
      .from('app_settings')
      .select('value')
      .eq('key', USER_ROLE_OVERRIDES_SETTINGS_KEY)
      .maybeSingle();
    return parseUserRoleOverrides(data?.value);
  } catch {
    return {};
  }
}

async function saveUserRoleOverride(
  supabase: any,
  userId: number,
  overrideRole: string | null
): Promise<void> {
  if (!Number.isInteger(userId) || userId <= 0) return;
  try {
    const current = await loadUserRoleOverrides(supabase);
    const key = String(userId);
    if (overrideRole) {
      if (current[key] === overrideRole) return;
      current[key] = overrideRole;
    } else {
      if (!(key in current)) return;
      delete current[key];
    }
    await supabase.from('app_settings').upsert({
      key: USER_ROLE_OVERRIDES_SETTINGS_KEY,
      value: JSON.stringify(current),
    });
  } catch {
    // Non-fatal fallback
  }
}

function applyRoleOverridesToRawUsers<T extends Record<string, any>>(
  rawUsers: T[],
  overrides: Record<string, string>
): T[] {
  if (!overrides || Object.keys(overrides).length === 0) return rawUsers;
  return (rawUsers || []).map((u) => {
    const ov = overrides[String(u.id)];
    if (!ov) return u;
    return {
      ...u,
      role: ov,
      employee_category:
        ov === 'Leader SPG' && (!u.employee_category || u.employee_category === 'Leader/SPV')
          ? 'Leader SPG'
          : u.employee_category,
    };
  });
}

function applyRoleOverrideToUserObj(userObj: any, overrides: Record<string, string>) {
  if (!userObj || !overrides) return userObj;
  const ov = overrides[String(userObj.id)];
  if (!ov) return userObj;
  return {
    ...userObj,
    role: ov,
    employeeCategory:
      ov === 'Leader SPG' && (!userObj.employeeCategory || userObj.employeeCategory === 'Leader/SPV')
        ? 'Leader SPG'
        : userObj.employeeCategory,
  };
}

function isUserRoleCheckConstraintError(err: any): boolean {
  const msg = String(err?.message || '').toLowerCase();
  return (
    msg.includes('users_role_check') ||
    msg.includes('users_employee_category_check') ||
    msg.includes('check constraint')
  );
}

// Helper to authenticate user session from token
async function verifySessionUser(token: string | null) {
  if (!token) return null;
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('app_verify_session', { p_token: token });
  if (error) {
    // Jangan anggap error jaringan/timeout/5xx saat layar HP bangun sebagai sesi kedaluwarsa (401)
    if (isNetworkOrTimeoutError(error) || toSupabaseHttpStatus(error, 0) >= 500) {
      throw error;
    }
    return null;
  }
  if (!data) return null;
  const overrides = await loadUserRoleOverrides(supabase);
  return applyRoleOverrideToUserObj(data as any, overrides);
}

type TargetPeriod = 'harian' | 'mingguan' | 'bulanan';
type TargetTxType = 'all' | 'sell_in' | 'sell_out';

const MONTH_NAMES_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

function normalizeTargetPeriod(val: unknown): TargetPeriod {
  const s = String(val || '').trim().toLowerCase();
  if (s === 'harian' || s === 'mingguan' || s === 'bulanan') return s;
  return 'bulanan';
}

function normalizeTargetTxType(val: unknown): TargetTxType {
  const s = String(val || '').trim().toLowerCase();
  if (s === 'sell_in' || s === 'sell_out' || s === 'all') return s;
  return 'all';
}

function normalizeSaleTxType(val: unknown): 'sell_in' | 'sell_out' {
  return String(val || '').trim().toLowerCase() === 'sell_out' ? 'sell_out' : 'sell_in';
}

function formatUtcDateKey(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseDateKeyParts(dateKey: string): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey || '').trim());
  if (match) {
    return {
      year: Number(match[1]),
      month: Number(match[2]),
      day: Number(match[3]),
    };
  }
  const now = new Date();
  return {
    year: now.getUTCFullYear(),
    month: now.getUTCMonth() + 1,
    day: now.getUTCDate(),
  };
}

function getTargetPeriodRange(period: TargetPeriod, todayKey: string): { startDate: string; endDate: string } {
  const { year, month, day } = parseDateKeyParts(todayKey);
  if (period === 'harian') {
    return { startDate: todayKey, endDate: todayKey };
  }
  if (period === 'mingguan') {
    const cur = new Date(Date.UTC(year, month - 1, day));
    const dow = cur.getUTCDay(); // 0=Sun..6=Sat
    const diffToMon = dow === 0 ? -6 : 1 - dow;
    const mon = new Date(Date.UTC(year, month - 1, day + diffToMon));
    const sun = new Date(Date.UTC(year, month - 1, day + diffToMon + 6));
    return {
      startDate: formatUtcDateKey(mon),
      endDate: formatUtcDateKey(sun),
    };
  }
  const firstDay = new Date(Date.UTC(year, month - 1, 1));
  const lastDay = new Date(Date.UTC(year, month, 0));
  return {
    startDate: formatUtcDateKey(firstDay),
    endDate: formatUtcDateKey(lastDay),
  };
}

function getEarliestTargetWindow(todayKey: string): { startDate: string; endDate: string } {
  const weekRange = getTargetPeriodRange('mingguan', todayKey);
  const monthRange = getTargetPeriodRange('bulanan', todayKey);
  return {
    startDate: weekRange.startDate < monthRange.startDate ? weekRange.startDate : monthRange.startDate,
    endDate: weekRange.endDate > monthRange.endDate ? weekRange.endDate : monthRange.endDate,
  };
}

function buildClosingStatus(todayKey: string, closingReminderDaysRaw: unknown) {
  const { year, month, day } = parseDateKeyParts(todayKey);
  const lastDayDate = new Date(Date.UTC(year, month, 0));
  const lastDayNum = lastDayDate.getUTCDate();
  const monthEndDateKey = formatUtcDateKey(lastDayDate);
  const parsedReminder = Number(closingReminderDaysRaw);
  const closingReminderDays =
    Number.isFinite(parsedReminder) && parsedReminder >= 1 && parsedReminder <= 15
      ? Math.round(parsedReminder)
      : 5;
  const daysRemaining = Math.max(0, lastDayNum - day);
  const monthLabel = `${MONTH_NAMES_ID[Math.max(0, Math.min(11, month - 1))]} ${year}`;
  return {
    todayKey,
    monthEndDateKey,
    monthLabel,
    daysRemaining,
    closingReminderDays,
    isClosingWindow: daysRemaining <= closingReminderDays,
  };
}

function parseTargetProductIds(productIdsJson: unknown, fallbackProductId?: unknown): number[] {
  const parsed = safeJsonParse<unknown[]>(productIdsJson, []);
  const ids = Array.isArray(parsed)
    ? parsed.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0)
    : [];
  if (ids.length === 0 && fallbackProductId !== null && fallbackProductId !== undefined) {
    const fb = Number(fallbackProductId);
    if (Number.isFinite(fb) && fb > 0) ids.push(fb);
  }
  return Array.from(new Set(ids));
}

function dispatchMonitoringUpdated(source: string) {
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent('pbs:monitoring-updated', { detail: { source } }));
    } catch {
      // Ignore event dispatch errors in restricted contexts
    }
  }
}

const USERS_SAFE_SELECT_WITH_AREAS =
  'id, full_name, phone, email_alias, role, employee_category, leader_id, area_id, sub_area_id, area_ids_json, is_active, areas(name), sub_areas(name)';
const USERS_SAFE_SELECT_CORE =
  'id, full_name, phone, email_alias, role, employee_category, leader_id, area_id, sub_area_id, area_ids_json, is_active';

async function fetchAllSafeUsers(supabase: any): Promise<{ data: any[]; error: any }> {
  const primary = await supabase
    .from('users')
    .select(USERS_SAFE_SELECT_WITH_AREAS)
    .order('full_name', { ascending: true });
  if (!primary.error && Array.isArray(primary.data)) {
    return { data: primary.data, error: null };
  }
  const fallback = await supabase
    .from('users')
    .select(USERS_SAFE_SELECT_CORE)
    .order('full_name', { ascending: true });
  if (!fallback.error && Array.isArray(fallback.data)) {
    return { data: fallback.data, error: null };
  }
  return { data: [], error: fallback.error || primary.error };
}

interface ScopedTargetUser {
  id: number;
  fullName: string;
  phone: string;
  role: string;
  employeeCategory: string;
  leaderId: number | null;
  leaderName: string | null;
  areaId: number | null;
  areaName: string;
  areaIds: number[];
  isActive: boolean;
}

function resolveScopedUsersForTargets(
  viewer: any,
  rawUsers: any[],
  areaMap: Map<number, any>
): {
  allUsers: ScopedTargetUser[];
  manageableSubordinates: ScopedTargetUser[];
  manageableUserIdSet: Set<number>;
  leaderAreaMissing: boolean;
  viewerAreaIds: number[];
} {
  const list = Array.isArray(rawUsers) ? rawUsers : [];
  const userNameById = new Map<number, string>();
  const userIdByPhone = new Map<string, number>();
  const userIdByEmail = new Map<string, number>();
  const userIdByName = new Map<string, number>();

  for (const u of list) {
    const uid = Number(u?.id || 0);
    if (!uid) continue;
    const fullName = String(u?.full_name || '').trim();
    const phone = String(u?.phone || '').replace(/\D+/g, '');
    const email = String(u?.email_alias || u?.email || '').trim().toLowerCase();
    userNameById.set(uid, fullName);
    if (phone) userIdByPhone.set(phone, uid);
    if (email) userIdByEmail.set(email, uid);
    if (fullName && !userIdByName.has(fullName.toLowerCase())) {
      userIdByName.set(fullName.toLowerCase(), uid);
    }
  }

  const resolveLeaderIdValue = (u: any): number | null => {
    const rawNumeric =
      u?.leader_id ??
      u?.leaderId ??
      u?.supervisor_id ??
      u?.parent_id ??
      u?.manager_id ??
      u?.assigned_leader_id;
    if (rawNumeric !== null && rawNumeric !== undefined && rawNumeric !== '') {
      const parsed = Number(rawNumeric);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
    const rawRef = String(
      u?.assigned_leader ?? u?.leader_name ?? u?.supervisor_name ?? u?.manager_name ?? ''
    )
      .trim()
      .toLowerCase();
    if (!rawRef) return null;
    if (userIdByEmail.has(rawRef)) return userIdByEmail.get(rawRef)!;
    const digits = rawRef.replace(/\D+/g, '');
    if (digits && userIdByPhone.has(digits)) return userIdByPhone.get(digits)!;
    if (userIdByName.has(rawRef)) return userIdByName.get(rawRef)!;
    return null;
  };

  const allUsers: ScopedTargetUser[] = list.map((u: any) => {
    const areaIds = parseUserAreaIds(u.area_ids_json ?? u.areaIds, u.area_id ?? u.areaId);
    const primaryAreaId = u.area_id ? Number(u.area_id) : areaIds[0] || null;
    const primaryAreaName =
      u.areas?.name || (primaryAreaId ? areaMap.get(primaryAreaId)?.name : null) || '-';
    const lid = resolveLeaderIdValue(u);
    const rawActive = u.is_active ?? u.isActive;
    const isActive = !(rawActive === false || rawActive === 'false' || rawActive === 0 || rawActive === '0');
    return {
      id: Number(u.id),
      fullName: String(u.full_name || ''),
      phone: String(u.phone || ''),
      role: String(u.role || 'Karyawan'),
      employeeCategory: String(u.employee_category || u.division || 'Sales Representatif'),
      leaderId: lid,
      leaderName: lid ? userNameById.get(lid) || null : null,
      areaId: primaryAreaId,
      areaName: String(primaryAreaName || '-'),
      areaIds,
      isActive,
    };
  });

  const rawViewerId = Number(viewer?.id || viewer?.user_id || viewer?.employee_id || 0);
  const viewerPhone = String(viewer?.phone || '').replace(/\D+/g, '');
  const viewerEmail = String(viewer?.emailAlias || viewer?.email || '').trim().toLowerCase();
  const viewerNameLower = String(viewer?.fullName || viewer?.name || '').trim().toLowerCase();

  const viewerRow =
    allUsers.find((u) => u.id === rawViewerId) ||
    (viewerEmail && userIdByEmail.has(viewerEmail)
      ? allUsers.find((u) => u.id === userIdByEmail.get(viewerEmail))
      : undefined) ||
    (viewerPhone && userIdByPhone.has(viewerPhone)
      ? allUsers.find((u) => u.id === userIdByPhone.get(viewerPhone))
      : undefined) ||
    (viewerNameLower && userIdByName.has(viewerNameLower)
      ? allUsers.find((u) => u.id === userIdByName.get(viewerNameLower))
      : undefined);

  const viewerId = viewerRow ? viewerRow.id : rawViewerId;
  const viewerRank = getRoleRank(viewerRow?.role || viewer.role);
  const viewerAreaIds = Array.from(
    new Set([
      ...parseUserAreaIds(viewerRow?.areaIds, viewerRow?.areaId),
      ...parseUserAreaIds(viewer?.areaIds, viewer?.areaId),
    ])
  );

  // Recursive downline tree (excluding viewer itself)
  const treeVisited = new Set<number>(viewerId ? [viewerId] : []);
  const strictDownlineSet = new Set<number>();
  let added = true;
  while (added) {
    added = false;
    for (const u of allUsers) {
      if (u.leaderId && treeVisited.has(u.leaderId) && !treeVisited.has(u.id)) {
        treeVisited.add(u.id);
        strictDownlineSet.add(u.id);
        added = true;
      }
    }
  }

  const leaderAreaMissing =
    (viewer.role === 'Leader/SPV' ||
      viewer.role === 'Leader SPG' ||
      viewer.role === 'Area Sales Manager') &&
    viewerAreaIds.length === 0 &&
    strictDownlineSet.size === 0;

  let manageableSubordinates: ScopedTargetUser[] = [];
  if (viewerRank >= 6) {
    // Super Admin can manage all non-Super-Admin users
    manageableSubordinates = allUsers.filter((u) => getRoleRank(u.role) < 6);
  } else if (viewerRank === 5) {
    // Nasional Sales Manager: all users below NSM (if specific areas set, filter by them; otherwise national)
    manageableSubordinates = allUsers.filter((u) => {
      if (u.id === viewerId || getRoleRank(u.role) >= viewerRank) return false;
      if (strictDownlineSet.has(u.id)) return true;
      if (viewerAreaIds.length === 0) return true;
      return u.areaIds.some((aid) => viewerAreaIds.includes(aid));
    });
  } else if (viewerRank >= 2) {
    // Leader/SPV (2), Leader SPG (2), Area Sales Manager (3), Regional Sales Manager (4)
    manageableSubordinates = allUsers.filter((u) => {
      if (u.id === viewerId || getRoleRank(u.role) >= viewerRank) return false;
      if (strictDownlineSet.has(u.id)) return true;
      if (viewerAreaIds.length > 0 && u.areaIds.some((aid) => viewerAreaIds.includes(aid))) {
        return true;
      }
      return false;
    });
  }

  const manageableUserIdSet = new Set<number>(manageableSubordinates.map((u) => u.id));
  return {
    allUsers,
    manageableSubordinates,
    manageableUserIdSet,
    leaderAreaMissing,
    viewerAreaIds,
  };
}

function computeSpecificTargetProgress(
  targetRow: any,
  allSalesRows: any[],
  productMap: Map<number, any>,
  todayKey: string,
  txFilterOverride: TargetTxType = 'all'
) {
  const period = normalizeTargetPeriod(targetRow.period);
  const targetTxType = normalizeTargetTxType(targetRow.transaction_type);
  const { startDate, endDate } = getTargetPeriodRange(period, todayKey);
  const productIds = parseTargetProductIds(targetRow.product_ids_json, targetRow.product_id);
  const category = targetRow.category ? String(targetRow.category).trim() : null;

  const targetProducts = productIds
    .map((pid) => {
      const p = productMap.get(pid);
      if (!p) return null;
      return {
        id: Number(p.id),
        name: String(p.name || ''),
        sku: String(p.sku || ''),
        unit: String(p.unit || 'pack'),
      };
    })
    .filter((x): x is { id: number; name: string; sku: string; unit: string } => Boolean(x));

  const primaryProd = targetProducts[0] || null;
  const targetUserId = Number(targetRow.user_id);

  let actualAmount = 0;
  let actualQty = 0;
  let actualGrams = 0;

  for (const s of allSalesRows || []) {
    if (Number(s.user_id) !== targetUserId) continue;
    const dk = String(s.date_key || '');
    if (!dk || dk < startDate || dk > endDate) continue;

    const saleTx = normalizeSaleTxType(s.transaction_type);
    if (targetTxType !== 'all' && saleTx !== targetTxType) continue;
    if (txFilterOverride !== 'all' && saleTx !== txFilterOverride) continue;

    const salePid = Number(s.product_id || 0);
    if (productIds.length > 0) {
      if (!productIds.includes(salePid)) continue;
    } else if (category) {
      const prodCat = String(
        s.product_category || productMap.get(salePid)?.category || ''
      ).trim();
      if (prodCat.toLowerCase() !== category.toLowerCase()) continue;
    }

    const qty = Number(s.quantity || 0);
    const amt = Number(s.total_amount || 0);
    const gramasi = Number(productMap.get(salePid)?.gramasi_grams || 0);
    if (Number.isFinite(amt)) actualAmount += amt;
    if (Number.isFinite(qty)) actualQty += qty;
    if (Number.isFinite(qty) && Number.isFinite(gramasi) && gramasi > 0) {
      actualGrams += qty * gramasi;
    }
  }

  const actualKg = gramsToKg(actualGrams);
  const actualTons = gramsToTons(actualGrams);

  const targetAmount = Math.max(0, Number(targetRow.target_amount || 0) || 0);
  const targetQty = Math.max(0, Number(targetRow.target_qty || 0) || 0);
  const targetTons = Math.max(0, Number(targetRow.target_tons || 0) || 0);

  const pctAmount =
    targetAmount > 0 ? Math.min(999, Math.round((actualAmount / targetAmount) * 100)) : null;
  const pctQty =
    targetQty > 0 ? Math.min(999, Math.round((actualQty / targetQty) * 100)) : null;
  const pctTonnage =
    targetTons > 0 ? Math.min(999, Math.round((actualTons / targetTons) * 100)) : null;

  const shortfallAmount = targetAmount > 0 ? Math.max(0, Math.round(targetAmount - actualAmount)) : 0;
  const shortfallQty = targetQty > 0 ? Math.max(0, Math.round(targetQty - actualQty)) : 0;
  const shortfallTons =
    targetTons > 0 ? Math.max(0, Number((targetTons - actualTons).toFixed(4))) : 0;

  const activePcts = [pctAmount, pctQty, pctTonnage].filter((v): v is number => v !== null);
  const effectivePct = activePcts.length > 0 ? Math.min(...activePcts) : 0;
  const isAchieved = activePcts.length > 0 && activePcts.every((v) => v >= 100);

  return {
    id: Number(targetRow.id),
    period,
    transactionType: targetTxType,
    startDate,
    endDate,
    targetAmount,
    targetQty,
    targetTons,
    productId: productIds[0] || (targetRow.product_id ? Number(targetRow.product_id) : null),
    productIds,
    targetProducts,
    productName: primaryProd?.name || null,
    productSku: primaryProd?.sku || null,
    productUnit: primaryProd?.unit || null,
    category,
    actualAmount,
    actualQty,
    actualGrams,
    actualKg,
    actualTons,
    pctAmount,
    pctQty,
    pctTonnage,
    shortfallAmount,
    shortfallQty,
    shortfallTons,
    effectivePct,
    isAchieved,
    createdBy: targetRow.created_by ? Number(targetRow.created_by) : null,
  };
}

function isMissingTargetOptionalColumnError(err: any): boolean {
  const msg = String(err?.message || '').toLowerCase();
  return msg.includes('transaction_type') || msg.includes('created_by');
}

function isMissingColumnOrSchemaCacheError(err: any, columnNames?: string[]): boolean {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || err.details || err.hint || '').toLowerCase();
  const isSchemaMissing =
    code === 'PGRST204' ||
    code === '42703' ||
    /column .* does not exist/i.test(msg) ||
    /could not find the ['"`]?[\w_]+['"`]? column/i.test(msg) ||
    /schema cache/i.test(msg);
  if (!isSchemaMissing) return false;
  if (!columnNames || columnNames.length === 0) return true;
  return columnNames.some((col) => msg.includes(col.toLowerCase()));
}

function isMissingTableOrSchemaCacheError(err: any, tableName?: string): boolean {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || err.details || err.hint || '').toLowerCase();
  const missing =
    code === '42P01' ||
    code === 'PGRST205' ||
    /relation .* does not exist/i.test(msg) ||
    /could not find the table/i.test(msg) ||
    /schema cache/i.test(msg);
  if (!missing) return false;
  if (!tableName) return true;
  return msg.includes(tableName.toLowerCase()) || code === '42P01' || code === 'PGRST205';
}

function enumerateDateKeys(startDate: string, endDate: string, maxDays = 366): string[] {
  const s = parseDateKeyParts(startDate);
  const e = parseDateKeyParts(endDate);
  const startUtc = Date.UTC(s.year, s.month - 1, s.day);
  const endUtc = Date.UTC(e.year, e.month - 1, e.day);
  if (!Number.isFinite(startUtc) || !Number.isFinite(endUtc) || endUtc < startUtc) {
    return [];
  }
  const list: string[] = [];
  const oneDayMs = 86_400_000;
  const totalDays = Math.min(maxDays, Math.floor((endUtc - startUtc) / oneDayMs) + 1);
  for (let i = 0; i < totalDays; i++) {
    list.push(formatUtcDateKey(new Date(startUtc + i * oneDayMs)));
  }
  return list;
}

const SPREADING_FALLBACK_SETTINGS_KEY = 'spreading_customers_fallback_json';

function normalizeSpreadingPlaceType(raw: unknown): 'Warung' | 'Lapak' | 'Pembakar' {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'lapak') return 'Lapak';
  if (s === 'pembakar') return 'Pembakar';
  return 'Warung';
}

function mapSpreadingCustomerRow(row: any) {
  const photoFilename = String(row.photo_filename ?? row.photoFilename ?? '').trim();
  const rawPhotoUrl = String(row.photo_url ?? row.photoUrl ?? '').trim();
  const photoUrl = rawPhotoUrl || (photoFilename ? resolveStorageUrl(photoFilename) : '');
  const latRaw = row.lat;
  const lngRaw = row.lng;
  const accRaw = row.accuracy;
  return {
    id: Number(row.id || 0),
    businessName: String(row.business_name ?? row.businessName ?? '').trim(),
    placeType: normalizeSpreadingPlaceType(row.place_type ?? row.placeType),
    ownerName: String(row.owner_name ?? row.ownerName ?? '').trim(),
    phone: String(row.phone ?? '').trim(),
    address: String(row.address ?? '').trim(),
    areaId:
      row.area_id !== undefined && row.area_id !== null && row.area_id !== ''
        ? Number(row.area_id)
        : row.areaId !== undefined && row.areaId !== null && row.areaId !== ''
        ? Number(row.areaId)
        : null,
    areaName: String(row.area_name ?? row.areaName ?? row.areas?.name ?? '').trim(),
    subAreaId:
      row.sub_area_id !== undefined && row.sub_area_id !== null && row.sub_area_id !== ''
        ? Number(row.sub_area_id)
        : row.subAreaId !== undefined && row.subAreaId !== null && row.subAreaId !== ''
        ? Number(row.subAreaId)
        : null,
    subAreaName: String(row.sub_area_name ?? row.subAreaName ?? row.sub_areas?.name ?? '').trim(),
    lat: latRaw !== null && latRaw !== undefined && latRaw !== '' && Number.isFinite(Number(latRaw)) ? Number(latRaw) : null,
    lng: lngRaw !== null && lngRaw !== undefined && lngRaw !== '' && Number.isFinite(Number(lngRaw)) ? Number(lngRaw) : null,
    accuracy: accRaw !== null && accRaw !== undefined && accRaw !== '' && Number.isFinite(Number(accRaw)) ? Number(accRaw) : null,
    productsText: String(row.products_text ?? row.productsText ?? '').trim(),
    spreadingNotes: String(row.spreading_notes ?? row.spreadingNotes ?? '').trim(),
    photoFilename,
    photoUrl,
    dailyReportId:
      row.daily_report_id !== null && row.daily_report_id !== undefined
        ? Number(row.daily_report_id)
        : row.dailyReportId !== null && row.dailyReportId !== undefined
        ? Number(row.dailyReportId)
        : null,
    createdByUserId:
      row.created_by_user_id !== null && row.created_by_user_id !== undefined
        ? Number(row.created_by_user_id)
        : row.createdByUserId !== null && row.createdByUserId !== undefined
        ? Number(row.createdByUserId)
        : null,
    createdByName: String(row.created_by_name ?? row.createdByName ?? '').trim(),
    updatedByUserId:
      row.updated_by_user_id !== null && row.updated_by_user_id !== undefined
        ? Number(row.updated_by_user_id)
        : row.updatedByUserId !== null && row.updatedByUserId !== undefined
        ? Number(row.updatedByUserId)
        : null,
    updatedByName: String(row.updated_by_name ?? row.updatedByName ?? '').trim(),
    dateKey: String(row.date_key ?? row.dateKey ?? '').trim(),
    createdAt: String(row.created_at ?? row.createdAt ?? '').trim(),
    updatedAt: String(row.updated_at ?? row.updatedAt ?? row.created_at ?? row.createdAt ?? '').trim(),
  };
}

async function loadSpreadingCustomersFallback(supabase: any): Promise<any[]> {
  try {
    const { data } = await supabase
      .from('app_settings')
      .select('value')
      .eq('key', SPREADING_FALLBACK_SETTINGS_KEY)
      .maybeSingle();
    const parsed = safeJsonParse<any[]>(data?.value, []);
    return Array.isArray(parsed) ? parsed.map(mapSpreadingCustomerRow) : [];
  } catch {
    return [];
  }
}

async function saveSpreadingCustomersFallback(supabase: any, list: any[]): Promise<void> {
  await supabase.from('app_settings').upsert({
    key: SPREADING_FALLBACK_SETTINGS_KEY,
    value: JSON.stringify(list),
  });
}

async function insertSpreadingCustomerSafe(
  supabase: any,
  payload: {
    businessName: string;
    placeType: 'Warung' | 'Lapak' | 'Pembakar';
    ownerName: string;
    phone: string;
    address: string;
    areaId: number | null;
    areaName: string;
    subAreaId: number | null;
    subAreaName: string;
    lat: number | null;
    lng: number | null;
    accuracy: number | null;
    productsText: string;
    spreadingNotes: string;
    photoFilename: string;
    photoUrl: string;
    dailyReportId: number | null;
    createdByUserId: number | null;
    createdByName: string;
    dateKey: string;
    createdAt: string;
  }
): Promise<{ customer: ReturnType<typeof mapSpreadingCustomerRow>; usingFallbackStorage: boolean }> {
  const insertRow = {
    business_name: payload.businessName,
    place_type: payload.placeType,
    owner_name: payload.ownerName,
    phone: payload.phone,
    address: payload.address,
    area_id: payload.areaId,
    area_name: payload.areaName,
    sub_area_id: payload.subAreaId,
    sub_area_name: payload.subAreaName,
    lat: payload.lat,
    lng: payload.lng,
    accuracy: payload.accuracy,
    products_text: payload.productsText,
    spreading_notes: payload.spreadingNotes,
    photo_filename: payload.photoFilename,
    photo_url: payload.photoUrl,
    daily_report_id: payload.dailyReportId,
    created_by_user_id: payload.createdByUserId,
    created_by_name: payload.createdByName,
    updated_by_user_id: payload.createdByUserId,
    updated_by_name: payload.createdByName,
    date_key: payload.dateKey,
    created_at: payload.createdAt,
    updated_at: payload.createdAt,
  };

  let res = await supabase.from('spreading_customers').insert(insertRow).select().single();
  if (res.error && isMissingTableOrSchemaCacheError(res.error, 'spreading_customers')) {
    const existing = await loadSpreadingCustomersFallback(supabase);
    const nextId = existing.reduce((max, item) => Math.max(max, Number(item.id || 0)), 0) + 1;
    const mapped = mapSpreadingCustomerRow({
      ...insertRow,
      id: nextId,
    });
    await saveSpreadingCustomersFallback(supabase, [mapped, ...existing]);
    return { customer: mapped, usingFallbackStorage: true };
  }

  if (res.error && isMissingColumnOrSchemaCacheError(res.error)) {
    const minimalRow = {
      business_name: payload.businessName,
      place_type: payload.placeType,
      owner_name: payload.ownerName,
      phone: payload.phone,
      address: payload.address,
      area_name: payload.areaName,
      lat: payload.lat,
      lng: payload.lng,
      products_text: payload.productsText,
      spreading_notes: payload.spreadingNotes,
      photo_url: payload.photoUrl,
      created_by_name: payload.createdByName,
      date_key: payload.dateKey,
    };
    res = await supabase.from('spreading_customers').insert(minimalRow).select().single();
  }

  if (res.error || !res.data) {
    throw new ApiError(res.error?.message || 'Gagal menyimpan data kustomer spreading.', 400);
  }
  return { customer: mapSpreadingCustomerRow(res.data), usingFallbackStorage: false };
}

const NOO_OUTLETS_FALLBACK_SETTINGS_KEY = 'noo_outlets_fallback_json';
const NOO_META_FALLBACK_SETTINGS_KEY = 'noo_meta_fallback_json';

type NooRegistrationStatusValue = 'sedang_proses_registrasi' | 'telah_disetujui';

function normalizeNooRegistrationStatus(raw: unknown): NooRegistrationStatusValue {
  const s = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_');
  if (
    s === 'telah_disetujui' ||
    s === 'disetujui' ||
    s === 'approved' ||
    s === 'aktif'
  ) {
    return 'telah_disetujui';
  }
  return 'sedang_proses_registrasi';
}

interface NooChecklistMeta {
  formFilled: boolean;
  ktpCompleted: boolean;
  npwpCompleted: boolean;
  siupCompleted: boolean;
  registrationStatus: NooRegistrationStatusValue;
}

/**
 * Strict recursive hierarchy resolver for NOO (New Open Outlet):
 * - Sales (no subordinates): can ONLY view/edit NOO created by themselves.
 * - Upline managers (Leader, ASM, RSM, NSM, etc.): can ONLY view/manage NOO created by
 *   themselves OR by any direct/indirect subordinate in their recursive `leader_id` chain.
 * - Super Admin: root of the organization hierarchy.
 * No area-based bleed or peer visibility is permitted.
 */
function resolveNooHierarchyScope(
  viewer: { id: number; role: string; fullName?: string },
  rawUsers: any[]
) {
  const viewerId = Number(viewer.id);
  const viewerRank = getRoleRank(viewer.role);
  const isSuperAdmin = viewer.role === 'Super Admin';

  const userById = new Map<number, any>();
  const childrenByLeader = new Map<number, number[]>();

  for (const u of rawUsers || []) {
    const uid = Number(u.id);
    if (!Number.isInteger(uid) || uid <= 0) continue;
    userById.set(uid, u);
    const lid = u.leader_id !== null && u.leader_id !== undefined ? Number(u.leader_id) : null;
    if (lid && Number.isInteger(lid) && lid > 0 && lid !== uid) {
      const list = childrenByLeader.get(lid) || [];
      list.push(uid);
      childrenByLeader.set(lid, list);
    }
  }

  const subordinateUserIds = new Set<number>();
  const queue: number[] = [viewerId];
  const visited = new Set<number>([viewerId]);

  while (queue.length > 0) {
    const currentId = queue.shift()!;
    const children = childrenByLeader.get(currentId) || [];
    for (const childId of children) {
      if (!visited.has(childId)) {
        visited.add(childId);
        subordinateUserIds.add(childId);
        queue.push(childId);
      }
    }
  }

  const allowedCreatorUserIds = new Set<number>([viewerId, ...subordinateUserIds]);

  const canViewCreator = (creatorUserId: number | null | undefined): boolean => {
    if (isSuperAdmin) return true;
    const cid = Number(creatorUserId || 0);
    if (!cid) return false;
    return allowedCreatorUserIds.has(cid);
  };

  const canEditCreator = (creatorUserId: number | null | undefined): boolean => {
    return canViewCreator(creatorUserId);
  };

  const canApproveCreator = (creatorUserId: number | null | undefined): boolean => {
    if (isSuperAdmin) return true;
    const cid = Number(creatorUserId || 0);
    if (!cid || !allowedCreatorUserIds.has(cid)) return false;
    if (subordinateUserIds.has(cid)) return true;
    if (cid === viewerId && viewerRank >= 2) return true;
    return false;
  };

  const canDeleteCreator = (creatorUserId: number | null | undefined): boolean => {
    if (isSuperAdmin) return true;
    if (viewerRank < 3) return false;
    return canViewCreator(creatorUserId);
  };

  const scopeDescription = isSuperAdmin
    ? 'Seluruh hirarki organisasi (Super Admin)'
    : subordinateUserIds.size > 0
    ? `NOO milik Anda + ${subordinateUserIds.size} bawahan dalam rantai hirarki`
    : 'Hanya NOO yang Anda buat sendiri';

  return {
    viewerId,
    viewerRank,
    isSuperAdmin,
    userById,
    subordinateUserIds,
    allowedCreatorUserIds,
    canViewCreator,
    canEditCreator,
    canApproveCreator,
    canDeleteCreator,
    scopeDescription,
  };
}

/**
 * Resolves strict hierarchy + area/sub-area scope for PO, Penawaran, and NOO creation/editing.
 * - Super Admin (rank >= 6) & Sales Representatif / Karyawan (rank 1): cross-area (unchanged).
 * - Management roles (NSM rank 5, RSM rank 4, ASM rank 3, Leader/SPV & Leader SPG rank 2):
 *   restricted strictly to their assigned areas/sub-areas AND recursive downline hierarchy areas.
 *   (NSM with no explicit area & no downline area restriction retains all-active-areas access;
 *    RSM/ASM/SPV without any assigned area or downline area cannot submit out-of-scope.)
 */
function resolveSalesRepHierarchyScope(
  viewer: {
    id: number;
    role: string;
    fullName?: string;
    areaId?: number | null;
    areaIds?: number[];
    subAreaId?: number | null;
  },
  rawUsers: any[],
  rawAreas: any[],
  rawSubAreas: any[]
) {
  const viewerId = Number(viewer.id);
  const nooTree = resolveNooHierarchyScope(viewer, rawUsers);
  const viewerRow = (rawUsers || []).find((u: any) => Number(u.id) === viewerId);
  const effectiveRole = String(viewerRow?.role || viewer.role || 'Karyawan');
  const viewerRank = getRoleRank(effectiveRole);
  const isSuperAdmin = effectiveRole === 'Super Admin' || viewerRank >= 6;
  const isManagementRole = viewerRank >= 2 && viewerRank <= 5;

  const viewerAreaIds = Array.from(
    new Set([
      ...parseUserAreaIds(viewerRow?.area_ids_json ?? viewerRow?.areaIds, viewerRow?.area_id ?? viewerRow?.areaId),
      ...parseUserAreaIds(viewer.areaIds, viewer.areaId),
    ])
  );
  const viewerSubAreaId =
    viewerRow?.sub_area_id !== undefined && viewerRow?.sub_area_id !== null
      ? Number(viewerRow.sub_area_id)
      : viewer.subAreaId !== undefined && viewer.subAreaId !== null
      ? Number(viewer.subAreaId)
      : null;

  const downlineAreaIds: number[] = [];
  const downlineSubAreaIds: number[] = [];
  let hasDownlineWithAreaOnly = false;
  for (const uid of nooTree.subordinateUserIds) {
    const u = nooTree.userById.get(uid);
    if (!u) continue;
    const uAreas = parseUserAreaIds(u.area_ids_json ?? u.areaIds, u.area_id ?? u.areaId);
    for (const aid of uAreas) {
      if (!downlineAreaIds.includes(aid)) downlineAreaIds.push(aid);
    }
    const uSub = u.sub_area_id !== undefined && u.sub_area_id !== null ? Number(u.sub_area_id) : null;
    if (uSub && Number.isInteger(uSub) && uSub > 0) {
      if (!downlineSubAreaIds.includes(uSub)) downlineSubAreaIds.push(uSub);
    } else if (uAreas.length > 0) {
      hasDownlineWithAreaOnly = true;
    }
  }

  const areaById = new Map<number, any>();
  for (const a of rawAreas || []) areaById.set(Number(a.id), a);
  const subAreaById = new Map<number, any>();
  for (const sa of rawSubAreas || []) subAreaById.set(Number(sa.id), sa);

  const combinedAreaIds = Array.from(new Set([...viewerAreaIds, ...downlineAreaIds]));
  const isCrossArea = !isManagementRole; // Super Admin (6+) and regular field Sales Rep (1)
  const isNationalNsmWithoutAreaLimit =
    isManagementRole && viewerRank === 5 && combinedAreaIds.length === 0 && !viewerSubAreaId;

  const allowedAreaIdSet = new Set<number>(combinedAreaIds);
  const hasScopeAccess = isCrossArea || isNationalNsmWithoutAreaLimit || allowedAreaIdSet.size > 0;

  const allowedSubAreaIdSet = new Set<number>();
  let isSubAreaRestricted = false;
  if (isManagementRole) {
    if (viewerSubAreaId && !hasDownlineWithAreaOnly) {
      isSubAreaRestricted = true;
      allowedSubAreaIdSet.add(viewerSubAreaId);
      for (const sid of downlineSubAreaIds) allowedSubAreaIdSet.add(sid);
    } else if (
      viewerAreaIds.length === 0 &&
      !viewerSubAreaId &&
      downlineSubAreaIds.length > 0 &&
      !hasDownlineWithAreaOnly
    ) {
      isSubAreaRestricted = true;
      for (const sid of downlineSubAreaIds) allowedSubAreaIdSet.add(sid);
    }
  }

  const isAreaAllowed = (areaId: number | null | undefined): boolean => {
    if (isCrossArea || isNationalNsmWithoutAreaLimit) return true;
    if (!hasScopeAccess) return false;
    const aid = areaId !== null && areaId !== undefined ? Number(areaId) : 0;
    return Number.isInteger(aid) && aid > 0 && allowedAreaIdSet.has(aid);
  };

  const isSubAreaAllowed = (
    subAreaId: number | null | undefined,
    parentAreaId?: number | null
  ): boolean => {
    if (parentAreaId !== undefined && parentAreaId !== null && !isAreaAllowed(parentAreaId)) {
      return false;
    }
    if (isCrossArea || !isSubAreaRestricted) return true;
    if (subAreaId === null || subAreaId === undefined || subAreaId === 0) {
      return true;
    }
    return allowedSubAreaIdSet.has(Number(subAreaId));
  };

  const isCustomerInScope = (customer: any): boolean => {
    if (isCrossArea) return true;
    if (!hasScopeAccess) return false;
    if (!customer) return false;
    const cAreaId = customer.area_id !== undefined && customer.area_id !== null ? Number(customer.area_id) : null;
    if (isNationalNsmWithoutAreaLimit) {
      return true;
    }
    if (!isAreaAllowed(cAreaId)) return false;
    const cSubId =
      customer.sub_area_id !== undefined && customer.sub_area_id !== null
        ? Number(customer.sub_area_id)
        : null;
    if (isSubAreaRestricted && cSubId && !allowedSubAreaIdSet.has(cSubId)) {
      return false;
    }
    return true;
  };

  const scopedAreas = (rawAreas || [])
    .filter((a: any) => Boolean(a.is_active) && isAreaAllowed(Number(a.id)))
    .map((a: any) => ({
      id: Number(a.id),
      code: a.code || '',
      name: a.name || '',
      description: a.description || '',
      isActive: Boolean(a.is_active),
    }));

  const scopedSubAreas = (rawSubAreas || [])
    .filter(
      (sa: any) =>
        Boolean(sa.is_active) &&
        isAreaAllowed(Number(sa.area_id)) &&
        (!isSubAreaRestricted || allowedSubAreaIdSet.has(Number(sa.id)))
    )
    .map((sa: any) => ({
      id: Number(sa.id),
      areaId: Number(sa.area_id),
      areaCode: sa.areas?.code || areaById.get(Number(sa.area_id))?.code || '',
      areaName: sa.areas?.name || areaById.get(Number(sa.area_id))?.name || '',
      code: sa.code || '',
      name: sa.name || '',
      description: sa.description || '',
      isActive: Boolean(sa.is_active),
    }));

  const areaNamesLabel = scopedAreas.map((a) => a.name).filter(Boolean).join(', ');
  const subAreaNamesLabel = isSubAreaRestricted
    ? Array.from(allowedSubAreaIdSet)
        .map((sid) => subAreaById.get(sid)?.name)
        .filter(Boolean)
        .join(', ')
    : '';

  const scopeDescription = isCrossArea
    ? isSuperAdmin
      ? 'Lintas Semua Wilayah (Super Admin)'
      : 'Lintas Semua Wilayah'
    : !hasScopeAccess
    ? 'Belum ada penugasan Area atau Tim Bawahan'
    : isNationalNsmWithoutAreaLimit
    ? `Seluruh Area Aktif (Cakupan Nasional ${effectiveRole})`
    : subAreaNamesLabel
    ? `Area: ${areaNamesLabel || '-'} · Sub Area: ${subAreaNamesLabel}`
    : `Area Cakupan: ${areaNamesLabel || '-'} (${nooTree.subordinateUserIds.size} tim bawahan)`;

  return {
    viewerId,
    viewerRank,
    effectiveRole,
    isSuperAdmin,
    isManagementRole,
    isCrossArea,
    isNationalNsmWithoutAreaLimit,
    hasScopeAccess,
    isSubAreaRestricted,
    allowedAreaIdSet,
    allowedSubAreaIdSet,
    subordinateUserIds: nooTree.subordinateUserIds,
    scopedAreas,
    scopedSubAreas,
    areaById,
    subAreaById,
    isAreaAllowed,
    isSubAreaAllowed,
    isCustomerInScope,
    scopeDescription,
  };
}

function createEmptyMetricBucket() {
  return {
    amount: 0,
    packQty: 0,
    ctnOrderQty: 0,
    packOrderQty: 0,
    weightGrams: 0,
    weightKg: 0,
    weightTons: 0,
  };
}

function buildAreaAndStoreSummary(params: {
  scopedUsers: Array<{
    id: number;
    fullName: string;
    role: string;
    employeeCategory: string;
    areaId: number | null;
    areaName: string | null;
    areaIds: number[];
    subAreaId: number | null;
    subAreaName: string | null;
  }>;
  rawAreas: any[];
  rawCustomers?: any[];
  rawInvoices?: any[];
  rawTargets?: any[];
  productMap: Map<number, any>;
  attendanceVisits: any[];
  dailyReports: any[];
  salesRepReports: any[];
  collectionReports: any[];
  absenceReports: any[];
  salesRows: any[];
  periodDays: number;
  filterAreaId?: number | null;
  filterSubAreaId?: number | null;
  transactionTypeFilter?: string;
}) {
  const {
    scopedUsers,
    rawAreas,
    rawCustomers = [],
    rawInvoices = [],
    rawTargets = [],
    productMap,
    attendanceVisits,
    dailyReports,
    salesRepReports,
    collectionReports,
    absenceReports,
    salesRows,
    periodDays,
    filterAreaId,
    filterSubAreaId,
    transactionTypeFilter = 'all',
  } = params;

  const areaById = new Map<number, any>();
  for (const a of rawAreas || []) areaById.set(Number(a.id), a);
  const userById = new Map<number, (typeof scopedUsers)[number]>();
  for (const u of scopedUsers) userById.set(Number(u.id), u);

  // ===== 1. AREA RECAP SUMMARY =====
  const areaEntryMap = new Map<
    string,
    {
      areaId: number | null;
      areaCode: string;
      areaName: string;
      memberIds: Set<number>;
      hadirMembers: Set<number>;
      iscMembers: Set<number>;
      liburMembers: Set<number>;
      hadirUserDates: Set<string>;
      izinDays: number;
      sakitDays: number;
      cutiDays: number;
      liburDays: number;
      sellIn: ReturnType<typeof createEmptyMetricBucket>;
      sellOut: ReturnType<typeof createEmptyMetricBucket>;
      collectionCount: number;
      totalCollectedAmount: number;
      totalCollectionRemaining: number;
      targetAmount: number;
      targetTons: number;
    }
  >();

  const ensureAreaEntry = (areaId: number | null, areaNameFallback?: string | null) => {
    const aid = areaId && Number(areaId) > 0 ? Number(areaId) : null;
    const areaMeta = aid ? areaById.get(aid) : null;
    const key = aid ? String(aid) : 'none';
    let entry = areaEntryMap.get(key);
    if (!entry) {
      entry = {
        areaId: aid,
        areaCode: String(areaMeta?.code || ''),
        areaName: String(areaMeta?.name || areaNameFallback || (aid ? `Area #${aid}` : 'Tanpa Area')),
        memberIds: new Set<number>(),
        hadirMembers: new Set<number>(),
        iscMembers: new Set<number>(),
        liburMembers: new Set<number>(),
        hadirUserDates: new Set<string>(),
        izinDays: 0,
        sakitDays: 0,
        cutiDays: 0,
        liburDays: 0,
        sellIn: createEmptyMetricBucket(),
        sellOut: createEmptyMetricBucket(),
        collectionCount: 0,
        totalCollectedAmount: 0,
        totalCollectionRemaining: 0,
        targetAmount: 0,
        targetTons: 0,
      };
      areaEntryMap.set(key, entry);
    }
    return entry;
  };

  for (const u of scopedUsers) {
    const targetAid =
      filterAreaId && u.areaIds.includes(filterAreaId)
        ? filterAreaId
        : u.areaId || u.areaIds[0] || null;
    const entry = ensureAreaEntry(targetAid, u.areaName);
    entry.memberIds.add(u.id);
  }

  for (const v of attendanceVisits) {
    const uid = Number(v.userId ?? v.user_id ?? 0);
    const u = userById.get(uid);
    const aid = v.areaId ?? v.area_id ?? u?.areaId ?? u?.areaIds[0] ?? null;
    if (filterAreaId && Number(aid || 0) !== filterAreaId) continue;
    const entry = ensureAreaEntry(aid, v.areaName ?? v.area_name ?? u?.areaName);
    entry.hadirMembers.add(uid);
    const dk = String(v.dateKey ?? v.date_key ?? '');
    if (dk) entry.hadirUserDates.add(`${uid}:${dk}`);
  }

  for (const ab of absenceReports) {
    const uid = Number(ab.userId ?? ab.user_id ?? 0);
    const u = userById.get(uid);
    const aid = ab.areaId ?? ab.area_id ?? u?.areaId ?? u?.areaIds[0] ?? null;
    if (filterAreaId && Number(aid || 0) !== filterAreaId) continue;
    const entry = ensureAreaEntry(aid, ab.areaName ?? ab.area_name ?? u?.areaName);
    const abType = String(ab.absenceType ?? ab.absence_type ?? '');
    if (abType === 'Libur') {
      entry.liburDays += 1;
      entry.liburMembers.add(uid);
    } else if (abType === 'Sakit') {
      entry.sakitDays += 1;
      entry.iscMembers.add(uid);
    } else if (abType === 'Cuti') {
      entry.cutiDays += 1;
      entry.iscMembers.add(uid);
    } else if (abType === 'Izin') {
      entry.izinDays += 1;
      entry.iscMembers.add(uid);
    }
  }

  // Exact Sell In / Sell Out amounts & weights from salesRows (already filtered by area/subarea/tx/role)
  for (const s of salesRows) {
    const uid = Number(s.userId ?? s.user_id ?? 0);
    const u = userById.get(uid);
    const aid = s.areaId ?? s.area_id ?? u?.areaId ?? u?.areaIds[0] ?? null;
    if (filterAreaId && Number(aid || 0) !== filterAreaId) continue;
    const entry = ensureAreaEntry(aid, s.areaName ?? s.area_name ?? u?.areaName);
    const txType = (s.transactionType ?? s.transaction_type ?? 'sell_in') === 'sell_out' ? 'sell_out' : 'sell_in';
    const bucket = txType === 'sell_out' ? entry.sellOut : entry.sellIn;
    const qty = Number(s.quantity || 0);
    const amt = Number(s.totalAmount ?? s.total_amount ?? 0);
    const pid = Number(s.productId ?? s.product_id ?? 0);
    const prod = pid ? productMap.get(pid) : null;
    const grams = qty * Number(s.gramasiGrams ?? s.gramasi_grams ?? prod?.gramasi_grams ?? 0);
    const orderUnit = String(s.orderUnit ?? s.order_unit ?? '').toLowerCase();
    const orderQty = Number(s.orderQty ?? s.order_qty ?? 0);

    bucket.amount += amt;
    bucket.packQty += qty;
    bucket.weightGrams += grams;
    if ((orderUnit === 'ctn' || orderUnit === 'dus') && orderQty > 0) {
      bucket.ctnOrderQty += orderQty;
    } else if (orderQty > 0) {
      bucket.packOrderQty += orderQty;
    } else {
      bucket.packOrderQty += qty;
    }
  }

  for (const c of collectionReports) {
    const uid = Number(c.userId ?? c.user_id ?? 0);
    const u = userById.get(uid);
    const aid = c.areaId ?? c.area_id ?? u?.areaId ?? u?.areaIds[0] ?? null;
    if (filterAreaId && Number(aid || 0) !== filterAreaId) continue;
    const entry = ensureAreaEntry(aid, c.areaName ?? c.area_name ?? u?.areaName);
    entry.collectionCount += 1;
    entry.totalCollectedAmount += Number(c.collectedAmount ?? c.collected_amount ?? 0);
    entry.totalCollectionRemaining += Number(c.remainingAmount ?? c.remaining_amount ?? 0);
  }

  for (const t of rawTargets) {
    const uid = Number(t.user_id || 0);
    const u = userById.get(uid);
    if (!u) continue;
    const aid = u.areaId ?? u.areaIds[0] ?? null;
    if (filterAreaId && Number(aid || 0) !== filterAreaId) continue;
    const entry = ensureAreaEntry(aid, u.areaName);
    entry.targetAmount += Number(t.target_amount || 0);
    entry.targetTons += Number(t.target_tons || 0);
  }

  const totalAreaDays = Math.max(1, periodDays || 1);
  const areaSummary = Array.from(areaEntryMap.values())
    .filter((e) => !filterAreaId || e.areaId === filterAreaId)
    .map((e) => {
      e.sellIn.weightKg = gramsToKg(e.sellIn.weightGrams);
      e.sellIn.weightTons = gramsToTons(e.sellIn.weightGrams);
      e.sellOut.weightKg = gramsToKg(e.sellOut.weightGrams);
      e.sellOut.weightTons = gramsToTons(e.sellOut.weightGrams);

      const memberCount = e.memberIds.size;
      const hadirMembers = e.hadirMembers.size;
      const izinSakitCutiMembers = e.iscMembers.size;
      const liburMembers = e.liburMembers.size;
      const accountedMembers = new Set([...e.hadirMembers, ...e.iscMembers, ...e.liburMembers]).size;
      const alphaMembers = Math.max(0, memberCount - accountedMembers);

      const hadirDays = e.hadirUserDates.size;
      const izinSakitCutiDays = e.izinDays + e.sakitDays + e.cutiDays;
      const expectedPersonDays = memberCount * totalAreaDays;
      const alphaDays = Math.max(0, expectedPersonDays - (hadirDays + izinSakitCutiDays + e.liburDays));
      const attendanceDenom = Math.max(1, hadirDays + izinSakitCutiDays + alphaDays);
      const attendancePct =
        memberCount > 0 ? Math.min(100, Math.round((hadirDays / attendanceDenom) * 1000) / 10) : 0;

      const totalAmount = e.sellIn.amount + e.sellOut.amount;
      const totalPackQty = e.sellIn.packQty + e.sellOut.packQty;
      const totalCtnOrderQty = e.sellIn.ctnOrderQty + e.sellOut.ctnOrderQty;
      const totalPackOrderQty = e.sellIn.packOrderQty + e.sellOut.packOrderQty;
      const totalWeightGrams = e.sellIn.weightGrams + e.sellOut.weightGrams;
      const totalWeightKg = gramsToKg(totalWeightGrams);
      const totalWeightTons = gramsToTons(totalWeightGrams);

      const targetPctAmount =
        e.targetAmount > 0 ? Math.round((totalAmount / e.targetAmount) * 1000) / 10 : null;
      const targetPctTonnage =
        e.targetTons > 0 ? Math.round((totalWeightTons / e.targetTons) * 1000) / 10 : null;
      const targetAchievementPct = targetPctAmount ?? targetPctTonnage;

      return {
        areaId: e.areaId,
        areaCode: e.areaCode,
        areaName: e.areaName,
        memberCount,
        hadirMembers,
        izinSakitCutiMembers,
        liburMembers,
        alphaMembers,
        hadirDays,
        izinDays: e.izinDays,
        sakitDays: e.sakitDays,
        cutiDays: e.cutiDays,
        liburDays: e.liburDays,
        izinSakitCutiDays,
        alphaDays,
        attendancePct,
        sellIn: e.sellIn,
        sellOut: e.sellOut,
        totalAmount,
        totalPackQty,
        totalCtnOrderQty,
        totalPackOrderQty,
        totalWeightGrams,
        totalWeightKg,
        totalWeightTons,
        collectionCount: e.collectionCount,
        totalCollectedAmount: e.totalCollectedAmount,
        totalCollectionRemaining: e.totalCollectionRemaining,
        targetAmount: e.targetAmount,
        targetTons: e.targetTons,
        targetActualAmount: totalAmount,
        targetActualTons: totalWeightTons,
        targetPctAmount,
        targetPctTonnage,
        targetAchievementPct,
        targetSourceLabel:
          e.targetAmount > 0 || e.targetTons > 0
            ? 'Akumulasi Target Personil Area'
            : 'Belum ada target area terpasang',
      };
    })
    .sort((a, b) => b.totalAmount - a.totalAmount || a.areaName.localeCompare(b.areaName));

  // ===== 2. STORE / CUSTOMER RECAP SUMMARY =====
  const custById = new Map<number, any>();
  const custByNormName = new Map<string, any>();
  const normName = (v: unknown) =>
    String(v || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ');

  for (const c of rawCustomers || []) {
    custById.set(Number(c.id), c);
    const nk = normName(c.name);
    if (nk && !custByNormName.has(nk)) custByNormName.set(nk, c);
  }

  const invoiceTotalsByCustId = new Map<number, { total: number; remaining: number }>();
  for (const inv of rawInvoices || []) {
    const cid = Number(inv.customer_id || 0);
    if (!cid) continue;
    const prev = invoiceTotalsByCustId.get(cid) || { total: 0, remaining: 0 };
    prev.total += Number(inv.total_amount || 0);
    prev.remaining += Number(inv.remaining_amount || 0);
    invoiceTotalsByCustId.set(cid, prev);
  }

  const genericLocationSkip = new Set([
    '',
    '-',
    'absen masuk lapangan',
    'absen pulang lapangan',
    'kantor / lapangan',
  ]);

  const storeMap = new Map<
    string,
    {
      storeKey: string;
      customerId: number | null;
      customerCode: string;
      storeName: string;
      customerPhone: string;
      customerAddress: string;
      areaId: number | null;
      areaName: string;
      subAreaId: number | null;
      subAreaName: string | null;
      visitCount: number;
      attendanceVisitCount: number;
      dailyReportCount: number;
      salesRepReportCount: number;
      collectionVisitCount: number;
      lastVisitAt: string | null;
      lastVisitDateKey: string | null;
      handledByMap: Map<number, { userId: number; fullName: string; userRole: any; employeeCategory: any }>;
      sellIn: ReturnType<typeof createEmptyMetricBucket>;
      sellOut: ReturnType<typeof createEmptyMetricBucket>;
      totalCollectedAmount: number;
      totalInvoiceAmountFromCol: number;
      totalRemainingAmountFromCol: number;
      collectionCount: number;
      latestPaymentStatus: string;
      latestPaymentAt: string | null;
    }
  >();

  const ensureStore = (opts: {
    customerId?: number | null;
    rawName?: string | null;
    areaId?: number | null;
    areaName?: string | null;
    subAreaId?: number | null;
    subAreaName?: string | null;
    customerCode?: string | null;
    customerPhone?: string | null;
    customerAddress?: string | null;
  }) => {
    const cid = opts.customerId && Number(opts.customerId) > 0 ? Number(opts.customerId) : null;
    const rawStr = String(opts.rawName || '').trim();
    const nk = normName(rawStr);
    if (!cid && genericLocationSkip.has(nk)) return null;

    const masterCust =
      (cid ? custById.get(cid) : null) || (nk ? custByNormName.get(nk) : null) || null;
    const resolvedCid = masterCust ? Number(masterCust.id) : cid;
    const resolvedName = String(rawStr || masterCust?.name || '').trim();
    const resolvedKey = resolvedCid ? `cust:${resolvedCid}` : `name:${normName(resolvedName)}`;
    if (!resolvedName || resolvedKey === 'name:') return null;

    let entry = storeMap.get(resolvedKey);
    const resolvedAid =
      opts.areaId ??
      (masterCust?.area_id ? Number(masterCust.area_id) : null);
    const resolvedSubId =
      opts.subAreaId ??
      (masterCust?.sub_area_id ? Number(masterCust.sub_area_id) : null);

    if (!entry) {
      entry = {
        storeKey: resolvedKey,
        customerId: resolvedCid,
        customerCode: String(opts.customerCode || masterCust?.code || ''),
        storeName: resolvedName,
        customerPhone: String(opts.customerPhone || masterCust?.phone || ''),
        customerAddress: String(opts.customerAddress || masterCust?.address || ''),
        areaId: resolvedAid,
        areaName: String(
          opts.areaName ||
            masterCust?.areas?.name ||
            (resolvedAid ? areaById.get(resolvedAid)?.name : '') ||
            '-'
        ),
        subAreaId: resolvedSubId,
        subAreaName:
          opts.subAreaName ||
          masterCust?.sub_areas?.name ||
          null,
        visitCount: 0,
        attendanceVisitCount: 0,
        dailyReportCount: 0,
        salesRepReportCount: 0,
        collectionVisitCount: 0,
        lastVisitAt: null,
        lastVisitDateKey: null,
        handledByMap: new Map(),
        sellIn: createEmptyMetricBucket(),
        sellOut: createEmptyMetricBucket(),
        totalCollectedAmount: 0,
        totalInvoiceAmountFromCol: 0,
        totalRemainingAmountFromCol: 0,
        collectionCount: 0,
        latestPaymentStatus: 'Belum Ada Tagihan',
        latestPaymentAt: null,
      };
      storeMap.set(resolvedKey, entry);
    }
    return entry;
  };

  const touchStoreVisit = (
    entry: NonNullable<ReturnType<typeof ensureStore>>,
    uid: number,
    iso: string | null | undefined,
    dateKey: string | null | undefined
  ) => {
    entry.visitCount += 1;
    if (iso && (!entry.lastVisitAt || iso > entry.lastVisitAt)) {
      entry.lastVisitAt = iso;
      if (dateKey) entry.lastVisitDateKey = dateKey;
    } else if (dateKey && (!entry.lastVisitDateKey || dateKey > entry.lastVisitDateKey)) {
      entry.lastVisitDateKey = dateKey;
    }
    const u = userById.get(uid);
    if (u && !entry.handledByMap.has(uid)) {
      entry.handledByMap.set(uid, {
        userId: u.id,
        fullName: u.fullName,
        userRole: u.role as any,
        employeeCategory: u.employeeCategory as any,
      });
    }
  };

  const applyLineItemToBucket = (
    entry: NonNullable<ReturnType<typeof ensureStore>>,
    it: any,
    fallbackTx: 'sell_in' | 'sell_out'
  ) => {
    const txType: 'sell_in' | 'sell_out' =
      (it.transactionType || it.transaction_type || fallbackTx) === 'sell_out'
        ? 'sell_out'
        : 'sell_in';
    if (transactionTypeFilter === 'sell_in' && txType !== 'sell_in') return;
    if (transactionTypeFilter === 'sell_out' && txType !== 'sell_out') return;
    const bucket = txType === 'sell_out' ? entry.sellOut : entry.sellIn;

    const pid = Number(it.productId ?? it.product_id ?? 0);
    const prod = pid ? productMap.get(pid) : null;
    const orderUnit = String(it.orderUnit ?? it.order_unit ?? 'pack').toLowerCase();
    const rawQty = Number(it.quantity ?? it.qty ?? 0);
    const ppc = Number(it.packsPerCarton ?? it.packs_per_carton ?? prod?.packs_per_carton ?? 0);
    const eqPacks =
      Number(it.equivalentPacks ?? it.equivalent_packs ?? 0) ||
      ((orderUnit === 'ctn' || orderUnit === 'dus') && ppc > 0 ? rawQty * ppc : rawQty);
    const unitPrice = Number(it.unitPrice ?? it.unit_price ?? prod?.unit_price ?? 0);
    const amt = Number(it.totalAmount ?? it.total_amount ?? 0) || Math.round(eqPacks * unitPrice);
    const grams = eqPacks * Number(it.gramasiGrams ?? it.gramasi_grams ?? prod?.gramasi_grams ?? 0);

    bucket.amount += amt;
    bucket.packQty += eqPacks;
    bucket.weightGrams += grams;
    if ((orderUnit === 'ctn' || orderUnit === 'dus') && rawQty > 0) {
      bucket.ctnOrderQty += rawQty;
    } else {
      bucket.packOrderQty += eqPacks;
    }
  };

  // Pair Check-In & Check-Out for the same (store, user, date) as 1 logical visit instead of 2
  const storeCheckInOutMap = new Map<string, { inCount: number; outCount: number }>();
  for (const v of attendanceVisits) {
    const uid = Number(v.userId ?? v.user_id ?? 0);
    const dk = String(v.dateKey ?? v.date_key ?? '').trim();
    const rt = String(v.recordType ?? v.record_type ?? '').trim().toLowerCase();
    const entry = ensureStore({
      rawName: v.clientName ?? v.client_name,
      areaId: v.areaId ?? v.area_id ?? userById.get(uid)?.areaId,
      areaName: v.areaName ?? v.area_name ?? userById.get(uid)?.areaName,
      subAreaId: v.subAreaId ?? v.sub_area_id ?? userById.get(uid)?.subAreaId,
      subAreaName: v.subAreaName ?? v.sub_area_name ?? userById.get(uid)?.subAreaName,
    });
    if (!entry) continue;

    if (rt === 'check_in' || rt === 'check_out') {
      const pairKey = `${entry.storeKey}::${uid}::${dk}`;
      const prev = storeCheckInOutMap.get(pairKey) || { inCount: 0, outCount: 0 };
      const prevLogical = Math.max(prev.inCount, prev.outCount);
      if (rt === 'check_in') prev.inCount += 1;
      else prev.outCount += 1;
      const nextLogical = Math.max(prev.inCount, prev.outCount);
      storeCheckInOutMap.set(pairKey, prev);

      const delta = nextLogical - prevLogical;
      if (delta > 0) {
        entry.attendanceVisitCount += delta;
        entry.visitCount += delta;
      }
      const iso = v.capturedAt ?? v.captured_at;
      if (iso && (!entry.lastVisitAt || iso > entry.lastVisitAt)) {
        entry.lastVisitAt = iso;
        if (dk) entry.lastVisitDateKey = dk;
      } else if (dk && (!entry.lastVisitDateKey || dk > entry.lastVisitDateKey)) {
        entry.lastVisitDateKey = dk;
      }
      const u = userById.get(uid);
      if (u && !entry.handledByMap.has(uid)) {
        entry.handledByMap.set(uid, {
          userId: u.id,
          fullName: u.fullName,
          userRole: u.role as any,
          employeeCategory: u.employeeCategory as any,
        });
      }
    } else {
      entry.attendanceVisitCount += 1;
      touchStoreVisit(entry, uid, v.capturedAt ?? v.captured_at, dk);
    }
  }

  for (const d of dailyReports) {
    const uid = Number(d.userId ?? d.user_id ?? 0);
    const u = userById.get(uid);
    const name = d.reportType === 'event' ? d.eventName || d.clientName : d.clientName;
    const entry = ensureStore({
      rawName: name,
      areaId: d.areaId ?? u?.areaId,
      areaName: d.areaName ?? u?.areaName,
      subAreaId: d.subAreaId ?? u?.subAreaId,
      subAreaName: d.subAreaName ?? u?.subAreaName,
    });
    if (!entry) continue;
    entry.dailyReportCount += 1;
    touchStoreVisit(entry, uid, d.reportedAt, d.dateKey);
    const items = Array.isArray(d.salesItems) ? d.salesItems : [];
    const defaultTx: 'sell_in' | 'sell_out' = d.transactionType === 'sell_in' ? 'sell_in' : 'sell_out';
    for (const it of items) applyLineItemToBucket(entry, it, defaultTx);
  }

  for (const sr of salesRepReports) {
    const uid = Number(sr.userId ?? sr.user_id ?? 0);
    const u = userById.get(uid);
    const name = sr.subType === 'noo' ? sr.outletName || sr.clientName : sr.clientName;
    const entry = ensureStore({
      customerId: sr.customerId,
      rawName: name,
      areaId: sr.areaId ?? u?.areaId,
      areaName: sr.customerAreaName || sr.areaName || u?.areaName,
      subAreaId: sr.subAreaId ?? u?.subAreaId,
      subAreaName: sr.customerSubAreaName || sr.subAreaName || u?.subAreaName,
      customerCode: sr.customerCode,
      customerPhone: sr.customerPhone,
      customerAddress: sr.customerAddress,
    });
    if (!entry) continue;
    entry.salesRepReportCount += 1;
    touchStoreVisit(entry, uid, sr.reportedAt, sr.dateKey);
    if (sr.subType === 'po') {
      const items = Array.isArray(sr.poItems) ? sr.poItems : [];
      for (const it of items) applyLineItemToBucket(entry, it, 'sell_in');
    }
  }

  for (const c of collectionReports) {
    const uid = Number(c.userId ?? c.user_id ?? 0);
    const u = userById.get(uid);
    const entry = ensureStore({
      customerId: c.customerId ?? c.customer_id,
      rawName: c.customerName ?? c.customer_name,
      areaId: c.areaId ?? c.area_id ?? u?.areaId,
      areaName: c.areaName ?? c.area_name ?? u?.areaName,
      subAreaId: c.subAreaId ?? c.sub_area_id ?? u?.subAreaId,
      subAreaName: c.subAreaName ?? c.sub_area_name ?? u?.subAreaName,
    });
    if (!entry) continue;
    entry.collectionVisitCount += 1;
    entry.collectionCount += 1;
    entry.totalCollectedAmount += Number(c.collectedAmount ?? c.collected_amount ?? 0);
    entry.totalInvoiceAmountFromCol += Number(c.invoiceTotal ?? c.invoice_total ?? 0);
    entry.totalRemainingAmountFromCol += Number(c.remainingAmount ?? c.remaining_amount ?? 0);
    const visitedIso = c.visitedAt ?? c.visited_at ?? null;
    if (visitedIso && (!entry.latestPaymentAt || visitedIso > entry.latestPaymentAt)) {
      entry.latestPaymentAt = visitedIso;
      entry.latestPaymentStatus = String(c.visitStatus ?? c.visit_status ?? 'Tercatat');
    }
    touchStoreVisit(entry, uid, visitedIso, c.dateKey ?? c.date_key);
  }

  // Include direct sales rows not mirrored from daily_report or sales_rep_po
  for (const s of salesRows) {
    const src = String(s.sourceType ?? s.source_type ?? 'direct');
    if (src === 'daily_report' || src === 'sales_rep_po') continue;
    const uid = Number(s.userId ?? s.user_id ?? 0);
    const u = userById.get(uid);
    const entry = ensureStore({
      rawName: s.clientName ?? s.client_name,
      areaId: s.areaId ?? s.area_id ?? u?.areaId,
      areaName: s.areaName ?? s.area_name ?? u?.areaName,
      subAreaId: s.subAreaId ?? s.sub_area_id ?? u?.subAreaId,
      subAreaName: s.subAreaName ?? s.sub_area_name ?? u?.subAreaName,
    });
    if (!entry) continue;
    touchStoreVisit(entry, uid, s.reportedAt ?? s.reported_at, s.dateKey ?? s.date_key);
    applyLineItemToBucket(entry, s, (s.transactionType ?? s.transaction_type) === 'sell_out' ? 'sell_out' : 'sell_in');
  }

  const storeSummary = Array.from(storeMap.values())
    .filter((st) => {
      if (filterAreaId && st.areaId && st.areaId !== filterAreaId) return false;
      if (filterSubAreaId && st.subAreaId && st.subAreaId !== filterSubAreaId) return false;
      return true;
    })
    .map((st) => {
      st.sellIn.weightKg = gramsToKg(st.sellIn.weightGrams);
      st.sellIn.weightTons = gramsToTons(st.sellIn.weightGrams);
      st.sellOut.weightKg = gramsToKg(st.sellOut.weightGrams);
      st.sellOut.weightTons = gramsToTons(st.sellOut.weightGrams);

      const invMeta = st.customerId ? invoiceTotalsByCustId.get(st.customerId) : null;
      const totalInvoiceAmount = invMeta ? invMeta.total : st.totalInvoiceAmountFromCol;
      const totalRemainingAmount = invMeta ? invMeta.remaining : st.totalRemainingAmountFromCol;
      const latestPaymentStatus =
        st.collectionCount > 0
          ? st.latestPaymentStatus
          : totalInvoiceAmount > 0 && totalRemainingAmount <= 0
          ? 'Lunas'
          : totalRemainingAmount > 0
          ? 'Belum Lunas'
          : 'Belum Ada Tagihan';

      const totalAmount = st.sellIn.amount + st.sellOut.amount;
      const totalPackQty = st.sellIn.packQty + st.sellOut.packQty;
      const totalCtnOrderQty = st.sellIn.ctnOrderQty + st.sellOut.ctnOrderQty;
      const totalPackOrderQty = st.sellIn.packOrderQty + st.sellOut.packOrderQty;
      const totalWeightGrams = st.sellIn.weightGrams + st.sellOut.weightGrams;

      return {
        storeKey: st.storeKey,
        customerId: st.customerId,
        customerCode: st.customerCode,
        storeName: st.storeName,
        customerPhone: st.customerPhone,
        customerAddress: st.customerAddress,
        areaId: st.areaId,
        areaName: st.areaName,
        subAreaId: st.subAreaId,
        subAreaName: st.subAreaName,
        visitCount: st.visitCount,
        attendanceVisitCount: st.attendanceVisitCount,
        dailyReportCount: st.dailyReportCount,
        salesRepReportCount: st.salesRepReportCount,
        collectionVisitCount: st.collectionVisitCount,
        lastVisitAt: st.lastVisitAt,
        lastVisitDateKey: st.lastVisitDateKey,
        handledByUsers: Array.from(st.handledByMap.values()),
        sellIn: st.sellIn,
        sellOut: st.sellOut,
        totalAmount,
        totalPackQty,
        totalCtnOrderQty,
        totalPackOrderQty,
        totalWeightGrams,
        totalWeightKg: gramsToKg(totalWeightGrams),
        totalWeightTons: gramsToTons(totalWeightGrams),
        totalInvoiceAmount,
        totalCollectedAmount: st.totalCollectedAmount,
        totalRemainingAmount,
        collectionCount: st.collectionCount,
        latestPaymentStatus,
        latestPaymentAt: st.latestPaymentAt,
      };
    })
    .sort((a, b) => b.totalAmount - a.totalAmount || b.visitCount - a.visitCount);

  return { areaSummary, storeSummary };
}

async function loadNooMetaFallbackMap(supabase: any): Promise<Record<string, NooChecklistMeta>> {
  try {
    const { data } = await supabase
      .from('app_settings')
      .select('value')
      .eq('key', NOO_META_FALLBACK_SETTINGS_KEY)
      .maybeSingle();
    const parsed = safeJsonParse<Record<string, NooChecklistMeta>>(data?.value, {});
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

async function saveNooMetaFallbackEntry(
  supabase: any,
  keys: string[],
  meta: NooChecklistMeta
): Promise<void> {
  const cleanKeys = keys.filter(Boolean);
  if (cleanKeys.length === 0) return;
  try {
    const current = await loadNooMetaFallbackMap(supabase);
    for (const k of cleanKeys) {
      current[k] = meta;
    }
    await supabase.from('app_settings').upsert({
      key: NOO_META_FALLBACK_SETTINGS_KEY,
      value: JSON.stringify(current),
    });
  } catch {
    // Non-fatal fallback persistence
  }
}

const ABSENCE_APPROVAL_META_SETTINGS_KEY = 'absence_approval_meta_v1';

interface AbsenceApprovalMeta {
  approvalStatus: AbsenceApprovalStatus;
  approvalNote: string;
  approvedBy: number | null;
  approvedByName: string | null;
  approvedAt: string | null;
}

async function loadAbsenceApprovalMetaMap(
  supabase: any
): Promise<Record<string, AbsenceApprovalMeta>> {
  try {
    const { data } = await supabase
      .from('app_settings')
      .select('value')
      .eq('key', ABSENCE_APPROVAL_META_SETTINGS_KEY)
      .maybeSingle();
    const parsed = safeJsonParse<Record<string, AbsenceApprovalMeta>>(data?.value, {});
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function parseAbsenceApprovalMetaFromSettings(
  rawValue: unknown
): Record<string, AbsenceApprovalMeta> {
  const parsed = safeJsonParse<Record<string, AbsenceApprovalMeta>>(rawValue, {});
  return parsed && typeof parsed === 'object' ? parsed : {};
}

async function saveAbsenceApprovalMetaEntry(
  supabase: any,
  reportId: number,
  meta: AbsenceApprovalMeta
): Promise<void> {
  if (!Number.isInteger(reportId) || reportId <= 0) return;
  try {
    const current = await loadAbsenceApprovalMetaMap(supabase);
    current[String(reportId)] = meta;
    await supabase.from('app_settings').upsert({
      key: ABSENCE_APPROVAL_META_SETTINGS_KEY,
      value: JSON.stringify(current),
    });
  } catch {
    // Non-fatal fallback persistence
  }
}

const CUSTOMER_EXTRA_META_SETTINGS_KEY = 'customer_extra_meta_json';

interface CustomerExtraMeta {
  outletType?: string;
  terminDays?: number | null;
  creditLimit?: number | null;
}

async function loadCustomerExtraMetaMap(
  supabase: any
): Promise<Record<string, CustomerExtraMeta>> {
  try {
    const { data } = await supabase
      .from('app_settings')
      .select('value')
      .eq('key', CUSTOMER_EXTRA_META_SETTINGS_KEY)
      .maybeSingle();
    const parsed = safeJsonParse<Record<string, CustomerExtraMeta>>(data?.value, {});
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

async function saveCustomerExtraMetaEntries(
  supabase: any,
  entries: Record<string, CustomerExtraMeta>
): Promise<void> {
  const keys = Object.keys(entries || {});
  if (keys.length === 0) return;
  try {
    const current = await loadCustomerExtraMetaMap(supabase);
    for (const k of keys) {
      const incoming = entries[k];
      if (!incoming) continue;
      current[k] = {
        ...(current[k] || {}),
        ...(incoming.outletType !== undefined
          ? { outletType: String(incoming.outletType || '').trim() }
          : {}),
        ...(incoming.terminDays !== undefined
          ? {
              terminDays:
                incoming.terminDays !== null && Number.isFinite(Number(incoming.terminDays))
                  ? Math.max(0, Math.round(Number(incoming.terminDays)))
                  : null,
            }
          : {}),
        ...(incoming.creditLimit !== undefined
          ? {
              creditLimit:
                incoming.creditLimit !== null && Number.isFinite(Number(incoming.creditLimit))
                  ? Math.max(0, Math.round(Number(incoming.creditLimit)))
                  : null,
            }
          : {}),
      };
    }
    await supabase.from('app_settings').upsert({
      key: CUSTOMER_EXTRA_META_SETTINGS_KEY,
      value: JSON.stringify(current),
    });
  } catch {
    // Non-fatal fallback persistence
  }
}

function mapCustomerRow(
  c: any,
  extraMetaMap?: Record<string, CustomerExtraMeta>,
  areaNameOverride?: string | null,
  subAreaNameOverride?: string | null,
  invoiceAgg?: { unpaidCount: number; totalRemaining: number } | null
) {
  const meta = extraMetaMap ? extraMetaMap[String(c.id)] : undefined;
  return {
    id: Number(c.id),
    code: String(c.code || ''),
    name: String(c.name || ''),
    phone: String(c.phone || ''),
    address: String(c.address || ''),
    areaId: c.area_id ? Number(c.area_id) : null,
    areaName: c.areas?.name || areaNameOverride || null,
    subAreaId: c.sub_area_id ? Number(c.sub_area_id) : null,
    subAreaName: c.sub_areas?.name || subAreaNameOverride || null,
    outletType: String(c.outlet_type ?? meta?.outletType ?? '').trim(),
    terminDays:
      c.termin_days !== undefined && c.termin_days !== null
        ? Number(c.termin_days)
        : meta?.terminDays ?? null,
    creditLimit:
      c.credit_limit !== undefined && c.credit_limit !== null
        ? Number(c.credit_limit)
        : meta?.creditLimit ?? null,
    isActive: Boolean(c.is_active),
    ...(invoiceAgg
      ? {
          unpaidCount: invoiceAgg.unpaidCount,
          totalRemaining: invoiceAgg.totalRemaining,
        }
      : {}),
  };
}

function resolveAbsenceApprovalFromRow(
  row: any,
  fallbackMeta?: Partial<AbsenceApprovalMeta> | null
): AbsenceApprovalMeta {
  const absenceType = String(row?.absence_type || row?.absenceType || '');
  const needsApproval = requiresAbsenceApproval(absenceType);
  const validStatuses: AbsenceApprovalStatus[] = [
    'not_required',
    'pending',
    'approved',
    'rejected',
  ];

  const rawColStatus = String(row?.approval_status || '').trim() as AbsenceApprovalStatus;
  const hasExplicitColDecision =
    rawColStatus === 'approved' || rawColStatus === 'rejected';
  const rawFallbackStatus = String(
    fallbackMeta?.approvalStatus || ''
  ).trim() as AbsenceApprovalStatus;
  const hasExplicitFallbackDecision =
    rawFallbackStatus === 'approved' || rawFallbackStatus === 'rejected';

  let approvalStatus: AbsenceApprovalStatus;
  if (!needsApproval) {
    approvalStatus = 'not_required';
  } else if (hasExplicitColDecision) {
    approvalStatus = rawColStatus;
  } else if (hasExplicitFallbackDecision) {
    approvalStatus = rawFallbackStatus;
  } else if (validStatuses.includes(rawColStatus) && rawColStatus !== 'not_required') {
    approvalStatus = rawColStatus;
  } else if (validStatuses.includes(rawFallbackStatus) && rawFallbackStatus !== 'not_required') {
    approvalStatus = rawFallbackStatus;
  } else {
    approvalStatus = 'pending';
  }

  const useColMeta = hasExplicitColDecision || Boolean(row?.approved_at || row?.approved_by);
  const approvalNote = String(
    useColMeta
      ? row?.approval_note ?? fallbackMeta?.approvalNote ?? ''
      : fallbackMeta?.approvalNote ?? row?.approval_note ?? ''
  );
  const approvedByRaw = useColMeta
    ? row?.approved_by ?? fallbackMeta?.approvedBy ?? null
    : fallbackMeta?.approvedBy ?? row?.approved_by ?? null;
  const approvedBy =
    approvedByRaw !== null && approvedByRaw !== undefined && Number(approvedByRaw) > 0
      ? Number(approvedByRaw)
      : null;
  const approvedByNameRaw = useColMeta
    ? row?.approved_by_name || fallbackMeta?.approvedByName || ''
    : fallbackMeta?.approvedByName || row?.approved_by_name || '';
  const approvedAtRaw = useColMeta
    ? row?.approved_at || fallbackMeta?.approvedAt || null
    : fallbackMeta?.approvedAt || row?.approved_at || null;

  return {
    approvalStatus,
    approvalNote,
    approvedBy,
    approvedByName: approvedByNameRaw ? String(approvedByNameRaw) : null,
    approvedAt: approvedAtRaw ? String(approvedAtRaw) : null,
  };
}

function canViewerApproveAbsenceReport(
  viewer: any,
  targetUserId: number,
  targetUserRole: string | null | undefined,
  manageableUserIdSet: Set<number>,
  absenceType: string | null | undefined
): boolean {
  if (!viewer || !requiresAbsenceApproval(absenceType)) return false;
  const viewerRank = getRoleRank(viewer.role);
  if (viewerRank < 2) return false;
  // Block self-approval for non-Super Admin roles
  if (Number(viewer.id) === Number(targetUserId) && viewerRank < 6) return false;
  if (viewerRank >= 6) return true;
  const targetRank = getRoleRank(targetUserRole || 'Karyawan');
  if (viewerRank <= targetRank) return false;
  if (viewerRank === 5) return targetRank < 6;
  return manageableUserIdSet.has(Number(targetUserId));
}

function resolveNooChecklistFromRow(
  row: any,
  fallbackMeta?: Partial<NooChecklistMeta> | null
): NooChecklistMeta {
  const hasColForm = row?.form_filled !== undefined || row?.formFilled !== undefined;
  const hasColKtp = row?.ktp_completed !== undefined || row?.ktpCompleted !== undefined;
  const hasColNpwp = row?.npwp_completed !== undefined || row?.npwpCompleted !== undefined;
  const hasColSiup = row?.siup_completed !== undefined || row?.siupCompleted !== undefined;
  const hasColStatus =
    (row?.registration_status !== undefined && row?.registration_status !== null && row?.registration_status !== '') ||
    (row?.registrationStatus !== undefined && row?.registrationStatus !== null && row?.registrationStatus !== '');

  return {
    formFilled: hasColForm
      ? Boolean(row.form_filled ?? row.formFilled)
      : Boolean(fallbackMeta?.formFilled),
    ktpCompleted: hasColKtp
      ? Boolean(row.ktp_completed ?? row.ktpCompleted)
      : Boolean(fallbackMeta?.ktpCompleted),
    npwpCompleted: hasColNpwp
      ? Boolean(row.npwp_completed ?? row.npwpCompleted)
      : Boolean(fallbackMeta?.npwpCompleted),
    siupCompleted: hasColSiup
      ? Boolean(row.siup_completed ?? row.siupCompleted)
      : Boolean(fallbackMeta?.siupCompleted),
    registrationStatus: hasColStatus
      ? normalizeNooRegistrationStatus(row.registration_status ?? row.registrationStatus)
      : normalizeNooRegistrationStatus(fallbackMeta?.registrationStatus),
  };
}

function mapNooOutletRow(row: any, fallbackMap?: Record<string, NooChecklistMeta>) {
  const id = Number(row.id || 0);
  const salesRepReportId =
    row.sales_rep_report_id !== null && row.sales_rep_report_id !== undefined
      ? Number(row.sales_rep_report_id)
      : row.salesRepReportId !== null && row.salesRepReportId !== undefined
      ? Number(row.salesRepReportId)
      : null;
  const metaFallback =
    (id && fallbackMap?.[`noo:${id}`]) ||
    (salesRepReportId && fallbackMap?.[`sr:${salesRepReportId}`]) ||
    null;
  const checklist = resolveNooChecklistFromRow(row, metaFallback);
  const photoFilename = String(row.photo_filename ?? row.photoFilename ?? '').trim();
  const rawPhotoUrl = String(row.photo_url ?? row.photoUrl ?? '').trim();
  const photoUrl = rawPhotoUrl || (photoFilename ? resolveStorageUrl(photoFilename) : '');
  const latRaw = row.lat;
  const lngRaw = row.lng;
  const accRaw = row.accuracy;

  return {
    id,
    outletName: String(row.outlet_name ?? row.outletName ?? '').trim(),
    outletAddress: String(row.outlet_address ?? row.outletAddress ?? '').trim(),
    outletOwner: String(row.outlet_owner ?? row.outletOwner ?? '').trim(),
    outletPhone: String(row.outlet_phone ?? row.outletPhone ?? '').trim(),
    outletType: String(row.outlet_type ?? row.outletType ?? '').trim(),
    outletPotential: String(row.outlet_potential ?? row.outletPotential ?? '').trim(),
    areaId:
      row.area_id !== undefined && row.area_id !== null && row.area_id !== ''
        ? Number(row.area_id)
        : row.areaId !== undefined && row.areaId !== null && row.areaId !== ''
        ? Number(row.areaId)
        : null,
    areaName: String(row.area_name ?? row.areaName ?? row.areas?.name ?? '').trim(),
    subAreaId:
      row.sub_area_id !== undefined && row.sub_area_id !== null && row.sub_area_id !== ''
        ? Number(row.sub_area_id)
        : row.subAreaId !== undefined && row.subAreaId !== null && row.subAreaId !== ''
        ? Number(row.subAreaId)
        : null,
    subAreaName: String(row.sub_area_name ?? row.subAreaName ?? row.sub_areas?.name ?? '').trim(),
    lat: latRaw !== null && latRaw !== undefined && latRaw !== '' && Number.isFinite(Number(latRaw)) ? Number(latRaw) : null,
    lng: lngRaw !== null && lngRaw !== undefined && lngRaw !== '' && Number.isFinite(Number(lngRaw)) ? Number(lngRaw) : null,
    accuracy: accRaw !== null && accRaw !== undefined && accRaw !== '' && Number.isFinite(Number(accRaw)) ? Number(accRaw) : null,
    formFilled: checklist.formFilled,
    ktpCompleted: checklist.ktpCompleted,
    npwpCompleted: checklist.npwpCompleted,
    siupCompleted: checklist.siupCompleted,
    registrationStatus: checklist.registrationStatus,
    notes: String(row.notes ?? '').trim(),
    fieldNotes: String(row.field_notes ?? row.fieldNotes ?? '').trim(),
    photoFilename,
    photoUrl,
    salesRepReportId,
    createdByUserId:
      row.created_by_user_id !== null && row.created_by_user_id !== undefined
        ? Number(row.created_by_user_id)
        : row.createdByUserId !== null && row.createdByUserId !== undefined
        ? Number(row.createdByUserId)
        : null,
    createdByName: String(row.created_by_name ?? row.createdByName ?? '').trim(),
    updatedByUserId:
      row.updated_by_user_id !== null && row.updated_by_user_id !== undefined
        ? Number(row.updated_by_user_id)
        : row.updatedByUserId !== null && row.updatedByUserId !== undefined
        ? Number(row.updatedByUserId)
        : null,
    updatedByName: String(row.updated_by_name ?? row.updatedByName ?? '').trim(),
    dateKey: String(row.date_key ?? row.dateKey ?? '').trim(),
    createdAt: String(row.created_at ?? row.createdAt ?? '').trim(),
    updatedAt: String(row.updated_at ?? row.updatedAt ?? row.created_at ?? row.createdAt ?? '').trim(),
  };
}

async function loadNooOutletsFallback(supabase: any): Promise<ReturnType<typeof mapNooOutletRow>[]> {
  try {
    const { data } = await supabase
      .from('app_settings')
      .select('value')
      .eq('key', NOO_OUTLETS_FALLBACK_SETTINGS_KEY)
      .maybeSingle();
    const parsed = safeJsonParse<any[]>(data?.value, []);
    return Array.isArray(parsed) ? parsed.map((r) => mapNooOutletRow(r)) : [];
  } catch {
    return [];
  }
}

async function saveNooOutletsFallback(supabase: any, list: any[]): Promise<void> {
  await supabase.from('app_settings').upsert({
    key: NOO_OUTLETS_FALLBACK_SETTINGS_KEY,
    value: JSON.stringify(list),
  });
}

async function loadNooOutletsAndMetaSafe(supabase: any): Promise<{
  outlets: ReturnType<typeof mapNooOutletRow>[];
  bySalesRepId: Map<number, ReturnType<typeof mapNooOutletRow>>;
  metaFallbackMap: Record<string, NooChecklistMeta>;
  usingFallbackStorage: boolean;
}> {
  const metaFallbackMap = await loadNooMetaFallbackMap(supabase);
  let outlets: ReturnType<typeof mapNooOutletRow>[] = [];
  let usingFallbackStorage = false;
  try {
    const res = await supabase.from('noo_outlets').select('*').order('created_at', { ascending: false });
    if (res.error) {
      if (isMissingTableOrSchemaCacheError(res.error, 'noo_outlets')) {
        usingFallbackStorage = true;
        outlets = await loadNooOutletsFallback(supabase);
      }
    } else {
      outlets = (res.data || []).map((r: any) => mapNooOutletRow(r, metaFallbackMap));
    }
  } catch {
    usingFallbackStorage = true;
    outlets = await loadNooOutletsFallback(supabase);
  }
  const bySalesRepId = new Map<number, ReturnType<typeof mapNooOutletRow>>();
  for (const o of outlets) {
    if (o.salesRepReportId) {
      bySalesRepId.set(o.salesRepReportId, o);
    }
  }
  return { outlets, bySalesRepId, metaFallbackMap, usingFallbackStorage };
}

async function upsertNooOutletSafe(
  supabase: any,
  payload: {
    outletName: string;
    outletAddress: string;
    outletOwner: string;
    outletPhone: string;
    outletType: string;
    outletPotential: string;
    areaId: number | null;
    areaName: string;
    subAreaId: number | null;
    subAreaName: string;
    lat: number | null;
    lng: number | null;
    accuracy: number | null;
    formFilled: boolean;
    ktpCompleted: boolean;
    npwpCompleted: boolean;
    siupCompleted: boolean;
    registrationStatus: NooRegistrationStatusValue;
    notes: string;
    fieldNotes: string;
    photoFilename: string;
    photoUrl: string;
    salesRepReportId: number | null;
    createdByUserId: number | null;
    createdByName: string;
    updatedByUserId?: number | null;
    updatedByName?: string;
    dateKey: string;
    timestampIso: string;
  }
): Promise<{ outlet: ReturnType<typeof mapNooOutletRow>; usingFallbackStorage: boolean }> {
  const checklistMeta: NooChecklistMeta = {
    formFilled: Boolean(payload.formFilled),
    ktpCompleted: Boolean(payload.ktpCompleted),
    npwpCompleted: Boolean(payload.npwpCompleted),
    siupCompleted: Boolean(payload.siupCompleted),
    registrationStatus: normalizeNooRegistrationStatus(payload.registrationStatus),
  };

  const fullRow: Record<string, any> = {
    outlet_name: payload.outletName,
    outlet_address: payload.outletAddress,
    outlet_owner: payload.outletOwner,
    outlet_phone: payload.outletPhone,
    outlet_type: payload.outletType,
    outlet_potential: payload.outletPotential,
    area_id: payload.areaId,
    area_name: payload.areaName,
    sub_area_id: payload.subAreaId,
    sub_area_name: payload.subAreaName,
    lat: payload.lat,
    lng: payload.lng,
    accuracy: payload.accuracy,
    form_filled: checklistMeta.formFilled,
    ktp_completed: checklistMeta.ktpCompleted,
    npwp_completed: checklistMeta.npwpCompleted,
    siup_completed: checklistMeta.siupCompleted,
    registration_status: checklistMeta.registrationStatus,
    notes: payload.notes,
    field_notes: payload.fieldNotes,
    photo_filename: payload.photoFilename,
    photo_url: payload.photoUrl,
    sales_rep_report_id: payload.salesRepReportId,
    created_by_user_id: payload.createdByUserId,
    created_by_name: payload.createdByName,
    updated_by_user_id: payload.updatedByUserId ?? payload.createdByUserId,
    updated_by_name: payload.updatedByName ?? payload.createdByName,
    date_key: payload.dateKey,
    updated_at: payload.timestampIso,
  };

  const minimalRow: Record<string, any> = {
    outlet_name: payload.outletName,
    outlet_address: payload.outletAddress,
    outlet_owner: payload.outletOwner,
    outlet_phone: payload.outletPhone,
    outlet_type: payload.outletType,
    outlet_potential: payload.outletPotential,
    area_name: payload.areaName,
    lat: payload.lat,
    lng: payload.lng,
    notes: payload.notes,
    field_notes: payload.fieldNotes,
    photo_url: payload.photoUrl,
    created_by_name: payload.createdByName,
    date_key: payload.dateKey,
  };

  // Check if linked row already exists by sales_rep_report_id
  let existingRow: any = null;
  if (payload.salesRepReportId) {
    const findRes = await supabase
      .from('noo_outlets')
      .select('*')
      .eq('sales_rep_report_id', payload.salesRepReportId)
      .maybeSingle();
    if (findRes.error && isMissingTableOrSchemaCacheError(findRes.error, 'noo_outlets')) {
      const list = await loadNooOutletsFallback(supabase);
      const idx = list.findIndex((o) => o.salesRepReportId === payload.salesRepReportId);
      if (idx >= 0) {
        const updated = mapNooOutletRow({
          ...list[idx],
          ...fullRow,
          id: list[idx].id,
          created_at: list[idx].createdAt || payload.timestampIso,
        });
        list[idx] = updated;
        await saveNooOutletsFallback(supabase, list);
        await saveNooMetaFallbackEntry(supabase, [`noo:${updated.id}`, `sr:${payload.salesRepReportId}`], checklistMeta);
        return { outlet: updated, usingFallbackStorage: true };
      }
      const nextId = list.reduce((m, item) => Math.max(m, Number(item.id || 0)), 0) + 1;
      const inserted = mapNooOutletRow({ ...fullRow, id: nextId, created_at: payload.timestampIso });
      await saveNooOutletsFallback(supabase, [inserted, ...list]);
      await saveNooMetaFallbackEntry(supabase, [`noo:${inserted.id}`, `sr:${payload.salesRepReportId}`], checklistMeta);
      return { outlet: inserted, usingFallbackStorage: true };
    }
    if (!findRes.error && findRes.data) {
      existingRow = findRes.data;
    }
  }

  let res: any;
  let usedColumnFallback = false;
  if (existingRow) {
    res = await supabase
      .from('noo_outlets')
      .update(fullRow)
      .eq('id', Number(existingRow.id))
      .select()
      .single();
    if (res.error && isMissingColumnOrSchemaCacheError(res.error)) {
      usedColumnFallback = true;
      res = await supabase
        .from('noo_outlets')
        .update(minimalRow)
        .eq('id', Number(existingRow.id))
        .select()
        .single();
    }
  } else {
    res = await supabase
      .from('noo_outlets')
      .insert({ ...fullRow, created_at: payload.timestampIso })
      .select()
      .single();
    if (res.error && isMissingTableOrSchemaCacheError(res.error, 'noo_outlets')) {
      const list = await loadNooOutletsFallback(supabase);
      const nextId = list.reduce((m, item) => Math.max(m, Number(item.id || 0)), 0) + 1;
      const inserted = mapNooOutletRow({ ...fullRow, id: nextId, created_at: payload.timestampIso });
      await saveNooOutletsFallback(supabase, [inserted, ...list]);
      await saveNooMetaFallbackEntry(
        supabase,
        [`noo:${inserted.id}`, payload.salesRepReportId ? `sr:${payload.salesRepReportId}` : ''],
        checklistMeta
      );
      return { outlet: inserted, usingFallbackStorage: true };
    }
    if (res.error && isMissingColumnOrSchemaCacheError(res.error)) {
      usedColumnFallback = true;
      res = await supabase
        .from('noo_outlets')
        .insert(minimalRow)
        .select()
        .single();
    }
  }

  if (res.error || !res.data) {
    throw new ApiError(res.error?.message || 'Gagal menyimpan data NOO outlet.', 400);
  }

  const savedId = Number(res.data.id || 0);
  if (usedColumnFallback) {
    await saveNooMetaFallbackEntry(
      supabase,
      [savedId ? `noo:${savedId}` : '', payload.salesRepReportId ? `sr:${payload.salesRepReportId}` : ''],
      checklistMeta
    );
  }

  const mapped = mapNooOutletRow(res.data, {
    ...(savedId ? { [`noo:${savedId}`]: checklistMeta } : {}),
    ...(payload.salesRepReportId ? { [`sr:${payload.salesRepReportId}`]: checklistMeta } : {}),
  });
  return { outlet: mapped, usingFallbackStorage: usedColumnFallback };
}

type EmployeeTasksTableName = 'employee_tasks' | 'employee_notes_reminders';

let cachedPostgrestColumnsByTable: Map<string, Set<string>> | null = null;
let pendingPostgrestSchemaPromise: Promise<Map<string, Set<string>> | null> | null = null;
let cachedEmployeeTasksTable: EmployeeTasksTableName | null = null;
let cachedEmployeeTasksColumns: Set<string> | null = null;

function setCachedEmployeeTasksTarget(
  table: EmployeeTasksTableName,
  columns: Set<string> | null
): void {
  cachedEmployeeTasksTable = table;
  if (columns && columns.size > 0) {
    cachedEmployeeTasksColumns = columns;
  }
}

async function loadPostgrestTableColumnsMap(): Promise<Map<string, Set<string>> | null> {
  if (cachedPostgrestColumnsByTable) return cachedPostgrestColumnsByTable;
  if (pendingPostgrestSchemaPromise) return pendingPostgrestSchemaPromise;

  pendingPostgrestSchemaPromise = (async () => {
    try {
      const { supabaseUrl, supabaseAnonKey } = getSupabaseRestConfig();
      if (!supabaseUrl || !supabaseAnonKey) return null;

      const res = await fetch(`${supabaseUrl}/rest/v1/`, {
        method: 'GET',
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${supabaseAnonKey}`,
          Accept: 'application/openapi+json',
        },
      });
      if (!res.ok) return null;

      const spec = await res.json().catch(() => null);
      const defs = spec && typeof spec === 'object' ? (spec as any).definitions : null;
      if (!defs || typeof defs !== 'object') return null;

      const map = new Map<string, Set<string>>();
      for (const [tableName, def] of Object.entries(defs)) {
        const props = def && typeof def === 'object' ? (def as any).properties : null;
        if (props && typeof props === 'object') {
          map.set(tableName, new Set(Object.keys(props)));
        }
      }
      if (map.size > 0) {
        cachedPostgrestColumnsByTable = map;
        return map;
      }
      return null;
    } catch {
      return null;
    } finally {
      pendingPostgrestSchemaPromise = null;
    }
  })();

  return pendingPostgrestSchemaPromise;
}

async function resolveEmployeeTasksTarget(_supabase: any): Promise<{
  table: EmployeeTasksTableName;
  columns: Set<string> | null;
}> {
  if (cachedEmployeeTasksTable) {
    return {
      table: cachedEmployeeTasksTable,
      columns: cachedEmployeeTasksColumns,
    };
  }

  const schemaMap = await loadPostgrestTableColumnsMap();
  if (schemaMap) {
    if (schemaMap.has('employee_tasks')) {
      const cols = schemaMap.get('employee_tasks') || null;
      setCachedEmployeeTasksTarget('employee_tasks', cols);
      return { table: 'employee_tasks', columns: cols };
    }
    if (schemaMap.has('employee_notes_reminders')) {
      const cols = schemaMap.get('employee_notes_reminders') || null;
      setCachedEmployeeTasksTarget('employee_notes_reminders', cols);
      return { table: 'employee_notes_reminders', columns: cols };
    }
  }

  return {
    table: cachedEmployeeTasksTable || 'employee_tasks',
    columns: cachedEmployeeTasksColumns,
  };
}

interface EmployeeTaskWriteFields {
  assignedUserId?: number;
  creatorUserId?: number;
  title?: string;
  description?: string;
  dueDateKey?: string;
  dueTime?: string;
  priority?: string;
  recurrence?: string;
  status?: string;
  linkedStoreName?: string;
  linkedCustomerId?: number | null;
  linkedNooId?: number | null;
  linkedEmployeeId?: number | null;
  completedAt?: string | null;
  completedByUserId?: number | null;
  updatedAt?: string;
}

function mapEmployeeTaskWritePayload(
  fields: EmployeeTaskWriteFields,
  columns: Set<string> | null
): Record<string, any> {
  if (!columns || columns.size === 0) {
    const out: Record<string, any> = {};
    if (fields.assignedUserId !== undefined) out.assigned_user_id = fields.assignedUserId;
    if (fields.creatorUserId !== undefined) out.creator_user_id = fields.creatorUserId;
    if (fields.title !== undefined) out.title = fields.title;
    if (fields.description !== undefined) out.description = fields.description;
    if (fields.dueDateKey !== undefined) out.due_date_key = fields.dueDateKey;
    if (fields.dueTime !== undefined) out.due_time = fields.dueTime;
    if (fields.priority !== undefined) out.priority = fields.priority;
    if (fields.recurrence !== undefined) out.recurrence = fields.recurrence;
    if (fields.status !== undefined) out.status = fields.status;
    if (fields.linkedStoreName !== undefined) out.linked_store_name = fields.linkedStoreName;
    if (fields.linkedCustomerId !== undefined) out.linked_customer_id = fields.linkedCustomerId;
    if (fields.linkedNooId !== undefined) out.linked_noo_id = fields.linkedNooId;
    if (fields.linkedEmployeeId !== undefined) out.linked_employee_id = fields.linkedEmployeeId;
    if (fields.completedAt !== undefined) out.completed_at = fields.completedAt;
    if (fields.completedByUserId !== undefined) out.completed_by_user_id = fields.completedByUserId;
    if (fields.updatedAt !== undefined) out.updated_at = fields.updatedAt;
    return out;
  }

  const out: Record<string, any> = {};
  const setIfCol = (candidates: string[], val: any) => {
    if (val === undefined) return;
    for (const col of candidates) {
      if (columns.has(col)) {
        out[col] = val;
        return;
      }
    }
  };

  setIfCol(['assigned_user_id', 'user_id', 'employee_id'], fields.assignedUserId);
  setIfCol(['creator_user_id', 'created_by'], fields.creatorUserId);
  setIfCol(['title'], fields.title);
  setIfCol(['description', 'notes', 'content'], fields.description);
  setIfCol(['due_date_key', 'due_date', 'reminder_date', 'date_key'], fields.dueDateKey);
  setIfCol(['due_time', 'reminder_time', 'time'], fields.dueTime);
  setIfCol(['priority'], fields.priority);
  setIfCol(['recurrence'], fields.recurrence);
  setIfCol(['status'], fields.status);
  setIfCol(['linked_store_name', 'store_name', 'client_name'], fields.linkedStoreName);
  setIfCol(['linked_customer_id'], fields.linkedCustomerId);
  setIfCol(['linked_noo_id'], fields.linkedNooId);
  setIfCol(['linked_employee_id'], fields.linkedEmployeeId);
  setIfCol(['completed_at'], fields.completedAt);
  setIfCol(['completed_by_user_id'], fields.completedByUserId);
  setIfCol(['updated_at'], fields.updatedAt);
  return out;
}

function mapEmployeeTaskAltPayload(fields: EmployeeTaskWriteFields): Record<string, any> {
  const out: Record<string, any> = {
    title: fields.title,
    description: fields.description ?? '',
    due_date: fields.dueDateKey,
    priority: fields.priority ?? 'normal',
    status: fields.status ?? 'aktif',
  };
  if (fields.assignedUserId !== undefined) out.assigned_user_id = fields.assignedUserId;
  if (fields.creatorUserId !== undefined) out.creator_user_id = fields.creatorUserId;
  return out;
}

export async function handleSupabaseApiRequest<T>(
  url: string,
  options: RequestInit = {},
  authToken: string | null = null
): Promise<T> {
  const supabase = getSupabaseClient();
  const method = (options.method || 'GET').toUpperCase();
  let bodyObj: any = null;
  if (options.body) {
    try {
      bodyObj = typeof options.body === 'string' ? JSON.parse(options.body) : options.body;
    } catch {
      bodyObj = null;
    }
  }

  const urlObj = new URL(url, 'http://localhost');
  const pathname = urlObj.pathname;
  const searchParams = urlObj.searchParams;

  // 0. MODULAR ROUTES (Leader Evaluations, Public/Team Event Module, Announcement Approval, Leader SPG)
  if (
    pathname.startsWith('/api/leader/evaluations') ||
    pathname === '/api/admin/evaluations' ||
    pathname.startsWith('/api/public/event-survey') ||
    pathname.startsWith('/api/event/') ||
    pathname.startsWith('/api/leader-spg/') ||
    /^\/api\/admin\/announcements\/\d+\/approval$/.test(pathname)
  ) {
    const modResult = await handleFieldModulesRoute<T>({
      pathname,
      searchParams,
      method,
      bodyObj,
      authToken,
      verifySessionUser,
      getScopedSubordinateIds: async (viewer) => {
        const [usersRes, { data: rawAreas }, roleOverrides] = await Promise.all([
          fetchAllSafeUsers(supabase),
          supabase.from('areas').select('*'),
          loadUserRoleOverrides(supabase),
        ]);
        const rawUsers = usersRes.data || [];
        const areaMap = new Map<number, any>((rawAreas || []).map((a: any) => [Number(a.id), a]));
        const scoped = resolveScopedUsersForTargets(
          viewer,
          applyRoleOverridesToRawUsers(rawUsers, roleOverrides),
          areaMap
        );
        return {
          allUsers: scoped.allUsers as any,
          manageableSubordinates: scoped.manageableSubordinates as any,
          viewerAreaIds: scoped.viewerAreaIds,
          scopeDescription:
            viewer.role === 'Super Admin'
              ? 'Semua Karyawan (Super Admin)'
              : viewer.areaName
              ? `${viewer.role} · Area ${viewer.areaName}`
              : viewer.role,
        };
      },
      ApiError,
    });
    if (modResult.handled) return modResult.data;
  }

  // 1. AUTH ROUTES
  if (pathname === '/api/auth/bootstrap-status' && method === 'GET') {
    const { data, error } = await supabase.rpc('app_bootstrap_status');
    if (error) throw new ApiError(error.message, 400);
    return data as T;
  }

  if (pathname === '/api/auth/bootstrap-admin' && method === 'POST') {
    const { fullName, phone, password } = bodyObj || {};
    const { data, error } = await supabase.rpc('app_bootstrap_admin', {
      p_full_name: fullName,
      p_phone: phone,
      p_password: password,
    });
    if (error) throw new ApiError(error.message, 400);
    return data as T;
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    const { phone, password } = bodyObj || {};
    const { data, error } = await supabase.rpc('app_login', {
      p_phone: phone,
      p_password: password,
    });
    if (error) throw new ApiError(error.message, 401);
    const loginData = data as any;
    if (loginData?.user) {
      const overrides = await loadUserRoleOverrides(supabase);
      loginData.user = applyRoleOverrideToUserObj(loginData.user, overrides);
    }
    return loginData as T;
  }

  if (pathname === '/api/auth/me' && method === 'GET') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Sesi berakhir atau tidak terautentikasi.', 401);
    return { user } as T;
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    if (authToken) {
      await supabase.rpc('app_logout', { p_token: authToken });
    }
    return { ok: true } as T;
  }

  // 2. BRANDING / LOGO
  if (pathname === '/api/branding/logo' && method === 'GET') {
    const { data } = await supabase.from('app_settings').select('key, value').in('key', ['company_logo_filename', 'company_logo_updated_at']);
    const map = new Map((data || []).map((r: any) => [r.key, r.value]));
    const filename = String(map.get('company_logo_filename') || '').trim();
    const stamp = map.get('company_logo_updated_at') || '';
    if (filename) {
      const logoUrl = /^https?:\/\//i.test(filename)
        ? filename
        : resolveStorageUrl(filename.includes('/') ? filename : `branding/${filename}`);
      const sep = logoUrl.includes('?') ? '&' : '?';
      return { hasCustomLogo: true, logoUrl: stamp ? `${logoUrl}${sep}v=${stamp}` : logoUrl } as T;
    }
    return { hasCustomLogo: false, logoUrl: null } as T;
  }

  if (pathname === '/api/admin/branding/logo' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const { dataUrl } = bodyObj || {};
    const { data: prevSetting } = await supabase
      .from('app_settings')
      .select('value')
      .eq('key', 'company_logo_filename')
      .maybeSingle();
    const prevFilename = String(prevSetting?.value || '').trim();

    const uploaded = await uploadDataUrlWithPublicUrl(dataUrl, 'branding');
    const storedValue =
      uploaded.provider === 'r2'
        ? uploaded.publicUrl
        : uploaded.storagePath.replace(/^branding\//, '');
    const stamp = String(Date.now());

    await supabase.from('app_settings').upsert([
      { key: 'company_logo_filename', value: storedValue },
      { key: 'company_logo_updated_at', value: stamp },
    ]);

    if (prevFilename && prevFilename !== storedValue) {
      const prevPath = /^https?:\/\//i.test(prevFilename)
        ? prevFilename
        : prevFilename.includes('/')
        ? prevFilename
        : `branding/${prevFilename}`;
      await removeStoragePhotoPaths(supabase, [prevPath]);
    }

    const logoUrl = uploaded.publicUrl || resolveStorageUrl(uploaded.storagePath);
    const sep = logoUrl.includes('?') ? '&' : '?';
    return { hasCustomLogo: true, logoUrl: `${logoUrl}${sep}v=${stamp}` } as T;
  }

  if (pathname === '/api/admin/branding/logo' && method === 'DELETE') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const { data: prevSetting } = await supabase
      .from('app_settings')
      .select('value')
      .eq('key', 'company_logo_filename')
      .maybeSingle();
    const prevFilename = String(prevSetting?.value || '').trim();
    if (prevFilename) {
      const prevPath = /^https?:\/\//i.test(prevFilename)
        ? prevFilename
        : prevFilename.includes('/')
        ? prevFilename
        : `branding/${prevFilename}`;
      await removeStoragePhotoPaths(supabase, [prevPath]);
    }
    await supabase.from('app_settings').upsert([
      { key: 'company_logo_filename', value: '' },
      { key: 'company_logo_updated_at', value: '' },
    ]);
    return { hasCustomLogo: false, logoUrl: null } as T;
  }

  // 3. GPS PING
  if (pathname === '/api/gps/ping' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const { lat, lng, accuracy, statusLabel } = bodyObj || {};
    const nowIso = new Date().toISOString();
    const updatePayload: any = {
      last_lat: Number(lat),
      last_lng: Number(lng),
      last_accuracy: accuracy !== undefined && accuracy !== null ? Number(accuracy) : null,
      last_gps_at: nowIso,
    };
    if (statusLabel) updatePayload.last_status_label = String(statusLabel).slice(0, 100);

    await supabase.from('users').update(updatePayload).eq('id', user.id);
    return { ok: true, syncedAt: nowIso } as T;
  }

  // 4. ATTENDANCE & MY-TODAY (supports optional startDate / endDate / allTime for History tab)
  if (pathname === '/api/attendance/my-today' && method === 'GET') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const todayKey = getJakartaDateKey();
    const targetWindow = getEarliestTargetWindow(todayKey);

    const rawStartParam = String(searchParams.get('startDate') || '').trim();
    const rawEndParam = String(searchParams.get('endDate') || '').trim();
    const allTimeParam = searchParams.get('allTime') === '1' || searchParams.get('allTime') === 'true';
    const scopeParam = String(searchParams.get('scope') || '').trim();
    const requestedMemberId = searchParams.get('memberId') ? Number(searchParams.get('memberId')) : null;
    const validStart = /^\d{4}-\d{2}-\d{2}$/.test(rawStartParam) ? rawStartParam : '';
    const validEnd = /^\d{4}-\d{2}-\d{2}$/.test(rawEndParam) ? rawEndParam : '';
    const rangeStart = allTimeParam ? '' : validStart || todayKey;
    const rangeEnd = allTimeParam ? '' : validEnd || rangeStart;

    const viewerRank = getRoleRank(user.role);
    const isHistoryTeamMode = scopeParam === 'history' && viewerRank >= 2;

    let queryUserIds: number[] = [Number(user.id)];
    let nooHierarchyHistory: ReturnType<typeof resolveNooHierarchyScope> | null = null;
    const scopeUserMap = new Map<
      number,
      {
        id: number;
        fullName: string;
        phone: string;
        role: string;
        employeeCategory: string;
        leaderName: string | null;
      }
    >();
    scopeUserMap.set(Number(user.id), {
      id: Number(user.id),
      fullName: user.fullName,
      phone: user.phone,
      role: user.role,
      employeeCategory: user.employeeCategory,
      leaderName: user.leaderName || null,
    });
    let historyTeamMembers: Array<{
      id: number;
      fullName: string;
      role: string;
      employeeCategory: string;
    }> = [];

    if (isHistoryTeamMode) {
      const [usersScopeRes, areasScopeRes, roleOverrides] = await Promise.all([
        supabase
          .from('users')
          .select('id, full_name, phone, role, employee_category, leader_id, area_id, area_ids_json, is_active, areas(name)'),
        supabase.from('areas').select('id, name, code'),
        loadUserRoleOverrides(supabase),
      ]);
      const rawScopeUsers = applyRoleOverridesToRawUsers(usersScopeRes.data || [], roleOverrides);
      const areaMap = new Map<number, any>(
        (areasScopeRes.data || []).map((a: any) => [Number(a.id), a])
      );
      const { allUsers, manageableSubordinates, manageableUserIdSet } =
        resolveScopedUsersForTargets(user, rawScopeUsers, areaMap);
      nooHierarchyHistory = resolveNooHierarchyScope(user, rawScopeUsers);

      for (const u of allUsers) {
        scopeUserMap.set(u.id, {
          id: u.id,
          fullName: u.fullName,
          phone: u.phone,
          role: u.role,
          employeeCategory: u.employeeCategory,
          leaderName: u.leaderName || null,
        });
      }

      const allowedIds = Array.from(new Set([Number(user.id), ...manageableUserIdSet]));
      if (requestedMemberId && Number.isInteger(requestedMemberId) && requestedMemberId > 0) {
        if (!allowedIds.includes(requestedMemberId)) {
          throw new ApiError(
            'Akses ditolak. Karyawan ini berada di luar cakupan hierarki atau cabang Anda.',
            403
          );
        }
        queryUserIds = [requestedMemberId];
      } else {
        queryUserIds = allowedIds;
      }

      historyTeamMembers = manageableSubordinates.map((m) => ({
        id: m.id,
        fullName: m.fullName,
        role: m.role,
        employeeCategory: m.employeeCategory,
      }));
    }

    const applyUserScopeFilter = (q: any) =>
      queryUserIds.length === 1
        ? q.eq('user_id', queryUserIds[0])
        : q.in('user_id', queryUserIds);

    let visitsQ = applyUserScopeFilter(supabase.from('attendance_visits').select('*'));
    let salesQ = applyUserScopeFilter(supabase.from('sales_reports').select('*'));
    let dailyQ = applyUserScopeFilter(supabase.from('daily_reports').select('*'));
    let salesRepQ = applyUserScopeFilter(supabase.from('sales_rep_reports').select('*'));
    let colQ = applyUserScopeFilter(supabase.from('collection_reports').select('*'));
    let absQ = applyUserScopeFilter(supabase.from('absence_reports').select('*'));

    if (!allTimeParam) {
      if (rangeStart === rangeEnd) {
        visitsQ = visitsQ.eq('date_key', rangeStart);
        salesQ = salesQ.eq('date_key', rangeStart);
        dailyQ = dailyQ.eq('date_key', rangeStart);
        salesRepQ = salesRepQ.eq('date_key', rangeStart);
        colQ = colQ.eq('date_key', rangeStart);
        absQ = absQ.or(`date_key.eq.${rangeStart},and(start_date.lte.${rangeStart},end_date.gte.${rangeStart})`);
      } else {
        visitsQ = visitsQ.gte('date_key', rangeStart).lte('date_key', rangeEnd);
        salesQ = salesQ.gte('date_key', rangeStart).lte('date_key', rangeEnd);
        dailyQ = dailyQ.gte('date_key', rangeStart).lte('date_key', rangeEnd);
        salesRepQ = salesRepQ.gte('date_key', rangeStart).lte('date_key', rangeEnd);
        colQ = colQ.gte('date_key', rangeStart).lte('date_key', rangeEnd);
        absQ = absQ.or(
          `and(date_key.gte.${rangeStart},date_key.lte.${rangeEnd}),and(start_date.lte.${rangeEnd},end_date.gte.${rangeStart})`
        );
      }
    }

    const rowLimit = isHistoryTeamMode ? 1000 : 500;
    const [
      visitsRes,
      salesRes,
      dailyRes,
      salesRepRes,
      colRes,
      absRes,
      prodRes,
      settingsRes,
      myTargetsRes,
      windowSalesRes,
      leaderSpgAllRes,
    ] = await Promise.all([
      visitsQ.order('captured_at', { ascending: false }).limit(rowLimit),
      salesQ.order('reported_at', { ascending: false }).limit(isHistoryTeamMode ? 1500 : 1000),
      dailyQ.order('reported_at', { ascending: false }).limit(rowLimit),
      salesRepQ.order('reported_at', { ascending: false }).limit(rowLimit),
      colQ.order('visited_at', { ascending: false }).limit(rowLimit),
      absQ.order('submitted_at', { ascending: false }).limit(rowLimit),
      supabase.from('products').select('id, sku, name, category, unit, gramasi_grams, packs_per_carton'),
      supabase.from('app_settings').select('key, value'),
      supabase.from('employee_targets').select('*').eq('user_id', user.id).order('id', { ascending: false }),
      supabase
        .from('sales_reports')
        .select('user_id, product_id, product_category, quantity, total_amount, date_key, transaction_type')
        .gte('date_key', targetWindow.startDate)
        .lte('date_key', targetWindow.endDate),
      viewerRank >= 2
        ? loadAllLeaderSpgDailyReports()
        : Promise.resolve({ rows: [] as any[], usingFallback: false }),
    ]);

    const rawDaily = dailyRes.data || [];
    const dailyIds = rawDaily.map((d: any) => Number(d.id)).filter(Boolean);
    const [dailyPhotosRes, attachmentsRes, nooLookupToday] = await Promise.all([
      dailyIds.length > 0
        ? supabase.from('daily_report_photos').select('*').in('report_id', dailyIds)
        : Promise.resolve({ data: [] as any[], error: null }),
      supabase.from('report_attachments').select('*').order('created_at', { ascending: false }),
      loadNooOutletsAndMetaSafe(supabase),
    ]);

    const photosByDailyId = new Map<number, any[]>();
    for (const p of dailyPhotosRes.data || []) {
      const rid = Number(p.report_id);
      const list = photosByDailyId.get(rid) || [];
      list.push({
        id: Number(p.id),
        photoKind: p.photo_kind || 'activity',
        photoFilename: p.photo_filename || '',
        photoUrl: resolveStorageUrl(p.photo_filename || ''),
        capturedAt: p.captured_at || '',
      });
      photosByDailyId.set(rid, list);
    }

    const attachmentsByTarget = new Map<string, any[]>();
    for (const att of attachmentsRes.data || []) {
      const key = `${att.target_type}:${att.target_id}`;
      const list = attachmentsByTarget.get(key) || [];
      list.push({
        id: Number(att.id),
        targetType: att.target_type,
        targetId: Number(att.target_id),
        photoFilename: att.photo_filename || '',
        photoUrl: resolveStorageUrl(att.photo_filename || ''),
        note: att.note || '',
        uploadedByName: att.uploaded_by_name || 'Admin',
        createdAt: att.created_at || '',
      });
      attachmentsByTarget.set(key, list);
    }

    const prodLookup = new Map<number, any>();
    for (const p of prodRes.data || []) {
      prodLookup.set(Number(p.id), p);
    }

    const settingsMap: Record<string, string> = {};
    for (const s of settingsRes.data || []) {
      settingsMap[s.key] = s.value;
    }

    const resolveOwner = (uid: unknown) => {
      const ownerId = Number(uid);
      return (
        scopeUserMap.get(ownerId) || {
          id: ownerId,
          fullName: ownerId === Number(user.id) ? user.fullName : `Karyawan #${ownerId}`,
          phone: ownerId === Number(user.id) ? user.phone : '',
          role: ownerId === Number(user.id) ? user.role : 'Karyawan',
          employeeCategory:
            ownerId === Number(user.id) ? user.employeeCategory : 'Sales Representatif',
          leaderName: ownerId === Number(user.id) ? user.leaderName || null : null,
        }
      );
    };

    const visits = (visitsRes.data || []).map((v: any) => {
      const owner = resolveOwner(v.user_id);
      const rawClientName = String(v.client_name || '').trim();
      const resolvedClientName =
        rawClientName ||
        (v.record_type === 'check_in'
          ? 'Absen Masuk Lapangan'
          : v.record_type === 'check_out'
          ? 'Absen Pulang Lapangan'
          : '');
      return {
        id: Number(v.id),
        userId: Number(v.user_id),
        userName: owner.fullName,
        recordType: v.record_type,
        dateKey: v.date_key,
        clientName: resolvedClientName,
        visitStatus: v.visit_status || '',
        notes: v.notes || '',
        lat: Number(v.lat || 0),
        lng: Number(v.lng || 0),
        accuracy: v.accuracy !== null && v.accuracy !== undefined ? Number(v.accuracy) : null,
        photoFilename: v.photo_filename || '',
        photoUrl: v.photo_url || resolveStorageUrl(v.photo_filename),
        areaId: v.area_id ? Number(v.area_id) : null,
        areaName: v.area_name || null,
        subAreaId: v.sub_area_id ? Number(v.sub_area_id) : null,
        subAreaName: v.sub_area_name || null,
        adminAttachments: attachmentsByTarget.get(`attendance:${v.id}`) || [],
        capturedAt: v.captured_at,
      };
    });

    const sales = (salesRes.data || []).map((s: any) => {
      const prod = prodLookup.get(Number(s.product_id));
      const owner = resolveOwner(s.user_id);
      return {
        id: Number(s.id),
        userId: Number(s.user_id),
        userName: owner.fullName,
        productId: Number(s.product_id),
        productSku: s.product_sku || '',
        productName: s.product_name || '',
        productCategory: s.product_category || '',
        productUnit: s.product_unit || 'pack',
        quantity: Number(s.quantity || 0),
        orderUnit: s.order_unit || '',
        orderQty: s.order_qty !== null && s.order_qty !== undefined ? Number(s.order_qty) : null,
        packsPerCarton: prod?.packs_per_carton ?? null,
        gramasiGrams: prod?.gramasi_grams ?? null,
        unitPrice: Number(s.unit_price || 0),
        appliedUnitPrice: Number(s.applied_unit_price || s.unit_price || 0),
        totalAmount: Number(s.total_amount || 0),
        clientName: s.client_name || '',
        notes: s.notes || '',
        reportedAt: s.reported_at,
        dailyReportId: s.daily_report_id ? Number(s.daily_report_id) : null,
        sourceType: s.source_type || 'direct',
        transactionType: s.transaction_type || 'sell_in',
      };
    });

    const spgSmdChecklistMap = await loadSpgSmdChecklistMap();
    const dailyReports = rawDaily.map((dr: any) => {
      const owner = resolveOwner(dr.user_id);
      const parsedItems = safeJsonParse<any[]>(dr.sales_items_json, []);
      const parsedExpenses = safeJsonParse<any[]>(dr.expenses_json, []);
      return {
        id: Number(dr.id),
        userId: Number(dr.user_id),
        userName: owner.fullName,
        userPhone: owner.phone,
        userRole: owner.role,
        employeeCategory: owner.employeeCategory,
        areaId: dr.area_id ? Number(dr.area_id) : null,
        areaName: dr.area_name || null,
        subAreaId: dr.sub_area_id ? Number(dr.sub_area_id) : null,
        subAreaName: dr.sub_area_name || null,
        reportType: dr.report_type || 'spg_stay',
        transactionType: dr.transaction_type || undefined,
        dateKey: dr.date_key || todayKey,
        lat: dr.lat !== null && dr.lat !== undefined ? Number(dr.lat) : null,
        lng: dr.lng !== null && dr.lng !== undefined ? Number(dr.lng) : null,
        accuracy: dr.accuracy !== null && dr.accuracy !== undefined ? Number(dr.accuracy) : null,
        clientName: dr.client_name || '',
        visitStatus: dr.visit_status || '',
        offerNotes: dr.offer_notes || '',
        notes: dr.notes || '',
        fieldNotes: dr.field_notes || '',
        eventName: dr.event_name || '',
        targetSalesAmount: Number(dr.target_sales_amount || 0),
        realizedSalesAmount: Number(dr.realized_sales_amount || 0),
        targetVisitors: Number(dr.target_visitors || 0),
        realizedVisitors: Number(dr.realized_visitors || 0),
        expenses: Array.isArray(parsedExpenses) ? parsedExpenses : [],
        totalExpense: Number(dr.total_expense || 0),
        obstacles: dr.obstacles || '',
        suggestions: dr.suggestions || '',
        totalQty: Number(dr.total_qty || 0),
        totalSalesAmount: Number(dr.total_sales_amount || 0),
        salesItems: Array.isArray(parsedItems) ? parsedItems : [],
        photos: photosByDailyId.get(Number(dr.id)) || [],
        adminAttachments: attachmentsByTarget.get(`daily_report:${dr.id}`) || [],
        spgSmdChecklist: resolveSpgSmdChecklistFromRow(dr, spgSmdChecklistMap),
        reportedAt: dr.reported_at || '',
        isRevised: Boolean(dr.is_revised),
        isLocked: Boolean(dr.is_locked),
        updatedAt: dr.updated_at || null,
      };
    });

    const salesRepReports = (salesRepRes.data || [])
      .filter((sr: any) => {
        if (sr.sub_type === 'noo' && nooHierarchyHistory) {
          return nooHierarchyHistory.canViewCreator(Number(sr.user_id));
        }
        return true;
      })
      .map((sr: any) => {
      const owner = resolveOwner(sr.user_id);
      const parsedPoItems = safeJsonParse<any[]>(sr.po_items_json, []);
      const parsedPhotos = safeJsonParse<any[]>(sr.photos_json, []);
      const photos = (Array.isArray(parsedPhotos) ? parsedPhotos : [])
        .map((ph: any) => {
          const fn = typeof ph === 'string' ? ph : ph?.photoFilename || ph?.filename || ph?.photo_filename || '';
          const explicitUrl = typeof ph === 'object' ? String(ph?.photoUrl || ph?.photo_url || '').trim() : '';
          const url = /^https?:\/\//i.test(explicitUrl) ? explicitUrl : fn ? resolveStorageUrl(fn) : explicitUrl;
          if (!url) return null;
          return {
            photoFilename: fn || url,
            photoUrl: url,
            capturedAt: (typeof ph === 'object' && ph?.capturedAt) || sr.reported_at || '',
          };
        })
        .filter(Boolean);
      return {
        id: Number(sr.id),
        userId: Number(sr.user_id),
        userName: owner.fullName,
        userPhone: owner.phone,
        userRole: owner.role,
        employeeCategory: owner.employeeCategory,
        leaderName: owner.leaderName ?? null,
        areaId: sr.area_id ? Number(sr.area_id) : null,
        areaName: sr.area_name || null,
        subAreaId: sr.sub_area_id ? Number(sr.sub_area_id) : null,
        subAreaName: sr.sub_area_name || null,
        subType: sr.sub_type || 'penawaran',
        transactionType: sr.transaction_type || undefined,
        dateKey: sr.date_key || todayKey,
        lat: sr.lat !== null && sr.lat !== undefined ? Number(sr.lat) : null,
        lng: sr.lng !== null && sr.lng !== undefined ? Number(sr.lng) : null,
        accuracy: sr.accuracy !== null && sr.accuracy !== undefined ? Number(sr.accuracy) : null,
        clientName: sr.client_name || '',
        offerNotes: sr.offer_notes || '',
        offerStatus: sr.offer_status || '',
        followUpDate: sr.follow_up_date || '',
        poItems: Array.isArray(parsedPoItems) ? parsedPoItems : [],
        poTotalQty: Number(sr.po_total_qty || 0),
        poTotalAmount: Number(sr.po_total_amount || 0),
        customerId: sr.customer_id ? Number(sr.customer_id) : null,
        customerCode: sr.customer_code || '',
        customerPhone: sr.customer_phone || '',
        customerAddress: sr.customer_address || '',
        customerAreaName: sr.customer_area_name || '',
        customerSubAreaName: sr.customer_sub_area_name || '',
        outletName: sr.outlet_name || '',
        outletAddress: sr.outlet_address || '',
        outletOwner: sr.outlet_owner || '',
        outletPhone: sr.outlet_phone || '',
        outletType: sr.outlet_type || '',
        outletPotential: sr.outlet_potential || '',
        ...(sr.sub_type === 'noo'
          ? resolveNooChecklistFromRow(
              sr,
              nooLookupToday.bySalesRepId.get(Number(sr.id)) ||
                nooLookupToday.metaFallbackMap[`sr:${Number(sr.id)}`] ||
                null
            )
          : {}),
        notes: sr.notes || '',
        fieldNotes: sr.field_notes || '',
        photos,
        adminAttachments: attachmentsByTarget.get(`sales_rep:${sr.id}`) || [],
        reportedAt: sr.reported_at || '',
        isRevised: Boolean(sr.is_revised),
        isLocked: Boolean(sr.is_locked),
        updatedAt: sr.updated_at || null,
      };
    });

    const collectionReports = (colRes.data || []).map((c: any) => {
      const owner = resolveOwner(c.user_id);
      return {
        id: Number(c.id),
        userId: Number(c.user_id),
        userName: owner.fullName,
        userPhone: owner.phone,
        userRole: owner.role,
        employeeCategory: owner.employeeCategory,
        areaId: c.area_id ? Number(c.area_id) : null,
        areaName: c.area_name || null,
        subAreaId: c.sub_area_id ? Number(c.sub_area_id) : null,
        subAreaName: c.sub_area_name || null,
        customerId: Number(c.customer_id || 0),
        customerName: c.customer_name || '',
        invoiceId: Number(c.invoice_id || 0),
        invoiceNumber: c.invoice_number || '',
        invoiceTotal: Number(c.invoice_total || 0),
        visitStatus: c.visit_status || 'Bayar Lunas',
        collectedAmount: Number(c.collected_amount || 0),
        remainingAmount: Number(c.remaining_amount || 0),
        paymentMethod: c.payment_method || 'Tunai',
        promiseDate: c.promise_date || '',
        reason: c.reason || '',
        notes: c.notes || '',
        fieldNotes: c.field_notes || '',
        lat: c.lat !== null && c.lat !== undefined ? Number(c.lat) : null,
        lng: c.lng !== null && c.lng !== undefined ? Number(c.lng) : null,
        accuracy: c.accuracy !== null && c.accuracy !== undefined ? Number(c.accuracy) : null,
        photoFilename: c.photo_filename || '',
        photoUrl: c.photo_filename ? resolveStorageUrl(c.photo_filename) : '',
        adminAttachments: attachmentsByTarget.get(`collection:${c.id}`) || [],
        dateKey: c.date_key || todayKey,
        visitedAt: c.visited_at || '',
        isRevised: Boolean(c.is_revised),
        isLocked: Boolean(c.is_locked),
        updatedAt: c.updated_at || null,
      };
    });

    const absenceApprovalMetaMapToday = parseAbsenceApprovalMetaFromSettings(
      settingsMap[ABSENCE_APPROVAL_META_SETTINGS_KEY]
    );
    const absenceReports = (absRes.data || []).map((a: any) => {
      const owner = resolveOwner(a.user_id);
      const approval = resolveAbsenceApprovalFromRow(
        a,
        absenceApprovalMetaMapToday[String(a.id)] || null
      );
      return {
        id: Number(a.id),
        userId: Number(a.user_id),
        userName: owner.fullName,
        userPhone: owner.phone,
        userRole: owner.role,
        employeeCategory: owner.employeeCategory,
        areaId: a.area_id ? Number(a.area_id) : null,
        areaName: a.area_name || null,
        subAreaId: a.sub_area_id ? Number(a.sub_area_id) : null,
        subAreaName: a.sub_area_name || null,
        absenceType: a.absence_type || 'Izin',
        startDate: a.start_date || todayKey,
        endDate: a.end_date || todayKey,
        reason: a.reason || '',
        fieldNotes: a.field_notes || '',
        lat: a.lat !== null && a.lat !== undefined ? Number(a.lat) : null,
        lng: a.lng !== null && a.lng !== undefined ? Number(a.lng) : null,
        accuracy: a.accuracy !== null && a.accuracy !== undefined ? Number(a.accuracy) : null,
        photoFilename: a.photo_filename || '',
        photoUrl: a.photo_filename ? resolveStorageUrl(a.photo_filename) : '',
        adminAttachments: attachmentsByTarget.get(`absence:${a.id}`) || [],
        dateKey: a.date_key || todayKey,
        submittedAt: a.submitted_at || '',
        isRevised: Boolean(a.is_revised),
        isLocked: Boolean(a.is_locked),
        updatedAt: a.updated_at || null,
        approvalStatus: approval.approvalStatus,
        approvalNote: approval.approvalNote,
        approvedBy: approval.approvedBy,
        approvedByName: approval.approvedByName,
        approvedAt: approval.approvedAt,
      };
    });

    let sellInAmount = 0;
    let sellInQty = 0;
    let sellInGrams = 0;
    let sellOutAmount = 0;
    let sellOutQty = 0;
    let sellOutGrams = 0;

    for (const s of sales) {
      const qty = Number(s.quantity || 0);
      const amt = Number(s.totalAmount || 0);
      const grams = qty * Number(s.gramasiGrams || 0);
      if (s.transactionType === 'sell_out') {
        sellOutAmount += amt;
        sellOutQty += qty;
        sellOutGrams += grams;
      } else {
        sellInAmount += amt;
        sellInQty += qty;
        sellInGrams += grams;
      }
    }

    const totalQty = sellInQty + sellOutQty;
    const totalAmount = sellInAmount + sellOutAmount;
    const totalWeightGrams = sellInGrams + sellOutGrams;

    const collectionSummary = {
      count: collectionReports.length,
      totalCollected: collectionReports.reduce((sum: number, c: any) => sum + Number(c.collectedAmount || 0), 0),
      totalRemaining: collectionReports.reduce((sum: number, c: any) => sum + Number(c.remainingAmount || 0), 0),
    };

    const windowSales = windowSalesRes.data || [];
    const closingStatus = buildClosingStatus(todayKey, settingsMap.closing_reminder_days);
    const specificTargets = (myTargetsRes.data || []).map((t: any) =>
      computeSpecificTargetProgress(t, windowSales, prodLookup, todayKey, 'all')
    );

    const gPeriod = normalizeTargetPeriod(settingsMap.global_target_period);
    const gTargetAmount = Math.max(0, Number(settingsMap.global_target_amount || 0) || 0);
    const gTargetQty = Math.max(0, Number(settingsMap.global_target_qty || 0) || 0);
    const gTargetTons = Math.max(0, Number(settingsMap.global_target_tons || 0) || 0);
    let globalTarget: any = null;
    if (gTargetAmount > 0 || gTargetQty > 0 || gTargetTons > 0) {
      const gRange = getTargetPeriodRange(gPeriod, todayKey);
      let teamAmt = 0;
      let teamQty = 0;
      let teamGrams = 0;
      let myAmt = 0;
      let myQty = 0;
      let myGrams = 0;
      for (const s of windowSales) {
        const dk = String(s.date_key || '');
        if (!dk || dk < gRange.startDate || dk > gRange.endDate) continue;
        const amt = Number(s.total_amount || 0) || 0;
        const qty = Number(s.quantity || 0) || 0;
        const grams = qty * Number(prodLookup.get(Number(s.product_id))?.gramasi_grams || 0);
        teamAmt += amt;
        teamQty += qty;
        teamGrams += grams;
        if (Number(s.user_id) === Number(user.id)) {
          myAmt += amt;
          myQty += qty;
          myGrams += grams;
        }
      }
      const teamKg = gramsToKg(teamGrams);
      const teamTons = gramsToTons(teamGrams);
      const myKg = gramsToKg(myGrams);
      const myTons = gramsToTons(myGrams);
      const pctAmt = gTargetAmount > 0 ? Math.min(999, Math.round((teamAmt / gTargetAmount) * 100)) : null;
      const pctQtyVal = gTargetQty > 0 ? Math.min(999, Math.round((teamQty / gTargetQty) * 100)) : null;
      const pctTonVal = gTargetTons > 0 ? Math.min(999, Math.round((teamTons / gTargetTons) * 100)) : null;
      const activePcts = [pctAmt, pctQtyVal, pctTonVal].filter((v): v is number => v !== null);
      const effectivePct = activePcts.length > 0 ? Math.min(...activePcts) : 0;
      globalTarget = {
        period: gPeriod,
        startDate: gRange.startDate,
        endDate: gRange.endDate,
        targetAmount: gTargetAmount,
        targetQty: gTargetQty,
        targetTons: gTargetTons,
        teamActualAmount: teamAmt,
        teamActualQty: teamQty,
        teamActualGrams: teamGrams,
        teamActualKg: teamKg,
        teamActualTons: teamTons,
        myActualAmount: myAmt,
        myActualQty: myQty,
        myActualGrams: myGrams,
        myActualKg: myKg,
        myActualTons: myTons,
        pct: pctAmt ?? pctQtyVal ?? pctTonVal ?? 0,
        pctTonnage: pctTonVal,
        shortfallAmount: gTargetAmount > 0 ? Math.max(0, Math.round(gTargetAmount - teamAmt)) : 0,
        shortfallQty: gTargetQty > 0 ? Math.max(0, Math.round(gTargetQty - teamQty)) : 0,
        shortfallTons: gTargetTons > 0 ? Math.max(0, Number((gTargetTons - teamTons).toFixed(4))) : 0,
        effectivePct,
        isAchieved: activePcts.length > 0 && activePcts.every((v) => v >= 100),
      };
    }

    const isViewingOnlyToday = !allTimeParam && rangeStart === todayKey && rangeEnd === todayKey;
    let todayUploadedPhotoCount = 0;
    if (isViewingOnlyToday) {
      for (const v of visits) {
        if (v.photoUrl || v.photoFilename) todayUploadedPhotoCount += 1;
      }
      for (const dr of dailyReports) {
        todayUploadedPhotoCount += Array.isArray(dr.photos)
          ? dr.photos.filter((p: any) => p?.photoUrl || p?.photoFilename).length
          : 0;
      }
      for (const sr of salesRepReports) {
        todayUploadedPhotoCount += Array.isArray(sr.photos)
          ? sr.photos.filter((p: any) => p?.photoUrl || p?.photoFilename).length
          : 0;
      }
      for (const cr of collectionReports) {
        if (cr.photoUrl || cr.photoFilename) todayUploadedPhotoCount += 1;
      }
      for (const ar of absenceReports) {
        if (ar.photoUrl || ar.photoFilename) todayUploadedPhotoCount += 1;
      }
    } else {
      todayUploadedPhotoCount = await countUserTodayUploadedPhotos(supabase, Number(user.id), todayKey);
    }

    const queryUserIdSet = new Set<number>(queryUserIds);
    const leaderSpgReports =
      viewerRank >= 2
        ? (leaderSpgAllRes.rows || []).filter((r: any) => {
            if (!queryUserIdSet.has(Number(r.userId))) return false;
            if (!allTimeParam) {
              if (r.dateKey < rangeStart || r.dateKey > rangeEnd) return false;
            }
            return true;
          })
        : [];

    return {
      dateKey: todayKey,
      visits,
      sales,
      dailyReports,
      salesRepReports,
      collectionReports,
      absenceReports,
      leaderSpgReports,
      salesSummary: {
        totalQty,
        totalAmount,
        totalWeightGrams,
        totalWeightKg: totalWeightGrams / 1000,
        totalWeightTons: totalWeightGrams / 1_000_000,
        sellIn: {
          amount: sellInAmount,
          qty: sellInQty,
          weightGrams: sellInGrams,
          weightKg: sellInGrams / 1000,
          weightTons: sellInGrams / 1_000_000,
        },
        sellOut: {
          amount: sellOutAmount,
          qty: sellOutQty,
          weightGrams: sellOutGrams,
          weightKg: sellOutGrams / 1000,
          weightTons: sellOutGrams / 1_000_000,
        },
      },
      collectionSummary,
      targets: {
        allowPriceAdjustment: settingsMap.allow_price_adjustment === 'true',
        closingStatus,
        globalTarget,
        specificTargets,
      },
      todayUploadedPhotoCount,
      historyScope: {
        isTeamScope: isHistoryTeamMode,
        selectedMemberId: isHistoryTeamMode ? requestedMemberId || null : Number(user.id),
        teamMembers: historyTeamMembers,
      },
    } as T;
  }

  if (pathname === '/api/attendance/record' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const { recordType, clientName, visitStatus, notes, lat, lng, accuracy, photoBase64, capturedAt } = bodyObj || {};
    if (!photoBase64) {
      throw new ApiError('Foto bukti wajib diambil sebelum menyimpan absensi.', 400);
    }

    // 1. Wajib tunggu upload ke bucket Storage "photos" selesai dan pastikan publicUrl valid
    const { storagePath, publicUrl } = await uploadDataUrlWithPublicUrl(photoBase64, 'visit-photos');
    const capturedIso = capturedAt ? new Date(capturedAt).toISOString() : new Date().toISOString();
    const dateKey = getJakartaDateKey(capturedIso);

    const trimmedClientName = typeof clientName === 'string' ? clientName.trim() : '';
    const resolvedClientName =
      trimmedClientName ||
      (recordType === 'check_in'
        ? 'Absen Masuk Lapangan'
        : recordType === 'check_out'
        ? 'Absen Pulang Lapangan'
        : 'Kunjungan');

    const baseRow = {
      user_id: user.id,
      record_type: recordType,
      date_key: dateKey,
      client_name: resolvedClientName,
      visit_status: visitStatus || 'Selesai',
      notes: notes || '',
      lat: Number(lat),
      lng: Number(lng),
      accuracy: accuracy !== undefined && accuracy !== null ? Number(accuracy) : null,
      photo_filename: storagePath,
      photo_url: publicUrl,
      area_id: user.areaId ?? null,
      area_name: user.areaName || '',
      sub_area_id: user.subAreaId ?? null,
      sub_area_name: user.subAreaName || '',
      captured_at: capturedIso,
    };

    // 2. Simpan ke tabel attendance_visits setelah publicUrl tersedia
    let insertRes = await supabase.from('attendance_visits').insert(baseRow).select().single();
    if (insertRes.error && /photo_url/i.test(insertRes.error.message || '')) {
      // Fallback otomatis jika database lama belum menjalankan ALTER TABLE ADD COLUMN photo_url
      const { photo_url: _omit, ...legacyRow } = baseRow;
      legacyRow.photo_filename = publicUrl;
      insertRes = await supabase.from('attendance_visits').insert(legacyRow).select().single();
    }

    if (insertRes.error || !insertRes.data) {
      throw new ApiError(insertRes.error?.message || 'Gagal menyimpan catatan kehadiran.', 400);
    }
    const data = insertRes.data;

    await supabase.from('users').update({
      last_lat: Number(lat),
      last_lng: Number(lng),
      last_accuracy: accuracy !== undefined && accuracy !== null ? Number(accuracy) : null,
      last_gps_at: capturedIso,
      last_status_label: visitStatus || recordType,
    }).eq('id', user.id);

    const resolvedUrl = data.photo_url || publicUrl || resolveStorageUrl(data.photo_filename);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('pbs:monitoring-updated', {
          detail: { source: 'attendance', recordType: data.record_type, id: data.id },
        })
      );
    }
    return {
      record: {
        id: data.id,
        userId: data.user_id,
        recordType: data.record_type,
        dateKey: data.date_key,
        clientName: data.client_name,
        visitStatus: data.visit_status,
        notes: data.notes,
        lat: data.lat,
        lng: data.lng,
        accuracy: data.accuracy,
        photoFilename: data.photo_filename,
        photoUrl: resolvedUrl,
        areaId: data.area_id,
        areaName: data.area_name,
        subAreaId: data.sub_area_id,
        subAreaName: data.sub_area_name,
        capturedAt: data.captured_at,
      },
    } as T;
  }

  // 5. PRODUCTS
  if (pathname === '/api/products' && method === 'GET') {
    const { data, error } = await supabase.from('products').select('*').order('name', { ascending: true });
    if (error) throw new ApiError(error.message, 400);
    return {
      products: (data || []).map((p: any) => ({
        id: p.id,
        sku: p.sku,
        name: p.name,
        category: p.category,
        unit: p.unit,
        unitPrice: p.unit_price,
        packsPerCarton: p.packs_per_carton,
        gramasiGrams: p.gramasi_grams,
        isActive: p.is_active,
      })),
    } as T;
  }

  if (pathname === '/api/products' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const { sku, name, category, unit, unitPrice, packsPerCarton, gramasiGrams } = bodyObj || {};
    const { data, error } = await supabase.from('products').insert({
      sku: String(sku).trim().toUpperCase(),
      name: String(name).trim(),
      category: category || 'Umum',
      unit: unit || 'pcs',
      unit_price: Number(unitPrice),
      packs_per_carton: packsPerCarton ? Number(packsPerCarton) : null,
      gramasi_grams: gramasiGrams ? Number(gramasiGrams) : null,
      is_active: true,
    }).select().single();
    if (error) throw new ApiError(error.message, error.code === '23505' ? 409 : 400);
    return { product: data } as T;
  }

  if (pathname === '/api/products/bulk-import' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);

    const rawMode = String(bodyObj?.mode || 'update').toLowerCase();
    const mode: 'skip' | 'update' = rawMode === 'skip' ? 'skip' : 'update';
    const rawItems: any[] = Array.isArray(bodyObj)
      ? bodyObj
      : Array.isArray(bodyObj?.items)
      ? bodyObj.items
      : Array.isArray(bodyObj?.products)
      ? bodyObj.products
      : [];

    if (rawItems.length === 0) {
      throw new ApiError('Daftar produk impor kosong.', 400);
    }

    // Ambil daftar SKU eksisting agar jumlah inserted/updated/skipped akurat dan kolom opsional aman
    const { data: existingRows, error: existingErr } = await supabase
      .from('products')
      .select('id, sku, packs_per_carton, gramasi_grams');
    if (existingErr) throw new ApiError(existingErr.message, 400);

    const existingMap = new Map<string, { id: number; packs_per_carton: number | null; gramasi_grams: number | null }>();
    for (const row of existingRows || []) {
      if (row.sku) {
        existingMap.set(String(row.sku).trim().toUpperCase(), {
          id: Number(row.id),
          packs_per_carton: row.packs_per_carton ?? null,
          gramasi_grams: row.gramasi_grams ?? null,
        });
      }
    }

    const seenInPayload = new Set<string>();
    const rowsToInsert: any[] = [];
    const rowsToUpsert: any[] = [];
    let inserted = 0;
    let updated = 0;
    let skipped = 0;
    let failed = 0;

    for (const raw of rawItems) {
      if (!raw || typeof raw !== 'object') {
        failed += 1;
        continue;
      }

      const skuRaw =
        raw.sku ??
        raw.SKU ??
        raw.code ??
        raw['Kode / SKU Barang'] ??
        raw['Kode SKU'] ??
        raw['Kode Barang'] ??
        raw['Kode Produk'] ??
        '';
      const nameRaw =
        raw.name ??
        raw.Name ??
        raw['Nama Produk'] ??
        raw['Nama Barang'] ??
        raw['Product Name'] ??
        '';
      const categoryRaw =
        raw.category ??
        raw.Category ??
        raw['Kategori'] ??
        raw['Kategori Produk'] ??
        'Umum';
      const unitRaw =
        raw.unit ??
        raw.Unit ??
        raw['Satuan'] ??
        raw['Satuan Barang'] ??
        'pcs';
      const priceRaw =
        raw.unitPrice ??
        raw.unit_price ??
        raw.price ??
        raw['Harga Satuan'] ??
        raw['Harga Satuan (Rp)'] ??
        raw['Harga'] ??
        0;
      const packsRaw =
        raw.packsPerCarton !== undefined
          ? raw.packsPerCarton
          : raw.packs_per_carton !== undefined
          ? raw.packs_per_carton
          : raw['Isi per Ctn'] !== undefined
          ? raw['Isi per Ctn']
          : raw['Isi per Dus'] !== undefined
          ? raw['Isi per Dus']
          : raw['Isi per Karton'];
      const gramasiRaw =
        raw.gramasiGrams !== undefined
          ? raw.gramasiGrams
          : raw.gramasi_grams !== undefined
          ? raw.gramasi_grams
          : raw['Gramasi'] !== undefined
          ? raw['Gramasi']
          : raw['Gramasi (gr)'];

      const sku = String(skuRaw || '').trim().toUpperCase();
      const name = String(nameRaw || '').trim();
      const category = String(categoryRaw || '').trim() || 'Umum';
      const unit = String(unitRaw || '').trim() || 'pcs';
      const unitPrice = parseExcelPriceLoose(priceRaw);
      const packsPerCarton = parseOptionalIntPositive(packsRaw);
      const gramasiGrams = parseOptionalFloatPositive(gramasiRaw);

      if (!sku || !name || !Number.isFinite(unitPrice) || unitPrice < 0) {
        failed += 1;
        continue;
      }

      if (seenInPayload.has(sku)) {
        skipped += 1;
        continue;
      }
      seenInPayload.add(sku);

      const existing = existingMap.get(sku);
      if (existing) {
        if (mode === 'skip') {
          skipped += 1;
          continue;
        }
        updated += 1;
        rowsToUpsert.push({
          sku,
          name,
          category,
          unit,
          unit_price: Math.round(unitPrice),
          packs_per_carton: packsPerCarton !== undefined ? packsPerCarton : existing.packs_per_carton,
          gramasi_grams: gramasiGrams !== undefined ? gramasiGrams : existing.gramasi_grams,
          is_active: true,
        });
      } else {
        inserted += 1;
        const newRow = {
          sku,
          name,
          category,
          unit,
          unit_price: Math.round(unitPrice),
          packs_per_carton: packsPerCarton ?? null,
          gramasi_grams: gramasiGrams ?? null,
          is_active: true,
        };
        if (mode === 'skip') {
          rowsToInsert.push(newRow);
        } else {
          rowsToUpsert.push(newRow);
        }
      }
    }

    const CHUNK_SIZE = 200;
    if (mode === 'skip') {
      for (let i = 0; i < rowsToInsert.length; i += CHUNK_SIZE) {
        const chunk = rowsToInsert.slice(i, i + CHUNK_SIZE);
        const { error: insertErr } = await supabase
          .from('products')
          .upsert(chunk, { onConflict: 'sku', ignoreDuplicates: true });
        if (insertErr) throw new ApiError(insertErr.message, 400);
      }
    } else {
      for (let i = 0; i < rowsToUpsert.length; i += CHUNK_SIZE) {
        const chunk = rowsToUpsert.slice(i, i + CHUNK_SIZE);
        const { error: upsertErr } = await supabase
          .from('products')
          .upsert(chunk, { onConflict: 'sku' });
        if (upsertErr) throw new ApiError(upsertErr.message, 400);
      }
    }

    return { inserted, updated, skipped, failed } as T;
  }

  if (pathname === '/api/products/bulk-delete' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const rawIds = Array.isArray(bodyObj?.ids) ? bodyObj.ids : [];
    const validIds = Array.from(
      new Set(rawIds.map((id: any) => Number(id)).filter((n: number) => Number.isInteger(n) && n > 0))
    );
    if (validIds.length === 0) {
      throw new ApiError('Pilih minimal satu produk untuk dihapus.', 400);
    }
    const { data: deletedRows, error } = await supabase
      .from('products')
      .delete()
      .in('id', validIds)
      .select('id');
    if (error) throw new ApiError(error.message, 400);
    const deletedCount = (deletedRows || []).length;
    const notFoundCount = Math.max(0, validIds.length - deletedCount);
    return { ok: true, deletedCount, notFoundCount } as T;
  }

  // 6. AREAS & SUB AREAS
  if (pathname === '/api/areas' && method === 'GET') {
    const { data, error } = await supabase.from('areas').select('*').order('name', { ascending: true });
    if (error) throw new ApiError(error.message, 400);
    return {
      areas: (data || []).map((a: any) => ({
        id: a.id,
        code: a.code,
        name: a.name,
        description: a.description,
        isActive: a.is_active,
        userCount: 0,
        customerCount: 0,
        subAreaCount: 0,
      })),
    } as T;
  }

  if (pathname === '/api/sub-areas' && method === 'GET') {
    const { data, error } = await supabase.from('sub_areas').select('*, areas(code, name)').order('name', { ascending: true });
    if (error) throw new ApiError(error.message, 400);
    return {
      subAreas: (data || []).map((sa: any) => ({
        id: sa.id,
        areaId: sa.area_id,
        areaCode: sa.areas?.code || '',
        areaName: sa.areas?.name || '',
        code: sa.code,
        name: sa.name,
        description: sa.description,
        isActive: sa.is_active,
      })),
    } as T;
  }

  // 7. CUSTOMERS
  if (pathname === '/api/customers' && method === 'GET') {
    const [custRes, extraMetaMap, unpaidInvRes] = await Promise.all([
      supabase
        .from('customers')
        .select('*, areas(name), sub_areas(name)')
        .order('name', { ascending: true }),
      loadCustomerExtraMetaMap(supabase),
      supabase
        .from('invoices')
        .select('customer_id, remaining_amount')
        .gt('remaining_amount', 0),
    ]);
    if (custRes.error) throw new ApiError(custRes.error.message, 400);

    const invAggByCust = new Map<number, { unpaidCount: number; totalRemaining: number }>();
    for (const inv of unpaidInvRes.data || []) {
      const cid = Number(inv.customer_id);
      if (!cid) continue;
      const cur = invAggByCust.get(cid) || { unpaidCount: 0, totalRemaining: 0 };
      cur.unpaidCount += 1;
      cur.totalRemaining += Number(inv.remaining_amount || 0);
      invAggByCust.set(cid, cur);
    }

    return {
      customers: (custRes.data || []).map((c: any) =>
        mapCustomerRow(
          c,
          extraMetaMap,
          null,
          null,
          invAggByCust.get(Number(c.id)) || { unpaidCount: 0, totalRemaining: 0 }
        )
      ),
    } as T;
  }

  if (pathname === '/api/sales-rep/customers' && method === 'GET') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);

    const [custRes, usersRes, areasRes, subAreasRes, roleOverrides, extraMetaMap] = await Promise.all([
      supabase
        .from('customers')
        .select('*, areas(name), sub_areas(name)')
        .eq('is_active', true)
        .order('name', { ascending: true }),
      supabase
        .from('users')
        .select('id, full_name, phone, role, employee_category, leader_id, area_id, sub_area_id, area_ids_json, is_active'),
      supabase.from('areas').select('*').order('name', { ascending: true }),
      supabase.from('sub_areas').select('*, areas(code, name)').order('name', { ascending: true }),
      loadUserRoleOverrides(supabase),
      loadCustomerExtraMetaMap(supabase),
    ]);
    if (custRes.error) throw new ApiError(custRes.error.message, 400);

    const rawUsers = applyRoleOverridesToRawUsers(usersRes.data || [], roleOverrides);
    const scope = resolveSalesRepHierarchyScope(
      viewer,
      rawUsers,
      areasRes.data || [],
      subAreasRes.data || []
    );

    const mappedCustomers = (custRes.data || [])
      .filter((c: any) => scope.isCustomerInScope(c))
      .map((c: any) =>
        mapCustomerRow(
          c,
          extraMetaMap,
          c.area_id ? scope.areaById.get(Number(c.area_id))?.name || null : null,
          c.sub_area_id ? scope.subAreaById.get(Number(c.sub_area_id))?.name || null : null
        )
      );

    return {
      customers: mappedCustomers,
      scopedAreas: scope.scopedAreas,
      scopedSubAreas: scope.scopedSubAreas,
      scopeInfo: {
        isCrossArea: scope.isCrossArea,
        isManagementRole: scope.isManagementRole,
        hasScopeAccess: scope.hasScopeAccess,
        isSubAreaRestricted: scope.isSubAreaRestricted,
        scopeDescription: scope.scopeDescription,
      },
    } as T;
  }

  // 8. USERS (ADMIN)
  if (pathname === '/api/admin/users' && method === 'GET') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const [{ data, error }, roleOverrides] = await Promise.all([
      supabase
        .from('users')
        .select('id, full_name, phone, email_alias, role, employee_category, leader_id, area_id, sub_area_id, area_ids_json, is_active, created_at, areas(name), sub_areas(name)')
        .order('full_name', { ascending: true }),
      loadUserRoleOverrides(supabase),
    ]);
    if (error) throw new ApiError(error.message, 400);
    const rawUserRows = data || [];
    const userNameById = new Map<number, string>(
      rawUserRows.map((row: any) => [Number(row.id), String(row.full_name || '')])
    );
    return {
      users: rawUserRows.map((u: any) => {
        const ovRole = roleOverrides[String(u.id)] || u.role;
        const ovCategory =
          ovRole === 'Leader SPG' && (!u.employee_category || u.employee_category === 'Leader/SPV')
            ? 'Leader SPG'
            : u.employee_category;
        const parsedLeaderId = u.leader_id ? Number(u.leader_id) : null;
        return {
          id: u.id,
          fullName: u.full_name,
          phone: u.phone,
          emailAlias: u.email_alias,
          role: ovRole,
          employeeCategory: ovCategory,
          leaderId: parsedLeaderId,
          leaderName: parsedLeaderId ? userNameById.get(parsedLeaderId) || null : null,
          areaId: u.area_id,
          areaName: u.areas?.name || null,
          areaIds: JSON.parse(u.area_ids_json || '[]'),
          subAreaId: u.sub_area_id,
          subAreaName: u.sub_areas?.name || null,
          isActive: u.is_active,
        };
      }),
    } as T;
  }

  if (pathname === '/api/admin/users' && method === 'POST') {
    const { fullName, phone, password, role, employeeCategory, leaderId, areaId, subAreaId, areaIds } = bodyObj || {};
    const rpcPayload = {
      p_session_token: authToken,
      p_full_name: fullName,
      p_phone: phone,
      p_password: password,
      p_role: role,
      p_employee_category: employeeCategory,
      p_leader_id: leaderId ? Number(leaderId) : null,
      p_area_id: areaId ? Number(areaId) : (Array.isArray(areaIds) && areaIds[0] ? Number(areaIds[0]) : null),
      p_sub_area_id: subAreaId ? Number(subAreaId) : null,
      p_area_ids_json: JSON.stringify(areaIds || (areaId ? [Number(areaId)] : [])),
    };
    const { data, error } = await supabase.rpc('app_create_user', rpcPayload);
    if (error) {
      if (role === 'Leader SPG' && isUserRoleCheckConstraintError(error)) {
        const { data: retryData, error: retryErr } = await supabase.rpc('app_create_user', {
          ...rpcPayload,
          p_role: 'Leader/SPV',
          p_employee_category:
            employeeCategory === 'Leader SPG' ? 'Leader/SPV' : employeeCategory,
        });
        if (retryErr) throw new ApiError(retryErr.message, 400);
        const createdId = Number((retryData as any)?.id || (retryData as any)?.user?.id || 0);
        if (createdId > 0) {
          await saveUserRoleOverride(supabase, createdId, 'Leader SPG');
        }
        return retryData as T;
      }
      throw new ApiError(error.message, 400);
    }
    const createdId = Number((data as any)?.id || (data as any)?.user?.id || 0);
    if (createdId > 0) {
      await saveUserRoleOverride(supabase, createdId, role === 'Leader SPG' ? 'Leader SPG' : null);
    }
    return data as T;
  }

  if (pathname.startsWith('/api/admin/users/') && method === 'PUT') {
    const targetUserId = Number(pathname.split('/').pop());
    const { fullName, phone, password, role, employeeCategory, leaderId, areaId, subAreaId, isActive, areaIds } = bodyObj || {};
    const rpcPayload = {
      p_session_token: authToken,
      p_target_user_id: targetUserId,
      p_full_name: fullName,
      p_phone: phone,
      p_password: password,
      p_role: role,
      p_employee_category: employeeCategory,
      p_leader_id: leaderId ? Number(leaderId) : null,
      p_clear_leader: leaderId === null,
      p_area_id: areaId !== undefined ? (areaId ? Number(areaId) : null) : undefined,
      p_clear_area: areaId === null,
      p_sub_area_id: subAreaId !== undefined ? (subAreaId ? Number(subAreaId) : null) : undefined,
      p_clear_sub_area: subAreaId === null,
      p_is_active: isActive,
      p_area_ids_json: areaIds !== undefined ? JSON.stringify(areaIds) : undefined,
    };
    const { data, error } = await supabase.rpc('app_update_user', rpcPayload);
    if (error) {
      if (role === 'Leader SPG' && isUserRoleCheckConstraintError(error)) {
        const { data: retryData, error: retryErr } = await supabase.rpc('app_update_user', {
          ...rpcPayload,
          p_role: 'Leader/SPV',
          p_employee_category:
            employeeCategory === 'Leader SPG' ? 'Leader/SPV' : employeeCategory,
        });
        if (retryErr) throw new ApiError(retryErr.message, 400);
        await saveUserRoleOverride(supabase, targetUserId, 'Leader SPG');
        return retryData as T;
      }
      throw new ApiError(error.message, 400);
    }
    if (role !== undefined) {
      await saveUserRoleOverride(
        supabase,
        targetUserId,
        role === 'Leader SPG' ? 'Leader SPG' : null
      );
    }
    return data as T;
  }

  // 9. ANNOUNCEMENTS
  if (pathname === '/api/announcements' && method === 'GET') {
    const [{ data, error }, annMetaMap] = await Promise.all([
      supabase
        .from('announcements')
        .select('*, users(full_name)')
        .eq('is_active', true)
        .order('is_pinned', { ascending: false })
        .order('created_at', { ascending: false }),
      loadAnnouncementApprovalMetaMap(),
    ]);
    if (error) throw new ApiError(error.message, 400);
    const todayKey = getJakartaDateKey();
    const mapped = (data || [])
      .map((a: any) => mapAnnouncementWithApproval(a, annMetaMap))
      .filter((ann) => isAnnouncementVisibleToEmployees(ann, todayKey));
    return {
      announcements: mapped,
    } as T;
  }

  if (pathname === '/api/admin/announcements' && method === 'GET') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const [{ data, error }, annMetaMap] = await Promise.all([
      supabase
        .from('announcements')
        .select('*, users(full_name)')
        .order('is_pinned', { ascending: false })
        .order('created_at', { ascending: false }),
      loadAnnouncementApprovalMetaMap(),
    ]);
    if (error) throw new ApiError(error.message, 400);
    return {
      announcements: (data || []).map((a: any) => mapAnnouncementWithApproval(a, annMetaMap)),
    } as T;
  }

  if (pathname === '/api/admin/announcements' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const { title, content, priority, isPinned } = bodyObj || {};
    if (!title || !content) throw new ApiError('Judul dan isi pengumuman wajib diisi.', 400);
    const { data, error } = await supabase.from('announcements').insert({
      title: String(title).trim(),
      content: String(content).trim(),
      priority: priority || 'Normal',
      is_pinned: Boolean(isPinned),
      is_active: true,
      created_by: user.id,
    }).select().single();
    if (error) throw new ApiError(error.message, 400);
    return { announcement: data } as T;
  }

  if (pathname.startsWith('/api/admin/announcements/') && method === 'PUT') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const annId = Number(pathname.split('/').pop());
    const { title, content, priority, isPinned, isActive } = bodyObj || {};
    const updatePayload: any = { updated_at: new Date().toISOString() };
    if (title !== undefined) updatePayload.title = String(title).trim();
    if (content !== undefined) updatePayload.content = String(content).trim();
    if (priority !== undefined) updatePayload.priority = priority;
    if (isPinned !== undefined) updatePayload.is_pinned = Boolean(isPinned);
    if (isActive !== undefined) updatePayload.is_active = Boolean(isActive);

    const { data, error } = await supabase.from('announcements').update(updatePayload).eq('id', annId).select().single();
    if (error) throw new ApiError(error.message, 400);
    return { announcement: data } as T;
  }

  if (pathname.startsWith('/api/admin/announcements/') && method === 'DELETE') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const annId = Number(pathname.split('/').pop());
    const { error } = await supabase.from('announcements').delete().eq('id', annId);
    if (error) throw new ApiError(error.message, 400);
    return { ok: true } as T;
  }

  if (pathname === '/api/monitoring/whatsapp-report' && method === 'GET') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);

    const todayKey = getJakartaDateKey();
    const startDate = searchParams.get('startDate') || todayKey;
    const endDate = searchParams.get('endDate') || startDate;
    const recapMode = (searchParams.get('recapMode') || 'person') as any;
    const detailMode = (searchParams.get('detailMode') || 'both') as any;
    const groupBy = (searchParams.get('groupBy') || 'area') as any;
    const transactionTypeFilter = (searchParams.get('transactionType') || 'all') as any;
    const sortBy = (searchParams.get('sortBy') || 'latest') as any;
    const storeDetailMode = (searchParams.get('storeDetailMode') || 'detail') as any;
    const storeSortBy = (searchParams.get('storeSortBy') || 'omzet_desc') as any;
    const storeSearch = searchParams.get('storeSearch') || '';
    const filterAreaId = searchParams.get('areaId') ? Number(searchParams.get('areaId')) : null;
    const filterSubAreaId = searchParams.get('subAreaId') ? Number(searchParams.get('subAreaId')) : null;
    const filterLeaderId = searchParams.get('leaderId') ? Number(searchParams.get('leaderId')) : null;
    const filterCategory = searchParams.get('category') || '';
    const userIdsParam = searchParams.get('userIds') || '';
    const specificUserIds = userIdsParam ? new Set(userIdsParam.split(',').map(Number)) : null;

    const [
      usersRes,
      areasRes,
      subAreasRes,
      productsRes,
      customersRes,
      invoicesRes,
      targetsRes,
      attendanceRes,
      dailyRes,
      salesRes,
      salesRepRes,
      collectionRes,
      absenceRes,
    ] = await Promise.all([
      supabase.from('users').select('id, full_name, phone, email_alias, role, employee_category, leader_id, area_id, sub_area_id, area_ids_json, is_active, areas(name), sub_areas(name)').order('full_name', { ascending: true }),
      supabase.from('areas').select('*').order('name', { ascending: true }),
      supabase.from('sub_areas').select('*, areas(code, name)').order('name', { ascending: true }),
      supabase.from('products').select('id, sku, name, category, unit, unit_price, packs_per_carton, gramasi_grams'),
      supabase.from('customers').select('id, code, name, phone, address, area_id, sub_area_id, is_active, areas(name), sub_areas(name)'),
      supabase.from('invoices').select('id, customer_id, total_amount, paid_amount, remaining_amount'),
      supabase.from('sales_targets').select('*'),
      supabase.from('attendance_visits').select('*').gte('date_key', startDate).lte('date_key', endDate),
      supabase.from('daily_reports').select('*').gte('date_key', startDate).lte('date_key', endDate),
      supabase.from('sales_reports').select('*').gte('date_key', startDate).lte('date_key', endDate),
      supabase.from('sales_rep_reports').select('*').gte('date_key', startDate).lte('date_key', endDate),
      supabase.from('collection_reports').select('*').gte('date_key', startDate).lte('date_key', endDate),
      supabase.from('absence_reports').select('*').or(`and(date_key.gte.${startDate},date_key.lte.${endDate}),and(start_date.lte.${endDate},end_date.gte.${startDate})`),
    ]);

    const roleOverridesWa = await loadUserRoleOverrides(supabase);
    const rawUsers = applyRoleOverridesToRawUsers(usersRes.data || [], roleOverridesWa);
    const rawAreas = areasRes.data || [];
    const areaMap = new Map(rawAreas.map((a: any) => [Number(a.id), a]));
    const productMap = new Map((productsRes.data || []).map((p: any) => [Number(p.id), p]));
    const userNameById = new Map(rawUsers.map((u: any) => [Number(u.id), u.full_name || '']));

    const allUsers = rawUsers.map((u: any) => {
      const areaIds = parseUserAreaIds(u.area_ids_json, u.area_id);
      return {
        id: Number(u.id),
        fullName: u.full_name || '',
        phone: u.phone || '',
        role: u.role,
        employeeCategory: u.employee_category || 'Sales Representatif',
        leaderId: u.leader_id ? Number(u.leader_id) : null,
        leaderName: u.leader_id ? userNameById.get(Number(u.leader_id)) || null : null,
        areaId: u.area_id ? Number(u.area_id) : areaIds[0] || null,
        areaName: u.areas?.name || (areaIds[0] ? areaMap.get(areaIds[0])?.name || null : '-') || '-',
        areaIds,
        subAreaId: u.sub_area_id ? Number(u.sub_area_id) : null,
        subAreaName: u.sub_areas?.name || '-',
        isActive: Boolean(u.is_active),
      };
    });

    const viewerRank = getRoleRank(viewer.role);
    const viewerAreaIds = parseUserAreaIds(viewer.areaIds, viewer.areaId);
    let scopedUsers = allUsers;
    if (viewerRank < 2) {
      scopedUsers = allUsers.filter((u) => u.id === Number(viewer.id));
    } else if (viewerRank < 5) {
      const downlineSet = new Set<number>([Number(viewer.id)]);
      let added = true;
      while (added) {
        added = false;
        for (const u of allUsers) {
          if (u.leaderId && downlineSet.has(u.leaderId) && !downlineSet.has(u.id)) {
            downlineSet.add(u.id);
            added = true;
          }
        }
      }
      scopedUsers = allUsers.filter((u) => {
        if (u.role === 'Super Admin') return false;
        if (downlineSet.has(u.id)) return true;
        if (viewerAreaIds.length > 0) return u.areaIds.some((aid) => viewerAreaIds.includes(aid));
        return false;
      });
    }

    const filteredUsers = scopedUsers.filter((u) => {
      if (filterAreaId && !u.areaIds.includes(filterAreaId)) return false;
      if (filterSubAreaId && u.subAreaId !== filterSubAreaId) return false;
      if (filterLeaderId && u.leaderId !== filterLeaderId) return false;
      if (filterCategory && u.employeeCategory !== filterCategory) return false;
      if (specificUserIds && specificUserIds.size > 0 && !specificUserIds.has(u.id)) return false;
      return true;
    });

    const filteredUserIdSet = new Set(filteredUsers.map((u) => u.id));

    const startDt = new Date(startDate);
    const endDt = new Date(endDate);
    const totalDays = Math.max(1, Math.round((endDt.getTime() - startDt.getTime()) / (1000 * 3600 * 24)) + 1);

    const availableEmployees = filteredUsers.map((u) => ({
      id: u.id,
      fullName: u.fullName,
      phone: u.phone || '',
      role: u.role as any,
      employeeCategory: u.employeeCategory as any,
      areaId: u.areaId,
      areaName: u.areaName,
      subAreaId: u.subAreaId,
      subAreaName: u.subAreaName,
    }));

    const employeesData: any[] = filteredUsers.map((u) => {
      const userAtt = (attendanceRes.data || []).filter((v: any) => Number(v.user_id) === u.id);
      const userSales = (salesRes.data || []).filter((s: any) => Number(s.user_id) === u.id);
      const userCols = (collectionRes.data || []).filter((c: any) => Number(c.user_id) === u.id);
      const userAbs = (absenceRes.data || []).filter((a: any) => Number(a.user_id) === u.id);

      let daysHadir = 0;
      let daysIzin = 0;
      let daysSakit = 0;
      let daysCuti = 0;
      let daysLibur = 0;
      let daysAlpha = 0;

      const presentDates = new Set<string>();
      for (const v of userAtt) {
        if (v.date_key) presentDates.add(v.date_key);
      }
      daysHadir = presentDates.size;

      for (const ab of userAbs) {
        if (ab.absence_type === 'Izin') daysIzin++;
        else if (ab.absence_type === 'Sakit') daysSakit++;
        else if (ab.absence_type === 'Cuti') daysCuti++;
        else if (ab.absence_type === 'Libur') daysLibur++;
      }

      if (daysHadir === 0 && daysIzin === 0 && daysSakit === 0 && daysCuti === 0 && daysLibur === 0) {
        daysAlpha = Math.max(0, totalDays - (daysHadir + daysIzin + daysSakit + daysCuti + daysLibur));
      }

      let sellInAmt = 0;
      let sellInQty = 0;
      let sellInGrams = 0;
      let sellOutAmt = 0;
      let sellOutQty = 0;
      let sellOutGrams = 0;

      for (const s of userSales) {
        const qty = Number(s.quantity || 0);
        const amt = Number(s.total_amount || 0);
        const prod = s.product_id ? productMap.get(Number(s.product_id)) : null;
        const grams = qty * Number(s.gramasi_grams || prod?.gramasi_grams || 0);
        if ((s.transaction_type || 'sell_in') === 'sell_out') {
          sellOutAmt += amt;
          sellOutQty += qty;
          sellOutGrams += grams;
        } else {
          sellInAmt += amt;
          sellInQty += qty;
          sellInGrams += grams;
        }
      }

      const totalCollected = userCols.reduce((sum: number, c: any) => sum + Number(c.collected_amount || 0), 0);
      const latestAtt = userAtt[0];

      return {
        userId: u.id,
        fullName: u.fullName,
        phone: u.phone,
        role: u.role,
        employeeCategory: u.employeeCategory,
        areaName: u.areaName,
        subAreaName: u.subAreaName,
        daysHadir,
        daysIzin,
        daysSakit,
        daysCuti,
        daysLibur,
        daysAlpha,
        attendancePct: totalDays > 0 ? Math.round((daysHadir / totalDays) * 100) : 0,
        latestStatusLabel: latestAtt?.visit_status || (daysHadir > 0 ? 'Hadir' : daysIzin > 0 ? 'Izin' : 'Belum Absen'),
        firstCheckInTime: latestAtt?.captured_at || null,
        lastActivityTime: latestAtt?.captured_at || null,
        lastLocation:
          String(latestAtt?.client_name || '').trim() ||
          (latestAtt?.record_type === 'check_in' ? 'Absen Masuk Lapangan' : '-'),
        lastNote: latestAtt?.notes || '-',
        sellIn: {
          amount: sellInAmt,
          packQty: sellInQty,
          ctnOrderQty: 0,
          packOrderQty: 0,
          weightGrams: sellInGrams,
          weightKg: gramsToKg(sellInGrams),
          weightTons: gramsToTons(sellInGrams),
        },
        sellOut: {
          amount: sellOutAmt,
          packQty: sellOutQty,
          ctnOrderQty: 0,
          packOrderQty: 0,
          weightGrams: sellOutGrams,
          weightKg: gramsToKg(sellOutGrams),
          weightTons: gramsToTons(sellOutGrams),
        },
        totalAmount: sellInAmt + sellOutAmt,
        totalQty: sellInQty + sellOutQty,
        totalCtnOrderQty: 0,
        totalPackOrderQty: 0,
        totalPackQty: sellInQty + sellOutQty,
        totalWeightGrams: sellInGrams + sellOutGrams,
        totalWeightKg: gramsToKg(sellInGrams + sellOutGrams),
        totalWeightTons: gramsToTons(sellInGrams + sellOutGrams),
        collectionCount: userCols.length,
        totalCollectedAmount: totalCollected,
      };
    });

    const totalTeamMembers = filteredUsers.length;
    const hadirMembers = employeesData.filter((e) => e.daysHadir > 0).length;
    const izinSakitCutiMembers = employeesData.filter((e) => e.daysIzin + e.daysSakit + e.daysCuti > 0).length;
    const liburMembers = employeesData.filter((e) => e.daysLibur > 0).length;
    const alphaMembers = employeesData.filter((e) => e.daysAlpha > 0).length;
    const totalHadirDays = employeesData.reduce((sum, e) => sum + e.daysHadir, 0);

    const attendanceSummary = {
      totalTeamMembers,
      totalDays,
      hadirMembers,
      izinSakitCutiMembers,
      liburMembers,
      alphaMembers,
      hadirDays: totalHadirDays,
      izinDays: employeesData.reduce((sum, e) => sum + e.daysIzin, 0),
      sakitDays: employeesData.reduce((sum, e) => sum + e.daysSakit, 0),
      cutiDays: employeesData.reduce((sum, e) => sum + e.daysCuti, 0),
      liburDays: employeesData.reduce((sum, e) => sum + e.daysLibur, 0),
      izinSakitCutiDays: employeesData.reduce((sum, e) => sum + e.daysIzin + e.daysSakit + e.daysCuti, 0),
      alphaDays: employeesData.reduce((sum, e) => sum + e.daysAlpha, 0),
      attendancePct: totalTeamMembers > 0 && totalDays > 0 ? Math.round((totalHadirDays / (totalTeamMembers * totalDays)) * 100) : 0,
    };

    const totalSellInAmt = employeesData.reduce((sum, e) => sum + e.sellIn.amount, 0);
    const totalSellInQty = employeesData.reduce((sum, e) => sum + e.sellIn.packQty, 0);
    const totalSellInGrams = employeesData.reduce((sum, e) => sum + (e.sellIn.weightKg * 1000), 0);

    const totalSellOutAmt = employeesData.reduce((sum, e) => sum + e.sellOut.amount, 0);
    const totalSellOutQty = employeesData.reduce((sum, e) => sum + e.sellOut.packQty, 0);
    const totalSellOutGrams = employeesData.reduce((sum, e) => sum + (e.sellOut.weightKg * 1000), 0);

    const totalAmount = totalSellInAmt + totalSellOutAmt;
    const totalPackQty = totalSellInQty + totalSellOutQty;
    const totalWeightGrams = totalSellInGrams + totalSellOutGrams;
    const totalCollectedAmount = employeesData.reduce((sum, e) => sum + e.totalCollectedAmount, 0);
    const totalCollectionCount = employeesData.reduce((sum, e) => sum + e.collectionCount, 0);

    const salesSummary = {
      sellIn: {
        amount: totalSellInAmt,
        packQty: totalSellInQty,
        ctnOrderQty: 0,
        packOrderQty: 0,
        weightGrams: totalSellInGrams,
        weightKg: gramsToKg(totalSellInGrams),
        weightTons: gramsToTons(totalSellInGrams),
      },
      sellOut: {
        amount: totalSellOutAmt,
        packQty: totalSellOutQty,
        ctnOrderQty: 0,
        packOrderQty: 0,
        weightGrams: totalSellOutGrams,
        weightKg: gramsToKg(totalSellOutGrams),
        weightTons: gramsToTons(totalSellOutGrams),
      },
      totalAmount,
      totalPackQty,
      totalCtnOrderQty: 0,
      totalPackOrderQty: 0,
      totalWeightGrams,
      totalWeightKg: gramsToKg(totalWeightGrams),
      totalWeightTons: gramsToTons(totalWeightGrams),
      collectionCount: totalCollectionCount,
      totalCollectedAmount,
    };

    const waSummaryData = buildAreaAndStoreSummary({
      scopedUsers: filteredUsers,
      rawAreas,
      rawCustomers: customersRes.data || [],
      rawInvoices: invoicesRes.data || [],
      rawTargets: targetsRes.data || [],
      productMap,
      attendanceVisits: (attendanceRes.data || []).filter((v: any) =>
        filteredUserIdSet.has(Number(v.user_id))
      ),
      dailyReports: (dailyRes.data || [])
        .filter((d: any) => filteredUserIdSet.has(Number(d.user_id)))
        .map((d: any) => ({
          userId: Number(d.user_id),
          reportType: d.report_type,
          transactionType: d.transaction_type || 'sell_out',
          dateKey: d.date_key,
          clientName: d.client_name || '',
          eventName: d.event_name || '',
          areaId: d.area_id ? Number(d.area_id) : null,
          areaName: d.area_name || null,
          subAreaId: d.sub_area_id ? Number(d.sub_area_id) : null,
          subAreaName: d.sub_area_name || null,
          salesItems: safeJsonParse<any[]>(d.sales_items_json, []),
          reportedAt: d.reported_at,
        })),
      salesRepReports: (salesRepRes.data || [])
        .filter((sr: any) => filteredUserIdSet.has(Number(sr.user_id)))
        .map((sr: any) => ({
          userId: Number(sr.user_id),
          subType: sr.sub_type,
          dateKey: sr.date_key,
          clientName: sr.client_name || '',
          outletName: sr.outlet_name || '',
          customerId: sr.customer_id ? Number(sr.customer_id) : null,
          customerCode: sr.customer_code || '',
          customerPhone: sr.customer_phone || '',
          customerAddress: sr.customer_address || '',
          customerAreaName: sr.customer_area_name || '',
          customerSubAreaName: sr.customer_sub_area_name || '',
          areaId: sr.area_id ? Number(sr.area_id) : null,
          areaName: sr.area_name || null,
          subAreaId: sr.sub_area_id ? Number(sr.sub_area_id) : null,
          subAreaName: sr.sub_area_name || null,
          poItems: safeJsonParse<any[]>(sr.po_items_json, []),
          reportedAt: sr.reported_at,
        })),
      collectionReports: (collectionRes.data || []).filter((c: any) =>
        filteredUserIdSet.has(Number(c.user_id))
      ),
      absenceReports: (absenceRes.data || []).filter((a: any) =>
        filteredUserIdSet.has(Number(a.user_id))
      ),
      salesRows: (salesRes.data || []).filter((s: any) => {
        if (!filteredUserIdSet.has(Number(s.user_id))) return false;
        if (transactionTypeFilter === 'sell_in' && (s.transaction_type || 'sell_in') !== 'sell_in') {
          return false;
        }
        if (transactionTypeFilter === 'sell_out' && (s.transaction_type || 'sell_in') !== 'sell_out') {
          return false;
        }
        return true;
      }),
      periodDays: totalDays,
      filterAreaId,
      filterSubAreaId,
      transactionTypeFilter,
    });

    const areaLabel = filterAreaId ? areaMap.get(filterAreaId)?.name || 'Area Terpilih' : 'Semua Area / Nasional';
    const subAreaLabel = filterSubAreaId ? 'Sub Area Terpilih' : 'Semua Sub Area';
    const categoryLabel = filterCategory || 'Semua Jabatan/Peran';
    const periodText = startDate === endDate ? startDate : `${startDate} s/d ${endDate}`;

    const reportObj = {
      startDate,
      endDate,
      periodText,
      totalDays,
      recapMode,
      storeDetailMode,
      storeSortBy,
      storeSearch,
      detailMode,
      groupBy,
      transactionTypeFilter,
      sortBy,
      scopeDescription: 'Cakupan Laporan WhatsApp',
      areaLabel,
      subAreaLabel,
      categoryLabel,
      availableEmployees,
      attendanceSummary,
      salesSummary,
      areaSummary: waSummaryData.areaSummary,
      storeSummary: waSummaryData.storeSummary,
      groups: [],
      employees: employeesData,
    };

    const whatsappText = buildWhatsAppMonitoringReportText(reportObj, '');

    return {
      ...reportObj,
      whatsappText,
    } as T;
  }

  // 10. ADMIN MONITORING & SETTINGS-TARGETS
  if (pathname === '/api/admin/monitoring' && method === 'GET') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    if (getRoleRank(viewer.role) < 2) {
      throw new ApiError('Akses ditolak. Monitoring tim hanya tersedia untuk atasan atau admin.', 403);
    }

    const todayKey = getJakartaDateKey();
    const startDate = searchParams.get('startDate') || todayKey;
    const endDate = searchParams.get('endDate') || startDate;
    const filterUserId = searchParams.get('userId') ? Number(searchParams.get('userId')) : null;
    const filterLeaderId = searchParams.get('leaderId') ? Number(searchParams.get('leaderId')) : null;
    const filterAreaId = searchParams.get('areaId') ? Number(searchParams.get('areaId')) : null;
    const filterSubAreaId = searchParams.get('subAreaId') ? Number(searchParams.get('subAreaId')) : null;
    const filterStatus = (searchParams.get('status') || '').trim();
    const filterReportType = (searchParams.get('reportType') || '').trim();
    const filterTransactionType = (searchParams.get('transactionType') || '').trim();
    const filterRole = (searchParams.get('role') || '').trim();
    const sortBy = (searchParams.get('sortBy') || 'latest').trim();

    const [
      usersRes,
      areasRes,
      subAreasRes,
      productsRes,
      customersRes,
      invoicesRes,
      targetsRes,
      attendanceRes,
      todayAttendanceRes,
      dailyRes,
      salesRes,
      salesRepRes,
      collectionRes,
      absenceRes,
      attachmentsRes,
      settingsRes,
      nooLookupAdmin,
      leaderSpgRes,
    ] = await Promise.all([
      supabase
        .from('users')
        .select('id, full_name, phone, email_alias, role, employee_category, leader_id, area_id, sub_area_id, area_ids_json, is_active, last_lat, last_lng, last_accuracy, last_gps_at, last_status_label, areas(name), sub_areas(name)')
        .order('full_name', { ascending: true }),
      supabase.from('areas').select('*').order('name', { ascending: true }),
      supabase.from('sub_areas').select('*, areas(code, name)').order('name', { ascending: true }),
      supabase.from('products').select('id, sku, name, category, unit, unit_price, packs_per_carton, gramasi_grams'),
      supabase.from('customers').select('id, code, name, phone, address, area_id, sub_area_id, is_active, areas(name), sub_areas(name)'),
      supabase.from('invoices').select('id, customer_id, total_amount, paid_amount, remaining_amount'),
      supabase.from('sales_targets').select('*'),
      supabase
        .from('attendance_visits')
        .select('*')
        .gte('date_key', startDate)
        .lte('date_key', endDate)
        .order('captured_at', { ascending: false }),
      supabase
        .from('attendance_visits')
        .select('*')
        .eq('date_key', todayKey)
        .order('captured_at', { ascending: false }),
      supabase
        .from('daily_reports')
        .select('*, daily_report_photos(*)')
        .gte('date_key', startDate)
        .lte('date_key', endDate)
        .order('reported_at', { ascending: false }),
      supabase
        .from('sales_reports')
        .select('*')
        .gte('date_key', startDate)
        .lte('date_key', endDate)
        .order('reported_at', { ascending: false }),
      supabase
        .from('sales_rep_reports')
        .select('*')
        .gte('date_key', startDate)
        .lte('date_key', endDate)
        .order('reported_at', { ascending: false }),
      supabase
        .from('collection_reports')
        .select('*')
        .gte('date_key', startDate)
        .lte('date_key', endDate)
        .order('visited_at', { ascending: false }),
      supabase
        .from('absence_reports')
        .select('*')
        .or(`and(date_key.gte.${startDate},date_key.lte.${endDate}),and(start_date.lte.${endDate},end_date.gte.${startDate})`)
        .order('submitted_at', { ascending: false }),
      supabase.from('report_attachments').select('*').order('created_at', { ascending: false }),
      supabase.from('app_settings').select('*'),
      loadNooOutletsAndMetaSafe(supabase),
      loadAllLeaderSpgDailyReports(),
    ]);

    const settingsMap = new Map((settingsRes.data || []).map((s: any) => [s.key, s.value]));
    const roleOverridesAdmin = parseUserRoleOverrides(
      settingsMap.get(USER_ROLE_OVERRIDES_SETTINGS_KEY)
    );
    const rawUsers = applyRoleOverridesToRawUsers(usersRes.data || [], roleOverridesAdmin);
    const rawAreas = areasRes.data || [];
    const rawSubAreas = subAreasRes.data || [];
    const rawProducts = productsRes.data || [];
    const rawAttendance = attendanceRes.data || [];
    const rawTodayAttendance = todayAttendanceRes.data || [];
    const rawDaily = dailyRes.data || [];
    const rawSales = salesRes.data || [];
    const rawSalesRep = salesRepRes.data || [];
    const rawCollection = collectionRes.data || [];
    const rawAbsence = absenceRes.data || [];
    const rawAttachments = attachmentsRes.data || [];

    const areaMap = new Map<number, any>();
    for (const a of rawAreas) areaMap.set(Number(a.id), a);

    const productMap = new Map<number, any>();
    for (const p of rawProducts) productMap.set(Number(p.id), p);

    const userNameById = new Map<number, string>();
    for (const u of rawUsers) userNameById.set(Number(u.id), u.full_name || '');

    const allUsersMapped = rawUsers.map((u: any) => {
      const areaIds = parseUserAreaIds(u.area_ids_json, u.area_id);
      return {
        id: Number(u.id),
        fullName: u.full_name || '',
        phone: u.phone || '',
        emailAlias: u.email_alias || '',
        role: u.role,
        employeeCategory: u.employee_category || 'Sales Representatif',
        leaderId: u.leader_id ? Number(u.leader_id) : null,
        leaderName: u.leader_id ? userNameById.get(Number(u.leader_id)) || null : null,
        areaId: u.area_id ? Number(u.area_id) : areaIds[0] || null,
        areaName: u.areas?.name || (areaIds[0] ? areaMap.get(areaIds[0])?.name || null : null),
        areaIds,
        subAreaId: u.sub_area_id ? Number(u.sub_area_id) : null,
        subAreaName: u.sub_areas?.name || null,
        isActive: Boolean(u.is_active),
        lastLat: u.last_lat !== null && u.last_lat !== undefined ? Number(u.last_lat) : null,
        lastLng: u.last_lng !== null && u.last_lng !== undefined ? Number(u.last_lng) : null,
        lastAccuracy: u.last_accuracy !== null && u.last_accuracy !== undefined ? Number(u.last_accuracy) : null,
        lastGpsAt: u.last_gps_at || null,
        lastStatusLabel: u.last_status_label || null,
      };
    });

    const userById = new Map<number, (typeof allUsersMapped)[number]>();
    for (const u of allUsersMapped) userById.set(u.id, u);

    // Role-based scope filtering for non-Super Admin viewers
    const viewerRank = getRoleRank(viewer.role);
    const viewerAreaIds = parseUserAreaIds(viewer.areaIds, viewer.areaId);
    let scopedUsers = allUsersMapped;
    let scopeDescription = 'Cakupan Seluruh Wilayah (Super Admin / Nasional)';

    if (viewerRank < 5) {
      // Collect downlines recursively + users in same assigned areas
      const downlineSet = new Set<number>([Number(viewer.id)]);
      let added = true;
      while (added) {
        added = false;
        for (const u of allUsersMapped) {
          if (u.leaderId && downlineSet.has(u.leaderId) && !downlineSet.has(u.id)) {
            downlineSet.add(u.id);
            added = true;
          }
        }
      }
      scopedUsers = allUsersMapped.filter((u) => {
        if (u.role === 'Super Admin') return false;
        if (downlineSet.has(u.id)) return true;
        if (viewerAreaIds.length > 0) {
          return u.areaIds.some((aid) => viewerAreaIds.includes(aid));
        }
        return false;
      });
      scopeDescription =
        viewerAreaIds.length > 0
          ? `Cakupan Wilayah: ${viewerAreaIds.map((id) => areaMap.get(id)?.name).filter(Boolean).join(', ')}`
          : `Cakupan Tim ${viewer.fullName}`;
    }

    const scopedUserIds = new Set(scopedUsers.map((u) => u.id));

    const userMatchesFilters = (uid: number, recAreaId?: number | null, recSubAreaId?: number | null) => {
      if (!scopedUserIds.has(uid)) return false;
      const u = userById.get(uid);
      if (filterUserId && uid !== filterUserId) return false;
      if (filterLeaderId && u?.leaderId !== filterLeaderId) return false;
      if (filterRole && u?.role !== filterRole) return false;
      if (filterAreaId) {
        const matchesRecArea = recAreaId ? Number(recAreaId) === filterAreaId : false;
        const matchesUserArea = u
          ? u.areaId === filterAreaId || u.areaIds.includes(filterAreaId)
          : false;
        if (!matchesRecArea && !matchesUserArea) return false;
      }
      if (filterSubAreaId) {
        const matchesRecSub = recSubAreaId ? Number(recSubAreaId) === filterSubAreaId : false;
        const matchesUserSub = u ? u.subAreaId === filterSubAreaId : false;
        if (!matchesRecSub && !matchesUserSub) return false;
      }
      return true;
    };

    // Attachments map keyed by `${target_type}:${target_id}`
    const attachmentsByTarget = new Map<string, any[]>();
    for (const att of rawAttachments) {
      const key = `${att.target_type}:${att.target_id}`;
      const list = attachmentsByTarget.get(key) || [];
      list.push({
        id: Number(att.id),
        targetType: att.target_type,
        targetId: Number(att.target_id),
        photoFilename: att.photo_filename,
        photoUrl: resolveStorageUrl(att.photo_filename),
        note: att.note || '',
        uploadedByName: att.uploaded_by_name || 'Admin',
        createdAt: att.created_at,
      });
      attachmentsByTarget.set(key, list);
    }

    // Filter sales rows first so we can aggregate per (userId, dateKey)
    const filteredSales = rawSales.filter((s: any) => {
      if (!userMatchesFilters(Number(s.user_id), s.area_id, s.sub_area_id)) return false;
      if (filterTransactionType && filterTransactionType !== 'all') {
        if ((s.transaction_type || 'sell_in') !== filterTransactionType) return false;
      }
      if (filterReportType) {
        if (filterReportType === 'sales_rep' || filterReportType === 'sales_po') {
          if ((s.source_type || 'direct') !== 'sales_rep_po') return false;
        } else if (['spg_stay', 'spg_mobile', 'event'].includes(filterReportType)) {
          if ((s.source_type || '') !== filterReportType) return false;
        } else {
          return false;
        }
      }
      return true;
    });

    const salesByUserDate = new Map<string, { qty: number; amount: number; details: string[] }>();
    for (const s of filteredSales) {
      const k = `${s.user_id}:${s.date_key}`;
      const cur = salesByUserDate.get(k) || { qty: 0, amount: 0, details: [] };
      cur.qty += Number(s.quantity || 0);
      cur.amount += Number(s.total_amount || 0);
      if (s.product_name) {
        cur.details.push(`${s.product_name} (${s.quantity} ${s.product_unit || 'pcs'})`);
      }
      salesByUserDate.set(k, cur);
    }

    // Filter attendance visits
    const scopedAttendance = rawAttendance.filter((v: any) =>
      userMatchesFilters(Number(v.user_id), v.area_id, v.sub_area_id)
    );

    // Precompute check-in & check-out times + photo URLs + check-in location per (userId, dateKey)
    const checkInOutByUserDate = new Map<
      string,
      {
        checkInTime: string | null;
        checkOutTime: string | null;
        checkInClientName: string | null;
        checkInPhotoUrl: string | null;
        checkOutPhotoUrl: string | null;
      }
    >();
    // Iterate chronologically (oldest -> newest) so first check-in and latest check-out win
    for (let i = scopedAttendance.length - 1; i >= 0; i--) {
      const v = scopedAttendance[i];
      const k = `${v.user_id}:${v.date_key}`;
      const cur = checkInOutByUserDate.get(k) || {
        checkInTime: null,
        checkOutTime: null,
        checkInClientName: null,
        checkInPhotoUrl: null,
        checkOutPhotoUrl: null,
      };
      const resolvedUrl = v.photo_url || resolveStorageUrl(v.photo_filename);
      if (v.record_type === 'check_in') {
        if (!cur.checkInTime) {
          cur.checkInTime = v.captured_at;
          cur.checkInPhotoUrl = resolvedUrl || null;
        }
        const rawInName = String(v.client_name || '').trim();
        if (rawInName) {
          cur.checkInClientName = rawInName;
        } else if (!cur.checkInClientName) {
          cur.checkInClientName = 'Absen Masuk Lapangan';
        }
      }
      if (v.record_type === 'check_out') {
        cur.checkOutTime = v.captured_at;
        cur.checkOutPhotoUrl = resolvedUrl || null;
      }
      checkInOutByUserDate.set(k, cur);
    }

    const filteredAttendance = scopedAttendance.filter((v: any) => {
      if (filterReportType && filterReportType !== 'attendance') return false;
      if (filterStatus && (v.visit_status || '') !== filterStatus) return false;
      return true;
    });

    const records = filteredAttendance.map((v: any) => {
      const uid = Number(v.user_id);
      const u = userById.get(uid);
      const k = `${uid}:${v.date_key}`;
      const cio = checkInOutByUserDate.get(k);
      const salesMeta = salesByUserDate.get(k);
      const photoUrl = v.photo_url || resolveStorageUrl(v.photo_filename);
      const rawClientName = String(v.client_name || '').trim();
      const resolvedClientName =
        rawClientName ||
        (v.record_type === 'check_in'
          ? 'Absen Masuk Lapangan'
          : v.record_type === 'check_out'
          ? 'Absen Pulang Lapangan'
          : '');
      return {
        id: Number(v.id),
        userId: uid,
        userName: u?.fullName || `User #${uid}`,
        userPhone: u?.phone || '',
        userRole: u?.role || 'Karyawan',
        employeeCategory: u?.employeeCategory || 'Sales Representatif',
        leaderName: u?.leaderName || null,
        areaId: v.area_id ? Number(v.area_id) : u?.areaId || null,
        areaName: v.area_name || u?.areaName || null,
        subAreaId: v.sub_area_id ? Number(v.sub_area_id) : u?.subAreaId || null,
        subAreaName: v.sub_area_name || u?.subAreaName || null,
        recordType: v.record_type,
        dateKey: v.date_key,
        clientName: resolvedClientName,
        checkInClientName: cio?.checkInClientName || null,
        visitStatus: v.visit_status || '',
        notes: v.notes || '',
        lat: Number(v.lat || 0),
        lng: Number(v.lng || 0),
        accuracy: v.accuracy !== null && v.accuracy !== undefined ? Number(v.accuracy) : null,
        photoFilename: v.photo_filename || '',
        photoUrl,
        adminAttachments: attachmentsByTarget.get(`attendance:${v.id}`) || [],
        capturedAt: v.captured_at,
        checkInTime: cio?.checkInTime || null,
        checkOutTime: cio?.checkOutTime || null,
        checkInPhotoUrl: cio?.checkInPhotoUrl || null,
        checkOutPhotoUrl: cio?.checkOutPhotoUrl || null,
        salesQty: salesMeta?.qty || 0,
        salesAmount: salesMeta?.amount || 0,
        salesDetailText: salesMeta ? salesMeta.details.join(', ') : '',
      };
    });

    // Map daily reports
    const filteredDaily = rawDaily.filter((d: any) => {
      if (!userMatchesFilters(Number(d.user_id), d.area_id, d.sub_area_id)) return false;
      if (filterReportType) {
        if (!['spg_stay', 'spg_mobile', 'event'].includes(filterReportType)) return false;
        if (d.report_type !== filterReportType) return false;
      }
      if (filterTransactionType && filterTransactionType !== 'all') {
        if ((d.transaction_type || 'sell_out') !== filterTransactionType) return false;
      }
      return true;
    });

    const monitoringChecklistMap = await loadSpgSmdChecklistMap();
    const dailyReports = filteredDaily.map((d: any) => {
      const uid = Number(d.user_id);
      const u = userById.get(uid);
      const salesItems = safeJsonParse<any[]>(d.sales_items_json, []);
      const expenses = safeJsonParse<any[]>(d.expenses_json, []);
      const photos = (d.daily_report_photos || []).map((p: any) => ({
        id: Number(p.id),
        photoKind: p.photo_kind || 'activity',
        photoFilename: p.photo_filename || '',
        photoUrl: resolveStorageUrl(p.photo_filename),
        capturedAt: p.captured_at,
      }));
      return {
        id: Number(d.id),
        userId: uid,
        userName: u?.fullName || `User #${uid}`,
        userPhone: u?.phone || '',
        userRole: u?.role || 'Karyawan',
        employeeCategory: u?.employeeCategory || 'SPG/SPB',
        leaderName: u?.leaderName || null,
        areaId: d.area_id ? Number(d.area_id) : u?.areaId || null,
        areaName: d.area_name || u?.areaName || null,
        subAreaId: d.sub_area_id ? Number(d.sub_area_id) : u?.subAreaId || null,
        subAreaName: d.sub_area_name || u?.subAreaName || null,
        reportType: d.report_type,
        transactionType: d.transaction_type || 'sell_out',
        dateKey: d.date_key,
        lat: d.lat !== null && d.lat !== undefined ? Number(d.lat) : null,
        lng: d.lng !== null && d.lng !== undefined ? Number(d.lng) : null,
        accuracy: d.accuracy !== null && d.accuracy !== undefined ? Number(d.accuracy) : null,
        clientName: d.client_name || '',
        visitStatus: d.visit_status || '',
        offerNotes: d.offer_notes || '',
        notes: d.notes || '',
        fieldNotes: d.field_notes || '',
        eventName: d.event_name || '',
        targetSalesAmount: Number(d.target_sales_amount || 0),
        realizedSalesAmount: Number(d.realized_sales_amount || 0),
        targetVisitors: Number(d.target_visitors || 0),
        realizedVisitors: Number(d.realized_visitors || 0),
        expenses,
        totalExpense: Number(d.total_expense || 0),
        obstacles: d.obstacles || '',
        suggestions: d.suggestions || '',
        totalQty: Number(d.total_qty || 0),
        totalSalesAmount: Number(d.total_sales_amount || 0),
        salesItems,
        photos,
        adminAttachments: attachmentsByTarget.get(`daily_report:${d.id}`) || [],
        spgSmdChecklist: resolveSpgSmdChecklistFromRow(d, monitoringChecklistMap),
        reportedAt: d.reported_at,
        isRevised: Boolean(d.is_revised),
        isLocked: Boolean(d.is_locked),
        updatedAt: d.updated_at || null,
      };
    });

    // Map sales rep reports (enforce strict recursive hierarchy for NOO entries)
    const nooHierarchyAdmin = resolveNooHierarchyScope(viewer, rawUsers);
    const filteredSalesRep = rawSalesRep.filter((sr: any) => {
      if (!userMatchesFilters(Number(sr.user_id), sr.area_id, sr.sub_area_id)) return false;
      if (filterReportType) {
        if (filterReportType === 'sales_po' && sr.sub_type !== 'po') return false;
        if (filterReportType === 'sales_offer' && sr.sub_type !== 'penawaran') return false;
        if (filterReportType === 'sales_noo' && sr.sub_type !== 'noo') return false;
        if (!['sales_rep', 'sales_po', 'sales_offer', 'sales_noo'].includes(filterReportType)) {
          return false;
        }
      }
      if (sr.sub_type === 'noo' && !nooHierarchyAdmin.canViewCreator(Number(sr.user_id))) {
        return false;
      }
      if (filterTransactionType && filterTransactionType !== 'all') {
        if ((sr.transaction_type || 'sell_in') !== filterTransactionType) return false;
      }
      return true;
    });

    const salesRepReports = filteredSalesRep.map((sr: any) => {
      const uid = Number(sr.user_id);
      const u = userById.get(uid);
      const rawPhotos = safeJsonParse<any[]>(sr.photos_json, []);
      const photos = rawPhotos
        .map((ph: any) => {
          const fn = typeof ph === 'string' ? ph : ph?.photoFilename || ph?.filename || '';
          const explicitUrl = typeof ph === 'object' ? String(ph?.photoUrl || ph?.photo_url || '').trim() : '';
          const resolvedUrl = /^https?:\/\//i.test(explicitUrl) ? explicitUrl : resolveStorageUrl(fn);
          return {
            photoFilename: fn || resolvedUrl,
            photoUrl: resolvedUrl,
            capturedAt: (typeof ph === 'object' && ph?.capturedAt) || sr.reported_at,
          };
        })
        .filter((p) => Boolean(p.photoUrl));
      return {
        id: Number(sr.id),
        userId: uid,
        userName: u?.fullName || `User #${uid}`,
        userPhone: u?.phone || '',
        userRole: u?.role || 'Karyawan',
        employeeCategory: u?.employeeCategory || 'Sales Representatif',
        leaderName: u?.leaderName || null,
        areaId: sr.area_id ? Number(sr.area_id) : u?.areaId || null,
        areaName: sr.area_name || u?.areaName || null,
        subAreaId: sr.sub_area_id ? Number(sr.sub_area_id) : u?.subAreaId || null,
        subAreaName: sr.sub_area_name || u?.subAreaName || null,
        subType: sr.sub_type,
        transactionType: sr.transaction_type || 'sell_in',
        dateKey: sr.date_key,
        lat: sr.lat !== null && sr.lat !== undefined ? Number(sr.lat) : null,
        lng: sr.lng !== null && sr.lng !== undefined ? Number(sr.lng) : null,
        accuracy: sr.accuracy !== null && sr.accuracy !== undefined ? Number(sr.accuracy) : null,
        clientName: sr.client_name || '',
        customerId: sr.customer_id ? Number(sr.customer_id) : null,
        customerCode: sr.customer_code || '',
        customerPhone: sr.customer_phone || '',
        customerAddress: sr.customer_address || '',
        customerAreaName: sr.customer_area_name || '',
        customerSubAreaName: sr.customer_sub_area_name || '',
        offerNotes: sr.offer_notes || '',
        offerStatus: sr.offer_status || '',
        followUpDate: sr.follow_up_date || '',
        poItems: safeJsonParse<any[]>(sr.po_items_json, []),
        poTotalQty: Number(sr.po_total_qty || 0),
        poTotalAmount: Number(sr.po_total_amount || 0),
        outletName: sr.outlet_name || '',
        outletAddress: sr.outlet_address || '',
        outletOwner: sr.outlet_owner || '',
        outletPhone: sr.outlet_phone || '',
        outletType: sr.outlet_type || '',
        outletPotential: sr.outlet_potential || '',
        ...(sr.sub_type === 'noo'
          ? resolveNooChecklistFromRow(
              sr,
              nooLookupAdmin.bySalesRepId.get(Number(sr.id)) ||
                nooLookupAdmin.metaFallbackMap[`sr:${Number(sr.id)}`] ||
                null
            )
          : {}),
        notes: sr.notes || '',
        fieldNotes: sr.field_notes || '',
        photos,
        adminAttachments: attachmentsByTarget.get(`sales_rep:${sr.id}`) || [],
        reportedAt: sr.reported_at,
        isRevised: Boolean(sr.is_revised),
        isLocked: Boolean(sr.is_locked),
        updatedAt: sr.updated_at || null,
      };
    });

    // Map collection reports
    const filteredCollection = rawCollection.filter((cr: any) => {
      if (filterReportType && filterReportType !== 'collector') return false;
      return userMatchesFilters(Number(cr.user_id), cr.area_id, cr.sub_area_id);
    });

    const collectionReports = filteredCollection.map((cr: any) => {
      const uid = Number(cr.user_id);
      const u = userById.get(uid);
      return {
        id: Number(cr.id),
        userId: uid,
        userName: u?.fullName || `User #${uid}`,
        userPhone: u?.phone || '',
        userRole: u?.role || 'Karyawan',
        employeeCategory: u?.employeeCategory || 'Kolektor',
        leaderName: u?.leaderName || null,
        areaId: cr.area_id ? Number(cr.area_id) : u?.areaId || null,
        areaName: cr.area_name || u?.areaName || null,
        subAreaId: cr.sub_area_id ? Number(cr.sub_area_id) : u?.subAreaId || null,
        subAreaName: cr.sub_area_name || u?.subAreaName || null,
        customerId: Number(cr.customer_id),
        customerName: cr.customer_name || '',
        invoiceId: Number(cr.invoice_id),
        invoiceNumber: cr.invoice_number || '',
        invoiceTotal: Number(cr.invoice_total || 0),
        visitStatus: cr.visit_status,
        collectedAmount: Number(cr.collected_amount || 0),
        remainingAmount: Number(cr.remaining_amount || 0),
        paymentMethod: cr.payment_method,
        promiseDate: cr.promise_date || '',
        reason: cr.reason || '',
        notes: cr.notes || '',
        fieldNotes: cr.field_notes || '',
        lat: cr.lat !== null && cr.lat !== undefined ? Number(cr.lat) : null,
        lng: cr.lng !== null && cr.lng !== undefined ? Number(cr.lng) : null,
        accuracy: cr.accuracy !== null && cr.accuracy !== undefined ? Number(cr.accuracy) : null,
        photoFilename: cr.photo_filename || '',
        photoUrl: resolveStorageUrl(cr.photo_filename),
        adminAttachments: attachmentsByTarget.get(`collection:${cr.id}`) || [],
        dateKey: cr.date_key,
        visitedAt: cr.visited_at,
        isRevised: Boolean(cr.is_revised),
        isLocked: Boolean(cr.is_locked),
        updatedAt: cr.updated_at || null,
      };
    });

    // Map absence reports
    const filteredAbsence = rawAbsence.filter((ab: any) => {
      if (filterReportType && filterReportType !== 'absence') return false;
      return userMatchesFilters(Number(ab.user_id), ab.area_id, ab.sub_area_id);
    });

    const absenceApprovalMetaMapAdmin = parseAbsenceApprovalMetaFromSettings(
      settingsMap.get(ABSENCE_APPROVAL_META_SETTINGS_KEY)
    );
    const { manageableUserIdSet: approvalScopeUserIds } = resolveScopedUsersForTargets(
      viewer,
      rawUsers,
      areaMap
    );

    const absenceReports = filteredAbsence.map((ab: any) => {
      const uid = Number(ab.user_id);
      const u = userById.get(uid);
      const approval = resolveAbsenceApprovalFromRow(
        ab,
        absenceApprovalMetaMapAdmin[String(ab.id)] || null
      );
      const canApprove = canViewerApproveAbsenceReport(
        viewer,
        uid,
        u?.role || 'Karyawan',
        approvalScopeUserIds,
        ab.absence_type
      );
      return {
        id: Number(ab.id),
        userId: uid,
        userName: u?.fullName || `User #${uid}`,
        userPhone: u?.phone || '',
        userRole: u?.role || 'Karyawan',
        employeeCategory: u?.employeeCategory || 'Sales Representatif',
        leaderName: u?.leaderName || null,
        areaId: ab.area_id ? Number(ab.area_id) : u?.areaId || null,
        areaName: ab.area_name || u?.areaName || null,
        subAreaId: ab.sub_area_id ? Number(ab.sub_area_id) : u?.subAreaId || null,
        subAreaName: ab.sub_area_name || u?.subAreaName || null,
        absenceType: ab.absence_type,
        startDate: ab.start_date,
        endDate: ab.end_date,
        reason: ab.reason || '',
        fieldNotes: ab.field_notes || '',
        lat: ab.lat !== null && ab.lat !== undefined ? Number(ab.lat) : null,
        lng: ab.lng !== null && ab.lng !== undefined ? Number(ab.lng) : null,
        accuracy: ab.accuracy !== null && ab.accuracy !== undefined ? Number(ab.accuracy) : null,
        photoFilename: ab.photo_filename || '',
        photoUrl: resolveStorageUrl(ab.photo_filename),
        adminAttachments: attachmentsByTarget.get(`absence:${ab.id}`) || [],
        dateKey: ab.date_key,
        submittedAt: ab.submitted_at,
        isRevised: Boolean(ab.is_revised),
        isLocked: Boolean(ab.is_locked),
        updatedAt: ab.updated_at || null,
        approvalStatus: approval.approvalStatus,
        approvalNote: approval.approvalNote,
        approvedBy: approval.approvedBy,
        approvedByName: approval.approvedByName,
        approvedAt: approval.approvedAt,
        canApprove,
      };
    });

    // Map sales rows & aggregate sales totals
    const salesRows = filteredSales.map((s: any) => {
      const uid = Number(s.user_id);
      const u = userById.get(uid);
      return {
        id: Number(s.id),
        userId: uid,
        userName: u?.fullName || `User #${uid}`,
        userRole: u?.role || 'Karyawan',
        employeeCategory: u?.employeeCategory || 'Sales Representatif',
        areaId: s.area_id ? Number(s.area_id) : u?.areaId || null,
        areaName: s.area_name || u?.areaName || null,
        subAreaId: s.sub_area_id ? Number(s.sub_area_id) : u?.subAreaId || null,
        subAreaName: s.sub_area_name || u?.subAreaName || null,
        dateKey: s.date_key,
        productSku: s.product_sku || '',
        productName: s.product_name || '',
        productUnit: s.product_unit || 'pcs',
        quantity: Number(s.quantity || 0),
        orderUnit: s.order_unit || '',
        orderQty: s.order_qty !== null && s.order_qty !== undefined ? Number(s.order_qty) : null,
        packsPerCarton: s.packs_per_carton ?? null,
        appliedUnitPrice: Number(s.applied_unit_price || s.unit_price || 0),
        totalAmount: Number(s.total_amount || 0),
        clientName: s.client_name || '',
        notes: s.notes || '',
        reportedAt: s.reported_at,
        sourceType: s.source_type || 'direct',
        transactionType: (s.transaction_type || 'sell_in') as 'sell_in' | 'sell_out',
      };
    });

    let totalSalesQty = 0;
    let totalSalesAmount = 0;
    let totalWeightGrams = 0;
    let sellInQty = 0;
    let sellInAmount = 0;
    let sellInGrams = 0;
    let sellOutQty = 0;
    let sellOutAmount = 0;
    let sellOutGrams = 0;

    for (const s of filteredSales) {
      const qty = Number(s.quantity || 0);
      const amt = Number(s.total_amount || 0);
      const prod = s.product_id ? productMap.get(Number(s.product_id)) : null;
      const gPerUnit = Number(s.gramasi_grams || prod?.gramasi_grams || 0);
      const grams = qty * gPerUnit;
      totalSalesQty += qty;
      totalSalesAmount += amt;
      totalWeightGrams += grams;
      if ((s.transaction_type || 'sell_in') === 'sell_out') {
        sellOutQty += qty;
        sellOutAmount += amt;
        sellOutGrams += grams;
      } else {
        sellInQty += qty;
        sellInAmount += amt;
        sellInGrams += grams;
      }
    }

    // Also count daily_reports & sales_rep PO amounts if they aren't already mirrored into sales_reports
    const totalPoAmount = salesRepReports.reduce((sum, r) => sum + Number(r.poTotalAmount || 0), 0);
    const totalCollectedAmount = collectionReports.reduce((sum, c) => sum + Number(c.collectedAmount || 0), 0);
    const totalCollectionRemaining = collectionReports.reduce((sum, c) => sum + Number(c.remainingAmount || 0), 0);

    // Live Pins (using today's check-ins + latest photo from attendance_visits)
    const todayCheckInUserSet = new Set<number>();
    const latestVisitByUser = new Map<number, any>();
    for (const v of [...rawTodayAttendance, ...scopedAttendance]) {
      const uid = Number(v.user_id);
      if (v.date_key === todayKey && v.record_type === 'check_in') {
        todayCheckInUserSet.add(uid);
      }
      const prev = latestVisitByUser.get(uid);
      if (!prev || new Date(v.captured_at).getTime() > new Date(prev.captured_at).getTime()) {
        latestVisitByUser.set(uid, v);
      }
    }

    const filteredScopedUsers = scopedUsers.filter((u) => {
      if (u.role === 'Super Admin') return false;
      if (filterUserId && u.id !== filterUserId) return false;
      if (filterLeaderId && u.leaderId !== filterLeaderId) return false;
      if (filterRole && u.role !== filterRole) return false;
      if (filterAreaId && u.areaId !== filterAreaId && !u.areaIds.includes(filterAreaId)) return false;
      if (filterSubAreaId && u.subAreaId !== filterSubAreaId) return false;
      return true;
    });

    const livePins = filteredScopedUsers
      .map((u) => {
        const latestV = latestVisitByUser.get(u.id);
        const lat = u.lastLat ?? (latestV ? Number(latestV.lat) : null);
        const lng = u.lastLng ?? (latestV ? Number(latestV.lng) : null);
        if (lat === null || lng === null || (!lat && !lng)) return null;
        const lastPhotoUrl = latestV ? latestV.photo_url || resolveStorageUrl(latestV.photo_filename) : null;
        return {
          userId: u.id,
          fullName: u.fullName,
          role: u.role,
          employeeCategory: u.employeeCategory,
          phone: u.phone,
          leaderName: u.leaderName,
          areaId: u.areaId,
          areaName: u.areaName,
          lat,
          lng,
          accuracy: u.lastAccuracy ?? (latestV?.accuracy ?? null),
          lastGpsAt: u.lastGpsAt || latestV?.captured_at || null,
          lastStatusLabel: u.lastStatusLabel || latestV?.visit_status || 'Aktif',
          lastPhotoUrl: lastPhotoUrl || null,
          lastPhotoCapturedAt: latestV?.captured_at || null,
          checkedInToday: todayCheckInUserSet.has(u.id),
        };
      })
      .filter(Boolean);

    // Employee Summary
    const empSummaryMap = new Map<number, any>();
    for (const u of filteredScopedUsers) {
      empSummaryMap.set(u.id, {
        userId: u.id,
        userName: u.fullName,
        userRole: u.role,
        employeeCategory: u.employeeCategory,
        leaderName: u.leaderName,
        areaId: u.areaId,
        areaName: u.areaName,
        subAreaId: u.subAreaId,
        subAreaName: u.subAreaName,
        activityCount: 0,
        attendanceCount: 0,
        dailyReportCount: 0,
        salesRepReportCount: 0,
        collectionReportCount: 0,
        absenceReportCount: 0,
        totalSalesAmount: 0,
        totalSalesQty: 0,
        totalWeightGrams: 0,
        totalWeightKg: 0,
        totalWeightTons: 0,
        sellInAmount: 0,
        sellOutAmount: 0,
        totalCollectedAmount: 0,
        latestActivityAt: null as string | null,
      });
    }

    const touchLatest = (row: any, iso: string | null) => {
      if (!iso) return;
      if (!row.latestActivityAt || new Date(iso).getTime() > new Date(row.latestActivityAt).getTime()) {
        row.latestActivityAt = iso;
      }
    };

    for (const r of records) {
      const row = empSummaryMap.get(r.userId);
      if (row) {
        row.attendanceCount += 1;
        row.activityCount += 1;
        touchLatest(row, r.capturedAt);
      }
    }
    for (const d of dailyReports) {
      const row = empSummaryMap.get(d.userId);
      if (row) {
        row.dailyReportCount += 1;
        row.activityCount += 1;
        touchLatest(row, d.reportedAt);
      }
    }
    for (const sr of salesRepReports) {
      const row = empSummaryMap.get(sr.userId);
      if (row) {
        row.salesRepReportCount += 1;
        row.activityCount += 1;
        touchLatest(row, sr.reportedAt);
      }
    }
    for (const c of collectionReports) {
      const row = empSummaryMap.get(c.userId);
      if (row) {
        row.collectionReportCount += 1;
        row.activityCount += 1;
        row.totalCollectedAmount += Number(c.collectedAmount || 0);
        touchLatest(row, c.visitedAt);
      }
    }
    for (const ab of absenceReports) {
      const row = empSummaryMap.get(ab.userId);
      if (row) {
        row.absenceReportCount += 1;
        row.activityCount += 1;
        touchLatest(row, ab.submittedAt);
      }
    }
    for (const s of filteredSales) {
      const row = empSummaryMap.get(Number(s.user_id));
      if (row) {
        const qty = Number(s.quantity || 0);
        const amt = Number(s.total_amount || 0);
        const prod = s.product_id ? productMap.get(Number(s.product_id)) : null;
        const grams = qty * Number(s.gramasi_grams || prod?.gramasi_grams || 0);
        row.totalSalesQty += qty;
        row.totalSalesAmount += amt;
        row.totalWeightGrams += grams;
        if ((s.transaction_type || 'sell_in') === 'sell_out') row.sellOutAmount += amt;
        else row.sellInAmount += amt;
        touchLatest(row, s.reported_at);
      }
    }

    const employeeSummary = Array.from(empSummaryMap.values()).map((row) => ({
      ...row,
      totalWeightKg: gramsToKg(row.totalWeightGrams),
      totalWeightTons: gramsToTons(row.totalWeightGrams),
    }));

    const globalTargetAmount = Number(settingsMap.get('global_target_amount') || 0);
    const globalTargetQty = Number(settingsMap.get('global_target_qty') || 0);
    const globalTargetTons = Number(settingsMap.get('global_target_tons') || 0);
    const globalTargetPeriod = (settingsMap.get('global_target_period') || 'bulanan') as 'harian' | 'mingguan' | 'bulanan';
    const globalPct = globalTargetAmount > 0 ? Math.round((totalSalesAmount / globalTargetAmount) * 100) : 0;

    const checkedInTodayCount = filteredScopedUsers.filter((u) => todayCheckInUserSet.has(u.id)).length;
    const completedVisitsCount = records.filter((r) => r.recordType === 'visit' || r.visitStatus === 'Selesai').length;

    const startDt = new Date(`${startDate}T00:00:00Z`);
    const endDt = new Date(`${endDate}T00:00:00Z`);
    const periodDays = Number.isNaN(startDt.getTime()) || Number.isNaN(endDt.getTime())
      ? 1
      : Math.max(1, Math.round((endDt.getTime() - startDt.getTime()) / 86400000) + 1);

    const mappedAreas = rawAreas.map((a: any) => ({
      id: Number(a.id),
      code: a.code || '',
      name: a.name || '',
      description: a.description || '',
      isActive: Boolean(a.is_active),
    }));
    const mappedSubAreas = rawSubAreas.map((sa: any) => ({
      id: Number(sa.id),
      areaId: Number(sa.area_id),
      areaCode: sa.areas?.code || '',
      areaName: sa.areas?.name || '',
      code: sa.code || '',
      name: sa.name || '',
      description: sa.description || '',
      isActive: Boolean(sa.is_active),
    }));

    const scopeLeaders = scopedUsers.filter((u) => getRoleRank(u.role) >= 2 && u.role !== 'Super Admin');
    const storageStatus = await computeStorageUsageStatus(supabase, settingsMap.get('storage_quota_mb'));

    const leaderSpgReports = (leaderSpgRes.rows || []).filter((r) => {
      if (r.dateKey < startDate || r.dateKey > endDate) return false;
      if (filterReportType && filterReportType !== 'spg_stay') return false;
      return userMatchesFilters(r.userId, r.areaId, null);
    });

    const viewerScope = resolveSalesRepHierarchyScope(viewer, rawUsers, rawAreas, rawSubAreas);
    const { areaSummary, storeSummary } = buildAreaAndStoreSummary({
      scopedUsers: filteredScopedUsers,
      rawAreas,
      rawCustomers: customersRes.data || [],
      rawInvoices: invoicesRes.data || [],
      rawTargets: targetsRes.data || [],
      productMap,
      attendanceVisits: records,
      dailyReports,
      salesRepReports,
      collectionReports,
      absenceReports,
      salesRows,
      periodDays,
      filterAreaId,
      filterSubAreaId,
      transactionTypeFilter: filterTransactionType || 'all',
    });

    return {
      scopeDescription,
      sortBy,
      periodDays,
      storageStatus,
      summary: {
        checkedInToday: checkedInTodayCount,
        totalFieldUsers: filteredScopedUsers.length,
        completedVisits: completedVisitsCount,
        totalSalesQty,
        totalSalesAmount,
        totalDailyReports: dailyReports.length,
        totalSalesRepReports: salesRepReports.length,
        totalPoAmount,
        totalWeightGrams,
        totalWeightKg: gramsToKg(totalWeightGrams),
        totalWeightTons: gramsToTons(totalWeightGrams),
        sellIn: {
          qty: sellInQty,
          amount: sellInAmount,
          weightGrams: sellInGrams,
          weightKg: gramsToKg(sellInGrams),
          weightTons: gramsToTons(sellInGrams),
        },
        sellOut: {
          qty: sellOutQty,
          amount: sellOutAmount,
          weightGrams: sellOutGrams,
          weightKg: gramsToKg(sellOutGrams),
          weightTons: gramsToTons(sellOutGrams),
        },
        totalAbsenceReports: absenceReports.length,
        totalCollectionCount: collectionReports.length,
        totalCollectedAmount,
        totalCollectionRemaining,
        globalTarget: {
          period: globalTargetPeriod,
          startDate,
          endDate,
          targetAmount: globalTargetAmount,
          targetQty: globalTargetQty,
          targetTons: globalTargetTons,
          teamActualAmount: totalSalesAmount,
          teamActualQty: totalSalesQty,
          teamActualGrams: totalWeightGrams,
          teamActualKg: gramsToKg(totalWeightGrams),
          teamActualTons: gramsToTons(totalWeightGrams),
          myActualAmount: totalSalesAmount,
          myActualQty: totalSalesQty,
          pct: globalPct,
          isAchieved: globalTargetAmount > 0 ? totalSalesAmount >= globalTargetAmount : false,
        },
      },
      livePins,
      employeeSummary,
      records,
      dailyReports,
      salesRepReports,
      collectionReports,
      absenceReports,
      leaderSpgReports,
      salesRows,
      scopeAreas: viewerRank >= 5 ? mappedAreas : mappedAreas.filter((a) => viewerScope.isAreaAllowed(a.id)),
      scopeSubAreas:
        viewerRank >= 5
          ? mappedSubAreas
          : mappedSubAreas.filter((sa) => viewerScope.isSubAreaAllowed(sa.id, sa.areaId)),
      scopeUsers: scopedUsers,
      scopeLeaders,
      areaSummary,
      storeSummary,
    } as T;
  }

  if (pathname === '/api/admin/monitoring/purge' && (method === 'POST' || method === 'DELETE')) {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const { startDate, endDate, userId, mode } = bodyObj || {};
    if (!startDate || !endDate) throw new ApiError('Rentang tanggal wajib ditentukan.', 400);
    const purgeMode: 'photos_only' | 'all' = mode === 'photos_only' ? 'photos_only' : 'all';
    const uid = userId ? Number(userId) : null;
    if (userId && (!Number.isInteger(uid) || (uid ?? 0) <= 0)) {
      throw new ApiError('Filter karyawan tidak valid.', 400);
    }

    let attSelect = supabase
      .from('attendance_visits')
      .select('id, photo_filename, photo_url')
      .gte('date_key', startDate)
      .lte('date_key', endDate);
    let dailySelect = supabase
      .from('daily_reports')
      .select('id, daily_report_photos(id, photo_filename)')
      .gte('date_key', startDate)
      .lte('date_key', endDate);
    let srSelect = supabase
      .from('sales_rep_reports')
      .select('id, photos_json')
      .gte('date_key', startDate)
      .lte('date_key', endDate);
    let colSelect = supabase
      .from('collection_reports')
      .select('id, photo_filename')
      .gte('date_key', startDate)
      .lte('date_key', endDate);
    let absSelect = supabase
      .from('absence_reports')
      .select('id, photo_filename')
      .gte('date_key', startDate)
      .lte('date_key', endDate);

    if (uid) {
      attSelect = attSelect.eq('user_id', uid);
      dailySelect = dailySelect.eq('user_id', uid);
      srSelect = srSelect.eq('user_id', uid);
      colSelect = colSelect.eq('user_id', uid);
      absSelect = absSelect.eq('user_id', uid);
    }

    let [aRes, dRes, srRes, cRes, abRes] = await Promise.all([
      attSelect,
      dailySelect,
      srSelect,
      colSelect,
      absSelect,
    ]);

    if (aRes.error && /photo_url/i.test(aRes.error.message || '')) {
      let legacyAtt = supabase
        .from('attendance_visits')
        .select('id, photo_filename')
        .gte('date_key', startDate)
        .lte('date_key', endDate);
      if (uid) legacyAtt = legacyAtt.eq('user_id', uid);
      aRes = await legacyAtt as any;
    }

    const attRows = aRes.data || [];
    const dailyRows = dRes.data || [];
    const srRows = srRes.data || [];
    const colRows = cRes.data || [];
    const absRows = abRes.data || [];

    const attIds = attRows.map((r: any) => Number(r.id)).filter((n: number) => n > 0);
    const dailyIds = dailyRows.map((r: any) => Number(r.id)).filter((n: number) => n > 0);
    const srIds = srRows.map((r: any) => Number(r.id)).filter((n: number) => n > 0);
    const colIds = colRows.map((r: any) => Number(r.id)).filter((n: number) => n > 0);
    const absIds = absRows.map((r: any) => Number(r.id)).filter((n: number) => n > 0);

    // Collect matching admin report_attachments
    const attachmentQueries: PromiseLike<any>[] = [];
    if (attIds.length > 0) attachmentQueries.push(supabase.from('report_attachments').select('id, photo_filename').eq('target_type', 'attendance').in('target_id', attIds));
    if (dailyIds.length > 0) attachmentQueries.push(supabase.from('report_attachments').select('id, photo_filename').eq('target_type', 'daily_report').in('target_id', dailyIds));
    if (srIds.length > 0) attachmentQueries.push(supabase.from('report_attachments').select('id, photo_filename').eq('target_type', 'sales_rep').in('target_id', srIds));
    if (colIds.length > 0) attachmentQueries.push(supabase.from('report_attachments').select('id, photo_filename').eq('target_type', 'collection').in('target_id', colIds));
    if (absIds.length > 0) attachmentQueries.push(supabase.from('report_attachments').select('id, photo_filename').eq('target_type', 'absence').in('target_id', absIds));
    const attmtResults = await Promise.all(attachmentQueries);
    const matchedAttachments = attmtResults.flatMap((res: any) => res?.data || []);
    const matchedAttachmentIds = matchedAttachments.map((a: any) => Number(a.id)).filter((n: number) => n > 0);

    const rawPhotoPaths: unknown[] = [];
    let photoEntryCount = 0;

    for (const row of attRows) {
      if (row.photo_filename || row.photo_url) photoEntryCount += 1;
      if (row.photo_filename) rawPhotoPaths.push(row.photo_filename);
      if (row.photo_url) rawPhotoPaths.push(row.photo_url);
    }
    for (const row of dailyRows) {
      const photos = Array.isArray(row.daily_report_photos) ? row.daily_report_photos : [];
      photoEntryCount += photos.length;
      for (const p of photos) {
        if (p?.photo_filename) rawPhotoPaths.push(p.photo_filename);
      }
    }
    for (const row of srRows) {
      const paths = collectPhotosJsonPaths(row.photos_json);
      photoEntryCount += paths.length;
      rawPhotoPaths.push(...paths);
    }
    for (const row of colRows) {
      if (row.photo_filename) {
        photoEntryCount += 1;
        rawPhotoPaths.push(row.photo_filename);
      }
    }
    for (const row of absRows) {
      if (row.photo_filename) {
        photoEntryCount += 1;
        rawPhotoPaths.push(row.photo_filename);
      }
    }
    for (const att of matchedAttachments) {
      if (att.photo_filename) {
        photoEntryCount += 1;
        rawPhotoPaths.push(att.photo_filename);
      }
    }

    const removedStorageCount = await removeStoragePhotoPaths(supabase, rawPhotoPaths);
    const deletedPhotos = Math.max(removedStorageCount, photoEntryCount);

    if (matchedAttachmentIds.length > 0) {
      await supabase.from('report_attachments').delete().in('id', matchedAttachmentIds);
    }

    if (purgeMode === 'photos_only') {
      const ops: PromiseLike<any>[] = [];
      if (attIds.length > 0) {
        ops.push(
          (async () => {
            const r = await supabase
              .from('attendance_visits')
              .update({ photo_filename: '', photo_url: '' })
              .in('id', attIds);
            if (r.error && /photo_url/i.test(r.error.message || '')) {
              await supabase.from('attendance_visits').update({ photo_filename: '' }).in('id', attIds);
            }
          })()
        );
      }
      if (dailyIds.length > 0) {
        ops.push(supabase.from('daily_report_photos').delete().in('report_id', dailyIds));
      }
      if (srIds.length > 0) {
        ops.push(supabase.from('sales_rep_reports').update({ photos_json: '[]' }).in('id', srIds));
      }
      if (colIds.length > 0) {
        ops.push(supabase.from('collection_reports').update({ photo_filename: '' }).in('id', colIds));
      }
      if (absIds.length > 0) {
        ops.push(supabase.from('absence_reports').update({ photo_filename: '' }).in('id', absIds));
      }
      await Promise.all(ops);
      dispatchMonitoringUpdated('monitoring_photos');
      return {
        mode: 'photos_only',
        deletedRecords: 0,
        affectedRecords: attIds.length + dailyIds.length + srIds.length + colIds.length + absIds.length,
        deletedPhotos,
      } as T;
    }

    // mode === 'all': delete all filtered records
    const deleteOps: PromiseLike<any>[] = [];
    if (attIds.length > 0) deleteOps.push(supabase.from('attendance_visits').delete().in('id', attIds));
    if (dailyIds.length > 0) deleteOps.push(supabase.from('daily_reports').delete().in('id', dailyIds));
    if (srIds.length > 0) deleteOps.push(supabase.from('sales_rep_reports').delete().in('id', srIds));
    if (colIds.length > 0) deleteOps.push(supabase.from('collection_reports').delete().in('id', colIds));
    if (absIds.length > 0) deleteOps.push(supabase.from('absence_reports').delete().in('id', absIds));
    await Promise.all(deleteOps);

    const deletedRecords =
      attIds.length + dailyIds.length + srIds.length + colIds.length + absIds.length;
    dispatchMonitoringUpdated('monitoring_purge');
    return { mode: 'all', deletedRecords, deletedPhotos } as T;
  }

  if (
    (pathname === '/api/admin/monitoring/item-photo' || pathname === '/api/admin/monitoring/item') &&
    method === 'DELETE'
  ) {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') {
      throw new ApiError('Akses ditolak. Hanya Super Admin yang dapat melakukan penghapusan ini.', 403);
    }
    const targetType = String(bodyObj?.targetType || '').trim();
    const targetId = Number(bodyObj?.targetId);
    const allowedTypes = ['attendance', 'daily_report', 'sales_rep', 'collection', 'absence'] as const;
    if (!allowedTypes.includes(targetType as any) || !Number.isInteger(targetId) || targetId <= 0) {
      throw new ApiError('Parameter target penghapusan tidak valid.', 400);
    }
    const isPhotoOnly = pathname === '/api/admin/monitoring/item-photo';

    const { data: attmts } = await supabase
      .from('report_attachments')
      .select('id, photo_filename')
      .eq('target_type', targetType)
      .eq('target_id', targetId);
    const rawPaths: unknown[] = (attmts || []).map((a: any) => a.photo_filename).filter(Boolean);
    let photoCount = rawPaths.length;

    if (targetType === 'attendance') {
      let rowRes = await supabase
        .from('attendance_visits')
        .select('id, photo_filename, photo_url')
        .eq('id', targetId)
        .maybeSingle();
      if (rowRes.error && /photo_url/i.test(rowRes.error.message || '')) {
        rowRes = (await supabase
          .from('attendance_visits')
          .select('id, photo_filename')
          .eq('id', targetId)
          .maybeSingle()) as any;
      }
      if (!rowRes.data) throw new ApiError('Data absensi/kunjungan tidak ditemukan.', 404);
      if (rowRes.data.photo_filename || (rowRes.data as any).photo_url) photoCount += 1;
      if (rowRes.data.photo_filename) rawPaths.push(rowRes.data.photo_filename);
      if ((rowRes.data as any).photo_url) rawPaths.push((rowRes.data as any).photo_url);

      await removeStoragePhotoPaths(supabase, rawPaths);
      await supabase.from('report_attachments').delete().eq('target_type', 'attendance').eq('target_id', targetId);

      if (isPhotoOnly) {
        const upd = await supabase
          .from('attendance_visits')
          .update({ photo_filename: '', photo_url: '' })
          .eq('id', targetId);
        if (upd.error && /photo_url/i.test(upd.error.message || '')) {
          const fallbackUpd = await supabase
            .from('attendance_visits')
            .update({ photo_filename: '' })
            .eq('id', targetId);
          if (fallbackUpd.error) throw new ApiError(fallbackUpd.error.message, 400);
        } else if (upd.error) {
          throw new ApiError(upd.error.message, 400);
        }
      } else {
        const del = await supabase.from('attendance_visits').delete().eq('id', targetId);
        if (del.error) throw new ApiError(del.error.message, 400);
      }
    } else if (targetType === 'daily_report') {
      const { data: dr } = await supabase
        .from('daily_reports')
        .select('id, daily_report_photos(id, photo_filename)')
        .eq('id', targetId)
        .maybeSingle();
      if (!dr) throw new ApiError('Laporan harian tidak ditemukan.', 404);
      const photos = Array.isArray((dr as any).daily_report_photos) ? (dr as any).daily_report_photos : [];
      photoCount += photos.length;
      for (const p of photos) {
        if (p?.photo_filename) rawPaths.push(p.photo_filename);
      }
      await removeStoragePhotoPaths(supabase, rawPaths);
      await supabase.from('report_attachments').delete().eq('target_type', 'daily_report').eq('target_id', targetId);

      if (isPhotoOnly) {
        const delPh = await supabase.from('daily_report_photos').delete().eq('report_id', targetId);
        if (delPh.error) throw new ApiError(delPh.error.message, 400);
      } else {
        const del = await supabase.from('daily_reports').delete().eq('id', targetId);
        if (del.error) throw new ApiError(del.error.message, 400);
        await removeSpgSmdChecklistMeta(targetId);
      }
    } else if (targetType === 'sales_rep') {
      const { data: sr } = await supabase
        .from('sales_rep_reports')
        .select('id, photos_json')
        .eq('id', targetId)
        .maybeSingle();
      if (!sr) throw new ApiError('Laporan Sales Rep tidak ditemukan.', 404);
      const paths = collectPhotosJsonPaths(sr.photos_json);
      photoCount += paths.length;
      rawPaths.push(...paths);
      await removeStoragePhotoPaths(supabase, rawPaths);
      await supabase.from('report_attachments').delete().eq('target_type', 'sales_rep').eq('target_id', targetId);

      if (isPhotoOnly) {
        const upd = await supabase
          .from('sales_rep_reports')
          .update({ photos_json: '[]' })
          .eq('id', targetId);
        if (upd.error) throw new ApiError(upd.error.message, 400);
      } else {
        const del = await supabase.from('sales_rep_reports').delete().eq('id', targetId);
        if (del.error) throw new ApiError(del.error.message, 400);
      }
    } else if (targetType === 'collection') {
      const { data: cr } = await supabase
        .from('collection_reports')
        .select('id, photo_filename')
        .eq('id', targetId)
        .maybeSingle();
      if (!cr) throw new ApiError('Laporan kolektor tidak ditemukan.', 404);
      if (cr.photo_filename) {
        photoCount += 1;
        rawPaths.push(cr.photo_filename);
      }
      await removeStoragePhotoPaths(supabase, rawPaths);
      await supabase.from('report_attachments').delete().eq('target_type', 'collection').eq('target_id', targetId);

      if (isPhotoOnly) {
        const upd = await supabase
          .from('collection_reports')
          .update({ photo_filename: '' })
          .eq('id', targetId);
        if (upd.error) throw new ApiError(upd.error.message, 400);
      } else {
        const del = await supabase.from('collection_reports').delete().eq('id', targetId);
        if (del.error) throw new ApiError(del.error.message, 400);
      }
    } else if (targetType === 'absence') {
      const { data: ab } = await supabase
        .from('absence_reports')
        .select('id, photo_filename')
        .eq('id', targetId)
        .maybeSingle();
      if (!ab) throw new ApiError('Laporan ketidakhadiran tidak ditemukan.', 404);
      if (ab.photo_filename) {
        photoCount += 1;
        rawPaths.push(ab.photo_filename);
      }
      await removeStoragePhotoPaths(supabase, rawPaths);
      await supabase.from('report_attachments').delete().eq('target_type', 'absence').eq('target_id', targetId);

      if (isPhotoOnly) {
        const upd = await supabase
          .from('absence_reports')
          .update({ photo_filename: '' })
          .eq('id', targetId);
        if (upd.error) throw new ApiError(upd.error.message, 400);
      } else {
        const del = await supabase.from('absence_reports').delete().eq('id', targetId);
        if (del.error) throw new ApiError(del.error.message, 400);
      }
    }

    dispatchMonitoringUpdated(isPhotoOnly ? 'monitoring_item_photo' : 'monitoring_item_delete');
    return { ok: true, deletedPhotos: photoCount } as T;
  }

  if (pathname === '/api/admin/settings-targets' && method === 'GET') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    if (getRoleRank(viewer.role) < 3) {
      throw new ApiError('Akses ditolak. Hanya ASM, RSM, NSM, atau Super Admin yang dapat membuka pengaturan target tim.', 403);
    }

    const todayKey = getJakartaDateKey();
    const targetWindow = getEarliestTargetWindow(todayKey);

    const [settingsRes, targetsRes, usersRes, areasRes, productsRes, salesRes] = await Promise.all([
      supabase.from('app_settings').select('*'),
      supabase.from('employee_targets').select('*').order('id', { ascending: false }),
      supabase.from('users').select('id, full_name, phone, role, employee_category, leader_id, area_id, area_ids_json, is_active, areas(name)'),
      supabase.from('areas').select('id, name, is_active'),
      supabase.from('products').select('id, sku, name, category, unit, gramasi_grams, is_active'),
      supabase
        .from('sales_reports')
        .select('user_id, product_id, product_category, quantity, total_amount, date_key, transaction_type')
        .gte('date_key', targetWindow.startDate)
        .lte('date_key', targetWindow.endDate),
    ]);

    const settingsMap = new Map((settingsRes.data || []).map((s: any) => [s.key, s.value]));
    const closingStatus = buildClosingStatus(todayKey, settingsMap.get('closing_reminder_days'));
    const roleOverridesLt = parseUserRoleOverrides(
      settingsMap.get(USER_ROLE_OVERRIDES_SETTINGS_KEY)
    );

    const areaMap = new Map<number, any>((areasRes.data || []).map((a: any) => [Number(a.id), a]));
    const productMap = new Map<number, any>((productsRes.data || []).map((p: any) => [Number(p.id), p]));
    const { allUsers, manageableSubordinates, manageableUserIdSet, leaderAreaMissing } =
      resolveScopedUsersForTargets(
        viewer,
        applyRoleOverridesToRawUsers(usersRes.data || [], roleOverridesLt),
        areaMap
      );
    const userById = new Map<number, ScopedTargetUser>(allUsers.map((u) => [u.id, u]));

    const salesRows = salesRes.data || [];
    const scopedTargets = (targetsRes.data || [])
      .filter((t: any) => manageableUserIdSet.has(Number(t.user_id)))
      .map((t: any) => {
        const progress = computeSpecificTargetProgress(t, salesRows, productMap, todayKey, 'all');
        const owner = userById.get(Number(t.user_id));
        return {
          ...progress,
          userId: Number(t.user_id),
          userName: owner?.fullName || `User #${t.user_id}`,
          userRole: owner?.role || 'Karyawan',
          employeeCategory: owner?.employeeCategory || 'Sales Representatif',
          areaName: owner?.areaName || '-',
        };
      });

    const manageableEmployees = manageableSubordinates
      .filter((u) => u.isActive)
      .sort((a, b) => getRoleRank(b.role) - getRoleRank(a.role) || a.fullName.localeCompare(b.fullName))
      .map((u) => ({
        id: u.id,
        fullName: u.fullName,
        role: u.role,
        employeeCategory: u.employeeCategory,
        areaId: u.areaId,
        areaName: u.areaName,
        isActive: u.isActive,
      }));

    const catSet = new Set<string>();
    for (const p of productsRes.data || []) {
      if (p.is_active !== false && p.category && String(p.category).trim()) {
        catSet.add(String(p.category).trim());
      }
    }
    const categories = Array.from(catSet).sort((a, b) => a.localeCompare(b));

    const storageStatus = await computeStorageUsageStatus(supabase, settingsMap.get('storage_quota_mb'));

    return {
      settings: {
        allowPriceAdjustment: settingsMap.get('allow_price_adjustment') === 'true',
        globalTargetPeriod: normalizeTargetPeriod(settingsMap.get('global_target_period')),
        globalTargetAmount: Math.max(0, Number(settingsMap.get('global_target_amount') || 0) || 0),
        globalTargetQty: Math.max(0, Number(settingsMap.get('global_target_qty') || 0) || 0),
        globalTargetTons: Math.max(0, Number(settingsMap.get('global_target_tons') || 0) || 0),
        closingReminderDays: closingStatus.closingReminderDays,
        storageQuotaMb: storageStatus.quotaMb,
      },
      storageStatus,
      closingStatus,
      employeeTargets: scopedTargets,
      manageableEmployees,
      categories: categories.length > 0 ? categories : ['Umum'],
      leaderAreaMissing,
    } as T;
  }

  // 11. INVOICES (GET, POST, PUT, DELETE)
  if (pathname === '/api/invoices' && method === 'GET') {
    const { data, error } = await supabase.from('invoices').select('*, customers(name)').order('created_at', { ascending: false });
    if (error) throw new ApiError(error.message, 400);
    return {
      invoices: (data || []).map((inv: any) => ({
        id: inv.id,
        customerId: inv.customer_id,
        customerName: inv.customers?.name || '',
        invoiceNumber: inv.invoice_number,
        totalAmount: inv.total_amount,
        paidAmount: inv.paid_amount,
        remainingAmount: inv.remaining_amount,
        dueDate: inv.due_date,
        status: inv.status,
        notes: inv.notes,
        createdAt: inv.created_at,
      })),
    } as T;
  }

  if (pathname === '/api/invoices' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const { customerId, invoiceNumber, totalAmount, dueDate, notes } = bodyObj || {};
    const total = Number(totalAmount || 0);
    const { data, error } = await supabase.from('invoices').insert({
      customer_id: Number(customerId),
      invoice_number: String(invoiceNumber).trim(),
      total_amount: total,
      paid_amount: 0,
      remaining_amount: total,
      due_date: dueDate || '',
      status: 'Belum Lunas',
      notes: notes || '',
    }).select().single();
    if (error) throw new ApiError(error.message, 400);
    return { invoice: data } as T;
  }

  if (pathname.startsWith('/api/invoices/') && method === 'PUT') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const invId = Number(pathname.split('/').pop());
    const { totalAmount, paidAmount, dueDate, status, notes } = bodyObj || {};
    const updatePayload: any = { updated_at: new Date().toISOString() };
    if (totalAmount !== undefined) updatePayload.total_amount = Number(totalAmount);
    if (paidAmount !== undefined) updatePayload.paid_amount = Number(paidAmount);
    if (totalAmount !== undefined || paidAmount !== undefined) {
      const { data: cur } = await supabase.from('invoices').select('total_amount, paid_amount').eq('id', invId).single();
      const tot = totalAmount !== undefined ? Number(totalAmount) : (cur?.total_amount || 0);
      const paid = paidAmount !== undefined ? Number(paidAmount) : (cur?.paid_amount || 0);
      const rem = Math.max(0, tot - paid);
      updatePayload.remaining_amount = rem;
      updatePayload.status = rem === 0 ? 'Lunas' : (paid > 0 ? 'Sebagian' : 'Belum Lunas');
    }
    if (dueDate !== undefined) updatePayload.due_date = dueDate;
    if (status !== undefined) updatePayload.status = status;
    if (notes !== undefined) updatePayload.notes = notes;

    const { data, error } = await supabase.from('invoices').update(updatePayload).eq('id', invId).select().single();
    if (error) throw new ApiError(error.message, 400);
    return { invoice: data } as T;
  }

  if (pathname.startsWith('/api/invoices/') && method === 'DELETE') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const invId = Number(pathname.split('/').pop());
    const { error } = await supabase.from('invoices').delete().eq('id', invId);
    if (error) throw new ApiError(error.message, 400);
    return { ok: true } as T;
  }

  // 12. CUSTOMERS (POST, PUT, BULK IMPORT)
  if (pathname === '/api/customers' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const {
      code,
      name,
      phone,
      address,
      areaId,
      subAreaId,
      outletType,
      terminDays,
      creditLimit,
      isActive,
    } = bodyObj || {};

    const cleanName = String(name || '').trim();
    if (!cleanName) {
      throw new ApiError('Nama customer / toko wajib diisi.', 400);
    }
    const rawPhone = String(phone || '').trim();
    if (rawPhone) {
      const digits = rawPhone.replace(/\D/g, '');
      if (/[^0-9+\-\s().]/.test(rawPhone) || digits.length < 8 || digits.length > 15) {
        throw new ApiError('Format nomor HP tidak valid (8–15 digit angka).', 400);
      }
    }

    let resolvedAreaId = areaId ? Number(areaId) : null;
    const resolvedSubAreaId = subAreaId ? Number(subAreaId) : null;
    const userRank = getRoleRank(user.role);
    if (userRank >= 2 && userRank <= 5) {
      const [usersRes, areasRes, subAreasRes, roleOverrides] = await Promise.all([
        fetchAllSafeUsers(supabase),
        supabase.from('areas').select('*'),
        supabase.from('sub_areas').select('*, areas(code, name)'),
        loadUserRoleOverrides(supabase),
      ]);
      const rawUsers = applyRoleOverridesToRawUsers(usersRes.data || [], roleOverrides);
      const scope = resolveSalesRepHierarchyScope(
        user,
        rawUsers,
        areasRes.data || [],
        subAreasRes.data || []
      );
      if (!scope.hasScopeAccess) {
        throw new ApiError('Anda tidak memiliki penugasan Area untuk menambahkan customer.', 403);
      }
      if (!resolvedAreaId && !scope.isNationalNsmWithoutAreaLimit && scope.scopedAreas.length > 0) {
        if (scope.scopedAreas.length === 1) {
          resolvedAreaId = Number(scope.scopedAreas[0].id);
        } else {
          throw new ApiError('Area / wilayah customer wajib dipilih sesuai cakupan Anda.', 400);
        }
      }
      if (resolvedAreaId && !scope.isAreaAllowed(resolvedAreaId)) {
        throw new ApiError('Area yang dipilih berada di luar cakupan hirarki Anda.', 403);
      }
      if (resolvedSubAreaId && !scope.isSubAreaAllowed(resolvedSubAreaId, resolvedAreaId)) {
        throw new ApiError('Sub Area yang dipilih berada di luar cakupan hirarki Anda.', 403);
      }
    }

    const cleanCode = String(code || '').trim().toUpperCase();
    const { data: allCustForDupCheck } = await supabase
      .from('customers')
      .select('id, code, name, phone, area_id, sub_area_id, is_active');
    const existingCustomersList = allCustForDupCheck || [];
    if (cleanCode) {
      const existingByCode = existingCustomersList.find(
        (c: any) => String(c.code || '').trim().toUpperCase() === cleanCode
      );
      if (existingByCode) {
        throw new ApiError(
          `Kode customer "${cleanCode}" sudah digunakan oleh "${existingByCode.name}".`,
          409
        );
      }
    }
    const targetNameAreaSubKey = buildCustomerNameAreaSubKey(
      cleanName,
      resolvedAreaId,
      resolvedSubAreaId
    );
    const dupByNameAreaSub = existingCustomersList.find(
      (c: any) =>
        buildCustomerNameAreaSubKey(c.name, c.area_id, c.sub_area_id) === targetNameAreaSubKey
    );
    if (dupByNameAreaSub) {
      const statusSuffix = dupByNameAreaSub.is_active === false ? ' (Nonaktif)' : '';
      throw new ApiError(
        `Customer "${dupByNameAreaSub.name}" pada area & sub-area yang sama sudah terdaftar dengan kode ${dupByNameAreaSub.code}${statusSuffix}.`,
        409
      );
    }
    const targetPhoneKey = normalizeCustomerPhoneComparable(rawPhone);
    if (targetPhoneKey) {
      const dupByPhone = existingCustomersList.find(
        (c: any) => normalizeCustomerPhoneComparable(c.phone) === targetPhoneKey
      );
      if (dupByPhone) {
        const statusSuffix = dupByPhone.is_active === false ? ' (Nonaktif)' : '';
        throw new ApiError(
          `Nomor HP "${rawPhone}" sudah terdaftar pada customer "${dupByPhone.name}" dengan kode ${dupByPhone.code}${statusSuffix}.`,
          409
        );
      }
    }

    const generatedCode =
      cleanCode || `CUST-${Date.now().toString(36).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`;

    const { data, error } = await supabase
      .from('customers')
      .insert({
        code: generatedCode,
        name: cleanName,
        phone: rawPhone,
        address: String(address || '').trim(),
        area_id: resolvedAreaId,
        sub_area_id: resolvedSubAreaId,
        is_active: isActive !== undefined ? Boolean(isActive) : true,
      })
      .select('*, areas(name), sub_areas(name)')
      .single();
    if (error) throw new ApiError(error.message, 400);

    const extraMetaPayload: CustomerExtraMeta = {
      outletType: outletType !== undefined ? String(outletType || '').trim() : '',
      terminDays:
        terminDays !== undefined && terminDays !== null && terminDays !== ''
          ? Math.max(0, Math.round(Number(terminDays)))
          : null,
      creditLimit:
        creditLimit !== undefined && creditLimit !== null && creditLimit !== ''
          ? Math.max(0, Math.round(Number(creditLimit)))
          : null,
    };
    await saveCustomerExtraMetaEntries(supabase, {
      [String(data.id)]: extraMetaPayload,
    });
    dispatchMonitoringUpdated('customers');

    return {
      customer: mapCustomerRow(data, { [String(data.id)]: extraMetaPayload }),
    } as T;
  }

  if (pathname === '/api/customers/bulk-import' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const incomingRows = Array.isArray(bodyObj?.rows) ? bodyObj.rows : [];
    if (incomingRows.length === 0) {
      throw new ApiError('Tidak ada baris customer yang dikirim untuk diimpor.', 400);
    }

    const [custRes, usersRes, areasRes, subAreasRes, roleOverrides] = await Promise.all([
      supabase.from('customers').select('*'),
      fetchAllSafeUsers(supabase),
      supabase.from('areas').select('*'),
      supabase.from('sub_areas').select('*, areas(code, name)'),
      loadUserRoleOverrides(supabase),
    ]);
    if (custRes.error) throw new ApiError(custRes.error.message, 400);

    const rawUsers = applyRoleOverridesToRawUsers(usersRes.data || [], roleOverrides);
    const scope = resolveSalesRepHierarchyScope(
      user,
      rawUsers,
      areasRes.data || [],
      subAreasRes.data || []
    );
    const userRank = getRoleRank(user.role);
    const isRestrictedMgmt = userRank >= 2 && userRank <= 5;
    if (isRestrictedMgmt && !scope.hasScopeAccess) {
      throw new ApiError('Anda belum memiliki penugasan Area untuk mengimpor Master Customer.', 403);
    }

    const existingList = custRes.data || [];
    const existingById = new Map<number, any>(existingList.map((c: any) => [Number(c.id), c]));
    const existingCodeSet = new Set<string>(
      existingList.map((c: any) => String(c.code || '').trim().toUpperCase()).filter(Boolean)
    );
    const existingByNameAreaSub = new Map<string, any>();
    const existingByPhone = new Map<string, any>();
    for (const c of existingList) {
      const nasKey = buildCustomerNameAreaSubKey(c.name, c.area_id, c.sub_area_id);
      if (nasKey && (!existingByNameAreaSub.has(nasKey) || c.is_active !== false)) {
        existingByNameAreaSub.set(nasKey, c);
      }
      const pKey = normalizeCustomerPhoneComparable(c.phone);
      if (pKey && (!existingByPhone.has(pKey) || c.is_active !== false)) {
        existingByPhone.set(pKey, c);
      }
    }

    let createdCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;
    const failedRows: Array<{ rowNumber: number; name: string; reason: string }> = [];
    const extraMetaUpdates: Record<string, CustomerExtraMeta> = {};

    for (let idx = 0; idx < incomingRows.length; idx++) {
      const r = incomingRows[idx] || {};
      const rowNum = Number(r.rowNumber || idx + 1);
      const mode = r.mode === 'update' ? 'update' : r.mode === 'skip' ? 'skip' : 'create';
      if (mode === 'skip') {
        skippedCount += 1;
        continue;
      }

      const cleanName = String(r.name || '').trim();
      if (!cleanName) {
        failedRows.push({ rowNumber: rowNum, name: cleanName || '(Kosong)', reason: 'Nama customer wajib diisi.' });
        continue;
      }

      const rawPhone = String(r.phone || '').trim();
      if (rawPhone) {
        const digits = rawPhone.replace(/\D/g, '');
        if (/[^0-9+\-\s().]/.test(rawPhone) || digits.length < 8 || digits.length > 15) {
          failedRows.push({ rowNumber: rowNum, name: cleanName, reason: 'Format nomor HP tidak valid.' });
          continue;
        }
      }

      let areaIdVal = r.areaId ? Number(r.areaId) : null;
      const subAreaIdVal = r.subAreaId ? Number(r.subAreaId) : null;

      if (isRestrictedMgmt) {
        if (!areaIdVal && !scope.isNationalNsmWithoutAreaLimit && scope.scopedAreas.length === 1) {
          areaIdVal = Number(scope.scopedAreas[0].id);
        }
        if (!areaIdVal && !scope.isNationalNsmWithoutAreaLimit && scope.scopedAreas.length > 0) {
          failedRows.push({ rowNumber: rowNum, name: cleanName, reason: 'Area customer wajib diisi sesuai cakupan Anda.' });
          continue;
        }
        if (areaIdVal && !scope.isAreaAllowed(areaIdVal)) {
          failedRows.push({ rowNumber: rowNum, name: cleanName, reason: 'Area berada di luar cakupan hirarki Anda.' });
          continue;
        }
        if (subAreaIdVal && !scope.isSubAreaAllowed(subAreaIdVal, areaIdVal)) {
          failedRows.push({ rowNumber: rowNum, name: cleanName, reason: 'Sub Area berada di luar cakupan hirarki Anda.' });
          continue;
        }
      }

      const extraMeta: CustomerExtraMeta = {
        outletType: r.outletType !== undefined ? String(r.outletType || '').trim() : '',
        terminDays:
          r.terminDays !== undefined && r.terminDays !== null && r.terminDays !== ''
            ? Math.max(0, Math.round(Number(r.terminDays)))
            : null,
        creditLimit:
          r.creditLimit !== undefined && r.creditLimit !== null && r.creditLimit !== ''
            ? Math.max(0, Math.round(Number(r.creditLimit)))
            : null,
      };

      const rowNameAreaSubKey = buildCustomerNameAreaSubKey(cleanName, areaIdVal, subAreaIdVal);
      const rowPhoneKey = normalizeCustomerPhoneComparable(rawPhone);

      if (mode === 'update' && r.existingCustomerId) {
        const targetId = Number(r.existingCustomerId);
        const existingRow = existingById.get(targetId);
        if (!existingRow) {
          failedRows.push({ rowNumber: rowNum, name: cleanName, reason: 'Customer target update tidak ditemukan.' });
          continue;
        }
        if (isRestrictedMgmt && !scope.isCustomerInScope(existingRow)) {
          failedRows.push({ rowNumber: rowNum, name: cleanName, reason: 'Customer target berada di luar cakupan hirarki Anda.' });
          continue;
        }
        const dupNasOther = existingByNameAreaSub.get(rowNameAreaSubKey);
        if (dupNasOther && Number(dupNasOther.id) !== targetId) {
          failedRows.push({
            rowNumber: rowNum,
            name: cleanName,
            reason: `Duplikat nama pada area & sub-area yang sama dengan kode ${dupNasOther.code} ("${dupNasOther.name}").`,
          });
          continue;
        }
        if (rowPhoneKey) {
          const dupPhoneOther = existingByPhone.get(rowPhoneKey);
          if (dupPhoneOther && Number(dupPhoneOther.id) !== targetId) {
            failedRows.push({
              rowNumber: rowNum,
              name: cleanName,
              reason: `Duplikat nomor HP "${rawPhone}" dengan customer kode ${dupPhoneOther.code} ("${dupPhoneOther.name}").`,
            });
            continue;
          }
        }
        const updatePayload: any = {
          name: cleanName,
          phone: rawPhone,
          address: String(r.address || '').trim(),
          area_id: areaIdVal,
          sub_area_id: subAreaIdVal,
          is_active: r.isActive !== undefined ? Boolean(r.isActive) : true,
        };
        const cleanCode = String(r.code || '').trim().toUpperCase();
        if (cleanCode && cleanCode !== String(existingRow.code || '').trim().toUpperCase()) {
          if (existingCodeSet.has(cleanCode)) {
            failedRows.push({ rowNumber: rowNum, name: cleanName, reason: `Kode "${cleanCode}" sudah dipakai customer lain.` });
            continue;
          }
          updatePayload.code = cleanCode;
          existingCodeSet.add(cleanCode);
        }
        const { error: updErr } = await supabase
          .from('customers')
          .update(updatePayload)
          .eq('id', targetId);
        if (updErr) {
          failedRows.push({ rowNumber: rowNum, name: cleanName, reason: updErr.message || 'Gagal update customer.' });
          continue;
        }
        const prevNasKey = buildCustomerNameAreaSubKey(
          existingRow.name,
          existingRow.area_id,
          existingRow.sub_area_id
        );
        if (prevNasKey && Number(existingByNameAreaSub.get(prevNasKey)?.id) === targetId) {
          existingByNameAreaSub.delete(prevNasKey);
        }
        const prevPhoneKey = normalizeCustomerPhoneComparable(existingRow.phone);
        if (prevPhoneKey && Number(existingByPhone.get(prevPhoneKey)?.id) === targetId) {
          existingByPhone.delete(prevPhoneKey);
        }
        const updatedRecord = {
          ...existingRow,
          ...updatePayload,
          id: targetId,
          code: updatePayload.code || existingRow.code,
        };
        existingById.set(targetId, updatedRecord);
        if (rowNameAreaSubKey) existingByNameAreaSub.set(rowNameAreaSubKey, updatedRecord);
        if (rowPhoneKey) existingByPhone.set(rowPhoneKey, updatedRecord);
        extraMetaUpdates[String(targetId)] = extraMeta;
        updatedCount += 1;
      } else {
        let cleanCode = String(r.code || '').trim().toUpperCase();
        if (cleanCode && existingCodeSet.has(cleanCode)) {
          failedRows.push({ rowNumber: rowNum, name: cleanName, reason: `Kode "${cleanCode}" sudah terdaftar.` });
          continue;
        }
        const dupNas = rowNameAreaSubKey ? existingByNameAreaSub.get(rowNameAreaSubKey) : null;
        if (dupNas) {
          const statusSuffix = dupNas.is_active === false ? ' (Nonaktif)' : '';
          failedRows.push({
            rowNumber: rowNum,
            name: cleanName,
            reason: `Duplikat nama pada area & sub-area yang sama dengan kode ${dupNas.code}${statusSuffix}.`,
          });
          continue;
        }
        if (rowPhoneKey) {
          const dupPhone = existingByPhone.get(rowPhoneKey);
          if (dupPhone) {
            const statusSuffix = dupPhone.is_active === false ? ' (Nonaktif)' : '';
            failedRows.push({
              rowNumber: rowNum,
              name: cleanName,
              reason: `Duplikat nomor HP "${rawPhone}" dengan customer kode ${dupPhone.code} ("${dupPhone.name}")${statusSuffix}.`,
            });
            continue;
          }
        }
        if (!cleanCode) {
          let seq = 1;
          do {
            cleanCode = `CUST-${Date.now().toString(36).toUpperCase()}-${(idx + seq).toString().padStart(3, '0')}`;
            seq += 1;
          } while (existingCodeSet.has(cleanCode));
        }

        const { data: inserted, error: insErr } = await supabase
          .from('customers')
          .insert({
            code: cleanCode,
            name: cleanName,
            phone: rawPhone,
            address: String(r.address || '').trim(),
            area_id: areaIdVal,
            sub_area_id: subAreaIdVal,
            is_active: r.isActive !== undefined ? Boolean(r.isActive) : true,
          })
          .select('id, code, name, phone, area_id, sub_area_id, is_active')
          .single();
        if (insErr || !inserted) {
          failedRows.push({ rowNumber: rowNum, name: cleanName, reason: insErr?.message || 'Gagal menyimpan customer baru.' });
          continue;
        }
        existingCodeSet.add(cleanCode);
        existingById.set(Number(inserted.id), inserted);
        if (rowNameAreaSubKey) existingByNameAreaSub.set(rowNameAreaSubKey, inserted);
        if (rowPhoneKey) existingByPhone.set(rowPhoneKey, inserted);
        extraMetaUpdates[String(inserted.id)] = extraMeta;
        createdCount += 1;
      }
    }

    if (Object.keys(extraMetaUpdates).length > 0) {
      await saveCustomerExtraMetaEntries(supabase, extraMetaUpdates);
    }
    if (createdCount > 0 || updatedCount > 0) {
      dispatchMonitoringUpdated('customers');
    }

    return {
      createdCount,
      updatedCount,
      skippedCount,
      failedRows,
    } as T;
  }

  if (pathname.startsWith('/api/customers/') && method === 'PUT') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const custId = Number(pathname.split('/').pop());
    const {
      code,
      name,
      phone,
      address,
      areaId,
      subAreaId,
      outletType,
      terminDays,
      creditLimit,
      isActive,
    } = bodyObj || {};

    const { data: existingCust, error: existErr } = await supabase
      .from('customers')
      .select('*')
      .eq('id', custId)
      .maybeSingle();
    if (existErr || !existingCust) {
      throw new ApiError('Data customer tidak ditemukan.', 404);
    }

    const userRank = getRoleRank(user.role);
    if (userRank >= 2 && userRank <= 5) {
      const [usersRes, areasRes, subAreasRes, roleOverrides] = await Promise.all([
        fetchAllSafeUsers(supabase),
        supabase.from('areas').select('*'),
        supabase.from('sub_areas').select('*, areas(code, name)'),
        loadUserRoleOverrides(supabase),
      ]);
      const rawUsers = applyRoleOverridesToRawUsers(usersRes.data || [], roleOverrides);
      const scope = resolveSalesRepHierarchyScope(
        user,
        rawUsers,
        areasRes.data || [],
        subAreasRes.data || []
      );
      if (!scope.isCustomerInScope(existingCust)) {
        throw new ApiError('Customer ini berada di luar cakupan hirarki Anda.', 403);
      }
      const nextAreaId = areaId !== undefined ? (areaId ? Number(areaId) : null) : existingCust.area_id;
      const nextSubAreaId =
        subAreaId !== undefined ? (subAreaId ? Number(subAreaId) : null) : existingCust.sub_area_id;
      if (nextAreaId && !scope.isAreaAllowed(Number(nextAreaId))) {
        throw new ApiError('Area yang dipilih berada di luar cakupan hirarki Anda.', 403);
      }
      if (nextSubAreaId && !scope.isSubAreaAllowed(Number(nextSubAreaId), nextAreaId ? Number(nextAreaId) : null)) {
        throw new ApiError('Sub Area yang dipilih berada di luar cakupan hirarki Anda.', 403);
      }
    }

    const effectiveNextName = name !== undefined ? String(name).trim() : String(existingCust.name || '').trim();
    if (!effectiveNextName) throw new ApiError('Nama customer / toko wajib diisi.', 400);
    const effectiveNextPhone = phone !== undefined ? String(phone || '').trim() : String(existingCust.phone || '').trim();
    if (phone !== undefined && effectiveNextPhone) {
      const digits = effectiveNextPhone.replace(/\D/g, '');
      if (/[^0-9+\-\s().]/.test(effectiveNextPhone) || digits.length < 8 || digits.length > 15) {
        throw new ApiError('Format nomor HP tidak valid (8–15 digit angka).', 400);
      }
    }
    const effectiveNextAreaId =
      areaId !== undefined ? (areaId ? Number(areaId) : null) : existingCust.area_id;
    const effectiveNextSubAreaId =
      subAreaId !== undefined ? (subAreaId ? Number(subAreaId) : null) : existingCust.sub_area_id;

    const { data: otherCustomers } = await supabase
      .from('customers')
      .select('id, code, name, phone, area_id, sub_area_id, is_active')
      .neq('id', custId);
    const otherList = otherCustomers || [];

    const nextNasKey = buildCustomerNameAreaSubKey(
      effectiveNextName,
      effectiveNextAreaId,
      effectiveNextSubAreaId
    );
    const dupByNameAreaSub = otherList.find(
      (c: any) => buildCustomerNameAreaSubKey(c.name, c.area_id, c.sub_area_id) === nextNasKey
    );
    if (dupByNameAreaSub) {
      const statusSuffix = dupByNameAreaSub.is_active === false ? ' (Nonaktif)' : '';
      throw new ApiError(
        `Customer "${dupByNameAreaSub.name}" pada area & sub-area yang sama sudah terdaftar dengan kode ${dupByNameAreaSub.code}${statusSuffix}.`,
        409
      );
    }
    const nextPhoneKey = normalizeCustomerPhoneComparable(effectiveNextPhone);
    if (nextPhoneKey) {
      const dupByPhone = otherList.find(
        (c: any) => normalizeCustomerPhoneComparable(c.phone) === nextPhoneKey
      );
      if (dupByPhone) {
        const statusSuffix = dupByPhone.is_active === false ? ' (Nonaktif)' : '';
        throw new ApiError(
          `Nomor HP "${effectiveNextPhone}" sudah terdaftar pada customer "${dupByPhone.name}" dengan kode ${dupByPhone.code}${statusSuffix}.`,
          409
        );
      }
    }

    const updatePayload: any = {};
    if (code !== undefined) {
      const cleanCode = String(code).trim().toUpperCase();
      if (cleanCode && cleanCode !== String(existingCust.code || '').trim().toUpperCase()) {
        const dupCode = otherList.find(
          (c: any) => String(c.code || '').trim().toUpperCase() === cleanCode
        );
        if (dupCode) {
          throw new ApiError(`Kode customer "${cleanCode}" sudah digunakan oleh "${dupCode.name}".`, 409);
        }
      }
      updatePayload.code = cleanCode || existingCust.code;
    }
    if (name !== undefined) updatePayload.name = effectiveNextName;
    if (phone !== undefined) updatePayload.phone = effectiveNextPhone;
    if (address !== undefined) updatePayload.address = String(address || '').trim();
    if (areaId !== undefined) updatePayload.area_id = effectiveNextAreaId;
    if (subAreaId !== undefined) updatePayload.sub_area_id = effectiveNextSubAreaId;
    if (isActive !== undefined) updatePayload.is_active = Boolean(isActive);

    const { data, error } = await supabase
      .from('customers')
      .update(updatePayload)
      .eq('id', custId)
      .select('*, areas(name), sub_areas(name)')
      .single();
    if (error) throw new ApiError(error.message, 400);

    if (outletType !== undefined || terminDays !== undefined || creditLimit !== undefined) {
      await saveCustomerExtraMetaEntries(supabase, {
        [String(custId)]: {
          ...(outletType !== undefined ? { outletType: String(outletType || '').trim() } : {}),
          ...(terminDays !== undefined
            ? {
                terminDays:
                  terminDays !== null && terminDays !== ''
                    ? Math.max(0, Math.round(Number(terminDays)))
                    : null,
              }
            : {}),
          ...(creditLimit !== undefined
            ? {
                creditLimit:
                  creditLimit !== null && creditLimit !== ''
                    ? Math.max(0, Math.round(Number(creditLimit)))
                    : null,
              }
            : {}),
        },
      });
    }
    const extraMetaMap = await loadCustomerExtraMetaMap(supabase);
    dispatchMonitoringUpdated('customers');
    return { customer: mapCustomerRow(data, extraMetaMap) } as T;
  }

  if (pathname.startsWith('/api/customers/') && method === 'DELETE') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    if (getRoleRank(user.role) < 6) {
      throw new ApiError('Hanya Super Admin / HRD yang dapat menghapus permanen data customer.', 403);
    }
    const custId = Number(pathname.split('/').pop());
    if (!Number.isFinite(custId) || custId <= 0) {
      throw new ApiError('ID customer tidak valid.', 400);
    }

    const { data: existingCust, error: existErr } = await supabase
      .from('customers')
      .select('id, code, name')
      .eq('id', custId)
      .maybeSingle();
    if (existErr || !existingCust) {
      throw new ApiError('Data customer tidak ditemukan.', 404);
    }

    const [invRes, salesRes, collRes] = await Promise.all([
      supabase.from('invoices').select('id', { count: 'exact', head: true }).eq('customer_id', custId),
      supabase.from('sales_rep_reports').select('id', { count: 'exact', head: true }).eq('customer_id', custId),
      supabase.from('collection_reports').select('id', { count: 'exact', head: true }).eq('customer_id', custId),
    ]);
    if (invRes.error || salesRes.error || collRes.error) {
      throw new ApiError(
        'Gagal memeriksa keterkaitan data transaksi customer. Penghapusan dibatalkan demi keamanan data.',
        500
      );
    }

    const invCount = invRes.count ?? 0;
    const salesCount = salesRes.count ?? 0;
    const collCount = collRes.count ?? 0;
    if (invCount > 0 || salesCount > 0 || collCount > 0) {
      const parts: string[] = [];
      if (invCount > 0) parts.push(`${invCount} faktur`);
      if (salesCount > 0) parts.push(`${salesCount} laporan PO/Penawaran/NOO`);
      if (collCount > 0) parts.push(`${collCount} laporan penagihan`);
      throw new ApiError(
        `Customer "${existingCust.name}" [${existingCust.code}] tidak dapat dihapus permanen karena masih memiliki ${parts.join(', ')}. Silakan nonaktifkan customer ini saja agar riwayat transaksi tetap aman.`,
        409
      );
    }

    const { error: delErr } = await supabase.from('customers').delete().eq('id', custId);
    if (delErr) {
      throw new ApiError(delErr.message || 'Gagal menghapus data customer.', 400);
    }

    try {
      const extraMetaMap = await loadCustomerExtraMetaMap(supabase);
      if (extraMetaMap && Object.prototype.hasOwnProperty.call(extraMetaMap, String(custId))) {
        delete extraMetaMap[String(custId)];
        await supabase.from('app_settings').upsert({
          key: CUSTOMER_EXTRA_META_SETTINGS_KEY,
          value: JSON.stringify(extraMetaMap),
        });
      }
    } catch {
      // Non-fatal metadata cleanup
    }

    dispatchMonitoringUpdated('customers');
    return { deleted: true, id: custId } as T;
  }

  // 13. PRODUCTS PUT
  if (pathname.startsWith('/api/products/') && method === 'PUT') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const prodId = Number(pathname.split('/').pop());
    const { sku, name, category, unit, unitPrice, packsPerCarton, gramasiGrams, isActive } = bodyObj || {};
    const updatePayload: any = {};
    if (sku !== undefined) updatePayload.sku = String(sku).trim().toUpperCase();
    if (name !== undefined) updatePayload.name = String(name).trim();
    if (category !== undefined) updatePayload.category = category;
    if (unit !== undefined) updatePayload.unit = unit;
    if (unitPrice !== undefined) updatePayload.unit_price = Number(unitPrice);
    if (packsPerCarton !== undefined) updatePayload.packs_per_carton = packsPerCarton ? Number(packsPerCarton) : null;
    if (gramasiGrams !== undefined) updatePayload.gramasi_grams = gramasiGrams ? Number(gramasiGrams) : null;
    if (isActive !== undefined) updatePayload.is_active = Boolean(isActive);

    const { data, error } = await supabase.from('products').update(updatePayload).eq('id', prodId).select().single();
    if (error) throw new ApiError(error.message, 400);
    return { product: data } as T;
  }

  // 14. ADMIN AREAS & SUB AREAS (POST, PUT, DELETE)
  if (pathname === '/api/admin/areas' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const { code, name, description } = bodyObj || {};
    const { data, error } = await supabase.from('areas').insert({
      code: String(code || '').trim().toUpperCase(),
      name: String(name || '').trim(),
      description: description || '',
      is_active: true,
    }).select().single();
    if (error) throw new ApiError(error.message, 400);
    return { area: data } as T;
  }

  if (pathname.startsWith('/api/admin/areas/') && method === 'PUT') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const areaId = Number(pathname.split('/').pop());
    const { code, name, description, isActive } = bodyObj || {};
    const updatePayload: any = { updated_at: new Date().toISOString() };
    if (code !== undefined) updatePayload.code = String(code).trim().toUpperCase();
    if (name !== undefined) updatePayload.name = String(name).trim();
    if (description !== undefined) updatePayload.description = description;
    if (isActive !== undefined) updatePayload.is_active = Boolean(isActive);

    const { data, error } = await supabase.from('areas').update(updatePayload).eq('id', areaId).select().single();
    if (error) throw new ApiError(error.message, 400);
    return { area: data } as T;
  }

  if (pathname.startsWith('/api/admin/areas/') && method === 'DELETE') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const areaId = Number(pathname.split('/').pop());
    const { error } = await supabase.from('areas').delete().eq('id', areaId);
    if (error) throw new ApiError(error.message, 400);
    return { ok: true } as T;
  }

  if (pathname === '/api/admin/sub-areas' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const { areaId, code, name, description } = bodyObj || {};
    const { data, error } = await supabase.from('sub_areas').insert({
      area_id: Number(areaId),
      code: String(code || '').trim().toUpperCase(),
      name: String(name || '').trim(),
      description: description || '',
      is_active: true,
    }).select().single();
    if (error) throw new ApiError(error.message, 400);
    return { subArea: data } as T;
  }

  if (pathname.startsWith('/api/admin/sub-areas/') && method === 'PUT') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const saId = Number(pathname.split('/').pop());
    const { areaId, code, name, description, isActive } = bodyObj || {};
    const updatePayload: any = { updated_at: new Date().toISOString() };
    if (areaId !== undefined) updatePayload.area_id = Number(areaId);
    if (code !== undefined) updatePayload.code = String(code).trim().toUpperCase();
    if (name !== undefined) updatePayload.name = String(name).trim();
    if (description !== undefined) updatePayload.description = description;
    if (isActive !== undefined) updatePayload.is_active = Boolean(isActive);

    const { data, error } = await supabase.from('sub_areas').update(updatePayload).eq('id', saId).select().single();
    if (error) throw new ApiError(error.message, 400);
    return { subArea: data } as T;
  }

  if (pathname.startsWith('/api/admin/sub-areas/') && method === 'DELETE') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const saId = Number(pathname.split('/').pop());
    const { error } = await supabase.from('sub_areas').delete().eq('id', saId);
    if (error) throw new ApiError(error.message, 400);
    return { ok: true } as T;
  }

  // 15. FIELD TRANSACTION SUBMISSIONS (Sales, Daily Reports, Sales Rep, Collector, Absence)
  if (pathname === '/api/sales' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const { productId, transactionType, quantity, orderUnit, orderQty, unitPrice, clientName, notes, dateKey } = bodyObj || {};
    const dKey = dateKey || getJakartaDateKey();
    let prod: any = null;
    if (productId) {
      const { data: p } = await supabase.from('products').select('*').eq('id', productId).single();
      prod = p;
    }
    const qty = Number(quantity || 0);
    const price = Number(unitPrice || prod?.unit_price || 0);
    const totalAmount = qty * price;

    const { data, error } = await supabase.from('sales_reports').insert({
      user_id: user.id,
      product_id: productId ? Number(productId) : null,
      transaction_type: transactionType || 'sell_in',
      product_sku: prod?.sku || 'GENERAL',
      product_name: prod?.name || 'Produk',
      product_category: prod?.category || 'Umum',
      product_unit: prod?.unit || 'pcs',
      quantity: qty,
      order_unit: orderUnit || '',
      order_qty: orderQty ? Number(orderQty) : null,
      unit_price: price,
      applied_unit_price: price,
      total_amount: totalAmount,
      client_name: clientName || '',
      notes: notes || '',
      area_id: user.areaId,
      area_name: user.areaName || '',
      sub_area_id: user.subAreaId,
      sub_area_name: user.subAreaName || '',
      date_key: dKey,
      reported_at: new Date().toISOString(),
    }).select().single();
    if (error) throw new ApiError(error.message, 400);
    return { report: data } as T;
  }

  if (pathname === '/api/daily-reports' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const {
      reportType,
      transactionType,
      clientName,
      visitStatus,
      notes,
      offerNotes,
      fieldNotes,
      eventName,
      targetSalesAmount,
      realizedSalesAmount,
      targetVisitors,
      realizedVisitors,
      expenses,
      totalExpense,
      obstacles,
      suggestions,
      items,
      photos,
      activityPhotos,
      transactionProofPhoto,
      spreadingCustomer,
      lat,
      lng,
      accuracy,
      dateKey,
      reportedAt,
    } = bodyObj || {};
    const reportedIso = reportedAt ? new Date(reportedAt).toISOString() : new Date().toISOString();
    const dKey = dateKey || getJakartaDateKey(reportedIso);

    const rawItems = Array.isArray(items) ? items : [];
    const productIds = Array.from(
      new Set(rawItems.map((i: any) => Number(i.productId)).filter((id: number) => Number.isInteger(id) && id > 0))
    );
    const prodMap = new Map<number, any>();
    if (productIds.length > 0) {
      const { data: prodRows } = await supabase.from('products').select('*').in('id', productIds);
      for (const p of prodRows || []) prodMap.set(Number(p.id), p);
    }

    const enrichedItems = rawItems
      .map((it: any) => {
        const pid = Number(it.productId || 0);
        const prod = prodMap.get(pid);
        const orderUnit = it.orderUnit === 'ctn' || it.orderUnit === 'dus' ? it.orderUnit : 'pack';
        const rawQty = Math.max(0, Math.round(Number(it.quantity || 0)));
        if (!pid || rawQty <= 0) return null;
        const packsPerCarton = prod?.packs_per_carton ? Number(prod.packs_per_carton) : null;
        const equivalentPacks =
          (orderUnit === 'ctn' || orderUnit === 'dus') && packsPerCarton && packsPerCarton > 0
            ? rawQty * packsPerCarton
            : rawQty;
        const unitPrice =
          it.unitPrice !== undefined && it.unitPrice !== null && it.unitPrice !== ''
            ? Number(it.unitPrice)
            : Number(prod?.unit_price || 0);
        const totalAmount =
          it.totalAmount !== undefined && it.totalAmount !== null
            ? Number(it.totalAmount)
            : equivalentPacks * unitPrice;
        const itemTxType = it.transactionType || transactionType || (reportType === 'spg_stay' || reportType === 'event' ? 'sell_out' : 'sell_out');
        return {
          productId: pid,
          productSku: it.productSku || prod?.sku || '',
          productName: it.productName || prod?.name || `Produk #${pid}`,
          productCategory: prod?.category || 'Umum',
          productUnit: it.productUnit || prod?.unit || 'pack',
          baseUnit: prod?.unit || 'pack',
          orderUnit,
          packsPerCarton,
          quantity: rawQty,
          equivalentPacks,
          gramasiGrams: prod?.gramasi_grams ?? null,
          unitPrice,
          totalAmount,
          transactionType: itemTxType,
        };
      })
      .filter(Boolean) as any[];

    const totalQty = enrichedItems.reduce((s, i) => s + Number(i.equivalentPacks || i.quantity || 0), 0);
    const totalSalesAmount = enrichedItems.reduce((s, i) => s + Number(i.totalAmount || 0), 0);
    const cleanExpenses = Array.isArray(expenses) ? expenses : [];
    const computedTotalExpense =
      totalExpense !== undefined && totalExpense !== null
        ? Number(totalExpense)
        : cleanExpenses.reduce((s: number, e: any) => s + Number(e?.amount || 0), 0);

    const txTypes = new Set(enrichedItems.map((i) => i.transactionType));
    const resolvedReportTx =
      txTypes.size > 1
        ? 'mixed'
        : txTypes.size === 1
        ? Array.from(txTypes)[0]
        : transactionType || (reportType === 'spg_stay' || reportType === 'event' ? 'sell_out' : 'sell_out');

    const { data: reportData, error: reportErr } = await supabase
      .from('daily_reports')
      .insert({
        user_id: user.id,
        report_type: reportType || 'spg_stay',
        transaction_type: resolvedReportTx,
        date_key: dKey,
        lat: lat !== undefined && lat !== null ? Number(lat) : null,
        lng: lng !== undefined && lng !== null ? Number(lng) : null,
        accuracy: accuracy !== undefined && accuracy !== null ? Number(accuracy) : null,
        client_name: clientName || '',
        visit_status: visitStatus || '',
        offer_notes: offerNotes || '',
        notes: notes || '',
        field_notes: fieldNotes || '',
        event_name: eventName || '',
        target_sales_amount: Number(targetSalesAmount || 0),
        realized_sales_amount: Number(realizedSalesAmount || 0),
        target_visitors: Number(targetVisitors || 0),
        realized_visitors: Number(realizedVisitors || 0),
        expenses_json: JSON.stringify(cleanExpenses),
        total_expense: computedTotalExpense,
        obstacles: obstacles || '',
        suggestions: suggestions || '',
        total_qty: totalQty,
        total_sales_amount: totalSalesAmount,
        sales_items_json: JSON.stringify(enrichedItems),
        area_id: user.areaId,
        area_name: user.areaName || '',
        sub_area_id: user.subAreaId,
        sub_area_name: user.subAreaName || '',
        reported_at: reportedIso,
      })
      .select()
      .single();

    if (reportErr) throw new ApiError(reportErr.message, 400);

    // Persist structured SPG & SMD checklist (dual column + app_settings fallback)
    if (
      bodyObj?.spgSmdChecklist &&
      (reportType === 'spg_stay' || reportType === 'spg_mobile')
    ) {
      await persistSpgSmdChecklist(
        Number(reportData.id),
        sanitizeSpgSmdChecklist(bodyObj.spgSmdChecklist)
      );
    }

    // Upload photos from activityPhotos, transactionProofPhoto, and/or legacy photos array
    const photoQueue: Array<{ dataUrl: string; kind: 'activity' | 'transaction_proof'; capturedAt?: string }> = [];
    if (Array.isArray(activityPhotos)) {
      for (const ph of activityPhotos) {
        if (ph?.dataUrl) photoQueue.push({ dataUrl: ph.dataUrl, kind: 'activity', capturedAt: ph.capturedAt });
      }
    }
    if (transactionProofPhoto?.dataUrl) {
      photoQueue.push({
        dataUrl: transactionProofPhoto.dataUrl,
        kind: 'transaction_proof',
        capturedAt: transactionProofPhoto.capturedAt,
      });
    }
    if (Array.isArray(photos)) {
      for (const ph of photos) {
        if (ph?.dataUrl) {
          photoQueue.push({
            dataUrl: ph.dataUrl,
            kind: ph.kind === 'transaction_proof' ? 'transaction_proof' : 'activity',
            capturedAt: ph.capturedAt,
          });
        }
      }
    }

    let firstUploadedPhotoPath = '';
    let firstUploadedPhotoUrl = '';
    for (const ph of photoQueue) {
      const uploaded = await uploadDataUrlWithPublicUrl(ph.dataUrl, 'daily-photos');
      if (!firstUploadedPhotoPath) {
        firstUploadedPhotoPath = uploaded.storagePath;
        firstUploadedPhotoUrl = uploaded.publicUrl;
      }
      await supabase.from('daily_report_photos').insert({
        report_id: reportData.id,
        photo_kind: ph.kind,
        photo_filename: uploaded.dbFilename,
        captured_at: ph.capturedAt || reportedIso,
      });
    }

    // Auto-save Spreading customer (Warung / Lapak / Pembakar) if included
    let savedSpreadingCustomer: any = null;
    if (
      spreadingCustomer &&
      typeof spreadingCustomer === 'object' &&
      String(spreadingCustomer.businessName || '').trim().length >= 2
    ) {
      try {
        const spAreaId =
          spreadingCustomer.areaId !== undefined && spreadingCustomer.areaId !== null && spreadingCustomer.areaId !== ''
            ? Number(spreadingCustomer.areaId)
            : user.areaId ?? null;
        const spAreaName = String(spreadingCustomer.areaName || user.areaName || '').trim();
        const spSubAreaId =
          spreadingCustomer.subAreaId !== undefined &&
          spreadingCustomer.subAreaId !== null &&
          spreadingCustomer.subAreaId !== ''
            ? Number(spreadingCustomer.subAreaId)
            : user.subAreaId ?? null;
        const spSubAreaName = String(spreadingCustomer.subAreaName || user.subAreaName || '').trim();
        const itemNamesSummary = enrichedItems
          .map((it) => `${it.productName} (${it.quantity} ${it.orderUnit})`)
          .join(', ');
        const combinedProductsText = [
          String(spreadingCustomer.productsText || '').trim(),
          itemNamesSummary,
        ]
          .filter(Boolean)
          .join(' | ');

        const saved = await insertSpreadingCustomerSafe(supabase, {
          businessName: String(spreadingCustomer.businessName).trim().slice(0, 140),
          placeType: normalizeSpreadingPlaceType(spreadingCustomer.placeType),
          ownerName: String(spreadingCustomer.ownerName || '').trim().slice(0, 120),
          phone: String(spreadingCustomer.phone || '').trim().slice(0, 40),
          address: String(spreadingCustomer.address || '').trim().slice(0, 300),
          areaId: Number.isFinite(Number(spAreaId)) && Number(spAreaId) > 0 ? Number(spAreaId) : null,
          areaName: spAreaName.slice(0, 100),
          subAreaId: Number.isFinite(Number(spSubAreaId)) && Number(spSubAreaId) > 0 ? Number(spSubAreaId) : null,
          subAreaName: spSubAreaName.slice(0, 100),
          lat:
            spreadingCustomer.lat !== undefined && spreadingCustomer.lat !== null
              ? Number(spreadingCustomer.lat)
              : lat !== undefined && lat !== null
              ? Number(lat)
              : null,
          lng:
            spreadingCustomer.lng !== undefined && spreadingCustomer.lng !== null
              ? Number(spreadingCustomer.lng)
              : lng !== undefined && lng !== null
              ? Number(lng)
              : null,
          accuracy:
            spreadingCustomer.accuracy !== undefined && spreadingCustomer.accuracy !== null
              ? Number(spreadingCustomer.accuracy)
              : accuracy !== undefined && accuracy !== null
              ? Number(accuracy)
              : null,
          productsText: combinedProductsText.slice(0, 500),
          spreadingNotes: String(spreadingCustomer.spreadingNotes || notes || fieldNotes || '')
            .trim()
            .slice(0, 600),
          photoFilename: firstUploadedPhotoPath,
          photoUrl: firstUploadedPhotoUrl,
          dailyReportId: Number(reportData.id),
          createdByUserId: Number(user.id),
          createdByName: String(user.fullName || '').trim(),
          dateKey: dKey,
          createdAt: reportedIso,
        });
        savedSpreadingCustomer = saved.customer;
      } catch {
        // Keep daily report saved even if optional spreading customer save hits transient issue
      }
    }

    // Insert corresponding sales_reports rows for accurate daily accumulation & monitoring
    if (enrichedItems.length > 0) {
      const salesRows = enrichedItems.map((it) => ({
        user_id: user.id,
        product_id: it.productId,
        product_sku: it.productSku,
        product_name: it.productName,
        product_category: it.productCategory || 'Umum',
        product_unit: it.productUnit || 'pack',
        quantity: it.equivalentPacks,
        order_unit: it.orderUnit,
        order_qty: it.quantity,
        unit_price: it.unitPrice,
        applied_unit_price: it.unitPrice,
        total_amount: it.totalAmount,
        client_name: clientName || eventName || '',
        notes: notes || '',
        date_key: dKey,
        daily_report_id: reportData.id,
        source_type: reportType || 'spg_stay',
        transaction_type: it.transactionType || 'sell_out',
        area_id: user.areaId,
        area_name: user.areaName || '',
        sub_area_id: user.subAreaId,
        sub_area_name: user.subAreaName || '',
        reported_at: reportedIso,
      }));
      await supabase.from('sales_reports').insert(salesRows);
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('pbs:monitoring-updated', { detail: { source: 'daily-report' } }));
    }

    return { report: reportData, spreadingCustomer: savedSpreadingCustomer } as T;
  }

  if (pathname === '/api/sales-rep/reports' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const {
      subType,
      transactionType,
      clientName,
      customerId,
      customerCode,
      customerPhone,
      customerAddress,
      areaId,
      subAreaId,
      offerNotes,
      offerStatus,
      followUpDate,
      items,
      outletName,
      outletAddress,
      outletOwner,
      outletPhone,
      outletType,
      outletPotential,
      formFilled,
      ktpCompleted,
      npwpCompleted,
      siupCompleted,
      registrationStatus,
      notes,
      fieldNotes,
      photos,
      lat,
      lng,
      accuracy,
      dateKey,
      reportedAt,
    } = bodyObj || {};
    const reportedIso = reportedAt ? new Date(reportedAt).toISOString() : new Date().toISOString();
    const dKey = dateKey || getJakartaDateKey(reportedIso);

    const [usersRes, areasRes, subAreasRes, roleOverrides] = await Promise.all([
      fetchAllSafeUsers(supabase),
      supabase.from('areas').select('*'),
      supabase.from('sub_areas').select('*, areas(code, name)'),
      loadUserRoleOverrides(supabase),
    ]);
    const rawUsersForScope = applyRoleOverridesToRawUsers(usersRes.data || [], roleOverrides);
    const scope = resolveSalesRepHierarchyScope(
      user,
      rawUsersForScope,
      areasRes.data || [],
      subAreasRes.data || []
    );
    if (!scope.hasScopeAccess) {
      throw new ApiError(
        'Anda belum memiliki penugasan Area atau tim bawahan untuk membuat PO/Penawaran/NOO.',
        403
      );
    }

    const rawItems = Array.isArray(items) ? items : [];
    const productIds = Array.from(
      new Set(rawItems.map((i: any) => Number(i.productId)).filter((id: number) => Number.isInteger(id) && id > 0))
    );
    const prodMap = new Map<number, any>();
    if (productIds.length > 0) {
      const { data: prodRows } = await supabase.from('products').select('*').in('id', productIds);
      for (const p of prodRows || []) prodMap.set(Number(p.id), p);
    }

    const resolvedSubType = subType || 'penawaran';
    if (resolvedSubType === 'po' && (!customerId || !Number.isInteger(Number(customerId)) || Number(customerId) <= 0)) {
      throw new ApiError(
        'Purchase Order (PO) wajib memilih Customer / Toko yang terdaftar di Master Customer. Daftarkan data customer terlebih dahulu jika belum ada.',
        400
      );
    }

    let resolvedCustomer: any = null;
    if (customerId) {
      const { data: cust } = await supabase
        .from('customers')
        .select('*, areas(name), sub_areas(name)')
        .eq('id', Number(customerId))
        .maybeSingle();
      resolvedCustomer = cust;
      if (!resolvedCustomer) {
        throw new ApiError('Customer / toko tidak ditemukan.', 404);
      }
      if (resolvedSubType === 'po' && resolvedCustomer.is_active === false) {
        throw new ApiError(
          'Customer yang dipilih berstatus Nonaktif dan tidak dapat digunakan untuk membuat PO baru.',
          400
        );
      }
      if (!scope.isCustomerInScope(resolvedCustomer)) {
        throw new ApiError(
          'Customer / toko yang dipilih berada di luar cakupan area & hirarki Anda.',
          403
        );
      }
    }

    const reqAreaId =
      areaId !== undefined && areaId !== null && areaId !== '' ? Number(areaId) : null;
    const reqSubAreaId =
      subAreaId !== undefined && subAreaId !== null && subAreaId !== '' ? Number(subAreaId) : null;

    if (reqAreaId !== null && Number.isInteger(reqAreaId) && reqAreaId > 0) {
      if (!scope.isAreaAllowed(reqAreaId)) {
        throw new ApiError('Area yang dipilih berada di luar cakupan hirarki Anda.', 403);
      }
      if (resolvedCustomer?.area_id && Number(resolvedCustomer.area_id) !== reqAreaId) {
        throw new ApiError('Area yang dipilih tidak sesuai dengan wilayah customer.', 400);
      }
    }
    if (reqSubAreaId !== null && Number.isInteger(reqSubAreaId) && reqSubAreaId > 0) {
      const subMeta = scope.subAreaById.get(reqSubAreaId);
      if (!subMeta) {
        throw new ApiError('Sub Area yang dipilih tidak ditemukan.', 400);
      }
      const parentAid =
        reqAreaId ??
        (resolvedCustomer?.area_id ? Number(resolvedCustomer.area_id) : Number(subMeta.area_id));
      if (Number(subMeta.area_id) !== parentAid) {
        throw new ApiError('Sub Area tidak sesuai dengan Area yang dipilih.', 400);
      }
      if (!scope.isSubAreaAllowed(reqSubAreaId, parentAid)) {
        throw new ApiError('Sub Area yang dipilih berada di luar cakupan hirarki Anda.', 403);
      }
    }

    const custAreaId = resolvedCustomer?.area_id ? Number(resolvedCustomer.area_id) : null;
    const custSubAreaId = resolvedCustomer?.sub_area_id ? Number(resolvedCustomer.sub_area_id) : null;
    const fallbackMgmtAreaId =
      user.areaId && scope.isAreaAllowed(user.areaId)
        ? user.areaId
        : scope.scopedAreas[0]?.id ?? null;
    const resolvedAreaId =
      custAreaId ?? reqAreaId ?? (scope.isManagementRole ? fallbackMgmtAreaId : user.areaId ?? null);
    const resolvedAreaName =
      resolvedCustomer?.areas?.name ||
      (resolvedAreaId ? scope.areaById.get(resolvedAreaId)?.name : '') ||
      (resolvedAreaId === user.areaId ? user.areaName || '' : '');
    const resolvedSubAreaId =
      custSubAreaId ?? reqSubAreaId ?? (resolvedAreaId === user.areaId ? user.subAreaId ?? null : null);
    const resolvedSubAreaName =
      resolvedCustomer?.sub_areas?.name ||
      (resolvedSubAreaId ? scope.subAreaById.get(resolvedSubAreaId)?.name : '') ||
      (resolvedSubAreaId === user.subAreaId ? user.subAreaName || '' : '');

    if (scope.isManagementRole && !scope.isNationalNsmWithoutAreaLimit && resolvedAreaId) {
      if (!scope.isAreaAllowed(resolvedAreaId)) {
        throw new ApiError('Wilayah transaksi berada di luar cakupan hirarki Anda.', 403);
      }
    }

    const enrichedPoItems = rawItems
      .map((it: any) => {
        const pid = Number(it.productId || 0);
        const prod = prodMap.get(pid);
        const orderUnit = it.orderUnit === 'ctn' || it.orderUnit === 'dus' ? it.orderUnit : 'pack';
        const rawQty = Math.max(0, Math.round(Number(it.quantity || 0)));
        if (!pid || rawQty <= 0) return null;
        const packsPerCarton = prod?.packs_per_carton ? Number(prod.packs_per_carton) : null;
        const equivalentPacks =
          (orderUnit === 'ctn' || orderUnit === 'dus') && packsPerCarton && packsPerCarton > 0
            ? rawQty * packsPerCarton
            : rawQty;
        const unitPrice =
          it.unitPrice !== undefined && it.unitPrice !== null && it.unitPrice !== ''
            ? Number(it.unitPrice)
            : Number(prod?.unit_price || 0);
        const totalAmount =
          it.totalAmount !== undefined && it.totalAmount !== null
            ? Number(it.totalAmount)
            : equivalentPacks * unitPrice;
        return {
          productId: pid,
          productSku: it.productSku || prod?.sku || '',
          productName: it.productName || prod?.name || `Produk #${pid}`,
          productCategory: prod?.category || 'Umum',
          productUnit: it.productUnit || prod?.unit || 'pack',
          baseUnit: prod?.unit || 'pack',
          orderUnit,
          packsPerCarton,
          quantity: rawQty,
          equivalentPacks,
          gramasiGrams: prod?.gramasi_grams ?? null,
          unitPrice,
          totalAmount,
          transactionType: 'sell_in',
        };
      })
      .filter(Boolean) as any[];

    const poTotalQty = enrichedPoItems.reduce((s, i) => s + Number(i.equivalentPacks || i.quantity || 0), 0);
    const poTotalAmount = enrichedPoItems.reduce((s, i) => s + Number(i.totalAmount || 0), 0);

    const uploadedPhotos: Array<{ photoFilename: string; photoUrl?: string; capturedAt: string }> = [];
    if (Array.isArray(photos)) {
      for (const ph of photos) {
        if (typeof ph === 'string' && ph.startsWith('data:')) {
          const uploaded = await uploadDataUrlWithPublicUrl(ph, 'sales-rep-photos');
          uploadedPhotos.push({
            photoFilename: uploaded.storagePath,
            photoUrl: uploaded.publicUrl,
            capturedAt: reportedIso,
          });
        } else if (ph?.dataUrl) {
          const uploaded = await uploadDataUrlWithPublicUrl(ph.dataUrl, 'sales-rep-photos');
          uploadedPhotos.push({
            photoFilename: uploaded.storagePath,
            photoUrl: uploaded.publicUrl,
            capturedAt: ph.capturedAt || reportedIso,
          });
        } else if (ph?.photoFilename || ph?.filename) {
          uploadedPhotos.push({
            photoFilename: ph.photoFilename || ph.filename,
            ...(ph.photoUrl ? { photoUrl: String(ph.photoUrl) } : {}),
            capturedAt: ph.capturedAt || reportedIso,
          });
        }
      }
    }

    const nooChecklistMeta: NooChecklistMeta = {
      formFilled: Boolean(formFilled),
      ktpCompleted: Boolean(ktpCompleted),
      npwpCompleted: Boolean(npwpCompleted),
      siupCompleted: Boolean(siupCompleted),
      registrationStatus:
        getRoleRank(user.role) >= 2
          ? normalizeNooRegistrationStatus(registrationStatus)
          : 'sedang_proses_registrasi',
    };

    const srInsertBase: Record<string, any> = {
      user_id: user.id,
      sub_type: resolvedSubType,
      transaction_type: transactionType || 'sell_in',
      date_key: dKey,
      lat: lat !== undefined && lat !== null ? Number(lat) : null,
      lng: lng !== undefined && lng !== null ? Number(lng) : null,
      accuracy: accuracy !== undefined && accuracy !== null ? Number(accuracy) : null,
      client_name:
        resolvedSubType === 'po' && resolvedCustomer?.name
          ? resolvedCustomer.name
          : clientName || resolvedCustomer?.name || '',
      customer_id: customerId ? Number(customerId) : null,
      customer_code: customerCode || resolvedCustomer?.code || '',
      customer_phone: customerPhone || resolvedCustomer?.phone || '',
      customer_address: customerAddress || resolvedCustomer?.address || '',
      customer_area_name: resolvedCustomer?.areas?.name || resolvedAreaName || '',
      customer_sub_area_name: resolvedCustomer?.sub_areas?.name || resolvedSubAreaName || '',
      offer_notes: offerNotes || '',
      offer_status: offerStatus || '',
      follow_up_date: followUpDate || '',
      po_items_json: JSON.stringify(enrichedPoItems),
      po_total_qty: poTotalQty,
      po_total_amount: poTotalAmount,
      outlet_name: outletName || '',
      outlet_address: outletAddress || '',
      outlet_owner: outletOwner || '',
      outlet_phone: outletPhone || '',
      outlet_type: outletType || '',
      outlet_potential: outletPotential || '',
      notes: notes || '',
      field_notes: fieldNotes || '',
      photos_json: JSON.stringify(uploadedPhotos),
      area_id: resolvedAreaId,
      area_name: resolvedAreaName,
      sub_area_id: resolvedSubAreaId,
      sub_area_name: resolvedSubAreaName,
      reported_at: reportedIso,
    };

    const srInsertWithNoo: Record<string, any> =
      resolvedSubType === 'noo'
        ? {
            ...srInsertBase,
            form_filled: nooChecklistMeta.formFilled,
            ktp_completed: nooChecklistMeta.ktpCompleted,
            npwp_completed: nooChecklistMeta.npwpCompleted,
            siup_completed: nooChecklistMeta.siupCompleted,
            registration_status: nooChecklistMeta.registrationStatus,
          }
        : srInsertBase;

    let insertRes = await supabase
      .from('sales_rep_reports')
      .insert(srInsertWithNoo)
      .select()
      .single();

    let usedNooColumnFallback = false;
    if (
      insertRes.error &&
      resolvedSubType === 'noo' &&
      isMissingColumnOrSchemaCacheError(insertRes.error, [
        'form_filled',
        'ktp_completed',
        'npwp_completed',
        'siup_completed',
        'registration_status',
      ])
    ) {
      usedNooColumnFallback = true;
      insertRes = await supabase
        .from('sales_rep_reports')
        .insert(srInsertBase)
        .select()
        .single();
    }

    if (insertRes.error) throw new ApiError(insertRes.error.message, 400);
    const data = insertRes.data;

    let savedNooOutlet: ReturnType<typeof mapNooOutletRow> | null = null;
    if (resolvedSubType === 'noo' && String(outletName || '').trim()) {
      const firstPhotoFilename = uploadedPhotos[0]?.photoFilename || '';
      const firstPhotoUrl =
        uploadedPhotos[0]?.photoUrl ||
        (firstPhotoFilename ? resolveStorageUrl(firstPhotoFilename) : '');
      try {
        const upserted = await upsertNooOutletSafe(supabase, {
          outletName: String(outletName || '').trim(),
          outletAddress: String(outletAddress || '').trim(),
          outletOwner: String(outletOwner || '').trim(),
          outletPhone: String(outletPhone || '').trim(),
          outletType: String(outletType || '').trim(),
          outletPotential: String(outletPotential || '').trim(),
          areaId: resolvedAreaId,
          areaName: resolvedAreaName,
          subAreaId: resolvedSubAreaId,
          subAreaName: resolvedSubAreaName,
          lat: lat !== undefined && lat !== null ? Number(lat) : null,
          lng: lng !== undefined && lng !== null ? Number(lng) : null,
          accuracy: accuracy !== undefined && accuracy !== null ? Number(accuracy) : null,
          formFilled: nooChecklistMeta.formFilled,
          ktpCompleted: nooChecklistMeta.ktpCompleted,
          npwpCompleted: nooChecklistMeta.npwpCompleted,
          siupCompleted: nooChecklistMeta.siupCompleted,
          registrationStatus: nooChecklistMeta.registrationStatus,
          notes: String(notes || '').trim(),
          fieldNotes: String(fieldNotes || '').trim(),
          photoFilename: firstPhotoFilename,
          photoUrl: firstPhotoUrl,
          salesRepReportId: Number(data.id),
          createdByUserId: Number(user.id),
          createdByName: user.fullName || '',
          updatedByUserId: Number(user.id),
          updatedByName: user.fullName || '',
          dateKey: dKey,
          timestampIso: reportedIso,
        });
        savedNooOutlet = upserted.outlet;
      } catch {
        // Non-fatal fallback; ensure checklist meta is still preserved
      }
      if (usedNooColumnFallback) {
        await saveNooMetaFallbackEntry(
          supabase,
          [`sr:${Number(data.id)}`, savedNooOutlet?.id ? `noo:${savedNooOutlet.id}` : ''],
          nooChecklistMeta
        );
      }
    }

    if (resolvedSubType === 'po' && enrichedPoItems.length > 0) {
      const salesRows = enrichedPoItems.map((it) => ({
        user_id: user.id,
        product_id: it.productId,
        product_sku: it.productSku,
        product_name: it.productName,
        product_category: it.productCategory || 'Umum',
        product_unit: it.productUnit || 'pack',
        quantity: it.equivalentPacks,
        order_unit: it.orderUnit,
        order_qty: it.quantity,
        unit_price: it.unitPrice,
        applied_unit_price: it.unitPrice,
        total_amount: it.totalAmount,
        client_name: clientName || resolvedCustomer?.name || '',
        notes: notes || '',
        date_key: dKey,
        source_type: 'sales_rep_po',
        transaction_type: 'sell_in',
        area_id: resolvedAreaId,
        area_name: resolvedAreaName,
        sub_area_id: resolvedSubAreaId,
        sub_area_name: resolvedSubAreaName,
        reported_at: reportedIso,
      }));
      await supabase.from('sales_reports').insert(salesRows);
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('pbs:monitoring-updated', { detail: { source: 'sales-rep' } }));
    }

    return {
      report: {
        ...data,
        ...(resolvedSubType === 'noo' ? nooChecklistMeta : {}),
      },
      nooOutlet: savedNooOutlet,
    } as T;
  }

  if (pathname === '/api/collector/reports' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const {
      customerId,
      customerName,
      invoiceId,
      invoiceNumber,
      invoiceTotal,
      visitStatus,
      collectedAmount,
      remainingAmount,
      paymentMethod,
      promiseDate,
      reason,
      notes,
      fieldNotes,
      photoBase64,
      photoDataUrl,
      lat,
      lng,
      accuracy,
      dateKey,
      visitedAt,
    } = bodyObj || {};
    const visitedIso = visitedAt ? new Date(visitedAt).toISOString() : new Date().toISOString();
    const dKey = dateKey || getJakartaDateKey(visitedIso);

    const { data: inv } = await supabase
      .from('invoices')
      .select('*, customers(name)')
      .eq('id', Number(invoiceId))
      .single();

    const resolvedCustomerName = customerName || inv?.customers?.name || '';
    const resolvedInvoiceNumber = invoiceNumber || inv?.invoice_number || '';
    const resolvedInvoiceTotal = Number(invoiceTotal || inv?.total_amount || 0);
    const paidBefore = Number(inv?.paid_amount || 0);
    const collectedNum = Math.max(0, Math.round(Number(collectedAmount || 0)));
    const computedRemaining =
      remainingAmount !== undefined && remainingAmount !== null
        ? Math.max(0, Math.round(Number(remainingAmount)))
        : Math.max(0, resolvedInvoiceTotal - (paidBefore + collectedNum));

    let filename = '';
    const rawPhoto = photoBase64 || photoDataUrl || '';
    if (rawPhoto && String(rawPhoto).startsWith('data:')) {
      const uploaded = await uploadDataUrlWithPublicUrl(rawPhoto, 'collection-photos');
      filename = uploaded.dbFilename;
    }

    const { data, error } = await supabase.from('collection_reports').insert({
      user_id: user.id,
      customer_id: Number(customerId),
      customer_name: resolvedCustomerName,
      invoice_id: Number(invoiceId),
      invoice_number: resolvedInvoiceNumber,
      invoice_total: resolvedInvoiceTotal,
      visit_status: visitStatus || 'Bayar Lunas',
      collected_amount: collectedNum,
      remaining_amount: computedRemaining,
      payment_method: paymentMethod || 'Tunai',
      promise_date: promiseDate || '',
      reason: reason || '',
      notes: notes || '',
      field_notes: fieldNotes || '',
      lat: lat !== undefined && lat !== null ? Number(lat) : null,
      lng: lng !== undefined && lng !== null ? Number(lng) : null,
      accuracy: accuracy !== undefined && accuracy !== null ? Number(accuracy) : null,
      photo_filename: filename,
      area_id: user.areaId,
      area_name: user.areaName || '',
      sub_area_id: user.subAreaId,
      sub_area_name: user.subAreaName || '',
      date_key: dKey,
      visited_at: visitedIso,
    }).select().single();

    if (error) throw new ApiError(error.message, 400);

    if (inv && (collectedNum > 0 || visitStatus === 'Bayar Lunas')) {
      const newPaid = Math.min(Number(inv.total_amount), paidBefore + collectedNum);
      const newRem = Math.max(0, Number(inv.total_amount) - newPaid);
      const newStatus = newRem === 0 ? 'Lunas' : (newPaid > 0 ? 'Sebagian' : 'Belum Lunas');
      await supabase.from('invoices').update({
        paid_amount: newPaid,
        remaining_amount: newRem,
        status: newStatus,
        updated_at: visitedIso,
      }).eq('id', Number(invoiceId));
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('pbs:monitoring-updated', { detail: { source: 'collector' } }));
    }

    return { report: data } as T;
  }

  if (pathname === '/api/absence-reports' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const {
      absenceType,
      startDate,
      endDate,
      reason,
      fieldNotes,
      photoBase64,
      photoDataUrl,
      lat,
      lng,
      accuracy,
      dateKey,
      submittedAt,
    } = bodyObj || {};
    const submittedIso = submittedAt ? new Date(submittedAt).toISOString() : new Date().toISOString();
    const dKey = dateKey || getJakartaDateKey(submittedIso);

    let filename = '';
    const rawPhoto = photoBase64 || photoDataUrl || '';
    if (rawPhoto && String(rawPhoto).startsWith('data:')) {
      const uploaded = await uploadDataUrlWithPublicUrl(rawPhoto, 'absence-photos');
      filename = uploaded.dbFilename;
    }

    const allowedTypes = ['Libur', 'Sakit', 'Izin', 'Cuti'];
    const resolvedType = allowedTypes.includes(String(absenceType || ''))
      ? String(absenceType)
      : 'Izin';
    const initialApprovalStatus: AbsenceApprovalStatus = requiresAbsenceApproval(resolvedType)
      ? 'pending'
      : 'not_required';

    const baseInsert = {
      user_id: user.id,
      absence_type: resolvedType,
      start_date: startDate || dKey,
      end_date: endDate || dKey,
      reason: String(reason || '').trim(),
      field_notes: String(fieldNotes || '').trim(),
      lat: lat !== undefined && lat !== null ? Number(lat) : null,
      lng: lng !== undefined && lng !== null ? Number(lng) : null,
      accuracy: accuracy !== undefined && accuracy !== null ? Number(accuracy) : null,
      photo_filename: filename,
      area_id: user.areaId,
      area_name: user.areaName || '',
      sub_area_id: user.subAreaId,
      sub_area_name: user.subAreaName || '',
      date_key: dKey,
      submitted_at: submittedIso,
    };

    let insertRes = await supabase
      .from('absence_reports')
      .insert({
        ...baseInsert,
        approval_status: initialApprovalStatus,
        approval_note: '',
        approved_by: null,
        approved_by_name: '',
        approved_at: null,
      })
      .select()
      .single();

    if (
      insertRes.error &&
      isMissingColumnOrSchemaCacheError(insertRes.error, [
        'approval_status',
        'approval_note',
        'approved_by',
        'approved_by_name',
        'approved_at',
      ])
    ) {
      insertRes = await supabase
        .from('absence_reports')
        .insert(baseInsert)
        .select()
        .single();
    }

    if (insertRes.error) throw new ApiError(insertRes.error.message, 400);

    if (insertRes.data?.id && requiresAbsenceApproval(resolvedType)) {
      await saveAbsenceApprovalMetaEntry(supabase, Number(insertRes.data.id), {
        approvalStatus: 'pending',
        approvalNote: '',
        approvedBy: null,
        approvedByName: null,
        approvedAt: null,
      });
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('pbs:monitoring-updated', { detail: { source: 'absence' } }));
    }

    return {
      report: {
        ...insertRes.data,
        approvalStatus: initialApprovalStatus,
      },
    } as T;
  }

  // 15B. REVISI / EDIT LAPORAN HARI INI (HANYA PEMILIK LAPORAN & BELUM DIKUNCI)
  const dailyUpdateMatch = pathname.match(/^\/api\/daily-reports\/(\d+)$/);
  if (dailyUpdateMatch && method === 'PUT') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const reportId = Number(dailyUpdateMatch[1]);
    const todayKey = getJakartaDateKey();

    const { data: existing, error: fetchErr } = await supabase
      .from('daily_reports')
      .select('*')
      .eq('id', reportId)
      .single();
    if (fetchErr || !existing) throw new ApiError('Laporan tidak ditemukan.', 404);
    if (Number(existing.user_id) !== Number(user.id)) {
      throw new ApiError('Anda hanya dapat merevisi laporan milik Anda sendiri.', 403);
    }
    if (existing.date_key !== todayKey) {
      throw new ApiError('Revisi hanya diperbolehkan untuk laporan pada tanggal hari ini.', 403);
    }
    if (existing.is_locked) {
      throw new ApiError('Laporan sudah dikunci/final dan tidak dapat direvisi.', 403);
    }

    const {
      reportType,
      transactionType,
      clientName,
      visitStatus,
      notes,
      offerNotes,
      fieldNotes,
      eventName,
      targetSalesAmount,
      realizedSalesAmount,
      targetVisitors,
      realizedVisitors,
      expenses,
      totalExpense,
      obstacles,
      suggestions,
      items,
      photos,
      activityPhotos,
      transactionProofPhoto,
      lat,
      lng,
      accuracy,
    } = bodyObj || {};

    const nowIso = new Date().toISOString();
    const resolvedReportType = ['spg_stay', 'spg_mobile', 'event'].includes(reportType)
      ? reportType
      : existing.report_type;

    const rawItems = Array.isArray(items) ? items : [];
    const productIds = Array.from(
      new Set(rawItems.map((i: any) => Number(i.productId)).filter((id: number) => Number.isInteger(id) && id > 0))
    );
    const prodMap = new Map<number, any>();
    if (productIds.length > 0) {
      const { data: prodRows } = await supabase.from('products').select('*').in('id', productIds);
      for (const p of prodRows || []) prodMap.set(Number(p.id), p);
    }

    const enrichedItems = rawItems
      .map((it: any) => {
        const pid = Number(it.productId || 0);
        const prod = prodMap.get(pid);
        const orderUnit = it.orderUnit === 'ctn' || it.orderUnit === 'dus' ? it.orderUnit : 'pack';
        const rawQty = Math.max(0, Math.round(Number(it.quantity || 0)));
        if (!pid || rawQty <= 0) return null;
        const packsPerCarton = prod?.packs_per_carton ? Number(prod.packs_per_carton) : null;
        const equivalentPacks =
          (orderUnit === 'ctn' || orderUnit === 'dus') && packsPerCarton && packsPerCarton > 0
            ? rawQty * packsPerCarton
            : rawQty;
        const unitPrice =
          it.unitPrice !== undefined && it.unitPrice !== null && it.unitPrice !== ''
            ? Math.max(0, Number(it.unitPrice))
            : Number(prod?.unit_price || 0);
        const totalAmount =
          it.totalAmount !== undefined && it.totalAmount !== null
            ? Math.max(0, Number(it.totalAmount))
            : equivalentPacks * unitPrice;
        const itemTxType =
          it.transactionType === 'sell_in' || it.transactionType === 'sell_out'
            ? it.transactionType
            : transactionType || 'sell_out';
        return {
          productId: pid,
          productSku: it.productSku || prod?.sku || '',
          productName: it.productName || prod?.name || `Produk #${pid}`,
          productCategory: prod?.category || 'Umum',
          productUnit: it.productUnit || prod?.unit || 'pack',
          baseUnit: prod?.unit || 'pack',
          orderUnit,
          packsPerCarton,
          quantity: rawQty,
          equivalentPacks,
          gramasiGrams: prod?.gramasi_grams ?? null,
          unitPrice,
          totalAmount,
          transactionType: itemTxType,
        };
      })
      .filter(Boolean) as any[];

    const totalQty = enrichedItems.reduce((s, i) => s + Number(i.equivalentPacks || i.quantity || 0), 0);
    const totalSalesAmount = enrichedItems.reduce((s, i) => s + Number(i.totalAmount || 0), 0);
    const cleanExpenses = Array.isArray(expenses) ? expenses : [];
    const computedTotalExpense =
      totalExpense !== undefined && totalExpense !== null
        ? Math.max(0, Number(totalExpense))
        : cleanExpenses.reduce((s: number, e: any) => s + Math.max(0, Number(e?.amount || 0)), 0);

    const txTypes = new Set(enrichedItems.map((i) => i.transactionType));
    const resolvedReportTx =
      txTypes.size > 1
        ? 'mixed'
        : txTypes.size === 1
        ? Array.from(txTypes)[0]
        : transactionType || existing.transaction_type || 'sell_out';

    const baseUpdate: Record<string, any> = {
      report_type: resolvedReportType,
      transaction_type: resolvedReportTx,
      lat: lat !== undefined && lat !== null ? Number(lat) : existing.lat,
      lng: lng !== undefined && lng !== null ? Number(lng) : existing.lng,
      accuracy: accuracy !== undefined && accuracy !== null ? Number(accuracy) : existing.accuracy,
      client_name: clientName !== undefined ? String(clientName) : existing.client_name,
      visit_status: visitStatus !== undefined ? String(visitStatus) : existing.visit_status,
      offer_notes: offerNotes !== undefined ? String(offerNotes) : existing.offer_notes,
      notes: notes !== undefined ? String(notes) : existing.notes,
      field_notes: fieldNotes !== undefined ? String(fieldNotes) : existing.field_notes,
      event_name: eventName !== undefined ? String(eventName) : existing.event_name,
      target_sales_amount:
        targetSalesAmount !== undefined ? Math.max(0, Number(targetSalesAmount || 0)) : existing.target_sales_amount,
      realized_sales_amount:
        realizedSalesAmount !== undefined ? Math.max(0, Number(realizedSalesAmount || 0)) : existing.realized_sales_amount,
      target_visitors:
        targetVisitors !== undefined ? Math.max(0, Math.round(Number(targetVisitors || 0))) : existing.target_visitors,
      realized_visitors:
        realizedVisitors !== undefined ? Math.max(0, Math.round(Number(realizedVisitors || 0))) : existing.realized_visitors,
      expenses_json: JSON.stringify(cleanExpenses),
      total_expense: computedTotalExpense,
      obstacles: obstacles !== undefined ? String(obstacles) : existing.obstacles,
      suggestions: suggestions !== undefined ? String(suggestions) : existing.suggestions,
      total_qty: totalQty,
      total_sales_amount: totalSalesAmount,
      sales_items_json: JSON.stringify(enrichedItems),
    };

    let updateRes = await supabase
      .from('daily_reports')
      .update({ ...baseUpdate, is_revised: true, updated_at: nowIso })
      .eq('id', reportId)
      .eq('user_id', user.id)
      .select()
      .single();

    if (
      updateRes.error &&
      isMissingColumnOrSchemaCacheError(updateRes.error, ['is_revised', 'updated_at', 'is_locked'])
    ) {
      updateRes = await supabase
        .from('daily_reports')
        .update(baseUpdate)
        .eq('id', reportId)
        .eq('user_id', user.id)
        .select()
        .single();
    }
    if (updateRes.error) throw new ApiError(updateRes.error.message, 400);

    // Update structured SPG & SMD checklist when provided
    if (
      bodyObj?.spgSmdChecklist &&
      (resolvedReportType === 'spg_stay' || resolvedReportType === 'spg_mobile')
    ) {
      await persistSpgSmdChecklist(
        reportId,
        sanitizeSpgSmdChecklist(bodyObj.spgSmdChecklist)
      );
    }

    // Sync photos: keep existing retained filenames, upload new dataUrls, remove orphaned deleted ones from storage
    const hasPhotoUpdate =
      activityPhotos !== undefined || transactionProofPhoto !== undefined || photos !== undefined;
    if (hasPhotoUpdate) {
      const { data: prevPhotoRows } = await supabase
        .from('daily_report_photos')
        .select('photo_filename')
        .eq('report_id', reportId);
      const prevFilenames = (prevPhotoRows || [])
        .map((r: any) => String(r?.photo_filename || '').trim())
        .filter(Boolean);

      const nextPhotos: Array<{ kind: 'activity' | 'transaction_proof'; filename: string; capturedAt: string }> = [];
      const enqueuePhoto = async (ph: any, kind: 'activity' | 'transaction_proof') => {
        if (!ph) return;
        if (ph.existingFilename) {
          nextPhotos.push({
            kind,
            filename: String(ph.existingFilename),
            capturedAt: ph.capturedAt || existing.reported_at || nowIso,
          });
        } else if (typeof ph.dataUrl === 'string' && ph.dataUrl.startsWith('data:')) {
          const uploaded = await uploadDataUrlWithPublicUrl(ph.dataUrl, 'daily-photos');
          nextPhotos.push({
            kind,
            filename: uploaded.dbFilename,
            capturedAt: ph.capturedAt || nowIso,
          });
        }
      };

      if (Array.isArray(activityPhotos)) {
        for (const ph of activityPhotos) await enqueuePhoto(ph, 'activity');
      }
      if (transactionProofPhoto) {
        await enqueuePhoto(transactionProofPhoto, 'transaction_proof');
      }
      if (Array.isArray(photos)) {
        for (const ph of photos) {
          await enqueuePhoto(ph, ph?.kind === 'transaction_proof' ? 'transaction_proof' : 'activity');
        }
      }

      const retainedSet = new Set(nextPhotos.map((p) => p.filename));
      const orphanedFilenames = prevFilenames.filter((fn) => !retainedSet.has(fn));
      if (orphanedFilenames.length > 0) {
        await removeStoragePhotoPaths(supabase, orphanedFilenames);
      }

      await supabase.from('daily_report_photos').delete().eq('report_id', reportId);
      if (nextPhotos.length > 0) {
        await supabase.from('daily_report_photos').insert(
          nextPhotos.map((p) => ({
            report_id: reportId,
            photo_kind: p.kind,
            photo_filename: p.filename,
            captured_at: p.capturedAt,
          }))
        );
      }
    }

    // Re-sync sales_reports rows linked to this daily_report_id
    await supabase.from('sales_reports').delete().eq('daily_report_id', reportId).eq('user_id', user.id);
    if (enrichedItems.length > 0) {
      const salesRows = enrichedItems.map((it) => ({
        user_id: user.id,
        product_id: it.productId,
        product_sku: it.productSku,
        product_name: it.productName,
        product_category: it.productCategory || 'Umum',
        product_unit: it.productUnit || 'pack',
        quantity: it.equivalentPacks,
        order_unit: it.orderUnit,
        order_qty: it.quantity,
        unit_price: it.unitPrice,
        applied_unit_price: it.unitPrice,
        total_amount: it.totalAmount,
        client_name: baseUpdate.client_name || baseUpdate.event_name || '',
        notes: baseUpdate.notes || '',
        date_key: existing.date_key,
        daily_report_id: reportId,
        source_type: resolvedReportType,
        transaction_type: it.transactionType || 'sell_out',
        area_id: existing.area_id,
        area_name: existing.area_name || '',
        sub_area_id: existing.sub_area_id,
        sub_area_name: existing.sub_area_name || '',
        reported_at: existing.reported_at || nowIso,
      }));
      await supabase.from('sales_reports').insert(salesRows);
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('pbs:monitoring-updated', { detail: { source: 'daily-report-revision', id: reportId } })
      );
    }

    return { report: updateRes.data } as T;
  }

  const salesRepUpdateMatch = pathname.match(/^\/api\/sales-rep\/reports\/(\d+)$/);
  if (salesRepUpdateMatch && method === 'PUT') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const reportId = Number(salesRepUpdateMatch[1]);
    const todayKey = getJakartaDateKey();

    const { data: existing, error: fetchErr } = await supabase
      .from('sales_rep_reports')
      .select('*')
      .eq('id', reportId)
      .single();
    if (fetchErr || !existing) throw new ApiError('Laporan Sales Rep tidak ditemukan.', 404);
    if (Number(existing.user_id) !== Number(user.id)) {
      throw new ApiError('Anda hanya dapat merevisi laporan milik Anda sendiri.', 403);
    }
    if (existing.date_key !== todayKey) {
      throw new ApiError('Revisi hanya diperbolehkan untuk laporan pada tanggal hari ini.', 403);
    }
    if (existing.is_locked) {
      throw new ApiError('Laporan sudah dikunci/final dan tidak dapat direvisi.', 403);
    }

    const {
      subType,
      transactionType,
      clientName,
      customerId,
      customerCode,
      customerPhone,
      customerAddress,
      areaId,
      subAreaId,
      offerNotes,
      offerStatus,
      followUpDate,
      items,
      outletName,
      outletAddress,
      outletOwner,
      outletPhone,
      outletType,
      outletPotential,
      formFilled,
      ktpCompleted,
      npwpCompleted,
      siupCompleted,
      registrationStatus,
      notes,
      fieldNotes,
      photos,
      lat,
      lng,
      accuracy,
    } = bodyObj || {};

    const nowIso = new Date().toISOString();
    const resolvedSubType = ['penawaran', 'po', 'noo'].includes(subType) ? subType : existing.sub_type;

    const [usersRes, areasRes, subAreasRes, roleOverrides] = await Promise.all([
      fetchAllSafeUsers(supabase),
      supabase.from('areas').select('*'),
      supabase.from('sub_areas').select('*, areas(code, name)'),
      loadUserRoleOverrides(supabase),
    ]);
    const rawUsersForScope = applyRoleOverridesToRawUsers(usersRes.data || [], roleOverrides);
    const scope = resolveSalesRepHierarchyScope(
      user,
      rawUsersForScope,
      areasRes.data || [],
      subAreasRes.data || []
    );
    if (!scope.hasScopeAccess) {
      throw new ApiError('Anda tidak memiliki cakupan Area atau tim bawahan untuk merevisi laporan ini.', 403);
    }

    const rawItems = Array.isArray(items) ? items : [];
    const productIds = Array.from(
      new Set(rawItems.map((i: any) => Number(i.productId)).filter((id: number) => Number.isInteger(id) && id > 0))
    );
    const prodMap = new Map<number, any>();
    if (productIds.length > 0) {
      const { data: prodRows } = await supabase.from('products').select('*').in('id', productIds);
      for (const p of prodRows || []) prodMap.set(Number(p.id), p);
    }

    const effectivePoCustomerId =
      customerId !== undefined ? customerId : existing.customer_id;
    if (
      resolvedSubType === 'po' &&
      (!effectivePoCustomerId ||
        !Number.isInteger(Number(effectivePoCustomerId)) ||
        Number(effectivePoCustomerId) <= 0)
    ) {
      throw new ApiError(
        'Purchase Order (PO) wajib memilih Customer / Toko yang terdaftar di Master Customer.',
        400
      );
    }

    let resolvedCustomer: any = null;
    if (effectivePoCustomerId) {
      const { data: cust } = await supabase
        .from('customers')
        .select('*, areas(name), sub_areas(name)')
        .eq('id', Number(effectivePoCustomerId))
        .maybeSingle();
      resolvedCustomer = cust;
      if (!resolvedCustomer) {
        throw new ApiError('Customer / toko tidak ditemukan.', 404);
      }
      if (
        resolvedSubType === 'po' &&
        resolvedCustomer.is_active === false &&
        Number(effectivePoCustomerId) !== Number(existing.customer_id || 0)
      ) {
        throw new ApiError(
          'Customer yang dipilih berstatus Nonaktif dan tidak dapat digunakan untuk PO.',
          400
        );
      }
      if (!scope.isCustomerInScope(resolvedCustomer)) {
        throw new ApiError(
          'Customer / toko yang dipilih berada di luar cakupan area & hirarki Anda.',
          403
        );
      }
    }

    const reqAreaId =
      areaId !== undefined && areaId !== null && areaId !== '' ? Number(areaId) : null;
    const reqSubAreaId =
      subAreaId !== undefined && subAreaId !== null && subAreaId !== '' ? Number(subAreaId) : null;

    if (reqAreaId !== null && Number.isInteger(reqAreaId) && reqAreaId > 0) {
      if (!scope.isAreaAllowed(reqAreaId)) {
        throw new ApiError('Area yang dipilih berada di luar cakupan hirarki Anda.', 403);
      }
      if (resolvedCustomer?.area_id && Number(resolvedCustomer.area_id) !== reqAreaId) {
        throw new ApiError('Area yang dipilih tidak sesuai dengan wilayah customer.', 400);
      }
    }
    if (reqSubAreaId !== null && Number.isInteger(reqSubAreaId) && reqSubAreaId > 0) {
      const subMeta = scope.subAreaById.get(reqSubAreaId);
      if (!subMeta) {
        throw new ApiError('Sub Area yang dipilih tidak ditemukan.', 400);
      }
      const parentAid =
        reqAreaId ??
        (resolvedCustomer?.area_id
          ? Number(resolvedCustomer.area_id)
          : Number(subMeta.area_id));
      if (Number(subMeta.area_id) !== parentAid) {
        throw new ApiError('Sub Area tidak sesuai dengan Area yang dipilih.', 400);
      }
      if (!scope.isSubAreaAllowed(reqSubAreaId, parentAid)) {
        throw new ApiError('Sub Area yang dipilih berada di luar cakupan hirarki Anda.', 403);
      }
    }

    const custAreaId = resolvedCustomer?.area_id ? Number(resolvedCustomer.area_id) : null;
    const custSubAreaId = resolvedCustomer?.sub_area_id ? Number(resolvedCustomer.sub_area_id) : null;
    const resolvedAreaId =
      custAreaId ?? reqAreaId ?? (existing.area_id ? Number(existing.area_id) : user.areaId ?? null);
    const resolvedAreaName =
      resolvedCustomer?.areas?.name ||
      (resolvedAreaId ? scope.areaById.get(resolvedAreaId)?.name : '') ||
      existing.area_name ||
      user.areaName ||
      '';
    const resolvedSubAreaId =
      custSubAreaId ??
      reqSubAreaId ??
      (reqAreaId && reqAreaId !== Number(existing.area_id || 0)
        ? null
        : existing.sub_area_id
        ? Number(existing.sub_area_id)
        : null);
    const resolvedSubAreaName =
      resolvedCustomer?.sub_areas?.name ||
      (resolvedSubAreaId ? scope.subAreaById.get(resolvedSubAreaId)?.name : '') ||
      (resolvedSubAreaId && resolvedSubAreaId === Number(existing.sub_area_id || 0)
        ? existing.sub_area_name || ''
        : '');

    const enrichedPoItems = rawItems
      .map((it: any) => {
        const pid = Number(it.productId || 0);
        const prod = prodMap.get(pid);
        const orderUnit = it.orderUnit === 'ctn' || it.orderUnit === 'dus' ? it.orderUnit : 'pack';
        const rawQty = Math.max(0, Math.round(Number(it.quantity || 0)));
        if (!pid || rawQty <= 0) return null;
        const packsPerCarton = prod?.packs_per_carton ? Number(prod.packs_per_carton) : null;
        const equivalentPacks =
          (orderUnit === 'ctn' || orderUnit === 'dus') && packsPerCarton && packsPerCarton > 0
            ? rawQty * packsPerCarton
            : rawQty;
        const unitPrice =
          it.unitPrice !== undefined && it.unitPrice !== null && it.unitPrice !== ''
            ? Math.max(0, Number(it.unitPrice))
            : Number(prod?.unit_price || 0);
        const totalAmount =
          it.totalAmount !== undefined && it.totalAmount !== null
            ? Math.max(0, Number(it.totalAmount))
            : equivalentPacks * unitPrice;
        return {
          productId: pid,
          productSku: it.productSku || prod?.sku || '',
          productName: it.productName || prod?.name || `Produk #${pid}`,
          productCategory: prod?.category || 'Umum',
          productUnit: it.productUnit || prod?.unit || 'pack',
          baseUnit: prod?.unit || 'pack',
          orderUnit,
          packsPerCarton,
          quantity: rawQty,
          equivalentPacks,
          gramasiGrams: prod?.gramasi_grams ?? null,
          unitPrice,
          totalAmount,
          transactionType: 'sell_in',
        };
      })
      .filter(Boolean) as any[];

    const poTotalQty = enrichedPoItems.reduce((s, i) => s + Number(i.equivalentPacks || i.quantity || 0), 0);
    const poTotalAmount = enrichedPoItems.reduce((s, i) => s + Number(i.totalAmount || 0), 0);

    const prevPhotosParsed = safeJsonParse<any[]>(existing.photos_json, []);
    const prevPhotoUrlByFilename = new Map<string, string>();
    for (const p of Array.isArray(prevPhotosParsed) ? prevPhotosParsed : []) {
      const fn = typeof p === 'string' ? p : String(p?.photoFilename || p?.filename || '').trim();
      const url = typeof p === 'object' ? String(p?.photoUrl || p?.photo_url || '').trim() : '';
      if (fn && url) prevPhotoUrlByFilename.set(fn, url);
    }

    const nextPhotos: Array<{ photoFilename: string; photoUrl?: string; capturedAt: string }> = [];
    if (Array.isArray(photos)) {
      for (const ph of photos) {
        if (ph?.existingFilename) {
          const fn = String(ph.existingFilename);
          const preservedUrl =
            (typeof ph.dataUrl === 'string' && /^https?:\/\//i.test(ph.dataUrl) ? ph.dataUrl : '') ||
            prevPhotoUrlByFilename.get(fn) ||
            '';
          nextPhotos.push({
            photoFilename: fn,
            ...(preservedUrl ? { photoUrl: preservedUrl } : {}),
            capturedAt: ph.capturedAt || existing.reported_at || nowIso,
          });
        } else if (typeof ph === 'string' && ph.startsWith('data:')) {
          const uploaded = await uploadDataUrlWithPublicUrl(ph, 'sales-rep-photos');
          nextPhotos.push({
            photoFilename: uploaded.storagePath,
            photoUrl: uploaded.publicUrl,
            capturedAt: nowIso,
          });
        } else if (typeof ph?.dataUrl === 'string' && ph.dataUrl.startsWith('data:')) {
          const uploaded = await uploadDataUrlWithPublicUrl(ph.dataUrl, 'sales-rep-photos');
          nextPhotos.push({
            photoFilename: uploaded.storagePath,
            photoUrl: uploaded.publicUrl,
            capturedAt: ph.capturedAt || nowIso,
          });
        } else if (ph?.photoFilename || ph?.filename) {
          const fn = String(ph.photoFilename || ph.filename);
          const preservedUrl = String(ph.photoUrl || prevPhotoUrlByFilename.get(fn) || '').trim();
          nextPhotos.push({
            photoFilename: fn,
            ...(preservedUrl ? { photoUrl: preservedUrl } : {}),
            capturedAt: ph.capturedAt || existing.reported_at || nowIso,
          });
        }
      }

      const retainedKeys = new Set<string>();
      for (const np of nextPhotos) {
        if (np.photoFilename) retainedKeys.add(np.photoFilename);
        if (np.photoUrl) retainedKeys.add(np.photoUrl);
      }
      const removedPaths = collectPhotosJsonPaths(existing.photos_json).filter(
        (p) => !retainedKeys.has(p)
      );
      if (removedPaths.length > 0) {
        await removeStoragePhotoPaths(supabase, removedPaths);
      }
    }

    const baseUpdate: Record<string, any> = {
      sub_type: resolvedSubType,
      transaction_type: transactionType || existing.transaction_type || 'sell_in',
      lat: lat !== undefined && lat !== null ? Number(lat) : existing.lat,
      lng: lng !== undefined && lng !== null ? Number(lng) : existing.lng,
      accuracy: accuracy !== undefined && accuracy !== null ? Number(accuracy) : existing.accuracy,
      client_name:
        resolvedSubType === 'po' && resolvedCustomer?.name
          ? resolvedCustomer.name
          : clientName !== undefined
          ? String(clientName)
          : existing.client_name,
      customer_id:
        customerId !== undefined
          ? customerId
            ? Number(customerId)
            : null
          : existing.customer_id,
      customer_code:
        customerCode !== undefined ? String(customerCode) : resolvedCustomer?.code ?? existing.customer_code,
      customer_phone:
        customerPhone !== undefined ? String(customerPhone) : resolvedCustomer?.phone ?? existing.customer_phone,
      customer_address:
        customerAddress !== undefined ? String(customerAddress) : resolvedCustomer?.address ?? existing.customer_address,
      customer_area_name: resolvedCustomer?.areas?.name ?? (resolvedAreaName || existing.customer_area_name),
      customer_sub_area_name:
        resolvedCustomer?.sub_areas?.name ?? (resolvedSubAreaName || existing.customer_sub_area_name),
      area_id: resolvedAreaId,
      area_name: resolvedAreaName,
      sub_area_id: resolvedSubAreaId,
      sub_area_name: resolvedSubAreaName,
      offer_notes: offerNotes !== undefined ? String(offerNotes) : existing.offer_notes,
      offer_status: offerStatus !== undefined ? String(offerStatus) : existing.offer_status,
      follow_up_date: followUpDate !== undefined ? String(followUpDate) : existing.follow_up_date,
      po_items_json: resolvedSubType === 'po' ? JSON.stringify(enrichedPoItems) : existing.po_items_json,
      po_total_qty: resolvedSubType === 'po' ? poTotalQty : existing.po_total_qty,
      po_total_amount: resolvedSubType === 'po' ? poTotalAmount : existing.po_total_amount,
      outlet_name: outletName !== undefined ? String(outletName) : existing.outlet_name,
      outlet_address: outletAddress !== undefined ? String(outletAddress) : existing.outlet_address,
      outlet_owner: outletOwner !== undefined ? String(outletOwner) : existing.outlet_owner,
      outlet_phone: outletPhone !== undefined ? String(outletPhone) : existing.outlet_phone,
      outlet_type: outletType !== undefined ? String(outletType) : existing.outlet_type,
      outlet_potential: outletPotential !== undefined ? String(outletPotential) : existing.outlet_potential,
      notes: notes !== undefined ? String(notes) : existing.notes,
      field_notes: fieldNotes !== undefined ? String(fieldNotes) : existing.field_notes,
      photos_json: Array.isArray(photos) ? JSON.stringify(nextPhotos) : existing.photos_json,
    };

    const existingNooLookup =
      resolvedSubType === 'noo'
        ? resolveNooChecklistFromRow(existing, (await loadNooMetaFallbackMap(supabase))[`sr:${reportId}`] || null)
        : null;

    const nooChecklistMeta: NooChecklistMeta = {
      formFilled: formFilled !== undefined ? Boolean(formFilled) : Boolean(existingNooLookup?.formFilled),
      ktpCompleted: ktpCompleted !== undefined ? Boolean(ktpCompleted) : Boolean(existingNooLookup?.ktpCompleted),
      npwpCompleted: npwpCompleted !== undefined ? Boolean(npwpCompleted) : Boolean(existingNooLookup?.npwpCompleted),
      siupCompleted: siupCompleted !== undefined ? Boolean(siupCompleted) : Boolean(existingNooLookup?.siupCompleted),
      registrationStatus:
        registrationStatus !== undefined
          ? normalizeNooRegistrationStatus(registrationStatus)
          : normalizeNooRegistrationStatus(existingNooLookup?.registrationStatus),
    };

    const nooUpdateCols: Record<string, any> =
      resolvedSubType === 'noo'
        ? {
            form_filled: nooChecklistMeta.formFilled,
            ktp_completed: nooChecklistMeta.ktpCompleted,
            npwp_completed: nooChecklistMeta.npwpCompleted,
            siup_completed: nooChecklistMeta.siupCompleted,
            registration_status: nooChecklistMeta.registrationStatus,
          }
        : {};

    let updateRes = await supabase
      .from('sales_rep_reports')
      .update({ ...baseUpdate, ...nooUpdateCols, is_revised: true, updated_at: nowIso })
      .eq('id', reportId)
      .eq('user_id', user.id)
      .select()
      .single();

    let usedNooColumnFallback = false;
    if (
      updateRes.error &&
      isMissingColumnOrSchemaCacheError(updateRes.error, [
        'is_revised',
        'updated_at',
        'is_locked',
        'form_filled',
        'ktp_completed',
        'npwp_completed',
        'siup_completed',
        'registration_status',
      ])
    ) {
      usedNooColumnFallback = resolvedSubType === 'noo';
      // Try keeping NOO columns without revision columns first, then fallback to baseUpdate
      if (resolvedSubType === 'noo') {
        const retryWithNoo = await supabase
          .from('sales_rep_reports')
          .update({ ...baseUpdate, ...nooUpdateCols })
          .eq('id', reportId)
          .eq('user_id', user.id)
          .select()
          .single();
        if (!retryWithNoo.error) {
          updateRes = retryWithNoo;
          usedNooColumnFallback = false;
        } else if (
          isMissingColumnOrSchemaCacheError(retryWithNoo.error, [
            'form_filled',
            'ktp_completed',
            'npwp_completed',
            'siup_completed',
            'registration_status',
          ])
        ) {
          updateRes = await supabase
            .from('sales_rep_reports')
            .update(baseUpdate)
            .eq('id', reportId)
            .eq('user_id', user.id)
            .select()
            .single();
        } else {
          updateRes = retryWithNoo;
        }
      } else {
        updateRes = await supabase
          .from('sales_rep_reports')
          .update(baseUpdate)
          .eq('id', reportId)
          .eq('user_id', user.id)
          .select()
          .single();
      }
    }
    if (updateRes.error) throw new ApiError(updateRes.error.message, 400);

    if (resolvedSubType === 'noo' && String(baseUpdate.outlet_name || '').trim()) {
      const parsedPhotos = safeJsonParse<any[]>(baseUpdate.photos_json, []);
      const firstPhotoFilename = String(parsedPhotos[0]?.photoFilename || parsedPhotos[0]?.filename || '').trim();
      const firstPhotoUrl =
        String(parsedPhotos[0]?.photoUrl || parsedPhotos[0]?.photo_url || '').trim() ||
        (firstPhotoFilename ? resolveStorageUrl(firstPhotoFilename) : '');
      let savedNooId: number | null = null;
      try {
        const upserted = await upsertNooOutletSafe(supabase, {
          outletName: String(baseUpdate.outlet_name || '').trim(),
          outletAddress: String(baseUpdate.outlet_address || '').trim(),
          outletOwner: String(baseUpdate.outlet_owner || '').trim(),
          outletPhone: String(baseUpdate.outlet_phone || '').trim(),
          outletType: String(baseUpdate.outlet_type || '').trim(),
          outletPotential: String(baseUpdate.outlet_potential || '').trim(),
          areaId: resolvedAreaId,
          areaName: resolvedAreaName,
          subAreaId: resolvedSubAreaId,
          subAreaName: resolvedSubAreaName,
          lat: baseUpdate.lat !== undefined && baseUpdate.lat !== null ? Number(baseUpdate.lat) : null,
          lng: baseUpdate.lng !== undefined && baseUpdate.lng !== null ? Number(baseUpdate.lng) : null,
          accuracy: baseUpdate.accuracy !== undefined && baseUpdate.accuracy !== null ? Number(baseUpdate.accuracy) : null,
          formFilled: nooChecklistMeta.formFilled,
          ktpCompleted: nooChecklistMeta.ktpCompleted,
          npwpCompleted: nooChecklistMeta.npwpCompleted,
          siupCompleted: nooChecklistMeta.siupCompleted,
          registrationStatus: nooChecklistMeta.registrationStatus,
          notes: String(baseUpdate.notes || '').trim(),
          fieldNotes: String(baseUpdate.field_notes || '').trim(),
          photoFilename: firstPhotoFilename,
          photoUrl: firstPhotoUrl,
          salesRepReportId: reportId,
          createdByUserId: Number(user.id),
          createdByName: user.fullName || '',
          updatedByUserId: Number(user.id),
          updatedByName: user.fullName || '',
          dateKey: existing.date_key || todayKey,
          timestampIso: nowIso,
        });
        savedNooId = upserted.outlet.id;
      } catch {
        // Non-fatal fallback
      }
      if (usedNooColumnFallback) {
        await saveNooMetaFallbackEntry(
          supabase,
          [`sr:${reportId}`, savedNooId ? `noo:${savedNooId}` : ''],
          nooChecklistMeta
        );
      }
    }

    // Sync sales_reports for PO reports using the immutable reported_at timestamp
    if (existing.sub_type === 'po' || resolvedSubType === 'po') {
      await supabase
        .from('sales_reports')
        .delete()
        .eq('user_id', user.id)
        .eq('date_key', existing.date_key)
        .eq('source_type', 'sales_rep_po')
        .eq('reported_at', existing.reported_at);

      if (resolvedSubType === 'po' && enrichedPoItems.length > 0) {
        const salesRows = enrichedPoItems.map((it) => ({
          user_id: user.id,
          product_id: it.productId,
          product_sku: it.productSku,
          product_name: it.productName,
          product_category: it.productCategory || 'Umum',
          product_unit: it.productUnit || 'pack',
          quantity: it.equivalentPacks,
          order_unit: it.orderUnit,
          order_qty: it.quantity,
          unit_price: it.unitPrice,
          applied_unit_price: it.unitPrice,
          total_amount: it.totalAmount,
          client_name: baseUpdate.client_name || '',
          notes: baseUpdate.notes || '',
          date_key: existing.date_key,
          source_type: 'sales_rep_po',
          transaction_type: 'sell_in',
          area_id: resolvedAreaId,
          area_name: resolvedAreaName,
          sub_area_id: resolvedSubAreaId,
          sub_area_name: resolvedSubAreaName,
          reported_at: existing.reported_at,
        }));
        await supabase.from('sales_reports').insert(salesRows);
      }
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('pbs:monitoring-updated', { detail: { source: 'sales-rep-revision', id: reportId } })
      );
    }

    return { report: updateRes.data } as T;
  }

  const collectorUpdateMatch = pathname.match(/^\/api\/collector\/reports\/(\d+)$/);
  if (collectorUpdateMatch && method === 'PUT') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const reportId = Number(collectorUpdateMatch[1]);
    const todayKey = getJakartaDateKey();

    const { data: existing, error: fetchErr } = await supabase
      .from('collection_reports')
      .select('*')
      .eq('id', reportId)
      .single();
    if (fetchErr || !existing) throw new ApiError('Laporan kolektor tidak ditemukan.', 404);
    if (Number(existing.user_id) !== Number(user.id)) {
      throw new ApiError('Anda hanya dapat merevisi laporan milik Anda sendiri.', 403);
    }
    if (existing.date_key !== todayKey) {
      throw new ApiError('Revisi hanya diperbolehkan untuk laporan pada tanggal hari ini.', 403);
    }
    if (existing.is_locked) {
      throw new ApiError('Laporan sudah dikunci/final dan tidak dapat direvisi.', 403);
    }

    const {
      visitStatus,
      collectedAmount,
      paymentMethod,
      promiseDate,
      reason,
      notes,
      fieldNotes,
      photoBase64,
      photoDataUrl,
      keepExistingPhoto,
      lat,
      lng,
      accuracy,
    } = bodyObj || {};

    const allowedStatuses = ['Bayar Lunas', 'Bayar Sebagian', 'Janji Bayar', 'Toko Tutup', 'Gagal Tagih'];
    const resolvedStatus = allowedStatuses.includes(visitStatus) ? visitStatus : existing.visit_status;
    const allowedMethods = ['Tunai', 'Transfer', 'Giro', 'QRIS'];
    const resolvedMethod = allowedMethods.includes(paymentMethod) ? paymentMethod : existing.payment_method;

    const oldCollected = Math.max(0, Math.round(Number(existing.collected_amount || 0)));
    const newCollected =
      resolvedStatus === 'Janji Bayar' || resolvedStatus === 'Toko Tutup' || resolvedStatus === 'Gagal Tagih'
        ? 0
        : Math.max(0, Math.round(Number(collectedAmount ?? oldCollected)));

    const nowIso = new Date().toISOString();

    // Adjust invoice balance cleanly using delta from previous report submission
    const { data: inv } = await supabase
      .from('invoices')
      .select('*')
      .eq('id', Number(existing.invoice_id))
      .single();

    let updatedRemaining = Math.max(0, Number(existing.invoice_total || 0) - newCollected);
    if (inv) {
      const totalInv = Number(inv.total_amount || 0);
      const paidWithoutThisReport = Math.max(0, Number(inv.paid_amount || 0) - oldCollected);
      const maxCollectible = Math.max(0, totalInv - paidWithoutThisReport);
      if (newCollected > maxCollectible) {
        throw new ApiError(
          `Nominal tertagih tidak boleh melebihi sisa tagihan faktur (maks Rp ${maxCollectible.toLocaleString('id-ID')}).`,
          400
        );
      }
      const nextPaid = Math.min(totalInv, paidWithoutThisReport + newCollected);
      const nextRem = Math.max(0, totalInv - nextPaid);
      const nextInvStatus = nextRem === 0 ? 'Lunas' : nextPaid > 0 ? 'Sebagian' : 'Belum Lunas';
      updatedRemaining = nextRem;

      await supabase
        .from('invoices')
        .update({
          paid_amount: nextPaid,
          remaining_amount: nextRem,
          status: nextInvStatus,
          updated_at: nowIso,
        })
        .eq('id', Number(existing.invoice_id));
    }

    const prevFilename = String(existing.photo_filename || '').trim();
    let nextFilename = prevFilename;
    const rawPhoto = photoBase64 || photoDataUrl || '';
    if (rawPhoto && String(rawPhoto).startsWith('data:')) {
      const uploaded = await uploadDataUrlWithPublicUrl(rawPhoto, 'collection-photos');
      nextFilename = uploaded.dbFilename;
      if (prevFilename && prevFilename !== nextFilename) {
        await removeStoragePhotoPaths(supabase, [prevFilename]);
      }
    } else if (keepExistingPhoto === false) {
      nextFilename = '';
      if (prevFilename) {
        await removeStoragePhotoPaths(supabase, [prevFilename]);
      }
    }

    const baseUpdate: Record<string, any> = {
      visit_status: resolvedStatus,
      collected_amount: newCollected,
      remaining_amount: updatedRemaining,
      payment_method: resolvedMethod,
      promise_date: promiseDate !== undefined ? String(promiseDate) : existing.promise_date,
      reason: reason !== undefined ? String(reason) : existing.reason,
      notes: notes !== undefined ? String(notes) : existing.notes,
      field_notes: fieldNotes !== undefined ? String(fieldNotes) : existing.field_notes,
      photo_filename: nextFilename,
      lat: lat !== undefined && lat !== null ? Number(lat) : existing.lat,
      lng: lng !== undefined && lng !== null ? Number(lng) : existing.lng,
      accuracy: accuracy !== undefined && accuracy !== null ? Number(accuracy) : existing.accuracy,
    };

    let updateRes = await supabase
      .from('collection_reports')
      .update({ ...baseUpdate, is_revised: true, updated_at: nowIso })
      .eq('id', reportId)
      .eq('user_id', user.id)
      .select()
      .single();

    if (
      updateRes.error &&
      isMissingColumnOrSchemaCacheError(updateRes.error, ['is_revised', 'updated_at', 'is_locked'])
    ) {
      updateRes = await supabase
        .from('collection_reports')
        .update(baseUpdate)
        .eq('id', reportId)
        .eq('user_id', user.id)
        .select()
        .single();
    }
    if (updateRes.error) throw new ApiError(updateRes.error.message, 400);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('pbs:monitoring-updated', { detail: { source: 'collector-revision', id: reportId } })
      );
    }

    return { report: updateRes.data } as T;
  }

  const absenceUpdateMatch = pathname.match(/^\/api\/absence-reports\/(\d+)$/);
  if (absenceUpdateMatch && method === 'PUT') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const reportId = Number(absenceUpdateMatch[1]);
    const todayKey = getJakartaDateKey();

    const { data: existing, error: fetchErr } = await supabase
      .from('absence_reports')
      .select('*')
      .eq('id', reportId)
      .single();
    if (fetchErr || !existing) throw new ApiError('Catatan tidak masuk tidak ditemukan.', 404);
    if (Number(existing.user_id) !== Number(user.id)) {
      throw new ApiError('Anda hanya dapat merevisi catatan milik Anda sendiri.', 403);
    }
    if (existing.date_key !== todayKey) {
      throw new ApiError('Revisi hanya diperbolehkan untuk laporan pada tanggal hari ini.', 403);
    }
    if (existing.is_locked) {
      throw new ApiError('Laporan sudah dikunci/final dan tidak dapat direvisi.', 403);
    }

    const existingApprovalMap = await loadAbsenceApprovalMetaMap(supabase);
    const existingApproval = resolveAbsenceApprovalFromRow(
      existing,
      existingApprovalMap[String(reportId)] || null
    );
    if (existingApproval.approvalStatus === 'approved') {
      throw new ApiError(
        'Pengajuan Sakit/Izin yang sudah disetujui atasan tidak dapat direvisi.',
        403
      );
    }

    const {
      absenceType,
      startDate,
      endDate,
      reason,
      fieldNotes,
      photoBase64,
      photoDataUrl,
      keepExistingPhoto,
      lat,
      lng,
      accuracy,
    } = bodyObj || {};

    const allowedTypes = ['Libur', 'Sakit', 'Izin', 'Cuti'];
    const resolvedType = allowedTypes.includes(absenceType) ? absenceType : existing.absence_type;
    const resolvedStart = startDate || existing.start_date;
    const resolvedEnd = endDate || existing.end_date;
    if (resolvedEnd < resolvedStart) {
      throw new ApiError('Tanggal selesai tidak boleh lebih awal dari tanggal mulai.', 400);
    }
    const resolvedReason = reason !== undefined ? String(reason).trim() : existing.reason;
    if (resolvedReason.length < 2) {
      throw new ApiError('Keterangan / alasan tidak masuk kerja wajib diisi.', 400);
    }

    const prevFilename = String(existing.photo_filename || '').trim();
    let nextFilename = prevFilename;
    const rawPhoto = photoBase64 || photoDataUrl || '';
    if (rawPhoto && String(rawPhoto).startsWith('data:')) {
      const uploaded = await uploadDataUrlWithPublicUrl(rawPhoto, 'absence-photos');
      nextFilename = uploaded.dbFilename;
      if (prevFilename && prevFilename !== nextFilename) {
        await removeStoragePhotoPaths(supabase, [prevFilename]);
      }
    } else if (keepExistingPhoto === false) {
      nextFilename = '';
      if (prevFilename) {
        await removeStoragePhotoPaths(supabase, [prevFilename]);
      }
    }

    const nowIso = new Date().toISOString();
    const nextApprovalStatus: AbsenceApprovalStatus = requiresAbsenceApproval(resolvedType)
      ? 'pending'
      : 'not_required';
    const baseUpdate: Record<string, any> = {
      absence_type: resolvedType,
      start_date: resolvedStart,
      end_date: resolvedEnd,
      reason: resolvedReason,
      field_notes: fieldNotes !== undefined ? String(fieldNotes).trim() : existing.field_notes,
      photo_filename: nextFilename,
      lat: lat !== undefined && lat !== null ? Number(lat) : existing.lat,
      lng: lng !== undefined && lng !== null ? Number(lng) : existing.lng,
      accuracy: accuracy !== undefined && accuracy !== null ? Number(accuracy) : existing.accuracy,
    };

    const approvalResetPatch = {
      approval_status: nextApprovalStatus,
      approval_note: '',
      approved_by: null,
      approved_by_name: '',
      approved_at: null,
    };

    let updateRes = await supabase
      .from('absence_reports')
      .update({ ...baseUpdate, ...approvalResetPatch, is_revised: true, updated_at: nowIso })
      .eq('id', reportId)
      .eq('user_id', user.id)
      .select()
      .single();

    if (
      updateRes.error &&
      isMissingColumnOrSchemaCacheError(updateRes.error, [
        'is_revised',
        'updated_at',
        'is_locked',
        'approval_status',
        'approval_note',
        'approved_by',
        'approved_by_name',
        'approved_at',
      ])
    ) {
      updateRes = await supabase
        .from('absence_reports')
        .update({ ...baseUpdate, is_revised: true, updated_at: nowIso })
        .eq('id', reportId)
        .eq('user_id', user.id)
        .select()
        .single();
      if (
        updateRes.error &&
        isMissingColumnOrSchemaCacheError(updateRes.error, ['is_revised', 'updated_at', 'is_locked'])
      ) {
        updateRes = await supabase
          .from('absence_reports')
          .update(baseUpdate)
          .eq('id', reportId)
          .eq('user_id', user.id)
          .select()
          .single();
      }
    }
    if (updateRes.error) throw new ApiError(updateRes.error.message, 400);

    await saveAbsenceApprovalMetaEntry(supabase, reportId, {
      approvalStatus: nextApprovalStatus,
      approvalNote: '',
      approvedBy: null,
      approvedByName: null,
      approvedAt: null,
    });

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('pbs:monitoring-updated', { detail: { source: 'absence-revision', id: reportId } })
      );
    }

    return {
      report: {
        ...updateRes.data,
        approvalStatus: nextApprovalStatus,
      },
    } as T;
  }

  // 15C. PERSETUJUAN (APPROVAL) ATASAN UNTUK SAKIT & IZIN
  const absenceApprovalMatch = pathname.match(/^\/api\/absence-reports\/(\d+)\/approval$/);
  if (absenceApprovalMatch && (method === 'POST' || method === 'PUT')) {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    const reportId = Number(absenceApprovalMatch[1]);
    if (!Number.isInteger(reportId) || reportId <= 0) {
      throw new ApiError('ID pengajuan tidak valid.', 400);
    }

    const rawDecision = String(bodyObj?.decision || bodyObj?.status || '').trim().toLowerCase();
    if (rawDecision !== 'approved' && rawDecision !== 'rejected') {
      throw new ApiError('Keputusan persetujuan harus berupa "approved" atau "rejected".', 400);
    }
    const decision: 'approved' | 'rejected' = rawDecision;
    const note = String(bodyObj?.note || bodyObj?.approvalNote || '').trim().slice(0, 500);
    if (decision === 'rejected' && note.length < 3) {
      throw new ApiError('Alasan penolakan wajib diisi minimal 3 karakter.', 400);
    }

    const [reportRes, usersRes, areasRes] = await Promise.all([
      supabase.from('absence_reports').select('*').eq('id', reportId).maybeSingle(),
      fetchAllSafeUsers(supabase),
      supabase.from('areas').select('id, code, name, is_active'),
    ]);

    if (reportRes.error || !reportRes.data) {
      throw new ApiError('Catatan ketidakhadiran tidak ditemukan.', 404);
    }
    const existing = reportRes.data;
    if (!requiresAbsenceApproval(existing.absence_type)) {
      throw new ApiError(
        `Alur persetujuan atasan hanya berlaku untuk pengajuan Sakit dan Izin (bukan ${existing.absence_type}).`,
        400
      );
    }

    const roleOverridesAbs = await loadUserRoleOverrides(supabase);
    const rawUsers = applyRoleOverridesToRawUsers(usersRes.data || [], roleOverridesAbs);
    const areaMap = new Map<number, any>((areasRes.data || []).map((a: any) => [Number(a.id), a]));
    const targetUserRow = rawUsers.find((u: any) => Number(u.id) === Number(existing.user_id));
    const { manageableUserIdSet } = resolveScopedUsersForTargets(viewer, rawUsers, areaMap);

    const authorized = canViewerApproveAbsenceReport(
      viewer,
      Number(existing.user_id),
      targetUserRow?.role || 'Karyawan',
      manageableUserIdSet,
      existing.absence_type
    );
    if (!authorized) {
      throw new ApiError(
        'Akses ditolak. Hanya atasan berwenang / koordinator / HRD / Super Admin yang dapat memproses pengajuan ini.',
        403
      );
    }

    const nowIso = new Date().toISOString();
    const approverName = viewer.fullName || viewer.role || 'Atasan';
    const approvalMeta: AbsenceApprovalMeta = {
      approvalStatus: decision,
      approvalNote: note,
      approvedBy: Number(viewer.id),
      approvedByName: approverName,
      approvedAt: nowIso,
    };

    let usedFallbackOnly = false;
    const updRes = await supabase
      .from('absence_reports')
      .update({
        approval_status: decision,
        approval_note: note,
        approved_by: Number(viewer.id),
        approved_by_name: approverName,
        approved_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', reportId)
      .select()
      .single();

    if (updRes.error) {
      if (
        isMissingColumnOrSchemaCacheError(updRes.error, [
          'approval_status',
          'approval_note',
          'approved_by',
          'approved_by_name',
          'approved_at',
          'updated_at',
        ])
      ) {
        usedFallbackOnly = true;
      } else {
        throw new ApiError(updRes.error.message, 400);
      }
    }

    await saveAbsenceApprovalMetaEntry(supabase, reportId, approvalMeta);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('pbs:monitoring-updated', {
          detail: { source: 'absence-approval', id: reportId, decision },
        })
      );
    }

    return {
      ok: true,
      reportId,
      ...approvalMeta,
      usedFallbackStorage: usedFallbackOnly,
    } as T;
  }

  // 15D. LEADER / SPV TEAM OVERVIEW (DOWNLINE + APPROVAL SAKIT/IZIN)
  if (pathname === '/api/leader/team-overview' && method === 'GET') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    if (getRoleRank(viewer.role) < 2) {
      throw new ApiError('Akses ditolak. Khusus Leader/SPV atau manajemen.', 403);
    }

    const todayKey = getJakartaDateKey();
    const [
      usersRes,
      areasRes,
      attRes,
      salesRes,
      dailyRes,
      salesRepRes,
      colRes,
      absRes,
      attchRes,
      settingsRes,
    ] = await Promise.all([
      fetchAllSafeUsers(supabase),
      supabase.from('areas').select('id, code, name, is_active'),
      supabase
        .from('attendance_visits')
        .select('*')
        .eq('date_key', todayKey)
        .order('captured_at', { ascending: false }),
      supabase
        .from('sales_reports')
        .select('*')
        .eq('date_key', todayKey)
        .order('reported_at', { ascending: false }),
      supabase
        .from('daily_reports')
        .select('*, daily_report_photos(*)')
        .eq('date_key', todayKey)
        .order('reported_at', { ascending: false }),
      supabase
        .from('sales_rep_reports')
        .select('*')
        .eq('date_key', todayKey)
        .order('reported_at', { ascending: false }),
      supabase
        .from('collection_reports')
        .select('*')
        .eq('date_key', todayKey)
        .order('visited_at', { ascending: false }),
      supabase
        .from('absence_reports')
        .select('*')
        .or(`date_key.eq.${todayKey},and(start_date.lte.${todayKey},end_date.gte.${todayKey})`)
        .order('submitted_at', { ascending: false }),
      supabase.from('report_attachments').select('*').order('created_at', { ascending: false }),
      supabase.from('app_settings').select('key, value'),
    ]);

    const settingsMap = new Map<string, string>(
      (settingsRes.data || []).map((s: any) => [s.key, s.value])
    );
    const roleOverridesTeam = parseUserRoleOverrides(
      settingsMap.get(USER_ROLE_OVERRIDES_SETTINGS_KEY)
    );
    const rawUsers = applyRoleOverridesToRawUsers(usersRes.data || [], roleOverridesTeam);
    const areaMap = new Map<number, any>((areasRes.data || []).map((a: any) => [Number(a.id), a]));
    const { manageableSubordinates, manageableUserIdSet, leaderAreaMissing } =
      resolveScopedUsersForTargets(viewer, rawUsers, areaMap);
    const absenceApprovalMetaMap = parseAbsenceApprovalMetaFromSettings(
      settingsMap.get(ABSENCE_APPROVAL_META_SETTINGS_KEY)
    );
    const attachmentsByTarget = new Map<string, any[]>();
    for (const att of attchRes.data || []) {
      const k = `${att.target_type}:${att.target_id}`;
      const list = attachmentsByTarget.get(k) || [];
      list.push({
        id: Number(att.id),
        targetType: att.target_type,
        targetId: Number(att.target_id),
        photoFilename: att.photo_filename || '',
        photoUrl: resolveStorageUrl(att.photo_filename || ''),
        note: att.note || '',
        uploadedByName: att.uploaded_by_name || 'Admin',
        createdAt: att.created_at || '',
      });
      attachmentsByTarget.set(k, list);
    }

    const rawUserById = new Map<number, any>(rawUsers.map((u: any) => [Number(u.id), u]));
    const leaderChecklistMap = await loadSpgSmdChecklistMap();

    const team = manageableSubordinates.map((sub) => {
      const uid = Number(sub.id);
      const rawU = rawUserById.get(uid);
      const userVisits = (attRes.data || [])
        .filter((v: any) => Number(v.user_id) === uid)
        .map((v: any) => {
          const rawClientName = String(v.client_name || '').trim();
          return {
            id: Number(v.id),
            recordType: v.record_type,
            clientName:
              rawClientName ||
              (v.record_type === 'check_in'
                ? 'Absen Masuk Lapangan'
                : v.record_type === 'check_out'
                ? 'Absen Pulang Lapangan'
                : ''),
            visitStatus: v.visit_status || '',
          notes: v.notes || '',
          lat: Number(v.lat || 0),
          lng: Number(v.lng || 0),
          photoUrl: v.photo_url || resolveStorageUrl(v.photo_filename || ''),
          adminAttachments: attachmentsByTarget.get(`attendance:${v.id}`) || [],
          capturedAt: v.captured_at,
        };
        });
      const checkInRec = userVisits.find((v: any) => v.recordType === 'check_in');
      const checkOutRec = userVisits.find((v: any) => v.recordType === 'check_out');

      const userSales = (salesRes.data || [])
        .filter((s: any) => Number(s.user_id) === uid)
        .map((s: any) => ({
          id: Number(s.id),
          productName: s.product_name || '',
          productUnit: s.product_unit || 'pack',
          quantity: Number(s.quantity || 0),
          orderUnit: s.order_unit || '',
          orderQty: s.order_qty ?? null,
          packsPerCarton: s.packs_per_carton ?? null,
          gramasiGrams: s.gramasi_grams ?? null,
          totalAmount: Number(s.total_amount || 0),
          clientName: s.client_name || '',
          reportedAt: s.reported_at,
          transactionType: s.transaction_type || 'sell_in',
        }));

      const userDaily = (dailyRes.data || [])
        .filter((d: any) => Number(d.user_id) === uid)
        .map((d: any) => ({
          id: Number(d.id),
          userId: uid,
          userName: sub.fullName,
          reportType: d.report_type,
          transactionType: d.transaction_type || 'sell_out',
          dateKey: d.date_key,
          lat: d.lat !== null && d.lat !== undefined ? Number(d.lat) : null,
          lng: d.lng !== null && d.lng !== undefined ? Number(d.lng) : null,
          accuracy: d.accuracy !== null && d.accuracy !== undefined ? Number(d.accuracy) : null,
          clientName: d.client_name || '',
          visitStatus: d.visit_status || '',
          offerNotes: d.offer_notes || '',
          notes: d.notes || '',
          fieldNotes: d.field_notes || '',
          eventName: d.event_name || '',
          targetSalesAmount: Number(d.target_sales_amount || 0),
          realizedSalesAmount: Number(d.realized_sales_amount || 0),
          targetVisitors: Number(d.target_visitors || 0),
          realizedVisitors: Number(d.realized_visitors || 0),
          expenses: safeJsonParse<any[]>(d.expenses_json, []),
          totalExpense: Number(d.total_expense || 0),
          obstacles: d.obstacles || '',
          suggestions: d.suggestions || '',
          totalQty: Number(d.total_qty || 0),
          totalSalesAmount: Number(d.total_sales_amount || 0),
          salesItems: safeJsonParse<any[]>(d.sales_items_json, []),
          photos: (d.daily_report_photos || []).map((p: any) => ({
            id: Number(p.id),
            photoKind: p.photo_kind || 'activity',
            photoFilename: p.photo_filename || '',
            photoUrl: resolveStorageUrl(p.photo_filename || ''),
            capturedAt: p.captured_at || d.reported_at,
          })),
          adminAttachments: attachmentsByTarget.get(`daily_report:${d.id}`) || [],
          spgSmdChecklist: resolveSpgSmdChecklistFromRow(d, leaderChecklistMap),
          reportedAt: d.reported_at,
        }));

      const userSalesRep = (salesRepRes.data || [])
        .filter((sr: any) => Number(sr.user_id) === uid)
        .map((sr: any) => {
          const leaderName = rawU?.leader_id
            ? rawUserById.get(Number(rawU.leader_id))?.full_name || null
            : null;
          return {
            id: Number(sr.id),
            userId: uid,
            userName: sub.fullName,
            userRole: sub.role,
            employeeCategory: sub.employeeCategory,
            leaderName,
            areaId: sr.area_id ? Number(sr.area_id) : sub.areaId || null,
            areaName: sr.area_name || sub.areaName || null,
            subAreaId: sr.sub_area_id ? Number(sr.sub_area_id) : rawU?.sub_area_id ? Number(rawU.sub_area_id) : null,
            subAreaName: sr.sub_area_name || rawU?.sub_area_name || null,
            subType: sr.sub_type,
            transactionType: sr.transaction_type || 'sell_in',
            dateKey: sr.date_key,
            lat: sr.lat !== null && sr.lat !== undefined ? Number(sr.lat) : null,
            lng: sr.lng !== null && sr.lng !== undefined ? Number(sr.lng) : null,
            accuracy: sr.accuracy !== null && sr.accuracy !== undefined ? Number(sr.accuracy) : null,
            clientName: sr.client_name || '',
            customerId: sr.customer_id ? Number(sr.customer_id) : null,
            customerCode: sr.customer_code || '',
            customerPhone: sr.customer_phone || '',
            customerAddress: sr.customer_address || '',
            customerAreaName: sr.customer_area_name || '',
            customerSubAreaName: sr.customer_sub_area_name || '',
            offerNotes: sr.offer_notes || '',
            offerStatus: sr.offer_status || '',
            followUpDate: sr.follow_up_date || '',
            poItems: safeJsonParse<any[]>(sr.po_items_json, []),
            poTotalQty: Number(sr.po_total_qty || 0),
            poTotalAmount: Number(sr.po_total_amount || 0),
            outletName: sr.outlet_name || '',
            outletAddress: sr.outlet_address || '',
            outletOwner: sr.outlet_owner || '',
            outletPhone: sr.outlet_phone || '',
            outletType: sr.outlet_type || '',
            outletPotential: sr.outlet_potential || '',
            notes: sr.notes || '',
            fieldNotes: sr.field_notes || '',
            photos: safeJsonParse<any[]>(sr.photos_json, [])
              .map((ph: any) => {
                const fn = typeof ph === 'string' ? ph : ph?.photoFilename || ph?.filename || '';
                const explicitUrl = typeof ph === 'object' ? String(ph?.photoUrl || '').trim() : '';
                const resolvedUrl = /^https?:\/\//i.test(explicitUrl) ? explicitUrl : resolveStorageUrl(fn);
                return { photoFilename: fn, photoUrl: resolvedUrl, capturedAt: sr.reported_at };
              })
              .filter((p) => Boolean(p.photoUrl)),
            adminAttachments: attachmentsByTarget.get(`sales_rep:${sr.id}`) || [],
            reportedAt: sr.reported_at,
          };
        });

      const userCollections = (colRes.data || [])
        .filter((cr: any) => Number(cr.user_id) === uid)
        .map((cr: any) => ({
          id: Number(cr.id),
          userId: uid,
          userName: sub.fullName,
          customerId: Number(cr.customer_id),
          customerName: cr.customer_name || '',
          invoiceId: Number(cr.invoice_id),
          invoiceNumber: cr.invoice_number || '',
          invoiceTotal: Number(cr.invoice_total || 0),
          visitStatus: cr.visit_status,
          collectedAmount: Number(cr.collected_amount || 0),
          remainingAmount: Number(cr.remaining_amount || 0),
          paymentMethod: cr.payment_method,
          promiseDate: cr.promise_date || '',
          reason: cr.reason || '',
          notes: cr.notes || '',
          fieldNotes: cr.field_notes || '',
          lat: cr.lat !== null && cr.lat !== undefined ? Number(cr.lat) : null,
          lng: cr.lng !== null && cr.lng !== undefined ? Number(cr.lng) : null,
          accuracy: cr.accuracy !== null && cr.accuracy !== undefined ? Number(cr.accuracy) : null,
          photoFilename: cr.photo_filename || '',
          photoUrl: resolveStorageUrl(cr.photo_filename || ''),
          adminAttachments: attachmentsByTarget.get(`collection:${cr.id}`) || [],
          dateKey: cr.date_key,
          visitedAt: cr.visited_at,
        }));

      const userAbsences = (absRes.data || [])
        .filter((ab: any) => Number(ab.user_id) === uid)
        .map((ab: any) => {
          const approval = resolveAbsenceApprovalFromRow(
            ab,
            absenceApprovalMetaMap[String(ab.id)] || null
          );
          const canApprove = canViewerApproveAbsenceReport(
            viewer,
            uid,
            sub.role,
            manageableUserIdSet,
            ab.absence_type
          );
          return {
            id: Number(ab.id),
            userId: uid,
            userName: sub.fullName,
            userPhone: sub.phone,
            userRole: sub.role,
            employeeCategory: sub.employeeCategory,
            areaId: ab.area_id ? Number(ab.area_id) : sub.areaId,
            areaName: ab.area_name || sub.areaName,
            subAreaId: ab.sub_area_id
              ? Number(ab.sub_area_id)
              : rawU?.sub_area_id
              ? Number(rawU.sub_area_id)
              : null,
            subAreaName: ab.sub_area_name || rawU?.sub_area_name || '',
            absenceType: ab.absence_type,
            startDate: ab.start_date,
            endDate: ab.end_date,
            reason: ab.reason || '',
            fieldNotes: ab.field_notes || '',
            lat: ab.lat !== null && ab.lat !== undefined ? Number(ab.lat) : null,
            lng: ab.lng !== null && ab.lng !== undefined ? Number(ab.lng) : null,
            accuracy: ab.accuracy !== null && ab.accuracy !== undefined ? Number(ab.accuracy) : null,
            photoFilename: ab.photo_filename || '',
            photoUrl: resolveStorageUrl(ab.photo_filename || ''),
            adminAttachments: attachmentsByTarget.get(`absence:${ab.id}`) || [],
            dateKey: ab.date_key,
            submittedAt: ab.submitted_at,
            isRevised: Boolean(ab.is_revised),
            isLocked: Boolean(ab.is_locked),
            updatedAt: ab.updated_at || null,
            approvalStatus: approval.approvalStatus,
            approvalNote: approval.approvalNote,
            approvedBy: approval.approvedBy,
            approvedByName: approval.approvedByName,
            approvedAt: approval.approvedAt,
            canApprove,
          };
        });

      const totalSalesAmount = userSales.reduce((s: number, it: any) => s + Number(it.totalAmount || 0), 0);
      const totalSalesQty = userSales.reduce((s: number, it: any) => s + Number(it.quantity || 0), 0);

      return {
        id: uid,
        fullName: sub.fullName,
        phone: sub.phone,
        role: sub.role,
        employeeCategory: sub.employeeCategory,
        areaId: sub.areaId,
        areaName: sub.areaName,
        lastLat: rawU?.last_lat !== null && rawU?.last_lat !== undefined ? Number(rawU.last_lat) : null,
        lastLng: rawU?.last_lng !== null && rawU?.last_lng !== undefined ? Number(rawU.last_lng) : null,
        lastAccuracy: rawU?.last_accuracy !== null && rawU?.last_accuracy !== undefined ? Number(rawU.last_accuracy) : null,
        lastGpsAt: rawU?.last_gps_at || null,
        lastStatusLabel: rawU?.last_status_label || null,
        checkInTime: checkInRec?.capturedAt || null,
        checkOutTime: checkOutRec?.capturedAt || null,
        visits: userVisits,
        sales: userSales,
        dailyReports: userDaily,
        salesRepReports: userSalesRep,
        collectionReports: userCollections,
        absenceReports: userAbsences,
        totalSalesAmount,
        totalSalesQty,
        totalCollectedAmount: userCollections.reduce(
          (s: number, c: any) => s + Number(c.collectedAmount || 0),
          0
        ),
      };
    });

    const livePins = team
      .filter((m) => m.lastLat !== null && m.lastLng !== null)
      .map((m) => ({
        userId: m.id,
        fullName: m.fullName,
        role: m.role,
        employeeCategory: m.employeeCategory,
        phone: m.phone,
        leaderName: viewer.fullName,
        areaId: m.areaId,
        areaName: m.areaName,
        lat: m.lastLat!,
        lng: m.lastLng!,
        accuracy: m.lastAccuracy,
        lastGpsAt: m.lastGpsAt,
        lastStatusLabel: m.lastStatusLabel || 'Aktif',
        lastPhotoUrl: m.visits[0]?.photoUrl || null,
        lastPhotoCapturedAt: m.visits[0]?.capturedAt || null,
        checkedInToday: Boolean(m.checkInTime),
      }));

    return {
      team,
      livePins,
      leaderAreaMissing,
      globalTarget: null,
    } as T;
  }

  // 16. ADMIN ATTACHMENTS (GET, POST, DELETE)
  if (pathname === '/api/admin/attachments' && method === 'GET') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const { data, error } = await supabase.from('report_attachments').select('*').order('created_at', { ascending: false });
    if (error) throw new ApiError(error.message, 400);
    return {
      attachments: (data || []).map((att: any) => ({
        id: att.id,
        targetType: att.target_type,
        targetId: att.target_id,
        photoFilename: att.photo_filename,
        photoUrl: resolveStorageUrl(att.photo_filename),
        note: att.note,
        uploadedByName: att.uploaded_by_name || 'Admin',
        createdAt: att.created_at,
      })),
    } as T;
  }

  if (pathname === '/api/admin/attachments' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const { targetType, targetId, photoBase64, photos, note } = bodyObj || {};
    const itemsToUpload: Array<{ dataUrl: string; note: string }> = [];
    if (Array.isArray(photos) && photos.length > 0) {
      for (const ph of photos) {
        const raw = typeof ph === 'string' ? ph : ph?.dataUrl || ph?.photoBase64 || '';
        if (raw && String(raw).startsWith('data:')) {
          itemsToUpload.push({ dataUrl: String(raw), note: String(ph?.note ?? note ?? '') });
        }
      }
    } else if (photoBase64 && String(photoBase64).startsWith('data:')) {
      itemsToUpload.push({ dataUrl: String(photoBase64), note: String(note || '') });
    }
    if (itemsToUpload.length === 0) {
      throw new ApiError('Foto lampiran wajib dipilih.', 400);
    }

    const insertedAttachments: any[] = [];
    for (const item of itemsToUpload) {
      const filename = await uploadDataUrlToStorage(item.dataUrl, 'attachments');
      const { data, error } = await supabase
        .from('report_attachments')
        .insert({
          target_type: targetType || 'attendance',
          target_id: Number(targetId),
          photo_filename: filename,
          note: item.note || '',
          uploaded_by: user.id,
          uploaded_by_name: user.fullName || 'Admin',
        })
        .select()
        .single();
      if (error) throw new ApiError(error.message, 400);
      insertedAttachments.push({ ...data, photoUrl: resolveStorageUrl(data.photo_filename) });
    }
    return {
      attachment: insertedAttachments[0],
      attachments: insertedAttachments,
    } as T;
  }

  if (pathname.startsWith('/api/admin/attachments/') && method === 'DELETE') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const attId = Number(pathname.split('/').pop());
    const { data: attRow } = await supabase.from('report_attachments').select('photo_filename').eq('id', attId).single();
    if (attRow?.photo_filename) {
      await removeStoragePhotoPaths(supabase, [attRow.photo_filename]);
    }
    const { error } = await supabase.from('report_attachments').delete().eq('id', attId);
    if (error) throw new ApiError(error.message, 400);
    return { ok: true } as T;
  }

  // 16B. TARGET EVALUATION (GET /api/targets/evaluation)
  if (pathname === '/api/targets/evaluation' && method === 'GET') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    const viewerRank = getRoleRank(viewer.role);
    if (viewerRank < 2) {
      throw new ApiError('Akses ditolak. Evaluasi target tim hanya tersedia untuk Leader/SPV ke atas.', 403);
    }

    const periodParamRaw = String(searchParams.get('period') || 'all').trim().toLowerCase();
    const periodFilter: 'all' | TargetPeriod =
      periodParamRaw === 'harian' || periodParamRaw === 'mingguan' || periodParamRaw === 'bulanan'
        ? periodParamRaw
        : 'all';
    const transactionTypeFilter = normalizeTargetTxType(searchParams.get('transactionType'));
    const areaIdRaw = searchParams.get('areaId');
    const filterAreaId = areaIdRaw && Number.isFinite(Number(areaIdRaw)) && Number(areaIdRaw) > 0 ? Number(areaIdRaw) : null;
    const categoryFilter = String(searchParams.get('category') || '').trim();

    const todayKey = getJakartaDateKey();
    const targetWindow = getEarliestTargetWindow(todayKey);

    const [usersRes, areasRes, productsRes, targetsRes, salesRes, settingsRes] = await Promise.all([
      supabase.from('users').select('id, full_name, phone, role, employee_category, leader_id, area_id, area_ids_json, is_active, areas(name)'),
      supabase.from('areas').select('id, name, is_active'),
      supabase.from('products').select('id, sku, name, category, unit, gramasi_grams, is_active'),
      supabase.from('employee_targets').select('*').order('id', { ascending: false }),
      supabase
        .from('sales_reports')
        .select('user_id, product_id, product_category, quantity, total_amount, date_key, transaction_type')
        .gte('date_key', targetWindow.startDate)
        .lte('date_key', targetWindow.endDate),
      supabase.from('app_settings').select('key, value'),
    ]);

    const settingsMap = new Map((settingsRes.data || []).map((s: any) => [s.key, s.value]));
    const closingStatus = buildClosingStatus(todayKey, settingsMap.get('closing_reminder_days'));
    const evalRoleOverrides = parseUserRoleOverrides(
      settingsMap.get(USER_ROLE_OVERRIDES_SETTINGS_KEY)
    );

    const areaMap = new Map<number, any>((areasRes.data || []).map((a: any) => [Number(a.id), a]));
    const productMap = new Map<number, any>((productsRes.data || []).map((p: any) => [Number(p.id), p]));

    const { allUsers, manageableSubordinates, leaderAreaMissing } = resolveScopedUsersForTargets(
      viewer,
      applyRoleOverridesToRawUsers(usersRes.data || [], evalRoleOverrides),
      areaMap
    );

    const viewerRow = allUsers.find((u) => u.id === Number(viewer.id));
    const viewerAreaIds = parseUserAreaIds(
      viewerRow ? viewerRow.areaIds : viewer.areaIds,
      viewerRow ? viewerRow.areaId : viewer.areaId
    );

    // Filter active subordinates (also keep inactive if they already have assigned targets)
    const rawTargets = targetsRes.data || [];
    const targetUserIds = new Set<number>(rawTargets.map((t: any) => Number(t.user_id)));

    const scopedEmployees = manageableSubordinates.filter((u) => {
      if (!u.isActive && !targetUserIds.has(u.id)) return false;
      if (filterAreaId && u.areaId !== filterAreaId && !u.areaIds.includes(filterAreaId)) return false;
      if (categoryFilter && u.employeeCategory !== categoryFilter) return false;
      return true;
    });

    const salesRows = salesRes.data || [];
    const breakdownRange =
      periodFilter === 'all'
        ? getTargetPeriodRange('bulanan', todayKey)
        : getTargetPeriodRange(periodFilter, todayKey);

    const employees = scopedEmployees
      .map((emp) => {
        const empTargetsRaw = rawTargets.filter((t: any) => {
          if (Number(t.user_id) !== emp.id) return false;
          if (periodFilter !== 'all' && normalizeTargetPeriod(t.period) !== periodFilter) return false;
          const tTx = normalizeTargetTxType(t.transaction_type);
          if (transactionTypeFilter !== 'all' && tTx !== 'all' && tTx !== transactionTypeFilter) {
            return false;
          }
          return true;
        });

        const targets = empTargetsRaw.map((t: any) =>
          computeSpecificTargetProgress(t, salesRows, productMap, todayKey, transactionTypeFilter)
        );

        let sellInAmount = 0;
        let sellInQty = 0;
        let sellInGrams = 0;
        let sellOutAmount = 0;
        let sellOutQty = 0;
        let sellOutGrams = 0;

        for (const s of salesRows) {
          if (Number(s.user_id) !== emp.id) continue;
          const dk = String(s.date_key || '');
          if (!dk || dk < breakdownRange.startDate || dk > breakdownRange.endDate) continue;
          const saleTx = normalizeSaleTxType(s.transaction_type);
          const amt = Number(s.total_amount || 0) || 0;
          const qty = Number(s.quantity || 0) || 0;
          const grams = qty * Number(productMap.get(Number(s.product_id))?.gramasi_grams || 0);
          if (saleTx === 'sell_out') {
            sellOutAmount += amt;
            sellOutQty += qty;
            sellOutGrams += grams;
          } else {
            sellInAmount += amt;
            sellInQty += qty;
            sellInGrams += grams;
          }
        }

        const hasTarget = targets.length > 0;
        const totalTargetAmount = targets.reduce((sum, t) => sum + Number(t.targetAmount || 0), 0);
        const totalActualAmount = targets.reduce((sum, t) => sum + Number(t.actualAmount || 0), 0);
        const shortfallAmount = targets.reduce((sum, t) => sum + Number(t.shortfallAmount || 0), 0);
        const totalTargetQty = targets.reduce((sum, t) => sum + Number(t.targetQty || 0), 0);
        const totalActualQty = targets.reduce((sum, t) => sum + Number(t.actualQty || 0), 0);
        const shortfallQty = targets.reduce((sum, t) => sum + Number(t.shortfallQty || 0), 0);
        const totalTargetTons = Number(
          targets.reduce((sum, t) => sum + Number(t.targetTons || 0), 0).toFixed(4)
        );
        const totalActualTons = Number(
          targets.reduce((sum, t) => sum + Number(t.actualTons || 0), 0).toFixed(4)
        );
        const totalActualKg = Number(
          targets.reduce((sum, t) => sum + Number(t.actualKg || 0), 0).toFixed(2)
        );
        const shortfallTons = Number(
          targets.reduce((sum, t) => sum + Number(t.shortfallTons || 0), 0).toFixed(4)
        );

        const effectivePct = hasTarget
          ? Math.round(
              targets.reduce((sum, t) => sum + Number(t.effectivePct || 0), 0) / targets.length
            )
          : 0;
        const allTargetsAchieved = hasTarget && targets.every((t) => Boolean(t.isAchieved));
        const status: 'achieved' | 'not_achieved' | 'no_target' = !hasTarget
          ? 'no_target'
          : allTargetsAchieved
          ? 'achieved'
          : 'not_achieved';
        const isClosingUrgent = status === 'not_achieved' && closingStatus.isClosingWindow;

        return {
          userId: emp.id,
          fullName: emp.fullName,
          phone: emp.phone,
          role: emp.role,
          employeeCategory: emp.employeeCategory,
          areaId: emp.areaId,
          areaName: emp.areaName,
          leaderName: emp.leaderName,
          hasTarget,
          targetCount: targets.length,
          status,
          isClosingUrgent,
          effectivePct,
          totalTargetAmount,
          totalActualAmount,
          shortfallAmount,
          totalTargetQty,
          totalActualQty,
          shortfallQty,
          totalTargetTons,
          totalActualTons,
          totalActualKg,
          shortfallTons,
          sellInAmount,
          sellInQty,
          sellInKg: gramsToKg(sellInGrams),
          sellInTons: gramsToTons(sellInGrams),
          sellOutAmount,
          sellOutQty,
          sellOutKg: gramsToKg(sellOutGrams),
          sellOutTons: gramsToTons(sellOutGrams),
          targets,
        };
      })
      .sort((a, b) => {
        const order = { not_achieved: 0, achieved: 1, no_target: 2 };
        return (
          order[a.status] - order[b.status] ||
          a.effectivePct - b.effectivePct ||
          a.fullName.localeCompare(b.fullName)
        );
      });

    // Global summary calculated over scoped employees
    const globalPeriod = normalizeTargetPeriod(settingsMap.get('global_target_period'));
    const globalRange = getTargetPeriodRange(globalPeriod, todayKey);
    const gTargetAmount = Math.max(0, Number(settingsMap.get('global_target_amount') || 0) || 0);
    const gTargetQty = Math.max(0, Number(settingsMap.get('global_target_qty') || 0) || 0);
    const gTargetTons = Math.max(0, Number(settingsMap.get('global_target_tons') || 0) || 0);
    const scopedIdSet = new Set<number>(scopedEmployees.map((u) => u.id));

    let gSellInAmount = 0;
    let gSellInQty = 0;
    let gSellInGrams = 0;
    let gSellOutAmount = 0;
    let gSellOutQty = 0;
    let gSellOutGrams = 0;
    let gActualAmount = 0;
    let gActualQty = 0;
    let gActualGrams = 0;

    for (const s of salesRows) {
      if (!scopedIdSet.has(Number(s.user_id))) continue;
      const dk = String(s.date_key || '');
      if (!dk || dk < globalRange.startDate || dk > globalRange.endDate) continue;
      const saleTx = normalizeSaleTxType(s.transaction_type);
      const amt = Number(s.total_amount || 0) || 0;
      const qty = Number(s.quantity || 0) || 0;
      const grams = qty * Number(productMap.get(Number(s.product_id))?.gramasi_grams || 0);
      if (saleTx === 'sell_out') {
        gSellOutAmount += amt;
        gSellOutQty += qty;
        gSellOutGrams += grams;
      } else {
        gSellInAmount += amt;
        gSellInQty += qty;
        gSellInGrams += grams;
      }
      if (transactionTypeFilter === 'all' || saleTx === transactionTypeFilter) {
        gActualAmount += amt;
        gActualQty += qty;
        gActualGrams += grams;
      }
    }

    const gActualKg = gramsToKg(gActualGrams);
    const gActualTons = gramsToTons(gActualGrams);
    const gPctAmount =
      gTargetAmount > 0 ? Math.min(999, Math.round((gActualAmount / gTargetAmount) * 100)) : null;
    const gPctQty =
      gTargetQty > 0 ? Math.min(999, Math.round((gActualQty / gTargetQty) * 100)) : null;
    const gPctTonnage =
      gTargetTons > 0 ? Math.min(999, Math.round((gActualTons / gTargetTons) * 100)) : null;
    const gActivePcts = [gPctAmount, gPctQty, gPctTonnage].filter((v): v is number => v !== null);
    const gEffectivePct = gActivePcts.length > 0 ? Math.min(...gActivePcts) : 0;

    let areaLabel = 'Semua Area';
    if (filterAreaId) {
      areaLabel = areaMap.get(filterAreaId)?.name || `Area #${filterAreaId}`;
    } else if (viewerRank < 5 && viewerAreaIds.length > 0) {
      const names = viewerAreaIds
        .map((id) => areaMap.get(id)?.name)
        .filter((n): n is string => Boolean(n));
      if (names.length > 0) areaLabel = names.join(', ');
    }

    const counts = {
      all: employees.length,
      achieved: employees.filter((e) => e.status === 'achieved').length,
      notAchieved: employees.filter((e) => e.status === 'not_achieved').length,
      noTarget: employees.filter((e) => e.status === 'no_target').length,
    };

    return {
      periodFilter,
      transactionTypeFilter,
      areaLabel,
      categoryLabel: categoryFilter || 'Semua Jabatan/Peran',
      leaderAreaMissing,
      closingStatus,
      globalSummary: {
        hasTarget: gTargetAmount > 0 || gTargetQty > 0 || gTargetTons > 0,
        period: globalPeriod,
        startDate: globalRange.startDate,
        endDate: globalRange.endDate,
        targetAmount: gTargetAmount,
        targetQty: gTargetQty,
        targetTons: gTargetTons,
        actualAmount: gActualAmount,
        actualQty: gActualQty,
        actualKg: gActualKg,
        actualTons: gActualTons,
        sellInAmount: gSellInAmount,
        sellInQty: gSellInQty,
        sellInKg: gramsToKg(gSellInGrams),
        sellInTons: gramsToTons(gSellInGrams),
        sellOutAmount: gSellOutAmount,
        sellOutQty: gSellOutQty,
        sellOutKg: gramsToKg(gSellOutGrams),
        sellOutTons: gramsToTons(gSellOutGrams),
        shortfallAmount: gTargetAmount > 0 ? Math.max(0, Math.round(gTargetAmount - gActualAmount)) : 0,
        shortfallQty: gTargetQty > 0 ? Math.max(0, Math.round(gTargetQty - gActualQty)) : 0,
        shortfallTons: gTargetTons > 0 ? Math.max(0, Number((gTargetTons - gActualTons).toFixed(4))) : 0,
        pctAmount: gPctAmount,
        pctQty: gPctQty,
        pctTonnage: gPctTonnage,
        effectivePct: gEffectivePct,
        isAchieved: gActivePcts.length > 0 && gActivePcts.every((v) => v >= 100),
      },
      counts,
      employees,
    } as T;
  }

  // 17. EMPLOYEE TARGETS (Admin, ASM/RSM/NSM, & Leader/SPV)
  if ((pathname === '/api/admin/employee-targets' || pathname === '/api/leader/employee-targets') && method === 'GET') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    const viewerRank = getRoleRank(viewer.role);
    if (viewerRank < 2) {
      throw new ApiError('Akses ditolak. Anda tidak memiliki izin melihat target tim.', 403);
    }

    const todayKey = getJakartaDateKey();
    const targetWindow = getEarliestTargetWindow(todayKey);

    const [targetsRes, usersRes, areasRes, productsRes, salesRes] = await Promise.all([
      supabase.from('employee_targets').select('*').order('id', { ascending: false }),
      supabase.from('users').select('id, full_name, phone, role, employee_category, leader_id, area_id, area_ids_json, is_active, areas(name)'),
      supabase.from('areas').select('id, name, is_active'),
      supabase.from('products').select('id, sku, name, category, unit, gramasi_grams, is_active'),
      supabase
        .from('sales_reports')
        .select('user_id, product_id, product_category, quantity, total_amount, date_key, transaction_type')
        .gte('date_key', targetWindow.startDate)
        .lte('date_key', targetWindow.endDate),
    ]);
    if (targetsRes.error) throw new ApiError(targetsRes.error.message, 400);

    const roleOverridesTgt = await loadUserRoleOverrides(supabase);
    const areaMap = new Map<number, any>((areasRes.data || []).map((a: any) => [Number(a.id), a]));
    const productMap = new Map<number, any>((productsRes.data || []).map((p: any) => [Number(p.id), p]));
    const { allUsers, manageableUserIdSet, leaderAreaMissing } = resolveScopedUsersForTargets(
      viewer,
      applyRoleOverridesToRawUsers(usersRes.data || [], roleOverridesTgt),
      areaMap
    );
    const userById = new Map<number, ScopedTargetUser>(allUsers.map((u) => [u.id, u]));
    const salesRows = salesRes.data || [];

    const targets = (targetsRes.data || [])
      .filter((t: any) => manageableUserIdSet.has(Number(t.user_id)))
      .map((t: any) => {
        const progress = computeSpecificTargetProgress(t, salesRows, productMap, todayKey, 'all');
        const owner = userById.get(Number(t.user_id));
        return {
          ...progress,
          userId: Number(t.user_id),
          userName: owner?.fullName || `User #${t.user_id}`,
          userRole: owner?.role || 'Karyawan',
          employeeCategory: owner?.employeeCategory || 'Sales Representatif',
        };
      });

    return { targets, leaderAreaMissing } as T;
  }

  if ((pathname === '/api/admin/employee-targets' || pathname === '/api/leader/employee-targets') && method === 'POST') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    const viewerRank = getRoleRank(viewer.role);
    if (viewerRank < 2) {
      throw new ApiError('Akses ditolak. Hanya Leader/SPV, ASM, RSM, NSM, atau Super Admin yang dapat menetapkan target.', 403);
    }

    const {
      userId,
      period,
      transactionType,
      targetAmount,
      targetQty,
      targetTons,
      productId,
      productIds,
      category,
    } = bodyObj || {};

    const targetUserId = Number(userId);
    if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
      throw new ApiError('Pilih karyawan bawahan yang valid terlebih dahulu.', 400);
    }

    const parsedPeriod = normalizeTargetPeriod(period);
    const parsedTxType = normalizeTargetTxType(transactionType);
    const parsedAmount = Math.round(Number(targetAmount || 0));
    const parsedQty = Math.round(Number(targetQty || 0));
    const parsedTons = Number(String(targetTons ?? 0).replace(',', '.'));

    if (!Number.isFinite(parsedAmount) || parsedAmount < 0 || !Number.isFinite(parsedQty) || parsedQty < 0 || !Number.isFinite(parsedTons) || parsedTons < 0) {
      throw new ApiError('Nilai target omzet, quantity, dan tonase harus berupa angka tidak negatif.', 400);
    }
    if (parsedAmount <= 0 && parsedQty <= 0 && parsedTons <= 0) {
      throw new ApiError('Isi minimal salah satu target: Nominal (Rp), Quantity (Unit), atau Tonase (Ton) lebih dari 0.', 400);
    }

    const [usersRes, areasRes, roleOverridesPostTgt] = await Promise.all([
      supabase.from('users').select('id, full_name, phone, role, employee_category, leader_id, area_id, area_ids_json, is_active, areas(name)'),
      supabase.from('areas').select('id, name, is_active'),
      loadUserRoleOverrides(supabase),
    ]);
    const areaMap = new Map<number, any>((areasRes.data || []).map((a: any) => [Number(a.id), a]));
    const { allUsers, manageableUserIdSet } = resolveScopedUsersForTargets(
      viewer,
      applyRoleOverridesToRawUsers(usersRes.data || [], roleOverridesPostTgt),
      areaMap
    );

    const targetOwner = allUsers.find((u) => u.id === targetUserId);
    if (!targetOwner) {
      throw new ApiError('Karyawan tidak ditemukan.', 404);
    }
    if (!manageableUserIdSet.has(targetUserId)) {
      throw new ApiError(
        'Akses ditolak. Anda hanya dapat menetapkan target untuk bawahan di area atau tim yang menjadi tanggung jawab Anda.',
        403
      );
    }

    const normalizedProductIds = Array.isArray(productIds)
      ? Array.from(
          new Set(
            productIds
              .map((n: unknown) => Number(n))
              .filter((n: number) => Number.isInteger(n) && n > 0)
          )
        )
      : productId && Number.isInteger(Number(productId)) && Number(productId) > 0
      ? [Number(productId)]
      : [];
    const normalizedCategory =
      normalizedProductIds.length === 0 && category && String(category).trim()
        ? String(category).trim().slice(0, 80)
        : null;

    const baseInsert: Record<string, any> = {
      user_id: targetUserId,
      period: parsedPeriod,
      target_amount: parsedAmount,
      target_qty: parsedQty,
      target_tons: Number(parsedTons.toFixed(4)),
      product_id: normalizedProductIds[0] || null,
      product_ids_json: JSON.stringify(normalizedProductIds),
      category: normalizedCategory,
    };

    let { data, error } = await supabase
      .from('employee_targets')
      .insert({
        ...baseInsert,
        transaction_type: parsedTxType,
        created_by: Number(viewer.id),
      })
      .select()
      .single();

    if (error && isMissingTargetOptionalColumnError(error)) {
      const retry = await supabase.from('employee_targets').insert(baseInsert).select().single();
      data = retry.data;
      error = retry.error;
    }

    if (error) throw new ApiError(error.message, 400);
    dispatchMonitoringUpdated('employee_targets');
    return { target: data } as T;
  }

  if (
    (pathname.startsWith('/api/admin/employee-targets/') ||
      pathname.startsWith('/api/leader/employee-targets/')) &&
    method === 'PUT'
  ) {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    const viewerRank = getRoleRank(viewer.role);
    if (viewerRank < 2) {
      throw new ApiError('Akses ditolak. Anda tidak memiliki izin mengubah target.', 403);
    }

    const tid = Number(pathname.split('/').pop());
    if (!Number.isInteger(tid) || tid <= 0) {
      throw new ApiError('ID target tidak valid.', 400);
    }

    const [existingRes, usersRes, areasRes] = await Promise.all([
      supabase.from('employee_targets').select('*').eq('id', tid).maybeSingle(),
      supabase.from('users').select('id, full_name, phone, role, employee_category, leader_id, area_id, area_ids_json, is_active, areas(name)'),
      supabase.from('areas').select('id, name, is_active'),
    ]);
    if (existingRes.error) throw new ApiError(existingRes.error.message, 400);
    if (!existingRes.data) throw new ApiError('Data target tidak ditemukan.', 404);

    const areaMap = new Map<number, any>((areasRes.data || []).map((a: any) => [Number(a.id), a]));
    const { manageableUserIdSet } = resolveScopedUsersForTargets(
      viewer,
      usersRes.data || [],
      areaMap
    );

    const existingOwnerId = Number(existingRes.data.user_id);
    if (!manageableUserIdSet.has(existingOwnerId)) {
      throw new ApiError(
        'Akses ditolak. Target ini bukan milik bawahan dalam area atau tim Anda.',
        403
      );
    }

    const {
      userId,
      period,
      transactionType,
      targetAmount,
      targetQty,
      targetTons,
      productId,
      productIds,
      category,
    } = bodyObj || {};

    const nextUserId = userId !== undefined ? Number(userId) : existingOwnerId;
    if (!Number.isInteger(nextUserId) || nextUserId <= 0 || !manageableUserIdSet.has(nextUserId)) {
      throw new ApiError(
        'Akses ditolak. Karyawan tujuan target tidak berada dalam area atau tim Anda.',
        403
      );
    }

    const nextAmount =
      targetAmount !== undefined ? Math.round(Number(targetAmount || 0)) : Number(existingRes.data.target_amount || 0);
    const nextQty =
      targetQty !== undefined ? Math.round(Number(targetQty || 0)) : Number(existingRes.data.target_qty || 0);
    const nextTons =
      targetTons !== undefined
        ? Number(String(targetTons ?? 0).replace(',', '.'))
        : Number(existingRes.data.target_tons || 0);

    if (!Number.isFinite(nextAmount) || nextAmount < 0 || !Number.isFinite(nextQty) || nextQty < 0 || !Number.isFinite(nextTons) || nextTons < 0) {
      throw new ApiError('Nilai target omzet, quantity, dan tonase harus berupa angka tidak negatif.', 400);
    }
    if (nextAmount <= 0 && nextQty <= 0 && nextTons <= 0) {
      throw new ApiError('Isi minimal salah satu target: Nominal (Rp), Quantity (Unit), atau Tonase (Ton) lebih dari 0.', 400);
    }

    const baseUpdate: Record<string, any> = {
      user_id: nextUserId,
      updated_at: new Date().toISOString(),
      target_amount: nextAmount,
      target_qty: nextQty,
      target_tons: Number(nextTons.toFixed(4)),
    };
    if (period !== undefined) baseUpdate.period = normalizeTargetPeriod(period);
    if (productIds !== undefined) {
      const cleanIds = Array.isArray(productIds)
        ? Array.from(
            new Set(
              productIds
                .map((n: unknown) => Number(n))
                .filter((n: number) => Number.isInteger(n) && n > 0)
            )
          )
        : [];
      baseUpdate.product_ids_json = JSON.stringify(cleanIds);
      baseUpdate.product_id = cleanIds[0] || null;
    } else if (productId !== undefined) {
      const pid = productId ? Number(productId) : null;
      baseUpdate.product_id = pid && Number.isInteger(pid) && pid > 0 ? pid : null;
      baseUpdate.product_ids_json = JSON.stringify(baseUpdate.product_id ? [baseUpdate.product_id] : []);
    }
    if (category !== undefined) {
      baseUpdate.category = category && String(category).trim() ? String(category).trim().slice(0, 80) : null;
    }

    const fullUpdate = {
      ...baseUpdate,
      ...(transactionType !== undefined ? { transaction_type: normalizeTargetTxType(transactionType) } : {}),
    };

    let { data, error } = await supabase
      .from('employee_targets')
      .update(fullUpdate)
      .eq('id', tid)
      .select()
      .single();

    if (error && isMissingTargetOptionalColumnError(error)) {
      const retry = await supabase
        .from('employee_targets')
        .update(baseUpdate)
        .eq('id', tid)
        .select()
        .single();
      data = retry.data;
      error = retry.error;
    }

    if (error) throw new ApiError(error.message, 400);
    dispatchMonitoringUpdated('employee_targets');
    return { target: data } as T;
  }

  if ((pathname.startsWith('/api/admin/employee-targets/') || pathname.startsWith('/api/leader/employee-targets/')) && method === 'DELETE') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    const viewerRank = getRoleRank(viewer.role);
    if (viewerRank < 2) {
      throw new ApiError('Akses ditolak. Anda tidak memiliki izin menghapus target.', 403);
    }

    const tid = Number(pathname.split('/').pop());
    if (!Number.isInteger(tid) || tid <= 0) {
      throw new ApiError('ID target tidak valid.', 400);
    }

    const [existingRes, usersRes, areasRes] = await Promise.all([
      supabase.from('employee_targets').select('id, user_id').eq('id', tid).maybeSingle(),
      supabase.from('users').select('id, full_name, phone, role, employee_category, leader_id, area_id, area_ids_json, is_active, areas(name)'),
      supabase.from('areas').select('id, name, is_active'),
    ]);
    if (existingRes.error) throw new ApiError(existingRes.error.message, 400);
    if (!existingRes.data) throw new ApiError('Data target tidak ditemukan.', 404);

    const areaMap = new Map<number, any>((areasRes.data || []).map((a: any) => [Number(a.id), a]));
    const { manageableUserIdSet } = resolveScopedUsersForTargets(
      viewer,
      usersRes.data || [],
      areaMap
    );

    if (!manageableUserIdSet.has(Number(existingRes.data.user_id))) {
      throw new ApiError(
        'Akses ditolak. Anda hanya dapat menghapus target milik bawahan di area atau tim Anda.',
        403
      );
    }

    const { error } = await supabase.from('employee_targets').delete().eq('id', tid);
    if (error) throw new ApiError(error.message, 400);
    dispatchMonitoringUpdated('employee_targets');
    return { ok: true } as T;
  }

  // 18. ADMIN SETTINGS PUT
  if (pathname === '/api/admin/settings-targets' && method === 'PUT') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const {
      allowPriceAdjustment,
      globalTargetPeriod,
      globalTargetAmount,
      globalTargetQty,
      globalTargetTons,
      closingReminderDays,
      storageQuotaMb,
    } = bodyObj || {};
    const upserts = [];
    if (allowPriceAdjustment !== undefined) {
      upserts.push({ key: 'allow_price_adjustment', value: String(Boolean(allowPriceAdjustment)) });
    }
    if (globalTargetPeriod !== undefined) {
      upserts.push({ key: 'global_target_period', value: normalizeTargetPeriod(globalTargetPeriod) });
    }
    if (globalTargetAmount !== undefined) {
      const val = Math.max(0, Math.round(Number(globalTargetAmount || 0) || 0));
      upserts.push({ key: 'global_target_amount', value: String(val) });
    }
    if (globalTargetQty !== undefined) {
      const val = Math.max(0, Math.round(Number(globalTargetQty || 0) || 0));
      upserts.push({ key: 'global_target_qty', value: String(val) });
    }
    if (globalTargetTons !== undefined) {
      const val = Math.max(0, Number(String(globalTargetTons ?? 0).replace(',', '.')) || 0);
      upserts.push({ key: 'global_target_tons', value: String(Number(val.toFixed(4))) });
    }
    if (closingReminderDays !== undefined) {
      const rawDays = Number(closingReminderDays);
      const clamped = Number.isFinite(rawDays) ? Math.max(1, Math.min(15, Math.round(rawDays))) : 5;
      upserts.push({ key: 'closing_reminder_days', value: String(clamped) });
    }
    if (storageQuotaMb !== undefined) {
      const clampedQuota = parseStorageQuotaMb(storageQuotaMb);
      upserts.push({ key: 'storage_quota_mb', value: String(clampedQuota) });
    }

    if (upserts.length > 0) {
      const { error } = await supabase.from('app_settings').upsert(upserts);
      if (error) throw new ApiError(error.message, 400);
    }
    dispatchMonitoringUpdated('app_settings');
    return { ok: true } as T;
  }

  // 19. REKAP ABSENSI PER KARYAWAN (GET /api/attendance/recap)
  if (pathname === '/api/attendance/recap' && method === 'GET') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    const viewerRank = getRoleRank(viewer.role);
    if (viewerRank < 2) {
      throw new ApiError('Akses ditolak. Rekap absensi tim hanya tersedia untuk Leader/SPV ke atas.', 403);
    }

    const todayKey = getJakartaDateKey();
    const defaultStart = `${todayKey.slice(0, 7)}-01`;
    let startDate = String(searchParams.get('startDate') || defaultStart).trim();
    let endDate = String(searchParams.get('endDate') || todayKey).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) startDate = defaultStart;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate)) endDate = todayKey;
    if (endDate < startDate) {
      const tmp = startDate;
      startDate = endDate;
      endDate = tmp;
    }

    const areaIdParam = String(searchParams.get('areaId') || '').trim();
    const categoryParam = String(searchParams.get('category') || '').trim();
    const rawScope = String(searchParams.get('scopeMode') || 'all').trim();
    const scopeMode: 'all' | 'single' | 'multiple' =
      rawScope === 'single' || rawScope === 'multiple' ? rawScope : 'all';
    const userIdsParam = String(searchParams.get('userIds') || '').trim();
    const requestedUserIds = userIdsParam
      ? userIdsParam
          .split(',')
          .map((x) => Number(x.trim()))
          .filter((n) => Number.isInteger(n) && n > 0)
      : [];

    const [
      usersRes,
      areasRes,
      subAreasRes,
      visitsRes,
      absRes,
      salesRepRes,
      dailyRepRes,
      collectionRes,
      eventActRes,
    ] = await Promise.all([
      supabase
        .from('users')
        .select('id, full_name, phone, role, employee_category, leader_id, area_id, sub_area_id, area_ids_json, is_active, areas(name), sub_areas(name)'),
      supabase.from('areas').select('id, name, is_active'),
      supabase.from('sub_areas').select('id, name, area_id'),
      supabase
        .from('attendance_visits')
        .select('id, user_id, record_type, date_key, client_name, visit_status, notes, captured_at')
        .gte('date_key', startDate)
        .lte('date_key', endDate)
        .order('captured_at', { ascending: true }),
      supabase
        .from('absence_reports')
        .select('id, user_id, absence_type, start_date, end_date, date_key, reason, field_notes, submitted_at')
        .lte('start_date', endDate)
        .gte('end_date', startDate),
      supabase
        .from('sales_rep_reports')
        .select('id, user_id, sub_type, date_key, client_name, outlet_name, offer_status, notes, field_notes, reported_at')
        .gte('date_key', startDate)
        .lte('date_key', endDate)
        .order('reported_at', { ascending: true }),
      supabase
        .from('daily_reports')
        .select('id, user_id, report_type, date_key, client_name, event_name, visit_status, notes, field_notes, reported_at')
        .gte('date_key', startDate)
        .lte('date_key', endDate)
        .order('reported_at', { ascending: true }),
      supabase
        .from('collection_reports')
        .select('id, user_id, date_key, customer_name, invoice_number, visit_status, collected_amount, notes, field_notes, visited_at')
        .gte('date_key', startDate)
        .lte('date_key', endDate)
        .order('visited_at', { ascending: true }),
      Promise.resolve(
        supabase
          .from('event_activities')
          .select('id, user_id, date_key, activity_kind, event_category, custom_event_category, title, location, status, created_at')
          .gte('date_key', startDate)
          .lte('date_key', endDate)
          .order('created_at', { ascending: true })
      ).catch(() => ({ data: [], error: null })),
    ]);

    if (usersRes.error) throw new ApiError(usersRes.error.message, 400);

    const recapRoleOverrides = await loadUserRoleOverrides(supabase);
    const overriddenRecapUsers = applyRoleOverridesToRawUsers(usersRes.data || [], recapRoleOverrides);
    const areaMap = new Map<number, any>((areasRes.data || []).map((a: any) => [Number(a.id), a]));
    const subAreaMap = new Map<number, any>((subAreasRes.data || []).map((sa: any) => [Number(sa.id), sa]));
    const rawUserMap = new Map<number, any>(overriddenRecapUsers.map((u: any) => [Number(u.id), u]));
    const allRangeDates = enumerateDateKeys(startDate, endDate, 366);
    const rangeDateSet = new Set(allRangeDates);

    const { manageableSubordinates, leaderAreaMissing } = resolveScopedUsersForTargets(
      viewer,
      overriddenRecapUsers,
      areaMap
    );

    const isLeader = viewerRank === 2;
    const areaFilterNum = !isLeader && areaIdParam ? Number(areaIdParam) : null;
    const areaLabel = isLeader
      ? viewer.areaName
        ? `Area ${viewer.areaName}`
        : 'Khusus Tim Downline'
      : areaFilterNum && areaMap.has(areaFilterNum)
      ? String(areaMap.get(areaFilterNum)?.name || 'Semua Area')
      : 'Semua Area';
    const categoryLabel = categoryParam || 'Semua Jabatan/Peran';

    const scopeDescription =
      viewerRank >= 6
        ? 'Seluruh karyawan aktif & non-Super Admin'
        : viewerRank === 5
        ? 'Seluruh karyawan di bawah Nasional Sales Manager'
        : viewerRank === 4
        ? 'Seluruh tim di bawah Regional Sales Manager'
        : viewerRank === 3
        ? `Tim area & bawahan ${viewer.fullName}`
        : `Tim downline ${viewer.role} ${viewer.fullName}`;

    if (leaderAreaMissing) {
      return {
        startDate,
        endDate,
        scopeMode,
        scopeDescription,
        areaLabel,
        categoryLabel,
        leaderAreaMissing: true,
        availableEmployees: [],
        summaryRows: [],
        dailyLogs: [],
        totals: {
          totalMasukKerja: 0,
          totalLibur: 0,
          totalSakit: 0,
          totalIzin: 0,
          totalCuti: 0,
          totalVisits: 0,
          totalDaysInRange: allRangeDates.length,
        },
      } as T;
    }

    const filteredPool = manageableSubordinates
      .filter((u) => {
        if (areaFilterNum && Number.isInteger(areaFilterNum)) {
          const matchesArea = u.areaId === areaFilterNum || u.areaIds.includes(areaFilterNum);
          if (!matchesArea) return false;
        }
        if (categoryParam) {
          const catLower = categoryParam.toLowerCase();
          const uCat = String(u.employeeCategory || '').toLowerCase();
          const uRole = String(u.role || '').toLowerCase();
          if (uCat !== catLower && uRole !== catLower) return false;
        }
        return true;
      })
      .sort((a, b) => a.fullName.localeCompare(b.fullName));

    const availableEmployees = filteredPool.map((u) => {
      const raw = rawUserMap.get(u.id);
      const subAreaId = raw?.sub_area_id ? Number(raw.sub_area_id) : null;
      const subAreaName =
        raw?.sub_areas?.name || (subAreaId ? subAreaMap.get(subAreaId)?.name : '') || '';
      return {
        id: u.id,
        fullName: u.fullName,
        phone: u.phone,
        role: u.role as any,
        employeeCategory: u.employeeCategory as any,
        areaId: u.areaId,
        areaName: u.areaName,
        subAreaId,
        subAreaName,
      };
    });

    const requestedSet = new Set<number>(requestedUserIds);
    let targetEmployees = availableEmployees;
    if (scopeMode === 'single') {
      if (requestedUserIds.length > 0) {
        targetEmployees = availableEmployees.filter((e) => e.id === requestedUserIds[0]);
      } else {
        targetEmployees = availableEmployees.slice(0, 1);
      }
    } else if (scopeMode === 'multiple') {
      targetEmployees =
        requestedSet.size > 0
          ? availableEmployees.filter((e) => requestedSet.has(e.id))
          : [];
    }

    const targetIdSet = new Set<number>(targetEmployees.map((e) => e.id));
    const nooHierarchyRecap = resolveNooHierarchyScope(viewer, usersRes.data || []);

    // Group attendance check-in/out by `${userId}:${dateKey}`
    const visitsByUserDate = new Map<
      string,
      {
        checkInTime: string | null;
        checkOutTime: string | null;
        notesList: string[];
        hasAnyVisit: boolean;
      }
    >();

    // Collect detailed field visits per `${userId}:${dateKey}` across all field modules
    const fieldVisitsByUserDate = new Map<
      string,
      Array<{
        id: string;
        source: 'attendance_visit' | 'sales_rep' | 'daily_report' | 'collection' | 'event_activity';
        sourceLabel: string;
        clientName: string;
        visitStatus: string;
        notes: string;
        time: string | null;
      }>
    >();

    const pushFieldVisit = (
      uid: number,
      dk: string,
      item: {
        id: string;
        source: 'attendance_visit' | 'sales_rep' | 'daily_report' | 'collection' | 'event_activity';
        sourceLabel: string;
        clientName: string;
        visitStatus: string;
        notes: string;
        time: string | null;
      }
    ) => {
      if (!targetIdSet.has(uid) || !dk || dk < startDate || dk > endDate) return;
      const key = `${uid}:${dk}`;
      const list = fieldVisitsByUserDate.get(key) || [];
      list.push(item);
      fieldVisitsByUserDate.set(key, list);
    };

    for (const v of visitsRes.data || []) {
      const uid = Number(v.user_id || 0);
      if (!targetIdSet.has(uid)) continue;
      const dk = String(v.date_key || '').trim();
      if (!dk || dk < startDate || dk > endDate) continue;
      const key = `${uid}:${dk}`;
      const entry = visitsByUserDate.get(key) || {
        checkInTime: null,
        checkOutTime: null,
        notesList: [],
        hasAnyVisit: false,
      };
      entry.hasAnyVisit = true;
      const cap = v.captured_at ? String(v.captured_at) : null;
      const rt = String(v.record_type || '').trim().toLowerCase();
      if (rt === 'check_in') {
        if (cap && (!entry.checkInTime || cap < entry.checkInTime)) {
          entry.checkInTime = cap;
        }
      } else if (rt === 'check_out') {
        if (cap && (!entry.checkOutTime || cap > entry.checkOutTime)) {
          entry.checkOutTime = cap;
        }
      } else {
        if (!entry.checkInTime && cap) {
          entry.checkInTime = cap;
        }
        // Record actual field visits (record_type === 'visit')
        pushFieldVisit(uid, dk, {
          id: `att-${v.id}`,
          source: 'attendance_visit',
          sourceLabel: 'Visit Lapangan',
          clientName: String(v.client_name || '').trim() || 'Kunjungan Lapangan',
          visitStatus: String(v.visit_status || '').trim(),
          notes: String(v.notes || '').trim(),
          time: cap,
        });
      }
      const notePiece = [v.client_name, v.notes].filter((s) => Boolean(String(s || '').trim())).join(' — ');
      if (notePiece && entry.notesList.length < 3 && !entry.notesList.includes(notePiece)) {
        entry.notesList.push(notePiece);
      }
      visitsByUserDate.set(key, entry);
    }

    // Sales Representatif visits (Visit / Penawaran / PO / NOO)
    for (const sr of salesRepRes.data || []) {
      const uid = Number(sr.user_id || 0);
      if (!targetIdSet.has(uid)) continue;
      if (sr.sub_type === 'noo' && !nooHierarchyRecap.canViewCreator(uid)) continue;
      const dk = String(sr.date_key || '').trim();
      const subLabel =
        sr.sub_type === 'penawaran'
          ? 'Penawaran Sales'
          : sr.sub_type === 'po'
          ? 'PO Sales'
          : sr.sub_type === 'noo'
          ? 'NOO / Outlet Baru'
          : 'Visit Sales';
      pushFieldVisit(uid, dk, {
        id: `sr-${sr.id}`,
        source: 'sales_rep',
        sourceLabel: subLabel,
        clientName: String(sr.client_name || sr.outlet_name || '').trim() || 'Kunjungan Sales',
        visitStatus: String(sr.offer_status || '').trim(),
        notes: [sr.notes, sr.field_notes].filter((s) => Boolean(String(s || '').trim())).join(' · '),
        time: sr.reported_at ? String(sr.reported_at) : null,
      });
    }

    // Daily reports (SPG/SPB, SMD, Event legacy)
    for (const dr of dailyRepRes.data || []) {
      const uid = Number(dr.user_id || 0);
      if (!targetIdSet.has(uid)) continue;
      const dk = String(dr.date_key || '').trim();
      const rtLabel =
        dr.report_type === 'spg_stay'
          ? 'Laporan SPG'
          : dr.report_type === 'spg_mobile'
          ? 'Visit SMD'
          : 'Laporan Event';
      pushFieldVisit(uid, dk, {
        id: `dr-${dr.id}`,
        source: 'daily_report',
        sourceLabel: rtLabel,
        clientName: String(dr.client_name || dr.event_name || '').trim() || 'Kunjungan Toko',
        visitStatus: String(dr.visit_status || '').trim(),
        notes: [dr.notes, dr.field_notes].filter((s) => Boolean(String(s || '').trim())).join(' · '),
        time: dr.reported_at ? String(dr.reported_at) : null,
      });
    }

    // Collector visits
    for (const cr of collectionRes.data || []) {
      const uid = Number(cr.user_id || 0);
      if (!targetIdSet.has(uid)) continue;
      const dk = String(cr.date_key || '').trim();
      const statusText = [
        cr.visit_status,
        cr.invoice_number ? `Faktur #${cr.invoice_number}` : '',
      ]
        .filter((s) => Boolean(String(s || '').trim()))
        .join(' · ');
      pushFieldVisit(uid, dk, {
        id: `col-${cr.id}`,
        source: 'collection',
        sourceLabel: 'Visit Kolektor',
        clientName: String(cr.customer_name || '').trim() || 'Kunjungan Penagihan',
        visitStatus: statusText,
        notes: [cr.notes, cr.field_notes].filter((s) => Boolean(String(s || '').trim())).join(' · '),
        time: cr.visited_at ? String(cr.visited_at) : null,
      });
    }

    // Event activities (when table exists)
    const eventActRows = Array.isArray((eventActRes as any)?.data) ? (eventActRes as any).data : [];
    for (const ea of eventActRows) {
      const uid = Number(ea.user_id || 0);
      if (!targetIdSet.has(uid)) continue;
      const dk = String(ea.date_key || '').trim();
      const catText =
        ea.event_category === 'Lainnya'
          ? ea.custom_event_category || 'Lainnya'
          : ea.event_category || ea.activity_kind || 'Event';
      pushFieldVisit(uid, dk, {
        id: `ev-${ea.id}`,
        source: 'event_activity',
        sourceLabel: 'Kegiatan Event',
        clientName: [ea.title, ea.location].filter((s) => Boolean(String(s || '').trim())).join(' — ') || 'Aktivitas Event',
        visitStatus: String(catText || '').trim(),
        notes: ea.status === 'completed' ? 'Selesai' : ea.status === 'ongoing' ? 'Berlangsung' : 'Direncanakan',
        time: ea.created_at ? String(ea.created_at) : null,
      });
    }

    // Sort each day's field visits chronologically
    for (const [k, list] of fieldVisitsByUserDate.entries()) {
      list.sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')));
      fieldVisitsByUserDate.set(k, list);
    }

    // Map absence reports by `${userId}:${dateKey}` across start_date..end_date
    const absenceByUserDate = new Map<
      string,
      { absenceType: string; reason: string }
    >();

    for (const ab of absRes.data || []) {
      const uid = Number(ab.user_id || 0);
      if (!targetIdSet.has(uid)) continue;
      const abStart = String(ab.start_date || ab.date_key || '').trim();
      const abEnd = String(ab.end_date || ab.start_date || ab.date_key || '').trim();
      if (!abStart) continue;
      const clampedStart = abStart < startDate ? startDate : abStart;
      const clampedEnd = abEnd > endDate ? endDate : abEnd;
      const coveredDays = enumerateDateKeys(clampedStart, clampedEnd, 366);
      const reasonText = [ab.reason, ab.field_notes].filter((s) => Boolean(String(s || '').trim())).join(' · ');
      for (const dk of coveredDays) {
        if (!rangeDateSet.has(dk)) continue;
        const key = `${uid}:${dk}`;
        if (!absenceByUserDate.has(key)) {
          absenceByUserDate.set(key, {
            absenceType: String(ab.absence_type || 'Izin'),
            reason: reasonText,
          });
        }
      }
    }

    const summaryRows: any[] = [];
    const dailyLogs: any[] = [];
    const totals = {
      totalMasukKerja: 0,
      totalLibur: 0,
      totalSakit: 0,
      totalIzin: 0,
      totalCuti: 0,
      totalVisits: 0,
      totalDaysInRange: allRangeDates.length,
    };

    targetEmployees.forEach((emp, idx) => {
      let masuk = 0;
      let libur = 0;
      let sakit = 0;
      let izin = 0;
      let cuti = 0;
      let empTotalVisits = 0;
      let empVisitDays = 0;

      for (const dk of allRangeDates) {
        const key = `${emp.id}:${dk}`;
        const vInfo = visitsByUserDate.get(key);
        const abInfo = absenceByUserDate.get(key);
        const dayVisits = fieldVisitsByUserDate.get(key) || [];

        if (dayVisits.length > 0) {
          empTotalVisits += dayVisits.length;
          empVisitDays += 1;
        }

        if (vInfo && vInfo.hasAnyVisit) {
          masuk += 1;
          const statusLabel =
            vInfo.checkInTime && vInfo.checkOutTime
              ? 'Masuk Kerja (Lengkap)'
              : vInfo.checkInTime
              ? 'Masuk Kerja (Belum Check-Out)'
              : 'Masuk Kerja';
          dailyLogs.push({
            no: 0,
            dateKey: dk,
            userId: emp.id,
            fullName: emp.fullName,
            role: emp.role,
            employeeCategory: emp.employeeCategory,
            areaName: emp.areaName,
            subAreaName: emp.subAreaName || '',
            checkInTime: vInfo.checkInTime,
            checkOutTime: vInfo.checkOutTime,
            statusLabel,
            notes: vInfo.notesList.join('; '),
            visitCount: dayVisits.length,
            visits: dayVisits,
          });
        } else if (abInfo) {
          const t = abInfo.absenceType;
          let statusLabel = t;
          if (t === 'Libur') {
            libur += 1;
            statusLabel = 'Libur/Off';
          } else if (t === 'Sakit') {
            sakit += 1;
            statusLabel = 'Sakit';
          } else if (t === 'Cuti') {
            cuti += 1;
            statusLabel = 'Cuti';
          } else {
            izin += 1;
            statusLabel = 'Izin';
          }
          dailyLogs.push({
            no: 0,
            dateKey: dk,
            userId: emp.id,
            fullName: emp.fullName,
            role: emp.role,
            employeeCategory: emp.employeeCategory,
            areaName: emp.areaName,
            subAreaName: emp.subAreaName || '',
            checkInTime: null,
            checkOutTime: null,
            statusLabel,
            notes: abInfo.reason || statusLabel,
            visitCount: dayVisits.length,
            visits: dayVisits,
          });
        } else if (dayVisits.length > 0) {
          // Employee logged field visits without a separate check-in record on this date
          dailyLogs.push({
            no: 0,
            dateKey: dk,
            userId: emp.id,
            fullName: emp.fullName,
            role: emp.role,
            employeeCategory: emp.employeeCategory,
            areaName: emp.areaName,
            subAreaName: emp.subAreaName || '',
            checkInTime: null,
            checkOutTime: null,
            statusLabel: 'Aktivitas Visit (Belum Absen)',
            notes: dayVisits
              .slice(0, 3)
              .map((fv) => fv.clientName)
              .join('; '),
            visitCount: dayVisits.length,
            visits: dayVisits,
          });
        }
      }

      totals.totalMasukKerja += masuk;
      totals.totalLibur += libur;
      totals.totalSakit += sakit;
      totals.totalIzin += izin;
      totals.totalCuti += cuti;
      totals.totalVisits += empTotalVisits;

      const denomDays = masuk > 0 ? masuk : empVisitDays;
      const avgVisitsPerWorkday =
        denomDays > 0 ? Number((empTotalVisits / denomDays).toFixed(1)) : 0;

      summaryRows.push({
        no: idx + 1,
        userId: emp.id,
        fullName: emp.fullName,
        phone: emp.phone,
        role: emp.role,
        employeeCategory: emp.employeeCategory,
        areaId: emp.areaId,
        areaName: emp.areaName,
        subAreaId: emp.subAreaId,
        subAreaName: emp.subAreaName || '',
        totalMasukKerja: masuk,
        totalLibur: libur,
        totalSakit: sakit,
        totalIzin: izin,
        totalCuti: cuti,
        totalVisits: empTotalVisits,
        visitDays: empVisitDays,
        avgVisitsPerWorkday,
      });
    });

    dailyLogs.sort(
      (a, b) => b.dateKey.localeCompare(a.dateKey) || a.fullName.localeCompare(b.fullName)
    );
    dailyLogs.forEach((row, i) => {
      row.no = i + 1;
    });

    return {
      startDate,
      endDate,
      scopeMode,
      scopeDescription,
      areaLabel,
      categoryLabel,
      leaderAreaMissing: false,
      availableEmployees,
      summaryRows,
      dailyLogs,
      totals,
    } as T;
  }

  // 20. DATA KUSTOMER SPREADING (WARUNG / LAPAK / PEMBAKAR) — KHUSUS ASM KE ATAS
  if (pathname === '/api/spreading-customers' && method === 'GET') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    const viewerRank = getRoleRank(viewer.role);
    if (viewerRank < 3) {
      throw new ApiError(
        'Akses ditolak. Data Kustomer Warung / Lapak / Pembakar hanya dapat diakses oleh peran ASM ke atas.',
        403
      );
    }

    const placeTypeParam = String(searchParams.get('placeType') || '').trim();
    const areaIdParam = String(searchParams.get('areaId') || '').trim();
    const startDateParam = String(searchParams.get('startDate') || '').trim();
    const endDateParam = String(searchParams.get('endDate') || '').trim();
    const searchParam = String(searchParams.get('search') || '').trim().toLowerCase();

    const [usersRes, areasRes, spRes] = await Promise.all([
      supabase.from('users').select('id, full_name, phone, role, employee_category, leader_id, area_id, area_ids_json, is_active, areas(name)'),
      supabase.from('areas').select('id, name, is_active'),
      supabase.from('spreading_customers').select('*').order('created_at', { ascending: false }),
    ]);

    const areaMap = new Map<number, any>((areasRes.data || []).map((a: any) => [Number(a.id), a]));
    const { manageableUserIdSet } = resolveScopedUsersForTargets(
      viewer,
      usersRes.data || [],
      areaMap
    );
    const viewerAreaIds = parseUserAreaIds(viewer.areaIds, viewer.areaId);

    let usingFallbackStorage = false;
    let rawList: any[] = [];
    if (spRes.error) {
      if (isMissingTableOrSchemaCacheError(spRes.error, 'spreading_customers')) {
        usingFallbackStorage = true;
        rawList = await loadSpreadingCustomersFallback(supabase);
      } else {
        throw new ApiError(spRes.error.message, 400);
      }
    } else {
      rawList = (spRes.data || []).map(mapSpreadingCustomerRow);
    }

    // Enforce hierarchy / area scope for ASM & RSM (Super Admin & NSM without restricted area see all)
    const scopedList = rawList.filter((c) => {
      if (viewerRank >= 6) return true;
      if (viewerRank === 5 && viewerAreaIds.length === 0) return true;
      if (c.createdByUserId && (c.createdByUserId === Number(viewer.id) || manageableUserIdSet.has(c.createdByUserId))) {
        return true;
      }
      if (c.areaId && viewerAreaIds.includes(Number(c.areaId))) {
        return true;
      }
      if (viewerAreaIds.length > 0 && c.areaName) {
        const viewerAreaNames = viewerAreaIds
          .map((aid) => String(areaMap.get(aid)?.name || '').toLowerCase())
          .filter(Boolean);
        if (viewerAreaNames.includes(c.areaName.toLowerCase())) return true;
      }
      return false;
    });

    const filtered = scopedList.filter((c) => {
      if (placeTypeParam && c.placeType !== placeTypeParam) return false;
      if (areaIdParam) {
        const aid = Number(areaIdParam);
        const areaNameRef = String(areaMap.get(aid)?.name || '').toLowerCase();
        const matchById = c.areaId === aid;
        const matchByName = Boolean(areaNameRef && c.areaName.toLowerCase() === areaNameRef);
        if (!matchById && !matchByName) return false;
      }
      if (startDateParam && c.dateKey && c.dateKey < startDateParam) return false;
      if (endDateParam && c.dateKey && c.dateKey > endDateParam) return false;
      if (searchParam) {
        const hay = [
          c.businessName,
          c.placeType,
          c.ownerName,
          c.phone,
          c.address,
          c.areaName,
          c.subAreaName,
          c.productsText,
          c.spreadingNotes,
          c.createdByName,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(searchParam)) return false;
      }
      return true;
    });

    const counts = {
      all: filtered.length,
      warung: filtered.filter((c) => c.placeType === 'Warung').length,
      lapak: filtered.filter((c) => c.placeType === 'Lapak').length,
      pembakar: filtered.filter((c) => c.placeType === 'Pembakar').length,
    };

    const scopeDescription =
      viewerRank >= 6
        ? 'Akses Penuh Nasional (Super Admin)'
        : viewerRank === 5
        ? 'Cakupan Nasional (NSM)'
        : `Cakupan Area & Tim ${viewer.role} (${viewer.areaName || viewer.fullName})`;

    return {
      customers: filtered,
      counts,
      scopeDescription,
      usingFallbackStorage,
    } as T;
  }

  if (pathname === '/api/spreading-customers' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);

    const {
      businessName,
      placeType,
      ownerName,
      phone,
      address,
      areaId,
      areaName,
      subAreaId,
      subAreaName,
      lat,
      lng,
      accuracy,
      productsText,
      spreadingNotes,
      photoBase64,
      dailyReportId,
      dateKey,
    } = bodyObj || {};

    const cleanName = String(businessName || '').trim();
    if (cleanName.length < 2) {
      throw new ApiError('Nama usaha / kustomer wajib diisi minimal 2 karakter.', 400);
    }

    let photoFilename = '';
    let photoUrl = '';
    if (typeof photoBase64 === 'string' && photoBase64.startsWith('data:')) {
      const uploaded = await uploadDataUrlWithPublicUrl(photoBase64, 'spreading-photos');
      photoFilename = uploaded.storagePath;
      photoUrl = uploaded.publicUrl;
    }

    let resolvedAreaId =
      areaId !== undefined && areaId !== null && areaId !== '' ? Number(areaId) : user.areaId ?? null;
    let resolvedAreaName = String(areaName || '').trim();
    if (resolvedAreaId && !resolvedAreaName) {
      const { data: aRow } = await supabase.from('areas').select('name').eq('id', resolvedAreaId).maybeSingle();
      resolvedAreaName = aRow?.name || user.areaName || '';
    } else if (!resolvedAreaName) {
      resolvedAreaName = user.areaName || '';
    }

    const nowIso = new Date().toISOString();
    const dKey = dateKey && /^\d{4}-\d{2}-\d{2}$/.test(String(dateKey)) ? String(dateKey) : getJakartaDateKey(nowIso);

    const saved = await insertSpreadingCustomerSafe(supabase, {
      businessName: cleanName.slice(0, 140),
      placeType: normalizeSpreadingPlaceType(placeType),
      ownerName: String(ownerName || '').trim().slice(0, 120),
      phone: String(phone || '').trim().slice(0, 40),
      address: String(address || '').trim().slice(0, 300),
      areaId: Number.isFinite(Number(resolvedAreaId)) && Number(resolvedAreaId) > 0 ? Number(resolvedAreaId) : null,
      areaName: resolvedAreaName.slice(0, 100),
      subAreaId:
        subAreaId !== undefined && subAreaId !== null && subAreaId !== ''
          ? Number(subAreaId)
          : user.subAreaId ?? null,
      subAreaName: String(subAreaName || user.subAreaName || '').trim().slice(0, 100),
      lat: lat !== undefined && lat !== null && lat !== '' ? Number(lat) : null,
      lng: lng !== undefined && lng !== null && lng !== '' ? Number(lng) : null,
      accuracy: accuracy !== undefined && accuracy !== null && accuracy !== '' ? Number(accuracy) : null,
      productsText: String(productsText || '').trim().slice(0, 500),
      spreadingNotes: String(spreadingNotes || '').trim().slice(0, 600),
      photoFilename,
      photoUrl,
      dailyReportId: dailyReportId ? Number(dailyReportId) : null,
      createdByUserId: Number(user.id),
      createdByName: String(user.fullName || '').trim(),
      dateKey: dKey,
      createdAt: nowIso,
    });

    dispatchMonitoringUpdated('spreading_customers');
    return {
      customer: saved.customer,
      usingFallbackStorage: saved.usingFallbackStorage,
    } as T;
  }

  const spreadingUpdateMatch = pathname.match(/^\/api\/spreading-customers\/(\d+)$/);
  if (spreadingUpdateMatch && method === 'PUT') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    const viewerRank = getRoleRank(viewer.role);
    if (viewerRank < 3) {
      throw new ApiError(
        'Akses ditolak. Hanya peran ASM ke atas yang dapat merevisi data kustomer Warung / Lapak / Pembakar.',
        403
      );
    }

    const spId = Number(spreadingUpdateMatch[1]);
    if (!Number.isInteger(spId) || spId <= 0) {
      throw new ApiError('ID kustomer tidak valid.', 400);
    }

    const {
      businessName,
      placeType,
      ownerName,
      phone,
      address,
      areaId,
      areaName,
      subAreaId,
      subAreaName,
      lat,
      lng,
      productsText,
      spreadingNotes,
    } = bodyObj || {};

    const cleanName = String(businessName || '').trim();
    if (cleanName.length < 2) {
      throw new ApiError('Nama usaha / kustomer wajib diisi minimal 2 karakter.', 400);
    }

    const [usersRes, areasRes] = await Promise.all([
      supabase.from('users').select('id, full_name, phone, role, employee_category, leader_id, area_id, area_ids_json, is_active, areas(name)'),
      supabase.from('areas').select('id, name, is_active'),
    ]);
    const areaMap = new Map<number, any>((areasRes.data || []).map((a: any) => [Number(a.id), a]));
    const { manageableUserIdSet } = resolveScopedUsersForTargets(
      viewer,
      usersRes.data || [],
      areaMap
    );
    const viewerAreaIds = parseUserAreaIds(viewer.areaIds, viewer.areaId);

    const canEditRecord = (rec: ReturnType<typeof mapSpreadingCustomerRow>) => {
      if (viewerRank >= 6) return true;
      if (viewerRank === 5 && viewerAreaIds.length === 0) return true;
      if (rec.createdByUserId && (rec.createdByUserId === Number(viewer.id) || manageableUserIdSet.has(rec.createdByUserId))) {
        return true;
      }
      if (rec.areaId && viewerAreaIds.includes(Number(rec.areaId))) return true;
      return false;
    };

    const resolvedAreaId =
      areaId !== undefined && areaId !== null && areaId !== '' ? Number(areaId) : null;
    const resolvedAreaName =
      String(areaName || '').trim() ||
      (resolvedAreaId && areaMap.has(resolvedAreaId) ? String(areaMap.get(resolvedAreaId)?.name || '') : '');
    const nowIso = new Date().toISOString();

    const existingRes = await supabase
      .from('spreading_customers')
      .select('*')
      .eq('id', spId)
      .maybeSingle();

    if (existingRes.error && isMissingTableOrSchemaCacheError(existingRes.error, 'spreading_customers')) {
      const list = await loadSpreadingCustomersFallback(supabase);
      const targetIdx = list.findIndex((item) => Number(item.id) === spId);
      if (targetIdx < 0) throw new ApiError('Data kustomer tidak ditemukan.', 404);
      if (!canEditRecord(list[targetIdx])) {
        throw new ApiError('Akses ditolak. Data ini berada di luar cakupan area atau tim Anda.', 403);
      }
      const updated = mapSpreadingCustomerRow({
        ...list[targetIdx],
        businessName: cleanName.slice(0, 140),
        placeType: normalizeSpreadingPlaceType(placeType),
        ownerName: String(ownerName ?? list[targetIdx].ownerName ?? '').trim().slice(0, 120),
        phone: String(phone ?? list[targetIdx].phone ?? '').trim().slice(0, 40),
        address: String(address ?? list[targetIdx].address ?? '').trim().slice(0, 300),
        areaId: resolvedAreaId,
        areaName: resolvedAreaName.slice(0, 100),
        subAreaId:
          subAreaId !== undefined && subAreaId !== null && subAreaId !== '' ? Number(subAreaId) : null,
        subAreaName: String(subAreaName ?? '').trim().slice(0, 100),
        lat: lat !== undefined && lat !== null && lat !== '' ? Number(lat) : list[targetIdx].lat,
        lng: lng !== undefined && lng !== null && lng !== '' ? Number(lng) : list[targetIdx].lng,
        productsText: String(productsText ?? list[targetIdx].productsText ?? '').trim().slice(0, 500),
        spreadingNotes: String(spreadingNotes ?? list[targetIdx].spreadingNotes ?? '').trim().slice(0, 600),
        updatedByUserId: Number(viewer.id),
        updatedByName: String(viewer.fullName || '').trim(),
        updatedAt: nowIso,
      });
      list[targetIdx] = updated;
      await saveSpreadingCustomersFallback(supabase, list);
      dispatchMonitoringUpdated('spreading_customers');
      return { customer: updated, usingFallbackStorage: true } as T;
    }

    if (existingRes.error) throw new ApiError(existingRes.error.message, 400);
    if (!existingRes.data) throw new ApiError('Data kustomer tidak ditemukan.', 404);
    const existingMapped = mapSpreadingCustomerRow(existingRes.data);
    if (!canEditRecord(existingMapped)) {
      throw new ApiError('Akses ditolak. Data ini berada di luar cakupan area atau tim Anda.', 403);
    }

    const baseUpdate: Record<string, any> = {
      business_name: cleanName.slice(0, 140),
      place_type: normalizeSpreadingPlaceType(placeType),
      owner_name: String(ownerName ?? existingMapped.ownerName ?? '').trim().slice(0, 120),
      phone: String(phone ?? existingMapped.phone ?? '').trim().slice(0, 40),
      address: String(address ?? existingMapped.address ?? '').trim().slice(0, 300),
      area_id: resolvedAreaId,
      area_name: resolvedAreaName.slice(0, 100),
      sub_area_id:
        subAreaId !== undefined && subAreaId !== null && subAreaId !== '' ? Number(subAreaId) : null,
      sub_area_name: String(subAreaName ?? '').trim().slice(0, 100),
      lat: lat !== undefined && lat !== null && lat !== '' ? Number(lat) : existingMapped.lat,
      lng: lng !== undefined && lng !== null && lng !== '' ? Number(lng) : existingMapped.lng,
      products_text: String(productsText ?? existingMapped.productsText ?? '').trim().slice(0, 500),
      spreading_notes: String(spreadingNotes ?? existingMapped.spreadingNotes ?? '').trim().slice(0, 600),
    };

    let updRes = await supabase
      .from('spreading_customers')
      .update({
        ...baseUpdate,
        updated_by_user_id: Number(viewer.id),
        updated_by_name: String(viewer.fullName || '').trim(),
        updated_at: nowIso,
      })
      .eq('id', spId)
      .select()
      .single();

    if (updRes.error && isMissingColumnOrSchemaCacheError(updRes.error)) {
      updRes = await supabase
        .from('spreading_customers')
        .update(baseUpdate)
        .eq('id', spId)
        .select()
        .single();
    }

    if (updRes.error || !updRes.data) {
      throw new ApiError(updRes.error?.message || 'Gagal memperbarui data kustomer.', 400);
    }

    dispatchMonitoringUpdated('spreading_customers');
    return { customer: mapSpreadingCustomerRow(updRes.data), usingFallbackStorage: false } as T;
  }

  if (spreadingUpdateMatch && method === 'DELETE') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    const viewerRank = getRoleRank(viewer.role);
    if (viewerRank < 3) {
      throw new ApiError(
        'Akses ditolak. Hanya peran ASM ke atas yang dapat menghapus data kustomer Warung / Lapak / Pembakar.',
        403
      );
    }
    const spId = Number(spreadingUpdateMatch[1]);
    if (!Number.isInteger(spId) || spId <= 0) {
      throw new ApiError('ID kustomer tidak valid.', 400);
    }

    const [usersRes, areasRes] = await Promise.all([
      supabase.from('users').select('id, full_name, phone, role, employee_category, leader_id, area_id, area_ids_json, is_active, areas(name)'),
      supabase.from('areas').select('id, name, is_active'),
    ]);
    const areaMap = new Map<number, any>((areasRes.data || []).map((a: any) => [Number(a.id), a]));
    const { manageableUserIdSet } = resolveScopedUsersForTargets(
      viewer,
      usersRes.data || [],
      areaMap
    );
    const viewerAreaIds = parseUserAreaIds(viewer.areaIds, viewer.areaId);

    const canDeleteRecord = (rec: ReturnType<typeof mapSpreadingCustomerRow>) => {
      if (viewerRank >= 6) return true;
      if (viewerRank === 5 && viewerAreaIds.length === 0) return true;
      if (rec.createdByUserId && (rec.createdByUserId === Number(viewer.id) || manageableUserIdSet.has(rec.createdByUserId))) {
        return true;
      }
      if (rec.areaId && viewerAreaIds.includes(Number(rec.areaId))) return true;
      return false;
    };

    const existingRes = await supabase
      .from('spreading_customers')
      .select('*')
      .eq('id', spId)
      .maybeSingle();

    if (existingRes.error && isMissingTableOrSchemaCacheError(existingRes.error, 'spreading_customers')) {
      const list = await loadSpreadingCustomersFallback(supabase);
      const found = list.find((item) => Number(item.id) === spId);
      if (!found) throw new ApiError('Data kustomer tidak ditemukan.', 404);
      if (!canDeleteRecord(found)) {
        throw new ApiError('Akses ditolak. Data ini berada di luar cakupan area atau tim Anda.', 403);
      }
      await saveSpreadingCustomersFallback(
        supabase,
        list.filter((item) => Number(item.id) !== spId)
      );
      dispatchMonitoringUpdated('spreading_customers');
      return { ok: true, usingFallbackStorage: true } as T;
    }

    if (existingRes.error) throw new ApiError(existingRes.error.message, 400);
    if (!existingRes.data) throw new ApiError('Data kustomer tidak ditemukan.', 404);
    const mappedExisting = mapSpreadingCustomerRow(existingRes.data);
    if (!canDeleteRecord(mappedExisting)) {
      throw new ApiError('Akses ditolak. Data ini berada di luar cakupan area atau tim Anda.', 403);
    }

    await removeStoragePhotoPaths(supabase, [
      existingRes.data.photo_filename,
      existingRes.data.photo_url,
    ]);
    const delRes = await supabase.from('spreading_customers').delete().eq('id', spId);
    if (delRes.error) throw new ApiError(delRes.error.message, 400);
    dispatchMonitoringUpdated('spreading_customers');
    return { ok: true, usingFallbackStorage: false } as T;
  }

  const spreadingPhotoMatch = pathname.match(/^\/api\/spreading-customers\/(\d+)\/photo$/);
  if (spreadingPhotoMatch && method === 'DELETE') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    const viewerRank = getRoleRank(viewer.role);
    if (viewerRank < 3) {
      throw new ApiError(
        'Akses ditolak. Hanya peran ASM ke atas yang dapat menghapus foto kustomer Warung / Lapak / Pembakar.',
        403
      );
    }
    const spId = Number(spreadingPhotoMatch[1]);
    if (!Number.isInteger(spId) || spId <= 0) {
      throw new ApiError('ID kustomer tidak valid.', 400);
    }

    const [usersRes, areasRes] = await Promise.all([
      supabase.from('users').select('id, full_name, phone, role, employee_category, leader_id, area_id, area_ids_json, is_active, areas(name)'),
      supabase.from('areas').select('id, name, is_active'),
    ]);
    const areaMap = new Map<number, any>((areasRes.data || []).map((a: any) => [Number(a.id), a]));
    const { manageableUserIdSet } = resolveScopedUsersForTargets(
      viewer,
      usersRes.data || [],
      areaMap
    );
    const viewerAreaIds = parseUserAreaIds(viewer.areaIds, viewer.areaId);
    const canManageRecord = (rec: ReturnType<typeof mapSpreadingCustomerRow>) => {
      if (viewerRank >= 6) return true;
      if (viewerRank === 5 && viewerAreaIds.length === 0) return true;
      if (rec.createdByUserId && (rec.createdByUserId === Number(viewer.id) || manageableUserIdSet.has(rec.createdByUserId))) {
        return true;
      }
      if (rec.areaId && viewerAreaIds.includes(Number(rec.areaId))) return true;
      return false;
    };

    const existingRes = await supabase
      .from('spreading_customers')
      .select('*')
      .eq('id', spId)
      .maybeSingle();

    if (existingRes.error && isMissingTableOrSchemaCacheError(existingRes.error, 'spreading_customers')) {
      const list = await loadSpreadingCustomersFallback(supabase);
      const idx = list.findIndex((item) => Number(item.id) === spId);
      if (idx < 0) throw new ApiError('Data kustomer tidak ditemukan.', 404);
      const found = list[idx];
      if (!canManageRecord(found)) {
        throw new ApiError('Akses ditolak. Data ini berada di luar cakupan area atau tim Anda.', 403);
      }
      await removeStoragePhotoPaths(supabase, [found.photoFilename, found.photoUrl]);
      const updated = {
        ...found,
        photoFilename: '',
        photoUrl: '',
        updatedByUserId: Number(viewer.id),
        updatedByName: viewer.fullName || '',
        updatedAt: new Date().toISOString(),
      };
      list[idx] = updated;
      await saveSpreadingCustomersFallback(supabase, list);
      dispatchMonitoringUpdated('spreading_customers');
      return { ok: true, customer: updated, usingFallbackStorage: true } as T;
    }

    if (existingRes.error) throw new ApiError(existingRes.error.message, 400);
    if (!existingRes.data) throw new ApiError('Data kustomer tidak ditemukan.', 404);
    const mapped = mapSpreadingCustomerRow(existingRes.data);
    if (!canManageRecord(mapped)) {
      throw new ApiError('Akses ditolak. Data ini berada di luar cakupan area atau tim Anda.', 403);
    }

    await removeStoragePhotoPaths(supabase, [
      existingRes.data.photo_filename,
      existingRes.data.photo_url,
    ]);

    const nowIso = new Date().toISOString();
    let updRes = await supabase
      .from('spreading_customers')
      .update({
        photo_filename: '',
        photo_url: '',
        updated_by_user_id: Number(viewer.id),
        updated_by_name: viewer.fullName || '',
        updated_at: nowIso,
      })
      .eq('id', spId)
      .select()
      .single();

    if (updRes.error && /photo_url/i.test(updRes.error.message || '')) {
      updRes = await supabase
        .from('spreading_customers')
        .update({
          photo_filename: '',
          updated_by_user_id: Number(viewer.id),
          updated_by_name: viewer.fullName || '',
          updated_at: nowIso,
        })
        .eq('id', spId)
        .select()
        .single();
    }
    if (updRes.error || !updRes.data) {
      throw new ApiError(updRes.error?.message || 'Gagal menghapus foto kustomer.', 400);
    }
    dispatchMonitoringUpdated('spreading_customers');
    return { ok: true, customer: mapSpreadingCustomerRow(updRes.data), usingFallbackStorage: false } as T;
  }

  // Update NOO checklist booleans & registration status from Monitoring / Leader / Owner
  const nooStatusMatch = pathname.match(/^\/api\/sales-rep\/reports\/(\d+)\/noo-status$/);
  if (nooStatusMatch && method === 'PUT') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    const reportId = Number(nooStatusMatch[1]);
    if (!Number.isInteger(reportId) || reportId <= 0) {
      throw new ApiError('ID laporan NOO tidak valid.', 400);
    }

    const [{ data: existing, error: fetchErr }, usersRes] = await Promise.all([
      supabase.from('sales_rep_reports').select('*').eq('id', reportId).maybeSingle(),
      supabase.from('users').select('id, full_name, role, leader_id, area_id, is_active'),
    ]);
    if (fetchErr || !existing) throw new ApiError('Laporan NOO tidak ditemukan.', 404);
    if (existing.sub_type !== 'noo') {
      throw new ApiError('Laporan ini bukan merupakan data NOO (New Open Outlet).', 400);
    }

    const hierarchy = resolveNooHierarchyScope(viewer, usersRes.data || []);
    const creatorUserId = Number(existing.user_id || 0);
    if (!hierarchy.canEditCreator(creatorUserId)) {
      throw new ApiError(
        'Akses ditolak. Data NOO ini berada di luar rantai hirarki Anda.',
        403
      );
    }

    const currentMetaMap = await loadNooMetaFallbackMap(supabase);
    const currentChecklist = resolveNooChecklistFromRow(existing, currentMetaMap[`sr:${reportId}`] || null);
    const requestedStatus =
      bodyObj?.registrationStatus !== undefined
        ? normalizeNooRegistrationStatus(bodyObj.registrationStatus)
        : currentChecklist.registrationStatus;

    if (
      bodyObj?.registrationStatus !== undefined &&
      requestedStatus !== currentChecklist.registrationStatus &&
      !hierarchy.canApproveCreator(creatorUserId)
    ) {
      throw new ApiError(
        'Akses ditolak. Hanya atasan dalam rantai hirarki yang berhak mengubah status persetujuan NOO.',
        403
      );
    }

    const nextChecklist: NooChecklistMeta = {
      formFilled: bodyObj?.formFilled !== undefined ? Boolean(bodyObj.formFilled) : currentChecklist.formFilled,
      ktpCompleted: bodyObj?.ktpCompleted !== undefined ? Boolean(bodyObj.ktpCompleted) : currentChecklist.ktpCompleted,
      npwpCompleted: bodyObj?.npwpCompleted !== undefined ? Boolean(bodyObj.npwpCompleted) : currentChecklist.npwpCompleted,
      siupCompleted: bodyObj?.siupCompleted !== undefined ? Boolean(bodyObj.siupCompleted) : currentChecklist.siupCompleted,
      registrationStatus: requestedStatus,
    };

    const nowIso = new Date().toISOString();
    let usedColumnFallback = false;
    let updRes = await supabase
      .from('sales_rep_reports')
      .update({
        form_filled: nextChecklist.formFilled,
        ktp_completed: nextChecklist.ktpCompleted,
        npwp_completed: nextChecklist.npwpCompleted,
        siup_completed: nextChecklist.siupCompleted,
        registration_status: nextChecklist.registrationStatus,
        updated_at: nowIso,
      })
      .eq('id', reportId)
      .select()
      .single();

    if (
      updRes.error &&
      isMissingColumnOrSchemaCacheError(updRes.error, [
        'form_filled',
        'ktp_completed',
        'npwp_completed',
        'siup_completed',
        'registration_status',
        'updated_at',
      ])
    ) {
      const retryNoUpdatedAt = await supabase
        .from('sales_rep_reports')
        .update({
          form_filled: nextChecklist.formFilled,
          ktp_completed: nextChecklist.ktpCompleted,
          npwp_completed: nextChecklist.npwpCompleted,
          siup_completed: nextChecklist.siupCompleted,
          registration_status: nextChecklist.registrationStatus,
        })
        .eq('id', reportId)
        .select()
        .single();
      if (!retryNoUpdatedAt.error) {
        updRes = retryNoUpdatedAt;
      } else if (
        isMissingColumnOrSchemaCacheError(retryNoUpdatedAt.error, [
          'form_filled',
          'ktp_completed',
          'npwp_completed',
          'siup_completed',
          'registration_status',
        ])
      ) {
        usedColumnFallback = true;
      } else {
        throw new ApiError(retryNoUpdatedAt.error.message, 400);
      }
    } else if (updRes.error) {
      throw new ApiError(updRes.error.message, 400);
    }

    const creatorUser = hierarchy.userById.get(creatorUserId);
    const parsedPhotos = safeJsonParse<any[]>(existing.photos_json, []);
    const firstPhotoFilename = String(parsedPhotos[0]?.photoFilename || parsedPhotos[0]?.filename || '').trim();
    const firstPhotoUrl =
      String(parsedPhotos[0]?.photoUrl || parsedPhotos[0]?.photo_url || '').trim() ||
      (firstPhotoFilename ? resolveStorageUrl(firstPhotoFilename) : '');
    let savedOutlet: ReturnType<typeof mapNooOutletRow> | null = null;
    try {
      const upserted = await upsertNooOutletSafe(supabase, {
        outletName: String(existing.outlet_name || '').trim() || `Outlet #${reportId}`,
        outletAddress: String(existing.outlet_address || '').trim(),
        outletOwner: String(existing.outlet_owner || '').trim(),
        outletPhone: String(existing.outlet_phone || '').trim(),
        outletType: String(existing.outlet_type || '').trim(),
        outletPotential: String(existing.outlet_potential || '').trim(),
        areaId: existing.area_id ? Number(existing.area_id) : null,
        areaName: existing.area_name || '',
        subAreaId: existing.sub_area_id ? Number(existing.sub_area_id) : null,
        subAreaName: existing.sub_area_name || '',
        lat: existing.lat !== null && existing.lat !== undefined ? Number(existing.lat) : null,
        lng: existing.lng !== null && existing.lng !== undefined ? Number(existing.lng) : null,
        accuracy: existing.accuracy !== null && existing.accuracy !== undefined ? Number(existing.accuracy) : null,
        formFilled: nextChecklist.formFilled,
        ktpCompleted: nextChecklist.ktpCompleted,
        npwpCompleted: nextChecklist.npwpCompleted,
        siupCompleted: nextChecklist.siupCompleted,
        registrationStatus: nextChecklist.registrationStatus,
        notes: String(existing.notes || '').trim(),
        fieldNotes: String(existing.field_notes || '').trim(),
        photoFilename: firstPhotoFilename,
        photoUrl: firstPhotoUrl,
        salesRepReportId: reportId,
        createdByUserId: creatorUserId || null,
        createdByName: creatorUser?.full_name || '',
        updatedByUserId: Number(viewer.id),
        updatedByName: viewer.fullName || '',
        dateKey: existing.date_key || getJakartaDateKey(),
        timestampIso: nowIso,
      });
      savedOutlet = upserted.outlet;
    } catch {
      // Non-fatal
    }

    if (usedColumnFallback) {
      await saveNooMetaFallbackEntry(
        supabase,
        [`sr:${reportId}`, savedOutlet?.id ? `noo:${savedOutlet.id}` : ''],
        nextChecklist
      );
    }

    dispatchMonitoringUpdated('noo-status');
    return {
      ok: true,
      reportId,
      ...nextChecklist,
      nooOutlet: savedOutlet,
      usingFallbackStorage: usedColumnFallback,
    } as T;
  }

  // Dedicated CRUD for public.noo_outlets with STRICT recursive creator-and-upline hierarchy visibility
  if (pathname === '/api/noo-outlets' && method === 'GET') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);

    const statusFilter = (searchParams.get('registrationStatus') || 'all').trim();
    const checklistFilter = (searchParams.get('checklistFilter') || 'all').trim();
    const areaFilter = searchParams.get('areaId') ? Number(searchParams.get('areaId')) : null;
    const startDate = (searchParams.get('startDate') || '').trim();
    const endDate = (searchParams.get('endDate') || '').trim();
    const searchQ = (searchParams.get('search') || '').trim().toLowerCase();

    const [nooLookup, srNooRes, usersRes, areasRes] = await Promise.all([
      loadNooOutletsAndMetaSafe(supabase),
      supabase
        .from('sales_rep_reports')
        .select('*')
        .eq('sub_type', 'noo')
        .order('reported_at', { ascending: false }),
      supabase.from('users').select('id, full_name, phone, role, employee_category, leader_id, area_id, is_active, areas(name)'),
      supabase.from('areas').select('id, name, is_active'),
    ]);

    const rawUsers = usersRes.data || [];
    const areaMap = new Map<number, any>((areasRes.data || []).map((a: any) => [Number(a.id), a]));
    const hierarchy = resolveNooHierarchyScope(viewer, rawUsers);

    // Bridge any legacy sales_rep_reports (sub_type = 'noo') not yet present in public.noo_outlets
    const mergedRawOutlets: ReturnType<typeof mapNooOutletRow>[] = [...nooLookup.outlets];
    const linkedSrIds = new Set<number>(
      nooLookup.outlets
        .map((o) => Number(o.salesRepReportId || 0))
        .filter((id) => id > 0)
    );

    for (const sr of srNooRes.data || []) {
      const srId = Number(sr.id || 0);
      if (!srId || linkedSrIds.has(srId)) continue;
      const parsedPhotos = safeJsonParse<any[]>(sr.photos_json, []);
      const firstPhotoFilename = String(parsedPhotos[0]?.photoFilename || parsedPhotos[0]?.filename || '').trim();
      const firstPhotoUrl =
        String(parsedPhotos[0]?.photoUrl || parsedPhotos[0]?.photo_url || '').trim() ||
        (firstPhotoFilename ? resolveStorageUrl(firstPhotoFilename) : '');
      const creatorU = hierarchy.userById.get(Number(sr.user_id || 0));
      const checklist = resolveNooChecklistFromRow(sr, nooLookup.metaFallbackMap[`sr:${srId}`] || null);
      mergedRawOutlets.push(
        mapNooOutletRow({
          id: -srId,
          outlet_name: sr.outlet_name || sr.client_name || `Outlet #${srId}`,
          outlet_address: sr.outlet_address || '',
          outlet_owner: sr.outlet_owner || '',
          outlet_phone: sr.outlet_phone || '',
          outlet_type: sr.outlet_type || 'Toko Sembako',
          outlet_potential: sr.outlet_potential || '',
          area_id: sr.area_id ?? creatorU?.area_id ?? null,
          area_name: sr.area_name || creatorU?.areas?.name || (sr.area_id ? areaMap.get(Number(sr.area_id))?.name || '' : ''),
          sub_area_id: sr.sub_area_id ?? null,
          sub_area_name: sr.sub_area_name || '',
          lat: sr.lat,
          lng: sr.lng,
          accuracy: sr.accuracy,
          form_filled: checklist.formFilled,
          ktp_completed: checklist.ktpCompleted,
          npwp_completed: checklist.npwpCompleted,
          siup_completed: checklist.siupCompleted,
          registration_status: checklist.registrationStatus,
          notes: sr.notes || '',
          field_notes: sr.field_notes || '',
          photo_filename: firstPhotoFilename,
          photo_url: firstPhotoUrl,
          sales_rep_report_id: srId,
          created_by_user_id: Number(sr.user_id || 0) || null,
          created_by_name: creatorU?.full_name || '',
          updated_by_user_id: Number(sr.user_id || 0) || null,
          updated_by_name: creatorU?.full_name || '',
          date_key: sr.date_key || getJakartaDateKey(sr.reported_at),
          created_at: sr.reported_at || '',
          updated_at: sr.updated_at || sr.reported_at || '',
        })
      );
    }

    // Strict recursive hierarchy filter (creator OR recursive upline ONLY)
    const scopedOutlets = mergedRawOutlets
      .filter((o) => hierarchy.canViewCreator(o.createdByUserId))
      .map((o) => {
        const creator = o.createdByUserId ? hierarchy.userById.get(Number(o.createdByUserId)) : null;
        const leader =
          creator?.leader_id && hierarchy.userById.has(Number(creator.leader_id))
            ? hierarchy.userById.get(Number(creator.leader_id))
            : null;
        return {
          ...o,
          createdByName: o.createdByName || creator?.full_name || (o.createdByUserId ? `User #${o.createdByUserId}` : '-'),
          createdByRole: creator?.role || '',
          createdByLeaderName: leader?.full_name || '',
          areaName: o.areaName || (o.areaId ? areaMap.get(Number(o.areaId))?.name || '' : ''),
          canApprove: hierarchy.canApproveCreator(o.createdByUserId),
          canEdit: hierarchy.canEditCreator(o.createdByUserId),
          canDelete: hierarchy.canDeleteCreator(o.createdByUserId),
        };
      })
      .sort((a, b) => {
        const dtB = `${b.dateKey || ''} ${b.createdAt || ''}`;
        const dtA = `${a.dateKey || ''} ${a.createdAt || ''}`;
        return dtB.localeCompare(dtA);
      });

    const counts = {
      all: scopedOutlets.length,
      sedangProses: scopedOutlets.filter((o) => o.registrationStatus === 'sedang_proses_registrasi').length,
      telahDisetujui: scopedOutlets.filter((o) => o.registrationStatus === 'telah_disetujui').length,
      berkasLengkapWajib: scopedOutlets.filter((o) => o.formFilled && o.ktpCompleted && o.npwpCompleted).length,
    };

    const filtered = scopedOutlets.filter((o) => {
      if (statusFilter !== 'all' && o.registrationStatus !== statusFilter) return false;
      if (checklistFilter === 'wajib_lengkap' && !(o.formFilled && o.ktpCompleted && o.npwpCompleted)) return false;
      if (checklistFilter === 'wajib_belum' && o.formFilled && o.ktpCompleted && o.npwpCompleted) return false;
      if (checklistFilter === 'form_filled' && !o.formFilled) return false;
      if (checklistFilter === 'ktp_completed' && !o.ktpCompleted) return false;
      if (checklistFilter === 'npwp_completed' && !o.npwpCompleted) return false;
      if (checklistFilter === 'siup_completed' && !o.siupCompleted) return false;
      if (areaFilter && Number(o.areaId) !== areaFilter) return false;
      if (startDate && o.dateKey && o.dateKey < startDate) return false;
      if (endDate && o.dateKey && o.dateKey > endDate) return false;
      if (searchQ) {
        const hay = `${o.outletName} ${o.outletOwner} ${o.outletPhone} ${o.outletAddress} ${o.outletType} ${o.areaName} ${o.subAreaName} ${o.createdByName} ${o.createdByLeaderName || ''}`.toLowerCase();
        if (!hay.includes(searchQ)) return false;
      }
      return true;
    });

    return {
      outlets: filtered,
      counts,
      scopeDescription: hierarchy.scopeDescription,
      subordinateCount: hierarchy.subordinateUserIds.size,
      usingFallbackStorage: nooLookup.usingFallbackStorage,
    } as T;
  }

  if (pathname === '/api/noo-outlets' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);

    const outletName = String(bodyObj?.outletName || '').trim();
    if (outletName.length < 2) {
      throw new ApiError('Nama outlet NOO wajib diisi minimal 2 karakter.', 400);
    }

    const nowIso = new Date().toISOString();
    const dKey = String(bodyObj?.dateKey || '').trim() || getJakartaDateKey(nowIso);
    const resolvedAreaId = bodyObj?.areaId ? Number(bodyObj.areaId) : user.areaId ?? null;
    let resolvedAreaName = String(bodyObj?.areaName || '').trim();
    if (!resolvedAreaName && resolvedAreaId) {
      const { data: aRow } = await supabase.from('areas').select('name').eq('id', resolvedAreaId).maybeSingle();
      resolvedAreaName = aRow?.name || user.areaName || '';
    } else if (!resolvedAreaName) {
      resolvedAreaName = user.areaName || '';
    }

    // Sales (rank < 2) cannot self-approve on creation; always starts as 'sedang_proses_registrasi'
    const initialRegStatus: NooRegistrationStatusValue =
      getRoleRank(user.role) >= 2
        ? normalizeNooRegistrationStatus(bodyObj?.registrationStatus)
        : 'sedang_proses_registrasi';

    const upserted = await upsertNooOutletSafe(supabase, {
      outletName,
      outletAddress: String(bodyObj?.outletAddress || '').trim(),
      outletOwner: String(bodyObj?.outletOwner || '').trim(),
      outletPhone: String(bodyObj?.outletPhone || '').trim(),
      outletType: String(bodyObj?.outletType || 'Toko Sembako').trim(),
      outletPotential: String(bodyObj?.outletPotential || '').trim(),
      areaId: resolvedAreaId,
      areaName: resolvedAreaName,
      subAreaId: bodyObj?.subAreaId ? Number(bodyObj.subAreaId) : user.subAreaId ?? null,
      subAreaName: String(bodyObj?.subAreaName || user.subAreaName || '').trim(),
      lat: bodyObj?.lat !== undefined && bodyObj?.lat !== null && bodyObj?.lat !== '' ? Number(bodyObj.lat) : null,
      lng: bodyObj?.lng !== undefined && bodyObj?.lng !== null && bodyObj?.lng !== '' ? Number(bodyObj.lng) : null,
      accuracy: bodyObj?.accuracy !== undefined && bodyObj?.accuracy !== null ? Number(bodyObj.accuracy) : null,
      formFilled: Boolean(bodyObj?.formFilled),
      ktpCompleted: Boolean(bodyObj?.ktpCompleted),
      npwpCompleted: Boolean(bodyObj?.npwpCompleted),
      siupCompleted: Boolean(bodyObj?.siupCompleted),
      registrationStatus: initialRegStatus,
      notes: String(bodyObj?.notes || '').trim(),
      fieldNotes: String(bodyObj?.fieldNotes || '').trim(),
      photoFilename: String(bodyObj?.photoFilename || '').trim(),
      photoUrl: String(bodyObj?.photoUrl || '').trim(),
      salesRepReportId: bodyObj?.salesRepReportId ? Number(bodyObj.salesRepReportId) : null,
      createdByUserId: Number(user.id),
      createdByName: user.fullName || '',
      updatedByUserId: Number(user.id),
      updatedByName: user.fullName || '',
      dateKey: dKey,
      timestampIso: nowIso,
    });

    dispatchMonitoringUpdated('noo_outlets');
    return { outlet: upserted.outlet, usingFallbackStorage: upserted.usingFallbackStorage } as T;
  }

  const nooOutletIdMatch = pathname.match(/^\/api\/noo-outlets\/(-?\d+)$/);
  if (nooOutletIdMatch && method === 'PUT') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    const nooId = Number(nooOutletIdMatch[1]);
    if (!Number.isInteger(nooId) || nooId === 0) {
      throw new ApiError('ID NOO outlet tidak valid.', 400);
    }

    const usersRes = await supabase
      .from('users')
      .select('id, full_name, phone, role, employee_category, leader_id, area_id, is_active');
    const hierarchy = resolveNooHierarchyScope(viewer, usersRes.data || []);
    const nowIso = new Date().toISOString();

    // Handle bridged legacy sales_rep_reports NOO records (negative ID = -salesRepReportId)
    if (nooId < 0) {
      const linkedSrId = Math.abs(nooId);
      const { data: srRow, error: srErr } = await supabase
        .from('sales_rep_reports')
        .select('*')
        .eq('id', linkedSrId)
        .eq('sub_type', 'noo')
        .maybeSingle();
      if (srErr || !srRow) throw new ApiError('Data NOO tidak ditemukan.', 404);
      const creatorId = Number(srRow.user_id || 0);
      if (!hierarchy.canEditCreator(creatorId)) {
        throw new ApiError('Akses ditolak. Data NOO ini berada di luar rantai hirarki Anda.', 403);
      }

      const currentMeta = resolveNooChecklistFromRow(
        srRow,
        (await loadNooMetaFallbackMap(supabase))[`sr:${linkedSrId}`] || null
      );
      const requestedStatus =
        bodyObj?.registrationStatus !== undefined
          ? normalizeNooRegistrationStatus(bodyObj.registrationStatus)
          : currentMeta.registrationStatus;

      if (
        bodyObj?.registrationStatus !== undefined &&
        requestedStatus !== currentMeta.registrationStatus &&
        !hierarchy.canApproveCreator(creatorId)
      ) {
        throw new ApiError(
          'Akses ditolak. Hanya atasan dalam rantai hirarki yang berhak menyetujui status pendaftaran NOO.',
          403
        );
      }

      const nextChecklist: NooChecklistMeta = {
        formFilled: bodyObj?.formFilled !== undefined ? Boolean(bodyObj.formFilled) : currentMeta.formFilled,
        ktpCompleted: bodyObj?.ktpCompleted !== undefined ? Boolean(bodyObj.ktpCompleted) : currentMeta.ktpCompleted,
        npwpCompleted: bodyObj?.npwpCompleted !== undefined ? Boolean(bodyObj.npwpCompleted) : currentMeta.npwpCompleted,
        siupCompleted: bodyObj?.siupCompleted !== undefined ? Boolean(bodyObj.siupCompleted) : currentMeta.siupCompleted,
        registrationStatus: requestedStatus,
      };

      const creatorUser = hierarchy.userById.get(creatorId);
      const parsedPhotos = safeJsonParse<any[]>(srRow.photos_json, []);
      const firstPhotoFilename = String(parsedPhotos[0]?.photoFilename || parsedPhotos[0]?.filename || '').trim();
      const firstPhotoUrl =
        String(parsedPhotos[0]?.photoUrl || parsedPhotos[0]?.photo_url || '').trim() ||
        (firstPhotoFilename ? resolveStorageUrl(firstPhotoFilename) : '');

      const upserted = await upsertNooOutletSafe(supabase, {
        outletName: bodyObj?.outletName !== undefined ? String(bodyObj.outletName).trim() : String(srRow.outlet_name || '').trim(),
        outletAddress: bodyObj?.outletAddress !== undefined ? String(bodyObj.outletAddress).trim() : String(srRow.outlet_address || '').trim(),
        outletOwner: bodyObj?.outletOwner !== undefined ? String(bodyObj.outletOwner).trim() : String(srRow.outlet_owner || '').trim(),
        outletPhone: bodyObj?.outletPhone !== undefined ? String(bodyObj.outletPhone).trim() : String(srRow.outlet_phone || '').trim(),
        outletType: bodyObj?.outletType !== undefined ? String(bodyObj.outletType).trim() : String(srRow.outlet_type || 'Toko Sembako').trim(),
        outletPotential: bodyObj?.outletPotential !== undefined ? String(bodyObj.outletPotential).trim() : String(srRow.outlet_potential || '').trim(),
        areaId: bodyObj?.areaId !== undefined ? (bodyObj.areaId ? Number(bodyObj.areaId) : null) : srRow.area_id ? Number(srRow.area_id) : null,
        areaName: bodyObj?.areaName !== undefined ? String(bodyObj.areaName).trim() : String(srRow.area_name || '').trim(),
        subAreaId: srRow.sub_area_id ? Number(srRow.sub_area_id) : null,
        subAreaName: bodyObj?.subAreaName !== undefined ? String(bodyObj.subAreaName).trim() : String(srRow.sub_area_name || '').trim(),
        lat: bodyObj?.lat !== undefined && bodyObj?.lat !== '' ? Number(bodyObj.lat) : srRow.lat !== null && srRow.lat !== undefined ? Number(srRow.lat) : null,
        lng: bodyObj?.lng !== undefined && bodyObj?.lng !== '' ? Number(bodyObj.lng) : srRow.lng !== null && srRow.lng !== undefined ? Number(srRow.lng) : null,
        accuracy: srRow.accuracy !== null && srRow.accuracy !== undefined ? Number(srRow.accuracy) : null,
        formFilled: nextChecklist.formFilled,
        ktpCompleted: nextChecklist.ktpCompleted,
        npwpCompleted: nextChecklist.npwpCompleted,
        siupCompleted: nextChecklist.siupCompleted,
        registrationStatus: nextChecklist.registrationStatus,
        notes: bodyObj?.notes !== undefined ? String(bodyObj.notes).trim() : String(srRow.notes || '').trim(),
        fieldNotes: bodyObj?.fieldNotes !== undefined ? String(bodyObj.fieldNotes).trim() : String(srRow.field_notes || '').trim(),
        photoFilename: firstPhotoFilename,
        photoUrl: firstPhotoUrl,
        salesRepReportId: linkedSrId,
        createdByUserId: creatorId || null,
        createdByName: creatorUser?.full_name || '',
        updatedByUserId: Number(viewer.id),
        updatedByName: viewer.fullName || '',
        dateKey: srRow.date_key || getJakartaDateKey(),
        timestampIso: nowIso,
      });

      const srSync = await supabase
        .from('sales_rep_reports')
        .update({
          outlet_name: upserted.outlet.outletName,
          outlet_address: upserted.outlet.outletAddress,
          outlet_owner: upserted.outlet.outletOwner,
          outlet_phone: upserted.outlet.outletPhone,
          outlet_type: upserted.outlet.outletType,
          outlet_potential: upserted.outlet.outletPotential,
          field_notes: upserted.outlet.fieldNotes,
          form_filled: nextChecklist.formFilled,
          ktp_completed: nextChecklist.ktpCompleted,
          npwp_completed: nextChecklist.npwpCompleted,
          siup_completed: nextChecklist.siupCompleted,
          registration_status: nextChecklist.registrationStatus,
        })
        .eq('id', linkedSrId);
      if (srSync.error && isMissingColumnOrSchemaCacheError(srSync.error)) {
        await saveNooMetaFallbackEntry(supabase, [`sr:${linkedSrId}`], nextChecklist);
      }

      dispatchMonitoringUpdated('noo_outlets');
      return { outlet: upserted.outlet, usingFallbackStorage: upserted.usingFallbackStorage } as T;
    }

    const existingRes = await supabase.from('noo_outlets').select('*').eq('id', nooId).maybeSingle();

    if (existingRes.error && isMissingTableOrSchemaCacheError(existingRes.error, 'noo_outlets')) {
      const list = await loadNooOutletsFallback(supabase);
      const idx = list.findIndex((o) => Number(o.id) === nooId);
      if (idx < 0) throw new ApiError('Data NOO outlet tidak ditemukan.', 404);
      const existing = list[idx];
      if (!hierarchy.canEditCreator(existing.createdByUserId)) {
        throw new ApiError('Akses ditolak. Data NOO ini berada di luar rantai hirarki Anda.', 403);
      }
      const requestedStatus =
        bodyObj?.registrationStatus !== undefined
          ? normalizeNooRegistrationStatus(bodyObj.registrationStatus)
          : existing.registrationStatus;
      if (
        bodyObj?.registrationStatus !== undefined &&
        requestedStatus !== existing.registrationStatus &&
        !hierarchy.canApproveCreator(existing.createdByUserId)
      ) {
        throw new ApiError(
          'Akses ditolak. Hanya atasan dalam rantai hirarki yang berhak menyetujui status pendaftaran NOO.',
          403
        );
      }
      const nextChecklist: NooChecklistMeta = {
        formFilled: bodyObj?.formFilled !== undefined ? Boolean(bodyObj.formFilled) : existing.formFilled,
        ktpCompleted: bodyObj?.ktpCompleted !== undefined ? Boolean(bodyObj.ktpCompleted) : existing.ktpCompleted,
        npwpCompleted: bodyObj?.npwpCompleted !== undefined ? Boolean(bodyObj.npwpCompleted) : existing.npwpCompleted,
        siupCompleted: bodyObj?.siupCompleted !== undefined ? Boolean(bodyObj.siupCompleted) : existing.siupCompleted,
        registrationStatus: requestedStatus,
      };
      const updated = mapNooOutletRow({
        ...existing,
        outlet_name: bodyObj?.outletName !== undefined ? String(bodyObj.outletName).trim() : existing.outletName,
        outlet_address: bodyObj?.outletAddress !== undefined ? String(bodyObj.outletAddress).trim() : existing.outletAddress,
        outlet_owner: bodyObj?.outletOwner !== undefined ? String(bodyObj.outletOwner).trim() : existing.outletOwner,
        outlet_phone: bodyObj?.outletPhone !== undefined ? String(bodyObj.outletPhone).trim() : existing.outletPhone,
        outlet_type: bodyObj?.outletType !== undefined ? String(bodyObj.outletType).trim() : existing.outletType,
        outlet_potential: bodyObj?.outletPotential !== undefined ? String(bodyObj.outletPotential).trim() : existing.outletPotential,
        area_id: bodyObj?.areaId !== undefined ? (bodyObj.areaId ? Number(bodyObj.areaId) : null) : existing.areaId,
        area_name: bodyObj?.areaName !== undefined ? String(bodyObj.areaName).trim() : existing.areaName,
        sub_area_name: bodyObj?.subAreaName !== undefined ? String(bodyObj.subAreaName).trim() : existing.subAreaName,
        lat: bodyObj?.lat !== undefined && bodyObj?.lat !== '' ? Number(bodyObj.lat) : existing.lat,
        lng: bodyObj?.lng !== undefined && bodyObj?.lng !== '' ? Number(bodyObj.lng) : existing.lng,
        notes: bodyObj?.notes !== undefined ? String(bodyObj.notes).trim() : existing.notes,
        field_notes: bodyObj?.fieldNotes !== undefined ? String(bodyObj.fieldNotes).trim() : existing.fieldNotes,
        form_filled: nextChecklist.formFilled,
        ktp_completed: nextChecklist.ktpCompleted,
        npwp_completed: nextChecklist.npwpCompleted,
        siup_completed: nextChecklist.siupCompleted,
        registration_status: nextChecklist.registrationStatus,
        updated_by_user_id: Number(viewer.id),
        updated_by_name: viewer.fullName || '',
        updated_at: nowIso,
      });
      list[idx] = updated;
      await saveNooOutletsFallback(supabase, list);
      await saveNooMetaFallbackEntry(
        supabase,
        [`noo:${nooId}`, updated.salesRepReportId ? `sr:${updated.salesRepReportId}` : ''],
        nextChecklist
      );
      dispatchMonitoringUpdated('noo_outlets');
      return { outlet: updated, usingFallbackStorage: true } as T;
    }

    if (existingRes.error) throw new ApiError(existingRes.error.message, 400);
    if (!existingRes.data) throw new ApiError('Data NOO outlet tidak ditemukan.', 404);
    const metaMap = await loadNooMetaFallbackMap(supabase);
    const existingMapped = mapNooOutletRow(existingRes.data, metaMap);
    if (!hierarchy.canEditCreator(existingMapped.createdByUserId)) {
      throw new ApiError('Akses ditolak. Data NOO ini berada di luar rantai hirarki Anda.', 403);
    }

    const requestedStatus =
      bodyObj?.registrationStatus !== undefined
        ? normalizeNooRegistrationStatus(bodyObj.registrationStatus)
        : existingMapped.registrationStatus;
    if (
      bodyObj?.registrationStatus !== undefined &&
      requestedStatus !== existingMapped.registrationStatus &&
      !hierarchy.canApproveCreator(existingMapped.createdByUserId)
    ) {
      throw new ApiError(
        'Akses ditolak. Hanya atasan dalam rantai hirarki yang berhak menyetujui status pendaftaran NOO.',
        403
      );
    }

    const nextChecklist: NooChecklistMeta = {
      formFilled: bodyObj?.formFilled !== undefined ? Boolean(bodyObj.formFilled) : existingMapped.formFilled,
      ktpCompleted: bodyObj?.ktpCompleted !== undefined ? Boolean(bodyObj.ktpCompleted) : existingMapped.ktpCompleted,
      npwpCompleted: bodyObj?.npwpCompleted !== undefined ? Boolean(bodyObj.npwpCompleted) : existingMapped.npwpCompleted,
      siupCompleted: bodyObj?.siupCompleted !== undefined ? Boolean(bodyObj.siupCompleted) : existingMapped.siupCompleted,
      registrationStatus: requestedStatus,
    };

    const fullPatch: Record<string, any> = {
      outlet_name: bodyObj?.outletName !== undefined ? String(bodyObj.outletName).trim() : existingMapped.outletName,
      outlet_address: bodyObj?.outletAddress !== undefined ? String(bodyObj.outletAddress).trim() : existingMapped.outletAddress,
      outlet_owner: bodyObj?.outletOwner !== undefined ? String(bodyObj.outletOwner).trim() : existingMapped.outletOwner,
      outlet_phone: bodyObj?.outletPhone !== undefined ? String(bodyObj.outletPhone).trim() : existingMapped.outletPhone,
      outlet_type: bodyObj?.outletType !== undefined ? String(bodyObj.outletType).trim() : existingMapped.outletType,
      outlet_potential: bodyObj?.outletPotential !== undefined ? String(bodyObj.outletPotential).trim() : existingMapped.outletPotential,
      area_id: bodyObj?.areaId !== undefined ? (bodyObj.areaId ? Number(bodyObj.areaId) : null) : existingMapped.areaId,
      area_name: bodyObj?.areaName !== undefined ? String(bodyObj.areaName).trim() : existingMapped.areaName,
      sub_area_name: bodyObj?.subAreaName !== undefined ? String(bodyObj.subAreaName).trim() : existingMapped.subAreaName,
      lat: bodyObj?.lat !== undefined && bodyObj?.lat !== '' ? Number(bodyObj.lat) : existingMapped.lat,
      lng: bodyObj?.lng !== undefined && bodyObj?.lng !== '' ? Number(bodyObj.lng) : existingMapped.lng,
      notes: bodyObj?.notes !== undefined ? String(bodyObj.notes).trim() : existingMapped.notes,
      field_notes: bodyObj?.fieldNotes !== undefined ? String(bodyObj.fieldNotes).trim() : existingMapped.fieldNotes,
      form_filled: nextChecklist.formFilled,
      ktp_completed: nextChecklist.ktpCompleted,
      npwp_completed: nextChecklist.npwpCompleted,
      siup_completed: nextChecklist.siupCompleted,
      registration_status: nextChecklist.registrationStatus,
      updated_by_user_id: Number(viewer.id),
      updated_by_name: viewer.fullName || '',
      updated_at: nowIso,
    };

    let usedColumnFallback = false;
    let updRes = await supabase.from('noo_outlets').update(fullPatch).eq('id', nooId).select().single();
    if (updRes.error && isMissingColumnOrSchemaCacheError(updRes.error)) {
      usedColumnFallback = true;
      const minimalPatch = {
        outlet_name: fullPatch.outlet_name,
        outlet_address: fullPatch.outlet_address,
        outlet_owner: fullPatch.outlet_owner,
        outlet_phone: fullPatch.outlet_phone,
        outlet_type: fullPatch.outlet_type,
        outlet_potential: fullPatch.outlet_potential,
        notes: fullPatch.notes,
      };
      updRes = await supabase.from('noo_outlets').update(minimalPatch).eq('id', nooId).select().single();
    }
    if (updRes.error) throw new ApiError(updRes.error.message, 400);

    if (usedColumnFallback) {
      await saveNooMetaFallbackEntry(
        supabase,
        [`noo:${nooId}`, existingMapped.salesRepReportId ? `sr:${existingMapped.salesRepReportId}` : ''],
        nextChecklist
      );
    }

    if (existingMapped.salesRepReportId) {
      const srSync = await supabase
        .from('sales_rep_reports')
        .update({
          form_filled: nextChecklist.formFilled,
          ktp_completed: nextChecklist.ktpCompleted,
          npwp_completed: nextChecklist.npwpCompleted,
          siup_completed: nextChecklist.siupCompleted,
          registration_status: nextChecklist.registrationStatus,
        })
        .eq('id', existingMapped.salesRepReportId);
      if (srSync.error && isMissingColumnOrSchemaCacheError(srSync.error)) {
        await saveNooMetaFallbackEntry(supabase, [`sr:${existingMapped.salesRepReportId}`], nextChecklist);
      }
    }

    dispatchMonitoringUpdated('noo_outlets');
    return {
      outlet: mapNooOutletRow(
        { ...updRes.data, ...nextChecklist },
        usedColumnFallback ? { [`noo:${nooId}`]: nextChecklist } : undefined
      ),
      usingFallbackStorage: usedColumnFallback,
    } as T;
  }

  if (nooOutletIdMatch && method === 'DELETE') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    const nooId = Number(nooOutletIdMatch[1]);
    if (!Number.isInteger(nooId) || nooId <= 0) {
      throw new ApiError('ID NOO outlet tidak valid.', 400);
    }

    const usersRes = await supabase
      .from('users')
      .select('id, full_name, role, leader_id, area_id, is_active');
    const hierarchy = resolveNooHierarchyScope(viewer, usersRes.data || []);

    if (hierarchy.viewerRank < 3) {
      throw new ApiError('Akses ditolak. Hanya ASM ke atas dalam rantai hirarki yang dapat menghapus data NOO.', 403);
    }

    const existingRes = await supabase.from('noo_outlets').select('*').eq('id', nooId).maybeSingle();
    if (existingRes.error && isMissingTableOrSchemaCacheError(existingRes.error, 'noo_outlets')) {
      const list = await loadNooOutletsFallback(supabase);
      const found = list.find((item) => Number(item.id) === nooId);
      if (!found) throw new ApiError('Data NOO outlet tidak ditemukan.', 404);
      if (!hierarchy.canDeleteCreator(found.createdByUserId)) {
        throw new ApiError('Akses ditolak. Data NOO ini berada di luar rantai hirarki Anda.', 403);
      }
      await saveNooOutletsFallback(
        supabase,
        list.filter((item) => Number(item.id) !== nooId)
      );
      dispatchMonitoringUpdated('noo_outlets');
      return { ok: true, usingFallbackStorage: true } as T;
    }

    if (existingRes.error) throw new ApiError(existingRes.error.message, 400);
    if (!existingRes.data) throw new ApiError('Data NOO outlet tidak ditemukan.', 404);
    const mapped = mapNooOutletRow(existingRes.data);
    if (!hierarchy.canDeleteCreator(mapped.createdByUserId)) {
      throw new ApiError('Akses ditolak. Data NOO ini berada di luar rantai hirarki Anda.', 403);
    }

    await removeStoragePhotoPaths(supabase, [
      existingRes.data.photo_filename,
      existingRes.data.photo_url,
    ]);
    const delRes = await supabase.from('noo_outlets').delete().eq('id', nooId);
    if (delRes.error) throw new ApiError(delRes.error.message, 400);
    dispatchMonitoringUpdated('noo_outlets');
    return { ok: true, usingFallbackStorage: false } as T;
  }

  const nooOutletPhotoMatch = pathname.match(/^\/api\/noo-outlets\/(-?\d+)\/photo$/);
  if (nooOutletPhotoMatch && method === 'DELETE') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    const nooId = Number(nooOutletPhotoMatch[1]);
    if (!Number.isInteger(nooId) || nooId === 0) {
      throw new ApiError('ID NOO outlet tidak valid.', 400);
    }

    const usersRes = await supabase
      .from('users')
      .select('id, full_name, role, leader_id, area_id, is_active');
    const hierarchy = resolveNooHierarchyScope(viewer, usersRes.data || []);

    // Virtual NOO backed by sales_rep_reports (negative ID)
    if (nooId < 0) {
      const srId = Math.abs(nooId);
      const { data: srRow } = await supabase
        .from('sales_rep_reports')
        .select('*')
        .eq('id', srId)
        .maybeSingle();
      if (!srRow) throw new ApiError('Data NOO outlet tidak ditemukan.', 404);
      if (!hierarchy.canEditCreator(Number(srRow.user_id || 0))) {
        throw new ApiError('Akses ditolak. Data NOO ini berada di luar rantai hirarki Anda.', 403);
      }
      const paths = collectPhotosJsonPaths(srRow.photos_json);
      await removeStoragePhotoPaths(supabase, paths);
      const upd = await supabase
        .from('sales_rep_reports')
        .update({ photos_json: '[]' })
        .eq('id', srId);
      if (upd.error) throw new ApiError(upd.error.message, 400);
      dispatchMonitoringUpdated('noo_outlets');
      return { ok: true, deletedPhotos: paths.length, usingFallbackStorage: false } as T;
    }

    const existingRes = await supabase.from('noo_outlets').select('*').eq('id', nooId).maybeSingle();
    if (existingRes.error && isMissingTableOrSchemaCacheError(existingRes.error, 'noo_outlets')) {
      const list = await loadNooOutletsFallback(supabase);
      const idx = list.findIndex((item) => Number(item.id) === nooId);
      if (idx < 0) throw new ApiError('Data NOO outlet tidak ditemukan.', 404);
      const found = list[idx];
      if (!hierarchy.canEditCreator(found.createdByUserId)) {
        throw new ApiError('Akses ditolak. Data NOO ini berada di luar rantai hirarki Anda.', 403);
      }
      await removeStoragePhotoPaths(supabase, [found.photoFilename, found.photoUrl]);
      const updated = {
        ...found,
        photoFilename: '',
        photoUrl: '',
        updatedByUserId: Number(viewer.id),
        updatedByName: viewer.fullName || '',
        updatedAt: new Date().toISOString(),
      };
      list[idx] = updated;
      await saveNooOutletsFallback(supabase, list);
      if (found.salesRepReportId) {
        const { data: srRow } = await supabase
          .from('sales_rep_reports')
          .select('id, photos_json')
          .eq('id', found.salesRepReportId)
          .maybeSingle();
        if (srRow) {
          await removeStoragePhotoPaths(supabase, collectPhotosJsonPaths(srRow.photos_json));
          await supabase.from('sales_rep_reports').update({ photos_json: '[]' }).eq('id', found.salesRepReportId);
        }
      }
      dispatchMonitoringUpdated('noo_outlets');
      return { ok: true, outlet: updated, usingFallbackStorage: true } as T;
    }

    if (existingRes.error) throw new ApiError(existingRes.error.message, 400);
    if (!existingRes.data) throw new ApiError('Data NOO outlet tidak ditemukan.', 404);
    const metaMap = await loadNooMetaFallbackMap(supabase);
    const mapped = mapNooOutletRow(existingRes.data, metaMap);
    if (!hierarchy.canEditCreator(mapped.createdByUserId)) {
      throw new ApiError('Akses ditolak. Data NOO ini berada di luar rantai hirarki Anda.', 403);
    }

    const rawPaths: unknown[] = [existingRes.data.photo_filename, existingRes.data.photo_url];
    if (mapped.salesRepReportId) {
      const { data: srRow } = await supabase
        .from('sales_rep_reports')
        .select('id, photos_json')
        .eq('id', mapped.salesRepReportId)
        .maybeSingle();
      if (srRow) {
        rawPaths.push(...collectPhotosJsonPaths(srRow.photos_json));
        await supabase.from('sales_rep_reports').update({ photos_json: '[]' }).eq('id', mapped.salesRepReportId);
      }
    }
    const deletedPhotos = await removeStoragePhotoPaths(supabase, rawPaths);

    const nowIso = new Date().toISOString();
    let updRes = await supabase
      .from('noo_outlets')
      .update({
        photo_filename: '',
        photo_url: '',
        updated_by_user_id: Number(viewer.id),
        updated_by_name: viewer.fullName || '',
        updated_at: nowIso,
      })
      .eq('id', nooId)
      .select()
      .single();

    if (updRes.error && /photo_url/i.test(updRes.error.message || '')) {
      updRes = await supabase
        .from('noo_outlets')
        .update({
          photo_filename: '',
          updated_by_user_id: Number(viewer.id),
          updated_by_name: viewer.fullName || '',
          updated_at: nowIso,
        })
        .eq('id', nooId)
        .select()
        .single();
    }

    if (updRes.error || !updRes.data) {
      throw new ApiError(updRes.error?.message || 'Gagal menghapus foto NOO outlet.', 400);
    }
    dispatchMonitoringUpdated('noo_outlets');
    return {
      ok: true,
      deletedPhotos,
      outlet: mapNooOutletRow(updRes.data, metaMap),
      usingFallbackStorage: false,
    } as T;
  }

  // 22. DRILLDOWN DETAIL TOKO (PROFILE + TRANSAKSI + NOO HIERARCHY-SAFE)
  if (pathname === '/api/drilldown/store' && method === 'GET') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);

    const rawStoreName = String(searchParams.get('storeName') || '').trim();
    const rawCustomerId = searchParams.get('customerId') ? Number(searchParams.get('customerId')) : null;
    const rawNooId = searchParams.get('nooId') ? Number(searchParams.get('nooId')) : null;
    const rawSpreadingId = searchParams.get('spreadingId') ? Number(searchParams.get('spreadingId')) : null;
    const rawStart = String(searchParams.get('startDate') || '').trim();
    const rawEnd = String(searchParams.get('endDate') || '').trim();
    const allTime = searchParams.get('allTime') === '1' || searchParams.get('allTime') === 'true' || (!rawStart && !rawEnd);
    const sortOrder: 'desc' | 'asc' = searchParams.get('sortOrder') === 'asc' ? 'asc' : 'desc';

    const startDate = /^\d{4}-\d{2}-\d{2}$/.test(rawStart) ? rawStart : '';
    const endDate = /^\d{4}-\d{2}-\d{2}$/.test(rawEnd) ? rawEnd : startDate;

    if (!rawStoreName && !rawCustomerId && !rawNooId && !rawSpreadingId) {
      throw new ApiError('Parameter toko tidak valid.', 400);
    }

    const [usersRes, areasRes, productsRes, customersRes, nooLookup, spreadingRes] = await Promise.all([
      supabase
        .from('users')
        .select('id, full_name, phone, role, employee_category, leader_id, area_id, sub_area_id, area_ids_json, is_active, areas(name), sub_areas(name)'),
      supabase.from('areas').select('id, name, code'),
      supabase.from('products').select('id, sku, name, unit, unit_price, packs_per_carton, gramasi_grams'),
      supabase.from('customers').select('*, areas(name), sub_areas(name)'),
      loadNooOutletsAndMetaSafe(supabase),
      getRoleRank(viewer.role) >= 3
        ? supabase.from('spreading_customers').select('*').order('created_at', { ascending: false })
        : Promise.resolve({ data: [] as any[], error: null }),
    ]);

    const rawUsers = usersRes.data || [];
    const areaMap = new Map<number, any>((areasRes.data || []).map((a: any) => [Number(a.id), a]));
    const prodMap = new Map<number, any>((productsRes.data || []).map((p: any) => [Number(p.id), p]));
    const userById = new Map<number, any>();
    for (const u of rawUsers) userById.set(Number(u.id), u);

    // Strict NOO hierarchy scope (creator + recursive upline ONLY)
    const nooHierarchy = resolveNooHierarchyScope(viewer, rawUsers);

    // General activity visibility scope matching Monitoring / FieldWorkspace
    const viewerId = Number(viewer.id);
    const viewerRank = getRoleRank(viewer.role);
    const viewerAreaIds = parseUserAreaIds(viewer.areaIds, viewer.areaId);
    const allowedGeneralUserIds = new Set<number>();
    let scopeDescription = 'Data pribadi Anda';

    if (viewerRank >= 5) {
      for (const u of rawUsers) {
        if (viewer.role !== 'Super Admin' && u.role === 'Super Admin') continue;
        allowedGeneralUserIds.add(Number(u.id));
      }
      scopeDescription = 'Cakupan Seluruh Wilayah (Super Admin / Nasional)';
    } else if (viewerRank >= 3) {
      for (const uid of nooHierarchy.allowedCreatorUserIds) allowedGeneralUserIds.add(uid);
      for (const u of rawUsers) {
        if (u.role === 'Super Admin') continue;
        const uAreas = parseUserAreaIds(u.area_ids_json, u.area_id);
        if (viewerAreaIds.length > 0 && uAreas.some((aid) => viewerAreaIds.includes(aid))) {
          allowedGeneralUserIds.add(Number(u.id));
        }
      }
      scopeDescription =
        viewerAreaIds.length > 0
          ? `Cakupan Wilayah: ${viewerAreaIds.map((id) => areaMap.get(id)?.name).filter(Boolean).join(', ')}`
          : `Cakupan Tim ${viewer.fullName}`;
    } else if (viewerRank === 2) {
      for (const uid of nooHierarchy.allowedCreatorUserIds) allowedGeneralUserIds.add(uid);
      scopeDescription = `Cakupan Tim Leader (${nooHierarchy.subordinateUserIds.size} bawahan)`;
    } else {
      allowedGeneralUserIds.add(viewerId);
      scopeDescription = `Aktivitas pribadi ${viewer.fullName}`;
    }

    const norm = (s: unknown) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

    // Resolve matched Customer Master, NOO Outlet (hierarchy-gated), and Spreading Customer
    const rawCustomers = customersRes.data || [];
    let matchedCustomer: any = null;
    if (rawCustomerId && Number.isInteger(rawCustomerId) && rawCustomerId > 0) {
      matchedCustomer = rawCustomers.find((c: any) => Number(c.id) === rawCustomerId) || null;
    }

    // Permitted NOO outlets only
    const permittedNooOutlets = (nooLookup.outlets || []).filter((o: any) =>
      nooHierarchy.canViewCreator(o.createdByUserId)
    );
    let matchedNoo: any = null;
    if (rawNooId && Number.isInteger(rawNooId) && rawNooId > 0) {
      matchedNoo = permittedNooOutlets.find((o: any) => Number(o.id) === rawNooId) || null;
    }

    let rawSpreadingList: any[] = [];
    if (viewerRank >= 3) {
      if (spreadingRes.error && isMissingTableOrSchemaCacheError(spreadingRes.error, 'spreading_customers')) {
        rawSpreadingList = await loadSpreadingCustomersFallback(supabase);
      } else if (!spreadingRes.error) {
        rawSpreadingList = (spreadingRes.data || []).map(mapSpreadingCustomerRow);
      }
      // Scope spreading list for ASM/RSM
      if (viewerRank < 5) {
        rawSpreadingList = rawSpreadingList.filter((sc: any) => {
          const cid = Number(sc.createdByUserId || 0);
          if (cid && allowedGeneralUserIds.has(cid)) return true;
          if (sc.areaId && viewerAreaIds.includes(Number(sc.areaId))) return true;
          return false;
        });
      }
    }
    let matchedSpreading: any = null;
    if (rawSpreadingId && Number.isInteger(rawSpreadingId) && rawSpreadingId > 0) {
      matchedSpreading = rawSpreadingList.find((sc: any) => Number(sc.id) === rawSpreadingId) || null;
    }

    const resolvedName =
      rawStoreName ||
      matchedCustomer?.name ||
      matchedNoo?.outletName ||
      matchedSpreading?.businessName ||
      '';
    const targetNorm = norm(resolvedName);

    if (!matchedCustomer && targetNorm) {
      matchedCustomer = rawCustomers.find((c: any) => norm(c.name) === targetNorm) || null;
    }
    if (!matchedNoo && targetNorm) {
      matchedNoo = permittedNooOutlets.find((o: any) => norm(o.outletName) === targetNorm) || null;
    }
    if (!matchedSpreading && targetNorm) {
      matchedSpreading = rawSpreadingList.find((sc: any) => norm(sc.businessName) === targetNorm) || null;
    }

    const targetCustomerId = matchedCustomer ? Number(matchedCustomer.id) : rawCustomerId;
    const matchStore = (nameCandidate: unknown, custIdCandidate?: number | null): boolean => {
      if (targetCustomerId && custIdCandidate && Number(custIdCandidate) === targetCustomerId) {
        return true;
      }
      const n = norm(nameCandidate);
      if (!n || !targetNorm) return false;
      return n === targetNorm;
    };

    // Fetch scoped activities within date window (enforced at Supabase query level too)
    let attQ = supabase.from('attendance_visits').select('*');
    let dailyQ = supabase.from('daily_reports').select('*, daily_report_photos(*)');
    let srQ = supabase.from('sales_rep_reports').select('*');
    let colQ = supabase.from('collection_reports').select('*');
    let salesQ = supabase.from('sales_reports').select('*');

    if (viewerRank < 5) {
      const allowedIdsArr = Array.from(allowedGeneralUserIds);
      const applyStoreUserFilter = (q: any) =>
        allowedIdsArr.length === 0
          ? q.eq('user_id', -1)
          : allowedIdsArr.length === 1
          ? q.eq('user_id', allowedIdsArr[0])
          : q.in('user_id', allowedIdsArr);
      attQ = applyStoreUserFilter(attQ);
      dailyQ = applyStoreUserFilter(dailyQ);
      srQ = applyStoreUserFilter(srQ);
      colQ = applyStoreUserFilter(colQ);
      salesQ = applyStoreUserFilter(salesQ);
    }

    if (!allTime && startDate) {
      const endBound = endDate || startDate;
      attQ = attQ.gte('date_key', startDate).lte('date_key', endBound);
      dailyQ = dailyQ.gte('date_key', startDate).lte('date_key', endBound);
      srQ = srQ.gte('date_key', startDate).lte('date_key', endBound);
      colQ = colQ.gte('date_key', startDate).lte('date_key', endBound);
      salesQ = salesQ.gte('date_key', startDate).lte('date_key', endBound);
    }

    const [attRes, dailyRes, srRes, colRes, salesRes] = await Promise.all([
      attQ.order('captured_at', { ascending: false }).limit(1500),
      dailyQ.order('reported_at', { ascending: false }).limit(1500),
      srQ.order('reported_at', { ascending: false }).limit(1500),
      colQ.order('visited_at', { ascending: false }).limit(1500),
      salesQ.order('reported_at', { ascending: false }).limit(2000),
    ]);

    const parseProductItems = (rawJson: unknown, fallbackTx: 'sell_in' | 'sell_out') => {
      const parsed = safeJsonParse<any[]>(rawJson, []);
      if (!Array.isArray(parsed)) return [];
      return parsed.map((it: any) => {
        const prod = prodMap.get(Number(it.productId || it.product_id || 0));
        const txType: 'sell_in' | 'sell_out' =
          it.transactionType === 'sell_out' || it.transaction_type === 'sell_out'
            ? 'sell_out'
            : it.transactionType === 'sell_in' || it.transaction_type === 'sell_in'
            ? 'sell_in'
            : fallbackTx;
        const orderUnit = String(it.orderUnit || it.order_unit || 'pack').toLowerCase();
        const rawQty = Number(it.quantity ?? it.qty ?? 0);
        const ppc = Number(it.packsPerCarton ?? it.packs_per_carton ?? prod?.packs_per_carton ?? 0);
        const packQty =
          Number(it.equivalentPacks ?? it.equivalent_packs ?? 0) ||
          ((orderUnit === 'ctn' || orderUnit === 'dus') && ppc > 0 ? rawQty * ppc : rawQty);
        const unitPrice = Number(it.unitPrice ?? it.unit_price ?? prod?.unit_price ?? 0);
        const subtotal = Number(it.totalAmount ?? it.total_amount ?? 0) || Math.round(packQty * unitPrice);
        const gramasi = Number(it.gramasiGrams ?? it.gramasi_grams ?? prod?.gramasi_grams ?? 0);
        const weightGrams = packQty * (gramasi > 0 ? gramasi : 0);
        const orderQtyText =
          orderUnit === 'ctn' || orderUnit === 'dus'
            ? `${rawQty} ctn (${packQty} pack)`
            : `${packQty} ${it.productUnit || prod?.unit || 'pack'}`;
        return {
          productId: Number(it.productId || it.product_id || 0),
          sku: String(it.productSku || it.sku || prod?.sku || ''),
          productName: String(it.productName || it.name || prod?.name || 'Produk'),
          orderQtyText,
          packQty,
          unitPrice,
          subtotal,
          weightGrams,
          weightKg: gramsToKg(weightGrams),
          transactionType: txType,
        };
      });
    };

    const activities: any[] = [];
    const photos: Array<{ url: string; label?: string; capturedAt?: string }> = [];
    const seenPhotoUrls = new Set<string>();
    const addPhoto = (url: string, label?: string, capturedAt?: string) => {
      const clean = String(url || '').trim();
      if (!clean || seenPhotoUrls.has(clean)) return;
      seenPhotoUrls.add(clean);
      photos.push({ url: clean, label, capturedAt });
    };

    let fallbackLat: number | null = matchedNoo?.lat ?? matchedSpreading?.lat ?? null;
    let fallbackLng: number | null = matchedNoo?.lng ?? matchedSpreading?.lng ?? null;
    let fallbackAreaId: number | null = matchedCustomer?.area_id ?? matchedNoo?.areaId ?? matchedSpreading?.areaId ?? null;
    let fallbackAreaName =
      matchedCustomer?.areas?.name ||
      matchedNoo?.areaName ||
      matchedSpreading?.areaName ||
      (fallbackAreaId ? areaMap.get(Number(fallbackAreaId))?.name || '' : '');
    let fallbackSubAreaName =
      matchedCustomer?.sub_areas?.name || matchedNoo?.subAreaName || matchedSpreading?.subAreaName || '';
    let fallbackNooFromSr: any = null;

    if (matchedNoo?.photoUrl) addPhoto(matchedNoo.photoUrl, 'Foto Outlet NOO', matchedNoo.createdAt);
    if (matchedSpreading?.photoUrl) addPhoto(matchedSpreading.photoUrl, `Foto ${matchedSpreading.placeType}`, matchedSpreading.createdAt);

    const handledMap = new Map<number, { userId: number; fullName: string; employeeCategory: string }>();
    const trackHandler = (uid: number) => {
      const u = userById.get(uid);
      if (!u) return;
      if (!handledMap.has(uid)) {
        handledMap.set(uid, {
          userId: uid,
          fullName: u.full_name || 'Karyawan',
          employeeCategory: u.employee_category || u.role || 'Karyawan',
        });
      }
    };

    let totalVisits = 0;
    let totalAmount = 0;
    let totalQty = 0;
    let totalWeightGrams = 0;
    let sellInAmount = 0;
    let sellInQty = 0;
    let sellInGrams = 0;
    let sellOutAmount = 0;
    let sellOutQty = 0;
    let sellOutGrams = 0;
    let poCount = 0;
    let poAmount = 0;
    let offerCount = 0;
    let dailyReportCount = 0;
    let collectionCount = 0;
    let totalCollectedAmount = 0;
    let totalRemainingAmount = 0;

    // 1. Attendance / Visits (pair Check-In & Check-Out per user/day as 1 logical visit)
    const matchedStoreAttendance: any[] = [];
    for (const v of attRes.data || []) {
      const uid = Number(v.user_id);
      if (!allowedGeneralUserIds.has(uid)) continue;
      if (!matchStore(v.client_name, null)) continue;
      const u = userById.get(uid);
      trackHandler(uid);
      matchedStoreAttendance.push(v);
      const pUrl = v.photo_url || (v.photo_filename ? resolveStorageUrl(v.photo_filename) : '');
      if (pUrl) addPhoto(pUrl, `Kunjungan · ${u?.full_name || ''}`, v.captured_at);
      if (fallbackLat === null && v.lat) {
        fallbackLat = Number(v.lat);
        fallbackLng = Number(v.lng);
      }
      if (!fallbackAreaName && v.area_name) fallbackAreaName = v.area_name;
      activities.push({
        id: `att-${v.id}`,
        sourceKind: 'attendance',
        sourceLabel:
          v.record_type === 'check_in'
            ? 'Check-In GPS'
            : v.record_type === 'check_out'
            ? 'Check-Out GPS'
            : 'Kunjungan GPS',
        dateKey: v.date_key || '',
        timestamp: v.captured_at || '',
        userId: uid,
        userName: u?.full_name || '-',
        userRole: u?.role,
        employeeCategory: u?.employee_category,
        statusLabel: v.visit_status || v.record_type || 'Kunjungan',
        totalAmount: 0,
        totalQty: 0,
        totalWeightKg: 0,
        totalWeightTons: 0,
        notes: v.notes || '',
        lat: v.lat !== null && v.lat !== undefined ? Number(v.lat) : null,
        lng: v.lng !== null && v.lng !== undefined ? Number(v.lng) : null,
        photos: pUrl ? [{ url: pUrl, label: v.visit_status || 'Foto GPS' }] : [],
        items: [],
      });
    }
    totalVisits += countGroupedLogicalAttendanceVisits(matchedStoreAttendance);

    // 2. Sales Rep Reports (PO, Penawaran, NOO)
    for (const sr of srRes.data || []) {
      const uid = Number(sr.user_id);
      if (sr.sub_type === 'noo') {
        // STRICT NOO HIERARCHY VISIBILITY!
        if (!nooHierarchy.canViewCreator(uid)) continue;
      } else {
        if (!allowedGeneralUserIds.has(uid)) continue;
      }
      const srStoreName = sr.sub_type === 'noo' ? sr.outlet_name || sr.client_name : sr.client_name || sr.outlet_name;
      if (!matchStore(srStoreName, sr.customer_id)) continue;

      const u = userById.get(uid);
      trackHandler(uid);
      totalVisits += 1;

      const srPhotosRaw = safeJsonParse<any[]>(sr.photos_json, []);
      const actPhotos: Array<{ url: string; label?: string }> = [];
      for (const p of Array.isArray(srPhotosRaw) ? srPhotosRaw : []) {
        const url = p.photoUrl || p.photo_url || (p.photoFilename ? resolveStorageUrl(p.photoFilename) : '');
        if (url) {
          actPhotos.push({ url, label: `Foto ${String(sr.sub_type || '').toUpperCase()}` });
          addPhoto(url, `Foto ${String(sr.sub_type || '').toUpperCase()}`, p.capturedAt || sr.reported_at);
        }
      }
      if (fallbackLat === null && sr.lat) {
        fallbackLat = Number(sr.lat);
        fallbackLng = Number(sr.lng);
      }

      if (sr.sub_type === 'noo' && !matchedNoo && !fallbackNooFromSr) {
        const fbMeta = nooLookup.metaFallbackMap?.[`sr:${sr.id}`];
        const leaderU = u?.leader_id ? userById.get(Number(u.leader_id)) : null;
        fallbackNooFromSr = {
          id: -Number(sr.id),
          outletType: sr.outlet_type || 'Toko Sembako',
          outletPotential: sr.outlet_potential || '',
          registrationStatus:
            (fbMeta?.registrationStatus || sr.registration_status) === 'telah_disetujui'
              ? 'telah_disetujui'
              : 'sedang_proses_registrasi',
          formFilled: Boolean(fbMeta?.formFilled ?? sr.form_filled ?? false),
          ktpCompleted: Boolean(fbMeta?.ktpCompleted ?? sr.ktp_completed ?? false),
          npwpCompleted: Boolean(fbMeta?.npwpCompleted ?? sr.npwp_completed ?? false),
          siupCompleted: Boolean(fbMeta?.siupCompleted ?? sr.siup_completed ?? false),
          createdByUserId: uid,
          createdByName: u?.full_name || '-',
          createdByLeaderName: leaderU?.full_name || '',
          dateKey: sr.date_key || '',
          outletOwner: sr.outlet_owner || '',
          outletPhone: sr.outlet_phone || '',
          outletAddress: sr.outlet_address || '',
        };
      }

      const txType: 'sell_in' | 'sell_out' = sr.transaction_type === 'sell_out' ? 'sell_out' : 'sell_in';
      const items = sr.sub_type === 'po' ? parseProductItems(sr.po_items_json, txType) : [];
      const rowAmount =
        sr.sub_type === 'po'
          ? items.reduce((sum, it) => sum + it.subtotal, 0) || Number(sr.po_total_amount || 0)
          : 0;
      const rowQty =
        sr.sub_type === 'po'
          ? items.reduce((sum, it) => sum + it.packQty, 0) || Number(sr.po_total_qty || 0)
          : 0;
      const rowGrams = items.reduce((sum, it) => sum + it.weightGrams, 0);

      if (sr.sub_type === 'po') {
        poCount += 1;
        poAmount += rowAmount;
        totalAmount += rowAmount;
        totalQty += rowQty;
        totalWeightGrams += rowGrams;
        if (txType === 'sell_out') {
          sellOutAmount += rowAmount;
          sellOutQty += rowQty;
          sellOutGrams += rowGrams;
        } else {
          sellInAmount += rowAmount;
          sellInQty += rowQty;
          sellInGrams += rowGrams;
        }
      } else if (sr.sub_type === 'penawaran') {
        offerCount += 1;
      }

      activities.push({
        id: `sr-${sr.id}`,
        sourceKind:
          sr.sub_type === 'po'
            ? 'sales_rep_po'
            : sr.sub_type === 'noo'
            ? 'sales_rep_noo'
            : 'sales_rep_offer',
        sourceLabel:
          sr.sub_type === 'po'
            ? 'Purchase Order (PO)'
            : sr.sub_type === 'noo'
            ? 'Pengajuan NOO'
            : 'Penawaran Sales',
        dateKey: sr.date_key || '',
        timestamp: sr.reported_at || '',
        userId: uid,
        userName: u?.full_name || '-',
        userRole: u?.role,
        employeeCategory: u?.employee_category,
        statusLabel:
          sr.sub_type === 'po'
            ? 'PO Masuk'
            : sr.sub_type === 'noo'
            ? sr.registration_status === 'telah_disetujui'
              ? 'Telah Disetujui'
              : 'Sedang Proses Registrasi'
            : sr.offer_status || 'Penawaran',
        transactionType: sr.sub_type === 'po' ? txType : '',
        totalAmount: rowAmount,
        totalQty: rowQty,
        totalWeightKg: gramsToKg(rowGrams),
        totalWeightTons: gramsToTons(rowGrams),
        notes: [sr.offer_notes, sr.field_notes, sr.notes].filter(Boolean).join(' · '),
        lat: sr.lat !== null && sr.lat !== undefined ? Number(sr.lat) : null,
        lng: sr.lng !== null && sr.lng !== undefined ? Number(sr.lng) : null,
        photos: actPhotos,
        items,
      });
    }

    // 3. Daily Reports (SPG/SPB, SMD, Event)
    for (const dr of dailyRes.data || []) {
      const uid = Number(dr.user_id);
      if (!allowedGeneralUserIds.has(uid)) continue;
      const drStoreName = dr.report_type === 'event' ? dr.event_name || dr.client_name : dr.client_name;
      if (!matchStore(drStoreName, null)) continue;

      const u = userById.get(uid);
      trackHandler(uid);
      totalVisits += 1;
      dailyReportCount += 1;

      const drPhotos = Array.isArray(dr.daily_report_photos) ? dr.daily_report_photos : [];
      const actPhotos: Array<{ url: string; label?: string }> = [];
      for (const p of drPhotos) {
        const url = p.photo_filename ? resolveStorageUrl(p.photo_filename) : '';
        if (url) {
          actPhotos.push({ url, label: p.photo_kind === 'transaction_proof' ? 'Bukti Transaksi' : 'Foto Aktivitas' });
          addPhoto(url, 'Foto Laporan Harian', p.captured_at || dr.reported_at);
        }
      }
      if (fallbackLat === null && dr.lat) {
        fallbackLat = Number(dr.lat);
        fallbackLng = Number(dr.lng);
      }

      const defaultDrTx: 'sell_in' | 'sell_out' = dr.transaction_type === 'sell_in' ? 'sell_in' : 'sell_out';
      const items = parseProductItems(dr.sales_items_json, defaultDrTx);
      const rowAmount = items.reduce((sum, it) => sum + it.subtotal, 0) || Number(dr.total_sales_amount || 0);
      const rowQty = items.reduce((sum, it) => sum + it.packQty, 0) || Number(dr.total_qty || 0);
      const rowGrams = items.reduce((sum, it) => sum + it.weightGrams, 0);

      totalAmount += rowAmount;
      totalQty += rowQty;
      totalWeightGrams += rowGrams;
      for (const it of items) {
        if (it.transactionType === 'sell_out') {
          sellOutAmount += it.subtotal;
          sellOutQty += it.packQty;
          sellOutGrams += it.weightGrams;
        } else {
          sellInAmount += it.subtotal;
          sellInQty += it.packQty;
          sellInGrams += it.weightGrams;
        }
      }
      if (items.length === 0 && rowAmount > 0) {
        if (defaultDrTx === 'sell_out') {
          sellOutAmount += rowAmount;
          sellOutQty += rowQty;
        } else {
          sellInAmount += rowAmount;
          sellInQty += rowQty;
        }
      }

      const drLabel =
        dr.report_type === 'spg_stay'
          ? 'Laporan SPG/SPB'
          : dr.report_type === 'spg_mobile'
          ? 'Laporan SMD'
          : 'Laporan Event';

      activities.push({
        id: `dr-${dr.id}`,
        sourceKind: 'daily_report',
        sourceLabel: drLabel,
        dateKey: dr.date_key || '',
        timestamp: dr.reported_at || '',
        userId: uid,
        userName: u?.full_name || '-',
        userRole: u?.role,
        employeeCategory: u?.employee_category,
        statusLabel: dr.visit_status || 'Selesai',
        transactionType: dr.transaction_type || defaultDrTx,
        totalAmount: rowAmount,
        totalQty: rowQty,
        totalWeightKg: gramsToKg(rowGrams),
        totalWeightTons: gramsToTons(rowGrams),
        notes: [dr.offer_notes, dr.field_notes, dr.notes].filter(Boolean).join(' · '),
        lat: dr.lat !== null && dr.lat !== undefined ? Number(dr.lat) : null,
        lng: dr.lng !== null && dr.lng !== undefined ? Number(dr.lng) : null,
        photos: actPhotos,
        items,
      });
    }

    // 4. Collection Reports
    for (const cr of colRes.data || []) {
      const uid = Number(cr.user_id);
      if (!allowedGeneralUserIds.has(uid)) continue;
      if (!matchStore(cr.customer_name, cr.customer_id)) continue;

      const u = userById.get(uid);
      trackHandler(uid);
      totalVisits += 1;
      collectionCount += 1;
      totalCollectedAmount += Number(cr.collected_amount || 0);
      totalRemainingAmount += Number(cr.remaining_amount || 0);

      const pUrl = cr.photo_filename ? resolveStorageUrl(cr.photo_filename) : '';
      if (pUrl) addPhoto(pUrl, `Bukti Penagihan ${cr.invoice_number || ''}`, cr.visited_at);
      if (fallbackLat === null && cr.lat) {
        fallbackLat = Number(cr.lat);
        fallbackLng = Number(cr.lng);
      }

      activities.push({
        id: `col-${cr.id}`,
        sourceKind: 'collection',
        sourceLabel: 'Penagihan Kolektor',
        dateKey: cr.date_key || '',
        timestamp: cr.visited_at || '',
        userId: uid,
        userName: u?.full_name || '-',
        userRole: u?.role,
        employeeCategory: u?.employee_category,
        statusLabel: cr.visit_status || 'Penagihan',
        totalAmount: Number(cr.collected_amount || 0),
        totalQty: 0,
        totalWeightKg: 0,
        totalWeightTons: 0,
        collectedAmount: Number(cr.collected_amount || 0),
        remainingAmount: Number(cr.remaining_amount || 0),
        invoiceNumber: cr.invoice_number || '',
        paymentMethod: cr.payment_method || '',
        notes: [cr.reason, cr.field_notes, cr.notes].filter(Boolean).join(' · '),
        lat: cr.lat !== null && cr.lat !== undefined ? Number(cr.lat) : null,
        lng: cr.lng !== null && cr.lng !== undefined ? Number(cr.lng) : null,
        photos: pUrl ? [{ url: pUrl, label: `Faktur ${cr.invoice_number || ''}` }] : [],
        items: [],
      });
    }

    // 5. Standalone Direct Sales Reports (not linked to daily_report or sales_rep_po to avoid duplicates)
    for (const s of salesRes.data || []) {
      const uid = Number(s.user_id);
      if (!allowedGeneralUserIds.has(uid)) continue;
      if (s.daily_report_id || s.source_type === 'sales_rep_po') continue;
      if (!matchStore(s.client_name, null)) continue;

      const u = userById.get(uid);
      const prod = prodMap.get(Number(s.product_id));
      trackHandler(uid);
      const txType: 'sell_in' | 'sell_out' = s.transaction_type === 'sell_out' ? 'sell_out' : 'sell_in';
      const packQty = Number(s.quantity || 0);
      const unitPrice = Number(s.applied_unit_price ?? s.unit_price ?? prod?.unit_price ?? 0);
      const subtotal = Number(s.total_amount || 0) || Math.round(packQty * unitPrice);
      const gramasi = Number(prod?.gramasi_grams ?? 0);
      const weightGrams = packQty * (gramasi > 0 ? gramasi : 0);

      totalAmount += subtotal;
      totalQty += packQty;
      totalWeightGrams += weightGrams;
      if (txType === 'sell_out') {
        sellOutAmount += subtotal;
        sellOutQty += packQty;
        sellOutGrams += weightGrams;
      } else {
        sellInAmount += subtotal;
        sellInQty += packQty;
        sellInGrams += weightGrams;
      }

      activities.push({
        id: `sale-${s.id}`,
        sourceKind: 'sales_item',
        sourceLabel: 'Penjualan Langsung',
        dateKey: s.date_key || '',
        timestamp: s.reported_at || '',
        userId: uid,
        userName: u?.full_name || '-',
        userRole: u?.role,
        employeeCategory: u?.employee_category,
        statusLabel: txType === 'sell_out' ? 'Sell Out' : 'Sell In',
        transactionType: txType,
        totalAmount: subtotal,
        totalQty: packQty,
        totalWeightKg: gramsToKg(weightGrams),
        totalWeightTons: gramsToTons(weightGrams),
        notes: s.notes || '',
        lat: null,
        lng: null,
        photos: [],
        items: [
          {
            productId: Number(s.product_id || 0),
            sku: String(s.product_sku || prod?.sku || ''),
            productName: String(s.product_name || prod?.name || 'Produk'),
            orderQtyText: `${packQty} ${s.product_unit || prod?.unit || 'pack'}`,
            packQty,
            unitPrice,
            subtotal,
            weightGrams,
            weightKg: gramsToKg(weightGrams),
            transactionType: txType,
          },
        ],
      });
    }

    // Sort activities consistently by timestamp (desc or asc)
    activities.sort((a, b) => {
      const ta = Date.parse(a.timestamp || '') || 0;
      const tb = Date.parse(b.timestamp || '') || 0;
      if (ta !== tb) return sortOrder === 'asc' ? ta - tb : tb - ta;
      return sortOrder === 'asc'
        ? String(a.dateKey).localeCompare(String(b.dateKey))
        : String(b.dateKey).localeCompare(String(a.dateKey));
    });

    const resolvedNoo = matchedNoo || fallbackNooFromSr;
    const categoryLabel = resolvedNoo
      ? `Outlet NOO (${resolvedNoo.outletType || 'Toko Sembako'})`
      : matchedSpreading
      ? `Kustomer Spreading (${matchedSpreading.placeType})`
      : matchedCustomer
      ? 'Customer Master'
      : 'Outlet / Customer Lapangan';

    return {
      startDate: allTime ? '' : startDate,
      endDate: allTime ? '' : endDate || startDate,
      allTime,
      sortOrder,
      scopeDescription,
      profile: {
        storeName: resolvedName || 'Toko / Outlet',
        customerId: targetCustomerId || null,
        customerCode: matchedCustomer?.code || '',
        categoryLabel,
        ownerName: matchedNoo?.outletOwner || fallbackNooFromSr?.outletOwner || matchedSpreading?.ownerName || '',
        phone:
          matchedCustomer?.phone ||
          matchedNoo?.outletPhone ||
          fallbackNooFromSr?.outletPhone ||
          matchedSpreading?.phone ||
          '',
        address:
          matchedCustomer?.address ||
          matchedNoo?.outletAddress ||
          fallbackNooFromSr?.outletAddress ||
          matchedSpreading?.address ||
          '',
        areaId: fallbackAreaId ? Number(fallbackAreaId) : null,
        areaName: fallbackAreaName || '-',
        subAreaName: fallbackSubAreaName || '',
        lat: fallbackLat !== null && Number.isFinite(Number(fallbackLat)) ? Number(fallbackLat) : null,
        lng: fallbackLng !== null && Number.isFinite(Number(fallbackLng)) ? Number(fallbackLng) : null,
        photos,
        nooInfo: resolvedNoo
          ? {
              id: Number(resolvedNoo.id),
              outletType: resolvedNoo.outletType || 'Toko Sembako',
              outletPotential: resolvedNoo.outletPotential || '',
              registrationStatus:
                resolvedNoo.registrationStatus === 'telah_disetujui'
                  ? 'telah_disetujui'
                  : 'sedang_proses_registrasi',
              formFilled: Boolean(resolvedNoo.formFilled),
              ktpCompleted: Boolean(resolvedNoo.ktpCompleted),
              npwpCompleted: Boolean(resolvedNoo.npwpCompleted),
              siupCompleted: Boolean(resolvedNoo.siupCompleted),
              createdByUserId: resolvedNoo.createdByUserId ?? null,
              createdByName: resolvedNoo.createdByName || '-',
              createdByLeaderName: resolvedNoo.createdByLeaderName || '',
              dateKey: resolvedNoo.dateKey || '',
            }
          : null,
        spreadingInfo: matchedSpreading
          ? {
              id: Number(matchedSpreading.id),
              placeType: matchedSpreading.placeType,
              productsText: matchedSpreading.productsText || '',
              spreadingNotes: matchedSpreading.spreadingNotes || '',
            }
          : null,
      },
      summary: {
        totalTransactions: activities.filter((a) => a.totalAmount > 0 || a.items.length > 0).length,
        totalVisits,
        totalAmount,
        totalQty,
        totalWeightKg: gramsToKg(totalWeightGrams),
        totalWeightTons: gramsToTons(totalWeightGrams),
        sellInAmount,
        sellInQty,
        sellInWeightKg: gramsToKg(sellInGrams),
        sellOutAmount,
        sellOutQty,
        sellOutWeightKg: gramsToKg(sellOutGrams),
        poCount,
        poAmount,
        offerCount,
        dailyReportCount,
        collectionCount,
        totalCollectedAmount,
        totalRemainingAmount,
        handledByUsers: Array.from(handledMap.values()),
      },
      activities,
    } as T;
  }

  // 23. DRILLDOWN REKAPAN KEGIATAN KARYAWAN (HIERARCHY-SAFE)
  if (pathname === '/api/drilldown/employee' && method === 'GET') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);

    const targetUserId = Number(searchParams.get('userId') || 0);
    if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
      throw new ApiError('ID karyawan tidak valid.', 400);
    }

    const rawStart = String(searchParams.get('startDate') || '').trim();
    const rawEnd = String(searchParams.get('endDate') || '').trim();
    const allTime = searchParams.get('allTime') === '1' || searchParams.get('allTime') === 'true' || (!rawStart && !rawEnd);
    const sortOrder: 'desc' | 'asc' = searchParams.get('sortOrder') === 'asc' ? 'asc' : 'desc';
    const startDate = /^\d{4}-\d{2}-\d{2}$/.test(rawStart) ? rawStart : '';
    const endDate = /^\d{4}-\d{2}-\d{2}$/.test(rawEnd) ? rawEnd : startDate;

    const [usersRes, areasRes, productsRes] = await Promise.all([
      supabase
        .from('users')
        .select('id, full_name, phone, role, employee_category, leader_id, area_id, sub_area_id, area_ids_json, is_active, areas(name), sub_areas(name)'),
      supabase.from('areas').select('id, name, code'),
      supabase.from('products').select('id, sku, name, unit, unit_price, packs_per_carton, gramasi_grams'),
    ]);

    const rawUsers = usersRes.data || [];
    const areaMap = new Map<number, any>((areasRes.data || []).map((a: any) => [Number(a.id), a]));
    const prodMap = new Map<number, any>((productsRes.data || []).map((p: any) => [Number(p.id), p]));
    const userById = new Map<number, any>();
    for (const u of rawUsers) userById.set(Number(u.id), u);

    const targetUser = userById.get(targetUserId);
    if (!targetUser) {
      throw new ApiError('Data karyawan tidak ditemukan.', 404);
    }

    // Enforce visibility scope strictly
    const nooHierarchy = resolveNooHierarchyScope(viewer, rawUsers);
    const viewerId = Number(viewer.id);
    const viewerRank = getRoleRank(viewer.role);
    const viewerAreaIds = parseUserAreaIds(viewer.areaIds, viewer.areaId);

    let canAccessEmployee = false;
    let scopeDescription = 'Data pribadi Anda';
    if (viewerRank >= 5) {
      canAccessEmployee = viewer.role === 'Super Admin' || targetUser.role !== 'Super Admin';
      scopeDescription = 'Cakupan Seluruh Wilayah (Super Admin / Nasional)';
    } else if (viewerRank >= 3) {
      const targetAreas = parseUserAreaIds(targetUser.area_ids_json, targetUser.area_id);
      canAccessEmployee =
        targetUser.role !== 'Super Admin' &&
        (nooHierarchy.allowedCreatorUserIds.has(targetUserId) ||
          (viewerAreaIds.length > 0 && targetAreas.some((aid) => viewerAreaIds.includes(aid))));
      scopeDescription =
        viewerAreaIds.length > 0
          ? `Cakupan Wilayah: ${viewerAreaIds.map((id) => areaMap.get(id)?.name).filter(Boolean).join(', ')}`
          : `Cakupan Tim ${viewer.fullName}`;
    } else if (viewerRank === 2) {
      const { manageableUserIdSet, manageableSubordinates } = resolveScopedUsersForTargets(
        viewer,
        rawUsers,
        areaMap
      );
      canAccessEmployee =
        nooHierarchy.allowedCreatorUserIds.has(targetUserId) ||
        manageableUserIdSet.has(targetUserId);
      scopeDescription = `Cakupan Tim Leader (${manageableSubordinates.length} bawahan)`;
    } else {
      canAccessEmployee = targetUserId === viewerId;
      scopeDescription = `Aktivitas pribadi ${viewer.fullName}`;
    }

    if (!canAccessEmployee) {
      throw new ApiError(
        'Akses ditolak. Karyawan ini berada di luar cakupan hirarki atau wilayah kerja Anda.',
        403
      );
    }

    const canViewTargetNoo = nooHierarchy.canViewCreator(targetUserId);

    let attQ = supabase.from('attendance_visits').select('*').eq('user_id', targetUserId);
    let dailyQ = supabase.from('daily_reports').select('*, daily_report_photos(*)').eq('user_id', targetUserId);
    let srQ = supabase.from('sales_rep_reports').select('*').eq('user_id', targetUserId);
    let colQ = supabase.from('collection_reports').select('*').eq('user_id', targetUserId);
    let absQ = supabase.from('absence_reports').select('*').eq('user_id', targetUserId);
    let salesQ = supabase.from('sales_reports').select('*').eq('user_id', targetUserId);

    if (!allTime && startDate) {
      const endBound = endDate || startDate;
      attQ = attQ.gte('date_key', startDate).lte('date_key', endBound);
      dailyQ = dailyQ.gte('date_key', startDate).lte('date_key', endBound);
      srQ = srQ.gte('date_key', startDate).lte('date_key', endBound);
      colQ = colQ.gte('date_key', startDate).lte('date_key', endBound);
      absQ = absQ.or(
        `and(date_key.gte.${startDate},date_key.lte.${endBound}),and(start_date.lte.${endBound},end_date.gte.${startDate})`
      );
      salesQ = salesQ.gte('date_key', startDate).lte('date_key', endBound);
    }

    const [attRes, dailyRes, srRes, colRes, absRes, salesRes] = await Promise.all([
      attQ.order('captured_at', { ascending: false }).limit(1000),
      dailyQ.order('reported_at', { ascending: false }).limit(1000),
      srQ.order('reported_at', { ascending: false }).limit(1000),
      colQ.order('visited_at', { ascending: false }).limit(1000),
      absQ.order('submitted_at', { ascending: false }).limit(500),
      salesQ.order('reported_at', { ascending: false }).limit(1500),
    ]);

    const parseItems = (rawJson: unknown, fallbackTx: 'sell_in' | 'sell_out') => {
      const parsed = safeJsonParse<any[]>(rawJson, []);
      if (!Array.isArray(parsed)) return [];
      return parsed.map((it: any) => {
        const prod = prodMap.get(Number(it.productId || it.product_id || 0));
        const txType: 'sell_in' | 'sell_out' =
          it.transactionType === 'sell_out' || it.transaction_type === 'sell_out'
            ? 'sell_out'
            : it.transactionType === 'sell_in' || it.transaction_type === 'sell_in'
            ? 'sell_in'
            : fallbackTx;
        const orderUnit = String(it.orderUnit || it.order_unit || 'pack').toLowerCase();
        const rawQty = Number(it.quantity ?? it.qty ?? 0);
        const ppc = Number(it.packsPerCarton ?? it.packs_per_carton ?? prod?.packs_per_carton ?? 0);
        const packQty =
          Number(it.equivalentPacks ?? it.equivalent_packs ?? 0) ||
          ((orderUnit === 'ctn' || orderUnit === 'dus') && ppc > 0 ? rawQty * ppc : rawQty);
        const unitPrice = Number(it.unitPrice ?? it.unit_price ?? prod?.unit_price ?? 0);
        const subtotal = Number(it.totalAmount ?? it.total_amount ?? 0) || Math.round(packQty * unitPrice);
        const gramasi = Number(it.gramasiGrams ?? it.gramasi_grams ?? prod?.gramasi_grams ?? 0);
        const weightGrams = packQty * (gramasi > 0 ? gramasi : 0);
        const orderQtyText =
          orderUnit === 'ctn' || orderUnit === 'dus'
            ? `${rawQty} ctn (${packQty} pack)`
            : `${packQty} ${it.productUnit || prod?.unit || 'pack'}`;
        return {
          productId: Number(it.productId || it.product_id || 0),
          sku: String(it.productSku || it.sku || prod?.sku || ''),
          productName: String(it.productName || it.name || prod?.name || 'Produk'),
          orderQtyText,
          packQty,
          unitPrice,
          subtotal,
          weightGrams,
          weightKg: gramsToKg(weightGrams),
          transactionType: txType,
        };
      });
    };

    const activities: any[] = [];
    const hadirDates = new Set<string>();
    let totalAmount = 0;
    let totalQty = 0;
    let totalWeightGrams = 0;
    let sellInAmount = 0;
    let sellInQty = 0;
    let sellInGrams = 0;
    let sellOutAmount = 0;
    let sellOutQty = 0;
    let sellOutGrams = 0;
    let poCount = 0;
    let poAmount = 0;
    let offerCount = 0;
    let nooCount = 0;
    let dailyReportCount = 0;
    let collectionCount = 0;
    let totalCollectedAmount = 0;
    let attendanceVisitsCount = 0;
    let daysLibur = 0;
    let daysSakit = 0;
    let daysIzin = 0;
    let daysCuti = 0;

    const attRowsForEmp = attRes.data || [];
    attendanceVisitsCount = countGroupedLogicalAttendanceVisits(attRowsForEmp);
    for (const v of attRowsForEmp) {
      if (v.date_key) hadirDates.add(v.date_key);
      const pUrl = v.photo_url || (v.photo_filename ? resolveStorageUrl(v.photo_filename) : '');
      activities.push({
        id: `att-${v.id}`,
        sourceKind: 'attendance',
        sourceLabel:
          v.record_type === 'check_in'
            ? 'Check-In GPS'
            : v.record_type === 'check_out'
            ? 'Check-Out GPS'
            : 'Kunjungan GPS',
        dateKey: v.date_key || '',
        timestamp: v.captured_at || '',
        storeName: v.client_name || '',
        customerId: null,
        statusLabel: v.visit_status || v.record_type || 'Kunjungan',
        totalAmount: 0,
        totalQty: 0,
        totalWeightKg: 0,
        totalWeightTons: 0,
        notes: v.notes || '',
        lat: v.lat !== null && v.lat !== undefined ? Number(v.lat) : null,
        lng: v.lng !== null && v.lng !== undefined ? Number(v.lng) : null,
        photos: pUrl ? [{ url: pUrl, label: v.visit_status || 'Foto GPS' }] : [],
        items: [],
      });
    }

    for (const sr of srRes.data || []) {
      if (sr.sub_type === 'noo' && !canViewTargetNoo) continue;
      if (sr.date_key) hadirDates.add(sr.date_key);
      const srPhotosRaw = safeJsonParse<any[]>(sr.photos_json, []);
      const actPhotos = (Array.isArray(srPhotosRaw) ? srPhotosRaw : [])
        .map((p: any) => ({
          url: p.photoUrl || p.photo_url || (p.photoFilename ? resolveStorageUrl(p.photoFilename) : ''),
          label: `Foto ${String(sr.sub_type || '').toUpperCase()}`,
        }))
        .filter((p: any) => p.url);

      const txType: 'sell_in' | 'sell_out' = sr.transaction_type === 'sell_out' ? 'sell_out' : 'sell_in';
      const items = sr.sub_type === 'po' ? parseItems(sr.po_items_json, txType) : [];
      const rowAmount =
        sr.sub_type === 'po'
          ? items.reduce((sum, it) => sum + it.subtotal, 0) || Number(sr.po_total_amount || 0)
          : 0;
      const rowQty =
        sr.sub_type === 'po'
          ? items.reduce((sum, it) => sum + it.packQty, 0) || Number(sr.po_total_qty || 0)
          : 0;
      const rowGrams = items.reduce((sum, it) => sum + it.weightGrams, 0);

      if (sr.sub_type === 'po') {
        poCount += 1;
        poAmount += rowAmount;
        totalAmount += rowAmount;
        totalQty += rowQty;
        totalWeightGrams += rowGrams;
        if (txType === 'sell_out') {
          sellOutAmount += rowAmount;
          sellOutQty += rowQty;
          sellOutGrams += rowGrams;
        } else {
          sellInAmount += rowAmount;
          sellInQty += rowQty;
          sellInGrams += rowGrams;
        }
      } else if (sr.sub_type === 'penawaran') {
        offerCount += 1;
      } else if (sr.sub_type === 'noo') {
        nooCount += 1;
      }

      activities.push({
        id: `sr-${sr.id}`,
        sourceKind:
          sr.sub_type === 'po'
            ? 'sales_rep_po'
            : sr.sub_type === 'noo'
            ? 'sales_rep_noo'
            : 'sales_rep_offer',
        sourceLabel:
          sr.sub_type === 'po'
            ? 'Purchase Order (PO)'
            : sr.sub_type === 'noo'
            ? 'Pengajuan NOO'
            : 'Penawaran Sales',
        dateKey: sr.date_key || '',
        timestamp: sr.reported_at || '',
        storeName: sr.sub_type === 'noo' ? sr.outlet_name || sr.client_name || '' : sr.client_name || sr.outlet_name || '',
        customerId: sr.customer_id ? Number(sr.customer_id) : null,
        statusLabel:
          sr.sub_type === 'po'
            ? 'PO Masuk'
            : sr.sub_type === 'noo'
            ? sr.registration_status === 'telah_disetujui'
              ? 'Telah Disetujui'
              : 'Sedang Proses Registrasi'
            : sr.offer_status || 'Penawaran',
        transactionType: sr.sub_type === 'po' ? txType : '',
        totalAmount: rowAmount,
        totalQty: rowQty,
        totalWeightKg: gramsToKg(rowGrams),
        totalWeightTons: gramsToTons(rowGrams),
        notes: [sr.offer_notes, sr.field_notes, sr.notes].filter(Boolean).join(' · '),
        lat: sr.lat !== null && sr.lat !== undefined ? Number(sr.lat) : null,
        lng: sr.lng !== null && sr.lng !== undefined ? Number(sr.lng) : null,
        photos: actPhotos,
        items,
      });
    }

    for (const dr of dailyRes.data || []) {
      dailyReportCount += 1;
      if (dr.date_key) hadirDates.add(dr.date_key);
      const drPhotos = Array.isArray(dr.daily_report_photos) ? dr.daily_report_photos : [];
      const actPhotos = drPhotos
        .map((p: any) => ({
          url: p.photo_filename ? resolveStorageUrl(p.photo_filename) : '',
          label: p.photo_kind === 'transaction_proof' ? 'Bukti Transaksi' : 'Foto Aktivitas',
        }))
        .filter((p: any) => p.url);

      const defaultDrTx: 'sell_in' | 'sell_out' = dr.transaction_type === 'sell_in' ? 'sell_in' : 'sell_out';
      const items = parseItems(dr.sales_items_json, defaultDrTx);
      const rowAmount = items.reduce((sum, it) => sum + it.subtotal, 0) || Number(dr.total_sales_amount || 0);
      const rowQty = items.reduce((sum, it) => sum + it.packQty, 0) || Number(dr.total_qty || 0);
      const rowGrams = items.reduce((sum, it) => sum + it.weightGrams, 0);

      totalAmount += rowAmount;
      totalQty += rowQty;
      totalWeightGrams += rowGrams;
      for (const it of items) {
        if (it.transactionType === 'sell_out') {
          sellOutAmount += it.subtotal;
          sellOutQty += it.packQty;
          sellOutGrams += it.weightGrams;
        } else {
          sellInAmount += it.subtotal;
          sellInQty += it.packQty;
          sellInGrams += it.weightGrams;
        }
      }
      if (items.length === 0 && rowAmount > 0) {
        if (defaultDrTx === 'sell_out') {
          sellOutAmount += rowAmount;
          sellOutQty += rowQty;
        } else {
          sellInAmount += rowAmount;
          sellInQty += rowQty;
        }
      }

      activities.push({
        id: `dr-${dr.id}`,
        sourceKind: 'daily_report',
        sourceLabel:
          dr.report_type === 'spg_stay'
            ? 'Laporan SPG/SPB'
            : dr.report_type === 'spg_mobile'
            ? 'Laporan SMD'
            : 'Laporan Event',
        dateKey: dr.date_key || '',
        timestamp: dr.reported_at || '',
        storeName: dr.report_type === 'event' ? dr.event_name || dr.client_name || '' : dr.client_name || '',
        customerId: null,
        statusLabel: dr.visit_status || 'Selesai',
        transactionType: dr.transaction_type || defaultDrTx,
        totalAmount: rowAmount,
        totalQty: rowQty,
        totalWeightKg: gramsToKg(rowGrams),
        totalWeightTons: gramsToTons(rowGrams),
        notes: [dr.offer_notes, dr.field_notes, dr.notes].filter(Boolean).join(' · '),
        lat: dr.lat !== null && dr.lat !== undefined ? Number(dr.lat) : null,
        lng: dr.lng !== null && dr.lng !== undefined ? Number(dr.lng) : null,
        photos: actPhotos,
        items,
      });
    }

    for (const cr of colRes.data || []) {
      collectionCount += 1;
      totalCollectedAmount += Number(cr.collected_amount || 0);
      if (cr.date_key) hadirDates.add(cr.date_key);
      const pUrl = cr.photo_filename ? resolveStorageUrl(cr.photo_filename) : '';
      activities.push({
        id: `col-${cr.id}`,
        sourceKind: 'collection',
        sourceLabel: 'Penagihan Kolektor',
        dateKey: cr.date_key || '',
        timestamp: cr.visited_at || '',
        storeName: cr.customer_name || '',
        customerId: cr.customer_id ? Number(cr.customer_id) : null,
        statusLabel: cr.visit_status || 'Penagihan',
        totalAmount: Number(cr.collected_amount || 0),
        totalQty: 0,
        totalWeightKg: 0,
        totalWeightTons: 0,
        collectedAmount: Number(cr.collected_amount || 0),
        notes: [cr.invoice_number ? `Faktur ${cr.invoice_number}` : '', cr.payment_method, cr.reason, cr.field_notes, cr.notes]
          .filter(Boolean)
          .join(' · '),
        lat: cr.lat !== null && cr.lat !== undefined ? Number(cr.lat) : null,
        lng: cr.lng !== null && cr.lng !== undefined ? Number(cr.lng) : null,
        photos: pUrl ? [{ url: pUrl, label: `Faktur ${cr.invoice_number || ''}` }] : [],
        items: [],
      });
    }

    for (const ab of absRes.data || []) {
      const aType = String(ab.absence_type || '').trim();
      const sDate = ab.start_date || ab.date_key;
      const eDate = ab.end_date || sDate;
      let spanDays = 1;
      if (sDate && eDate) {
        const clampedStart = !allTime && startDate && sDate < startDate ? startDate : sDate;
        const clampedEnd = !allTime && endDate && eDate > endDate ? endDate : eDate;
        const ms = Date.parse(clampedEnd) - Date.parse(clampedStart);
        spanDays = Number.isFinite(ms) && ms >= 0 ? Math.floor(ms / 86400000) + 1 : 1;
      }
      if (aType === 'Libur') daysLibur += spanDays;
      else if (aType === 'Sakit') daysSakit += spanDays;
      else if (aType === 'Izin') daysIzin += spanDays;
      else if (aType === 'Cuti') daysCuti += spanDays;

      const pUrl = ab.photo_filename ? resolveStorageUrl(ab.photo_filename) : '';
      activities.push({
        id: `abs-${ab.id}`,
        sourceKind: 'absence',
        sourceLabel: `Tidak Masuk (${aType || 'Izin'})`,
        dateKey: ab.start_date || ab.date_key || '',
        timestamp: ab.submitted_at || '',
        storeName: '',
        customerId: null,
        statusLabel: `${aType} (${spanDays} hari)`,
        totalAmount: 0,
        totalQty: 0,
        totalWeightKg: 0,
        totalWeightTons: 0,
        notes: [
          ab.start_date && ab.end_date && ab.end_date !== ab.start_date
            ? `Periode: ${ab.start_date} s.d. ${ab.end_date}`
            : '',
          ab.reason,
          ab.field_notes,
        ]
          .filter(Boolean)
          .join(' · '),
        lat: ab.lat !== null && ab.lat !== undefined ? Number(ab.lat) : null,
        lng: ab.lng !== null && ab.lng !== undefined ? Number(ab.lng) : null,
        photos: pUrl ? [{ url: pUrl, label: `Lampiran ${aType}` }] : [],
        items: [],
      });
    }

    for (const s of salesRes.data || []) {
      if (s.daily_report_id || s.source_type === 'sales_rep_po') continue;
      if (s.date_key) hadirDates.add(s.date_key);
      const prod = prodMap.get(Number(s.product_id));
      const txType: 'sell_in' | 'sell_out' = s.transaction_type === 'sell_out' ? 'sell_out' : 'sell_in';
      const packQty = Number(s.quantity || 0);
      const unitPrice = Number(s.applied_unit_price ?? s.unit_price ?? prod?.unit_price ?? 0);
      const subtotal = Number(s.total_amount || 0) || Math.round(packQty * unitPrice);
      const gramasi = Number(prod?.gramasi_grams ?? 0);
      const weightGrams = packQty * (gramasi > 0 ? gramasi : 0);

      totalAmount += subtotal;
      totalQty += packQty;
      totalWeightGrams += weightGrams;
      if (txType === 'sell_out') {
        sellOutAmount += subtotal;
        sellOutQty += packQty;
        sellOutGrams += weightGrams;
      } else {
        sellInAmount += subtotal;
        sellInQty += packQty;
        sellInGrams += weightGrams;
      }

      activities.push({
        id: `sale-${s.id}`,
        sourceKind: 'sales_item',
        sourceLabel: 'Penjualan Langsung',
        dateKey: s.date_key || '',
        timestamp: s.reported_at || '',
        storeName: s.client_name || '',
        customerId: null,
        statusLabel: txType === 'sell_out' ? 'Sell Out' : 'Sell In',
        transactionType: txType,
        totalAmount: subtotal,
        totalQty: packQty,
        totalWeightKg: gramsToKg(weightGrams),
        totalWeightTons: gramsToTons(weightGrams),
        notes: s.notes || '',
        lat: null,
        lng: null,
        photos: [],
        items: [
          {
            productId: Number(s.product_id || 0),
            sku: String(s.product_sku || prod?.sku || ''),
            productName: String(s.product_name || prod?.name || 'Produk'),
            orderQtyText: `${packQty} ${s.product_unit || prod?.unit || 'pack'}`,
            packQty,
            unitPrice,
            subtotal,
            weightGrams,
            weightKg: gramsToKg(weightGrams),
            transactionType: txType,
          },
        ],
      });
    }

    activities.sort((a, b) => {
      const ta = Date.parse(a.timestamp || '') || 0;
      const tb = Date.parse(b.timestamp || '') || 0;
      if (ta !== tb) return sortOrder === 'asc' ? ta - tb : tb - ta;
      return sortOrder === 'asc'
        ? String(a.dateKey).localeCompare(String(b.dateKey))
        : String(b.dateKey).localeCompare(String(a.dateKey));
    });

    const leaderRow = targetUser.leader_id ? userById.get(Number(targetUser.leader_id)) : null;
    const uAreaIds = parseUserAreaIds(targetUser.area_ids_json, targetUser.area_id);
    const resolvedAreaName =
      targetUser.areas?.name || (uAreaIds[0] ? areaMap.get(uAreaIds[0])?.name || '-' : '-');

    return {
      startDate: allTime ? '' : startDate,
      endDate: allTime ? '' : endDate || startDate,
      allTime,
      sortOrder,
      scopeDescription,
      employee: {
        userId: targetUserId,
        fullName: targetUser.full_name || '-',
        phone: targetUser.phone || '',
        role: targetUser.role,
        employeeCategory: targetUser.employee_category || 'Sales Representatif',
        areaId: targetUser.area_id ? Number(targetUser.area_id) : uAreaIds[0] || null,
        areaName: resolvedAreaName,
        subAreaName: targetUser.sub_areas?.name || '',
        leaderName: leaderRow?.full_name || null,
        isActive: Boolean(targetUser.is_active),
      },
      summary: {
        totalActivities: activities.length,
        totalAmount,
        totalQty,
        totalWeightKg: gramsToKg(totalWeightGrams),
        totalWeightTons: gramsToTons(totalWeightGrams),
        sellInAmount,
        sellInQty,
        sellInWeightKg: gramsToKg(sellInGrams),
        sellOutAmount,
        sellOutQty,
        sellOutWeightKg: gramsToKg(sellOutGrams),
        poCount,
        poAmount,
        offerCount,
        nooCount,
        dailyReportCount,
        collectionCount,
        totalCollectedAmount,
        attendanceVisitsCount,
        daysHadir: hadirDates.size,
        daysLibur,
        daysSakit,
        daysIzin,
        daysCuti,
      },
      activities,
    } as T;
  }

  // ==================== 24. CATATAN & PENGINGAT (EMPLOYEE TASKS) ====================
  if (
    pathname === '/api/employee-tasks' ||
    /^\/api\/employee-tasks\/\d+$/.test(pathname)
  ) {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);

    const { table: activeTaskTable, columns: taskTableColumns } =
      await resolveEmployeeTasksTarget(supabase);

    const taskMatch = pathname.match(/^\/api\/employee-tasks\/(\d+)$/);

    if (pathname === '/api/employee-tasks' && method === 'GET') {
      const [usersRes, tasksResRaw] = await Promise.all([
        supabase
          .from('users')
          .select('id, full_name, role, employee_category, leader_id, area_id, is_active, areas(name)'),
        supabase.from(activeTaskTable).select('*'),
      ]);

      if (usersRes.error) {
        if (isNetworkOrTimeoutError(usersRes.error)) throw usersRes.error;
        const status = toSupabaseHttpStatus(usersRes.error, 400);
        console.error('[EmployeeTasks] Gagal memuat daftar pengguna:', {
          status,
          code: usersRes.error.code,
          message: usersRes.error.message,
          details: usersRes.error.details,
          hint: usersRes.error.hint,
        });
        throw new ApiError(usersRes.error.message || 'Gagal memuat daftar karyawan.', status, {
          code: usersRes.error.code,
          details: usersRes.error.details,
          hint: usersRes.error.hint,
        });
      }

      let resolvedTable = activeTaskTable;
      let resolvedColumns = taskTableColumns;
      let tasksRes = tasksResRaw;

      if (
        tasksRes.error &&
        resolvedTable === 'employee_tasks' &&
        isMissingTableOrSchemaCacheError(tasksRes.error, 'employee_tasks')
      ) {
        resolvedTable = 'employee_notes_reminders';
        setCachedEmployeeTasksTarget('employee_notes_reminders', null);
        tasksRes = await supabase.from('employee_notes_reminders').select('*');
      }

      if (tasksRes.error) {
        if (isNetworkOrTimeoutError(tasksRes.error)) throw tasksRes.error;
        const status = toSupabaseHttpStatus(tasksRes.error, 400);
        console.error('[EmployeeTasks] Gagal memuat catatan & pengingat:', {
          table: resolvedTable,
          status,
          code: tasksRes.error.code,
          message: tasksRes.error.message,
          details: tasksRes.error.details,
          hint: tasksRes.error.hint,
        });
        throw new ApiError(
          tasksRes.error.message || 'Gagal memuat data catatan & pengingat.',
          status,
          {
            code: tasksRes.error.code,
            details: tasksRes.error.details,
            hint: tasksRes.error.hint,
          }
        );
      }

      const rawRows = Array.isArray(tasksRes.data) ? tasksRes.data : [];
      if (!resolvedColumns && rawRows.length > 0) {
        resolvedColumns = new Set(Object.keys(rawRows[0]));
        setCachedEmployeeTasksTarget(resolvedTable, resolvedColumns);
      }

      const rawUsers = usersRes.data || [];
      const userById = new Map<number, any>();
      for (const u of rawUsers) userById.set(Number(u.id), u);

      const viewerId = Number(viewer.id);
      const isSuperAdmin = viewer.role === 'Super Admin';

      const childrenByLeader = new Map<number, number[]>();
      for (const u of rawUsers) {
        const uid = Number(u.id);
        const lid = u.leader_id ? Number(u.leader_id) : null;
        if (lid && lid !== uid) {
          const list = childrenByLeader.get(lid) || [];
          list.push(uid);
          childrenByLeader.set(lid, list);
        }
      }
      const subordinateUserIds = new Set<number>();
      const queue = [viewerId];
      const visited = new Set<number>([viewerId]);
      while (queue.length > 0) {
        const curr = queue.shift()!;
        for (const ch of childrenByLeader.get(curr) || []) {
          if (!visited.has(ch)) {
            visited.add(ch);
            subordinateUserIds.add(ch);
            queue.push(ch);
          }
        }
      }

      const mapTaskRow = (row: any) => {
        const assignedIdNum = Number(
          row.assigned_user_id ?? row.user_id ?? row.employee_id ?? row.assignedUserId ?? 0
        );
        const creatorIdNum = Number(
          row.creator_user_id ?? row.created_by ?? row.creatorUserId ?? assignedIdNum ?? 0
        );
        const assignedUser = userById.get(assignedIdNum);
        const creatorUser = userById.get(creatorIdNum);
        const isCreator = creatorIdNum === viewerId || isSuperAdmin;
        const isAssigned = assignedIdNum === viewerId;
        const rawDueDate = String(
          row.due_date_key ??
            row.due_date ??
            row.reminder_date ??
            row.date_key ??
            row.dueDateKey ??
            row.dueDate ??
            ''
        ).trim();
        const dueDateKey = rawDueDate.length >= 10 ? rawDueDate.slice(0, 10) : rawDueDate;
        const dueTime = String(
          row.due_time ?? row.reminder_time ?? row.time ?? row.dueTime ?? '09:00'
        ).trim() || '09:00';

        return {
          id: Number(row.id),
          assignedUserId: assignedIdNum,
          assignedUserName: assignedUser?.full_name || row.assignedUserName || '-',
          assignedUserRole: assignedUser?.role || 'Karyawan',
          assignedUserCategory: assignedUser?.employee_category || 'Sales Representatif',
          assignedUserAreaName: assignedUser?.areas?.name || '-',
          creatorUserId: creatorIdNum,
          creatorUserName: creatorUser?.full_name || row.creatorUserName || '-',
          creatorRole: creatorUser?.role || 'Karyawan',
          title: String(row.title || ''),
          description: String(row.description ?? row.notes ?? row.content ?? ''),
          dueDateKey,
          dueTime,
          priority: row.priority || 'normal',
          recurrence: row.recurrence || 'sekali',
          status: row.status || 'aktif',
          linkedStoreName: String(
            row.linked_store_name ?? row.store_name ?? row.client_name ?? row.linkedStoreName ?? ''
          ),
          linkedCustomerId: row.linked_customer_id ? Number(row.linked_customer_id) : null,
          linkedNooId: row.linked_noo_id ? Number(row.linked_noo_id) : null,
          linkedEmployeeId: row.linked_employee_id ? Number(row.linked_employee_id) : null,
          completedAt: row.completed_at || row.completedAt || null,
          completedByName: row.completed_by_user_id
            ? userById.get(Number(row.completed_by_user_id))?.full_name || ''
            : '',
          createdAt: row.created_at || row.createdAt || '',
          updatedAt: row.updated_at || row.updatedAt || '',
          canEdit: isCreator || isAssigned,
          canDelete: isCreator || isAssigned,
        };
      };

      const allTasks = rawRows.map(mapTaskRow).sort((a, b) => {
        const d = (a.dueDateKey || '9999-12-31').localeCompare(b.dueDateKey || '9999-12-31');
        if (d !== 0) return d;
        const t = (a.dueTime || '23:59').localeCompare(b.dueTime || '23:59');
        if (t !== 0) return t;
        return a.id - b.id;
      });

      const todayKey = getJakartaDateKey();
      const counts = {
        all: allTasks.length,
        aktif: allTasks.filter((t) => t.status === 'aktif').length,
        selesai: allTasks.filter((t) => t.status === 'selesai').length,
        jatuhTempoHariIni: allTasks.filter((t) => t.status === 'aktif' && t.dueDateKey === todayKey).length,
      };

      const scopeDescription = isSuperAdmin
        ? 'Seluruh catatan & pengingat organisasi'
        : subordinateUserIds.size > 0
        ? `Catatan pribadi + ${subordinateUserIds.size} bawahan`
        : 'Catatan & pengingat pribadi Anda';

      return {
        tasks: allTasks,
        scopeDescription,
        subordinateCount: subordinateUserIds.size,
        counts,
      } as T;
    }

    if (pathname === '/api/employee-tasks' && method === 'POST') {
      const title = String(bodyObj?.title || '').trim();
      if (title.length < 2) throw new ApiError('Judul catatan / pengingat wajib diisi.', 400);

      const assignedUserId = bodyObj?.assignedUserId ? Number(bodyObj.assignedUserId) : Number(viewer.id);
      const dueDateKey = String(bodyObj?.dueDateKey || '').trim() || getJakartaDateKey();
      const dueTime = String(bodyObj?.dueTime || '09:00').trim() || '09:00';
      const priority = bodyObj?.priority || 'normal';
      const recurrence = bodyObj?.recurrence || 'sekali';
      const description = String(bodyObj?.description || '').trim();
      const linkedStoreName = String(bodyObj?.linkedStoreName || '').trim();
      const linkedCustomerId = bodyObj?.linkedCustomerId ? Number(bodyObj.linkedCustomerId) : null;
      const linkedNooId = bodyObj?.linkedNooId ? Number(bodyObj.linkedNooId) : null;
      const linkedEmployeeId = bodyObj?.linkedEmployeeId ? Number(bodyObj.linkedEmployeeId) : null;

      if (assignedUserId !== Number(viewer.id) && viewer.role !== 'Super Admin') {
        const usersRes = await supabase.from('users').select('id, leader_id');
        if (usersRes.error) {
          if (isNetworkOrTimeoutError(usersRes.error)) throw usersRes.error;
          const status = toSupabaseHttpStatus(usersRes.error, 400);
          console.error('[EmployeeTasks] Gagal verifikasi hirarki karyawan:', usersRes.error);
          throw new ApiError(usersRes.error.message || 'Gagal memverifikasi hirarki karyawan.', status);
        }
        const rawUsers = usersRes.data || [];
        const childrenByLeader = new Map<number, number[]>();
        for (const u of rawUsers) {
          const uid = Number(u.id);
          const lid = u.leader_id ? Number(u.leader_id) : null;
          if (lid && lid !== uid) {
            const list = childrenByLeader.get(lid) || [];
            list.push(uid);
            childrenByLeader.set(lid, list);
          }
        }
        const subIds = new Set<number>();
        const q = [Number(viewer.id)];
        const vis = new Set<number>([Number(viewer.id)]);
        while (q.length > 0) {
          const curr = q.shift()!;
          for (const ch of childrenByLeader.get(curr) || []) {
            if (!vis.has(ch)) {
              vis.add(ch);
              subIds.add(ch);
              q.push(ch);
            }
          }
        }
        if (!subIds.has(assignedUserId)) {
          throw new ApiError('Akses ditolak. Karyawan ini berada di luar rantai hirarki bawahan Anda.', 403);
        }
      }

      const fullInsertRow: Record<string, any> = {
        assigned_user_id: assignedUserId,
        creator_user_id: Number(viewer.id),
        title,
        description,
        due_date_key: dueDateKey,
        due_time: dueTime,
        priority,
        recurrence,
        status: 'aktif',
        linked_store_name: linkedStoreName,
        linked_customer_id: linkedCustomerId,
        linked_noo_id: linkedNooId,
        linked_employee_id: linkedEmployeeId,
      };

      const mappedInsertRow = mapEmployeeTaskWritePayload(
        {
          assignedUserId,
          creatorUserId: Number(viewer.id),
          title,
          description,
          dueDateKey,
          dueTime,
          priority,
          recurrence,
          status: 'aktif',
          linkedStoreName,
          linkedCustomerId,
          linkedNooId,
          linkedEmployeeId,
        },
        taskTableColumns
      );

      let writeTable = activeTaskTable;
      let insRes = await supabase
        .from(writeTable)
        .insert(taskTableColumns ? mappedInsertRow : fullInsertRow)
        .select()
        .single();

      if (
        insRes.error &&
        writeTable === 'employee_tasks' &&
        isMissingTableOrSchemaCacheError(insRes.error, 'employee_tasks')
      ) {
        writeTable = 'employee_notes_reminders';
        setCachedEmployeeTasksTarget('employee_notes_reminders', null);
        insRes = await supabase
          .from(writeTable)
          .insert(taskTableColumns ? mappedInsertRow : fullInsertRow)
          .select()
          .single();
      }

      if (insRes.error && isMissingColumnOrSchemaCacheError(insRes.error)) {
        const altRow = mapEmployeeTaskAltPayload({
          assignedUserId,
          creatorUserId: Number(viewer.id),
          title,
          description,
          dueDateKey,
          dueTime,
          priority,
          status: 'aktif',
          linkedStoreName,
        });
        insRes = await supabase.from(writeTable).insert(altRow).select().single();
      }

      if (insRes.error) {
        if (isNetworkOrTimeoutError(insRes.error)) throw insRes.error;
        const status = toSupabaseHttpStatus(insRes.error, 400);
        console.error('[EmployeeTasks] Gagal menyimpan catatan baru:', {
          table: writeTable,
          status,
          code: insRes.error.code,
          message: insRes.error.message,
          details: insRes.error.details,
          hint: insRes.error.hint,
        });
        throw new ApiError(insRes.error.message || 'Gagal membuat catatan & pengingat.', status, {
          code: insRes.error.code,
          details: insRes.error.details,
          hint: insRes.error.hint,
        });
      }

      return { ok: true, task: insRes.data } as T;
    }

    if (taskMatch && method === 'PUT') {
      const taskId = Number(taskMatch[1]);
      if (!Number.isInteger(taskId) || taskId <= 0) throw new ApiError('ID catatan tidak valid.', 400);

      let writeTable = activeTaskTable;
      let { data: existing, error: fetchErr } = await supabase
        .from(writeTable)
        .select('*')
        .eq('id', taskId)
        .maybeSingle();

      if (
        fetchErr &&
        writeTable === 'employee_tasks' &&
        isMissingTableOrSchemaCacheError(fetchErr, 'employee_tasks')
      ) {
        writeTable = 'employee_notes_reminders';
        setCachedEmployeeTasksTarget('employee_notes_reminders', null);
        const fallback = await supabase
          .from('employee_notes_reminders')
          .select('*')
          .eq('id', taskId)
          .maybeSingle();
        existing = fallback.data;
        fetchErr = fallback.error;
      }

      if (fetchErr) {
        if (isNetworkOrTimeoutError(fetchErr)) throw fetchErr;
        const status = toSupabaseHttpStatus(fetchErr, 400);
        console.error('[EmployeeTasks] Gagal mengambil detail catatan untuk pembaruan:', {
          table: writeTable,
          taskId,
          status,
          code: fetchErr.code,
          message: fetchErr.message,
          details: fetchErr.details,
          hint: fetchErr.hint,
        });
        throw new ApiError(fetchErr.message || 'Gagal membaca data catatan.', status, {
          code: fetchErr.code,
          details: fetchErr.details,
          hint: fetchErr.hint,
        });
      }

      if (!existing) throw new ApiError('Catatan atau pengingat tidak ditemukan.', 404);

      const effectiveCols = taskTableColumns || new Set(Object.keys(existing));
      setCachedEmployeeTasksTarget(writeTable, effectiveCols);

      const viewerId = Number(viewer.id);
      const isSuperAdmin = viewer.role === 'Super Admin';
      const existingCreatorId = Number(
        existing.creator_user_id ?? existing.created_by ?? existing.assigned_user_id ?? existing.user_id ?? 0
      );
      const existingAssignedId = Number(existing.assigned_user_id ?? existing.user_id ?? 0);
      const isCreator = existingCreatorId === viewerId;
      const isAssigned = existingAssignedId === viewerId;

      if (!isCreator && !isAssigned && !isSuperAdmin) {
        throw new ApiError('Akses ditolak. Anda tidak memiliki izin mengubah catatan ini.', 403);
      }

      const nextStatus =
        bodyObj?.status !== undefined
          ? bodyObj.status === 'selesai'
            ? 'selesai'
            : 'aktif'
          : existing.status;
      const completedAt =
        nextStatus === 'selesai' && existing.status !== 'selesai'
          ? new Date().toISOString()
          : nextStatus === 'aktif'
          ? null
          : existing.completed_at;
      const completedBy =
        nextStatus === 'selesai' && existing.status !== 'selesai'
          ? viewerId
          : nextStatus === 'aktif'
          ? null
          : existing.completed_by_user_id;

      const existingDueDateKey = String(
        existing.due_date_key ?? existing.due_date ?? existing.reminder_date ?? existing.date_key ?? ''
      );
      const existingDueTime = String(
        existing.due_time ?? existing.reminder_time ?? existing.time ?? '09:00'
      );

      const updatePatch = mapEmployeeTaskWritePayload(
        {
          assignedUserId:
            bodyObj?.assignedUserId !== undefined ? Number(bodyObj.assignedUserId) : existingAssignedId,
          title: bodyObj?.title !== undefined ? String(bodyObj.title).trim() : existing.title,
          description:
            bodyObj?.description !== undefined
              ? String(bodyObj.description).trim()
              : existing.description ?? existing.notes ?? '',
          dueDateKey:
            bodyObj?.dueDateKey !== undefined ? String(bodyObj.dueDateKey).trim() : existingDueDateKey,
          dueTime: bodyObj?.dueTime !== undefined ? String(bodyObj.dueTime).trim() : existingDueTime,
          priority: bodyObj?.priority !== undefined ? bodyObj.priority : existing.priority,
          recurrence: bodyObj?.recurrence !== undefined ? bodyObj.recurrence : existing.recurrence,
          linkedStoreName:
            bodyObj?.linkedStoreName !== undefined
              ? String(bodyObj.linkedStoreName).trim()
              : existing.linked_store_name ?? existing.store_name ?? '',
          status: nextStatus,
          completedAt,
          completedByUserId: completedBy,
          updatedAt: new Date().toISOString(),
        },
        effectiveCols
      );

      const updRes = await supabase
        .from(writeTable)
        .update(updatePatch)
        .eq('id', taskId)
        .select()
        .single();

      if (updRes.error) {
        if (isNetworkOrTimeoutError(updRes.error)) throw updRes.error;
        const status = toSupabaseHttpStatus(updRes.error, 400);
        console.error('[EmployeeTasks] Gagal memperbarui catatan:', {
          table: writeTable,
          taskId,
          status,
          code: updRes.error.code,
          message: updRes.error.message,
          details: updRes.error.details,
          hint: updRes.error.hint,
        });
        throw new ApiError(updRes.error.message || 'Gagal memperbarui catatan & pengingat.', status, {
          code: updRes.error.code,
          details: updRes.error.details,
          hint: updRes.error.hint,
        });
      }

      return { ok: true, task: updRes.data } as T;
    }

    if (taskMatch && method === 'DELETE') {
      const taskId = Number(taskMatch[1]);
      if (!Number.isInteger(taskId) || taskId <= 0) throw new ApiError('ID catatan tidak valid.', 400);

      let writeTable = activeTaskTable;
      let { data: existing, error: fetchErr } = await supabase
        .from(writeTable)
        .select('*')
        .eq('id', taskId)
        .maybeSingle();

      if (
        fetchErr &&
        writeTable === 'employee_tasks' &&
        isMissingTableOrSchemaCacheError(fetchErr, 'employee_tasks')
      ) {
        writeTable = 'employee_notes_reminders';
        setCachedEmployeeTasksTarget('employee_notes_reminders', null);
        const fallback = await supabase
          .from('employee_notes_reminders')
          .select('*')
          .eq('id', taskId)
          .maybeSingle();
        existing = fallback.data;
        fetchErr = fallback.error;
      }

      if (fetchErr) {
        if (isNetworkOrTimeoutError(fetchErr)) throw fetchErr;
        const status = toSupabaseHttpStatus(fetchErr, 400);
        console.error('[EmployeeTasks] Gagal mengambil detail catatan untuk penghapusan:', {
          table: writeTable,
          taskId,
          status,
          code: fetchErr.code,
          message: fetchErr.message,
          details: fetchErr.details,
          hint: fetchErr.hint,
        });
        throw new ApiError(fetchErr.message || 'Gagal membaca data catatan.', status, {
          code: fetchErr.code,
          details: fetchErr.details,
          hint: fetchErr.hint,
        });
      }

      if (!existing) throw new ApiError('Catatan atau pengingat tidak ditemukan.', 404);

      const viewerId = Number(viewer.id);
      const isSuperAdmin = viewer.role === 'Super Admin';
      const existingCreatorId = Number(
        existing.creator_user_id ?? existing.created_by ?? existing.assigned_user_id ?? existing.user_id ?? 0
      );
      const isCreator = existingCreatorId === viewerId;

      if (!isCreator && !isSuperAdmin) {
        throw new ApiError(
          'Akses ditolak. Hanya pembuat catatan atau Super Admin yang dapat menghapus catatan ini.',
          403
        );
      }

      const delRes = await supabase.from(writeTable).delete().eq('id', taskId);
      if (delRes.error) {
        if (isNetworkOrTimeoutError(delRes.error)) throw delRes.error;
        const status = toSupabaseHttpStatus(delRes.error, 400);
        console.error('[EmployeeTasks] Gagal menghapus catatan:', {
          table: writeTable,
          taskId,
          status,
          code: delRes.error.code,
          message: delRes.error.message,
          details: delRes.error.details,
          hint: delRes.error.hint,
        });
        throw new ApiError(delRes.error.message || 'Gagal menghapus catatan & pengingat.', status, {
          code: delRes.error.code,
          details: delRes.error.details,
          hint: delRes.error.hint,
        });
      }

      return { ok: true } as T;
    }
  }

  throw new ApiError(`Endpoint tidak ditemukan: ${method} ${pathname}`, 404);
}

