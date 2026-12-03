'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, UserX, Users } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useToast } from '@/components/toast';
import { Card, DossierStateBadge, Empty, Field, Modal, PageHeader, Pagination, Skeleton } from '@/components/ui';
import { api, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, fmtDateTime, fullName, partyName, partyRoleLabel, partyTypeLabel, proofKindLabel } from '@/lib/labels';
import type { Paged, PartyDetail, PartyListRow } from '@/lib/types';

/** Référentiel des parties (CDC ARCHIVA v2.2 EF-FO-04) : personnes intervenant sur les dossiers, tous dossiers confondus. */
export default function PartiesPage() {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [inactive, setInactive] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const list = useQuery({ queryKey: ['parties', q, page, inactive], queryFn: () => api<Paged<PartyListRow>>(`/parties${qs({ q: q || undefined, page, pageSize: 25, includeInactive: inactive ? 'true' : undefined })}`) });

  return (
    <div>
      <PageHeader title="Parties" subtitle="Propriétaires, ayants droit, mandataires, riverains : une fiche par personne, réutilisée d’un dossier à l’autre." />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <input className="input max-w-md" placeholder="Nom, code PT-…, n° de pièce, téléphone" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={inactive} onChange={(e) => setInactive(e.target.checked)} /> Inclure les fiches désactivées</label>
      </div>
      <Card padded={false}>
        {list.isLoading ? <Skeleton rows={6} className="p-5" /> : !list.data?.items.length ? <Empty icon={Users}>Aucune partie. Les parties s’ajoutent depuis l’onglet « Parties » d’un dossier.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr><th className="px-4 py-2">Code</th><th className="px-4 py-2">Nom</th><th className="px-4 py-2">Nature</th><th className="px-4 py-2">Pièce</th><th className="px-4 py-2">Téléphone</th><th className="px-4 py-2 text-right">Rôles actifs</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {list.data.items.map((p) => (
                  <tr key={p.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setOpenId(p.id)}>
                    <td className="px-4 py-2 font-mono text-xs">{p.code}</td>
                    <td className="px-4 py-2 font-medium text-slate-900">{partyName(p)}{p.deactivatedAt && <span className="badge ml-2 border-slate-300 bg-slate-100 text-slate-600">Désactivée</span>}</td>
                    <td className="px-4 py-2 text-slate-600">{partyTypeLabel[p.type]}</td>
                    <td className="px-4 py-2 font-mono text-xs">{p.idNumber ?? '—'}</td>
                    <td className="px-4 py-2">{p.phone ?? '—'}</td>
                    <td className="px-4 py-2 text-right">{p.activeRoles}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {list.data && <div className="p-3"><Pagination page={page} pageCount={list.data.pageCount} total={list.data.total} onChange={setPage} /></div>}
      </Card>
      <PartyModal id={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}

function PartyModal({ id, onClose }: { id: string | null; onClose: () => void }) {
  const can = useCan();
  const toast = useToast();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [deactivating, setDeactivating] = useState(false);
  const d = useQuery({ queryKey: ['party', id], queryFn: () => api<PartyDetail>(`/parties/${id}`), enabled: !!id });
  const deactivate = useMutation({
    mutationFn: () => api(`/parties/${id}/deactivate`, { method: 'POST', json: { reason } }),
    onSuccess: () => { toast.success('Fiche désactivée'); setDeactivating(false); setReason(''); qc.invalidateQueries({ queryKey: ['parties'] }); qc.invalidateQueries({ queryKey: ['party', id] }); },
    onError: (e) => toast.error(e),
  });
  const p = d.data;
  return (
    <Modal title={p ? partyName(p) : 'Partie'} description={p ? `${p.code} · ${partyTypeLabel[p.type]}` : undefined} open={!!id} onClose={() => { setDeactivating(false); onClose(); }} size="lg"
      footer={<>
        {p && !p.deactivatedAt && can('party.manage') && (deactivating
          ? <button type="button" className="btn-danger mr-auto" disabled={!reason.trim() || deactivate.isPending} onClick={() => deactivate.mutate()}>Confirmer la désactivation</button>
          : <button type="button" className="btn-ghost mr-auto text-red-700" onClick={() => setDeactivating(true)}><UserX className="h-4 w-4" /> Désactiver</button>)}
        <button type="button" className="btn-secondary" onClick={onClose}>Fermer</button>
      </>}>
      {!p ? <Skeleton rows={5} /> : (
        <div className="space-y-5 text-sm">
          {deactivating && <Field label="Motif de la désactivation" required><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>}
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2">
            <div><dt className="text-xs text-slate-500">Pièce</dt><dd>{p.idType ?? ''} <span className="font-mono">{p.idNumber ?? '—'}</span></dd></div>
            <div><dt className="text-xs text-slate-500">Téléphone</dt><dd>{p.phone ?? '—'}</dd></div>
            <div><dt className="text-xs text-slate-500">E-mail</dt><dd>{p.email ?? '—'}</dd></div>
            <div><dt className="text-xs text-slate-500">Naissance</dt><dd>{p.birthDate ? fmtDate(p.birthDate) : '—'}{p.birthPlace ? ` à ${p.birthPlace}` : ''}</dd></div>
            <div className="col-span-2"><dt className="text-xs text-slate-500">Adresse</dt><dd>{p.address ?? '—'}</dd></div>
            <div><dt className="text-xs text-slate-500">Client du cabinet</dt><dd>{p.client?.name ?? 'Non'}</dd></div>
            <div><dt className="text-xs text-slate-500">Enregistrée</dt><dd>{fmtDateTime(p.createdAt)} par {fullName(p.createdBy)}</dd></div>
          </dl>
          <section>
            <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-slate-500">Justificatifs</h3>
            {!p.proofs.length ? <p className="text-slate-500">Aucun justificatif.</p> : (
              <ul className="space-y-1">{p.proofs.map((x) => <li key={x.id}>{proofKindLabel[x.kind]}{x.reference ? ` · ${x.reference}` : ''}{x.validUntil ? ` · jusqu’au ${fmtDate(x.validUntil)}` : ''}{x.verifiedAt && <span className="ml-2 text-emerald-700"><BadgeCheck className="inline h-3.5 w-3.5" /> vérifié</span>}</li>)}</ul>
            )}
          </section>
          <section>
            <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-slate-500">Rôles dans les dossiers</h3>
            {!p.roles.length ? <p className="text-slate-500">Aucun rôle visible.</p> : (
              <ul className="divide-y divide-slate-100">
                {p.roles.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-2 py-1.5">
                    <Link className="font-mono text-brand-700 hover:underline" href={`/dossiers/${r.dossier.id}?tab=parties`}>{r.dossier.reference}</Link>
                    <DossierStateBadge state={r.dossier.state} />
                    <span className="badge border-brand-200 bg-brand-50 text-brand-800">{partyRoleLabel[r.role]}</span>
                    {r.party.id !== p.id && <span className="text-xs text-slate-600">représentée par {partyName(r.party)}</span>}
                    {r.represents && r.represents.id !== p.id && <span className="text-xs text-slate-600">pour {partyName(r.represents)}</span>}
                    {r.landObject && <span className="font-mono text-xs text-slate-500">{r.landObject.archivaId ?? r.landObject.reference}</span>}
                    {r.removedAt && <span className="text-xs text-slate-500">retirée le {fmtDate(r.removedAt)}</span>}
                  </li>
                ))}
              </ul>
            )}
            {p.hiddenRoles > 0 && <p className="mt-1 text-xs text-slate-500">{p.hiddenRoles} rôle(s) dans des dossiers hors de votre périmètre.</p>}
          </section>
        </div>
      )}
    </Modal>
  );
}
