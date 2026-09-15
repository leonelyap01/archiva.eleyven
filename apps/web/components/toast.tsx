'use client';

import clsx from 'clsx';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

type Kind = 'success' | 'error' | 'info';
interface Toast { id: number; kind: Kind; title: string; detail?: string }

const Ctx = createContext<{ push: (kind: Kind, title: string, detail?: string) => void } | null>(null);
let seq = 0;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const push = useCallback(
    (kind: Kind, title: string, detail?: string) => {
      const id = ++seq;
      setToasts((t) => [...t.slice(-3), { id, kind, title, detail }]);
      setTimeout(() => dismiss(id), kind === 'error' ? 8000 : 4000);
    },
    [dismiss],
  );
  const value = useMemo(() => ({ push }), [push]);
  const icons = { success: CheckCircle2, error: AlertCircle, info: Info };
  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed right-4 bottom-4 z-[100] flex w-full max-w-sm flex-col gap-2" aria-live="polite">
        {toasts.map((t) => {
          const Icon = icons[t.kind];
          return (
            <div key={t.id} className={clsx('toast-in pointer-events-auto flex items-start gap-3 rounded-xl border bg-white p-3 pr-2 shadow-pop', t.kind === 'error' ? 'border-red-200' : t.kind === 'success' ? 'border-emerald-200' : 'border-slate-200')}>
              <Icon className={clsx('mt-0.5 h-5 w-5 shrink-0', t.kind === 'error' ? 'text-red-600' : t.kind === 'success' ? 'text-emerald-600' : 'text-brand-600')} aria-hidden />
              <div className="min-w-0 flex-1 text-sm">
                <div className="font-medium text-slate-900">{t.title}</div>
                {t.detail && <div className="mt-0.5 text-xs text-slate-500">{t.detail}</div>}
              </div>
              <button type="button" onClick={() => dismiss(t.id)} className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Fermer"><X className="h-4 w-4" /></button>
            </div>
          );
        })}
      </div>
    </Ctx.Provider>
  );
}

export function useToast() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useToast hors ToastProvider');
  return {
    success: (title: string, detail?: string) => v.push('success', title, detail),
    error: (err: unknown, fallback = 'Une erreur est survenue') => {
      const e = err as { message?: string; body?: { message?: string; issues?: { path: string; message: string }[]; missing?: string[] } };
      const detail = e?.body?.issues?.map((i) => `${i.path} : ${i.message}`).join(' · ') ?? e?.body?.missing?.join(', ');
      v.push('error', e?.message ?? fallback, detail);
    },
    info: (title: string, detail?: string) => v.push('info', title, detail),
  };
}
