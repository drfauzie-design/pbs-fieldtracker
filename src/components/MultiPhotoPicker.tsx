import React, { useRef, useState } from 'react';
import { AlertTriangle, Camera, ImagePlus, Trash2 } from 'lucide-react';
import { GpsPosition } from '../hooks/useGeolocation';
import { LightboxPhoto } from '../types';
import {
  CompressedPhotoResult,
  DAILY_PHOTO_STANDARD_LIMIT,
  stampImageFileWithWatermark,
} from '../utils/watermark';

export interface StagedPhoto {
  dataUrl: string;
  capturedAt: string;
  existingFilename?: string;
  existingId?: number;
  sizeKb?: number;
  compressionTier?: 'standard' | 'extra';
  photoNumberToday?: number;
}

interface MultiPhotoPickerProps {
  label: string;
  helperText?: string;
  photos: StagedPhoto[];
  onChange: (next: StagedPhoto[]) => void;
  maxPhotos?: number;
  userName: string;
  activityLabel: string;
  gpsPosition: GpsPosition | null;
  /** Number of photos already uploaded today by the active employee (excluding newly staged photos in this picker). */
  existingPhotoCountToday?: number;
  onExtraCompressionTriggered?: (firstExtraPhotoNumber: number, lastSizeKb: number) => void;
  onOpenCamera: () => void;
  onOpenPhoto?: (photo: LightboxPhoto) => void;
}

export const MultiPhotoPicker: React.FC<MultiPhotoPickerProps> = ({
  label,
  helperText,
  photos,
  onChange,
  maxPhotos = 8,
  userName,
  activityLabel,
  gpsPosition,
  existingPhotoCountToday = 0,
  onExtraCompressionTriggered,
  onOpenCamera,
  onOpenPhoto,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [processing, setProcessing] = useState(false);

  const newlyStagedCount = photos.filter((p) => !p.existingFilename).length;
  const currentEffectiveTotalToday = Math.max(0, Math.floor(existingPhotoCountToday)) + newlyStagedCount;
  const hasExtraCompressedStaged = photos.some((p) => p.compressionTier === 'extra');
  const nextWillBeExtra = currentEffectiveTotalToday >= DAILY_PHOTO_STANDARD_LIMIT;

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    const remainingSlots = Math.max(0, maxPhotos - photos.length);
    const chosen = files.slice(0, remainingSlots);
    if (chosen.length === 0) return;

    setProcessing(true);
    try {
      const stamped: StagedPhoto[] = [];
      let firstExtraNum: number | null = null;
      let lastExtraKb = 0;

      for (let i = 0; i < chosen.length; i++) {
        const file = chosen[i];
        const photoNumberToday = currentEffectiveTotalToday + i + 1;
        const res: CompressedPhotoResult = await stampImageFileWithWatermark(
          file,
          userName,
          activityLabel,
          gpsPosition,
          { photoNumberToday }
        );
        if (res.tier === 'extra') {
          if (firstExtraNum === null) firstExtraNum = res.photoNumberToday;
          lastExtraKb = res.sizeKb;
        }
        stamped.push({
          dataUrl: res.dataUrl,
          capturedAt: res.capturedAt,
          sizeKb: res.sizeKb,
          compressionTier: res.tier,
          photoNumberToday: res.photoNumberToday,
        });
      }
      onChange([...photos, ...stamped]);
      if (firstExtraNum !== null) {
        onExtraCompressionTriggered?.(firstExtraNum, lastExtraKb);
      }
    } catch {
      // Ignore invalid image file
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="w-full max-w-full min-w-0 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <label className="block text-sm font-bold text-slate-900">
          {label}{' '}
          <span className="font-mono text-xs font-semibold text-slate-500">
            ({photos.length}/{maxPhotos})
          </span>
        </label>
        {helperText && <span className="text-xs text-slate-600">{helperText}</span>}
      </div>

      {/* Extra Compression Notice when employee exceeds 16 photos/day */}
      {(nextWillBeExtra || hasExtraCompressedStaged) && (
        <div className="compression-extra-banner flex items-start gap-2 rounded-xl border border-amber-500 bg-amber-50 px-3 py-2 text-[11px] sm:text-xs font-semibold text-amber-950">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <span>
            {hasExtraCompressedStaged
              ? `Kompresi ekstra aktif untuk foto ke-${DAILY_PHOTO_STANDARD_LIMIT + 1}+ hari ini (maks 600px, ~20–35 KB) agar kuota penyimpanan tetap hemat.`
              : `Anda sudah mencapai ${currentEffectiveTotalToday} foto hari ini. Foto berikutnya (ke-${currentEffectiveTotalToday + 1}+) akan otomatis dikompresi ekstra (maks 600px, ~20–35 KB).`}
          </span>
        </div>
      )}

      {photos.length > 0 && (
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
          {photos.map((p, idx) => (
            <div
              key={`${p.capturedAt}_${idx}`}
              className="group relative aspect-square overflow-hidden rounded-xl border border-slate-300 bg-slate-950"
            >
              <button
                type="button"
                onClick={() =>
                  onOpenPhoto?.({
                    url: p.dataUrl,
                    title: `${userName} · ${activityLabel}`,
                    subtitle: `Foto #${idx + 1}${p.sizeKb ? ` · ${p.sizeKb} KB` : ''}`,
                    lat: gpsPosition?.lat,
                    lng: gpsPosition?.lng,
                  })
                }
                className="h-full w-full"
              >
                <img
                  src={p.dataUrl}
                  alt={`Lampiran foto ${idx + 1}`}
                  className="h-full w-full object-cover"
                />
              </button>
              {typeof p.sizeKb === 'number' && p.sizeKb > 0 && (
                <span
                  className={`pointer-events-none absolute bottom-1 left-1 rounded px-1.5 py-0.5 font-mono text-[9.5px] font-bold shadow-xs ${
                    p.compressionTier === 'extra'
                      ? 'bg-amber-600/95 text-white'
                      : 'bg-slate-950/85 text-slate-100'
                  }`}
                >
                  {p.sizeKb} KB{p.compressionTier === 'extra' ? ' · Ekstra' : ''}
                </span>
              )}
              <button
                type="button"
                onClick={() => onChange(photos.filter((_, i) => i !== idx))}
                className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-lg bg-red-600/90 text-white shadow-sm hover:bg-red-700"
                title="Hapus foto"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        onChange={handleFilesSelected}
        className="hidden"
      />

      {photos.length < maxPhotos && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full max-w-full min-w-0">
          <button
            type="button"
            onClick={onOpenCamera}
            className="flex w-full min-w-0 max-w-full min-h-[46px] items-center justify-center gap-2 rounded-xl border-2 border-dashed border-orange-400 bg-orange-50/60 px-3.5 py-2.5 text-xs sm:text-sm font-bold text-orange-800 hover:bg-orange-100/70 transition"
          >
            <Camera className="h-4 w-4 shrink-0 text-orange-600" />
            <span className="truncate">Ambil Foto Kamera</span>
          </button>
          <button
            type="button"
            disabled={processing}
            onClick={() => fileInputRef.current?.click()}
            className="flex w-full min-w-0 max-w-full min-h-[46px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-xs sm:text-sm font-bold text-slate-800 hover:bg-slate-100 disabled:opacity-60 transition"
          >
            <ImagePlus className="h-4 w-4 shrink-0 text-slate-700" />
            <span className="truncate">{processing ? 'Mengompresi & Stempel...' : 'Upload Multi-Foto (File)'}</span>
          </button>
        </div>
      )}
    </div>
  );
};
