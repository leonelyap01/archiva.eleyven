'use client';

import { useMutation } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { FormEvent, Suspense, useState } from 'react';
import { Card, ErrorBox, Field, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';

function Form() {
  const router = useRouter();
  const forced = useSearchParams().get('forced') === '1';
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const m = useMutation({ mutationFn: () => api('/auth/change-password', { method: 'POST', json: { currentPassword: current, newPassword: next } }), onSuccess: () => { router.replace('/'); router.refresh(); } });
  const submit = (e: FormEvent) => { e.preventDefault(); if (next === confirm) m.mutate(); };
  return (
    <div className="mx-auto max-w-md">
      <PageHeader title="Changer mon mot de passe" subtitle={forced ? 'Votre mot de passe est temporaire : choisissez-en un nouveau pour continuer.' : 'Au moins 10 caractères, avec lettres et chiffres.'} />
      <Card>
        <form onSubmit={submit} className="space-y-3">
          <ErrorBox error={m.error} />
          <Field label="Mot de passe actuel"><input className="input" type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} /></Field>
          <Field label="Nouveau mot de passe"><input className="input" type="password" autoComplete="new-password" required minLength={10} value={next} onChange={(e) => setNext(e.target.value)} /></Field>
          <Field label="Confirmation"><input className="input" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} /></Field>
          {confirm && next !== confirm && <p className="text-xs text-red-700">Les deux saisies diffèrent.</p>}
          <button className="btn-primary w-full justify-center" disabled={m.isPending || next !== confirm}>Enregistrer</button>
        </form>
      </Card>
    </div>
  );
}

export default function PasswordPage() {
  return <Suspense><Form /></Suspense>;
}
