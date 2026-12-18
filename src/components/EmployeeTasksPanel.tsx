import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Edit3,
  Filter,
  Plus,
  RefreshCw,
  Search,
  Store,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import {
  EmployeeTask,
  EmployeeTaskPriority,
  EmployeeTaskRecurrence,
  EmployeeTaskStatus,
  EmployeeTasksResponse,
  User,
  getRoleRank,
} from '../types';
import { apiFetch } from '../utils/api';
import { formatDateID } from '../utils/format';

interface EmployeeTasksPanelProps {
  currentUser: User;
  onFeedback?: (fb: { type: 'ok' | 'err'; text: string }) => void;
  onCountsChange?: (counts: { all: number; aktif: number; selesai: number; jatuhTempoHariIni: number }) => void;
}

export const EmployeeTasksPanel: React.FC<EmployeeTasksPanelProps> = ({ currentUser, onFeedback, onCountsChange }) => {
  const [data, setData] = useState<EmployeeTasksResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('aktif');
  const [priorityFilter, setPriorityFilter] = useState<string>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<EmployeeTask | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [assignedUserId, setAssignedUserId] = useState(String(currentUser.id));
  const [dueDateKey, setDueDateKey] = useState(new Date().toISOString().slice(0, 10));
  const [dueTime, setDueTime] = useState('09:00');
  const [priority, setPriority] = useState<EmployeeTaskPriority>('normal');
  const [recurrence, setRecurrence] = useState<EmployeeTaskRecurrence>('sekali');
  const [linkedStoreName, setLinkedStoreName] = useState('');

  const [subordinates, setSubordinates] = useState<Array<{ id: number; fullName: string; role: string; areaName?: string }>>([]);

  const currentUserRank = getRoleRank(currentUser.role);
  const isManagerOrAdmin = currentUserRank >= 2;

  const loadTasks = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setLoadError(null);
    try {
      const res = await apiFetch<EmployeeTasksResponse>('/api/employee-tasks');
      setData(res);
      if (res?.counts) {
        onCountsChange?.(res.counts);
      }
    } catch (err: any) {
      const msg = err?.message || 'Gagal memuat catatan & pengingat.';
      console.error('[EmployeeTasksPanel] Gagal memuat catatan & pengingat:', {
        status: err?.status,
        code: err?.code,
        message: msg,
        details: err?.details,
        hint: err?.hint,
      });
      setLoadError(
        err?.status ? `Gagal memuat catatan (${err.status}): ${msg}` : msg
      );
      onFeedback?.({
        type: 'err',
        text: err?.status ? `Gagal memuat catatan (${err.status}): ${msg}` : msg,
      });
    } finally {
      if (!silent) setLoading(false);
    }
  }, [onFeedback, onCountsChange]);

  // Load subordinates list for managers/leaders
  useEffect(() => {
    if (isManagerOrAdmin) {
      apiFetch<{ users?: any[] }>('/api/admin/users')
        .then((res) => {
          const raw = res.users || [];
          // Filter downline or allow all if Super Admin
          const list = raw
            .filter((u: any) => Number(u.id) !== Number(currentUser.id))
            .map((u: any) => ({
              id: Number(u.id),
              fullName: String(u.full_name || ''),
              role: String(u.role || ''),
              areaName: u.areas?.name || '',
            }));
          setSubordinates(list);
        })
        .catch(() => {
          // ignore error if admin endpoint restricted
        });
    }
    void loadTasks();
  }, [currentUser.id, isManagerOrAdmin, loadTasks]);

  const openCreateModal = () => {
    setEditingTask(null);
    setTitle('');
    setDescription('');
    setAssignedUserId(String(currentUser.id));
    setDueDateKey(new Date().toISOString().slice(0, 10));
    setDueTime('09:00');
    setPriority('normal');
    setRecurrence('sekali');
    setLinkedStoreName('');
    setModalOpen(true);
  };

  const openEditModal = (task: EmployeeTask) => {
    setEditingTask(task);
    setTitle(task.title);
    setDescription(task.description);
    setAssignedUserId(String(task.assignedUserId));
    setDueDateKey(task.dueDateKey);
    setDueTime(task.dueTime);
    setPriority(task.priority);
    setRecurrence(task.recurrence);
    setLinkedStoreName(task.linkedStoreName || '');
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (title.trim().length < 2) {
      onFeedback?.({ type: 'err', text: 'Judul catatan/pengingat minimal 2 karakter.' });
      return;
    }
    setSubmitting(true);
    try {
      if (editingTask) {
        await apiFetch(`/api/employee-tasks/${editingTask.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            title: title.trim(),
            description: description.trim(),
            assignedUserId: Number(assignedUserId),
            dueDateKey,
            dueTime,
            priority,
            recurrence,
            linkedStoreName: linkedStoreName.trim(),
          }),
        });
        onFeedback?.({ type: 'ok', text: 'Catatan & pengingat berhasil diperbarui.' });
      } else {
        await apiFetch('/api/employee-tasks', {
          method: 'POST',
          body: JSON.stringify({
            title: title.trim(),
            description: description.trim(),
            assignedUserId: Number(assignedUserId),
            dueDateKey,
            dueTime,
            priority,
            recurrence,
            linkedStoreName: linkedStoreName.trim(),
          }),
        });
        onFeedback?.({ type: 'ok', text: 'Catatan & pengingat baru berhasil dibuat.' });
      }
      setModalOpen(false);
      await loadTasks(true);
    } catch (err: any) {
      onFeedback?.({ type: 'err', text: err?.message || 'Gagal menyimpan catatan.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleStatus = async (task: EmployeeTask) => {
    const nextStatus: EmployeeTaskStatus = task.status === 'aktif' ? 'selesai' : 'aktif';
    try {
      await apiFetch(`/api/employee-tasks/${task.id}`, {
        method: 'PUT',
        body: JSON.stringify({ status: nextStatus }),
      });
      onFeedback?.({
        type: 'ok',
        text: nextStatus === 'selesai' ? 'Catatan ditandai Selesai.' : 'Catatan diaktifkan kembali.',
      });
      await loadTasks(true);
    } catch (err: any) {
      onFeedback?.({ type: 'err', text: err?.message || 'Gagal memperbarui status catatan.' });
    }
  };

  const handleDelete = async (task: EmployeeTask) => {
    if (!window.confirm(`Hapus catatan "${task.title}"?`)) return;
    try {
      await apiFetch(`/api/employee-tasks/${task.id}`, { method: 'DELETE' });
      onFeedback?.({ type: 'ok', text: 'Catatan berhasil dihapus.' });
      await loadTasks(true);
    } catch (err: any) {
      onFeedback?.({ type: 'err', text: err?.message || 'Gagal menghapus catatan.' });
    }
  };

  const filteredTasks = useMemo(() => {
    const tasks = data?.tasks || [];
    const q = search.trim().toLowerCase();
    const todayKey = new Date().toISOString().slice(0, 10);
    return tasks.filter((t) => {
      if (statusFilter === 'today') {
        if (t.status !== 'aktif' || t.dueDateKey !== todayKey) return false;
      } else if (statusFilter !== 'all' && t.status !== statusFilter) {
        return false;
      }
      if (priorityFilter !== 'all' && t.priority !== priorityFilter) return false;
      if (q) {
        const hay = `${t.title} ${t.description} ${t.assignedUserName} ${t.creatorUserName} ${t.linkedStoreName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data?.tasks, search, statusFilter, priorityFilter]);

  const counts = data?.counts || { all: 0, aktif: 0, selesai: 0, jatuhTempoHariIni: 0 };

  return (
    <div className="space-y-4">
      {/* Header & Action Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs">
        <div>
          <h2 className="text-base sm:text-lg font-extrabold text-slate-950 flex items-center gap-2">
            <Bell className="h-5 w-5 text-orange-600" />
            <span>Catatan &amp; Pengingat untuk Karyawan</span>
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            {data?.scopeDescription || 'Kelola jadwal, pengingat tugas, dan instruksi lapangan.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadTasks()}
            disabled={loading}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 transition"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Segarkan</span>
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2 text-xs font-extrabold text-white shadow-md hover:bg-orange-700 transition"
          >
            <Plus className="h-4 w-4" />
            <span>Buat Catatan / Pengingat</span>
          </button>
        </div>
      </div>

      {/* Metric Cards Grid (Clickable Filters) */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <button
          type="button"
          onClick={() => setStatusFilter('all')}
          className={`text-left rounded-xl border p-3.5 shadow-xs transition ${
            statusFilter === 'all'
              ? 'border-slate-900 bg-slate-100 ring-2 ring-slate-900'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="text-[11px] font-bold text-slate-500">Total Catatan</div>
          <div className="mt-1 font-mono text-xl font-extrabold text-slate-950">{counts.all}</div>
        </button>
        <button
          type="button"
          onClick={() => setStatusFilter('aktif')}
          className={`text-left rounded-xl border p-3.5 shadow-xs transition ${
            statusFilter === 'aktif'
              ? 'border-amber-600 bg-amber-100 ring-2 ring-amber-500'
              : 'border-amber-300 bg-amber-50/50 hover:bg-amber-100/70'
          }`}
        >
          <div className="text-[11px] font-bold text-amber-800">Aktif / Berjalan</div>
          <div className="mt-1 font-mono text-xl font-extrabold text-amber-950">{counts.aktif}</div>
        </button>
        <button
          type="button"
          onClick={() => setStatusFilter('selesai')}
          className={`text-left rounded-xl border p-3.5 shadow-xs transition ${
            statusFilter === 'selesai'
              ? 'border-emerald-600 bg-emerald-100 ring-2 ring-emerald-500'
              : 'border-emerald-300 bg-emerald-50/50 hover:bg-emerald-100/70'
          }`}
        >
          <div className="text-[11px] font-bold text-emerald-800">Selesai</div>
          <div className="mt-1 font-mono text-xl font-extrabold text-emerald-950">{counts.selesai}</div>
        </button>
        <button
          type="button"
          onClick={() => setStatusFilter('today')}
          className={`text-left rounded-xl border p-3.5 shadow-xs transition ${
            statusFilter === 'today'
              ? 'border-red-600 bg-red-100 ring-2 ring-red-500'
              : 'border-red-300 bg-red-50/50 hover:bg-red-100/70'
          }`}
        >
          <div className="text-[11px] font-bold text-red-800">Jatuh Tempo Hari Ini</div>
          <div className="mt-1 font-mono text-xl font-extrabold text-red-950">{counts.jatuhTempoHariIni}</div>
        </button>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs">
        <div className="relative flex-1 min-w-0">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari judul catatan, isi, nama karyawan, atau toko..."
            className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-xs text-slate-950 focus:border-orange-600 focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter status catatan"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-800 focus:outline-none"
          >
            <option value="all">Semua Status ({counts.all})</option>
            <option value="aktif">Aktif ({counts.aktif})</option>
            <option value="today">Jatuh Tempo Hari Ini ({counts.jatuhTempoHariIni})</option>
            <option value="selesai">Selesai ({counts.selesai})</option>
          </select>

          <select
            aria-label="Filter prioritas catatan"
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-800 focus:outline-none"
          >
            <option value="all">Semua Prioritas</option>
            <option value="normal">Normal</option>
            <option value="penting">Penting</option>
            <option value="mendesak">Mendesak</option>
          </select>
        </div>
      </div>

      {/* Tasks List */}
      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
          Memuat catatan &amp; pengingat...
        </div>
      ) : loadError ? (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-center space-y-2">
          <p className="text-xs font-bold text-red-800">{loadError}</p>
          <button
            type="button"
            onClick={() => void loadTasks()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-bold text-red-700 hover:bg-red-100"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Coba Muat Ulang</span>
          </button>
        </div>
      ) : filteredTasks.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
          Tidak ada catatan atau pengingat yang cocok dengan filter aktif.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {filteredTasks.map((t) => {
            const isCompleted = t.status === 'selesai';
            const isUrgent = t.priority === 'mendesak';
            const isImportant = t.priority === 'penting';
            return (
              <div
                key={t.id}
                className={`rounded-2xl border p-4 shadow-xs transition flex flex-col justify-between space-y-3 ${
                  isCompleted
                    ? 'border-slate-200 bg-slate-50/70 opacity-80'
                    : isUrgent
                    ? 'border-red-300 bg-red-50/40 ring-1 ring-red-200'
                    : isImportant
                    ? 'border-amber-300 bg-amber-50/40'
                    : 'border-slate-200 bg-white'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap ${
                          isUrgent
                            ? 'bg-red-600 text-white'
                            : isImportant
                            ? 'bg-amber-500 text-slate-950'
                            : 'bg-slate-200 text-slate-800'
                        }`}
                      >
                        {t.priority}
                      </span>
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700 whitespace-nowrap">
                        {t.recurrence}
                      </span>
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap ${
                          isCompleted ? 'bg-emerald-100 text-emerald-900' : 'bg-blue-100 text-blue-900'
                        }`}
                      >
                        {t.status}
                      </span>
                    </div>

                    <div className="font-mono text-xs font-extrabold text-slate-900 flex items-center gap-1">
                      <Calendar className="h-3.5 w-3.5 text-slate-400" />
                      <span>{formatDateID(t.dueDateKey)}</span>
                      <span className="text-slate-400">·</span>
                      <Clock className="h-3.5 w-3.5 text-slate-400" />
                      <span>{t.dueTime} WIB</span>
                    </div>
                  </div>

                  <div>
                    <h3
                      className={`text-sm font-extrabold text-slate-950 leading-snug ${
                        isCompleted ? 'line-through text-slate-500' : ''
                      }`}
                    >
                      {t.title}
                    </h3>
                    {t.description && (
                      <p className="mt-1 text-xs text-slate-600 whitespace-pre-wrap leading-relaxed">
                        {t.description}
                      </p>
                    )}
                  </div>

                  {t.linkedStoreName && (
                    <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-bold text-slate-800">
                      <Store className="h-3.5 w-3.5 text-orange-600 shrink-0" />
                      <span>Terkait Toko: {t.linkedStoreName}</span>
                    </div>
                  )}
                </div>

                <div className="border-t border-slate-100 pt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                  <div className="flex items-center gap-1">
                    <UserIcon className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                    <span>
                      Ditugaskan ke: <strong className="text-slate-900">{t.assignedUserName}</strong>
                      {t.creatorUserName !== t.assignedUserName && ` (dari ${t.creatorUserName})`}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleToggleStatus(t)}
                      className={`inline-flex min-h-[32px] items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-extrabold transition ${
                        isCompleted
                          ? 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                          : 'bg-emerald-600 text-white hover:bg-emerald-700'
                      }`}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>{isCompleted ? 'Aktifkan' : 'Selesai'}</span>
                    </button>

                    {t.canEdit && (
                      <button
                        type="button"
                        onClick={() => openEditModal(t)}
                        aria-label="Edit catatan"
                        className="rounded-lg border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-100"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                    )}

                    {t.canDelete && (
                      <button
                        type="button"
                        onClick={() => void handleDelete(t)}
                        aria-label="Hapus catatan"
                        className="rounded-lg border border-red-200 bg-white p-1.5 text-red-600 hover:bg-red-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add / Edit Task Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-5 overflow-y-auto">
          <div className="my-auto w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <h3 className="text-base font-extrabold text-slate-950">
                {editingTask ? 'Ubah Catatan / Pengingat' : 'Buat Catatan & Pengingat Baru'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Tutup modal"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-5 space-y-4 text-xs">
              {isManagerOrAdmin && (
                <div>
                  <label className="block font-bold text-slate-800 mb-1">Tugaskan Kepada Karyawan</label>
                  <select
                    value={assignedUserId}
                    onChange={(e) => setAssignedUserId(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-950 focus:outline-none"
                  >
                    <option value={String(currentUser.id)}>Diri Sendiri ({currentUser.fullName})</option>
                    {subordinates.map((s) => (
                      <option key={s.id} value={String(s.id)}>
                        {s.fullName} ({s.role} {s.areaName ? `· ${s.areaName}` : ''})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-800 mb-1">Judul Catatan / Tugas *</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Contoh: Kunjungi Toko Sumber Rejeki & cek stok produk..."
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-950 focus:border-orange-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-800 mb-1">Isi Instruksi / Keterangan</label>
                <textarea
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Rincian catatan, instruksi khusus, atau target kunjungan..."
                  className="w-full rounded-xl border border-slate-300 bg-white p-3 text-xs text-slate-950 focus:border-orange-600 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-800 mb-1">Tanggal Jatuh Tempo</label>
                  <input
                    type="date"
                    required
                    value={dueDateKey}
                    onChange={(e) => setDueDateKey(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-950 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-800 mb-1">Jam</label>
                  <input
                    type="time"
                    required
                    value={dueTime}
                    onChange={(e) => setDueTime(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-950 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-800 mb-1">Prioritas</label>
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as EmployeeTaskPriority)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-950 focus:outline-none"
                  >
                    <option value="normal">Normal</option>
                    <option value="penting">Penting</option>
                    <option value="mendesak">Mendesak</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-800 mb-1">Pengulangan</label>
                  <select
                    value={recurrence}
                    onChange={(e) => setRecurrence(e.target.value as EmployeeTaskRecurrence)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-950 focus:outline-none"
                  >
                    <option value="sekali">Sekali Saja</option>
                    <option value="harian">Harian</option>
                    <option value="mingguan">Mingguan</option>
                    <option value="bulanan">Bulanan</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-800 mb-1">Tautan Nama Toko / Outlet (Opsional)</label>
                <input
                  type="text"
                  value={linkedStoreName}
                  onChange={(e) => setLinkedStoreName(e.target.value)}
                  placeholder="Contoh: Toko Berkah Jaya"
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-950 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-4 text-xs font-bold text-slate-700 hover:bg-slate-100"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[40px] rounded-xl bg-orange-600 px-5 text-xs font-extrabold text-white shadow-md hover:bg-orange-700 disabled:opacity-50"
                >
                  {submitting ? 'Menyimpan...' : editingTask ? 'Simpan Perubahan' : 'Buat Catatan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
