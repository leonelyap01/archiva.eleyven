import { NextRequest, NextResponse } from 'next/server';

/**
 * Garde d'accès : sans jeton d'accès mais avec jeton de rafraîchissement, renouvelle la session
 * côté serveur (cookies posés sur la réponse) ; sans aucun jeton, redirige vers /login.
 */
const API = (process.env.API_INTERNAL_URL ?? 'http://localhost:4100').replace(/\/$/, '');
const PUBLIC = ['/login', '/api', '/_next', '/favicon.ico'];

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (PUBLIC.some((p) => pathname.startsWith(p))) return NextResponse.next();

  if (req.cookies.get('sigtaf_at')) return NextResponse.next();

  const rt = req.cookies.get('sigtaf_rt');
  if (rt) {
    try {
      const r = await fetch(`${API}/auth/refresh`, { method: 'POST', headers: { cookie: `sigtaf_rt=${rt.value}` }, cache: 'no-store' });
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
  if (pathname !== '/') login.searchParams.set('next', pathname);
  return NextResponse.redirect(login);
}

export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'] };
