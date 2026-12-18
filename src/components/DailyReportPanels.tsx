import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarCheck,
  Edit3,
  MapPin,
  Plus,
  Search,
  Send,
  ShoppingBag,
  Store,
  Trash2,
  X,
} from 'lucide-react';
import { GpsPosition } from '../hooks/useGeolocation';
import { QueuedAction } from '../hooks/useOfflineQueue';
import {
  DailyReport,
  DailyReportType,
  DEFAULT_SPG_SMD_CHECKLIST,
  LightboxPhoto,
  MyTodayResponse,
  Product,
  SpgSmdChecklist,
  SPREADING_PLACE_TYPES,
  SpreadingPlaceType,
  TransactionType,
  User,
} from '../types';
import { apiFetch } from '../utils/api';
import { shouldTreatAsOfflineError } from '../utils/apiError';
import {
  formatDateTimeWIB,
  formatLineItemQtyText,
  formatRupiah,
  formatWeightKg,
  formatWeightTons,
  getTodayDateKeyJakarta,
  gramsToKg,
  gramsToTons,
  resolveProductGramasiGrams,
} from '../utils/format';
import { CompressedPhotoResult, countTodayUploadedPhotos } from '../utils/watermark';
import { CameraCaptureModal } from './CameraCaptureModal';
import { MultiPhotoPicker, StagedPhoto } from './MultiPhotoPicker';
import { SpgSmdChecklistDisplay, SpgSmdChecklistForm } from './SpgSmdChecklistCard';

interface SalesLineItem {
  key: string;
  productId: string;
  orderUnit: 'pack' | 'ctn';
  quantity: string;
  unitPrice: string;
  transactionType: TransactionType;
  searchQuery?: string;
}

interface ExpenseLineItem {
  key: string;
  name: string;
  amount: string;
}

interface DailyReportPanelsProps {
  user: User;
  products: Product[];
  todayData: MyTodayResponse | null;
  gpsPosition: GpsPosition | null;
  refreshPosition: () => Promise<GpsPosition>;
  isOnline: boolean;
  enqueueOffline: (item: Omit<QueuedAction, 'id' | 'queuedAt'>) => void;
  onSubmitted: () => Promise<void>;
  onFeedback: (fb: { type: 'ok' | 'err'; text: string } | null) => void;
  onOpenPhoto: (photo: LightboxPhoto) => void;
  forcedMode?: DailyReportType;
  hideModeSelector?: boolean;
}

function getDefaultMode(category?: User['employeeCategory']): DailyReportType {
  if (category === 'SPG/SPB') return 'spg_stay';
  if (category === 'Event') return 'event';
  return 'spg_mobile';
}

export const DailyReportPanels: React.FC<DailyReportPanelsProps> = ({
  user,
  products,
  todayData,
  gpsPosition,
  refreshPosition,
  isOnline,
  enqueueOffline,
  onSubmitted,
  onFeedback,
  onOpenPhoto,
  forcedMode,
  hideModeSelector = false,
}) => {
  const [mode, setMode] = useState<DailyReportType>(
    () => forcedMode || getDefaultMode(user.employeeCategory)
  );
  useEffect(() => {
    if (forcedMode) {
      setMode(forcedMode);
    }
  }, [forcedMode]);

  const todayKey = todayData?.dateKey || getTodayDateKeyJakarta();
  const formTopRef = useRef<HTMLDivElement | null>(null);
  const [editingReport, setEditingReport] = useState<DailyReport | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const allowPriceAdjustment = todayData?.targets.allowPriceAdjustment ?? false;
  const canChooseMobileTxType =
    mode === 'spg_mobile' &&
    user.employeeCategory !== 'SPG/SPB' &&
    user.employeeCategory !== 'Event' &&
    user.employeeCategory !== 'Sales Representatif';
  const [mobDefaultTxType, setMobDefaultTxType] = useState<TransactionType>('sell_out');

  // Camera modal for Multi-Photo or Event Transaction Proof
  const [camModal, setCamModal] = useState<{
    open: boolean;
    target: 'stay_activity' | 'mobile_activity' | 'event_activity' | 'event_tx';
    title: string;
    label: string;
  }>({ open: false, target: 'stay_activity', title: '', label: '' });

  // ===== 1. SPG/SPB STAY STATE =====
  const [stayActivityKind, setStayActivityKind] = useState<'selling' | 'sampling' | 'display' | 'spreading'>('selling');
  const [stayOutlet, setStayOutlet] = useState('');
  const [stayNotes, setStayNotes] = useState('');
  const [stayFieldNotes, setStayFieldNotes] = useState('');
  const [stayItems, setStayItems] = useState<SalesLineItem[]>([
    {
      key: 'stay_1',
      productId: '',
      orderUnit: 'pack',
      quantity: '1',
      unitPrice: '',
      transactionType: 'sell_out',
      searchQuery: '',
    },
  ]);
  const [stayPhotos, setStayPhotos] = useState<StagedPhoto[]>([]);
  const [stayChecklist, setStayChecklist] = useState<SpgSmdChecklist>(() => ({
    ...DEFAULT_SPG_SMD_CHECKLIST,
  }));

  // ===== 1B. SPREADING CUSTOMER STATE (WARUNG / LAPAK / PEMBAKAR) =====
  const [spPlaceType, setSpPlaceType] = useState<SpreadingPlaceType>('Warung');
  const [spBusinessName, setSpBusinessName] = useState('');
  const [spOwnerName, setSpOwnerName] = useState('');
  const [spPhone, setSpPhone] = useState('');
  const [spAddress, setSpAddress] = useState('');
  const [spAreaName, setSpAreaName] = useState(user.areaName || '');
  const [spProductSearch, setSpProductSearch] = useState('');
  const [spSelectedProductId, setSpSelectedProductId] = useState('');
  const [spSelectedProducts, setSpSelectedProducts] = useState<string[]>([]);
  const [spProductsNote, setSpProductsNote] = useState('');
  const [spNotes, setSpNotes] = useState('');
  const [spRefreshingGps, setSpRefreshingGps] = useState(false);

  // ===== 2. SMD / MOBILE STATE =====
  const [mobClient, setMobClient] = useState('');
  const [mobStatus, setMobStatus] = useState<'Selesai' | 'Tertunda' | 'Butuh Tindak Lanjut'>('Selesai');
  const [mobNotes, setMobNotes] = useState('');
  const [mobOfferNotes, setMobOfferNotes] = useState('');
  const [mobFieldNotes, setMobFieldNotes] = useState('');
  const [mobItems, setMobItems] = useState<SalesLineItem[]>([]);
  const [mobPhotos, setMobPhotos] = useState<StagedPhoto[]>([]);
  const [mobChecklist, setMobChecklist] = useState<SpgSmdChecklist>(() => ({
    ...DEFAULT_SPG_SMD_CHECKLIST,
  }));

  // ===== 3. EVENT STATE =====
  const [evName, setEvName] = useState('');
  const [evTargetSales, setEvTargetSales] = useState('');
  const [evRealizedSales, setEvRealizedSales] = useState('');
  const [evTargetVisitors, setEvTargetVisitors] = useState('');
  const [evRealizedVisitors, setEvRealizedVisitors] = useState('');
  const [evExpenses, setEvExpenses] = useState<ExpenseLineItem[]>([
    { key: 'exp_1', name: '', amount: '' },
  ]);
  const [evTxPhoto, setEvTxPhoto] = useState<StagedPhoto | null>(null);
  const [evActivityPhotos, setEvActivityPhotos] = useState<StagedPhoto[]>([]);
  const [evObstacles, setEvObstacles] = useState('');
  const [evSuggestions, setEvSuggestions] = useState('');
  const [evFieldNotes, setEvFieldNotes] = useState('');

  const productMap = useMemo(
    () => new Map(products.map((p) => [String(p.id), p])),
    [products]
  );

  const filterProducts = (query?: string) => {
    const q = (query || '').trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
    );
  };

  const computeLineTotals = (items: SalesLineItem[], lockedTxType?: TransactionType) => {
    let totalQty = 0;
    let totalAmount = 0;
    let totalWeightGrams = 0;
    let sellInQty = 0;
    let sellInAmount = 0;
    let sellInWeightGrams = 0;
    let sellOutQty = 0;
    let sellOutAmount = 0;
    let sellOutWeightGrams = 0;
    for (const it of items) {
      const p = productMap.get(it.productId);
      if (!p) continue;
      const qty = Math.max(0, Math.round(Number(it.quantity || 0)));
      if (qty <= 0) continue;
      const canUseCtn = Boolean(p.packsPerCarton && p.packsPerCarton > 0);
      const orderUnit: 'pack' | 'ctn' = it.orderUnit === 'ctn' && canUseCtn ? 'ctn' : 'pack';
      const equivalentPacks =
        orderUnit === 'ctn' && p.packsPerCarton ? qty * p.packsPerCarton : qty;
      const price =
        allowPriceAdjustment && it.unitPrice !== ''
          ? Math.max(0, Math.round(Number(it.unitPrice || 0)))
          : p.unitPrice;
      const gramasiGrams = resolveProductGramasiGrams(p) || 0;
      const lineAmount = equivalentPacks * price;
      const lineWeight = equivalentPacks * gramasiGrams;
      const txType: TransactionType = lockedTxType || it.transactionType || 'sell_out';
      totalQty += equivalentPacks;
      totalAmount += lineAmount;
      totalWeightGrams += lineWeight;
      if (txType === 'sell_in') {
        sellInQty += equivalentPacks;
        sellInAmount += lineAmount;
        sellInWeightGrams += lineWeight;
      } else {
        sellOutQty += equivalentPacks;
        sellOutAmount += lineAmount;
        sellOutWeightGrams += lineWeight;
      }
    }
    return {
      totalQty,
      totalAmount,
      totalWeightGrams,
      sellInQty,
      sellInAmount,
      sellInWeightGrams,
      sellOutQty,
      sellOutAmount,
      sellOutWeightGrams,
    };
  };

  const stayTotals = useMemo(
    () => computeLineTotals(stayItems, 'sell_out'),
    [stayItems, productMap, allowPriceAdjustment]
  );
  const mobTotals = useMemo(
    () => computeLineTotals(mobItems, canChooseMobileTxType ? undefined : 'sell_out'),
    [mobItems, productMap, allowPriceAdjustment, canChooseMobileTxType]
  );

  const evTotalExpense = useMemo(
    () =>
      evExpenses.reduce(
        (sum, ex) => sum + Math.max(0, Math.round(Number(ex.amount || 0))),
        0
      ),
    [evExpenses]
  );

  const evSalesPct = useMemo(() => {
    const t = Number(evTargetSales || 0);
    const r = Number(evRealizedSales || 0);
    return t > 0 ? Math.round((r / t) * 100) : 0;
  }, [evTargetSales, evRealizedSales]);

  const evVisitorPct = useMemo(() => {
    const t = Number(evTargetVisitors || 0);
    const r = Number(evRealizedVisitors || 0);
    return t > 0 ? Math.round((r / t) * 100) : 0;
  }, [evTargetVisitors, evRealizedVisitors]);

  const updateLineItem = (
    setter: React.Dispatch<React.SetStateAction<SalesLineItem[]>>,
    key: string,
    patch: Partial<SalesLineItem>
  ) => {
    setter((prev) =>
      prev.map((row) => {
        if (row.key !== key) return row;
        const next = { ...row, ...patch };
        if (patch.productId !== undefined) {
          const p = productMap.get(patch.productId);
          next.unitPrice = p ? String(p.unitPrice) : '';
          if (!p?.packsPerCarton || p.packsPerCarton <= 0) {
            next.orderUnit = 'pack';
          }
        }
        return next;
      })
    );
  };

  const todayUploadedPhotoCount = useMemo(
    () => countTodayUploadedPhotos(todayData),
    [todayData]
  );

  const stagedNewCountForTarget = (
    target: 'stay_activity' | 'mobile_activity' | 'event_activity' | 'event_tx'
  ) => {
    if (target === 'stay_activity') return stayPhotos.filter((p) => !p.existingFilename).length;
    if (target === 'mobile_activity') return mobPhotos.filter((p) => !p.existingFilename).length;
    if (target === 'event_activity') return evActivityPhotos.filter((p) => !p.existingFilename).length;
    return evActivityPhotos.filter((p) => !p.existingFilename).length + (evTxPhoto && !evTxPhoto.existingFilename ? 1 : 0);
  };

  const notifyExtraCompression = (photoNum: number, sizeKb: number) => {
    onFeedback({
      type: 'ok',
      text: `Foto ke-${photoNum} hari ini melebihi batas 16 foto/hari — kompresi ekstra otomatis diterapkan (${sizeKb} KB, maks 600px).`,
    });
  };

  const handleCameraConfirm = (
    dataUrl: string,
    capturedAt: string,
    meta?: CompressedPhotoResult
  ) => {
    const target = camModal.target;
    setCamModal((prev) => ({ ...prev, open: false }));
    const photo: StagedPhoto = {
      dataUrl,
      capturedAt,
      sizeKb: meta?.sizeKb,
      compressionTier: meta?.tier,
      photoNumberToday: meta?.photoNumberToday,
    };

    if (target === 'stay_activity') setStayPhotos((p) => [...p, photo]);
    else if (target === 'mobile_activity') setMobPhotos((p) => [...p, photo]);
    else if (target === 'event_activity') setEvActivityPhotos((p) => [...p, photo]);
    else if (target === 'event_tx') setEvTxPhoto(photo);

    if (meta?.tier === 'extra') {
      notifyExtraCompression(meta.photoNumberToday, meta.sizeKb);
    }
  };

  const resetSpreadingFields = () => {
    setSpPlaceType('Warung');
    setSpBusinessName('');
    setSpOwnerName('');
    setSpPhone('');
    setSpAddress('');
    setSpAreaName(user.areaName || '');
    setSpProductSearch('');
    setSpSelectedProductId('');
    setSpSelectedProducts([]);
    setSpProductsNote('');
    setSpNotes('');
  };

  const resetAllForms = () => {
    setStayActivityKind('selling');
    setStayOutlet('');
    setStayNotes('');
    setStayFieldNotes('');
    setStayItems([
      {
        key: `stay_${Date.now()}`,
        productId: '',
        orderUnit: 'pack',
        quantity: '1',
        unitPrice: '',
        transactionType: 'sell_out',
        searchQuery: '',
      },
    ]);
    setStayPhotos([]);
    setStayChecklist({ ...DEFAULT_SPG_SMD_CHECKLIST });
    resetSpreadingFields();
    setMobClient('');
    setMobStatus('Selesai');
    setMobNotes('');
    setMobOfferNotes('');
    setMobFieldNotes('');
    setMobItems([]);
    setMobPhotos([]);
    setMobChecklist({ ...DEFAULT_SPG_SMD_CHECKLIST });
    setEvName('');
    setEvTargetSales('');
    setEvRealizedSales('');
    setEvTargetVisitors('');
    setEvRealizedVisitors('');
    setEvExpenses([{ key: `exp_${Date.now()}`, name: '', amount: '' }]);
    setEvTxPhoto(null);
    setEvActivityPhotos([]);
    setEvObstacles('');
    setEvSuggestions('');
    setEvFieldNotes('');
  };

  const cancelEditReport = () => {
    setEditingReport(null);
    resetAllForms();
    onFeedback(null);
  };

  const startEditReport = (dr: DailyReport) => {
    onFeedback(null);
    setEditingReport(dr);
    const targetMode: DailyReportType =
      dr.reportType === 'spg_stay' || dr.reportType === 'spg_mobile' || dr.reportType === 'event'
        ? dr.reportType
        : 'spg_stay';
    setMode(targetMode);

    const safeSalesItems = Array.isArray(dr.salesItems) ? dr.salesItems : [];
    const safePhotos = Array.isArray(dr.photos) ? dr.photos : [];
    const safeExpenses = Array.isArray(dr.expenses) ? dr.expenses : [];

    const mappedItems: SalesLineItem[] = safeSalesItems.map((it, idx) => ({
      key: `edit_${dr.id}_${idx}_${Date.now()}`,
      productId: it?.productId ? String(it.productId) : '',
      orderUnit: it?.orderUnit === 'ctn' ? 'ctn' : 'pack',
      quantity: String(it?.quantity ?? 1),
      unitPrice: it?.unitPrice !== undefined && it?.unitPrice !== null ? String(it.unitPrice) : '',
      transactionType: it?.transactionType === 'sell_in' ? 'sell_in' : 'sell_out',
      searchQuery: '',
    }));

    const mappedActivityPhotos: StagedPhoto[] = safePhotos
      .filter((p) => p && p.photoKind !== 'transaction_proof' && p.photoUrl)
      .map((p) => ({
        dataUrl: p.photoUrl,
        capturedAt: p.capturedAt || dr.reportedAt || new Date().toISOString(),
        existingFilename: p.photoFilename,
        existingId: p.id,
      }));

    if (targetMode === 'spg_stay') {
      const rawNotes = dr.notes || '';
      if (/^\[Laporan Spreading/i.test(rawNotes)) {
        setStayActivityKind('spreading');
        const placeMatch = /\[Laporan Spreading\s*·\s*(Warung|Lapak|Pembakar)\]/i.exec(rawNotes);
        setSpPlaceType((placeMatch?.[1] as SpreadingPlaceType) || 'Warung');
        setSpBusinessName((dr.clientName || '').replace(/\s*\((Warung|Lapak|Pembakar)\)\s*$/i, '').trim());
        setStayNotes(rawNotes.replace(/^\[Laporan Spreading[^\]]*\]\s*/i, ''));
      } else if (rawNotes.startsWith('[Sampling / Icip-icip]')) {
        setStayActivityKind('sampling');
        setStayNotes(rawNotes.replace(/^\[Sampling \/ Icip-icip\]\s*/i, ''));
      } else if (rawNotes.startsWith('[Display & Cek Stok]')) {
        setStayActivityKind('display');
        setStayNotes(rawNotes.replace(/^\[Display & Cek Stok\]\s*/i, ''));
      } else {
        setStayActivityKind('selling');
        setStayNotes(rawNotes);
      }
      setStayOutlet(dr.clientName || '');
      setStayFieldNotes(dr.fieldNotes || '');
      setStayItems(
        mappedItems.length > 0
          ? mappedItems
          : [
              {
                key: `stay_edit_${Date.now()}`,
                productId: '',
                orderUnit: 'pack',
                quantity: '1',
                unitPrice: '',
                transactionType: 'sell_out',
                searchQuery: '',
              },
            ]
      );
      setStayPhotos(mappedActivityPhotos);
      setStayChecklist(
        dr.spgSmdChecklist
          ? { ...DEFAULT_SPG_SMD_CHECKLIST, ...dr.spgSmdChecklist }
          : { ...DEFAULT_SPG_SMD_CHECKLIST }
      );
    } else if (targetMode === 'spg_mobile') {
      setMobClient(dr.clientName || '');
      const st = dr.visitStatus;
      setMobStatus(
        st === 'Tertunda' || st === 'Butuh Tindak Lanjut' ? st : 'Selesai'
      );
      setMobNotes(dr.notes || '');
      setMobOfferNotes(dr.offerNotes || '');
      setMobFieldNotes(dr.fieldNotes || '');
      setMobItems(mappedItems);
      setMobPhotos(mappedActivityPhotos);
      setMobChecklist(
        dr.spgSmdChecklist
          ? { ...DEFAULT_SPG_SMD_CHECKLIST, ...dr.spgSmdChecklist }
          : { ...DEFAULT_SPG_SMD_CHECKLIST }
      );
    } else {
      setEvName(dr.eventName || dr.clientName || '');
      setEvTargetSales(dr.targetSalesAmount ? String(dr.targetSalesAmount) : '');
      setEvRealizedSales(dr.realizedSalesAmount ? String(dr.realizedSalesAmount) : '');
      setEvTargetVisitors(dr.targetVisitors ? String(dr.targetVisitors) : '');
      setEvRealizedVisitors(dr.realizedVisitors ? String(dr.realizedVisitors) : '');
      setEvExpenses(
        safeExpenses.length > 0
          ? safeExpenses.map((ex, idx) => ({
              key: `exp_edit_${idx}_${Date.now()}`,
              name: ex?.name || '',
              amount: ex?.amount !== undefined && ex?.amount !== null ? String(ex.amount) : '',
            }))
          : [{ key: `exp_edit_${Date.now()}`, name: '', amount: '' }]
      );
      const txProof = safePhotos.find((p) => p && p.photoKind === 'transaction_proof' && p.photoUrl);
      setEvTxPhoto(
        txProof
          ? {
              dataUrl: txProof.photoUrl,
              capturedAt: txProof.capturedAt || dr.reportedAt || new Date().toISOString(),
              existingFilename: txProof.photoFilename,
              existingId: txProof.id,
            }
          : null
      );
      setEvActivityPhotos(mappedActivityPhotos);
      setEvObstacles(dr.obstacles || '');
      setEvSuggestions(dr.suggestions || '');
      setEvFieldNotes(dr.fieldNotes || '');
    }

    window.setTimeout(() => {
      formTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  const dispatchDailyReport = async (payload: Record<string, any>, label: string, resetFn: () => void) => {
    setSubmitting(true);
    onFeedback(null);
    try {
      if (editingReport) {
        if (!isOnline) {
          onFeedback({
            type: 'err',
            text: 'Revisi laporan membutuhkan koneksi internet aktif agar data tidak duplikat.',
          });
          return;
        }
        await apiFetch(`/api/daily-reports/${editingReport.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        onFeedback({ type: 'ok', text: `Revisi ${label} berhasil disimpan dan diperbarui!` });
        setEditingReport(null);
        resetFn();
        await onSubmitted();
      } else if (!isOnline) {
        enqueueOffline({ kind: 'daily_report', payload, label });
        onFeedback({
          type: 'ok',
          text: `Mode Offline: "${label}" masuk antrean dan akan tersinkron otomatis saat online.`,
        });
        resetFn();
      } else {
        await apiFetch('/api/daily-reports', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onFeedback({ type: 'ok', text: `${label} berhasil disimpan ke sistem!` });
        resetFn();
        await onSubmitted();
      }
    } catch (err: any) {
      if (!editingReport && shouldTreatAsOfflineError(err)) {
        enqueueOffline({ kind: 'daily_report', payload, label });
        onFeedback({
          type: 'ok',
          text: `Koneksi tersendat. "${label}" disimpan ke antrean offline.`,
        });
        resetFn();
      } else {
        console.error('[DailyReportPanels] Gagal menyimpan laporan harian:', {
          status: err?.status,
          code: err?.code,
          message: err?.message,
          details: err?.details,
        });
        const prefix = err?.status ? `Gagal (${err.status}): ` : '';
        onFeedback({
          type: 'err',
          text: `${prefix}${err?.message || 'Gagal menyimpan laporan harian.'}`,
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitStay = async (e: React.FormEvent) => {
    e.preventDefault();
    for (const it of stayItems) {
      if (!it.productId) continue;
      const prod = productMap.get(it.productId);
      if (it.orderUnit === 'ctn' && (!prod?.packsPerCarton || prod.packsPerCarton <= 0)) {
        onFeedback({
          type: 'err',
          text: `Produk "${prod?.name || ''}" belum memiliki Isi per Ctn sehingga hanya bisa dipilih satuan pack.`,
        });
        return;
      }
    }

    const validItems = stayItems
      .filter((it) => it.productId && Math.round(Number(it.quantity)) > 0)
      .map((it) => {
        const prod = productMap.get(it.productId);
        const orderUnit: 'pack' | 'ctn' =
          it.orderUnit === 'ctn' && prod?.packsPerCarton && prod.packsPerCarton > 0
            ? 'ctn'
            : 'pack';
        return {
          productId: Number(it.productId),
          orderUnit,
          quantity: Math.round(Number(it.quantity)),
          unitPrice: allowPriceAdjustment && it.unitPrice !== '' ? Number(it.unitPrice) : undefined,
          transactionType: 'sell_out' as TransactionType,
        };
      });

    const isSpreading = stayActivityKind === 'spreading';
    const isNonSelling =
      stayActivityKind === 'sampling' || stayActivityKind === 'display' || isSpreading;

    if (isSpreading && spBusinessName.trim().length < 2) {
      onFeedback({
        type: 'err',
        text: 'Untuk Laporan Spreading, Nama Usaha / Kustomer (Warung / Lapak / Pembakar) wajib diisi minimal 2 karakter.',
      });
      return;
    }

    if (
      validItems.length === 0 &&
      !isNonSelling &&
      !stayNotes.trim() &&
      !stayFieldNotes.trim() &&
      stayPhotos.length === 0
    ) {
      onFeedback({
        type: 'err',
        text: 'Mohon isi catatan kegiatan / foto dokumentasi jika laporan tanpa produk terjual (Sampling / Event / Icip-icip Rp 0).',
      });
      return;
    }

    let pos = gpsPosition;
    if (!pos) {
      pos = await refreshPosition().catch(() => null);
    }

    const activityPrefix = isSpreading
      ? `[Laporan Spreading · ${spPlaceType}]`
      : stayActivityKind === 'sampling'
      ? '[Sampling / Icip-icip]'
      : stayActivityKind === 'display'
      ? '[Display & Cek Stok]'
      : '';
    const finalNotes = [activityPrefix, isSpreading ? spNotes.trim() : '', stayNotes.trim()]
      .filter(Boolean)
      .join(' ');

    const spreadingProductsCombined = [
      ...spSelectedProducts,
      spProductsNote.trim(),
    ]
      .filter(Boolean)
      .join(', ');

    const spreadingOfferSummary = isSpreading
      ? [
          `[${spPlaceType}] ${spBusinessName.trim()}`,
          spOwnerName.trim() ? `Pemilik/PIC: ${spOwnerName.trim()}` : '',
          spPhone.trim() ? `WA/Kontak: ${spPhone.trim()}` : '',
          spAddress.trim() ? `Alamat: ${spAddress.trim()}` : '',
          spreadingProductsCombined ? `Produk: ${spreadingProductsCombined}` : '',
        ]
          .filter(Boolean)
          .join(' · ')
      : '';

    const resolvedClientName = isSpreading
      ? `${spBusinessName.trim()} (${spPlaceType})`
      : stayOutlet.trim() ||
        (stayActivityKind === 'sampling' ? 'Stand Sampling / Icip-icip' : 'Outlet / Stand SPG/SPB');

    const labelText = isSpreading
      ? `Laporan Spreading (${spPlaceType}: ${spBusinessName.trim()})`
      : validItems.length > 0
      ? `Laporan SPG/SPB (${validItems.length} item · ${formatRupiah(stayTotals.totalAmount)})`
      : `Laporan SPG/SPB: ${stayActivityKind === 'sampling' ? 'Sampling (Icip-icip)' : 'Display / Kegiatan'} (Rp 0)`;

    await dispatchDailyReport(
      {
        reportType: 'spg_stay',
        transactionType: 'sell_out',
        clientName: resolvedClientName,
        offerNotes: spreadingOfferSummary,
        notes: finalNotes,
        fieldNotes: stayFieldNotes.trim(),
        items: validItems,
        activityPhotos: stayPhotos,
        spgSmdChecklist: stayChecklist,
        spreadingCustomer: isSpreading
          ? {
              businessName: spBusinessName.trim(),
              placeType: spPlaceType,
              ownerName: spOwnerName.trim(),
              phone: spPhone.trim(),
              address: spAddress.trim(),
              areaId: user.areaId ?? null,
              areaName: spAreaName.trim() || user.areaName || '',
              subAreaId: user.subAreaId ?? null,
              subAreaName: user.subAreaName || '',
              lat: pos?.lat ?? null,
              lng: pos?.lng ?? null,
              accuracy: pos?.accuracy ?? null,
              productsText: spreadingProductsCombined,
              spreadingNotes: [spNotes.trim(), stayNotes.trim(), stayFieldNotes.trim()]
                .filter(Boolean)
                .join(' · '),
            }
          : undefined,
        lat: pos?.lat ?? null,
        lng: pos?.lng ?? null,
        accuracy: pos?.accuracy ?? null,
        reportedAt: new Date().toISOString(),
      },
      labelText,
      () => {
        setStayNotes('');
        setStayFieldNotes('');
        setStayItems([
          {
            key: `stay_${Date.now()}`,
            productId: '',
            orderUnit: 'pack',
            quantity: '1',
            unitPrice: '',
            transactionType: 'sell_out',
            searchQuery: '',
          },
        ]);
        setStayPhotos([]);
        setStayChecklist({ ...DEFAULT_SPG_SMD_CHECKLIST });
        if (isSpreading) {
          resetSpreadingFields();
        }
      }
    );
  };

  const handleSubmitMobile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mobClient.trim()) {
      onFeedback({ type: 'err', text: 'Nama toko / klien / lokasi tujuan wajib diisi.' });
      return;
    }

    for (const it of mobItems) {
      if (!it.productId) continue;
      const prod = productMap.get(it.productId);
      if (it.orderUnit === 'ctn' && (!prod?.packsPerCarton || prod.packsPerCarton <= 0)) {
        onFeedback({
          type: 'err',
          text: `Produk "${prod?.name || ''}" belum memiliki Isi per Ctn sehingga hanya bisa dipilih satuan pack.`,
        });
        return;
      }
    }

    let pos = gpsPosition;
    if (!pos) {
      pos = await refreshPosition().catch(() => null);
    }

    const validItems = mobItems
      .filter((it) => it.productId && Math.round(Number(it.quantity)) > 0)
      .map((it) => {
        const prod = productMap.get(it.productId);
        const orderUnit: 'pack' | 'ctn' =
          it.orderUnit === 'ctn' && prod?.packsPerCarton && prod.packsPerCarton > 0
            ? 'ctn'
            : 'pack';
        const txType: TransactionType = canChooseMobileTxType
          ? it.transactionType || mobDefaultTxType
          : 'sell_out';
        return {
          productId: Number(it.productId),
          orderUnit,
          quantity: Math.round(Number(it.quantity)),
          unitPrice: allowPriceAdjustment && it.unitPrice !== '' ? Number(it.unitPrice) : undefined,
          transactionType: txType,
        };
      });

    if (validItems.length === 0 && !mobNotes.trim() && !mobOfferNotes.trim() && !mobFieldNotes.trim() && mobPhotos.length === 0) {
      onFeedback({ type: 'err', text: 'Mohon isi catatan / foto dokumentasi jika laporan tanpa produk terjual (Sampling / Kunjungan / Icip-icip Rp 0).' });
      return;
    }

    await dispatchDailyReport(
      {
        reportType: 'spg_mobile',
        clientName: mobClient.trim(),
        visitStatus: mobStatus,
        offerNotes: mobOfferNotes.trim(),
        notes: mobNotes.trim(),
        fieldNotes: mobFieldNotes.trim(),
        items: validItems,
        activityPhotos: mobPhotos,
        spgSmdChecklist: mobChecklist,
        lat: pos?.lat ?? null,
        lng: pos?.lng ?? null,
        accuracy: pos?.accuracy ?? null,
        reportedAt: new Date().toISOString(),
      },
      `Laporan ${user.employeeCategory === 'Leader/SPV' ? 'Leader/SPV' : 'SMD'}: ${mobClient.trim()}`,
      () => {
        setMobClient('');
        setMobStatus('Selesai');
        setMobNotes('');
        setMobOfferNotes('');
        setMobFieldNotes('');
        setMobItems([]);
        setMobPhotos([]);
        setMobChecklist({ ...DEFAULT_SPG_SMD_CHECKLIST });
      }
    );
  };

  const handleSubmitEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!evName.trim()) {
      onFeedback({ type: 'err', text: 'Nama Kegiatan Event wajib diisi.' });
      return;
    }

    let pos = gpsPosition;
    if (!pos) {
      pos = await refreshPosition().catch(() => null);
    }

    const cleanExpenses = evExpenses
      .filter((ex) => ex.name.trim() || Number(ex.amount) > 0)
      .map((ex) => ({
        name: ex.name.trim() || 'Biaya Lainnya',
        amount: Math.max(0, Math.round(Number(ex.amount || 0))),
      }));

    await dispatchDailyReport(
      {
        reportType: 'event',
        transactionType: 'sell_out',
        eventName: evName.trim(),
        targetSalesAmount: Math.max(0, Math.round(Number(evTargetSales || 0))),
        realizedSalesAmount: Math.max(0, Math.round(Number(evRealizedSales || 0))),
        targetVisitors: Math.max(0, Math.round(Number(evTargetVisitors || 0))),
        realizedVisitors: Math.max(0, Math.round(Number(evRealizedVisitors || 0))),
        expenses: cleanExpenses,
        transactionProofPhoto: evTxPhoto,
        activityPhotos: evActivityPhotos,
        obstacles: evObstacles.trim(),
        suggestions: evSuggestions.trim(),
        fieldNotes: evFieldNotes.trim(),
        lat: pos?.lat ?? null,
        lng: pos?.lng ?? null,
        accuracy: pos?.accuracy ?? null,
        reportedAt: new Date().toISOString(),
      },
      `Laporan Event: ${evName.trim()}`,
      () => {
        setEvName('');
        setEvTargetSales('');
        setEvRealizedSales('');
        setEvTargetVisitors('');
        setEvRealizedVisitors('');
        setEvExpenses([{ key: `exp_${Date.now()}`, name: '', amount: '' }]);
        setEvTxPhoto(null);
        setEvActivityPhotos([]);
        setEvObstacles('');
        setEvSuggestions('');
        setEvFieldNotes('');
      }
    );
  };

  const renderProductLineRows = (
    items: SalesLineItem[],
    setter: React.Dispatch<React.SetStateAction<SalesLineItem[]>>,
    options: { allowTransactionSwitch: boolean; defaultTransactionType: TransactionType }
  ) => (
    <div className="space-y-3 w-full max-w-full min-w-0">
      {items.map((item, idx) => {
        const prod = productMap.get(item.productId);
        const rowSearch = item.searchQuery || '';
        const rowFilteredList = filterProducts(rowSearch);
        const qty = Math.max(0, Math.round(Number(item.quantity || 0)));
        const hasPacksConfig = Boolean(prod?.packsPerCarton && prod.packsPerCarton > 0);
        const effectiveUnit: 'pack' | 'ctn' =
          item.orderUnit === 'ctn' && hasPacksConfig ? 'ctn' : 'pack';
        const packsPerCarton = prod?.packsPerCarton ?? null;
        const equivalentPacks =
          effectiveUnit === 'ctn' && packsPerCarton ? qty * packsPerCarton : qty;
        const price =
          prod && allowPriceAdjustment && item.unitPrice !== ''
            ? Math.max(0, Math.round(Number(item.unitPrice || 0)))
            : prod?.unitPrice || 0;
        const subtotal = equivalentPacks * price;
        const rowTxType: TransactionType = options.allowTransactionSwitch
          ? item.transactionType || options.defaultTransactionType
          : options.defaultTransactionType;

        return (
          <div
            key={item.key}
            className="w-full max-w-full min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-slate-50/70 p-3 sm:p-3.5 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="text-xs font-extrabold text-slate-700">
                  Item Produk #{idx + 1}
                </span>
                {options.allowTransactionSwitch ? (
                  <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5">
                    <button
                      type="button"
                      onClick={() =>
                        updateLineItem(setter, item.key, { transactionType: 'sell_in' })
                      }
                      className={`rounded-md px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide transition whitespace-nowrap shrink-0 ${
                        rowTxType === 'sell_in'
                          ? 'bg-blue-700 text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-950'
                      }`}
                    >
                      SELL IN
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateLineItem(setter, item.key, { transactionType: 'sell_out' })
                      }
                      className={`rounded-md px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide transition whitespace-nowrap shrink-0 ${
                        rowTxType === 'sell_out'
                          ? 'bg-emerald-700 text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-950'
                      }`}
                    >
                      SELL OUT
                    </button>
                  </div>
                ) : (
                  <span
                    className={`rounded px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 border ${
                      rowTxType === 'sell_in'
                        ? 'border-blue-300 bg-blue-50 text-blue-900'
                        : 'border-emerald-300 bg-emerald-50 text-emerald-900'
                    }`}
                  >
                    {rowTxType === 'sell_in' ? 'SELL IN' : 'SELL OUT'}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setter((prev) => prev.filter((r) => r.key !== item.key))}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-bold text-red-700 hover:bg-red-50 shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Hapus</span>
              </button>
            </div>

            <div className="relative w-full max-w-full min-w-0">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={rowSearch}
                onChange={(e) =>
                  updateLineItem(setter, item.key, { searchQuery: e.target.value })
                }
                placeholder={`Cari produk Item #${idx + 1} (SKU, nama, kategori)...`}
                className="w-full max-w-full min-w-0 min-h-[38px] rounded-xl border border-slate-300 bg-white pl-8 pr-8 text-xs sm:text-sm text-slate-950 focus:border-orange-600 focus:outline-none"
              />
              {rowSearch && (
                <button
                  type="button"
                  onClick={() => updateLineItem(setter, item.key, { searchQuery: '' })}
                  aria-label="Hapus pencarian produk"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <select
              value={item.productId}
              onChange={(e) => updateLineItem(setter, item.key, { productId: e.target.value })}
              className="w-full max-w-full min-w-0 truncate min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
            >
              <option value="">-- Pilih Produk ({rowFilteredList.length} tersedia) --</option>
              {prod && !rowFilteredList.some((p) => String(p.id) === String(prod.id)) && (
                <option value={String(prod.id)}>{prod.name}</option>
              )}
              {rowFilteredList.map((p) => (
                <option key={p.id} value={String(p.id)}>
                  {p.name}
                </option>
              ))}
            </select>

            {prod && (
              <div className="flex flex-wrap items-center justify-between gap-2 w-full max-w-full min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px]">
                {hasPacksConfig ? (
                  <span className="font-bold text-amber-900">
                    Info Kemasan: 1 ctn = {packsPerCarton} pack
                  </span>
                ) : (
                  <span className="font-semibold text-slate-500">
                    Isi per ctn belum diatur (hanya tersedia satuan pack)
                  </span>
                )}
                {effectiveUnit === 'ctn' && hasPacksConfig && qty > 0 && (
                  <span className="font-mono font-extrabold text-orange-700">
                    {qty} ctn = {equivalentPacks} pack
                  </span>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-2.5 w-full max-w-full min-w-0">
              <div className="min-w-0 max-w-full">
                <label className="block text-[11px] font-bold text-slate-700 truncate">Satuan</label>
                <select
                  value={effectiveUnit}
                  disabled={!prod}
                  onChange={(e) =>
                    updateLineItem(setter, item.key, {
                      orderUnit: e.target.value as 'pack' | 'ctn',
                    })
                  }
                  className="mt-1 w-full max-w-full min-w-0 truncate min-h-[42px] rounded-lg border border-slate-300 bg-white px-2 text-sm font-bold text-slate-950 disabled:bg-slate-100"
                >
                  <option value="pack">pack</option>
                  <option value="ctn" disabled={!hasPacksConfig}>
                    ctn {hasPacksConfig ? `(${packsPerCarton} pack)` : '(belum diatur)'}
                  </option>
                </select>
              </div>

              <div className="min-w-0 max-w-full">
                <label className="block text-[11px] font-bold text-slate-700 truncate">
                  Qty ({effectiveUnit})
                </label>
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={item.quantity}
                  onChange={(e) => updateLineItem(setter, item.key, { quantity: e.target.value })}
                  className="mt-1 w-full max-w-full min-w-0 min-h-[42px] rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-sm font-bold text-slate-950 tabular-nums"
                />
              </div>

              <div className="min-w-0 max-w-full">
                <label className="block text-[11px] font-bold text-slate-700 truncate">
                  Harga / Pack {allowPriceAdjustment ? '(Promo/Edit)' : ''}
                </label>
                <input
                  type="number"
                  min={0}
                  disabled={!allowPriceAdjustment || !prod}
                  value={prod ? item.unitPrice : ''}
                  onChange={(e) => updateLineItem(setter, item.key, { unitPrice: e.target.value })}
                  className="mt-1 w-full max-w-full min-w-0 min-h-[42px] rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-sm font-bold text-slate-950 disabled:bg-slate-100 disabled:text-slate-600 tabular-nums"
                />
              </div>

              <div className="flex flex-col justify-end min-w-0 max-w-full">
                <div className="min-w-0 max-w-full overflow-hidden rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 min-h-[42px] flex flex-col justify-center">
                  <div className="text-[10px] font-bold text-slate-600 truncate">
                    Subtotal {effectiveUnit === 'ctn' && prod ? `(${equivalentPacks} pack)` : 'Item'}
                  </div>
                  <div className="font-mono text-sm font-extrabold text-orange-700 tabular-nums truncate">
                    {formatRupiah(subtotal)}
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })}

      <button
        type="button"
        onClick={() =>
          setter((prev) => [
            ...prev,
            {
              key: `item_${Date.now()}_${Math.random()}`,
              productId: '',
              orderUnit: 'pack',
              quantity: '1',
              unitPrice: '',
              transactionType: options.defaultTransactionType,
              searchQuery: '',
            },
          ])
        }
        className="inline-flex max-w-full min-h-[42px] items-center gap-1.5 rounded-xl border border-orange-400 bg-orange-50 px-4 py-2 text-xs sm:text-sm font-extrabold text-orange-800 hover:bg-orange-100"
      >
        <Plus className="h-4 w-4 shrink-0" />
        <span className="truncate">
          Tambah Item Produk
          {options.allowTransactionSwitch
            ? ` (${options.defaultTransactionType === 'sell_in' ? 'Sell In' : 'Sell Out'})`
            : ''}
        </span>
      </button>
    </div>
  );

  return (
    <div ref={formTopRef} className="w-full max-w-full min-w-0 overflow-x-hidden space-y-5">
      {editingReport && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-amber-400 bg-amber-50 px-4 py-3 text-amber-950 shadow-xs min-w-0 max-w-full">
          <div className="flex items-center gap-2.5 text-xs sm:text-sm font-bold min-w-0">
            <Edit3 className="h-4 w-4 text-orange-600 shrink-0" />
            <span className="break-words">
              Mode Revisi Laporan:{' '}
              <strong>{editingReport.eventName || editingReport.clientName || 'Laporan Harian'}</strong>{' '}
              — ubah data yang keliru lalu klik <strong>Simpan Revisi</strong>.
            </span>
          </div>
          <button
            type="button"
            onClick={cancelEditReport}
            className="inline-flex items-center gap-1 rounded-lg border border-amber-400 bg-white px-3 py-1.5 text-xs font-extrabold text-slate-900 hover:bg-amber-100 shrink-0"
          >
            <X className="h-3.5 w-3.5" />
            <span>Batal Revisi</span>
          </button>
        </div>
      )}
      {/* Mode Selector Header */}
      {!hideModeSelector && (
        <div className="w-full max-w-full min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white p-3 sm:p-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3 min-w-0">
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-extrabold text-slate-950">
                Pilih Jenis Laporan Harian
              </h2>
              <p className="text-xs text-slate-600">
                Total penjualan dari SPG/SPB, SMD / Lapangan, dan Event otomatis terakumulasi ke target &amp; rekap harian.
              </p>
            </div>
            <span className="rounded-lg border border-amber-400 bg-amber-50 px-2.5 py-1 text-xs font-extrabold text-slate-900">
              Kategori Anda: {user.employeeCategory}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 w-full max-w-full min-w-0">
            <button
              type="button"
              onClick={() => setMode('spg_stay')}
              className={`flex w-full min-w-0 items-center gap-3 rounded-xl border p-3.5 text-left transition ${
                mode === 'spg_stay'
                  ? 'border-orange-600 bg-orange-600 text-white shadow-sm'
                  : 'border-slate-200 bg-slate-50 text-slate-900 hover:border-orange-400'
              }`}
            >
              <Store className={`h-5 w-5 shrink-0 ${mode === 'spg_stay' ? 'text-amber-300' : 'text-orange-600'}`} />
              <div className="min-w-0">
                <div className="text-sm font-extrabold">1. SPG/SPB (Stay / Outlet)</div>
                <div className={`text-[11px] ${mode === 'spg_stay' ? 'text-orange-100' : 'text-slate-600'}`}>
                  Multi-item produk &amp; multi-foto kegiatan
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setMode('spg_mobile')}
              className={`flex w-full min-w-0 items-center gap-3 rounded-xl border p-3.5 text-left transition ${
                mode === 'spg_mobile'
                  ? 'border-orange-600 bg-orange-600 text-white shadow-sm'
                  : 'border-slate-200 bg-slate-50 text-slate-900 hover:border-orange-400'
              }`}
            >
              <MapPin className={`h-5 w-5 shrink-0 ${mode === 'spg_mobile' ? 'text-amber-300' : 'text-orange-600'}`} />
              <div className="min-w-0">
                <div className="text-sm font-extrabold">2. SMD / Lapangan</div>
                <div className={`text-[11px] ${mode === 'spg_mobile' ? 'text-orange-100' : 'text-slate-600'}`}>
                  Kunjungan, penawaran, penjualan &amp; multi-foto
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setMode('event')}
              className={`flex w-full min-w-0 items-center gap-3 rounded-xl border p-3.5 text-left transition ${
                mode === 'event'
                  ? 'border-orange-600 bg-orange-600 text-white shadow-sm'
                  : 'border-slate-200 bg-slate-50 text-slate-900 hover:border-orange-400'
              }`}
            >
              <CalendarCheck className={`h-5 w-5 shrink-0 ${mode === 'event' ? 'text-amber-300' : 'text-orange-600'}`} />
              <div className="min-w-0">
                <div className="text-sm font-extrabold">3. Event</div>
                <div className={`text-[11px] ${mode === 'event' ? 'text-orange-100' : 'text-slate-600'}`}>
                  Target/realisasi, rincian biaya &amp; evaluasi
                </div>
              </div>
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 w-full max-w-full min-w-0">
        {/* Main Structured Form */}
        <div className="w-full max-w-full min-w-0 lg:col-span-8">
          {/* ========== MODE 1: SPG/SPB STAY ========== */}
          {mode === 'spg_stay' && (
            <form
              onSubmit={handleSubmitStay}
              className="w-full max-w-full min-w-0 overflow-x-hidden rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xs space-y-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3 min-w-0">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base sm:text-lg font-extrabold text-slate-950">
                      Laporan Harian — SPG/SPB (Stay / Outlet)
                    </h3>
                    <span className="rounded px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 border border-emerald-300 bg-emerald-50 text-emerald-900">
                      SELL OUT (Otomatis)
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
                    Transaksi SPG/SPB otomatis dikunci sebagai <strong>Sell Out</strong>. Catat penjualan multi-produk di outlet/stand beserta dokumentasi multi-foto kegiatan &amp; catatan lapangan.
                  </p>
                </div>
                <span className="rounded-lg border border-amber-400 bg-amber-50 px-2.5 py-1 text-xs font-extrabold text-slate-900 whitespace-nowrap shrink-0">
                  {user.employeeCategory}
                </span>
              </div>

              <div className="w-full max-w-full min-w-0">
                <label className="block text-xs font-bold text-slate-700 mb-2">
                  Jenis Kegiatan SPG/SPB
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 w-full max-w-full min-w-0">
                  <button
                    type="button"
                    onClick={() => setStayActivityKind('selling')}
                    className={`flex w-full min-w-0 max-w-full items-center justify-center gap-1 rounded-xl px-2 py-2.5 text-center text-xs font-extrabold border transition ${
                      stayActivityKind === 'selling'
                        ? 'border-orange-600 bg-orange-50 text-orange-950 ring-2 ring-orange-500'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span className="truncate">Penjualan Stand</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setStayActivityKind('spreading')}
                    className={`flex w-full min-w-0 max-w-full items-center justify-center gap-1 rounded-xl px-2 py-2.5 text-center text-xs font-extrabold border transition ${
                      stayActivityKind === 'spreading'
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-950 ring-2 ring-emerald-500'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span className="truncate">Laporan Spreading</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setStayActivityKind('sampling')}
                    className={`flex w-full min-w-0 max-w-full items-center justify-center gap-1 rounded-xl px-2 py-2.5 text-center text-xs font-extrabold border transition ${
                      stayActivityKind === 'sampling'
                        ? 'border-amber-600 bg-amber-50 text-amber-950 ring-2 ring-amber-500'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span className="truncate">Sampling Rp 0</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setStayActivityKind('display')}
                    className={`flex w-full min-w-0 max-w-full items-center justify-center gap-1 rounded-xl px-2 py-2.5 text-center text-xs font-extrabold border transition ${
                      stayActivityKind === 'display'
                        ? 'border-blue-600 bg-blue-50 text-blue-950 ring-2 ring-blue-500'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span className="truncate">Display / Cek Stok</span>
                  </button>
                </div>
              </div>

              {stayActivityKind === 'spreading' ? (
                <div className="w-full max-w-full min-w-0 overflow-x-hidden rounded-xl border border-emerald-300 bg-emerald-50/40 p-3.5 sm:p-4 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-200/80 pb-2.5 min-w-0">
                    <div className="min-w-0">
                      <h4 className="text-sm font-extrabold text-slate-950">
                        Form Laporan Spreading &amp; Data Kustomer
                      </h4>
                      <p className="text-[11px] text-slate-600">
                        Data Warung, Lapak, atau Pembakar otomatis tersimpan ke database untuk ditindaklanjuti ASM ke atas.
                      </p>
                    </div>
                  </div>

                  {/* Jenis Tempat: Warung / Lapak / Pembakar */}
                  <div className="w-full max-w-full min-w-0">
                    <label className="block text-xs font-bold text-slate-800 mb-1.5">
                      Jenis Tempat *
                    </label>
                    <div className="grid grid-cols-3 gap-1.5 sm:gap-2 w-full max-w-full min-w-0">
                      {SPREADING_PLACE_TYPES.map((pt) => (
                        <button
                          key={pt}
                          type="button"
                          onClick={() => setSpPlaceType(pt)}
                          className={`w-full min-w-0 max-w-full min-h-[40px] rounded-xl border px-2 sm:px-3 py-2 text-xs font-extrabold transition truncate ${
                            spPlaceType === pt
                              ? 'border-emerald-700 bg-emerald-700 text-white shadow-xs'
                              : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                          }`}
                        >
                          {pt}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full max-w-full min-w-0">
                    <div className="min-w-0 max-w-full">
                      <label className="block text-xs font-bold text-slate-900">
                        Nama Usaha / Kustomer ({spPlaceType}) *
                      </label>
                      <input
                        type="text"
                        required
                        value={spBusinessName}
                        onChange={(e) => setSpBusinessName(e.target.value)}
                        placeholder={
                          spPlaceType === 'Warung'
                            ? 'Contoh: Warung Ibu Siti'
                            : spPlaceType === 'Lapak'
                            ? 'Contoh: Lapak Sosis Pak Budi'
                            : 'Contoh: Pembakar Sate Mas Jaya'
                        }
                        className="mt-1 w-full max-w-full min-w-0 min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-950 focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                    <div className="min-w-0 max-w-full">
                      <label className="block text-xs font-bold text-slate-900">
                        Nama Pemilik / PIC (Opsional)
                      </label>
                      <input
                        type="text"
                        value={spOwnerName}
                        onChange={(e) => setSpOwnerName(e.target.value)}
                        placeholder="Contoh: Ibu Siti / Pak Hendra"
                        className="mt-1 w-full max-w-full min-w-0 min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-950 focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full max-w-full min-w-0">
                    <div className="min-w-0 max-w-full">
                      <label className="block text-xs font-bold text-slate-900">
                        Kontak / No. WA (Opsional)
                      </label>
                      <input
                        type="tel"
                        value={spPhone}
                        onChange={(e) => setSpPhone(e.target.value)}
                        placeholder="Contoh: 081234567890"
                        className="mt-1 w-full max-w-full min-w-0 min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm font-medium text-slate-950 focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                    <div className="min-w-0 max-w-full">
                      <label className="block text-xs font-bold text-slate-900">
                        Area / Wilayah
                      </label>
                      <input
                        type="text"
                        value={spAreaName}
                        onChange={(e) => setSpAreaName(e.target.value)}
                        placeholder="Contoh: Jakarta Timur"
                        className="mt-1 w-full max-w-full min-w-0 min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-950 focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="w-full max-w-full min-w-0">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 sm:gap-2 min-w-0">
                      <label className="block text-xs font-bold text-slate-900">
                        Alamat / Lokasi Usaha
                      </label>
                      <button
                        type="button"
                        disabled={spRefreshingGps}
                        onClick={async () => {
                          setSpRefreshingGps(true);
                          try {
                            await refreshPosition();
                          } catch {
                            // handled by gps hook
                          } finally {
                            setSpRefreshingGps(false);
                          }
                        }}
                        className="inline-flex max-w-full min-w-0 self-start sm:self-auto items-center gap-1 text-left text-[11px] font-bold text-emerald-800 hover:underline disabled:opacity-60"
                      >
                        <MapPin className="h-3 w-3 shrink-0" />
                        <span className="truncate break-all sm:break-normal">
                          {spRefreshingGps
                            ? 'Mengambil GPS...'
                            : gpsPosition
                            ? `GPS: ${gpsPosition.lat.toFixed(5)}, ${gpsPosition.lng.toFixed(5)}`
                            : 'Ambil Koordinat GPS'}
                        </span>
                      </button>
                    </div>
                    <input
                      type="text"
                      value={spAddress}
                      onChange={(e) => setSpAddress(e.target.value)}
                      placeholder="Contoh: Jl. Pasar Minggu No. 12, depan pertigaan..."
                      className="mt-1 w-full max-w-full min-w-0 min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-950 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>

                  {/* Produk Spreading dengan pencarian terisolasi & dropdown nama produk saja */}
                  <div className="space-y-2 w-full max-w-full min-w-0">
                    <label className="block text-xs font-bold text-slate-900">
                      Produk yang Disebar / Ditawarkan / Disampling
                    </label>
                    {products.length > 0 && (() => {
                      const spFilteredProducts = filterProducts(spProductSearch);
                      const selectedSpProd = productMap.get(spSelectedProductId);
                      return (
                        <div className="space-y-2 w-full max-w-full min-w-0">
                          <div className="relative w-full max-w-full min-w-0">
                            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                            <input
                              type="text"
                              value={spProductSearch}
                              onChange={(e) => setSpProductSearch(e.target.value)}
                              placeholder="Cari produk spreading (SKU, nama, kategori)..."
                              className="w-full max-w-full min-w-0 min-h-[38px] rounded-xl border border-slate-300 bg-white pl-8 pr-8 text-xs sm:text-sm text-slate-950 focus:border-emerald-600 focus:outline-none"
                            />
                            {spProductSearch && (
                              <button
                                type="button"
                                onClick={() => setSpProductSearch('')}
                                aria-label="Hapus pencarian produk spreading"
                                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                          <div className="flex w-full max-w-full min-w-0 items-stretch gap-2">
                            <select
                              value={spSelectedProductId}
                              onChange={(e) => setSpSelectedProductId(e.target.value)}
                              className="flex-1 w-full max-w-full min-w-0 truncate min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-950 focus:border-emerald-600 focus:outline-none"
                            >
                              <option value="">
                                -- Pilih Produk ({spFilteredProducts.length} tersedia) --
                              </option>
                              {selectedSpProd &&
                                !spFilteredProducts.some(
                                  (p) => String(p.id) === String(selectedSpProd.id)
                                ) && (
                                  <option value={String(selectedSpProd.id)}>
                                    {selectedSpProd.name}
                                  </option>
                                )}
                              {spFilteredProducts.map((p) => (
                                <option key={p.id} value={String(p.id)}>
                                  {p.name}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={!spSelectedProductId}
                              onClick={() => {
                                const p = productMap.get(spSelectedProductId);
                                if (p && !spSelectedProducts.includes(p.name)) {
                                  setSpSelectedProducts((prev) => [...prev, p.name]);
                                }
                                setSpSelectedProductId('');
                              }}
                              className="inline-flex min-h-[42px] items-center gap-1 rounded-xl bg-emerald-700 px-3 text-xs font-extrabold text-white hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                            >
                              <Plus className="h-3.5 w-3.5 shrink-0" />
                              <span>Tambah</span>
                            </button>
                          </div>
                        </div>
                      );
                    })()}

                    {spSelectedProducts.length > 0 && (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 w-full max-w-full min-w-0 rounded-lg border border-emerald-200 bg-white px-3 py-2 text-xs">
                        {spSelectedProducts.map((name) => (
                          <span
                            key={name}
                            className="inline-flex max-w-full min-w-0 items-center gap-1 font-semibold text-slate-900"
                          >
                            <span className="truncate">{name}</span>
                            <button
                              type="button"
                              onClick={() =>
                                setSpSelectedProducts((prev) => prev.filter((x) => x !== name))
                              }
                              aria-label={`Hapus ${name}`}
                              className="rounded p-0.5 text-slate-400 hover:bg-red-50 hover:text-red-700 shrink-0"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}

                    <input
                      type="text"
                      value={spProductsNote}
                      onChange={(e) => setSpProductsNote(e.target.value)}
                      placeholder="Catatan tambahan produk / sample yang diberikan (opsional)..."
                      className="w-full max-w-full min-w-0 min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs sm:text-sm text-slate-950 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>

                  <div className="w-full max-w-full min-w-0">
                    <label className="block text-xs font-bold text-slate-900">
                      Catatan Spreading / Respon Pemilik
                    </label>
                    <textarea
                      rows={2}
                      value={spNotes}
                      onChange={(e) => setSpNotes(e.target.value)}
                      placeholder="Contoh: Tertarik coba 1 ctn minggu depan, sudah diberi tester & brosur harga..."
                      className="mt-1 w-full max-w-full min-w-0 rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-950 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                </div>
              ) : (
                <>
                  {stayActivityKind !== 'selling' && (
                    <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950">
                      <strong className="font-extrabold block">
                        Mode {stayActivityKind === 'sampling' ? 'Event / Sampling (Icip-icip)' : 'Display & Cek Stok'} (Penjualan Rp 0):
                      </strong>
                      <span>
                        Input produk terjual bersifat opsional. Anda dapat langsung mengirim laporan dengan melampirkan foto dokumentasi serta respon konsumen/outlet di catatan lapangan di bawah.
                      </span>
                    </div>
                  )}

                  <div className="w-full max-w-full min-w-0">
                    <label className="block text-sm font-bold text-slate-900">
                      Nama Outlet / Lokasi Stand
                    </label>
                    <input
                      type="text"
                      value={stayOutlet}
                      onChange={(e) => setStayOutlet(e.target.value)}
                      placeholder="Contoh: Supermarket Berkah Cabang Timur"
                      className="mt-1.5 w-full max-w-full min-w-0 min-h-[46px] rounded-xl border border-slate-300 px-3.5 text-sm font-medium text-slate-950 focus:border-orange-600 focus:outline-none"
                    />
                  </div>
                </>
              )}

              <div className="w-full max-w-full min-w-0">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 min-w-0">
                  <span className="text-sm font-bold text-slate-900">
                    Daftar Produk Terjual (Multi-Item) {stayActivityKind !== 'selling' ? '(Opsional)' : ''}
                  </span>
                  <span className="font-mono text-xs font-bold text-orange-700 shrink-0">
                    {stayTotals.totalQty} pack
                  </span>
                </div>
                {products.length === 0 ? (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs font-semibold text-amber-900">
                    Master produk kosong. Minta Admin menambahkan master produk terlebih dahulu.
                  </div>
                ) : (
                  renderProductLineRows(stayItems, setStayItems, {
                    allowTransactionSwitch: false,
                    defaultTransactionType: 'sell_out',
                  })
                )}
              </div>

              <div className="w-full max-w-full min-w-0 rounded-xl border border-amber-400 bg-slate-900 p-4 text-white flex flex-wrap items-center justify-between gap-3 overflow-hidden">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-amber-400">
                      Total Penjualan Sell Out (Otomatis)
                    </span>
                    <span className="rounded px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 border border-emerald-400 bg-emerald-950 text-emerald-200">
                      SELL OUT
                    </span>
                  </div>
                  <div className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-300 tabular-nums">
                    <span className="font-mono font-bold whitespace-nowrap">{stayTotals.totalQty} pack</span>
                    <span aria-hidden="true" className="text-slate-500">·</span>
                    <span className="font-mono font-bold text-amber-300 whitespace-nowrap">
                      {formatWeightTons(gramsToTons(stayTotals.totalWeightGrams))} ({formatWeightKg(gramsToKg(stayTotals.totalWeightGrams))})
                    </span>
                  </div>
                </div>
                <div className="font-mono text-lg sm:text-xl font-bold text-white tabular-nums leading-tight break-keep whitespace-nowrap shrink-0">
                  {formatRupiah(stayTotals.totalAmount)}
                </div>
              </div>

              <MultiPhotoPicker
                label="Upload Multi-Foto Kegiatan SPG/SPB"
                helperText="Stempel waktu & GPS otomatis"
                photos={stayPhotos}
                onChange={setStayPhotos}
                userName={user.fullName}
                activityLabel={`SPG/SPB: ${stayOutlet || 'Stand'}`}
                gpsPosition={gpsPosition}
                existingPhotoCountToday={todayUploadedPhotoCount}
                onExtraCompressionTriggered={notifyExtraCompression}
                onOpenCamera={() =>
                  setCamModal({
                    open: true,
                    target: 'stay_activity',
                    title: 'Foto Kegiatan SPG/SPB',
                    label: `SPG/SPB: ${stayOutlet || 'Stand'}`,
                  })
                }
                onOpenPhoto={onOpenPhoto}
              />

              <div className="w-full max-w-full min-w-0">
                <label className="block text-sm font-bold text-slate-900">
                  Catatan Transaksi / Display (Opsional)
                </label>
                <textarea
                  rows={2}
                  value={stayNotes}
                  onChange={(e) => setStayNotes(e.target.value)}
                  placeholder="Contoh: Stok display aman, promo bundling diminati."
                  className="mt-1.5 w-full max-w-full min-w-0 rounded-xl border border-slate-300 p-3 text-sm text-slate-950 focus:border-orange-600 focus:outline-none"
                />
              </div>

              <div className="w-full max-w-full min-w-0 rounded-xl border border-amber-300 bg-amber-50/40 p-3.5 sm:p-4">
                <label className="block text-sm font-extrabold text-slate-900">
                  Catatan Lapangan (Respon Konsumen / Stok Kosong / Kompetitor)
                </label>
                <textarea
                  rows={2}
                  value={stayFieldNotes}
                  onChange={(e) => setStayFieldNotes(e.target.value)}
                  placeholder="Catat temuan lapangan penting dari outlet hari ini..."
                  className="mt-1.5 w-full max-w-full min-w-0 rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-950 focus:border-orange-600 focus:outline-none"
                />
              </div>

              <SpgSmdChecklistForm
                value={stayChecklist}
                onChange={setStayChecklist}
                title="Ceklis Outlet SPG/SPB (Freezer, Banner & Stok)"
              />

              <div className="flex flex-col sm:flex-row gap-2.5 w-full max-w-full min-w-0">
                {editingReport && (
                  <button
                    type="button"
                    onClick={cancelEditReport}
                    className="flex min-h-[52px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-3 text-sm font-bold text-slate-800 hover:bg-slate-100 transition"
                  >
                    <X className="h-4 w-4" />
                    <span>Batal Revisi</span>
                  </button>
                )}
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex flex-1 min-h-[52px] items-center justify-center gap-2 rounded-xl bg-orange-600 px-5 py-3 text-sm font-extrabold text-white shadow-md hover:bg-orange-700 disabled:opacity-60 transition"
                >
                  <Send className="h-4 w-4" />
                  <span>
                    {submitting
                      ? 'Menyimpan...'
                      : editingReport
                      ? 'Simpan Revisi Laporan SPG/SPB'
                      : 'Kirim Laporan SPG/SPB'}
                  </span>
                </button>
              </div>
            </form>
          )}

          {/* ========== MODE 2: SMD / LEADER/SPV MOBILE ========== */}
          {mode === 'spg_mobile' && (
            <form
              onSubmit={handleSubmitMobile}
              className="w-full max-w-full min-w-0 overflow-x-hidden rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xs space-y-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-lg font-extrabold text-slate-950">
                      {user.employeeCategory === 'Leader/SPV'
                        ? 'Laporan Lapangan — Leader / SPV'
                        : 'Laporan Harian — SMD (Sales Merchandiser)'}
                    </h3>
                    {canChooseMobileTxType ? (
                      <div className="flex items-center gap-1">
                        <span className="rounded px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 border border-blue-300 bg-blue-50 text-blue-900">
                          SELL IN
                        </span>
                        <span className="rounded px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 border border-emerald-300 bg-emerald-50 text-emerald-900">
                          SELL OUT
                        </span>
                      </div>
                    ) : (
                      <span className="rounded px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 border border-emerald-300 bg-emerald-50 text-emerald-900">
                        SELL OUT
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-600">
                    Mencakup Laporan Kunjungan, Penawaran, Penjualan Produk (bisa pilih <strong>Sell In</strong> atau <strong>Sell Out</strong> per item), Multi-Foto Kegiatan, dan Catatan Lapangan.
                  </p>
                </div>
                <span className="rounded-lg border border-amber-400 bg-amber-50 px-2.5 py-1 text-xs font-extrabold text-slate-900 whitespace-nowrap shrink-0">
                  {user.employeeCategory}
                </span>
              </div>

              {/* 2A. Kunjungan */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-800">
                  1. Laporan Kunjungan
                </h4>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-bold text-slate-900">
                      Nama Toko / Klien / Lokasi Tujuan *
                    </label>
                    <input
                      type="text"
                      required
                      value={mobClient}
                      onChange={(e) => setMobClient(e.target.value)}
                      placeholder="Contoh: Toko Sembako Makmur"
                      className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-950 focus:border-orange-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-900">
                      Status Kunjungan
                    </label>
                    <select
                      value={mobStatus}
                      onChange={(e) => setMobStatus(e.target.value as any)}
                      className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
                    >
                      <option value="Selesai">Selesai</option>
                      <option value="Tertunda">Tertunda</option>
                      <option value="Butuh Tindak Lanjut">Butuh Tindak Lanjut</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-900">
                    Catatan Kunjungan
                  </label>
                  <textarea
                    rows={2}
                    value={mobNotes}
                    onChange={(e) => setMobNotes(e.target.value)}
                    placeholder="Contoh: Display rak depan dirapikan, stok minyak goreng menipis."
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-950 focus:border-orange-600 focus:outline-none"
                  />
                </div>
              </div>

              {/* 2B. Penawaran */}
              <div className="rounded-xl border border-amber-300 bg-amber-50/40 p-4 space-y-2">
                <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-900">
                  2. Laporan Penawaran
                </h4>
                <textarea
                  rows={2}
                  value={mobOfferNotes}
                  onChange={(e) => setMobOfferNotes(e.target.value)}
                  placeholder="Tuliskan produk / program promo / penawaran harga yang disampaikan ke klien..."
                  className="w-full rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-950 focus:border-orange-600 focus:outline-none"
                />
              </div>

              {/* 2C. Penjualan */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                  <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-900">
                    3. Laporan Penjualan (Opsional jika ada transaksi)
                  </h4>
                  <div className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-xs font-extrabold text-orange-700 tabular-nums">
                    <span className="whitespace-nowrap">{mobTotals.totalQty} pack</span>
                    <span aria-hidden="true" className="text-slate-400">·</span>
                    <span className="whitespace-nowrap">
                      {formatWeightTons(gramsToTons(mobTotals.totalWeightGrams))} ({formatWeightKg(gramsToKg(mobTotals.totalWeightGrams))})
                    </span>
                    <span aria-hidden="true" className="text-slate-400">·</span>
                    <span className="whitespace-nowrap break-keep">{formatRupiah(mobTotals.totalAmount)}</span>
                  </div>
                </div>

                {canChooseMobileTxType && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                    <div>
                      <div className="text-xs font-extrabold text-slate-900">
                        Tipe Transaksi Default Item Baru (SMD)
                      </div>
                      <div className="text-[11px] text-slate-600">
                        Pilih <strong>Sell In</strong> (pasok toko) atau <strong>Sell Out</strong> (jual keluar outlet). Setiap item juga dapat diubah langsung.
                      </div>
                    </div>
                    <div className="inline-flex rounded-xl border border-slate-300 bg-white p-1">
                      <button
                        type="button"
                        onClick={() => setMobDefaultTxType('sell_in')}
                        className={`rounded-lg px-3 py-1.5 text-xs font-extrabold transition whitespace-nowrap shrink-0 ${
                          mobDefaultTxType === 'sell_in'
                            ? 'bg-blue-700 text-white shadow-xs'
                            : 'text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        Sell In
                      </button>
                      <button
                        type="button"
                        onClick={() => setMobDefaultTxType('sell_out')}
                        className={`rounded-lg px-3 py-1.5 text-xs font-extrabold transition whitespace-nowrap shrink-0 ${
                          mobDefaultTxType === 'sell_out'
                            ? 'bg-emerald-700 text-white shadow-xs'
                            : 'text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        Sell Out
                      </button>
                    </div>
                  </div>
                )}

                {products.length > 0 &&
                  renderProductLineRows(mobItems, setMobItems, {
                    allowTransactionSwitch: canChooseMobileTxType,
                    defaultTransactionType: canChooseMobileTxType ? mobDefaultTxType : 'sell_out',
                  })}

                {mobTotals.totalQty > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="min-w-0 overflow-hidden rounded-xl border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-xs space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                        <span className="font-extrabold text-blue-950">Subtotal Sell In</span>
                        <span className="rounded px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 border border-blue-300 bg-white text-blue-900">
                          SELL IN
                        </span>
                      </div>
                      <div className="font-mono text-base sm:text-lg font-bold text-blue-950 tabular-nums leading-tight break-keep whitespace-nowrap">
                        {formatRupiah(mobTotals.sellInAmount)}
                      </div>
                      <div className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] font-bold text-blue-800 tabular-nums">
                        <span className="whitespace-nowrap">{mobTotals.sellInQty} pack</span>
                        <span aria-hidden="true" className="text-blue-400">·</span>
                        <span className="whitespace-nowrap">
                          {formatWeightTons(gramsToTons(mobTotals.sellInWeightGrams))} ({formatWeightKg(gramsToKg(mobTotals.sellInWeightGrams))})
                        </span>
                      </div>
                    </div>
                    <div className="min-w-0 overflow-hidden rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                        <span className="font-extrabold text-emerald-950">Subtotal Sell Out</span>
                        <span className="rounded px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 border border-emerald-300 bg-white text-emerald-900">
                          SELL OUT
                        </span>
                      </div>
                      <div className="font-mono text-base sm:text-lg font-bold text-emerald-950 tabular-nums leading-tight break-keep whitespace-nowrap">
                        {formatRupiah(mobTotals.sellOutAmount)}
                      </div>
                      <div className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] font-bold text-emerald-800 tabular-nums">
                        <span className="whitespace-nowrap">{mobTotals.sellOutQty} pack</span>
                        <span aria-hidden="true" className="text-emerald-400">·</span>
                        <span className="whitespace-nowrap">
                          {formatWeightTons(gramsToTons(mobTotals.sellOutWeightGrams))} ({formatWeightKg(gramsToKg(mobTotals.sellOutWeightGrams))})
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* 2D. Multi-Foto */}
              <MultiPhotoPicker
                label="4. Upload Multi-Foto Kegiatan (Kunjungan / Penawaran / Display)"
                helperText="Bisa lampirkan lebih dari 1 foto"
                photos={mobPhotos}
                onChange={setMobPhotos}
                userName={user.fullName}
                activityLabel={`SMD Mobile: ${mobClient || 'Klien'}`}
                gpsPosition={gpsPosition}
                existingPhotoCountToday={todayUploadedPhotoCount}
                onExtraCompressionTriggered={notifyExtraCompression}
                onOpenCamera={() =>
                  setCamModal({
                    open: true,
                    target: 'mobile_activity',
                    title: 'Foto Kegiatan Lapangan',
                    label: `Lapangan: ${mobClient || 'Klien'}`,
                  })
                }
                onOpenPhoto={onOpenPhoto}
              />

              {/* 2E. Catatan Lapangan */}
              <div className="rounded-xl border border-amber-300 bg-amber-50/40 p-4">
                <label className="block text-sm font-extrabold text-slate-900">
                  5. Catatan Lapangan (
                  {user.employeeCategory === 'Leader/SPV'
                    ? 'Pemantauan Tim / Kompetitor / Kondisi Pasar'
                    : 'Info Kompetitor / Kondisi Display / Peluang'}
                  )
                </label>
                <textarea
                  rows={2}
                  value={mobFieldNotes}
                  onChange={(e) => setMobFieldNotes(e.target.value)}
                  placeholder="Catat kondisi pasar, harga kompetitor, stok, atau tindak lanjut tim..."
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-950 focus:border-orange-600 focus:outline-none"
                />
              </div>

              <SpgSmdChecklistForm
                value={mobChecklist}
                onChange={setMobChecklist}
                title="Ceklis Kunjungan SMD (Freezer, Banner & Stok)"
              />

              <div className="flex flex-col sm:flex-row gap-2.5">
                {editingReport && (
                  <button
                    type="button"
                    onClick={cancelEditReport}
                    className="flex min-h-[52px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-3 text-sm font-bold text-slate-800 hover:bg-slate-100 transition"
                  >
                    <X className="h-4 w-4" />
                    <span>Batal Revisi</span>
                  </button>
                )}
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex flex-1 min-h-[52px] items-center justify-center gap-2 rounded-xl bg-orange-600 px-5 py-3 text-sm font-extrabold text-white shadow-md hover:bg-orange-700 disabled:opacity-60 transition"
                >
                  <Send className="h-4 w-4" />
                  <span>
                    {submitting
                      ? 'Menyimpan...'
                      : editingReport
                      ? 'Simpan Revisi Laporan'
                      : user.employeeCategory === 'Leader/SPV'
                      ? 'Kirim Laporan Lapangan'
                      : 'Kirim Laporan SMD'}
                  </span>
                </button>
              </div>
            </form>
          )}

          {/* ========== MODE 3: EVENT ========== */}
          {mode === 'event' && (
            <form
              onSubmit={handleSubmitEvent}
              className="w-full max-w-full min-w-0 overflow-x-hidden rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xs space-y-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-lg font-extrabold text-slate-950">
                      Laporan Harian — Event
                    </h3>
                    <span className="rounded px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 border border-emerald-300 bg-emerald-50 text-emerald-900">
                      SELL OUT (Otomatis)
                    </span>
                  </div>
                  <p className="text-xs text-slate-600">
                    Penjualan Event otomatis dicatat sebagai <strong>Sell Out</strong>. Catat target &amp; realisasi penjualan, pengunjung, rincian biaya, bukti transaksi, foto kegiatan, serta kendala/saran.
                  </p>
                </div>
                <span className="rounded-lg border border-amber-400 bg-amber-50 px-2.5 py-1 text-xs font-extrabold text-slate-900 whitespace-nowrap shrink-0">
                  {user.employeeCategory}
                </span>
              </div>

              <div>
                <label className="block text-sm font-bold text-slate-900">
                  Nama Kegiatan Event *
                </label>
                <input
                  type="text"
                  required
                  value={evName}
                  onChange={(e) => setEvName(e.target.value)}
                  placeholder="Contoh: Bazaar Pangan Murah Lapangan Merdeka"
                  className="mt-1.5 w-full min-h-[46px] rounded-xl border border-slate-300 px-4 text-sm font-medium text-slate-950 focus:border-orange-600 focus:outline-none"
                />
              </div>

              {/* Target & Realisasi Penjualan */}
              <div className="rounded-xl border border-amber-300 bg-amber-50/40 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-extrabold uppercase tracking-wide text-slate-900">
                      Penjualan Event (Rp)
                    </span>
                    <span className="rounded px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 border border-emerald-300 bg-emerald-50 text-emerald-900">
                      SELL OUT
                    </span>
                  </div>
                  <span className="font-mono text-xs font-extrabold text-orange-700">
                    Pencapaian: {evSalesPct}% (Selisih:{' '}
                    {formatRupiah(Number(evRealizedSales || 0) - Number(evTargetSales || 0))})
                  </span>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-bold text-slate-800">
                      Target Penjualan (Rp)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={evTargetSales}
                      onChange={(e) => setEvTargetSales(e.target.value)}
                      placeholder="0"
                      className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 font-mono text-sm font-bold text-slate-950 tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-800">
                      Realisasi Penjualan (Rp)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={evRealizedSales}
                      onChange={(e) => setEvRealizedSales(e.target.value)}
                      placeholder="0"
                      className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 font-mono text-sm font-bold text-slate-950 tabular-nums"
                    />
                  </div>
                </div>
              </div>

              {/* Target & Realisasi Pengunjung */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold uppercase tracking-wide text-slate-900">
                    Jumlah Pengunjung Event
                  </span>
                  <span className="font-mono text-xs font-extrabold text-blue-900">
                    Pencapaian: {evVisitorPct}%
                  </span>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-bold text-slate-800">
                      Target Pengunjung (Orang)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={evTargetVisitors}
                      onChange={(e) => setEvTargetVisitors(e.target.value)}
                      placeholder="0"
                      className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 font-mono text-sm font-bold text-slate-950 tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-800">
                      Realisasi Pengunjung (Orang)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={evRealizedVisitors}
                      onChange={(e) => setEvRealizedVisitors(e.target.value)}
                      placeholder="0"
                      className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 font-mono text-sm font-bold text-slate-950 tabular-nums"
                    />
                  </div>
                </div>
              </div>

              {/* Rincian Biaya Event */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-bold text-slate-900">Rincian Biaya Event</label>
                  <span className="font-mono text-sm font-extrabold text-slate-950 tabular-nums">
                    Total Biaya: {formatRupiah(evTotalExpense)}
                  </span>
                </div>
                {evExpenses.map((ex, idx) => (
                  <div key={ex.key} className="grid grid-cols-12 gap-2 items-center">
                    <input
                      type="text"
                      value={ex.name}
                      onChange={(e) =>
                        setEvExpenses((prev) =>
                          prev.map((r) => (r.key === ex.key ? { ...r, name: e.target.value } : r))
                        )
                      }
                      placeholder={`Pos biaya #${idx + 1} (mis. Sewa Tenda / Banner)`}
                      className="col-span-6 sm:col-span-7 min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm text-slate-950"
                    />
                    <input
                      type="number"
                      min={0}
                      value={ex.amount}
                      onChange={(e) =>
                        setEvExpenses((prev) =>
                          prev.map((r) => (r.key === ex.key ? { ...r, amount: e.target.value } : r))
                        )
                      }
                      placeholder="Nominal Rp"
                      className="col-span-4 sm:col-span-4 min-h-[42px] rounded-xl border border-slate-300 px-3 font-mono text-sm font-bold text-slate-950 tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setEvExpenses((prev) => prev.filter((r) => r.key !== ex.key))
                      }
                      className="col-span-2 sm:col-span-1 flex h-[42px] items-center justify-center rounded-xl border border-red-200 text-red-700 hover:bg-red-50"
                      title="Hapus pos biaya"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    setEvExpenses((prev) => [
                      ...prev,
                      { key: `exp_${Date.now()}_${Math.random()}`, name: '', amount: '' },
                    ])
                  }
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-900 hover:bg-slate-100"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Tambah Pos Biaya</span>
                </button>
              </div>

              {/* Bukti Transaksi Foto */}
              <div className="space-y-2">
                <label className="block text-sm font-bold text-slate-900">
                  Upload Bukti Transaksi Event (Foto)
                </label>
                {evTxPhoto ? (
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-300 bg-slate-50 p-3">
                    <button
                      type="button"
                      onClick={() =>
                        onOpenPhoto({
                          url: evTxPhoto.dataUrl,
                          title: `Bukti Transaksi · ${evName || 'Event'}`,
                          lat: gpsPosition?.lat,
                          lng: gpsPosition?.lng,
                        })
                      }
                      className="h-16 w-20 overflow-hidden rounded-lg border border-slate-300 bg-black shrink-0"
                    >
                      <img src={evTxPhoto.dataUrl} alt="Bukti transaksi" className="h-full w-full object-cover" />
                    </button>
                    <div className="flex-1 text-xs font-semibold text-emerald-800">
                      Foto bukti transaksi berstempel siap dikirim
                    </div>
                    <button
                      type="button"
                      onClick={() => setEvTxPhoto(null)}
                      className="rounded-lg bg-red-50 px-3 py-2 text-xs font-bold text-red-700 hover:bg-red-100"
                    >
                      Hapus
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      setCamModal({
                        open: true,
                        target: 'event_tx',
                        title: 'Foto Bukti Transaksi Event',
                        label: `Bukti Transaksi: ${evName || 'Event'}`,
                      })
                    }
                    className="flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl border border-dashed border-slate-400 bg-slate-50 px-4 py-2.5 text-xs sm:text-sm font-bold text-slate-800 hover:bg-slate-100"
                  >
                    <span>Ambil / Unggah Foto Bukti Transaksi</span>
                  </button>
                )}
              </div>

              {/* Multi-Foto Kegiatan Event */}
              <MultiPhotoPicker
                label="Upload Multi-Foto Kegiatan Event"
                helperText="Stempel waktu & GPS otomatis"
                photos={evActivityPhotos}
                onChange={setEvActivityPhotos}
                userName={user.fullName}
                activityLabel={`Event: ${evName || 'Kegiatan'}`}
                gpsPosition={gpsPosition}
                existingPhotoCountToday={todayUploadedPhotoCount}
                onExtraCompressionTriggered={notifyExtraCompression}
                onOpenCamera={() =>
                  setCamModal({
                    open: true,
                    target: 'event_activity',
                    title: 'Foto Kegiatan Event',
                    label: `Event: ${evName || 'Kegiatan'}`,
                  })
                }
                onOpenPhoto={onOpenPhoto}
              />

              {/* Kendala & Saran Perbaikan */}
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-sm font-bold text-slate-900">Kendala</label>
                  <textarea
                    rows={3}
                    value={evObstacles}
                    onChange={(e) => setEvObstacles(e.target.value)}
                    placeholder="Catat kendala operasional, cuaca, stok, dll..."
                    className="mt-1.5 w-full rounded-xl border border-slate-300 p-3 text-sm text-slate-950 focus:border-orange-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-sm font-bold text-slate-900">
                    Saran &amp; Perbaikan
                  </label>
                  <textarea
                    rows={3}
                    value={evSuggestions}
                    onChange={(e) => setEvSuggestions(e.target.value)}
                    placeholder="Masukan perbaikan untuk event berikutnya..."
                    className="mt-1.5 w-full rounded-xl border border-slate-300 p-3 text-sm text-slate-950 focus:border-orange-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="rounded-xl border border-amber-300 bg-amber-50/40 p-4">
                <label className="block text-sm font-extrabold text-slate-900">
                  Catatan Lapangan Event (Antusiasme Pengunjung / Logistik / Kompetitor)
                </label>
                <textarea
                  rows={2}
                  value={evFieldNotes}
                  onChange={(e) => setEvFieldNotes(e.target.value)}
                  placeholder="Catat kondisi lapangan penting selama kegiatan event..."
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-950 focus:border-orange-600 focus:outline-none"
                />
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5">
                {editingReport && (
                  <button
                    type="button"
                    onClick={cancelEditReport}
                    className="flex min-h-[52px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-3 text-sm font-bold text-slate-800 hover:bg-slate-100 transition"
                  >
                    <X className="h-4 w-4" />
                    <span>Batal Revisi</span>
                  </button>
                )}
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex flex-1 min-h-[52px] items-center justify-center gap-2 rounded-xl bg-orange-600 px-5 py-3 text-sm font-extrabold text-white shadow-md hover:bg-orange-700 disabled:opacity-60 transition"
                >
                  <Send className="h-4 w-4" />
                  <span>
                    {submitting
                      ? 'Menyimpan...'
                      : editingReport
                      ? 'Simpan Revisi Laporan Event'
                      : 'Kirim Laporan Event'}
                  </span>
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Right Summary Panel */}
        <div className="w-full max-w-full min-w-0 space-y-4 lg:col-span-4">
          <div className="w-full max-w-full min-w-0 overflow-hidden rounded-2xl border border-amber-400 bg-white p-4 sm:p-5 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-slate-950">
                Akumulasi Penjualan Hari Ini
              </h3>
              <ShoppingBag className="h-5 w-5 text-orange-600" />
            </div>

            <div className="grid grid-cols-1 gap-2.5">
              <div className="sell-in-dark-card min-w-0 overflow-hidden rounded-xl border border-[#3b82f6] bg-[#0c192e] p-3.5 shadow-sm space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                  <span className="sell-in-title text-xs font-extrabold text-[#93c5fd]">Total Sell In</span>
                  <span className="sell-in-badge rounded px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 border border-[#60a5fa]/60 bg-[#1d4ed8]/35 text-[#dbeafe]">
                    SELL IN
                  </span>
                </div>
                <div className="sell-in-amount font-mono text-lg sm:text-xl font-bold text-[#ffffff] tabular-nums leading-tight break-keep whitespace-nowrap">
                  {formatRupiah(todayData?.salesSummary.sellIn?.amount ?? 0)}
                </div>
                <div className="sell-in-chip inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg border border-[#3b82f6]/40 bg-[#16294a] px-2.5 py-1 font-mono text-[11px] font-bold text-[#bfdbfe] tabular-nums">
                  <span className="whitespace-nowrap">{todayData?.salesSummary.sellIn?.qty ?? 0} pack</span>
                  <span aria-hidden="true" className="sell-in-dot text-[#60a5fa]">·</span>
                  <span className="whitespace-nowrap">
                    {formatWeightTons(todayData?.salesSummary.sellIn?.weightTons ?? 0)} (
                    {formatWeightKg(todayData?.salesSummary.sellIn?.weightKg ?? 0)})
                  </span>
                </div>
              </div>

              <div className="sell-out-dark-card min-w-0 overflow-hidden rounded-xl border border-[#10b981] bg-[#07261e] p-3.5 shadow-sm space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                  <span className="sell-out-title text-xs font-extrabold text-[#6ee7b7]">Total Sell Out</span>
                  <span className="sell-out-badge rounded px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 border border-[#34d399]/60 bg-[#047857]/40 text-[#d1fae5]">
                    SELL OUT
                  </span>
                </div>
                <div className="sell-out-amount font-mono text-lg sm:text-xl font-bold text-[#ffffff] tabular-nums leading-tight break-keep whitespace-nowrap">
                  {formatRupiah(todayData?.salesSummary.sellOut?.amount ?? 0)}
                </div>
                <div className="sell-out-chip inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg border border-[#34d399]/40 bg-[#0c3b2e] px-2.5 py-1 font-mono text-[11px] font-bold text-[#a7f3d0] tabular-nums">
                  <span className="whitespace-nowrap">{todayData?.salesSummary.sellOut?.qty ?? 0} pack</span>
                  <span aria-hidden="true" className="sell-out-dot text-[#34d399]">·</span>
                  <span className="whitespace-nowrap">
                    {formatWeightTons(todayData?.salesSummary.sellOut?.weightTons ?? 0)} (
                    {formatWeightKg(todayData?.salesSummary.sellOut?.weightKg ?? 0)})
                  </span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-1 gap-2.5 border-t border-slate-100 pt-2.5">
              <div className="min-[420px]:col-span-2 lg:col-span-1 min-w-0 overflow-hidden rounded-xl bg-slate-900 p-3.5 text-white">
                <div className="text-[11px] font-medium text-amber-400">Total Omzet Gabungan</div>
                <div className="mt-0.5 font-mono text-lg sm:text-xl font-bold tabular-nums leading-tight break-keep whitespace-nowrap">
                  {formatRupiah(todayData?.salesSummary.totalAmount ?? 0)}
                </div>
              </div>
              <div className="min-w-0 overflow-hidden rounded-xl bg-slate-50 border border-slate-200 p-3">
                <div className="text-[11px] font-medium text-slate-600">Total Qty Gabungan</div>
                <div className="mt-0.5 font-mono text-base sm:text-lg font-bold text-slate-950 tabular-nums whitespace-nowrap">
                  {todayData?.salesSummary.totalQty ?? 0} pack
                </div>
              </div>
              <div className="min-w-0 overflow-hidden rounded-xl border border-amber-300 bg-amber-50/70 p-3">
                <div className="text-[11px] font-medium text-slate-700">Total Tonase Gabungan</div>
                <div className="mt-0.5 inline-flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-mono tabular-nums">
                  <span className="text-base sm:text-lg font-bold text-slate-950 whitespace-nowrap">
                    {formatWeightTons(todayData?.salesSummary.totalWeightTons ?? 0)}
                  </span>
                  <span className="text-xs font-semibold text-slate-600 whitespace-nowrap">
                    ({formatWeightKg(todayData?.salesSummary.totalWeightKg ?? 0)})
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <h3 className="text-sm font-extrabold text-slate-950">
              Laporan Harian Terkirim Hari Ini ({todayData?.dailyReports?.length ?? 0})
            </h3>
            {!todayData?.dailyReports?.length ? (
              <p className="mt-3 text-xs text-slate-500">
                Belum ada laporan SPG/SPB, SMD, atau Event hari ini.
              </p>
            ) : (
              <div className="mt-3 space-y-2.5 max-h-96 overflow-y-auto pr-1">
                {(todayData?.dailyReports || []).map((dr) => {
                  const drTx =
                    dr.transactionType ||
                    (dr.reportType === 'spg_stay' || dr.reportType === 'event' ? 'sell_out' : '');
                  const canRevise =
                    Number(dr.userId) === Number(user.id) &&
                    dr.dateKey === todayKey &&
                    !dr.isLocked;
                  const isBeingEdited = editingReport?.id === dr.id;
                  return (
                  <div
                    key={dr.id}
                    className={`rounded-xl border p-3 text-xs space-y-1.5 transition ${
                      isBeingEdited
                        ? 'border-orange-500 bg-amber-50/70 ring-1 ring-orange-400'
                        : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-extrabold text-orange-700">
                          {dr.reportType === 'spg_stay'
                            ? 'SPG/SPB'
                            : dr.reportType === 'spg_mobile'
                            ? 'SMD / Lapangan'
                            : 'Event'}
                        </span>
                        {(drTx === 'sell_in' || drTx === 'mixed') && (
                          <span className="rounded px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 border border-blue-300 bg-blue-50 text-blue-900">
                            SELL IN
                          </span>
                        )}
                        {(drTx === 'sell_out' || drTx === 'mixed') && (
                          <span className="rounded px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 border border-emerald-300 bg-emerald-50 text-emerald-900">
                            SELL OUT
                          </span>
                        )}
                        {dr.isRevised && (
                          <span className="rounded px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 border border-amber-300 bg-amber-100 text-amber-900">
                            Direvisi
                          </span>
                        )}
                      </div>
                      <span className="font-mono font-bold text-slate-900">
                        {formatRupiah(
                          dr.reportType === 'event' ? dr.realizedSalesAmount : dr.totalSalesAmount
                        )}
                      </span>
                    </div>
                    <div className="font-bold text-slate-950">
                      {dr.eventName || dr.clientName}
                    </div>
                    {(dr.salesItems?.length ?? 0) > 0 && (
                      <div className="space-y-0.5 font-mono text-[11px] text-slate-700">
                        {(dr.salesItems || []).map((it, idx) => (
                          <div key={idx} className="flex items-center justify-between gap-1.5">
                            <span>
                              • {it.productName} ({formatLineItemQtyText(it)})
                            </span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[9px] font-sans font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 border ${
                                it.transactionType === 'sell_in'
                                  ? 'border-blue-300 bg-blue-50 text-blue-900'
                                  : 'border-emerald-300 bg-emerald-50 text-emerald-900'
                              }`}
                            >
                              {it.transactionType === 'sell_in' ? 'SELL IN' : 'SELL OUT'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                    {dr.spgSmdChecklist && (
                      <SpgSmdChecklistDisplay checklist={dr.spgSmdChecklist} compact />
                    )}
                    {dr.fieldNotes && (
                      <div className="text-[11px] text-slate-600 italic">
                        Catatan Lapangan: {dr.fieldNotes}
                      </div>
                    )}
                    {((dr.photos?.length ?? 0) > 0 || (dr.adminAttachments?.length ?? 0) > 0) && (
                      <div className="flex gap-1.5 pt-1 overflow-x-auto">
                        {(dr.photos || []).map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() =>
                              onOpenPhoto({
                                url: p.photoUrl,
                                title: `${user.fullName} · ${dr.eventName || dr.clientName}`,
                                subtitle:
                                  p.photoKind === 'transaction_proof'
                                    ? 'Bukti Transaksi'
                                    : 'Foto Kegiatan',
                                notes: dr.fieldNotes || dr.notes,
                                lat: dr.lat ?? undefined,
                                lng: dr.lng ?? undefined,
                              })
                            }
                            className="h-10 w-10 shrink-0 overflow-hidden rounded-lg border border-slate-300"
                          >
                            <img src={p.photoUrl} alt="Foto laporan" className="h-full w-full object-cover" />
                          </button>
                        ))}
                        {dr.adminAttachments?.map((att) => (
                          <button
                            key={`att-${att.id}`}
                            type="button"
                            onClick={() =>
                              onOpenPhoto({
                                url: att.photoUrl,
                                title: `Lampiran Admin · ${dr.eventName || dr.clientName}`,
                                subtitle: formatDateTimeWIB(att.createdAt),
                                notes: att.note || `Diunggah oleh ${att.uploadedByName}`,
                              })
                            }
                            className="h-10 w-10 shrink-0 overflow-hidden rounded-lg border-2 border-amber-500"
                            title={att.note || 'Lampiran Admin'}
                          >
                            <img src={att.photoUrl} alt="Lampiran Admin" className="h-full w-full object-cover" />
                          </button>
                        ))}
                      </div>
                    )}
                    {canRevise && (
                      <div className="pt-1.5 border-t border-slate-200/80 flex items-center justify-end">
                        <button
                          type="button"
                          onClick={() => (isBeingEdited ? cancelEditReport() : startEditReport(dr))}
                          className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-extrabold transition ${
                            isBeingEdited
                              ? 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
                              : 'border border-orange-300 bg-orange-50 text-orange-800 hover:bg-orange-100'
                          }`}
                        >
                          {isBeingEdited ? (
                            <>
                              <X className="h-3 w-3" />
                              <span>Batal Revisi</span>
                            </>
                          ) : (
                            <>
                              <Edit3 className="h-3 w-3" />
                              <span>Revisi / Edit Laporan</span>
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      <CameraCaptureModal
        isOpen={camModal.open}
        title={camModal.title}
        userName={user.fullName}
        activityLabel={camModal.label}
        gpsPosition={gpsPosition}
        allowFileUpload={true}
        existingPhotoCountToday={todayUploadedPhotoCount + stagedNewCountForTarget(camModal.target)}
        onConfirm={handleCameraConfirm}
        onClose={() => setCamModal((prev) => ({ ...prev, open: false }))}
      />
    </div>
  );
};
