'use client';

import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Download, MapPin, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { DynamicMap } from '@/components/map/dynamic-map';
import { Card, DossierLink, DossierStatusBadge, Empty, PageHeader, PriorityBadge, Skeleton } from '@/components/ui';
import { api, qs } from '@/lib/api';
import { dossierStatusLabel, fmtArea, landTypeLabel } from '@/lib/labels';
import type { DossierStatus, GeoFeature, GeoFeatureCollection, LandObjectType, MapConfig, Paged, Ref, LandSearchRow } from '@/lib/types';

/** Carte SIG (E13) : dossiers et objets fonciers du périmètre, recherche par zone ou identifiant foncier. */
export default function MapPage() {
  const [bbox, setBbox] = useState<string | null>(null);
  const [debounced, setDebounced] = useState<string | null>(null);
  const [filters, setFilters] = useState<{ status?: string; branchId?: string; q?: string }>({});
  const [selected, setSelected] = useState<GeoFeature | null>(null);
  const [flyTo, setFlyTo] = useState<{ lat: number; lng: number; zoom?: number } | null>(null);
  const [search, setSearch] = useState('');
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    const t = setTimeout(() => setDebounced(bbox), 400);
    return () => clearTimeout(t);
  }, [bbox]);

  const config = useQuery({ queryKey: ['map', 'config'], queryFn: () => api<MapConfig>('/map/config'), staleTime: 300_000 });
  const branches = useQuery({ queryKey: ['branches'], queryFn: () => api<Ref[]>('/branches') });
  const data = useQuery({ queryKey: ['map', 'dossiers', debounced, filters], queryFn: () => api<GeoFeatureCollection>(`/map/dossiers${qs({ bbox: debounced ?? undefined, ...filters })}`), enabled: !!debounced, placeholderData: (prev) => prev });
  const found = useQuery({ queryKey: ['land-objects', 'search', searchTerm], queryFn: () => api<Paged<LandSearchRow>>(`/land-objects${qs({ q: searchTerm, pageSize: 20 })}`), enabled: searchTerm.length >= 2 });

  const dossiersInView = useMemo(() => {
    const seen = new Map<string, GeoFeature>();
    for (const f of data.data?.features ?? []) {
      const id = String(f.properties.dossierId);
      if (!seen.has(id) || f.properties.kind === 'landObject') seen.set(id, f);
    }
    return [...seen.values()].sort((a, b) => String(a.properties.reference).localeCompare(String(b.properties.reference)));
  }, [data.data]);

  const focusFeature = (f: GeoFeature) => {
    setSelected(f);
    const c = centroid(f);
    if (c) setFlyTo({ ...c, zoom: 17 });
  };

  return (
    <>
      <PageHeader title="Carte des dossiers" subtitle={data.data ? `${dossiersInView.length} dossier(s) et ${data.data.features.filter((f) => f.properties.kind === 'landObject').length} objet(s) foncier(s) dans la vue` : 'Dossiers géolocalisés et objets fonciers de votre périmètre'}
        actions={<a className="btn-secondary" href={`/api/map/export.geojson${qs({ bbox: debounced ?? undefined, ...filters })}`}><Download className="h-4 w-4" /> Export GeoJSON (vue)</a>} />
      <div className="mb-4 grid gap-3 md:grid-cols-4">
        <form className="relative md:col-span-2" onSubmit={(e) => { e.preventDefault(); setSearchTerm(search.trim()); }}>
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
          <input className="input pl-9" placeholder="Identifiant foncier (TF, lot…), nom ou localité — Entrée pour chercher" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Recherche foncière" />
        </form>
        <select className="input" value={filters.status ?? ''} onChange={(e) => setFilters({ ...filters, status: e.target.value || undefined })} aria-label="Statut"><option value="">Tous statuts</option>{(Object.keys(dossierStatusLabel) as DossierStatus[]).map((s) => <option key={s} value={s}>{dossierStatusLabel[s]}</option>)}</select>
        <select className="input" value={filters.branchId ?? ''} onChange={(e) => setFilters({ ...filters, branchId: e.target.value || undefined })} aria-label="Succursale"><option value="">Toutes succursales</option>{branches.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
      </div>

      {searchTerm.length >= 2 && (
        <Card title={`Résultats pour « ${searchTerm} »`} padded={false} className="mb-4" actions={<button type="button" className="btn-ghost btn-xs" onClick={() => { setSearchTerm(''); setSearch(''); }}>Effacer</button>}>
          {found.isLoading ? <Skeleton rows={2} className="p-4" /> : !found.data?.items.length ? <Empty icon={MapPin}>Aucun objet foncier ne correspond.</Empty> : (
            <ul className="divide-y divide-slate-100">
              {found.data.items.map((o) => (
                <li key={o.id} className="flex flex-wrap items-center gap-3 px-4 py-2 text-sm">
                  <button type="button" className="link font-mono text-xs font-semibold" onClick={() => o.centroidLat && o.centroidLng && setFlyTo({ lat: o.centroidLat, lng: o.centroidLng, zoom: 17 })}>{o.reference}</button>
                  <span className="badge border-slate-200 bg-slate-50 text-slate-600">{landTypeLabel[o.type as LandObjectType]}</span>
                  <span className="text-slate-600">{o.name ?? ''}{o.locality ? ` · ${o.locality}` : ''} · {fmtArea(o.computedAreaSqm)}</span>
                  <span className="ml-auto flex flex-wrap gap-2">{o.dossiers.map((d) => <DossierLink key={d.id} id={d.id} reference={d.reference} tab="foncier" />)}</span>
                  {!o.centroidLat && <span className="text-xs text-slate-400">sans géométrie</span>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <Card padded={false} className="overflow-hidden">
          {config.data ? (
            <DynamicMap center={[config.data.center.lat, config.data.center.lng]} zoom={config.data.zoom} layers={config.data.layers} data={data.data ?? null} selectedId={selected?.id !== undefined ? String(selected.id) : null} onSelect={setSelected} onMoveEnd={setBbox} flyTo={flyTo} className="h-[600px] w-full" />
          ) : <Skeleton rows={6} className="p-5" />}
        </Card>
        <div className="space-y-4">
          {selected && (
            <Card title="Sélection" actions={<button type="button" className="btn-ghost btn-xs" onClick={() => setSelected(null)}>✕</button>}>
              <div className="space-y-2 text-sm">
                <DossierLink id={String(selected.properties.dossierId)} reference={String(selected.properties.reference)} title={String(selected.properties.title)} tab="foncier" />
                <div className="flex flex-wrap gap-1"><DossierStatusBadge status={selected.properties.status as DossierStatus} /><PriorityBadge priority={selected.properties.priority as never} urgent={!!selected.properties.urgent} /></div>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-slate-600">
                  <dt className="text-slate-400">Prestation</dt><dd>{String(selected.properties.serviceType ?? '—')}</dd>
                  <dt className="text-slate-400">Succursale</dt><dd>{String(selected.properties.branch ?? '—')}</dd>
                  <dt className="text-slate-400">Propriétaire</dt><dd>{String(selected.properties.owner ?? '—')}</dd>
                  {selected.properties.kind === 'landObject' && <><dt className="text-slate-400">Objet foncier</dt><dd className="font-mono">{String(selected.properties.landReference)}</dd><dt className="text-slate-400">Surface</dt><dd>{fmtArea(selected.properties.areaSqm as number)}</dd></>}
                  {selected.properties.kind === 'dossier' && <><dt className="text-slate-400">Localisation</dt><dd>{String(selected.properties.locality ?? selected.properties.landReference ?? 'point approximatif')}</dd></>}
                </dl>
              </div>
            </Card>
          )}
          <Card title="Dossiers dans la vue" padded={false}>
            {data.isLoading && !data.data ? <Skeleton rows={4} className="p-4" /> : dossiersInView.length === 0 ? <Empty icon={MapPin}>Aucun dossier géolocalisé dans cette zone. Déplacez la carte ou élargissez les filtres.</Empty> : (
              <ul className="max-h-[520px] divide-y divide-slate-100 overflow-y-auto">
                {dossiersInView.map((f) => (
                  <li key={String(f.properties.dossierId)}>
                    <button type="button" onClick={() => focusFeature(f)} className={clsx('block w-full px-4 py-2.5 text-left transition hover:bg-slate-50', selected?.properties.dossierId === f.properties.dossierId && 'bg-brand-50/60')}>
                      <div className="flex items-center gap-2"><span className="font-mono text-xs font-semibold text-brand-700">{String(f.properties.reference)}</span><span className="h-2 w-2 rounded-full" style={{ background: statusColor(f.properties.status as DossierStatus) }} /><span className="text-[11px] text-slate-400">{f.properties.kind === 'landObject' ? 'parcelle' : 'point'}</span></div>
                      <div className="truncate text-sm text-slate-800">{String(f.properties.title)}</div>
                      <div className="text-xs text-slate-500">{String(f.properties.serviceType)} · {String(f.properties.locality ?? f.properties.landReference ?? '')}</div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}

function statusColor(s: DossierStatus) {
  return { EN_QUALIFICATION: '#d97706', EN_COURS: '#0369a1', TERMINE: '#059669', ANNULE: '#64748b' }[s] ?? '#156d53';
}

/** Centre approximatif d'une entité GeoJSON (moyenne des sommets). */
function centroid(f: GeoFeature): { lat: number; lng: number } | null {
  const g = f.geometry;
  if (!g) return null;
  const pts: number[][] = [];
  const walk = (c: unknown) => {
    if (Array.isArray(c) && typeof c[0] === 'number') pts.push(c as number[]);
    else if (Array.isArray(c)) c.forEach(walk);
  };
  walk(g.coordinates);
  if (!pts.length) return null;
  return { lng: pts.reduce((s, p) => s + p[0], 0) / pts.length, lat: pts.reduce((s, p) => s + p[1], 0) / pts.length };
}
