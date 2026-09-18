'use client';

import { api, ApiError } from './api';

/**
 * File d'actions hors ligne (application terrain) : chaque action est enregistrée dans IndexedDB
 * avec une clé d'idempotence, puis envoyée dès que le réseau le permet. L'API rejoue une action
 * déjà reçue sans la refaire : une coupure pendant l'envoi ne crée jamais de doublon.
 */

export interface QueuedAction {
  id: string;
  createdAt: string;
  label: string;
  method: 'POST' | 'PUT' | 'PATCH';
  path: string;
  json?: unknown;
  form?: { fields: Record<string, string>; file: Blob; fileName: string };
  status: 'PENDING' | 'FAILED';
  attempts: number;
  error?: string;
  /** Propriétaire : les actions ne sont rejouées qu'avec la session de la même personne. */
  userId: string;
}

const DB = 'sigtaf-offline';
const STORE = 'queue';
const EVENT = 'sigtaf-queue';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const r = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(r.result);
    t.onerror = () => reject(t.error);
  });
}

const notify = () => window.dispatchEvent(new Event(EVENT));

export async function listQueue(userId: string): Promise<QueuedAction[]> {
  const all = await tx<QueuedAction[]>('readonly', (s) => s.getAll() as IDBRequest<QueuedAction[]>);
  return all.filter((a) => a.userId === userId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function enqueue(action: Omit<QueuedAction, 'id' | 'createdAt' | 'status' | 'attempts'>): Promise<QueuedAction> {
  const item: QueuedAction = { ...action, id: crypto.randomUUID(), createdAt: new Date().toISOString(), status: 'PENDING', attempts: 0 };
  await tx('readwrite', (s) => s.put(item));
  notify();
  return item;
}

export async function discard(id: string): Promise<void> {
  await tx('readwrite', (s) => s.delete(id));
  notify();
}

export async function retry(id: string): Promise<void> {
  const item = await tx<QueuedAction | undefined>('readonly', (s) => s.get(id) as IDBRequest<QueuedAction | undefined>);
  if (!item) return;
  await tx('readwrite', (s) => s.put({ ...item, status: 'PENDING', error: undefined }));
  notify();
}

let flushing: Promise<{ sent: number; failed: number }> | null = null;

/** Envoie les actions en attente dans l'ordre ; s'arrête au premier problème de réseau ou de session. */
export function flushQueue(userId: string): Promise<{ sent: number; failed: number }> {
  if (flushing) return flushing;
  flushing = (async () => {
    let sent = 0;
    let failed = 0;
    for (const item of await listQueue(userId)) {
      if (item.status !== 'PENDING') continue;
      if (typeof navigator !== 'undefined' && !navigator.onLine) break;
      try {
        const headers = { 'Idempotency-Key': `off-${item.id}` };
        if (item.form) {
          const fd = new FormData();
          for (const [k, v] of Object.entries(item.form.fields)) fd.append(k, v);
          fd.append('file', item.form.file, item.form.fileName);
          await api(item.path, { method: item.method, body: fd, headers });
        } else {
          await api(item.path, { method: item.method, json: item.json ?? {}, headers });
        }
        await tx('readwrite', (s) => s.delete(item.id));
        sent++;
      } catch (err) {
        const status = err instanceof ApiError ? err.status : 0;
        // Réseau coupé, session à renouveler ou serveur indisponible : on réessaiera plus tard.
        if (status === 0 || status === 401 || status === 408 || status === 429 || status >= 500) break;
        // Refus métier (action devenue impossible, données invalides) : l'utilisateur décide.
        const message = err instanceof ApiError ? err.message : String(err);
        await tx('readwrite', (s) => s.put({ ...item, status: 'FAILED', attempts: item.attempts + 1, error: message }));
        failed++;
      }
    }
    notify();
    return { sent, failed };
  })().finally(() => {
    flushing = null;
  });
  return flushing;
}

export function onQueueChange(fn: () => void): () => void {
  window.addEventListener(EVENT, fn);
  return () => window.removeEventListener(EVENT, fn);
}

/** Réduit une photo (bord le plus long ≤ 2048 px, JPEG) pour économiser les données mobiles. */
export async function compressImage(file: File, maxSide = 2048, quality = 0.82): Promise<Blob> {
  if (!file.type.startsWith('image/') || typeof createImageBitmap === 'undefined') return file;
  try {
    const bitmap = await createImageBitmap(file);
    const ratio = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    if (ratio === 1 && file.size < 1_500_000) return file;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * ratio);
    canvas.height = Math.round(bitmap.height * ratio);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b ?? file), 'image/jpeg', quality));
  } catch {
    return file;
  }
}

/** Position GNSS du téléphone (haute précision), ou null si refusée / indisponible. */
export function currentPosition(timeoutMs = 15_000): Promise<GeolocationPosition | null> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) return Promise.resolve(null);
  return new Promise((resolve) => navigator.geolocation.getCurrentPosition(resolve, () => resolve(null), { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 60_000 }));
}
