import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  MessageSquare,
  X,
  XCircle,
} from 'lucide-react';
import {
  AbsenceApprovalStatus,
  AbsenceReport,
  getAbsenceApprovalLabel,
  LightboxPhoto,
  requiresAbsenceApproval,
} from '../types';
import { apiFetch } from '../utils/api';
import { formatDateID, formatDateTimeWIB } from '../utils/format';

export function resolveEffectiveApprovalStatus(
  report: Pick<AbsenceReport, 'absenceType' | 'approvalStatus'>
): AbsenceApprovalStatus {
  if (!requiresAbsenceApproval(report.absenceType)) {
    return 'not_required';
  }
  if (
    report.approvalStatus === 'approved' ||
    report.approvalStatus === 'rejected' ||
    report.approvalStatus === 'pending'
  ) {
    return report.approvalStatus;
  }
  return 'pending';
}

interface AbsenceApprovalStatusBlockProps {
  report: Pick<
    AbsenceReport,
    'absenceType' | 'approvalStatus' | 'approvalNote' | 'approvedByName' | 'approvedAt'
  >;
  compact?: boolean;
}

export const AbsenceApprovalStatusBlock: React.FC<AbsenceApprovalStatusBlockProps> = ({
  report,
  compact = false,
}) => {
  if (!requiresAbsenceApproval(report.absenceType)) return null;
  const status = resolveEffectiveApprovalStatus(report);
  const label = getAbsenceApprovalLabel(status, report.absenceType);

  const badgeClasses =
    status === 'approved'
      ? 'border-emerald-500/50 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
      : status === 'rejected'
      ? 'border-red-500/60 bg-red-50 dark:bg-red-950/60 text-red-800 dark:text-red-200'
      : 'border-amber-500/60 bg-amber-50 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200';

  const Icon =
    status === 'approved' ? CheckCircle2 : status === 'rejected' ? XCircle : Clock;

  return (
    <div className={compact ? 'space-y-1' : 'space-y-1.5'}>
      <div className="flex flex-wrap items-center gap-1.5">
        <span
          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] sm:text-[11px] font-extrabold whitespace-nowrap ${badgeClasses}`}
        >
          <Icon className="h-3 w-3 shrink-0" />
          <span>{label}</span>
        </span>
      </div>

      {(status === 'approved' || status === 'rejected') &&
        (report.approvedByName || report.approvedAt) && (
          <div className="text-[10px] sm:text-[11px] text-slate-600 dark:text-slate-400">
            <span>
              {status === 'approved' ? 'Disetujui' : 'Ditolak'} oleh{' '}
              <strong className="text-slate-800 dark:text-slate-200">
                {report.approvedByName || 'Atasan'}
              </strong>
            </span>
            {report.approvedAt && (
              <span className="font-mono tabular-nums">
                {' '}
                · {formatDateTimeWIB(report.approvedAt)}
              </span>
            )}
          </div>
        )}

      {report.approvalNote && report.approvalNote.trim() !== '' && (
        <div
          className={`rounded-lg border px-2.5 py-1.5 text-[11px] leading-snug ${
            status === 'rejected'
              ? 'border-red-500/45 bg-red-50/80 dark:bg-red-950/40 text-red-900 dark:text-red-200'
              : 'border-emerald-500/40 bg-emerald-50/70 dark:bg-emerald-950/35 text-emerald-900 dark:text-emerald-200'
          }`}
        >
          <span className="inline-flex items-center gap-1 font-extrabold">
            <MessageSquare className="h-3 w-3 shrink-0" />
            <span>
              {status === 'rejected' ? 'Alasan Penolakan:' : 'Catatan Atasan:'}
            </span>
          </span>{' '}
          <span>{report.approvalNote}</span>
        </div>
      )}
    </div>
  );
};

interface AbsenceApprovalModalProps {
  report: AbsenceReport | null;
  initialDecision?: 'approved' | 'rejected';
  onClose: () => void;
  onProcessed: (decision: 'approved' | 'rejected', report: AbsenceReport) => Promise<void> | void;
  onOpenPhoto?: (photo: LightboxPhoto) => void;
}

export const AbsenceApprovalModal: React.FC<AbsenceApprovalModalProps> = ({
  report,
  initialDecision = 'approved',
  onClose,
  onProcessed,
  onOpenPhoto,
}) => {
  const [decision, setDecision] = useState<'approved' | 'rejected'>(initialDecision);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    if (report) {
      setDecision(initialDecision);
      setNote(report.approvalNote || '');
      setErrorText(null);
    }
  }, [report, initialDecision]);

  if (!report) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorText(null);

    const trimmedNote = note.trim();
    if (decision === 'rejected' && trimmedNote.length < 3) {
      setErrorText('Alasan penolakan wajib diisi minimal 3 karakter agar karyawan mendapat kejelasan.');
      return;
    }

    setSubmitting(true);
    try {
      await apiFetch(`/api/absence-reports/${report.id}/approval`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          note: trimmedNote,
        }),
      });
      await onProcessed(decision, report);
      onClose();
    } catch (err: any) {
      setErrorText(err?.message || 'Gagal menyimpan keputusan persetujuan.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="absence-approval-modal-title"
    >
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] shadow-2xl">
        <div className="flex items-center justify-between gap-3 bg-[#0f172a] px-5 py-3.5 text-white border-b border-slate-800">
          <div>
            <h3
              id="absence-approval-modal-title"
              className="text-sm sm:text-base font-extrabold text-white"
            >
              Persetujuan Pengajuan {report.absenceType}
            </h3>
            <p className="text-[11px] text-amber-300">
              {report.userName || 'Karyawan'}
              {report.employeeCategory ? ` · ${report.employeeCategory}` : ''}
              {report.areaName ? ` · ${report.areaName}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white transition cursor-pointer"
            aria-label="Tutup modal persetujuan"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {/* Submission Summary */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 p-3.5 text-xs space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="rounded bg-[#0f172a] px-2 py-0.5 text-[11px] font-extrabold text-amber-400">
                {report.absenceType}
              </span>
              <span className="font-mono font-bold text-slate-800 dark:text-slate-200 tabular-nums">
                {formatDateID(report.startDate)}
                {report.endDate !== report.startDate ? ` s.d. ${formatDateID(report.endDate)}` : ''}
              </span>
            </div>
            <div className="text-slate-800 dark:text-slate-200 leading-relaxed">
              <strong className="text-slate-950 dark:text-white">Alasan Karyawan:</strong>{' '}
              {report.reason || '-'}
            </div>
            {report.fieldNotes && (
              <div className="text-[11px] text-slate-600 dark:text-slate-400 italic">
                Catatan Lapangan: {report.fieldNotes}
              </div>
            )}
            {report.photoUrl && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() =>
                    onOpenPhoto?.({
                      url: report.photoUrl,
                      title: `${report.userName || 'Karyawan'} · Bukti ${report.absenceType}`,
                      subtitle: `${formatDateID(report.startDate)} - ${formatDateID(report.endDate)}`,
                      notes: report.reason,
                    })
                  }
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-[11px] font-bold text-orange-700 dark:text-amber-300 hover:border-orange-500 transition cursor-pointer"
                >
                  <img
                    src={report.photoUrl}
                    alt="Bukti ketidakhadiran"
                    className="h-7 w-7 rounded object-cover border border-slate-200 dark:border-slate-700"
                  />
                  <span>Lihat Foto Bukti / Surat Dokter</span>
                </button>
              </div>
            )}
          </div>

          {/* Decision Selector */}
          <div>
            <label className="block text-xs font-extrabold text-slate-800 dark:text-slate-200 mb-2">
              Keputusan Persetujuan Atasan *
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setDecision('approved');
                  setErrorText(null);
                }}
                className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border-2 px-3 py-2 text-xs sm:text-sm font-extrabold transition cursor-pointer ${
                  decision === 'approved'
                    ? 'border-emerald-600 bg-emerald-600 text-white shadow-xs'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-emerald-500'
                }`}
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>Setujui</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setDecision('rejected');
                  setErrorText(null);
                }}
                className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border-2 px-3 py-2 text-xs sm:text-sm font-extrabold transition cursor-pointer ${
                  decision === 'rejected'
                    ? 'border-red-600 bg-red-600 text-white shadow-xs'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-red-500'
                }`}
              >
                <XCircle className="h-4 w-4 shrink-0" />
                <span>Tolak</span>
              </button>
            </div>
          </div>

          {/* Note / Rejection Reason */}
          <div>
            <label
              htmlFor="absence-approval-note"
              className="block text-xs font-extrabold text-slate-800 dark:text-slate-200"
            >
              {decision === 'rejected'
                ? 'Alasan Penolakan (Wajib Diisi) *'
                : 'Catatan Atasan (Opsional)'}
            </label>
            <textarea
              id="absence-approval-note"
              rows={3}
              required={decision === 'rejected'}
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={
                decision === 'rejected'
                  ? 'Contoh: Mohon lampirkan surat dokter resmi atau konfirmasi jadwal pengganti terlebih dahulu.'
                  : 'Contoh: Disetujui, semoga lekas sembuh / serah terima tugas sudah dicatat.'
              }
              className="mt-1.5 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-orange-500 focus:outline-none"
            />
          </div>

          {errorText && (
            <div className="rounded-xl border border-red-500/60 bg-red-50 dark:bg-red-950/50 px-3 py-2 text-xs font-bold text-red-800 dark:text-red-200">
              {errorText}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-extrabold text-white shadow-xs transition disabled:opacity-60 cursor-pointer ${
                decision === 'rejected'
                  ? 'bg-red-600 hover:bg-red-700'
                  : 'bg-emerald-600 hover:bg-emerald-700'
              }`}
            >
              {decision === 'rejected' ? (
                <XCircle className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              )}
              <span>
                {submitting
                  ? 'Menyimpan...'
                  : decision === 'rejected'
                  ? 'Konfirmasi Tolak'
                  : 'Konfirmasi Setujui'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
