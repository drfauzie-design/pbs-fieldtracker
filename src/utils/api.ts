import { handleSupabaseApiRequest } from '../services/supabaseApi';
import {
  ApiError,
  extractHttpStatus,
  isNetworkOrTimeoutError,
  toSupabaseHttpStatus,
} from './apiError';

let memoryAuthToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryAuthToken = token;
}

export function getAuthToken(): string | null {
  return memoryAuthToken;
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
