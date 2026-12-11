import { handleSupabaseApiRequest } from '../services/supabaseApi';
import { ApiError } from './apiError';

let memoryAuthToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryAuthToken = token;
}

export function getAuthToken(): string | null {
  return memoryAuthToken;
}

export { ApiError };

export async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  return handleSupabaseApiRequest<T>(url, options, memoryAuthToken);
}
