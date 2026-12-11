import * as XLSX from 'xlsx';
import { sanitizeSpreadsheetCell, formatDateKeyIndo, formatTimeWibClient, gramsToKg, gramsToTons } from './supabaseHelpers';

export function downloadMonitoringExcel(params: {
  startDate: string;
  endDate: string;
  areaLabel: string;
  txFilter: string;
  txRows: any[];
  empSummaries: any[];
  storeSummaryRows: any[];
}) {
  const { startDate, endDate, areaLabel, txFilter, txRows, empSummaries, storeSummaryRows } = params;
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

  const sheet1Aoa: Array<Array<string | number>> = [
    ['REKAP PENJUALAN SELL IN & SELL OUT — CV. PANGAN BERKAH SENTOSA'],
    [`Periode: ${formatDateKeyIndo(startDate)} s.d. ${formatDateKeyIndo(endDate)}`],
    [`Area/Wilayah: ${areaLabel}  |  Filter Jenis Transaksi: ${txFilterLabel}  |  Dicetak: ${printedAtWib}`],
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
    ...empSummaries.map((e, idx) => [
      idx + 1,
      sanitizeSpreadsheetCell(e.userName),
      sanitizeSpreadsheetCell(e.employeeCategory),
      sanitizeSpreadsheetCell(e.areaName),
      sanitizeSpreadsheetCell(e.subAreaName || '-'),
      e.sellInQty || 0,
      gramsToKg(e.sellInGrams || 0),
      gramsToTons(e.sellInGrams || 0),
      e.sellInAmount || 0,
      e.sellOutQty || 0,
      gramsToKg(e.sellOutGrams || 0),
      gramsToTons(e.sellOutGrams || 0),
      e.sellOutAmount || 0,
      (e.sellInAmount || 0) + (e.sellOutAmount || 0),
      gramsToTons((e.sellInGrams || 0) + (e.sellOutGrams || 0)),
    ]),
  ];

  const ws1 = XLSX.utils.aoa_to_sheet(sheet1Aoa);
  ws1['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 14 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 14 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: 14 } },
  ];

  const sheet2Aoa: Array<Array<string | number>> = [
    ['RINCIAN TRANSAKSI PENJUALAN (SELL IN / SELL OUT) — CV. PANGAN BERKAH SENTOSA'],
    [`Periode: ${formatDateKeyIndo(startDate)} s.d. ${formatDateKeyIndo(endDate)}`],
    [`Area/Wilayah: ${areaLabel}  |  Filter Jenis Transaksi: ${txFilterLabel}`],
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
    ...txRows.map((r, idx) => [
      idx + 1,
      formatDateKeyIndo(r.dateKey),
      formatTimeWibClient(r.reportedAt),
      sanitizeSpreadsheetCell(r.userName),
      sanitizeSpreadsheetCell(r.employeeCategory),
      sanitizeSpreadsheetCell(r.areaName),
      sanitizeSpreadsheetCell(r.subAreaName || '-'),
      r.transactionType === 'sell_in' ? 'SELL IN' : 'SELL OUT',
      sanitizeSpreadsheetCell(r.sourceLabel),
      sanitizeSpreadsheetCell(r.clientName),
      sanitizeSpreadsheetCell(r.sku),
      sanitizeSpreadsheetCell(r.productName),
      sanitizeSpreadsheetCell(r.orderQtyText),
      r.packQty,
      gramsToKg(r.weightGrams),
      gramsToTons(r.weightGrams),
      r.totalAmount,
      sanitizeSpreadsheetCell(r.notes || '-'),
    ]),
  ];

  const ws2 = XLSX.utils.aoa_to_sheet(sheet2Aoa);
  ws2['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 17 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 17 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: 17 } },
  ];

  const sheet3Aoa: Array<Array<string | number>> = [
    ['REKAP PER TOKO / CUSTOMER / OUTLET — CV. PANGAN BERKAH SENTOSA'],
    [`Periode: ${formatDateKeyIndo(startDate)} s.d. ${formatDateKeyIndo(endDate)}`],
    [`Area/Wilayah: ${areaLabel}  |  Filter Jenis Transaksi: ${txFilterLabel}`],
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
    ...storeSummaryRows.map((st, idx) => [
      idx + 1,
      sanitizeSpreadsheetCell(st.customerCode || '-'),
      sanitizeSpreadsheetCell(st.storeName),
      sanitizeSpreadsheetCell(st.areaName || '-'),
      sanitizeSpreadsheetCell(st.subAreaName || '-'),
      st.visitCount,
      st.lastVisitAt ? `${formatDateKeyIndo(st.lastVisitDateKey || '')} ${formatTimeWibClient(st.lastVisitAt)}` : '-',
      sanitizeSpreadsheetCell(
        st.handledByUsers
          ?.map((u: any) => `${u.fullName} (${u.employeeCategory})`)
          .join(', ') || '-'
      ),
      st.sellIn?.amount || 0,
      st.sellOut?.amount || 0,
      st.totalAmount || 0,
      st.totalCtnOrderQty || 0,
      st.totalPackOrderQty || 0,
      st.totalPackQty || 0,
      st.totalWeightKg || 0,
      st.totalWeightTons || 0,
      st.totalInvoiceAmount || 0,
      st.totalCollectedAmount || 0,
      st.totalRemainingAmount || 0,
      sanitizeSpreadsheetCell(st.latestPaymentStatus || '-'),
    ]),
  ];

  const ws3 = XLSX.utils.aoa_to_sheet(sheet3Aoa);
  ws3['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 19 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 19 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: 19 } },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws1, 'Rekap Sell In & Out');
  XLSX.utils.book_append_sheet(wb, ws2, 'Rincian Transaksi');
  XLSX.utils.book_append_sheet(wb, ws3, 'Rekap Per Toko');

  const txTag = txFilter === 'sell_in' ? 'SellIn' : txFilter === 'sell_out' ? 'SellOut' : 'SellIn_SellOut';
  const safeFilename = `Rekap_Penjualan_${txTag}_${startDate}_sd_${endDate}.xlsx`;
  XLSX.writeFile(wb, safeFilename);
}
