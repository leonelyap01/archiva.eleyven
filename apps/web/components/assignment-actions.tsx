'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ErrorBox, Modal } from '@/components/ui';
import { api } from '@/lib/api';
import { useCan, useMe } from '@/lib/auth';
import type { Assignment, AssignmentStatus, Paged, UserPublic } from '@/lib/types';

type Action = 'RECEIVE' | 'START' | 'WAIT' | 'BLOCK' | 'SUBMIT' | 'CANCEL';
type Dialog = { kind: 'transition'; action: Action } | { kind: 'control' } | { kind: 'validate' } | { kind: 'reassign' } | { kind: 'attention' };

const HOLDER_ACTIONS: Record<AssignmentStatus, { action: Action; label: string; reason?: boolean; primary?: boolean }[]> = {
  OUVERT: [{ action: 'RECEIVE', label: 'Accuser réception', primary: true }],
  RECU: [{ action: 'START', label: 'Démarrer', primary: true }, { action: 'BLOCK', label: 'Bloquer', reason: true }],
  EN_COURS: [{ action: 'SUBMIT', label: 'Soumettre', primary: true }, { action: 'WAIT', label: 'Mettre en attente', reason: true }, { action: 'BLOCK', label: 'Bloquer', reason: true }],
  EN_ATTENTE: [{ action: 'START', label: 'Reprendre', primary: true }],
  BLOQUE: [{ action: 'START', label: 'Débloquer', primary: true }],
  A_CORRIGER: [{ action: 'START', label: 'Corriger', primary: true }],
  A_CONTROLER: [], EN_VALIDATION: [], VALIDE: [], TERMINE: [], ANNULE: [],
};

/**
 * Boutons d'action contextuels sur une affectation : transitions de l'affectataire,
 * contrôle / validation d'un tiers habilité, réaffectation et « attirer l'attention » du manager.
 */
export function AssignmentActions({ a, dossierId, onDone }: { a: Assignment; dossierId: string; onDone: () => void }) {
  const { user } = useMe();
  const can = useCan();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [text, setText] = useState('');
  const [result, setResult] = useState('');
  const [target, setTarget] = useState('');
  const [priority, setPriority] = useState('NORMALE');

  const users = useQuery({ queryKey: ['users', 'active'], queryFn: () => api<Paged<UserPublic>>('/users?pageSize=200&active=true'), enabled: dialog?.kind === 'reassign' });
  const close = () => { setDialog(null); setText(''); setResult(''); setTarget(''); };
  const mut = useMutation({
    mutationFn: ({ path, body }: { path: string; body: unknown }) => api(path, { method: 'POST', json: body }),
    onSuccess: () => { close(); onDone(); },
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
  const titles: Record<Dialog['kind'], string> = { transition: 'Motif obligatoire', control: 'Décision de contrôle', validate: 'Décision de validation', reassign: 'Réaffecter', attention: 'Attirer l’attention' };
  const needsResult = dialog?.kind === 'control' || dialog?.kind === 'validate';
  const negative = result === 'NON_CONFORME' || result === 'REJETE';
  const valid = dialog?.kind === 'transition' ? text.trim().length > 0 : dialog?.kind === 'reassign' ? !!target && text.trim().length > 0 : dialog?.kind === 'attention' ? text.trim().length > 0 : !!result && (!negative || text.trim().length > 0);

  return (
    <div className="flex flex-wrap gap-1">
      {holderActions.map((s) => (
        <button key={s.action} type="button" className={s.primary ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'} disabled={mut.isPending}
          onClick={() => (s.reason ? setDialog({ kind: 'transition', action: s.action }) : mut.mutate({ path: `/assignments/${a.id}/transition`, body: { action: s.action } }))}>
          {s.label}
        </button>
      ))}
      {canControl && <button type="button" className="btn-primary btn-sm" onClick={() => setDialog({ kind: 'control' })}>Contrôler</button>}
      {canValidate && <button type="button" className="btn-primary btn-sm" onClick={() => setDialog({ kind: 'validate' })}>Valider / rejeter</button>}
      {canReassign && <button type="button" className="btn-secondary btn-sm" onClick={() => setDialog({ kind: 'reassign' })}>Réaffecter</button>}
      {canAttention && <button type="button" className="btn-secondary btn-sm" onClick={() => setDialog({ kind: 'attention' })}>Attirer l’attention</button>}
      {canReassign && <button type="button" className="btn-danger btn-sm" onClick={() => setDialog({ kind: 'transition', action: 'CANCEL' })}>Annuler</button>}

      <Modal title={dialog ? titles[dialog.kind] : ''} open={!!dialog} onClose={close}>
        <div className="space-y-3">
          <ErrorBox error={mut.error} />
          {needsResult && (
            <div className="flex gap-2">
              {(dialog?.kind === 'control' ? ['CONFORME', 'NON_CONFORME'] : ['VALIDE', 'REJETE']).map((r) => (
                <label key={r} className="flex items-center gap-1 text-sm"><input type="radio" name="result" value={r} checked={result === r} onChange={() => setResult(r)} /> {r.replace('_', ' ')}</label>
              ))}
            </div>
          )}
          {dialog?.kind === 'reassign' && (
            <select className="input" value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">Nouvel affectataire…</option>
              {users.data?.items.filter((u) => u.id !== a.userId).map((u) => <option key={u.id} value={u.id}>{u.lastName} {u.firstName}</option>)}
            </select>
          )}
          {dialog?.kind === 'attention' && (
            <select className="input" value={priority} onChange={(e) => setPriority(e.target.value)}>
              {['BASSE', 'NORMALE', 'HAUTE', 'CRITIQUE'].map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          )}
          <textarea className="input" rows={3} value={text} onChange={(e) => setText(e.target.value)}
            placeholder={needsResult ? (negative ? 'Commentaire obligatoire : observations, non-conformités…' : 'Commentaire (facultatif)') : dialog?.kind === 'attention' ? 'Message au collaborateur (action attendue, échéance…)' : 'Motif'} />
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={close}>Fermer</button>
            <button type="button" className="btn-primary" disabled={!valid || mut.isPending} onClick={submit}>Confirmer</button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
