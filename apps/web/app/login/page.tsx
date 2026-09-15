'use client';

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
      setError(e.status === 423 ? 'Compte temporairement verrouillé après plusieurs échecs. Réessayez dans quelques minutes.' : e.status === 429 ? 'Trop de tentatives. Patientez une minute.' : (e.message ?? 'Connexion impossible'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="card w-full max-w-sm space-y-4 p-6">
      <div>
        <h1 className="text-xl font-semibold text-brand-800">SIGTAF</h1>
        <p className="text-sm text-slate-500">Gestion, traçabilité, administration et foncier</p>
      </div>
      <div>
        <label className="label" htmlFor="email">Adresse e-mail</label>
        <input id="email" className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <div>
        <label className="label" htmlFor="password">Mot de passe</label>
        <input id="password" className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
      </div>
      {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p>}
      <button className="btn-primary w-full justify-center" disabled={busy}>{busy ? 'Connexion…' : 'Se connecter'}</button>
    </form>
  );
}

export default function LoginPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-gradient-to-br from-brand-50 to-slate-100 p-4">
      <Suspense>
        <LoginForm />
      </Suspense>
    </main>
  );
}
