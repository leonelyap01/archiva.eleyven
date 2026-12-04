'use client';

import { ArrowRight, Mail, Menu, Phone, X } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { BrandLogo } from '@/components/brand-logo';

const NAV_LINKS = [
  { href: '#metiers', label: 'Métiers' },
  { href: '#fonctionnalites', label: 'Fonctionnalités' },
  { href: '#securite', label: 'Sécurité' },
  { href: '#formules', label: 'Formules' },
  { href: '#contact', label: 'Contact' },
];

export function LandingHeader({ signedIn }: { signedIn: boolean }) {
  const [open, setOpen] = useState(false);

  return (
    <header className="sticky top-0 z-50 border-b border-slate-200/80 bg-white/95 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
        <div className="flex min-w-0 items-center gap-3">
          <Link href="/" className="flex shrink-0 items-center" aria-label="ARCHIVA — Accueil">
            <BrandLogo variant="mark" theme="light" className="h-7 w-auto max-w-[135px] sm:h-8 sm:max-w-[160px]" />
          </Link>
          <span className="hidden items-center gap-1.5 border-l border-slate-200 pl-3 text-xs text-slate-500 xl:inline-flex">
            <span>un produit</span>
            <img src="/brand/eleyven-logo.png" alt="ELEYVEN" className="h-4 w-auto object-contain" />
          </span>
        </div>

        <nav className="hidden items-center gap-6 text-sm font-medium text-slate-600 lg:flex" aria-label="Navigation principale">
          {NAV_LINKS.map((l) => (
            <a key={l.href} href={l.href} className="transition hover:text-brand-700">
              {l.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          {signedIn ? (
            <Link href="/dashboard" className="btn-primary h-9 px-3 text-xs sm:h-10 sm:px-4 sm:text-sm">
              <span className="hidden sm:inline">Accéder à mon espace</span>
              <span className="sm:hidden">Mon espace</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
          ) : (
            <>
              <Link href="/login" className="btn-ghost hidden sm:inline-flex">
                Se connecter
              </Link>
              <Link href="/inscription" className="btn-primary h-9 px-3 text-xs sm:h-10 sm:px-4 sm:text-sm">
                <span className="hidden sm:inline">Essai gratuit 30 j</span>
                <span className="sm:hidden">Essai 30 j</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
            </>
          )}

          <button
            type="button"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-700 transition hover:bg-slate-100 lg:hidden"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-label={open ? 'Fermer le menu' : 'Ouvrir le menu'}
          >
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {open && (
        <div className="border-t border-slate-200 bg-white px-4 pt-3 pb-5 shadow-pop lg:hidden">
          <nav className="flex flex-col gap-1" aria-label="Navigation mobile">
            {NAV_LINKS.map((l) => (
              <a
                key={l.href}
                href={l.href}
                onClick={() => setOpen(false)}
                className="rounded-lg px-3 py-2.5 text-base font-medium text-slate-700 hover:bg-slate-50 hover:text-brand-700"
              >
                {l.label}
              </a>
            ))}
          </nav>

          <div className="mt-4 flex flex-col gap-2 border-t border-slate-100 pt-4 sm:flex-row">
            {signedIn ? (
              <Link href="/dashboard" onClick={() => setOpen(false)} className="btn-primary w-full justify-center">
                Accéder à mon espace <ArrowRight className="h-4 w-4" />
              </Link>
            ) : (
              <>
                <Link href="/login" onClick={() => setOpen(false)} className="btn-secondary w-full justify-center">
                  Se connecter
                </Link>
                <Link href="/inscription" onClick={() => setOpen(false)} className="btn-primary w-full justify-center">
                  Ouvrir mon espace (30 j) <ArrowRight className="h-4 w-4" />
                </Link>
              </>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
              <span>Un produit</span>
              <img src="/brand/eleyven-logo.png" alt="ELEYVEN" className="h-3.5 w-auto object-contain" />
            </span>
            <div className="flex flex-wrap items-center gap-3">
              <a href="tel:+2250101333393" className="inline-flex items-center gap-1 text-brand-700 hover:underline">
                <Phone className="h-3.5 w-3.5" aria-hidden /> +225 0101333393
              </a>
              <a href="mailto:support@eleyven.com" className="inline-flex items-center gap-1 text-brand-700 hover:underline">
                <Mail className="h-3.5 w-3.5" aria-hidden /> support@eleyven.com
              </a>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
