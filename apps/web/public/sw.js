/* ARCHIVA — service worker (L9) : application installable, consultation hors ligne, notifications push. */
// Changer la version purge l'ancien cache (ici : nouveau logo et icônes ARCHIVA).
const VERSION = 'archiva-v2';
const SHELL = [
  '/offline.html',
  '/icons/icon-192.png',
  '/icons/badge-72.png',
  '/manifest.webmanifest',
  '/brand/archiva-mark.png',
  '/brand/archiva-mark-dark.png',
  '/brand/archiva-icon.png',
];
// Données relues hors ligne par la page Terrain (dernière réponse reçue).
const OFFLINE_API = ['/api/me/field', '/api/auth/me', '/api/me/push'];
// Fichiers statiques versionnés de Next : mis en cache uniquement en production (URL fournie à l'enregistrement).
const CACHE_STATIC = new URL(self.location.href).searchParams.get('static') === '1';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function networkFirst(request, fallbackUrl) {
  const cache = await caches.open(VERSION);
  try {
    const response = await fetch(request);
    if (response.ok && response.type === 'basic') cache.put(request, response.clone());
    return response;
  } catch (err) {
    const cached = await cache.match(request, { ignoreSearch: request.mode === 'navigate' });
    if (cached) return cached;
    if (fallbackUrl) {
      const fallback = await cache.match(fallbackUrl);
      if (fallback) return fallback;
    }
    throw err;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(VERSION);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone());
  return response;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) {
    if (OFFLINE_API.some((p) => url.pathname === p)) event.respondWith(networkFirst(request));
    return;
  }
  if (url.pathname.startsWith('/_next/static/')) {
    if (CACHE_STATIC) event.respondWith(cacheFirst(request));
    return;
  }
  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request, '/offline.html'));
    return;
  }
  if (url.pathname.startsWith('/icons/')) event.respondWith(cacheFirst(request));
});

self.addEventListener('message', (event) => {
  // Déconnexion : les données en cache ne doivent pas rester lisibles par la personne suivante.
  if (event.data?.type === 'CLEAR_CACHE') event.waitUntil(caches.delete(VERSION).then(() => caches.open(VERSION)).then((c) => c.addAll(SHELL)));
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'ARCHIVA', body: event.data ? event.data.text() : '' };
  }
  const title = data.title || 'ARCHIVA';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || '',
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-72.png',
      tag: data.tag,
      lang: 'fr',
      data: { url: data.url || '/notifications' },
      requireInteraction: data.priority === 'CRITIQUE',
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/', self.location.origin);
  // Lien vers un autre sous-domaine de cabinet : on reste sur l'origine de l'application installée.
  const url = target.origin === self.location.origin ? target.href : new URL(target.pathname + target.search, self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      for (const w of wins) {
        if (new URL(w.url).origin === self.location.origin && 'focus' in w) {
          w.navigate(url);
          return w.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
