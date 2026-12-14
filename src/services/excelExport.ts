import * as XLSX from 'xlsx';
import {
  AttendanceDailyLogRow,
  AttendanceRecapSummaryRow,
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
    sheet1Aoa.push([1, 'Belum ada data karyawan pada periode ini', '-', '-', '-', 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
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

      sheet1Aoa.push([
        idx + 1,
        safeText(e?.userName),
        safeText(e?.employeeCategory),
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
    { s: { r: 0, c: 0 }, e: { r: 0, c: 14 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 14 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: 14 } },
  ];
  ws1['!cols'] = [
    { wch: 5 },
    { wch: 24 },
    { wch: 18 },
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
      sheet2Aoa.push([
        idx + 1,
        formatDateKeyIndo(r?.dateKey || ''),
        formatTimeWibClient(r?.reportedAt),
        safeText(r?.userName),
        safeText(r?.employeeCategory),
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
    { s: { r: 0, c: 0 }, e: { r: 0, c: 17 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 17 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: 17 } },
  ];
  ws2['!cols'] = [
    { wch: 5 },
    { wch: 12 },
    { wch: 11 },
    { wch: 22 },
    { wch: 18 },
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
            .map((u: any) => `${u?.fullName || ''} (${u?.employeeCategory || ''})`)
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
    ['REKAP ABSENSI & KEHADIRAN KARYAWAN — CV. PANGAN BERKAH SENTOSA'],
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
      'Libur',
      'Sakit',
      'Izin',
      'Cuti',
      'Total Tercatat',
    ],
  ];

  if (safeSummary.length === 0) {
    summaryAoa.push([1, 'Belum ada data rekap absensi pada periode ini', '-', '-', '-', '-', 0, 0, 0, 0, 0, 0]);
  } else {
    safeSummary.forEach((r, idx) => {
      const masuk = safeNum(r?.totalMasukKerja);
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
    { s: { r: 0, c: 0 }, e: { r: 0, c: 11 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 11 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: 11 } },
  ];
  ws1['!cols'] = [
    { wch: 5 },
    { wch: 24 },
    { wch: 16 },
    { wch: 18 },
    { wch: 18 },
    { wch: 18 },
    { wch: 14 },
    { wch: 10 },
    { wch: 10 },
    { wch: 10 },
    { wch: 10 },
    { wch: 15 },
  ];

  const dailyAoa: Array<Array<string | number>> = [
    ['LOG HARIAN ABSENSI & KEHADIRAN — CV. PANGAN BERKAH SENTOSA'],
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
      'Catatan',
    ],
  ];

  if (safeLogs.length === 0) {
    dailyAoa.push([1, '-', 'Belum ada log harian pada periode ini', '-', '-', '-', '-', '-', '-', '-']);
  } else {
    safeLogs.forEach((d, idx) => {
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
        safeText(d?.notes),
      ]);
    });
  }

  const ws2 = XLSX.utils.aoa_to_sheet(dailyAoa);
  ws2['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 9 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 9 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: 9 } },
  ];
  ws2['!cols'] = [
    { wch: 5 },
    { wch: 12 },
    { wch: 24 },
    { wch: 18 },
    { wch: 18 },
    { wch: 18 },
    { wch: 20 },
    { wch: 15 },
    { wch: 15 },
    { wch: 28 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws1, 'Rekap_Absensi');
  XLSX.utils.book_append_sheet(wb, ws2, 'Log_Harian');

  const filename = `Rekap_Absensi_${safeStart}_sd_${safeEnd}.xlsx`;
  return triggerXlsxDownload(wb, filename);
}
