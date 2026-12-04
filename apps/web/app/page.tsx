import {
  Archive,
  ArrowRight,
  BarChart3,
  Check,
  CheckCircle2,
  Coins,
  Database,
  FileCheck2,
  Headphones,
  KeyRound,
  Lock,
  Mail,
  MapPinned,
  PhoneCall,
  QrCode,
  Radar,
  ShieldCheck,
  Sparkles,
  Workflow,
} from 'lucide-react';
import { cookies } from 'next/headers';
import Link from 'next/link';
import { BrandLogo } from '@/components/brand-logo';
import { LandingHeader } from '@/components/landing-header';
import { LandingSectors } from '@/components/landing-sectors';

const FEATURES = [
  {
    icon: Workflow,
    tone: 'bg-brand-50 text-brand-700',
    title: 'Cycle de vie 360° & Control Tower',
    description:
      'Suivez chaque dossier à travers 25 états métier, circuits par étapes, délais en jours ouvrés, escalades multi-niveaux et décompte séparé des délais chez les tiers.',
  },
  {
    icon: FileCheck2,
    tone: 'bg-emerald-50 text-emerald-700',
    title: 'GED probante & Archivage légal',
    description:
      'Versionnage complet, empreintes SHA-256 à chaque dépôt, vérification PDF/A avant archivage et génération de bordereaux de versement scellés et vérifiables.',
  },
  {
    icon: QrCode,
    tone: 'bg-amber-50 text-amber-700',
    title: 'Originaux papier QR & Courrier',
    description:
      'Reliez le physique au numérique : étiquettes QR Code sur vos chemises et reçus de dépôt, emplacements d’armoire, registre de prêt avec relances et registre du courrier.',
  },
  {
    icon: MapPinned,
    tone: 'bg-sky-50 text-sky-700',
    title: 'Cartographie SIG, Foncier & Terrain',
    description:
      'Carte interactive (Plan, Satellite, Relief) dès la création du dossier, fiches parcelles PostGIS avec détection de doublons, bornage contradictoire et Mode Terrain mobile.',
  },
  {
    icon: Coins,
    tone: 'bg-violet-50 text-violet-700',
    title: 'Finances, Marges & Export SYSCOHADA',
    description:
      'Chaque dossier est un centre de coûts : devis, budget prévisionnel et réel, temps passé, facturation, encaissements en FCFA, rentabilité par origine et export comptable.',
  },
  {
    icon: Sparkles,
    tone: 'bg-indigo-50 text-indigo-700',
    title: 'Assistant IA métier sécurisé',
    description:
      'Synthèse instantanée d’un dossier complexe, aide à la rédaction de courriers ou observations qualité, dans le strict respect des habilitations de chaque collaborateur.',
  },
];

const SECURITY_PILLARS = [
  {
    icon: Database,
    title: 'Une base PostgreSQL dédiée par client',
    description: 'Aucune donnée partagée entre organisations. Votre cabinet ou entreprise dispose de sa propre base isolée et réversible.',
  },
  {
    icon: KeyRound,
    title: 'Authentification forte (MFA TOTP)',
    description: 'Protection par application d’authentification (Google, Microsoft, Aegis, FreeOTP), codes de secours et contrôle d’accès fin par rôle.',
  },
  {
    icon: ShieldCheck,
    title: 'Journal d’audit chaîné SHA-256',
    description: 'Chaque action critique est horodatée côté serveur en ajout seul et chaînée cryptographiquement pour garantir son intégrité.',
  },
  {
    icon: Lock,
    title: 'Sauvegardes hors site & API ouverte',
    description: 'Chiffrement HTTPS de bout en bout, sauvegardes automatisées hors serveur vérifiées, API publique sécurisée et webhooks.',
  },
];

const PLANS = [
  {
    name: 'Essai gratuit',
    badge: '30 jours',
    users: 'Jusqu’à 5 utilisateurs',
    storage: '2 Go de stockage GED',
    description: 'Explorez l’ensemble de la plateforme sur vos vrais dossiers, sans engagement.',
    featured: false,
    cta: 'Démarrer l’essai gratuit',
    points: ['Base dédiée immédiatement créée', 'Catalogue préconfiguré selon votre secteur', 'Tous les modules du socle inclus'],
  },
  {
    name: 'Essentiel',
    badge: 'Cabinet individuel',
    users: 'Jusqu’à 5 utilisateurs',
    storage: '10 Go de stockage GED',
    description: 'L’essentiel pour structurer la gestion documentaire, la qualité et les finances.',
    featured: false,
    cta: 'Choisir Essentiel',
    points: ['Dossiers 360°, GED SHA-256 & QR papier', 'Facturation FCFA & export SYSCOHADA', 'Authentification forte MFA & audit'],
  },
  {
    name: 'Professionnel',
    badge: 'Recommandé',
    users: 'Jusqu’à 25 utilisateurs',
    storage: '100 Go de stockage GED',
    description: 'Pour les cabinets et organisations avec équipes, services, succursales et supervision.',
    featured: true,
    cta: 'Choisir Professionnel',
    points: ['Multi-agences, services & délégations', 'Control Tower, SLA, escalades & IA', 'SIG, Mode Terrain & API / Webhooks'],
  },
  {
    name: 'Entreprise',
    badge: 'Sur mesure',
    users: 'Utilisateurs illimités',
    storage: 'Stockage dédié',
    description: 'Pour les grands cabinets, réseaux d’agences et administrations exigeantes.',
    featured: false,
    cta: 'Demander un espace',
    points: ['Quotas et hébergement personnalisés', 'Accompagnement déploiement & reprise', 'Support prioritaire et évolutions dédiées'],
  },
];

export default async function HomePage() {
  const store = await cookies();
  const signedIn = Boolean(store.get('sigtaf_at')?.value || store.get('sigtaf_rt')?.value);

  return (
    <div className="min-h-screen overflow-x-clip bg-white text-slate-900">
      <LandingHeader signedIn={signedIn} />

      <main>
        {/* Hero */}
        <section className="relative overflow-hidden bg-ink-950 text-white">
          <div
            className="pointer-events-none absolute -top-40 -right-32 h-[420px] w-[420px] rounded-full bg-brand-600/30 blur-3xl sm:h-[540px] sm:w-[540px]"
            aria-hidden
          />
          <div
            className="pointer-events-none absolute -bottom-44 -left-24 h-[360px] w-[360px] rounded-full bg-gold-500/15 blur-3xl sm:h-[460px] sm:w-[460px]"
            aria-hidden
          />
          <div
            className="pointer-events-none absolute inset-0 opacity-[0.06]"
            style={{
              backgroundImage: 'linear-gradient(to right, #ffffff 1px, transparent 1px), linear-gradient(to bottom, #ffffff 1px, transparent 1px)',
              backgroundSize: '48px 48px',
            }}
            aria-hidden
          />

          <div className="relative mx-auto grid max-w-7xl items-center gap-10 px-4 py-12 sm:px-6 sm:py-16 md:py-22 lg:grid-cols-[1.08fr_0.92fr] lg:gap-12 lg:px-8">
            <div className="min-w-0">
              <div className="inline-flex max-w-full flex-wrap items-center gap-2 rounded-full border border-brand-400/30 bg-brand-950/80 px-3.5 py-1.5 text-[11px] font-semibold tracking-wide text-gold-400 sm:text-xs">
                <span className="h-2 w-2 shrink-0 rounded-full bg-gold-400" aria-hidden />
                <span>ARCHIVA · UN PRODUIT</span>
                <img src="/brand/eleyven-logo.png" alt="ELEYVEN" className="h-3.5 w-auto object-contain sm:h-4" />
              </div>

              <h1 className="mt-5 text-3xl leading-[1.15] font-semibold tracking-tight text-white sm:mt-6 sm:text-4xl lg:text-5xl">
                Chaque dossier, chaque décision, chaque minute —{' '}
                <span className="text-gold-400">tracés.</span>
              </h1>

              <p className="mt-4 max-w-2xl text-base leading-relaxed text-slate-300 sm:mt-5 sm:text-lg">
                ARCHIVA réunit gestion de dossiers 360°, GED à valeur probante, cartographie SIG, contrôle qualité, finances SYSCOHADA et archivage légal dans un espace sécurisé dédié à votre organisation.
              </p>

              <div className="mt-7 flex flex-col gap-3 sm:mt-8 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3.5">
                <Link
                  href="/inscription"
                  className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-gold-500 px-6 text-base font-semibold text-ink-950 shadow-sm transition hover:bg-gold-400 sm:w-auto"
                >
                  Ouvrir mon espace — Essai 30 j
                  <ArrowRight className="h-4.5 w-4.5 shrink-0" />
                </Link>
                <Link
                  href={signedIn ? '/dashboard' : '/login'}
                  className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/5 px-6 text-base font-medium text-white backdrop-blur transition hover:bg-white/10 sm:w-auto"
                >
                  {signedIn ? 'Accéder à mon espace' : 'Connexion espace client'}
                </Link>
              </div>

              <div className="mt-7 grid grid-cols-1 gap-2.5 text-sm text-slate-300 sm:mt-8 sm:flex sm:flex-wrap sm:gap-x-6 sm:gap-y-2.5">
                {[
                  'Base PostgreSQL isolée',
                  '4 secteurs préconfigurés',
                  'MFA & audit SHA-256',
                  'Sans engagement',
                ].map((item) => (
                  <span key={item} className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-brand-400" aria-hidden />
                    {item}
                  </span>
                ))}
              </div>
            </div>

            {/* Executive Dossier 360° Preview Card */}
            <div className="relative min-w-0">
              <div className="rounded-2xl border border-white/15 bg-ink-900/90 p-4 shadow-pop backdrop-blur sm:p-6">
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-white/10 pb-4">
                  <div className="min-w-0">
                    <p className="truncate font-mono text-xs font-semibold text-brand-300">ARC-GEX01-BOR-2026-00125</p>
                    <p className="mt-0.5 text-sm font-semibold text-white sm:text-base">Bornage contradictoire — Cocody Angré</p>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-1 text-xs font-medium text-emerald-300">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    En cours
                  </span>
                </div>

                {/* Progress steps: 2x2 on mobile, 4-col on sm+ */}
                <div className="mt-4 grid grid-cols-2 gap-2 text-center text-xs sm:grid-cols-4">
                  {[
                    { label: 'Qualification', done: true },
                    { label: 'Terrain & SIG', done: true },
                    { label: 'Contrôle', active: true },
                    { label: 'Archivage', done: false },
                  ].map((st) => (
                    <div
                      key={st.label}
                      className={
                        st.done
                          ? 'rounded-lg border border-brand-400/30 bg-brand-600/25 px-2 py-2 font-medium text-brand-100'
                          : st.active
                            ? 'rounded-lg border border-gold-400/50 bg-gold-500/15 px-2 py-2 font-semibold text-gold-400'
                            : 'rounded-lg border border-white/10 bg-white/5 px-2 py-2 text-slate-400'
                      }
                    >
                      {st.label}
                    </div>
                  ))}
                </div>

                {/* Info rows */}
                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border border-white/10 bg-white/[0.04] p-3.5">
                    <div className="flex items-center gap-2 text-xs text-slate-400">
                      <MapPinned className="h-3.5 w-3.5 shrink-0 text-brand-300" aria-hidden />
                      Localisation & Parcelle
                    </div>
                    <p className="mt-1.5 font-mono text-sm font-semibold text-white">5.389412, -3.987124</p>
                    <p className="mt-0.5 text-xs text-slate-400">TF 14820/BV · 1 450 m² · PostGIS ✓</p>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-white/[0.04] p-3.5">
                    <div className="flex items-center gap-2 text-xs text-slate-400">
                      <Radar className="h-3.5 w-3.5 shrink-0 text-gold-400" aria-hidden />
                      Délai & SLA (jours ouvrés)
                    </div>
                    <p className="mt-1.5 text-sm font-semibold text-white">J-4 avant échéance</p>
                    <p className="mt-0.5 text-xs text-slate-400">Temps cabinet : 6 j · Tiers : 9 j</p>
                  </div>
                </div>

                {/* Document & Archive row */}
                <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.04] p-3.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="flex min-w-0 items-center gap-2 font-medium text-white">
                      <Archive className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden />
                      <span className="truncate">PV_Bornage_Contradictoire_v3.pdf</span>
                    </span>
                    <span className="shrink-0 rounded bg-emerald-500/20 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-300">
                      PDF/A ✓
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2 font-mono text-[11px] text-slate-400">
                    <span>SHA-256 : 9f8a4c…31b2</span>
                    <span className="text-brand-300">Chaîne d’audit intègre · 18 événements</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Key metrics bar */}
        <section className="border-b border-slate-200 bg-slate-50">
          <div className="mx-auto grid max-w-7xl grid-cols-2 gap-5 px-4 py-7 sm:gap-6 sm:px-6 sm:py-8 lg:grid-cols-4 lg:px-8">
            {[
              { value: '100 %', label: 'Base de données isolée par organisation' },
              { value: '4 métiers', label: 'Foncier, BTP, Juridique & Générique' },
              { value: '25 états', label: 'Cycle de vie tracé avec délais tiers séparés' },
              { value: '30 jours', label: 'Essai gratuit complet sans engagement' },
            ].map((m) => (
              <div key={m.label} className="text-center lg:text-left">
                <div className="text-xl font-bold tracking-tight text-brand-700 sm:text-3xl">{m.value}</div>
                <div className="mt-1 text-xs text-slate-600 sm:text-sm">{m.label}</div>
              </div>
            ))}
          </div>
        </section>

        {/* Multi-sector showcase */}
        <section id="metiers" className="scroll-mt-18 bg-white py-14 sm:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-3xl text-center">
              <p className="text-xs font-semibold tracking-widest text-brand-600 uppercase">Une plateforme, plusieurs métiers</p>
              <h2 className="mt-2 text-2xl font-semibold tracking-tight text-ink-950 sm:text-4xl">
                Configurée automatiquement pour votre secteur d’activité
              </h2>
              <p className="mt-3 text-sm text-slate-600 sm:text-base">
                Sélectionnez votre domaine à l’inscription : ARCHIVA précharge vos types de dossiers, vos rôles et active les modules adaptés à votre métier.
              </p>
            </div>
            <div className="mt-8 sm:mt-10">
              <LandingSectors />
            </div>
          </div>
        </section>

        {/* Features Bento Grid */}
        <section id="fonctionnalites" className="scroll-mt-18 border-y border-slate-200 bg-slate-50 py-14 sm:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-3xl text-center">
              <p className="text-xs font-semibold tracking-widest text-brand-600 uppercase">Tout-en-un</p>
              <h2 className="mt-2 text-2xl font-semibold tracking-tight text-ink-950 sm:text-4xl">
                Remplacez vos tableurs, dossiers partagés et classeurs isolés
              </h2>
              <p className="mt-3 text-sm text-slate-600 sm:text-base">
                Un seul espace pour coordonner vos équipes, prouver vos remises, suivre vos marges et archiver dans les règles de l’art.
              </p>
            </div>

            <div className="mt-10 grid grid-cols-1 gap-5 sm:mt-12 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3">
              {FEATURES.map((f) => (
                <article key={f.title} className="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-card transition hover:border-brand-200 sm:p-6">
                  <span className={`inline-flex h-11 w-11 items-center justify-center rounded-xl ${f.tone}`}>
                    <f.icon className="h-5 w-5" aria-hidden />
                  </span>
                  <h3 className="mt-4 text-lg font-semibold text-ink-950">{f.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">{f.description}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Security & Sovereignty */}
        <section id="securite" className="scroll-mt-18 bg-ink-950 py-14 text-white sm:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid items-start gap-10 lg:grid-cols-[0.95fr_1.05fr] lg:gap-12">
              <div>
                <p className="text-xs font-semibold tracking-widest text-gold-400 uppercase">Sécurité & Souveraineté</p>
                <h2 className="mt-2 text-2xl font-semibold tracking-tight text-white sm:text-4xl">
                  Conçue pour les dossiers confidentiels et les exigences d’audit
                </h2>
                <p className="mt-4 text-sm leading-relaxed text-slate-300 sm:text-base">
                  Vos actes, plans, pièces d’identité et données financières méritent un niveau d’isolation et de preuve irréprochable. ARCHIVA applique les meilleurs standards de cloisonnement et de traçabilité dès le premier jour.
                </p>
                <div className="mt-6 rounded-2xl border border-white/10 bg-white/5 p-5 sm:mt-8">
                  <div className="flex items-center gap-3">
                    <BarChart3 className="h-5 w-5 shrink-0 text-gold-400" aria-hidden />
                    <span className="font-semibold text-white">Prêt pour les audits & contrôles qualité</span>
                  </div>
                  <p className="mt-2 text-sm text-slate-300">
                    Vérification cryptographique de la chaîne d’audit, séparation exécutant / contrôleur / signataire habilité, et export complet de vos archives à tout moment.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {SECURITY_PILLARS.map((p) => (
                  <div key={p.title} className="rounded-2xl border border-white/10 bg-ink-900/90 p-5">
                    <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-brand-600/25 text-gold-400">
                      <p.icon className="h-5 w-5" aria-hidden />
                    </span>
                    <h3 className="mt-4 text-base font-semibold text-white">{p.title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-slate-300">{p.description}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Plans & Onboarding */}
        <section id="formules" className="scroll-mt-18 bg-white py-14 sm:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-3xl text-center">
              <p className="text-xs font-semibold tracking-widest text-brand-600 uppercase">Formules évolutives</p>
              <h2 className="mt-2 text-2xl font-semibold tracking-tight text-ink-950 sm:text-4xl">
                Démarrez gratuitement, évoluez au rythme de votre équipe
              </h2>
              <p className="mt-3 text-sm text-slate-600 sm:text-base">
                La formule définitive et les modalités de facturation sont confirmées avec notre équipe lors de l’activation de votre espace.
              </p>
            </div>

            <div className="mt-10 grid grid-cols-1 gap-5 sm:mt-12 sm:grid-cols-2 sm:gap-6 xl:grid-cols-4">
              {PLANS.map((p) => (
                <div
                  key={p.name}
                  className={
                    p.featured
                      ? 'flex flex-col rounded-2xl border-2 border-gold-500 bg-ink-950 p-5 text-white shadow-pop sm:p-6'
                      : 'flex flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-card sm:p-6'
                  }
                >
                  <span
                    className={
                      p.featured
                        ? 'inline-flex w-fit rounded-full bg-gold-500 px-3 py-0.5 text-xs font-semibold text-ink-950'
                        : 'inline-flex w-fit rounded-full bg-brand-50 px-3 py-0.5 text-xs font-semibold text-brand-700'
                    }
                  >
                    {p.badge}
                  </span>
                  <h3 className={`mt-4 text-xl font-semibold ${p.featured ? 'text-white' : 'text-ink-950'}`}>{p.name}</h3>
                  <p className={`mt-2 text-sm font-semibold ${p.featured ? 'text-gold-400' : 'text-brand-700'}`}>{p.users}</p>
                  <p className={`text-xs font-medium ${p.featured ? 'text-slate-300' : 'text-slate-500'}`}>{p.storage}</p>
                  <p className={`mt-4 text-sm leading-relaxed ${p.featured ? 'text-slate-300' : 'text-slate-600'}`}>{p.description}</p>

                  <ul className="mt-5 flex-1 space-y-2.5 border-t border-current/10 pt-5 text-sm">
                    {p.points.map((pt) => (
                      <li key={pt} className="flex items-start gap-2">
                        <Check className={`mt-0.5 h-4 w-4 shrink-0 ${p.featured ? 'text-gold-400' : 'text-brand-600'}`} aria-hidden />
                        <span className={p.featured ? 'text-slate-200' : 'text-slate-700'}>{pt}</span>
                      </li>
                    ))}
                  </ul>

                  <Link
                    href="/inscription"
                    className={
                      p.featured
                        ? 'mt-6 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gold-500 px-4 text-sm font-semibold text-ink-950 transition hover:bg-gold-400'
                        : 'btn-secondary mt-6 h-11 w-full justify-center'
                    }
                  >
                    {p.cta} <ArrowRight className="h-4 w-4" />
                  </Link>
                </div>
              ))}
            </div>

            {/* 3 steps onboarding */}
            <div className="mt-12 rounded-2xl border border-slate-200 bg-slate-50 p-5 sm:mt-16 sm:p-8">
              <p className="text-xs font-semibold tracking-widest text-brand-600 uppercase">Mise en route en 3 étapes</p>
              <div className="mt-5 grid grid-cols-1 gap-6 md:grid-cols-3">
                {[
                  {
                    n: '1',
                    title: 'Inscription en 3 minutes',
                    desc: 'Choisissez votre secteur d’activité, renseignez votre organisation et réservez votre code espace.',
                  },
                  {
                    n: '2',
                    title: 'Provisionnement isolé',
                    desc: 'Après validation, votre base PostgreSQL dédiée et votre catalogue métier sont initialisés automatiquement.',
                  },
                  {
                    n: '3',
                    title: 'Opérationnel dès le jour 1',
                    desc: 'Créez vos agences et comptes collaborateurs, puis ouvrez votre premier dossier tracé de bout en bout.',
                  },
                ].map((s) => (
                  <div key={s.n} className="flex items-start gap-4">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-600 text-sm font-bold text-white">
                      {s.n}
                    </span>
                    <div>
                      <h3 className="font-semibold text-ink-950">{s.title}</h3>
                      <p className="mt-1 text-sm text-slate-600">{s.desc}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Contact & ELEYVEN Brand Section */}
        <section id="contact" className="scroll-mt-18 border-t border-slate-200 bg-slate-50 py-14 sm:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col items-center text-center">
              <div className="inline-flex flex-wrap items-center justify-center gap-2.5 rounded-full border border-slate-200 bg-white px-4 py-2 shadow-xs">
                <span className="text-xs font-semibold tracking-wide text-slate-600 uppercase">Archiva, un produit</span>
                <img src="/brand/eleyven-logo.png" alt="Logo ELEYVEN" className="h-5 w-auto object-contain sm:h-6" />
              </div>
              <h2 className="mt-4 text-2xl font-semibold tracking-tight text-ink-950 sm:text-4xl">
                Contactez notre équipe commerciale & support
              </h2>
              <p className="mt-3 max-w-2xl text-sm text-slate-600 sm:text-base">
                Besoin d’une démonstration personnalisée, d’un devis ou d’un accompagnement technique ? L’équipe ELEYVEN est à votre écoute.
              </p>
            </div>

            <div className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-3 sm:gap-6">
              <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-card">
                <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-brand-50 text-brand-700">
                  <PhoneCall className="h-5 w-5" aria-hidden />
                </span>
                <h3 className="mt-4 text-lg font-semibold text-ink-950">Contact Commercial</h3>
                <p className="mt-1 text-sm text-slate-500">Démonstrations, abonnements et déploiement sur mesure</p>
                <div className="mt-4 space-y-2">
                  <a href="tel:+2250101333393" className="block font-mono text-base font-semibold text-brand-700 hover:underline">
                    +225 0101333393
                  </a>
                  <a href="tel:+2250710031348" className="block font-mono text-base font-semibold text-brand-700 hover:underline">
                    +225 0710031348
                  </a>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-card">
                <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                  <Headphones className="h-5 w-5" aria-hidden />
                </span>
                <h3 className="mt-4 text-lg font-semibold text-ink-950">Contact Support</h3>
                <p className="mt-1 text-sm text-slate-500">Assistance technique et accompagnement quotidien</p>
                <div className="mt-4">
                  <a href="tel:+2250768124234" className="block font-mono text-base font-semibold text-emerald-700 hover:underline">
                    +225 0768124234
                  </a>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-card">
                <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
                  <Mail className="h-5 w-5" aria-hidden />
                </span>
                <h3 className="mt-4 text-lg font-semibold text-ink-950">E-mail</h3>
                <p className="mt-1 text-sm text-slate-500">Pour toute demande commerciale ou technique</p>
                <div className="mt-4">
                  <a href="mailto:support@eleyven.com" className="block break-all text-base font-semibold text-brand-700 hover:underline">
                    support@eleyven.com
                  </a>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Final CTA */}
        <section className="bg-brand-950 py-14 text-white sm:py-16">
          <div className="mx-auto max-w-4xl px-4 text-center sm:px-6 lg:px-8">
            <h2 className="text-2xl font-semibold tracking-tight sm:text-4xl">
              Prêt à moderniser la gestion et l’archivage de vos dossiers ?
            </h2>
            <p className="mx-auto mt-3 max-w-2xl text-sm text-slate-300 sm:text-base">
              Ouvrez votre espace d’essai gratuit de 30 jours et découvrez comment ARCHIVA sécurise chaque étape de votre activité.
            </p>
            <div className="mt-7 flex flex-col items-center justify-center gap-3 sm:mt-8 sm:flex-row sm:flex-wrap sm:gap-3.5">
              <Link
                href="/inscription"
                className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-gold-500 px-7 text-base font-semibold text-ink-950 transition hover:bg-gold-400 sm:w-auto"
              >
                Créer mon espace gratuitement <ArrowRight className="h-4.5 w-4.5" />
              </Link>
              <Link
                href={signedIn ? '/dashboard' : '/login'}
                className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-white/25 bg-white/5 px-6 text-base font-medium text-white transition hover:bg-white/10 sm:w-auto"
              >
                {signedIn ? 'Ouvrir mon tableau de bord' : 'Se connecter'}
              </Link>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 gap-8 md:grid-cols-3">
            <div className="space-y-3">
              <BrandLogo variant="mark" theme="light" className="h-8 w-auto max-w-[150px]" />
              <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-700">
                <span>Archiva — un produit</span>
                <img src="/brand/eleyven-logo.png" alt="ELEYVEN" className="h-5 w-auto object-contain" />
              </div>
              <p className="text-xs leading-relaxed text-slate-500">
                Système de Gestion Intégré, de Traçabilité et d’Archivage probant pour cabinets, entreprises et administrations.
              </p>
            </div>

            <div className="space-y-2 text-sm text-slate-600">
              <p className="text-xs font-semibold tracking-wider text-slate-900 uppercase">Contacts ELEYVEN</p>
              <p>
                <span className="font-medium text-slate-800">Commercial :</span>{' '}
                <a href="tel:+2250101333393" className="font-mono hover:text-brand-700 hover:underline">+225 0101333393</a>
                {' · '}
                <a href="tel:+2250710031348" className="font-mono hover:text-brand-700 hover:underline">0710031348</a>
              </p>
              <p>
                <span className="font-medium text-slate-800">Support :</span>{' '}
                <a href="tel:+2250768124234" className="font-mono hover:text-brand-700 hover:underline">+225 0768124234</a>
              </p>
              <p>
                <span className="font-medium text-slate-800">E-mail :</span>{' '}
                <a href="mailto:support@eleyven.com" className="hover:text-brand-700 hover:underline">support@eleyven.com</a>
              </p>
            </div>

            <div className="space-y-2 text-sm text-slate-600">
              <p className="text-xs font-semibold tracking-wider text-slate-900 uppercase">Navigation</p>
              <div className="flex flex-wrap gap-x-5 gap-y-2 md:flex-col md:gap-y-1.5">
                <Link href="/inscription" className="hover:text-brand-700">Créer un espace (Essai 30 j)</Link>
                <Link href="/login" className="hover:text-brand-700">Connexion espace client</Link>
                <a href="#metiers" className="hover:text-brand-700">Secteurs métier</a>
                <a href="#formules" className="hover:text-brand-700">Formules</a>
                <Link href="/plateforme/login" className="text-slate-400 hover:text-slate-700">Console éditeur</Link>
              </div>
            </div>
          </div>

          <div className="mt-8 border-t border-slate-100 pt-6 text-center text-xs text-slate-500 sm:flex sm:items-center sm:justify-between sm:text-left">
            <span>© {new Date().getFullYear()} ELEYVEN · ARCHIVA — Tous droits réservés.</span>
            <span className="mt-1 block sm:mt-0">Hébergement isolé · Traçabilité SHA-256</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
