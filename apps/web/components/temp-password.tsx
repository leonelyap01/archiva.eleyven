'use client';

import { Check, Copy, KeyRound } from 'lucide-react';
import { useState } from 'react';

/** Mot de passe provisoire affiché une seule fois, avec copie en un clic. */
export function TempPassword({ value, forWho, onClose }: { value: string; forWho?: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  }
  return (
    <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-900" role="status">
      <div className="flex flex-wrap items-center gap-3">
        <KeyRound className="h-4 w-4 shrink-0" aria-hidden />
        <span>Mot de passe provisoire{forWho ? <> de <strong>{forWho}</strong></> : null} :</span>
        <code className="rounded bg-white px-2 py-0.5 font-mono text-base font-semibold select-all">{value}</code>
        <button type="button" className="btn-secondary btn-xs" onClick={copy}>
          {copied ? <><Check className="h-3.5 w-3.5" /> Copié</> : <><Copy className="h-3.5 w-3.5" /> Copier</>}
        </button>
        <button type="button" className="btn-ghost btn-xs ml-auto" onClick={onClose}>J’ai transmis le mot de passe</button>
      </div>
      <p className="mt-1.5 text-xs text-emerald-800">Il ne sera plus affiché après fermeture. La personne devra le changer à sa première connexion.</p>
    </div>
  );
}
