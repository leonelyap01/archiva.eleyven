'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { CalendarDays, Plus, Sparkles, Trash2 } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { useToast } from '@/components/toast';
import { Card, Empty, ErrorBox, Field, Modal, Skeleton, Toggle } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtDate } from '@/lib/labels';
import type { HolidayRow } from '@/lib/types';

const CATEGORY_LABEL: Record<HolidayRow['category'], string> = {
  NATIONAL: 'Fête nationale',
  RELIGIEUX: 'Fête religieuse',
  CABINET: 'Fermeture cabinet',
};

const CATEGORY_CLASS: Record<HolidayRow['category'], string> = {
  NATIONAL: 'border-brand-200 bg-brand-50 text-brand-800',
  RELIGIEUX: 'border-sky-200 bg-sky-50 text-sky-800',
  CABINET: 'border-slate-200 bg-slate-50 text-slate-700',
};

/**
 * Administration › Jours fériés ivoiriens (CDC ARCHIVA v2.2 ADM-CB-06) :
 * fêtes légales fixes et mobiles (Pâques, Ascension, Pentecôte), fêtes musulmanes par décret annuel
 * et jours chômés du cabinet pris en compte dans le calcul des délais ouvrés.
 */
export function HolidaysAdmin() {
  const qc = useQueryClient();
  const toast = useToast();
  const [year, setYear] = useState(() => new Date().getFullYear());
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(`${year}-01-01`);
  const [name, setName] = useState('');
  const [category, setCategory] = useState<HolidayRow['category']>('RELIGIEUX');

  const list = useQuery({ queryKey: ['holidays', year], queryFn: () => api<HolidayRow[]>(`/holidays?year=${year}`) });
  const invalidate = () => qc.invalidateQueries({ queryKey: ['holidays', year] });

  const seed = useMutation({
    mutationFn: () => api<{ year: number; added: number }>('/holidays/seed', { method: 'POST', json: { year } }),
    onSuccess: (r) => {
      invalidate();
      toast.success(r.added > 0 ? `${r.added} jour(s) férié(s) ivoirien(s) ajouté(s) pour ${r.year}` : `Tous les jours fériés légaux ${r.year} sont déjà présents`);
    },
    onError: (e) => toast.error(e),
  });

  const create = useMutation({
    mutationFn: () => api('/holidays', { method: 'POST', json: { date, name, category } }),
    onSuccess: () => {
      setOpen(false);
      setName('');
      invalidate();
      toast.success('Jour férié enregistré');
    },
    onError: (e) => toast.error(e),
  });

  const toggle = useMutation({
    mutationFn: (h: HolidayRow) => api(`/holidays/${h.id}`, { method: 'PATCH', json: { active: !h.active } }),
    onSuccess: () => { invalidate(); toast.success('Calendrier mis à jour'); },
    onError: (e) => toast.error(e),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api(`/holidays/${id}`, { method: 'DELETE' }),
    onSuccess: () => { invalidate(); toast.success('Jour supprimé'); },
    onError: (e) => toast.error(e),
  });

  const years = [year - 1, year, year + 1, year + 2];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-1">
          {years.map((y) => (
            <button key={y} type="button" onClick={() => setYear(y)} className={clsx('rounded-md px-3 py-1 text-xs font-medium', y === year ? 'bg-ink-950 text-white' : 'text-slate-600 hover:bg-slate-100')}>
              {y}
            </button>
          ))}
        </div>
        <button type="button" className="btn-secondary btn-sm" disabled={seed.isPending} onClick={() => seed.mutate()}>
          <Sparkles className="h-3.5 w-3.5" /> Générer les jours fériés CI {year}
        </button>
        <button type="button" className="btn-primary btn-sm ml-auto" onClick={() => { setDate(`${year}-03-30`); setName(''); setOpen(true); }}>
          <Plus className="h-3.5 w-3.5" /> Ajouter un jour férié
        </button>
      </div>

      <Card
        title={`Calendrier des jours fériés — ${year}`}
        subtitle="Les jours actifs sont exclus du calcul des délais en jours ouvrés (paramètre calendar.use_business_days). Ajoutez les fêtes musulmanes (Korité, Tabaski, Maouloud, Lailatou Qadr) dès publication du décret."
        padded={false}
      >
        {list.isLoading ? (
          <div className="p-5"><Skeleton rows={5} /></div>
        ) : list.error ? (
          <div className="p-5"><ErrorBox error={list.error} /></div>
        ) : !list.data?.length ? (
          <Empty icon={CalendarDays}>Aucun jour férié configuré pour {year}. Cliquez sur « Générer les jours fériés CI {year} » pour initialiser le calendrier légal.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  <th className="th">Date</th>
                  <th className="th">Libellé</th>
                  <th className="th">Catégorie</th>
                  <th className="th">Actif</th>
                  <th className="th text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {list.data.map((h) => (
                  <tr key={h.id} className={clsx('tr-hover', !h.active && 'opacity-50')}>
                    <td className="td font-mono text-xs text-slate-700">{fmtDate(`${h.date}T12:00:00Z`)}</td>
                    <td className="td font-medium text-slate-900">{h.name}</td>
                    <td className="td"><span className={clsx('badge', CATEGORY_CLASS[h.category])}>{CATEGORY_LABEL[h.category]}</span></td>
                    <td className="td"><Toggle checked={h.active} onChange={() => toggle.mutate(h)} /></td>
                    <td className="td text-right">
                      <button type="button" className="btn-ghost btn-xs text-red-700" disabled={remove.isPending} onClick={() => remove.mutate(h.id)} title="Supprimer">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Ajouter un jour férié ou chômé"
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>Annuler</button>
            <button type="button" className="btn-primary" disabled={!name.trim() || !date || create.isPending} onClick={() => create.mutate()}>Enregistrer</button>
          </>
        }
      >
        <form className="space-y-4" onSubmit={(e: FormEvent) => { e.preventDefault(); create.mutate(); }}>
          <Field label="Date" required>
            <input type="date" className="input" required value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="Intitulé" required>
            <input className="input" required value={name} onChange={(e) => setName(e.target.value)} placeholder="ex. Aïd el-Fitr (Korité), Aïd el-Kébir (Tabaski)…" autoFocus />
          </Field>
          <Field label="Catégorie">
            <select className="input" value={category} onChange={(e) => setCategory(e.target.value as HolidayRow['category'])}>
              <option value="RELIGIEUX">Fête religieuse (décret annuel)</option>
              <option value="NATIONAL">Fête nationale</option>
              <option value="CABINET">Fermeture exceptionnelle du cabinet</option>
            </select>
          </Field>
        </form>
      </Modal>
    </div>
  );
}
