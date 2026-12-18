import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  RefreshCw,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { Area, Customer, SubArea } from '../types';
import { apiFetch } from '../utils/api';
import { formatRupiah } from '../utils/format';
import {
  CUSTOMER_OUTLET_TYPES,
  CustomerDuplicateAction,
  CustomerImportRawRow,
  CustomerImportValidatedRow,
  downloadCustomerImportTemplate,
  downloadCustomerImportTemplateCsv,
  parseCustomerImportFile,
  validateCustomerImportRows,
} from '../services/customerExcel';

interface CustomerImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingCustomers: Customer[];
  allowedAreas: Area[];
  allowedSubAreas: SubArea[];
  allAreas: Area[];
  allSubAreas: SubArea[];
  isSuperAdmin: boolean;
  onImportSuccess: (result: {
    createdCount: number;
    updatedCount: number;
    skippedCount: number;
  }) => Promise<void> | void;
}

type PreviewFilter = 'all' | 'valid' | 'warning' | 'error';

export const CustomerImportModal: React.FC<CustomerImportModalProps> = ({
  isOpen,
  onClose,
  existingCustomers,
  allowedAreas,
  allowedSubAreas,
  allAreas,
  allSubAreas,
  isSuperAdmin,
  onImportSuccess,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [fileName, setFileName] = useState<string>('');
  const [sheetName, setSheetName] = useState<string>('');
  const [rawRows, setRawRows] = useState<CustomerImportRawRow[]>([]);
  const [duplicateActions, setDuplicateActions] = useState<Map<string, CustomerDuplicateAction>>(
    () => new Map()
  );
  const [previewFilter, setPreviewFilter] = useState<PreviewFilter>('all');
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [saveSummary, setSaveSummary] = useState<{
    createdCount: number;
    updatedCount: number;
    skippedCount: number;
    failedRows: Array<{ rowNumber: number; name: string; reason: string }>;
  } | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setFileName('');
      setSheetName('');
      setRawRows([]);
      setDuplicateActions(new Map());
      setPreviewFilter('all');
      setParsing(false);
      setSaving(false);
      setParseError(null);
      setSaveSummary(null);
    }
  }, [isOpen]);

  const validatedRows: CustomerImportValidatedRow[] = useMemo(() => {
    if (rawRows.length === 0) return [];
    return validateCustomerImportRows(
      rawRows,
      {
        existingCustomers,
        allowedAreas,
        allowedSubAreas,
        allAreas,
        allSubAreas,
        isSuperAdmin,
      },
      duplicateActions
    );
  }, [
    rawRows,
    existingCustomers,
    allowedAreas,
    allowedSubAreas,
    allAreas,
    allSubAreas,
    isSuperAdmin,
    duplicateActions,
  ]);

  const counts = useMemo(() => {
    let valid = 0;
    let warning = 0;
    let warningUpdate = 0;
    let warningSkip = 0;
    let error = 0;
    for (const r of validatedRows) {
      if (r.status === 'valid') valid += 1;
      else if (r.status === 'warning') {
        warning += 1;
        if (r.duplicateAction === 'update') warningUpdate += 1;
        else warningSkip += 1;
      } else error += 1;
    }
    return {
      total: validatedRows.length,
      valid,
      warning,
      warningUpdate,
      warningSkip,
      error,
      readyToSave: valid + warningUpdate,
    };
  }, [validatedRows]);

  const filteredRows = useMemo(() => {
    if (previewFilter === 'all') return validatedRows;
    return validatedRows.filter((r) => r.status === previewFilter);
  }, [validatedRows, previewFilter]);

  if (!isOpen) return null;

  const handleFilePicked = async (file: File | null | undefined) => {
    if (!file) return;
    setParsing(true);
    setParseError(null);
    setSaveSummary(null);
    try {
      const parsed = await parseCustomerImportFile(file);
      setFileName(file.name);
      setSheetName(parsed.sheetName);
      setRawRows(parsed.rows);
      setDuplicateActions(new Map());
      setPreviewFilter('all');
    } catch (err: any) {
      setParseError(err?.message || 'Gagal membaca file Excel / CSV.');
      setRawRows([]);
    } finally {
      setParsing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const updateRawRow = (rowKey: string, patch: Partial<CustomerImportRawRow>) => {
    setRawRows((prev) =>
      prev.map((row) => {
        if (row.rowKey !== rowKey) return row;
        return { ...row, ...patch };
      })
    );
  };

  const removeRawRow = (rowKey: string) => {
    setRawRows((prev) => prev.filter((row) => row.rowKey !== rowKey));
  };

  const setRowDuplicateAction = (rowKey: string, action: CustomerDuplicateAction) => {
    setDuplicateActions((prev) => {
      const next = new Map(prev);
      next.set(rowKey, action);
      return next;
    });
  };

  const setAllDuplicatesAction = (action: CustomerDuplicateAction) => {
    setDuplicateActions((prev) => {
      const next = new Map(prev);
      for (const r of validatedRows) {
        if (r.status === 'warning') {
          next.set(r.rowKey, action);
        }
      }
      return next;
    });
  };

  const handleResetFile = () => {
    setFileName('');
    setSheetName('');
    setRawRows([]);
    setDuplicateActions(new Map());
    setParseError(null);
    setSaveSummary(null);
    setPreviewFilter('all');
  };

  const handleConfirmImport = async () => {
    if (counts.readyToSave === 0 || saving) return;
    setSaving(true);
    setParseError(null);
    setSaveSummary(null);
    try {
      const payloadRows = validatedRows
        .filter((r) => r.status === 'valid' || r.status === 'warning')
        .map((r) => {
          if (r.status === 'warning') {
            if (r.duplicateAction === 'skip' || !r.matchedExistingCustomer) {
              return {
                rowNumber: r.rowNumber,
                mode: 'skip' as const,
                name: r.name,
              };
            }
            return {
              rowNumber: r.rowNumber,
              mode: 'update' as const,
              existingCustomerId: r.matchedExistingCustomer.id,
              code: r.code || r.matchedExistingCustomer.code,
              name: r.name,
              phone: r.phone,
              address: r.address,
              areaId: r.resolvedAreaId,
              subAreaId: r.resolvedSubAreaId,
              outletType: r.outletType,
              terminDays: r.resolvedTerminDays,
              creditLimit: r.resolvedCreditLimit,
              isActive: r.resolvedIsActive,
            };
          }
          return {
            rowNumber: r.rowNumber,
            mode: 'create' as const,
            code: r.code || undefined,
            name: r.name,
            phone: r.phone,
            address: r.address,
            areaId: r.resolvedAreaId,
            subAreaId: r.resolvedSubAreaId,
            outletType: r.outletType,
            terminDays: r.resolvedTerminDays,
            creditLimit: r.resolvedCreditLimit,
            isActive: r.resolvedIsActive,
          };
        });

      const res = await apiFetch<{
        createdCount: number;
        updatedCount: number;
        skippedCount: number;
        failedRows: Array<{ rowNumber: number; name: string; reason: string }>;
      }>('/api/customers/bulk-import', {
        method: 'POST',
        body: JSON.stringify({ rows: payloadRows }),
      });

      await onImportSuccess({
        createdCount: res.createdCount,
        updatedCount: res.updatedCount,
        skippedCount: res.skippedCount,
      });

      if (res.failedRows && res.failedRows.length > 0) {
        setSaveSummary(res);
      } else {
        onClose();
      }
    } catch (err: any) {
      setParseError(err?.message || 'Gagal menyimpan data import customer.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-3 sm:p-4 overflow-y-auto">
      <div className="w-full max-w-6xl max-h-[90vh] flex flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden my-auto">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 sm:px-6 py-4 bg-white shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="h-5 w-5 text-emerald-700 shrink-0" />
              <h3 className="text-base sm:text-lg font-extrabold text-slate-950">
                Upload &amp; Import Master Customer (.xlsx / .csv)
              </h3>
            </div>
            <p className="text-xs text-slate-600 mt-0.5">
              {isSuperAdmin
                ? 'Akses Super Admin: dapat mengimpor customer ke seluruh Area & Sub Area.'
                : allowedAreas.length > 0
                ? `Cakupan Area Anda: ${allowedAreas.map((a) => a.name).join(', ')}`
                : 'Belum ada Area kerja terdaftar pada akun Anda.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                downloadCustomerImportTemplate({ areas: allowedAreas, subAreas: allowedSubAreas })
              }
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-900 hover:bg-emerald-100 transition whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Template .xlsx</span>
            </button>
            <button
              type="button"
              onClick={() =>
                downloadCustomerImportTemplateCsv({ areas: allowedAreas, subAreas: allowedSubAreas })
              }
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100 transition whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Template .csv</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup modal import customer"
              className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 transition"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-4 space-y-4">
          {parseError && (
            <div className="flex items-start gap-2.5 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs sm:text-sm font-semibold text-red-900">
              <XCircle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
              <div className="flex-1">{parseError}</div>
            </div>
          )}

          {saveSummary && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs sm:text-sm space-y-2">
              <div className="font-extrabold text-amber-950">
                Import selesai dengan sebagian catatan: {saveSummary.createdCount} baru,{' '}
                {saveSummary.updatedCount} diperbarui, {saveSummary.skippedCount} dilewati.
              </div>
              {saveSummary.failedRows.length > 0 && (
                <div className="space-y-1 text-xs text-red-900">
                  <div className="font-bold">Baris yang gagal disimpan ({saveSummary.failedRows.length}):</div>
                  {saveSummary.failedRows.map((fr, idx) => (
                    <div key={idx}>
                      Baris #{fr.rowNumber} ({fr.name}): {fr.reason}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {rawRows.length === 0 ? (
            <div className="space-y-4">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const f = e.dataTransfer?.files?.[0];
                  void handleFilePicked(f);
                }}
                className="rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50/70 p-8 text-center space-y-3 hover:border-orange-400 transition"
              >
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-orange-100 text-orange-700">
                  <Upload className="h-6 w-6" />
                </div>
                <div>
                  <div className="text-sm sm:text-base font-extrabold text-slate-950">
                    Pilih atau seret file Excel (.xlsx / .xls) atau CSV (.csv)
                  </div>
                  <p className="text-xs text-slate-600 mt-1 max-w-xl mx-auto">
                    Sistem akan memeriksa kolom wajib (<span className="font-mono font-semibold">nama_customer</span>),
                    format nomor HP, duplikasi kode/nama customer, serta kesesuaian Area &amp; Sub Area sebelum data disimpan.
                  </p>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={(e) => void handleFilePicked(e.target.files?.[0])}
                  className="hidden"
                />
                <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={parsing}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-orange-600 px-5 py-2 text-xs sm:text-sm font-extrabold text-white hover:bg-orange-700 transition disabled:opacity-50"
                  >
                    <Upload className="h-4 w-4" />
                    <span>{parsing ? 'Membaca File...' : 'Pilih File Excel / CSV'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadCustomerImportTemplate({ areas: allowedAreas, subAreas: allowedSubAreas })
                    }
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs sm:text-sm font-bold text-slate-800 hover:bg-slate-100 transition"
                  >
                    <Download className="h-4 w-4 text-emerald-700" />
                    <span>Download Template Excel (.xlsx)</span>
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-700 space-y-2">
                <div className="font-extrabold text-slate-900">Kolom Standar Template Master Customer:</div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 font-mono text-[11px]">
                  {[
                    'kode_customer (opsional)',
                    'nama_customer (WAJIB)',
                    'no_hp',
                    'alamat',
                    'area',
                    'sub_area',
                    'tipe_outlet',
                    'termin_hari',
                    'limit_kredit',
                    'status (Aktif/Nonaktif)',
                  ].map((col) => (
                    <div
                      key={col}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-slate-800"
                    >
                      {col}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* File Info + Summary Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                <div className="text-xs space-y-0.5">
                  <div className="font-extrabold text-slate-950">
                    File: {fileName}{' '}
                    <span className="font-normal text-slate-500">· Sheet: {sheetName}</span>
                  </div>
                  <div className="text-slate-600 tabular-nums">
                    Total {counts.total} baris dibaca ·{' '}
                    <span className="font-bold text-emerald-700">{counts.valid} valid baru</span> ·{' '}
                    <span className="font-bold text-amber-700">
                      {counts.warning} duplikat ({counts.warningUpdate} update, {counts.warningSkip} lewati)
                    </span>{' '}
                    · <span className="font-bold text-red-700">{counts.error} error</span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {counts.warning > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() => setAllDuplicatesAction('skip')}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
                      >
                        Lewati Semua Duplikat
                      </button>
                      <button
                        type="button"
                        onClick={() => setAllDuplicatesAction('update')}
                        className="rounded-lg border border-amber-400 bg-amber-50 px-2.5 py-1.5 text-xs font-bold text-amber-900 hover:bg-amber-100"
                      >
                        Update Semua Duplikat
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={handleResetFile}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Ganti File</span>
                  </button>
                </div>
              </div>

              {/* KPI Summary Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
                  <div className="text-[11px] font-medium text-slate-500">Valid (Baru)</div>
                  <div className="mt-0.5 text-lg font-extrabold text-emerald-700 font-mono tabular-nums">
                    {counts.valid}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
                  <div className="text-[11px] font-medium text-slate-500">Duplikat / Warning</div>
                  <div className="mt-0.5 text-lg font-extrabold text-amber-700 font-mono tabular-nums">
                    {counts.warning}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
                  <div className="text-[11px] font-medium text-slate-500">Error (Perlu Perbaikan)</div>
                  <div className="mt-0.5 text-lg font-extrabold text-red-700 font-mono tabular-nums">
                    {counts.error}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-900 px-3.5 py-2.5 text-white">
                  <div className="text-[11px] font-medium text-slate-300">Siap Disimpan</div>
                  <div className="mt-0.5 text-lg font-extrabold text-amber-400 font-mono tabular-nums">
                    {counts.readyToSave}
                  </div>
                </div>
              </div>

              {/* Segmented Filter Tabs */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1 rounded-xl bg-slate-100 p-1 border border-slate-200">
                  {(
                    [
                      { id: 'all', label: `Semua (${counts.total})` },
                      { id: 'valid', label: `Valid (${counts.valid})` },
                      { id: 'warning', label: `Duplikat (${counts.warning})` },
                      { id: 'error', label: `Error (${counts.error})` },
                    ] as Array<{ id: PreviewFilter; label: string }>
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setPreviewFilter(tab.id)}
                      className={`rounded-lg px-3 py-1.5 text-xs transition whitespace-nowrap ${
                        previewFilter === tab.id
                          ? 'bg-white text-slate-950 font-bold shadow-xs'
                          : 'text-slate-600 hover:text-slate-900 font-medium'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                {counts.error > 0 && (
                  <p className="text-xs font-medium text-slate-600">
                    Anda dapat memperbaiki kolom baris error langsung pada tabel di bawah atau menghapus baris tersebut.
                  </p>
                )}
              </div>

              {/* Editable Preview Table */}
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="min-w-[1160px] w-full divide-y divide-slate-200 text-left text-xs">
                  <thead className="bg-slate-900 text-white">
                    <tr>
                      <th className="px-3 py-2.5 font-bold w-12">#</th>
                      <th className="px-3 py-2.5 font-bold w-48">Status &amp; Validasi</th>
                      <th className="px-3 py-2.5 font-bold w-28">Kode</th>
                      <th className="px-3 py-2.5 font-bold w-48">Nama Customer *</th>
                      <th className="px-3 py-2.5 font-bold w-32">No. HP</th>
                      <th className="px-3 py-2.5 font-bold w-40">Area &amp; Sub Area</th>
                      <th className="px-3 py-2.5 font-bold w-40">Alamat</th>
                      <th className="px-3 py-2.5 font-bold w-36">Tipe / Termin / Limit</th>
                      <th className="px-3 py-2.5 font-bold w-24">Status</th>
                      <th className="px-3 py-2.5 font-bold text-right w-16">Hapus</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {filteredRows.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="px-4 py-6 text-center text-slate-500">
                          Tidak ada baris pada filter ini.
                        </td>
                      </tr>
                    ) : (
                      filteredRows.map((row) => {
                        const rowSubAreaOptions = row.resolvedAreaId
                          ? allowedSubAreas.filter(
                              (sa) => Number(sa.areaId) === Number(row.resolvedAreaId)
                            )
                          : [];

                        return (
                          <tr
                            key={row.rowKey}
                            className={
                              row.status === 'error'
                                ? 'bg-red-50/40'
                                : row.status === 'warning'
                                ? 'bg-amber-50/40'
                                : 'hover:bg-slate-50'
                            }
                          >
                            <td className="px-3 py-2.5 font-mono text-slate-500 tabular-nums align-top">
                              #{row.rowNumber}
                            </td>
                            <td className="px-3 py-2.5 align-top space-y-1.5">
                              {row.status === 'valid' && (
                                <div className="inline-flex items-center gap-1 font-bold text-emerald-700">
                                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                  <span>Valid (Baru)</span>
                                </div>
                              )}
                              {row.status === 'warning' && (
                                <div className="space-y-1.5">
                                  <div className="inline-flex items-center gap-1 font-bold text-amber-800">
                                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                                    <span>Duplikat</span>
                                  </div>
                                  {row.warnings.map((w, i) => (
                                    <div key={i} className="text-[11px] text-amber-900 leading-snug">
                                      {w}
                                    </div>
                                  ))}
                                  <div className="inline-flex rounded-lg border border-amber-300 bg-white p-0.5">
                                    <button
                                      type="button"
                                      onClick={() => setRowDuplicateAction(row.rowKey, 'skip')}
                                      className={`rounded-md px-2 py-0.5 text-[10px] font-bold transition ${
                                        row.duplicateAction === 'skip'
                                          ? 'bg-slate-900 text-white'
                                          : 'text-slate-600 hover:bg-slate-100'
                                      }`}
                                    >
                                      Lewati
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setRowDuplicateAction(row.rowKey, 'update')}
                                      className={`rounded-md px-2 py-0.5 text-[10px] font-bold transition ${
                                        row.duplicateAction === 'update'
                                          ? 'bg-orange-600 text-white'
                                          : 'text-slate-600 hover:bg-slate-100'
                                      }`}
                                    >
                                      Update
                                    </button>
                                  </div>
                                </div>
                              )}
                              {row.status === 'error' && (
                                <div className="space-y-1">
                                  <div className="inline-flex items-center gap-1 font-bold text-red-700">
                                    <XCircle className="h-3.5 w-3.5 shrink-0" />
                                    <span>Error</span>
                                  </div>
                                  {row.errors.map((errMsg, i) => (
                                    <div key={i} className="text-[11px] text-red-800 leading-snug">
                                      {errMsg}
                                    </div>
                                  ))}
                                </div>
                              )}
                            </td>

                            {/* Kode */}
                            <td className="px-3 py-2.5 align-top">
                              <input
                                type="text"
                                value={row.code}
                                placeholder="(Otomatis)"
                                onChange={(e) =>
                                  updateRawRow(row.rowKey, { code: e.target.value.toUpperCase() })
                                }
                                className="w-full min-h-[34px] rounded-lg border border-slate-300 bg-white px-2 font-mono text-[11px] uppercase"
                              />
                            </td>

                            {/* Nama */}
                            <td className="px-3 py-2.5 align-top">
                              <input
                                type="text"
                                value={row.name}
                                placeholder="Wajib diisi..."
                                onChange={(e) => updateRawRow(row.rowKey, { name: e.target.value })}
                                className={`w-full min-h-[34px] rounded-lg border px-2 text-xs font-semibold ${
                                  !row.name.trim()
                                    ? 'border-red-400 bg-red-50'
                                    : 'border-slate-300 bg-white'
                                }`}
                              />
                            </td>

                            {/* No HP */}
                            <td className="px-3 py-2.5 align-top">
                              <input
                                type="text"
                                value={row.phone}
                                placeholder="08..."
                                onChange={(e) => updateRawRow(row.rowKey, { phone: e.target.value })}
                                className="w-full min-h-[34px] rounded-lg border border-slate-300 bg-white px-2 font-mono text-[11px]"
                              />
                            </td>

                            {/* Area & Sub Area */}
                            <td className="px-3 py-2.5 align-top space-y-1.5">
                              <select
                                value={row.resolvedAreaId ? String(row.resolvedAreaId) : ''}
                                onChange={(e) => {
                                  const nextAreaId = e.target.value ? Number(e.target.value) : null;
                                  const areaObj = allowedAreas.find((a) => a.id === nextAreaId);
                                  updateRawRow(row.rowKey, {
                                    areaId: nextAreaId,
                                    areaText: areaObj?.name || '',
                                    subAreaId: null,
                                    subAreaText: '',
                                  });
                                }}
                                className="w-full min-h-[32px] rounded-lg border border-slate-300 bg-white px-2 text-[11px] font-semibold"
                              >
                                <option value="">
                                  {row.areaText && !row.resolvedAreaId
                                    ? `⚠ "${row.areaText}" (Pilih Area)`
                                    : '-- Pilih Area --'}
                                </option>
                                {allowedAreas.map((a) => (
                                  <option key={a.id} value={String(a.id)}>
                                    {a.name}
                                  </option>
                                ))}
                              </select>
                              {(row.resolvedAreaId || row.subAreaText) && (
                                <select
                                  value={row.resolvedSubAreaId ? String(row.resolvedSubAreaId) : ''}
                                  disabled={!row.resolvedAreaId}
                                  onChange={(e) => {
                                    const nextSubId = e.target.value ? Number(e.target.value) : null;
                                    const subObj = allowedSubAreas.find((sa) => sa.id === nextSubId);
                                    updateRawRow(row.rowKey, {
                                      subAreaId: nextSubId,
                                      subAreaText: subObj?.name || '',
                                    });
                                  }}
                                  className="w-full min-h-[30px] rounded-lg border border-slate-200 bg-white px-2 text-[11px] disabled:bg-slate-100"
                                >
                                  <option value="">
                                    {row.subAreaText && !row.resolvedSubAreaId
                                      ? `⚠ "${row.subAreaText}"`
                                      : '-- Sub Area (Opsional) --'}
                                  </option>
                                  {rowSubAreaOptions.map((sa) => (
                                    <option key={sa.id} value={String(sa.id)}>
                                      {sa.name}
                                    </option>
                                  ))}
                                </select>
                              )}
                            </td>

                            {/* Alamat */}
                            <td className="px-3 py-2.5 align-top">
                              <input
                                type="text"
                                value={row.address}
                                placeholder="Alamat toko..."
                                onChange={(e) => updateRawRow(row.rowKey, { address: e.target.value })}
                                className="w-full min-h-[34px] rounded-lg border border-slate-300 bg-white px-2 text-[11px]"
                              />
                            </td>

                            {/* Tipe / Termin / Limit */}
                            <td className="px-3 py-2.5 align-top space-y-1 text-[11px] text-slate-700">
                              <input
                                type="text"
                                list="customer-outlet-type-options"
                                value={row.outletType}
                                placeholder="Tipe outlet"
                                onChange={(e) =>
                                  updateRawRow(row.rowKey, { outletType: e.target.value })
                                }
                                className="w-full min-h-[30px] rounded-lg border border-slate-200 bg-white px-2 text-[11px]"
                              />
                              <div className="flex items-center gap-1.5 font-mono text-[10px] text-slate-600 tabular-nums">
                                <span>
                                  TOP:{' '}
                                  {row.resolvedTerminDays !== null
                                    ? `${row.resolvedTerminDays} hr`
                                    : row.terminDaysText || '-'}
                                </span>
                                <span>·</span>
                                <span>
                                  Limit:{' '}
                                  {row.resolvedCreditLimit !== null
                                    ? formatRupiah(row.resolvedCreditLimit)
                                    : row.creditLimitText || '-'}
                                </span>
                              </div>
                            </td>

                            {/* Status */}
                            <td className="px-3 py-2.5 align-top">
                              <select
                                value={row.resolvedIsActive ? 'Aktif' : 'Nonaktif'}
                                onChange={(e) =>
                                  updateRawRow(row.rowKey, { statusText: e.target.value })
                                }
                                className="w-full min-h-[32px] rounded-lg border border-slate-300 bg-white px-2 text-[11px] font-bold"
                              >
                                <option value="Aktif">Aktif</option>
                                <option value="Nonaktif">Nonaktif</option>
                              </select>
                            </td>

                            {/* Remove */}
                            <td className="px-3 py-2.5 align-top text-right">
                              <button
                                type="button"
                                onClick={() => removeRawRow(row.rowKey)}
                                title="Batalkan / hapus baris ini"
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:border-red-300 hover:bg-red-50 hover:text-red-700"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
                <datalist id="customer-outlet-type-options">
                  {CUSTOMER_OUTLET_TYPES.map((t) => (
                    <option key={t} value={t} />
                  ))}
                </datalist>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-5 sm:px-6 py-4 bg-slate-50 shrink-0">
          <div className="text-xs text-slate-600 tabular-nums">
            {rawRows.length > 0 ? (
              <>
                Akan diproses:{' '}
                <strong className="text-slate-950">{counts.valid} baru</strong>
                {counts.warningUpdate > 0 && (
                  <>
                    {' '}
                    + <strong className="text-orange-700">{counts.warningUpdate} update</strong>
                  </>
                )}
                {counts.warningSkip > 0 && <> · {counts.warningSkip} duplikat dilewati</>}
                {counts.error > 0 && (
                  <span className="text-red-700 font-semibold">
                    {' '}
                    · {counts.error} baris error tidak akan disimpan
                  </span>
                )}
              </>
            ) : (
              'Unduh template terlebih dahulu atau unggah file Excel/CSV Master Customer.'
            )}
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs sm:text-sm font-bold text-slate-700 hover:bg-slate-100 transition"
            >
              Tutup
            </button>
            {rawRows.length > 0 && (
              <button
                type="button"
                disabled={saving || counts.readyToSave === 0}
                onClick={() => void handleConfirmImport()}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-orange-600 px-5 py-2 text-xs sm:text-sm font-extrabold text-white hover:bg-orange-700 transition disabled:opacity-50 shadow-sm"
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>
                  {saving
                    ? 'Menyimpan ke Master Customer...'
                    : `Simpan ${counts.readyToSave} Customer Valid`}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
