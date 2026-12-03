'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { AlertTriangle, Archive, ArrowRight, Bot, CheckCircle2, History, Link2, Printer, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useToast } from '@/components/toast';
import { Avatar, Card, DossierStateBadge, Empty, Field, Modal, Skeleton } from '@/components/ui';
import { api } from '@/lib/api';
import { dossierStateInfo, fmtDate, fmtDateTime, fmtDuration, fullName, relativeTime } from '@/lib/labels';
import type { ArchivePackage, ArchiveReadiness, ArchiveVerifyResult, DossierStateOverview } from '@/lib/types';

type Action = DossierStateOverview['actions'][number];

/**
 * Onglet « États » : état CDC v2.2 (E01–E25), historique complet des changements d'état (EF-WF-02)
 * et actions explicites permises à l'utilisateur (attente, suspension, litige, clôture, archivage…).
 */
export function DossierStates({ dossierId, overview }: { dossierId: string; overview?: DossierStateOverview; }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [pending, setPending] = useState<Action | null>(null);
  const [reason, setReason] = useState('');
  const [reasonCode, setReasonCode] = useState('');

  const run = useMutation({
    mutationFn: (body: { action: string; reason?: string; reasonCode?: string }) => api(`/dossiers/${dossierId}/state`, { method: 'POST', json: body }),
    onSuccess: () => {
      setPending(null);
      setReason('');
      setReasonCode('');
      qc.invalidateQueries({ queryKey: ['dossier', dossierId] });
      qc.invalidateQueries({ queryKey: ['dossiers'] });
      toast.success('État mis à jour');
    },
    onError: (e) => toast.error(e),
  });

  if (!overview) return <Skeleton rows={5} />;
  const o = overview;
  const info = dossierStateInfo[o.state];
  const start = (a: Action) => {
    setReason('');
    setReasonCode('');
    if (!a.reasonRequired && !a.reasonList && a.action !== 'CLOSE') run.mutate({ action: a.action });
    else setPending(a);
  };
  const canConfirm = !!pending && (!pending.reasonRequired || !!reason.trim() || !!reasonCode);
  const closeBlocked = o.obligations.length > 0;

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="space-y-6">
        <Card title="État du dossier" subtitle={`Depuis le ${fmtDateTime(o.stateChangedAt)} (${relativeTime(o.stateChangedAt)})`}>
          <div className="flex flex-wrap items-center gap-2">
            <DossierStateBadge state={o.state} resumeState={o.resumeState} />
          </div>
          {o.resumeState && (
            <p className="mt-3 text-sm text-slate-600">
              À la reprise, le dossier retrouvera l’état <strong>{dossierStateInfo[o.resumeState].code} {dossierStateInfo[o.resumeState].label}</strong>.
            </p>
          )}
          {(o.stateReason || o.stateReasonCode) && (
            <p className="mt-3 rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-700">
              {o.stateReasonCode && <span className="font-medium">{o.stateReasonCode}</span>}
              {o.stateReasonCode && o.stateReason ? ' — ' : ''}
              {o.stateReason}
            </p>
          )}
          {o.finalizedAt && <p className="mt-3 text-xs text-slate-500">Clos le {fmtDateTime(o.finalizedAt)}</p>}
          {o.archivedAt && <p className="text-xs text-slate-500">Archivé le {fmtDateTime(o.archivedAt)}</p>}
          {o.reopenedFrom && (
            <p className="mt-3 flex items-center gap-1.5 text-sm">
              <Link2 className="h-4 w-4 text-slate-400" /> Réouverture du dossier archivé{' '}
              <Link className="font-mono font-semibold text-brand-700 hover:underline" href={`/dossiers/${o.reopenedFrom.id}`}>{o.reopenedFrom.reference}</Link>
            </p>
          )}
          {o.reopenings.length > 0 && (
            <div className="mt-3 text-sm">
              <div className="eyebrow mb-1">Nouvelles instances</div>
              <ul className="space-y-1">
                {o.reopenings.map((r) => (
                  <li key={r.id} className="flex items-center gap-1.5"><Link2 className="h-4 w-4 text-slate-400" /><Link className="font-mono font-semibold text-brand-700 hover:underline" href={`/dossiers/${r.id}`}>{r.reference}</Link><span className="text-xs text-slate-500">{fmtDateTime(r.createdAt)}</span></li>
                ))}
              </ul>
            </div>
          )}
        </Card>

        {o.durations && (
          <Card title="Répartition des délais" subtitle="Le temps passé chez les tiers ou en litige n’est pas imputé au cabinet (CDC §29.4)">
            <dl className="grid grid-cols-2 gap-3 text-sm">
              {([['Délai interne', o.durations.internalMs, 'text-slate-900'], ['Chez les tiers', o.durations.thirdPartyMs, 'text-sky-800'], ['En litige', o.durations.disputeMs, 'text-red-800'], ['Suspendu', o.durations.suspendedMs, 'text-amber-800']] as const).map(([l, ms, c]) => (
                <div key={l} className="rounded-lg border border-slate-200 px-3 py-2"><dt className="text-xs text-slate-500">{l}</dt><dd className={clsx('font-semibold', c)}>{fmtDuration(ms)}</dd></div>
              ))}
            </dl>
          </Card>
        )}

        <Card title="Actions sur l’état" subtitle={info.tone === 'closed' && !o.actions.length ? 'Aucune action possible dans cet état' : 'Transitions autorisées par le tableau des états (CDC §6.2)'}>
          {o.actions.length === 0 ? (
            <Empty>Aucune action disponible pour vous dans cet état.</Empty>
          ) : (
            <div className="flex flex-col gap-2">
              {o.actions.map((a) => (
                <button
                  key={a.action}
                  type="button"
                  disabled={run.isPending || (a.action === 'CLOSE' && closeBlocked)}
                  className={clsx('justify-between', a.tone === 'primary' ? 'btn-primary' : a.tone === 'danger' ? 'btn-danger' : 'btn-secondary')}
                  onClick={() => start(a)}
                >
                  <span>{a.label}</span>
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] opacity-80"><ArrowRight className="h-3 w-3" />{a.targetCode}</span>
                </button>
              ))}
            </div>
          )}
          {closeBlocked && (
            <div className="mt-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <div className="mb-1 flex items-center gap-1.5 font-medium"><AlertTriangle className="h-4 w-4" /> Clôture impossible (EF-WF-07)</div>
              <ul className="list-disc pl-5">
                {o.obligations.map((ob) => <li key={ob.code}>{ob.label} : {ob.count}</li>)}
              </ul>
            </div>
          )}
          {o.canCancel && o.cancelVia && o.cancelVia.length > 1 && (
            <p className="mt-4 text-xs text-slate-500">L’annulation passera par une suspension tracée (E17 → E19).</p>
          )}
        </Card>

        {(o.state === 'CLOS' || o.state === 'ARCHIVE') && <ProbatoryArchiveCard dossierId={dossierId} state={o.state} />}
      </div>

      <Card className="lg:col-span-2" padded={false} title={<span className="flex items-center gap-2"><History className="h-4 w-4 text-slate-400" /> Historique des états</span>} subtitle={`${o.history.length} changement(s), conservés sans modification possible`}>
        {o.history.length === 0 ? <Empty>Aucun changement d’état enregistré.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px]">
              <thead><tr><th className="th">Date</th><th className="th">Passage</th><th className="th">Par</th><th className="th">Motif</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {[...o.history].reverse().map((h) => (
                  <tr key={h.id} className="tr-hover align-top">
                    <td className="td whitespace-nowrap text-xs text-slate-600">{fmtDateTime(h.occurredAt)}</td>
                    <td className="td">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {h.fromState ? <DossierStateBadge state={h.fromState} compact /> : <span className="text-xs text-slate-400">—</span>}
                        <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                        <DossierStateBadge state={h.toState} />
                      </div>
                      {h.outOfTable && <div className="mt-1 text-[11px] text-amber-700">Passage propre au circuit de ce type de dossier (hors tableau standard)</div>}
                    </td>
                    <td className="td text-xs">
                      {h.actor ? <span className="inline-flex items-center gap-1.5"><Avatar user={h.actor} size="sm" />{fullName(h.actor)}</span> : <span className="inline-flex items-center gap-1 text-slate-500"><Bot className="h-3.5 w-3.5" /> Système</span>}
                      {h.automatic && h.actor && <div className="text-[11px] text-slate-400">enchaînement automatique</div>}
                    </td>
                    <td className="td text-xs text-slate-700">
                      {h.reasonCode && <span className="font-medium">{h.reasonCode}</span>}
                      {h.reasonCode && h.reason ? ' — ' : ''}
                      {h.reason ?? (h.reasonCode ? '' : <span className="text-slate-400">—</span>)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        title={pending?.label ?? ''}
        description={pending ? `Le dossier passera à l’état ${pending.targetCode} ${dossierStateInfo[pending.target].label}. Le changement est tracé dans l’historique et le journal d’audit.` : undefined}
        open={!!pending}
        onClose={() => setPending(null)}
        footer={<>
          <button type="button" className="btn-secondary" onClick={() => setPending(null)}>Fermer</button>
          <button type="button" className={pending?.tone === 'danger' ? 'btn-danger' : 'btn-primary'} disabled={!canConfirm || run.isPending} onClick={() => pending && run.mutate({ action: pending.action, reason: reason.trim() || undefined, reasonCode: reasonCode || undefined })}>Confirmer</button>
        </>}
      >
        <div className="space-y-4">
          {pending?.reasonList && (
            <Field label="Motif" required={pending.reasonRequired} hint="Liste paramétrable dans l’administration (motifs de mise en attente).">
              <select className="input" value={reasonCode} onChange={(e) => setReasonCode(e.target.value)}>
                <option value="">Sélectionner…</option>
                {o.reasons.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </Field>
          )}
          <Field label={pending?.reasonList ? 'Précisions' : 'Motif / commentaire'} required={!!pending?.reasonRequired && !pending.reasonList}>
            <textarea className="input" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus={!pending?.reasonList} />
          </Field>
        </div>
      </Modal>
    </div>
  );
}

function ProbatoryArchiveCard({ dossierId, state }: { dossierId: string; state: 'CLOS' | 'ARCHIVE' }) {
  const toast = useToast();
  const [verified, setVerified] = useState<ArchiveVerifyResult | null>(null);
  const readiness = useQuery({
    queryKey: ['dossier', dossierId, 'archive-readiness'],
    queryFn: () => api<ArchiveReadiness>(`/dossiers/${dossierId}/archive-readiness`),
    enabled: state === 'CLOS',
  });
  const pkg = useQuery({
    queryKey: ['dossier', dossierId, 'archive-package'],
    queryFn: () => api<ArchivePackage | null>(`/dossiers/${dossierId}/archive-package`),
    enabled: state === 'ARCHIVE',
  });
  const verify = useMutation({
    mutationFn: () => api<ArchiveVerifyResult>(`/dossiers/${dossierId}/archive-package/verify`, { method: 'POST' }),
    onSuccess: (res) => {
      setVerified(res);
      if (res.ok) toast.success(`Archive ${res.number} intègre (${res.filesValid}/${res.filesChecked} fichiers vérifiés)`);
      else toast.error({ message: 'Anomalie d’intégrité détectée sur l’archive' });
    },
    onError: (e) => toast.error(e),
  });

  if (state === 'CLOS') {
    const r = readiness.data;
    return (
      <Card title={<span className="flex items-center gap-2"><Archive className="h-4 w-4 text-slate-400" /> Préparation archivage probant</span>} subtitle="Contrôle PDF/A et durée légale avant versement (E16)">
        {readiness.isLoading ? <Skeleton rows={2} /> : !r ? null : (
          <div className="space-y-2 text-xs text-slate-700">
            <div>Pièces actives : <strong>{r.documentCount}</strong> ({r.versionCount} versions) · Conservation : <strong>{r.retentionYears} ans</strong></div>
            <div>Conformité PDF/A : <strong>{r.pdfACompliantCount}/{r.pdfCount}</strong> PDF conforme(s)</div>
            {r.nonCompliant.length > 0 && (
              <div className={clsx('rounded-md border px-2.5 py-2', r.requirePdfA ? 'border-red-200 bg-red-50 text-red-800' : 'border-amber-200 bg-amber-50 text-amber-900')}>
                <div className="font-medium">{r.requirePdfA ? 'Versement bloqué (PDF/A exigé)' : 'Avertissement : pièces PDF non PDF/A'}</div>
                <ul className="mt-1 list-disc pl-4">
                  {r.nonCompliant.slice(0, 5).map((f) => <li key={`${f.documentId}-${f.version}`}>{f.title} (v{f.version} — {f.fileName})</li>)}
                </ul>
              </div>
            )}
          </div>
        )}
      </Card>
    );
  }

  const p = pkg.data;
  return (
    <Card title={<span className="flex items-center gap-2"><Archive className="h-4 w-4 text-emerald-600" /> Bordereau de versement probant</span>} subtitle={p ? `Scellé le ${fmtDateTime(p.sealedAt)}` : 'Archive scellée'}>
      {pkg.isLoading ? <Skeleton rows={3} /> : !p ? <p className="text-xs text-slate-500">Aucun bordereau de versement enregistré (archive antérieure à la v2.2).</p> : (
        <div className="space-y-3 text-xs text-slate-700">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-sm font-semibold text-slate-900">{p.number}</span>
            <span className="badge border-emerald-200 bg-emerald-50 text-emerald-800">Conservation {p.retentionYears} ans{p.retentionUntil ? ` (jusqu’au ${fmtDate(p.retentionUntil)})` : ''}</span>
          </div>
          <div>Pièces scellées : <strong>{p.documentCount}</strong> · PDF/A : <strong>{p.pdfACompliantCount}/{p.pdfCount}</strong>{p.sealedBy ? ` · par ${fullName(p.sealedBy)}` : ''}</div>
          <div className="rounded bg-slate-50 p-2 font-mono text-[11px] break-all text-slate-600">
            <span className="text-slate-400">SHA-256 manifeste : </span>{p.manifestSha256}
          </div>
          {verified && (
            <div className={clsx('rounded-md border px-2.5 py-2', verified.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-200 bg-red-50 text-red-900')}>
              <div className="flex items-center gap-1.5 font-medium">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {verified.ok ? 'Intégrité cryptographique confirmée' : 'Anomalie détectée'}
              </div>
              <div className="mt-0.5 text-[11px]">
                Manifeste : {verified.manifestValid ? 'OK' : 'ALTÉRÉ'} · Fichiers sur disque : {verified.filesValid}/{verified.filesChecked} · Journal chaîné : {verified.eventChainOk ? 'OK' : 'ROMPU'}
              </div>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-secondary btn-xs" disabled={verify.isPending} onClick={() => verify.mutate()}>
              <ShieldCheck className="h-3.5 w-3.5" /> Vérifier l’intégrité
            </button>
            <button type="button" className="btn-ghost btn-xs" onClick={() => printArchiveSlip(p)}>
              <Printer className="h-3.5 w-3.5" /> Imprimer le bordereau
            </button>
          </div>
        </div>
      )}
    </Card>
  );
}

function esc(v: string) {
  return v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function printArchiveSlip(p: ArchivePackage) {
  const w = window.open('', '_blank', 'width=840,height=920');
  if (!w) return;
  const m = p.manifest as { dossier?: { reference?: string; title?: string }; documents?: { title: string; className: string; versions: { version: number; fileName: string; sha256: string; pdfAConformance?: string | null }[] }[] };
  const rows = (m.documents ?? [])
    .flatMap((d) =>
      d.versions.map(
        (v) =>
          `<tr><td>${esc(d.title)}<br/><small>${esc(d.className)}</small></td><td>v${v.version} — ${esc(v.fileName)}</td><td>${esc(v.pdfAConformance ?? '—')}</td><td style="font-family:monospace;font-size:10px;word-break:break-all">${esc(v.sha256)}</td></tr>`,
      ),
    )
    .join('');
  w.document.write(`<!doctype html><html lang="fr"><head><meta charset="utf-8"/><title>Bordereau de versement ${esc(p.number)}</title><style>body{font-family:system-ui,sans-serif;padding:28px;color:#0f172a;font-size:12px}h1{font-size:18px;margin:0 0 6px}table{width:100%;border-collapse:collapse;margin-top:14px}th,td{border:1px solid #cbd5e1;padding:6px 8px;text-align:left;vertical-align:top}th{background:#f8fafc;font-size:11px;text-transform:uppercase}.box{background:#f8fafc;border:1px solid #e2e8f0;padding:10px;border-radius:6px;margin:10px 0}</style></head><body><h1>Bordereau de versement en archive probante — ${esc(p.number)}</h1><div class="box"><strong>Dossier :</strong> ${esc(m.dossier?.reference ?? '')} — ${esc(m.dossier?.title ?? '')}<br/><strong>Date de scellement :</strong> ${esc(fmtDateTime(p.sealedAt))}<br/><strong>Conservation :</strong> ${p.retentionYears} ans${p.retentionUntil ? ` (jusqu’au ${esc(fmtDate(p.retentionUntil))})` : ''}<br/><strong>Empreinte SHA-256 du manifeste :</strong> <span style="font-family:monospace">${esc(p.manifestSha256)}</span>${p.lastEventHash ? `<br/><strong>Ancre Event Log :</strong> seq #${p.lastEventSeq} — <span style="font-family:monospace">${esc(p.lastEventHash)}</span>` : ''}</div><table><thead><tr><th>Document</th><th>Version & fichier</th><th>PDF/A</th><th>Empreinte SHA-256</th></tr></thead><tbody>${rows}</tbody></table><script>window.print()</script></body></html>`);
  w.document.close();
}
