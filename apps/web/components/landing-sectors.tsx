'use client';

import clsx from 'clsx';
import { ArrowRight, Briefcase, CheckCircle2, Compass, HardHat, Scale } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import type { BusinessSector } from '@/lib/types';

interface SectorShowcase {
  code: BusinessSector;
  tabLabel: string;
  title: string;
  tagline: string;
  description: string;
  icon: typeof Compass;
  modules: string[];
  dossiers: string[];
  highlights: string[];
}

const SECTORS: SectorShowcase[] = [
  {
    code: 'FONCIER',
    tabLabel: 'Foncier & Géomètre',
    title: 'Foncier & Cabinets de Géomètres-Experts',
    tagline: 'Du levé terrain au bornage contradictoire et à l’archivage légal',
    description:
      'Conçu autour des réalités des cabinets fonciers : fiches parcelles permanentes, détection de doublons sur TF/ACD, séances de bornage, carte SIG PostGIS et suivi des démarches administratives.',
    icon: Compass,
    modules: ['Carte SIG & PostGIS', 'Bornage contradictoire', 'Mode Terrain mobile', 'GED & Archivage probant'],
    dossiers: ['Bornage contradictoire', 'Morcellement & lotissement', 'Immatriculation & TF / ACD', 'Extrait topographique & délimitation'],
    highlights: [
      'Fiche parcelle durable reliant tous les dossiers successifs d’un même terrain',
      'Convocations, présences, bornes posées, PV contradictoire, carence et gestion des oppositions',
      'Carte interactive (Plan, Satellite, Relief) dès la création du dossier',
    ],
  },
  {
    code: 'BTP_ARCHITECTURE',
    tabLabel: 'BTP & Architecture',
    title: 'Architecture, Urbanisme & Bureaux d’Études BTP',
    tagline: 'Maîtrisez vos études, permis de construire et chantiers de bout en bout',
    description:
      'Centralisez plans versionnés, pièces techniques, dossiers de permis de construire, bordereaux de transmission et visites de chantier dans un espace clair pour vos architectes et ingénieurs.',
    icon: HardHat,
    modules: ['Carte de site (Plan & Satellite)', 'Mode Terrain & visites', 'Plans versionnés SHA-256', 'Finances & marges'],
    dossiers: ['Permis de construire', 'Études techniques (APS / APD / EXE)', 'Suivi et contrôle de chantier', 'Réception de travaux'],
    highlights: [
      'Historique complet des indices et versions de plans avec empreinte d’intégrité',
      'Suivi des délais chez les administrations et concessionnaires séparé de vos délais internes',
      'Budget par projet, temps passé collaborateurs et facturation en FCFA',
    ],
  },
  {
    code: 'NOTARIAT_JURIDIQUE',
    tabLabel: 'Notariat & Juridique',
    title: 'Notariat, Cabinets d’Avocats & Conseil',
    tagline: 'Sécurité documentaire, confidentialité stricte et valeur probante',
    description:
      'Pilotez actes, mutations, successions et contentieux avec un cloisonnement strict, un registre d’originaux par QR code, des bordereaux de remise horodatés et une piste d’audit infalsifiable.',
    icon: Scale,
    modules: ['Archivage probant PDF/A', 'Originaux papier QR', 'Registre du courrier', 'Audit chaîné SHA-256'],
    dossiers: ['Actes immobiliers & mutations', 'Successions & partages', 'Constitution & vie des sociétés', 'Suivi contentieux & conseil'],
    highlights: [
      'Référentiel structuré des parties prenantes, mandataires et pièces justificatives',
      'Suivi précis des chemises originales : emplacement, registre de prêt et relances automatiques',
      'Base PostgreSQL dédiée et authentification forte (MFA) pour protéger le secret professionnel',
    ],
  },
  {
    code: 'GENERIQUE',
    tabLabel: 'Entreprise & Admin.',
    title: 'Entreprises, Cabinets de Conseil & Administrations',
    tagline: 'Un socle structuré pour tout type de dossier exigeant',
    description:
      'Déployez rapidement une gouvernance rigoureuse pour vos directions juridiques, marchés, projets internes ou archives administratives, avec des catalogues entièrement paramétrables.',
    icon: Briefcase,
    modules: ['Workflows & SLA', 'Contrôle qualité', 'Control Tower multi-sites', 'Assistant IA intégré'],
    dossiers: ['Dossiers standards & projets', 'Marchés, appels d’offres & contrats', 'Dossiers de conformité & audit', 'Archivage direct & courrier'],
    highlights: [
      'Multi-agences et multi-services avec droits granulaires et délégations temporaires',
      'Alertes, escalades automatiques et calcul des échéances en jours ouvrés',
      'API publique sécurisée et webhooks pour l’intégration à votre système d’information',
    ],
  },
];

export function LandingSectors() {
  const [active, setActive] = useState<BusinessSector>('FONCIER');
  const current = SECTORS.find((s) => s.code === active) ?? SECTORS[0];
  const Icon = current.icon;

  return (
    <div>
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:justify-center" role="tablist" aria-label="Secteurs d’activité ARCHIVA">
        {SECTORS.map((s) => {
          const TabIcon = s.icon;
          const isSelected = s.code === active;
          return (
            <button
              key={s.code}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setActive(s.code)}
              className={clsx(
                'inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-medium transition sm:rounded-full sm:gap-2 sm:px-4 sm:text-sm',
                isSelected
                  ? 'border-brand-600 bg-brand-600 text-white shadow-sm'
                  : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50',
              )}
            >
              <TabIcon className={clsx('h-4 w-4 shrink-0', isSelected ? 'text-gold-400' : 'text-slate-400')} aria-hidden />
              <span className="truncate">{s.tabLabel}</span>
            </button>
          );
        })}
      </div>

      <div className="mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-card sm:mt-8">
        <div className="grid lg:grid-cols-[1.25fr_0.95fr]">
          <div className="p-5 sm:p-8 lg:p-10">
            <div className="inline-flex items-center gap-2 rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700">
              <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
              Profil préconfiguré à l’inscription
            </div>
            <h3 className="mt-4 text-xl font-semibold tracking-tight text-ink-950 sm:text-2xl">{current.title}</h3>
            <p className="mt-1 text-sm font-medium text-brand-700">{current.tagline}</p>
            <p className="mt-3 text-sm leading-relaxed text-slate-600 sm:mt-4 sm:text-base">{current.description}</p>

            <ul className="mt-5 space-y-2.5 sm:mt-6 sm:space-y-3">
              {current.highlights.map((h) => (
                <li key={h} className="flex items-start gap-2.5 text-sm text-slate-700">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" aria-hidden />
                  <span>{h}</span>
                </li>
              ))}
            </ul>

            <div className="mt-6 flex flex-col gap-3 sm:mt-8 sm:flex-row sm:flex-wrap sm:items-center">
              <Link href={`/inscription?secteur=${current.code}`} className="btn-primary h-11 w-full justify-center px-5 sm:w-auto">
                Démarrer pour ce secteur <ArrowRight className="h-4 w-4" />
              </Link>
              <span className="text-center text-xs text-slate-500 sm:text-left">Catalogue et modules activés automatiquement</span>
            </div>
          </div>

          <div className="flex flex-col justify-between border-t border-slate-100 bg-slate-50/90 p-5 sm:p-8 lg:border-t-0 lg:border-l">
            <div>
              <p className="text-xs font-semibold tracking-wider text-slate-500 uppercase">Modules activés par défaut</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {current.modules.map((m) => (
                  <span key={m} className="rounded-lg border border-brand-200/80 bg-white px-3 py-1.5 text-xs font-semibold text-ink-950 shadow-xs">
                    {m}
                  </span>
                ))}
              </div>

              <p className="mt-7 text-xs font-semibold tracking-wider text-slate-500 uppercase">Exemples de types de dossiers préchargés</p>
              <ul className="mt-3 space-y-2">
                {current.dossiers.map((d, idx) => (
                  <li key={d} className="flex items-center gap-3 rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-800">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-brand-50 font-mono text-xs font-semibold text-brand-700">
                      0{idx + 1}
                    </span>
                    {d}
                  </li>
                ))}
              </ul>
            </div>

            <p className="mt-6 text-xs text-slate-500">
              Tous les types de dossiers, checklists, grilles qualité et délais cibles restent librement personnalisables dans votre administration.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
