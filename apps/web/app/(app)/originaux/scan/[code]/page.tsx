'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Hand, MapPin, Undo2 } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { OriginalDialogs, useOriginalsRefresh } from '@/components/originals';
import { useToast } from '@/components/toast';
import { Card, ErrorBox, Skeleton } from '@/components/ui';
import { api } from '@/lib/api';
import { useCan, useMe } from '@/lib/auth';
import { fmtDate, physicalStatusClass } from '@/lib/labels';
import type { PhysicalFile } from '@/lib/types';

type Dialog = Parameters<typeof OriginalDialogs>[0]['dialog'];

/**
 * Page ouverte par la lecture de l'étiquette QR d'une chemise (EF-PH-03) : un bouton pour prendre
 * l'original ou le rendre, pensée pour le téléphone.
 */
export default function ScanPage() {
  const { code } = useParams<{ code: string }>();
  const can = useCan();
  const { user } = useMe();
  const toast = useToast();
  const refresh = useOriginalsRefresh();
  const [dialog, setDialog] = useState<Dialog>(null);
  const q = useQuery({ queryKey: ['originals', 'scan', code], queryFn: () => api<PhysicalFile>(`/originals/scan/${encodeURIComponent(decodeURIComponent(code))}`) });
  const take = useMutation({ mutationFn: (id: string) => api(`/originals/${id}/lend`, { method: 'POST', json: {} }), onSuccess: () => { toast.success('Original sous votre garde'); refresh(); }, onError: (e) => toast.error(e) });
  const quickReturn = useMutation({ mutationFn: (id: string) => api(`/originals/${id}/return`, { method: 'POST', json: {} }), onSuccess: () => { toast.success('Original rendu à sa place'); refresh(); }, onError: (e) => toast.error(e) });

  if (q.isLoading) return <Skeleton rows={4} />;
  if (q.error) return <ErrorBox error={q.error} />;
  const f = q.data!;
  const loan = f.currentLoan;
  const mine = loan?.borrowerId === user.id;
  return (
    <div className="mx-auto max-w-lg space-y-4">
      <Card>
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-lg font-semibold text-slate-900">{f.code}</span>
          <span className={clsx('badge', physicalStatusClass[f.status])}>{f.statusLabel}</span>
        </div>
        <Link href={`/dossiers/${f.dossier.id}?tab=originaux`} className="mt-1 block text-sm font-medium text-brand-700 hover:underline">{f.dossier.reference} — {f.dossier.title}</Link>
        <div className="mt-1 text-sm text-slate-800">{f.label}</div>
        <div className="mt-3 flex items-center gap-1.5 text-sm text-slate-700"><MapPin className="h-4 w-4 text-slate-400" /> {f.location}</div>
        {loan && <div className={clsx('mt-3 rounded-lg px-3 py-2 text-sm', loan.overdue ? 'bg-red-50 text-red-800' : 'bg-sky-50 text-sky-900')}>Détenu par <strong>{mine ? 'vous' : loan.holder}</strong> depuis le {fmtDate(loan.lentAt)} — retour prévu le {fmtDate(loan.dueAt)}{loan.overdue ? ' (en retard)' : ''}</div>}
      </Card>
      <div className="grid gap-2">
        {f.status === 'EN_PLACE' && <button type="button" className="btn-primary justify-center py-3 text-base" disabled={take.isPending} onClick={() => take.mutate(f.id)}><Hand className="h-5 w-5" /> Je prends cet original</button>}
        {f.status === 'PRETE' && (mine || can('original.manage')) && <>
          <button type="button" className="btn-primary justify-center py-3 text-base" disabled={quickReturn.isPending} onClick={() => quickReturn.mutate(f.id)}><Undo2 className="h-5 w-5" /> Je le remets à sa place</button>
          <button type="button" className="btn-secondary justify-center" onClick={() => setDialog({ kind: 'return', f })}>Je le range ailleurs…</button>
        </>}
        {f.status === 'PRETE' && !mine && !can('original.manage') && <p className="text-center text-sm text-slate-600">Seul l’emprunteur ou un gestionnaire des originaux peut enregistrer le retour.</p>}
        {f.status === 'EN_PLACE' && can('original.manage') && <button type="button" className="btn-secondary justify-center" onClick={() => setDialog({ kind: 'lend', f })}>Prêter à quelqu’un d’autre…</button>}
        <button type="button" className="btn-ghost justify-center" onClick={() => setDialog({ kind: 'history', f })}>Historique des mouvements</button>
      </div>
      <OriginalDialogs dialog={dialog} onClose={() => setDialog(null)} />
    </div>
  );
}
