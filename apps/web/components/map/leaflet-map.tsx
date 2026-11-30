'use client';

import 'leaflet/dist/leaflet.css';
import L, { type LatLngExpression } from 'leaflet';
import { useEffect, useMemo, useState } from 'react';
import { CircleMarker, GeoJSON, LayersControl, MapContainer, Polygon, Polyline, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import { dossierStatusColor } from '@/lib/labels';
import type { DossierStatus, GeoFeature, GeoFeatureCollection, GeoGeometry, MapLayer } from '@/lib/types';

export type DrawMode = 'polygon' | 'point' | null;

export interface LeafletMapProps {
  center: [number, number];
  zoom: number;
  layers: MapLayer[];
  data?: GeoFeatureCollection | null;
  selectedId?: string | null;
  onSelect?: (feature: GeoFeature) => void;
  onMoveEnd?: (bbox: string) => void;
  fitToData?: boolean;
  flyTo?: { lat: number; lng: number; zoom?: number } | null;
  draw?: DrawMode;
  onDrawComplete?: (geometry: GeoGeometry) => void;
  onDrawCancel?: () => void;
  className?: string;
}

/** Carte Leaflet (fond paramétrable, entités GeoJSON, sélection, emprise courante, dessin polygone / point). */
export function LeafletMap({ center, zoom, layers, data, selectedId, onSelect, onMoveEnd, fitToData, flyTo, draw, onDrawComplete, onDrawCancel, className }: LeafletMapProps) {
  const bases = layers.filter((l) => l.isBaseLayer && l.active);
  const overlays = layers.filter((l) => !l.isBaseLayer && l.active);
  const dataKey = useMemo(() => (data ? `${data.features.length}:${data.features.map((f) => f.id ?? '').join('|')}:${selectedId ?? ''}` : 'empty'), [data, selectedId]);

  return (
    <div className={className ?? 'h-[520px] w-full'}>
      <MapContainer center={center} zoom={zoom} scrollWheelZoom className="h-full w-full rounded-xl" style={{ zIndex: 0 }}>
        <LayersControl position="topright">
          {bases.map((l, i) => (
            <LayersControl.BaseLayer key={l.id} name={l.name} checked={i === 0}>
              <TileLayer url={l.url} attribution={l.attribution ?? ''} maxZoom={l.maxZoom ?? 19} minZoom={l.minZoom ?? 0} opacity={Number(l.opacity)} />
            </LayersControl.BaseLayer>
          ))}
          {overlays.map((l) => (
            <LayersControl.Overlay key={l.id} name={l.name}>
              <TileLayer url={l.url} attribution={l.attribution ?? ''} maxZoom={l.maxZoom ?? 19} opacity={Number(l.opacity)} />
            </LayersControl.Overlay>
          ))}
        </LayersControl>
        {bases.length === 0 && <TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" attribution="© OpenStreetMap" />}
        {data && data.features.length > 0 && (
          <GeoJSON
            key={dataKey}
            data={data as never}
            style={(f) => styleFor(f as GeoFeature | undefined, selectedId)}
            pointToLayer={(f, latlng) => L.circleMarker(latlng, { ...styleFor(f as unknown as GeoFeature, selectedId), radius: (f as unknown as GeoFeature).id === selectedId ? 9 : 7 })}
            onEachFeature={(f, layer) => {
              const p = (f as unknown as GeoFeature).properties ?? {};
              const label = [p.reference, p.landReference ?? p.landObjectReference, p.title].filter(Boolean).join(' · ');
              if (label) layer.bindTooltip(String(label), { sticky: true });
              if (onSelect) layer.on('click', () => onSelect(f as unknown as GeoFeature));
            }}
          />
        )}
        <MapEvents onMoveEnd={onMoveEnd} />
        {fitToData && <FitBounds data={data ?? null} />}
        {flyTo && <FlyTo target={flyTo} />}
        {draw && <DrawTool mode={draw} onComplete={onDrawComplete} onCancel={onDrawCancel} />}
      </MapContainer>
    </div>
  );
}

function styleFor(f: GeoFeature | undefined, selectedId?: string | null): L.PathOptions {
  const p = f?.properties ?? {};
  const color = dossierStatusColor[(p.status as DossierStatus) ?? 'EN_COURS'] ?? '#2450d6';
  const selected = f?.id !== undefined && f.id === selectedId;
  return { color: selected ? '#dc2626' : color, weight: selected ? 3 : 2, fillColor: color, fillOpacity: selected ? 0.35 : 0.2, opacity: 0.9 };
}

function MapEvents({ onMoveEnd }: { onMoveEnd?: (bbox: string) => void }) {
  const map = useMapEvents({
    moveend: () => {
      if (!onMoveEnd) return;
      const b = map.getBounds();
      onMoveEnd(`${b.getWest().toFixed(6)},${b.getSouth().toFixed(6)},${b.getEast().toFixed(6)},${b.getNorth().toFixed(6)}`);
    },
  });
  useEffect(() => {
    if (!onMoveEnd) return;
    const b = map.getBounds();
    onMoveEnd(`${b.getWest().toFixed(6)},${b.getSouth().toFixed(6)},${b.getEast().toFixed(6)},${b.getNorth().toFixed(6)}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

function FitBounds({ data }: { data: GeoFeatureCollection | null }) {
  const map = useMap();
  const key = data ? data.features.map((f) => f.id ?? '').join('|') : '';
  useEffect(() => {
    if (!data || data.features.length === 0) return;
    // Le conteneur peut encore changer de taille (onglet, chargement dynamique) : on recalcule avant de cadrer.
    const fit = () => {
      try {
        map.invalidateSize();
        const bounds = L.geoJSON(data as never).getBounds();
        if (bounds.isValid()) map.fitBounds(bounds, { padding: [48, 48], maxZoom: 19, animate: false });
      } catch {
        /* géométries vides */
      }
    };
    const timers = [setTimeout(fit, 50), setTimeout(fit, 400)];
    return () => timers.forEach(clearTimeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return null;
}

function FlyTo({ target }: { target: { lat: number; lng: number; zoom?: number } }) {
  const map = useMap();
  useEffect(() => {
    map.flyTo([target.lat, target.lng], target.zoom ?? Math.max(map.getZoom(), 16), { duration: 0.6 });
  }, [map, target]);
  return null;
}

/** Outil de dessin minimal : clic = sommet, double-clic ou « Terminer » = fin, Échap = annuler. */
function DrawTool({ mode, onComplete, onCancel }: { mode: Exclude<DrawMode, null>; onComplete?: (g: GeoGeometry) => void; onCancel?: () => void }) {
  const [points, setPoints] = useState<[number, number][]>([]);
  const map = useMap();
  useEffect(() => {
    map.doubleClickZoom.disable();
    map.getContainer().style.cursor = 'crosshair';
    return () => {
      map.doubleClickZoom.enable();
      map.getContainer().style.cursor = '';
    };
  }, [map]);
  const finish = (pts: [number, number][]) => {
    if (mode === 'point') {
      if (pts.length >= 1) onComplete?.({ type: 'Point', coordinates: [pts[0][1], pts[0][0]] });
      return;
    }
    if (pts.length < 3) return;
    const ring = pts.map(([lat, lng]) => [lng, lat]);
    ring.push(ring[0]);
    onComplete?.({ type: 'Polygon', coordinates: [ring] });
  };
  useMapEvents({
    click: (e) => {
      const next: [number, number][] = [...points, [e.latlng.lat, e.latlng.lng]];
      if (mode === 'point') return finish(next);
      setPoints(next);
    },
    dblclick: () => finish(points),
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel?.();
      if (e.key === 'Enter') finish(points);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points]);
  const latlngs = points as LatLngExpression[];
  return (
    <>
      {points.length >= 3 ? <Polygon positions={latlngs} pathOptions={{ color: '#dc2626', dashArray: '6 4', fillOpacity: 0.15 }} /> : points.length >= 2 ? <Polyline positions={latlngs} pathOptions={{ color: '#dc2626', dashArray: '6 4' }} /> : null}
      {points.map((p, i) => <CircleMarker key={i} center={p} radius={4} pathOptions={{ color: '#dc2626', fillColor: '#fff', fillOpacity: 1 }} />)}
      <div className="leaflet-top leaflet-left" style={{ pointerEvents: 'auto' }}>
        <div className="leaflet-control mt-16 ml-2 flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs shadow-pop">
          <span className="mr-1 font-medium text-slate-700">{mode === 'point' ? 'Cliquez sur la carte pour placer le point' : `Polygone · ${points.length} sommet(s) — double-clic ou Entrée pour terminer`}</span>
          {mode === 'polygon' && <button type="button" className="btn-secondary btn-xs" onClick={() => setPoints(points.slice(0, -1))} disabled={!points.length}>Annuler le dernier</button>}
          {mode === 'polygon' && <button type="button" className="btn-primary btn-xs" onClick={() => finish(points)} disabled={points.length < 3}>Terminer</button>}
          <button type="button" className="btn-ghost btn-xs" onClick={() => onCancel?.()}>Annuler</button>
        </div>
      </div>
    </>
  );
}
