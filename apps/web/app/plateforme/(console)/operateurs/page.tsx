'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UserPlus } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { useOperator } from '@/components/platform-shell';
import { useToast } from '@/components/toast';
import { Card, ErrorBox, Field, Modal, PageHeader, Skeleton, Toggle, UserChip } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtDate, type Operator } from '@/lib/platform';

export default function OperatorsPage() {
  const me = useOperator();
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ firstName: '', lastName: '', email: '', password: '' });
  const list = useQuery({ queryKey: ['platform', 'operators'], queryFn: () => api<Operator[]>('/platform/operators') });
  const create = useMutation({
    mutationFn: () => api('/platform/operators', { method: 'POST', json: form }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['platform', 'operators'] }); setOpen(false); setForm({ firstName: '', lastName: '', email: '', password: '' }); toast.success('Opérateur créé'); },
    onError: (e) => toast.error(e),
  });
  const toggle = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) => api(`/platform/operators/${id}`, { method: 'PATCH', json: { active } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['platform', 'operators'] }),
    onError: (e) => toast.error(e),
  });

  return (
    <>
      <PageHeader title="Opérateurs" subtitle="Membres de l’équipe ARCHIVA habilités à la console plateforme" actions={<button type="button" className="btn-primary" onClick={() => setOpen(true)}><UserPlus className="h-4 w-4" /> Nouvel opérateur</button>} />
      <Card padded={false}>
        {list.isLoading ? <div className="p-4"><Skeleton rows={3} /></div> : list.error ? <div className="p-4"><ErrorBox error={list.error} /></div> : (
          <table className="w-full">
            <thead><tr><th className="th">Opérateur</th><th className="th">Dernière connexion</th><th className="th">Créé le</th><th className="th">Actif</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {list.data?.map((o) => (
                <tr key={o.id}>
                  <td className="td"><UserChip user={o} meta={o.email} /></td>
                  <td className="td text-xs">{o.lastLoginAt ? new Date(o.lastLoginAt).toLocaleString('fr-FR') : 'Jamais'}</td>
                  <td className="td text-xs">{fmtDate(o.createdAt)}</td>
                  <td className="td"><Toggle checked={!!o.active} disabled={o.id === me.id || toggle.isPending} label={`Activer ${o.email}`} onChange={(active) => toggle.mutate({ id: o.id, active })} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Nouvel opérateur"
        description="Accès complet à la console : validation des cabinets, formules, suspensions."
        footer={<><button type="button" className="btn-secondary" onClick={() => setOpen(false)}>Annuler</button><button type="submit" form="op-form" className="btn-primary" disabled={create.isPending}>Créer</button></>}
      >
        <form id="op-form" className="grid gap-4 sm:grid-cols-2" onSubmit={(e: FormEvent) => { e.preventDefault(); create.mutate(); }}>
          <Field label="Prénom" required><input className="input" required value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} /></Field>
          <Field label="Nom" required><input className="input" required value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} /></Field>
          <Field label="E-mail" required className="sm:col-span-2"><input className="input" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
          <Field label="Mot de passe initial" required hint="10 caractères minimum, lettres et chiffres" className="sm:col-span-2"><input className="input" type="password" required minLength={10} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></Field>
        </form>
      </Modal>
    </>
  );
}
