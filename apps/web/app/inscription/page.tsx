'use client';

import clsx from 'clsx';
import { ArrowLeft, ArrowRight, Building2, Check, CheckCircle2, CircleAlert, Globe, Loader2, ShieldCheck, UserRound } from 'lucide-react';
import Link from 'next/link';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { CITIES, COUNTRY } from '@/lib/country';
import { ROOT_DOMAIN } from '@/lib/tenant';
import type { Plan } from '@/lib/types';

interface PlanDef { code: Plan; label: string; description: string; maxUsers: number | null; storageQuotaMb: number | null; trialDays?: number }
interface SlugCheck { slug: string; available: boolean; reason: string | null; suggestion: string | null }

const STEPS = [
  { key: 'cabinet', label: 'Cabinet', icon: Building2 },
  { key: 'espace', label: 'Espace & formule', icon: Globe },
  { key: 'gerant', label: 'Compte gérant', icon: UserRound },
  { key: 'confirmation', label: 'Confirmation', icon: ShieldCheck },
] as const;

function suggest(name: string): string {
  const base = name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/^cabinet-/, '').slice(0, 40).replace(/-+$/g, '');
  if (!base) return '';
  return /^[a-z]/.test(base) ? base : `cabinet-${base}`;
}

export default function SignupPage() {
  const [step, setStep] = useState(0);
  const [plans, setPlans] = useState<PlanDef[]>([]);
  const [cabinet, setCabinet] = useState({ name: '', legalName: '', orderNumber: '', taxNumber: '', tradeRegister: '', city: '', address: '', phone: '', email: '' });
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [check, setCheck] = useState<SlugCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [plan, setPlan] = useState<Plan>('ESSAI');
  const [admin, setAdmin] = useState({ firstName: '', lastName: '', email: '', phone: '', password: '', confirm: '' });
  const [accept, setAccept] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ slug: string } | null>(null);

  useEffect(() => {
    api<PlanDef[]>('/platform/plans').then(setPlans).catch(() => setPlans([]));
  }, []);

  useEffect(() => {
    if (!slugTouched) setSlug(suggest(cabinet.name));
  }, [cabinet.name, slugTouched]);

  useEffect(() => {
    if (slug.length < 4) {
      setCheck(null);
      return;
    }
    setChecking(true);
    const t = setTimeout(() => {
      api<SlugCheck>(`/platform/signup/check-slug?slug=${encodeURIComponent(slug)}&name=${encodeURIComponent(cabinet.name)}`)
        .then(setCheck)
        .catch(() => setCheck(null))
        .finally(() => setChecking(false));
    }, 350);
    return () => clearTimeout(t);
  }, [slug, cabinet.name]);

  const passwordIssue = useMemo(() => {
    const p = admin.password;
    if (!p) return null;
    if (p.length < 10 || !/[A-Za-z]/.test(p) || !/\d/.test(p)) return 'Au moins 10 caractères, avec des lettres et des chiffres';
    if (admin.confirm && p !== admin.confirm) return 'Les deux mots de passe diffèrent';
    return null;
  }, [admin.password, admin.confirm]);

  const selectedPlan = plans.find((p) => p.code === plan);

  function next(e: FormEvent) {
    e.preventDefault();
    if (step === 1 && !check?.available) return;
    if (step === 2 && (passwordIssue || admin.password !== admin.confirm)) return;
    setStep((s) => Math.min(s + 1, STEPS.length - 1));
    window.scrollTo({ top: 0 });
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ slug: string }>('/platform/signup', {
        method: 'POST',
        json: {
          slug,
          plan,
          cabinet: { ...cabinet, legalName: cabinet.legalName || null, taxNumber: cabinet.taxNumber || null, tradeRegister: cabinet.tradeRegister || null, address: cabinet.address || null },
          admin: { firstName: admin.firstName, lastName: admin.lastName, email: admin.email, phone: admin.phone || null, password: admin.password },
          acceptTerms: accept,
        },
      });
      setDone(res);
    } catch (err) {
      setError(err as ApiError);
    } finally {
      setBusy(false);
    }
  }

  const set = <T extends object>(setter: (fn: (v: T) => T) => void, key: keyof T) => (e: { target: { value: string } }) => setter((v) => ({ ...v, [key]: e.target.value }));

  return (
    <main className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-16 max-w-5xl items-center gap-3 px-4">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-600 text-base font-bold text-white">S</span>
          <div className="leading-tight">
            <div className="text-[15px] font-semibold tracking-tight">SIGTAF</div>
            <div className="text-[10px] font-medium tracking-[0.14em] text-slate-500 uppercase">Plateforme des Géomètres-Experts</div>
          </div>
          <Link href="/login" className="btn-ghost btn-sm ml-auto">Déjà inscrit ? Se connecter</Link>
        </div>
      </header>

      <div className="mx-auto max-w-5xl px-4 py-8 md:py-12">
        {done ? (
          <div className="card mx-auto max-w-xl p-8 text-center">
            <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-brand-50 text-brand-600"><CheckCircle2 className="h-8 w-8" /></span>
            <h1 className="mt-4 text-2xl font-semibold tracking-tight">Demande enregistrée</h1>
            <p className="mt-2 text-slate-600">Merci. Notre équipe vérifie l’inscription de votre cabinet au tableau de l’Ordre (n° {cabinet.orderNumber}).</p>
            <ol className="mx-auto mt-6 max-w-sm space-y-3 text-left text-sm text-slate-700">
              <li className="flex gap-3"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-600 text-xs font-semibold text-white">1</span><span>Vous recevez un e-mail de confirmation à {admin.email}.</span></li>
              <li className="flex gap-3"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-300 text-xs font-semibold text-white">2</span><span>Après validation, votre espace est créé avec sa propre base de données.</span></li>
              <li className="flex gap-3"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-300 text-xs font-semibold text-white">3</span><span>Vous vous connectez avec le code cabinet <strong className="font-mono">{done.slug}</strong> et créez les comptes de vos collaborateurs.</span></li>
            </ol>
            <Link href={`/login?cabinet=${done.slug}`} className="btn-primary mt-8">Aller à l’écran de connexion</Link>
          </div>
        ) : (
          <div className="grid gap-8 lg:grid-cols-[260px_1fr]">
            <aside>
              <h1 className="text-2xl font-semibold tracking-tight">Ouvrir l’espace de votre cabinet</h1>
              <p className="mt-2 text-sm text-slate-600">Essai gratuit de 30 jours. Vos données restent dans une base dédiée à votre cabinet.</p>
              <ol className="mt-6 space-y-1">
                {STEPS.map((s, i) => (
                  <li key={s.key} className={clsx('flex items-center gap-3 rounded-lg px-3 py-2 text-sm', i === step ? 'bg-white font-medium text-slate-900 shadow-card' : i < step ? 'text-brand-700' : 'text-slate-500')}>
                    <span className={clsx('flex h-7 w-7 items-center justify-center rounded-full border', i < step ? 'border-brand-600 bg-brand-600 text-white' : i === step ? 'border-brand-600 text-brand-700' : 'border-slate-300')}>
                      {i < step ? <Check className="h-4 w-4" /> : <s.icon className="h-3.5 w-3.5" />}
                    </span>
                    {s.label}
                  </li>
                ))}
              </ol>
            </aside>

            <form className="card p-6 md:p-8" onSubmit={step === STEPS.length - 1 ? submit : next}>
              {step === 0 && (
                <div className="space-y-5">
                  <div><h2 className="text-lg font-semibold">Votre cabinet</h2><p className="text-sm text-slate-500">Ces informations permettent de vérifier votre inscription à l’Ordre.</p></div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <L label="Nom du cabinet" required className="sm:col-span-2"><input className="input" required maxLength={200} value={cabinet.name} onChange={set(setCabinet, 'name')} placeholder="Cabinet Kouassi & Associés" autoFocus /></L>
                    <L label="Raison sociale"><input className="input" maxLength={200} value={cabinet.legalName} onChange={set(setCabinet, 'legalName')} placeholder="Kouassi Géomètres SARL" /></L>
                    <L label="N° d’inscription à l’Ordre" required hint={`Tableau de l’${COUNTRY.orderName}`}><input className="input" required maxLength={60} value={cabinet.orderNumber} onChange={set(setCabinet, 'orderNumber')} placeholder="N° au tableau de l’Ordre" /></L>
                    <L label={COUNTRY.taxIdLabel}><input className="input" maxLength={60} value={cabinet.taxNumber} onChange={set(setCabinet, 'taxNumber')} placeholder="1234567 A" /></L>
                    <L label={COUNTRY.tradeRegisterLabel}><input className="input" maxLength={60} value={cabinet.tradeRegister} onChange={set(setCabinet, 'tradeRegister')} placeholder="CI-ABJ-2026-B-12345" /></L>
                    <L label="Ville du siège" required>
                      <input className="input" required list="cities" maxLength={100} value={cabinet.city} onChange={set(setCabinet, 'city')} placeholder="Abidjan" />
                      <datalist id="cities">{CITIES.map((c) => <option key={c} value={c} />)}</datalist>
                    </L>
                    <L label="Adresse" className="sm:col-span-2"><input className="input" maxLength={300} value={cabinet.address} onChange={set(setCabinet, 'address')} placeholder="Commune, quartier, rue, BP" /></L>
                    <L label="Téléphone" required><input className="input" required type="tel" minLength={6} maxLength={30} value={cabinet.phone} onChange={set(setCabinet, 'phone')} placeholder={COUNTRY.phonePlaceholder} /></L>
                    <L label="E-mail du cabinet" required><input className="input" required type="email" value={cabinet.email} onChange={set(setCabinet, 'email')} placeholder={`contact@${COUNTRY.emailDomainExample}`} /></L>
                  </div>
                </div>
              )}

              {step === 1 && (
                <div className="space-y-6">
                  <div><h2 className="text-lg font-semibold">Adresse de votre espace</h2><p className="text-sm text-slate-500">Ce code sert à la connexion de vos collaborateurs et forme l’adresse de votre espace.</p></div>
                  <div>
                    <L label="Code cabinet" required>
                      <div className="flex items-stretch overflow-hidden rounded-lg border border-slate-300 focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-500/20">
                        <input className="min-w-0 flex-1 px-3 py-2 font-mono text-sm lowercase outline-none" required minLength={4} maxLength={40} value={slug} onChange={(e) => { setSlugTouched(true); setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '')); }} autoFocus spellCheck={false} />
                        <span className="flex items-center border-l border-slate-200 bg-slate-50 px-3 text-sm text-slate-500">.{ROOT_DOMAIN === 'localhost' ? COUNTRY.publicDomain : ROOT_DOMAIN}</span>
                      </div>
                    </L>
                    <div className="mt-2 min-h-5 text-sm" aria-live="polite">
                      {checking ? (
                        <span className="flex items-center gap-1.5 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Vérification…</span>
                      ) : check?.available ? (
                        <span className="flex items-center gap-1.5 text-brand-700"><CheckCircle2 className="h-4 w-4" /> Code disponible</span>
                      ) : check ? (
                        <span className="flex flex-wrap items-center gap-1.5 text-red-700">
                          <CircleAlert className="h-4 w-4" /> {check.reason}
                          {check.suggestion && <button type="button" className="link font-medium" onClick={() => { setSlugTouched(true); setSlug(check.suggestion!); }}>Utiliser « {check.suggestion} »</button>}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <div>
                    <span className="label">Formule</span>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {plans.map((p) => (
                        <button type="button" key={p.code} onClick={() => setPlan(p.code)} className={clsx('rounded-xl border p-4 text-left transition', plan === p.code ? 'border-brand-600 bg-brand-50/60 ring-2 ring-brand-600/20' : 'border-slate-200 hover:border-slate-300')} aria-pressed={plan === p.code}>
                          <div className="flex items-center justify-between">
                            <span className="font-semibold">{p.label}</span>
                            {plan === p.code && <CheckCircle2 className="h-5 w-5 text-brand-600" />}
                          </div>
                          <p className="mt-1 text-sm text-slate-600">{p.description}</p>
                        </button>
                      ))}
                    </div>
                    <p className="mt-2 text-xs text-slate-500">La formule définitive et la facturation sont confirmées par notre équipe lors de l’activation.</p>
                  </div>
                </div>
              )}

              {step === 2 && (
                <div className="space-y-5">
                  <div><h2 className="text-lg font-semibold">Compte du gérant</h2><p className="text-sm text-slate-500">Ce compte administre l’espace : collaborateurs, succursales, services et paramètres.</p></div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <L label="Prénom" required><input className="input" required maxLength={100} value={admin.firstName} onChange={set(setAdmin, 'firstName')} autoFocus autoComplete="given-name" /></L>
                    <L label="Nom" required><input className="input" required maxLength={100} value={admin.lastName} onChange={set(setAdmin, 'lastName')} autoComplete="family-name" /></L>
                    <L label="E-mail de connexion" required><input className="input" required type="email" value={admin.email} onChange={set(setAdmin, 'email')} autoComplete="email" /></L>
                    <L label="Téléphone"><input className="input" type="tel" maxLength={30} value={admin.phone} onChange={set(setAdmin, 'phone')} autoComplete="tel" /></L>
                    <L label="Mot de passe" required hint="10 caractères minimum, lettres et chiffres"><input className="input" required type="password" minLength={10} value={admin.password} onChange={set(setAdmin, 'password')} autoComplete="new-password" /></L>
                    <L label="Confirmation" required><input className="input" required type="password" value={admin.confirm} onChange={set(setAdmin, 'confirm')} autoComplete="new-password" /></L>
                  </div>
                  {passwordIssue && <p className="text-sm text-red-700" role="alert">{passwordIssue}</p>}
                </div>
              )}

              {step === 3 && (
                <div className="space-y-6">
                  <div><h2 className="text-lg font-semibold">Vérifiez votre demande</h2><p className="text-sm text-slate-500">L’espace sera ouvert après vérification de votre inscription à l’Ordre.</p></div>
                  <dl className="grid gap-x-6 gap-y-3 rounded-xl border border-slate-200 p-5 text-sm sm:grid-cols-2">
                    <Row k="Cabinet" v={cabinet.name} />
                    <Row k="N° Ordre" v={cabinet.orderNumber} />
                    <Row k="Ville" v={cabinet.city} />
                    <Row k="Contact" v={`${cabinet.phone} · ${cabinet.email}`} />
                    {(cabinet.taxNumber || cabinet.tradeRegister) && <Row k="NCC · RCCM" v={[cabinet.taxNumber, cabinet.tradeRegister].filter(Boolean).join(' · ')} />}
                    <Row k="Code cabinet" v={<span className="font-mono">{slug}</span>} />
                    <Row k="Formule souhaitée" v={selectedPlan?.label ?? plan} />
                    <Row k="Gérant" v={`${admin.firstName} ${admin.lastName}`} />
                    <Row k="Identifiant" v={admin.email} />
                  </dl>
                  <label className="flex items-start gap-3 text-sm text-slate-700">
                    <input type="checkbox" className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-brand-600" checked={accept} onChange={(e) => setAccept(e.target.checked)} required />
                    <span>J’accepte les conditions d’utilisation de SIGTAF et certifie l’exactitude des informations fournies. Les données de mon cabinet sont hébergées dans une base dédiée et ne sont accessibles qu’à ses collaborateurs habilités.</span>
                  </label>
                  {error && (
                    <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
                      <div className="font-medium">{error.message}</div>
                      {Array.isArray(error.body?.issues) && <ul className="mt-1 list-disc pl-5 text-xs">{(error.body.issues as { path: string; message: string }[]).map((i, k) => <li key={k}>{i.path} : {i.message}</li>)}</ul>}
                    </div>
                  )}
                </div>
              )}

              <div className="mt-8 flex items-center justify-between border-t border-slate-100 pt-5">
                {step > 0 ? <button type="button" className="btn-ghost" onClick={() => setStep((s) => s - 1)}><ArrowLeft className="h-4 w-4" /> Retour</button> : <span />}
                {step < STEPS.length - 1 ? (
                  <button className="btn-primary" disabled={(step === 1 && (!check?.available || checking)) || (step === 2 && (!!passwordIssue || admin.password !== admin.confirm))}>Continuer <ArrowRight className="h-4 w-4" /></button>
                ) : (
                  <button className="btn-primary" disabled={busy || !accept}>{busy ? 'Envoi…' : 'Envoyer ma demande'}</button>
                )}
              </div>
            </form>
          </div>
        )}
      </div>
    </main>
  );
}

function L({ label, children, hint, required, className }: { label: string; children: React.ReactNode; hint?: string; required?: boolean; className?: string }) {
  return (
    <label className={clsx('block', className)}>
      <span className="label">{label}{required && <span className="ml-0.5 text-red-600">*</span>}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-slate-400">{hint}</span>}
    </label>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{k}</dt>
      <dd className="font-medium text-slate-900">{v}</dd>
    </div>
  );
}
