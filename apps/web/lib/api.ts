'use client';

/**
 * Client HTTP côté navigateur. Toutes les requêtes passent par le proxy Next `/api/*`
 * (même origine → cookies httpOnly, pas de CORS). Un 401 déclenche un rafraîchissement
 * de session unique puis une nouvelle tentative ; sinon redirection vers /login.
 */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: { error?: string; message?: string; [k: string]: unknown },
  ) {
    super(body?.message ?? `HTTP ${status}`);
  }
}

let refreshing: Promise<boolean> | null = null;

async function refreshSession(): Promise<boolean> {
  if (!refreshing) {
    refreshing = fetch('/api/auth/refresh', { method: 'POST', credentials: 'include' })
      .then((r) => r.ok)
      .catch(() => false)
      .finally(() => setTimeout(() => (refreshing = null), 0));
  }
  return refreshing;
}

export async function api<T = unknown>(path: string, init: RequestInit & { json?: unknown } = {}, retry = true): Promise<T> {
  const { json, ...rest } = init;
  const res = await fetch(`/api${path}`, {
    ...rest,
    credentials: 'include',
    headers: { ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...(rest.headers ?? {}) },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  const browser = typeof window !== 'undefined';
  // Console plateforme : session opérateur distincte, sans rafraîchissement.
  if (path.startsWith('/platform/')) {
    if (res.status === 401 && browser && !path.startsWith('/platform/auth/login') && window.location.pathname.startsWith('/plateforme') && !window.location.pathname.startsWith('/plateforme/login')) {
      window.location.href = `/plateforme/login?next=${encodeURIComponent(window.location.pathname)}`;
    }
  } else if (res.status === 401 && retry && !path.startsWith('/auth/login')) {
    if (await refreshSession()) return api<T>(path, init, false);
    if (browser && !window.location.pathname.startsWith('/login')) {
      window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
    }
  }
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Cabinet suspendu, en attente, résilié ou session d'un autre cabinet : retour à l'écran de connexion.
    const code = typeof body?.error === 'string' ? body.error : '';
    if (browser && code.startsWith('TENANT_') && res.status !== 402 && !path.startsWith('/auth/login') && !path.startsWith('/platform/') && !window.location.pathname.startsWith('/login')) {
      window.location.href = `/login?raison=${encodeURIComponent(code)}`;
    }
    throw new ApiError(res.status, body);
  }
  return body as T;
}

export const qs = (params: Record<string, string | number | boolean | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};
