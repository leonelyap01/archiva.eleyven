'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, CalendarDays, Copy, Smartphone } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Card, PageHeader, Skeleton, Toggle } from '@/components/ui';
import { useToast } from '@/components/toast';
import { api } from '@/lib/api';
import { fmtDateTime } from '@/lib/labels';
import { disablePush, enablePush, pushState, PushState } from '@/lib/pwa';
import type { NotificationPreference } from '@/lib/types';

interface PushInfo {
  configured: boolean;
  sms: boolean;
  devices: { id: string; userAgent: string | null; createdAt: string; lastSuccessAt: string | null; endpointHost: string }[];
}

const deviceName = (ua: string | null) => (!ua ? 'Appareil' : /Android/i.test(ua) ? 'Android' : /iPhone|iPad/i.test(ua) ? 'iPhone / iPad' : /Windows/i.test(ua) ? 'Windows' : /Mac OS/i.test(ua) ? 'Mac' : 'Navigateur');

export default function NotificationPreferencesPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const prefs = useQuery({ queryKey: ['notification-preferences'], queryFn: () => api<NotificationPreference[]>('/me/notification-preferences') });
  const push = useQuery({ queryKey: ['me', 'push'], queryFn: () => api<PushInfo>('/me/push') });
  const calendar = useQuery({ queryKey: ['me', 'calendar'], queryFn: () => api<{ active: boolean }>('/me/calendar') });
  const [device, setDevice] = useState<PushState | null>(null);
  const [calUrl, setCalUrl] = useState<string | null>(null);
  useEffect(() => void pushState().then(setDevice), []);

  const save = useMutation({
    mutationFn: (p: NotificationPreference) => api('/me/notification-preferences', { method: 'PUT', json: [{ category: p.category, internal: p.internal, email: p.email, push: p.push, sms: p.sms }] }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['notification-preferences'] }); toast.success('Préférence enregistrée'); },
    onError: (e) => toast.error(e),
  });
  const togglePush = useMutation({
    mutationFn: async () => (device === 'on' ? disablePush() : enablePush()),
    onSuccess: async (s) => {
      setDevice(s);
      qc.invalidateQueries({ queryKey: ['me', 'push'] });
      if (s === 'on') { toast.success('Notifications activées sur cet appareil'); await api('/me/push/test', { method: 'POST' }).catch(() => undefined); }
      if (s === 'denied') toast.error('Autorisez les notifications pour ce site dans les réglages du navigateur');
    },
    onError: (e) => toast.error(e),
  });
  const newCalendar = useMutation({
    mutationFn: () => api<{ url: string; webcal: string }>('/me/calendar', { method: 'POST' }),
    onSuccess: (r) => { setCalUrl(r.url); qc.invalidateQueries({ queryKey: ['me', 'calendar'] }); },
    onError: (e) => toast.error(e),
  });
  const stopCalendar = useMutation({
    mutationFn: () => api('/me/calendar', { method: 'DELETE' }),
    onSuccess: () => { setCalUrl(null); qc.invalidateQueries({ queryKey: ['me', 'calendar'] }); toast.success('Lien d’agenda désactivé'); },
    onError: (e) => toast.error(e),
  });

  const pushAvailable = push.data?.configured;
  const smsAvailable = push.data?.sms;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader title="Préférences de notification" subtitle="Les notifications internes restent toujours visibles dans ARCHIVA ; vous choisissez celles qui vous sont aussi envoyées par e-mail, sur votre téléphone (push) ou par SMS." crumbs={[{ label: 'Mon compte' }, { label: 'Notifications' }]} />

      <Card title={<span className="flex items-center gap-2"><Smartphone className="h-4 w-4 text-slate-400" /> Cet appareil</span>} subtitle="Notifications push : alertes affichées même lorsque ARCHIVA est fermé (application installée ou navigateur)">
        {device === null ? <Skeleton rows={1} /> : device === 'unsupported' ? <p className="text-sm text-slate-500">Ce navigateur ne prend pas en charge les notifications push. Sur iPhone, installez d’abord ARCHIVA sur l’écran d’accueil (Partager → « Sur l’écran d’accueil »).</p> : device === 'unconfigured' ? <p className="text-sm text-slate-500">Les notifications push ne sont pas encore activées sur la plateforme.</p> : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-700">{device === 'on' ? 'Activées sur cet appareil.' : device === 'denied' ? 'Bloquées dans les réglages du navigateur pour ce site.' : 'Désactivées sur cet appareil.'}</p>
            <button type="button" className={device === 'on' ? 'btn-secondary' : 'btn-primary'} disabled={togglePush.isPending || device === 'denied'} onClick={() => togglePush.mutate()}><BellRing className="h-4 w-4" /> {device === 'on' ? 'Désactiver' : 'Activer les notifications'}</button>
          </div>
        )}
        {!!push.data?.devices.length && (
          <ul className="mt-3 divide-y divide-slate-100 border-t border-slate-100 text-sm">
            {push.data.devices.map((d) => <li key={d.id} className="flex flex-wrap justify-between gap-2 py-2"><span className="text-slate-800">{deviceName(d.userAgent)}</span><span className="text-xs text-slate-500">abonné le {fmtDateTime(d.createdAt)}{d.lastSuccessAt ? ` · dernier envoi ${fmtDateTime(d.lastSuccessAt)}` : ''}</span></li>)}
          </ul>
        )}
      </Card>

      <Card padded={false}>
        {prefs.isLoading ? <Skeleton rows={6} className="p-4" /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px]">
              <thead><tr><th className="th">Catégorie</th><th className="th w-24 text-center">Interne</th><th className="th w-24 text-center">E-mail</th><th className="th w-24 text-center" title={pushAvailable ? undefined : 'Non disponible sur la plateforme'}>Push</th><th className="th w-24 text-center" title={smsAvailable ? 'Priorités haute et critique uniquement' : 'Non disponible sur la plateforme'}>SMS</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {prefs.data?.map((p) => (
                  <tr key={p.category} className="tr-hover">
                    <td className="td"><div className="font-medium text-slate-900">{p.label}</div><div className="text-xs text-slate-500">{p.category}</div></td>
                    <td className="td text-center"><Toggle checked={p.internal} disabled label={`Interne — ${p.label}`} onChange={() => undefined} /></td>
                    <td className="td text-center"><Toggle checked={p.email} label={`E-mail — ${p.label}`} onChange={(v) => save.mutate({ ...p, email: v })} /></td>
                    <td className="td text-center"><Toggle checked={p.push} disabled={!pushAvailable} label={`Push — ${p.label}`} onChange={(v) => save.mutate({ ...p, push: v })} /></td>
                    <td className="td text-center"><Toggle checked={p.sms} disabled={!smsAvailable} label={`SMS — ${p.label}`} onChange={(v) => save.mutate({ ...p, sms: v })} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <p className="-mt-3 text-xs text-slate-400">Les SMS ne concernent que les notifications de priorité haute ou critique et nécessitent un numéro de téléphone dans votre fiche. Les escalades hiérarchiques restent configurées par l’administrateur.</p>

      <Card title={<span className="flex items-center gap-2"><CalendarDays className="h-4 w-4 text-slate-400" /> Agenda des échéances</span>} subtitle="Vos échéances (tâches et dossiers) dans Google Agenda, Outlook ou le calendrier du téléphone, avec un rappel la veille">
        {calUrl ? (
          <div className="space-y-2">
            <p className="text-sm text-slate-700">Copiez ce lien personnel dans votre agenda (« Ajouter un agenda à partir d’une URL »). Il ne sera plus affiché.</p>
            <div className="flex gap-2"><input className="input font-mono text-xs" readOnly value={calUrl} onFocus={(e) => e.target.select()} /><button type="button" className="btn-secondary" onClick={() => navigator.clipboard.writeText(calUrl).then(() => toast.success('Lien copié'), () => undefined)}><Copy className="h-4 w-4" /> Copier</button></div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-700">{calendar.data?.active ? 'Un lien d’agenda est actif. En créer un nouveau désactive l’ancien.' : 'Aucun lien d’agenda actif.'}</p>
            <div className="flex gap-2">
              {calendar.data?.active && <button type="button" className="btn-ghost" onClick={() => stopCalendar.mutate()}>Désactiver</button>}
              <button type="button" className="btn-primary" disabled={newCalendar.isPending} onClick={() => newCalendar.mutate()}>{calendar.data?.active ? 'Nouveau lien' : 'Créer le lien'}</button>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
