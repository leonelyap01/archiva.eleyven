'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { BookOpen, Copy, Download, KeyRound, Play, Plus, RefreshCw, RotateCcw, Send, Trash2, Webhook } from 'lucide-react';
import { useState } from 'react';
import { useToast } from '@/components/toast';
import { Card, Empty, Field, Modal, Pagination, Skeleton, Toggle } from '@/components/ui';
import { api, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDateTime, fullName, relativeTime } from '@/lib/labels';
import type { Paged, Ref, UserPublic } from '@/lib/types';

interface Status { publicApiUrl: string; docsUrl: string; scopes: Record<string, string>; events: Record<string, string>; channels: { push: boolean; sms: boolean } }
interface ApiClientRow { id: string; name: string; keyPrefix: string; scopes: string[]; createdAt: string; lastUsedAt: string | null; expiresAt: string | null; revokedAt: string | null; defaultOwner: { firstName: string; lastName: string } | null; partner: { name: string } | null; defaultBranch: { code: string; name: string } | null }
interface WebhookRow { id: string; name: string; url: string; events: string[]; active: boolean; consecutiveFailures: number; createdAt: string; deliveries: Record<string, number> }
interface Delivery { id: string; eventType: string; status: string; attempts: number; lastStatusCode: number | null; lastError: string | null; nextAttemptAt: string; deliveredAt: string | null; createdAt: string; endpoint: { name: string } }

const statusClass: Record<string, string> = { SUCCESS: 'border-emerald-200 bg-emerald-50 text-emerald-800', PENDING: 'border-slate-200 bg-slate-50 text-slate-700', FAILED: 'border-amber-200 bg-amber-50 text-amber-800', ABANDONED: 'border-red-200 bg-red-50 text-red-800' };
const statusLabel: Record<string, string> = { SUCCESS: 'Livré', PENDING: 'En attente', FAILED: 'Relance prévue', ABANDONED: 'Abandonné' };

/** Onglet « Intégrations » de l'administration (L9). */
export function IntegrationsAdmin() {
  const can = useCan();
  const status = useQuery({ queryKey: ['integrations', 'status'], queryFn: () => api<Status>('/integrations/status'), enabled: can('integration.manage') });
  const s = status.data;
  return (
    <div className="space-y-6">
      {can('integration.manage') && (
        <div className="grid gap-4 md:grid-cols-3">
          <Card title="API d’intégration" subtitle="Version 1, documentée (OpenAPI)">
            {s ? <div className="space-y-2 text-sm"><p className="font-mono text-xs break-all text-slate-600">{s.publicApiUrl}</p><a className="btn-secondary btn-sm" href={s.docsUrl} target="_blank" rel="noreferrer"><BookOpen className="h-3.5 w-3.5" /> Documentation</a></div> : <Skeleton rows={2} />}
          </Card>
          <Card title="Notifications mobiles" subtitle="Canaux configurés sur la plateforme">
            {s ? <ul className="space-y-1 text-sm"><li>Push (application installée) : <strong className={s.channels.push ? 'text-emerald-700' : 'text-slate-500'}>{s.channels.push ? 'actif' : 'non configuré'}</strong></li><li>SMS : <strong className={s.channels.sms ? 'text-emerald-700' : 'text-slate-500'}>{s.channels.sms ? 'actif' : 'non configuré'}</strong></li></ul> : <Skeleton rows={2} />}
          </Card>
          <AccountingCard />
        </div>
      )}
      {!can('integration.manage') && <AccountingCard />}
      {can('integration.manage') && s && <ApiClients status={s} />}
      {can('integration.manage') && s && <Webhooks status={s} />}
    </div>
  );
}

function AccountingCard() {
  const can = useCan();
  const now = new Date();
  const [from, setFrom] = useState(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`);
  const [to, setTo] = useState(now.toISOString().slice(0, 10));
  if (!can('finance.export')) return null;
  return (
    <Card title="Export comptable" subtitle="Journaux ventes et trésorerie — plan SYSCOHADA (comptes dans Paramètres › compta.*)">
      <div className="flex flex-wrap items-end gap-2">
        <label className="w-36"><span className="label">Du</span><input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="w-36"><span className="label">Au</span><input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <a className="btn-primary" href={`/api/integrations/accounting/journal.csv${qs({ from, to })}`}><Download className="h-4 w-4" /> CSV</a>
      </div>
    </Card>
  );
}

function OnceSecret({ label, value, onClose }: { label: string; value: string; onClose: () => void }) {
  const toast = useToast();
  return (
    <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-900" role="status">
      <p className="mb-2 font-medium">{label} — affiché une seule fois : copiez-le maintenant et conservez-le en lieu sûr.</p>
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 rounded bg-white px-2 py-1 font-mono text-xs break-all select-all">{value}</code>
        <button type="button" className="btn-secondary btn-xs" onClick={() => navigator.clipboard.writeText(value).then(() => toast.success('Copié'), () => undefined)}><Copy className="h-3.5 w-3.5" /> Copier</button>
        <button type="button" className="btn-ghost btn-xs" onClick={onClose}>C’est noté</button>
      </div>
    </div>
  );
}

function ApiClients({ status }: { status: Status }) {
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({ queryKey: ['integrations', 'clients'], queryFn: () => api<ApiClientRow[]>('/integrations/api-clients') });
  const users = useQuery({ queryKey: ['users', 'active'], queryFn: () => api<Paged<UserPublic>>('/users?pageSize=200&active=true') });
  const branches = useQuery({ queryKey: ['branches'], queryFn: () => api<Ref[]>('/branches') });
  const partners = useQuery({ queryKey: ['partners'], queryFn: () => api<Paged<Ref> | Ref[]>('/partners?pageSize=200') });
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<{ name: string; scopes: string[]; defaultOwnerId: string; defaultBranchId: string; partnerId: string; expiresAt: string }>({ name: '', scopes: ['dossiers:read'], defaultOwnerId: '', defaultBranchId: '', partnerId: '', expiresAt: '' });
  const [secret, setSecret] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<ApiClientRow | null>(null);
  const [reason, setReason] = useState('');
  const partnerList = Array.isArray(partners.data) ? partners.data : partners.data?.items ?? [];
  const create = useMutation({
    mutationFn: () => api<{ key: string }>('/integrations/api-clients', { method: 'POST', json: { name: f.name, scopes: f.scopes, defaultOwnerId: f.defaultOwnerId, defaultBranchId: f.defaultBranchId, partnerId: f.partnerId || null, expiresAt: f.expiresAt ? new Date(f.expiresAt).toISOString() : null } }),
    onSuccess: (r) => { setOpen(false); setSecret(r.key); qc.invalidateQueries({ queryKey: ['integrations', 'clients'] }); },
    onError: (e) => toast.error(e),
  });
  const revoke = useMutation({
    mutationFn: () => api(`/integrations/api-clients/${revoking!.id}/revoke`, { method: 'POST', json: { reason } }),
    onSuccess: () => { setRevoking(null); setReason(''); qc.invalidateQueries({ queryKey: ['integrations', 'clients'] }); toast.success('Clé révoquée'); },
    onError: (e) => toast.error(e),
  });
  return (
    <Card title={<span className="flex items-center gap-2"><KeyRound className="h-4 w-4 text-slate-400" /> Clés d’API</span>} subtitle="Site web du cabinet, partenaires, logiciel comptable : une clé par système, révocable à tout moment" padded={false}
      actions={<button type="button" className="btn-primary btn-sm" onClick={() => setOpen(true)}><Plus className="h-3.5 w-3.5" /> Nouvelle clé</button>}>
      {secret && <div className="p-4"><OnceSecret label="Clé d’API" value={secret} onClose={() => setSecret(null)} /></div>}
      {list.isLoading ? <Skeleton rows={3} className="p-5" /> : !list.data?.length ? <Empty icon={KeyRound}>Aucune clé d’API.</Empty> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px]">
            <thead><tr><th className="th">Nom</th><th className="th">Clé</th><th className="th">Portées</th><th className="th">Demandes adressées à</th><th className="th">Dernière utilisation</th><th className="th" /></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {list.data.map((c) => (
                <tr key={c.id} className={clsx('tr-hover', c.revokedAt && 'opacity-50')}>
                  <td className="td"><div className="font-medium text-slate-900">{c.name}</div><div className="text-xs text-slate-500">{c.partner ? `Partenaire : ${c.partner.name}` : 'Accès cabinet'}{c.expiresAt ? ` · expire le ${fmtDateTime(c.expiresAt)}` : ''}</div></td>
                  <td className="td font-mono text-xs">{c.keyPrefix}…</td>
                  <td className="td text-xs">{c.scopes.map((sc) => <span key={sc} className="badge mr-1 border-slate-200 bg-slate-50 text-slate-700">{sc}</span>)}</td>
                  <td className="td text-sm">{fullName(c.defaultOwner)}<div className="text-xs text-slate-500">{c.defaultBranch?.name}</div></td>
                  <td className="td text-xs">{c.revokedAt ? <span className="text-red-700">Révoquée {relativeTime(c.revokedAt)}</span> : c.lastUsedAt ? relativeTime(c.lastUsedAt) : 'Jamais'}</td>
                  <td className="td text-right">{!c.revokedAt && <button type="button" className="btn-ghost btn-sm text-red-700" onClick={() => setRevoking(c)}>Révoquer</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="Nouvelle clé d’API" description="La clé complète n’est affichée qu’une fois. Les demandes de dossier reçues sont confiées au collaborateur choisi."
        footer={<><button type="button" className="btn-secondary" onClick={() => setOpen(false)}>Annuler</button><button type="button" className="btn-primary" disabled={!f.name.trim() || !f.scopes.length || !f.defaultOwnerId || !f.defaultBranchId || create.isPending} onClick={() => create.mutate()}>Créer la clé</button></>}>
        <div className="space-y-3">
          <Field label="Nom" required><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Ex. : Site web du cabinet" /></Field>
          <Field label="Portées" required>
            <div className="space-y-1.5">{Object.entries(status.scopes).map(([k, label]) => <label key={k} className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand-600" checked={f.scopes.includes(k)} onChange={(e) => setF({ ...f, scopes: e.target.checked ? [...f.scopes, k] : f.scopes.filter((x) => x !== k) })} /><span className="font-mono text-xs">{k}</span> — {label}</label>)}</div>
          </Field>
          <Field label="Destinataire des demandes" required><select className="input" value={f.defaultOwnerId} onChange={(e) => setF({ ...f, defaultOwnerId: e.target.value })}><option value="">Choisir…</option>{users.data?.items.map((u) => <option key={u.id} value={u.id}>{u.lastName} {u.firstName}</option>)}</select></Field>
          <Field label="Succursale par défaut" required><select className="input" value={f.defaultBranchId} onChange={(e) => setF({ ...f, defaultBranchId: e.target.value })}><option value="">Choisir…</option>{branches.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
          <Field label="Partenaire représenté" hint="Facultatif : ses demandes portent l’origine « Partenaire » et il ne voit que ses dossiers."><select className="input" value={f.partnerId} onChange={(e) => setF({ ...f, partnerId: e.target.value })}><option value="">Aucun (accès cabinet)</option>{partnerList.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          <Field label="Expiration" hint="Facultatif"><input className="input" type="date" value={f.expiresAt} onChange={(e) => setF({ ...f, expiresAt: e.target.value })} /></Field>
        </div>
      </Modal>
      <Modal open={!!revoking} onClose={() => setRevoking(null)} title="Révoquer la clé" description={revoking ? `« ${revoking.name} » cessera immédiatement de fonctionner.` : ''}
        footer={<><button type="button" className="btn-secondary" onClick={() => setRevoking(null)}>Annuler</button><button type="button" className="btn-danger" disabled={reason.trim().length < 3 || revoke.isPending} onClick={() => revoke.mutate()}>Révoquer</button></>}>
        <Field label="Motif" required><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </Modal>
    </Card>
  );
}

function Webhooks({ status }: { status: Status }) {
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({ queryKey: ['integrations', 'webhooks'], queryFn: () => api<WebhookRow[]>('/integrations/webhooks') });
  const [page, setPage] = useState(1);
  const deliveries = useQuery({ queryKey: ['integrations', 'deliveries', page], queryFn: () => api<Paged<Delivery>>(`/integrations/webhook-deliveries${qs({ page, pageSize: 15 })}`), refetchInterval: 30_000 });
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<{ name: string; url: string; events: string[] }>({ name: '', url: 'https://', events: ['DOSSIER.CREATED', 'DOSSIER.CLOSED'] });
  const [secret, setSecret] = useState<string | null>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['integrations', 'webhooks'] }); qc.invalidateQueries({ queryKey: ['integrations', 'deliveries'] }); };
  const create = useMutation({ mutationFn: () => api<{ secret: string }>('/integrations/webhooks', { method: 'POST', json: f }), onSuccess: (r) => { setOpen(false); setSecret(r.secret); refresh(); }, onError: (e) => toast.error(e) });
  const act = useMutation({
    mutationFn: ({ path, method = 'POST', json }: { path: string; method?: string; json?: unknown }) => api<{ status?: string; lastError?: string | null; secret?: string }>(path, { method, json }),
    onSuccess: (r) => { refresh(); if (r?.secret) setSecret(r.secret); else if (r?.status) (r.status === 'SUCCESS' ? toast.success('Réception confirmée par le destinataire') : toast.error(`Échec : ${r.lastError ?? r.status}`)); },
    onError: (e) => toast.error(e),
  });
  return (
    <Card title={<span className="flex items-center gap-2"><Webhook className="h-4 w-4 text-slate-400" /> Webhooks</span>} subtitle="Événements du cabinet transmis en temps réel à vos systèmes (signature HMAC, relances automatiques pendant 24 h)" padded={false}
      actions={<><button type="button" className="btn-ghost btn-sm" onClick={() => act.mutate({ path: '/integrations/webhooks/run' })} title="Traiter la file maintenant"><Play className="h-3.5 w-3.5" /></button><button type="button" className="btn-primary btn-sm" onClick={() => setOpen(true)}><Plus className="h-3.5 w-3.5" /> Nouveau webhook</button></>}>
      {secret && <div className="p-4"><OnceSecret label="Secret de signature" value={secret} onClose={() => setSecret(null)} /></div>}
      {list.isLoading ? <Skeleton rows={2} className="p-5" /> : !list.data?.length ? <Empty icon={Webhook}>Aucun webhook.</Empty> : (
        <ul className="divide-y divide-slate-100">
          {list.data.map((w) => (
            <li key={w.id} className="flex flex-wrap items-start gap-3 px-5 py-3">
              <Toggle checked={w.active} label={`Activer ${w.name}`} onChange={(v) => act.mutate({ path: `/integrations/webhooks/${w.id}`, method: 'PATCH', json: { active: v } })} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-slate-900">{w.name}</p>
                <p className="font-mono text-xs break-all text-slate-500">{w.url}</p>
                <p className="mt-1 text-xs text-slate-500">{w.events.map((e) => status.events[e] ?? e).join(' · ')}</p>
                <p className="mt-1 text-xs text-slate-400">{w.deliveries.SUCCESS ?? 0} livré(s) · {w.deliveries.FAILED ?? 0} en relance · {w.deliveries.ABANDONED ?? 0} abandonné(s){w.consecutiveFailures ? ` · ${w.consecutiveFailures} échec(s) consécutif(s)` : ''}</p>
              </div>
              <div className="flex gap-1">
                <button type="button" className="btn-secondary btn-sm" onClick={() => act.mutate({ path: `/integrations/webhooks/${w.id}/test` })}><Send className="h-3.5 w-3.5" /> Tester</button>
                <button type="button" className="btn-ghost btn-sm" onClick={() => { if (confirm('Générer un nouveau secret ? L’ancien cesse immédiatement de signer.')) act.mutate({ path: `/integrations/webhooks/${w.id}/rotate-secret` }); }} title="Nouveau secret"><RefreshCw className="h-3.5 w-3.5" /></button>
                <button type="button" className="btn-ghost btn-sm text-red-700" onClick={() => { if (confirm(`Supprimer le webhook « ${w.name} » ?`)) act.mutate({ path: `/integrations/webhooks/${w.id}`, method: 'DELETE' }); }} aria-label="Supprimer"><Trash2 className="h-3.5 w-3.5" /></button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="border-t border-slate-100 px-5 pt-4 pb-2"><h3 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">Dernières livraisons</h3></div>
      {!deliveries.data?.items.length ? <Empty icon={Send}>Aucune livraison.</Empty> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px]">
            <thead><tr><th className="th">Date</th><th className="th">Webhook</th><th className="th">Événement</th><th className="th">Statut</th><th className="th">Détail</th><th className="th" /></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {deliveries.data.items.map((d) => (
                <tr key={d.id} className="tr-hover">
                  <td className="td text-xs whitespace-nowrap">{fmtDateTime(d.createdAt)}</td>
                  <td className="td text-sm">{d.endpoint.name}</td>
                  <td className="td font-mono text-xs">{d.eventType}</td>
                  <td className="td"><span className={clsx('badge', statusClass[d.status])}>{statusLabel[d.status] ?? d.status}</span></td>
                  <td className="td text-xs text-slate-500">{d.status === 'SUCCESS' ? `HTTP ${d.lastStatusCode} · ${d.attempts} tentative(s)` : d.lastError ? `${d.lastError}${d.status === 'FAILED' ? ` · prochaine tentative ${relativeTime(d.nextAttemptAt)}` : ''}` : '—'}</td>
                  <td className="td text-right">{(d.status === 'FAILED' || d.status === 'ABANDONED') && <button type="button" className="btn-ghost btn-xs" onClick={() => act.mutate({ path: `/integrations/webhook-deliveries/${d.id}/retry` })}><RotateCcw className="h-3.5 w-3.5" /> Renvoyer</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {deliveries.data && <Pagination page={deliveries.data.page} pageCount={deliveries.data.pageCount} total={deliveries.data.total} onChange={setPage} />}
      <Modal open={open} onClose={() => setOpen(false)} title="Nouveau webhook" description="SIGTAF enverra une requête POST signée à cette adresse (HTTPS) pour chaque événement choisi."
        footer={<><button type="button" className="btn-secondary" onClick={() => setOpen(false)}>Annuler</button><button type="button" className="btn-primary" disabled={!f.name.trim() || !f.url.startsWith('http') || !f.events.length || create.isPending} onClick={() => create.mutate()}>Créer</button></>}>
        <div className="space-y-3">
          <Field label="Nom" required><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Ex. : ERP du cabinet" /></Field>
          <Field label="URL de réception" required><input className="input font-mono text-xs" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} /></Field>
          <Field label="Événements" required>
            <div className="grid gap-1.5 sm:grid-cols-2">{Object.entries(status.events).map(([k, label]) => <label key={k} className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand-600" checked={f.events.includes(k)} onChange={(e) => setF({ ...f, events: e.target.checked ? [...f.events, k] : f.events.filter((x) => x !== k) })} />{label}</label>)}</div>
          </Field>
        </div>
      </Modal>
    </Card>
  );
}
