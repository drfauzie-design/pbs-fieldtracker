import { getSupabaseClient } from './supabaseClient';
import { ApiError } from '../utils/apiError';
import {
  getJakartaDateKey,
  uploadDataUrlToStorage,
  uploadDataUrlWithPublicUrl,
  resolveStorageUrl,
  gramsToKg,
  gramsToTons,
} from './supabaseHelpers';
import { getRoleRank } from '../types';
import { buildWhatsAppMonitoringReportText } from '../utils/whatsappReport';

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw !== 'string') return raw as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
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

// Helper to authenticate user session from token
async function verifySessionUser(token: string | null) {
  if (!token) return null;
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('app_verify_session', { p_token: token });
  if (error || !data) return null;
  return data as any;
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
} {
  const userNameById = new Map<number, string>(
    (rawUsers || []).map((u: any) => [Number(u.id), String(u.full_name || '')])
  );
  const allUsers: ScopedTargetUser[] = (rawUsers || []).map((u: any) => {
    const areaIds = parseUserAreaIds(u.area_ids_json, u.area_id);
    const primaryAreaId = u.area_id ? Number(u.area_id) : areaIds[0] || null;
    const primaryAreaName =
      u.areas?.name || (primaryAreaId ? areaMap.get(primaryAreaId)?.name : null) || '-';
    return {
      id: Number(u.id),
      fullName: String(u.full_name || ''),
      phone: String(u.phone || ''),
      role: String(u.role || 'Karyawan'),
      employeeCategory: String(u.employee_category || 'Sales Representatif'),
      leaderId: u.leader_id ? Number(u.leader_id) : null,
      leaderName: u.leader_id ? userNameById.get(Number(u.leader_id)) || null : null,
      areaId: primaryAreaId,
      areaName: String(primaryAreaName || '-'),
      areaIds,
      isActive: Boolean(u.is_active),
    };
  });

  const viewerId = Number(viewer.id);
  const viewerRank = getRoleRank(viewer.role);
  const viewerRow = allUsers.find((u) => u.id === viewerId);
  const viewerAreaIds = parseUserAreaIds(
    viewerRow ? viewerRow.areaIds : viewer.areaIds,
    viewerRow ? viewerRow.areaId : viewer.areaId
  );

  // Recursive downline tree (excluding viewer itself)
  const treeVisited = new Set<number>([viewerId]);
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
    (viewer.role === 'Leader/SPV' || viewer.role === 'Area Sales Manager') &&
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
    // Leader/SPV (2), Area Sales Manager (3), Regional Sales Manager (4)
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
    return data as T;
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
    const filename = map.get('company_logo_filename') || '';
    const stamp = map.get('company_logo_updated_at') || '';
    if (filename) {
      const logoUrl = resolveStorageUrl(`branding/${filename}`);
      return { hasCustomLogo: true, logoUrl: `${logoUrl}?v=${stamp}` } as T;
    }
    return { hasCustomLogo: false, logoUrl: null } as T;
  }

  if (pathname === '/api/admin/branding/logo' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const { dataUrl } = bodyObj || {};
    const storagePath = await uploadDataUrlToStorage(dataUrl, 'branding');
    const filename = storagePath.replace('branding/', '');
    const stamp = String(Date.now());

    await supabase.from('app_settings').upsert([
      { key: 'company_logo_filename', value: filename },
      { key: 'company_logo_updated_at', value: stamp },
    ]);
    const logoUrl = resolveStorageUrl(storagePath);
    return { hasCustomLogo: true, logoUrl: `${logoUrl}?v=${stamp}` } as T;
  }

  if (pathname === '/api/admin/branding/logo' && method === 'DELETE') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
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

  // 4. ATTENDANCE & MY-TODAY
  if (pathname === '/api/attendance/my-today' && method === 'GET') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const todayKey = getJakartaDateKey();
    const targetWindow = getEarliestTargetWindow(todayKey);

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
    ] = await Promise.all([
      supabase.from('attendance_visits').select('*').eq('user_id', user.id).eq('date_key', todayKey).order('captured_at', { ascending: false }),
      supabase.from('sales_reports').select('*').eq('user_id', user.id).eq('date_key', todayKey).order('reported_at', { ascending: false }),
      supabase.from('daily_reports').select('*').eq('user_id', user.id).eq('date_key', todayKey).order('reported_at', { ascending: false }),
      supabase.from('sales_rep_reports').select('*').eq('user_id', user.id).eq('date_key', todayKey).order('reported_at', { ascending: false }),
      supabase.from('collection_reports').select('*').eq('user_id', user.id).eq('date_key', todayKey).order('visited_at', { ascending: false }),
      supabase.from('absence_reports').select('*').eq('user_id', user.id).or(`date_key.eq.${todayKey},and(start_date.lte.${todayKey},end_date.gte.${todayKey})`).order('submitted_at', { ascending: false }),
      supabase.from('products').select('id, sku, name, category, unit, gramasi_grams, packs_per_carton'),
      supabase.from('app_settings').select('key, value'),
      supabase.from('employee_targets').select('*').eq('user_id', user.id).order('id', { ascending: false }),
      supabase
        .from('sales_reports')
        .select('user_id, product_id, product_category, quantity, total_amount, date_key, transaction_type')
        .gte('date_key', targetWindow.startDate)
        .lte('date_key', targetWindow.endDate),
    ]);

    const rawDaily = dailyRes.data || [];
    const dailyIds = rawDaily.map((d: any) => Number(d.id)).filter(Boolean);
    const [dailyPhotosRes, attachmentsRes] = await Promise.all([
      dailyIds.length > 0
        ? supabase.from('daily_report_photos').select('*').in('report_id', dailyIds)
        : Promise.resolve({ data: [] as any[], error: null }),
      supabase.from('report_attachments').select('*').order('created_at', { ascending: false }),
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

    const visits = (visitsRes.data || []).map((v: any) => ({
      id: Number(v.id),
      userId: Number(v.user_id),
      recordType: v.record_type,
      dateKey: v.date_key,
      clientName: v.client_name || '',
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
    }));

    const sales = (salesRes.data || []).map((s: any) => {
      const prod = prodLookup.get(Number(s.product_id));
      return {
        id: Number(s.id),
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

    const dailyReports = rawDaily.map((dr: any) => {
      const parsedItems = safeJsonParse<any[]>(dr.sales_items_json, []);
      const parsedExpenses = safeJsonParse<any[]>(dr.expenses_json, []);
      return {
        id: Number(dr.id),
        userId: Number(dr.user_id),
        userName: user.fullName,
        userPhone: user.phone,
        userRole: user.role,
        employeeCategory: user.employeeCategory,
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
        reportedAt: dr.reported_at || '',
        isRevised: Boolean(dr.is_revised),
        isLocked: Boolean(dr.is_locked),
        updatedAt: dr.updated_at || null,
      };
    });

    const salesRepReports = (salesRepRes.data || []).map((sr: any) => {
      const parsedPoItems = safeJsonParse<any[]>(sr.po_items_json, []);
      const parsedPhotos = safeJsonParse<any[]>(sr.photos_json, []);
      const photos = (Array.isArray(parsedPhotos) ? parsedPhotos : [])
        .map((ph: any) => {
          const fn = typeof ph === 'string' ? ph : ph?.photoFilename || ph?.filename || ph?.photo_filename || '';
          const url = fn ? resolveStorageUrl(fn) : ph?.photoUrl || '';
          if (!url) return null;
          return {
            photoFilename: fn,
            photoUrl: url,
            capturedAt: (typeof ph === 'object' && ph?.capturedAt) || sr.reported_at || '',
          };
        })
        .filter(Boolean);
      return {
        id: Number(sr.id),
        userId: Number(sr.user_id),
        userName: user.fullName,
        userPhone: user.phone,
        userRole: user.role,
        employeeCategory: user.employeeCategory,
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

    const collectionReports = (colRes.data || []).map((c: any) => ({
      id: Number(c.id),
      userId: Number(c.user_id),
      userName: user.fullName,
      userPhone: user.phone,
      userRole: user.role,
      employeeCategory: user.employeeCategory,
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
    }));

    const absenceReports = (absRes.data || []).map((a: any) => ({
      id: Number(a.id),
      userId: Number(a.user_id),
      userName: user.fullName,
      userPhone: user.phone,
      userRole: user.role,
      employeeCategory: user.employeeCategory,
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
    }));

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

    return {
      dateKey: todayKey,
      visits,
      sales,
      dailyReports,
      salesRepReports,
      collectionReports,
      absenceReports,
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

    const baseRow = {
      user_id: user.id,
      record_type: recordType,
      date_key: dateKey,
      client_name: clientName || 'Kunjungan',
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
    const { data, error } = await supabase.from('customers').select('*, areas(name), sub_areas(name)').order('name', { ascending: true });
    if (error) throw new ApiError(error.message, 400);
    return {
      customers: (data || []).map((c: any) => ({
        id: c.id,
        code: c.code,
        name: c.name,
        phone: c.phone,
        address: c.address,
        areaId: c.area_id,
        areaName: c.areas?.name || null,
        subAreaId: c.sub_area_id,
        subAreaName: c.sub_areas?.name || null,
        isActive: c.is_active,
      })),
    } as T;
  }

  if (pathname === '/api/sales-rep/customers' && method === 'GET') {
    const { data, error } = await supabase.from('customers').select('*, areas(name), sub_areas(name)').eq('is_active', true).order('name', { ascending: true });
    if (error) throw new ApiError(error.message, 400);
    return { customers: data || [] } as T;
  }

  // 8. USERS (ADMIN)
  if (pathname === '/api/admin/users' && method === 'GET') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const { data, error } = await supabase.from('users').select('id, full_name, phone, email_alias, role, employee_category, leader_id, area_id, sub_area_id, area_ids_json, is_active, created_at, areas(name), sub_areas(name)').order('full_name', { ascending: true });
    if (error) throw new ApiError(error.message, 400);
    return {
      users: (data || []).map((u: any) => ({
        id: u.id,
        fullName: u.full_name,
        phone: u.phone,
        emailAlias: u.email_alias,
        role: u.role,
        employeeCategory: u.employee_category,
        leaderId: u.leader_id,
        areaId: u.area_id,
        areaName: u.areas?.name || null,
        areaIds: JSON.parse(u.area_ids_json || '[]'),
        subAreaId: u.sub_area_id,
        subAreaName: u.sub_areas?.name || null,
        isActive: u.is_active,
      })),
    } as T;
  }

  if (pathname === '/api/admin/users' && method === 'POST') {
    const { fullName, phone, password, role, employeeCategory, leaderId, areaId, subAreaId, areaIds } = bodyObj || {};
    const { data, error } = await supabase.rpc('app_create_user', {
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
    });
    if (error) throw new ApiError(error.message, 400);
    return data as T;
  }

  if (pathname.startsWith('/api/admin/users/') && method === 'PUT') {
    const targetUserId = Number(pathname.split('/').pop());
    const { fullName, phone, password, role, employeeCategory, leaderId, areaId, subAreaId, isActive, areaIds } = bodyObj || {};
    const { data, error } = await supabase.rpc('app_update_user', {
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
    });
    if (error) throw new ApiError(error.message, 400);
    return data as T;
  }

  // 9. ANNOUNCEMENTS
  if (pathname === '/api/announcements' && method === 'GET') {
    const { data, error } = await supabase.from('announcements').select('*, users(full_name)').eq('is_active', true).order('is_pinned', { ascending: false }).order('created_at', { ascending: false });
    if (error) throw new ApiError(error.message, 400);
    return {
      announcements: (data || []).map((a: any) => ({
        id: a.id,
        title: a.title,
        content: a.content,
        priority: a.priority,
        isPinned: a.is_pinned,
        isActive: a.is_active,
        authorName: a.users?.full_name || 'Super Admin',
        createdAt: a.created_at,
      })),
    } as T;
  }

  if (pathname === '/api/admin/announcements' && method === 'GET') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const { data, error } = await supabase.from('announcements').select('*, users(full_name)').order('is_pinned', { ascending: false }).order('created_at', { ascending: false });
    if (error) throw new ApiError(error.message, 400);
    return {
      announcements: (data || []).map((a: any) => ({
        id: a.id,
        title: a.title,
        content: a.content,
        priority: a.priority,
        isPinned: a.is_pinned,
        isActive: a.is_active,
        authorName: a.users?.full_name || 'Super Admin',
        createdAt: a.created_at,
      })),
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
      supabase.from('attendance_visits').select('*').gte('date_key', startDate).lte('date_key', endDate),
      supabase.from('daily_reports').select('*').gte('date_key', startDate).lte('date_key', endDate),
      supabase.from('sales_reports').select('*').gte('date_key', startDate).lte('date_key', endDate),
      supabase.from('sales_rep_reports').select('*').gte('date_key', startDate).lte('date_key', endDate),
      supabase.from('collection_reports').select('*').gte('date_key', startDate).lte('date_key', endDate),
      supabase.from('absence_reports').select('*').or(`and(date_key.gte.${startDate},date_key.lte.${endDate}),and(start_date.lte.${endDate},end_date.gte.${startDate})`),
    ]);

    const rawUsers = usersRes.data || [];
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
    if (viewerRank < 5) {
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
        lastLocation: latestAtt?.client_name || '-',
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
    const totalSellInQty = employeesData.reduce((sum, e) => sum + e.sellIn.qty, 0);
    const totalSellInGrams = employeesData.reduce((sum, e) => sum + (e.sellIn.weightKg * 1000), 0);

    const totalSellOutAmt = employeesData.reduce((sum, e) => sum + e.sellOut.amount, 0);
    const totalSellOutQty = employeesData.reduce((sum, e) => sum + e.sellOut.qty, 0);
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
      areaSummary: [],
      storeSummary: [],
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
    const sortBy = (searchParams.get('sortBy') || 'latest').trim();

    const [
      usersRes,
      areasRes,
      subAreasRes,
      productsRes,
      attendanceRes,
      todayAttendanceRes,
      dailyRes,
      salesRes,
      salesRepRes,
      collectionRes,
      absenceRes,
      attachmentsRes,
      settingsRes,
    ] = await Promise.all([
      supabase
        .from('users')
        .select('id, full_name, phone, email_alias, role, employee_category, leader_id, area_id, sub_area_id, area_ids_json, is_active, last_lat, last_lng, last_accuracy, last_gps_at, last_status_label, areas(name), sub_areas(name)')
        .order('full_name', { ascending: true }),
      supabase.from('areas').select('*').order('name', { ascending: true }),
      supabase.from('sub_areas').select('*, areas(code, name)').order('name', { ascending: true }),
      supabase.from('products').select('id, sku, name, category, unit, unit_price, packs_per_carton, gramasi_grams'),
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
    ]);

    const rawUsers = usersRes.data || [];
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
    const settingsMap = new Map((settingsRes.data || []).map((s: any) => [s.key, s.value]));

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

    // Precompute check-in & check-out times + photo URLs per (userId, dateKey)
    const checkInOutByUserDate = new Map<
      string,
      {
        checkInTime: string | null;
        checkOutTime: string | null;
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
        checkInPhotoUrl: null,
        checkOutPhotoUrl: null,
      };
      const resolvedUrl = v.photo_url || resolveStorageUrl(v.photo_filename);
      if (v.record_type === 'check_in' && !cur.checkInTime) {
        cur.checkInTime = v.captured_at;
        cur.checkInPhotoUrl = resolvedUrl || null;
      }
      if (v.record_type === 'check_out') {
        cur.checkOutTime = v.captured_at;
        cur.checkOutPhotoUrl = resolvedUrl || null;
      }
      checkInOutByUserDate.set(k, cur);
    }

    const filteredAttendance = scopedAttendance.filter((v: any) => {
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
        clientName: v.client_name || '',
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
      if (filterReportType && d.report_type !== filterReportType) return false;
      if (filterTransactionType && filterTransactionType !== 'all') {
        if ((d.transaction_type || 'sell_out') !== filterTransactionType) return false;
      }
      return true;
    });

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
        reportedAt: d.reported_at,
        isRevised: Boolean(d.is_revised),
        isLocked: Boolean(d.is_locked),
        updatedAt: d.updated_at || null,
      };
    });

    // Map sales rep reports
    const filteredSalesRep = rawSalesRep.filter((sr: any) => {
      if (!userMatchesFilters(Number(sr.user_id), sr.area_id, sr.sub_area_id)) return false;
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
          return {
            photoFilename: fn,
            photoUrl: resolveStorageUrl(fn),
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
    const filteredCollection = rawCollection.filter((cr: any) =>
      userMatchesFilters(Number(cr.user_id), cr.area_id, cr.sub_area_id)
    );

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
    const filteredAbsence = rawAbsence.filter((ab: any) =>
      userMatchesFilters(Number(ab.user_id), ab.area_id, ab.sub_area_id)
    );

    const absenceReports = filteredAbsence.map((ab: any) => {
      const uid = Number(ab.user_id);
      const u = userById.get(uid);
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
        areaName: s.area_name || u?.areaName || null,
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

    return {
      scopeDescription,
      sortBy,
      periodDays,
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
      salesRows,
      scopeAreas: viewerRank >= 5 ? mappedAreas : mappedAreas.filter((a) => viewerAreaIds.includes(a.id)),
      scopeSubAreas: viewerRank >= 5 ? mappedSubAreas : mappedSubAreas.filter((sa) => viewerAreaIds.includes(sa.areaId)),
      scopeUsers: scopedUsers,
      scopeLeaders,
      areaSummary: [],
      storeSummary: [],
    } as T;
  }

  if (pathname === '/api/admin/monitoring/purge' && (method === 'POST' || method === 'DELETE')) {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const { startDate, endDate, userId } = bodyObj || {};
    if (!startDate || !endDate) throw new ApiError('Rentang tanggal wajib ditentukan.', 400);

    let attQuery = supabase.from('attendance_visits').delete().gte('date_key', startDate).lte('date_key', endDate);
    let dailyQuery = supabase.from('daily_reports').delete().gte('date_key', startDate).lte('date_key', endDate);
    let srQuery = supabase.from('sales_rep_reports').delete().gte('date_key', startDate).lte('date_key', endDate);
    let colQuery = supabase.from('collection_reports').delete().gte('date_key', startDate).lte('date_key', endDate);
    let absQuery = supabase.from('absence_reports').delete().gte('date_key', startDate).lte('date_key', endDate);

    if (userId) {
      const uid = Number(userId);
      attQuery = attQuery.eq('user_id', uid);
      dailyQuery = dailyQuery.eq('user_id', uid);
      srQuery = srQuery.eq('user_id', uid);
      colQuery = colQuery.eq('user_id', uid);
      absQuery = absQuery.eq('user_id', uid);
    }

    const [aRes, dRes, srRes, cRes, abRes] = await Promise.all([
      attQuery.select('id, photo_filename'),
      dailyQuery.select('id'),
      srQuery.select('id'),
      colQuery.select('id, photo_filename'),
      absQuery.select('id, photo_filename'),
    ]);

    const photoPaths: string[] = [];
    for (const row of [...(aRes.data || []), ...(cRes.data || []), ...(abRes.data || [])]) {
      if (row.photo_filename && !String(row.photo_filename).startsWith('http')) {
        photoPaths.push(row.photo_filename);
      }
    }
    if (photoPaths.length > 0) {
      await supabase.storage.from('photos').remove(photoPaths).catch(() => {});
    }

    const deletedRecords =
      (aRes.data?.length || 0) +
      (dRes.data?.length || 0) +
      (srRes.data?.length || 0) +
      (cRes.data?.length || 0) +
      (abRes.data?.length || 0);

    return { deletedRecords, deletedPhotos: photoPaths.length } as T;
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

    const areaMap = new Map<number, any>((areasRes.data || []).map((a: any) => [Number(a.id), a]));
    const productMap = new Map<number, any>((productsRes.data || []).map((p: any) => [Number(p.id), p]));
    const { allUsers, manageableSubordinates, manageableUserIdSet, leaderAreaMissing } =
      resolveScopedUsersForTargets(viewer, usersRes.data || [], areaMap);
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

    return {
      settings: {
        allowPriceAdjustment: settingsMap.get('allow_price_adjustment') === 'true',
        globalTargetPeriod: normalizeTargetPeriod(settingsMap.get('global_target_period')),
        globalTargetAmount: Math.max(0, Number(settingsMap.get('global_target_amount') || 0) || 0),
        globalTargetQty: Math.max(0, Number(settingsMap.get('global_target_qty') || 0) || 0),
        globalTargetTons: Math.max(0, Number(settingsMap.get('global_target_tons') || 0) || 0),
        closingReminderDays: closingStatus.closingReminderDays,
      },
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

  // 12. CUSTOMERS (POST, PUT)
  if (pathname === '/api/customers' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const { code, name, phone, address, areaId, subAreaId } = bodyObj || {};
    const { data, error } = await supabase.from('customers').insert({
      code: String(code || '').trim().toUpperCase() || `CUST-${Date.now()}`,
      name: String(name || '').trim(),
      phone: phone || '',
      address: address || '',
      area_id: areaId ? Number(areaId) : null,
      sub_area_id: subAreaId ? Number(subAreaId) : null,
      is_active: true,
    }).select().single();
    if (error) throw new ApiError(error.message, 400);
    return { customer: data } as T;
  }

  if (pathname.startsWith('/api/customers/') && method === 'PUT') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const custId = Number(pathname.split('/').pop());
    const { code, name, phone, address, areaId, subAreaId, isActive } = bodyObj || {};
    const updatePayload: any = {};
    if (code !== undefined) updatePayload.code = String(code).trim().toUpperCase();
    if (name !== undefined) updatePayload.name = String(name).trim();
    if (phone !== undefined) updatePayload.phone = phone;
    if (address !== undefined) updatePayload.address = address;
    if (areaId !== undefined) updatePayload.area_id = areaId ? Number(areaId) : null;
    if (subAreaId !== undefined) updatePayload.sub_area_id = subAreaId ? Number(subAreaId) : null;
    if (isActive !== undefined) updatePayload.is_active = Boolean(isActive);

    const { data, error } = await supabase.from('customers').update(updatePayload).eq('id', custId).select().single();
    if (error) throw new ApiError(error.message, 400);
    return { customer: data } as T;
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

    for (const ph of photoQueue) {
      const { storagePath } = await uploadDataUrlWithPublicUrl(ph.dataUrl, 'daily-photos');
      await supabase.from('daily_report_photos').insert({
        report_id: reportData.id,
        photo_kind: ph.kind,
        photo_filename: storagePath,
        captured_at: ph.capturedAt || reportedIso,
      });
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

    return { report: reportData } as T;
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

    const rawItems = Array.isArray(items) ? items : [];
    const productIds = Array.from(
      new Set(rawItems.map((i: any) => Number(i.productId)).filter((id: number) => Number.isInteger(id) && id > 0))
    );
    const prodMap = new Map<number, any>();
    if (productIds.length > 0) {
      const { data: prodRows } = await supabase.from('products').select('*').in('id', productIds);
      for (const p of prodRows || []) prodMap.set(Number(p.id), p);
    }

    let resolvedCustomer: any = null;
    if (customerId) {
      const { data: cust } = await supabase
        .from('customers')
        .select('*, areas(name), sub_areas(name)')
        .eq('id', Number(customerId))
        .maybeSingle();
      resolvedCustomer = cust;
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

    const uploadedPhotos: Array<{ photoFilename: string; capturedAt: string }> = [];
    if (Array.isArray(photos)) {
      for (const ph of photos) {
        if (typeof ph === 'string' && ph.startsWith('data:')) {
          const { storagePath } = await uploadDataUrlWithPublicUrl(ph, 'sales-rep-photos');
          uploadedPhotos.push({ photoFilename: storagePath, capturedAt: reportedIso });
        } else if (ph?.dataUrl) {
          const { storagePath } = await uploadDataUrlWithPublicUrl(ph.dataUrl, 'sales-rep-photos');
          uploadedPhotos.push({ photoFilename: storagePath, capturedAt: ph.capturedAt || reportedIso });
        } else if (ph?.photoFilename || ph?.filename) {
          uploadedPhotos.push({
            photoFilename: ph.photoFilename || ph.filename,
            capturedAt: ph.capturedAt || reportedIso,
          });
        }
      }
    }

    const { data, error } = await supabase
      .from('sales_rep_reports')
      .insert({
        user_id: user.id,
        sub_type: subType || 'penawaran',
        transaction_type: transactionType || 'sell_in',
        date_key: dKey,
        lat: lat !== undefined && lat !== null ? Number(lat) : null,
        lng: lng !== undefined && lng !== null ? Number(lng) : null,
        accuracy: accuracy !== undefined && accuracy !== null ? Number(accuracy) : null,
        client_name: clientName || resolvedCustomer?.name || '',
        customer_id: customerId ? Number(customerId) : null,
        customer_code: customerCode || resolvedCustomer?.code || '',
        customer_phone: customerPhone || resolvedCustomer?.phone || '',
        customer_address: customerAddress || resolvedCustomer?.address || '',
        customer_area_name: resolvedCustomer?.areas?.name || user.areaName || '',
        customer_sub_area_name: resolvedCustomer?.sub_areas?.name || user.subAreaName || '',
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
        area_id: user.areaId,
        area_name: user.areaName || '',
        sub_area_id: user.subAreaId,
        sub_area_name: user.subAreaName || '',
        reported_at: reportedIso,
      })
      .select()
      .single();

    if (error) throw new ApiError(error.message, 400);

    if ((subType || 'penawaran') === 'po' && enrichedPoItems.length > 0) {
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
        area_id: user.areaId,
        area_name: user.areaName || '',
        sub_area_id: user.subAreaId,
        sub_area_name: user.subAreaName || '',
        reported_at: reportedIso,
      }));
      await supabase.from('sales_reports').insert(salesRows);
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('pbs:monitoring-updated', { detail: { source: 'sales-rep' } }));
    }

    return { report: data } as T;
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
      filename = uploaded.storagePath;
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
      filename = uploaded.storagePath;
    }

    const { data, error } = await supabase.from('absence_reports').insert({
      user_id: user.id,
      absence_type: absenceType || 'Izin',
      start_date: startDate || dKey,
      end_date: endDate || dKey,
      reason: reason || '',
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
      submitted_at: submittedIso,
    }).select().single();

    if (error) throw new ApiError(error.message, 400);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('pbs:monitoring-updated', { detail: { source: 'absence' } }));
    }

    return { report: data } as T;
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

    if (updateRes.error && /column .* does not exist/i.test(updateRes.error.message || '')) {
      updateRes = await supabase
        .from('daily_reports')
        .update(baseUpdate)
        .eq('id', reportId)
        .eq('user_id', user.id)
        .select()
        .single();
    }
    if (updateRes.error) throw new ApiError(updateRes.error.message, 400);

    // Sync photos: keep existing retained filenames, upload new dataUrls, remove deleted ones
    const hasPhotoUpdate =
      activityPhotos !== undefined || transactionProofPhoto !== undefined || photos !== undefined;
    if (hasPhotoUpdate) {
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
          const { storagePath } = await uploadDataUrlWithPublicUrl(ph.dataUrl, 'daily-photos');
          nextPhotos.push({
            kind,
            filename: storagePath,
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
      notes,
      fieldNotes,
      photos,
      lat,
      lng,
      accuracy,
    } = bodyObj || {};

    const nowIso = new Date().toISOString();
    const resolvedSubType = ['penawaran', 'po', 'noo'].includes(subType) ? subType : existing.sub_type;

    const rawItems = Array.isArray(items) ? items : [];
    const productIds = Array.from(
      new Set(rawItems.map((i: any) => Number(i.productId)).filter((id: number) => Number.isInteger(id) && id > 0))
    );
    const prodMap = new Map<number, any>();
    if (productIds.length > 0) {
      const { data: prodRows } = await supabase.from('products').select('*').in('id', productIds);
      for (const p of prodRows || []) prodMap.set(Number(p.id), p);
    }

    let resolvedCustomer: any = null;
    if (customerId) {
      const { data: cust } = await supabase
        .from('customers')
        .select('*, areas(name), sub_areas(name)')
        .eq('id', Number(customerId))
        .maybeSingle();
      resolvedCustomer = cust;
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

    const nextPhotos: Array<{ photoFilename: string; capturedAt: string }> = [];
    if (Array.isArray(photos)) {
      for (const ph of photos) {
        if (ph?.existingFilename) {
          nextPhotos.push({
            photoFilename: String(ph.existingFilename),
            capturedAt: ph.capturedAt || existing.reported_at || nowIso,
          });
        } else if (typeof ph === 'string' && ph.startsWith('data:')) {
          const { storagePath } = await uploadDataUrlWithPublicUrl(ph, 'sales-rep-photos');
          nextPhotos.push({ photoFilename: storagePath, capturedAt: nowIso });
        } else if (typeof ph?.dataUrl === 'string' && ph.dataUrl.startsWith('data:')) {
          const { storagePath } = await uploadDataUrlWithPublicUrl(ph.dataUrl, 'sales-rep-photos');
          nextPhotos.push({ photoFilename: storagePath, capturedAt: ph.capturedAt || nowIso });
        } else if (ph?.photoFilename || ph?.filename) {
          nextPhotos.push({
            photoFilename: ph.photoFilename || ph.filename,
            capturedAt: ph.capturedAt || existing.reported_at || nowIso,
          });
        }
      }
    }

    const baseUpdate: Record<string, any> = {
      sub_type: resolvedSubType,
      transaction_type: transactionType || existing.transaction_type || 'sell_in',
      lat: lat !== undefined && lat !== null ? Number(lat) : existing.lat,
      lng: lng !== undefined && lng !== null ? Number(lng) : existing.lng,
      accuracy: accuracy !== undefined && accuracy !== null ? Number(accuracy) : existing.accuracy,
      client_name: clientName !== undefined ? String(clientName) : existing.client_name,
      customer_id: customerId !== undefined ? (customerId ? Number(customerId) : null) : existing.customer_id,
      customer_code:
        customerCode !== undefined ? String(customerCode) : resolvedCustomer?.code ?? existing.customer_code,
      customer_phone:
        customerPhone !== undefined ? String(customerPhone) : resolvedCustomer?.phone ?? existing.customer_phone,
      customer_address:
        customerAddress !== undefined ? String(customerAddress) : resolvedCustomer?.address ?? existing.customer_address,
      customer_area_name: resolvedCustomer?.areas?.name ?? existing.customer_area_name,
      customer_sub_area_name: resolvedCustomer?.sub_areas?.name ?? existing.customer_sub_area_name,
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

    let updateRes = await supabase
      .from('sales_rep_reports')
      .update({ ...baseUpdate, is_revised: true, updated_at: nowIso })
      .eq('id', reportId)
      .eq('user_id', user.id)
      .select()
      .single();

    if (updateRes.error && /column .* does not exist/i.test(updateRes.error.message || '')) {
      updateRes = await supabase
        .from('sales_rep_reports')
        .update(baseUpdate)
        .eq('id', reportId)
        .eq('user_id', user.id)
        .select()
        .single();
    }
    if (updateRes.error) throw new ApiError(updateRes.error.message, 400);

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
          area_id: existing.area_id,
          area_name: existing.area_name || '',
          sub_area_id: existing.sub_area_id,
          sub_area_name: existing.sub_area_name || '',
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

    let nextFilename = existing.photo_filename || '';
    const rawPhoto = photoBase64 || photoDataUrl || '';
    if (rawPhoto && String(rawPhoto).startsWith('data:')) {
      const uploaded = await uploadDataUrlWithPublicUrl(rawPhoto, 'collection-photos');
      nextFilename = uploaded.storagePath;
    } else if (keepExistingPhoto === false) {
      nextFilename = '';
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

    if (updateRes.error && /column .* does not exist/i.test(updateRes.error.message || '')) {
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

    let nextFilename = existing.photo_filename || '';
    const rawPhoto = photoBase64 || photoDataUrl || '';
    if (rawPhoto && String(rawPhoto).startsWith('data:')) {
      const uploaded = await uploadDataUrlWithPublicUrl(rawPhoto, 'absence-photos');
      nextFilename = uploaded.storagePath;
    } else if (keepExistingPhoto === false) {
      nextFilename = '';
    }

    const nowIso = new Date().toISOString();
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

    let updateRes = await supabase
      .from('absence_reports')
      .update({ ...baseUpdate, is_revised: true, updated_at: nowIso })
      .eq('id', reportId)
      .eq('user_id', user.id)
      .select()
      .single();

    if (updateRes.error && /column .* does not exist/i.test(updateRes.error.message || '')) {
      updateRes = await supabase
        .from('absence_reports')
        .update(baseUpdate)
        .eq('id', reportId)
        .eq('user_id', user.id)
        .select()
        .single();
    }
    if (updateRes.error) throw new ApiError(updateRes.error.message, 400);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('pbs:monitoring-updated', { detail: { source: 'absence-revision', id: reportId } })
      );
    }

    return { report: updateRes.data } as T;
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
    const { targetType, targetId, photoBase64, note } = bodyObj || {};
    const filename = await uploadDataUrlToStorage(photoBase64, 'attachments');
    const { data, error } = await supabase.from('report_attachments').insert({
      target_type: targetType || 'attendance',
      target_id: Number(targetId),
      photo_filename: filename,
      note: note || '',
      uploaded_by: user.id,
      uploaded_by_name: user.fullName || 'Admin',
    }).select().single();
    if (error) throw new ApiError(error.message, 400);
    return { attachment: { ...data, photoUrl: resolveStorageUrl(data.photo_filename) } } as T;
  }

  if (pathname.startsWith('/api/admin/attachments/') && method === 'DELETE') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const attId = Number(pathname.split('/').pop());
    const { data: attRow } = await supabase.from('report_attachments').select('photo_filename').eq('id', attId).single();
    if (attRow?.photo_filename && !String(attRow.photo_filename).startsWith('http')) {
      await supabase.storage.from('photos').remove([attRow.photo_filename]).catch(() => {});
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

    const areaMap = new Map<number, any>((areasRes.data || []).map((a: any) => [Number(a.id), a]));
    const productMap = new Map<number, any>((productsRes.data || []).map((p: any) => [Number(p.id), p]));

    const { allUsers, manageableSubordinates, leaderAreaMissing } = resolveScopedUsersForTargets(
      viewer,
      usersRes.data || [],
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

    const areaMap = new Map<number, any>((areasRes.data || []).map((a: any) => [Number(a.id), a]));
    const productMap = new Map<number, any>((productsRes.data || []).map((p: any) => [Number(p.id), p]));
    const { allUsers, manageableUserIdSet, leaderAreaMissing } = resolveScopedUsersForTargets(
      viewer,
      usersRes.data || [],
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

    const [usersRes, areasRes] = await Promise.all([
      supabase.from('users').select('id, full_name, phone, role, employee_category, leader_id, area_id, area_ids_json, is_active, areas(name)'),
      supabase.from('areas').select('id, name, is_active'),
    ]);
    const areaMap = new Map<number, any>((areasRes.data || []).map((a: any) => [Number(a.id), a]));
    const { allUsers, manageableUserIdSet } = resolveScopedUsersForTargets(
      viewer,
      usersRes.data || [],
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

    if (upserts.length > 0) {
      const { error } = await supabase.from('app_settings').upsert(upserts);
      if (error) throw new ApiError(error.message, 400);
    }
    dispatchMonitoringUpdated('app_settings');
    return { ok: true } as T;
  }

  throw new ApiError(`Endpoint tidak ditemukan: ${method} ${pathname}`, 404);
}
