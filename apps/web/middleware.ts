import { NextRequest, NextResponse } from 'next/server';
import { tenantFromHost } from '@/lib/tenant';

/**
 * Garde d'accès.
 * - Espace cabinet : sans jeton d'accès mais avec jeton de rafraîchissement, renouvelle la session
 *   côté serveur (cookies posés sur la réponse) ; sans aucun jeton, redirige vers /login.
 * - Console plateforme (/plateforme) : session opérateur requise, sinon /plateforme/login.
 */
const API = (process.env.API_INTERNAL_URL ?? 'http://localhost:4100').replace(/\/$/, '');
const PUBLIC = ['/login', '/inscription', '/plateforme/login', '/api', '/_next', '/favicon.ico', '/sw.js', '/manifest.webmanifest', '/offline.html', '/icons', '/brand'];

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (pathname === '/') {
    if (tenantFromHost(req.headers.get('host'))) return NextResponse.redirect(new URL('/dashboard', req.url));
    return NextResponse.next();
  }
  if (PUBLIC.some((p) => pathname === p || pathname.startsWith(`${p}/`) || (p.startsWith('/_') && pathname.startsWith(p)))) return NextResponse.next();

  if (pathname === '/plateforme' || pathname.startsWith('/plateforme/')) {
    if (req.cookies.get('sigtaf_pt')) return NextResponse.next();
    const login = new URL('/plateforme/login', req.url);
    if (pathname !== '/plateforme') login.searchParams.set('next', pathname);
    return NextResponse.redirect(login);
  }

  if (req.cookies.get('sigtaf_at')) return NextResponse.next();

  if (req.cookies.get('sigtaf_rt')) {
    try {
      const headers: Record<string, string> = { cookie: req.headers.get('cookie') ?? '' };
      const tenant = tenantFromHost(req.headers.get('host'));
      if (tenant) headers['x-tenant'] = tenant;
      const r = await fetch(`${API}/auth/refresh`, { method: 'POST', headers, cache: 'no-store' });
      if (r.ok) {
        const res = NextResponse.next();
        for (const c of r.headers.getSetCookie()) res.headers.append('set-cookie', c);
        return res;
      }
    } catch {
      /* API injoignable : on laisse la page gérer l'erreur */
    }
  }
  const login = new URL('/login', req.url);
  if (pathname !== '/' && pathname !== '/dashboard') login.searchParams.set('next', pathname);
  return NextResponse.redirect(login);
}

export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico|sw.js|manifest.webmanifest|offline.html|icons/|brand/).*)'] };
