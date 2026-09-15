'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Card, PageHeader, Skeleton, Toggle } from '@/components/ui';
import { useToast } from '@/components/toast';
import { api } from '@/lib/api';
import type { NotificationPreference } from '@/lib/types';

export default function NotificationPreferencesPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const prefs = useQuery({ queryKey: ['notification-preferences'], queryFn: () => api<NotificationPreference[]>('/me/notification-preferences') });
  const save = useMutation({
    mutationFn: (p: NotificationPreference) => api('/me/notification-preferences', { method: 'PUT', json: [{ category: p.category, internal: p.internal, email: p.email }] }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['notification-preferences'] }); toast.success('Préférence enregistrée'); },
    onError: (e) => toast.error(e),
  });

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Préférences de notification" subtitle="Les notifications internes restent toujours visibles dans SIGTAF ; vous choisissez celles qui vous sont aussi envoyées par e-mail." crumbs={[{ label: 'Mon compte' }, { label: 'Notifications' }]} />
      <Card padded={false}>
        {prefs.isLoading ? <Skeleton rows={6} className="p-4" /> : (
          <table className="w-full">
            <thead><tr><th className="th">Catégorie</th><th className="th w-32 text-center">Interne</th><th className="th w-32 text-center">E-mail</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {prefs.data?.map((p) => (
                <tr key={p.category} className="tr-hover">
                  <td className="td"><div className="font-medium text-slate-900">{p.label}</div><div className="text-xs text-slate-500">{p.category}</div></td>
                  <td className="td text-center"><Toggle checked={p.internal} disabled label={`Interne — ${p.label}`} onChange={() => undefined} /></td>
                  <td className="td text-center"><Toggle checked={p.email} label={`E-mail — ${p.label}`} onChange={(v) => save.mutate({ ...p, email: v })} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <p className="mt-3 text-xs text-slate-400">Les escalades hiérarchiques (SLA, blocages) sont configurées par l’administrateur dans les paramètres ; vos préférences n’affectent que le canal e-mail.</p>
    </div>
  );
}
