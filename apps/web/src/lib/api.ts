/** Thin, typed API client with retries for idempotent calls. */
import { auth } from './auth';

export const API_BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
  /** Network problems and server hiccups are worth retrying; validation errors are not. */
  get retryable() {
    return this.status === 0 || this.status >= 500 || this.code === 'in_progress' || this.status === 429;
  }
}

interface Opts {
  auth?: boolean;
  retries?: number;
  signal?: AbortSignal;
  token?: string | null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function request<T>(method: string, path: string, body?: unknown, opts: Opts = {}): Promise<T> {
  const retries = opts.retries ?? (method === 'GET' ? 2 : 0);
  let attempt = 0;
  for (;;) {
    try {
      return await once<T>(method, path, body, opts);
    } catch (e) {
      const err = e as ApiError;
      if (attempt >= retries || !(err instanceof ApiError) || !err.retryable || opts.signal?.aborted) throw err;
      attempt++;
      await sleep(Math.min(4000, 400 * 2 ** attempt) + Math.random() * 200);
    }
  }
}

async function once<T>(method: string, path: string, body: unknown, opts: Opts): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (opts.auth !== false) {
    const token = opts.token !== undefined ? opts.token : await auth.getToken();
    if (token) headers.authorization = `Bearer ${token}`;
  }
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: opts.signal });
  } catch {
    throw new ApiError(0, 'network', navigator.onLine ? 'Could not reach the game server.' : 'You appear to be offline.');
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const e = (data as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error;
    throw new ApiError(res.status, e?.code ?? 'http_error', e?.message ?? `Request failed (${res.status})`, e?.details);
  }
  return data as T;
}

export const api = {
  get: <T>(path: string, opts?: Opts) => request<T>('GET', path, undefined, opts),
  post: <T>(path: string, body?: unknown, opts?: Opts) => request<T>('POST', path, body ?? {}, opts),
  patch: <T>(path: string, body: unknown, opts?: Opts) => request<T>('PATCH', path, body, opts),
  put: <T>(path: string, body: unknown, opts?: Opts) => request<T>('PUT', path, body, opts),
  del: <T>(path: string, body?: unknown, opts?: Opts) => request<T>('DELETE', path, body, opts),
};

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return 'Something went wrong';
}
