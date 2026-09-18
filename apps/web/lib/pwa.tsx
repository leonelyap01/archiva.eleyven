'use client';

import { useEffect, useState } from 'react';
import { api } from './api';

/** Enregistre le service worker (cache des fichiers statiques seulement en production). */
export function registerServiceWorker(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  const url = `/sw.js?static=${process.env.NODE_ENV === 'production' ? 1 : 0}`;
  navigator.serviceWorker.register(url, { scope: '/' }).catch(() => undefined);
}

/** Efface les données mises en cache hors ligne (à la déconnexion). */
export async function clearOfflineData(): Promise<void> {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    reg?.active?.postMessage({ type: 'CLEAR_CACHE' });
    for (const k of Object.keys(localStorage)) if (k.startsWith('sigtaf-field')) localStorage.removeItem(k);
  } catch {
    /* navigateur sans service worker */
  }
}

export function useOnline(): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    setOnline(navigator.onLine);
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/** Proposition d'installation de l'application (Android / ordinateur ; sur iPhone : « Sur l'écran d'accueil »). */
export function useInstallPrompt(): { canInstall: boolean; install: () => Promise<void>; installed: boolean } {
  const [evt, setEvt] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  useEffect(() => {
    setInstalled(window.matchMedia('(display-mode: standalone)').matches);
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setEvt(e as InstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setEvt(null);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);
  return {
    canInstall: !!evt,
    installed,
    install: async () => {
      if (!evt) return;
      await evt.prompt();
      await evt.userChoice;
      setEvt(null);
    },
  };
}

export type PushState = 'unsupported' | 'unconfigured' | 'denied' | 'off' | 'on';

const toUint8 = (b64url: string) => {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64url.length % 4)) % 4);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
};

/** État et activation des notifications push sur cet appareil. */
export async function pushState(): Promise<PushState> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  const cfg = await api<{ configured: boolean }>('/me/push').catch(() => ({ configured: false }));
  if (!cfg.configured) return 'unconfigured';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  return sub ? 'on' : 'off';
}

export async function enablePush(): Promise<PushState> {
  const cfg = await api<{ configured: boolean; publicKey: string | null }>('/me/push');
  if (!cfg.configured || !cfg.publicKey) return 'unconfigured';
  if ((await Notification.requestPermission()) !== 'granted') return 'denied';
  const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register('/sw.js?static=0'));
  await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toUint8(cfg.publicKey) }));
  const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  await api('/me/push/subscriptions', { method: 'POST', json: { endpoint: json.endpoint, keys: json.keys, userAgent: navigator.userAgent.slice(0, 300) } });
  return 'on';
}

export async function disablePush(): Promise<PushState> {
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await api('/me/push/subscriptions/remove', { method: 'POST', json: { endpoint: sub.endpoint } }).catch(() => undefined);
    await sub.unsubscribe();
  }
  return 'off';
}
