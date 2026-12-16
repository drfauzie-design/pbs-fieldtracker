import { GpsPosition } from '../hooks/useGeolocation';
import { MyTodayResponse } from '../types';

export const DAILY_PHOTO_STANDARD_LIMIT = 16;

export interface PhotoCompressionOptions {
  /**
   * 1-based sequence number of the photo uploaded by the active employee today.
   * 1..16 -> Standard smallest mode (max 720px, stepped quality 0.55 -> 0.45 -> 0.38 -> 0.32, target ~35-60 KB)
   * 17+   -> Extra strict mode (max 600px, stepped quality 0.40 -> 0.30 -> 0.25, target ~20-35 KB)
   */
  photoNumberToday?: number;
}

export interface CompressedPhotoResult {
  dataUrl: string;
  capturedAt: string;
  byteSize: number;
  sizeKb: number;
  width: number;
  height: number;
  quality: number;
  mimeType: 'image/jpeg' | 'image/webp';
  tier: 'standard' | 'extra';
  photoNumberToday: number;
}

/**
 * Estimates decoded binary byte size from a base64 data URL.
 */
export function estimateDataUrlByteSize(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return dataUrl.length;
  const base64 = dataUrl.slice(commaIdx + 1);
  let padding = 0;
  if (base64.endsWith('==')) padding = 2;
  else if (base64.endsWith('=')) padding = 1;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

/**
 * Checks whether the current browser canvas reliably encodes WebP.
 * Primary output remains JPEG for universal compatibility across devices/ZIP exports,
 * with safe WebP fallback available only if explicitly requested.
 */
let cachedWebpSupport: boolean | null = null;
export function isCanvasWebpSupported(): boolean {
  if (cachedWebpSupport !== null) return cachedWebpSupport;
  try {
    const c = document.createElement('canvas');
    c.width = 2;
    c.height = 2;
    const out = c.toDataURL('image/webp', 0.5);
    cachedWebpSupport = out.startsWith('data:image/webp');
  } catch {
    cachedWebpSupport = false;
  }
  return cachedWebpSupport;
}

/**
 * Counts how many photos the active employee has already uploaded today (Jakarta date)
 * using the authoritative server count when available, or falling back to today's state records.
 */
export function countTodayUploadedPhotos(todayData: MyTodayResponse | null | undefined): number {
  if (!todayData) return 0;
  if (
    typeof todayData.todayUploadedPhotoCount === 'number' &&
    Number.isFinite(todayData.todayUploadedPhotoCount) &&
    todayData.todayUploadedPhotoCount >= 0
  ) {
    return Math.floor(todayData.todayUploadedPhotoCount);
  }

  const todayKey = todayData.dateKey || '';
  let count = 0;

  for (const v of todayData.visits || []) {
    if ((!todayKey || !v.dateKey || v.dateKey === todayKey) && (v.photoUrl || v.photoFilename)) {
      count += 1;
    }
  }
  for (const dr of todayData.dailyReports || []) {
    if (!todayKey || !dr.dateKey || dr.dateKey === todayKey) {
      count += Array.isArray(dr.photos) ? dr.photos.filter((p) => p?.photoUrl || p?.photoFilename).length : 0;
    }
  }
  for (const sr of todayData.salesRepReports || []) {
    if (!todayKey || !sr.dateKey || sr.dateKey === todayKey) {
      count += Array.isArray(sr.photos) ? sr.photos.filter((p) => p?.photoUrl || p?.photoFilename).length : 0;
    }
  }
  for (const cr of todayData.collectionReports || []) {
    if ((!todayKey || !cr.dateKey || cr.dateKey === todayKey) && (cr.photoUrl || cr.photoFilename)) {
      count += 1;
    }
  }
  for (const ar of todayData.absenceReports || []) {
    if ((!todayKey || !ar.dateKey || ar.dateKey === todayKey) && (ar.photoUrl || ar.photoFilename)) {
      count += 1;
    }
  }
  return count;
}

function encodeCanvasTiered(
  canvas: HTMLCanvasElement,
  tier: 'standard' | 'extra'
): { dataUrl: string; byteSize: number; quality: number; mimeType: 'image/jpeg' | 'image/webp' } {
  // Standard (1..16 photos/day): 0.55 -> 0.45 -> 0.38 -> 0.32 targeting ~35-60 KB
  // Extra strict (17+ photos/day): 0.40 -> 0.30 -> 0.25 targeting ~20-35 KB
  const qualitySteps = tier === 'extra' ? [0.4, 0.3, 0.25] : [0.55, 0.45, 0.38, 0.32];
  const targetMaxBytes = tier === 'extra' ? 35 * 1024 : 60 * 1024;
  const preferredMime: 'image/jpeg' | 'image/webp' = 'image/jpeg';

  let bestUrl = '';
  let bestBytes = Number.POSITIVE_INFINITY;
  let bestQuality = qualitySteps[0];

  for (const q of qualitySteps) {
    const encoded = canvas.toDataURL(preferredMime, q);
    const bytes = estimateDataUrlByteSize(encoded);
    bestUrl = encoded;
    bestBytes = bytes;
    bestQuality = q;
    if (bytes <= targetMaxBytes) {
      break;
    }
  }

  // If still noticeably above target on very high-detail textures and WebP is safely supported,
  // check if WebP at the final step hits the target cleanly while remaining smaller.
  if (bestBytes > targetMaxBytes * 1.15 && isCanvasWebpSupported()) {
    const finalQ = qualitySteps[qualitySteps.length - 1];
    const webpEncoded = canvas.toDataURL('image/webp', finalQ);
    const webpBytes = estimateDataUrlByteSize(webpEncoded);
    if (webpEncoded.startsWith('data:image/webp') && webpBytes < bestBytes * 0.9) {
      return {
        dataUrl: webpEncoded,
        byteSize: webpBytes,
        quality: finalQ,
        mimeType: 'image/webp',
      };
    }
  }

  return {
    dataUrl: bestUrl,
    byteSize: bestBytes,
    quality: bestQuality,
    mimeType: preferredMime,
  };
}

export function stampCanvasWithWatermark(
  source: HTMLVideoElement | HTMLImageElement,
  srcWidth: number,
  srcHeight: number,
  userName: string,
  activityLabel: string,
  gpsPosition: GpsPosition | null,
  options?: PhotoCompressionOptions
): CompressedPhotoResult {
  const photoNumberToday = Math.max(1, Math.floor(options?.photoNumberToday ?? 1));
  const tier: 'standard' | 'extra' =
    photoNumberToday > DAILY_PHOTO_STANDARD_LIMIT ? 'extra' : 'standard';

  // Constrain longest side while strictly preserving original aspect ratio:
  // - Standard (<=16 photos/day): max 720px longest side
  // - Extra strict (17+ photos/day): max 600px longest side
  const maxLongestSide = tier === 'extra' ? 600 : 720;
  const longestSide = Math.max(srcWidth, srcHeight, 1);
  const scale = longestSide > maxLongestSide ? maxLongestSide / longestSide : 1;
  const w = Math.max(1, Math.round(srcWidth * scale));
  const h = Math.max(1, Math.round(srcHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Gagal membuat kanvas gambar.');
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, w, h);

  const now = new Date();
  const iso = now.toISOString();
  const dateTimeText =
    new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(now) + ' WIB';

  const gpsText = gpsPosition
    ? `GPS: ${gpsPosition.lat.toFixed(6)}, ${gpsPosition.lng.toFixed(6)}${
        gpsPosition.accuracy !== null ? ` (±${gpsPosition.accuracy}m)` : ''
      }`
    : 'GPS: Koordinat sedang diperbarui';

  // Proportionally scaled watermark bar so text stays legible at 720px and 600px (portrait or landscape)
  const baseFontSize = Math.max(10, Math.min(16, Math.round(w * 0.024)));
  const lineGap = Math.max(4, Math.round(baseFontSize * 0.38));
  const barHeight = Math.max(58, Math.min(Math.round(h * 0.22), baseFontSize * 3 + lineGap * 4 + 14));
  ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
  ctx.fillRect(0, h - barHeight, w, barHeight);

  ctx.fillStyle = '#EA580C';
  ctx.fillRect(0, h - barHeight, w, 3);

  const padX = Math.max(10, Math.round(w * 0.028));
  const maxTextWidth = Math.max(60, w - padX * 2);

  const line1Y = h - barHeight + baseFontSize + 7;
  const line2Y = line1Y + Math.round(baseFontSize * 0.94) + lineGap;
  const line3Y = line2Y + Math.round(baseFontSize * 0.86) + lineGap;

  ctx.fillStyle = '#F59E0B';
  ctx.font = `700 ${baseFontSize}px "Plus Jakarta Sans", sans-serif`;
  ctx.fillText('CV. PANGAN BERKAH SENTOSA', padX, line1Y, maxTextWidth);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = `600 ${Math.round(baseFontSize * 0.92)}px "Plus Jakarta Sans", sans-serif`;
  ctx.fillText(`${userName} · ${activityLabel}`, padX, line2Y, maxTextWidth);

  ctx.fillStyle = '#E2E8F0';
  ctx.font = `500 ${Math.round(baseFontSize * 0.84)}px "JetBrains Mono", monospace`;
  ctx.fillText(`${dateTimeText} | ${gpsText}`, padX, line3Y, maxTextWidth);

  const encoded = encodeCanvasTiered(canvas, tier);

  return {
    dataUrl: encoded.dataUrl,
    capturedAt: iso,
    byteSize: encoded.byteSize,
    sizeKb: Math.max(1, Math.round(encoded.byteSize / 1024)),
    width: w,
    height: h,
    quality: encoded.quality,
    mimeType: encoded.mimeType,
    tier,
    photoNumberToday,
  };
}

export function stampImageFileWithWatermark(
  file: File,
  userName: string,
  activityLabel: string,
  gpsPosition: GpsPosition | null,
  options?: PhotoCompressionOptions
): Promise<CompressedPhotoResult> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Format gambar tidak valid.'));
    };
    img.onload = () => {
      try {
        const result = stampCanvasWithWatermark(
          img,
          img.naturalWidth,
          img.naturalHeight,
          userName,
          activityLabel,
          gpsPosition,
          options
        );
        URL.revokeObjectURL(objectUrl);
        resolve(result);
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err);
      }
    };
    img.src = objectUrl;
  });
}

/**
 * Compresses an uploaded image file without adding a field watermark (used for Admin form attachments).
 * Applies the same tiered size/quality constraints (max 720px standard, max 600px extra).
 */
export function compressImageFileClientSide(
  file: File,
  options?: PhotoCompressionOptions
): Promise<CompressedPhotoResult> {
  const photoNumberToday = Math.max(1, Math.floor(options?.photoNumberToday ?? 1));
  const tier: 'standard' | 'extra' =
    photoNumberToday > DAILY_PHOTO_STANDARD_LIMIT ? 'extra' : 'standard';

  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Format gambar tidak valid.'));
    };
    img.onload = () => {
      try {
        const maxLongestSide = tier === 'extra' ? 600 : 720;
        const longestSide = Math.max(img.naturalWidth, img.naturalHeight, 1);
        const scale = longestSide > maxLongestSide ? maxLongestSide / longestSide : 1;
        const w = Math.max(1, Math.round(img.naturalWidth * scale));
        const h = Math.max(1, Math.round(img.naturalHeight * scale));

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Gagal membuat kanvas gambar.');
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, w, h);

        const encoded = encodeCanvasTiered(canvas, tier);
        URL.revokeObjectURL(objectUrl);
        resolve({
          dataUrl: encoded.dataUrl,
          capturedAt: new Date().toISOString(),
          byteSize: encoded.byteSize,
          sizeKb: Math.max(1, Math.round(encoded.byteSize / 1024)),
          width: w,
          height: h,
          quality: encoded.quality,
          mimeType: encoded.mimeType,
          tier,
          photoNumberToday,
        });
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err);
      }
    };
    img.src = objectUrl;
  });
}
