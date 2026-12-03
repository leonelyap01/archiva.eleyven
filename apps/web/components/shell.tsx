'use client';

import clsx from 'clsx';
import { AlertTriangle, Archive, BarChart3, Bell, Building2, Mail, MapPinned, Sparkles, ChevronDown, Coins, FolderKanban, KeyRound, LayoutDashboard, LogOut, Map, Menu, Plus, Radar, Search, Settings, ShieldCheck, Users, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { useCan, useMe } from '@/lib/auth';
import { fullName } from '@/lib/labels';
import { clearOfflineData } from '@/lib/pwa';
import { NotificationBell } from './notification-bell';
import { Avatar } from './ui';
import { BrandLogo } from './brand-logo';

const NAV: { href: string; label: string; icon: typeof LayoutDashboard; permission?: string; module?: 'sig' | 'field' }[] = [
  { href: '/dashboard', label: 'Tableau de bord', icon: LayoutDashboard },
  { href: '/dossiers', label: 'Dossiers', icon: FolderKanban, permission: 'dossier.read' },
  { href: '/terrain', label: 'Terrain', icon: MapPinned, permission: 'workflow.execute', module: 'field' },
  { href: '/supervision', label: 'Control Tower', icon: Radar, permission: 'supervision.view' },
  { href: '/reporting', label: 'Reporting', icon: BarChart3, permission: 'reporting.view' },
  { href: '/assistant', label: 'Assistant IA', icon: Sparkles, permission: 'ai.use' },
  { href: '/carte', label: 'Carte', icon: Map, permission: 'sig.read', module: 'sig' },
  { href: '/parties', label: 'Parties', icon: Users, permission: 'party.read' },
  { href: '/courrier', label: 'Courrier', icon: Mail, permission: 'mail.read' },
  { href: '/originaux', label: 'Originaux', icon: Archive, permission: 'original.read' },
  { href: '/finance', label: 'Finances', icon: Coins, permission: 'finance.read' },
  { href: '/notifications', label: 'Notifications', icon: Bell },
  { href: '/audit', label: 'Audit', icon: ShieldCheck, permission: 'audit.read' },
  { href: '/admin', label: 'Administration', icon: Settings, permission: 'user.manage' },
];

export function Shell({ children }: { children: ReactNode }) {
  const { user, tenant } = useMe();
  const can = useCan();
  const pathname = usePathname();
  const router = useRouter();
  const [drawer, setDrawer] = useState(false);
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => setDrawer(false), [pathname]);
  useEffect(() => {
    if (!menu) return;
    const onClick = (e: MouseEvent) => { if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenu(false); };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [menu]);

  async function logout() {
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
    await clearOfflineData();
    router.replace('/login');
    router.refresh();
  }

  const items = NAV.filter((n) => (!n.permission || can(n.permission)) && (!n.module || tenant.modules?.[n.module] !== false));
  const isActive = (href: string) => (href === '/dashboard' ? pathname === '/dashboard' : pathname.startsWith(href));

  const sidebar = (
    <div className="flex h-full flex-col bg-ink-950 text-slate-200">
      <div className="flex h-16 items-center gap-3 px-5">
        <Link href="/dashboard" className="flex items-center gap-2">
          <BrandLogo variant="mark" theme="dark" className="h-8 w-auto max-w-[145px]" />
        </Link>
        <button type="button" className="ml-auto rounded-md p-1 text-slate-400 hover:text-white md:hidden" onClick={() => setDrawer(false)} aria-label="Fermer le menu"><X className="h-5 w-5" /></button>
      </div>
      <div className="mx-3 mb-1 rounded-lg border border-white/10 bg-white/5 px-3 py-2.5">
        <div className="flex items-center gap-2">
          <Building2 className="h-4 w-4 shrink-0 text-brand-300" aria-hidden />
          <span className="truncate text-sm font-medium text-white" title={tenant.name}>{tenant.name}</span>
        </div>
        <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-slate-400">
          <span className="truncate font-mono">{tenant.slug}</span>
          <span className="shrink-0 rounded-full bg-brand-500/20 px-1.5 py-0.5 font-medium text-brand-200">{tenant.planLabel}</span>
        </div>
      </div>
      <nav className="flex-1 space-y-0.5 px-3 py-2">
        <p className="px-3 pt-2 pb-1 text-[10px] font-semibold tracking-[0.14em] text-slate-500 uppercase">Navigation</p>
        {items.map((n) => (
          <Link key={n.href} href={n.href} className={clsx('nav-item', isActive(n.href) && 'nav-item-active')} aria-current={isActive(n.href) ? 'page' : undefined}>
            <n.icon className={clsx('h-4.5 w-4.5', isActive(n.href) ? 'text-brand-300' : 'text-slate-400')} aria-hidden />
            {n.label}
          </Link>
        ))}
      </nav>
      <div className="border-t border-white/10 p-3">
        <div className="flex items-center gap-3 rounded-lg px-2 py-1.5">
          <Avatar user={user} />
          <div className="min-w-0 leading-tight">
            <div className="truncate text-sm font-medium text-white">{fullName(user)}</div>
            <div className="truncate text-[11px] text-slate-400">{user.jobTitle ?? user.email}</div>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen">
      <aside className="hidden w-64 shrink-0 md:block"><div className="sticky top-0 h-screen">{sidebar}</div></aside>
      {drawer && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div className="absolute inset-0 bg-slate-900/60" onClick={() => setDrawer(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 shadow-pop">{sidebar}</aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-40 flex h-16 items-center gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur md:px-6">
          <button type="button" className="btn-ghost btn-icon md:hidden" onClick={() => setDrawer(true)} aria-label="Ouvrir le menu"><Menu className="h-5 w-5" /></button>
          <Link href="/dashboard" className="flex items-center md:hidden" aria-label="Tableau de bord ARCHIVA">
            <BrandLogo variant="mark" theme="light" className="h-7 w-auto max-w-[130px]" />
          </Link>
          <form className="relative hidden max-w-md flex-1 sm:block" onSubmit={(e) => { e.preventDefault(); const q = (e.currentTarget.elements.namedItem('q') as HTMLInputElement).value.trim(); router.push(q ? `/dossiers?q=${encodeURIComponent(q)}` : '/dossiers'); }}>
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
            <input name="q" className="input pl-9" placeholder="Rechercher un dossier, une référence, un client…" aria-label="Recherche" />
          </form>
          <div className="ml-auto flex items-center gap-1">
            {can('dossier.create') && (
              <Link href="/dossiers/new" className="btn-primary mr-2" aria-label="Nouveau dossier">
                <Plus className="h-4 w-4" />
                <span className="hidden sm:inline">Nouveau dossier</span>
              </Link>
            )}
            <NotificationBell />
            <div className="relative" ref={menuRef}>
              <button type="button" className="btn-ghost h-9 gap-2 px-2" onClick={() => setMenu((m) => !m)} aria-haspopup="menu" aria-expanded={menu}>
                <Avatar user={user} size="sm" />
                <span className="hidden text-sm font-medium sm:inline">{user.firstName}</span>
                <ChevronDown className="h-4 w-4 text-slate-400" />
              </button>
              {menu && (
                <div className="absolute right-0 z-50 mt-2 w-64 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-pop" role="menu">
                  <div className="border-b border-slate-100 px-4 py-3">
                    <div className="text-sm font-semibold">{fullName(user)}</div>
                    <div className="truncate text-xs text-slate-500">{user.email}</div>
                    <div className="mt-1 flex flex-wrap gap-1">{user.roles.map((r) => <span key={r} className="badge border-slate-200 bg-slate-50 text-slate-600">{r}</span>)}</div>
                  </div>
                  <div className="p-1.5 text-sm">
                    <Link href="/account/notifications" className="flex items-center gap-2 rounded-md px-3 py-2 hover:bg-slate-50" role="menuitem"><Bell className="h-4 w-4 text-slate-400" /> Préférences de notification</Link>
                    <Link href="/account/security" className="flex items-center gap-2 rounded-md px-3 py-2 hover:bg-slate-50" role="menuitem"><ShieldCheck className="h-4 w-4 text-slate-400" /> Double authentification (MFA)</Link>
                    <Link href="/account/password" className="flex items-center gap-2 rounded-md px-3 py-2 hover:bg-slate-50" role="menuitem"><KeyRound className="h-4 w-4 text-slate-400" /> Changer le mot de passe</Link>
                    <button type="button" onClick={logout} className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-red-700 hover:bg-red-50" role="menuitem"><LogOut className="h-4 w-4" /> Se déconnecter</button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>
        <SubscriptionBanner />
        <main className="mx-auto w-full max-w-[1400px] flex-1 p-4 md:p-6 lg:p-8">{children}</main>
      </div>
    </div>
  );
}

/** Essai bientôt terminé, abonnement à renouveler, ou espace en lecture seule. */
function SubscriptionBanner() {
  const { tenant } = useMe();
  const can = useCan();
  const readOnly = tenant.access === 'TRIAL_EXPIRED' || tenant.access === 'SUBSCRIPTION_EXPIRED';
  const trialSoon = tenant.plan === 'ESSAI' && tenant.trialDaysLeft !== null && tenant.trialDaysLeft <= 7;
  const renewSoon = tenant.plan !== 'ESSAI' && tenant.subscriptionDaysLeft !== null && tenant.subscriptionDaysLeft <= 15;
  if (!readOnly && !trialSoon && !renewSoon) return null;
  const message = readOnly
    ? tenant.access === 'TRIAL_EXPIRED'
      ? 'La période d’essai est terminée : l’espace est en consultation seule. Choisissez une formule pour reprendre la saisie.'
      : 'L’abonnement a expiré : l’espace est en consultation seule. Régularisez l’abonnement pour reprendre la saisie.'
    : trialSoon
      ? `Période d’essai : ${tenant.trialDaysLeft} jour(s) restant(s).`
      : `Abonnement à renouveler : échéance dans ${tenant.subscriptionDaysLeft} jour(s).`;
  return (
    <div className={clsx('flex items-center gap-2 border-b px-4 py-2 text-sm md:px-6', readOnly ? 'border-red-200 bg-red-50 text-red-800' : 'border-amber-200 bg-amber-50 text-amber-900')} role="status">
      <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">{message}</span>
      {can('setting.manage') && <Link href="/admin?tab=abonnement" className="shrink-0 font-medium underline">Voir l’abonnement</Link>}
    </div>
  );
}
