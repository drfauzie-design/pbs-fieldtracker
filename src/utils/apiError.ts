export class ApiError extends Error {
  status: number;
  code?: string;
  details?: unknown;
  hint?: string;

  constructor(
    message: string,
    status: number,
    meta?: { code?: string; details?: unknown; hint?: string }
  ) {
    super(message);
    this.status = status;
    this.name = 'ApiError';
    if (meta?.code) this.code = meta.code;
    if (meta?.details !== undefined) this.details = meta.details;
    if (meta?.hint) this.hint = meta.hint;
  }
}

export function extractHttpStatus(err: unknown): number {
  if (!err || typeof err !== 'object') return 0;
  const anyErr = err as Record<string, any>;
  const raw = anyErr.status ?? anyErr.statusCode ?? anyErr.httpStatus ?? 0;
  const num = Number(raw);
  return Number.isFinite(num) && num >= 100 && num <= 599 ? Math.trunc(num) : 0;
}

export function isNetworkOrTimeoutError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (!err) return false;
  const anyErr = err as Record<string, any>;
  if (extractHttpStatus(anyErr) > 0) return false;

  const code = String(anyErr?.code || '').trim().toUpperCase();
  // PostgREST / PostgreSQL error codes are server-side HTTP responses, never network drops
  if (code && (/^PGRST\d+/i.test(code) || /^[0-9A-Z]{5}$/.test(code))) {
    return false;
  }

  const name = String(anyErr?.name || '').toLowerCase();
  const msg = String(anyErr?.message || anyErr || '').toLowerCase();
  if (name === 'aborterror' || name === 'timeouterror') return true;
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('fetch failed') ||
    msg.includes('err_network') ||
    msg.includes('econnreset') ||
    msg.includes('econnrefused') ||
    msg.includes('etimedout') ||
    msg.includes('timeout') ||
    msg.includes('offline')
  );
}

export function isHttp4xxError(err: unknown): boolean {
  const status = extractHttpStatus(err);
  return status >= 400 && status < 500;
}

export function shouldTreatAsOfflineError(err: unknown): boolean {
  const status = extractHttpStatus(err);
  if (status >= 400 && status < 500) return false;
  if (status >= 500) return false;
  return isNetworkOrTimeoutError(err);
}

export function toSupabaseHttpStatus(err: unknown, fallbackStatus = 400): number {
  const explicit = extractHttpStatus(err);
  if (explicit >= 400) return explicit;
  const anyErr = (err || {}) as Record<string, any>;
  const code = String(anyErr?.code || '').trim().toUpperCase();
  const msg = String(anyErr?.message || '').toLowerCase();
  if (code === 'PGRST205' || code === '42P01' || msg.includes('not found')) return 404;
  if (code === '42501' || msg.includes('permission denied') || msg.includes('row-level security')) {
    return 403;
  }
  if (code === 'PGRST301' || msg.includes('jwt') || msg.includes('unauthorized')) return 401;
  if (code === '23505' || msg.includes('duplicate')) return 409;
  return fallbackStatus;
}
