'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useToast } from '@/components/toast';
import { Field, Modal } from '@/components/ui';
import { api } from '@/lib/api';
import { useCan, useMe } from '@/lib/auth';
import type { Assignment, AssignmentStatus, Paged, UserPublic } from '@/lib/types';

type Action = 'RECEIVE' | 'START' | 'WAIT' | 'BLOCK' | 'SUBMIT' | 'CANCEL';
type Dialog = { kind: 'transition'; action: Action } | { kind: 'control' } | { kind: 'validate' } | { kind: 'reassign' } | { kind: 'attention' };

export const HOLDER_ACTIONS: Record<AssignmentStatus, { action: Action; label: string; reason?: boolean; primary?: boolean }[]> = {
  OUVERT: [{ action: 'RECEIVE', label: 'Accuser réception', primary: true }],
  RECU: [{ action: 'START', label: 'Démarrer', primary: true }, { action: 'BLOCK', label: 'Bloquer', reason: true }],
  EN_COURS: [{ action: 'SUBMIT', label: 'Soumettre', primary: true }, { action: 'WAIT', label: 'Mettre en attente', reason: true }, { action: 'BLOCK', label: 'Bloquer', reason: true }],
  EN_ATTENTE: [{ action: 'START', label: 'Reprendre', primary: true }],
  BLOQUE: [{ action: 'START', label: 'Débloquer', primary: true }],
  A_CORRIGER: [{ action: 'START', label: 'Corriger', primary: true }],
  A_CONTROLER: [], EN_VALIDATION: [], VALIDE: [], TERMINE: [], ANNULE: [],
};

const TITLES: Record<Dialog['kind'], { title: string; description: string }> = {
  transition: { title: 'Motif obligatoire', description: 'Le motif est horodaté et notifié au responsable d’étape.' },
  control: { title: 'Décision de contrôle', description: 'Un commentaire est obligatoire en cas de non-conformité (RM-007).' },
  validate: { title: 'Décision de validation', description: 'La décision est liée à votre compte et horodatée (RM-014).' },
  reassign: { title: 'Réaffecter', description: 'L’affectation actuelle est close et conservée dans l’historique (RM-005).' },
  attention: { title: 'Attirer l’attention', description: 'Le collaborateur reçoit une notification tracée avec priorité.' },
};

/**
 * Actions contextuelles sur une affectation : transitions de l'affectataire, contrôle / validation
 * d'un tiers habilité, réaffectation et « attirer l'attention » du manager.
 */
export function AssignmentActions({ a, dossierId, onDone }: { a: Assignment; dossierId: string; onDone: () => void }) {
  const { user } = useMe();
  const can = useCan();
  const toast = useToast();
  const router = useRouter();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [text, setText] = useState('');
  const [result, setResult] = useState('');
  const [target, setTarget] = useState('');
  const [priority, setPriority] = useState('NORMALE');

  const users = useQuery({ queryKey: ['users', 'active'], queryFn: () => api<Paged<UserPublic>>('/users?pageSize=200&active=true'), enabled: dialog?.kind === 'reassign' });
  const close = () => { setDialog(null); setText(''); setResult(''); setTarget(''); };
  const mut = useMutation({
    mutationFn: ({ path, body }: { path: string; body: unknown }) => api(path, { method: 'POST', json: body }),
    onSuccess: () => { close(); onDone(); toast.success('Action enregistrée'); },
    onError: (e) => toast.error(e),
  });
  // Contrôle structuré (M07) : ouvre ou reprend la session de contrôle de cette affectation.
  const startControl = useMutation({
    mutationFn: () => api<{ id: string }>(`/assignments/${a.id}/controls`, { method: 'POST', json: {} }),
    onSuccess: (c) => router.push(`/controls/${c.id}`),
    onError: (e) => toast.error(e),
  });

  const closed = a.status === 'TERMINE' || a.status === 'ANNULE' || !a.active;
  const isHolder = a.userId === user.id;
  const holderActions = isHolder && a.role === 'EXECUTANT' ? HOLDER_ACTIONS[a.status] : isHolder && a.status === 'OUVERT' ? HOLDER_ACTIONS.OUVERT : [];
  const canControl = !closed && a.role === 'EXECUTANT' && a.status === 'A_CONTROLER' && can('workflow.control') && !isHolder;
  const canValidate = !closed && a.role === 'EXECUTANT' && a.status === 'EN_VALIDATION' && can('workflow.validate') && !isHolder;
  const canReassign = !closed && can('workflow.reassign');
  const canAttention = !closed && can('supervision.attention') && !isHolder;
  if (closed) return null;

  const submit = () => {
    if (!dialog) return;
    if (dialog.kind === 'transition') mut.mutate({ path: `/assignments/${a.id}/transition`, body: { action: dialog.action, reason: text || undefined } });
    if (dialog.kind === 'control') mut.mutate({ path: `/assignments/${a.id}/control`, body: { result, comment: text || undefined } });
    if (dialog.kind === 'validate') mut.mutate({ path: `/assignments/${a.id}/validate`, body: { result, comment: text || undefined } });
    if (dialog.kind === 'reassign') mut.mutate({ path: `/assignments/${a.id}/reassign`, body: { toUserId: target, reason: text } });
    if (dialog.kind === 'attention') mut.mutate({ path: '/supervision/attention', body: { targetUserId: a.userId, dossierId, assignmentId: a.id, message: text, priority } });
  };
  const needsResult = dialog?.kind === 'control' || dialog?.kind === 'validate';
  const negative = result === 'NON_CONFORME' || result === 'REJETE';
  const valid = dialog?.kind === 'transition' ? text.trim().length > 0 : dialog?.kind === 'reassign' ? !!target && text.trim().length > 0 : dialog?.kind === 'attention' ? text.trim().length > 0 : !!result && (!negative || text.trim().length > 0);

  return (
    <div className="flex flex-wrap justify-end gap-1.5">
      {holderActions.map((s) => (
        <button key={s.action} type="button" className={s.primary ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'} disabled={mut.isPending}
          onClick={() => (s.reason ? setDialog({ kind: 'transition', action: s.action }) : mut.mutate({ path: `/assignments/${a.id}/transition`, body: { action: s.action } }))}>
          {s.label}
        </button>
      ))}
      {canControl && <button type="button" className="btn-primary btn-sm" disabled={startControl.isPending} onClick={() => startControl.mutate()}>Contrôler</button>}
      {canValidate && <button type="button" className="btn-primary btn-sm" onClick={() => setDialog({ kind: 'validate' })}>Valider / rejeter</button>}
      {canReassign && <button type="button" className="btn-secondary btn-sm" onClick={() => setDialog({ kind: 'reassign' })}>Réaffecter</button>}
      {canAttention && <button type="button" className="btn-secondary btn-sm" onClick={() => setDialog({ kind: 'attention' })}>Attirer l’attention</button>}
      {canReassign && <button type="button" className="btn-danger btn-sm" onClick={() => setDialog({ kind: 'transition', action: 'CANCEL' })}>Annuler</button>}

      <Modal title={dialog ? TITLES[dialog.kind].title : ''} description={dialog ? TITLES[dialog.kind].description : undefined} open={!!dialog} onClose={close}
        footer={<><button type="button" className="btn-secondary" onClick={close}>Fermer</button><button type="button" className="btn-primary" disabled={!valid || mut.isPending} onClick={submit}>Confirmer</button></>}>
        <div className="space-y-4">
          {needsResult && (
            <div className="grid grid-cols-2 gap-2">
              {(dialog?.kind === 'control' ? ['CONFORME', 'NON_CONFORME'] : ['VALIDE', 'REJETE']).map((r) => (
                <label key={r} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm ${result === r ? (r === 'CONFORME' || r === 'VALIDE' ? 'border-emerald-500 bg-emerald-50' : 'border-red-500 bg-red-50') : 'border-slate-200 hover:bg-slate-50'}`}>
                  <input type="radio" name="result" value={r} checked={result === r} onChange={() => setResult(r)} className="accent-brand-600" /> {r.replace('_', ' ')}
                </label>
              ))}
            </div>
          )}
          {dialog?.kind === 'reassign' && (
            <Field label="Nouvel affectataire" required>
              <select className="input" value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="">Sélectionner…</option>
                {users.data?.items.filter((u) => u.id !== a.userId).map((u) => <option key={u.id} value={u.id}>{u.lastName} {u.firstName}</option>)}
              </select>
            </Field>
          )}
          {dialog?.kind === 'attention' && (
            <Field label="Priorité"><select className="input" value={priority} onChange={(e) => setPriority(e.target.value)}>{['BASSE', 'NORMALE', 'HAUTE', 'CRITIQUE'].map((p) => <option key={p} value={p}>{p}</option>)}</select></Field>
          )}
          <Field label={needsResult ? (negative ? 'Commentaire (obligatoire)' : 'Commentaire') : dialog?.kind === 'attention' ? 'Message' : 'Motif'} required={!needsResult || negative}>
            <textarea className="input" rows={3} value={text} onChange={(e) => setText(e.target.value)} autoFocus
              placeholder={needsResult ? 'Observations, non-conformités, points à corriger…' : dialog?.kind === 'attention' ? 'Action attendue, échéance…' : 'Motif'} />
          </Field>
        </div>
      </Modal>
    </div>
  );
}
