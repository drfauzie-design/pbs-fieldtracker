import React, { useMemo, useState } from 'react';
import { Pencil, Plus, Target, Trash2, X } from 'lucide-react';
import { LeaderEmployeeTarget, LeaderTeamMember, Product } from '../types';
import { apiFetch } from '../utils/api';
import {
  formatRupiah,
  formatTargetScopeLabel,
  formatWeightKg,
  formatWeightTons,
} from '../utils/format';
import { MultiProductTargetPicker } from './MultiProductTargetPicker';

interface LeaderTargetsPanelProps {
  teamMembers: LeaderTeamMember[];
  products: Product[];
  leaderTargets: LeaderEmployeeTarget[];
  leaderAreaMissing: boolean;
  areaName?: string | null;
  isOnline: boolean;
  onTargetsChanged: () => Promise<void>;
  onFeedback: (fb: { type: 'ok' | 'err'; text: string } | null) => void;
}

export const LeaderTargetsPanel: React.FC<LeaderTargetsPanelProps> = ({
  teamMembers,
  products,
  leaderTargets,
  leaderAreaMissing,
  areaName,
  isOnline,
  onTargetsChanged,
  onFeedback,
}) => {
  const [editingId, setEditingId] = useState<number | null>(null);
  const [tUserId, setTUserId] = useState('');
  const [tPeriod, setTPeriod] = useState<'harian' | 'mingguan' | 'bulanan'>('bulanan');
  const [tTransactionType, setTTransactionType] = useState<'all' | 'sell_in' | 'sell_out'>('all');
  const [tAmount, setTAmount] = useState('');
  const [tQty, setTQty] = useState('');
  const [tTons, setTTons] = useState('');
  const [tScopeType, setTScopeType] = useState<'all' | 'product' | 'category'>('all');
  const [tProductIds, setTProductIds] = useState<number[]>([]);
  const [tCategory, setTCategory] = useState('');
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  const activeProducts = useMemo(
    () => products.filter((p) => p.isActive),
    [products]
  );

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const p of activeProducts) {
      if (p.category && p.category.trim()) {
        set.add(p.category.trim());
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [activeProducts]);

  const resetForm = () => {
    setEditingId(null);
    setTUserId('');
    setTPeriod('bulanan');
    setTTransactionType('all');
    setTAmount('');
    setTQty('');
    setTTons('');
    setTScopeType('all');
    setTProductIds([]);
    setTCategory('');
  };

  const startEdit = (et: LeaderEmployeeTarget) => {
    setEditingId(et.id);
    setTUserId(String(et.userId));
    setTPeriod(et.period);
    setTTransactionType(et.transactionType || 'all');
    setTAmount(et.targetAmount > 0 ? String(et.targetAmount) : '');
    setTQty(et.targetQty > 0 ? String(et.targetQty) : '');
    setTTons((et.targetTons ?? 0) > 0 ? String(et.targetTons) : '');
    const existingIds =
      et.productIds && et.productIds.length > 0
        ? et.productIds
        : et.productId
        ? [et.productId]
        : [];
    if (existingIds.length > 0) {
      setTScopeType('product');
      setTProductIds(existingIds);
      setTCategory('');
    } else if (et.category) {
      setTScopeType('category');
      setTProductIds([]);
      setTCategory(et.category);
    } else {
      setTScopeType('all');
      setTProductIds([]);
      setTCategory('');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) {
      onFeedback({
        type: 'err',
        text: 'Pengaturan target downline membutuhkan koneksi internet aktif.',
      });
      return;
    }
    if (!tUserId) {
      onFeedback({ type: 'err', text: 'Pilih karyawan downline terlebih dahulu.' });
      return;
    }
    if (tScopeType === 'product' && tProductIds.length === 0) {
      onFeedback({
        type: 'err',
        text: 'Pilih minimal 1 produk aktif untuk cakupan produk spesifik.',
      });
      return;
    }

    const parsedAmount = Number(tAmount || 0);
    const parsedQty = Number(tQty || 0);
    const parsedTons = Number(String(tTons || '0').replace(',', '.'));
    if (parsedAmount <= 0 && parsedQty <= 0 && parsedTons <= 0) {
      onFeedback({
        type: 'err',
        text: 'Isi minimal salah satu target: Nominal (Rp), Quantity (Unit), atau Tonase (Ton) lebih dari 0.',
      });
      return;
    }

    setSaving(true);
    onFeedback(null);
    try {
      const payload = {
        userId: Number(tUserId),
        period: tPeriod,
        transactionType: tTransactionType,
        targetAmount: parsedAmount,
        targetQty: parsedQty,
        targetTons: parsedTons,
        scopeType: tScopeType,
        productIds: tScopeType === 'product' ? tProductIds : [],
        category: tScopeType === 'category' && tCategory ? tCategory : null,
      };

      if (editingId !== null) {
        await apiFetch(`/api/leader/employee-targets/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        onFeedback({ type: 'ok', text: 'Target spesifik downline berhasil diperbarui.' });
      } else {
        await apiFetch('/api/leader/employee-targets', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onFeedback({ type: 'ok', text: 'Target spesifik downline berhasil ditetapkan.' });
      }
      resetForm();
      await onTargetsChanged();
    } catch (err: any) {
      onFeedback({
        type: 'err',
        text: err.message || 'Gagal menyimpan target spesifik downline.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: number) => {
    if (!isOnline) {
      onFeedback({
        type: 'err',
        text: 'Menghapus target downline membutuhkan koneksi internet aktif.',
      });
      return;
    }
    setDeletingId(id);
    onFeedback(null);
    try {
      await apiFetch(`/api/leader/employee-targets/${id}`, { method: 'DELETE' });
      if (editingId === id) {
        resetForm();
      }
      setConfirmDeleteId(null);
      onFeedback({ type: 'ok', text: 'Target spesifik downline berhasil dihapus.' });
      await onTargetsChanged();
    } catch (err: any) {
      onFeedback({ type: 'err', text: err.message || 'Gagal menghapus target downline.' });
    } finally {
      setDeletingId(null);
    }
  };

  if (leaderAreaMissing) {
    return null;
  }

  return (
    <section className="rounded-2xl border border-amber-400 bg-white p-4 sm:p-5 shadow-xs space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Target className="h-4 w-4 text-orange-600" />
            <h3 className="text-sm sm:text-base font-extrabold text-slate-950">
              Target Spesifik per Karyawan (Downline Tim Anda)
            </h3>
          </div>
          <p className="mt-1 text-xs text-slate-600">
            Tetapkan target nominal (Rp), quantity, tonase (ton), atau multi-produk/kategori khusus untuk anggota tim di bawah pengawasan Anda
            {areaName ? ` (Area ${areaName})` : ''}. Target Global &amp; Aturan Harga tetap dikelola Admin.
          </p>
        </div>
        <span className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-extrabold text-blue-900">
          {teamMembers.length} Downline Aktif
        </span>
      </div>

      {teamMembers.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
          Belum ada karyawan downline aktif di area Anda untuk ditetapkan targetnya.
        </div>
      ) : (
        <>
          <form
            onSubmit={handleSubmit}
            className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2 lg:grid-cols-3"
          >
            <div>
              <label className="block text-xs font-bold text-slate-800">
                Pilih Karyawan (Downline Anda)
              </label>
              <select
                required
                value={tUserId}
                onChange={(e) => setTUserId(e.target.value)}
                className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-950"
              >
                <option value="">-- Pilih Downline ({teamMembers.length}) --</option>
                {teamMembers.map((m) => (
                  <option key={m.id} value={String(m.id)}>
                    {m.fullName} ({m.employeeCategory})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-800">Periode</label>
              <select
                value={tPeriod}
                onChange={(e) => setTPeriod(e.target.value as 'harian' | 'mingguan' | 'bulanan')}
                className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-950"
              >
                <option value="harian">Harian</option>
                <option value="mingguan">Mingguan</option>
                <option value="bulanan">Bulanan</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-800">Jenis Transaksi</label>
              <select
                value={tTransactionType}
                onChange={(e) =>
                  setTTransactionType(e.target.value as 'all' | 'sell_in' | 'sell_out')
                }
                className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-950"
              >
                <option value="all">Semua (Sell In &amp; Out)</option>
                <option value="sell_in">Hanya Sell In</option>
                <option value="sell_out">Hanya Sell Out</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-800">Cakupan Target</label>
              <select
                value={tScopeType}
                onChange={(e) => {
                  const next = e.target.value as 'all' | 'product' | 'category';
                  setTScopeType(next);
                  if (next !== 'product') setTProductIds([]);
                  if (next !== 'category') setTCategory('');
                }}
                className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-950"
              >
                <option value="all">Semua Produk</option>
                <option value="product">Produk Spesifik (Multi-Produk)</option>
                <option value="category">Kategori Spesifik</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-800">Target Nominal (Rp)</label>
              <input
                type="number"
                min={0}
                value={tAmount}
                onChange={(e) => setTAmount(e.target.value)}
                placeholder="Contoh: 10000000"
                className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm font-bold text-slate-950 tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-800">Target Quantity (Unit)</label>
              <input
                type="number"
                min={0}
                value={tQty}
                onChange={(e) => setTQty(e.target.value)}
                placeholder="Contoh: 100"
                className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm font-bold text-slate-950 tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-800">
                Target Tonase (Ton) — Opsional
              </label>
              <input
                type="number"
                min={0}
                step="0.001"
                value={tTons}
                onChange={(e) => setTTons(e.target.value)}
                placeholder="Contoh: 2.5"
                className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm font-bold text-slate-950 tabular-nums"
              />
            </div>

            {tScopeType === 'product' && (
              <div className="sm:col-span-2 lg:col-span-3">
                <MultiProductTargetPicker
                  products={products}
                  selectedIds={tProductIds}
                  onChange={setTProductIds}
                />
              </div>
            )}

            {tScopeType === 'category' && (
              <div className="sm:col-span-2 lg:col-span-3">
                <label className="block text-xs font-bold text-slate-800">Pilih Kategori</label>
                <select
                  required
                  value={tCategory}
                  onChange={(e) => setTCategory(e.target.value)}
                  className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-950"
                >
                  <option value="">-- Pilih Kategori --</option>
                  {categories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="sm:col-span-2 lg:col-span-3 flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={saving || !isOnline}
                className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs sm:text-sm font-bold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                <Plus className="h-4 w-4 text-amber-400" />
                <span>
                  {saving
                    ? 'Menyimpan...'
                    : editingId !== null
                    ? 'Simpan Perubahan Target'
                    : 'Tetapkan Target Downline'}
                </span>
              </button>
              {editingId !== null && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="min-h-[44px] inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100"
                >
                  <X className="h-4 w-4" />
                  <span>Batal Edit</span>
                </button>
              )}
            </div>
          </form>

          {/* List of Active Downline Specific Targets */}
          <div className="space-y-2.5">
            <div className="text-xs font-extrabold uppercase tracking-wide text-slate-700">
              Daftar Target Spesifik Downline ({leaderTargets.length})
            </div>
            {leaderTargets.length === 0 ? (
              <p className="text-xs text-slate-500">
                Belum ada target spesifik untuk anggota tim Anda. Gunakan formulir di atas untuk menetapkan target downline.
              </p>
            ) : (
              <div className="grid gap-2.5 md:grid-cols-2">
                {leaderTargets.map((et) => {
                  const pct =
                    typeof et.effectivePct === 'number'
                      ? et.effectivePct
                      : et.pctAmount ?? et.pctQty ?? et.pctTonnage ?? 0;
                  const targetProds = et.targetProducts || [];
                  const txLabel =
                    et.transactionType === 'sell_in'
                      ? 'Sell In'
                      : et.transactionType === 'sell_out'
                      ? 'Sell Out'
                      : 'Sell In & Out';
                  return (
                    <div
                      key={et.id}
                      className={`rounded-xl border p-3.5 space-y-2 ${
                        editingId === et.id
                          ? 'border-orange-500 bg-orange-50/40'
                          : 'border-slate-200 bg-slate-50/60'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-extrabold text-sm text-slate-950">
                              {et.userName}
                            </span>
                            <span className="rounded bg-amber-100 border border-amber-300 px-1.5 py-0.5 text-[10px] font-bold text-slate-900">
                              {et.employeeCategory}
                            </span>
                            <span
                              className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${
                                et.transactionType === 'sell_in'
                                  ? 'border-blue-200 bg-blue-50 text-blue-800'
                                  : et.transactionType === 'sell_out'
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                  : 'border-slate-300 bg-white text-slate-700'
                              }`}
                            >
                              {txLabel}
                            </span>
                          </div>
                          <div className="mt-0.5 text-xs font-bold text-orange-700">
                            {et.period} · {formatTargetScopeLabel(et)}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => startEdit(et)}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                            title="Edit target"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          {confirmDeleteId === et.id ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={deletingId === et.id}
                                onClick={() => handleDelete(et.id)}
                                className="rounded-lg bg-red-600 px-2 py-1 text-[11px] font-bold text-white hover:bg-red-700 disabled:opacity-60"
                              >
                                {deletingId === et.id ? '...' : 'Hapus'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-bold text-slate-700"
                              >
                                Batal
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(et.id)}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-red-200 bg-white text-red-600 hover:bg-red-50"
                              title="Hapus target"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {targetProds.length > 1 && (
                        <div className="flex flex-wrap gap-1">
                          {targetProds.map((tp) => (
                            <span
                              key={tp.id}
                              className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-700"
                            >
                              {tp.name}
                            </span>
                          ))}
                        </div>
                      )}

                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                        <div
                          className="h-full rounded-full bg-orange-600 transition-all"
                          style={{ width: `${Math.min(100, pct)}%` }}
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-slate-700 tabular-nums">
                        {et.targetAmount > 0 && (
                          <span className="whitespace-nowrap break-keep">
                            Omzet: {formatRupiah(et.actualAmount)} / {formatRupiah(et.targetAmount)}
                          </span>
                        )}
                        {et.targetQty > 0 && (
                          <span className="whitespace-nowrap">
                            Qty: {et.actualQty} / {et.targetQty} {et.productUnit || 'unit'}
                          </span>
                        )}
                        <span className="font-bold text-emerald-800 whitespace-nowrap break-keep">
                          Tonase: {formatWeightTons(et.actualTons ?? 0)} ({formatWeightKg(et.actualKg ?? 0)})
                          {(et.targetTons ?? 0) > 0
                            ? ` / ${formatWeightTons(et.targetTons ?? 0)} (${et.pctTonnage ?? 0}%)`
                            : ''}
                        </span>
                        <span className="font-extrabold text-slate-950 whitespace-nowrap">({pct}%)</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
};
