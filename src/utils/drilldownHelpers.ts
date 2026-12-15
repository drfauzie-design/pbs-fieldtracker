import { StoreDetailProductLine, TimeSortOrder } from '../types';
import { gramsToKg, gramsToTons } from '../services/supabaseHelpers';

export interface ParsedDateRangeWindow {
  startDate: string;
  endDate: string;
  allTime: boolean;
  sortOrder: TimeSortOrder;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Single parser for date-range & sort query parameters across drilldown, history, and recap routes.
 */
export function normalizeDateRangeParams(params: {
  startDate?: string | null;
  endDate?: string | null;
  allTime?: string | boolean | null;
  sortOrder?: string | null;
}): ParsedDateRangeWindow {
  const rawStart = String(params.startDate || '').trim();
  const rawEnd = String(params.endDate || '').trim();
  const startDate = ISO_DATE_RE.test(rawStart) ? rawStart : '';
  const endDate = ISO_DATE_RE.test(rawEnd) ? rawEnd : startDate;
  const allTimeFlag =
    params.allTime === true ||
    params.allTime === '1' ||
    params.allTime === 'true' ||
    (!startDate && !endDate);
  const sortOrder: TimeSortOrder = params.sortOrder === 'asc' ? 'asc' : 'desc';

  return {
    startDate: allTimeFlag ? '' : startDate,
    endDate: allTimeFlag ? '' : endDate || startDate,
    allTime: allTimeFlag,
    sortOrder,
  };
}

/**
 * Canonical store/customer name normalizer so store matching is consistent across
 * Store Recap, Store Detail Drilldown, Monitoring CSV, and NOO lookup.
 */
export function normalizeStoreName(raw: unknown): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function createStoreMatcher(
  targetCustomerId: number | null | undefined,
  targetStoreName: string
): (nameCandidate: unknown, custIdCandidate?: number | null) => boolean {
  const targetNorm = normalizeStoreName(targetStoreName);
  const resolvedCustId =
    targetCustomerId && Number.isInteger(Number(targetCustomerId)) && Number(targetCustomerId) > 0
      ? Number(targetCustomerId)
      : null;

  return (nameCandidate: unknown, custIdCandidate?: number | null): boolean => {
    if (resolvedCustId && custIdCandidate && Number(custIdCandidate) === resolvedCustId) {
      return true;
    }
    const n = normalizeStoreName(nameCandidate);
    if (!n || !targetNorm) return false;
    return n === targetNorm;
  };
}

/**
 * Canonical chronological comparator supporting `desc` (Terbaru ke Terlama) and `asc` (Terlama ke Terbaru).
 */
export function compareByTimestamp(
  aTimestamp: string | null | undefined,
  bTimestamp: string | null | undefined,
  sortOrder: TimeSortOrder,
  aDateKey?: string | null,
  bDateKey?: string | null
): number {
  const ta = Date.parse(aTimestamp || '') || Date.parse(aDateKey || '') || 0;
  const tb = Date.parse(bTimestamp || '') || Date.parse(bDateKey || '') || 0;
  if (ta !== tb) return sortOrder === 'asc' ? ta - tb : tb - ta;
  const ka = String(aDateKey || '');
  const kb = String(bDateKey || '');
  return sortOrder === 'asc' ? ka.localeCompare(kb) : kb.localeCompare(ka);
}

export function sortItemsByTime<T>(
  items: T[],
  sortOrder: TimeSortOrder,
  getTimestamp: (item: T) => string | null | undefined,
  getDateKey?: (item: T) => string | null | undefined
): T[] {
  const copy = [...items];
  copy.sort((a, b) =>
    compareByTimestamp(
      getTimestamp(a),
      getTimestamp(b),
      sortOrder,
      getDateKey ? getDateKey(a) : undefined,
      getDateKey ? getDateKey(b) : undefined
    )
  );
  return copy;
}

/**
 * Shared parser for JSON product line arrays in `daily_reports.sales_items_json`
 * and `sales_rep_reports.po_items_json`.
 */
export function parseTransactionProductItems(
  rawJson: unknown,
  fallbackTx: 'sell_in' | 'sell_out',
  prodMap: Map<number, any>,
  safeJsonParseFn: <T>(raw: unknown, fallback: T) => T
): StoreDetailProductLine[] {
  const parsed = safeJsonParseFn<any[]>(rawJson, []);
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
}

export interface SalesMetricsAccumulator {
  totalAmount: number;
  totalQty: number;
  totalWeightGrams: number;
  sellInAmount: number;
  sellInQty: number;
  sellInGrams: number;
  sellOutAmount: number;
  sellOutQty: number;
  sellOutGrams: number;
}

export function createSalesMetricsAccumulator(): SalesMetricsAccumulator {
  return {
    totalAmount: 0,
    totalQty: 0,
    totalWeightGrams: 0,
    sellInAmount: 0,
    sellInQty: 0,
    sellInGrams: 0,
    sellOutAmount: 0,
    sellOutQty: 0,
    sellOutGrams: 0,
  };
}

/**
 * Accumulates sales totals (combined + Sell In / Sell Out split) consistently
 * across Store Detail and Employee Recap endpoints.
 */
export function accumulateSalesMetrics(
  acc: SalesMetricsAccumulator,
  items: StoreDetailProductLine[],
  fallbackAmount: number,
  fallbackQty: number,
  fallbackTx: 'sell_in' | 'sell_out',
  fallbackGrams = 0
): { rowAmount: number; rowQty: number; rowGrams: number } {
  const rowAmount =
    items.length > 0 ? items.reduce((sum, it) => sum + it.subtotal, 0) || fallbackAmount : fallbackAmount;
  const rowQty =
    items.length > 0 ? items.reduce((sum, it) => sum + it.packQty, 0) || fallbackQty : fallbackQty;
  const rowGrams =
    items.length > 0 ? items.reduce((sum, it) => sum + it.weightGrams, 0) : fallbackGrams;

  acc.totalAmount += rowAmount;
  acc.totalQty += rowQty;
  acc.totalWeightGrams += rowGrams;

  if (items.length > 0) {
    for (const it of items) {
      if (it.transactionType === 'sell_out') {
        acc.sellOutAmount += it.subtotal;
        acc.sellOutQty += it.packQty;
        acc.sellOutGrams += it.weightGrams;
      } else {
        acc.sellInAmount += it.subtotal;
        acc.sellInQty += it.packQty;
        acc.sellInGrams += it.weightGrams;
      }
    }
  } else if (rowAmount > 0 || rowQty > 0) {
    if (fallbackTx === 'sell_out') {
      acc.sellOutAmount += rowAmount;
      acc.sellOutQty += rowQty;
      acc.sellOutGrams += rowGrams;
    } else {
      acc.sellInAmount += rowAmount;
      acc.sellInQty += rowQty;
      acc.sellInGrams += rowGrams;
    }
  }

  return { rowAmount, rowQty, rowGrams };
}

export function finalizeSalesMetrics(acc: SalesMetricsAccumulator) {
  return {
    totalAmount: acc.totalAmount,
    totalQty: acc.totalQty,
    totalWeightKg: gramsToKg(acc.totalWeightGrams),
    totalWeightTons: gramsToTons(acc.totalWeightGrams),
    sellInAmount: acc.sellInAmount,
    sellInQty: acc.sellInQty,
    sellInWeightKg: gramsToKg(acc.sellInGrams),
    sellOutAmount: acc.sellOutAmount,
    sellOutQty: acc.sellOutQty,
    sellOutWeightKg: gramsToKg(acc.sellOutGrams),
  };
}

/**
 * Computes absence day count clamped to an active date filter window.
 */
export function computeClampedAbsenceDays(
  startDateRaw: string | null | undefined,
  endDateRaw: string | null | undefined,
  filterStart: string,
  filterEnd: string,
  allTime: boolean
): number {
  const sDate = startDateRaw || '';
  const eDate = endDateRaw || sDate;
  if (!sDate || !eDate) return 1;
  const clampedStart = !allTime && filterStart && sDate < filterStart ? filterStart : sDate;
  const clampedEnd = !allTime && filterEnd && eDate > filterEnd ? filterEnd : eDate;
  const ms = Date.parse(clampedEnd) - Date.parse(clampedStart);
  return Number.isFinite(ms) && ms >= 0 ? Math.floor(ms / 86400000) + 1 : 1;
}
