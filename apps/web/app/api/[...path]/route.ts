import { NextRequest, NextResponse } from 'next/server';
import { tenantFromHost } from '@/lib/tenant';

/**
 * Proxy même-origine vers l'API ARCHIVA : relaye méthode, corps, cookies httpOnly et
 * identifiants de corrélation ; indique le cabinet déduit du sous-domaine (x-tenant) ;
 * renvoie les Set-Cookie de l'API au navigateur.
 */
const API = (process.env.API_INTERNAL_URL ?? 'http://localhost:4100').replace(/\/$/, '');
export const dynamic = 'force-dynamic';

async function proxy(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const url = `${API}/${path.join('/')}${req.nextUrl.search}`;
  const headers = new Headers();
  for (const h of ['content-type', 'cookie', 'authorization', 'x-request-id', 'x-correlation-id', 'accept', 'idempotency-key']) {
    const v = req.headers.get(h);
    if (v) headers.set(h, v);
  }
  // Le cabinet n'est jamais choisi par le client : seul le sous-domaine fait foi.
  const tenant = tenantFromHost(req.headers.get('x-forwarded-host') ?? req.headers.get('host'));
  if (tenant) headers.set('x-tenant', tenant);
  const fwd = req.headers.get('x-forwarded-for') ?? req.headers.get('x-real-ip');
  if (fwd) headers.set('x-forwarded-for', fwd);
  headers.set('user-agent', req.headers.get('user-agent') ?? 'archiva-web');

  const hasBody = !['GET', 'HEAD'].includes(req.method);
  const upstream = await fetch(url, {
    method: req.method,
    headers,
    body: hasBody ? await req.arrayBuffer() : undefined,
    redirect: 'manual',
    cache: 'no-store',
  });

  const res = new NextResponse(upstream.status === 204 ? null : upstream.body, { status: upstream.status });
  for (const [k, v] of upstream.headers) {
    if (['content-type', 'content-length', 'content-disposition', 'cache-control', 'x-request-id', 'x-correlation-id', 'retry-after', 'idempotent-replayed'].includes(k)) res.headers.set(k, v);
  }
  for (const cookie of upstream.headers.getSetCookie()) res.headers.append('set-cookie', cookie);
  return res;
}

export { proxy as GET, proxy as POST, proxy as PUT, proxy as PATCH, proxy as DELETE };
