import type { ApiError } from '@visitflow/contracts';

export class ApiRequestError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

type Query = Record<string, string | number | boolean | undefined | null>;

function qs(q?: Query) {
  if (!q) return '';
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

async function request<T>(method: string, path: string, body?: unknown, query?: Query, raw?: Blob): Promise<T> {
  const headers: Record<string, string> = {};
  let payload: BodyInit | undefined;
  if (raw) {
    headers['content-type'] = raw.type || 'image/jpeg';
    payload = raw;
  } else if (body !== undefined) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`/api/v1${path}${qs(query)}`, { method, headers, body: payload, credentials: 'same-origin' });
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!res.ok) {
    const e = (data as ApiError | undefined)?.error;
    if (res.status === 401 && !path.startsWith('/auth/')) window.dispatchEvent(new Event('vf:unauthenticated'));
    throw new ApiRequestError(res.status, e?.code ?? 'HTTP_ERROR', e?.message ?? res.statusText, e?.details);
  }
  return data as T;
}

export const api = {
  get: <T>(path: string, query?: Query) => request<T>('GET', path, undefined, query),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body),
  upload: <T>(path: string, blob: Blob) => request<T>('POST', path, undefined, undefined, blob),
  url: (path: string, query?: Query) => `/api/v1${path}${qs(query)}`,
};

export function errorMessage(e: unknown): string {
  if (e instanceof ApiRequestError) {
    const issues = Array.isArray(e.details) ? (e.details as Array<{ path: string; message: string }>) : null;
    if (issues?.length) return issues.map((i) => (i.path ? `${i.path}: ${i.message}` : i.message)).join('; ');
    return e.message;
  }
  return e instanceof Error ? e.message : 'Something went wrong';
}
