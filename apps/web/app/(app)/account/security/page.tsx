'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Copy, KeyRound, Printer, RefreshCw, ShieldAlert, ShieldCheck, ShieldOff } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { QrImage } from '@/components/qr-code';
import { useToast } from '@/components/toast';
import { Card, ErrorBox, Field, PageHeader, Skeleton } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtDateTime } from '@/lib/labels';

interface MfaStatus {
  enabled: boolean;
  enabledAt: string | null;
  recoveryRemaining: number;
  required: boolean;
}

interface MfaSetup {
  secret: string;
  otpauthUrl: string;
  setupToken: string;
}

/**
 * Page Mon compte › Sécurité (MFA) — Authentification forte TOTP + codes de secours (CDC ARCHIVA v2.2 SEC-01).
 */
export default function AccountSecurityPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const status = useQuery({ queryKey: ['me', 'mfa'], queryFn: () => api<MfaStatus>('/auth/mfa') });
  const [setup, setSetup] = useState<MfaSetup | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [mode, setMode] = useState<'none' | 'disable' | 'regen'>('none');

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['me', 'mfa'] });
    qc.invalidateQueries({ queryKey: ['me'] });
  };

  const startSetup = useMutation({
    mutationFn: () => api<MfaSetup>('/auth/mfa/setup', { method: 'POST' }),
    onSuccess: (data) => {
      setSetup(data);
      setCode('');
      setPassword('');
      setRecoveryCodes(null);
    },
    onError: (e) => toast.error(e),
  });

  const enable = useMutation({
    mutationFn: () => api<{ enabled: boolean; recoveryCodes: string[] }>('/auth/mfa/enable', { method: 'POST', json: { setupToken: setup!.setupToken, code: code.trim(), currentPassword: password } }),
    onSuccess: (res) => {
      setSetup(null);
      setCode('');
      setPassword('');
      setRecoveryCodes(res.recoveryCodes);
      refresh();
      toast.success('Double authentification activée');
    },
    onError: (e) => toast.error(e),
  });

  const disable = useMutation({
    mutationFn: () => api('/auth/mfa/disable', { method: 'POST', json: { currentPassword: password, code: code.trim() } }),
    onSuccess: () => {
      setMode('none');
      setCode('');
      setPassword('');
      setRecoveryCodes(null);
      refresh();
      toast.success('Double authentification désactivée');
    },
    onError: (e) => toast.error(e),
  });

  const regen = useMutation({
    mutationFn: () => api<{ recoveryCodes: string[] }>('/auth/mfa/recovery-codes', { method: 'POST', json: { currentPassword: password, code: code.trim() } }),
    onSuccess: (res) => {
      setMode('none');
      setCode('');
      setPassword('');
      setRecoveryCodes(res.recoveryCodes);
      refresh();
      toast.success('Nouveaux codes de secours générés');
    },
    onError: (e) => toast.error(e),
  });

  const copyCodes = async (codes: string[]) => {
    try {
      await navigator.clipboard.writeText(codes.join('\n'));
      toast.success('Codes copiés dans le presse-papiers');
    } catch {
      toast.error({ message: 'Copie impossible dans ce navigateur' });
    }
  };

  const printCodes = (codes: string[]) => {
    const w = window.open('', '_blank', 'width=560,height=640');
    if (!w) return;
    w.document.write(`<!doctype html><html lang="fr"><head><meta charset="utf-8"/><title>Codes de secours MFA — ARCHIVA</title><style>body{font-family:system-ui,sans-serif;padding:28px;color:#0f172a}ul{list-style:none;padding:0;display:grid;grid-template-columns:1fr 1fr;gap:10px}li{font-family:monospace;font-size:16px;border:1px solid #cbd5e1;border-radius:6px;padding:8px 12px;text-align:center}</style></head><body><h2>Codes de secours MFA — ARCHIVA</h2><p>Conservez cette liste en lieu sûr. Chaque code est utilisable une seule fois si vous perdez votre téléphone.</p><ul>${codes.map((c) => `<li>${c}</li>`).join('')}</ul><script>window.print()</script></body></html>`);
    w.document.close();
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        title="Double authentification (MFA)"
        subtitle="Sécurisez votre compte avec une application d’authentification TOTP (Google Authenticator, FreeOTP, Aegis, Microsoft Authenticator — SEC-01)."
      />

      {status.isLoading ? (
        <Card><Skeleton rows={4} /></Card>
      ) : status.error ? (
        <ErrorBox error={status.error} />
      ) : status.data ? (
        <Card
          title="État de la protection"
          actions={
            !status.data.enabled && !setup ? (
              <button type="button" className="btn-primary btn-sm" disabled={startSetup.isPending} onClick={() => startSetup.mutate()}>
                <ShieldCheck className="h-4 w-4" /> Activer la MFA
              </button>
            ) : status.data.enabled ? (
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn-secondary btn-sm" onClick={() => { setMode('regen'); setCode(''); setPassword(''); }}>
                  <RefreshCw className="h-3.5 w-3.5" /> Nouveaux codes de secours
                </button>
                {!status.data.required && (
                  <button type="button" className="btn-ghost btn-sm text-red-700" onClick={() => { setMode('disable'); setCode(''); setPassword(''); }}>
                    <ShieldOff className="h-3.5 w-3.5" /> Désactiver
                  </button>
                )}
              </div>
            ) : null
          }
        >
          <div className="flex flex-wrap items-center gap-3">
            {status.data.enabled ? (
              <span className="badge border-emerald-200 bg-emerald-50 text-emerald-800"><CheckCircle2 className="h-3.5 w-3.5" /> Active depuis le {fmtDateTime(status.data.enabledAt)}</span>
            ) : (
              <span className="badge border-amber-200 bg-amber-50 text-amber-800"><ShieldAlert className="h-3.5 w-3.5" /> Non activée</span>
            )}
            {status.data.enabled && (
              <span className="text-xs text-slate-600">{status.data.recoveryRemaining} code(s) de secours restant(s)</span>
            )}
            {status.data.required && (
              <span className="badge border-sky-200 bg-sky-50 text-sky-800">Obligatoire pour votre rôle</span>
            )}
          </div>
          {!status.data.enabled && !setup && (
            <p className="mt-3 text-sm text-slate-600">
              Lorsque la double authentification est active, un code temporaire à 6 chiffres généré sur votre téléphone est demandé à chaque connexion, en plus de votre mot de passe.
            </p>
          )}
        </Card>
      ) : null}

      {setup && (
        <Card title="Configurer votre application d’authentification" subtitle="1. Scannez ce QR code · 2. Saisissez le code à 6 chiffres affiché · 3. Confirmez votre mot de passe">
          <form
            className="grid gap-6 md:grid-cols-[200px_1fr]"
            onSubmit={(e: FormEvent) => { e.preventDefault(); enable.mutate(); }}
          >
            <div className="flex flex-col items-center gap-2 rounded-xl border border-slate-200 bg-white p-4">
              <QrImage value={setup.otpauthUrl} size={168} />
              <div className="text-center text-[11px] text-slate-500">Clé manuelle</div>
              <code className="break-all rounded bg-slate-100 px-2 py-1 text-center font-mono text-[11px] text-slate-800">{setup.secret}</code>
            </div>
            <div className="space-y-4">
              <Field label="Code à 6 chiffres généré par l’application" required>
                <input className="input font-mono text-lg tracking-[0.25em]" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value)} placeholder="000000" autoFocus />
              </Field>
              <Field label="Votre mot de passe actuel" required>
                <input className="input" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} />
              </Field>
              <div className="flex gap-2">
                <button type="submit" className="btn-primary" disabled={enable.isPending || code.trim().length < 6 || !password}>Activer la double authentification</button>
                <button type="button" className="btn-secondary" onClick={() => setSetup(null)}>Annuler</button>
              </div>
            </div>
          </form>
        </Card>
      )}

      {recoveryCodes && (
        <Card
          title="Codes de secours à usage unique"
          subtitle="Affichés une seule fois : conservez-les en lieu sûr (hors de votre téléphone)."
          actions={
            <div className="flex gap-1.5">
              <button type="button" className="btn-secondary btn-sm" onClick={() => copyCodes(recoveryCodes)}><Copy className="h-3.5 w-3.5" /> Copier</button>
              <button type="button" className="btn-secondary btn-sm" onClick={() => printCodes(recoveryCodes)}><Printer className="h-3.5 w-3.5" /> Imprimer</button>
            </div>
          }
        >
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {recoveryCodes.map((c) => (
              <div key={c} className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-center font-mono text-sm font-semibold text-amber-950">{c}</div>
            ))}
          </div>
        </Card>
      )}

      {mode !== 'none' && (
        <Card title={mode === 'disable' ? 'Désactiver la double authentification' : 'Régénérer les codes de secours'} subtitle={mode === 'regen' ? 'Les anciens codes de secours deviendront immédiatement inutilisables.' : 'Confirmez votre identité pour retirer la protection MFA.'}>
          <form
            className="max-w-md space-y-4"
            onSubmit={(e: FormEvent) => { e.preventDefault(); if (mode === 'disable') disable.mutate(); else regen.mutate(); }}
          >
            <Field label="Mot de passe actuel" required>
              <input className="input" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
            </Field>
            <Field label={mode === 'disable' ? 'Code TOTP ou code de secours' : 'Code TOTP actuel à 6 chiffres'} required>
              <input className="input font-mono tracking-[0.2em]" required value={code} onChange={(e) => setCode(e.target.value)} placeholder="000000" />
            </Field>
            <div className="flex gap-2">
              <button type="submit" className={mode === 'disable' ? 'btn-danger' : 'btn-primary'} disabled={disable.isPending || regen.isPending || !password || !code.trim()}>
                <KeyRound className="h-4 w-4" /> Confirmer
              </button>
              <button type="button" className="btn-secondary" onClick={() => setMode('none')}>Annuler</button>
            </div>
          </form>
        </Card>
      )}
    </div>
  );
}
