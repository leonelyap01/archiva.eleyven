import { featureReference, isGeometry, landTypeFromGeometry, normalizeFeatureCollection, parseBbox } from './geo-rules';

describe('règles géospatiales (CDC §16)', () => {
  it('valide une emprise minLon,minLat,maxLon,maxLat', () => {
    expect(parseBbox('9.6,3.9,9.9,4.2')).toEqual([9.6, 3.9, 9.9, 4.2]);
    expect(parseBbox('9.9,3.9,9.6,4.2')).toBeNull(); // inversée
    expect(parseBbox('a,b,c,d')).toBeNull();
    expect(parseBbox('1,2,3')).toBeNull();
    expect(parseBbox(undefined)).toBeNull();
  });

  it('reconnaît les géométries prises en charge', () => {
    expect(isGeometry({ type: 'Polygon', coordinates: [] })).toBe(true);
    expect(isGeometry({ type: 'GeometryCollection', geometries: [] })).toBe(false);
    expect(isGeometry(null)).toBe(false);
    expect(landTypeFromGeometry('Polygon')).toBe('PARCELLE');
    expect(landTypeFromGeometry('Point')).toBe('POINT');
    expect(landTypeFromGeometry('LineString')).toBe('AUTRE');
  });

  it('déduit l’identifiant foncier des attributs importés', () => {
    expect(featureReference({ TF: '12345/W' }, 0)).toBe('12345/W');
    expect(featureReference({ name: 'Lot 12' }, 0)).toBe('Lot 12');
    expect(featureReference({}, 4)).toBe('IMP-005');
    expect(featureReference(null, 0)).toBe('IMP-001');
  });

  it('normalise FeatureCollection, Feature et géométrie nue, en signalant les entités invalides', () => {
    const fc = normalizeFeatureCollection({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [9.7, 4.05] }, properties: { ref: 'A' } }, { type: 'Feature', geometry: null, properties: {} }, { type: 'Feature', geometry: { type: 'GeometryCollection', geometries: [] }, properties: {} }] });
    expect(fc.features).toHaveLength(1);
    expect(fc.errors).toHaveLength(2);
    expect(normalizeFeatureCollection({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [] }, properties: null }).features[0].properties).toEqual({});
    expect(normalizeFeatureCollection({ type: 'Point', coordinates: [1, 2] }).features).toHaveLength(1);
    expect(normalizeFeatureCollection('nope').errors[0]).toMatch(/illisible/);
    expect(normalizeFeatureCollection({ type: 'Topology' }).errors[0]).toMatch(/non pris en charge/);
  });
});
