import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  Image as ImageIcon,
  ImageOff,
  MapPin,
  Navigation,
  Phone,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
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
  NOO_REGISTRATION_STATUS_LABELS,
  NOO_REGISTRATION_STATUS_OPTIONS,
  NooOutlet,
  NooOutletsResponse,
  NooRegistrationStatus,
  User,
} from '../types';
import { apiFetch } from '../utils/api';
import { downloadNooOutletsCsv, downloadNooOutletsExcel } from '../services/excelExport';
import {
  detectRollingDatePreset,
  formatDateID,
  formatDateTimeWIB,
  getRollingDateRange,
} from '../utils/format';
import { ClickableEmployeeName, ClickableStoreName } from './EntityDrilldownContext';

interface NooOutletsPanelProps {
  currentUser: User;
  areas?: Area[];
  onOpenPhoto: (photo: LightboxPhoto) => void;
  onFeedback?: (fb: { type: 'ok' | 'err'; text: string }) => void;
}

interface NooFormState {
  outletName: string;
  outletType: string;
  outletOwner: string;
  outletPhone: string;
  outletPotential: string;
  areaId: string;
  subAreaName: string;
  outletAddress: string;
  lat: string;
  lng: string;
  formFilled: boolean;
  ktpCompleted: boolean;
  npwpCompleted: boolean;
  siupCompleted: boolean;
  registrationStatus: NooRegistrationStatus;
  fieldNotes: string;
}

const OUTLET_TYPE_OPTIONS = [
  'Toko Sembako',
  'Warung / Retail',
  'Grosir / Agen',
  'Minimarket',
  'Horeka (Hotel/Resto/Kafe)',
  'Lainnya',
];

const EMPTY_FORM: NooFormState = {
  outletName: '',
  outletType: 'Toko Sembako',
  outletOwner: '',
  outletPhone: '',
  outletPotential: '',
  areaId: '',
  subAreaName: '',
  outletAddress: '',
  lat: '',
  lng: '',
  formFilled: false,
  ktpCompleted: false,
  npwpCompleted: false,
  siupCompleted: false,
  registrationStatus: 'sedang_proses_registrasi',
  fieldNotes: '',
};

type ChecklistFilterValue =
  | 'all'
  | 'wajib_lengkap'
  | 'wajib_belum'
  | 'form_filled'
  | 'ktp_completed'
  | 'npwp_completed'
  | 'siup_completed';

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

function toMapsHref(lat: number | null | undefined, lng: number | null | undefined): string | null {
  if (lat === null || lat === undefined || lng === null || lng === undefined) return null;
  const nLat = Number(lat);
  const nLng = Number(lng);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) return null;
  return `https://www.google.com/maps?q=${encodeURIComponent(`${nLat},${nLng}`)}`;
}

export const NooOutletsPanel: React.FC<NooOutletsPanelProps> = ({
  currentUser,
  areas = [],
  onOpenPhoto,
  onFeedback,
}) => {
  const viewerRank = getRoleRank(currentUser.role);
  const canCreateApprovedDirectly = viewerRank >= 2;

  // Filters
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | NooRegistrationStatus>('all');
  const [checklistFilter, setChecklistFilter] = useState<ChecklistFilterValue>('all');
  const [areaIdFilter, setAreaIdFilter] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [sortBy, setSortBy] = useState<'desc' | 'asc' | 'name_asc'>('desc');

  // Data state
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [data, setData] = useState<NooOutletsResponse | null>(null);
  const [updatingId, setUpdatingId] = useState<number | null>(null);

  // Modals
  const [detailOutlet, setDetailOutlet] = useState<NooOutlet | null>(null);
  const [confirmDeleteOutlet, setConfirmDeleteOutlet] = useState<NooOutlet | null>(null);
  const [confirmDeletePhotoOutlet, setConfirmDeletePhotoOutlet] = useState<NooOutlet | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deletingPhoto, setDeletingPhoto] = useState(false);

  const [formModalOpen, setFormModalOpen] = useState(false);
  const [editingOutlet, setEditingOutlet] = useState<NooOutlet | null>(null);
  const [formState, setFormState] = useState<NooFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [capturingGps, setCapturingGps] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
    }, 220);
    return () => window.clearTimeout(timer);
  }, [search]);

  const loadOutlets = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams();
      if (statusFilter !== 'all') params.set('registrationStatus', statusFilter);
      if (checklistFilter !== 'all') params.set('checklistFilter', checklistFilter);
      if (areaIdFilter) params.set('areaId', areaIdFilter);
      if (startDate) params.set('startDate', startDate);
      if (endDate) params.set('endDate', endDate);
      if (debouncedSearch) params.set('search', debouncedSearch);

      const qs = params.toString();
      const res = await apiFetch<NooOutletsResponse>(`/api/noo-outlets${qs ? `?${qs}` : ''}`);
      setData(res);
      setDetailOutlet((prev) => {
        if (!prev) return null;
        return res.outlets.find((o) => o.id === prev.id || (prev.salesRepReportId && o.salesRepReportId === prev.salesRepReportId)) || prev;
      });
    } catch (err: any) {
      const msg = err?.message || 'Gagal memuat daftar Outlet NOO.';
      setErrorMsg(msg);
      onFeedback?.({ type: 'err', text: msg });
    } finally {
      setLoading(false);
    }
  }, [statusFilter, checklistFilter, areaIdFilter, startDate, endDate, debouncedSearch, onFeedback]);

  useEffect(() => {
    void loadOutlets();
  }, [loadOutlets]);

  useEffect(() => {
    const handleSync = () => {
      void loadOutlets();
    };
    window.addEventListener('pbs:monitoring-updated', handleSync);
    return () => window.removeEventListener('pbs:monitoring-updated', handleSync);
  }, [loadOutlets]);

  const rawOutlets = data?.outlets || [];
  const outlets = useMemo(() => {
    const list = [...rawOutlets];
    if (sortBy === 'name_asc') {
      return list.sort((a, b) =>
        String(a.outletName || '').localeCompare(String(b.outletName || ''), 'id')
      );
    }
    const dir = sortBy === 'asc' ? 1 : -1;
    return list.sort((a, b) => {
      const aTs = new Date(a.createdAt || a.dateKey || 0).getTime() || 0;
      const bTs = new Date(b.createdAt || b.dateKey || 0).getTime() || 0;
      return (aTs - bTs) * dir;
    });
  }, [rawOutlets, sortBy]);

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

  const counts = data?.counts || {
    all: 0,
    sedangProses: 0,
    telahDisetujui: 0,
    berkasLengkapWajib: 0,
  };

  const hasActiveFilters = Boolean(
    search.trim() || statusFilter !== 'all' || checklistFilter !== 'all' || areaIdFilter || startDate || endDate
  );

  const handleResetFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    setStatusFilter('all');
    setChecklistFilter('all');
    setAreaIdFilter('');
    setStartDate('');
    setEndDate('');
    setSortBy('desc');
  };

  const openAddModal = () => {
    setEditingOutlet(null);
    setFormState({
      ...EMPTY_FORM,
      areaId: currentUser.areaId ? String(currentUser.areaId) : '',
      subAreaName: currentUser.subAreaName || '',
    });
    setFormModalOpen(true);
  };

  const openEditModal = (outlet: NooOutlet) => {
    setDetailOutlet(null);
    setConfirmDeleteOutlet(null);
    setEditingOutlet(outlet);
    setFormState({
      outletName: outlet.outletName || '',
      outletType: outlet.outletType || 'Toko Sembako',
      outletOwner: outlet.outletOwner || '',
      outletPhone: outlet.outletPhone || '',
      outletPotential: outlet.outletPotential || '',
      areaId: outlet.areaId ? String(outlet.areaId) : '',
      subAreaName: outlet.subAreaName || '',
      outletAddress: outlet.outletAddress || '',
      lat: outlet.lat !== null && outlet.lat !== undefined ? String(outlet.lat) : '',
      lng: outlet.lng !== null && outlet.lng !== undefined ? String(outlet.lng) : '',
      formFilled: Boolean(outlet.formFilled),
      ktpCompleted: Boolean(outlet.ktpCompleted),
      npwpCompleted: Boolean(outlet.npwpCompleted),
      siupCompleted: Boolean(outlet.siupCompleted),
      registrationStatus:
        outlet.registrationStatus === 'telah_disetujui'
          ? 'telah_disetujui'
          : 'sedang_proses_registrasi',
      fieldNotes: outlet.fieldNotes || outlet.notes || '',
    });
    setFormModalOpen(true);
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

  const handleQuickPatch = async (
    outlet: NooOutlet,
    patch: Partial<{
      formFilled: boolean;
      ktpCompleted: boolean;
      npwpCompleted: boolean;
      siupCompleted: boolean;
      registrationStatus: NooRegistrationStatus;
    }>,
    successText?: string
  ) => {
    setUpdatingId(outlet.id);
    try {
      await apiFetch(`/api/noo-outlets/${outlet.id}`, {
        method: 'PUT',
        body: JSON.stringify(patch),
      });
      onFeedback?.({
        type: 'ok',
        text: successText || 'Checklist berkas / status NOO berhasil diperbarui.',
      });
      await loadOutlets();
    } catch (err: any) {
      onFeedback?.({
        type: 'err',
        text: err?.message || 'Gagal memperbarui data Outlet NOO.',
      });
    } finally {
      setUpdatingId(null);
    }
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (formState.outletName.trim().length < 2) {
      onFeedback?.({ type: 'err', text: 'Nama outlet NOO wajib diisi minimal 2 karakter.' });
      return;
    }

    setSaving(true);
    try {
      const selectedArea = areas.find((a) => String(a.id) === formState.areaId);
      const payload: Record<string, any> = {
        outletName: formState.outletName.trim(),
        outletType: formState.outletType,
        outletOwner: formState.outletOwner.trim(),
        outletPhone: formState.outletPhone.trim(),
        outletPotential: formState.outletPotential.trim(),
        areaId: formState.areaId ? Number(formState.areaId) : null,
        areaName: selectedArea?.name || currentUser.areaName || '',
        subAreaName: formState.subAreaName.trim(),
        outletAddress: formState.outletAddress.trim(),
        lat: formState.lat.trim() !== '' && Number.isFinite(Number(formState.lat)) ? Number(formState.lat) : null,
        lng: formState.lng.trim() !== '' && Number.isFinite(Number(formState.lng)) ? Number(formState.lng) : null,
        formFilled: formState.formFilled,
        ktpCompleted: formState.ktpCompleted,
        npwpCompleted: formState.npwpCompleted,
        siupCompleted: formState.siupCompleted,
        fieldNotes: formState.fieldNotes.trim(),
      };

      const canSetStatus = editingOutlet ? Boolean(editingOutlet.canApprove) : canCreateApprovedDirectly;
      if (canSetStatus) {
        payload.registrationStatus = formState.registrationStatus;
      }

      if (editingOutlet) {
        await apiFetch(`/api/noo-outlets/${editingOutlet.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        onFeedback?.({ type: 'ok', text: `Data NOO "${payload.outletName}" berhasil diperbarui.` });
      } else {
        await apiFetch('/api/noo-outlets', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onFeedback?.({ type: 'ok', text: `Pengajuan NOO "${payload.outletName}" berhasil disimpan.` });
      }

      setFormModalOpen(false);
      setEditingOutlet(null);
      await loadOutlets();
    } catch (err: any) {
      onFeedback?.({ type: 'err', text: err?.message || 'Gagal menyimpan data Outlet NOO.' });
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteOutlet) return;
    setDeleting(true);
    try {
      await apiFetch(`/api/noo-outlets/${confirmDeleteOutlet.id}`, {
        method: 'DELETE',
      });
      onFeedback?.({
        type: 'ok',
        text: `Data NOO "${confirmDeleteOutlet.outletName}" berhasil dihapus.`,
      });
      setConfirmDeleteOutlet(null);
      if (detailOutlet?.id === confirmDeleteOutlet.id) {
        setDetailOutlet(null);
      }
      await loadOutlets();
    } catch (err: any) {
      onFeedback?.({ type: 'err', text: err?.message || 'Gagal menghapus data Outlet NOO.' });
    } finally {
      setDeleting(false);
    }
  };

  const handleConfirmDeletePhoto = async () => {
    if (!confirmDeletePhotoOutlet) return;
    setDeletingPhoto(true);
    try {
      await apiFetch(`/api/noo-outlets/${confirmDeletePhotoOutlet.id}/photo`, {
        method: 'DELETE',
      });
      onFeedback?.({
        type: 'ok',
        text: `Foto NOO "${confirmDeletePhotoOutlet.outletName}" berhasil dihapus. Data outlet, status & checklist tetap utuh.`,
      });
      const targetId = confirmDeletePhotoOutlet.id;
      setConfirmDeletePhotoOutlet(null);
      if (detailOutlet?.id === targetId) {
        setDetailOutlet((prev) => (prev ? { ...prev, photoUrl: '', photoFilename: '' } : null));
      }
      await loadOutlets();
    } catch (err: any) {
      onFeedback?.({ type: 'err', text: err?.message || 'Gagal menghapus foto Outlet NOO.' });
    } finally {
      setDeletingPhoto(false);
    }
  };

  const statusLabelForExport = useMemo(() => {
    if (statusFilter === 'all') return 'Semua Status';
    return NOO_REGISTRATION_STATUS_LABELS[statusFilter];
  }, [statusFilter]);

  const handleExportExcel = () => {
    const filename = downloadNooOutletsExcel({
      outlets,
      statusLabel: statusLabelForExport,
      scopeLabel: data?.scopeDescription || 'Sesuai Hirarki',
      startDate,
      endDate,
    });
    onFeedback?.({ type: 'ok', text: `File Excel berhasil diunduh: ${filename}` });
  };

  const handleExportCsv = () => {
    const filename = downloadNooOutletsCsv({
      outlets,
      startDate,
      endDate,
    });
    onFeedback?.({ type: 'ok', text: `File CSV berhasil diunduh: ${filename}` });
  };

  return (
    <div className="w-full max-w-full min-w-0 space-y-4">
      {/* Header + Primary Actions */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <h2 className="text-lg sm:text-xl font-extrabold tracking-tight text-slate-950">
            Outlet NOO (New Open Outlet)
          </h2>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1 font-semibold text-slate-800">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
              <span>{data?.scopeDescription || 'Memuat cakupan hirarki...'}</span>
            </span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span>Checklist berkas boolean (tanpa wajib upload KTP/NPWP/SIUP)</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-orange-600 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-orange-700 transition whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Ajukan NOO</span>
          </button>
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={loading}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-emerald-600 bg-emerald-50 px-3 py-2 text-xs font-extrabold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50 transition whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            <span>Excel</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={loading}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100 disabled:opacity-50 transition whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={() => void loadOutlets()}
            disabled={loading}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100 disabled:opacity-50 transition whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Segarkan</span>
          </button>
        </div>
      </div>

      {/* Compact KPI Strip */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-3 sm:p-3.5">
          <div className="text-[11px] font-semibold text-slate-600">Total Outlet NOO</div>
          <div className="mt-1 font-mono text-xl sm:text-2xl font-extrabold text-slate-950 tabular-nums">
            {counts.all}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">Dalam rantai hirarki</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3 sm:p-3.5">
          <div className="text-[11px] font-semibold text-amber-800">Sedang Proses Registrasi</div>
          <div className="mt-1 font-mono text-xl sm:text-2xl font-extrabold text-amber-700 tabular-nums">
            {counts.sedangProses}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">Menunggu persetujuan</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3 sm:p-3.5">
          <div className="text-[11px] font-semibold text-emerald-800">Telah Disetujui</div>
          <div className="mt-1 font-mono text-xl sm:text-2xl font-extrabold text-emerald-700 tabular-nums">
            {counts.telahDisetujui}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">Outlet aktif disetujui</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3 sm:p-3.5">
          <div className="text-[11px] font-semibold text-slate-600">Berkas Wajib Lengkap</div>
          <div className="mt-1 font-mono text-xl sm:text-2xl font-extrabold text-slate-950 tabular-nums">
            {counts.berkasLengkapWajib ?? 0}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">Form · KTP · NPWP ✓</div>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4 space-y-3">
        {/* Segmented Status Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 overflow-x-auto max-w-full rounded-lg bg-slate-100 p-1">
            {(
              [
                { value: 'all', label: `Semua (${counts.all})` },
                { value: 'sedang_proses_registrasi', label: `Proses Registrasi (${counts.sedangProses})` },
                { value: 'telah_disetujui', label: `Telah Disetujui (${counts.telahDisetujui})` },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setStatusFilter(opt.value)}
                className={`min-h-[34px] rounded-md px-3 py-1.5 text-xs font-bold transition whitespace-nowrap shrink-0 ${
                  statusFilter === opt.value
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:text-slate-950'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1 text-xs font-bold text-orange-700 hover:text-orange-900 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset Filter</span>
            </button>
          )}
        </div>

        {/* Quick Date Range Presets + Sort */}
        <div className="flex flex-wrap items-center justify-between gap-2">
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
              aria-label="Urutkan Outlet NOO"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'desc' | 'asc' | 'name_asc')}
              className="min-h-[32px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-800 focus:border-orange-600 focus:outline-none"
            >
              <option value="desc">Terbaru ke Terlama</option>
              <option value="asc">Terlama ke Terbaru</option>
              <option value="name_asc">Nama Outlet A–Z</option>
            </select>
          </div>
        </div>

        {/* Compact 2-col Mobile / 6-col Desktop Filter Inputs */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
          <div className="col-span-2 relative min-w-0">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari outlet, pemilik, HP, alamat, atau Sales..."
              className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-xs font-medium text-slate-950 focus:border-orange-600 focus:outline-none"
            />
          </div>

          <div className="col-span-2 sm:col-span-1 min-w-0">
            <select
              aria-label="Filter Kelengkapan Berkas"
              value={checklistFilter}
              onChange={(e) => setChecklistFilter(e.target.value as ChecklistFilterValue)}
              className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-900 focus:border-orange-600 focus:outline-none"
            >
              <option value="all">Semua Berkas</option>
              <option value="wajib_lengkap">Wajib Lengkap (Form+KTP+NPWP)</option>
              <option value="wajib_belum">Wajib Belum Lengkap</option>
              <option value="form_filled">Sudah Mengisi Form</option>
              <option value="ktp_completed">KTP Sudah Ada</option>
              <option value="npwp_completed">NPWP Sudah Ada</option>
              <option value="siup_completed">SIUP Sudah Ada (Opsional)</option>
            </select>
          </div>

          {areas.length > 0 && (
            <div className="col-span-2 sm:col-span-1 min-w-0">
              <select
                aria-label="Filter Area"
                value={areaIdFilter}
                onChange={(e) => setAreaIdFilter(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-900 focus:border-orange-600 focus:outline-none"
              >
                <option value="">Semua Area</option>
                {areas.map((a) => (
                  <option key={a.id} value={String(a.id)}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="min-w-0">
            <input
              type="date"
              aria-label="Tanggal Mulai"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs text-slate-900 focus:border-orange-600 focus:outline-none"
            />
          </div>

          <div className="min-w-0">
            <input
              type="date"
              aria-label="Tanggal Akhir"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs text-slate-900 focus:border-orange-600 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Error State */}
      {errorMsg && (
        <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs font-bold text-red-900">
          {errorMsg}
        </div>
      )}

      {/* Content Container */}
      <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
        {loading && outlets.length === 0 ? (
          <div className="divide-y divide-slate-100 p-4 space-y-3">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-14 animate-pulse rounded-lg bg-slate-100" />
            ))}
          </div>
        ) : outlets.length === 0 ? (
          <div className="px-6 py-12 text-center space-y-3">
            <Store className="mx-auto h-9 w-9 text-slate-300" />
            <div className="space-y-1">
              <div className="text-sm font-extrabold text-slate-900">
                Belum ada data Outlet NOO yang sesuai
              </div>
              <p className="mx-auto max-w-md text-xs text-slate-600">
                {hasActiveFilters
                  ? 'Coba ubah atau reset filter pencarian untuk melihat data NOO dalam rantai hirarki Anda.'
                  : 'Outlet NOO yang Anda ajukan atau yang diajukan oleh Sales bawahan dalam rantai hirarki Anda akan muncul di sini.'}
              </p>
            </div>
            <div className="pt-1 flex items-center justify-center gap-2">
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Reset Filter</span>
                </button>
              )}
              <button
                type="button"
                onClick={openAddModal}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-orange-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-orange-700"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Ajukan Outlet NOO Pertama</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-600">
                    <th className="px-4 py-3">Outlet & Lokasi</th>
                    <th className="px-3.5 py-3">Pembuat / Hirarki</th>
                    <th className="px-3.5 py-3">Checklist Berkas (Boolean)</th>
                    <th className="px-3.5 py-3">Status Pendaftaran</th>
                    <th className="px-4 py-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {outlets.map((o) => {
                    const isApproved = o.registrationStatus === 'telah_disetujui';
                    const isBusy = updatingId === o.id;
                    const mapsHref = toMapsHref(o.lat, o.lng);
                    return (
                      <tr key={o.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="px-4 py-3 align-top max-w-[280px]">
                          <div className="font-extrabold text-slate-950 leading-snug">
                            <ClickableStoreName
                              name={o.outletName}
                              nooId={o.id > 0 ? o.id : undefined}
                              startDate={startDate}
                              endDate={endDate}
                              allTime={!startDate && !endDate}
                              sortOrder={sortBy === 'asc' ? 'asc' : 'desc'}
                              className="font-extrabold text-left"
                            />
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-600">
                            {o.outletType || 'Toko Sembako'}
                            {o.outletOwner ? ` · ${o.outletOwner}` : ''}
                            {o.outletPhone ? ` · ${o.outletPhone}` : ''}
                          </div>
                          {o.outletAddress && (
                            <div className="mt-0.5 text-[11px] text-slate-500 line-clamp-2">
                              {o.outletAddress}
                            </div>
                          )}
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                            <span className="font-mono tabular-nums">{o.dateKey ? formatDateID(o.dateKey) : '-'}</span>
                            {o.areaName && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{o.areaName}</span>
                              </>
                            )}
                            {mapsHref && (
                              <>
                                <span aria-hidden="true">·</span>
                                <a
                                  href={mapsHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="font-semibold text-blue-700 hover:underline"
                                >
                                  Peta GPS
                                </a>
                              </>
                            )}
                          </div>
                        </td>

                        <td className="px-3.5 py-3 align-top whitespace-nowrap">
                          <div className="font-bold text-slate-900">
                            {o.createdByUserId ? (
                              <ClickableEmployeeName
                                userId={o.createdByUserId}
                                name={o.createdByName || '-'}
                                startDate={startDate}
                                endDate={endDate}
                                allTime={!startDate && !endDate}
                                sortOrder={sortBy === 'asc' ? 'asc' : 'desc'}
                                className="font-bold"
                              />
                            ) : (
                              o.createdByName || '-'
                            )}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {o.createdByRole || 'Sales'}
                            {o.createdByLeaderName ? ` · Atasan: ${o.createdByLeaderName}` : ''}
                          </div>
                        </td>

                        <td className="px-3.5 py-3 align-top">
                          <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 min-w-[185px]">
                            {(
                              [
                                { key: 'formFilled', label: 'Mengisi Form', checked: Boolean(o.formFilled) },
                                { key: 'ktpCompleted', label: 'KTP', checked: Boolean(o.ktpCompleted) },
                                { key: 'npwpCompleted', label: 'NPWP', checked: Boolean(o.npwpCompleted) },
                                { key: 'siupCompleted', label: 'SIUP (Ops)', checked: Boolean(o.siupCompleted) },
                              ] as const
                            ).map((item) => (
                              <label
                                key={item.key}
                                className={`inline-flex items-center gap-1.5 text-[11px] font-bold select-none ${
                                  o.canEdit !== false ? 'cursor-pointer' : 'cursor-default'
                                } ${item.checked ? 'text-emerald-700' : 'text-slate-500'}`}
                              >
                                <input
                                  type="checkbox"
                                  checked={item.checked}
                                  disabled={isBusy || o.canEdit === false}
                                  onChange={(e) =>
                                    void handleQuickPatch(o, { [item.key]: e.target.checked })
                                  }
                                  className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                                />
                                <span>{item.label}</span>
                              </label>
                            ))}
                          </div>
                        </td>

                        <td className="px-3.5 py-3 align-top whitespace-nowrap">
                          <div
                            className={`text-xs font-extrabold ${
                              isApproved ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            {
                              NOO_REGISTRATION_STATUS_LABELS[
                                isApproved ? 'telah_disetujui' : 'sedang_proses_registrasi'
                              ]
                            }
                          </div>
                          {o.canApprove ? (
                            !isApproved ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void handleQuickPatch(
                                    o,
                                    { registrationStatus: 'telah_disetujui' },
                                    `NOO "${o.outletName}" telah disetujui.`
                                  )
                                }
                                className="mt-1.5 inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-extrabold text-white hover:bg-emerald-700 disabled:opacity-50 transition"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                <span>{isBusy ? 'Memproses...' : 'Setujui NOO'}</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void handleQuickPatch(
                                    o,
                                    { registrationStatus: 'sedang_proses_registrasi' },
                                    `Status NOO "${o.outletName}" dikembalikan ke Sedang Proses Registrasi.`
                                  )
                                }
                                className="mt-1 text-[11px] font-semibold text-slate-500 hover:text-amber-700 underline disabled:opacity-50"
                              >
                                Kembalikan ke Proses
                              </button>
                            )
                          ) : (
                            !isApproved && (
                              <div className="mt-0.5 text-[11px] text-slate-500">
                                Menunggu persetujuan atasan
                              </div>
                            )
                          )}
                        </td>

                        <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setDetailOutlet(o)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-800 hover:bg-slate-100"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              <span>Detail</span>
                            </button>
                            {o.canEdit !== false && (
                              <button
                                type="button"
                                onClick={() => openEditModal(o)}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-800 hover:bg-slate-100"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                                <span>Edit</span>
                              </button>
                            )}
                            {o.canEdit !== false && Boolean(o.photoUrl) && (
                              <button
                                type="button"
                                onClick={() => setConfirmDeletePhotoOutlet(o)}
                                aria-label={`Hapus foto ${o.outletName}`}
                                title="Hapus Foto Saja (Data NOO tetap aman)"
                                className="inline-flex items-center gap-1 rounded-lg border border-amber-400 bg-amber-50 px-2 py-1.5 text-[11px] font-bold text-amber-900 hover:bg-amber-100"
                              >
                                <ImageOff className="h-3.5 w-3.5 shrink-0" />
                                <span>Hapus Foto</span>
                              </button>
                            )}
                            {o.canDelete && o.id > 0 && (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteOutlet(o)}
                                aria-label={`Hapus data ${o.outletName}`}
                                title="Hapus Data Outlet NOO"
                                className="inline-flex items-center gap-1 rounded-lg border border-red-300 bg-red-50 px-2 py-1.5 text-[11px] font-bold text-red-700 hover:bg-red-100"
                              >
                                <Trash2 className="h-3.5 w-3.5 shrink-0" />
                                <span>Hapus Data</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List */}
            <div className="divide-y divide-slate-200 md:hidden">
              {outlets.map((o) => {
                const isApproved = o.registrationStatus === 'telah_disetujui';
                const isBusy = updatingId === o.id;
                return (
                  <div key={o.id} className="p-3.5 space-y-2.5">
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="min-w-0">
                        <div className="text-sm font-extrabold text-slate-950 leading-snug break-words">
                          <ClickableStoreName
                            name={o.outletName}
                            nooId={o.id > 0 ? o.id : undefined}
                            startDate={startDate}
                            endDate={endDate}
                            allTime={!startDate && !endDate}
                            sortOrder={sortBy === 'asc' ? 'asc' : 'desc'}
                            className="text-sm font-extrabold text-left"
                          />
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-600">
                          {o.outletType || 'Toko Sembako'}
                          {o.outletOwner ? ` · ${o.outletOwner}` : ''}
                          {o.areaName ? ` · ${o.areaName}` : ''}
                        </div>
                      </div>
                      <span
                        className={`text-[11px] font-extrabold text-right shrink-0 ${
                          isApproved ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {isApproved ? 'Telah Disetujui' : 'Proses Registrasi'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                      {o.createdByUserId ? (
                        <ClickableEmployeeName
                          userId={o.createdByUserId}
                          name={o.createdByName || '-'}
                          startDate={startDate}
                          endDate={endDate}
                          allTime={!startDate && !endDate}
                          sortOrder={sortBy === 'asc' ? 'asc' : 'desc'}
                          className="text-[11px] font-semibold"
                        />
                      ) : (
                        <span className="font-semibold text-slate-700">{o.createdByName || '-'}</span>
                      )}
                      {o.createdByLeaderName && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Atasan: {o.createdByLeaderName}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{o.dateKey ? formatDateID(o.dateKey) : '-'}</span>
                    </div>

                    {/* Inline Boolean Checklist */}
                    <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                      {(
                        [
                          { key: 'formFilled', label: 'Mengisi Form', checked: Boolean(o.formFilled) },
                          { key: 'ktpCompleted', label: 'KTP', checked: Boolean(o.ktpCompleted) },
                          { key: 'npwpCompleted', label: 'NPWP', checked: Boolean(o.npwpCompleted) },
                          { key: 'siupCompleted', label: 'SIUP (Ops)', checked: Boolean(o.siupCompleted) },
                        ] as const
                      ).map((item) => (
                        <label
                          key={item.key}
                          className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold ${
                            item.checked
                              ? 'border-emerald-300 bg-emerald-50/70 text-emerald-900'
                              : 'border-slate-200 bg-slate-50 text-slate-600'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={item.checked}
                            disabled={isBusy || o.canEdit === false}
                            onChange={(e) =>
                              void handleQuickPatch(o, { [item.key]: e.target.checked })
                            }
                            className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600 shrink-0"
                          />
                          <span className="truncate">{item.label}</span>
                        </label>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setDetailOutlet(o)}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-800"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>Detail</span>
                        </button>
                        {o.canEdit !== false && (
                          <button
                            type="button"
                            onClick={() => openEditModal(o)}
                            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-800"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            <span>Edit</span>
                          </button>
                        )}
                        {o.canEdit !== false && Boolean(o.photoUrl) && (
                          <button
                            type="button"
                            onClick={() => setConfirmDeletePhotoOutlet(o)}
                            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-amber-400 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-900 hover:bg-amber-100"
                          >
                            <ImageOff className="h-3.5 w-3.5" />
                            <span>Hapus Foto</span>
                          </button>
                        )}
                        {o.canDelete && o.id > 0 && (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteOutlet(o)}
                            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-red-300 bg-red-50 px-2.5 py-1 text-[11px] font-bold text-red-700 hover:bg-red-100"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Hapus Data</span>
                          </button>
                        )}
                      </div>

                      {o.canApprove && !isApproved && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void handleQuickPatch(
                              o,
                              { registrationStatus: 'telah_disetujui' },
                              `NOO "${o.outletName}" telah disetujui.`
                            )
                          }
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1 text-[11px] font-extrabold text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>{isBusy ? 'Memproses...' : 'Setujui NOO'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Detail Modal */}
      {detailOutlet && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-5 overflow-y-auto">
          <div className="my-auto w-full max-w-xl rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
              <div className="min-w-0">
                <h3 className="text-base font-extrabold text-slate-950 truncate">
                  {detailOutlet.outletName}
                </h3>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-600">
                  <span>{detailOutlet.outletType || 'Toko Sembako'}</span>
                  <span aria-hidden="true">·</span>
                  <span
                    className={`font-extrabold ${
                      detailOutlet.registrationStatus === 'telah_disetujui'
                        ? 'text-emerald-700'
                        : 'text-amber-700'
                    }`}
                  >
                    {
                      NOO_REGISTRATION_STATUS_LABELS[
                        detailOutlet.registrationStatus === 'telah_disetujui'
                          ? 'telah_disetujui'
                          : 'sedang_proses_registrasi'
                      ]
                    }
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDetailOutlet(null)}
                aria-label="Tutup detail"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="max-h-[75vh] overflow-y-auto p-5 space-y-4 text-xs">
              {detailOutlet.photoUrl && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenPhoto({
                      url: detailOutlet.photoUrl,
                      title: detailOutlet.outletName,
                      subtitle: `NOO · ${detailOutlet.createdByName || '-'}`,
                      notes: detailOutlet.fieldNotes || detailOutlet.notes,
                      lat: detailOutlet.lat ?? undefined,
                      lng: detailOutlet.lng ?? undefined,
                    })
                  }
                  className="group relative block w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100"
                >
                  <img
                    src={detailOutlet.photoUrl}
                    alt={`Foto tampak depan ${detailOutlet.outletName}`}
                    referrerPolicy="no-referrer"
                    className="h-44 w-full object-cover group-hover:opacity-95 transition"
                  />
                  <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-md bg-slate-950/75 px-2 py-1 text-[11px] font-bold text-white">
                    <ImageIcon className="h-3.5 w-3.5" />
                    <span>Perbesar Foto</span>
                  </span>
                </button>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <div className="text-[11px] font-bold text-slate-500">Pemilik / PIC</div>
                  <div className="font-bold text-slate-900 flex items-center gap-1.5">
                    <UserIcon className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                    <span>{detailOutlet.outletOwner || '-'}</span>
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="text-[11px] font-bold text-slate-500">No. HP / WhatsApp</div>
                  <div className="font-mono font-bold text-slate-900 flex items-center gap-2">
                    <Phone className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                    <span>{detailOutlet.outletPhone || '-'}</span>
                    {toWaHref(detailOutlet.outletPhone) && (
                      <a
                        href={toWaHref(detailOutlet.outletPhone)!}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-sans text-[11px] font-extrabold text-emerald-700 hover:underline"
                      >
                        Chat WA
                      </a>
                    )}
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="text-[11px] font-bold text-slate-500">Area / Sub Area</div>
                  <div className="font-bold text-slate-900 flex items-center gap-1.5">
                    <Building2 className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                    <span>
                      {detailOutlet.areaName || '-'}
                      {detailOutlet.subAreaName ? ` / ${detailOutlet.subAreaName}` : ''}
                    </span>
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="text-[11px] font-bold text-slate-500">Potensi Order Awal</div>
                  <div className="font-bold text-slate-900">{detailOutlet.outletPotential || '-'}</div>
                </div>
              </div>

              <div className="space-y-1 border-t border-slate-100 pt-3">
                <div className="text-[11px] font-bold text-slate-500">Alamat & Koordinat GPS</div>
                <div className="text-slate-800 leading-relaxed">
                  {detailOutlet.outletAddress || '-'}
                </div>
                {toMapsHref(detailOutlet.lat, detailOutlet.lng) && (
                  <a
                    href={toMapsHref(detailOutlet.lat, detailOutlet.lng)!}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 inline-flex items-center gap-1 font-mono text-[11px] font-bold text-blue-700 hover:underline"
                  >
                    <MapPin className="h-3.5 w-3.5" />
                    <span>
                      {Number(detailOutlet.lat).toFixed(6)}, {Number(detailOutlet.lng).toFixed(6)} (Buka Peta)
                    </span>
                  </a>
                )}
              </div>

              {/* Checklist Status Berkas */}
              <div className="space-y-2 border-t border-slate-100 pt-3">
                <div className="text-[11px] font-bold text-slate-700">
                  Checklist Status Berkas (Boolean — Tanpa Wajib Upload File)
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { key: 'formFilled', label: 'Mengisi Form', checked: Boolean(detailOutlet.formFilled) },
                      { key: 'ktpCompleted', label: 'KTP', checked: Boolean(detailOutlet.ktpCompleted) },
                      { key: 'npwpCompleted', label: 'NPWP', checked: Boolean(detailOutlet.npwpCompleted) },
                      { key: 'siupCompleted', label: 'SIUP (Opsional)', checked: Boolean(detailOutlet.siupCompleted) },
                    ] as const
                  ).map((item) => (
                    <label
                      key={item.key}
                      className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-bold cursor-pointer ${
                        item.checked
                          ? 'border-emerald-400 bg-emerald-50 text-emerald-950'
                          : 'border-slate-200 bg-slate-50 text-slate-700'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={item.checked}
                        disabled={updatingId === detailOutlet.id || detailOutlet.canEdit === false}
                        onChange={(e) =>
                          void handleQuickPatch(detailOutlet, { [item.key]: e.target.checked })
                        }
                        className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                      />
                      <span>{item.label}</span>
                    </label>
                  ))}
                </div>
              </div>

              {(detailOutlet.fieldNotes || detailOutlet.notes) && (
                <div className="space-y-1 border-t border-slate-100 pt-3">
                  <div className="text-[11px] font-bold text-slate-500">Catatan Lapangan</div>
                  <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-slate-800">
                    {detailOutlet.fieldNotes || detailOutlet.notes}
                  </div>
                </div>
              )}

              <div className="space-y-1 border-t border-slate-100 pt-3 text-[11px] text-slate-600">
                <div className="flex items-center gap-1.5">
                  <Calendar className="h-3.5 w-3.5 text-slate-400" />
                  <span>
                    Diajukan oleh <strong className="text-slate-900">{detailOutlet.createdByName || '-'}</strong>
                    {detailOutlet.createdByLeaderName ? ` (Atasan: ${detailOutlet.createdByLeaderName})` : ''} ·{' '}
                    <span className="font-mono">{detailOutlet.dateKey ? formatDateID(detailOutlet.dateKey) : '-'}</span>
                  </span>
                </div>
                {detailOutlet.updatedAt && (
                  <div>
                    Terakhir diperbarui:{' '}
                    <span className="font-mono">{formatDateTimeWIB(detailOutlet.updatedAt)}</span>
                    {detailOutlet.updatedByName ? ` oleh ${detailOutlet.updatedByName}` : ''}
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
              <div className="flex flex-wrap items-center gap-2">
                {detailOutlet.canEdit !== false && (
                  <button
                    type="button"
                    onClick={() => openEditModal(detailOutlet)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-100"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    <span>Edit Data</span>
                  </button>
                )}
                {detailOutlet.canEdit !== false && Boolean(detailOutlet.photoUrl) && (
                  <button
                    type="button"
                    onClick={() => setConfirmDeletePhotoOutlet(detailOutlet)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-amber-400 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-900 hover:bg-amber-100"
                  >
                    <ImageOff className="h-3.5 w-3.5" />
                    <span>Hapus Foto</span>
                  </button>
                )}
                {detailOutlet.canDelete && detailOutlet.id > 0 && (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteOutlet(detailOutlet)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 py-1.5 text-xs font-bold text-red-700 hover:bg-red-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Hapus Data</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                {detailOutlet.canApprove && detailOutlet.registrationStatus !== 'telah_disetujui' && (
                  <button
                    type="button"
                    disabled={updatingId === detailOutlet.id}
                    onClick={() =>
                      void handleQuickPatch(
                        detailOutlet,
                        { registrationStatus: 'telah_disetujui' },
                        `NOO "${detailOutlet.outletName}" telah disetujui.`
                      )
                    }
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-extrabold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    <span>Setujui (Telah Disetujui)</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDetailOutlet(null)}
                  className="inline-flex min-h-[38px] items-center rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-bold text-white hover:bg-slate-800"
                >
                  Tutup
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit NOO Modal */}
      {formModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-5 overflow-y-auto">
          <div className="my-auto w-full max-w-xl rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
              <h3 className="text-base font-extrabold text-slate-950">
                {editingOutlet ? 'Edit Data Outlet NOO' : 'Ajukan Outlet Baru (NOO)'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setFormModalOpen(false);
                  setEditingOutlet(null);
                }}
                aria-label="Tutup form"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveForm} className="max-h-[78vh] overflow-y-auto p-5 space-y-3.5 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block font-bold text-slate-900">Nama Outlet / Toko *</label>
                  <input
                    type="text"
                    required
                    value={formState.outletName}
                    onChange={(e) => setFormState((p) => ({ ...p, outletName: e.target.value }))}
                    placeholder="Contoh: Toko Sembako Berkah"
                    className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm text-slate-950 focus:border-orange-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-900">Jenis Outlet</label>
                  <select
                    value={formState.outletType}
                    onChange={(e) => setFormState((p) => ({ ...p, outletType: e.target.value }))}
                    className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-950 focus:border-orange-600 focus:outline-none"
                  >
                    {OUTLET_TYPE_OPTIONS.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block font-bold text-slate-900">Nama Pemilik / PIC</label>
                  <input
                    type="text"
                    value={formState.outletOwner}
                    onChange={(e) => setFormState((p) => ({ ...p, outletOwner: e.target.value }))}
                    placeholder="Bapak / Ibu..."
                    className="mt-1 w-full min-h-[40px] rounded-lg border border-slate-300 px-3 text-sm text-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-900">No. HP / WhatsApp</label>
                  <input
                    type="tel"
                    value={formState.outletPhone}
                    onChange={(e) => setFormState((p) => ({ ...p, outletPhone: e.target.value }))}
                    placeholder="0812..."
                    className="mt-1 w-full min-h-[40px] rounded-lg border border-slate-300 px-3 font-mono text-sm text-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-900">Potensi Order Awal</label>
                  <input
                    type="text"
                    value={formState.outletPotential}
                    onChange={(e) => setFormState((p) => ({ ...p, outletPotential: e.target.value }))}
                    placeholder="Mis. ±Rp5 jt/bln"
                    className="mt-1 w-full min-h-[40px] rounded-lg border border-slate-300 px-3 text-sm text-slate-950"
                  />
                </div>
              </div>

              {areas.length > 0 && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block font-bold text-slate-900">Area / Wilayah</label>
                    <select
                      value={formState.areaId}
                      onChange={(e) => setFormState((p) => ({ ...p, areaId: e.target.value }))}
                      className="mt-1 w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-950"
                    >
                      <option value="">-- Sesuai Area Pengguna --</option>
                      {areas.map((a) => (
                        <option key={a.id} value={String(a.id)}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-bold text-slate-900">Sub Area / Kecamatan</label>
                    <input
                      type="text"
                      value={formState.subAreaName}
                      onChange={(e) => setFormState((p) => ({ ...p, subAreaName: e.target.value }))}
                      placeholder="Contoh: Pasar Minggu"
                      className="mt-1 w-full min-h-[40px] rounded-lg border border-slate-300 px-3 text-sm text-slate-950"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-900">Alamat Lengkap Outlet</label>
                <textarea
                  rows={2}
                  value={formState.outletAddress}
                  onChange={(e) => setFormState((p) => ({ ...p, outletAddress: e.target.value }))}
                  placeholder="Jl. Raya..."
                  className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm text-slate-950 focus:border-orange-600 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 items-end">
                <div>
                  <label className="block font-bold text-slate-700">Latitude (Opsional)</label>
                  <input
                    type="text"
                    value={formState.lat}
                    onChange={(e) => setFormState((p) => ({ ...p, lat: e.target.value }))}
                    placeholder="-6.200000"
                    className="mt-1 w-full min-h-[38px] rounded-lg border border-slate-300 px-2.5 font-mono text-xs text-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700">Longitude (Opsional)</label>
                  <input
                    type="text"
                    value={formState.lng}
                    onChange={(e) => setFormState((p) => ({ ...p, lng: e.target.value }))}
                    placeholder="106.816666"
                    className="mt-1 w-full min-h-[38px] rounded-lg border border-slate-300 px-2.5 font-mono text-xs text-slate-950"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleCaptureGps}
                  disabled={capturingGps}
                  className="col-span-2 sm:col-span-1 inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 text-xs font-bold text-slate-800 hover:bg-slate-100"
                >
                  <Navigation className="h-3.5 w-3.5 text-orange-600" />
                  <span>{capturingGps ? 'Mengambil...' : 'Ambil GPS'}</span>
                </button>
              </div>

              {/* Checklist Status Berkas (Boolean Only) */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
                <div>
                  <div className="font-extrabold text-slate-900">Checklist Status Berkas NOO</div>
                  <p className="text-[11px] text-slate-600">
                    Centang status kelengkapan berkas (tanpa perlu upload file KTP/NPWP/SIUP).
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { key: 'formFilled', label: 'Mengisi Form' },
                      { key: 'ktpCompleted', label: 'KTP' },
                      { key: 'npwpCompleted', label: 'NPWP' },
                      { key: 'siupCompleted', label: 'SIUP (Opsional)' },
                    ] as const
                  ).map((item) => {
                    const checked = formState[item.key];
                    return (
                      <label
                        key={item.key}
                        className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-bold cursor-pointer ${
                          checked
                            ? 'border-emerald-500 bg-emerald-50 text-emerald-950'
                            : 'border-slate-300 bg-white text-slate-800'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setFormState((p) => ({ ...p, [item.key]: e.target.checked }))
                          }
                          className="h-4 w-4 rounded border-slate-300 text-emerald-600 shrink-0"
                        />
                        <span className="truncate">{item.label}</span>
                      </label>
                    );
                  })}
                </div>

                {/* Status Pendaftaran — editable only by authorized upline/manager */}
                {(editingOutlet ? editingOutlet.canApprove : canCreateApprovedDirectly) && (
                  <div className="pt-2 border-t border-slate-200">
                    <div className="font-extrabold text-slate-900 mb-1.5">Status Pendaftaran NOO</div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {NOO_REGISTRATION_STATUS_OPTIONS.map((opt) => {
                        const active = formState.registrationStatus === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() =>
                              setFormState((p) => ({ ...p, registrationStatus: opt.value }))
                            }
                            className={`min-h-[40px] rounded-lg border px-3 py-2 text-xs font-extrabold flex items-center justify-between gap-2 ${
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
                  </div>
                )}
              </div>

              <div>
                <label className="block font-bold text-slate-900">Catatan Lapangan</label>
                <textarea
                  rows={2}
                  value={formState.fieldNotes}
                  onChange={(e) => setFormState((p) => ({ ...p, fieldNotes: e.target.value }))}
                  placeholder="Catatan tambahan kondisi toko, jam buka, atau produk minat..."
                  className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm text-slate-950 focus:border-orange-600 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setFormModalOpen(false);
                    setEditingOutlet(null);
                  }}
                  className="min-h-[42px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[42px] rounded-lg bg-orange-600 px-5 py-2 text-xs font-extrabold text-white hover:bg-orange-700 disabled:opacity-50"
                >
                  {saving ? 'Menyimpan...' : editingOutlet ? 'Simpan Perubahan' : 'Simpan Pengajuan NOO'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Photo Confirmation Modal */}
      {confirmDeletePhotoOutlet && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md rounded-2xl border-2 border-amber-500 bg-white p-5 shadow-xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
                <ImageOff className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-extrabold text-slate-950">Hapus Foto Outlet NOO?</h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Hanya lampiran foto pada outlet <strong>{confirmDeletePhotoOutlet.outletName}</strong> yang akan dihapus dari Storage &amp; database.
                  Seluruh data outlet, checklist berkas, status registrasi, dan catatan tetap tersimpan utuh.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deletingPhoto}
                onClick={() => setConfirmDeletePhotoOutlet(null)}
                className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deletingPhoto}
                onClick={() => void handleConfirmDeletePhoto()}
                className="min-h-[40px] rounded-lg bg-amber-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {deletingPhoto ? 'Menghapus Foto...' : 'Ya, Hapus Foto'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Data Confirmation Modal */}
      {confirmDeleteOutlet && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md rounded-2xl border-2 border-red-500 bg-white p-5 shadow-xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-100 text-red-700">
                <Trash2 className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-extrabold text-slate-950">Hapus Data Outlet NOO?</h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Anda akan menghapus seluruh data NOO <strong>{confirmDeleteOutlet.outletName}</strong> beserta lampiran fotonya dari database.
                  Tindakan ini tidak dapat dibatalkan.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDeleteOutlet(null)}
                className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="min-h-[40px] rounded-lg bg-red-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {deleting ? 'Menghapus...' : 'Ya, Hapus Data'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
