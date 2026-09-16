'use client';

import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Building2, LogOut, ScrollText, ShieldCheck, Users } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, type ReactNode } from 'react';
import { api } from '@/lib/api';
import type { Operator } from '@/lib/platform';
import { Avatar } from './ui';

const Ctx = createContext<Operator | null>(null);

export function useOperator(): Operator {
  const v = useContext(Ctx);
  if (!v) throw new Error('useOperator hors PlatformShell');
  return v;
}

const NAV = [
  { href: '/plateforme', label: 'Cabinets', icon: Building2 },
  { href: '/plateforme/journal', label: 'Journal plateforme', icon: ScrollText },
  { href: '/plateforme/operateurs', label: 'Opérateurs', icon: Users },
];

/** Coque de la console plateforme (équipe SIGTAF), distincte de l'espace cabinet. */
export function PlatformShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const me = useQuery({ queryKey: ['platform', 'me'], queryFn: () => api<{ operator: Operator }>('/platform/auth/me'), staleTime: 60_000 });

  async function logout() {
    await api('/platform/auth/logout', { method: 'POST' }).catch(() => undefined);
    router.replace('/plateforme/login');
    router.refresh();
  }

  if (me.isLoading) return <div className="p-8 text-sm text-slate-500">Chargement de la console…</div>;
  if (!me.data) return <div className="p-8 text-sm text-red-700">Session opérateur indisponible. <a className="underline" href="/plateforme/login">Se reconnecter</a></div>;
  const op = me.data.operator;
  const isActive = (href: string) => (href === '/plateforme' ? pathname === href || pathname.startsWith('/plateforme/cabinets') : pathname.startsWith(href));

  return (
    <Ctx.Provider value={op}>
      <div className="flex min-h-screen">
        <aside className="hidden w-64 shrink-0 md:block">
          <div className="sticky top-0 flex h-screen flex-col bg-ink-950 text-slate-200">
            <div className="flex h-16 items-center gap-3 px-5">
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-violet-600 text-white"><ShieldCheck className="h-5 w-5" /></span>
              <div className="leading-tight">
                <div className="text-[15px] font-semibold tracking-tight text-white">SIGTAF</div>
                <div className="text-[10px] font-medium tracking-[0.14em] text-violet-300 uppercase">Console plateforme</div>
              </div>
            </div>
            <nav className="flex-1 space-y-0.5 px-3 py-2">
              {NAV.map((n) => (
                <Link key={n.href} href={n.href} className={clsx('nav-item', isActive(n.href) && 'bg-violet-500/20 text-white')} aria-current={isActive(n.href) ? 'page' : undefined}>
                  <n.icon className={clsx('h-4.5 w-4.5', isActive(n.href) ? 'text-violet-300' : 'text-slate-400')} aria-hidden />
                  {n.label}
                </Link>
              ))}
            </nav>
            <div className="border-t border-white/10 p-3">
              <div className="flex items-center gap-3 px-2 py-1.5">
                <Avatar user={op} />
                <div className="min-w-0 flex-1 leading-tight">
                  <div className="truncate text-sm font-medium text-white">{op.firstName} {op.lastName}</div>
                  <div className="truncate text-[11px] text-slate-400">{op.email}</div>
                </div>
                <button type="button" onClick={logout} className="rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-white" aria-label="Se déconnecter" title="Se déconnecter"><LogOut className="h-4 w-4" /></button>
              </div>
            </div>
          </div>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-14 items-center gap-2 border-b border-slate-200 bg-white px-4 md:hidden">
            <ShieldCheck className="h-5 w-5 text-violet-600" />
            <span className="font-semibold">Console plateforme</span>
            <nav className="ml-auto flex gap-1">
              {NAV.map((n) => <Link key={n.href} href={n.href} className="btn-ghost btn-icon" aria-label={n.label}><n.icon className="h-4 w-4" /></Link>)}
              <button type="button" onClick={logout} className="btn-ghost btn-icon" aria-label="Se déconnecter"><LogOut className="h-4 w-4" /></button>
            </nav>
          </header>
          <main className="mx-auto w-full max-w-[1400px] flex-1 p-4 md:p-6 lg:p-8">{children}</main>
        </div>
      </div>
    </Ctx.Provider>
  );
}
