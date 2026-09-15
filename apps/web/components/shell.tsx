'use client';

import clsx from 'clsx';
import { FolderKanban, LayoutDashboard, LogOut, Radar, Settings, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { api } from '@/lib/api';
import { useCan, useMe } from '@/lib/auth';
import { fullName } from '@/lib/labels';

const NAV = [
  { href: '/', label: 'Mon tableau de bord', icon: LayoutDashboard },
  { href: '/dossiers', label: 'Registre des dossiers', icon: FolderKanban, permission: 'dossier.read' },
  { href: '/supervision', label: 'Control Tower', icon: Radar, permission: 'supervision.view' },
  { href: '/audit', label: 'Audit', icon: ShieldCheck, permission: 'audit.read' },
  { href: '/admin', label: 'Administration', icon: Settings, permission: 'user.manage' },
];

export function Shell({ children }: { children: ReactNode }) {
  const { user } = useMe();
  const can = useCan();
  const pathname = usePathname();
  const router = useRouter();

  async function logout() {
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
    router.replace('/login');
    router.refresh();
  }

  return (
    <div className="flex min-h-screen">
      <aside className="hidden w-60 shrink-0 flex-col border-r border-slate-200 bg-white md:flex">
        <div className="border-b border-slate-200 px-4 py-4">
          <Link href="/" className="text-lg font-bold text-brand-800">SIGTAF</Link>
          <p className="text-[11px] uppercase tracking-wide text-slate-400">Cabinet de Géomètre-Expert</p>
        </div>
        <nav className="flex-1 space-y-0.5 p-2">
          {NAV.filter((n) => !n.permission || can(n.permission)).map((n) => {
            const active = n.href === '/' ? pathname === '/' : pathname.startsWith(n.href);
            return (
              <Link key={n.href} href={n.href} className={clsx('flex items-center gap-2 rounded-md px-3 py-2 text-sm', active ? 'bg-brand-50 font-medium text-brand-800' : 'text-slate-700 hover:bg-slate-100')}>
                <n.icon className="h-4 w-4" aria-hidden />
                {n.label}
              </Link>
            );
          })}
        </nav>
        <div className="border-t border-slate-200 p-3 text-sm">
          <div className="font-medium">{fullName(user)}</div>
          <div className="truncate text-xs text-slate-500">{user.jobTitle ?? user.email}</div>
          <div className="mt-2 flex gap-2">
            <Link href="/account/password" className="btn-secondary btn-sm">Mot de passe</Link>
            <button onClick={logout} className="btn-secondary btn-sm" type="button"><LogOut className="h-3 w-3" aria-hidden /> Quitter</button>
          </div>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-2 md:hidden">
          <Link href="/" className="font-bold text-brand-800">SIGTAF</Link>
          <nav className="flex gap-3 text-sm">
            {NAV.filter((n) => !n.permission || can(n.permission)).map((n) => (
              <Link key={n.href} href={n.href} className="text-slate-700"><n.icon className="h-5 w-5" aria-label={n.label} /></Link>
            ))}
            <button onClick={logout} type="button" aria-label="Se déconnecter"><LogOut className="h-5 w-5" /></button>
          </nav>
        </header>
        <main className="flex-1 p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
