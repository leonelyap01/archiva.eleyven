'use client';

import { useQuery } from '@tanstack/react-query';
import { Skeleton } from '@/components/ui';
import { api } from '@/lib/api';
import type { DocumentItem } from '@/lib/types';

/** Choix de pièces de la GED du dossier (dernière version de chaque document). */
export function VersionPicker({ dossierId, value, onChange, single }: { dossierId: string; value: string[]; onChange: (ids: string[]) => void; single?: boolean }) {
  const docs = useQuery({ queryKey: ['documents', dossierId, false], queryFn: () => api<DocumentItem[]>(`/dossiers/${dossierId}/documents`) });
  if (docs.isLoading) return <Skeleton rows={2} />;
  const rows = (docs.data ?? []).filter((d) => d.versions?.[0]);
  if (!rows.length) return <p className="text-sm text-slate-500">Aucune pièce dans la GED du dossier : déposez d’abord le document dans l’onglet Documents.</p>;
  return (
    <ul className="max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
      {rows.map((d) => {
        const v = d.versions![0];
        const checked = value.includes(v.id);
        return (
          <li key={d.id}>
            <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-slate-50">
              <input type={single ? 'radio' : 'checkbox'} checked={checked} onChange={() => onChange(single ? (checked ? [] : [v.id]) : checked ? value.filter((x) => x !== v.id) : [...value, v.id])} />
              <span className="flex-1 truncate">{d.title} <span className="text-xs text-slate-500">· {d.class.name} · v{v.version} · {v.fileName}</span></span>
            </label>
          </li>
        );
      })}
    </ul>
  );
}
