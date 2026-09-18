'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { AlertTriangle, BellRing, Camera, CheckCircle2, Clock, CloudOff, CloudUpload, Download, MapPin, Navigation, Phone, RefreshCw, RotateCcw, Trash2, Wifi } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { HOLDER_ACTIONS } from '@/components/assignment-actions';
import { useToast } from '@/components/toast';
import { AssignmentStatusBadge, DueDate, Empty, Field, Modal, PageHeader, PriorityBadge, Skeleton } from '@/components/ui';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { fmtDateTime, relativeTime } from '@/lib/labels';
import { compressImage, currentPosition, discard, enqueue, flushQueue, listQueue, onQueueChange, QueuedAction, retry } from '@/lib/offline';
import { enablePush, pushState, PushState, useInstallPrompt, useOnline } from '@/lib/pwa';
import type { AssignmentRole, AssignmentStatus, Priority } from '@/lib/types';

interface FieldTask {
  id: string;
  role: AssignmentRole;
  status: AssignmentStatus;
  statusReason: string | null;
  instructions: string | null;
  dueAt: string | null;
  lastActivityAt: string;
  correctionCycles: number;
  step: { id: string; position: number; name: string };
  dossier: {
    id: string;
    reference: string;
    title: string;
    priority: Priority;
    urgent: boolean;
    landReference: string | null;
    locality: string | null;
    district: string | null;
    client: { name: string; firstName: string | null; phone: string | null };
    parcel: string | null;
    position: { lat: number; lng: number } | null;
    documents: number;
  };
  /** Action enregistrée hors ligne, pas encore transmise. */
  pendingLabel?: string;
}
interface FieldData {
  generatedAt: string;
  hoursToday: number;
  tasks: FieldTask[];
}

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Terrain (L9) : les tâches de l'agent, utilisables sur téléphone et hors connexion. Les actions
 * (statuts, photos géolocalisées, temps) sont mises en file et transmises au retour du réseau.
 */
export default function TerrainPage() {
  const { user } = useMe();
  const toast = useToast();
  const qc = useQueryClient();
  const online = useOnline();
  const { canInstall, install } = useInstallPrompt();
  const snapshotKey = `sigtaf-field-${user.id}`;
  const [queue, setQueue] = useState<QueuedAction[]>([]);
  const [push, setPush] = useState<PushState | null>(null);
  const [dialog, setDialog] = useState<{ kind: 'reason'; task: FieldTask; action: string; label: string } | { kind: 'time'; task: FieldTask } | null>(null);
  const [text, setText] = useState('');
  const [hours, setHours] = useState('1');
  const photoInput = useRef<HTMLInputElement>(null);
  const photoTask = useRef<FieldTask | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const snapshot = (): FieldData | undefined => {
    try {
      const raw = localStorage.getItem(snapshotKey);
      return raw ? (JSON.parse(raw) as FieldData) : undefined;
    } catch {
      return undefined;
    }
  };
  const field = useQuery({
    queryKey: ['field'],
    queryFn: async () => {
      const d = await api<FieldData>('/me/field');
      try {
        localStorage.setItem(snapshotKey, JSON.stringify(d));
      } catch {
        /* stockage plein ou désactivé */
      }
      return d;
    },
    initialData: snapshot,
    initialDataUpdatedAt: 0,
    refetchInterval: online ? 60_000 : false,
    retry: false,
  });

  const refreshQueue = useCallback(() => void listQueue(user.id).then(setQueue).catch(() => undefined), [user.id]);
  const sync = useCallback(async () => {
    const r = await flushQueue(user.id);
    if (r.sent) {
      toast.success(`${r.sent} action(s) synchronisée(s)`);
      qc.invalidateQueries({ queryKey: ['field'] });
    }
    if (r.failed) toast.error(`${r.failed} action(s) refusée(s) : voir la file ci-dessous`);
  }, [user.id, qc, toast]);

  useEffect(() => {
    refreshQueue();
    const off = onQueueChange(refreshQueue);
    void pushState().then(setPush);
    return off;
  }, [refreshQueue]);
  useEffect(() => {
    if (online) void sync();
    const t = setInterval(() => navigator.onLine && void sync(), 30_000);
    return () => clearInterval(t);
  }, [online, sync]);

  const pending = queue.filter((q) => q.status === 'PENDING');
  const failed = queue.filter((q) => q.status === 'FAILED');
  const data = field.data;
  const pendingByTask = new Map<string, string>();
  for (const q of pending) {
    const m = q.path.match(/assignments\/([^/]+)\/transition/);
    if (m) pendingByTask.set(m[1], q.label);
  }

  async function queueAction(action: Omit<QueuedAction, 'id' | 'createdAt' | 'status' | 'attempts' | 'userId'>) {
    await enqueue({ ...action, userId: user.id });
    toast.success(online ? 'Envoi en cours…' : 'Enregistré : sera envoyé au retour du réseau');
    if (online) void sync();
  }

  async function transition(task: FieldTask, action: string, label: string, reason?: string) {
    await queueAction({ label: `${task.dossier.reference} — ${label}`, method: 'POST', path: `/assignments/${task.id}/transition`, json: { action, reason: reason || undefined } });
  }

  async function onPhoto(file: File | undefined) {
    const task = photoTask.current;
    if (!file || !task) return;
    setBusy(task.id);
    try {
      const [blob, pos] = await Promise.all([compressImage(file), currentPosition()]);
      const now = new Date();
      const fields: Record<string, string> = { title: `Photo terrain — ${task.step.name} — ${now.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}`, classCode: 'PHOTO_TERRAIN', stepId: task.step.id, capturedAt: now.toISOString() };
      if (pos) Object.assign(fields, { captureLat: String(pos.coords.latitude), captureLng: String(pos.coords.longitude), captureAccuracyM: String(Math.round(pos.coords.accuracy * 10) / 10) });
      await queueAction({ label: `${task.dossier.reference} — photo${pos ? ` (±${Math.round(pos.coords.accuracy)} m)` : ' (sans position)'}`, method: 'POST', path: `/dossiers/${task.dossier.id}/documents`, form: { fields, file: blob, fileName: `photo-${now.getTime()}.jpg` } });
      if (!pos) toast.error('Position GPS indisponible : la photo est enregistrée sans coordonnées');
    } finally {
      setBusy(null);
      if (photoInput.current) photoInput.current.value = '';
    }
  }

  const route = (p: { lat: number; lng: number }) => `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`;

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Terrain"
        subtitle={<span className="flex flex-wrap items-center gap-2">{online ? <span className="inline-flex items-center gap-1 text-emerald-700"><Wifi className="h-3.5 w-3.5" /> En ligne</span> : <span className="inline-flex items-center gap-1 text-amber-700"><CloudOff className="h-3.5 w-3.5" /> Hors connexion — vos actions sont conservées</span>}{data && <span className="text-slate-400">· mis à jour {relativeTime(data.generatedAt)}</span>}</span>}
        actions={<button type="button" className="btn-secondary" onClick={() => { void field.refetch(); void sync(); }} disabled={!online}><RefreshCw className={clsx('h-4 w-4', field.isFetching && 'animate-spin')} /> Actualiser</button>}
      />

      {(canInstall || push === 'off') && (
        <div className="mb-4 flex flex-wrap gap-2">
          {canInstall && <button type="button" className="btn-secondary btn-sm" onClick={() => void install()}><Download className="h-3.5 w-3.5" /> Installer l’application</button>}
          {push === 'off' && <button type="button" className="btn-secondary btn-sm" onClick={async () => { const s = await enablePush().catch(() => 'off' as const); setPush(s); if (s === 'on') { toast.success('Notifications activées sur cet appareil'); await api('/me/push/test', { method: 'POST' }).catch(() => undefined); } else if (s === 'denied') toast.error('Notifications refusées dans les réglages du navigateur'); }}><BellRing className="h-3.5 w-3.5" /> Recevoir les notifications</button>}
        </div>
      )}

      {(pending.length > 0 || failed.length > 0) && (
        <section className="mb-4 rounded-xl border border-amber-200 bg-amber-50/60 p-3">
          <div className="mb-2 flex items-center justify-between gap-2 text-sm font-medium text-amber-900">
            <span className="flex items-center gap-2"><CloudUpload className="h-4 w-4" /> {pending.length} action(s) en attente d’envoi{failed.length ? ` · ${failed.length} refusée(s)` : ''}</span>
            {online && pending.length > 0 && <button type="button" className="btn-secondary btn-xs" onClick={() => void sync()}>Envoyer</button>}
          </div>
          <ul className="space-y-1.5 text-xs">
            {queue.map((q) => (
              <li key={q.id} className="flex items-start gap-2 rounded-md bg-white px-2.5 py-1.5">
                {q.status === 'FAILED' ? <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" /> : <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />}
                <span className="min-w-0 flex-1"><span className="text-slate-800">{q.label}</span><span className="block text-slate-400">{fmtDateTime(q.createdAt)}{q.error ? ` — ${q.error}` : ''}</span></span>
                {q.status === 'FAILED' && <button type="button" className="btn-ghost btn-xs" onClick={() => void retry(q.id).then(sync)} aria-label="Réessayer"><RotateCcw className="h-3.5 w-3.5" /></button>}
                <button type="button" className="btn-ghost btn-xs text-red-700" onClick={() => { if (confirm('Abandonner cette action ?')) void discard(q.id); }} aria-label="Abandonner"><Trash2 className="h-3.5 w-3.5" /></button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!data ? (field.isLoading ? <Skeleton rows={5} /> : <Empty icon={CloudOff}>Données indisponibles hors connexion : ouvrez cette page une première fois avec du réseau.</Empty>) : (
        <>
          <p className="mb-3 flex items-center gap-2 text-sm text-slate-600"><Clock className="h-4 w-4 text-slate-400" /> {data.hoursToday.toLocaleString('fr-FR')} h imputée(s) aujourd’hui · {data.tasks.length} tâche(s) ouverte(s)</p>
          {data.tasks.length === 0 ? <Empty icon={CheckCircle2}>Aucune tâche ouverte.</Empty> : (
            <ul className="space-y-3">
              {data.tasks.map((t) => {
                const actions = t.role === 'EXECUTANT' ? HOLDER_ACTIONS[t.status] : t.status === 'OUVERT' ? HOLDER_ACTIONS.OUVERT : [];
                const waiting = pendingByTask.get(t.id);
                const client = `${t.dossier.client.name}${t.dossier.client.firstName ? ` ${t.dossier.client.firstName}` : ''}`;
                return (
                  <li key={t.id} className="card overflow-hidden">
                    <div className="p-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link href={`/dossiers/${t.dossier.id}?tab=workflow`} className="font-mono text-sm font-semibold text-brand-700">{t.dossier.reference}</Link>
                        <PriorityBadge priority={t.dossier.priority} urgent={t.dossier.urgent} />
                        <AssignmentStatusBadge status={t.status} />
                        {waiting && <span className="badge border-amber-200 bg-amber-50 text-amber-800"><Clock className="h-3 w-3" /> {waiting.split(' — ').pop()} (en attente)</span>}
                      </div>
                      <p className="mt-1 text-sm font-medium text-slate-900">{t.dossier.title}</p>
                      <p className="text-xs text-slate-500">Étape {t.step.position} · {t.step.name}{t.dueAt && <> · échéance <DueDate value={t.dueAt} compact /></>}</p>
                      {t.instructions && <p className="mt-2 rounded-md bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700">« {t.instructions} »</p>}
                      {t.statusReason && <p className="mt-1 text-xs text-amber-700 italic">{t.statusReason}</p>}
                      <div className="mt-3 grid gap-1.5 text-sm text-slate-700">
                        {(t.dossier.locality || t.dossier.landReference) && <span className="flex items-start gap-2"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />{[t.dossier.landReference ?? t.dossier.parcel, t.dossier.locality, t.dossier.district].filter(Boolean).join(' · ')}</span>}
                        <span className="flex items-center gap-2"><Phone className="h-4 w-4 shrink-0 text-slate-400" />{client}{t.dossier.client.phone && <a className="link ml-1" href={`tel:${t.dossier.client.phone.replace(/\s/g, '')}`}>{t.dossier.client.phone}</a>}</span>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2 border-t border-slate-100 bg-slate-50/70 px-4 py-3">
                      {actions.map((a) => (
                        <button key={a.action} type="button" disabled={!!waiting} className={clsx('btn-sm', a.primary ? 'btn-primary' : 'btn-secondary')} onClick={() => (a.reason ? setDialog({ kind: 'reason', task: t, action: a.action, label: a.label }) : void transition(t, a.action, a.label))}>{a.label}</button>
                      ))}
                      <button type="button" className="btn-secondary btn-sm" disabled={busy === t.id} onClick={() => { photoTask.current = t; photoInput.current?.click(); }}><Camera className="h-3.5 w-3.5" /> {busy === t.id ? 'Localisation…' : 'Photo'}</button>
                      <button type="button" className="btn-secondary btn-sm" onClick={() => { setHours('1'); setText(''); setDialog({ kind: 'time', task: t }); }}><Clock className="h-3.5 w-3.5" /> Temps</button>
                      {t.dossier.position && <a className="btn-secondary btn-sm ml-auto" href={route(t.dossier.position)} target="_blank" rel="noreferrer"><Navigation className="h-3.5 w-3.5" /> Itinéraire</a>}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      <input ref={photoInput} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => void onPhoto(e.target.files?.[0])} aria-hidden />

      <Modal open={dialog?.kind === 'reason'} onClose={() => setDialog(null)} title={dialog?.kind === 'reason' ? dialog.label : ''} description="Le motif est horodaté et transmis au responsable d’étape."
        footer={<><button type="button" className="btn-secondary" onClick={() => setDialog(null)}>Annuler</button><button type="button" className="btn-primary" disabled={!text.trim()} onClick={() => { if (dialog?.kind === 'reason') void transition(dialog.task, dialog.action, dialog.label, text.trim()); setDialog(null); setText(''); }}>Enregistrer</button></>}>
        <Field label="Motif" required><textarea className="input" rows={3} value={text} onChange={(e) => setText(e.target.value)} autoFocus placeholder="Ex. : accès refusé par un riverain" /></Field>
      </Modal>
      <Modal open={dialog?.kind === 'time'} onClose={() => setDialog(null)} title="Temps passé aujourd’hui" description={dialog?.kind === 'time' ? `${dialog.task.dossier.reference} · ${dialog.task.step.name}` : ''}
        footer={<><button type="button" className="btn-secondary" onClick={() => setDialog(null)}>Annuler</button><button type="button" className="btn-primary" disabled={!(Number(hours) > 0 && Number(hours) <= 24)} onClick={() => { if (dialog?.kind === 'time') void queueAction({ label: `${dialog.task.dossier.reference} — ${hours} h`, method: 'POST', path: `/dossiers/${dialog.task.dossier.id}/time`, json: { workDate: today(), hours: Number(hours), description: text.trim() || undefined, stepId: dialog.task.step.id, assignmentId: dialog.task.id } }); setDialog(null); }}>Enregistrer</button></>}>
        <div className="space-y-3">
          <Field label="Heures" required><input className="input" type="number" inputMode="decimal" min="0.25" max="24" step="0.25" value={hours} onChange={(e) => setHours(e.target.value)} /></Field>
          <Field label="Travaux réalisés"><input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Ex. : implantation des bornes B1 à B4" /></Field>
        </div>
      </Modal>
    </div>
  );
}
