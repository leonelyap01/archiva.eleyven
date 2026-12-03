'use client';

import { Building2, CheckCircle2, KeyRound, Lock, Mail } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { FormEvent, Suspense, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { readCookie, TENANT_COOKIE, TENANT_ERRORS, tenantFromHost } from '@/lib/tenant';
import type { AuthUser } from '@/lib/types';
import { BrandLogo } from '@/components/brand-logo';

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [hostTenant, setHostTenant] = useState<string | null>(null);
  const [hostName, setHostName] = useState<string | null>(null);
  const [tenant, setTenant] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const reason = params.get('raison');

  useEffect(() => {
    const fromHost = tenantFromHost(window.location.host);
    setHostTenant(fromHost);
    setTenant(params.get('cabinet') ?? readCookie(TENANT_COOKIE) ?? '');
    if (fromHost) {
      api<{ name: string }>(`/platform/lookup/${fromHost}`)
        .then((t) => setHostName(t.name))
        .catch(() => setHostName(null));
    }
    // Une redirection pour motif « cabinet » invalide la session locale.
    if (reason) void api('/auth/clear', { method: 'POST' }).catch(() => undefined);
  }, [params, reason]);

  const finishLogin = (user: AuthUser) => {
    const next = params.get('next');
    router.replace(user.mustChangePassword ? '/account/password?forced=1' : next && next.startsWith('/') && !next.startsWith('//') ? next : '/dashboard');
    router.refresh();
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mfaToken) {
        const res = await api<{ user: AuthUser }>('/auth/mfa/verify', { method: 'POST', json: { mfaToken, code: mfaCode.trim() } });
        finishLogin(res.user);
        return;
      }
      const res = await api<{ mfaRequired?: boolean; mfaToken?: string; user?: AuthUser }>('/auth/login', {
        method: 'POST',
        json: { tenant: hostTenant ? undefined : tenant.trim().toLowerCase(), email, password },
      });
      if (res.mfaRequired && res.mfaToken) {
        setMfaToken(res.mfaToken);
        setMfaCode('');
        return;
      }
      if (res.user) finishLogin(res.user);
    } catch (err) {
      const e = err as ApiError;
      const code = e.body?.error ?? '';
      if (code === 'MFA_TOKEN_EXPIRED' || code === 'MFA_TOKEN_INVALID') setMfaToken(null);
      setError(
        e.status === 423
          ? 'Compte temporairement verrouillé après plusieurs échecs. Réessayez dans quelques minutes.'
          : e.status === 429
            ? 'Trop de tentatives. Patientez une minute.'
            : code === 'INVALID_MFA_CODE'
              ? 'Code de vérification incorrect (saisissez le code à 6 chiffres ou un code de secours).'
              : e.status === 401
                ? 'Adresse e-mail ou mot de passe incorrect.'
                : (TENANT_ERRORS[code] ?? e.message ?? 'Connexion impossible'),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="w-full max-w-md space-y-5">
      <div className="mb-4 flex justify-center lg:hidden">
        <BrandLogo variant="full" theme="light" className="h-14 w-auto" />
      </div>
      <div>
        <h1 className="text-3xl font-semibold tracking-tight text-slate-900">Connexion</h1>
        <p className="mt-1.5 text-base text-slate-600">{hostTenant ? <>Espace <strong className="text-slate-800">{hostName ?? hostTenant}</strong>.</> : 'Accédez à l’espace ARCHIVA de votre organisation.'}</p>
      </div>
      {reason && !error && <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800" role="status">{TENANT_ERRORS[reason] ?? 'Votre session a été fermée.'}</p>}
      <div className="space-y-4">
        {mfaToken ? (
          <label className="block">
            <span className="label">Code d’authentification forte (MFA)</span>
            <span className="relative block">
              <KeyRound className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
              <input className="input h-11 pl-10 font-mono tracking-[0.2em]" required autoFocus autoComplete="one-time-code" value={mfaCode} onChange={(e) => setMfaCode(e.target.value)} placeholder="000000 ou XXXX-XXXX" />
            </span>
            <span className="mt-1.5 block text-xs text-slate-500">Saisissez le code à 6 chiffres de votre application d’authentification, ou un code de secours.</span>
          </label>
        ) : (
          <>
            {!hostTenant && (
              <label className="block">
                <span className="label">Code espace (organisation / cabinet)</span>
                <span className="relative block">
                  <Building2 className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
                  <input className="input h-11 pl-10 lowercase" required autoComplete="organization" autoCapitalize="none" spellCheck={false} value={tenant} onChange={(e) => setTenant(e.target.value)} placeholder="ex. kouassi-associes" pattern="[a-zA-Z][a-zA-Z0-9\-]{2,39}" title="Code fourni à l’ouverture de votre espace" />
                </span>
                <span className="mt-1.5 block text-xs text-slate-500">Communiqué dans l’e-mail d’ouverture de votre espace.</span>
              </label>
            )}
            <label className="block">
              <span className="label">Adresse e-mail</span>
              <span className="relative block">
                <Mail className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
                <input className="input h-11 pl-10" type="email" autoComplete="username" required autoFocus={!!hostTenant || !!tenant} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="prenom.nom@cabinet.ci" />
              </span>
            </label>
            <label className="block">
              <span className="label">Mot de passe</span>
              <span className="relative block">
                <Lock className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
                <input className="input h-11 pl-10" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••••" />
              </span>
            </label>
          </>
        )}
      </div>
      {error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p>}
      <button className="btn-primary h-11 w-full text-base" disabled={busy}>{busy ? 'Vérification…' : mfaToken ? 'Valider le code' : 'Se connecter'}</button>
      {mfaToken && (
        <button type="button" className="btn-ghost h-10 w-full text-sm" onClick={() => { setMfaToken(null); setMfaCode(''); setError(null); }}>
          Revenir à l’écran d’identification
        </button>
      )}
      <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3.5 text-center text-sm text-slate-700">
        Votre organisation n’a pas encore d’espace ? <Link href="/inscription" className="link font-medium">Créer mon espace</Link>
      </div>
      <p className="text-center text-xs text-slate-500">Accès réservé aux collaborateurs habilités. Toute connexion est journalisée.</p>
    </form>
  );
}

export default function LoginPage() {
  return (
    <main className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <section className="relative hidden overflow-hidden bg-ink-950 p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="absolute -top-40 -right-40 h-[520px] w-[520px] rounded-full bg-brand-600/30 blur-3xl" aria-hidden />
        <div className="absolute -bottom-48 -left-24 h-[420px] w-[420px] rounded-full bg-brand-400/20 blur-3xl" aria-hidden />
        <div className="relative">
          <Link href="/" className="inline-block" aria-label="Accueil ARCHIVA">
            <BrandLogo variant="full" theme="dark" className="h-16 w-auto max-w-md" />
          </Link>
        </div>
        <div className="relative max-w-lg">
          <h2 className="text-4xl leading-tight font-semibold tracking-tight">Chaque dossier, chaque décision, chaque minute — tracés.</h2>
          <p className="mt-4 text-slate-300">Système de Gestion Intégré, de Traçabilité et d’Archivage de Dossiers de tous types : chaque cabinet dispose de son espace sécurisé et de sa propre base de données, du siège aux agences.</p>
          <ul className="mt-8 space-y-3 text-sm text-slate-200">
            {['Traçabilité horodatée et journal d’audit infalsifiable', 'Workflow, contrôle qualité et séparation des fonctions', 'Control Tower : SLA, alertes, relances et escalades', 'Données de chaque cabinet strictement cloisonnées'].map((t) => (
              <li key={t} className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-brand-300" aria-hidden /> {t}</li>
            ))}
          </ul>
        </div>
        <p className="relative text-xs text-slate-500">© {new Date().getFullYear()} ARCHIVA · Système de Gestion Intégré, de Traçabilité et d’Archivage</p>
      </section>
      <section className="flex items-center justify-center bg-white p-6 sm:p-12">
        <Suspense>
          <LoginForm />
        </Suspense>
      </section>
    </main>
  );
}
