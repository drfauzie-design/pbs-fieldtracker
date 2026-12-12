import { getSupabaseClient } from './supabaseClient';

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

export async function uploadDataUrlWithPublicUrl(
  dataUrl: string,
  folder = 'visit-photos'
): Promise<{ storagePath: string; publicUrl: string }> {
  const match = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/i.exec(
    String(dataUrl || '').trim()
  );
  if (!match) {
    throw new Error('Format foto tidak valid. Wajib menggunakan foto dari kamera.');
  }
  const subtype = match[1].toLowerCase();
  const ext = subtype === 'png' ? 'png' : subtype === 'webp' ? 'webp' : 'jpg';
  const binString = atob(match[2]);
  const len = binString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binString.charCodeAt(i);
  }
  if (bytes.length === 0 || bytes.length > 5 * 1024 * 1024) {
    throw new Error('Ukuran foto melebihi batas maksimal 5MB.');
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const rand = Math.random().toString(16).slice(2, 10);
  const storagePath = `${folder}/photo_${stamp}_${rand}.${ext}`;

  const supabase = getSupabaseClient();
  const { error } = await supabase.storage.from('photos').upload(storagePath, bytes, {
    contentType: `image/${ext === 'jpg' ? 'jpeg' : ext}`,
    cacheControl: '3600',
    upsert: false,
  });
  if (error) {
    throw new Error(error.message || 'Gagal mengunggah foto ke Storage Supabase.');
  }

  const { data: pubData } = supabase.storage.from('photos').getPublicUrl(storagePath);
  const publicUrl = pubData?.publicUrl ? String(pubData.publicUrl).trim() : '';
  if (!publicUrl || !/^https?:\/\//i.test(publicUrl)) {
    throw new Error('Gagal mendapatkan URL publik foto dari bucket Storage "photos".');
  }

  return { storagePath, publicUrl };
}

export async function uploadDataUrlToStorage(dataUrl: string, folder = 'visit-photos'): Promise<string> {
  const { storagePath } = await uploadDataUrlWithPublicUrl(dataUrl, folder);
  return storagePath;
}

export function resolveStorageUrl(pathOrFilename: string): string {
  if (!pathOrFilename) return '';
  const trimmed = String(pathOrFilename).trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('data:')) {
    return trimmed;
  }
  const normalized = trimmed.includes('/') ? trimmed : `visit-photos/${trimmed}`;
  const supabase = getSupabaseClient();
  const { data } = supabase.storage.from('photos').getPublicUrl(normalized);
  return data.publicUrl;
}
