'use client';

import clsx from 'clsx';
import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  assignmentStatusClass,
  assignmentStatusLabel,
  dossierStatusClass,
  dossierStatusLabel,
  flagClass,
  flagLabel,
  fmtDateTime,
  priorityClass,
  priorityLabel,
  relativeTime,
} from '@/lib/labels';
import type { AssignmentStatus, DossierStatus, Flag, Priority } from '@/lib/types';

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">{title}</h1>
        {subtitle && <p className="text-sm text-slate-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ title, children, className, actions }: { title?: ReactNode; children: ReactNode; className?: string; actions?: ReactNode }) {
  return (
    <section className={clsx('card', className)}>
      {(title || actions) && (
        <header className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
          <h2 className="text-sm font-semibold text-slate-800">{title}</h2>
          {actions}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export const DossierStatusBadge = ({ status }: { status: DossierStatus }) => <span className={clsx('badge', dossierStatusClass[status])}>{dossierStatusLabel[status]}</span>;
export const AssignmentStatusBadge = ({ status }: { status: AssignmentStatus }) => <span className={clsx('badge', assignmentStatusClass[status])}>{assignmentStatusLabel[status]}</span>;
export const PriorityBadge = ({ priority, urgent }: { priority: Priority; urgent?: boolean }) => (
  <span className="inline-flex gap-1">
    <span className={clsx('badge', priorityClass[priority])}>{priorityLabel[priority]}</span>
    {urgent && <span className="badge bg-red-600 text-white">Urgent</span>}
  </span>
);
export const FlagBadge = ({ flag }: { flag: Flag }) => <span className={clsx('badge', flagClass[flag])}>{flagLabel[flag]}</span>;

export function DueDate({ value, done }: { value?: string | null; done?: boolean }) {
  if (!value) return <span className="text-slate-400">—</span>;
  const late = !done && new Date(value).getTime() < Date.now();
  return (
    <span className={clsx(late && 'font-medium text-red-700')} title={fmtDateTime(value)}>
      {fmtDateTime(value)} <span className="text-xs text-slate-400">({relativeTime(value)})</span>
    </span>
  );
}

export function DossierLink({ id, reference, title }: { id: string; reference: string; title?: string }) {
  return (
    <Link href={`/dossiers/${id}`} className="text-brand-700 hover:underline">
      <span className="font-mono text-xs">{reference}</span>
      {title && <span className="ml-2 text-slate-800">{title}</span>}
    </Link>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-sm text-slate-400">{children}</p>;
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  const e = error as { message?: string; body?: { issues?: { path: string; message: string }[]; missing?: string[]; duplicates?: { reference: string }[] } };
  return (
    <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
      <div>{e.message ?? 'Erreur'}</div>
      {e.body?.issues && <ul className="mt-1 list-disc pl-5 text-xs">{e.body.issues.map((i, k) => <li key={k}><span className="font-mono">{i.path}</span> : {i.message}</li>)}</ul>}
      {e.body?.missing && <ul className="mt-1 list-disc pl-5 text-xs">{e.body.missing.map((m, k) => <li key={k}>{m}</li>)}</ul>}
      {e.body?.duplicates && <ul className="mt-1 list-disc pl-5 text-xs">{e.body.duplicates.map((d, k) => <li key={k}>{d.reference}</li>)}</ul>}
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-400">{hint}</span>}
    </label>
  );
}

export function Modal({ title, open, onClose, children }: { title: string; open: boolean; onClose: () => void; children: ReactNode }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onClick={onClose} role="dialog" aria-modal="true" aria-label={title}>
      <div className="card w-full max-w-lg" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
          <h2 className="text-sm font-semibold">{title}</h2>
          <button type="button" className="text-slate-400 hover:text-slate-700" onClick={onClose} aria-label="Fermer">✕</button>
        </header>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

export function Pagination({ page, pageCount, onChange }: { page: number; pageCount: number; onChange: (p: number) => void }) {
  if (pageCount <= 1) return null;
  return (
    <div className="flex items-center justify-end gap-2 text-sm">
      <button type="button" className="btn-secondary btn-sm" disabled={page <= 1} onClick={() => onChange(page - 1)}>← Précédent</button>
      <span className="text-slate-500">Page {page} / {pageCount}</span>
      <button type="button" className="btn-secondary btn-sm" disabled={page >= pageCount} onClick={() => onChange(page + 1)}>Suivant →</button>
    </div>
  );
}
