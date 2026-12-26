import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  ClipboardCopy,
  Edit3,
  FileText,
  MapPin,
  Navigation,
  Plus,
  Search,
  Send,
  ShieldCheck,
  ShoppingCart,
  Store,
  Tag,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { CUSTOMER_OUTLET_TYPES, normalizeCustomerPhone } from '../services/customerExcel';
import { GpsPosition } from '../hooks/useGeolocation';
import { QueuedAction } from '../hooks/useOfflineQueue';
import {
  Area,
  Customer,
  getManagementCreatorBadgeLabel,
  getRoleDisplayLabel,
  getRoleRank,
  LightboxPhoto,
  MyTodayResponse,
  NOO_REGISTRATION_STATUS_LABELS,
  NOO_REGISTRATION_STATUS_OPTIONS,
  NooRegistrationStatus,
  Product,
  SalesRepReport,
  SalesRepSubType,
  SubArea,
  User,
} from '../types';
import { apiFetch } from '../utils/api';
import { shouldTreatAsOfflineError } from '../utils/apiError';
import {
  buildCustomerNameAreaSubKey,
  calculatePoLineItemWeightGrams,
  formatDateID,
  formatLineItemQtyText,
  formatOrderItemsQtySummary,
  formatRupiah,
  formatTimeWIB,
  formatWeightKg,
  formatWeightTons,
  getTodayDateKeyJakarta,
  gramsToKg,
  gramsToTons,
  normalizeCustomerPhoneComparable,
  resolveProductGramasiGrams,
} from '../utils/format';
import { CompressedPhotoResult, countTodayUploadedPhotos } from '../utils/watermark';
import { CameraCaptureModal } from './CameraCaptureModal';
import { MultiPhotoPicker, StagedPhoto } from './MultiPhotoPicker';

interface SalesLineItem {
  key: string;
  productId: string;
  orderUnit: 'pack' | 'ctn';
  quantity: string;
  unitPrice: string;
  searchQuery?: string;
}

interface SalesRepPanelProps {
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
}

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.top = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export const SalesRepPanel: React.FC<SalesRepPanelProps> = ({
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
}) => {
  const todayKey = todayData?.dateKey || getTodayDateKeyJakarta();
  const userRank = getRoleRank(user.role);
  const isManagementRole = userRank >= 2 && userRank <= 5;
  const formTopRef = useRef<HTMLDivElement | null>(null);
  const [editingReport, setEditingReport] = useState<SalesRepReport | null>(null);
  const [subMode, setSubMode] = useState<SalesRepSubType>('po');
  const [submitting, setSubmitting] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const allowPriceAdjustment = todayData?.targets.allowPriceAdjustment ?? false;

  const [camModal, setCamModal] = useState<{
    open: boolean;
    target: 'penawaran' | 'po' | 'noo';
    title: string;
    label: string;
  }>({ open: false, target: 'po', title: '', label: '' });

  // ===== HIERARCHY AREA / SUB-AREA SCOPE =====
  const [scopedAreas, setScopedAreas] = useState<Area[]>([]);
  const [scopedSubAreas, setScopedSubAreas] = useState<SubArea[]>([]);
  const [scopeInfo, setScopeInfo] = useState<{
    isManagementRole: boolean;
    isCrossArea: boolean;
    hasScopeAccess: boolean;
    isSubAreaRestricted: boolean;
    scopeDescription: string;
  } | null>(null);
  const [selectedAreaId, setSelectedAreaId] = useState<string>(
    user.areaId ? String(user.areaId) : ''
  );
  const [selectedSubAreaId, setSelectedSubAreaId] = useState<string>(
    user.subAreaId ? String(user.subAreaId) : ''
  );

  // ===== 1. PENAWARAN PRODUK =====
  const [selectedOfferCustomerId, setSelectedOfferCustomerId] = useState('');
  const [offerCustomerSearch, setOfferCustomerSearch] = useState('');
  const [offerClient, setOfferClient] = useState('');
  const [offerNotes, setOfferNotes] = useState('');
  const [offerStatus, setOfferStatus] = useState('Diajukan');
  const [offerFollowUp, setOfferFollowUp] = useState('');
  const [offerFieldNotes, setOfferFieldNotes] = useState('');
  const [offerPhotos, setOfferPhotos] = useState<StagedPhoto[]>([]);

  // ===== 2. PURCHASE ORDER (PO) =====
  const [poCustomers, setPoCustomers] = useState<Customer[]>([]);
  const [poCustomerSearch, setPoCustomerSearch] = useState('');
  const [selectedPoCustomerId, setSelectedPoCustomerId] = useState('');
  const [poClient, setPoClient] = useState('');
  const [poItems, setPoItems] = useState<SalesLineItem[]>([
    { key: 'po_1', productId: '', orderUnit: 'ctn', quantity: '1', unitPrice: '', searchQuery: '' },
  ]);
  const [poNotes, setPoNotes] = useState('');
  const [poFieldNotes, setPoFieldNotes] = useState('');
  const [poPhotos, setPoPhotos] = useState<StagedPhoto[]>([]);

  // ===== 3. NOO (NEW OPEN OUTLET) =====
  const [nooName, setNooName] = useState('');
  const [nooAddress, setNooAddress] = useState('');
  const [nooOwner, setNooOwner] = useState('');
  const [nooPhone, setNooPhone] = useState('');
  const [nooType, setNooType] = useState('Toko Sembako');
  const [nooPotential, setNooPotential] = useState('');
  const [nooFormFilled, setNooFormFilled] = useState(false);
  const [nooKtpCompleted, setNooKtpCompleted] = useState(false);
  const [nooNpwpCompleted, setNooNpwpCompleted] = useState(false);
  const [nooSiupCompleted, setNooSiupCompleted] = useState(false);
  const [nooRegistrationStatus, setNooRegistrationStatus] =
    useState<NooRegistrationStatus>('sedang_proses_registrasi');
  const [nooFieldNotes, setNooFieldNotes] = useState('');
  const [nooPhotos, setNooPhotos] = useState<StagedPhoto[]>([]);

  // ===== QUICK ADD CUSTOMER MODAL (UNTUK PO WAJIB MASTER CUSTOMER) =====
  const [quickCustModalOpen, setQuickCustModalOpen] = useState(false);
  const [qcCode, setQcCode] = useState('');
  const [qcName, setQcName] = useState('');
  const [qcPhone, setQcPhone] = useState('');
  const [qcAddress, setQcAddress] = useState('');
  const [qcAreaId, setQcAreaId] = useState('');
  const [qcSubAreaId, setQcSubAreaId] = useState('');
  const [qcOutletType, setQcOutletType] = useState('');
  const [qcSaving, setQcSaving] = useState(false);
  const qcSavingRef = useRef(false);
  const [qcError, setQcError] = useState<string | null>(null);

  // Load Master Customer / Toko + cakupan Area & Sub Area sesuai hirarki role
  useEffect(() => {
    const cacheKey = `pbs_sales_rep_customers_cache_${user.id}`;
    const applyResponsePayload = (rawParsed: any) => {
      if (Array.isArray(rawParsed)) {
        setPoCustomers(rawParsed);
        return;
      }
      const list: Customer[] = Array.isArray(rawParsed?.customers) ? rawParsed.customers : [];
      const areasList: Area[] = Array.isArray(rawParsed?.scopedAreas) ? rawParsed.scopedAreas : [];
      const subAreasList: SubArea[] = Array.isArray(rawParsed?.scopedSubAreas)
        ? rawParsed.scopedSubAreas
        : [];
      const info = rawParsed?.scopeInfo || null;
      setPoCustomers(list);
      setScopedAreas(areasList);
      setScopedSubAreas(subAreasList);
      setScopeInfo(info);

      if (areasList.length > 0) {
        setSelectedAreaId((prev) => {
          if (prev && areasList.some((a) => String(a.id) === prev)) return prev;
          if (user.areaId && areasList.some((a) => a.id === user.areaId)) {
            return String(user.areaId);
          }
          if (areasList.length === 1 || isManagementRole) {
            return String(areasList[0].id);
          }
          return '';
        });
      }
      if (subAreasList.length > 0 && user.subAreaId) {
        setSelectedSubAreaId((prev) => {
          if (prev && subAreasList.some((sa) => String(sa.id) === prev)) return prev;
          if (subAreasList.some((sa) => sa.id === user.subAreaId)) {
            return String(user.subAreaId);
          }
          return '';
        });
      }
    };

    const loadFromCache = () => {
      try {
        const raw = localStorage.getItem(cacheKey);
        if (raw) applyResponsePayload(JSON.parse(raw));
      } catch {
        // ignore cache error
      }
    };

    let cancelled = false;
    const fetchCustomers = () => {
      if (!isOnline) {
        loadFromCache();
        return;
      }
      apiFetch<{
        customers: Customer[];
        scopedAreas?: Area[];
        scopedSubAreas?: SubArea[];
        scopeInfo?: {
          isManagementRole: boolean;
          isCrossArea: boolean;
          hasScopeAccess: boolean;
          isSubAreaRestricted: boolean;
          scopeDescription: string;
        };
      }>('/api/sales-rep/customers')
        .then((res) => {
          if (cancelled) return;
          applyResponsePayload(res);
          try {
            localStorage.setItem(cacheKey, JSON.stringify(res));
          } catch {
            // ignore storage quota
          }
        })
        .catch(() => {
          if (!cancelled) loadFromCache();
        });
    };

    fetchCustomers();

    const onCustomersUpdated = () => {
      fetchCustomers();
    };
    window.addEventListener('pbs-customers-updated', onCustomersUpdated);

    return () => {
      cancelled = true;
      window.removeEventListener('pbs-customers-updated', onCustomersUpdated);
    };
  }, [user.id, user.areaId, user.subAreaId, isOnline, isManagementRole]);

  const availableSubAreas = useMemo(() => {
    if (!selectedAreaId) return scopedSubAreas;
    return scopedSubAreas.filter((sa) => String(sa.areaId) === selectedAreaId);
  }, [scopedSubAreas, selectedAreaId]);

  const handleSelectScopeArea = (areaIdStr: string) => {
    setSelectedAreaId(areaIdStr);
    setSelectedSubAreaId((prevSub) => {
      if (!prevSub) return '';
      const stillValid = scopedSubAreas.some(
        (sa) => String(sa.id) === prevSub && (!areaIdStr || String(sa.areaId) === areaIdStr)
      );
      return stillValid ? prevSub : '';
    });
    if (selectedPoCustomerId) {
      const cust = poCustomers.find((c) => String(c.id) === selectedPoCustomerId);
      if (cust && areaIdStr && cust.areaId && String(cust.areaId) !== areaIdStr) {
        setSelectedPoCustomerId('');
      }
    }
    if (selectedOfferCustomerId) {
      const cust = poCustomers.find((c) => String(c.id) === selectedOfferCustomerId);
      if (cust && areaIdStr && cust.areaId && String(cust.areaId) !== areaIdStr) {
        setSelectedOfferCustomerId('');
      }
    }
  };

  const handleSelectScopeSubArea = (subAreaIdStr: string) => {
    setSelectedSubAreaId(subAreaIdStr);
    if (subAreaIdStr) {
      const sa = scopedSubAreas.find((item) => String(item.id) === subAreaIdStr);
      if (sa && String(sa.areaId) !== selectedAreaId) {
        setSelectedAreaId(String(sa.areaId));
      }
    }
    if (selectedPoCustomerId) {
      const cust = poCustomers.find((c) => String(c.id) === selectedPoCustomerId);
      if (cust && subAreaIdStr && cust.subAreaId && String(cust.subAreaId) !== subAreaIdStr) {
        setSelectedPoCustomerId('');
      }
    }
  };

  const selectedPoCustomer = useMemo(
    () => poCustomers.find((c) => String(c.id) === selectedPoCustomerId) || null,
    [poCustomers, selectedPoCustomerId]
  );

  const selectedOfferCustomer = useMemo(
    () => poCustomers.find((c) => String(c.id) === selectedOfferCustomerId) || null,
    [poCustomers, selectedOfferCustomerId]
  );

  const areaFilteredCustomers = useMemo(() => {
    return poCustomers.filter((c) => {
      if (isManagementRole && selectedAreaId && c.areaId && String(c.areaId) !== selectedAreaId) {
        return false;
      }
      if (isManagementRole && selectedSubAreaId && c.subAreaId && String(c.subAreaId) !== selectedSubAreaId) {
        return false;
      }
      return true;
    });
  }, [poCustomers, isManagementRole, selectedAreaId, selectedSubAreaId]);

  const filteredPoCustomers = useMemo(() => {
    const q = poCustomerSearch.trim().toLowerCase();
    if (!q) return areaFilteredCustomers;
    return areaFilteredCustomers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q) ||
        (c.areaName || '').toLowerCase().includes(q) ||
        (c.subAreaName || '').toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        (c.address || '').toLowerCase().includes(q)
    );
  }, [areaFilteredCustomers, poCustomerSearch]);

  const filteredOfferCustomers = useMemo(() => {
    const q = offerCustomerSearch.trim().toLowerCase();
    if (!q) return areaFilteredCustomers;
    return areaFilteredCustomers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q) ||
        (c.areaName || '').toLowerCase().includes(q) ||
        (c.subAreaName || '').toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q)
    );
  }, [areaFilteredCustomers, offerCustomerSearch]);

  const quickModalSubAreas = useMemo(() => {
    if (!qcAreaId) return [];
    return scopedSubAreas.filter((sa) => String(sa.areaId) === qcAreaId);
  }, [scopedSubAreas, qcAreaId]);

  const openQuickCustomerModal = () => {
    setQcCode('');
    setQcName(poCustomerSearch.trim());
    setQcPhone('');
    setQcAddress('');
    const defaultAreaId =
      selectedAreaId ||
      (user.areaId && scopedAreas.some((a) => a.id === user.areaId) ? String(user.areaId) : '') ||
      (scopedAreas.length === 1 ? String(scopedAreas[0].id) : '');
    setQcAreaId(defaultAreaId);
    const defaultSubId =
      selectedSubAreaId &&
      scopedSubAreas.some(
        (sa) => String(sa.id) === selectedSubAreaId && String(sa.areaId) === defaultAreaId
      )
        ? selectedSubAreaId
        : '';
    setQcSubAreaId(defaultSubId);
    setQcOutletType('');
    setQcError(null);
    setQuickCustModalOpen(true);
  };

  const handleQuickCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (qcSavingRef.current) return;
    setQcError(null);
    if (!isOnline) {
      setQcError(
        'Pendaftaran Master Customer baru membutuhkan koneksi internet aktif agar terhubung ke server.'
      );
      return;
    }
    const cleanName = qcName.trim();
    if (!cleanName) {
      setQcError('Nama Customer / Toko wajib diisi.');
      return;
    }
    const phoneCheck = normalizeCustomerPhone(qcPhone);
    if (!phoneCheck.valid) {
      setQcError(phoneCheck.reason || 'Format nomor HP tidak valid.');
      return;
    }
    if (isManagementRole && scopedAreas.length > 0 && !qcAreaId) {
      setQcError('Pilih Area cakupan customer terlebih dahulu.');
      return;
    }

    const cleanCode = qcCode.trim().toUpperCase();
    const targetAreaId = qcAreaId ? Number(qcAreaId) : null;
    const targetSubAreaId = qcAreaId && qcSubAreaId ? Number(qcSubAreaId) : null;
    if (cleanCode) {
      const dupCode = poCustomers.find(
        (c) => String(c.code || '').trim().toUpperCase() === cleanCode
      );
      if (dupCode) {
        setQcError(
          `Kode customer "${cleanCode}" sudah digunakan oleh "${dupCode.name}".`
        );
        return;
      }
    }
    const targetNasKey = buildCustomerNameAreaSubKey(
      cleanName,
      targetAreaId,
      targetSubAreaId
    );
    const dupByNas = poCustomers.find(
      (c) => buildCustomerNameAreaSubKey(c.name, c.areaId, c.subAreaId) === targetNasKey
    );
    if (dupByNas) {
      const inactiveNote = dupByNas.isActive === false ? ' (Nonaktif)' : '';
      setQcError(
        `Customer "${dupByNas.name}" pada area & sub-area yang sama sudah terdaftar dengan kode ${dupByNas.code}${inactiveNote}.`
      );
      return;
    }
    const targetPhoneKey = normalizeCustomerPhoneComparable(phoneCheck.normalized);
    if (targetPhoneKey) {
      const dupByPhone = poCustomers.find(
        (c) => normalizeCustomerPhoneComparable(c.phone) === targetPhoneKey
      );
      if (dupByPhone) {
        const inactiveNote = dupByPhone.isActive === false ? ' (Nonaktif)' : '';
        setQcError(
          `Nomor HP "${phoneCheck.normalized}" sudah terdaftar pada customer "${dupByPhone.name}" dengan kode ${dupByPhone.code}${inactiveNote}.`
        );
        return;
      }
    }

    qcSavingRef.current = true;
    setQcSaving(true);
    try {
      const areaObj = scopedAreas.find((a) => String(a.id) === qcAreaId) || null;
      const subAreaObj = scopedSubAreas.find((sa) => String(sa.id) === qcSubAreaId) || null;
      const res = await apiFetch<{ customer: Customer }>('/api/customers', {
        method: 'POST',
        body: JSON.stringify({
          code: cleanCode || undefined,
          name: cleanName,
          phone: phoneCheck.normalized,
          address: qcAddress.trim(),
          areaId: targetAreaId,
          subAreaId: targetSubAreaId,
          outletType: qcOutletType.trim(),
        }),
      });
      const created: Customer = {
        ...res.customer,
        areaName: res.customer.areaName || areaObj?.name || null,
        subAreaName: res.customer.subAreaName || subAreaObj?.name || null,
      };
      setPoCustomers((prev) => {
        const next = [created, ...prev.filter((c) => c.id !== created.id)].sort((a, b) =>
          a.name.localeCompare(b.name)
        );
        try {
          const cacheKey = `pbs_sales_rep_customers_cache_${user.id}`;
          const existingRaw = localStorage.getItem(cacheKey);
          const existingObj = existingRaw ? JSON.parse(existingRaw) : {};
          localStorage.setItem(
            cacheKey,
            JSON.stringify({
              ...(typeof existingObj === 'object' && existingObj ? existingObj : {}),
              customers: next,
            })
          );
        } catch {
          // ignore cache write failure
        }
        return next;
      });
      setSelectedPoCustomerId(String(created.id));
      setPoClient(created.name);
      setPoCustomerSearch('');
      if (created.areaId) setSelectedAreaId(String(created.areaId));
      if (created.subAreaId) setSelectedSubAreaId(String(created.subAreaId));
      setQuickCustModalOpen(false);
      onFeedback({
        type: 'ok',
        text: `Customer "${created.name}" [${created.code}] berhasil didaftarkan ke Master Customer dan otomatis dipilih untuk PO.`,
      });
      window.dispatchEvent(new CustomEvent('pbs-customers-updated'));
    } catch (err: any) {
      setQcError(err?.message || 'Gagal mendaftarkan customer baru.');
    } finally {
      qcSavingRef.current = false;
      setQcSaving(false);
    }
  };

  const handleSelectPoCustomer = (custIdStr: string) => {
    setSelectedPoCustomerId(custIdStr);
    if (!custIdStr) {
      setPoClient('');
      return;
    }
    const found = poCustomers.find((c) => String(c.id) === custIdStr);
    if (found) {
      setPoClient(found.name);
      if (found.areaId) setSelectedAreaId(String(found.areaId));
      if (found.subAreaId) setSelectedSubAreaId(String(found.subAreaId));
    }
  };

  const handleSelectOfferCustomer = (custIdStr: string) => {
    setSelectedOfferCustomerId(custIdStr);
    if (!custIdStr) return;
    const found = poCustomers.find((c) => String(c.id) === custIdStr);
    if (found) {
      setOfferClient(found.name);
      if (found.areaId) setSelectedAreaId(String(found.areaId));
      if (found.subAreaId) setSelectedSubAreaId(String(found.subAreaId));
    }
  };

  const productMap = useMemo(
    () => new Map(products.map((p) => [String(p.id), p])),
    [products]
  );
  const productByIdMap = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products]
  );

  const filterProductsByQuery = (query?: string) => {
    const q = (query || '').trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
    );
  };

  const poResolved = useMemo(() => {
    const lines: Array<{
      sku: string;
      name: string;
      unit: string;
      orderUnit: 'pack' | 'ctn';
      qty: number;
      packsPerCarton: number | null;
      equivalentPacks: number;
      unitPrice: number;
      subtotal: number;
    }> = [];
    let totalQty = 0;
    let totalAmount = 0;
    let totalWeightGrams = 0;
    for (const row of poItems) {
      const p = productMap.get(row.productId);
      if (!p) continue;
      const qty = Math.max(0, Math.round(Number(row.quantity || 0)));
      if (qty <= 0) continue;
      const canUseCtn = Boolean(p.packsPerCarton && p.packsPerCarton > 0);
      const orderUnit: 'pack' | 'ctn' = row.orderUnit === 'ctn' && canUseCtn ? 'ctn' : 'pack';
      const packsPerCarton = p.packsPerCarton ?? null;
      const equivalentPacks =
        orderUnit === 'ctn' && packsPerCarton ? qty * packsPerCarton : qty;
      const price =
        allowPriceAdjustment && row.unitPrice !== ''
          ? Math.max(0, Math.round(Number(row.unitPrice || 0)))
          : p.unitPrice;
      const subtotal = equivalentPacks * price;
      const gramasiGrams = resolveProductGramasiGrams(p) || 0;
      totalQty += equivalentPacks;
      totalAmount += subtotal;
      totalWeightGrams += equivalentPacks * gramasiGrams;
      lines.push({
        sku: p.sku,
        name: p.name,
        unit: p.unit,
        orderUnit,
        qty,
        packsPerCarton,
        equivalentPacks,
        unitPrice: price,
        subtotal,
      });
    }
    return { lines, totalQty, totalAmount, totalWeightGrams };
  }, [poItems, productMap, allowPriceAdjustment]);

  const updatePoRow = (key: string, patch: Partial<SalesLineItem>) => {
    setPoItems((prev) =>
      prev.map((row) => {
        if (row.key !== key) return row;
        const next = { ...row, ...patch };
        if (patch.productId !== undefined) {
          const p = productMap.get(patch.productId);
          next.unitPrice = p ? String(p.unitPrice) : '';
          if (!p) {
            next.orderUnit = 'ctn';
          } else if (p.packsPerCarton && p.packsPerCarton > 0) {
            next.orderUnit = 'ctn';
          } else {
            next.orderUnit = 'pack';
          }
        }
        return next;
      })
    );
  };

  const buildWhatsAppPoText = (
    client: string,
    lines: Array<{
      name: string;
      unit: string;
      orderUnit?: string;
      qty: number;
      packsPerCarton?: number | null;
      equivalentPacks?: number;
    }>,
    totalQty: number,
    notes: string,
    fieldNotes: string,
    dateStr?: string,
    customerMeta?: {
      code?: string;
      areaName?: string;
      phone?: string;
      address?: string;
    }
  ) => {
    const tgl = formatDateID(dateStr || getTodayDateKeyJakarta());
    const itemLines = lines.map((it, idx) => {
      const qtySummary = formatLineItemQtyText({
        quantity: it.qty,
        productUnit: it.unit,
        orderUnit: it.orderUnit,
        packsPerCarton: it.packsPerCarton,
        equivalentPacks: it.equivalentPacks,
      });
      return `${idx + 1}. ${it.name} — ${qtySummary}`;
    });
    const totalQtySummary = formatOrderItemsQtySummary(
      lines.map((l) => ({
        quantity: l.qty,
        productUnit: l.unit,
        orderUnit: l.orderUnit,
      })),
      totalQty
    );
    const clientLine = customerMeta?.code
      ? `Toko / Klien: *${client || '-'}* [${customerMeta.code}]`
      : `Toko / Klien: *${client || '-'}*`;
    const creatorLabel = isManagementRole ? getRoleDisplayLabel(user.role) : 'Sales Rep';
    return [
      `*PURCHASE ORDER (PO) — CV. PANGAN BERKAH SENTOSA*`,
      `Tanggal: ${tgl}`,
      `${creatorLabel}: ${user.fullName}${user.phone ? ` (${user.phone})` : ''}`,
      clientLine,
      customerMeta?.areaName ? `Wilayah Customer: ${customerMeta.areaName}` : '',
      customerMeta?.phone ? `No. HP Toko: ${customerMeta.phone}` : '',
      customerMeta?.address ? `Alamat Toko: ${customerMeta.address}` : '',
      `*Rincian Item PO:*`,
      ...itemLines,
      `Total Qty: ${totalQtySummary}`,
      notes ? `Catatan PO: ${notes}` : '',
      fieldNotes ? `Catatan Lapangan: ${fieldNotes}` : '',
    ]
      .filter((line) => line !== undefined && line !== null && line !== '')
      .join('\n')
      .replace(/\n{3,}/g, '\n\n');
  };

  const handleCopyDraftPoWa = async () => {
    if (!selectedPoCustomer || poResolved.lines.length === 0) {
      onFeedback({
        type: 'err',
        text: 'Pilih Customer terdaftar dari Master Customer dan minimal 1 item PO terlebih dahulu sebelum menyalin teks WA.',
      });
      return;
    }
    const text = buildWhatsAppPoText(
      selectedPoCustomer.name,
      poResolved.lines,
      poResolved.totalQty,
      poNotes.trim(),
      poFieldNotes.trim(),
      undefined,
      {
        code: selectedPoCustomer.code,
        areaName: selectedPoCustomer.areaName ?? undefined,
        phone: selectedPoCustomer.phone,
        address: selectedPoCustomer.address,
      }
    );
    const ok = await copyTextSafe(text);
    if (ok) {
      setCopiedId('draft');
      setTimeout(() => setCopiedId((c) => (c === 'draft' ? null : c)), 2500);
      onFeedback({
        type: 'ok',
        text: 'Teks PO berhasil disalin ke clipboard! Siap di-paste ke WhatsApp.',
      });
    } else {
      onFeedback({
        type: 'err',
        text: 'Browser memblokir salin otomatis. Silakan periksa izin clipboard perangkat.',
      });
    }
  };

  const handleCopySavedPoWa = async (sr: SalesRepReport) => {
    const lines = (Array.isArray(sr.poItems) ? sr.poItems : []).map((it) => ({
      name: it.productName,
      unit: it.productUnit,
      orderUnit: it.orderUnit,
      qty: it.quantity,
      packsPerCarton: it.packsPerCarton,
      equivalentPacks: it.equivalentPacks,
    }));
    const text = buildWhatsAppPoText(
      sr.clientName,
      lines,
      sr.poTotalQty,
      sr.notes,
      sr.fieldNotes,
      sr.dateKey,
      {
        code: sr.customerCode,
        areaName: sr.customerAreaName,
        phone: sr.customerPhone,
        address: sr.customerAddress,
      }
    );
    const ok = await copyTextSafe(text);
    if (ok) {
      setCopiedId(`saved_${sr.id}`);
      setTimeout(() => setCopiedId((c) => (c === `saved_${sr.id}` ? null : c)), 2500);
      onFeedback({
        type: 'ok',
        text: `Teks PO untuk ${sr.clientName} berhasil disalin! Siap di-paste ke WhatsApp.`,
      });
    }
  };

  const todayUploadedPhotoCount = useMemo(
    () => countTodayUploadedPhotos(todayData),
    [todayData]
  );

  const stagedNewCountForTarget = (target: 'penawaran' | 'po' | 'noo') => {
    const arr = target === 'penawaran' ? offerPhotos : target === 'po' ? poPhotos : nooPhotos;
    return arr.filter((p) => !p.existingFilename).length;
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
    if (target === 'penawaran') setOfferPhotos((p) => [...p, photo]);
    else if (target === 'po') setPoPhotos((p) => [...p, photo]);
    else if (target === 'noo') setNooPhotos((p) => [...p, photo]);
    if (meta?.tier === 'extra') {
      notifyExtraCompression(meta.photoNumberToday, meta.sizeKb);
    }
  };

  const cancelEditReport = () => {
    setEditingReport(null);
    setSelectedOfferCustomerId('');
    setOfferCustomerSearch('');
    setOfferClient('');
    setOfferNotes('');
    setOfferStatus('Diajukan');
    setOfferFollowUp('');
    setOfferFieldNotes('');
    setOfferPhotos([]);
    setSelectedPoCustomerId('');
    setPoCustomerSearch('');
    setPoClient('');
    setPoItems([{ key: `po_${Date.now()}`, productId: '', orderUnit: 'ctn', quantity: '1', unitPrice: '' }]);
    setPoNotes('');
    setPoFieldNotes('');
    setPoPhotos([]);
    setNooName('');
    setNooAddress('');
    setNooOwner('');
    setNooPhone('');
    setNooType('Toko Sembako');
    setNooPotential('');
    setNooFormFilled(false);
    setNooKtpCompleted(false);
    setNooNpwpCompleted(false);
    setNooSiupCompleted(false);
    setNooRegistrationStatus('sedang_proses_registrasi');
    setNooFieldNotes('');
    setNooPhotos([]);
    onFeedback(null);
  };

  const startEditReport = (sr: SalesRepReport) => {
    onFeedback(null);
    setEditingReport(sr);
    if (sr.areaId) setSelectedAreaId(String(sr.areaId));
    if (sr.subAreaId) setSelectedSubAreaId(String(sr.subAreaId));
    const targetSub: SalesRepSubType =
      sr.subType === 'po' || sr.subType === 'penawaran' || sr.subType === 'noo'
        ? sr.subType
        : 'penawaran';
    setSubMode(targetSub);

    const safePhotos: StagedPhoto[] = (Array.isArray(sr.photos) ? sr.photos : [])
      .filter((ph) => ph && ph.photoUrl)
      .map((ph) => ({
        dataUrl: ph.photoUrl,
        capturedAt: ph.capturedAt || sr.reportedAt || new Date().toISOString(),
        existingFilename: ph.photoFilename,
      }));

    if (targetSub === 'po') {
      setSelectedPoCustomerId(sr.customerId ? String(sr.customerId) : '');
      setPoClient(sr.clientName || '');
      const safePoItems = Array.isArray(sr.poItems) ? sr.poItems : [];
      setPoItems(
        safePoItems.length > 0
          ? safePoItems.map((it, idx) => {
              const pid = it?.productId ? String(it.productId) : '';
              const savedProd = pid ? productMap.get(pid) : undefined;
              const canUseSavedCtn = Boolean(
                savedProd?.packsPerCarton && savedProd.packsPerCarton > 0
              );
              return {
                key: `po_edit_${sr.id}_${idx}_${Date.now()}`,
                productId: pid,
                orderUnit: it?.orderUnit === 'ctn' && canUseSavedCtn ? 'ctn' : 'pack',
                quantity: String(it?.quantity ?? 1),
                unitPrice:
                  it?.unitPrice !== undefined && it?.unitPrice !== null ? String(it.unitPrice) : '',
              };
            })
          : [{ key: `po_edit_${Date.now()}`, productId: '', orderUnit: 'ctn', quantity: '1', unitPrice: '' }]
      );
      setPoNotes(sr.notes || '');
      setPoFieldNotes(sr.fieldNotes || '');
      setPoPhotos(safePhotos);
    } else if (targetSub === 'penawaran') {
      setSelectedOfferCustomerId(sr.customerId ? String(sr.customerId) : '');
      setOfferClient(sr.clientName || '');
      setOfferNotes(sr.offerNotes || '');
      setOfferStatus(sr.offerStatus || 'Diajukan');
      setOfferFollowUp(sr.followUpDate || '');
      setOfferFieldNotes(sr.fieldNotes || '');
      setOfferPhotos(safePhotos);
    } else {
      setNooName(sr.outletName || sr.clientName || '');
      setNooAddress(sr.outletAddress || '');
      setNooOwner(sr.outletOwner || '');
      setNooPhone(sr.outletPhone || '');
      setNooType(sr.outletType || 'Toko Sembako');
      setNooPotential(sr.outletPotential || '');
      setNooFormFilled(Boolean(sr.formFilled));
      setNooKtpCompleted(Boolean(sr.ktpCompleted));
      setNooNpwpCompleted(Boolean(sr.npwpCompleted));
      setNooSiupCompleted(Boolean(sr.siupCompleted));
      setNooRegistrationStatus(
        sr.registrationStatus === 'telah_disetujui'
          ? 'telah_disetujui'
          : 'sedang_proses_registrasi'
      );
      setNooFieldNotes(sr.fieldNotes || '');
      setNooPhotos(safePhotos);
    }

    window.setTimeout(() => {
      formTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  const dispatchSalesRep = async (
    payload: Record<string, any>,
    label: string,
    resetFn: () => void
  ) => {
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
        await apiFetch(`/api/sales-rep/reports/${editingReport.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        onFeedback({ type: 'ok', text: `Revisi ${label} berhasil disimpan!` });
        setEditingReport(null);
        resetFn();
        await onSubmitted();
      } else if (!isOnline) {
        enqueueOffline({ kind: 'sales_rep', payload, label });
        onFeedback({
          type: 'ok',
          text: `Mode Offline: "${label}" masuk antrean dan akan tersinkron otomatis saat online.`,
        });
        resetFn();
      } else {
        await apiFetch('/api/sales-rep/reports', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onFeedback({ type: 'ok', text: `${label} berhasil disimpan!` });
        resetFn();
        await onSubmitted();
      }
    } catch (err: any) {
      if (!editingReport && shouldTreatAsOfflineError(err)) {
        enqueueOffline({ kind: 'sales_rep', payload, label });
        onFeedback({
          type: 'ok',
          text: `Koneksi bermasalah. "${label}" disimpan ke antrean offline.`,
        });
        resetFn();
      } else {
        console.error('[SalesRepPanel] Gagal menyimpan laporan:', {
          status: err?.status,
          code: err?.code,
          message: err?.message,
          details: err?.details,
        });
        const prefix = err?.status ? `Gagal (${err.status}): ` : '';
        onFeedback({
          type: 'err',
          text: `${prefix}${err?.message || 'Gagal menyimpan laporan Sales Rep.'}`,
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const resolveEffectiveScopeIds = (cust?: Customer | null) => {
    const areaIdVal =
      cust?.areaId ?? (selectedAreaId ? Number(selectedAreaId) : null);
    const subAreaIdVal =
      cust?.subAreaId ?? (selectedSubAreaId ? Number(selectedSubAreaId) : null);
    return { areaId: areaIdVal, subAreaId: subAreaIdVal };
  };

  const validateManagementScopeBeforeSubmit = (cust?: Customer | null): boolean => {
    if (!isManagementRole) return true;
    if (scopeInfo && !scopeInfo.hasScopeAccess) {
      onFeedback({
        type: 'err',
        text: 'Anda belum memiliki penugasan Area atau tim bawahan untuk membuat PO/Penawaran.',
      });
      return false;
    }
    if (scopedAreas.length > 0 && !cust?.areaId && !selectedAreaId) {
      onFeedback({
        type: 'err',
        text: 'Pilih Area wilayah cakupan terlebih dahulu sebelum menyimpan.',
      });
      return false;
    }
    return true;
  };

  const handleSubmitOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateManagementScopeBeforeSubmit(selectedOfferCustomer)) return;
    if (!offerClient.trim() || !offerNotes.trim()) {
      onFeedback({
        type: 'err',
        text: 'Nama toko / klien dan detail penawaran wajib diisi.',
      });
      return;
    }
    const scopeIds = resolveEffectiveScopeIds(selectedOfferCustomer);
    const pos = gpsPosition || (await refreshPosition().catch(() => null));
    await dispatchSalesRep(
      {
        subType: 'penawaran',
        customerId: selectedOfferCustomer ? selectedOfferCustomer.id : null,
        areaId: scopeIds.areaId,
        subAreaId: scopeIds.subAreaId,
        clientName: offerClient.trim(),
        offerNotes: offerNotes.trim(),
        offerStatus,
        followUpDate: offerFollowUp,
        fieldNotes: offerFieldNotes.trim(),
        photos: offerPhotos,
        lat: pos?.lat ?? null,
        lng: pos?.lng ?? null,
        accuracy: pos?.accuracy ?? null,
        reportedAt: new Date().toISOString(),
      },
      `Penawaran Produk: ${offerClient.trim()}`,
      () => {
        setSelectedOfferCustomerId('');
        setOfferCustomerSearch('');
        setOfferClient('');
        setOfferNotes('');
        setOfferStatus('Diajukan');
        setOfferFollowUp('');
        setOfferFieldNotes('');
        setOfferPhotos([]);
      }
    );
  };

  const handleSubmitPo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPoCustomer) {
      onFeedback({
        type: 'err',
        text: 'Purchase Order (PO) wajib memilih Customer / Toko yang terdaftar di Master Customer. Klik "Input Data Customer Baru" jika toko belum tersedia.',
      });
      return;
    }
    if (!validateManagementScopeBeforeSubmit(selectedPoCustomer)) return;

    const validItems = poItems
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
          unitPrice:
            allowPriceAdjustment && it.unitPrice !== '' ? Number(it.unitPrice) : undefined,
        };
      });
    if (validItems.length === 0) {
      onFeedback({ type: 'err', text: 'Pilih minimal 1 item produk PO dengan Qty minimal 1.' });
      return;
    }
    const scopeIds = resolveEffectiveScopeIds(selectedPoCustomer);
    const pos = gpsPosition || (await refreshPosition().catch(() => null));
    await dispatchSalesRep(
      {
        subType: 'po',
        transactionType: 'sell_in',
        customerId: selectedPoCustomer.id,
        areaId: scopeIds.areaId,
        subAreaId: scopeIds.subAreaId,
        clientName: selectedPoCustomer.name,
        items: validItems,
        notes: poNotes.trim(),
        fieldNotes: poFieldNotes.trim(),
        photos: poPhotos,
        lat: pos?.lat ?? null,
        lng: pos?.lng ?? null,
        accuracy: pos?.accuracy ?? null,
        reportedAt: new Date().toISOString(),
      },
      `PO: ${selectedPoCustomer.name} (${formatRupiah(poResolved.totalAmount)})`,
      () => {
        setSelectedPoCustomerId('');
        setPoCustomerSearch('');
        setPoClient('');
        setPoItems([
          { key: `po_${Date.now()}`, productId: '', orderUnit: 'ctn', quantity: '1', unitPrice: '' },
        ]);
        setPoNotes('');
        setPoFieldNotes('');
        setPoPhotos([]);
      }
    );
  };

  const handleSubmitNoo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateManagementScopeBeforeSubmit(null)) return;
    if (!nooName.trim()) {
      onFeedback({ type: 'err', text: 'Nama Outlet / Toko Baru wajib diisi.' });
      return;
    }
    const scopeIds = resolveEffectiveScopeIds(null);
    const pos = gpsPosition || (await refreshPosition().catch(() => null));
    await dispatchSalesRep(
      {
        subType: 'noo',
        areaId: scopeIds.areaId,
        subAreaId: scopeIds.subAreaId,
        outletName: nooName.trim(),
        outletAddress: nooAddress.trim(),
        outletOwner: nooOwner.trim(),
        outletPhone: nooPhone.trim(),
        outletType: nooType,
        outletPotential: nooPotential.trim(),
        formFilled: nooFormFilled,
        ktpCompleted: nooKtpCompleted,
        npwpCompleted: nooNpwpCompleted,
        siupCompleted: nooSiupCompleted,
        registrationStatus: nooRegistrationStatus,
        fieldNotes: nooFieldNotes.trim(),
        photos: nooPhotos,
        lat: pos?.lat ?? null,
        lng: pos?.lng ?? null,
        accuracy: pos?.accuracy ?? null,
        reportedAt: new Date().toISOString(),
      },
      `NOO Outlet Baru: ${nooName.trim()}`,
      () => {
        setNooName('');
        setNooAddress('');
        setNooOwner('');
        setNooPhone('');
        setNooType('Toko Sembako');
        setNooPotential('');
        setNooFormFilled(false);
        setNooKtpCompleted(false);
        setNooNpwpCompleted(false);
        setNooSiupCompleted(false);
        setNooRegistrationStatus('sedang_proses_registrasi');
        setNooFieldNotes('');
        setNooPhotos([]);
      }
    );
  };

  const todaySalesRepReports = todayData?.salesRepReports || [];
  const todayPoTotal = todaySalesRepReports
    .filter((r) => r.subType === 'po')
    .reduce((sum, r) => sum + r.poTotalAmount, 0);
  const todayPoWeightGrams = useMemo(
    () =>
      todaySalesRepReports
        .filter((r) => r.subType === 'po')
        .reduce(
          (sum, r) =>
            sum +
            r.poItems.reduce(
              (s, it) => s + calculatePoLineItemWeightGrams(it, productByIdMap),
              0
            ),
          0
        ),
    [todaySalesRepReports, productByIdMap]
  );
  const todayPoPackQty = todaySalesRepReports
    .filter((r) => r.subType === 'po')
    .reduce((sum, r) => sum + (r.poTotalQty || 0), 0);
  const todayNooCount = todaySalesRepReports.filter((r) => r.subType === 'noo').length;

  return (
    <div className="space-y-5">
      {/* Sub-mode Switcher for Sales Representatif / Manajemen */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3 sm:p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-slate-950">
              {isManagementRole
                ? `Buat PO & Penawaran — ${getRoleDisplayLabel(user.role)}`
                : 'Laporan Kerja — Sales Representatif'}
            </h2>
            <p className="text-xs text-slate-600">
              {isManagementRole
                ? 'Buat Purchase Order (PO) dan Penawaran Produk sesuai cakupan wilayah & tim bawahan Anda.'
                : 'Kelola Purchase Order (PO + Salin ke WA) dan Penawaran Produk.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded-lg border border-blue-300 bg-blue-50 px-2.5 py-1 text-xs font-extrabold uppercase tracking-wide text-blue-900 whitespace-nowrap shrink-0">
              SELL IN (Otomatis)
            </span>
            <span className="rounded-lg border border-amber-400 bg-amber-50 px-2.5 py-1 text-xs font-extrabold text-slate-900 whitespace-nowrap shrink-0">
              {isManagementRole
                ? `Role: ${getRoleDisplayLabel(user.role)}`
                : 'Kategori: Sales Representatif'}
            </span>
          </div>
        </div>

        {isManagementRole && scopeInfo && (
          <div
            className={`mb-3 rounded-xl border px-3 py-2 text-xs flex flex-wrap items-center gap-2 ${
              scopeInfo.hasScopeAccess
                ? 'border-indigo-200 bg-indigo-50/70 text-indigo-950'
                : 'border-red-300 bg-red-50 text-red-900'
            }`}
          >
            {scopeInfo.hasScopeAccess ? (
              <ShieldCheck className="h-4 w-4 text-indigo-600 shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-red-600 shrink-0" />
            )}
            <div className="min-w-0 flex-1">
              <span className="font-extrabold">Cakupan Hirarki: </span>
              <span>{scopeInfo.scopeDescription}</span>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setSubMode('po')}
            className={`flex items-center gap-3 rounded-xl border p-3.5 text-left transition ${
              subMode === 'po'
                ? 'border-orange-600 bg-orange-600 text-white shadow-sm'
                : 'border-slate-200 bg-slate-50 text-slate-900 hover:border-orange-400'
            }`}
          >
            <ShoppingCart
              className={`h-5 w-5 shrink-0 ${subMode === 'po' ? 'text-amber-300' : 'text-orange-600'}`}
            />
            <div>
              <div className="text-sm font-extrabold">1. PO (Purchase Order)</div>
              <div className={`text-[11px] ${subMode === 'po' ? 'text-orange-100' : 'text-slate-600'}`}>
                Input item PO &amp; salin teks ke WhatsApp
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setSubMode('penawaran')}
            className={`flex items-center gap-3 rounded-xl border p-3.5 text-left transition ${
              subMode === 'penawaran'
                ? 'border-orange-600 bg-orange-600 text-white shadow-sm'
                : 'border-slate-200 bg-slate-50 text-slate-900 hover:border-orange-400'
            }`}
          >
            <Tag
              className={`h-5 w-5 shrink-0 ${
                subMode === 'penawaran' ? 'text-amber-300' : 'text-orange-600'
              }`}
            />
            <div>
              <div className="text-sm font-extrabold">2. Penawaran Produk</div>
              <div
                className={`text-[11px] ${
                  subMode === 'penawaran' ? 'text-orange-100' : 'text-slate-600'
                }`}
              >
                Catat promo, harga &amp; tindak lanjut klien
              </div>
            </div>
          </button>
        </div>
      </div>

      {editingReport && (
        <div
          ref={formTopRef}
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-amber-400 bg-amber-50 px-4 py-3 text-amber-950 shadow-xs"
        >
          <div className="flex items-center gap-2.5 text-xs sm:text-sm font-bold">
            <Edit3 className="h-4 w-4 text-orange-600 shrink-0" />
            <span>
              Mode Revisi Laporan Sales Rep:{' '}
              <strong>
                {editingReport.subType === 'noo'
                  ? editingReport.outletName
                  : editingReport.clientName || 'Laporan'}
              </strong>
            </span>
          </div>
          <button
            type="button"
            onClick={cancelEditReport}
            className="inline-flex items-center gap-1 rounded-lg border border-amber-400 bg-white px-3 py-1.5 text-xs font-extrabold text-slate-900 hover:bg-amber-100"
          >
            <X className="h-3.5 w-3.5" />
            <span>Batal Revisi</span>
          </button>
        </div>
      )}

      <div ref={!editingReport ? formTopRef : undefined} className="grid gap-5 lg:grid-cols-12">
        <div className="lg:col-span-8">
          {/* ==================== SUB-MODE: PO (PURCHASE ORDER) ==================== */}
          {subMode === 'po' && (
            <form
              onSubmit={handleSubmitPo}
              className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs space-y-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-lg font-extrabold text-slate-950">
                      Input Purchase Order (PO)
                    </h3>
                    <span className="rounded px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 border border-blue-300 bg-blue-50 text-blue-900">
                      SELL IN
                    </span>
                  </div>
                  <p className="text-xs text-slate-600">
                    Transaksi PO Sales Representatif otomatis terkunci sebagai <strong>Sell In</strong>. Pilih produk, simpan PO, dan salin ringkasan untuk WhatsApp.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleCopyDraftPoWa}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border-2 border-emerald-600 bg-emerald-50 px-3.5 py-2 text-xs font-extrabold text-emerald-900 hover:bg-emerald-100 transition"
                >
                  {copiedId === 'draft' ? (
                    <Check className="h-4 w-4 text-emerald-700" />
                  ) : (
                    <ClipboardCopy className="h-4 w-4 text-emerald-700" />
                  )}
                  <span>{copiedId === 'draft' ? 'Tersalin!' : 'Salin Teks PO ke WA'}</span>
                </button>
              </div>

              {/* Master Customer / Toko Picker (WAJIB TERDAFTAR) + Cakupan Wilayah */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Building2 className="h-4 w-4 text-orange-600 shrink-0" />
                    <span className="text-xs font-extrabold uppercase tracking-wide text-slate-900">
                      Customer / Toko Tujuan PO (Wajib Terdaftar) *
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-blue-50 border border-blue-200 px-2 py-0.5 text-[11px] font-bold text-blue-900 tabular-nums">
                      {isManagementRole
                        ? `Sesuai Hirarki Area (${filteredPoCustomers.length} toko)`
                        : `Master Customer (${filteredPoCustomers.length} toko)`}
                    </span>
                    <button
                      type="button"
                      onClick={openQuickCustomerModal}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-orange-600 px-2.5 py-1 text-[11px] font-extrabold text-white hover:bg-orange-700 transition whitespace-nowrap shrink-0"
                    >
                      <UserPlus className="h-3.5 w-3.5 shrink-0" />
                      <span>Input Data Customer Baru</span>
                    </button>
                  </div>
                </div>

                {isManagementRole && scopedAreas.length > 0 && (
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700">
                        Area Tujuan *
                      </label>
                      <select
                        value={selectedAreaId}
                        disabled={scopedAreas.length <= 1}
                        onChange={(e) => handleSelectScopeArea(e.target.value)}
                        className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs sm:text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-700"
                      >
                        {scopedAreas.length > 1 && <option value="">-- Pilih Area Cakupan --</option>}
                        {scopedAreas.map((a) => (
                          <option key={a.id} value={String(a.id)}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    {availableSubAreas.length > 0 && (
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700">
                          Sub Area (Opsional)
                        </label>
                        <select
                          value={selectedSubAreaId}
                          onChange={(e) => handleSelectScopeSubArea(e.target.value)}
                          className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs sm:text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
                        >
                          <option value="">-- Semua Sub Area dalam Cakupan --</option>
                          {availableSubAreas.map((sa) => (
                            <option key={sa.id} value={String(sa.id)}>
                              {sa.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={poCustomerSearch}
                      onChange={(e) => setPoCustomerSearch(e.target.value)}
                      placeholder="Cari customer terdaftar (nama, kode, wilayah, HP, alamat)..."
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-xs sm:text-sm text-slate-950 focus:border-orange-600 focus:outline-none"
                    />
                  </div>
                  <select
                    required
                    value={selectedPoCustomerId}
                    onChange={(e) => handleSelectPoCustomer(e.target.value)}
                    className={`w-full min-h-[44px] rounded-xl border bg-white px-3 text-xs sm:text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none ${
                      !selectedPoCustomer ? 'border-amber-400' : 'border-emerald-400'
                    }`}
                  >
                    <option value="">
                      -- Pilih dari Master Customer ({filteredPoCustomers.length} toko tersedia) --
                    </option>
                    {filteredPoCustomers.map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        [{c.code}] {c.name}
                        {c.areaName ? ` — ${c.areaName}` : ''}
                        {c.subAreaName ? ` › ${c.subAreaName}` : ''}
                        {c.phone ? ` (${c.phone})` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                {selectedPoCustomer ? (
                  <div className="rounded-xl border border-emerald-300 bg-emerald-50/70 p-3 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-extrabold text-slate-950">
                        [{selectedPoCustomer.code}] {selectedPoCustomer.name}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleSelectPoCustomer('')}
                        className="rounded-md border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                      >
                        Ganti Customer
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-slate-700">
                      {selectedPoCustomer.areaName && (
                        <span>
                          Wilayah: <strong>{selectedPoCustomer.areaName}</strong>
                          {selectedPoCustomer.subAreaName ? ` › ${selectedPoCustomer.subAreaName}` : ''}
                        </span>
                      )}
                      {selectedPoCustomer.phone && (
                        <span>
                          HP: <strong className="font-mono">{selectedPoCustomer.phone}</strong>
                        </span>
                      )}
                      {selectedPoCustomer.outletType && (
                        <span>
                          Tipe: <strong>{selectedPoCustomer.outletType}</strong>
                        </span>
                      )}
                    </div>
                    {selectedPoCustomer.address && (
                      <div className="text-slate-600">Alamat: {selectedPoCustomer.address}</div>
                    )}
                  </div>
                ) : (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 space-y-2">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <div className="font-extrabold">
                          {areaFilteredCustomers.length === 0
                            ? 'Belum ada data customer di Master Customer untuk cakupan Anda.'
                            : poCustomerSearch.trim() && filteredPoCustomers.length === 0
                            ? `Customer "${poCustomerSearch.trim()}" tidak ditemukan di Master Customer.`
                            : 'Wajib pilih Customer / Toko yang sudah terdaftar di Master Customer.'}
                        </div>
                        <p className="text-amber-900 leading-relaxed">
                          Input toko manual dinonaktifkan. Sales &amp; tim wajib mendaftarkan data customer ke Master Customer terlebih dahulu sebelum membuat Purchase Order (PO).
                        </p>
                      </div>
                    </div>
                    <div>
                      <button
                        type="button"
                        onClick={openQuickCustomerModal}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-extrabold text-white hover:bg-slate-800 transition"
                      >
                        <UserPlus className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                        <span>Input Data Customer Baru</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold text-slate-900">Item Purchase Order</span>
                  <span className="font-mono text-xs font-bold text-orange-700">
                    {formatOrderItemsQtySummary(
                      poResolved.lines.map((l) => ({
                        quantity: l.qty,
                        productUnit: l.unit,
                        orderUnit: l.orderUnit,
                      })),
                      poResolved.totalQty
                    )}
                  </span>
                </div>

                {products.length === 0 ? (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs font-semibold text-amber-900">
                    Master produk kosong. Minta Admin menambahkan master produk terlebih dahulu.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {poItems.map((item, idx) => {
                      const prod = productMap.get(item.productId);
                      const rowSearch = item.searchQuery || '';
                      const rowFilteredProducts = filterProductsByQuery(rowSearch);
                      const qty = Math.max(0, Math.round(Number(item.quantity || 0)));
                      const hasPacksConfig = Boolean(prod?.packsPerCarton && prod.packsPerCarton > 0);
                      const effectiveUnit: 'pack' | 'ctn' = prod
                        ? item.orderUnit === 'ctn' && hasPacksConfig
                          ? 'ctn'
                          : 'pack'
                        : item.orderUnit;
                      const packsPerCarton = prod?.packsPerCarton ?? null;
                      const equivalentPacks =
                        prod && effectiveUnit === 'ctn' && packsPerCarton
                          ? qty * packsPerCarton
                          : qty;
                      const price =
                        prod && allowPriceAdjustment && item.unitPrice !== ''
                          ? Math.max(0, Math.round(Number(item.unitPrice || 0)))
                          : prod?.unitPrice || 0;
                      const subtotal = equivalentPacks * price;
                      return (
                        <div
                          key={item.key}
                          className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-extrabold text-slate-700">
                              Item PO #{idx + 1}
                            </span>
                            {poItems.length > 1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setPoItems((prev) => prev.filter((r) => r.key !== item.key))
                                }
                                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-bold text-red-700 hover:bg-red-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>Hapus</span>
                              </button>
                            )}
                          </div>
                          <div className="relative">
                            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                            <input
                              type="text"
                              value={rowSearch}
                              onChange={(e) =>
                                updatePoRow(item.key, { searchQuery: e.target.value })
                              }
                              placeholder={`Cari produk Item #${idx + 1} (SKU, nama, kategori)...`}
                              className="w-full min-h-[38px] rounded-xl border border-slate-300 bg-white pl-8 pr-8 text-xs sm:text-sm text-slate-950 focus:border-orange-600 focus:outline-none"
                            />
                            {rowSearch && (
                              <button
                                type="button"
                                onClick={() => updatePoRow(item.key, { searchQuery: '' })}
                                aria-label="Hapus pencarian produk"
                                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                          <select
                            value={item.productId}
                            onChange={(e) => updatePoRow(item.key, { productId: e.target.value })}
                            className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
                          >
                            <option value="">
                              -- Pilih Produk ({rowFilteredProducts.length} tersedia) --
                            </option>
                            {prod &&
                              !rowFilteredProducts.some((p) => String(p.id) === String(prod.id)) && (
                                <option value={String(prod.id)}>{prod.name}</option>
                              )}
                            {rowFilteredProducts.map((p) => (
                              <option key={p.id} value={String(p.id)}>
                                {p.name}
                              </option>
                            ))}
                          </select>

                          {prod && (
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px]">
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

                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                            <div>
                              <label className="block text-[11px] font-bold text-slate-700">
                                Satuan
                              </label>
                              <select
                                value={effectiveUnit}
                                disabled={!prod}
                                onChange={(e) =>
                                  updatePoRow(item.key, {
                                    orderUnit: e.target.value as 'pack' | 'ctn',
                                  })
                                }
                                className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-2.5 text-sm font-bold text-slate-950 disabled:bg-slate-100"
                              >
                                <option value="ctn" disabled={Boolean(prod) && !hasPacksConfig}>
                                  {!prod
                                    ? 'ctn'
                                    : hasPacksConfig
                                    ? `ctn (${packsPerCarton} pack)`
                                    : 'ctn (belum diatur)'}
                                </option>
                                <option value="pack">pack</option>
                              </select>
                            </div>
                            <div>
                              <label className="block text-[11px] font-bold text-slate-700">
                                Qty ({effectiveUnit})
                              </label>
                              <input
                                type="number"
                                min={1}
                                step={1}
                                value={item.quantity}
                                onChange={(e) =>
                                  updatePoRow(item.key, { quantity: e.target.value })
                                }
                                className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm font-bold text-slate-950 tabular-nums"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-bold text-slate-700">
                                Harga / Pack {allowPriceAdjustment ? '(Edit)' : ''}
                              </label>
                              <input
                                type="number"
                                min={0}
                                disabled={!allowPriceAdjustment || !prod}
                                value={prod ? item.unitPrice : ''}
                                onChange={(e) =>
                                  updatePoRow(item.key, { unitPrice: e.target.value })
                                }
                                className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm font-bold text-slate-950 disabled:bg-slate-100 tabular-nums"
                              />
                            </div>
                            <div className="flex flex-col justify-end">
                              <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 min-h-[42px] flex flex-col justify-center">
                                <div className="text-[10px] font-bold text-slate-600">
                                  Subtotal {effectiveUnit === 'ctn' && prod ? `(${equivalentPacks} pack)` : 'PO'}
                                </div>
                                <div className="font-mono text-sm font-extrabold text-orange-700 tabular-nums">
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
                        setPoItems((prev) => [
                          ...prev,
                          {
                            key: `po_${Date.now()}_${Math.random()}`,
                            productId: '',
                            orderUnit: 'ctn',
                            quantity: '1',
                            unitPrice: '',
                          },
                        ])
                      }
                      className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-orange-400 bg-orange-50 px-4 py-2 text-xs sm:text-sm font-extrabold text-orange-800 hover:bg-orange-100"
                    >
                      <Plus className="h-4 w-4" />
                      <span>Tambah Item PO</span>
                    </button>
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-amber-400 bg-slate-900 p-4 text-white flex flex-wrap items-center justify-between gap-3 overflow-hidden">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-amber-400">
                      Total Nilai Purchase Order (Sell In)
                    </span>
                    <span className="rounded px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 border border-blue-400 bg-blue-950 text-blue-200">
                      SELL IN
                    </span>
                  </div>
                  <div className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-300 tabular-nums">
                    <span className="font-mono font-bold whitespace-nowrap">
                      {formatOrderItemsQtySummary(
                        poResolved.lines.map((l) => ({
                          quantity: l.qty,
                          productUnit: l.unit,
                          orderUnit: l.orderUnit,
                        })),
                        poResolved.totalQty
                      )}
                    </span>
                    <span aria-hidden="true" className="text-slate-500">·</span>
                    <span className="font-mono font-bold text-amber-300 whitespace-nowrap">
                      {formatWeightTons(gramsToTons(poResolved.totalWeightGrams))} ({formatWeightKg(gramsToKg(poResolved.totalWeightGrams))})
                    </span>
                  </div>
                </div>
                <div className="font-mono text-lg sm:text-xl font-bold text-white tabular-nums leading-tight break-keep whitespace-nowrap shrink-0">
                  {formatRupiah(poResolved.totalAmount)}
                </div>
              </div>

              <div>
                <label className="block text-sm font-bold text-slate-900">
                  Catatan PO (Pengiriman / TOP / Lainnya)
                </label>
                <input
                  type="text"
                  value={poNotes}
                  onChange={(e) => setPoNotes(e.target.value)}
                  placeholder="Contoh: Kirim besok pagi, pembayaran TOP 14 hari"
                  className="mt-1.5 w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm text-slate-950 focus:border-orange-600 focus:outline-none"
                />
              </div>

              <div className="rounded-xl border border-amber-300 bg-amber-50/40 p-4">
                <label className="block text-sm font-extrabold text-slate-900">
                  Catatan Lapangan (Info Kompetitor / Stok Toko / Kondisi Pasar)
                </label>
                <textarea
                  rows={2}
                  value={poFieldNotes}
                  onChange={(e) => setPoFieldNotes(e.target.value)}
                  placeholder="Catat temuan lapangan penting dari kunjungan ini..."
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-950 focus:border-orange-600 focus:outline-none"
                />
              </div>

              <MultiPhotoPicker
                label="Lampiran Foto PO / Nota / Toko (Opsional)"
                helperText="Stempel waktu & GPS otomatis"
                photos={poPhotos}
                onChange={setPoPhotos}
                userName={user.fullName}
                activityLabel={`PO Sales Rep: ${poClient || 'Toko'}`}
                gpsPosition={gpsPosition}
                existingPhotoCountToday={todayUploadedPhotoCount}
                onExtraCompressionTriggered={notifyExtraCompression}
                onOpenCamera={() =>
                  setCamModal({
                    open: true,
                    target: 'po',
                    title: 'Foto Bukti PO / Toko',
                    label: `PO: ${poClient || 'Toko'}`,
                  })
                }
                onOpenPhoto={onOpenPhoto}
              />

              {!selectedPoCustomer && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-semibold text-amber-950 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Tombol simpan PO aktif setelah Anda memilih Customer terdaftar dari Master Customer.
                  </span>
                  <button
                    type="button"
                    onClick={openQuickCustomerModal}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-extrabold text-white hover:bg-slate-800"
                  >
                    <UserPlus className="h-3 w-3 text-amber-400" />
                    <span>Input Data Customer Baru</span>
                  </button>
                </div>
              )}

              <div className="flex flex-col sm:flex-row gap-2.5">
                <button
                  type="button"
                  onClick={handleCopyDraftPoWa}
                  disabled={!selectedPoCustomer}
                  className="flex min-h-[50px] items-center justify-center gap-2 rounded-xl border-2 border-emerald-600 bg-emerald-50 px-5 py-3 text-sm font-extrabold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50 transition"
                >
                  <ClipboardCopy className="h-4 w-4" />
                  <span>Salin Teks PO ke WA</span>
                </button>
                {editingReport && (
                  <button
                    type="button"
                    onClick={cancelEditReport}
                    className="flex min-h-[50px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-bold text-slate-800 hover:bg-slate-100 transition"
                  >
                    <X className="h-4 w-4" />
                    <span>Batal</span>
                  </button>
                )}
                <button
                  type="submit"
                  disabled={
                    submitting ||
                    products.length === 0 ||
                    !selectedPoCustomer ||
                    (isManagementRole && scopeInfo !== null && !scopeInfo.hasScopeAccess)
                  }
                  className="flex flex-1 min-h-[50px] items-center justify-center gap-2 rounded-xl bg-orange-600 px-5 py-3 text-sm font-extrabold text-white shadow-md hover:bg-orange-700 disabled:opacity-60 transition"
                >
                  <Send className="h-4 w-4" />
                  <span>
                    {submitting
                      ? 'Menyimpan...'
                      : editingReport
                      ? 'Simpan Revisi Purchase Order (PO)'
                      : 'Simpan Purchase Order (PO)'}
                  </span>
                </button>
              </div>
            </form>
          )}

          {/* ==================== SUB-MODE: PENAWARAN PRODUK ==================== */}
          {subMode === 'penawaran' && (
            <form
              onSubmit={handleSubmitOffer}
              className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs space-y-5"
            >
              <div className="border-b border-slate-100 pb-3">
                <h3 className="text-lg font-extrabold text-slate-950">
                  Laporan Penawaran Produk
                </h3>
                <p className="text-xs text-slate-600">
                  Catat produk, harga/promo yang ditawarkan ke toko/klien beserta status tindak lanjut.
                </p>
              </div>

              {(isManagementRole || areaFilteredCustomers.length > 0) && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
                  {isManagementRole && scopedAreas.length > 0 && (
                    <div className="grid gap-2.5 sm:grid-cols-2">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700">
                          Area Tujuan *
                        </label>
                        <select
                          value={selectedAreaId}
                          disabled={scopedAreas.length <= 1}
                          onChange={(e) => handleSelectScopeArea(e.target.value)}
                          className="mt-1 w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 text-xs sm:text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none disabled:bg-slate-100"
                        >
                          {scopedAreas.length > 1 && <option value="">-- Pilih Area Cakupan --</option>}
                          {scopedAreas.map((a) => (
                            <option key={a.id} value={String(a.id)}>
                              {a.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      {availableSubAreas.length > 0 && (
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700">
                            Sub Area (Opsional)
                          </label>
                          <select
                            value={selectedSubAreaId}
                            onChange={(e) => handleSelectScopeSubArea(e.target.value)}
                            className="mt-1 w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 text-xs sm:text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
                          >
                            <option value="">-- Semua Sub Area --</option>
                            {availableSubAreas.map((sa) => (
                              <option key={sa.id} value={String(sa.id)}>
                                {sa.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  )}

                  {areaFilteredCustomers.length > 0 && (
                    <div className="space-y-1.5">
                      <label className="block text-[11px] font-bold text-slate-700">
                        Pilih Customer / Toko (Opsional)
                      </label>
                      <input
                        type="text"
                        value={offerCustomerSearch}
                        onChange={(e) => setOfferCustomerSearch(e.target.value)}
                        placeholder="Cari toko dalam cakupan area..."
                        className="w-full min-h-[36px] rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-950 focus:border-orange-600 focus:outline-none"
                      />
                      <select
                        value={selectedOfferCustomerId}
                        onChange={(e) => handleSelectOfferCustomer(e.target.value)}
                        className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs sm:text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
                      >
                        <option value="">
                          -- Pilih Master Customer ({filteredOfferCustomers.length} toko) atau ketik manual --
                        </option>
                        {filteredOfferCustomers.map((c) => (
                          <option key={c.id} value={String(c.id)}>
                            [{c.code}] {c.name}
                            {c.areaName ? ` — ${c.areaName}` : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-sm font-bold text-slate-900">
                    Nama Toko / Klien *
                  </label>
                  <input
                    type="text"
                    required
                    value={offerClient}
                    onChange={(e) => {
                      const val = e.target.value;
                      setOfferClient(val);
                      if (selectedOfferCustomer && val.trim() !== selectedOfferCustomer.name) {
                        setSelectedOfferCustomerId('');
                      }
                    }}
                    placeholder="Contoh: Minimarket Barokah"
                    className="mt-1.5 w-full min-h-[46px] rounded-xl border border-slate-300 px-3.5 text-sm font-medium text-slate-950 focus:border-orange-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-sm font-bold text-slate-900">
                    Status Penawaran
                  </label>
                  <select
                    value={offerStatus}
                    onChange={(e) => setOfferStatus(e.target.value)}
                    className="mt-1.5 w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-bold text-slate-950 focus:border-orange-600 focus:outline-none"
                  >
                    <option value="Diajukan">Diajukan</option>
                    <option value="Negosiasi">Negosiasi</option>
                    <option value="Tertarik / Follow-Up">Tertarik / Follow-Up</option>
                    <option value="Deal">Deal</option>
                    <option value="Ditolak">Ditolak</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-sm font-bold text-slate-900">
                  Detail Produk, Harga &amp; Promo yang Ditawarkan *
                </label>
                <textarea
                  rows={3}
                  required
                  value={offerNotes}
                  onChange={(e) => setOfferNotes(e.target.value)}
                  placeholder="Contoh: Penawaran Beras Premium 5kg harga grosir Rp72.000/sak min 20 sak + diskon 2%..."
                  className="mt-1.5 w-full rounded-xl border border-slate-300 p-3 text-sm text-slate-950 focus:border-orange-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-sm font-bold text-slate-900">
                  Jadwal Follow-Up Berikutnya (Opsional)
                </label>
                <input
                  type="date"
                  value={offerFollowUp}
                  onChange={(e) => setOfferFollowUp(e.target.value)}
                  className="mt-1.5 w-full sm:w-64 min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
                />
              </div>

              <div className="rounded-xl border border-amber-300 bg-amber-50/40 p-4">
                <label className="block text-sm font-extrabold text-slate-900">
                  Catatan Lapangan (Respon Pemilik / Harga Kompetitor / Peluang)
                </label>
                <textarea
                  rows={2}
                  value={offerFieldNotes}
                  onChange={(e) => setOfferFieldNotes(e.target.value)}
                  placeholder="Catat kondisi display, harga pesaing, atau catatan lapangan lainnya..."
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-950 focus:border-orange-600 focus:outline-none"
                />
              </div>

              <MultiPhotoPicker
                label="Upload Foto Penawaran / Brosur / Toko"
                helperText="Stempel waktu & GPS otomatis"
                photos={offerPhotos}
                onChange={setOfferPhotos}
                userName={user.fullName}
                activityLabel={`Penawaran: ${offerClient || 'Klien'}`}
                gpsPosition={gpsPosition}
                existingPhotoCountToday={todayUploadedPhotoCount}
                onExtraCompressionTriggered={notifyExtraCompression}
                onOpenCamera={() =>
                  setCamModal({
                    open: true,
                    target: 'penawaran',
                    title: 'Foto Penawaran Produk',
                    label: `Penawaran: ${offerClient || 'Klien'}`,
                  })
                }
                onOpenPhoto={onOpenPhoto}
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
                  disabled={
                    submitting ||
                    (isManagementRole && scopeInfo !== null && !scopeInfo.hasScopeAccess)
                  }
                  className="flex flex-1 min-h-[52px] items-center justify-center gap-2 rounded-xl bg-orange-600 px-5 py-3 text-sm font-extrabold text-white shadow-md hover:bg-orange-700 disabled:opacity-60 transition"
                >
                  <Send className="h-4 w-4" />
                  <span>
                    {submitting
                      ? 'Menyimpan...'
                      : editingReport
                      ? 'Simpan Revisi Penawaran'
                      : 'Kirim Laporan Penawaran'}
                  </span>
                </button>
              </div>
            </form>
          )}

          {/* ==================== SUB-MODE: NOO (NEW OPEN OUTLET) ==================== */}
          {subMode === 'noo' && (
            <form
              onSubmit={handleSubmitNoo}
              className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs space-y-5"
            >
              <div className="border-b border-slate-100 pb-3">
                <h3 className="text-lg font-extrabold text-slate-950">
                  NOO — Pendaftaran Outlet / Toko Baru
                </h3>
                <p className="text-xs text-slate-600">
                  Daftarkan outlet baru lengkap dengan alamat, kontak pemilik, koordinat GPS, dan foto toko berstempel.
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 font-mono text-slate-800">
                  <MapPin className="h-4 w-4 text-orange-600 shrink-0" />
                  {gpsPosition ? (
                    <span>
                      GPS Terkunci:{' '}
                      <strong>
                        {gpsPosition.lat.toFixed(6)}, {gpsPosition.lng.toFixed(6)}
                      </strong>
                    </span>
                  ) : (
                    <span className="text-amber-800 font-semibold">
                      Mengambil koordinat GPS...
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => refreshPosition().catch(() => {})}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-bold text-slate-900 hover:bg-slate-100"
                >
                  <Navigation className="h-3.5 w-3.5 text-orange-600" />
                  <span>Refresh GPS</span>
                </button>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-sm font-bold text-slate-900">
                    Nama Outlet / Toko Baru *
                  </label>
                  <input
                    type="text"
                    required
                    value={nooName}
                    onChange={(e) => setNooName(e.target.value)}
                    placeholder="Contoh: Toko Sembako Jaya Abadi"
                    className="mt-1.5 w-full min-h-[46px] rounded-xl border border-slate-300 px-3.5 text-sm font-medium text-slate-950 focus:border-orange-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-sm font-bold text-slate-900">Jenis Outlet</label>
                  <select
                    value={nooType}
                    onChange={(e) => setNooType(e.target.value)}
                    className="mt-1.5 w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-bold text-slate-950 focus:border-orange-600 focus:outline-none"
                  >
                    <option value="Toko Sembako">Toko Sembako</option>
                    <option value="Warung / Retail">Warung / Retail</option>
                    <option value="Grosir / Agen">Grosir / Agen</option>
                    <option value="Minimarket">Minimarket</option>
                    <option value="Horeka (Hotel/Resto/Kafe)">Horeka (Hotel/Resto/Kafe)</option>
                    <option value="Lainnya">Lainnya</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-sm font-bold text-slate-900">
                  Alamat Lengkap Outlet
                </label>
                <textarea
                  rows={2}
                  value={nooAddress}
                  onChange={(e) => setNooAddress(e.target.value)}
                  placeholder="Jl. Raya Pasar Minggu No. 45, Kec. ..."
                  className="mt-1.5 w-full rounded-xl border border-slate-300 p-3 text-sm text-slate-950 focus:border-orange-600 focus:outline-none"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-bold text-slate-900">Nama Pemilik / PIC</label>
                  <input
                    type="text"
                    value={nooOwner}
                    onChange={(e) => setNooOwner(e.target.value)}
                    placeholder="Bapak / Ibu ..."
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm text-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-900">No. HP / WhatsApp</label>
                  <input
                    type="tel"
                    value={nooPhone}
                    onChange={(e) => setNooPhone(e.target.value)}
                    placeholder="0812..."
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 font-mono text-sm text-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-900">
                    Potensi Order Awal
                  </label>
                  <input
                    type="text"
                    value={nooPotential}
                    onChange={(e) => setNooPotential(e.target.value)}
                    placeholder="Mis. ±Rp5 jt/bln"
                    className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm text-slate-950"
                  />
                </div>
              </div>

              {/* Checklist Status Berkas NOO (Boolean Only — Tanpa Wajib Upload File) */}
              <div className="w-full max-w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 sm:p-4 space-y-3">
                <div className="min-w-0">
                  <div className="text-sm font-extrabold text-slate-900">
                    Checklist Status Berkas NOO
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-600">
                    Centang berkas yang sudah dilengkapi outlet (tidak perlu upload file/foto KTP, NPWP, atau SIUP).
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label
                    className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-xs font-bold cursor-pointer transition min-w-0 ${
                      nooFormFilled
                        ? 'border-emerald-500 bg-emerald-50 text-emerald-950'
                        : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={nooFormFilled}
                      onChange={(e) => setNooFormFilled(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 shrink-0"
                    />
                    <span className="truncate">Mengisi Form</span>
                  </label>

                  <label
                    className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-xs font-bold cursor-pointer transition min-w-0 ${
                      nooKtpCompleted
                        ? 'border-emerald-500 bg-emerald-50 text-emerald-950'
                        : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={nooKtpCompleted}
                      onChange={(e) => setNooKtpCompleted(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 shrink-0"
                    />
                    <span className="truncate">KTP</span>
                  </label>

                  <label
                    className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-xs font-bold cursor-pointer transition min-w-0 ${
                      nooNpwpCompleted
                        ? 'border-emerald-500 bg-emerald-50 text-emerald-950'
                        : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={nooNpwpCompleted}
                      onChange={(e) => setNooNpwpCompleted(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 shrink-0"
                    />
                    <span className="truncate">NPWP</span>
                  </label>

                  <label
                    className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-xs font-bold cursor-pointer transition min-w-0 ${
                      nooSiupCompleted
                        ? 'border-emerald-500 bg-emerald-50 text-emerald-950'
                        : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={nooSiupCompleted}
                      onChange={(e) => setNooSiupCompleted(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 shrink-0"
                    />
                    <span className="truncate">SIUP (Opsional)</span>
                  </label>
                </div>

                <div className="pt-1 border-t border-slate-200/80">
                  <label className="block text-xs font-extrabold text-slate-900 mb-1.5">
                    Status Pendaftaran NOO
                  </label>
                  {getRoleRank(user.role) >= 2 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {NOO_REGISTRATION_STATUS_OPTIONS.map((opt) => {
                        const active = nooRegistrationStatus === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => setNooRegistrationStatus(opt.value)}
                            className={`min-h-[42px] rounded-xl border px-3 py-2 text-xs font-extrabold text-left transition flex items-center justify-between gap-2 min-w-0 ${
                              active
                                ? opt.value === 'telah_disetujui'
                                  ? 'border-emerald-600 bg-emerald-600 text-white'
                                  : 'border-amber-500 bg-amber-500 text-slate-950'
                                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            <span className="truncate">{opt.label}</span>
                            {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-amber-300 bg-amber-50/70 px-3 py-2 text-xs">
                      <span className="font-extrabold text-amber-800">
                        {NOO_REGISTRATION_STATUS_LABELS[nooRegistrationStatus]}
                      </span>
                      <span className="text-slate-600">
                        {' '}
                        · Perubahan ke &ldquo;Telah Disetujui&rdquo; dilakukan oleh atasan sesuai jenjang hirarki.
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-amber-300 bg-amber-50/40 p-4">
                <label className="block text-sm font-extrabold text-slate-900">
                  Catatan Lapangan (Akses Jalan / Produk Minat / Jadwal Kunjungan)
                </label>
                <textarea
                  rows={2}
                  value={nooFieldNotes}
                  onChange={(e) => setNooFieldNotes(e.target.value)}
                  placeholder="Catat potensi produk, jam buka toko, atau kendala akses..."
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-950 focus:border-orange-600 focus:outline-none"
                />
              </div>

              <MultiPhotoPicker
                label="Foto Tampak Depan Outlet (Opsional)"
                helperText="Opsional — foto lokasi toko berstempel GPS (berkas KTP/NPWP/SIUP cukup lewat checklist di atas)"
                photos={nooPhotos}
                onChange={setNooPhotos}
                userName={user.fullName}
                activityLabel={`NOO: ${nooName || 'Outlet Baru'}`}
                gpsPosition={gpsPosition}
                existingPhotoCountToday={todayUploadedPhotoCount}
                onExtraCompressionTriggered={notifyExtraCompression}
                onOpenCamera={() =>
                  setCamModal({
                    open: true,
                    target: 'noo',
                    title: 'Foto Outlet Baru (NOO)',
                    label: `NOO: ${nooName || 'Outlet Baru'}`,
                  })
                }
                onOpenPhoto={onOpenPhoto}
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
                      ? 'Simpan Revisi Outlet (NOO)'
                      : 'Daftarkan Outlet Baru (NOO)'}
                  </span>
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Right Summary Column */}
        <div className="space-y-4 lg:col-span-4">
          <div className="rounded-2xl border border-amber-400 bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-slate-950">
                Ringkasan Sales Rep Hari Ini
              </h3>
              <FileText className="h-5 w-5 text-orange-600" />
            </div>
            <div className="mt-4 grid grid-cols-1 gap-3">
              <div className="min-w-0 overflow-hidden rounded-xl bg-slate-900 p-3.5 text-white space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                  <span className="text-[11px] font-medium text-amber-400">Total Sell In (PO)</span>
                  <span className="rounded px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 border border-blue-400 bg-blue-950 text-blue-200">
                    SELL IN
                  </span>
                </div>
                <div className="font-mono text-lg sm:text-xl font-bold tabular-nums leading-tight break-keep whitespace-nowrap">
                  {formatRupiah(todayPoTotal)}
                </div>
                <div className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg bg-slate-800/80 px-2.5 py-1 font-mono text-[11px] tabular-nums">
                  <span className="text-slate-200 whitespace-nowrap">{todayPoPackQty} pack</span>
                  <span aria-hidden="true" className="text-slate-500">·</span>
                  <span className="text-amber-200 whitespace-nowrap">
                    {formatWeightTons(gramsToTons(todayPoWeightGrams))} ({formatWeightKg(gramsToKg(todayPoWeightGrams))})
                  </span>
                </div>
              </div>
              <div className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-medium text-slate-600">Outlet Baru (NOO)</div>
                <div className="font-mono text-lg sm:text-xl font-bold text-slate-950 tabular-nums whitespace-nowrap shrink-0">
                  {todayNooCount} outlet
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <h3 className="text-sm font-extrabold text-slate-950">
              Laporan Sales Rep Hari Ini ({todaySalesRepReports.length})
            </h3>
            {todaySalesRepReports.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">
                Belum ada laporan Penawaran, PO, atau NOO hari ini.
              </p>
            ) : (
              <div className="mt-3 space-y-2.5 max-h-[460px] overflow-y-auto pr-1">
                {todaySalesRepReports.map((sr) => {
                  const canRevise =
                    Number(sr.userId) === Number(user.id) &&
                    sr.dateKey === todayKey &&
                    !sr.isLocked;
                  const isBeingEdited = editingReport?.id === sr.id;
                  const safePoItems = Array.isArray(sr.poItems) ? sr.poItems : [];
                  const safePhotos = Array.isArray(sr.photos) ? sr.photos : [];
                  return (
                  <div
                    key={sr.id}
                    className={`rounded-xl border p-3 text-xs space-y-1.5 transition ${
                      isBeingEdited
                        ? 'border-orange-500 bg-amber-50/70 ring-1 ring-orange-400'
                        : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded bg-slate-900 px-2 py-0.5 text-[10px] font-extrabold text-amber-400 whitespace-nowrap shrink-0">
                          {sr.subType === 'po'
                            ? 'PO'
                            : sr.subType === 'noo'
                            ? 'NOO'
                            : 'Penawaran'}
                        </span>
                        {sr.subType === 'po' && (
                          <span className="rounded px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 border border-blue-300 bg-blue-50 text-blue-900">
                            SELL IN
                          </span>
                        )}
                        {getManagementCreatorBadgeLabel(sr.userRole || user.role) && (
                          <span className="rounded px-1.5 py-0.5 text-[9px] font-extrabold whitespace-nowrap shrink-0 border border-indigo-300 bg-indigo-50 text-indigo-900">
                            {getManagementCreatorBadgeLabel(sr.userRole || user.role)}
                          </span>
                        )}
                        {sr.isRevised && (
                          <span className="rounded px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wide whitespace-nowrap shrink-0 border border-amber-300 bg-amber-100 text-amber-900">
                            Direvisi
                          </span>
                        )}
                      </div>
                      <span className="font-mono text-[11px] text-slate-500">
                        {formatTimeWIB(sr.reportedAt)}
                      </span>
                    </div>
                    <div className="font-extrabold text-slate-950">
                      {sr.subType === 'noo' ? sr.outletName : sr.clientName}
                    </div>
                    {sr.subType === 'po' && (sr.customerCode || sr.customerAreaName) && (
                      <div className="flex flex-wrap gap-1 text-[10px]">
                        {sr.customerCode && (
                          <span className="rounded bg-blue-50 border border-blue-200 px-1.5 py-0.5 font-mono font-bold text-blue-900">
                            {sr.customerCode}
                          </span>
                        )}
                        {sr.customerAreaName && (
                          <span className="rounded bg-slate-200 px-1.5 py-0.5 font-bold text-slate-800">
                            {sr.customerAreaName}
                          </span>
                        )}
                      </div>
                    )}
                    {sr.subType === 'po' && (
                      <>
                        <div className="font-mono font-bold text-orange-700">
                          {formatOrderItemsQtySummary(safePoItems, sr.poTotalQty)} ·{' '}
                          {formatRupiah(sr.poTotalAmount)}
                        </div>
                        {safePoItems.length > 0 && (
                          <div className="space-y-0.5 text-[11px] text-slate-700 font-mono">
                            {safePoItems.map((it, idx) => (
                              <div key={idx}>
                                • {it.productName} ({formatLineItemQtyText(it)})
                              </div>
                            ))}
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => handleCopySavedPoWa(sr)}
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-500 bg-emerald-50 px-2.5 py-1 text-[11px] font-extrabold text-emerald-900 hover:bg-emerald-100"
                        >
                          {copiedId === `saved_${sr.id}` ? (
                            <Check className="h-3 w-3" />
                          ) : (
                            <ClipboardCopy className="h-3 w-3" />
                          )}
                          <span>
                            {copiedId === `saved_${sr.id}` ? 'Tersalin!' : 'Salin Teks PO ke WA'}
                          </span>
                        </button>
                      </>
                    )}
                    {sr.subType === 'penawaran' && (
                      <div className="text-slate-700">
                        <span className="font-bold text-blue-900">[{sr.offerStatus}]</span>{' '}
                        {sr.offerNotes}
                      </div>
                    )}
                    {sr.subType === 'noo' && (
                      <div className="space-y-1 text-slate-700">
                        <div>
                          {sr.outletType} {sr.outletOwner ? `· ${sr.outletOwner}` : ''}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                          <span
                            className={`font-extrabold ${
                              sr.registrationStatus === 'telah_disetujui'
                                ? 'text-emerald-700'
                                : 'text-amber-700'
                            }`}
                          >
                            {
                              NOO_REGISTRATION_STATUS_LABELS[
                                sr.registrationStatus === 'telah_disetujui'
                                  ? 'telah_disetujui'
                                  : 'sedang_proses_registrasi'
                              ]
                            }
                          </span>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          <span className="font-mono text-[10px] text-slate-600">
                            Form {sr.formFilled ? '✓' : '—'} · KTP {sr.ktpCompleted ? '✓' : '—'} · NPWP{' '}
                            {sr.npwpCompleted ? '✓' : '—'} · SIUP {sr.siupCompleted ? '✓' : '—'}
                          </span>
                        </div>
                      </div>
                    )}
                    {sr.fieldNotes && (
                      <div className="text-[11px] text-slate-600 italic">
                        Catatan Lapangan: {sr.fieldNotes}
                      </div>
                    )}
                    {safePhotos.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {safePhotos.map((ph, i) => (
                          <button
                            key={i}
                            type="button"
                            onClick={() =>
                              onOpenPhoto({
                                url: ph.photoUrl,
                                title: `${user.fullName} · ${sr.clientName}`,
                                subtitle: sr.subType.toUpperCase(),
                                notes: sr.fieldNotes || sr.notes,
                                lat: sr.lat ?? undefined,
                                lng: sr.lng ?? undefined,
                              })
                            }
                            className="h-10 w-10 overflow-hidden rounded-lg border border-slate-300"
                          >
                            <img src={ph.photoUrl} alt="Lampiran" className="h-full w-full object-cover" />
                          </button>
                        ))}
                      </div>
                    )}
                    {canRevise && (
                      <div className="pt-1.5 border-t border-slate-200/80 flex items-center justify-end">
                        <button
                          type="button"
                          onClick={() => (isBeingEdited ? cancelEditReport() : startEditReport(sr))}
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

      {quickCustModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-4 overflow-y-auto">
          <div className="w-full max-w-md max-h-[90vh] flex flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden my-auto">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 bg-white shrink-0">
              <div>
                <h3 className="text-base sm:text-lg font-extrabold text-slate-950">
                  Input Data Customer Baru
                </h3>
                <p className="text-xs text-slate-600">
                  Customer tersimpan ke Master Customer dan langsung dipilih untuk PO ini.
                </p>
              </div>
              <button
                type="button"
                disabled={qcSaving}
                onClick={() => setQuickCustModalOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 transition disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleQuickCreateCustomer} className="flex flex-col flex-1 min-h-0">
              <div className="overflow-y-auto px-5 py-4 space-y-3.5 flex-1">
                {qcError && (
                  <div className="rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-900">
                    {qcError}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-slate-900">
                    Kode Customer (Opsional, otomatis jika kosong)
                  </label>
                  <input
                    type="text"
                    value={qcCode}
                    onChange={(e) => setQcCode(e.target.value.toUpperCase())}
                    placeholder="CUST-001"
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3.5 font-mono text-sm uppercase"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-900">
                    Nama Customer / Toko *
                  </label>
                  <input
                    type="text"
                    required
                    value={qcName}
                    onChange={(e) => setQcName(e.target.value)}
                    placeholder="Contoh: Toko Sembako Berkah"
                    className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3.5 text-sm font-medium"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-900">Nomor HP</label>
                    <input
                      type="tel"
                      value={qcPhone}
                      onChange={(e) => setQcPhone(e.target.value)}
                      placeholder="0812..."
                      className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3.5 text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-900">Tipe Outlet</label>
                    <input
                      type="text"
                      list="quick-customer-outlet-types"
                      value={qcOutletType}
                      onChange={(e) => setQcOutletType(e.target.value)}
                      placeholder="Grosir / Retail"
                      className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 px-3.5 text-sm"
                    />
                    <datalist id="quick-customer-outlet-types">
                      {CUSTOMER_OUTLET_TYPES.map((t) => (
                        <option key={t} value={t} />
                      ))}
                    </datalist>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-900">Alamat Toko</label>
                  <textarea
                    rows={2}
                    value={qcAddress}
                    onChange={(e) => setQcAddress(e.target.value)}
                    placeholder="Alamat lengkap customer..."
                    className="mt-1 w-full rounded-xl border border-slate-300 p-3 text-sm"
                  />
                </div>

                {scopedAreas.length > 0 && (
                  <div>
                    <label className="block text-xs font-bold text-slate-900">
                      Area / Wilayah {isManagementRole ? '*' : ''}
                    </label>
                    <select
                      required={isManagementRole && scopedAreas.length > 0}
                      disabled={isManagementRole && scopedAreas.length === 1}
                      value={qcAreaId}
                      onChange={(e) => {
                        setQcAreaId(e.target.value);
                        setQcSubAreaId('');
                      }}
                      className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-semibold disabled:bg-slate-100"
                    >
                      {(!isManagementRole || scopedAreas.length > 1) && (
                        <option value="">-- Pilih Area Kerja --</option>
                      )}
                      {scopedAreas.map((a) => (
                        <option key={a.id} value={String(a.id)}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {qcAreaId && quickModalSubAreas.length > 0 && (
                  <div>
                    <label className="block text-xs font-bold text-slate-900">
                      Sub Area (Opsional)
                    </label>
                    <select
                      value={qcSubAreaId}
                      onChange={(e) => setQcSubAreaId(e.target.value)}
                      className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-semibold"
                    >
                      <option value="">-- Semua / Tidak Spesifik Sub Area --</option>
                      {quickModalSubAreas.map((sa) => (
                        <option key={sa.id} value={String(sa.id)}>
                          {sa.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2.5 border-t border-slate-200 px-5 py-4 bg-slate-50 shrink-0">
                <button
                  type="button"
                  disabled={qcSaving}
                  onClick={() => setQuickCustModalOpen(false)}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-300 bg-white text-sm font-bold text-slate-700 hover:bg-slate-100 transition disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={qcSaving}
                  className="flex-1 min-h-[44px] rounded-xl bg-orange-600 text-sm font-extrabold text-white hover:bg-orange-700 transition disabled:opacity-50 shadow-sm"
                >
                  {qcSaving ? 'Menyimpan...' : 'Simpan & Pilih Customer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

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
