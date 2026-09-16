'use client';

import { Lock, Mail, ShieldCheck } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { FormEvent, Suspense, useState } from 'react';
import { api, ApiError } from '@/lib/api';

function Form() {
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
      await api('/platform/auth/login', { method: 'POST', json: { email, password } });
      const next = params.get('next');
      router.replace(next && next.startsWith('/plateforme') ? next : '/plateforme');
      router.refresh();
    } catch (err) {
      const e = err as ApiError;
      setError(e.status === 401 ? 'Identifiants incorrects.' : e.status === 423 ? 'Compte temporairement verrouillé.' : e.status === 429 ? 'Trop de tentatives. Patientez une minute.' : e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="w-full max-w-sm space-y-5 rounded-2xl border border-white/10 bg-white p-8 shadow-pop">
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-ink-950 text-white"><ShieldCheck className="h-5 w-5" /></span>
        <div className="leading-tight">
          <h1 className="text-lg font-semibold tracking-tight">Console plateforme</h1>
          <p className="text-xs text-slate-500">Équipe SIGTAF — accès réservé</p>
        </div>
      </div>
      <label className="block">
        <span className="label">E-mail</span>
        <span className="relative block">
          <Mail className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
          <input className="input pl-9" type="email" required autoFocus autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
        </span>
      </label>
      <label className="block">
        <span className="label">Mot de passe</span>
        <span className="relative block">
          <Lock className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
          <input className="input pl-9" type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </span>
      </label>
      {error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p>}
      <button className="btn-primary h-10 w-full" disabled={busy}>{busy ? 'Connexion…' : 'Se connecter'}</button>
      <p className="text-center text-xs text-slate-400">Toutes les actions de la console sont journalisées.</p>
    </form>
  );
}

export default function PlatformLoginPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-ink-950 p-6">
      <Suspense>
        <Form />
      </Suspense>
    </main>
  );
}
