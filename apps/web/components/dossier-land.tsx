'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Download, FileText, History, Link2, MapPin, MapPinned, PencilRuler, Plus, Unlink, Upload } from 'lucide-react';
import { useMemo, useState } from 'react';
import { DynamicMap } from '@/components/map/dynamic-map';
import { OfficialRefs, ParcelAlertBadges, ParcelSheetModal } from '@/components/parcel-sheet';
import type { DrawMode } from '@/components/map/leaflet-map';
import { useToast } from '@/components/toast';
import { Card, Empty, Field, Modal, Skeleton, UserChip } from '@/components/ui';
import { api, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtArea, fmtDateTime, fullName, landRoleLabel, landTypeLabel, parcelNatureLabel } from '@/lib/labels';
import type { Dossier360, DossierLandLink, GeoFeatureCollection, GeoGeometry, LandObject, LandObjectRole, LandObjectType, LandSearchRow, MapConfig, Paged, ParcelNature } from '@/lib/types';
import { COUNTRY } from '@/lib/country';

type Pending = { kind: 'create' } | { kind: 'version'; object: LandObject };

/** Onglet Foncier & carte (E13 par dossier) : objets fonciers liés, géométries versionnées, import/export. */
export function DossierLandTab({ dossier }: { dossier: Dossier360 }) {
  const qc = useQueryClient();
  const can = useCan();
  const toast = useToast();
  const [draw, setDraw] = useState<DrawMode>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [geometry, setGeometry] = useState<GeoGeometry | null>(null);
  const [modal, setModal] = useState<'create' | 'version' | 'link' | 'import' | 'history' | 'unlink' | null>(null);
  const [target, setTarget] = useState<LandObject | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [sheet, setSheet] = useState<string | null>(null);

  const config = useQuery({ queryKey: ['map', 'config'], queryFn: () => api<MapConfig>('/map/config'), staleTime: 300_000 });
  const links = useQuery({ queryKey: ['land', dossier.id], queryFn: () => api<DossierLandLink[]>(`/dossiers/${dossier.id}/land-objects`) });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['land', dossier.id] }); qc.invalidateQueries({ queryKey: ['dossier', dossier.id] }); qc.invalidateQueries({ queryKey: ['map'] }); };

  const data = useMemo<GeoFeatureCollection>(() => ({ type: 'FeatureCollection', features: (links.data ?? []).filter((l) => l.landObject.geometry).map((l) => ({ type: 'Feature', id: l.landObject.id, geometry: l.landObject.geometry, properties: { reference: l.landObject.reference, status: dossier.status, role: l.role, areaSqm: l.landObject.computedAreaSqm } })) }), [links.data, dossier.status]);
  const center: [number, number] = dossier.latitude && dossier.longitude ? [Number(dossier.latitude), Number(dossier.longitude)] : config.data ? [config.data.center.lat, config.data.center.lng] : [4.05, 9.7];

  const startDraw = (p: Pending, mode: Exclude<DrawMode, null>) => { setPending(p); setDraw(mode); setGeometry(null); };
  const onDrawComplete = (g: GeoGeometry) => { setDraw(null); setGeometry(g); if (pending?.kind === 'create') setModal('create'); if (pending?.kind === 'version') { setTarget(pending.object); setModal('version'); } };
  const open = dossier.status === 'EN_QUALIFICATION' || dossier.status === 'EN_COURS';
  const canEdit = can('sig.edit') && open;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {canEdit && <>
          <button type="button" className="btn-primary btn-sm" onClick={() => startDraw({ kind: 'create' }, 'polygon')} disabled={!!draw}><PencilRuler className="h-3.5 w-3.5" /> Dessiner une parcelle</button>
          <button type="button" className="btn-secondary btn-sm" onClick={() => startDraw({ kind: 'create' }, 'point')} disabled={!!draw}><MapPin className="h-3.5 w-3.5" /> Placer un point</button>
          <button type="button" className="btn-secondary btn-sm" onClick={() => { setPending({ kind: 'create' }); setGeometry(null); setModal('create'); }}><Plus className="h-3.5 w-3.5" /> Saisir / coller un GeoJSON</button>
          <button type="button" className="btn-secondary btn-sm" onClick={() => setModal('link')}><Link2 className="h-3.5 w-3.5" /> Lier un objet existant</button>
          <button type="button" className="btn-secondary btn-sm" onClick={() => setModal('import')}><Upload className="h-3.5 w-3.5" /> Importer GeoJSON</button>
        </>}
        <a className="btn-ghost btn-sm ml-auto" href={`/api/dossiers/${dossier.id}/land-objects/export.geojson`}><Download className="h-3.5 w-3.5" /> Exporter GeoJSON</a>
      </div>

      <Card padded={false} className="overflow-hidden">
        {config.data ? <DynamicMap center={center} zoom={data.features.length ? 16 : config.data.zoom} layers={config.data.layers} data={data} selectedId={selected} onSelect={(f) => setSelected(String(f.id))} fitToData={data.features.length > 0} draw={draw} onDrawComplete={onDrawComplete} onDrawCancel={() => { setDraw(null); setPending(null); }} className="h-[460px] w-full" /> : <Skeleton rows={5} className="p-5" />}
      </Card>

      <Card title="Objets fonciers du dossier" subtitle="Parcelles, lots, îlots et points rattachés — géométries versionnées (CDC §16)" padded={false}>
        {links.isLoading ? <Skeleton rows={3} className="p-5" /> : !links.data?.length ? <Empty icon={MapPinned}>Aucun objet foncier rattaché. {canEdit ? 'Dessinez une parcelle, liez un objet existant ou importez un GeoJSON.' : ''}</Empty> : (
          <ul className="divide-y divide-slate-100">
            {links.data.map((l) => {
              const o = l.landObject;
              return (
                <li key={o.id} className={clsx('flex flex-col gap-3 px-5 py-4 xl:flex-row xl:items-start', selected === o.id && 'bg-brand-50/50')}>
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setSelected(o.id)}>
                    <div className="flex flex-wrap items-center gap-2">
                      {o.archivaId && <span className="font-mono text-xs text-slate-500">{o.archivaId}</span>}
                      <span className="font-mono text-sm font-semibold text-slate-900">{o.reference}</span>
                      <span className="badge border-slate-200 bg-slate-50 text-slate-600">{landTypeLabel[o.type]}</span>
                      <span className="badge border-brand-200 bg-brand-50 text-brand-800">{landRoleLabel[l.role]}</span>
                      {!o.geometry && <span className="badge border-amber-200 bg-amber-50 text-amber-800">Sans géométrie</span>}
                      {o.archivedAt && <span className="badge border-red-200 bg-red-50 text-red-800">Archivé</span>}
                      <ParcelAlertBadges alerts={o.alerts} />
                    </div>
                    <OfficialRefs o={o} />
                    <div className="mt-0.5 text-sm text-slate-700">{o.name ?? ''}{o.locality ? ` · ${o.locality}` : ''}{o.district ? ` · ${o.district}` : ''}</div>
                    <div className="mt-1 grid gap-x-6 gap-y-0.5 text-xs text-slate-500 sm:grid-cols-2">
                      <span>Surface calculée : <strong className="text-slate-700">{fmtArea(o.computedAreaSqm)}</strong>{o.declaredAreaSqm ? ` · déclarée ${fmtArea(o.declaredAreaSqm)}` : ''}</span>
                      <span>Périmètre : {o.perimeterM ? `${Number(o.perimeterM).toLocaleString('fr-FR', { maximumFractionDigits: 0 })} m` : '—'} · version {o.currentVersion}</span>
                      <span>Centroïde : {o.centroidLat ? `${o.centroidLat.toFixed(5)}, ${o.centroidLng?.toFixed(5)}` : '—'}</span>
                      <span>Rattaché {fmtDateTime(l.linkedAt)} par {fullName(l.linkedBy)}{o.documents.length ? ` · ${o.documents.length} plan(s)` : ''}</span>
                    </div>
                  </button>
                  <div className="flex flex-wrap gap-1">
                    <button type="button" className="btn-secondary btn-sm" onClick={() => setSheet(o.id)}><FileText className="h-3.5 w-3.5" /> Fiche parcelle</button>
                    <button type="button" className="btn-ghost btn-sm" onClick={() => { setTarget(o); setModal('history'); }}><History className="h-3.5 w-3.5" /> Versions</button>
                    {canEdit && !o.archivedAt && <button type="button" className="btn-secondary btn-sm" onClick={() => startDraw({ kind: 'version', object: o }, o.type === 'POINT' ? 'point' : 'polygon')} disabled={!!draw}><PencilRuler className="h-3.5 w-3.5" /> Redessiner</button>}
                    {canEdit && !o.archivedAt && <button type="button" className="btn-ghost btn-sm" onClick={() => { setTarget(o); setGeometry(null); setModal('version'); }}>Nouvelle version (GeoJSON)</button>}
                    <a className="btn-ghost btn-sm" href={`/api/land-objects/${o.id}/export.geojson`}><Download className="h-3.5 w-3.5" /></a>
                    {canEdit && <button type="button" className="btn-ghost btn-sm text-red-700" onClick={() => { setTarget(o); setModal('unlink'); }}><Unlink className="h-3.5 w-3.5" /></button>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <CreateModal open={modal === 'create'} dossier={dossier} geometry={geometry} onClose={() => { setModal(null); setPending(null); }} onDone={() => { setModal(null); setPending(null); setGeometry(null); refresh(); }} />
      <VersionModal open={modal === 'version'} object={target} geometry={geometry} onClose={() => { setModal(null); setPending(null); }} onDone={() => { setModal(null); setPending(null); setGeometry(null); refresh(); }} />
      <LinkModal open={modal === 'link'} dossierId={dossier.id} onClose={() => setModal(null)} onDone={() => { setModal(null); refresh(); }} />
      <ImportModal open={modal === 'import'} dossierId={dossier.id} onClose={() => setModal(null)} onDone={() => { setModal(null); refresh(); }} />
      <HistoryModal open={modal === 'history'} object={target} onClose={() => setModal(null)} />
      <ParcelSheetModal open={!!sheet} objectId={sheet} canEdit={can('sig.edit')} onClose={() => setSheet(null)} onSaved={refresh} />
      <UnlinkModal open={modal === 'unlink'} dossierId={dossier.id} object={target} onClose={() => setModal(null)} onDone={() => { setModal(null); refresh(); toast.success('Objet détaché du dossier'); }} />
    </div>
  );
}

function GeometryField({ value, onChange }: { value: GeoGeometry | null; onChange: (g: GeoGeometry | null) => void }) {
  const [text, setText] = useState(value ? JSON.stringify(value) : '');
  const [err, setErr] = useState<string | null>(null);
  return (
    <Field label="Géométrie (GeoJSON, WGS 84 — longitude, latitude)" hint={value ? `${value.type} prêt${countVertices(value) ? ` · ${countVertices(value)} sommet(s)` : ''}` : 'Collez une géométrie GeoJSON (Point, Polygon, MultiPolygon…) ou dessinez-la sur la carte.'}>
      <textarea className={clsx('input font-mono text-xs', err && 'border-red-400')} rows={4} value={text} onChange={(e) => { setText(e.target.value); try { const g = e.target.value.trim() ? JSON.parse(e.target.value) : null; if (g && g.type === 'Feature') { onChange(g.geometry); } else onChange(g); setErr(null); } catch { setErr('JSON invalide'); onChange(null); } }} placeholder='{"type":"Polygon","coordinates":[[[9.7412,4.0891],[9.7421,4.0891],[9.7421,4.0900],[9.7412,4.0900],[9.7412,4.0891]]]}' />
      {err && <span className="text-xs text-red-700">{err}</span>}
    </Field>
  );
}

function countVertices(g: GeoGeometry): number {
  let n = 0;
  const walk = (c: unknown) => { if (Array.isArray(c) && typeof c[0] === 'number') n++; else if (Array.isArray(c)) c.forEach(walk); };
  walk(g.coordinates);
  return n;
}

function CreateModal({ open, dossier, geometry, onClose, onDone }: { open: boolean; dossier: Dossier360; geometry: GeoGeometry | null; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState<Record<string, string>>({ type: '', role: 'PRINCIPAL' });
  const [geom, setGeom] = useState<GeoGeometry | null>(null);
  const g = geom ?? geometry;
  const set = (k: string) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const m = useMutation({
    mutationFn: () => api('/land-objects', { method: 'POST', json: { reference: f.reference || dossier.landReference || `${dossier.reference}-P1`, type: f.type || undefined, name: f.name || undefined, locality: f.locality || dossier.locality || undefined, district: dossier.district || undefined, department: dossier.department || undefined, region: dossier.region || undefined, declaredAreaSqm: f.declaredAreaSqm ? Number(f.declaredAreaSqm) : undefined, notes: f.notes || undefined, titleNumber: f.titleNumber || undefined, acdNumber: f.acdNumber || undefined, landCertificate: f.landCertificate || undefined, blockNumber: f.blockNumber || undefined, lotNumber: f.lotNumber || undefined, nature: (f.nature || undefined) as ParcelNature | undefined, geometry: g ?? undefined, source: f.source || undefined, dossierId: dossier.id, role: f.role } }),
    onSuccess: () => { setF({ type: '', role: 'PRINCIPAL' }); setGeom(null); toast.success('Objet foncier créé et rattaché'); onDone(); },
    onError: (e) => toast.error(e),
  });
  return (
    <Modal title="Nouvel objet foncier" description="Identifiant foncier, localisation et géométrie ; la surface est calculée par PostGIS." open={open} onClose={onClose} size="lg"
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className="btn-primary" disabled={m.isPending} onClick={() => m.mutate()}>Créer et rattacher</button></>}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <Field label="Identifiant foncier" required hint="TF, ACD, certificat foncier, n° de lot…"><input className="input" value={f.reference ?? ''} onChange={set('reference')} placeholder={dossier.landReference ?? COUNTRY.landReferenceExample} /></Field>
          <Field label="Type"><select className="input" value={f.type} onChange={set('type')}><option value="">Déduit de la géométrie</option>{(Object.keys(landTypeLabel) as LandObjectType[]).map((t) => <option key={t} value={t}>{landTypeLabel[t]}</option>)}</select></Field>
          <Field label="Nom / désignation"><input className="input" value={f.name ?? ''} onChange={set('name')} /></Field>
          <Field label="Rôle dans le dossier"><select className="input" value={f.role} onChange={set('role')}>{(Object.keys(landRoleLabel) as LandObjectRole[]).map((r) => <option key={r} value={r}>{landRoleLabel[r]}</option>)}</select></Field>
          <Field label="Localité"><input className="input" value={f.locality ?? ''} onChange={set('locality')} placeholder={dossier.locality ?? ''} /></Field>
          <Field label="Surface déclarée (m²)"><input className="input" type="number" min="0" value={f.declaredAreaSqm ?? ''} onChange={set('declaredAreaSqm')} placeholder={dossier.areaSqm ? String(dossier.areaSqm) : ''} /></Field>
          <Field label="Titre foncier" hint="Ex. TF 12345/BV"><input className="input font-mono" value={f.titleNumber ?? ''} onChange={set('titleNumber')} /></Field>
          <Field label="ACD"><input className="input font-mono" value={f.acdNumber ?? ''} onChange={set('acdNumber')} /></Field>
          <Field label="Certificat foncier"><input className="input font-mono" value={f.landCertificate ?? ''} onChange={set('landCertificate')} /></Field>
          <Field label="Nature"><select className="input" value={f.nature ?? ''} onChange={set('nature')}><option value="">—</option>{(Object.keys(parcelNatureLabel) as ParcelNature[]).map((n) => <option key={n} value={n}>{parcelNatureLabel[n]}</option>)}</select></Field>
          <Field label="Îlot"><input className="input font-mono" value={f.blockNumber ?? ''} onChange={set('blockNumber')} /></Field>
          <Field label="Lot"><input className="input font-mono" value={f.lotNumber ?? ''} onChange={set('lotNumber')} /></Field>
          <Field label="Source de la géométrie" className="col-span-2"><input className="input" value={f.source ?? ''} onChange={set('source')} placeholder="Levé GNSS du 12/09, plan cadastral, digitalisation…" /></Field>
        </div>
        <GeometryField value={geometry} onChange={setGeom} />
        <Field label="Notes"><input className="input" value={f.notes ?? ''} onChange={set('notes')} /></Field>
      </div>
    </Modal>
  );
}

function VersionModal({ open, object, geometry, onClose, onDone }: { open: boolean; object: LandObject | null; geometry: GeoGeometry | null; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [geom, setGeom] = useState<GeoGeometry | null>(null);
  const [f, setF] = useState<Record<string, string>>({});
  const g = geom ?? geometry;
  const m = useMutation({ mutationFn: () => api(`/land-objects/${object!.id}/versions`, { method: 'POST', json: { geometry: g, source: f.source || undefined, comment: f.comment || undefined } }), onSuccess: () => { setF({}); setGeom(null); toast.success('Nouvelle version de géométrie enregistrée'); onDone(); }, onError: (e) => toast.error(e) });
  return (
    <Modal title={`Nouvelle géométrie — ${object?.reference ?? ''}`} description={`Version ${(object?.currentVersion ?? 0) + 1} ; la version précédente reste consultable.`} open={open} onClose={onClose} size="lg"
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className="btn-primary" disabled={!g || m.isPending} onClick={() => m.mutate()}>Enregistrer la version</button></>}>
      <div className="space-y-4">
        <GeometryField value={geometry} onChange={setGeom} />
        <div className="grid grid-cols-2 gap-4">
          <Field label="Source"><input className="input" value={f.source ?? ''} onChange={(e) => setF({ ...f, source: e.target.value })} placeholder="Levé GNSS, bornage contradictoire…" /></Field>
          <Field label="Commentaire"><input className="input" value={f.comment ?? ''} onChange={(e) => setF({ ...f, comment: e.target.value })} placeholder="Motif de la mise à jour" /></Field>
        </div>
      </div>
    </Modal>
  );
}

function LinkModal({ open, dossierId, onClose, onDone }: { open: boolean; dossierId: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [role, setRole] = useState<LandObjectRole>('PRINCIPAL');
  const found = useQuery({ queryKey: ['land-objects', 'search', q], queryFn: () => api<Paged<LandSearchRow>>(`/land-objects${qs({ q, pageSize: 15 })}`), enabled: open && q.length >= 2 });
  const m = useMutation({ mutationFn: (landObjectId: string) => api(`/dossiers/${dossierId}/land-objects/link`, { method: 'POST', json: { landObjectId, role } }), onSuccess: () => { toast.success('Objet foncier rattaché'); onDone(); }, onError: (e) => toast.error(e) });
  return (
    <Modal title="Lier un objet foncier existant" description="Recherche par identifiant foncier, nom ou localité." open={open} onClose={onClose} size="lg" footer={<button type="button" className="btn-secondary" onClick={onClose}>Fermer</button>}>
      <div className="mb-3 grid grid-cols-3 gap-3">
        <input className="input col-span-2" placeholder="TF 12345/W, lot 12, Bonamoussadi…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <select className="input" value={role} onChange={(e) => setRole(e.target.value as LandObjectRole)}>{(Object.keys(landRoleLabel) as LandObjectRole[]).map((r) => <option key={r} value={r}>{landRoleLabel[r]}</option>)}</select>
      </div>
      {q.length < 2 ? <p className="text-sm text-slate-500">Saisissez au moins 2 caractères.</p> : found.isLoading ? <Skeleton rows={2} /> : !found.data?.items.length ? <Empty icon={MapPin}>Aucun objet.</Empty> : (
        <ul className="divide-y divide-slate-100">
          {found.data.items.map((o) => (
            <li key={o.id} className="flex items-center gap-3 py-2 text-sm">
              <span className="font-mono text-xs font-semibold">{o.reference}</span>
              <span className="badge border-slate-200 bg-slate-50 text-slate-600">{landTypeLabel[o.type]}</span>
              <span className="flex-1 text-slate-600">{o.name ?? ''}{o.locality ? ` · ${o.locality}` : ''} · {fmtArea(o.computedAreaSqm)}{o.dossiers.length ? ` · ${o.dossiers.length} dossier(s)` : ''}</span>
              <button type="button" className="btn-primary btn-xs" disabled={m.isPending} onClick={() => m.mutate(o.id)}>Lier</button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

function ImportModal({ open, dossierId, onClose, onDone }: { open: boolean; dossierId: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [source, setSource] = useState('');
  const [result, setResult] = useState<{ created: { reference: string; areaSqm: number | null }[]; errors: string[] } | null>(null);
  const m = useMutation({
    mutationFn: () => { const fd = new FormData(); fd.append('file', file!); if (source) fd.append('source', source); return api<{ created: { reference: string; areaSqm: number | null }[]; errors: string[] }>(`/dossiers/${dossierId}/land-objects/import`, { method: 'POST', body: fd }); },
    onSuccess: (r) => { setResult(r); toast.success(`${r.created.length} objet(s) importé(s)`); if (!r.errors.length) { setFile(null); onDone(); } },
    onError: (e) => toast.error(e),
  });
  return (
    <Modal title="Importer un GeoJSON" description="Chaque entité devient un objet foncier rattaché au dossier ; l’identifiant est lu dans les attributs (reference, TF, lot, name…)." open={open} onClose={onClose}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className="btn-primary" disabled={!file || m.isPending} onClick={() => m.mutate()}><Upload className="h-4 w-4" /> Importer</button></>}>
      <div className="space-y-4">
        <label className={clsx('flex cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed px-4 py-6 text-sm', file ? 'border-brand-400 bg-brand-50 text-brand-800' : 'border-slate-300 text-slate-500 hover:border-brand-400')}>
          <Upload className="h-5 w-5" />{file ? file.name : 'Choisir un fichier .geojson / .json'}
          <input type="file" accept=".geojson,.json,application/geo+json,application/json" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
        <Field label="Source"><input className="input" value={source} onChange={(e) => setSource(e.target.value)} placeholder="Levé GNSS, cadastre, plan de lotissement…" /></Field>
        {result && (
          <div className="rounded-lg bg-slate-50 p-3 text-xs">
            <div className="font-medium text-slate-800">{result.created.length} créé(s) : {result.created.map((c) => c.reference).join(', ')}</div>
            {result.errors.length > 0 && <ul className="mt-1 list-disc pl-4 text-red-700">{result.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>}
          </div>
        )}
      </div>
    </Modal>
  );
}

function HistoryModal({ open, object, onClose }: { open: boolean; object: LandObject | null; onClose: () => void }) {
  return (
    <Modal title={`Historique des géométries — ${object?.reference ?? ''}`} open={open} onClose={onClose} size="lg" footer={<button type="button" className="btn-secondary" onClick={onClose}>Fermer</button>}>
      {!object?.versions.length ? <Empty icon={History}>Aucune géométrie enregistrée.</Empty> : (
        <ul className="divide-y divide-slate-100">
          {object.versions.map((v) => (
            <li key={v.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
              <span className={clsx('badge font-mono', v.version === object.currentVersion ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 bg-slate-50 text-slate-700')}>v{v.version}</span>
              <div className="min-w-0 flex-1">
                <div className="text-slate-900">{v.geometryType} · {fmtArea(v.areaSqm)}{v.perimeterM ? ` · ${Number(v.perimeterM).toLocaleString('fr-FR', { maximumFractionDigits: 0 })} m` : ''}</div>
                <div className="text-xs text-slate-500">{fmtDateTime(v.createdAt)} · <UserChip user={v.createdBy} />{v.source ? ` · ${v.source}` : ''}{v.comment ? ` · « ${v.comment} »` : ''}</div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

function UnlinkModal({ open, dossierId, object, onClose, onDone }: { open: boolean; dossierId: string; object: LandObject | null; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const m = useMutation({ mutationFn: () => api(`/dossiers/${dossierId}/land-objects/${object!.id}/unlink`, { method: 'POST', json: { reason } }), onSuccess: () => { setReason(''); onDone(); }, onError: (e) => toast.error(e) });
  return (
    <Modal title={`Détacher ${object?.reference ?? ''}`} description="L’objet foncier est conservé ; seul le lien avec ce dossier est retiré (tracé)." open={open} onClose={onClose}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Fermer</button><button type="button" className="btn-danger" disabled={!reason.trim() || m.isPending} onClick={() => m.mutate()}>Détacher</button></>}>
      <Field label="Motif" required><textarea className="input" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
    </Modal>
  );
}
