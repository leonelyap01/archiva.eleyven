'use client';

import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import type { PhysicalFile } from '@/lib/types';

/** QR code rendu localement (aucun service externe : l'URL de l'étiquette ne quitte pas le navigateur). */
export function QrImage({ value, size = 128, className }: { value: string; size?: number; className?: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(value, { margin: 1, width: size * 2, errorCorrectionLevel: 'M' }).then((d) => alive && setSrc(d)).catch(() => alive && setSrc(null));
    return () => { alive = false; };
  }, [value, size]);
  return src ? <img src={src} width={size} height={size} alt={`QR code ${value}`} className={className} /> : <div style={{ width: size, height: size }} className="animate-pulse rounded bg-slate-100" />;
}

const esc = (s: string | null | undefined) => (s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Planche d'étiquettes à coller sur les chemises (EF-PH-01) : QR, code, dossier, rangement. */
export async function printLabels(files: PhysicalFile[]) {
  const w = window.open('', '_blank', 'width=820,height=1000');
  if (!w) return;
  const qrs = await Promise.all(files.map((f) => QRCode.toDataURL(f.labelUrl, { margin: 1, width: 300, errorCorrectionLevel: 'M' })));
  const cells = files
    .map((f, i) => `<div class="l"><img src="${qrs[i]}"><div><b class="c">${esc(f.code)}</b><div>${esc(f.dossier.reference)}</div><div class="t">${esc(f.dossier.title)}</div><div class="t">${esc(f.label)}</div><div class="p">${esc(f.location)}</div></div></div>`)
    .join('');
  w.document.write(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Étiquettes des originaux</title><style>
@page{margin:10mm}body{font-family:system-ui,sans-serif;margin:0;color:#0f172a}.g{display:grid;grid-template-columns:1fr 1fr;gap:6mm}
.l{display:flex;gap:4mm;align-items:center;border:1px dashed #94a3b8;border-radius:3mm;padding:3mm;break-inside:avoid;font-size:11px}
.l img{width:30mm;height:30mm}.c{font-family:ui-monospace,monospace;font-size:15px}.t{color:#334155;max-width:55mm;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.p{margin-top:2mm;color:#64748b}
</style></head><body><div class="g">${cells}</div></body></html>`);
  w.document.close();
  // Laisse le temps aux images (data URL) de se décoder avant l'impression.
  setTimeout(() => { w.focus(); w.print(); }, 400);
}
