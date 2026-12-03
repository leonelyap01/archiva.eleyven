'use client';

import { useMutation } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { FormEvent, Suspense, useState } from 'react';
import { useToast } from '@/components/toast';
import { Card, ErrorBox, Field, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';

function Form() {
  const router = useRouter();
  const toast = useToast();
  const forced = useSearchParams().get('forced') === '1';
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const m = useMutation({ mutationFn: () => api('/auth/change-password', { method: 'POST', json: { currentPassword: current, newPassword: next } }), onSuccess: () => { toast.success('Mot de passe modifié'); router.replace('/dashboard'); router.refresh(); } });
  const submit = (e: FormEvent) => { e.preventDefault(); if (next === confirm) m.mutate(); };
  const strength = [next.length >= 10, /[A-Z]/.test(next), /[a-z]/.test(next), /\d/.test(next), /[^A-Za-z0-9]/.test(next)].filter(Boolean).length;
  return (
    <div className="mx-auto max-w-md">
      <PageHeader title="Changer mon mot de passe" subtitle={forced ? 'Votre mot de passe est temporaire : choisissez-en un nouveau pour continuer.' : 'Au moins 10 caractères, avec lettres et chiffres.'} crumbs={[{ label: 'Mon compte' }, { label: 'Mot de passe' }]} />
      <Card>
        <form onSubmit={submit} className="space-y-4">
          <ErrorBox error={m.error} />
          <Field label="Mot de passe actuel" required><input className="input" type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} /></Field>
          <Field label="Nouveau mot de passe" required>
            <input className="input" type="password" autoComplete="new-password" required minLength={10} value={next} onChange={(e) => setNext(e.target.value)} />
            <div className="mt-2 flex gap-1" aria-hidden>{[1, 2, 3, 4, 5].map((i) => <span key={i} className={`h-1 flex-1 rounded-full ${i <= strength ? (strength <= 2 ? 'bg-red-500' : strength <= 3 ? 'bg-amber-500' : 'bg-emerald-500') : 'bg-slate-200'}`} />)}</div>
          </Field>
          <Field label="Confirmation" required><input className="input" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} /></Field>
          {confirm && next !== confirm && <p className="text-xs text-red-700">Les deux saisies diffèrent.</p>}
          <button className="btn-primary w-full" disabled={m.isPending || next !== confirm || !next}>Enregistrer</button>
          <p className="text-center text-[11px] text-slate-400">Vos autres sessions seront déconnectées.</p>
        </form>
      </Card>
    </div>
  );
}

export default function PasswordPage() {
  return <Suspense><Form /></Suspense>;
}
