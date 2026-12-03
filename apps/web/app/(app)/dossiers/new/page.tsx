'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { Crosshair, LocateFixed, MapPin, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { FormEvent, useMemo, useState } from 'react';
import { DynamicMap } from '@/components/map/dynamic-map';
import { useToast } from '@/components/toast';
import { Card, ErrorBox, Field, PageHeader, Skeleton } from '@/components/ui';
import { api, ApiError, qs } from '@/lib/api';
import { useCan, useMe } from '@/lib/auth';
import { ADMIN_LABELS } from '@/lib/country';
import { originLabel, priorityLabel } from '@/lib/labels';
import type { MapConfig, MapLayer, OriginCode, Paged, Priority, Ref, UserPublic } from '@/lib/types';

interface OrgUnit extends Ref { type: string; branchId?: string | null }

const DEFAULT_CENTER: [number, number] = [5.359952, -4.008256];
const FALLBACK_LAYERS: MapLayer[] = [
  { id: 'osm', code: 'OSM', name: 'Plan (OpenStreetMap)', type: 'XYZ', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', attribution: '© OpenStreetMap', isBaseLayer: true, opacity: 1, position: 0, minZoom: 0, maxZoom: 19, active: true },
  { id: 'sat', code: 'ESRI_SAT', name: 'Satellite', type: 'XYZ', url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', attribution: '© Esri', isBaseLayer: true, opacity: 1, position: 1, minZoom: 0, maxZoom: 19, active: true },
];

function parseCoord(raw?: string): number | null {
  if (!raw || !raw.trim()) return null;
  const n = Number(raw.trim().replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

export default function NewDossierPage() {
  const router = useRouter();
  const toast = useToast();
  const { user } = useMe();
  const can = useCan();
  const [f, setF] = useState<Record<string, string>>({ priority: 'NORMALE', originCode: 'CLIENT', branchId: user.branchId ?? '', orgUnitId: user.orgUnitId ?? '' });
  const [urgent, setUrgent] = useState(false);
  const [ignoreDuplicates, setIgnoreDuplicates] = useState(false);
  const [flySeq, setFlySeq] = useState(0);
  const [locating, setLocating] = useState(false);
  const set = (k: string) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));

  const clients = useQuery({ queryKey: ['clients', f.clientQ], queryFn: () => api<Paged<{ id: string; code: string; name: string; firstName?: string | null }>>(`/clients${qs({ q: f.clientQ, pageSize: 20, active: 'true' })}`) });
  const services = useQuery({ queryKey: ['service-types'], queryFn: () => api<(Ref & { defaultSlaDays?: number | null; active?: boolean })[]>('/service-types') });
  const branches = useQuery({ queryKey: ['branches'], queryFn: () => api<Ref[]>('/branches') });
  const units = useQuery({ queryKey: ['org-units'], queryFn: () => api<OrgUnit[]>('/org-units') });
  const partners = useQuery({ queryKey: ['partners'], queryFn: () => api<Paged<Ref>>('/partners?pageSize=100&active=true'), enabled: f.originCode === 'PARTENAIRE' });
  const referrers = useQuery({ queryKey: ['referrers'], queryFn: () => api<Paged<Ref>>('/referrers?pageSize=100&active=true'), enabled: f.originCode === 'APPORTEUR' });
  const users = useQuery({ queryKey: ['users', 'active'], queryFn: () => api<Paged<UserPublic>>('/users?pageSize=200&active=true') });
  const mapConfig = useQuery({ queryKey: ['map', 'config'], queryFn: () => api<MapConfig>('/map/config'), enabled: can('sig.read'), staleTime: 300_000, retry: false });

  const parsedLat = parseCoord(f.latitude);
  const parsedLng = parseCoord(f.longitude);
  const validLat = parsedLat !== null && parsedLat >= -90 && parsedLat <= 90;
  const validLng = parsedLng !== null && parsedLng >= -180 && parsedLng <= 180;
  const hasValidCoords = validLat && validLng;
  const coordIssue = useMemo(() => {
    const hasLatText = !!f.latitude?.trim();
    const hasLngText = !!f.longitude?.trim();
    if (!hasLatText && !hasLngText) return null;
    if (hasLatText && !validLat) return 'Latitude invalide (attendue entre -90 et 90, ex. 5.359952).';
    if (hasLngText && !validLng) return 'Longitude invalide (attendue entre -180 et 180, ex. -4.008256).';
    if (hasLatText !== hasLngText) return 'Renseignez les deux coordonnées (latitude et longitude) pour positionner le site.';
    return null;
  }, [f.latitude, f.longitude, validLat, validLng]);

  const mapLayers = mapConfig.data?.layers?.length ? mapConfig.data.layers : FALLBACK_LAYERS;
  const mapCenter: [number, number] = mapConfig.data ? [mapConfig.data.center.lat, mapConfig.data.center.lng] : DEFAULT_CENTER;
  const mapZoom = mapConfig.data?.zoom ?? 12;

  function onCoordChange(field: 'latitude' | 'longitude', raw: string) {
    // Prise en charge du copier-coller direct depuis Google Maps (« 5.359952, -4.008256 »)
    const pair = raw.trim().match(/^(-?\d+(?:[.,]\d+)?)\s*[,;\s]\s*(-?\d+(?:[.,]\d+)?)$/);
    if (pair) {
      setF((s) => ({ ...s, latitude: pair[1].replace(',', '.'), longitude: pair[2].replace(',', '.') }));
      return;
    }
    setF((s) => ({ ...s, [field]: raw }));
  }

  function pickOnMap(lat: number, lng: number) {
    setF((s) => ({ ...s, latitude: lat.toFixed(6), longitude: lng.toFixed(6) }));
  }

  function locateMe() {
    if (!navigator.geolocation) {
      toast.error({ message: 'La géolocalisation n’est pas disponible sur ce navigateur.' });
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setF((s) => ({ ...s, latitude: pos.coords.latitude.toFixed(6), longitude: pos.coords.longitude.toFixed(6) }));
        setFlySeq((n) => n + 1);
        setLocating(false);
      },
      () => {
        toast.error({ message: 'Impossible d’obtenir votre position GPS (vérifiez l’autorisation du navigateur).' });
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }

  const create = useMutation({
    mutationFn: (body: unknown) => api<{ id: string; reference: string }>('/dossiers', { method: 'POST', json: body }),
    onSuccess: (d) => { toast.success(`Dossier ${d.reference} créé`); router.push(`/dossiers/${d.id}`); },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const code = f.originCode as OriginCode;
    const origin: Record<string, unknown> = { code, notes: f.originNotes || undefined };
    if (code === 'SIEGE' || code === 'INTERNE') { origin.originOrgUnitId = f.originOrgUnitId; origin.initiatorUserId = f.initiatorUserId || undefined; if (code === 'SIEGE') origin.channel = f.channel; }
    if (code === 'SUCCURSALE') { origin.originBranchId = f.originBranchId; origin.initiatorUserId = f.initiatorUserId || undefined; }
    if (code === 'CLIENT') { origin.channel = f.channel; origin.campaign = f.campaign || undefined; }
    if (code === 'RECOMMANDATION') { origin.recommendedByName = f.recommendedByName; origin.relationship = f.relationship || undefined; }
    if (code === 'PARTENAIRE') { origin.partnerId = f.partnerId; origin.partnerReference = f.partnerReference || undefined; }
    if (code === 'APPORTEUR') { origin.referrerId = f.referrerId; origin.referrerReference = f.referrerReference || undefined; }
    const num = (v?: string) => (v && v.trim() ? Number(v.trim().replace(',', '.')) : undefined);
    create.mutate({
      title: f.title, description: f.description || undefined, clientId: f.clientId, serviceTypeId: f.serviceTypeId, branchId: f.branchId, orgUnitId: f.orgUnitId,
      ownerId: f.ownerId || undefined, priority: f.priority, urgent, origin,
      landReference: f.landReference || undefined, region: f.region || undefined, department: f.department || undefined, district: f.district || undefined, locality: f.locality || undefined,
      latitude: hasValidCoords ? parsedLat : undefined, longitude: hasValidCoords ? parsedLng : undefined, areaSqm: num(f.areaSqm),
      estimatedCost: num(f.estimatedCost), estimatedDelayDays: num(f.estimatedDelayDays), quotedPrice: num(f.quotedPrice),
      dueAt: f.dueAt ? new Date(f.dueAt).toISOString() : undefined, ignoreDuplicates,
    });
  }

  const err = create.error as ApiError | null;
  const isDuplicate = err?.status === 409 && err.body?.error === 'POSSIBLE_DUPLICATE';
  const code = f.originCode as OriginCode;
  const userOptions = users.data?.items.map((u) => <option key={u.id} value={u.id}>{u.lastName} {u.firstName}</option>);

  return (
    <form onSubmit={submit} className="mx-auto max-w-4xl">
      <PageHeader title="Nouveau dossier" subtitle="Création du dossier et capture de son origine. La qualification se fait ensuite sur la fiche du dossier." crumbs={[{ label: 'Dossiers', href: '/dossiers' }, { label: 'Nouveau' }]} />
      <ErrorBox error={create.error} />
      {isDuplicate && (
        <label className="mb-4 flex items-start gap-3 rounded-lg border border-orange-300 bg-orange-50 px-4 py-3 text-sm text-orange-900">
          <input type="checkbox" className="mt-0.5 accent-orange-600" checked={ignoreDuplicates} onChange={(e) => setIgnoreDuplicates(e.target.checked)} />
          <span>Je confirme qu’il ne s’agit pas d’un doublon des dossiers listés ci-dessus. Cette décision est tracée dans l’événement de création.</span>
        </label>
      )}
      <div className="space-y-5">
        <Card title="Identification" subtitle="Objet, prestation, client et unité responsable">
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Titre du dossier" required className="md:col-span-2"><input className="input" required value={f.title ?? ''} onChange={set('title')} placeholder="Ex. : Morcellement parcelle Cocody Angré — M. Kouakou" /></Field>
            <Field label="Type de dossier" required>
              <select className="input" required value={f.serviceTypeId ?? ''} onChange={set('serviceTypeId')}>
                <option value="">Sélectionner…</option>
                {services.data?.filter((s) => s.active !== false).map((s) => <option key={s.id} value={s.id}>{s.name}{s.defaultSlaDays ? ` (SLA ${s.defaultSlaDays} j)` : ''}</option>)}
              </select>
            </Field>
            <Field label="Client" required hint="Tapez pour rechercher ; créez le client dans Administration s’il n’existe pas.">
              <div className="flex gap-2">
                <input className="input" placeholder="Rechercher…" value={f.clientQ ?? ''} onChange={set('clientQ')} aria-label="Rechercher un client" />
                <select className="input" required value={f.clientId ?? ''} onChange={set('clientId')}>
                  <option value="">Sélectionner…</option>
                  {clients.data?.items.map((c) => <option key={c.id} value={c.id}>{c.name}{c.firstName ? ` ${c.firstName}` : ''} ({c.code})</option>)}
                </select>
              </div>
            </Field>
            <Field label="Agence de traitement" required>
              <select className="input" required value={f.branchId} onChange={set('branchId')}>
                <option value="">Sélectionner…</option>
                {branches.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </Field>
            <Field label="Unité / service responsable" required>
              <select className="input" required value={f.orgUnitId} onChange={set('orgUnitId')}>
                <option value="">Sélectionner…</option>
                {units.data?.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            </Field>
            <Field label="Propriétaire du dossier" hint="Par défaut : vous-même."><select className="input" value={f.ownerId ?? ''} onChange={set('ownerId')}><option value="">Moi-même</option>{userOptions}</select></Field>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Priorité"><select className="input" value={f.priority} onChange={set('priority')}>{(Object.keys(priorityLabel) as Priority[]).map((p) => <option key={p} value={p}>{priorityLabel[p]}</option>)}</select></Field>
              <label className="mt-6 flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand-600" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} /> Dossier urgent</label>
            </div>
            <Field label="Description" className="md:col-span-2"><textarea className="input" rows={3} value={f.description ?? ''} onChange={set('description')} /></Field>
          </div>
        </Card>

        <Card title="Origine du dossier" subtitle="Obligatoire : permet de mesurer activité et rentabilité par provenance">
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Origine" required><select className="input" value={f.originCode} onChange={set('originCode')}>{(Object.keys(originLabel) as OriginCode[]).map((o) => <option key={o} value={o}>{originLabel[o]}</option>)}</select></Field>
            {(code === 'SIEGE' || code === 'INTERNE') && <Field label="Service / direction à l’origine" required><select className="input" required value={f.originOrgUnitId ?? ''} onChange={set('originOrgUnitId')}><option value="">Sélectionner…</option>{units.data?.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>}
            {code === 'SUCCURSALE' && <Field label="Agence d’origine" required><select className="input" required value={f.originBranchId ?? ''} onChange={set('originBranchId')}><option value="">Sélectionner…</option>{branches.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>}
            {(code === 'SIEGE' || code === 'SUCCURSALE' || code === 'INTERNE') && <Field label="Initiateur"><select className="input" value={f.initiatorUserId ?? ''} onChange={set('initiatorUserId')}><option value="">—</option>{userOptions}</select></Field>}
            {(code === 'SIEGE' || code === 'CLIENT') && <Field label="Canal" required hint="Visite, téléphone, e-mail, site web, courrier…"><input className="input" required value={f.channel ?? ''} onChange={set('channel')} /></Field>}
            {code === 'CLIENT' && <Field label="Campagne / contact"><input className="input" value={f.campaign ?? ''} onChange={set('campaign')} /></Field>}
            {code === 'RECOMMANDATION' && <><Field label="Recommandé par" required><input className="input" required value={f.recommendedByName ?? ''} onChange={set('recommendedByName')} /></Field><Field label="Relation"><input className="input" value={f.relationship ?? ''} onChange={set('relationship')} /></Field></>}
            {code === 'PARTENAIRE' && <><Field label="Partenaire" required><select className="input" required value={f.partnerId ?? ''} onChange={set('partnerId')}><option value="">Sélectionner…</option>{partners.data?.items.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field><Field label="Convention / référence"><input className="input" value={f.partnerReference ?? ''} onChange={set('partnerReference')} /></Field></>}
            {code === 'APPORTEUR' && <><Field label="Apporteur" required><select className="input" required value={f.referrerId ?? ''} onChange={set('referrerId')}><option value="">Sélectionner…</option>{referrers.data?.items.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field><Field label="Référence apporteur"><input className="input" value={f.referrerReference ?? ''} onChange={set('referrerReference')} /></Field></>}
            <Field label="Notes sur l’origine" className="md:col-span-2"><input className="input" value={f.originNotes ?? ''} onChange={set('originNotes')} /></Field>
          </div>
        </Card>

        <Card title="Localisation et objet foncier" subtitle="Saisissez les coordonnées géographiques ou cliquez sur la carte pour positionner le site">
          <div className="grid gap-4 md:grid-cols-3">
            <Field label="Référence foncière (TF, ACD, certificat foncier, lot…)"><input className="input" value={f.landReference ?? ''} onChange={set('landReference')} /></Field>
            <Field label={ADMIN_LABELS.region}><input className="input" value={f.region ?? ''} onChange={set('region')} /></Field>
            <Field label={ADMIN_LABELS.department}><input className="input" value={f.department ?? ''} onChange={set('department')} /></Field>
            <Field label={ADMIN_LABELS.district}><input className="input" value={f.district ?? ''} onChange={set('district')} /></Field>
            <Field label={ADMIN_LABELS.locality}><input className="input" value={f.locality ?? ''} onChange={set('locality')} /></Field>
            <Field label="Superficie (m²)"><input className="input" type="number" min="0" step="0.01" value={f.areaSqm ?? ''} onChange={set('areaSqm')} /></Field>
            <Field label="Latitude" hint="Ex. 5.359952 (ou collez « lat, lng »)">
              <input className="input font-mono" type="text" inputMode="decimal" value={f.latitude ?? ''} onChange={(e) => onCoordChange('latitude', e.target.value)} placeholder="5.359952" />
            </Field>
            <Field label="Longitude" hint="Ex. -4.008256">
              <input className="input font-mono" type="text" inputMode="decimal" value={f.longitude ?? ''} onChange={(e) => onCoordChange('longitude', e.target.value)} placeholder="-4.008256" />
            </Field>
            <div className="flex flex-wrap items-end gap-2 pb-1">
              <button type="button" className="btn-secondary btn-sm" onClick={locateMe} disabled={locating}>
                <LocateFixed className="h-4 w-4" /> {locating ? 'Localisation…' : 'Ma position'}
              </button>
              {hasValidCoords && (
                <>
                  <button type="button" className="btn-ghost btn-sm" onClick={() => setFlySeq((n) => n + 1)} title="Recentrer sur le site">
                    <Crosshair className="h-4 w-4" /> Recentrer
                  </button>
                  <button type="button" className="btn-ghost btn-sm text-slate-500" onClick={() => setF((s) => ({ ...s, latitude: '', longitude: '' }))} title="Effacer les coordonnées">
                    <X className="h-4 w-4" /> Effacer
                  </button>
                </>
              )}
            </div>
          </div>

          {coordIssue && <p className="mt-3 text-sm text-amber-700" role="alert">{coordIssue}</p>}

          <div className="mt-4 overflow-hidden rounded-xl border border-slate-200">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-3.5 py-2 text-xs text-slate-600">
              {hasValidCoords ? (
                <span className="flex items-center gap-1.5 font-medium text-brand-700">
                  <MapPin className="h-3.5 w-3.5" aria-hidden />
                  Site positionné : <span className="font-mono">{parsedLat.toFixed(6)}, {parsedLng.toFixed(6)}</span>
                </span>
              ) : (
                <span className="flex items-center gap-1.5 text-slate-500">
                  <MapPin className="h-3.5 w-3.5" aria-hidden />
                  Cliquez sur la carte ou saisissez latitude / longitude pour voir le site (vue Plan ou Satellite en haut à droite).
                </span>
              )}
            </div>
            {can('sig.read') && mapConfig.isLoading ? (
              <div className="p-5"><Skeleton rows={5} /></div>
            ) : (
              <DynamicMap
                center={mapCenter}
                zoom={mapZoom}
                layers={mapLayers}
                marker={hasValidCoords ? { lat: parsedLat, lng: parsedLng, label: [f.landReference, f.locality].filter(Boolean).join(' · ') || `${parsedLat.toFixed(5)}, ${parsedLng.toFixed(5)}` } : null}
                flyTo={hasValidCoords ? { lat: parsedLat, lng: parsedLng, zoom: 16, seq: flySeq } : null}
                onMapClick={pickOnMap}
                className="h-[360px] w-full"
              />
            )}
          </div>
        </Card>

        <Card title="Estimation initiale" subtitle="Coûts, délais et prix — affinés lors de la qualification">
          <div className="grid gap-4 md:grid-cols-4">
            <Field label="Coût estimé (FCFA)"><input className="input" type="number" min="0" value={f.estimatedCost ?? ''} onChange={set('estimatedCost')} /></Field>
            <Field label="Délai estimé (jours)"><input className="input" type="number" min="1" value={f.estimatedDelayDays ?? ''} onChange={set('estimatedDelayDays')} /></Field>
            <Field label="Prix proposé (FCFA)"><input className="input" type="number" min="0" value={f.quotedPrice ?? ''} onChange={set('quotedPrice')} /></Field>
            <Field label="Échéance" hint="Par défaut : SLA de la prestation."><input className="input" type="date" value={f.dueAt ?? ''} onChange={set('dueAt')} /></Field>
          </div>
        </Card>

        <div className="sticky bottom-0 -mx-4 flex justify-end gap-2 border-t border-slate-200 bg-slate-100/90 px-4 py-3 backdrop-blur md:-mx-6 md:px-6">
          <button type="button" className="btn-secondary" onClick={() => router.back()}>Annuler</button>
          <button className="btn-primary" disabled={create.isPending}>{create.isPending ? 'Création…' : 'Créer le dossier'}</button>
        </div>
      </div>
    </form>
  );
}
