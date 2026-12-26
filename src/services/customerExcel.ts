import * as XLSX from 'xlsx';
import { Area, Customer, SubArea } from '../types';
import {
  buildCustomerNameAreaSubKey,
  normalizeCustomerPhoneComparable,
} from '../utils/format';
import { sanitizeSpreadsheetCell } from './supabaseHelpers';

export const CUSTOMER_TEMPLATE_HEADERS = [
  'kode_customer',
  'nama_customer',
  'no_hp',
  'alamat',
  'area',
  'sub_area',
  'tipe_outlet',
  'termin_hari',
  'limit_kredit',
  'status',
] as const;

export const CUSTOMER_OUTLET_TYPES = [
  'Grosir',
  'Semi Grosir',
  'Toko Sembako',
  'Minimarket',
  'Supermarket',
  'Horeka',
  'Distributor',
  'Lainnya',
] as const;

export type CustomerImportRowStatus = 'valid' | 'warning' | 'error';
export type CustomerDuplicateAction = 'skip' | 'update';

export interface CustomerImportRawRow {
  rowKey: string;
  rowNumber: number;
  code: string;
  name: string;
  phone: string;
  address: string;
  areaText: string;
  subAreaText: string;
  areaId: number | null;
  subAreaId: number | null;
  outletType: string;
  terminDaysText: string;
  creditLimitText: string;
  statusText: string;
}

export interface CustomerImportValidatedRow extends CustomerImportRawRow {
  status: CustomerImportRowStatus;
  errors: string[];
  warnings: string[];
  resolvedAreaId: number | null;
  resolvedAreaName: string;
  resolvedSubAreaId: number | null;
  resolvedSubAreaName: string;
  resolvedTerminDays: number | null;
  resolvedCreditLimit: number | null;
  resolvedIsActive: boolean;
  matchedExistingCustomer: Customer | null;
  matchReason: 'code' | 'name_area_sub' | 'phone' | 'name' | null;
  duplicateAction: CustomerDuplicateAction;
}

export interface CustomerImportValidationContext {
  existingCustomers: Customer[];
  allowedAreas: Area[];
  allowedSubAreas: SubArea[];
  allAreas: Area[];
  allSubAreas: SubArea[];
  isSuperAdmin: boolean;
}

function normalizeText(value: unknown): string {
  return String(value ?? '').trim();
}

function normalizeKey(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function normalizeHeaderKey(header: unknown): string {
  return String(header ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function normalizeCustomerPhone(raw: string): {
  normalized: string;
  valid: boolean;
  reason?: string;
} {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    return { normalized: '', valid: true };
  }
  // Allow digits, spaces, dashes, dots, parentheses, leading +
  if (/[^0-9+\-\s().]/.test(trimmed)) {
    return {
      normalized: trimmed,
      valid: false,
      reason: 'Nomor HP hanya boleh berisi angka, spasi, tanda hubung, atau awalan +62.',
    };
  }
  const hasPlusPrefix = trimmed.startsWith('+');
  const digitsOnly = trimmed.replace(/\D/g, '');
  if (digitsOnly.length < 8 || digitsOnly.length > 15) {
    return {
      normalized: trimmed,
      valid: false,
      reason: 'Nomor HP harus terdiri dari 8 sampai 15 digit angka.',
    };
  }
  if (!digitsOnly.startsWith('0') && !digitsOnly.startsWith('62') && !digitsOnly.startsWith('8')) {
    return {
      normalized: trimmed,
      valid: false,
      reason: 'Gunakan format nomor HP/telepon Indonesia (08..., +628..., atau 021...).',
    };
  }
  if (digitsOnly.startsWith('8')) {
    return { normalized: `0${digitsOnly}`, valid: true };
  }
  if (hasPlusPrefix && digitsOnly.startsWith('62')) {
    return { normalized: `+${digitsOnly}`, valid: true };
  }
  return { normalized: digitsOnly, valid: true };
}

function parseOptionalNonNegInt(raw: string): { value: number | null; valid: boolean; reason?: string } {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return { value: null, valid: true };
  const cleaned = trimmed.replace(/hari/gi, '').replace(/[.,\s]/g, '');
  if (!/^\d+$/.test(cleaned)) {
    return { value: null, valid: false, reason: 'Termin hari harus berupa angka bulat >= 0.' };
  }
  const num = Number(cleaned);
  if (!Number.isInteger(num) || num < 0 || num > 3650) {
    return { value: null, valid: false, reason: 'Termin hari harus antara 0 sampai 3650 hari.' };
  }
  return { value: num, valid: true };
}

function parseOptionalCreditLimit(raw: string): { value: number | null; valid: boolean; reason?: string } {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return { value: null, valid: true };
  let cleaned = trimmed.replace(/rp/gi, '').replace(/\s+/g, '');
  // Handle common Indonesian/English thousands separators: 25.000.000 or 25,000,000 or 25000000
  if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) {
    cleaned = cleaned.replace(/\./g, '');
  } else if (/^\d{1,3}(,\d{3})+$/.test(cleaned)) {
    cleaned = cleaned.replace(/,/g, '');
  } else {
    cleaned = cleaned.replace(/[.,]/g, '');
  }
  if (!/^\d+$/.test(cleaned)) {
    return {
      value: null,
      valid: false,
      reason: 'Limit kredit harus berupa angka Rupiah >= 0 (contoh: 25000000).',
    };
  }
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) {
    return { value: null, valid: false, reason: 'Limit kredit tidak valid.' };
  }
  return { value: Math.round(num), valid: true };
}

function parseStatusFlag(raw: string): { isActive: boolean; valid: boolean; reason?: string } {
  const k = normalizeKey(raw);
  if (!k || ['aktif', 'active', 'ya', 'yes', 'y', '1', 'true'].includes(k)) {
    return { isActive: true, valid: true };
  }
  if (['nonaktif', 'non-aktif', 'non aktif', 'inactive', 'tidak', 'no', 'n', '0', 'false'].includes(k)) {
    return { isActive: false, valid: true };
  }
  return {
    isActive: true,
    valid: false,
    reason: 'Status tidak dikenali. Isi "Aktif" atau "Nonaktif".',
  };
}

function triggerBlobDownload(blob: Blob, filename: string): string {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1500);
  return filename;
}

export function downloadCustomerImportTemplate(params: {
  areas: Area[];
  subAreas: SubArea[];
}): string {
  const activeAreas = (params.areas || []).filter((a) => a.isActive !== false);
  const activeSubAreas = (params.subAreas || []).filter((sa) => sa.isActive !== false);
  const sampleArea1 = activeAreas[0]?.name || 'Jakarta Timur';
  const sampleSubArea1 =
    activeSubAreas.find((sa) => sa.areaId === activeAreas[0]?.id)?.name || '';
  const sampleArea2 = activeAreas[1]?.name || sampleArea1;
  const sampleSubArea2 =
    activeSubAreas.find((sa) => sa.areaId === (activeAreas[1]?.id ?? activeAreas[0]?.id))?.name || '';

  const templateRows: Array<Array<string | number>> = [
    [...CUSTOMER_TEMPLATE_HEADERS],
    [
      'CUST-101',
      'Toko Sembako Berkah Jaya',
      '081234567890',
      'Jl. Raya Utama No. 45 RT 02/03',
      sanitizeSpreadsheetCell(sampleArea1),
      sanitizeSpreadsheetCell(sampleSubArea1),
      'Grosir',
      14,
      25000000,
      'Aktif',
    ],
    [
      '',
      'Minimarket Harapan Baru',
      '085612345678',
      'Jl. Pasar Induk Blok B No. 12',
      sanitizeSpreadsheetCell(sampleArea2),
      sanitizeSpreadsheetCell(sampleSubArea2),
      'Minimarket',
      7,
      15000000,
      'Aktif',
    ],
  ];

  const guideRows: Array<Array<string | number>> = [
    ['PETUNJUK PENGISIAN TEMPLATE IMPORT MASTER CUSTOMER'],
    ['Penting: Jangan mengubah nama header kolom pada baris 1 sheet "Template_Customer". Baris contoh dapat dihapus atau diganti dengan data customer Anda.'],
    [],
    ['Nama Kolom', 'Sifat', 'Format & Aturan Validasi', 'Contoh'],
    ['kode_customer', 'Opsional', 'Kode unik customer (huruf kapital). Jika dikosongkan, sistem membuat kode otomatis (CUST-...). Jika kode sudah ada di sistem, baris akan ditandai sebagai Duplikat (bisa dipilih Lewati atau Update).', 'CUST-101'],
    ['nama_customer', 'WAJIB', 'Nama toko / customer / outlet. Tidak boleh kosong.', 'Toko Sembako Berkah Jaya'],
    ['no_hp', 'Opsional', 'Nomor HP / telepon Indonesia valid (8–15 digit, awalan 08 / +628 / 021). Gunakan format teks Excel agar angka 0 di depan tidak hilang.', '081234567890'],
    ['alamat', 'Opsional', 'Alamat lengkap lokasi toko / customer.', 'Jl. Raya Utama No. 45'],
    ['area', 'Wajib utk Akun Area', 'Nama atau Kode Area sesuai daftar referensi Area di bawah dan sesuai hak akses user. Super Admin boleh mengosongkan jika lintas area.', sampleArea1],
    ['sub_area', 'Opsional', 'Nama atau Kode Sub Area yang berada di bawah Area tersebut.', sampleSubArea1 || 'Cakung'],
    ['tipe_outlet', 'Opsional', 'Jenis/segmen toko, misal: Grosir, Semi Grosir, Toko Sembako, Minimarket, Supermarket, Horeka, Distributor.', 'Grosir'],
    ['termin_hari', 'Opsional', 'Lama jatuh tempo kredit dalam hari (angka bulat >= 0, misal 0, 7, 14, 30).', 14],
    ['limit_kredit', 'Opsional', 'Batas plafon kredit dalam Rupiah (angka >= 0 tanpa huruf/simbol, misal 25000000).', 25000000],
    ['status', 'Opsional', 'Status aktif customer: isi "Aktif" (default) atau "Nonaktif".', 'Aktif'],
    [],
    ['DAFTAR REFERENSI AREA & SUB AREA SESUAI AKSES ANDA'],
    ['Kode Area', 'Nama Area', 'Kode Sub Area', 'Nama Sub Area'],
  ];

  if (activeAreas.length === 0) {
    guideRows.push(['-', 'Belum ada Master Area terdaftar', '-', '-']);
  } else {
    for (const area of activeAreas) {
      const children = activeSubAreas.filter((sa) => sa.areaId === area.id);
      if (children.length === 0) {
        guideRows.push([
          sanitizeSpreadsheetCell(area.code),
          sanitizeSpreadsheetCell(area.name),
          '-',
          '(Tanpa Sub Area)',
        ]);
      } else {
        for (const sa of children) {
          guideRows.push([
            sanitizeSpreadsheetCell(area.code),
            sanitizeSpreadsheetCell(area.name),
            sanitizeSpreadsheetCell(sa.code),
            sanitizeSpreadsheetCell(sa.name),
          ]);
        }
      }
    }
  }

  const wb = XLSX.utils.book_new();
  const wsTemplate = XLSX.utils.aoa_to_sheet(templateRows);
  wsTemplate['!cols'] = [
    { wch: 16 },
    { wch: 30 },
    { wch: 16 },
    { wch: 34 },
    { wch: 20 },
    { wch: 20 },
    { wch: 18 },
    { wch: 13 },
    { wch: 16 },
    { wch: 12 },
  ];
  // Force phone column cells to string type so leading zero is preserved
  ['C2', 'C3'].forEach((addr) => {
    if (wsTemplate[addr]) wsTemplate[addr].t = 's';
  });

  const wsGuide = XLSX.utils.aoa_to_sheet(guideRows);
  wsGuide['!cols'] = [{ wch: 18 }, { wch: 24 }, { wch: 68 }, { wch: 28 }];

  XLSX.utils.book_append_sheet(wb, wsTemplate, 'Template_Customer');
  XLSX.utils.book_append_sheet(wb, wsGuide, 'Petunjuk_Pengisian');

  const excelBuffer = XLSX.write(wb, {
    bookType: 'xlsx',
    type: 'array',
    compression: true,
  });
  const blob = new Blob([excelBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  return triggerBlobDownload(blob, 'Template_Import_Customer_PBS.xlsx');
}

export function downloadCustomerImportTemplateCsv(params: {
  areas: Area[];
  subAreas: SubArea[];
}): string {
  const activeAreas = (params.areas || []).filter((a) => a.isActive !== false);
  const activeSubAreas = (params.subAreas || []).filter((sa) => sa.isActive !== false);
  const sampleArea1 = activeAreas[0]?.name || 'Jakarta Timur';
  const sampleSubArea1 =
    activeSubAreas.find((sa) => sa.areaId === activeAreas[0]?.id)?.name || '';

  const rows = [
    [...CUSTOMER_TEMPLATE_HEADERS],
    [
      'CUST-101',
      'Toko Sembako Berkah Jaya',
      '081234567890',
      'Jl. Raya Utama No. 45',
      sampleArea1,
      sampleSubArea1,
      'Grosir',
      '14',
      '25000000',
      'Aktif',
    ],
    [
      '',
      'Minimarket Harapan Baru',
      '085612345678',
      'Jl. Pasar Induk Blok B No. 12',
      sampleArea1,
      '',
      'Minimarket',
      '7',
      '15000000',
      'Aktif',
    ],
  ];

  const csvContent =
    '\uFEFF' +
    rows
      .map((row) =>
        row
          .map((cell) => {
            const safe = sanitizeSpreadsheetCell(String(cell ?? ''));
            return `"${safe.replace(/"/g, '""')}"`;
          })
          .join(',')
      )
      .join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  return triggerBlobDownload(blob, 'Template_Import_Customer_PBS.csv');
}

const HEADER_ALIASES: Record<string, keyof CustomerImportRawRow | 'ignore'> = {
  kode_customer: 'code',
  kode_cust: 'code',
  kode_toko: 'code',
  kode: 'code',
  code: 'code',
  customer_code: 'code',

  nama_customer: 'name',
  nama_toko: 'name',
  nama_outlet: 'name',
  customer: 'name',
  nama: 'name',
  name: 'name',
  customer_name: 'name',

  no_hp: 'phone',
  nomor_hp: 'phone',
  hp: 'phone',
  telepon: 'phone',
  no_telp: 'phone',
  telp: 'phone',
  phone: 'phone',
  whatsapp: 'phone',

  alamat: 'address',
  alamat_toko: 'address',
  alamat_customer: 'address',
  address: 'address',

  area: 'areaText',
  wilayah: 'areaText',
  area_kerja: 'areaText',
  nama_area: 'areaText',
  kode_area: 'areaText',

  sub_area: 'subAreaText',
  subarea: 'subAreaText',
  zona: 'subAreaText',
  nama_sub_area: 'subAreaText',
  kode_sub_area: 'subAreaText',

  tipe_outlet: 'outletType',
  jenis_outlet: 'outletType',
  tipe_toko: 'outletType',
  segmen: 'outletType',
  outlet_type: 'outletType',

  termin_hari: 'terminDaysText',
  termin: 'terminDaysText',
  top_hari: 'terminDaysText',
  top: 'terminDaysText',
  termin_days: 'terminDaysText',

  limit_kredit: 'creditLimitText',
  plafon_kredit: 'creditLimitText',
  kredit_limit: 'creditLimitText',
  credit_limit: 'creditLimitText',

  status: 'statusText',
  status_aktif: 'statusText',
  is_active: 'statusText',
};

export async function parseCustomerImportFile(file: File): Promise<{
  sheetName: string;
  rows: CustomerImportRawRow[];
}> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array', raw: false });
  if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
    throw new Error('File Excel/CSV tidak memiliki sheet yang dapat dibaca.');
  }

  // Prefer Template_Customer or first non-guide sheet
  const targetSheetName =
    workbook.SheetNames.find((n) => normalizeKey(n) === 'template_customer') ||
    workbook.SheetNames.find((n) => !normalizeKey(n).includes('petunjuk')) ||
    workbook.SheetNames[0];

  const sheet = workbook.Sheets[targetSheetName];
  if (!sheet) {
    throw new Error('Sheet data tidak ditemukan pada file yang dipilih.');
  }

  const aoa = XLSX.utils.sheet_to_json<Array<string | number | boolean>>(sheet, {
    header: 1,
    defval: '',
    blankrows: false,
  });

  if (!aoa || aoa.length < 2) {
    throw new Error('File kosong atau hanya berisi header tanpa baris data customer.');
  }

  // Find header row (first row containing at least 2 recognized column headers, or row 0)
  let headerRowIdx = 0;
  for (let i = 0; i < Math.min(aoa.length, 5); i++) {
    const candidate = aoa[i] || [];
    const matchCount = candidate.filter((cell) => Boolean(HEADER_ALIASES[normalizeHeaderKey(cell)])).length;
    if (matchCount >= 2) {
      headerRowIdx = i;
      break;
    }
  }

  const headerCells = aoa[headerRowIdx] || [];
  const colIndexToField = new Map<number, keyof CustomerImportRawRow>();
  headerCells.forEach((cell, idx) => {
    const field = HEADER_ALIASES[normalizeHeaderKey(cell)];
    if (field && field !== 'ignore') {
      colIndexToField.set(idx, field);
    }
  });

  if (!Array.from(colIndexToField.values()).includes('name')) {
    throw new Error(
      'Kolom wajib "nama_customer" tidak ditemukan di baris header. Gunakan template resmi agar format kolom sesuai.'
    );
  }

  const extracted: CustomerImportRawRow[] = [];
  for (let rIdx = headerRowIdx + 1; rIdx < aoa.length; rIdx++) {
    const cells = aoa[rIdx] || [];
    const hasAnyValue = cells.some((c) => String(c ?? '').trim() !== '');
    if (!hasAnyValue) continue;

    const record: CustomerImportRawRow = {
      rowKey: `row_${rIdx + 1}_${Math.random().toString(36).slice(2, 7)}`,
      rowNumber: rIdx + 1,
      code: '',
      name: '',
      phone: '',
      address: '',
      areaText: '',
      subAreaText: '',
      areaId: null,
      subAreaId: null,
      outletType: '',
      terminDaysText: '',
      creditLimitText: '',
      statusText: 'Aktif',
    };

    colIndexToField.forEach((field, colIdx) => {
      const val = normalizeText(cells[colIdx]);
      if (field === 'code') record.code = val.toUpperCase();
      else if (field === 'name') record.name = val;
      else if (field === 'phone') record.phone = val;
      else if (field === 'address') record.address = val;
      else if (field === 'areaText') record.areaText = val;
      else if (field === 'subAreaText') record.subAreaText = val;
      else if (field === 'outletType') record.outletType = val;
      else if (field === 'terminDaysText') record.terminDaysText = val;
      else if (field === 'creditLimitText') record.creditLimitText = val;
      else if (field === 'statusText') record.statusText = val || 'Aktif';
    });

    extracted.push(record);
  }

  if (extracted.length === 0) {
    throw new Error('Tidak ada baris data customer yang terisi di bawah baris header.');
  }

  return { sheetName: targetSheetName, rows: extracted };
}

function findAreaByText(text: string, list: Area[]): Area | undefined {
  const k = normalizeKey(text);
  if (!k) return undefined;
  return (
    list.find((a) => normalizeKey(a.code) === k) ||
    list.find((a) => normalizeKey(a.name) === k)
  );
}

function findSubAreaByText(
  text: string,
  list: SubArea[],
  areaId?: number | null
): SubArea | undefined {
  const k = normalizeKey(text);
  if (!k) return undefined;
  const candidates = areaId ? list.filter((sa) => Number(sa.areaId) === Number(areaId)) : list;
  return (
    candidates.find((sa) => normalizeKey(sa.code) === k) ||
    candidates.find((sa) => normalizeKey(sa.name) === k)
  );
}

export function validateCustomerImportRows(
  rawRows: CustomerImportRawRow[],
  ctx: CustomerImportValidationContext,
  previousDuplicateActions?: Map<string, CustomerDuplicateAction>
): CustomerImportValidatedRow[] {
  const allowedAreaIdSet = new Set(ctx.allowedAreas.map((a) => Number(a.id)));
  const allowedSubAreaIdSet = new Set(ctx.allowedSubAreas.map((sa) => Number(sa.id)));

  const existingByCode = new Map<string, Customer>();
  const existingByNameAreaSub = new Map<string, Customer>();
  const existingByPhone = new Map<string, Customer>();
  const existingByName = new Map<string, Customer>();
  for (const c of ctx.existingCustomers) {
    if (c.code) existingByCode.set(normalizeKey(c.code), c);
    const nasKey = buildCustomerNameAreaSubKey(c.name, c.areaId, c.subAreaId);
    if (nasKey && (!existingByNameAreaSub.has(nasKey) || c.isActive)) {
      existingByNameAreaSub.set(nasKey, c);
    }
    const phoneKey = normalizeCustomerPhoneComparable(c.phone);
    if (phoneKey && (!existingByPhone.has(phoneKey) || c.isActive)) {
      existingByPhone.set(phoneKey, c);
    }
    if (c.name) {
      const nameKey = normalizeKey(c.name);
      if (!existingByName.has(nameKey) || c.isActive) {
        existingByName.set(nameKey, c);
      }
    }
  }

  const seenCodeRowMap = new Map<string, number>();
  const seenNameAreaSubRowMap = new Map<string, number>();
  const seenPhoneRowMap = new Map<string, number>();

  return rawRows.map((row) => {
    const errors: string[] = [];
    const warnings: string[] = [];

    const trimmedCode = normalizeText(row.code).toUpperCase();
    const trimmedName = normalizeText(row.name);

    // 1. Required customer name
    if (!trimmedName) {
      errors.push('Kolom wajib "nama_customer" tidak boleh kosong.');
    }

    // 2. Phone format check
    const phoneCheck = normalizeCustomerPhone(row.phone);
    if (!phoneCheck.valid && phoneCheck.reason) {
      errors.push(phoneCheck.reason);
    }

    // 3. Termin & Credit Limit & Status checks
    const terminCheck = parseOptionalNonNegInt(row.terminDaysText);
    if (!terminCheck.valid && terminCheck.reason) {
      errors.push(terminCheck.reason);
    }
    const creditCheck = parseOptionalCreditLimit(row.creditLimitText);
    if (!creditCheck.valid && creditCheck.reason) {
      errors.push(creditCheck.reason);
    }
    const statusCheck = parseStatusFlag(row.statusText);
    if (!statusCheck.valid && statusCheck.reason) {
      errors.push(statusCheck.reason);
    }

    // 4. Area & Sub-Area resolution + hierarchy check
    let resolvedAreaId: number | null = row.areaId ?? null;
    let resolvedAreaName = '';
    let resolvedSubAreaId: number | null = row.subAreaId ?? null;
    let resolvedSubAreaName = '';

    if (resolvedAreaId) {
      const matched =
        ctx.allAreas.find((a) => Number(a.id) === Number(resolvedAreaId)) ||
        ctx.allowedAreas.find((a) => Number(a.id) === Number(resolvedAreaId));
      if (matched) {
        resolvedAreaName = matched.name;
        if (!ctx.isSuperAdmin && ctx.allowedAreas.length > 0 && !allowedAreaIdSet.has(Number(matched.id))) {
          errors.push(`Area "${matched.name}" berada di luar cakupan hirarki Anda.`);
        }
      } else {
        resolvedAreaId = null;
      }
    } else if (row.areaText.trim()) {
      const allowedMatch = findAreaByText(row.areaText, ctx.allowedAreas);
      if (allowedMatch) {
        resolvedAreaId = Number(allowedMatch.id);
        resolvedAreaName = allowedMatch.name;
      } else {
        const globalMatch = findAreaByText(row.areaText, ctx.allAreas);
        if (globalMatch) {
          errors.push(`Area "${row.areaText}" berada di luar cakupan hirarki akses Anda.`);
        } else {
          errors.push(`Area "${row.areaText}" tidak ditemukan di Master Area.`);
        }
      }
    } else if (!ctx.isSuperAdmin && ctx.allowedAreas.length === 1) {
      // Auto-assign when user only has 1 allowed area
      resolvedAreaId = Number(ctx.allowedAreas[0].id);
      resolvedAreaName = ctx.allowedAreas[0].name;
    } else if (!ctx.isSuperAdmin && ctx.allowedAreas.length > 1 && !row.subAreaText.trim()) {
      errors.push('Kolom "area" wajib diisi sesuai salah satu area cakupan Anda.');
    }

    // Resolve Sub Area
    if (resolvedSubAreaId) {
      const matchedSub =
        ctx.allSubAreas.find((sa) => Number(sa.id) === Number(resolvedSubAreaId)) ||
        ctx.allowedSubAreas.find((sa) => Number(sa.id) === Number(resolvedSubAreaId));
      if (matchedSub) {
        if (resolvedAreaId && Number(matchedSub.areaId) !== Number(resolvedAreaId)) {
          errors.push(`Sub Area "${matchedSub.name}" tidak termasuk dalam Area "${resolvedAreaName}".`);
        } else if (
          !ctx.isSuperAdmin &&
          ctx.allowedSubAreas.length > 0 &&
          !allowedSubAreaIdSet.has(Number(matchedSub.id))
        ) {
          errors.push(`Sub Area "${matchedSub.name}" di luar cakupan hirarki Anda.`);
        } else {
          resolvedSubAreaId = Number(matchedSub.id);
          resolvedSubAreaName = matchedSub.name;
          if (!resolvedAreaId) {
            resolvedAreaId = Number(matchedSub.areaId);
            resolvedAreaName =
              ctx.allAreas.find((a) => Number(a.id) === resolvedAreaId)?.name || matchedSub.areaName || '';
          }
        }
      } else {
        resolvedSubAreaId = null;
      }
    } else if (row.subAreaText.trim()) {
      const allowedSub = findSubAreaByText(row.subAreaText, ctx.allowedSubAreas, resolvedAreaId);
      if (allowedSub) {
        resolvedSubAreaId = Number(allowedSub.id);
        resolvedSubAreaName = allowedSub.name;
        if (!resolvedAreaId) {
          resolvedAreaId = Number(allowedSub.areaId);
          resolvedAreaName =
            ctx.allAreas.find((a) => Number(a.id) === resolvedAreaId)?.name || allowedSub.areaName || '';
        }
      } else {
        const globalSubInArea = findSubAreaByText(row.subAreaText, ctx.allSubAreas, resolvedAreaId);
        const globalSubAny = findSubAreaByText(row.subAreaText, ctx.allSubAreas);
        if (globalSubInArea) {
          errors.push(`Sub Area "${row.subAreaText}" berada di luar cakupan hirarki Anda.`);
        } else if (globalSubAny && resolvedAreaId) {
          errors.push(
            `Sub Area "${row.subAreaText}" tidak berada di bawah Area "${resolvedAreaName}".`
          );
        } else {
          errors.push(`Sub Area "${row.subAreaText}" tidak ditemukan.`);
        }
      }
    }

    // 5. In-file duplicate checks (Kode, Nama + Area + Sub Area, Nomor HP)
    if (trimmedCode) {
      const codeKey = normalizeKey(trimmedCode);
      const prevRow = seenCodeRowMap.get(codeKey);
      if (prevRow !== undefined) {
        errors.push(`Duplikat kode "${trimmedCode}" di dalam file (sama dengan baris #${prevRow}).`);
      } else {
        seenCodeRowMap.set(codeKey, row.rowNumber);
      }
    }
    const rowNameAreaSubKey = buildCustomerNameAreaSubKey(
      trimmedName,
      resolvedAreaId,
      resolvedSubAreaId
    );
    if (rowNameAreaSubKey) {
      const prevRow = seenNameAreaSubRowMap.get(rowNameAreaSubKey);
      if (prevRow !== undefined) {
        errors.push(
          `Duplikat nama "${trimmedName}" di area/sub-area yang sama di dalam file (sama dengan baris #${prevRow}).`
        );
      } else {
        seenNameAreaSubRowMap.set(rowNameAreaSubKey, row.rowNumber);
      }
    }
    const rowPhoneKey = phoneCheck.valid ? normalizeCustomerPhoneComparable(phoneCheck.normalized) : '';
    if (rowPhoneKey) {
      const prevRow = seenPhoneRowMap.get(rowPhoneKey);
      if (prevRow !== undefined) {
        errors.push(
          `Duplikat nomor HP "${phoneCheck.normalized}" di dalam file (sama dengan baris #${prevRow}).`
        );
      } else {
        seenPhoneRowMap.set(rowPhoneKey, row.rowNumber);
      }
    }

    // 6. Existing Master Customer duplicate check
    let matchedExistingCustomer: Customer | null = null;
    let matchReason: 'code' | 'name_area_sub' | 'phone' | 'name' | null = null;
    if (trimmedCode && existingByCode.has(normalizeKey(trimmedCode))) {
      matchedExistingCustomer = existingByCode.get(normalizeKey(trimmedCode)) || null;
      matchReason = 'code';
    } else if (rowNameAreaSubKey && existingByNameAreaSub.has(rowNameAreaSubKey)) {
      matchedExistingCustomer = existingByNameAreaSub.get(rowNameAreaSubKey) || null;
      matchReason = 'name_area_sub';
    } else if (rowPhoneKey && existingByPhone.has(rowPhoneKey)) {
      matchedExistingCustomer = existingByPhone.get(rowPhoneKey) || null;
      matchReason = 'phone';
    } else if (trimmedName && existingByName.has(normalizeKey(trimmedName))) {
      matchedExistingCustomer = existingByName.get(normalizeKey(trimmedName)) || null;
      matchReason = 'name';
    }

    if (matchedExistingCustomer) {
      const existingAreaId = matchedExistingCustomer.areaId ? Number(matchedExistingCustomer.areaId) : null;
      const inactiveNote = matchedExistingCustomer.isActive ? '' : ' (Nonaktif)';
      if (
        !ctx.isSuperAdmin &&
        ctx.allowedAreas.length > 0 &&
        existingAreaId &&
        !allowedAreaIdSet.has(existingAreaId)
      ) {
        errors.push(
          `Customer "${matchedExistingCustomer.name}" [${matchedExistingCustomer.code}]${inactiveNote} sudah terdaftar di area lain di luar cakupan Anda.`
        );
      } else {
        const msg =
          matchReason === 'code'
            ? `Kode "${trimmedCode}" sudah terdaftar (${matchedExistingCustomer.name})${inactiveNote}. Pilih Lewati atau Update.`
            : matchReason === 'phone'
            ? `Nomor HP "${phoneCheck.normalized}" sudah terdaftar pada "${matchedExistingCustomer.name}" [${matchedExistingCustomer.code}]${inactiveNote}. Pilih Lewati atau Update.`
            : matchReason === 'name_area_sub'
            ? `Nama "${matchedExistingCustomer.name}" pada area/sub-area ini sudah terdaftar [${matchedExistingCustomer.code}]${inactiveNote}. Pilih Lewati atau Update.`
            : `Nama "${matchedExistingCustomer.name}" sudah terdaftar [${matchedExistingCustomer.code}]${inactiveNote}. Pilih Lewati atau Update.`;
        warnings.push(msg);
      }
    }

    const status: CustomerImportRowStatus =
      errors.length > 0 ? 'error' : warnings.length > 0 ? 'warning' : 'valid';

    const duplicateAction: CustomerDuplicateAction =
      previousDuplicateActions?.get(row.rowKey) ?? 'skip';

    return {
      ...row,
      code: trimmedCode,
      name: trimmedName,
      phone: phoneCheck.valid ? phoneCheck.normalized : row.phone,
      areaId: resolvedAreaId,
      subAreaId: resolvedSubAreaId,
      status,
      errors,
      warnings,
      resolvedAreaId,
      resolvedAreaName,
      resolvedSubAreaId,
      resolvedSubAreaName,
      resolvedTerminDays: terminCheck.value,
      resolvedCreditLimit: creditCheck.value,
      resolvedIsActive: statusCheck.isActive,
      matchedExistingCustomer,
      matchReason,
      duplicateAction,
    };
  });
}
