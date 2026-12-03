'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { AlertTriangle, History, Pencil, ShieldCheck, Users } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useToast } from '@/components/toast';
import { Empty, Field, Modal, Skeleton, Tabs, UserChip } from '@/components/ui';
import { api } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { alertSeverityClass, eventTypeLabel, fmtArea, fmtDateTime, landTypeLabel, officialRefLabel, parcelAlertLabel, parcelNatureLabel, partyName, partyRoleLabel } from '@/lib/labels';
import type { DossierPartyRow, LandObject, LandTimelineEvent, ParcelAlert, ParcelNature } from '@/lib/types';

type RefKey = keyof typeof officialRefLabel;
const REF_KEYS = Object.keys(officialRefLabel) as RefKey[];

/** Badges des alertes d'une parcelle (EF-FO-03), du plus grave au moins grave. */
export function ParcelAlertBadges({ alerts }: { alerts?: ParcelAlert[] }) {
  if (!alerts?.length) return null;
  return <>{alerts.map((a, i) => <span key={`${a.code}-${i}`} className={clsx('badge', alertSeverityClass[a.severity])} title={a.message}><AlertTriangle className="h-3 w-3" /> {parcelAlertLabel[a.code]}</span>)}</>;
}

/** Références officielles saisies, sous forme compacte. */
export function OfficialRefs({ o }: { o: LandObject }) {
  const refs = REF_KEYS.filter((k) => o[k]);
  if (!refs.length && !o.nature) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-slate-600">
      {refs.map((k) => <span key={k}>{officialRefLabel[k]} : <strong className="font-mono text-slate-800">{o[k]}</strong></span>)}
      {o.nature && <span>Nature : <strong className="text-slate-800">{parcelNatureLabel[o.nature]}</strong></span>}
    </div>
  );
}

/**
 * Fiche parcelle (CDC ARCHIVA v2.2 §30.1, EF-FO-01 à 04) : identification et références officielles, alertes de
 * cohérence, parties rattachées et chronologie toutes procédures confondues (dans la limite des droits).
 */
export function ParcelSheetModal({ objectId, open, onClose, canEdit, onSaved }: { objectId: string | null; open: boolean; onClose: () => void; canEdit: boolean; onSaved?: () => void }) {
  const can = useCan();
  const [tab, setTab] = useState('fiche');
  const [editing, setEditing] = useState(false);
  const obj = useQuery({ queryKey: ['land-object', objectId], queryFn: () => api<LandObject>(`/land-objects/${objectId}`), enabled: open && !!objectId });
  const timeline = useQuery({ queryKey: ['land-object', objectId, 'timeline'], queryFn: () => api<{ hiddenDossiers: number; events: LandTimelineEvent[] }>(`/land-objects/${objectId}/timeline`), enabled: open && !!objectId && tab === 'chronologie' });
  const parties = useQuery({ queryKey: ['land-object', objectId, 'parties'], queryFn: () => api<DossierPartyRow[]>(`/land-objects/${objectId}/parties`), enabled: open && !!objectId && tab === 'parties' && can('party.read') });
  useEffect(() => { if (open) { setTab('fiche'); setEditing(false); } }, [open, objectId]);
  const o = obj.data;

  return (
    <Modal title={o ? `Fiche parcelle ${o.archivaId ?? ''}` : 'Fiche parcelle'} description={o ? `${o.reference} · ${landTypeLabel[o.type]}${o.locality ? ` · ${o.locality}` : ''}` : undefined} open={open} onClose={onClose} size="lg"
      footer={<button type="button" className="btn-secondary" onClick={onClose}>Fermer</button>}>
      {!o ? <Skeleton rows={6} /> : (
        <div>
          <Tabs current={tab} onChange={setTab} tabs={[{ key: 'fiche', label: 'Identification' }, { key: 'alertes', label: 'Alertes', count: o.alerts?.length }, ...(can('party.read') ? [{ key: 'parties', label: 'Parties' }] : []), { key: 'chronologie', label: 'Chronologie' }]} />
          {tab === 'fiche' && (editing ? <EditForm o={o} onCancel={() => setEditing(false)} onDone={() => { setEditing(false); obj.refetch(); onSaved?.(); }} /> : (
            <div className="space-y-4 text-sm">
              <dl className="grid grid-cols-2 gap-x-6 gap-y-2">
                <Item label="Identifiant ARCHIVA"><span className="font-mono">{o.archivaId ?? '—'}</span></Item>
                <Item label="Référence de travail"><span className="font-mono">{o.reference}</span></Item>
                {REF_KEYS.map((k) => <Item key={k} label={officialRefLabel[k]}><span className="font-mono">{o[k] ?? '—'}</span></Item>)}
                <Item label="Nature">{o.nature ? parcelNatureLabel[o.nature] : '—'}</Item>
                <Item label="Situation juridique">{o.legalStatus ?? '—'}</Item>
                <Item label="Système de coordonnées source">{o.sourceCrs ?? '—'}</Item>
                <Item label="Surface calculée / déclarée">{fmtArea(o.computedAreaSqm)} / {fmtArea(o.declaredAreaSqm)}</Item>
                <Item label="Parcelle mère">{o.parent ? <span className="font-mono">{o.parent.archivaId ?? o.parent.reference}</span> : '—'}</Item>
                <Item label="Parcelles issues">{o.children?.length ? o.children.map((c) => c.archivaId ?? c.reference).join(', ') : '—'}</Item>
              </dl>
              <div>
                <div className="mb-1 text-xs font-medium uppercase tracking-wide text-slate-500">Dossiers liés</div>
                {o.dossiers.length ? <ul className="space-y-1">{o.dossiers.map((d) => <li key={d.dossier.id}><Link className="font-mono text-brand-700 hover:underline" href={`/dossiers/${d.dossier.id}`}>{d.dossier.reference}</Link> <span className="text-slate-600">— {d.dossier.title}</span></li>)}</ul> : <span className="text-slate-500">Aucun dossier visible.</span>}
              </div>
              {canEdit && !o.archivedAt && <button type="button" className="btn-secondary btn-sm" onClick={() => setEditing(true)}><Pencil className="h-3.5 w-3.5" /> Modifier la fiche</button>}
            </div>
          ))}
          {tab === 'alertes' && (!o.alerts?.length ? <Empty icon={ShieldCheck}>Aucune incohérence détectée : références uniques, pas de chevauchement ni de procédure concurrente.</Empty> : (
            <ul className="space-y-2">
              {o.alerts.map((a, i) => (
                <li key={i} className={clsx('rounded-lg border p-3 text-sm', alertSeverityClass[a.severity])}>
                  <div className="font-medium">{parcelAlertLabel[a.code]}</div>
                  <div>{a.message}</div>
                  {!!a.dossiers?.length && <div className="mt-1 text-xs">Dossiers : {a.dossiers.map((d) => <Link key={d.id} className="mr-2 font-mono underline" href={`/dossiers/${d.id}`}>{d.reference}</Link>)}</div>}
                  {!!a.landObjects?.length && <div className="mt-1 text-xs">Fiches : {a.landObjects.map((l) => `${l.archivaId ?? l.reference}${l.overlapSqm ? ` (${fmtArea(l.overlapSqm)})` : ''}`).join(', ')}</div>}
                </li>
              ))}
            </ul>
          ))}
          {tab === 'parties' && (parties.isLoading ? <Skeleton rows={3} /> : !parties.data?.length ? <Empty icon={Users}>Aucune partie rattachée à cette parcelle.</Empty> : (
            <ul className="divide-y divide-slate-100 text-sm">
              {parties.data.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="font-medium text-slate-900">{partyName(r.party)}</span>
                  <span className="badge border-brand-200 bg-brand-50 text-brand-800">{partyRoleLabel[r.role]}</span>
                  {r.share && <span className="text-xs text-slate-500">quote-part {r.share}</span>}
                  {r.dossier && <Link className="ml-auto font-mono text-xs text-brand-700 hover:underline" href={`/dossiers/${r.dossier.id}?tab=parties`}>{r.dossier.reference}</Link>}
                </li>
              ))}
            </ul>
          ))}
          {tab === 'chronologie' && (timeline.isLoading ? <Skeleton rows={4} /> : !timeline.data?.events.length ? <Empty icon={History}>Aucun événement.</Empty> : (
            <div>
              {timeline.data.hiddenDossiers > 0 && <p className="mb-2 text-xs text-slate-500">{timeline.data.hiddenDossiers} dossier(s) lié(s) hors de votre périmètre ne sont pas affichés.</p>}
              <ol className="space-y-2 border-l border-slate-200 pl-4 text-sm">
                {[...timeline.data.events].reverse().map((e) => (
                  <li key={e.id}>
                    <div className="text-slate-900">{eventTypeLabel[e.eventType] ?? e.eventType}{e.dossier ? <> — <Link className="font-mono text-brand-700 hover:underline" href={`/dossiers/${e.dossier.id}`}>{e.dossier.reference}</Link></> : null}</div>
                    <div className="text-xs text-slate-500">{fmtDateTime(e.occurredAt)}{e.actor ? <> · <UserChip user={e.actor} /></> : null}{e.reason ? ` · « ${e.reason} »` : ''}</div>
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><dt className="text-xs text-slate-500">{label}</dt><dd className="text-slate-900">{children}</dd></div>;
}

function EditForm({ o, onCancel, onDone }: { o: LandObject; onCancel: () => void; onDone: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [f, setF] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = { nature: o.nature ?? '', legalStatus: o.legalStatus ?? '', sourceCrs: o.sourceCrs ?? '', name: o.name ?? '' };
    for (const k of REF_KEYS) init[k] = o[k] ?? '';
    return init;
  });
  const set = (k: string) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const m = useMutation({
    mutationFn: () => {
      const json: Record<string, unknown> = { nature: (f.nature || null) as ParcelNature | null, legalStatus: f.legalStatus || null, sourceCrs: f.sourceCrs || null, name: f.name || null };
      for (const k of REF_KEYS) json[k] = f[k] || null;
      return api(`/land-objects/${o.id}`, { method: 'PATCH', json });
    },
    onSuccess: () => { toast.success('Fiche parcelle mise à jour'); qc.invalidateQueries({ queryKey: ['land-object', o.id] }); onDone(); },
    onError: (e) => toast.error(e),
  });
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        {REF_KEYS.map((k) => <Field key={k} label={officialRefLabel[k]}><input className="input font-mono" value={f[k]} onChange={set(k)} /></Field>)}
        <Field label="Nature"><select className="input" value={f.nature} onChange={set('nature')}><option value="">—</option>{(Object.keys(parcelNatureLabel) as ParcelNature[]).map((n) => <option key={n} value={n}>{parcelNatureLabel[n]}</option>)}</select></Field>
        <Field label="Système de coordonnées source" hint="Ex. EPSG:32630 (UTM 30N)"><input className="input font-mono" value={f.sourceCrs} onChange={set('sourceCrs')} /></Field>
        <Field label="Désignation"><input className="input" value={f.name} onChange={set('name')} /></Field>
        <Field label="Situation juridique"><input className="input" value={f.legalStatus} onChange={set('legalStatus')} placeholder="Titrée, ACD en cours, coutumière…" /></Field>
      </div>
      <p className="text-xs text-slate-500">Les références sont normalisées (préfixes « TF », « ACD », « n° » retirés) et contrôlées : un doublon ou un format inattendu apparaît dans l’onglet Alertes.</p>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-secondary btn-sm" onClick={onCancel}>Annuler</button>
        <button type="button" className="btn-primary btn-sm" disabled={m.isPending} onClick={() => m.mutate()}>Enregistrer</button>
      </div>
    </div>
  );
}
