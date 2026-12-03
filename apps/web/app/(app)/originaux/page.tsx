'use client';

import { useQuery } from '@tanstack/react-query';
import { Archive, Printer, QrCode } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { OriginalDialogs, OriginalRow } from '@/components/originals';
import { printLabels } from '@/components/qr-code';
import { Card, Empty, PageHeader, Pagination, Skeleton } from '@/components/ui';
import { api, qs } from '@/lib/api';
import type { Paged, PhysicalFile, PhysicalFileStatus } from '@/lib/types';

type Dialog = Parameters<typeof OriginalDialogs>[0]['dialog'];

/** Registre des originaux papier (CDC ARCHIVA v2.2 §9.5) : où est chaque chemise, qui la détient, depuis quand. */
export default function OriginalsPage() {
  return <Suspense><Originals /></Suspense>;
}

function Originals() {
  const router = useRouter();
  const params = useSearchParams();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<PhysicalFileStatus | ''>('');
  const [overdue, setOverdue] = useState(false);
  const [page, setPage] = useState(1);
  const [code, setCode] = useState('');
  const [dialog, setDialog] = useState<Dialog>(null);
  const list = useQuery({ queryKey: ['originals', 'list', q, status, overdue, page], queryFn: () => api<Paged<PhysicalFile>>(`/originals${qs({ q: q || undefined, status: status || undefined, overdue: overdue ? 'true' : undefined, page, pageSize: 25 })}`) });
  const mine = useQuery({ queryKey: ['originals', 'mine'], queryFn: () => api<PhysicalFile[]>('/originals/mine') });

  // Lien d'une notification (`?file=`) : ouvre l'historique de la chemise.
  const fileId = params.get('file');
  const linked = useQuery({ queryKey: ['originals', 'one', fileId], queryFn: () => api<PhysicalFile>(`/originals/${fileId}`), enabled: !!fileId });
  useEffect(() => { if (linked.data) setDialog({ kind: 'history', f: linked.data }); }, [linked.data]);

  return (
    <div className="space-y-6">
      <PageHeader title="Originaux papier" subtitle="Chemises étiquetées par QR code, emplacement physique et registre de prêt." />
      <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (code.trim()) router.push(`/originaux/scan/${encodeURIComponent(code.trim())}`); }}>
        <QrCode className="h-5 w-5 text-slate-500" />
        <input className="input max-w-xs font-mono" placeholder="Code OR-… lu ou saisi" value={code} onChange={(e) => setCode(e.target.value)} />
        <button type="submit" className="btn-secondary btn-sm" disabled={!code.trim()}>Ouvrir</button>
        <span className="text-xs text-slate-500">Avec un téléphone, il suffit de lire l’étiquette de la chemise avec l’appareil photo.</span>
      </form>

      {!!mine.data?.length && (
        <Card title="Sous ma garde" subtitle="Originaux que vous détenez actuellement" padded={false}>
          <ul className="divide-y divide-slate-100">{mine.data.map((f) => <OriginalRow key={f.id} f={f} showDossier onOpen={setDialog} />)}</ul>
        </Card>
      )}

      <Card title="Registre" padded={false} actions={!!list.data?.items.length && <button type="button" className="btn-ghost btn-sm" onClick={() => void printLabels(list.data!.items)}><Printer className="h-3.5 w-3.5" /> Étiquettes de la page</button>}>
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-5 py-3">
          <input className="input max-w-sm" placeholder="Code, libellé, boîte, dossier…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
          <select className="input max-w-[180px]" value={status} onChange={(e) => { setStatus(e.target.value as PhysicalFileStatus | ''); setPage(1); }}>
            <option value="">Tous les états</option><option value="EN_PLACE">En place</option><option value="PRETE">Prêtés</option><option value="EGAREE">Égarés</option>
          </select>
          <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={overdue} onChange={(e) => { setOverdue(e.target.checked); setPage(1); }} /> Retours en retard</label>
        </div>
        {list.isLoading ? <Skeleton rows={5} className="p-5" /> : !list.data?.items.length ? <Empty icon={Archive}>Aucune chemise. Elles s’enregistrent depuis l’onglet « Originaux » d’un dossier.</Empty> : (
          <ul className="divide-y divide-slate-100">{list.data.items.map((f) => <OriginalRow key={f.id} f={f} showDossier onOpen={setDialog} />)}</ul>
        )}
        {list.data && <div className="p-3"><Pagination page={page} pageCount={list.data.pageCount} total={list.data.total} onChange={setPage} /></div>}
      </Card>
      <OriginalDialogs dialog={dialog} onClose={() => { setDialog(null); if (fileId) router.replace('/originaux'); }} />
    </div>
  );
}
