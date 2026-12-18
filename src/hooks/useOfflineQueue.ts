import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '../utils/api';
import { useOnlineStatus } from './useOnlineStatus';

export interface QueuedAction {
  id: string;
  kind:
    | 'attendance'
    | 'sales'
    | 'daily_report'
    | 'collection'
    | 'sales_rep'
    | 'absence'
    | 'leader_evaluation'
    | 'event_activity'
    | 'event_survey_assisted'
    | 'leader_spg_daily_report';
  payload: Record<string, any>;
  queuedAt: string;
  label: string;
  fingerprint?: string;
}

const ENDPOINT_BY_KIND: Record<QueuedAction['kind'], string> = {
  attendance: '/api/attendance/record',
  sales: '/api/sales',
  daily_report: '/api/daily-reports',
  collection: '/api/collector/reports',
  sales_rep: '/api/sales-rep/reports',
  absence: '/api/absence-reports',
  leader_evaluation: '/api/leader/evaluations/batch',
  event_activity: '/api/event/activities',
  event_survey_assisted: '/api/event/survey/assisted',
  leader_spg_daily_report: '/api/leader-spg/daily-reports',
};

function readQueueFromStorage(storageKey: string | null): QueuedAction[] {
  if (!storageKey) return [];
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is QueuedAction =>
        Boolean(item && typeof item === 'object' && typeof item.id === 'string' && item.kind in ENDPOINT_BY_KIND)
    );
  } catch {
    return [];
  }
}

function writeQueueToStorage(storageKey: string | null, items: QueuedAction[]): boolean {
  if (!storageKey) return false;
  try {
    if (items.length === 0) {
      localStorage.removeItem(storageKey);
    } else {
      localStorage.setItem(storageKey, JSON.stringify(items));
    }
    return true;
  } catch (err) {
    console.warn('[OfflineQueue] Gagal menyimpan antrean ke localStorage (kuota penuh/tidak tersedia):', err);
    return false;
  }
}

function buildPayloadFingerprint(kind: QueuedAction['kind'], payload: Record<string, any>): string {
  const ts =
    payload?.capturedAt ||
    payload?.reportedAt ||
    payload?.visitedAt ||
    payload?.submittedAt ||
    '';
  const target =
    payload?.clientName ||
    payload?.outletName ||
    payload?.invoiceId ||
    payload?.eventName ||
    payload?.title ||
    payload?.dateKey ||
    payload?.absenceType ||
    '';
  const rawPhoto = String(payload?.photoBase64 || payload?.photoDataUrl || '');
  const photoSig = rawPhoto ? `${rawPhoto.length}:${rawPhoto.slice(-24)}` : '';
  const multiPhotoSig = Array.isArray(payload?.photos)
    ? `p${payload.photos.length}:${String(payload.photos[0]?.dataUrl || '').slice(-16)}`
    : Array.isArray(payload?.activityPhotos)
    ? `a${payload.activityPhotos.length}:${String(payload.activityPhotos[0]?.dataUrl || '').slice(-16)}`
    : '';
  return `${kind}|${ts}|${target}|${photoSig}|${multiPhotoSig}`;
}

export function useOfflineQueue(userId: number | null, onSynced?: () => void) {
  const isOnline = useOnlineStatus();
  const storageKey = userId ? `pbs_offline_queue_${userId}` : null;
  const [queue, setQueue] = useState<QueuedAction[]>(() => readQueueFromStorage(storageKey));
  const [syncing, setSyncing] = useState(false);

  // Synchronous mutex & in-flight tracking prevent duplicate concurrent submissions
  const flushingRef = useRef(false);
  const inFlightIdsRef = useRef<Set<string>>(new Set());
  const onSyncedRef = useRef(onSynced);
  onSyncedRef.current = onSynced;

  // Load persisted offline queue when active user changes
  useEffect(() => {
    setQueue(readQueueFromStorage(storageKey));
  }, [storageKey]);

  // Keep queue state synced across browser tabs on the same device
  useEffect(() => {
    if (!storageKey || typeof window === 'undefined') return;
    const handleStorage = (ev: StorageEvent) => {
      if (ev.key === storageKey) {
        setQueue(readQueueFromStorage(storageKey));
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [storageKey]);

  const removeItemById = useCallback(
    (itemId: string) => {
      const latest = readQueueFromStorage(storageKey);
      const next = latest.filter((entry) => entry.id !== itemId);
      writeQueueToStorage(storageKey, next);
      setQueue(next);
      return next;
    },
    [storageKey]
  );

  const enqueue = useCallback(
    (item: Omit<QueuedAction, 'id' | 'queuedAt'>) => {
      const fingerprint = buildPayloadFingerprint(item.kind, item.payload || {});
      const latest = readQueueFromStorage(storageKey);

      // Deduplicate accidental double-enqueue of the exact same submission payload
      if (
        fingerprint &&
        latest.some((existing) => (existing.fingerprint || buildPayloadFingerprint(existing.kind, existing.payload || {})) === fingerprint)
      ) {
        setQueue(latest);
        return;
      }

      const entry: QueuedAction = {
        ...item,
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        queuedAt: new Date().toISOString(),
        fingerprint,
      };

      const next = [...latest, entry];
      writeQueueToStorage(storageKey, next);
      setQueue(next);
    },
    [storageKey]
  );

  const flushQueue = useCallback(async () => {
    if (!storageKey || flushingRef.current || !navigator.onLine) return;

    const initialItems = readQueueFromStorage(storageKey);
    if (initialItems.length === 0) {
      setQueue([]);
      return;
    }

    flushingRef.current = true;
    setSyncing(true);
    let syncedCount = 0;

    try {
      // Process strictly one item at a time so compressed photos upload sequentially
      // to the active storage backend (Cloudflare R2 or Supabase Storage) without duplicates.
      while (navigator.onLine) {
        const currentQueue = readQueueFromStorage(storageKey);
        const nextItem = currentQueue.find((it) => !inFlightIdsRef.current.has(it.id));
        if (!nextItem) break;

        const endpoint = ENDPOINT_BY_KIND[nextItem.kind];
        if (!endpoint) {
          removeItemById(nextItem.id);
          continue;
        }

        inFlightIdsRef.current.add(nextItem.id);
        try {
          await apiFetch(endpoint, {
            method: 'POST',
            body: JSON.stringify(nextItem.payload),
          });
          // Atomically remove succeeded item immediately from localStorage & state
          removeItemById(nextItem.id);
          syncedCount += 1;
        } catch (err: any) {
          const status = Number(err?.status ?? err?.statusCode ?? 0);
          const isPermanentClientError =
            status >= 400 && status < 500 && status !== 401 && status !== 408 && status !== 429;
          if (isPermanentClientError) {
            console.error(
              `[OfflineQueue] Item antrean "${nextItem.label}" ditolak HTTP ${status} dan dihapus agar tidak menghambat sinkronisasi:`,
              {
                status,
                message: err?.message || '',
                code: err?.code,
                details: err?.details,
                hint: err?.hint,
              }
            );
            removeItemById(nextItem.id);
            continue;
          }
          // Network drop, auth refresh needed (401), rate limit (429), or 5xx:
          // stop sequential flush cleanly and keep remaining items queued for retry.
          break;
        } finally {
          inFlightIdsRef.current.delete(nextItem.id);
        }
      }
    } finally {
      flushingRef.current = false;
      setSyncing(false);
      setQueue(readQueueFromStorage(storageKey));
      if (syncedCount > 0 && onSyncedRef.current) {
        onSyncedRef.current();
      }
    }
  }, [storageKey, removeItemById]);

  useEffect(() => {
    if (isOnline && queue.length > 0) {
      void flushQueue();
    }
  }, [isOnline, queue.length, flushQueue]);

  return {
    isOnline,
    queue,
    syncing,
    enqueue,
    flushQueue,
  };
}
