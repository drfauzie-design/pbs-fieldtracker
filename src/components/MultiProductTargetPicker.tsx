import React, { useMemo, useState } from 'react';
import { Check, Search, X } from 'lucide-react';
import { Product } from '../types';

interface MultiProductTargetPickerProps {
  products: Product[];
  selectedIds: number[];
  onChange: (ids: number[]) => void;
}

export const MultiProductTargetPicker: React.FC<MultiProductTargetPickerProps> = ({
  products,
  selectedIds,
  onChange,
}) => {
  const [search, setSearch] = useState('');

  const activeProducts = useMemo(
    () => products.filter((p) => p.isActive),
    [products]
  );

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const selectedProducts = useMemo(
    () => activeProducts.filter((p) => selectedSet.has(p.id)),
    [activeProducts, selectedSet]
  );

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return activeProducts;
    return activeProducts.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
    );
  }, [activeProducts, search]);

  const toggleProduct = (id: number) => {
    if (selectedSet.has(id)) {
      onChange(selectedIds.filter((x) => x !== id));
    } else {
      onChange([...selectedIds, id]);
    }
  };

  const selectAllFiltered = () => {
    const next = new Set(selectedIds);
    for (const p of filteredProducts) {
      next.add(p.id);
    }
    onChange(Array.from(next));
  };

  const clearAll = () => {
    onChange([]);
  };

  return (
    <div className="rounded-xl border border-slate-300 bg-white p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-bold text-slate-900">
          Pilih Produk Target (Bisa Lebih dari 1) *
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-md bg-amber-100 border border-amber-300 px-2 py-0.5 font-mono text-[11px] font-extrabold text-slate-900">
            Terpilih: {selectedProducts.length} produk
          </span>
          {filteredProducts.length > 0 && (
            <button
              type="button"
              onClick={selectAllFiltered}
              className="rounded-md border border-slate-300 bg-slate-50 px-2 py-0.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
            >
              Pilih Hasil Filter ({filteredProducts.length})
            </button>
          )}
          {selectedProducts.length > 0 && (
            <button
              type="button"
              onClick={clearAll}
              className="rounded-md border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-bold text-red-700 hover:bg-red-100"
            >
              Kosongkan
            </button>
          )}
        </div>
      </div>

      {/* Selected Products Chips Summary */}
      {selectedProducts.length > 0 ? (
        <div className="flex flex-wrap gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/60 p-2 max-h-28 overflow-y-auto">
          {selectedProducts.map((p) => (
            <span
              key={p.id}
              className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-white px-2 py-0.5 text-[11px] font-bold text-slate-900"
            >
              <Check className="h-3 w-3 text-emerald-600 shrink-0" />
              <span className="font-mono text-slate-500">[{p.sku}]</span>
              <span className="truncate max-w-[180px]">{p.name}</span>
              <button
                type="button"
                onClick={() => toggleProduct(p.id)}
                className="ml-0.5 rounded text-slate-500 hover:text-red-600"
                title={`Hapus ${p.name}`}
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      ) : (
        <div className="rounded-lg border border-dashed border-amber-400 bg-amber-50/50 px-3 py-1.5 text-[11px] font-semibold text-amber-900">
          Belum ada produk dipilih. Centang minimal 1 produk aktif di bawah ini.
        </div>
      )}

      {/* Search Box */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cari SKU, nama produk, atau kategori..."
          className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-slate-50 pl-8 pr-3 text-xs font-medium text-slate-950 focus:border-orange-600 focus:bg-white focus:outline-none"
        />
      </div>

      {/* Checkbox List */}
      {activeProducts.length === 0 ? (
        <p className="py-3 text-center text-xs text-slate-500">
          Tidak ada produk aktif di Master Data Produk.
        </p>
      ) : filteredProducts.length === 0 ? (
        <p className="py-3 text-center text-xs text-slate-500">
          Tidak ada produk yang cocok dengan pencarian &ldquo;{search}&rdquo;.
        </p>
      ) : (
        <div className="max-h-52 overflow-y-auto divide-y divide-slate-100 rounded-lg border border-slate-200">
          {filteredProducts.map((p) => {
            const checked = selectedSet.has(p.id);
            return (
              <label
                key={p.id}
                className={`flex items-center gap-2.5 px-3 py-2 text-xs cursor-pointer transition ${
                  checked ? 'bg-orange-50/70' : 'hover:bg-slate-50'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleProduct(p.id)}
                  className="h-4 w-4 accent-orange-600 shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <div className="font-bold text-slate-950 truncate">
                    <span className="font-mono text-slate-500 mr-1">[{p.sku}]</span>
                    {p.name}
                  </div>
                  <div className="text-[11px] text-slate-500 flex flex-wrap gap-2">
                    <span>{p.category}</span>
                    {p.gramasiGrams ? (
                      <span className="font-mono text-emerald-700 font-semibold">
                        · {p.gramasiGrams} gr/{p.unit}
                      </span>
                    ) : null}
                  </div>
                </div>
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
};
