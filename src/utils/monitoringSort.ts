import {
  LeaderTeamMember,
  MONITORING_SORT_OPTIONS,
  MonitoringEmployeeSummaryRow,
  MonitoringSortBy,
} from '../types';

export interface MonitoringEmployeeSortStat {
  userId: number;
  userName: string;
  totalSalesAmount: number;
  totalCollectedAmount: number;
  activityCount: number;
}

export function getMonitoringSortLabel(sortBy: MonitoringSortBy): string {
  return MONITORING_SORT_OPTIONS.find((o) => o.value === sortBy)?.label || 'Waktu Terbaru (Default)';
}

function toMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function sortMonitoringRowsByPerson<
  T extends { userId: number; userName?: string; id?: number }
>(
  rows: T[],
  sortBy: MonitoringSortBy,
  statsByUser: Map<number, MonitoringEmployeeSortStat>,
  getRowTimestamp: (row: T) => string,
  getRowAmount?: (row: T) => number
): T[] {
  const copy = [...rows];
  if (copy.length <= 1) return copy;

  copy.sort((a, b) => {
    if (sortBy === 'latest') {
      const diff = toMs(getRowTimestamp(b)) - toMs(getRowTimestamp(a));
      if (diff !== 0) return diff;
      return Number(b.id || 0) - Number(a.id || 0);
    }
    if (sortBy === 'oldest') {
      const diff = toMs(getRowTimestamp(a)) - toMs(getRowTimestamp(b));
      if (diff !== 0) return diff;
      return Number(a.id || 0) - Number(b.id || 0);
    }

    const aStat = statsByUser.get(Number(a.userId));
    const bStat = statsByUser.get(Number(b.userId));
    const aName = String(aStat?.userName || a.userName || '');
    const bName = String(bStat?.userName || b.userName || '');
    const nameCmpAsc = aName.localeCompare(bName, 'id', { sensitivity: 'base' });
    const aSales = Number(aStat?.totalSalesAmount || 0);
    const bSales = Number(bStat?.totalSalesAmount || 0);
    const aCol = Number(aStat?.totalCollectedAmount || 0);
    const bCol = Number(bStat?.totalCollectedAmount || 0);
    const aAct = Number(aStat?.activityCount || 0);
    const bAct = Number(bStat?.activityCount || 0);

    if (sortBy === 'name_asc') {
      if (nameCmpAsc !== 0) return nameCmpAsc;
      if (a.userId !== b.userId) return a.userId - b.userId;
    } else if (sortBy === 'name_desc') {
      if (nameCmpAsc !== 0) return -nameCmpAsc;
      if (a.userId !== b.userId) return a.userId - b.userId;
    } else if (sortBy === 'sales_desc') {
      if (bSales !== aSales) return bSales - aSales;
      if (bCol !== aCol) return bCol - aCol;
      if (nameCmpAsc !== 0) return nameCmpAsc;
      if (a.userId !== b.userId) return a.userId - b.userId;
      if (getRowAmount) {
        const rowAmtDiff = getRowAmount(b) - getRowAmount(a);
        if (rowAmtDiff !== 0) return rowAmtDiff;
      }
    } else if (sortBy === 'sales_asc') {
      if (aSales !== bSales) return aSales - bSales;
      if (aCol !== bCol) return aCol - bCol;
      if (nameCmpAsc !== 0) return nameCmpAsc;
      if (a.userId !== b.userId) return a.userId - b.userId;
      if (getRowAmount) {
        const rowAmtDiff = getRowAmount(a) - getRowAmount(b);
        if (rowAmtDiff !== 0) return rowAmtDiff;
      }
    } else if (sortBy === 'activity_desc') {
      if (bAct !== aAct) return bAct - aAct;
      if (bSales !== aSales) return bSales - aSales;
      if (nameCmpAsc !== 0) return nameCmpAsc;
      if (a.userId !== b.userId) return a.userId - b.userId;
    } else if (sortBy === 'activity_asc') {
      if (aAct !== bAct) return aAct - bAct;
      if (aSales !== bSales) return aSales - bSales;
      if (nameCmpAsc !== 0) return nameCmpAsc;
      if (a.userId !== b.userId) return a.userId - b.userId;
    }

    const diff = toMs(getRowTimestamp(b)) - toMs(getRowTimestamp(a));
    if (diff !== 0) return diff;
    return Number(b.id || 0) - Number(a.id || 0);
  });

  return copy;
}

export function sortEmployeeSummaryRows(
  rows: MonitoringEmployeeSummaryRow[],
  sortBy: MonitoringSortBy
): MonitoringEmployeeSummaryRow[] {
  const copy = [...rows];
  copy.sort((a, b) => {
    const nameCmpAsc = a.userName.localeCompare(b.userName, 'id', { sensitivity: 'base' });
    if (sortBy === 'name_asc') return nameCmpAsc || a.userId - b.userId;
    if (sortBy === 'name_desc') return -nameCmpAsc || a.userId - b.userId;
    if (sortBy === 'sales_desc') {
      return (
        b.totalSalesAmount - a.totalSalesAmount ||
        b.totalCollectedAmount - a.totalCollectedAmount ||
        b.activityCount - a.activityCount ||
        nameCmpAsc ||
        a.userId - b.userId
      );
    }
    if (sortBy === 'sales_asc') {
      return (
        a.totalSalesAmount - b.totalSalesAmount ||
        a.totalCollectedAmount - b.totalCollectedAmount ||
        a.activityCount - b.activityCount ||
        nameCmpAsc ||
        a.userId - b.userId
      );
    }
    if (sortBy === 'activity_desc') {
      return (
        b.activityCount - a.activityCount ||
        b.totalSalesAmount - a.totalSalesAmount ||
        b.totalCollectedAmount - a.totalCollectedAmount ||
        nameCmpAsc ||
        a.userId - b.userId
      );
    }
    if (sortBy === 'activity_asc') {
      return (
        a.activityCount - b.activityCount ||
        a.totalSalesAmount - b.totalSalesAmount ||
        a.totalCollectedAmount - b.totalCollectedAmount ||
        nameCmpAsc ||
        a.userId - b.userId
      );
    }
    if (sortBy === 'oldest') {
      const timeDiff = toMs(a.latestActivityAt) - toMs(b.latestActivityAt);
      if (timeDiff !== 0) return timeDiff;
      return nameCmpAsc || a.userId - b.userId;
    }
    // latest
    const timeDiff = toMs(b.latestActivityAt) - toMs(a.latestActivityAt);
    if (timeDiff !== 0) return timeDiff;
    return nameCmpAsc || a.userId - b.userId;
  });
  return copy;
}

export function getLeaderMemberActivityCount(m: LeaderTeamMember): number {
  return (
    (m.visits?.length || 0) +
    (m.dailyReports?.length || 0) +
    (m.salesRepReports?.length || 0) +
    (m.collectionReports?.length || 0) +
    (m.absenceReports?.length || 0)
  );
}

export function getLeaderMemberLatestMs(m: LeaderTeamMember): number {
  const candidates = [
    m.lastGpsAt,
    m.checkOutTime,
    m.checkInTime,
    m.visits?.[0]?.capturedAt,
    m.dailyReports?.[0]?.reportedAt,
    m.salesRepReports?.[0]?.reportedAt,
    m.collectionReports?.[0]?.visitedAt,
    m.absenceReports?.[0]?.submittedAt,
  ];
  let best = 0;
  for (const c of candidates) {
    const ms = toMs(c);
    if (ms > best) best = ms;
  }
  return best;
}

export function sortLeaderTeamMembers(
  members: LeaderTeamMember[],
  sortBy: MonitoringSortBy
): LeaderTeamMember[] {
  const copy = [...members];
  copy.sort((a, b) => {
    const nameCmpAsc = a.fullName.localeCompare(b.fullName, 'id', { sensitivity: 'base' });
    const aSales = Number(a.salesSummary?.totalAmount || 0);
    const bSales = Number(b.salesSummary?.totalAmount || 0);
    const aCol = Number(a.collectionSummary?.totalCollected || 0);
    const bCol = Number(b.collectionSummary?.totalCollected || 0);
    const aAct = getLeaderMemberActivityCount(a);
    const bAct = getLeaderMemberActivityCount(b);

    if (sortBy === 'name_asc') return nameCmpAsc || a.id - b.id;
    if (sortBy === 'name_desc') return -nameCmpAsc || a.id - b.id;
    if (sortBy === 'sales_desc') {
      return (
        bSales - aSales ||
        bCol - aCol ||
        bAct - aAct ||
        nameCmpAsc ||
        a.id - b.id
      );
    }
    if (sortBy === 'sales_asc') {
      return (
        aSales - bSales ||
        aCol - bCol ||
        aAct - bAct ||
        nameCmpAsc ||
        a.id - b.id
      );
    }
    if (sortBy === 'activity_desc') {
      return (
        bAct - aAct ||
        bSales - aSales ||
        bCol - aCol ||
        nameCmpAsc ||
        a.id - b.id
      );
    }
    if (sortBy === 'activity_asc') {
      return (
        aAct - bAct ||
        aSales - bSales ||
        aCol - bCol ||
        nameCmpAsc ||
        a.id - b.id
      );
    }
    if (sortBy === 'oldest') {
      const timeDiff = getLeaderMemberLatestMs(a) - getLeaderMemberLatestMs(b);
      if (timeDiff !== 0) return timeDiff;
      return nameCmpAsc || a.id - b.id;
    }
    // latest
    const timeDiff = getLeaderMemberLatestMs(b) - getLeaderMemberLatestMs(a);
    if (timeDiff !== 0) return timeDiff;
    return nameCmpAsc || a.id - b.id;
  });
  return copy;
}
