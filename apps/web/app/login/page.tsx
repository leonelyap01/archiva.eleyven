'use client';

import { CheckCircle2, Lock, Mail } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { FormEvent, Suspense, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import type { AuthUser } from '@/lib/types';

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ user: AuthUser }>('/auth/login', { method: 'POST', json: { email, password } });
      router.replace(res.user.mustChangePassword ? '/account/password?forced=1' : (params.get('next') ?? '/'));
      router.refresh();
    } catch (err) {
      const e = err as ApiError;
      setError(e.status === 423 ? 'Compte temporairement verrouillé après plusieurs échecs. Réessayez dans quelques minutes.' : e.status === 429 ? 'Trop de tentatives. Patientez une minute.' : e.status === 401 ? 'Adresse e-mail ou mot de passe incorrect.' : (e.message ?? 'Connexion impossible'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="w-full max-w-sm space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Connexion</h1>
        <p className="mt-1 text-sm text-slate-500">Accédez à votre espace de travail SIGTAF.</p>
      </div>
      <div className="space-y-4">
        <label className="block">
          <span className="label">Adresse e-mail</span>
          <span className="relative block">
            <Mail className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
            <input className="input pl-9" type="email" autoComplete="username" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} placeholder="prenom.nom@cabinet.cm" />
          </span>
        </label>
        <label className="block">
          <span className="label">Mot de passe</span>
          <span className="relative block">
            <Lock className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
            <input className="input pl-9" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••••" />
          </span>
        </label>
      </div>
      {error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p>}
      <button className="btn-primary h-10 w-full" disabled={busy}>{busy ? 'Connexion…' : 'Se connecter'}</button>
      <p className="text-center text-xs text-slate-400">Accès réservé aux collaborateurs habilités. Toute connexion est journalisée.</p>
    </form>
  );
}

export default function LoginPage() {
  return (
    <main className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <section className="relative hidden overflow-hidden bg-ink-950 p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="absolute -top-40 -right-40 h-[520px] w-[520px] rounded-full bg-brand-600/30 blur-3xl" aria-hidden />
        <div className="absolute -bottom-48 -left-24 h-[420px] w-[420px] rounded-full bg-brand-400/20 blur-3xl" aria-hidden />
        <div className="relative flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-500 text-lg font-bold">S</span>
          <div className="leading-tight"><div className="text-lg font-semibold">SIGTAF</div><div className="text-[11px] tracking-[0.16em] text-slate-400 uppercase">Cabinet de Géomètre-Expert</div></div>
        </div>
        <div className="relative max-w-lg">
          <h2 className="text-4xl leading-tight font-semibold tracking-tight">Chaque dossier, chaque décision, chaque minute — tracés.</h2>
          <p className="mt-4 text-slate-300">Système Intégré de Gestion, Traçabilité, Administration et Foncier : pilotez vos dossiers du siège aux succursales avec une responsabilité explicite à chaque étape.</p>
          <ul className="mt-8 space-y-3 text-sm text-slate-200">
            {['Traçabilité horodatée et journal d’audit infalsifiable', 'Workflow, contrôle qualité et séparation des fonctions', 'Control Tower : SLA, alertes, relances et escalades'].map((t) => (
              <li key={t} className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-brand-300" aria-hidden /> {t}</li>
            ))}
          </ul>
        </div>
        <p className="relative text-xs text-slate-500">© {new Date().getFullYear()} SIGTAF · Plateforme de gouvernance opérationnelle</p>
      </section>
      <section className="flex items-center justify-center bg-white p-6 sm:p-12">
        <Suspense>
          <LoginForm />
        </Suspense>
      </section>
    </main>
  );
}
