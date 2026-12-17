import React from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  PackageCheck,
  Snowflake,
  Flag,
  AlertTriangle,
} from 'lucide-react';
import {
  SpgSmdBannerStatus,
  SpgSmdChecklist,
  SpgSmdConditionStatus,
  SpgSmdFreezerStatus,
  SpgSmdStockStatus,
  SpgSmdTempStatus,
} from '../types';

interface SpgSmdChecklistFormProps {
  value: SpgSmdChecklist;
  onChange: (next: SpgSmdChecklist) => void;
  title?: string;
}

export const SpgSmdChecklistForm: React.FC<SpgSmdChecklistFormProps> = ({
  value,
  onChange,
  title = 'Ceklist Outlet & Display (SPG / SMD)',
}) => {
  const setFreezerStatus = (status: SpgSmdFreezerStatus) => {
    onChange({
      ...value,
      freezerStatus: status,
      freezerCondition:
        status === 'Tersedia' ? value.freezerCondition || 'Baik' : '',
      freezerTemp: status === 'Tersedia' ? value.freezerTemp || 'Baik' : '',
    });
  };

  const setBannerStatus = (status: SpgSmdBannerStatus) => {
    onChange({
      ...value,
      bannerStatus: status,
      bannerCondition:
        status === 'Sudah Terpasang' ? value.bannerCondition || 'Baik' : '',
    });
  };

  const chipBtnClass = (
    active: boolean,
    tone: 'positive' | 'warning' | 'negative' = 'positive'
  ) => {
    if (!active) {
      return 'rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-300 hover:border-orange-500 transition';
    }
    if (tone === 'negative') {
      return 'rounded-lg border border-red-600 bg-red-600 px-2.5 py-1 text-[11px] font-bold text-white shadow-xs transition';
    }
    if (tone === 'warning') {
      return 'rounded-lg border border-amber-600 bg-amber-600 px-2.5 py-1 text-[11px] font-bold text-white shadow-xs transition';
    }
    return 'rounded-lg border border-emerald-600 bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white shadow-xs transition';
  };

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <ClipboardCheck className="h-4 w-4 text-orange-600 shrink-0" />
          <h4 className="text-xs font-extrabold text-slate-950 dark:text-white">
            {title}
          </h4>
        </div>
        <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
          Compact Outlet Checklist
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
        {/* 1. Freezer */}
        <div className="space-y-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-2">
          <div className="flex items-center gap-1 text-[11px] font-bold text-slate-900 dark:text-slate-100">
            <Snowflake className="h-3.5 w-3.5 text-blue-600 shrink-0" />
            <span>Freezer</span>
          </div>
          <div className="flex flex-wrap gap-1">
            <button
              type="button"
              onClick={() => setFreezerStatus('Tersedia')}
              className={chipBtnClass(value.freezerStatus === 'Tersedia', 'positive')}
            >
              Tersedia
            </button>
            <button
              type="button"
              onClick={() => setFreezerStatus('Tidak Tersedia')}
              className={chipBtnClass(value.freezerStatus === 'Tidak Tersedia', 'negative')}
            >
              Tidak
            </button>
          </div>
          {value.freezerStatus === 'Tersedia' && (
            <div className="grid grid-cols-2 gap-1 pt-1 border-t border-slate-100 dark:border-slate-800 text-[10px]">
              <div>
                <span className="text-slate-500">Kondisi:</span>
                <div className="flex gap-1 pt-0.5">
                  {(['Baik', 'Kurang Baik'] as SpgSmdConditionStatus[]).map((cond) => (
                    <button
                      key={cond}
                      type="button"
                      onClick={() => onChange({ ...value, freezerCondition: cond })}
                      className={chipBtnClass(
                        value.freezerCondition === cond,
                        cond === 'Baik' ? 'positive' : 'warning'
                      )}
                    >
                      {cond}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <span className="text-slate-500">Suhu:</span>
                <div className="flex gap-1 pt-0.5">
                  {(['Baik', 'Tidak Baik'] as SpgSmdTempStatus[]).map((temp) => (
                    <button
                      key={temp}
                      type="button"
                      onClick={() => onChange({ ...value, freezerTemp: temp })}
                      className={chipBtnClass(
                        value.freezerTemp === temp,
                        temp === 'Baik' ? 'positive' : 'negative'
                      )}
                    >
                      {temp}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 2. Banner */}
        <div className="space-y-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-2">
          <div className="flex items-center gap-1 text-[11px] font-bold text-slate-900 dark:text-slate-100">
            <Flag className="h-3.5 w-3.5 text-orange-600 shrink-0" />
            <span>Banner / Spanduk</span>
          </div>
          <div className="flex flex-wrap gap-1">
            <button
              type="button"
              onClick={() => setBannerStatus('Sudah Terpasang')}
              className={chipBtnClass(value.bannerStatus === 'Sudah Terpasang', 'positive')}
            >
              Terpasang
            </button>
            <button
              type="button"
              onClick={() => setBannerStatus('Belum Terpasang')}
              className={chipBtnClass(value.bannerStatus === 'Belum Terpasang', 'warning')}
            >
              Belum
            </button>
          </div>
          {value.bannerStatus === 'Sudah Terpasang' && (
            <div className="pt-1 border-t border-slate-100 dark:border-slate-800 text-[10px]">
              <span className="text-slate-500">Kondisi:</span>
              <div className="flex gap-1 pt-0.5">
                {(['Baik', 'Kurang Baik'] as SpgSmdConditionStatus[]).map((cond) => (
                  <button
                    key={cond}
                    type="button"
                    onClick={() => onChange({ ...value, bannerCondition: cond })}
                    className={chipBtnClass(
                      value.bannerCondition === cond,
                      cond === 'Baik' ? 'positive' : 'warning'
                    )}
                  >
                    {cond}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* 3. Cek Stok & Catatan */}
        <div className="space-y-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-2">
          <div className="flex items-center gap-1 text-[11px] font-bold text-slate-900 dark:text-slate-100">
            <PackageCheck className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
            <span>Stok &amp; Catatan</span>
          </div>
          <div className="flex flex-wrap gap-1">
            {(['Tersedia', 'Kosong'] as SpgSmdStockStatus[]).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => onChange({ ...value, stockStatus: st })}
                className={chipBtnClass(
                  value.stockStatus === st,
                  st === 'Tersedia' ? 'positive' : 'negative'
                )}
              >
                {st}
              </button>
            ))}
          </div>
          <div className="pt-1 border-t border-slate-100 dark:border-slate-800">
            <input
              type="text"
              maxLength={300}
              value={value.notes}
              onChange={(e) => onChange({ ...value, notes: e.target.value })}
              placeholder="Catatan ceklis (opsional)..."
              className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px] text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>
      </div>
    </div>
  );
};

interface SpgSmdChecklistDisplayProps {
  checklist?: SpgSmdChecklist | null;
  compact?: boolean;
}

export const SpgSmdChecklistDisplay: React.FC<SpgSmdChecklistDisplayProps> = ({
  checklist,
  compact = false,
}) => {
  if (!checklist) return null;

  const hasIssue =
    checklist.freezerStatus === 'Tidak Tersedia' ||
    checklist.freezerCondition === 'Kurang Baik' ||
    checklist.freezerTemp === 'Tidak Baik' ||
    checklist.bannerStatus === 'Belum Terpasang' ||
    checklist.bannerCondition === 'Kurang Baik' ||
    checklist.stockStatus === 'Kosong';

  const freezerText =
    checklist.freezerStatus === 'Tersedia'
      ? `Tersedia (Kondisi: ${checklist.freezerCondition || 'Baik'}, Suhu: ${checklist.freezerTemp || 'Baik'})`
      : 'Tidak Tersedia';

  const bannerText =
    checklist.bannerStatus === 'Sudah Terpasang'
      ? `Sudah Terpasang (Kondisi: ${checklist.bannerCondition || 'Baik'})`
      : 'Belum Terpasang';

  return (
    <div
      className={`rounded-lg border px-2.5 py-2 text-[11px] leading-snug space-y-1 ${
        hasIssue
          ? 'border-amber-500/50 bg-amber-50/70 dark:bg-amber-950/30 text-slate-800 dark:text-slate-200'
          : 'border-emerald-500/40 bg-emerald-50/60 dark:bg-emerald-950/25 text-slate-800 dark:text-slate-200'
      }`}
    >
      <div className="flex items-center gap-1.5 font-extrabold text-slate-900 dark:text-white">
        {hasIssue ? (
          <AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
        ) : (
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
        )}
        <span>Ceklis SPG / SMD</span>
      </div>

      <div className={compact ? 'space-y-0.5' : 'grid grid-cols-1 sm:grid-cols-3 gap-1.5'}>
        <div>
          <span className="font-bold text-slate-600 dark:text-slate-400">Freezer:</span>{' '}
          <span
            className={
              checklist.freezerStatus === 'Tidak Tersedia' ||
              checklist.freezerTemp === 'Tidak Baik' ||
              checklist.freezerCondition === 'Kurang Baik'
                ? 'font-extrabold text-red-700 dark:text-red-300'
                : 'font-semibold text-emerald-800 dark:text-emerald-300'
            }
          >
            {freezerText}
          </span>
        </div>
        <div>
          <span className="font-bold text-slate-600 dark:text-slate-400">Banner:</span>{' '}
          <span
            className={
              checklist.bannerStatus === 'Belum Terpasang' ||
              checklist.bannerCondition === 'Kurang Baik'
                ? 'font-extrabold text-amber-800 dark:text-amber-300'
                : 'font-semibold text-emerald-800 dark:text-emerald-300'
            }
          >
            {bannerText}
          </span>
        </div>
        <div>
          <span className="font-bold text-slate-600 dark:text-slate-400">Stok:</span>{' '}
          <span
            className={
              checklist.stockStatus === 'Kosong'
                ? 'font-extrabold text-red-700 dark:text-red-300'
                : 'font-semibold text-emerald-800 dark:text-emerald-300'
            }
          >
            {checklist.stockStatus}
          </span>
        </div>
      </div>

      {checklist.notes && checklist.notes.trim() !== '' && (
        <div className="pt-0.5 border-t border-slate-200/70 dark:border-slate-700/60 text-slate-700 dark:text-slate-300">
          <span className="font-bold">Catatan Ceklis:</span> {checklist.notes}
        </div>
      )}
    </div>
  );
};
