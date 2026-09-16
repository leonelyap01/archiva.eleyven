'use client';

import dynamic from 'next/dynamic';
import type { LeafletMapProps } from './leaflet-map';

/** Leaflet n'existe que côté navigateur : chargement dynamique sans rendu serveur. */
export const DynamicMap = dynamic<LeafletMapProps>(() => import('./leaflet-map').then((m) => m.LeafletMap), {
  ssr: false,
  loading: () => <div className="skeleton h-[520px] w-full rounded-xl" aria-busy="true" aria-label="Chargement de la carte" />,
});
