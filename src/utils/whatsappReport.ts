import {
  AreaRecapSummaryItem,
  StoreRecapSummaryItem,
  WhatsAppDetailMode,
  WhatsAppEmployeeReportItem,
  WhatsAppGroupBy,
  WhatsAppGroupReportItem,
  WhatsAppReportResponse,
  WhatsAppStoreDetailMode,
} from '../types';
import {
  formatDateID,
  formatDateTimeWIB,
  formatRupiah,
  formatTimeWIB,
  formatWeightKg,
  formatWeightTons,
} from './format';

export function formatWaQtyText(params: {
  ctnOrderQty?: number;
  packOrderQty?: number;
  packQty?: number;
}): string {
  const ctnOrderQty = Number.isFinite(params?.ctnOrderQty) ? Number(params.ctnOrderQty) : 0;
  const packOrderQty = Number.isFinite(params?.packOrderQty) ? Number(params.packOrderQty) : 0;
  const packQty = Number.isFinite(params?.packQty) ? Number(params.packQty) : 0;
  const nf = new Intl.NumberFormat('id-ID');
  if (ctnOrderQty > 0 && packOrderQty > 0) {
    return `${nf.format(ctnOrderQty)} ctn + ${nf.format(packOrderQty)} pack (${nf.format(packQty)} pack)`;
  }
  if (ctnOrderQty > 0) {
    if (packQty > 0 && packQty !== ctnOrderQty) {
      return `${nf.format(ctnOrderQty)} ctn (${nf.format(packQty)} pack)`;
    }
    return `${nf.format(ctnOrderQty)} ctn`;
  }
  return `${nf.format(packQty)} pack`;
}

export function formatWaPct(val: number): string {
  const safe = Number.isFinite(val) ? Math.max(0, val) : 0;
  return `${new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: safe % 1 === 0 ? 0 : 1,
    maximumFractionDigits: 1,
  }).format(safe)}%`;
}

function getRecapModeLabel(
  mode: WhatsAppReportResponse['recapMode'],
  groupBy: WhatsAppGroupBy,
  storeDetailMode?: WhatsAppStoreDetailMode
): string {
  if (mode === 'area') return 'Per Area / Wilayah Kerja (Perbandingan & Rincian)';
  if (mode === 'store') {
    return storeDetailMode === 'summary'
      ? 'Per Toko / Customer / Outlet (Ringkasan Semua Toko)'
      : 'Per Toko / Customer / Outlet (Detail Per Toko)';
  }
  const groupLabel =
    groupBy === 'category' ? 'Peran/Kategori' : groupBy === 'leader' ? 'Tim Atasan' : 'Area/Wilayah';
  if (mode === 'group') return `Per Kelompok (${groupLabel})`;
  if (mode === 'person') return 'Per Orang / Karyawan';
  return `Gabungan Kelompok (${groupLabel}) & Per Orang`;
}

function getDetailModeLabel(mode: WhatsAppDetailMode): string {
  if (mode === 'attendance') return 'Berdasarkan Kehadiran Saja';
  if (mode === 'sales') return 'Berdasarkan Omzet / Penjualan Saja';
  return 'Gabungan Kehadiran & Omzet';
}

function formatPersonAttendanceLines(
  emp: WhatsAppEmployeeReportItem,
  totalDays: number,
  indent = '   '
): string[] {
  const lines: string[] = [];
  if (totalDays <= 1) {
    const statusIcon =
      emp.daysHadir > 0
        ? '✅'
        : emp.daysIzin + emp.daysSakit + emp.daysCuti > 0
        ? '📝'
        : emp.daysLibur > 0
        ? '🗓️'
        : '⚠️';
    const checkInShort = emp.firstCheckInTime ? formatTimeWIB(emp.firstCheckInTime) : '-';
    const lastActShort = emp.lastActivityTime ? formatTimeWIB(emp.lastActivityTime) : '-';
    lines.push(`${indent}• Kehadiran: ${statusIcon} ${emp.latestStatusLabel}`);
    lines.push(`${indent}• Masuk / Aktivitas Terakhir: ${checkInShort} / ${lastActShort}`);
  } else {
    const parts = [
      `Hadir ${emp.daysHadir}h`,
      `Izin ${emp.daysIzin}h`,
      `Sakit ${emp.daysSakit}h`,
      `Cuti ${emp.daysCuti}h`,
    ];
    if (emp.daysLibur > 0) parts.push(`Libur ${emp.daysLibur}h`);
    parts.push(`Alpha ${emp.daysAlpha}h`);
    const lastActShort = emp.lastActivityTime ? formatTimeWIB(emp.lastActivityTime) : '-';
    lines.push(`${indent}• Rekap Absen: ${parts.join(' | ')} (${formatWaPct(emp.attendancePct)})`);
    lines.push(
      `${indent}• Status / Aktivitas Terakhir: ${emp.latestStatusLabel}${
        lastActShort !== '-' ? ` (${lastActShort})` : ''
      }`
    );
  }

  const locParts: string[] = [];
  if (emp.lastLocation && emp.lastLocation !== '-') locParts.push(emp.lastLocation);
  if (emp.lastNote && emp.lastNote !== '-') locParts.push(emp.lastNote);
  if (locParts.length > 0) {
    lines.push(`${indent}• Lokasi / Catatan: ${locParts.join(' — ')}`);
  }
  return lines;
}

function formatPersonSalesLines(
  emp: WhatsAppEmployeeReportItem,
  txFilter: WhatsAppReportResponse['transactionTypeFilter'],
  indent = '   '
): string[] {
  const lines: string[] = [];

  if (txFilter !== 'sell_out') {
    const siQty = formatWaQtyText(emp.sellIn);
    const siWeight = `${formatWeightKg(emp.sellIn.weightKg)} (${formatWeightTons(emp.sellIn.weightTons)})`;
    lines.push(`${indent}• Sell In: *${formatRupiah(emp.sellIn.amount)}* | ${siQty} | ${siWeight}`);
  }
  if (txFilter !== 'sell_in') {
    const soQty = formatWaQtyText(emp.sellOut);
    const soWeight = `${formatWeightKg(emp.sellOut.weightKg)} (${formatWeightTons(emp.sellOut.weightTons)})`;
    lines.push(`${indent}• Sell Out: *${formatRupiah(emp.sellOut.amount)}* | ${soQty} | ${soWeight}`);
  }

  const totalQtyText = formatWaQtyText({
    ctnOrderQty: emp.totalCtnOrderQty,
    packOrderQty: emp.totalPackOrderQty,
    packQty: emp.totalPackQty,
  });
  const totalWeight = `${formatWeightKg(emp.totalWeightKg)} (${formatWeightTons(emp.totalWeightTons)})`;
  lines.push(`${indent}• Omzet Gabungan: *${formatRupiah(emp.totalAmount)}* | ${totalQtyText} | ${totalWeight}`);

  if (emp.totalCollectedAmount > 0 || emp.employeeCategory === 'Kolektor') {
    lines.push(
      `${indent}• Tertagih Kolektor: *${formatRupiah(emp.totalCollectedAmount)}* (${emp.collectionCount} faktur)`
    );
  }

  if (emp.targetSummary) {
    const ts = emp.targetSummary;
    const targetParts: string[] = [];
    if (ts.targetAmount > 0) {
      targetParts.push(
        `${formatRupiah(ts.actualAmount)} / ${formatRupiah(ts.targetAmount)} (${ts.pctAmount ?? 0}%)`
      );
    }
    if (ts.targetTons > 0) {
      targetParts.push(
        `${formatWeightTons(ts.actualTons)} / ${formatWeightTons(ts.targetTons)} (${ts.pctTonnage ?? 0}%)`
      );
    }
    if (targetParts.length > 0) {
      lines.push(
        `${indent}• Target Pribadi (${ts.period} · ${ts.scopeLabel}): ${targetParts.join(' | ')} [${
          ts.isAchieved ? 'Tercapai' : 'Belum Tercapai'
        }]`
      );
    }
  }

  return lines;
}

function formatGroupBlock(
  grp: WhatsAppGroupReportItem,
  idx: number,
  detailMode: WhatsAppDetailMode,
  txFilter: WhatsAppReportResponse['transactionTypeFilter'],
  totalDays: number,
  includeMembers: boolean
): string[] {
  const lines: string[] = [];
  lines.push(`*${idx + 1}. ${grp.groupLabel}* (${grp.memberCount} orang)`);

  if (totalDays <= 1) {
    lines.push(
      `   • Hadir: ${grp.hadirMembers} | Izin/Sakit/Cuti: ${grp.izinSakitCutiMembers}${
        grp.liburMembers > 0 ? ` | Libur: ${grp.liburMembers}` : ''
      } | Alpha: ${grp.alphaMembers} (*${formatWaPct(grp.attendancePct)}*)`
    );
  } else {
    const totalIscDays = grp.izinDays + grp.sakitDays + grp.cutiDays;
    lines.push(
      `   • Kehadiran: ${grp.hadirDays}h Hadir | ${totalIscDays}h Izin/Sakit/Cuti${
        grp.liburDays > 0 ? ` | ${grp.liburDays}h Libur` : ''
      } | ${grp.alphaDays}h Alpha (*${formatWaPct(grp.attendancePct)}*)`
    );
  }

  if (detailMode === 'sales' || detailMode === 'both') {
    if (txFilter !== 'sell_out') {
      lines.push(
        `   • Sell In: *${formatRupiah(grp.sellIn.amount)}* | ${formatWaQtyText(grp.sellIn)} | ${formatWeightKg(
          grp.sellIn.weightKg
        )} (${formatWeightTons(grp.sellIn.weightTons)})`
      );
    }
    if (txFilter !== 'sell_in') {
      lines.push(
        `   • Sell Out: *${formatRupiah(grp.sellOut.amount)}* | ${formatWaQtyText(grp.sellOut)} | ${formatWeightKg(
          grp.sellOut.weightKg
        )} (${formatWeightTons(grp.sellOut.weightTons)})`
      );
    }
    const totQty = formatWaQtyText({
      ctnOrderQty: grp.totalCtnOrderQty,
      packOrderQty: grp.totalPackOrderQty,
      packQty: grp.totalPackQty,
    });
    lines.push(
      `   • Omzet Gabungan: *${formatRupiah(grp.totalAmount)}* | ${totQty} | ${formatWeightKg(
        grp.totalWeightKg
      )} (${formatWeightTons(grp.totalWeightTons)})`
    );
    if (grp.totalCollectedAmount > 0) {
      lines.push(
        `   • Tertagih Kolektor: *${formatRupiah(grp.totalCollectedAmount)}* (${grp.collectionCount} faktur)`
      );
    }
  }

  if (grp.targetAchievementPct !== null && grp.targetAchievementPct !== undefined && (grp.targetAmount || 0) > 0) {
    lines.push(
      `   • Pencapaian Target: *${formatWaPct(grp.targetAchievementPct)}* (Target ${formatRupiah(
        grp.targetAmount || 0
      )})`
    );
  }

  if (includeMembers && grp.members.length > 0) {
    lines.push('   _Rincian Anggota:_');
    grp.members.forEach((emp, mIdx) => {
      lines.push(`   *${idx + 1}.${mIdx + 1} ${emp.fullName}* (${emp.employeeCategory})`);
      if (detailMode === 'attendance' || detailMode === 'both') {
        lines.push(...formatPersonAttendanceLines(emp, totalDays, '      '));
      }
      if (detailMode === 'sales' || detailMode === 'both') {
        lines.push(...formatPersonSalesLines(emp, txFilter, '      '));
      }
    });
  }

  return lines;
}

function formatAreaSummaryBlocks(
  areas: AreaRecapSummaryItem[],
  detailMode: WhatsAppDetailMode,
  txFilter: WhatsAppReportResponse['transactionTypeFilter'],
  totalDays: number
): string[] {
  const lines: string[] = [];
  if (areas.length === 0) {
    lines.push('• Belum ada data area pada filter ini.');
    return lines;
  }

  if (areas.length > 1) {
    lines.push('*PERBANDINGAN ANTAR-AREA*');
    areas.forEach((ar, idx) => {
      const summaryParts = [`Hadir *${formatWaPct(ar.attendancePct)}* (${ar.memberCount} org)`];
      if (detailMode === 'sales' || detailMode === 'both') {
        summaryParts.push(`Omzet *${formatRupiah(ar.totalAmount)}*`);
        summaryParts.push(`${formatWeightTons(ar.totalWeightTons)}`);
        if (ar.totalCollectedAmount > 0) {
          summaryParts.push(`Tagih ${formatRupiah(ar.totalCollectedAmount)}`);
        }
        if (ar.targetAchievementPct !== null) {
          summaryParts.push(`Target *${formatWaPct(ar.targetAchievementPct)}*`);
        }
      }
      lines.push(`${idx + 1}. *${ar.areaName}*: ${summaryParts.join(' | ')}`);
    });
    lines.push('');
  }

  lines.push('*RINCIAN PER AREA / WILAYAH*');
  areas.forEach((ar, idx) => {
    lines.push(`*${idx + 1}. ${ar.areaName}* (${ar.memberCount} anggota)`);
    if (totalDays <= 1) {
      lines.push(
        `   • Kehadiran: ${ar.hadirMembers} Hadir | ${ar.izinSakitCutiMembers} Izin/Sakit/Cuti${
          ar.liburMembers > 0 ? ` | ${ar.liburMembers} Libur` : ''
        } | ${ar.alphaMembers} Alpha (*${formatWaPct(ar.attendancePct)}*)`
      );
    } else {
      lines.push(
        `   • Kehadiran: ${ar.hadirDays}h Hadir | ${ar.izinSakitCutiDays}h Izin/Sakit/Cuti${
          ar.liburDays > 0 ? ` | ${ar.liburDays}h Libur` : ''
        } | ${ar.alphaDays}h Alpha (*${formatWaPct(ar.attendancePct)}*)`
      );
    }

    if (detailMode === 'sales' || detailMode === 'both') {
      if (txFilter !== 'sell_out') {
        lines.push(
          `   • Sell In: *${formatRupiah(ar.sellIn.amount)}* | ${formatWaQtyText(ar.sellIn)} | ${formatWeightKg(
            ar.sellIn.weightKg
          )} (${formatWeightTons(ar.sellIn.weightTons)})`
        );
      }
      if (txFilter !== 'sell_in') {
        lines.push(
          `   • Sell Out: *${formatRupiah(ar.sellOut.amount)}* | ${formatWaQtyText(ar.sellOut)} | ${formatWeightKg(
            ar.sellOut.weightKg
          )} (${formatWeightTons(ar.sellOut.weightTons)})`
        );
      }
      const totQty = formatWaQtyText({
        ctnOrderQty: ar.totalCtnOrderQty,
        packOrderQty: ar.totalPackOrderQty,
        packQty: ar.totalPackQty,
      });
      lines.push(
        `   • Omzet Gabungan: *${formatRupiah(ar.totalAmount)}* | ${totQty} | ${formatWeightKg(
          ar.totalWeightKg
        )} (${formatWeightTons(ar.totalWeightTons)})`
      );
      if (ar.totalCollectedAmount > 0 || ar.collectionCount > 0) {
        lines.push(
          `   • Tertagih Kolektor: *${formatRupiah(ar.totalCollectedAmount)}* (${ar.collectionCount} faktur)`
        );
      }
      if (ar.targetAmount > 0 || ar.targetTons > 0) {
        const targetParts: string[] = [];
        if (ar.targetAmount > 0) {
          targetParts.push(
            `${formatRupiah(ar.targetActualAmount)} / ${formatRupiah(ar.targetAmount)} (${formatWaPct(
              ar.targetPctAmount ?? 0
            )})`
          );
        }
        if (ar.targetTons > 0) {
          targetParts.push(
            `${formatWeightTons(ar.targetActualTons)} / ${formatWeightTons(ar.targetTons)} (${formatWaPct(
              ar.targetPctTonnage ?? 0
            )})`
          );
        }
        lines.push(
          `   • Target Area (${ar.targetSourceLabel}): ${targetParts.join(' | ')} → *${formatWaPct(
            ar.targetAchievementPct ?? 0
          )}*`
        );
      }
    }
    if (idx < areas.length - 1) lines.push('');
  });

  return lines;
}

function formatStoreSummaryBlocks(
  stores: StoreRecapSummaryItem[],
  storeDetailMode: WhatsAppStoreDetailMode,
  txFilter: WhatsAppReportResponse['transactionTypeFilter']
): string[] {
  const lines: string[] = [];
  if (stores.length === 0) {
    lines.push('• Belum ada aktivitas atau transaksi toko pada filter ini.');
    return lines;
  }

  const totalVisits = stores.reduce((s, st) => s + st.visitCount, 0);
  const totalSales = stores.reduce((s, st) => s + st.totalAmount, 0);
  const totalTons = stores.reduce((s, st) => s + st.totalWeightTons, 0);
  const totalInv = stores.reduce((s, st) => s + st.totalInvoiceAmount, 0);
  const totalCol = stores.reduce((s, st) => s + st.totalCollectedAmount, 0);
  const totalRem = stores.reduce((s, st) => s + st.totalRemainingAmount, 0);

  lines.push('*RINGKASAN KESELURUHAN TOKO / CUSTOMER*');
  lines.push(`• Total Toko Aktif: *${stores.length} toko/outlet* (${totalVisits} kunjungan/laporan)`);
  lines.push(`• Total Omzet Toko: *${formatRupiah(totalSales)}* (${formatWeightTons(totalTons)})`);
  lines.push(
    `• Piutang & Penagihan: Faktur *${formatRupiah(totalInv)}* | Tertagih *${formatRupiah(
      totalCol
    )}* | Sisa *${formatRupiah(totalRem)}*`
  );
  lines.push('');

  if (storeDetailMode === 'summary') {
    lines.push('*RINGKASAN PER TOKO / CUSTOMER / OUTLET*');
    stores.forEach((st, idx) => {
      const qtyTxt = formatWaQtyText({
        ctnOrderQty: st.totalCtnOrderQty,
        packOrderQty: st.totalPackOrderQty,
        packQty: st.totalPackQty,
      });
      const areaTag = [
        st.areaName && st.areaName !== '-' ? st.areaName : '',
        st.subAreaName && st.subAreaName !== '-' ? st.subAreaName : '',
      ]
        .filter(Boolean)
        .join(' › ');
      const areaSuffix = areaTag ? ` · ${areaTag}` : '';
      const billPart =
        st.totalInvoiceAmount > 0 || st.totalCollectedAmount > 0 || st.totalRemainingAmount > 0
          ? ` | Tagih ${formatRupiah(st.totalCollectedAmount)} / Sisa ${formatRupiah(
              st.totalRemainingAmount
            )} [${st.latestPaymentStatus}]`
          : '';
      lines.push(
        `${idx + 1}. *${st.storeName}*${areaSuffix}: ${st.visitCount} kunj | Omzet *${formatRupiah(
          st.totalAmount
        )}* (${qtyTxt}, ${formatWeightTons(st.totalWeightTons)})${billPart}`
      );
    });
    return lines;
  }

  lines.push('*RINCIAN DETAIL PER TOKO / CUSTOMER / OUTLET*');
  stores.forEach((st, idx) => {
    const metaTags = [
      st.customerCode || '',
      st.areaName && st.areaName !== '-' ? st.areaName : '',
      st.subAreaName && st.subAreaName !== '-' ? st.subAreaName : '',
    ]
      .filter(Boolean)
      .join(' · ');
    lines.push(`*${idx + 1}. ${st.storeName}*${metaTags ? ` (${metaTags})` : ''}`);

    const lastVisitStr = st.lastVisitAt
      ? formatDateTimeWIB(st.lastVisitAt)
      : st.lastVisitDateKey
      ? formatDateID(st.lastVisitDateKey)
      : '-';
    lines.push(
      `   • Aktivitas & Kunjungan: *${st.visitCount} kunjungan/laporan* | Terakhir: ${lastVisitStr}`
    );

    const teamNames =
      st.handledByUsers.length > 0
        ? st.handledByUsers.map((u) => `${u.fullName} (${u.employeeCategory})`).join(', ')
        : '-';
    lines.push(`   • Tim Penangan: ${teamNames}`);

    if (txFilter !== 'sell_out') {
      lines.push(
        `   • Sell In: *${formatRupiah(st.sellIn.amount)}* | ${formatWaQtyText(st.sellIn)} | ${formatWeightKg(
          st.sellIn.weightKg
        )} (${formatWeightTons(st.sellIn.weightTons)})`
      );
    }
    if (txFilter !== 'sell_in') {
      lines.push(
        `   • Sell Out: *${formatRupiah(st.sellOut.amount)}* | ${formatWaQtyText(
          st.sellOut
        )} | ${formatWeightKg(st.sellOut.weightKg)} (${formatWeightTons(st.sellOut.weightTons)})`
      );
    }
    const totQty = formatWaQtyText({
      ctnOrderQty: st.totalCtnOrderQty,
      packOrderQty: st.totalPackOrderQty,
      packQty: st.totalPackQty,
    });
    lines.push(
      `   • Omzet Gabungan: *${formatRupiah(st.totalAmount)}* | ${totQty} | ${formatWeightKg(
        st.totalWeightKg
      )} (${formatWeightTons(st.totalWeightTons)})`
    );

    lines.push(
      `   • Penagihan & Piutang: Faktur *${formatRupiah(
        st.totalInvoiceAmount
      )}* | Tertagih *${formatRupiah(st.totalCollectedAmount)}* | Sisa *${formatRupiah(
        st.totalRemainingAmount
      )}* [${st.latestPaymentStatus}]`
    );

    if (idx < stores.length - 1) lines.push('');
  });

  return lines;
}

export function buildWhatsAppMonitoringReportText(
  report: Omit<WhatsAppReportResponse, 'whatsappText'>,
  customNote?: string
): string {
  const periodStr =
    report.startDate === report.endDate
      ? formatDateID(report.startDate)
      : `${formatDateID(report.startDate)} s/d ${formatDateID(report.endDate)}`;

  const lines: string[] = [
    '*LAPORAN MONITORING LAPANGAN*',
    '*CV. PANGAN BERKAH SENTOSA*',
    `Periode: ${periodStr}${report.totalDays > 1 ? ` (${report.totalDays} hari)` : ''}`,
    `Area / Wilayah: ${report.areaLabel}`,
    ...(report.subAreaLabel && report.subAreaLabel !== 'Semua Sub Area'
      ? [`Sub Area: ${report.subAreaLabel}`]
      : []),
    `Mode Rekap: ${getRecapModeLabel(report.recapMode, report.groupBy, report.storeDetailMode)}`,
    `Rincian Status: ${getDetailModeLabel(report.detailMode)}`,
  ];
  if (report.recapMode === 'store' && report.storeSearch) {
    lines.push(`Filter Nama Toko: "${report.storeSearch}"`);
  }

  if (report.categoryLabel && report.categoryLabel !== 'Semua Jabatan/Peran') {
    lines.push(`Jabatan/Peran: ${report.categoryLabel}`);
  }
  if (report.transactionTypeFilter === 'sell_in') {
    lines.push('Filter Transaksi: Khusus Sell In');
  } else if (report.transactionTypeFilter === 'sell_out') {
    lines.push('Filter Transaksi: Khusus Sell Out');
  }

  lines.push('----------------------------------------');
  lines.push('*RINGKASAN KEHADIRAN*');
  const att = report.attendanceSummary;
  lines.push(`• Total Anggota Tim: *${att.totalTeamMembers} orang*`);
  if (report.totalDays <= 1) {
    lines.push(`• Hadir Kerja: *${att.hadirMembers} orang*`);
    lines.push(
      `• Izin / Sakit / Cuti: *${att.izinSakitCutiMembers} orang* (${att.izinDays} Izin, ${att.sakitDays} Sakit, ${att.cutiDays} Cuti)`
    );
    if (att.liburMembers > 0 || att.liburDays > 0) {
      lines.push(`• Libur / Off: *${att.liburMembers} orang*`);
    }
    lines.push(`• Tidak Masuk (Alpha): *${att.alphaMembers} orang*`);
  } else {
    lines.push(`• Hadir Kerja: *${att.hadirMembers} orang* (${att.hadirDays} hari hadir)`);
    lines.push(
      `• Izin / Sakit / Cuti: *${att.izinSakitCutiDays} hari* (${att.izinDays} Izin, ${att.sakitDays} Sakit, ${att.cutiDays} Cuti)`
    );
    if (att.liburDays > 0) {
      lines.push(`• Libur / Off: *${att.liburDays} hari*`);
    }
    lines.push(
      `• Tidak Masuk (Alpha): *${att.alphaDays} hari* (${att.alphaMembers} org tanpa catatan penuh)`
    );
  }
  lines.push(`• Persentase Kehadiran: *${formatWaPct(att.attendancePct)}*`);

  if (report.detailMode === 'sales' || report.detailMode === 'both') {
    const s = report.salesSummary;
    lines.push('');
    lines.push('*RINGKASAN OMZET & TONASE*');
    if (report.transactionTypeFilter !== 'sell_out') {
      lines.push(
        `• Total Sell In: *${formatRupiah(s.sellIn.amount)}* | ${formatWaQtyText(s.sellIn)} | ${formatWeightKg(
          s.sellIn.weightKg
        )} (${formatWeightTons(s.sellIn.weightTons)})`
      );
    }
    if (report.transactionTypeFilter !== 'sell_in') {
      lines.push(
        `• Total Sell Out: *${formatRupiah(s.sellOut.amount)}* | ${formatWaQtyText(s.sellOut)} | ${formatWeightKg(
          s.sellOut.weightKg
        )} (${formatWeightTons(s.sellOut.weightTons)})`
      );
    }
    const totQty = formatWaQtyText({
      ctnOrderQty: s.totalCtnOrderQty,
      packOrderQty: s.totalPackOrderQty,
      packQty: s.totalPackQty,
    });
    lines.push(
      `• Omzet Gabungan: *${formatRupiah(s.totalAmount)}* | ${totQty} | ${formatWeightKg(
        s.totalWeightKg
      )} (${formatWeightTons(s.totalWeightTons)})`
    );
    if (s.totalCollectedAmount > 0) {
      lines.push(
        `• Tertagih Kolektor: *${formatRupiah(s.totalCollectedAmount)}* (${s.collectionCount} faktur)`
      );
    }
  }

  lines.push('----------------------------------------');

  if (report.recapMode === 'area') {
    const areaList = report.areaSummary || [];
    lines.push(
      ...formatAreaSummaryBlocks(
        areaList,
        report.detailMode,
        report.transactionTypeFilter,
        report.totalDays
      )
    );
  } else if (report.recapMode === 'store') {
    const storeList = report.storeSummary || [];
    lines.push(
      ...formatStoreSummaryBlocks(
        storeList,
        report.storeDetailMode || 'detail',
        report.transactionTypeFilter
      )
    );
  } else if (report.recapMode === 'group') {
    lines.push('*REKAP PER KELOMPOK*');
    if (report.groups.length === 0) {
      lines.push('• Belum ada data kelompok pada filter ini.');
    } else {
      report.groups.forEach((grp, idx) => {
        lines.push(
          ...formatGroupBlock(
            grp,
            idx,
            report.detailMode,
            report.transactionTypeFilter,
            report.totalDays,
            false
          )
        );
        if (idx < report.groups.length - 1) lines.push('');
      });
    }
  } else if (report.recapMode === 'combined') {
    lines.push('*REKAP KELOMPOK & RINCIAN PER ORANG*');
    if (report.groups.length === 0) {
      lines.push('• Belum ada data pada filter ini.');
    } else {
      report.groups.forEach((grp, idx) => {
        lines.push(
          ...formatGroupBlock(
            grp,
            idx,
            report.detailMode,
            report.transactionTypeFilter,
            report.totalDays,
            true
          )
        );
        if (idx < report.groups.length - 1) lines.push('');
      });
    }
  } else {
    lines.push('*RINCIAN STATUS PER ORANG*');
    if (report.employees.length === 0) {
      lines.push('• Belum ada data karyawan pada filter ini.');
    } else {
      report.employees.forEach((emp, idx) => {
        const areaText = [
          emp.areaName && emp.areaName !== '-' ? emp.areaName : '',
          emp.subAreaName && emp.subAreaName !== '-' ? emp.subAreaName : '',
        ]
          .filter(Boolean)
          .join(' › ');
        lines.push(
          `*${idx + 1}. ${emp.fullName}* (${emp.employeeCategory}${areaText ? ` · ${areaText}` : ''})`
        );
        if (report.detailMode === 'attendance' || report.detailMode === 'both') {
          lines.push(...formatPersonAttendanceLines(emp, report.totalDays, '   '));
        }
        if (report.detailMode === 'sales' || report.detailMode === 'both') {
          lines.push(...formatPersonSalesLines(emp, report.transactionTypeFilter, '   '));
        }
        if (idx < report.employees.length - 1) lines.push('');
      });
    }
  }

  const trimmedNote = String(customNote || '').trim();
  if (trimmedNote) {
    lines.push('----------------------------------------');
    lines.push('*CATATAN TAMBAHAN*');
    lines.push(trimmedNote);
  }

  return lines.join('\n');
}
