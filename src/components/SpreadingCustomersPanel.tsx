import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Building2,
  Calendar,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  Image as ImageIcon,
  ImageOff,
  Lock,
  MapPin,
  Navigation,
  Phone,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Store,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import {
  Area,
  DateRangePreset,
  getRoleRank,
  LightboxPhoto,
  SPREADING_PLACE_TYPES,
  SpreadingCustomer,
  SpreadingCustomersResponse,
  SpreadingPlaceType,
  User,
} from '../types';
import { apiFetch } from '../utils/api';
import {
  downloadSpreadingCustomersCsv,
  downloadSpreadingCustomersExcel,
} from '../services/excelExport';
import {
  detectRollingDatePreset,
  formatDateID,
  formatDateTimeWIB,
  getRollingDateRange,
} from '../utils/format';
import { ClickableEmployeeName, ClickableStoreName } from './EntityDrilldownContext';

interface SpreadingCustomersPanelProps {
  currentUser: User;
  areas: Area[];
  onOpenPhoto: (photo: LightboxPhoto) => void;
  onFeedback?: (fb: { type: 'ok' | 'err'; text: string }) => void;
}

interface SpreadingFormState {
  placeType: SpreadingPlaceType;
  businessName: string;
  ownerName: string;
  phone: string;
  areaId: string;
  subAreaName: string;
  address: string;
  lat: string;
  lng: string;
  productsText: string;
  spreadingNotes: string;
}

const EMPTY_FORM: SpreadingFormState = {
  placeType: 'Warung',
  businessName: '',
  ownerName: '',
  phone: '',
  areaId: '',
  subAreaName: '',
  address: '',
  lat: '',
  lng: '',
  productsText: '',
  spreadingNotes: '',
};

function placeTypeTextClass(placeType: SpreadingPlaceType): string {
  if (placeType === 'Warung') return 'text-emerald-700';
  if (placeType === 'Lapak') return 'text-amber-700';
  return 'text-orange-700';
}

function toWaHref(phone: string): string | null {
  const digits = String(phone || '').replace(/\D+/g, '');
  if (digits.length < 8) return null;
  const normalized = digits.startsWith('0')
    ? `62${digits.slice(1)}`
    : digits.startsWith('62')
    ? digits
    : `62${digits}`;
  return `https://wa.me/${normalized}`;
}

export const SpreadingCustomersPanel: React.FC<SpreadingCustomersPanelProps> = ({
  currentUser,
  areas,
  onOpenPhoto,
  onFeedback,
}) => {
  const hasAccess = getRoleRank(currentUser.role) >= 3;

  // Filters
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [placeTypeFilter, setPlaceTypeFilter] = useState<'' | SpreadingPlaceType>('');
  const [areaIdFilter, setAreaIdFilter] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [sortBy, setSortBy] = useState<'desc' | 'asc' | 'name_asc'>('desc');

  // Data state
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [data, setData] = useState<SpreadingCustomersResponse | null>(null);

  // Modals
  const [detailCustomer, setDetailCustomer] = useState<SpreadingCustomer | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [confirmDeletePhotoId, setConfirmDeletePhotoId] = useState<number | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deletingPhoto, setDeletingPhoto] = useState(false);

  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<SpreadingCustomer | null>(null);
  const [formState, setFormState] = useState<SpreadingFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [capturingGps, setCapturingGps] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
    }, 220);
    return () => window.clearTimeout(timer);
  }, [search]);

  const loadCustomers = useCallback(async () => {
    if (!hasAccess) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams();
      if (placeTypeFilter) params.set('placeType', placeTypeFilter);
      if (areaIdFilter) params.set('areaId', areaIdFilter);
      if (startDate) params.set('startDate', startDate);
      if (endDate) params.set('endDate', endDate);
      if (debouncedSearch) params.set('search', debouncedSearch);

      const qs = params.toString();
      const res = await apiFetch<SpreadingCustomersResponse>(
        `/api/spreading-customers${qs ? `?${qs}` : ''}`
      );
      setData(res);
    } catch (err: any) {
      const msg = err?.message || 'Gagal memuat data kustomer Warung / Lapak / Pembakar.';
      setErrorMsg(msg);
      onFeedback?.({ type: 'err', text: msg });
    } finally {
      setLoading(false);
    }
  }, [hasAccess, placeTypeFilter, areaIdFilter, startDate, endDate, debouncedSearch, onFeedback]);

  useEffect(() => {
    if (!hasAccess) return;
    void loadCustomers();
  }, [hasAccess, loadCustomers]);

  useEffect(() => {
    if (!hasAccess) return;
    const handleSync = () => {
      void loadCustomers();
    };
    window.addEventListener('pbs:monitoring-updated', handleSync);
    return () => window.removeEventListener('pbs:monitoring-updated', handleSync);
  }, [hasAccess, loadCustomers]);

  const rawCustomers = data?.customers || [];
  const customers = useMemo(() => {
    const list = [...rawCustomers];
    if (sortBy === 'name_asc') {
      return list.sort((a, b) =>
        String(a.businessName || '').localeCompare(String(b.businessName || ''), 'id')
      );
    }
    const dir = sortBy === 'asc' ? 1 : -1;
    return list.sort((a, b) => {
      const aTs = new Date(a.createdAt || a.dateKey || 0).getTime() || 0;
      const bTs = new Date(b.createdAt || b.dateKey || 0).getTime() || 0;
      return (aTs - bTs) * dir;
    });
  }, [rawCustomers, sortBy]);

  const activeDatePreset = useMemo(
    () => detectRollingDatePreset(startDate, endDate, !startDate && !endDate),
    [startDate, endDate]
  );

  const applyDatePreset = (preset: DateRangePreset) => {
    if (preset === 'custom') return;
    if (preset === 'all') {
      setStartDate('');
      setEndDate('');
      return;
    }
    const r = getRollingDateRange(preset);
    setStartDate(r.startDate);
    setEndDate(r.endDate);
  };

  const counts = data?.counts || { all: 0, warung: 0, lapak: 0, pembakar: 0 };

  const activeAreaLabel = useMemo(() => {
    if (!areaIdFilter) return 'Semua Area';
    const found = areas.find((a) => String(a.id) === areaIdFilter);
    return found ? found.name : 'Area Terpilih';
  }, [areaIdFilter, areas]);

  const hasActiveFilters = Boolean(
    search.trim() || placeTypeFilter || areaIdFilter || startDate || endDate
  );

  const handleResetFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    setPlaceTypeFilter('');
    setAreaIdFilter('');
    setStartDate('');
    setEndDate('');
    setSortBy('desc');
  };

  const openAddModal = () => {
    if (!hasAccess) return;
    setEditingCustomer(null);
    setFormState({
      ...EMPTY_FORM,
      areaId: currentUser.areaId ? String(currentUser.areaId) : '',
      subAreaName: currentUser.subAreaName || '',
    });
    setEditModalOpen(true);
  };

  const openEditModal = (customer: SpreadingCustomer) => {
    if (!hasAccess) return;
    setDetailCustomer(null);
    setConfirmDeleteId(null);
    setEditingCustomer(customer);
    setFormState({
      placeType: customer.placeType || 'Warung',
      businessName: customer.businessName || '',
      ownerName: customer.ownerName || '',
      phone: customer.phone || '',
      areaId: customer.areaId ? String(customer.areaId) : '',
      subAreaName: customer.subAreaName || '',
      address: customer.address || '',
      lat: customer.lat !== null && customer.lat !== undefined ? String(customer.lat) : '',
      lng: customer.lng !== null && customer.lng !== undefined ? String(customer.lng) : '',
      productsText: customer.productsText || '',
      spreadingNotes: customer.spreadingNotes || '',
    });
    setEditModalOpen(true);
  };

  const handleCaptureGps = () => {
    if (!navigator.geolocation) {
      onFeedback?.({ type: 'err', text: 'Perangkat tidak mendukung GPS browser.' });
      return;
    }
    setCapturingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setFormState((prev) => ({
          ...prev,
          lat: pos.coords.latitude.toFixed(6),
          lng: pos.coords.longitude.toFixed(6),
        }));
        setCapturingGps(false);
      },
      () => {
        setCapturingGps(false);
        onFeedback?.({ type: 'err', text: 'Gagal mengambil lokasi GPS saat ini.' });
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleSaveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasAccess) return;
    const cleanName = formState.businessName.trim();
    if (cleanName.length < 2) {
      onFeedback?.({ type: 'err', text: 'Nama usaha / kustomer wajib diisi minimal 2 karakter.' });
      return;
    }

    const parsedLat = formState.lat.trim() !== '' ? Number(formState.lat.trim()) : null;
    const parsedLng = formState.lng.trim() !== '' ? Number(formState.lng.trim()) : null;
    if (
      (parsedLat !== null && !Number.isFinite(parsedLat)) ||
      (parsedLng !== null && !Number.isFinite(parsedLng))
    ) {
      onFeedback?.({ type: 'err', text: 'Format koordinat Latitude / Longitude tidak valid.' });
      return;
    }

    const selectedArea = areas.find((a) => String(a.id) === formState.areaId);
    const payload = {
      businessName: cleanName,
      placeType: formState.placeType,
      ownerName: formState.ownerName.trim(),
      phone: formState.phone.trim(),
      areaId: formState.areaId ? Number(formState.areaId) : null,
      areaName: selectedArea ? selectedArea.name : editingCustomer?.areaName || '',
      subAreaName: formState.subAreaName.trim(),
      address: formState.address.trim(),
      lat: parsedLat,
      lng: parsedLng,
      productsText: formState.productsText.trim(),
      spreadingNotes: formState.spreadingNotes.trim(),
    };

    setSaving(true);
    try {
      if (editingCustomer) {
        await apiFetch(`/api/spreading-customers/${editingCustomer.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        onFeedback?.({
          type: 'ok',
          text: `Data ${formState.placeType} "${cleanName}" berhasil direvisi.`,
        });
      } else {
        await apiFetch('/api/spreading-customers', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onFeedback?.({
          type: 'ok',
          text: `Data ${formState.placeType} "${cleanName}" berhasil ditambahkan.`,
        });
      }
      setEditModalOpen(false);
      setEditingCustomer(null);
      await loadCustomers();
    } catch (err: any) {
      onFeedback?.({
        type: 'err',
        text: err?.message || 'Gagal menyimpan data kustomer spreading.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCustomer = async (customer: SpreadingCustomer) => {
    if (!hasAccess) return;
    setDeleting(true);
    try {
      await apiFetch(`/api/spreading-customers/${customer.id}`, {
        method: 'DELETE',
      });
      onFeedback?.({
        type: 'ok',
        text: `Data "${customer.businessName}" berhasil dihapus.`,
      });
      setDetailCustomer(null);
      setConfirmDeleteId(null);
      setConfirmDeletePhotoId(null);
      await loadCustomers();
    } catch (err: any) {
      onFeedback?.({
        type: 'err',
        text: err?.message || 'Gagal menghapus data kustomer.',
      });
    } finally {
      setDeleting(false);
    }
  };

  const handleDeleteCustomerPhoto = async (customer: SpreadingCustomer) => {
    if (!hasAccess) return;
    setDeletingPhoto(true);
    try {
      await apiFetch(`/api/spreading-customers/${customer.id}/photo`, {
        method: 'DELETE',
      });
      onFeedback?.({
        type: 'ok',
        text: `Foto kustomer "${customer.businessName}" berhasil dihapus. Data teks & catatan tetap utuh.`,
      });
      setConfirmDeletePhotoId(null);
      setDetailCustomer((prev) =>
        prev && prev.id === customer.id ? { ...prev, photoUrl: '', photoFilename: '' } : prev
      );
      await loadCustomers();
    } catch (err: any) {
      onFeedback?.({
        type: 'err',
        text: err?.message || 'Gagal menghapus foto kustomer.',
      });
    } finally {
      setDeletingPhoto(false);
    }
  };

  const handleExportExcel = () => {
    if (!hasAccess) return;
    try {
      const filename = downloadSpreadingCustomersExcel({
        customers,
        placeTypeLabel: placeTypeFilter || 'Semua Jenis (Warung / Lapak / Pembakar)',
        areaLabel: activeAreaLabel,
        startDate,
        endDate,
      });
      onFeedback?.({
        type: 'ok',
        text: `File Excel berhasil diunduh: ${filename} (${customers.length} data).`,
      });
    } catch (err: any) {
      onFeedback?.({ type: 'err', text: err?.message || 'Gagal mengekspor Excel.' });
    }
  };

  const handleExportCsv = () => {
    if (!hasAccess) return;
    try {
      const filename = downloadSpreadingCustomersCsv({
        customers,
        startDate,
        endDate,
      });
      onFeedback?.({
        type: 'ok',
        text: `File CSV berhasil diunduh: ${filename} (${customers.length} data).`,
      });
    } catch (err: any) {
      onFeedback?.({ type: 'err', text: err?.message || 'Gagal mengekspor CSV.' });
    }
  };

  if (!hasAccess) {
    return (
      <section className="rounded-2xl border border-red-200 bg-white p-6 text-center shadow-xs">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-red-50 text-red-700">
          <Lock className="h-5 w-5" />
        </div>
        <h2 className="mt-3 text-base font-extrabold text-slate-950">Akses Terbatas (ASM ke Atas)</h2>
        <p className="mt-1 text-xs text-slate-600">
          Daftar, revisi, dan unduhan data kustomer Warung / Lapak / Pembakar hanya tersedia untuk
          peran Area Sales Manager (ASM), RSM, NSM, dan Super Admin.
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header & Compact Action Bar */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Store className="h-5 w-5 shrink-0 text-orange-600" />
              <h2 className="text-base font-extrabold text-slate-950 sm:text-lg">
                Data Kustomer Warung / Lapak / Pembakar
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              {data?.scopeDescription ||
                `Database otomatis dari Laporan Spreading SPG/SPB · Akses khusus ${currentUser.role}`}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap sm:items-center sm:justify-end">
            <button
              type="button"
              onClick={openAddModal}
              className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5 shrink-0" />
              <span>Tambah Data</span>
            </button>
            <button
              type="button"
              onClick={() => void loadCustomers()}
              disabled={loading}
              className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${loading ? 'animate-spin' : ''}`} />
              <span>Perbarui</span>
            </button>
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={loading}
              className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" />
              <span>Excel (.xlsx)</span>
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={loading}
              className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-900 hover:bg-emerald-100 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5 shrink-0" />
              <span>CSV (.csv)</span>
            </button>
          </div>
        </div>

        {data?.usingFallbackStorage && (
          <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-900">
            Data tersimpan di penyimpanan cadangan sementara. Jalankan migrasi tabel{' '}
            <span className="font-mono font-bold">public.spreading_customers</span> pada{' '}
            <span className="font-mono">supabase_schema.sql</span> di SQL Editor Supabase agar
            tersimpan di tabel khusus.
          </div>
        )}

        {/* KPI Strip (2x2 on mobile, 4 cols on desktop) */}
        <div className="mt-3.5 grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
          {[
            {
              key: '' as const,
              label: 'Total Kustomer',
              value: counts.all,
              accent: 'text-slate-950',
              activeBorder: 'border-slate-900 bg-slate-50',
            },
            {
              key: 'Warung' as const,
              label: 'Warung',
              value: counts.warung,
              accent: 'text-emerald-700',
              activeBorder: 'border-emerald-600 bg-emerald-50/60',
            },
            {
              key: 'Lapak' as const,
              label: 'Lapak',
              value: counts.lapak,
              accent: 'text-amber-700',
              activeBorder: 'border-amber-600 bg-amber-50/60',
            },
            {
              key: 'Pembakar' as const,
              label: 'Pembakar',
              value: counts.pembakar,
              accent: 'text-orange-700',
              activeBorder: 'border-orange-600 bg-orange-50/60',
            },
          ].map((card) => {
            const isSelected = placeTypeFilter === card.key;
            return (
              <button
                key={card.label}
                type="button"
                onClick={() =>
                  setPlaceTypeFilter((prev) => (prev === card.key ? '' : card.key))
                }
                className={`rounded-xl border px-3 py-2.5 text-left transition ${
                  isSelected
                    ? card.activeBorder
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  {card.label}
                </div>
                <div className={`mt-0.5 text-xl font-black tabular-nums ${card.accent}`}>
                  {card.value.toLocaleString('id-ID')}
                </div>
              </button>
            );
          })}
        </div>

        {/* Quick Date Presets & Time Sort */}
        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'Semua' },
                { id: 'today', label: 'Hari Ini' },
                { id: '7d', label: '7 Hari' },
                { id: '30d', label: '30 Hari' },
              ] as { id: DateRangePreset; label: string }[]
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyDatePreset(p.id)}
                className={`min-h-[30px] rounded-lg px-2.5 py-1 text-[11px] font-bold transition whitespace-nowrap ${
                  activeDatePreset === p.id
                    ? 'bg-slate-900 text-white'
                    : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <div className="inline-flex items-center gap-1.5">
            <ArrowUpDown className="h-3.5 w-3.5 text-slate-500 shrink-0" />
            <select
              aria-label="Urutkan Data Spreading"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'desc' | 'asc' | 'name_asc')}
              className="min-h-[32px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-800 focus:border-slate-900 focus:outline-none"
            >
              <option value="desc">Terbaru ke Terlama</option>
              <option value="asc">Terlama ke Terbaru</option>
              <option value="name_asc">Nama Usaha A–Z</option>
            </select>
          </div>
        </div>

        {/* Filter Controls (2-col on mobile) */}
        <div className="mt-2.5 grid grid-cols-2 gap-2 lg:grid-cols-6">
          <div className="col-span-2 lg:col-span-2">
            <label className="block text-[11px] font-bold text-slate-600">
              Cari Usaha / Pemilik / Produk
            </label>
            <div className="relative mt-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Nama usaha, WA, alamat, produk..."
                className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white pl-8 pr-2.5 text-xs font-medium text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600">Jenis Tempat</label>
            <select
              value={placeTypeFilter}
              onChange={(e) => setPlaceTypeFilter(e.target.value as '' | SpreadingPlaceType)}
              className="mt-1 w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-900"
            >
              <option value="">Semua Jenis</option>
              {SPREADING_PLACE_TYPES.map((pt) => (
                <option key={pt} value={pt}>
                  {pt}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600">Area / Wilayah</label>
            <select
              value={areaIdFilter}
              onChange={(e) => setAreaIdFilter(e.target.value)}
              className="mt-1 w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-900"
            >
              <option value="">Semua Area</option>
              {areas.map((a) => (
                <option key={a.id} value={String(a.id)}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600">Tanggal Mulai</label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="mt-1 w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-900"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600">Tanggal Akhir</label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="mt-1 w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-900"
            />
          </div>
        </div>

        {hasActiveFilters && (
          <div className="mt-2.5 flex items-center justify-between text-xs text-slate-600">
            <span className="tabular-nums">
              Menampilkan <strong className="text-slate-950">{customers.length}</strong> data sesuai
              filter
            </span>
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1 font-bold text-orange-700 hover:underline whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Reset Filter</span>
            </button>
          </div>
        )}
      </section>

      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-800">
          {errorMsg}
        </div>
      )}

      {/* Desktop Data Table */}
      <section className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs md:block">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase tracking-wide text-slate-600">
                <th className="px-3.5 py-2.5 w-10">No</th>
                <th className="px-3.5 py-2.5">Usaha &amp; Jenis</th>
                <th className="px-3.5 py-2.5">Pemilik / Kontak</th>
                <th className="px-3.5 py-2.5">Area &amp; Lokasi</th>
                <th className="px-3.5 py-2.5">Produk &amp; Catatan Spreading</th>
                <th className="px-3.5 py-2.5">Input &amp; Foto</th>
                <th className="px-3.5 py-2.5 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && customers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    Memuat data kustomer Warung / Lapak / Pembakar...
                  </td>
                </tr>
              ) : customers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                    Belum ada data kustomer Warung / Lapak / Pembakar untuk filter ini.
                  </td>
                </tr>
              ) : (
                customers.map((c, idx) => {
                  const waHref = toWaHref(c.phone);
                  const hasGps =
                    c.lat !== null &&
                    c.lng !== null &&
                    Number.isFinite(c.lat) &&
                    Number.isFinite(c.lng);
                  return (
                    <tr key={c.id} className="align-top hover:bg-slate-50/70">
                      <td className="px-3.5 py-3 font-mono font-semibold text-slate-500 tabular-nums">
                        {idx + 1}
                      </td>
                      <td className="px-3.5 py-3">
                        <div className="font-extrabold text-slate-950">
                          <ClickableStoreName
                            name={c.businessName}
                            startDate={startDate}
                            endDate={endDate}
                            allTime={!startDate && !endDate}
                            sortOrder={sortBy === 'asc' ? 'asc' : 'desc'}
                            className="font-extrabold text-left"
                          />
                        </div>
                        <div className="mt-0.5 text-[11px] font-bold">
                          <span className={placeTypeTextClass(c.placeType)}>{c.placeType}</span>
                          {c.dateKey && (
                            <span className="font-normal text-slate-500">
                              {' '}
                              · {formatDateID(c.dateKey)}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3.5 py-3">
                        <div className="font-semibold text-slate-900">{c.ownerName || '-'}</div>
                        {waHref ? (
                          <a
                            href={waHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="mt-0.5 inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-emerald-700 hover:underline"
                          >
                            <Phone className="h-3 w-3 shrink-0" />
                            <span>{c.phone}</span>
                          </a>
                        ) : (
                          <div className="mt-0.5 text-[11px] text-slate-400">{c.phone || '-'}</div>
                        )}
                      </td>
                      <td className="px-3.5 py-3 max-w-[220px]">
                        <div className="font-semibold text-slate-900">
                          {c.areaName || '-'}
                          {c.subAreaName ? (
                            <span className="font-normal text-slate-500"> · {c.subAreaName}</span>
                          ) : null}
                        </div>
                        <div className="mt-0.5 line-clamp-2 text-[11px] text-slate-600">
                          {c.address || '-'}
                        </div>
                        {hasGps && (
                          <a
                            href={`https://www.google.com/maps?q=${c.lat},${c.lng}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="mt-1 inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-blue-700 hover:underline"
                          >
                            <MapPin className="h-3 w-3 shrink-0" />
                            <span>
                              {Number(c.lat).toFixed(5)}, {Number(c.lng).toFixed(5)}
                            </span>
                          </a>
                        )}
                      </td>
                      <td className="px-3.5 py-3 max-w-[240px]">
                        <div className="font-semibold text-slate-900 line-clamp-2">
                          {c.productsText || '-'}
                        </div>
                        {c.spreadingNotes && (
                          <div className="mt-0.5 line-clamp-2 text-[11px] text-slate-600">
                            {c.spreadingNotes}
                          </div>
                        )}
                      </td>
                      <td className="px-3.5 py-3">
                        <div className="flex items-start gap-2">
                          {c.photoUrl ? (
                            <button
                              type="button"
                              onClick={() =>
                                onOpenPhoto({
                                  url: c.photoUrl,
                                  title: `${c.placeType} — ${c.businessName}`,
                                  subtitle: `${c.areaName || '-'} · ${c.createdByName || '-'}`,
                                  notes: c.spreadingNotes || c.productsText || undefined,
                                  lat: c.lat ?? undefined,
                                  lng: c.lng ?? undefined,
                                })
                              }
                              className="h-10 w-10 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-100 hover:opacity-90"
                              title="Lihat Foto"
                            >
                              <img
                                src={c.photoUrl}
                                alt={c.businessName}
                                className="h-full w-full object-cover"
                              />
                            </button>
                          ) : (
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-dashed border-slate-200 text-slate-300">
                              <ImageIcon className="h-4 w-4" />
                            </div>
                          )}
                          <div className="min-w-0 text-[11px]">
                            <div className="font-semibold text-slate-800 truncate">
                              {c.createdByUserId ? (
                                <ClickableEmployeeName
                                  userId={c.createdByUserId}
                                  name={c.createdByName || '-'}
                                  startDate={startDate}
                                  endDate={endDate}
                                  allTime={!startDate && !endDate}
                                  sortOrder={sortBy === 'asc' ? 'asc' : 'desc'}
                                  className="text-[11px] font-semibold"
                                />
                              ) : (
                                c.createdByName || '-'
                              )}
                            </div>
                            <div className="text-slate-500">
                              {c.createdAt ? formatDateTimeWIB(c.createdAt) : '-'}
                            </div>
                            {c.updatedByName && c.updatedAt && c.updatedAt !== c.createdAt && (
                              <div className="text-[10px] font-semibold text-amber-700">
                                Revisi: {c.updatedByName}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-3.5 py-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteId(null);
                              setConfirmDeletePhotoId(null);
                              setDetailCustomer(c);
                            }}
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0"
                          >
                            <Eye className="h-3.5 w-3.5 shrink-0" />
                            <span>Detail</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(c)}
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-950 hover:bg-amber-100 whitespace-nowrap shrink-0"
                          >
                            <Edit3 className="h-3.5 w-3.5 shrink-0" />
                            <span>Revisi</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Mobile Compact Card List */}
      <section className="space-y-2.5 md:hidden">
        {loading && customers.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-xs text-slate-500">
            Memuat data kustomer Warung / Lapak / Pembakar...
          </div>
        ) : customers.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-xs text-slate-500">
            Belum ada data kustomer Warung / Lapak / Pembakar untuk filter ini.
          </div>
        ) : (
          customers.map((c) => {
            const waHref = toWaHref(c.phone);
            const hasGps =
              c.lat !== null && c.lng !== null && Number.isFinite(c.lat) && Number.isFinite(c.lng);
            return (
              <article
                key={c.id}
                className="rounded-xl border border-slate-200 bg-white p-3 shadow-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-extrabold text-slate-950 leading-snug">
                      <ClickableStoreName
                        name={c.businessName}
                        startDate={startDate}
                        endDate={endDate}
                        allTime={!startDate && !endDate}
                        sortOrder={sortBy === 'asc' ? 'asc' : 'desc'}
                        className="text-sm font-extrabold text-left"
                      />
                    </div>
                    <div className="mt-0.5 text-[11px] font-bold">
                      <span className={placeTypeTextClass(c.placeType)}>{c.placeType}</span>
                      <span className="font-normal text-slate-500">
                        {' '}
                        · {c.areaName || 'Tanpa Area'}
                        {c.dateKey ? ` · ${formatDateID(c.dateKey)}` : ''}
                      </span>
                    </div>
                  </div>
                  {c.photoUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenPhoto({
                          url: c.photoUrl,
                          title: `${c.placeType} — ${c.businessName}`,
                          subtitle: `${c.areaName || '-'} · ${c.createdByName || '-'}`,
                          notes: c.spreadingNotes || c.productsText || undefined,
                          lat: c.lat ?? undefined,
                          lng: c.lng ?? undefined,
                        })
                      }
                      className="h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-slate-200"
                    >
                      <img
                        src={c.photoUrl}
                        alt={c.businessName}
                        className="h-full w-full object-cover"
                      />
                    </button>
                  )}
                </div>

                <div className="mt-2 space-y-1 text-xs text-slate-700">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                    <span className="font-semibold text-slate-900">
                      PIC: {c.ownerName || '-'}
                    </span>
                    <span className="text-slate-300">·</span>
                    {waHref ? (
                      <a
                        href={waHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-mono font-semibold text-emerald-700 underline"
                      >
                        {c.phone}
                      </a>
                    ) : (
                      <span className="text-slate-500">{c.phone || '-'}</span>
                    )}
                  </div>
                  {c.address && (
                    <div className="text-[11px] text-slate-600 line-clamp-2">{c.address}</div>
                  )}
                  {c.productsText && (
                    <div className="text-[11px] text-slate-800">
                      <span className="font-bold text-slate-600">Produk:</span> {c.productsText}
                    </div>
                  )}
                  {c.spreadingNotes && (
                    <div className="text-[11px] text-slate-600 line-clamp-2">
                      <span className="font-bold">Catatan:</span> {c.spreadingNotes}
                    </div>
                  )}
                </div>

                <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-slate-100 pt-2">
                  <div className="min-w-0 text-[11px] text-slate-500 truncate">
                    Input:{' '}
                    {c.createdByUserId ? (
                      <ClickableEmployeeName
                        userId={c.createdByUserId}
                        name={c.createdByName || '-'}
                        startDate={startDate}
                        endDate={endDate}
                        allTime={!startDate && !endDate}
                        sortOrder={sortBy === 'asc' ? 'asc' : 'desc'}
                        className="text-[11px] font-semibold"
                      />
                    ) : (
                      <span className="font-semibold text-slate-700">{c.createdByName || '-'}</span>
                    )}
                    {hasGps && (
                      <>
                        {' '}
                        ·{' '}
                        <a
                          href={`https://www.google.com/maps?q=${c.lat},${c.lng}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-semibold text-blue-700 underline"
                        >
                          GPS
                        </a>
                      </>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDeleteId(null);
                        setConfirmDeletePhotoId(null);
                        setDetailCustomer(c);
                      }}
                      className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-800 whitespace-nowrap shrink-0"
                    >
                      <Eye className="h-3 w-3" />
                      <span>Detail</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditModal(c)}
                      className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-950 whitespace-nowrap shrink-0"
                    >
                      <Edit3 className="h-3 w-3" />
                      <span>Revisi</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })
        )}
      </section>

      {/* Detail Modal */}
      {detailCustomer && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-4"
          onClick={() => {
            setDetailCustomer(null);
            setConfirmDeleteId(null);
          }}
        >
          <div
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
              <div className="min-w-0">
                <div className={`text-xs font-extrabold ${placeTypeTextClass(detailCustomer.placeType)}`}>
                  {detailCustomer.placeType}
                  {detailCustomer.dateKey ? ` · ${formatDateID(detailCustomer.dateKey)}` : ''}
                </div>
                <h3 className="mt-0.5 text-lg font-extrabold text-slate-950">
                  {detailCustomer.businessName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDetailCustomer(null);
                  setConfirmDeleteId(null);
                  setConfirmDeletePhotoId(null);
                }}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                aria-label="Tutup detail"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {detailCustomer.photoUrl && (
              <div className="mt-4">
                <button
                  type="button"
                  onClick={() =>
                    onOpenPhoto({
                      url: detailCustomer.photoUrl,
                      title: `${detailCustomer.placeType} — ${detailCustomer.businessName}`,
                      subtitle: `${detailCustomer.areaName || '-'} · ${detailCustomer.createdByName || '-'}`,
                      notes: detailCustomer.spreadingNotes || detailCustomer.productsText || undefined,
                      lat: detailCustomer.lat ?? undefined,
                      lng: detailCustomer.lng ?? undefined,
                    })
                  }
                  className="block w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100"
                >
                  <img
                    src={detailCustomer.photoUrl}
                    alt={detailCustomer.businessName}
                    className="max-h-56 w-full object-cover"
                  />
                </button>
              </div>
            )}

            <dl className="mt-4 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
              <div className="rounded-xl border border-slate-100 bg-slate-50/80 p-3">
                <dt className="flex items-center gap-1 text-[11px] font-bold text-slate-500">
                  <UserIcon className="h-3.5 w-3.5" />
                  <span>Pemilik / PIC</span>
                </dt>
                <dd className="mt-1 font-bold text-slate-900">
                  {detailCustomer.ownerName || '-'}
                </dd>
              </div>
              <div className="rounded-xl border border-slate-100 bg-slate-50/80 p-3">
                <dt className="flex items-center gap-1 text-[11px] font-bold text-slate-500">
                  <Phone className="h-3.5 w-3.5" />
                  <span>Kontak / No. WA</span>
                </dt>
                <dd className="mt-1 font-mono font-bold text-slate-900">
                  {toWaHref(detailCustomer.phone) ? (
                    <a
                      href={toWaHref(detailCustomer.phone)!}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-emerald-700 hover:underline"
                    >
                      {detailCustomer.phone}
                    </a>
                  ) : (
                    detailCustomer.phone || '-'
                  )}
                </dd>
              </div>
              <div className="rounded-xl border border-slate-100 bg-slate-50/80 p-3">
                <dt className="flex items-center gap-1 text-[11px] font-bold text-slate-500">
                  <Building2 className="h-3.5 w-3.5" />
                  <span>Area / Wilayah</span>
                </dt>
                <dd className="mt-1 font-bold text-slate-900">
                  {detailCustomer.areaName || '-'}
                  {detailCustomer.subAreaName ? ` · ${detailCustomer.subAreaName}` : ''}
                </dd>
              </div>
              <div className="rounded-xl border border-slate-100 bg-slate-50/80 p-3">
                <dt className="flex items-center gap-1 text-[11px] font-bold text-slate-500">
                  <Calendar className="h-3.5 w-3.5" />
                  <span>Diinput Oleh</span>
                </dt>
                <dd className="mt-1 font-bold text-slate-900">
                  {detailCustomer.createdByName || '-'}
                  <div className="text-[11px] font-normal text-slate-500">
                    {detailCustomer.createdAt ? formatDateTimeWIB(detailCustomer.createdAt) : '-'}
                  </div>
                </dd>
              </div>
            </dl>

            <div className="mt-3 space-y-2.5 text-xs">
              <div className="rounded-xl border border-slate-100 bg-slate-50/80 p-3">
                <div className="text-[11px] font-bold text-slate-500">Alamat / Lokasi</div>
                <div className="mt-1 font-medium text-slate-900">
                  {detailCustomer.address || '-'}
                </div>
                {detailCustomer.lat !== null &&
                  detailCustomer.lng !== null &&
                  Number.isFinite(detailCustomer.lat) &&
                  Number.isFinite(detailCustomer.lng) && (
                    <a
                      href={`https://www.google.com/maps?q=${detailCustomer.lat},${detailCustomer.lng}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1.5 inline-flex items-center gap-1 font-mono text-[11px] font-bold text-blue-700 hover:underline"
                    >
                      <MapPin className="h-3.5 w-3.5" />
                      <span>
                        Buka di Google Maps ({Number(detailCustomer.lat).toFixed(6)},{' '}
                        {Number(detailCustomer.lng).toFixed(6)})
                      </span>
                    </a>
                  )}
              </div>

              <div className="rounded-xl border border-slate-100 bg-slate-50/80 p-3">
                <div className="text-[11px] font-bold text-slate-500">Produk Spreading</div>
                <div className="mt-1 whitespace-pre-wrap font-semibold text-slate-900">
                  {detailCustomer.productsText || '-'}
                </div>
              </div>

              <div className="rounded-xl border border-slate-100 bg-slate-50/80 p-3">
                <div className="text-[11px] font-bold text-slate-500">Catatan Spreading</div>
                <div className="mt-1 whitespace-pre-wrap text-slate-800">
                  {detailCustomer.spreadingNotes || '-'}
                </div>
              </div>

              {detailCustomer.updatedByName && detailCustomer.updatedAt && (
                <div className="text-[11px] text-slate-500">
                  Pembaruan terakhir oleh{' '}
                  <strong className="text-slate-800">{detailCustomer.updatedByName}</strong> pada{' '}
                  {formatDateTimeWIB(detailCustomer.updatedAt)}
                </div>
              )}
            </div>

            {confirmDeletePhotoId === detailCustomer.id ? (
              <div className="mt-4 rounded-xl border-2 border-amber-500 bg-amber-50 p-3">
                <div className="flex items-center gap-1.5 text-xs font-bold text-amber-950">
                  <ImageOff className="h-4 w-4 text-amber-700 shrink-0" />
                  <span>Hapus foto kustomer &ldquo;{detailCustomer.businessName}&rdquo;?</span>
                </div>
                <p className="mt-1 text-[11px] text-amber-900">
                  Hanya lampiran foto yang akan dihapus dari Storage &amp; database. Seluruh data kustomer, alamat, produk, dan catatan tetap utuh.
                </p>
                <div className="mt-2.5 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDeletePhotoId(null)}
                    disabled={deletingPhoto}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteCustomerPhoto(detailCustomer)}
                    disabled={deletingPhoto}
                    className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-60"
                  >
                    {deletingPhoto ? 'Menghapus Foto...' : 'Ya, Hapus Foto'}
                  </button>
                </div>
              </div>
            ) : confirmDeleteId === detailCustomer.id ? (
              <div className="mt-4 rounded-xl border-2 border-red-400 bg-red-50 p-3">
                <div className="text-xs font-bold text-red-900">
                  Hapus data kustomer &ldquo;{detailCustomer.businessName}&rdquo;?
                </div>
                <p className="mt-0.5 text-[11px] text-red-700">
                  Tindakan ini permanen (menghapus data beserta fotonya) dan tidak menghapus laporan harian asli SPG/SPB.
                </p>
                <div className="mt-2.5 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(null)}
                    disabled={deleting}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteCustomer(detailCustomer)}
                    disabled={deleting}
                    className="rounded-lg bg-red-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-red-800 disabled:opacity-60"
                  >
                    {deleting ? 'Menghapus...' : 'Ya, Hapus Data'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {Boolean(detailCustomer.photoUrl) && (
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDeleteId(null);
                        setConfirmDeletePhotoId(detailCustomer.id);
                      }}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-amber-400 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-900 hover:bg-amber-100 whitespace-nowrap shrink-0"
                    >
                      <ImageOff className="h-3.5 w-3.5" />
                      <span>Hapus Foto</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDeletePhotoId(null);
                      setConfirmDeleteId(detailCustomer.id);
                    }}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 py-1.5 text-xs font-bold text-red-700 hover:bg-red-100 whitespace-nowrap shrink-0"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Hapus Data</span>
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setDetailCustomer(null)}
                    className="inline-flex min-h-[36px] items-center rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                  >
                    Tutup
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditModal(detailCustomer)}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    <span>Revisi Data</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Add / Edit Revision Modal */}
      {editModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-4"
          onClick={() => {
            if (!saving) setEditModalOpen(false);
          }}
        >
          <div
            className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-950">
                  {editingCustomer
                    ? 'Revisi Data Kustomer Spreading'
                    : 'Tambah Data Kustomer Spreading'}
                </h3>
                <p className="mt-0.5 text-xs text-slate-600">
                  Perubahan langsung tersimpan ke Supabase dan tercatat atas nama{' '}
                  <strong>{currentUser.fullName}</strong>.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!saving) setEditModalOpen(false);
                }}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                aria-label="Tutup form"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveCustomer} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-800">
                  Jenis Tempat <span className="text-red-600">*</span>
                </label>
                <div className="mt-1.5 grid grid-cols-3 gap-2">
                  {SPREADING_PLACE_TYPES.map((pt) => {
                    const active = formState.placeType === pt;
                    return (
                      <button
                        key={pt}
                        type="button"
                        onClick={() => setFormState((prev) => ({ ...prev, placeType: pt }))}
                        className={`min-h-[38px] rounded-xl border text-xs font-extrabold transition ${
                          active
                            ? 'border-slate-900 bg-slate-900 text-white'
                            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {pt}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-800">
                  Nama Usaha / Kustomer <span className="text-red-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={formState.businessName}
                  onChange={(e) =>
                    setFormState((prev) => ({ ...prev, businessName: e.target.value }))
                  }
                  placeholder="Contoh: Warung Bu Siti / Lapak Sosis Pak Budi"
                  className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-xs font-semibold text-slate-950 focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold text-slate-800">Nama Pemilik / PIC</label>
                  <input
                    type="text"
                    value={formState.ownerName}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, ownerName: e.target.value }))
                    }
                    placeholder="Nama pemilik / pengelola"
                    className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-xs font-medium text-slate-950 focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-800">Kontak / No. WA</label>
                  <input
                    type="text"
                    value={formState.phone}
                    onChange={(e) => setFormState((prev) => ({ ...prev, phone: e.target.value }))}
                    placeholder="08xxxxxxxxxx"
                    className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 px-3 font-mono text-xs font-medium text-slate-950 focus:border-slate-900 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold text-slate-800">Area / Wilayah</label>
                  <select
                    value={formState.areaId}
                    onChange={(e) => setFormState((prev) => ({ ...prev, areaId: e.target.value }))}
                    className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-950"
                  >
                    <option value="">-- Pilih Area --</option>
                    {areas.map((a) => (
                      <option key={a.id} value={String(a.id)}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-800">
                    Sub Area / Kecamatan
                  </label>
                  <input
                    type="text"
                    value={formState.subAreaName}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, subAreaName: e.target.value }))
                    }
                    placeholder="Opsional"
                    className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-xs font-medium text-slate-950 focus:border-slate-900 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-800">Alamat / Lokasi</label>
                <textarea
                  rows={2}
                  value={formState.address}
                  onChange={(e) => setFormState((prev) => ({ ...prev, address: e.target.value }))}
                  placeholder="Alamat jalan, pasar, patokan lokasi..."
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-medium text-slate-950 focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600">Latitude</label>
                  <input
                    type="text"
                    value={formState.lat}
                    onChange={(e) => setFormState((prev) => ({ ...prev, lat: e.target.value }))}
                    placeholder="-6.200000"
                    className="mt-1 w-full min-h-[38px] rounded-lg border border-slate-300 px-2.5 font-mono text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600">Longitude</label>
                  <input
                    type="text"
                    value={formState.lng}
                    onChange={(e) => setFormState((prev) => ({ ...prev, lng: e.target.value }))}
                    placeholder="106.816666"
                    className="mt-1 w-full min-h-[38px] rounded-lg border border-slate-300 px-2.5 font-mono text-xs text-slate-900"
                  />
                </div>
                <div className="col-span-2 flex items-end sm:col-span-1">
                  <button
                    type="button"
                    onClick={handleCaptureGps}
                    disabled={capturingGps}
                    className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-2.5 text-xs font-bold text-slate-800 hover:bg-slate-100 disabled:opacity-60 whitespace-nowrap"
                  >
                    <Navigation className="h-3.5 w-3.5 shrink-0" />
                    <span>{capturingGps ? 'Mencari...' : 'GPS Saat Ini'}</span>
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-800">
                  Produk yang Dikenalkan / Spreading
                </label>
                <input
                  type="text"
                  value={formState.productsText}
                  onChange={(e) =>
                    setFormState((prev) => ({ ...prev, productsText: e.target.value }))
                  }
                  placeholder="Contoh: Chicken Dumpling 500 gr, Zaitun Beef Cocktail 900gr"
                  className="mt-1 w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-xs font-medium text-slate-950 focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-800">Catatan Spreading</label>
                <textarea
                  rows={2}
                  value={formState.spreadingNotes}
                  onChange={(e) =>
                    setFormState((prev) => ({ ...prev, spreadingNotes: e.target.value }))
                  }
                  placeholder="Respon pemilik, potensi order, jadwal kunjungan ulang..."
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-medium text-slate-950 focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3">
                <button
                  type="button"
                  onClick={() => setEditModalOpen(false)}
                  disabled={saving}
                  className="inline-flex min-h-[38px] items-center rounded-xl border border-slate-300 bg-white px-4 text-xs font-bold text-slate-700 hover:bg-slate-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex min-h-[38px] items-center rounded-xl bg-slate-900 px-4 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-60"
                >
                  {saving
                    ? 'Menyimpan...'
                    : editingCustomer
                    ? 'Simpan Revisi'
                    : 'Simpan Data'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
