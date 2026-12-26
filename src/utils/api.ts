import { User } from '../types';
import { handleSupabaseApiRequest } from '../services/supabaseApi';
import {
  ApiError,
  extractHttpStatus,
  isNetworkOrTimeoutError,
  toSupabaseHttpStatus,
} from './apiError';

const AUTH_TOKEN_STORAGE_KEY = 'pbs_auth_token_v1';
const AUTH_USER_STORAGE_KEY = 'pbs_auth_user_v1';

function readStorageItem(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorageItem(key: string, value: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (value === null) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // ignore storage quota / privacy mode failures
  }
}

let memoryAuthToken: string | null = readStorageItem(AUTH_TOKEN_STORAGE_KEY);

export function setAuthToken(token: string | null): void {
  const clean = token && token.trim() ? token.trim() : null;
  memoryAuthToken = clean;
  writeStorageItem(AUTH_TOKEN_STORAGE_KEY, clean);
}

export function getAuthToken(): string | null {
  if (!memoryAuthToken) {
    memoryAuthToken = readStorageItem(AUTH_TOKEN_STORAGE_KEY);
  }
  return memoryAuthToken;
}

export function getStoredAuthUser(): User | null {
  const raw = readStorageItem(AUTH_USER_STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as User;
    if (parsed && typeof parsed === 'object' && parsed.id) {
      return parsed;
    }
  } catch {
    // ignore corrupted cache
  }
  return null;
}

export function setStoredAuthUser(user: User | null): void {
  if (!user) {
    writeStorageItem(AUTH_USER_STORAGE_KEY, null);
    return;
  }
  try {
    writeStorageItem(AUTH_USER_STORAGE_KEY, JSON.stringify(user));
  } catch {
    // ignore storage write failures
  }
}

export function clearStoredAuthSession(): void {
  memoryAuthToken = null;
  writeStorageItem(AUTH_TOKEN_STORAGE_KEY, null);
  writeStorageItem(AUTH_USER_STORAGE_KEY, null);
}

export { ApiError };

export async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  try {
    return await handleSupabaseApiRequest<T>(url, options, memoryAuthToken);
  } catch (err: any) {
    const existingStatus = extractHttpStatus(err);
    if (existingStatus > 0) {
      if (existingStatus >= 400) {
        console.error(`[API ${method} ${url}] HTTP ${existingStatus}:`, {
          message: err?.message,
          code: err?.code,
          details: err?.details,
          hint: err?.hint,
        });
      }
      throw err;
    }

    if (isNetworkOrTimeoutError(err)) {
      throw err;
    }

    // Normalize non-network errors (e.g. raw PostgREST/Storage errors) to ApiError with HTTP status
    // so HTTP 4xx/5xx failures are never misclassified as offline queue errors.
    const normalizedStatus = toSupabaseHttpStatus(err, 400);
    console.error(`[API ${method} ${url}] HTTP ${normalizedStatus}:`, {
      message: err?.message,
      code: err?.code,
      details: err?.details,
      hint: err?.hint,
      raw: err,
    });
    throw new ApiError(err?.message || 'Permintaan gagal diproses oleh server.', normalizedStatus, {
      code: err?.code,
      details: err?.details,
      hint: err?.hint,
    });
  }
}
