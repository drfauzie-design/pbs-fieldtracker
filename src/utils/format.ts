export function formatRupiah(amount: number): string {
  const num = Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(num);
}

export function formatTimeWIB(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return (
    new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(d) + ' WIB'
  );
}

export function formatDateID(isoOrKey: string | null | undefined): string {
  if (!isoOrKey) return '-';
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoOrKey)) {
    const [y, m, d] = isoOrKey.split('-');
    return `${d}/${m}/${y}`;
  }
  const d = new Date(isoOrKey);
  if (Number.isNaN(d.getTime())) return '-';
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(d);
}

export function formatDateTimeWIB(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return (
    new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d) + ' WIB'
  );
}

export function getTodayDateKeyJakarta(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
}

export function normalizePhoneClient(raw: string): string {
  let digits = String(raw || '').replace(/\D+/g, '');
  if (digits.startsWith('62') && digits.length >= 10) {
    digits = '0' + digits.slice(2);
  }
  return digits;
}

export function phoneToDummyEmailClient(raw: string): string {
  const norm = normalizePhoneClient(raw);
  return norm ? `${norm}@app.local` : '';
}

export function sanitizeFilenamePart(text: string): string {
  return String(text || 'User')
    .trim()
    .replace(/\s+/g, '')
    .replace(/[^a-zA-Z0-9_-]/g, '');
}

export function formatTimeForZipFilename(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '00-00-00';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
    .format(d)
    .replace(/:/g, '-');
  return parts;
}

export function formatLineItemQtyText(item: {
  quantity: number;
  productUnit: string;
  orderUnit?: string;
  packsPerCarton?: number | null;
  equivalentPacks?: number;
}): string {
  const rawOrderUnit = (item.orderUnit || '').toLowerCase();
  if (rawOrderUnit === 'ctn' || rawOrderUnit === 'dus') {
    return `${item.quantity} ctn`;
  }
  if (rawOrderUnit === 'pack') {
    return `${item.quantity} pack`;
  }
  const unit = item.productUnit === 'dus' ? 'ctn' : item.productUnit;
  return `${item.quantity} ${unit}`;
}

export function formatOrderItemsQtySummary(
  items: Array<{ quantity: number; productUnit: string; orderUnit?: string }>,
  fallbackQty = 0
): string {
  if (!items || items.length === 0) {
    return `${fallbackQty} pack`;
  }
  const totals = new Map<string, number>();
  for (const it of items) {
    const rawUnit = (it.orderUnit || it.productUnit || 'pack').trim().toLowerCase();
    const unit = rawUnit === 'dus' ? 'ctn' : rawUnit || 'pack';
    totals.set(unit, (totals.get(unit) || 0) + (Number(it.quantity) || 0));
  }
  return Array.from(totals.entries())
    .map(([unit, qty]) => `${qty} ${unit}`)
    .join(', ');
}

export function parseGramasiGrams(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? Math.round(raw * 1000) / 1000 : null;
  }
  const s = String(raw).trim();
  if (!s) return null;
  if (/^\d+(?:[.,]\d+)?$/.test(s)) {
    const n = Number(s.replace(',', '.'));
    return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) / 1000 : null;
  }
  const mKg = /(\d+(?:[.,]\d+)?)\s*(?:kg|kilogram)\b/i.exec(s);
  if (mKg) {
    const n = Number(mKg[1].replace(',', '.'));
    return Number.isFinite(n) && n > 0 ? Math.round(n * 1000 * 1000) / 1000 : null;
  }
  const mGr = /(\d+(?:[.,]\d+)?)\s*(?:gr|gram|grm|g)\b/i.exec(s);
  if (mGr) {
    const n = Number(mGr[1].replace(',', '.'));
    return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) / 1000 : null;
  }
  return null;
}

export function resolveProductGramasiGrams(
  product:
    | {
        gramasiGrams?: number | null;
        category?: string | null;
        name?: string | null;
        productName?: string | null;
      }
    | null
    | undefined
): number | null {
  if (!product) return null;
  if (
    product.gramasiGrams !== null &&
    product.gramasiGrams !== undefined &&
    Number.isFinite(Number(product.gramasiGrams)) &&
    Number(product.gramasiGrams) > 0
  ) {
    return Number(product.gramasiGrams);
  }
  const fromCat = parseGramasiGrams(product.category);
  if (fromCat) return fromCat;
  const fromName = parseGramasiGrams(product.name ?? product.productName);
  if (fromName) return fromName;
  return null;
}

export function gramsToKg(grams: number): number {
  if (!Number.isFinite(grams) || grams <= 0) return 0;
  return Math.round((grams / 1000) * 1000) / 1000;
}

export function gramsToTons(grams: number): number {
  if (!Number.isFinite(grams) || grams <= 0) return 0;
  return Math.round((grams / 1_000_000) * 10000) / 10000;
}

export function formatWeightKg(kg: number): string {
  const num = Number.isFinite(kg) && kg > 0 ? kg : 0;
  return (
    new Intl.NumberFormat('id-ID', {
      minimumFractionDigits: 0,
      maximumFractionDigits: num > 0 && num < 1 ? 3 : 2,
    }).format(num) + ' kg'
  );
}

export function formatWeightTons(tons: number): string {
  const num = Number.isFinite(tons) && tons > 0 ? tons : 0;
  const maxDec = num > 0 && num < 0.01 ? 4 : 3;
  return (
    new Intl.NumberFormat('id-ID', {
      minimumFractionDigits: 0,
      maximumFractionDigits: maxDec,
    }).format(num) + ' ton'
  );
}

export function formatTonnagePairFromKg(kg: number, tons?: number): string {
  const safeKg = Number.isFinite(kg) && kg > 0 ? kg : 0;
  const safeTons =
    tons !== undefined && Number.isFinite(tons)
      ? Math.max(0, tons)
      : gramsToTons(safeKg * 1000);
  return `${formatWeightTons(safeTons)} (${formatWeightKg(safeKg)})`;
}

export function formatTonnagePairFromGrams(grams: number): string {
  return `${formatWeightTons(gramsToTons(grams))} (${formatWeightKg(gramsToKg(grams))})`;
}

export function calculatePoLineItemWeightGrams(
  item: {
    productId?: number;
    productSku?: string;
    productName?: string;
    quantity: number;
    orderUnit?: string;
    packsPerCarton?: number | null;
    equivalentPacks?: number;
    gramasiGrams?: number | null;
  },
  productMap?: Map<number, { gramasiGrams?: number | null; packsPerCarton?: number | null; category?: string; name?: string }>
): number {
  const linked = item.productId && productMap ? productMap.get(item.productId) : undefined;
  const gramasi =
    (item.gramasiGrams && item.gramasiGrams > 0 ? item.gramasiGrams : null) ??
    resolveProductGramasiGrams(linked) ??
    parseGramasiGrams(item.productName);
  if (!gramasi || gramasi <= 0) return 0;

  let packs = 0;
  if (typeof item.equivalentPacks === 'number' && item.equivalentPacks > 0) {
    packs = item.equivalentPacks;
  } else {
    const rawUnit = (item.orderUnit || '').toLowerCase();
    const qty = Math.max(0, Number(item.quantity || 0));
    const perCtn = Number(item.packsPerCarton ?? linked?.packsPerCarton ?? 0);
    if ((rawUnit === 'ctn' || rawUnit === 'dus') && perCtn > 0) {
      packs = qty * perCtn;
    } else {
      packs = qty;
    }
  }
  return packs * gramasi;
}

export function formatTargetScopeLabel(target: {
  targetProducts?: Array<{ id: number; name: string; sku: string; unit: string }>;
  productName?: string | null;
  category?: string | null;
}): string {
  const prods = target.targetProducts || [];
  if (prods.length === 1) {
    return prods[0].name;
  }
  if (prods.length > 1) {
    return `${prods.length} Produk`;
  }
  if (target.productName) {
    return target.productName;
  }
  if (target.category) {
    return `Kategori ${target.category}`;
  }
  return 'Semua Produk';
}

export function getQuickPeriodRange(
  mode: 'today' | 'weekly' | 'monthly' | 'yearly',
  refDateKey?: string
): { startDate: string; endDate: string; label: string } {
  const ref =
    refDateKey && /^\d{4}-\d{2}-\d{2}$/.test(refDateKey)
      ? refDateKey
      : getTodayDateKeyJakarta();
  const [yStr, mStr, dStr] = ref.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);

  if (mode === 'today') {
    return { startDate: ref, endDate: ref, label: 'Hari Ini' };
  }

  if (mode === 'weekly') {
    const dt = new Date(Date.UTC(year, month - 1, day));
    const dow = dt.getUTCDay();
    const diffToMon = dow === 0 ? -6 : 1 - dow;
    const mon = new Date(dt);
    mon.setUTCDate(dt.getUTCDate() + diffToMon);
    const sun = new Date(mon);
    sun.setUTCDate(mon.getUTCDate() + 6);
    const startDate = mon.toISOString().slice(0, 10);
    const endDate = sun.toISOString().slice(0, 10);
    return {
      startDate,
      endDate,
      label: `Mingguan (${formatDateID(startDate)} s/d ${formatDateID(endDate)})`,
    };
  }

  if (mode === 'monthly') {
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const startDate = `${yStr}-${mStr}-01`;
    const endDate = `${yStr}-${mStr}-${String(lastDay).padStart(2, '0')}`;
    const monthLabel = new Intl.DateTimeFormat('id-ID', {
      timeZone: 'UTC',
      month: 'long',
      year: 'numeric',
    }).format(new Date(Date.UTC(year, month - 1, 1)));
    return {
      startDate,
      endDate,
      label: `Bulanan (${monthLabel})`,
    };
  }

  // yearly
  return {
    startDate: `${yStr}-01-01`,
    endDate: `${yStr}-12-31`,
    label: `Tahunan (Tahun ${yStr})`,
  };
}

export function detectQuickPeriodMode(
  startDate: string,
  endDate: string,
  refDateKey?: string
): 'today' | 'weekly' | 'monthly' | 'yearly' | 'custom' {
  const ref =
    refDateKey && /^\d{4}-\d{2}-\d{2}$/.test(refDateKey)
      ? refDateKey
      : getTodayDateKeyJakarta();
  for (const mode of ['today', 'weekly', 'monthly', 'yearly'] as const) {
    const r = getQuickPeriodRange(mode, ref);
    if (r.startDate === startDate && r.endDate === endDate) return mode;
  }
  return 'custom';
}

export function getRollingDateRange(
  preset: 'today' | '7d' | '30d' | 'all',
  refDateKey?: string
): { startDate: string; endDate: string; allTime: boolean } {
  if (preset === 'all') {
    return { startDate: '', endDate: '', allTime: true };
  }
  const ref =
    refDateKey && /^\d{4}-\d{2}-\d{2}$/.test(refDateKey)
      ? refDateKey
      : getTodayDateKeyJakarta();
  if (preset === 'today') {
    return { startDate: ref, endDate: ref, allTime: false };
  }
  const [yStr, mStr, dStr] = ref.split('-');
  const dt = new Date(Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr)));
  const offsetDays = preset === '7d' ? 6 : 29;
  dt.setUTCDate(dt.getUTCDate() - offsetDays);
  const startDate = dt.toISOString().slice(0, 10);
  return { startDate, endDate: ref, allTime: false };
}

export function detectRollingDatePreset(
  startDate: string,
  endDate: string,
  allTime?: boolean,
  refDateKey?: string
): 'today' | '7d' | '30d' | 'all' | 'custom' {
  if (allTime || (!startDate && !endDate)) return 'all';
  for (const preset of ['today', '7d', '30d'] as const) {
    const r = getRollingDateRange(preset, refDateKey);
    if (r.startDate === startDate && r.endDate === (endDate || startDate)) {
      return preset;
    }
  }
  return 'custom';
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function normalizeCustomerNameKey(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function normalizeCustomerPhoneComparable(value: unknown): string {
  let digits = String(value ?? '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('62') && digits.length >= 10) {
    digits = `0${digits.slice(2)}`;
  } else if (digits.startsWith('8') && digits.length >= 8) {
    digits = `0${digits}`;
  }
  return digits;
}

export function buildCustomerNameAreaSubKey(
  name: unknown,
  areaId: number | string | null | undefined,
  subAreaId: number | string | null | undefined
): string {
  const n = normalizeCustomerNameKey(name);
  if (!n) return '';
  const a = Number(areaId) || 0;
  const sa = Number(subAreaId) || 0;
  return `${n}|${a}|${sa}`;
}

export function buildCustomerNameAreaKey(
  name: unknown,
  areaId: number | string | null | undefined
): string {
  const n = normalizeCustomerNameKey(name);
  if (!n) return '';
  const a = Number(areaId) || 0;
  return `${n}|${a}`;
}

export interface AttendanceVisitCountItem {
  recordType?: string | null;
  record_type?: string | null;
  userId?: number | string | null;
  user_id?: number | string | null;
  dateKey?: string | null;
  date_key?: string | null;
}

/**
 * Menghitung jumlah kunjungan logis untuk 1 orang pada 1 hari/sesi:
 * pasangan Check-In dan Check-Out dihitung sebagai 1 kunjungan (bukan 2),
 * sedangkan catatan visit lapangan terpisah tetap dihitung masing-masing 1.
 */
export function countLogicalAttendanceVisits(items: AttendanceVisitCountItem[]): number {
  if (!Array.isArray(items) || items.length === 0) return 0;
  let checkInCount = 0;
  let checkOutCount = 0;
  let otherCount = 0;
  for (const it of items) {
    const rt = String(it?.recordType ?? it?.record_type ?? '').trim().toLowerCase();
    if (rt === 'check_in') {
      checkInCount += 1;
    } else if (rt === 'check_out') {
      checkOutCount += 1;
    } else {
      otherCount += 1;
    }
  }
  return Math.max(checkInCount, checkOutCount) + otherCount;
}

/**
 * Menghitung total kunjungan logis lintas banyak hari/karyawan dengan
 * mengelompokkan berdasarkan kombinasi (userId + dateKey) terlebih dahulu.
 */
export function countGroupedLogicalAttendanceVisits(items: AttendanceVisitCountItem[]): number {
  if (!Array.isArray(items) || items.length === 0) return 0;
  const groups = new Map<string, AttendanceVisitCountItem[]>();
  for (const it of items) {
    const uid = String(it?.userId ?? it?.user_id ?? '0');
    const dk = String(it?.dateKey ?? it?.date_key ?? '').trim();
    const key = `${uid}::${dk}`;
    const list = groups.get(key) || [];
    list.push(it);
    groups.set(key, list);
  }
  let total = 0;
  groups.forEach((list) => {
    total += countLogicalAttendanceVisits(list);
  });
  return total;
}

