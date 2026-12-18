import { getSupabaseClient } from './supabaseClient';
import { ApiError, isNetworkOrTimeoutError, toSupabaseHttpStatus } from '../utils/apiError';

export type PhotoStorageProvider = 'r2' | 'supabase';

export interface UploadedPhotoDescriptor {
  storagePath: string;
  publicUrl: string;
  provider: PhotoStorageProvider;
  /** Value recommended for single-column photo_filename fields (relative path for Supabase, public URL for R2) */
  dbFilename: string;
}

export interface StorageDeleteResult {
  attemptedCount: number;
  supabaseRemovedCount: number;
  r2RemovedCount: number;
  warnings: string[];
}

function getEnvString(key: 'VITE_R2_UPLOAD_URL' | 'VITE_R2_DELETE_URL' | 'VITE_R2_PUBLIC_BASE_URL'): string {
  const env = (import.meta as any)?.env || {};
  return String(env[key] || '').trim();
}

function sanitizeEndpointUrl(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // Invalid URL ignored safely
  }
  return '';
}

function isSafeHttpUrl(raw: string): boolean {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function sanitizeStorageKey(raw: string): string | null {
  let candidate = String(raw || '').trim();
  if (!candidate || candidate.startsWith('data:')) return null;
  candidate = candidate.replace(/^r2:/i, '').replace(/^\/+/, '');
  if (
    !candidate ||
    candidate.includes('..') ||
    candidate.includes('\\') ||
    candidate.startsWith('/') ||
    /[\u0000-\u001f]/.test(candidate)
  ) {
    return null;
  }
  return candidate;
}

export function getR2Config(): {
  uploadUrl: string;
  deleteUrl: string;
  publicBaseUrl: string;
} {
  const uploadUrl = sanitizeEndpointUrl(getEnvString('VITE_R2_UPLOAD_URL'));
  const deleteUrl = sanitizeEndpointUrl(getEnvString('VITE_R2_DELETE_URL'));
  const rawPublic = sanitizeEndpointUrl(getEnvString('VITE_R2_PUBLIC_BASE_URL'));
  const publicBaseUrl = rawPublic ? rawPublic.replace(/\/+$/, '') : '';
  return { uploadUrl, deleteUrl, publicBaseUrl };
}

export function getActivePhotoStorageProvider(): PhotoStorageProvider {
  return getR2Config().uploadUrl ? 'r2' : 'supabase';
}

async function getCurrentSessionAccessToken(): Promise<string | null> {
  try {
    const supabase = getSupabaseClient();
    const { data } = await supabase.auth.getSession();
    return data?.session?.access_token || null;
  } catch {
    return null;
  }
}

export function getJakartaDateKey(dateInput: Date | string = new Date()): string {
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (Number.isNaN(d.getTime())) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
  }
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(d);
}

export function normalizePhone(raw: string): string {
  let digits = String(raw || '').replace(/\D+/g, '');
  if (digits.startsWith('62') && digits.length >= 10) {
    digits = '0' + digits.slice(2);
  }
  return digits;
}

export function phoneToDummyEmail(rawPhone: string): string {
  const normalized = normalizePhone(rawPhone);
  if (!normalized || normalized.length < 8) {
    throw new Error('Nomor HP tidak valid (minimal 8 digit angka).');
  }
  return `${normalized}@app.local`;
}

export function sanitizeSpreadsheetCell(value: string): string {
  const s = String(value || '');
  if (s !== '-' && /^[=+\-@\t\r]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

export function formatDateKeyIndo(dateKey: string): string {
  if (!dateKey || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return dateKey || '-';
  const [y, m, d] = dateKey.split('-');
  return `${d}/${m}/${y}`;
}

export function formatTimeWibClient(iso: string | null | undefined): string {
  if (!iso) return '-';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '-';
  return `${new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(dt)} WIB`;
}

export function gramsToKg(grams: number): number {
  if (!Number.isFinite(grams) || grams <= 0) return 0;
  return Math.round((grams / 1000) * 1000) / 1000;
}

export function gramsToTons(grams: number): number {
  if (!Number.isFinite(grams) || grams <= 0) return 0;
  return Math.round((grams / 1_000_000) * 10000) / 10000;
}

function decodeImageDataUrl(dataUrl: string): {
  bytes: Uint8Array;
  ext: 'jpg' | 'png' | 'webp';
  contentType: string;
} {
  const match = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/i.exec(
    String(dataUrl || '').trim()
  );
  if (!match) {
    throw new Error('Format foto tidak valid. Wajib menggunakan foto dari kamera.');
  }
  const subtype = match[1].toLowerCase();
  const ext: 'jpg' | 'png' | 'webp' =
    subtype === 'png' ? 'png' : subtype === 'webp' ? 'webp' : 'jpg';
  const contentType = `image/${ext === 'jpg' ? 'jpeg' : ext}`;

  const binString = atob(match[2]);
  const len = binString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binString.charCodeAt(i);
  }
  if (bytes.length === 0 || bytes.length > 5 * 1024 * 1024) {
    throw new Error('Ukuran foto melebihi batas maksimal 5MB.');
  }
  return { bytes, ext, contentType };
}

async function uploadToCloudflareR2Endpoint(
  uploadUrl: string,
  publicBaseUrl: string,
  bytes: Uint8Array,
  storagePath: string,
  folder: string,
  contentType: string
): Promise<UploadedPhotoDescriptor> {
  const formData = new FormData();
  const filename = storagePath.split('/').pop() || 'photo.jpg';
  const blobBytes = new Uint8Array(bytes.byteLength);
  blobBytes.set(bytes);
  const blob = new Blob([blobBytes], { type: contentType });
  formData.append('file', blob, filename);
  formData.append('key', storagePath);
  formData.append('folder', folder);
  formData.append('contentType', contentType);

  const headers: Record<string, string> = {};
  const accessToken = await getCurrentSessionAccessToken();
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const res = await fetch(uploadUrl, {
    method: 'POST',
    headers,
    body: formData,
  });

  if (!res.ok) {
    let errDetail = '';
    try {
      const errJson = await res.json();
      errDetail = errJson?.error || errJson?.message || '';
    } catch {
      errDetail = await res.text().catch(() => '');
    }
    const msg = errDetail
      ? `Gagal mengunggah foto ke Cloudflare R2 (${res.status}): ${errDetail}`
      : `Gagal mengunggah foto ke Cloudflare R2 (HTTP ${res.status}).`;
    console.error('[R2 Upload] HTTP error:', { status: res.status, uploadUrl, detail: errDetail });
    throw new ApiError(msg, res.status);
  }

  let payload: any = null;
  try {
    payload = await res.json();
  } catch {
    throw new ApiError('Respon endpoint upload Cloudflare R2 tidak valid (bukan JSON).', 502);
  }

  const rawReturnedKey = String(
    payload?.storagePath || payload?.key || payload?.path || storagePath
  ).trim();
  const finalKey = sanitizeStorageKey(rawReturnedKey) || storagePath;

  let publicUrl = String(payload?.publicUrl || payload?.url || '').trim();
  if (!publicUrl && publicBaseUrl) {
    publicUrl = `${publicBaseUrl}/${finalKey}`;
  }
  if (!isSafeHttpUrl(publicUrl)) {
    throw new ApiError(
      'Endpoint Cloudflare R2 tidak mengembalikan URL publik foto yang valid (periksa respon endpoint atau VITE_R2_PUBLIC_BASE_URL).',
      502
    );
  }

  return {
    storagePath: finalKey,
    publicUrl,
    provider: 'r2',
    dbFilename: publicUrl,
  };
}

/**
 * Uploads a compressed image data URL to Cloudflare R2 (when VITE_R2_UPLOAD_URL is configured)
 * or falls back safely to Supabase Storage bucket 'photos'.
 * Never requires or embeds R2 Secret Access Keys in frontend code.
 */
export async function uploadDataUrlWithPublicUrl(
  dataUrl: string,
  folder = 'visit-photos'
): Promise<UploadedPhotoDescriptor> {
  const { bytes, ext, contentType } = decodeImageDataUrl(dataUrl);
  const safeFolder = String(folder || 'visit-photos')
    .replace(/[^a-zA-Z0-9/_-]/g, '')
    .replace(/^\/+|\/+$/g, '') || 'visit-photos';

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const rand = Math.random().toString(16).slice(2, 10);
  const storagePath = `${safeFolder}/photo_${stamp}_${rand}.${ext}`;

  const r2 = getR2Config();
  if (r2.uploadUrl) {
    return uploadToCloudflareR2Endpoint(
      r2.uploadUrl,
      r2.publicBaseUrl,
      bytes,
      storagePath,
      safeFolder,
      contentType
    );
  }

  // Safe default fallback: Supabase Storage bucket 'photos'
  const supabase = getSupabaseClient();
  const { error } = await supabase.storage.from('photos').upload(storagePath, bytes, {
    contentType,
    cacheControl: '3600',
    upsert: false,
  });
  if (error) {
    if (isNetworkOrTimeoutError(error)) {
      throw error;
    }
    const status = toSupabaseHttpStatus(error, 400);
    console.error('[Supabase Storage] Upload error:', {
      status,
      message: error.message,
      error,
    });
    throw new ApiError(error.message || 'Gagal mengunggah foto ke Storage Supabase.', status);
  }

  const { data: pubData } = supabase.storage.from('photos').getPublicUrl(storagePath);
  const publicUrl = pubData?.publicUrl ? String(pubData.publicUrl).trim() : '';
  if (!isSafeHttpUrl(publicUrl)) {
    throw new ApiError('Gagal mendapatkan URL publik foto dari bucket Storage "photos".', 500);
  }

  return {
    storagePath,
    publicUrl,
    provider: 'supabase',
    dbFilename: storagePath,
  };
}

export async function uploadDataUrlToStorage(
  dataUrl: string,
  folder = 'visit-photos'
): Promise<string> {
  const uploaded = await uploadDataUrlWithPublicUrl(dataUrl, folder);
  return uploaded.dbFilename;
}

interface ParsedDeleteTarget {
  supabaseKey: string | null;
  r2Key: string | null;
  r2Url: string | null;
}

function parseStorageDeleteTarget(rawValue: unknown, r2PublicBaseUrl: string): ParsedDeleteTarget {
  const s = String(rawValue || '').trim();
  if (!s || s.startsWith('data:')) {
    return { supabaseKey: null, r2Key: null, r2Url: null };
  }

  // Case 1: Full HTTP(S) URL
  if (/^https?:\/\//i.test(s)) {
    const supabaseMarker = '/storage/v1/object/public/photos/';
    const supaIdx = s.indexOf(supabaseMarker);
    if (supaIdx >= 0) {
      let key = s.slice(supaIdx + supabaseMarker.length).split('?')[0].split('#')[0];
      try {
        key = decodeURIComponent(key);
      } catch {
        // Keep raw decoded fallback
      }
      return { supabaseKey: sanitizeStorageKey(key), r2Key: null, r2Url: null };
    }

    // Non-Supabase HTTP(S) URL (e.g., Cloudflare R2 public URL / custom CDN domain)
    let r2KeyCandidate = '';
    if (r2PublicBaseUrl && s.startsWith(`${r2PublicBaseUrl}/`)) {
      r2KeyCandidate = s.slice(r2PublicBaseUrl.length + 1).split('?')[0].split('#')[0];
    } else {
      try {
        const parsed = new URL(s);
        r2KeyCandidate = parsed.pathname.replace(/^\/+/, '');
      } catch {
        r2KeyCandidate = '';
      }
    }
    try {
      r2KeyCandidate = decodeURIComponent(r2KeyCandidate);
    } catch {
      // Keep raw
    }
    const cleanKey = sanitizeStorageKey(r2KeyCandidate);
    return {
      supabaseKey: null,
      r2Key: cleanKey,
      r2Url: isSafeHttpUrl(s) ? s.split('?')[0].split('#')[0] : null,
    };
  }

  // Case 2: Explicit r2: prefix
  if (/^r2:/i.test(s)) {
    return { supabaseKey: null, r2Key: sanitizeStorageKey(s), r2Url: null };
  }

  // Case 3: Relative object key (could exist in Supabase Storage or R2 if R2 delete endpoint is configured)
  const cleanKey = sanitizeStorageKey(s);
  return {
    supabaseKey: cleanKey,
    r2Key: cleanKey,
    r2Url: cleanKey && r2PublicBaseUrl ? `${r2PublicBaseUrl}/${cleanKey}` : null,
  };
}

/**
 * Deletes photo objects from whichever backing bucket holds them (Cloudflare R2 via VITE_R2_DELETE_URL
 * and/or Supabase Storage bucket 'photos'). Tolerates already-missing objects (404) and logs warnings
 * cleanly without blocking database/state cleanup.
 */
export async function deletePhotoObjectsFromStorage(
  supabase: any,
  rawValues: unknown[]
): Promise<StorageDeleteResult> {
  const r2 = getR2Config();
  const supabaseKeySet = new Set<string>();
  const r2KeySet = new Set<string>();
  const r2UrlSet = new Set<string>();

  for (const val of rawValues) {
    const target = parseStorageDeleteTarget(val, r2.publicBaseUrl);
    if (target.supabaseKey) supabaseKeySet.add(target.supabaseKey);
    if (r2.deleteUrl) {
      if (target.r2Key) r2KeySet.add(target.r2Key);
      if (target.r2Url) r2UrlSet.add(target.r2Url);
    }
  }

  const supabaseKeys = Array.from(supabaseKeySet);
  const r2Keys = Array.from(r2KeySet);
  const r2Urls = Array.from(r2UrlSet);
  const warnings: string[] = [];
  let supabaseRemovedCount = 0;
  let r2RemovedCount = 0;

  // 1. Delete from Supabase Storage 'photos' bucket
  for (let i = 0; i < supabaseKeys.length; i += 100) {
    const chunk = supabaseKeys.slice(i, i + 100);
    try {
      const { error } = await supabase.storage.from('photos').remove(chunk);
      if (error) {
        const msg = String(error.message || '');
        if (!/not\s*found|404/i.test(msg)) {
          warnings.push(`Supabase Storage: ${msg}`);
          console.warn('[StorageCleanup] Gagal menghapus sebagian file di Supabase Storage:', msg);
        }
      } else {
        supabaseRemovedCount += chunk.length;
      }
    } catch (err: any) {
      const msg = String(err?.message || 'error jaringan');
      warnings.push(`Supabase Storage: ${msg}`);
      console.warn('[StorageCleanup] Pengecualian saat menghapus file di Supabase Storage:', msg);
    }
  }

  // 2. Delete from Cloudflare R2 via configured backend/worker endpoint
  if (r2.deleteUrl && (r2Keys.length > 0 || r2Urls.length > 0)) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const accessToken = await getCurrentSessionAccessToken();
    if (accessToken) {
      headers.Authorization = `Bearer ${accessToken}`;
    }

    for (let i = 0; i < Math.max(r2Keys.length, 1); i += 50) {
      const keyChunk = r2Keys.slice(i, i + 50);
      const urlChunk = r2Urls.slice(i, i + 50);
      if (keyChunk.length === 0 && urlChunk.length === 0) break;

      const bodyJson = JSON.stringify({
        keys: keyChunk,
        key: keyChunk[0] || undefined,
        urls: urlChunk,
      });

      try {
        let res = await fetch(r2.deleteUrl, {
          method: 'POST',
          headers,
          body: bodyJson,
        });
        if (res.status === 405) {
          res = await fetch(r2.deleteUrl, {
            method: 'DELETE',
            headers,
            body: bodyJson,
          });
        }
        if (res.ok || res.status === 404) {
          r2RemovedCount += keyChunk.length || urlChunk.length;
        } else {
          const detail = await res.text().catch(() => '');
          const msg = `Cloudflare R2 (HTTP ${res.status})${detail ? `: ${detail.slice(0, 140)}` : ''}`;
          warnings.push(msg);
          console.warn('[StorageCleanup] Gagal menghapus objek di R2:', msg);
        }
      } catch (err: any) {
        const msg = `Cloudflare R2: ${String(err?.message || 'endpoint tidak terjangkau')}`;
        warnings.push(msg);
        console.warn('[StorageCleanup] Pengecualian saat menghapus objek di R2:', msg);
      }
    }
  }

  return {
    attemptedCount: Math.max(supabaseKeys.length, r2Keys.length, r2Urls.length),
    supabaseRemovedCount,
    r2RemovedCount,
    warnings,
  };
}

export function resolveStorageUrl(pathOrFilename: string): string {
  if (!pathOrFilename) return '';
  const trimmed = String(pathOrFilename).trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('data:')) {
    return trimmed;
  }
  if (/^javascript:/i.test(trimmed)) {
    return '';
  }

  const r2 = getR2Config();
  if (/^r2:/i.test(trimmed)) {
    const cleanKey = sanitizeStorageKey(trimmed);
    if (!cleanKey) return '';
    if (r2.publicBaseUrl) {
      return `${r2.publicBaseUrl}/${cleanKey}`;
    }
    return cleanKey;
  }

  const normalized = trimmed.includes('/') ? trimmed : `visit-photos/${trimmed}`;
  try {
    const supabase = getSupabaseClient();
    const { data } = supabase.storage.from('photos').getPublicUrl(normalized);
    return data.publicUrl || '';
  } catch {
    return '';
  }
}
