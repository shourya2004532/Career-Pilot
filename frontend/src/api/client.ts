const BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, '') || '/api';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: { path: string; message: string }[] = [],
    readonly reasons: string[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

let onSignedOut: () => void = () => undefined;
export const setSignedOutHandler = (fn: () => void) => { onSignedOut = fn; };

/** One refresh at a time. Parallel requests that got a 401 wait for the same one. */
let refreshing: Promise<boolean> | null = null;
export function refreshSession(): Promise<boolean> {
  refreshing ??= fetch(`${BASE}/auth/refresh`, { method: 'POST', credentials: 'include' })
    .then((r) => r.ok, () => false)
    .finally(() => { refreshing = null; });
  return refreshing;
}

async function send(method: string, path: string, body?: unknown): Promise<Response> {
  const form = body instanceof FormData;
  const request = () => fetch(`${BASE}${path}`, {
    method, credentials: 'include',
    headers: body === undefined || form ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : form ? body : JSON.stringify(body),
  });
  let res: Response;
  try {
    res = await request();
    if (res.status === 401 && !path.startsWith('/auth/login')) {
      // Another tab may have refreshed a moment ago, so the request is tried again in either case.
      const refreshed = await refreshSession();
      res = await request();
      if (res.status === 401 && !refreshed) onSignedOut();
    }
  } catch {
    throw new ApiError(0, 'OFFLINE', 'The server cannot be reached. Check your connection and try again.');
  }
  if (res.ok) return res;
  const data = (await res.json().catch(() => null)) as { code?: string; message?: string; fields?: { path: string; message: string }[]; reasons?: string[] } | null;
  throw new ApiError(res.status, data?.code ?? 'ERROR', data?.message ?? `The server answered with an error (${res.status}).`, data?.fields, data?.reasons);
}

const json = async <T>(res: Response): Promise<T> => (res.status === 204 ? (undefined as T) : ((await res.json()) as T));

export const api = {
  get: async <T>(path: string) => json<T>(await send('GET', path)),
  post: async <T = void>(path: string, body: unknown = {}) => json<T>(await send('POST', path, body)),
  put: async <T = void>(path: string, body: unknown = {}) => json<T>(await send('PUT', path, body)),
  patch: async <T = void>(path: string, body: unknown = {}) => json<T>(await send('PATCH', path, body)),
  delete: async (path: string) => json<void>(await send('DELETE', path)),
  /** Files are private, so they are fetched with the session and shown from memory. */
  blob: async (path: string) => (await send('GET', path)).blob(),
};
