import * as XLSX from 'xlsx';
import {
  AttendanceDailyLogRow,
  AttendanceRecapSummaryRow,
  EmployeeRecapResponse,
  getRoleDisplayLabel,
  NOO_REGISTRATION_STATUS_LABELS,
  NooOutlet,
  SpreadingCustomer,
  StoreDetailResponse,
} from '../types';
import {
  sanitizeSpreadsheetCell,
  formatDateKeyIndo,
  formatTimeWibClient,
  gramsToKg,
  gramsToTons,
} from './supabaseHelpers';

function safeNum(val: unknown): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

function safeText(val: unknown, fallback = '-'): string {
  const s = String(val ?? '').trim();
  return sanitizeSpreadsheetCell(s || fallback);
}

function triggerXlsxDownload(wb: XLSX.WorkBook, filename: string): string {
  const safeFilename = filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`;
  const excelBuffer = XLSX.write(wb, {
    bookType: 'xlsx',
    type: 'array',
    compression: true,
  });
  const blob = new Blob([excelBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeFilename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1500);
  return safeFilename;
}

export function downloadMonitoringExcel(params: {
  startDate: string;
  endDate: string;
  areaLabel: string;
  txFilter: string;
  txRows: any[];
  empSummaries: any[];
  storeSummaryRows: any[];
  filenamePrefix?: string;
}): string {
  const {
    startDate,
    endDate,
    areaLabel,
    txFilter,
    txRows = [],
    empSummaries = [],
    storeSummaryRows = [],
    filenamePrefix = 'Rekap_Penjualan',
  } = params;

  const safeStart = String(startDate || '').trim() || 'hari_ini';
  const safeEnd = String(endDate || '').trim() || safeStart;
  const safeTxRows = Array.isArray(txRows) ? txRows : [];
  const safeEmpSummaries = Array.isArray(empSummaries) ? empSummaries : [];
  const safeStoreSummaryRows = Array.isArray(storeSummaryRows) ? storeSummaryRows : [];

  const printedAtWib =
    new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date()) + ' WIB';

  const txFilterLabel =
    txFilter === 'sell_in'
      ? 'Hanya Sell In'
      : txFilter === 'sell_out'
      ? 'Hanya Sell Out'
      : 'Semua (Sell In & Sell Out)';

  // Sheet 1: Rekap_Penjualan
  const sheet1Aoa: Array<Array<string | number>> = [
    ['REKAP PENJUALAN SELL IN & SELL OUT — CV. PANGAN BERKAH SENTOSA'],
    [`Periode: ${formatDateKeyIndo(safeStart)} s.d. ${formatDateKeyIndo(safeEnd)}`],
    [
      `Area/Wilayah: ${areaLabel || 'Semua Area'}  |  Filter Jenis Transaksi: ${txFilterLabel}  |  Dicetak: ${printedAtWib}`,
    ],
    [],
    [
      'No',
      'Nama Karyawan',
      'Jabatan/Peran',
      'Role Pembuat',
      'Area',
      'Sub Area',
      'Sell In Qty (pack)',
      'Sell In Tonase (kg)',
      'Sell In Tonase (ton)',
      'Sell In Omzet (Rp)',
      'Sell Out Qty (pack)',
      'Sell Out Tonase (kg)',
      'Sell Out Tonase (ton)',
      'Sell Out Omzet (Rp)',
      'Total Omzet (Rp)',
      'Total Tonase (ton)',
    ],
  ];

  if (safeEmpSummaries.length === 0) {
    sheet1Aoa.push([1, 'Belum ada data karyawan pada periode ini', '-', '-', '-', '-', 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  } else {
    safeEmpSummaries.forEach((e, idx) => {
      const siQty = safeNum(e?.sellInQty);
      const siGrams = safeNum(e?.sellInGrams);
      const siAmt = safeNum(e?.sellInAmount);
      const soQty = safeNum(e?.sellOutQty);
      const soGrams = safeNum(e?.sellOutGrams);
      const soAmt = safeNum(e?.sellOutAmount);
      const totalAmt = safeNum(e?.totalSalesAmount) || siAmt + soAmt;
      const totalGrams = safeNum(e?.totalWeightGrams) || siGrams + soGrams;
      const creatorRoleLabel = e?.userRole ? getRoleDisplayLabel(e.userRole) : '-';

      sheet1Aoa.push([
        idx + 1,
        safeText(e?.userName),
        safeText(e?.employeeCategory),
        safeText(creatorRoleLabel),
        safeText(e?.areaName),
        safeText(e?.subAreaName),
        siQty,
        gramsToKg(siGrams),
        gramsToTons(siGrams),
        siAmt,
        soQty,
        gramsToKg(soGrams),
        gramsToTons(soGrams),
        soAmt,
        totalAmt,
        gramsToTons(totalGrams),
      ]);
    });
  }

  const ws1 = XLSX.utils.aoa_to_sheet(sheet1Aoa);
  ws1['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 15 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 15 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: 15 } },
  ];
  ws1['!cols'] = [
    { wch: 5 },
    { wch: 24 },
    { wch: 18 },
    { wch: 20 },
    { wch: 18 },
    { wch: 18 },
    { wch: 16 },
    { wch: 16 },
    { wch: 16 },
    { wch: 18 },
    { wch: 16 },
    { wch: 16 },
    { wch: 16 },
    { wch: 18 },
    { wch: 18 },
    { wch: 16 },
  ];

  // Sheet 2: Rincian_Transaksi
  const sheet2Aoa: Array<Array<string | number>> = [
    ['RINCIAN TRANSAKSI PENJUALAN (SELL IN / SELL OUT) — CV. PANGAN BERKAH SENTOSA'],
    [`Periode: ${formatDateKeyIndo(safeStart)} s.d. ${formatDateKeyIndo(safeEnd)}`],
    [`Area/Wilayah: ${areaLabel || 'Semua Area'}  |  Filter Jenis Transaksi: ${txFilterLabel}`],
    [],
    [
      'No',
      'Tanggal',
      'Jam (WIB)',
      'Nama Karyawan',
      'Jabatan/Peran',
      'Role Pembuat',
      'Area',
      'Sub Area',
      'Jenis Transaksi',
      'Sumber Laporan',
      'Toko / Klien',
      'SKU',
      'Produk',
      'Qty Order',
      'Qty (pack)',
      'Tonase (kg)',
      'Tonase (ton)',
      'Total (Rp)',
      'Catatan',
    ],
  ];

  if (safeTxRows.length === 0) {
    sheet2Aoa.push([
      1,
      '-',
      '-',
      'Belum ada transaksi penjualan pada periode ini',
      '-',
      '-',
      '-',
      '-',
      '-',
      '-',
      '-',
      '-',
      '-',
      '-',
      0,
      0,
      0,
      0,
      '-',
    ]);
  } else {
    safeTxRows.forEach((r, idx) => {
      const packQty = safeNum(r?.packQty ?? r?.quantity);
      const weightGrams = safeNum(r?.weightGrams);
      const totalAmount = safeNum(r?.totalAmount);
      const creatorRoleLabel = r?.userRole ? getRoleDisplayLabel(r.userRole) : '-';
      sheet2Aoa.push([
        idx + 1,
        formatDateKeyIndo(r?.dateKey || ''),
        formatTimeWibClient(r?.reportedAt),
        safeText(r?.userName),
        safeText(r?.employeeCategory),
        safeText(creatorRoleLabel),
        safeText(r?.areaName),
        safeText(r?.subAreaName),
        r?.transactionType === 'sell_out' ? 'SELL OUT' : 'SELL IN',
        safeText(r?.sourceLabel ?? r?.sourceType),
        safeText(r?.clientName),
        safeText(r?.sku ?? r?.productSku),
        safeText(r?.productName),
        safeText(r?.orderQtyText),
        packQty,
        gramsToKg(weightGrams),
        gramsToTons(weightGrams),
        totalAmount,
        safeText(r?.notes),
      ]);
    });
  }

  const ws2 = XLSX.utils.aoa_to_sheet(sheet2Aoa);
  ws2['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 18 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 18 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: 18 } },
  ];
  ws2['!cols'] = [
    { wch: 5 },
    { wch: 12 },
    { wch: 11 },
    { wch: 22 },
    { wch: 18 },
    { wch: 20 },
    { wch: 16 },
    { wch: 16 },
    { wch: 14 },
    { wch: 16 },
    { wch: 22 },
    { wch: 14 },
    { wch: 24 },
    { wch: 14 },
    { wch: 12 },
    { wch: 14 },
    { wch: 14 },
    { wch: 16 },
    { wch: 24 },
  ];

  // Sheet 3: Rekap_Toko
  const sheet3Aoa: Array<Array<string | number>> = [
    ['REKAP PER TOKO / CUSTOMER / OUTLET — CV. PANGAN BERKAH SENTOSA'],
    [`Periode: ${formatDateKeyIndo(safeStart)} s.d. ${formatDateKeyIndo(safeEnd)}`],
    [`Area/Wilayah: ${areaLabel || 'Semua Area'}  |  Filter Jenis Transaksi: ${txFilterLabel}`],
    [],
    [
      'No',
      'Kode Toko',
      'Nama Toko / Customer / Outlet',
      'Area',
      'Sub Area',
      'Jml Kunjungan',
      'Kunjungan Terakhir',
      'Tim Penangan',
      'Sell In Omzet (Rp)',
      'Sell Out Omzet (Rp)',
      'Omzet Gabungan (Rp)',
      'Qty Ctn',
      'Qty Pack Order',
      'Total Pack',
      'Tonase (kg)',
      'Tonase (ton)',
      'Total Nilai Faktur (Rp)',
      'Nilai Tertagih Kolektor (Rp)',
      'Sisa Tagihan (Rp)',
      'Status Pembayaran',
    ],
  ];

  if (safeStoreSummaryRows.length === 0) {
    sheet3Aoa.push([
      1,
      '-',
      'Belum ada rekap toko pada periode ini',
      '-',
      '-',
      0,
      '-',
      '-',
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      '-',
    ]);
  } else {
    safeStoreSummaryRows.forEach((st, idx) => {
      const handledByText = Array.isArray(st?.handledByUsers)
        ? st.handledByUsers
            .map((u: any) => {
              const roleText = u?.userRole ? getRoleDisplayLabel(u.userRole) : '';
              const meta =
                roleText && roleText !== u?.employeeCategory
                  ? `${roleText} · ${u?.employeeCategory || ''}`
                  : u?.employeeCategory || roleText || '';
              return meta ? `${u?.fullName || ''} (${meta})` : `${u?.fullName || ''}`;
            })
            .filter(Boolean)
            .join(', ')
        : '-';
      sheet3Aoa.push([
        idx + 1,
        safeText(st?.customerCode),
        safeText(st?.storeName),
        safeText(st?.areaName),
        safeText(st?.subAreaName),
        safeNum(st?.visitCount),
        st?.lastVisitAt
          ? `${formatDateKeyIndo(st?.lastVisitDateKey || '')} ${formatTimeWibClient(st?.lastVisitAt)}`
          : '-',
        safeText(handledByText),
        safeNum(st?.sellIn?.amount),
        safeNum(st?.sellOut?.amount),
        safeNum(st?.totalAmount),
        safeNum(st?.totalCtnOrderQty),
        safeNum(st?.totalPackOrderQty),
        safeNum(st?.totalPackQty),
        safeNum(st?.totalWeightKg),
        safeNum(st?.totalWeightTons),
        safeNum(st?.totalInvoiceAmount),
        safeNum(st?.totalCollectedAmount),
        safeNum(st?.totalRemainingAmount),
        safeText(st?.latestPaymentStatus),
      ]);
    });
  }

  const ws3 = XLSX.utils.aoa_to_sheet(sheet3Aoa);
  ws3['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 19 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 19 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: 19 } },
  ];
  ws3['!cols'] = [
    { wch: 5 },
    { wch: 14 },
    { wch: 24 },
    { wch: 16 },
    { wch: 16 },
    { wch: 14 },
    { wch: 20 },
    { wch: 26 },
    { wch: 18 },
    { wch: 18 },
    { wch: 18 },
    { wch: 10 },
    { wch: 14 },
    { wch: 12 },
    { wch: 14 },
    { wch: 14 },
    { wch: 20 },
    { wch: 20 },
    { wch: 18 },
    { wch: 18 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws1, 'Rekap_Penjualan');
  XLSX.utils.book_append_sheet(wb, ws2, 'Rincian_Transaksi');
  XLSX.utils.book_append_sheet(wb, ws3, 'Rekap_Toko');

  const txTag =
    txFilter === 'sell_in'
      ? 'SellIn'
      : txFilter === 'sell_out'
      ? 'SellOut'
      : 'SellIn_SellOut';
  const filename = `${filenamePrefix}_${txTag}_${safeStart}_sd_${safeEnd}.xlsx`;

  return triggerXlsxDownload(wb, filename);
}

export function downloadAttendanceRecapExcel(params: {
  startDate: string;
  endDate: string;
  areaLabel: string;
  categoryLabel: string;
  summaryRows: AttendanceRecapSummaryRow[];
  dailyLogs: AttendanceDailyLogRow[];
}): string {
  const {
    startDate,
    endDate,
    areaLabel,
    categoryLabel,
    summaryRows = [],
    dailyLogs = [],
  } = params;

  const safeStart = String(startDate || '').trim() || 'hari_ini';
  const safeEnd = String(endDate || '').trim() || safeStart;
  const safeSummary = Array.isArray(summaryRows) ? summaryRows : [];
  const safeLogs = Array.isArray(dailyLogs) ? dailyLogs : [];

  const summaryAoa: Array<Array<string | number>> = [
    ['REKAP ABSENSI & VISIT LAPANGAN KARYAWAN — CV. PANGAN BERKAH SENTOSA'],
    [`Periode: ${formatDateKeyIndo(safeStart)} s.d. ${formatDateKeyIndo(safeEnd)}`],
    [`Area: ${areaLabel || 'Semua Area'}  |  Jabatan/Peran: ${categoryLabel || 'Semua Jabatan'}`],
    [],
    [
      'No',
      'Nama Karyawan',
      'No. HP',
      'Jabatan/Peran',
      'Area',
      'Sub Area',
      'Masuk Kerja',
      'Total Visit',
      'Hari Aktif Visit',
      'Rata-rata Visit/Hari',
      'Libur',
      'Sakit',
      'Izin',
      'Cuti',
      'Total Hari Tercatat',
    ],
  ];

  if (safeSummary.length === 0) {
    summaryAoa.push([
      1,
      'Belum ada data rekap absensi pada periode ini',
      '-',
      '-',
      '-',
      '-',
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
    ]);
  } else {
    safeSummary.forEach((r, idx) => {
      const masuk = safeNum(r?.totalMasukKerja);
      const totalVisits = safeNum(r?.totalVisits);
      const visitDays = safeNum(r?.visitDays);
      const avgVisits = safeNum(r?.avgVisitsPerWorkday);
      const libur = safeNum(r?.totalLibur);
      const sakit = safeNum(r?.totalSakit);
      const izin = safeNum(r?.totalIzin);
      const cuti = safeNum(r?.totalCuti);
      summaryAoa.push([
        idx + 1,
        safeText(r?.fullName),
        safeText(r?.phone),
        safeText(r?.employeeCategory || r?.role),
        safeText(r?.areaName),
        safeText(r?.subAreaName),
        masuk,
        totalVisits,
        visitDays,
        avgVisits,
        libur,
        sakit,
        izin,
        cuti,
        masuk + libur + sakit + izin + cuti,
      ]);
    });
  }

  const ws1 = XLSX.utils.aoa_to_sheet(summaryAoa);
  ws1['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 14 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 14 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: 14 } },
  ];
  ws1['!cols'] = [
    { wch: 5 },
    { wch: 24 },
    { wch: 16 },
    { wch: 18 },
    { wch: 18 },
    { wch: 18 },
    { wch: 13 },
    { wch: 12 },
    { wch: 15 },
    { wch: 18 },
    { wch: 10 },
    { wch: 10 },
    { wch: 10 },
    { wch: 10 },
    { wch: 18 },
  ];

  const dailyAoa: Array<Array<string | number>> = [
    ['LOG HARIAN ABSENSI & VISIT LAPANGAN — CV. PANGAN BERKAH SENTOSA'],
    [`Periode: ${formatDateKeyIndo(safeStart)} s.d. ${formatDateKeyIndo(safeEnd)}`],
    [`Area: ${areaLabel || 'Semua Area'}  |  Jabatan/Peran: ${categoryLabel || 'Semua Jabatan'}`],
    [],
    [
      'No',
      'Tanggal',
      'Nama Karyawan',
      'Jabatan/Peran',
      'Area',
      'Sub Area',
      'Status Kehadiran',
      'Jam Masuk (In)',
      'Jam Pulang (Out)',
      'Jumlah Visit',
      'Rincian Visit Harian',
      'Catatan',
    ],
  ];

  const visitDetailAoa: Array<Array<string | number>> = [
    ['RINCIAN VISIT TIM LAPANGAN — CV. PANGAN BERKAH SENTOSA'],
    [`Periode: ${formatDateKeyIndo(safeStart)} s.d. ${formatDateKeyIndo(safeEnd)}`],
    [`Area: ${areaLabel || 'Semua Area'}  |  Jabatan/Peran: ${categoryLabel || 'Semua Jabatan'}`],
    [],
    [
      'No',
      'Tanggal',
      'Jam (WIB)',
      'Nama Karyawan',
      'Jabatan/Peran',
      'Area',
      'Jenis Visit',
      'Klien / Toko / Lokasi',
      'Status Visit',
      'Catatan',
    ],
  ];

  let visitRowNo = 0;

  if (safeLogs.length === 0) {
    dailyAoa.push([1, '-', 'Belum ada log harian pada periode ini', '-', '-', '-', '-', '-', '-', 0, '-', '-']);
  } else {
    safeLogs.forEach((d, idx) => {
      const visits = Array.isArray(d?.visits) ? d.visits : [];
      const visitCount = safeNum(d?.visitCount ?? visits.length);
      const visitSummaryText =
        visits.length > 0
          ? visits
              .map(
                (v) =>
                  `${v.time ? `[${formatTimeWibClient(v.time)}] ` : ''}${v.sourceLabel}: ${v.clientName}${
                    v.visitStatus ? ` (${v.visitStatus})` : ''
                  }`
              )
              .join(' | ')
          : '-';

      dailyAoa.push([
        idx + 1,
        formatDateKeyIndo(d?.dateKey || ''),
        safeText(d?.fullName),
        safeText(d?.employeeCategory || d?.role),
        safeText(d?.areaName),
        safeText(d?.subAreaName),
        safeText(d?.statusLabel),
        formatTimeWibClient(d?.checkInTime),
        formatTimeWibClient(d?.checkOutTime),
        visitCount,
        visitSummaryText,
        safeText(d?.notes),
      ]);

      for (const v of visits) {
        visitRowNo += 1;
        visitDetailAoa.push([
          visitRowNo,
          formatDateKeyIndo(d?.dateKey || ''),
          formatTimeWibClient(v.time),
          safeText(d?.fullName),
          safeText(d?.employeeCategory || d?.role),
          safeText(d?.areaName),
          safeText(v.sourceLabel),
          safeText(v.clientName),
          safeText(v.visitStatus),
          safeText(v.notes),
        ]);
      }
    });
  }

  if (visitRowNo === 0) {
    visitDetailAoa.push([1, '-', '-', 'Belum ada rincian visit lapangan pada periode ini', '-', '-', '-', '-', '-', '-']);
  }

  const ws2 = XLSX.utils.aoa_to_sheet(dailyAoa);
  ws2['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 11 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 11 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: 11 } },
  ];
  ws2['!cols'] = [
    { wch: 5 },
    { wch: 12 },
    { wch: 24 },
    { wch: 18 },
    { wch: 18 },
    { wch: 18 },
    { wch: 22 },
    { wch: 14 },
    { wch: 14 },
    { wch: 12 },
    { wch: 42 },
    { wch: 28 },
  ];

  const ws3 = XLSX.utils.aoa_to_sheet(visitDetailAoa);
  ws3['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 9 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 9 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: 9 } },
  ];
  ws3['!cols'] = [
    { wch: 5 },
    { wch: 12 },
    { wch: 12 },
    { wch: 24 },
    { wch: 18 },
    { wch: 18 },
    { wch: 18 },
    { wch: 28 },
    { wch: 22 },
    { wch: 32 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws1, 'Rekap_Absensi');
  XLSX.utils.book_append_sheet(wb, ws2, 'Log_Harian');
  XLSX.utils.book_append_sheet(wb, ws3, 'Rincian_Visit');

  const filename = `Rekap_Absensi_${safeStart}_sd_${safeEnd}.xlsx`;
  return triggerXlsxDownload(wb, filename);
}

export function downloadSpreadingCustomersExcel(params: {
  customers: SpreadingCustomer[];
  placeTypeLabel?: string;
  areaLabel?: string;
  startDate?: string;
  endDate?: string;
}): string {
  const {
    customers = [],
    placeTypeLabel = 'Semua Jenis (Warung / Lapak / Pembakar)',
    areaLabel = 'Semua Area',
    startDate = '',
    endDate = '',
  } = params;

  const safeList = Array.isArray(customers) ? customers : [];
  const printedAtWib =
    new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date()) + ' WIB';

  const periodLabel =
    startDate && endDate
      ? `${formatDateKeyIndo(startDate)} s.d. ${formatDateKeyIndo(endDate)}`
      : startDate
      ? `Mulai ${formatDateKeyIndo(startDate)}`
      : endDate
      ? `Sampai ${formatDateKeyIndo(endDate)}`
      : 'Semua Tanggal';

  const sheetAoa: Array<Array<string | number>> = [
    ['DATA KUSTOMER SPREADING (WARUNG / LAPAK / PEMBAKAR) — CV. PANGAN BERKAH SENTOSA'],
    [`Periode: ${periodLabel}  |  Jenis Tempat: ${placeTypeLabel}`],
    [`Area/Wilayah: ${areaLabel}  |  Total Data: ${safeList.length}  |  Dicetak: ${printedAtWib}`],
    [],
    [
      'No',
      'Tanggal Input',
      'Jenis Tempat',
      'Nama Usaha / Kustomer',
      'Nama Pemilik / PIC',
      'Kontak / No. WA',
      'Area / Wilayah',
      'Sub Area',
      'Alamat / Lokasi',
      'Koordinat GPS',
      'Produk Spreading',
      'Catatan Spreading',
      'Diinput Oleh',
      'Terakhir Diperbarui',
    ],
  ];

  if (safeList.length === 0) {
    sheetAoa.push([
      1,
      '-',
      '-',
      'Belum ada data kustomer Warung / Lapak / Pembakar',
      '-',
      '-',
      '-',
      '-',
      '-',
      '-',
      '-',
      '-',
      '-',
      '-',
    ]);
  } else {
    safeList.forEach((c, idx) => {
      const gpsText =
        c.lat !== null && c.lng !== null && Number.isFinite(c.lat) && Number.isFinite(c.lng)
          ? `${Number(c.lat).toFixed(6)}, ${Number(c.lng).toFixed(6)}`
          : '-';
      sheetAoa.push([
        idx + 1,
        formatDateKeyIndo(c.dateKey || ''),
        safeText(c.placeType),
        safeText(c.businessName),
        safeText(c.ownerName),
        safeText(c.phone),
        safeText(c.areaName),
        safeText(c.subAreaName),
        safeText(c.address),
        gpsText,
        safeText(c.productsText),
        safeText(c.spreadingNotes),
        safeText(c.createdByName),
        c.updatedByName
          ? safeText(`${c.updatedByName} (${formatTimeWibClient(c.updatedAt)})`)
          : formatTimeWibClient(c.updatedAt || c.createdAt),
      ]);
    });
  }

  const ws = XLSX.utils.aoa_to_sheet(sheetAoa);
  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 13 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 13 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: 13 } },
  ];
  ws['!cols'] = [
    { wch: 5 },
    { wch: 14 },
    { wch: 13 },
    { wch: 26 },
    { wch: 20 },
    { wch: 16 },
    { wch: 18 },
    { wch: 16 },
    { wch: 30 },
    { wch: 22 },
    { wch: 28 },
    { wch: 30 },
    { wch: 20 },
    { wch: 22 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Data_Spreading');

  const dateTag = startDate && endDate ? `${startDate}_sd_${endDate}` : new Date().toISOString().slice(0, 10);
  const filename = `Data_Kustomer_Spreading_${dateTag}.xlsx`;
  return triggerXlsxDownload(wb, filename);
}

function escapeCsvCell(val: unknown): string {
  const s = sanitizeSpreadsheetCell(String(val ?? ''));
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function downloadSpreadingCustomersCsv(params: {
  customers: SpreadingCustomer[];
  startDate?: string;
  endDate?: string;
}): string {
  const { customers = [], startDate = '', endDate = '' } = params;
  const safeList = Array.isArray(customers) ? customers : [];

  const headers = [
    'No',
    'Tanggal Input',
    'Jenis Tempat',
    'Nama Usaha / Kustomer',
    'Nama Pemilik / PIC',
    'Kontak / No. WA',
    'Area / Wilayah',
    'Sub Area',
    'Alamat / Lokasi',
    'Latitude',
    'Longitude',
    'Produk Spreading',
    'Catatan Spreading',
    'Diinput Oleh',
    'Terakhir Direvisi Oleh',
  ];

  const lines: string[] = [headers.map(escapeCsvCell).join(',')];
  safeList.forEach((c, idx) => {
    lines.push(
      [
        idx + 1,
        c.dateKey || '',
        c.placeType || '',
        c.businessName || '',
        c.ownerName || '',
        c.phone || '',
        c.areaName || '',
        c.subAreaName || '',
        c.address || '',
        c.lat !== null && c.lat !== undefined ? String(c.lat) : '',
        c.lng !== null && c.lng !== undefined ? String(c.lng) : '',
        c.productsText || '',
        c.spreadingNotes || '',
        c.createdByName || '',
        c.updatedByName || '',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  });

  const csvContent = '\uFEFF' + lines.join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const dateTag = startDate && endDate ? `${startDate}_sd_${endDate}` : new Date().toISOString().slice(0, 10);
  const filename = `Data_Kustomer_Spreading_${dateTag}.csv`;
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

export function downloadNooOutletsExcel(params: {
  outlets: NooOutlet[];
  statusLabel?: string;
  scopeLabel?: string;
  startDate?: string;
  endDate?: string;
}): string {
  const {
    outlets = [],
    statusLabel = 'Semua Status',
    scopeLabel = 'Sesuai Hirarki',
    startDate = '',
    endDate = '',
  } = params;

  const safeList = Array.isArray(outlets) ? outlets : [];
  const printedAtWib =
    new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date()) + ' WIB';

  const periodLabel =
    startDate && endDate
      ? `${formatDateKeyIndo(startDate)} s.d. ${formatDateKeyIndo(endDate)}`
      : startDate
      ? `Mulai ${formatDateKeyIndo(startDate)}`
      : endDate
      ? `Sampai ${formatDateKeyIndo(endDate)}`
      : 'Semua Tanggal';

  const sheetAoa: Array<Array<string | number>> = [
    ['DATA OUTLET BARU (NOO / NEW OPEN OUTLET) — CV. PANGAN BERKAH SENTOSA'],
    [`Periode: ${periodLabel}  |  Status: ${statusLabel}  |  Cakupan Hirarki: ${scopeLabel}`],
    [`Total Outlet NOO: ${safeList.length}  |  Dicetak: ${printedAtWib}`],
    [],
    [
      'No',
      'Tanggal Pengajuan',
      'Nama Outlet',
      'Jenis Outlet',
      'Nama Pemilik / PIC',
      'No. HP / WA',
      'Area / Wilayah',
      'Sub Area',
      'Alamat Lengkap',
      'Potensi Order',
      'Mengisi Form',
      'KTP',
      'NPWP',
      'SIUP (Opsional)',
      'Status Pendaftaran',
      'Sales / Pembuat',
      'Atasan Langsung',
      'Catatan Lapangan',
      'Koordinat GPS',
      'Terakhir Diperbarui',
    ],
  ];

  if (safeList.length === 0) {
    sheetAoa.push([
      1,
      '-',
      'Belum ada data Outlet NOO dalam cakupan hirarki Anda',
      '-',
      '-',
      '-',
      '-',
      '-',
      '-',
      '-',
      '-',
      '-',
      '-',
      '-',
      '-',
      '-',
      '-',
      '-',
      '-',
      '-',
    ]);
  } else {
    safeList.forEach((o, idx) => {
      const gpsText =
        o.lat !== null && o.lng !== null && Number.isFinite(o.lat) && Number.isFinite(o.lng)
          ? `${Number(o.lat).toFixed(6)}, ${Number(o.lng).toFixed(6)}`
          : '-';
      const regLabel =
        NOO_REGISTRATION_STATUS_LABELS[
          o.registrationStatus === 'telah_disetujui'
            ? 'telah_disetujui'
            : 'sedang_proses_registrasi'
        ];
      sheetAoa.push([
        idx + 1,
        formatDateKeyIndo(o.dateKey || ''),
        safeText(o.outletName),
        safeText(o.outletType),
        safeText(o.outletOwner),
        safeText(o.outletPhone),
        safeText(o.areaName),
        safeText(o.subAreaName),
        safeText(o.outletAddress),
        safeText(o.outletPotential),
        o.formFilled ? 'Sudah' : 'Belum',
        o.ktpCompleted ? 'Sudah' : 'Belum',
        o.npwpCompleted ? 'Sudah' : 'Belum',
        o.siupCompleted ? 'Sudah' : 'Belum',
        regLabel,
        safeText(o.createdByName),
        safeText(o.createdByLeaderName || '-'),
        safeText(o.fieldNotes || o.notes),
        gpsText,
        o.updatedByName
          ? safeText(`${o.updatedByName} (${formatTimeWibClient(o.updatedAt)})`)
          : formatTimeWibClient(o.updatedAt || o.createdAt),
      ]);
    });
  }

  const ws = XLSX.utils.aoa_to_sheet(sheetAoa);
  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 19 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 19 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: 19 } },
  ];
  ws['!cols'] = [
    { wch: 5 },
    { wch: 15 },
    { wch: 24 },
    { wch: 16 },
    { wch: 18 },
    { wch: 15 },
    { wch: 16 },
    { wch: 15 },
    { wch: 28 },
    { wch: 16 },
    { wch: 12 },
    { wch: 10 },
    { wch: 10 },
    { wch: 14 },
    { wch: 24 },
    { wch: 20 },
    { wch: 18 },
    { wch: 26 },
    { wch: 22 },
    { wch: 22 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Outlet_NOO');

  const dateTag = startDate && endDate ? `${startDate}_sd_${endDate}` : new Date().toISOString().slice(0, 10);
  const filename = `Data_Outlet_NOO_${dateTag}.xlsx`;
  return triggerXlsxDownload(wb, filename);
}

export function downloadNooOutletsCsv(params: {
  outlets: NooOutlet[];
  startDate?: string;
  endDate?: string;
}): string {
  const { outlets = [], startDate = '', endDate = '' } = params;
  const safeList = Array.isArray(outlets) ? outlets : [];

  const headers = [
    'No',
    'Tanggal Pengajuan',
    'Nama Outlet',
    'Jenis Outlet',
    'Nama Pemilik / PIC',
    'No. HP / WA',
    'Area / Wilayah',
    'Sub Area',
    'Alamat Lengkap',
    'Potensi Order',
    'Mengisi Form',
    'KTP',
    'NPWP',
    'SIUP (Opsional)',
    'Status Pendaftaran',
    'Sales / Pembuat',
    'Atasan Langsung',
    'Catatan Lapangan',
    'Latitude',
    'Longitude',
    'Terakhir Diperbarui Oleh',
  ];

  const lines: string[] = [headers.map(escapeCsvCell).join(',')];
  safeList.forEach((o, idx) => {
    const regLabel =
      NOO_REGISTRATION_STATUS_LABELS[
        o.registrationStatus === 'telah_disetujui'
          ? 'telah_disetujui'
          : 'sedang_proses_registrasi'
      ];
    lines.push(
      [
        idx + 1,
        o.dateKey || '',
        o.outletName || '',
        o.outletType || '',
        o.outletOwner || '',
        o.outletPhone || '',
        o.areaName || '',
        o.subAreaName || '',
        o.outletAddress || '',
        o.outletPotential || '',
        o.formFilled ? 'Sudah' : 'Belum',
        o.ktpCompleted ? 'Sudah' : 'Belum',
        o.npwpCompleted ? 'Sudah' : 'Belum',
        o.siupCompleted ? 'Sudah' : 'Belum',
        regLabel,
        o.createdByName || '',
        o.createdByLeaderName || '',
        o.fieldNotes || o.notes || '',
        o.lat !== null && o.lat !== undefined ? String(o.lat) : '',
        o.lng !== null && o.lng !== undefined ? String(o.lng) : '',
        o.updatedByName || '',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  });

  const csvContent = '\uFEFF' + lines.join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const dateTag = startDate && endDate ? `${startDate}_sd_${endDate}` : new Date().toISOString().slice(0, 10);
  const filename = `Data_Outlet_NOO_${dateTag}.csv`;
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

function slugFilenamePart(val: string, fallback: string): string {
  const cleaned = String(val || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return cleaned || fallback;
}

function formatRupiahPlain(n: number): string {
  return `Rp ${Math.round(safeNum(n)).toLocaleString('id-ID')}`;
}

function formatPeriodLabelForModal(startDate: string, endDate: string, allTime: boolean): string {
  if (allTime || !startDate) return 'Semua Waktu';
  if (!endDate || startDate === endDate) return formatDateKeyIndo(startDate);
  return `${formatDateKeyIndo(startDate)} s.d. ${formatDateKeyIndo(endDate)}`;
}

function triggerCsvDownload(csvLines: string[], filename: string): string {
  const csvContent = '\uFEFF' + csvLines.join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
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

export function downloadStoreDetailExcel(data: StoreDetailResponse): string {
  const { profile, summary, activities } = data;
  const periodLabel = formatPeriodLabelForModal(data.startDate, data.endDate, data.allTime);
  const sortLabel = data.sortOrder === 'asc' ? 'Terlama ke Terbaru' : 'Terbaru ke Terlama';

  // Sheet 1: Profil & Ringkasan Toko
  const profileAoa: Array<Array<string | number>> = [
    ['DETAIL TOKO & RINGKASAN TRANSAKSI — CV. PANGAN BERKAH SENTOSA'],
    [`Periode: ${periodLabel}  |  Urutan: ${sortLabel}  |  Cakupan: ${data.scopeDescription}`],
    [],
    ['Field', 'Informasi'],
    ['Nama Toko / Outlet', safeText(profile.storeName)],
    ['Kode Customer', safeText(profile.customerCode)],
    ['Jenis / Kategori', safeText(profile.categoryLabel)],
    ['Pemilik / PIC', safeText(profile.ownerName)],
    ['No. HP / WhatsApp', safeText(profile.phone)],
    ['Area / Wilayah', safeText(profile.areaName)],
    ['Sub Area', safeText(profile.subAreaName)],
    ['Alamat', safeText(profile.address)],
    [
      'Koordinat GPS',
      profile.lat !== null && profile.lng !== null
        ? `${Number(profile.lat).toFixed(6)}, ${Number(profile.lng).toFixed(6)}`
        : '-',
    ],
  ];

  if (profile.nooInfo) {
    profileAoa.push(
      [
        'Status Registrasi NOO',
        NOO_REGISTRATION_STATUS_LABELS[profile.nooInfo.registrationStatus] ||
          profile.nooInfo.registrationStatus,
      ],
      ['NOO — Mengisi Form', profile.nooInfo.formFilled ? 'Sudah' : 'Belum'],
      ['NOO — KTP', profile.nooInfo.ktpCompleted ? 'Sudah' : 'Belum'],
      ['NOO — NPWP', profile.nooInfo.npwpCompleted ? 'Sudah' : 'Belum'],
      ['NOO — SIUP (Opsional)', profile.nooInfo.siupCompleted ? 'Sudah' : 'Belum'],
      ['NOO — Sales / Pembuat', safeText(profile.nooInfo.createdByName)]
    );
  }

  profileAoa.push(
    [],
    ['RINGKASAN PERFORMA TOKO', 'Nilai'],
    ['Total Kunjungan / Aktivitas', safeNum(summary.totalVisits)],
    ['Total Transaksi', safeNum(summary.totalTransactions)],
    ['Total Omzet (Rp)', safeNum(summary.totalAmount)],
    ['Sell In Omzet (Rp)', safeNum(summary.sellInAmount)],
    ['Sell Out Omzet (Rp)', safeNum(summary.sellOutAmount)],
    ['Total Qty (pack)', safeNum(summary.totalQty)],
    ['Total Tonase (kg)', safeNum(summary.totalWeightKg)],
    ['Total Tonase (ton)', safeNum(summary.totalWeightTons)],
    ['Jumlah PO', safeNum(summary.poCount)],
    ['Total Nilai PO (Rp)', safeNum(summary.poAmount)],
    ['Jumlah Penawaran', safeNum(summary.offerCount)],
    ['Jumlah Laporan Harian', safeNum(summary.dailyReportCount)],
    ['Jumlah Penagihan Kolektor', safeNum(summary.collectionCount)],
    ['Total Tertagih (Rp)', safeNum(summary.totalCollectedAmount)],
    ['Total Sisa Tagihan (Rp)', safeNum(summary.totalRemainingAmount)]
  );

  const ws1 = XLSX.utils.aoa_to_sheet(profileAoa);
  ws1['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 1 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 1 } },
  ];
  ws1['!cols'] = [{ wch: 28 }, { wch: 50 }];

  // Sheet 2: Rincian Aktivitas & Transaksi
  const actAoa: Array<Array<string | number>> = [
    [`RINCIAN AKTIVITAS & TRANSAKSI — ${safeText(profile.storeName)}`],
    [`Periode: ${periodLabel}  |  Urutan: ${sortLabel}`],
    [],
    [
      'No',
      'Tanggal',
      'Jam (WIB)',
      'Jenis Laporan / Aktivitas',
      'Karyawan',
      'Status',
      'Jenis Transaksi',
      'Qty (pack)',
      'Tonase (kg)',
      'Nominal (Rp)',
      'Ringkasan Item Produk',
      'Catatan Lapangan',
    ],
  ];

  if (activities.length === 0) {
    actAoa.push([1, '-', '-', 'Belum ada transaksi/aktivitas pada periode ini', '-', '-', '-', 0, 0, 0, '-', '-']);
  } else {
    activities.forEach((act, idx) => {
      const itemsText =
        act.items.length > 0
          ? act.items.map((it) => `${it.productName} (${it.orderQtyText} = ${formatRupiahPlain(it.subtotal)})`).join('; ')
          : '-';
      actAoa.push([
        idx + 1,
        formatDateKeyIndo(act.dateKey || ''),
        formatTimeWibClient(act.timestamp),
        safeText(act.sourceLabel),
        safeText(act.userName),
        safeText(act.statusLabel),
        act.transactionType === 'sell_out'
          ? 'SELL OUT'
          : act.transactionType === 'sell_in'
          ? 'SELL IN'
          : act.transactionType === 'mixed'
          ? 'CAMPURAN'
          : '-',
        safeNum(act.totalQty),
        safeNum(act.totalWeightKg),
        safeNum(act.totalAmount),
        safeText(itemsText),
        safeText(act.notes),
      ]);
    });
  }

  const ws2 = XLSX.utils.aoa_to_sheet(actAoa);
  ws2['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 11 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 11 } },
  ];
  ws2['!cols'] = [
    { wch: 5 },
    { wch: 13 },
    { wch: 11 },
    { wch: 22 },
    { wch: 20 },
    { wch: 18 },
    { wch: 14 },
    { wch: 12 },
    { wch: 13 },
    { wch: 16 },
    { wch: 36 },
    { wch: 28 },
  ];

  // Sheet 3: Rincian Item Produk
  const itemAoa: Array<Array<string | number>> = [
    [`RINCIAN ITEM PRODUK — ${safeText(profile.storeName)}`],
    [`Periode: ${periodLabel}`],
    [],
    [
      'No',
      'Tanggal',
      'Jam (WIB)',
      'Sumber',
      'Karyawan',
      'Jenis Transaksi',
      'SKU',
      'Nama Produk',
      'Qty Order',
      'Qty (pack)',
      'Harga/Pack (Rp)',
      'Subtotal (Rp)',
      'Tonase (kg)',
    ],
  ];

  let itemIdx = 0;
  for (const act of activities) {
    for (const it of act.items) {
      itemIdx += 1;
      itemAoa.push([
        itemIdx,
        formatDateKeyIndo(act.dateKey || ''),
        formatTimeWibClient(act.timestamp),
        safeText(act.sourceLabel),
        safeText(act.userName),
        it.transactionType === 'sell_out' ? 'SELL OUT' : 'SELL IN',
        safeText(it.sku),
        safeText(it.productName),
        safeText(it.orderQtyText),
        safeNum(it.packQty),
        safeNum(it.unitPrice),
        safeNum(it.subtotal),
        safeNum(it.weightKg),
      ]);
    }
  }
  if (itemIdx === 0) {
    itemAoa.push([1, '-', '-', '-', '-', '-', '-', 'Belum ada item produk pada periode ini', '-', 0, 0, 0, 0]);
  }

  const ws3 = XLSX.utils.aoa_to_sheet(itemAoa);
  ws3['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 12 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 12 } },
  ];
  ws3['!cols'] = [
    { wch: 5 },
    { wch: 13 },
    { wch: 11 },
    { wch: 18 },
    { wch: 20 },
    { wch: 14 },
    { wch: 14 },
    { wch: 26 },
    { wch: 16 },
    { wch: 12 },
    { wch: 15 },
    { wch: 16 },
    { wch: 13 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws1, 'Profil_Toko');
  XLSX.utils.book_append_sheet(wb, ws2, 'Rincian_Aktivitas');
  XLSX.utils.book_append_sheet(wb, ws3, 'Rincian_Produk');

  const storeSlug = slugFilenamePart(profile.storeName, 'Toko');
  const dateTag = data.allTime ? 'Semua_Waktu' : `${data.startDate}_sd_${data.endDate || data.startDate}`;
  return triggerXlsxDownload(wb, `Detail_Toko_${storeSlug}_${dateTag}.xlsx`);
}

export function downloadStoreDetailCsv(data: StoreDetailResponse): string {
  const { profile, activities } = data;
  const headers = [
    'No',
    'Nama Toko',
    'Tanggal',
    'Jam (WIB)',
    'Jenis Aktivitas',
    'Karyawan',
    'Status',
    'Jenis Transaksi',
    'Produk',
    'Qty Order',
    'Qty (pack)',
    'Harga/Pack (Rp)',
    'Nominal / Subtotal (Rp)',
    'Tonase (kg)',
    'Catatan',
  ];
  const lines: string[] = [headers.map(escapeCsvCell).join(',')];
  let rowNo = 0;

  for (const act of activities) {
    if (act.items.length > 0) {
      for (const it of act.items) {
        rowNo += 1;
        lines.push(
          [
            rowNo,
            profile.storeName,
            act.dateKey || '',
            formatTimeWibClient(act.timestamp),
            act.sourceLabel,
            act.userName,
            act.statusLabel,
            it.transactionType === 'sell_out' ? 'SELL OUT' : 'SELL IN',
            it.productName,
            it.orderQtyText,
            it.packQty,
            it.unitPrice,
            it.subtotal,
            it.weightKg,
            act.notes,
          ]
            .map(escapeCsvCell)
            .join(',')
        );
      }
    } else {
      rowNo += 1;
      lines.push(
        [
          rowNo,
          profile.storeName,
          act.dateKey || '',
          formatTimeWibClient(act.timestamp),
          act.sourceLabel,
          act.userName,
          act.statusLabel,
          act.transactionType || '-',
          '-',
          '-',
          act.totalQty,
          0,
          act.totalAmount,
          act.totalWeightKg,
          act.notes,
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    }
  }

  const storeSlug = slugFilenamePart(profile.storeName, 'Toko');
  const dateTag = data.allTime ? 'Semua_Waktu' : `${data.startDate}_sd_${data.endDate || data.startDate}`;
  return triggerCsvDownload(lines, `Detail_Toko_${storeSlug}_${dateTag}.csv`);
}

export function buildStoreDetailSummaryText(data: StoreDetailResponse): string {
  const { profile, summary, activities } = data;
  const periodLabel = formatPeriodLabelForModal(data.startDate, data.endDate, data.allTime);
  const lines: string[] = [
    `*DETAIL TOKO / OUTLET — ${profile.storeName}*`,
    `Periode: ${periodLabel}`,
    `Kategori: ${profile.categoryLabel}`,
  ];
  if (profile.customerCode) lines.push(`Kode: ${profile.customerCode}`);
  if (profile.ownerName) lines.push(`Pemilik/PIC: ${profile.ownerName}`);
  if (profile.phone) lines.push(`HP/WA: ${profile.phone}`);
  if (profile.areaName && profile.areaName !== '-') {
    lines.push(`Area: ${profile.areaName}${profile.subAreaName ? ` › ${profile.subAreaName}` : ''}`);
  }
  if (profile.address) lines.push(`Alamat: ${profile.address}`);
  if (profile.lat !== null && profile.lng !== null) {
    lines.push(`GPS: https://www.google.com/maps?q=${profile.lat},${profile.lng}`);
  }

  if (profile.nooInfo) {
    const regLabel = NOO_REGISTRATION_STATUS_LABELS[profile.nooInfo.registrationStatus];
    lines.push(
      '',
      `*Status NOO:* ${regLabel}`,
      `Berkas: Form (${profile.nooInfo.formFilled ? '✓' : '✗'}) · KTP (${profile.nooInfo.ktpCompleted ? '✓' : '✗'}) · NPWP (${profile.nooInfo.npwpCompleted ? '✓' : '✗'}) · SIUP Ops (${profile.nooInfo.siupCompleted ? '✓' : '✗'})`
    );
  }

  lines.push(
    '',
    '*Ringkasan Transaksi & Aktivitas:*',
    `- Total Omzet: ${formatRupiahPlain(summary.totalAmount)}`,
    `- Sell In: ${formatRupiahPlain(summary.sellInAmount)} (${summary.sellInQty} pack) | Sell Out: ${formatRupiahPlain(summary.sellOutAmount)} (${summary.sellOutQty} pack)`,
    `- Total Qty & Tonase: ${summary.totalQty} pack · ${summary.totalWeightKg.toFixed(2)} kg (${summary.totalWeightTons.toFixed(3)} ton)`,
    `- Kunjungan/Aktivitas: ${summary.totalVisits} · PO: ${summary.poCount} · Penawaran: ${summary.offerCount} · Laporan Harian: ${summary.dailyReportCount}`
  );
  if (summary.collectionCount > 0) {
    lines.push(
      `- Penagihan Kolektor (${summary.collectionCount}x): Tertagih ${formatRupiahPlain(summary.totalCollectedAmount)}`
    );
  }

  if (activities.length > 0) {
    lines.push('', `*Rincian Aktivitas (${activities.length}):*`);
    activities.slice(0, 20).forEach((act, idx) => {
      const dateTxt = `${formatDateKeyIndo(act.dateKey || '')} ${formatTimeWibClient(act.timestamp)}`;
      const nominalTxt = act.totalAmount > 0 ? ` — ${formatRupiahPlain(act.totalAmount)}` : '';
      lines.push(`${idx + 1}. [${dateTxt}] ${act.sourceLabel} (${act.userName})${nominalTxt}`);
      if (act.items.length > 0) {
        act.items.forEach((it) => {
          lines.push(`   • ${it.productName} | ${it.orderQtyText} | ${formatRupiahPlain(it.subtotal)}`);
        });
      }
      if (act.notes) {
        lines.push(`   Catatan: ${act.notes}`);
      }
    });
    if (activities.length > 20) {
      lines.push(`... dan ${activities.length - 20} aktivitas lainnya.`);
    }
  }

  return lines.join('\n');
}

export function downloadEmployeeRecapExcel(data: EmployeeRecapResponse): string {
  const { employee, summary, activities } = data;
  const periodLabel = formatPeriodLabelForModal(data.startDate, data.endDate, data.allTime);
  const sortLabel = data.sortOrder === 'asc' ? 'Terlama ke Terbaru' : 'Terbaru ke Terlama';

  // Sheet 1: Ringkasan Karyawan
  const summaryAoa: Array<Array<string | number>> = [
    ['REKAPAN KEGIATAN & PERFORMA KARYAWAN — CV. PANGAN BERKAH SENTOSA'],
    [`Periode: ${periodLabel}  |  Urutan: ${sortLabel}`],
    [],
    ['Profil Karyawan', 'Informasi'],
    ['Nama Karyawan', safeText(employee.fullName)],
    ['Jabatan / Peran', safeText(employee.role)],
    ['Kategori Lapangan', safeText(employee.employeeCategory)],
    ['No. HP / WhatsApp', safeText(employee.phone)],
    ['Area / Wilayah', safeText(employee.areaName)],
    ['Sub Area', safeText(employee.subAreaName)],
    ['Atasan Langsung', safeText(employee.leaderName || '-')],
    [],
    ['RINGKASAN PERFORMA & KEHADIRAN', 'Nilai'],
    ['Total Aktivitas Tercatat', safeNum(summary.totalActivities)],
    ['Total Omzet (Rp)', safeNum(summary.totalAmount)],
    ['Sell In Omzet (Rp)', safeNum(summary.sellInAmount)],
    ['Sell In Qty (pack)', safeNum(summary.sellInQty)],
    ['Sell Out Omzet (Rp)', safeNum(summary.sellOutAmount)],
    ['Sell Out Qty (pack)', safeNum(summary.sellOutQty)],
    ['Total Qty (pack)', safeNum(summary.totalQty)],
    ['Total Tonase (kg)', safeNum(summary.totalWeightKg)],
    ['Total Tonase (ton)', safeNum(summary.totalWeightTons)],
    ['Jumlah PO', safeNum(summary.poCount)],
    ['Total Nilai PO (Rp)', safeNum(summary.poAmount)],
    ['Jumlah Penawaran', safeNum(summary.offerCount)],
    ['Jumlah NOO', safeNum(summary.nooCount)],
    ['Jumlah Laporan Harian', safeNum(summary.dailyReportCount)],
    ['Jumlah Penagihan Kolektor', safeNum(summary.collectionCount)],
    ['Total Tertagih Kolektor (Rp)', safeNum(summary.totalCollectedAmount)],
    ['Hari Hadir / Aktif', safeNum(summary.daysHadir)],
    ['Hari Libur', safeNum(summary.daysLibur)],
    ['Hari Sakit', safeNum(summary.daysSakit)],
    ['Hari Izin', safeNum(summary.daysIzin)],
    ['Hari Cuti', safeNum(summary.daysCuti)],
  ];

  const ws1 = XLSX.utils.aoa_to_sheet(summaryAoa);
  ws1['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 1 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 1 } },
  ];
  ws1['!cols'] = [{ wch: 30 }, { wch: 44 }];

  // Sheet 2: Log Kronologis Aktivitas
  const logAoa: Array<Array<string | number>> = [
    [`LOG AKTIVITAS KARYAWAN — ${safeText(employee.fullName)}`],
    [`Periode: ${periodLabel}  |  Urutan: ${sortLabel}`],
    [],
    [
      'No',
      'Tanggal',
      'Jam (WIB)',
      'Jenis Aktivitas',
      'Toko / Outlet / Klien',
      'Status',
      'Jenis Transaksi',
      'Qty (pack)',
      'Tonase (kg)',
      'Nominal (Rp)',
      'Ringkasan Item Produk',
      'Catatan',
    ],
  ];

  if (activities.length === 0) {
    logAoa.push([1, '-', '-', 'Belum ada aktivitas pada periode ini', '-', '-', '-', 0, 0, 0, '-', '-']);
  } else {
    activities.forEach((act, idx) => {
      const itemsText =
        act.items.length > 0
          ? act.items.map((it) => `${it.productName} (${it.orderQtyText} = ${formatRupiahPlain(it.subtotal)})`).join('; ')
          : '-';
      logAoa.push([
        idx + 1,
        formatDateKeyIndo(act.dateKey || ''),
        formatTimeWibClient(act.timestamp),
        safeText(act.sourceLabel),
        safeText(act.storeName),
        safeText(act.statusLabel),
        act.transactionType === 'sell_out'
          ? 'SELL OUT'
          : act.transactionType === 'sell_in'
          ? 'SELL IN'
          : act.transactionType === 'mixed'
          ? 'CAMPURAN'
          : '-',
        safeNum(act.totalQty),
        safeNum(act.totalWeightKg),
        safeNum(act.totalAmount),
        safeText(itemsText),
        safeText(act.notes),
      ]);
    });
  }

  const ws2 = XLSX.utils.aoa_to_sheet(logAoa);
  ws2['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 11 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 11 } },
  ];
  ws2['!cols'] = [
    { wch: 5 },
    { wch: 13 },
    { wch: 11 },
    { wch: 22 },
    { wch: 24 },
    { wch: 18 },
    { wch: 14 },
    { wch: 12 },
    { wch: 13 },
    { wch: 16 },
    { wch: 36 },
    { wch: 28 },
  ];

  // Sheet 3: Rincian Produk
  const prodAoa: Array<Array<string | number>> = [
    [`RINCIAN ITEM PRODUK — ${safeText(employee.fullName)}`],
    [`Periode: ${periodLabel}`],
    [],
    [
      'No',
      'Tanggal',
      'Jam (WIB)',
      'Sumber',
      'Toko / Outlet',
      'Jenis Transaksi',
      'SKU',
      'Nama Produk',
      'Qty Order',
      'Qty (pack)',
      'Harga/Pack (Rp)',
      'Subtotal (Rp)',
      'Tonase (kg)',
    ],
  ];
  let itemNo = 0;
  for (const act of activities) {
    for (const it of act.items) {
      itemNo += 1;
      prodAoa.push([
        itemNo,
        formatDateKeyIndo(act.dateKey || ''),
        formatTimeWibClient(act.timestamp),
        safeText(act.sourceLabel),
        safeText(act.storeName),
        it.transactionType === 'sell_out' ? 'SELL OUT' : 'SELL IN',
        safeText(it.sku),
        safeText(it.productName),
        safeText(it.orderQtyText),
        safeNum(it.packQty),
        safeNum(it.unitPrice),
        safeNum(it.subtotal),
        safeNum(it.weightKg),
      ]);
    }
  }
  if (itemNo === 0) {
    prodAoa.push([1, '-', '-', '-', '-', '-', '-', 'Belum ada item produk pada periode ini', '-', 0, 0, 0, 0]);
  }

  const ws3 = XLSX.utils.aoa_to_sheet(prodAoa);
  ws3['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 12 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 12 } },
  ];
  ws3['!cols'] = [
    { wch: 5 },
    { wch: 13 },
    { wch: 11 },
    { wch: 18 },
    { wch: 24 },
    { wch: 14 },
    { wch: 14 },
    { wch: 26 },
    { wch: 16 },
    { wch: 12 },
    { wch: 15 },
    { wch: 16 },
    { wch: 13 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws1, 'Ringkasan_Karyawan');
  XLSX.utils.book_append_sheet(wb, ws2, 'Log_Aktivitas');
  XLSX.utils.book_append_sheet(wb, ws3, 'Rincian_Produk');

  const empSlug = slugFilenamePart(employee.fullName, 'Karyawan');
  const dateTag = data.allTime ? 'Semua_Waktu' : `${data.startDate}_sd_${data.endDate || data.startDate}`;
  return triggerXlsxDownload(wb, `Rekap_Karyawan_${empSlug}_${dateTag}.xlsx`);
}

export function downloadEmployeeRecapCsv(data: EmployeeRecapResponse): string {
  const { employee, activities } = data;
  const headers = [
    'No',
    'Nama Karyawan',
    'Tanggal',
    'Jam (WIB)',
    'Jenis Aktivitas',
    'Toko / Outlet',
    'Status',
    'Jenis Transaksi',
    'Produk',
    'Qty Order',
    'Qty (pack)',
    'Nominal / Subtotal (Rp)',
    'Tonase (kg)',
    'Catatan',
  ];
  const lines: string[] = [headers.map(escapeCsvCell).join(',')];
  let rowNo = 0;

  for (const act of activities) {
    if (act.items.length > 0) {
      for (const it of act.items) {
        rowNo += 1;
        lines.push(
          [
            rowNo,
            employee.fullName,
            act.dateKey || '',
            formatTimeWibClient(act.timestamp),
            act.sourceLabel,
            act.storeName,
            act.statusLabel,
            it.transactionType === 'sell_out' ? 'SELL OUT' : 'SELL IN',
            it.productName,
            it.orderQtyText,
            it.packQty,
            it.subtotal,
            it.weightKg,
            act.notes,
          ]
            .map(escapeCsvCell)
            .join(',')
        );
      }
    } else {
      rowNo += 1;
      lines.push(
        [
          rowNo,
          employee.fullName,
          act.dateKey || '',
          formatTimeWibClient(act.timestamp),
          act.sourceLabel,
          act.storeName,
          act.statusLabel,
          act.transactionType || '-',
          '-',
          '-',
          act.totalQty,
          act.totalAmount,
          act.totalWeightKg,
          act.notes,
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    }
  }

  const empSlug = slugFilenamePart(employee.fullName, 'Karyawan');
  const dateTag = data.allTime ? 'Semua_Waktu' : `${data.startDate}_sd_${data.endDate || data.startDate}`;
  return triggerCsvDownload(lines, `Rekap_Karyawan_${empSlug}_${dateTag}.csv`);
}

export function buildEmployeeRecapSummaryText(data: EmployeeRecapResponse): string {
  const { employee, summary, activities } = data;
  const periodLabel = formatPeriodLabelForModal(data.startDate, data.endDate, data.allTime);
  const lines: string[] = [
    `*REKAPAN KEGIATAN KARYAWAN — ${employee.fullName}*`,
    `Periode: ${periodLabel}`,
    `Jabatan/Kategori: ${employee.employeeCategory} (${employee.role})`,
    `Area: ${employee.areaName || '-'}${employee.subAreaName ? ` › ${employee.subAreaName}` : ''}`,
  ];
  if (employee.leaderName) lines.push(`Atasan: ${employee.leaderName}`);

  lines.push(
    '',
    '*Ringkasan Performa:*',
    `- Total Omzet: ${formatRupiahPlain(summary.totalAmount)}`,
    `- Sell In: ${formatRupiahPlain(summary.sellInAmount)} (${summary.sellInQty} pack) | Sell Out: ${formatRupiahPlain(summary.sellOutAmount)} (${summary.sellOutQty} pack)`,
    `- Total Qty & Tonase: ${summary.totalQty} pack · ${summary.totalWeightKg.toFixed(2)} kg (${summary.totalWeightTons.toFixed(3)} ton)`,
    `- PO: ${summary.poCount} (${formatRupiahPlain(summary.poAmount)}) · Penawaran: ${summary.offerCount} · NOO: ${summary.nooCount} · Laporan Harian: ${summary.dailyReportCount}`
  );
  if (summary.collectionCount > 0) {
    lines.push(
      `- Penagihan Kolektor (${summary.collectionCount}x): ${formatRupiahPlain(summary.totalCollectedAmount)}`
    );
  }
  lines.push(
    '',
    '*Ringkasan Kehadiran:*',
    `Hadir: ${summary.daysHadir} hr · Libur: ${summary.daysLibur} hr · Sakit: ${summary.daysSakit} hr · Izin: ${summary.daysIzin} hr · Cuti: ${summary.daysCuti} hr`
  );

  if (activities.length > 0) {
    lines.push('', `*Log Aktivitas (${activities.length}):*`);
    activities.slice(0, 20).forEach((act, idx) => {
      const dateTxt = `${formatDateKeyIndo(act.dateKey || '')} ${formatTimeWibClient(act.timestamp)}`;
      const storeTxt = act.storeName ? ` · ${act.storeName}` : '';
      const nominalTxt = act.totalAmount > 0 ? ` — ${formatRupiahPlain(act.totalAmount)}` : '';
      lines.push(`${idx + 1}. [${dateTxt}] ${act.sourceLabel}${storeTxt}${nominalTxt}`);
      if (act.notes) lines.push(`   Catatan: ${act.notes}`);
    });
    if (activities.length > 20) {
      lines.push(`... dan ${activities.length - 20} aktivitas lainnya.`);
    }
  }

  return lines.join('\n');
}

