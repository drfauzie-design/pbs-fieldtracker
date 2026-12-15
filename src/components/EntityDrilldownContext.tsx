import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { LightboxPhoto, TimeSortOrder } from '../types';
import {
  EmployeeDrilldownTarget,
  EmployeeRecapModal,
  StoreDetailModal,
  StoreDrilldownTarget,
} from './EntityDrilldownModals';

type DrilldownEntry =
  | { kind: 'store'; target: StoreDrilldownTarget }
  | { kind: 'employee'; target: EmployeeDrilldownTarget };

interface EntityDrilldownContextValue {
  openStoreDetail: (target: StoreDrilldownTarget) => void;
  openEmployeeRecap: (target: EmployeeDrilldownTarget) => void;
  closeDrilldown: () => void;
}

const EntityDrilldownContext = createContext<EntityDrilldownContextValue>({
  openStoreDetail: () => {},
  openEmployeeRecap: () => {},
  closeDrilldown: () => {},
});

export function useEntityDrilldown(): EntityDrilldownContextValue {
  return useContext(EntityDrilldownContext);
}

interface EntityDrilldownProviderProps {
  onOpenPhoto: (photo: LightboxPhoto) => void;
  children: React.ReactNode;
}

export const EntityDrilldownProvider: React.FC<EntityDrilldownProviderProps> = ({
  onOpenPhoto,
  children,
}) => {
  const [stack, setStack] = useState<DrilldownEntry[]>([]);

  const openStoreDetail = useCallback((target: StoreDrilldownTarget) => {
    const cleanName = String(target.storeName || '').trim();
    if (!cleanName && !target.customerId && !target.nooId && !target.spreadingId) return;
    setStack((prev) => [...prev.slice(-4), { kind: 'store', target: { ...target, storeName: cleanName } }]);
  }, []);

  const openEmployeeRecap = useCallback((target: EmployeeDrilldownTarget) => {
    if (!target.userId || !Number.isFinite(Number(target.userId))) return;
    setStack((prev) => [
      ...prev.slice(-4),
      { kind: 'employee', target: { ...target, userId: Number(target.userId) } },
    ]);
  }, []);

  const closeDrilldown = useCallback(() => {
    setStack([]);
  }, []);

  const goBack = useCallback(() => {
    setStack((prev) => (prev.length > 1 ? prev.slice(0, -1) : []));
  }, []);

  const value = useMemo(
    () => ({ openStoreDetail, openEmployeeRecap, closeDrilldown }),
    [openStoreDetail, openEmployeeRecap, closeDrilldown]
  );

  const active = stack.length > 0 ? stack[stack.length - 1] : null;

  return (
    <EntityDrilldownContext.Provider value={value}>
      {children}
      {active?.kind === 'store' && (
        <StoreDetailModal
          target={active.target}
          canGoBack={stack.length > 1}
          onGoBack={goBack}
          onClose={closeDrilldown}
          onOpenPhoto={onOpenPhoto}
          onOpenEmployee={openEmployeeRecap}
        />
      )}
      {active?.kind === 'employee' && (
        <EmployeeRecapModal
          target={active.target}
          canGoBack={stack.length > 1}
          onGoBack={goBack}
          onClose={closeDrilldown}
          onOpenPhoto={onOpenPhoto}
          onOpenStore={openStoreDetail}
        />
      )}
    </EntityDrilldownContext.Provider>
  );
};

interface ClickableStoreNameProps {
  name: string | null | undefined;
  customerId?: number | null;
  nooId?: number | null;
  spreadingId?: number | null;
  startDate?: string;
  endDate?: string;
  allTime?: boolean;
  sortOrder?: TimeSortOrder;
  className?: string;
  children?: React.ReactNode;
}

export const ClickableStoreName: React.FC<ClickableStoreNameProps> = ({
  name,
  customerId,
  nooId,
  spreadingId,
  startDate,
  endDate,
  allTime,
  sortOrder,
  className = '',
  children,
}) => {
  const { openStoreDetail } = useEntityDrilldown();
  const display = String(name || '').trim();
  if (!display || display === '-') {
    return <span className={className}>{children ?? '-'}</span>;
  }
  return (
    <button
      type="button"
      title={`Lihat Detail Toko: ${display}`}
      onClick={(e) => {
        e.stopPropagation();
        openStoreDetail({
          storeName: display,
          customerId,
          nooId,
          spreadingId,
          startDate,
          endDate,
          allTime,
          sortOrder,
        });
      }}
      className={`text-left hover:text-orange-700 hover:underline decoration-orange-500/70 underline-offset-2 transition-colors cursor-pointer ${className}`}
    >
      {children ?? display}
    </button>
  );
};

interface ClickableEmployeeNameProps {
  userId: number | null | undefined;
  name: string | null | undefined;
  startDate?: string;
  endDate?: string;
  allTime?: boolean;
  sortOrder?: TimeSortOrder;
  className?: string;
  children?: React.ReactNode;
}

export const ClickableEmployeeName: React.FC<ClickableEmployeeNameProps> = ({
  userId,
  name,
  startDate,
  endDate,
  allTime,
  sortOrder,
  className = '',
  children,
}) => {
  const { openEmployeeRecap } = useEntityDrilldown();
  const display = String(name || '').trim();
  if (!display || display === '-' || !userId || !Number.isFinite(Number(userId))) {
    return <span className={className}>{children ?? (display || '-')}</span>;
  }
  return (
    <button
      type="button"
      title={`Lihat Rekapan Kegiatan: ${display}`}
      onClick={(e) => {
        e.stopPropagation();
        openEmployeeRecap({
          userId: Number(userId),
          userName: display,
          startDate,
          endDate,
          allTime,
          sortOrder,
        });
      }}
      className={`text-left hover:text-blue-700 hover:underline decoration-blue-500/70 underline-offset-2 transition-colors cursor-pointer ${className}`}
    >
      {children ?? display}
    </button>
  );
};
