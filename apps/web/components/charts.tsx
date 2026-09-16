'use client';

import clsx from 'clsx';
import { useState } from 'react';

/**
 * Graphiques SVG légers (sans dépendance) pour le reporting : barres groupées + courbe de taux,
 * aires comparées et barres horizontales. Largeur fluide (viewBox), infobulle au survol.
 */

export interface Series {
  key: string;
  label: string;
  color: string;
}

const W = 720;
const PAD = { top: 16, right: 44, bottom: 28, left: 48 };

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

const compact = (v: number) =>
  Math.abs(v) >= 1_000_000 ? `${(v / 1_000_000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} M` : Math.abs(v) >= 1_000 ? `${(v / 1_000).toLocaleString('fr-FR', { maximumFractionDigits: 0 })} k` : v.toLocaleString('fr-FR', { maximumFractionDigits: 1 });

function Legend({ items }: { items: { label: string; color: string; line?: boolean }[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
      {items.map((i) => (
        <span key={i.label} className="flex items-center gap-1.5">
          <span className={clsx('inline-block', i.line ? 'h-0.5 w-4' : 'h-2.5 w-2.5 rounded-sm')} style={{ background: i.color }} aria-hidden />
          {i.label}
        </span>
      ))}
    </div>
  );
}

function Tooltip({ x, lines, title }: { x: number; lines: { label: string; value: string; color: string }[]; title: string }) {
  const left = `${Math.min(80, Math.max(0, (x / W) * 100 - 10))}%`;
  return (
    <div className="pointer-events-none absolute top-2 z-10 min-w-40 rounded-lg border border-slate-200 bg-white/95 px-3 py-2 text-xs shadow-pop" style={{ left }}>
      <div className="mb-1 font-semibold text-slate-900">{title}</div>
      {lines.map((l) => (
        <div key={l.label} className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-1.5 text-slate-600"><span className="h-2 w-2 rounded-sm" style={{ background: l.color }} />{l.label}</span>
          <span className="font-medium tabular-nums text-slate-900">{l.value}</span>
        </div>
      ))}
    </div>
  );
}

/** Barres groupées (axe gauche) et, optionnellement, une courbe en % (axe droit, 0–100). */
export function ComboChart<T extends { key: string }>({
  data,
  bars,
  line,
  labelOf,
  height = 240,
  format = compact,
}: {
  data: T[];
  bars: (Series & { value: (d: T) => number })[];
  line?: Series & { value: (d: T) => number | null };
  labelOf: (d: T) => string;
  height?: number;
  format?: (v: number) => string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const innerW = W - PAD.left - PAD.right;
  const innerH = height - PAD.top - PAD.bottom;
  const max = niceMax(Math.max(0, ...data.flatMap((d) => bars.map((b) => b.value(d)))));
  const slot = innerW / Math.max(1, data.length);
  const barW = Math.max(2, Math.min(18, (slot * 0.7) / bars.length));
  const y = (v: number) => PAD.top + innerH - (v / max) * innerH;
  const yPct = (v: number) => PAD.top + innerH - (v / 100) * innerH;
  const cx = (i: number) => PAD.left + slot * i + slot / 2;
  const every = Math.ceil(data.length / 12);
  const points = line ? data.map((d, i) => [cx(i), line.value(d)] as const).filter((p): p is readonly [number, number] => p[1] !== null) : [];

  return (
    <div className="space-y-2">
      <Legend items={[...bars.map((b) => ({ label: b.label, color: b.color })), ...(line ? [{ label: line.label, color: line.color, line: true }] : [])]} />
      <div className="relative" onMouseLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${height}`} className="h-auto w-full" role="img" aria-label={`${bars.map((b) => b.label).join(', ')}${line ? ` et ${line.label}` : ''} par période`}>
          {[0, 0.25, 0.5, 0.75, 1].map((f) => (
            <g key={f}>
              <line x1={PAD.left} x2={W - PAD.right} y1={y(max * f)} y2={y(max * f)} className="stroke-slate-200" strokeDasharray={f === 0 ? undefined : '3 3'} />
              <text x={PAD.left - 6} y={y(max * f) + 3} textAnchor="end" className="fill-slate-400 text-[10px]">{format(max * f)}</text>
              {line && <text x={W - PAD.right + 6} y={yPct(100 * f) + 3} className="fill-slate-400 text-[10px]">{Math.round(100 * f)} %</text>}
            </g>
          ))}
          {data.map((d, i) => (
            <g key={d.key} onMouseEnter={() => setHover(i)}>
              <rect x={cx(i) - slot / 2} y={PAD.top} width={slot} height={innerH} className={hover === i ? 'fill-slate-100' : 'fill-transparent'} />
              {bars.map((b, j) => {
                const v = b.value(d);
                const x = cx(i) - (bars.length * barW) / 2 + j * barW;
                return <rect key={b.key} x={x + 0.5} y={y(v)} width={barW - 1} height={Math.max(0, PAD.top + innerH - y(v))} rx={2} fill={b.color} />;
              })}
              {i % every === 0 && <text x={cx(i)} y={height - 8} textAnchor="middle" className="fill-slate-500 text-[10px]">{labelOf(d)}</text>}
            </g>
          ))}
          {line && points.length > 0 && (
            <>
              <polyline points={points.map(([px, v]) => `${px},${yPct(v)}`).join(' ')} fill="none" stroke={line.color} strokeWidth={2} strokeLinejoin="round" />
              {points.map(([px, v]) => <circle key={px} cx={px} cy={yPct(v)} r={3} fill="white" stroke={line.color} strokeWidth={2} />)}
            </>
          )}
        </svg>
        {hover !== null && data[hover] && (
          <Tooltip
            x={cx(hover)}
            title={labelOf(data[hover])}
            lines={[
              ...bars.map((b) => ({ label: b.label, value: format(b.value(data[hover])), color: b.color })),
              ...(line ? [{ label: line.label, value: line.value(data[hover]) === null ? '—' : `${line.value(data[hover])!.toLocaleString('fr-FR')} %`, color: line.color }] : []),
            ]}
          />
        )}
      </div>
    </div>
  );
}

/** Courbes (aires légères) comparant plusieurs montants dans le temps. */
export function AreaChart<T extends { key: string }>({ data, series, labelOf, height = 220, format = compact }: { data: T[]; series: (Series & { value: (d: T) => number })[]; labelOf: (d: T) => string; height?: number; format?: (v: number) => string }) {
  const [hover, setHover] = useState<number | null>(null);
  const innerW = W - PAD.left - PAD.right;
  const innerH = height - PAD.top - PAD.bottom;
  const max = niceMax(Math.max(0, ...data.flatMap((d) => series.map((s) => s.value(d)))));
  const step = data.length > 1 ? innerW / (data.length - 1) : 0;
  const x = (i: number) => PAD.left + (data.length > 1 ? step * i : innerW / 2);
  const y = (v: number) => PAD.top + innerH - (v / max) * innerH;
  const every = Math.ceil(data.length / 12);
  return (
    <div className="space-y-2">
      <Legend items={series.map((s) => ({ label: s.label, color: s.color, line: true }))} />
      <div className="relative" onMouseLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${height}`} className="h-auto w-full" role="img" aria-label={`${series.map((s) => s.label).join(', ')} par période`}>
          {[0, 0.5, 1].map((f) => (
            <g key={f}>
              <line x1={PAD.left} x2={W - PAD.right} y1={y(max * f)} y2={y(max * f)} className="stroke-slate-200" strokeDasharray={f === 0 ? undefined : '3 3'} />
              <text x={PAD.left - 6} y={y(max * f) + 3} textAnchor="end" className="fill-slate-400 text-[10px]">{format(max * f)}</text>
            </g>
          ))}
          {series.map((s) => {
            const pts = data.map((d, i) => `${x(i)},${y(s.value(d))}`).join(' ');
            return (
              <g key={s.key}>
                <polygon points={`${x(0)},${y(0)} ${pts} ${x(data.length - 1)},${y(0)}`} fill={s.color} opacity={0.08} />
                <polyline points={pts} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" />
              </g>
            );
          })}
          {data.map((d, i) => (
            <g key={d.key}>
              <rect x={x(i) - step / 2} y={PAD.top} width={Math.max(step, 8)} height={innerH} fill="transparent" onMouseEnter={() => setHover(i)} />
              {hover === i && <line x1={x(i)} x2={x(i)} y1={PAD.top} y2={PAD.top + innerH} className="stroke-slate-300" />}
              {hover === i && series.map((s) => <circle key={s.key} cx={x(i)} cy={y(s.value(d))} r={3.5} fill="white" stroke={s.color} strokeWidth={2} />)}
              {i % every === 0 && <text x={x(i)} y={height - 8} textAnchor="middle" className="fill-slate-500 text-[10px]">{labelOf(d)}</text>}
            </g>
          ))}
        </svg>
        {hover !== null && data[hover] && <Tooltip x={x(hover)} title={labelOf(data[hover])} lines={series.map((s) => ({ label: s.label, value: format(s.value(data[hover])), color: s.color }))} />}
      </div>
    </div>
  );
}

/** Barres horizontales (classement), avec valeur formatée et part du total. */
export function BarList({ items, format = compact, color = 'var(--color-brand-500)', onSelect }: { items: { key: string; label: string; value: number; hint?: string }[]; format?: (v: number) => string; color?: string; onSelect?: (key: string) => void }) {
  const max = Math.max(0, ...items.map((i) => i.value));
  const total = items.reduce((s, i) => s + i.value, 0);
  return (
    <ul className="space-y-2.5">
      {items.map((i) => {
        const content = (
          <>
            <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
              <span className="truncate text-slate-700">{i.label}{i.hint && <span className="ml-1.5 text-xs text-slate-400">{i.hint}</span>}</span>
              <span className="shrink-0 font-medium tabular-nums text-slate-900">{format(i.value)}<span className="ml-1.5 text-xs font-normal text-slate-400">{total > 0 ? `${Math.round((i.value / total) * 100)} %` : ''}</span></span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full" style={{ width: `${max > 0 ? (i.value / max) * 100 : 0}%`, background: color }} /></div>
          </>
        );
        return <li key={i.key}>{onSelect ? <button type="button" className="block w-full rounded-md text-left hover:bg-slate-50" onClick={() => onSelect(i.key)}>{content}</button> : content}</li>;
      })}
    </ul>
  );
}

/** Jauge horizontale d'un taux (0–100) avec seuils de couleur. */
export function RateBar({ value, good = 80, warn = 60, invert = false }: { value: number | null; good?: number; warn?: number; invert?: boolean }) {
  if (value === null) return <span className="text-slate-400">—</span>;
  const score = invert ? 100 - value : value;
  const tone = score >= good ? 'bg-emerald-500' : score >= warn ? 'bg-amber-500' : 'bg-red-500';
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-14 overflow-hidden rounded-full bg-slate-200"><div className={clsx('h-full', tone)} style={{ width: `${Math.min(100, value)}%` }} /></div>
      <span className="w-12 text-right tabular-nums">{value.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %</span>
    </div>
  );
}
