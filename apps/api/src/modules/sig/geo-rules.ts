/**
 * Règles géospatiales pures (CDC §16) : GeoJSON, emprises, correspondance des attributs à l'import.
 */
export const GEOMETRY_TYPES = ['Point', 'MultiPoint', 'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon'] as const;
export type GeometryType = (typeof GEOMETRY_TYPES)[number];

export interface GeoJSONGeometry {
  type: GeometryType;
  coordinates: unknown;
}
export interface GeoJSONFeature {
  type: 'Feature';
  id?: string | number;
  geometry: GeoJSONGeometry | null;
  properties: Record<string, unknown> | null;
}
export interface GeoJSONFeatureCollection {
  type: 'FeatureCollection';
  features: GeoJSONFeature[];
}

export type Bbox = [number, number, number, number];

/** "minLon,minLat,maxLon,maxLat" → emprise validée, ou null. */
export function parseBbox(value: string | undefined | null): Bbox | null {
  if (!value) return null;
  const parts = value.split(',').map((p) => Number(p.trim()));
  if (parts.length !== 4 || parts.some((p) => !Number.isFinite(p))) return null;
  const [minLon, minLat, maxLon, maxLat] = parts;
  if (minLon < -180 || maxLon > 180 || minLat < -90 || maxLat > 90 || minLon >= maxLon || minLat >= maxLat) return null;
  return [minLon, minLat, maxLon, maxLat];
}

export function isGeometry(value: unknown): value is GeoJSONGeometry {
  return !!value && typeof value === 'object' && (GEOMETRY_TYPES as readonly string[]).includes((value as { type?: string }).type ?? '') && 'coordinates' in (value as object);
}

/** Type d'objet foncier déduit de la géométrie lorsqu'il n'est pas précisé. */
export function landTypeFromGeometry(type: string): 'POINT' | 'PARCELLE' | 'AUTRE' {
  if (type === 'Point' || type === 'MultiPoint') return 'POINT';
  if (type === 'Polygon' || type === 'MultiPolygon') return 'PARCELLE';
  return 'AUTRE';
}

const REFERENCE_KEYS = ['reference', 'REFERENCE', 'ref', 'REF', 'tf', 'TF', 'titre', 'numero', 'NUMERO', 'lot', 'LOT', 'code', 'id', 'ID', 'name', 'NAME', 'nom'];

/** Identifiant foncier d'une entité importée, d'après ses attributs (ou une référence générée). */
export function featureReference(properties: Record<string, unknown> | null | undefined, index: number): string {
  for (const key of REFERENCE_KEYS) {
    const v = properties?.[key];
    if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim().slice(0, 80);
  }
  return `IMP-${String(index + 1).padStart(3, '0')}`;
}

/** Accepte une FeatureCollection, une Feature ou une géométrie nue ; rejette les GeometryCollection. */
export function normalizeFeatureCollection(input: unknown): { features: { geometry: GeoJSONGeometry; properties: Record<string, unknown> }[]; errors: string[] } {
  const errors: string[] = [];
  const features: { geometry: GeoJSONGeometry; properties: Record<string, unknown> }[] = [];
  const obj = input as { type?: string; features?: unknown[]; geometry?: unknown; properties?: unknown } | null;
  if (!obj || typeof obj !== 'object') return { features, errors: ['Contenu GeoJSON illisible'] };
  const push = (f: unknown, i: number) => {
    const feat = f as { geometry?: unknown; properties?: unknown } | null;
    if (!feat || typeof feat !== 'object') return errors.push(`Entité ${i + 1} : format invalide`);
    if (!isGeometry(feat.geometry)) return errors.push(`Entité ${i + 1} : géométrie absente ou non prise en charge (${(feat.geometry as { type?: string } | null)?.type ?? 'aucune'})`);
    features.push({ geometry: feat.geometry, properties: (feat.properties as Record<string, unknown>) ?? {} });
  };
  if (obj.type === 'FeatureCollection') (obj.features ?? []).forEach(push);
  else if (obj.type === 'Feature') push(obj, 0);
  else if (isGeometry(obj)) features.push({ geometry: obj, properties: {} });
  else errors.push(`Type GeoJSON non pris en charge : ${obj.type ?? 'inconnu'}`);
  return { features, errors };
}

export function toFeature(geometry: unknown, properties: Record<string, unknown>, id?: string): GeoJSONFeature {
  return { type: 'Feature', id, geometry: geometry as GeoJSONGeometry, properties };
}

export function toFeatureCollection(features: GeoJSONFeature[]): GeoJSONFeatureCollection {
  return { type: 'FeatureCollection', features };
}
