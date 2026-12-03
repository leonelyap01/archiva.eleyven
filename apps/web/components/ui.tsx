'use client';

import clsx from 'clsx';
import { Check, ChevronRight, Inbox, X, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  assignmentStatusClass,
  assignmentStatusLabel,
  dossierStateInfo,
  dossierStateToneClass,
  dossierStatusClass,
  dossierStatusLabel,
  flagClass,
  flagLabel,
  fmtDateTime,
  initials,
  priorityClass,
  priorityLabel,
  relativeTime,
} from '@/lib/labels';
import type { AssignmentStatus, DossierState, DossierStatus, Flag, Priority, StepStatus } from '@/lib/types';

// --- Structure -------------------------------------------------------------------------

export function PageHeader({ title, subtitle, actions, crumbs }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; crumbs?: { label: string; href?: string }[] }) {
  return (
    <div className="mb-6">
      {crumbs && crumbs.length > 0 && (
        <nav className="mb-2 flex items-center gap-1 text-xs text-slate-500" aria-label="Fil d’Ariane">
          {crumbs.map((c, i) => (
            <span key={i} className="flex items-center gap-1">
              {i > 0 && <ChevronRight className="h-3 w-3 text-slate-300" aria-hidden />}
              {c.href ? <Link href={c.href} className="hover:text-slate-800">{c.label}</Link> : <span className="text-slate-700">{c.label}</span>}
            </span>
          ))}
        </nav>
      )}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{title}</h1>
          {subtitle && <div className="mt-1 text-sm text-slate-500">{subtitle}</div>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  );
}

export function Card({ title, subtitle, children, className, actions, padded = true }: { title?: ReactNode; subtitle?: ReactNode; children: ReactNode; className?: string; actions?: ReactNode; padded?: boolean }) {
  return (
    <section className={clsx('card', className)}>
      {(title || actions) && (
        <header className="card-header">
          <div className="min-w-0">
            <h2 className="card-title">{title}</h2>
            {subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={padded ? 'card-body' : ''}>{children}</div>
    </section>
  );
}

export function Kpi({ icon: Icon, value, label, hint, tone = 'slate', onClick, active }: { icon: LucideIcon; value: ReactNode; label: string; hint?: ReactNode; tone?: 'slate' | 'brand' | 'red' | 'amber' | 'violet' | 'sky'; onClick?: () => void; active?: boolean }) {
  const tones = {
    slate: 'bg-slate-100 text-slate-600',
    brand: 'bg-brand-100 text-brand-700',
    red: 'bg-red-100 text-red-700',
    amber: 'bg-amber-100 text-amber-700',
    violet: 'bg-violet-100 text-violet-700',
    sky: 'bg-sky-100 text-sky-700',
  };
  const inner = (
    <>
      <div className={clsx('kpi-icon', tones[tone])}><Icon className="h-5 w-5" aria-hidden /></div>
      <div className="min-w-0">
        <div className="kpi-value">{value}</div>
        <div className="kpi-label">{label}</div>
        {hint && <div className="mt-0.5 text-[11px] text-slate-400">{hint}</div>}
      </div>
    </>
  );
  if (onClick) {
    return <button type="button" onClick={onClick} className={clsx('kpi w-full text-left transition hover:border-slate-300 hover:shadow-pop', active && 'ring-2 ring-brand-500 ring-offset-1')}>{inner}</button>;
  }
  return <div className="kpi">{inner}</div>;
}

export function Avatar({ user, size = 'md', className }: { user?: { firstName: string; lastName: string } | null; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const s = { sm: 'h-6 w-6 text-[10px]', md: 'h-8 w-8 text-xs', lg: 'h-10 w-10 text-sm' }[size];
  return <span className={clsx('inline-flex shrink-0 items-center justify-center rounded-full bg-brand-100 font-semibold text-brand-800', s, className)} aria-hidden>{initials(user)}</span>;
}

export function UserChip({ user, meta }: { user?: { firstName: string; lastName: string } | null; meta?: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2">
      <Avatar user={user} size="sm" />
      <span className="leading-tight">
        <span className="block text-sm text-slate-800">{user ? `${user.firstName} ${user.lastName}` : '—'}</span>
        {meta && <span className="block text-[11px] text-slate-500">{meta}</span>}
      </span>
    </span>
  );
}

// --- Badges ------------------------------------------------------------------------------

export const Badge = ({ children, className }: { children: ReactNode; className?: string }) => <span className={clsx('badge', className)}>{children}</span>;
export const DossierStatusBadge = ({ status }: { status: DossierStatus }) => <span className={clsx('badge', dossierStatusClass[status])}><span className="badge-dot" />{dossierStatusLabel[status]}</span>;
/** État CDC v2.2 (E01–E25) ; `resumeState` affiche l'état sous-jacent d'une attente ou d'une suspension. */
export const DossierStateBadge = ({ state, resumeState, compact }: { state: DossierState; resumeState?: DossierState | null; compact?: boolean }) => {
  const info = dossierStateInfo[state];
  const under = resumeState ? dossierStateInfo[resumeState] : null;
  return (
    <span className={clsx('badge', dossierStateToneClass[info.tone])} title={`${info.code} ${info.label}${under ? ` — reprise : ${under.code} ${under.label}` : ''}`}>
      <span className="font-mono text-[10px] opacity-70">{info.code}</span>
      {compact ? null : info.label}
    </span>
  );
};
export const AssignmentStatusBadge =({ status }: { status: AssignmentStatus }) => <span className={clsx('badge', assignmentStatusClass[status])}><span className="badge-dot" />{assignmentStatusLabel[status]}</span>;
export const PriorityBadge = ({ priority, urgent }: { priority: Priority; urgent?: boolean }) => (
  <span className="inline-flex gap-1">
    {priority !== 'NORMALE' && <span className={clsx('badge', priorityClass[priority])}>{priorityLabel[priority]}</span>}
    {urgent && <span className="badge border-red-600 bg-red-600 text-white">Urgent</span>}
  </span>
);
export const FlagBadge = ({ flag }: { flag: Flag }) => <span className={clsx('badge', flagClass[flag])}>{flagLabel[flag]}</span>;

export function DueDate({ value, done, compact }: { value?: string | null; done?: boolean; compact?: boolean }) {
  if (!value) return <span className="text-slate-400">—</span>;
  const late = !done && new Date(value).getTime() < Date.now();
  return (
    <span className={clsx('inline-flex flex-col leading-tight', late && 'text-red-700')} title={fmtDateTime(value)}>
      <span className={clsx('text-sm', late && 'font-medium')}>{compact ? relativeTime(value) : fmtDateTime(value)}</span>
      {!compact && <span className={clsx('text-[11px]', late ? 'text-red-500' : 'text-slate-400')}>{relativeTime(value)}</span>}
    </span>
  );
}

export function DossierLink({ id, reference, title, tab }: { id: string; reference: string; title?: string; tab?: string }) {
  return (
    <Link href={`/dossiers/${id}${tab ? `?tab=${tab}` : ''}`} className="group inline-flex flex-col leading-tight">
      <span className="font-mono text-xs font-semibold text-brand-700 group-hover:underline">{reference}</span>
      {title && <span className="text-sm text-slate-800">{title}</span>}
    </Link>
  );
}

// --- États -------------------------------------------------------------------------------

export function Empty({ children, icon: Icon = Inbox, action }: { children: ReactNode; icon?: LucideIcon; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 text-slate-400"><Icon className="h-5 w-5" aria-hidden /></span>
      <p className="text-sm text-slate-500">{children}</p>
      {action}
    </div>
  );
}

export function Skeleton({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <div className={clsx('space-y-3 p-1', className)} aria-busy="true" aria-label="Chargement">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-3">
          <div className="skeleton h-8 w-8 rounded-full" />
          <div className="flex-1 space-y-2"><div className="skeleton h-3 w-2/3" /><div className="skeleton h-3 w-1/3" /></div>
        </div>
      ))}
    </div>
  );
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  const e = error as { message?: string; body?: { issues?: { path: string; message: string }[]; missing?: string[]; duplicates?: { reference: string }[] } };
  return (
    <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
      <div className="font-medium">{e.message ?? 'Erreur'}</div>
      {e.body?.issues && <ul className="mt-1 list-disc pl-5 text-xs">{e.body.issues.map((i, k) => <li key={k}><span className="font-mono">{i.path}</span> : {i.message}</li>)}</ul>}
      {e.body?.missing && <ul className="mt-1 list-disc pl-5 text-xs">{e.body.missing.map((m, k) => <li key={k}>{m}</li>)}</ul>}
      {e.body?.duplicates && <ul className="mt-1 list-disc pl-5 text-xs">{e.body.duplicates.map((d, k) => <li key={k}>{d.reference}</li>)}</ul>}
    </div>
  );
}

// --- Formulaires ---------------------------------------------------------------------------

export function Field({ label, children, hint, required, className }: { label: string; children: ReactNode; hint?: string; required?: boolean; className?: string }) {
  return (
    <label className={clsx('block', className)}>
      <span className="label">{label}{required && <span className="ml-0.5 text-red-600">*</span>}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-slate-400">{hint}</span>}
    </label>
  );
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className={clsx('relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 disabled:opacity-50', checked ? 'bg-brand-600' : 'bg-slate-300')}>
      <span className={clsx('inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform', checked ? 'translate-x-4' : 'translate-x-0.5')} />
    </button>
  );
}

export function Modal({ title, description, open, onClose, children, footer, size = 'md' }: { title: string; description?: ReactNode; open: boolean; onClose: () => void; children: ReactNode; footer?: ReactNode; size?: 'md' | 'lg' }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 backdrop-blur-[2px] sm:items-center sm:p-4" onClick={onClose} role="dialog" aria-modal="true" aria-label={title}>
      <div className={clsx('card w-full overflow-hidden rounded-b-none shadow-pop sm:rounded-xl', size === 'lg' ? 'sm:max-w-2xl' : 'sm:max-w-lg')} onClick={(e) => e.stopPropagation()}>
        <header className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">{title}</h2>
            {description && <p className="mt-0.5 text-sm text-slate-500">{description}</p>}
          </div>
          <button type="button" className="btn-ghost btn-icon -mr-2 h-8 w-8" onClick={onClose} aria-label="Fermer"><X className="h-4 w-4" /></button>
        </header>
        <div className="max-h-[70vh] overflow-y-auto px-5 py-4">{children}</div>
        {footer && <footer className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50 px-5 py-3">{footer}</footer>}
      </div>
    </div>
  );
}

export function Pagination({ page, pageCount, total, onChange }: { page: number; pageCount: number; total?: number; onChange: (p: number) => void }) {
  if (pageCount <= 1 && !total) return null;
  return (
    <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-4 py-3 text-xs text-slate-500">
      <span>{total !== undefined ? `${total} résultat${total > 1 ? 's' : ''}` : ''}</span>
      {pageCount > 1 && (
        <span className="flex items-center gap-2">
          <button type="button" className="btn-secondary btn-xs" disabled={page <= 1} onClick={() => onChange(page - 1)}>Précédent</button>
          <span>Page {page} / {pageCount}</span>
          <button type="button" className="btn-secondary btn-xs" disabled={page >= pageCount} onClick={() => onChange(page + 1)}>Suivant</button>
        </span>
      )}
    </div>
  );
}

export function Tabs({ tabs, current, hrefFor, onChange }: { tabs: { key: string; label: string; count?: number }[]; current: string; hrefFor?: (key: string) => string; onChange?: (key: string) => void }) {
  return (
    <nav className="mb-5 flex gap-1 overflow-x-auto border-b border-slate-200" role="tablist">
      {tabs.map((t) => {
        const cls = clsx('-mb-px flex items-center gap-2 border-b-2 px-3 py-2.5 text-sm whitespace-nowrap', current === t.key ? 'border-brand-600 font-medium text-brand-800' : 'border-transparent text-slate-500 hover:text-slate-800');
        const inner = <>{t.label}{t.count !== undefined && <span className={clsx('rounded-full px-1.5 text-[11px]', current === t.key ? 'bg-brand-100 text-brand-800' : 'bg-slate-100 text-slate-600')}>{t.count}</span>}</>;
        return hrefFor ? <Link key={t.key} href={hrefFor(t.key)} className={cls} role="tab" aria-selected={current === t.key}>{inner}</Link> : <button key={t.key} type="button" className={cls} onClick={() => onChange?.(t.key)} role="tab" aria-selected={current === t.key}>{inner}</button>;
      })}
    </nav>
  );
}

/** Parcours d'étapes (CDC §7) en frise horizontale. */
export function Stepper({ steps }: { steps: { id: string; position: number; name: string; status: StepStatus }[] }) {
  return (
    <ol className="flex w-full items-start gap-0 overflow-x-auto py-1">
      {steps.map((s, i) => {
        const done = s.status === 'TERMINEE';
        const active = s.status === 'ACTIVE';
        const cancelled = s.status === 'ANNULEE';
        return (
          <li key={s.id} className="flex min-w-[120px] flex-1 items-start">
            <div className="flex w-full flex-col items-center text-center">
              <div className="flex w-full items-center">
                <div className={clsx('h-0.5 flex-1', i === 0 ? 'bg-transparent' : done || active ? 'bg-brand-500' : 'bg-slate-200')} />
                <span className={clsx('flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 text-xs font-semibold', done ? 'border-brand-600 bg-brand-600 text-white' : active ? 'border-brand-600 bg-white text-brand-700 ring-4 ring-brand-100' : cancelled ? 'border-slate-300 bg-slate-100 text-slate-400 line-through' : 'border-slate-300 bg-white text-slate-400')}>
                  {done ? <Check className="h-3.5 w-3.5" /> : s.position}
                </span>
                <div className={clsx('h-0.5 flex-1', i === steps.length - 1 ? 'bg-transparent' : done ? 'bg-brand-500' : 'bg-slate-200')} />
              </div>
              <span className={clsx('mt-1.5 px-1 text-[11px] leading-tight', active ? 'font-semibold text-brand-800' : done ? 'text-slate-700' : 'text-slate-400')}>{s.name}</span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
