import { createCipheriv, createECDH, createHmac, createPrivateKey, randomBytes, sign } from 'node:crypto';

/**
 * Web Push sans dépendance : chiffrement du message (RFC 8291, « aes128gcm ») et authentification
 * du serveur d'application par VAPID (RFC 8292, JWT ES256). Fonctions pures, testées.
 */

export const b64url = {
  encode: (b: Buffer) => b.toString('base64url'),
  decode: (s: string) => Buffer.from(s, 'base64url'),
};

const hmac = (key: Buffer, data: Buffer) => createHmac('sha256', key).update(data).digest();
/** HKDF-Expand pour une sortie d'au plus 32 octets (un seul bloc). */
const expand = (prk: Buffer, info: Buffer, length: number) => hmac(prk, Buffer.concat([info, Buffer.from([1])])).subarray(0, length);

export interface PushTarget {
  endpoint: string;
  /** Clé publique ECDH P-256 du navigateur (65 octets, base64url). */
  p256dh: string;
  /** Secret d'authentification du navigateur (16 octets, base64url). */
  auth: string;
}

/** Chiffre la charge utile pour un abonnement (en-tête de contenu aes128gcm inclus). */
export function encryptPayload(payload: Buffer, target: Pick<PushTarget, 'p256dh' | 'auth'>, opts: { salt?: Buffer; serverKeys?: { privateKey: Buffer } } = {}): Buffer {
  const uaPublic = b64url.decode(target.p256dh);
  const authSecret = b64url.decode(target.auth);
  if (uaPublic.length !== 65 || authSecret.length !== 16) throw new Error('Abonnement push invalide');
  const ecdh = createECDH('prime256v1');
  if (opts.serverKeys) ecdh.setPrivateKey(opts.serverKeys.privateKey);
  else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);
  const salt = opts.salt ?? randomBytes(16);

  const prkKey = hmac(authSecret, shared);
  const ikm = expand(prkKey, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]), 32);
  const prk = hmac(salt, ikm);
  const cek = expand(prk, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = expand(prk, Buffer.from('Content-Encoding: nonce\0'), 12);

  // Un seul enregistrement : données + délimiteur 0x02 (dernier enregistrement), sans remplissage.
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([payload, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, body]);
}

export interface VapidKeys {
  /** Clé publique P-256 non compressée (65 octets, base64url) — transmise aux navigateurs. */
  publicKey: string;
  /** Clé privée (32 octets, base64url). */
  privateKey: string;
  /** Contact de l'exploitant (mailto: ou https:). */
  subject: string;
}

export function generateVapidKeys(): { publicKey: string; privateKey: string } {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return { publicKey: b64url.encode(ecdh.getPublicKey()), privateKey: b64url.encode(ecdh.getPrivateKey()) };
}

/** En-tête Authorization VAPID pour l'origine du service push de l'abonnement. */
export function vapidAuthorization(endpoint: string, keys: VapidKeys, now = Date.now()): string {
  const pub = b64url.decode(keys.publicKey);
  const key = createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d: keys.privateKey, x: b64url.encode(pub.subarray(1, 33)), y: b64url.encode(pub.subarray(33, 65)) }, format: 'jwk' });
  const header = b64url.encode(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64url.encode(Buffer.from(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: keys.subject })));
  const signature = sign('sha256', Buffer.from(`${header}.${claims}`), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${header}.${claims}.${b64url.encode(signature)}, k=${keys.publicKey}`;
}

export interface PushResult {
  ok: boolean;
  status: number;
  /** Abonnement expiré ou supprimé côté navigateur : à révoquer. */
  gone: boolean;
  error?: string;
}

/** Envoie une notification chiffrée ; `fetchImpl` injectable pour les tests. */
export async function sendPush(target: PushTarget, payload: object, keys: VapidKeys, opts: { ttlSeconds?: number; urgency?: 'normal' | 'high'; fetchImpl?: typeof fetch } = {}): Promise<PushResult> {
  const body = encryptPayload(Buffer.from(JSON.stringify(payload)), target);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await (opts.fetchImpl ?? fetch)(target.endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: vapidAuthorization(target.endpoint, keys),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(opts.ttlSeconds ?? 86_400),
        Urgency: opts.urgency ?? 'normal',
      },
      body: new Uint8Array(body),
    });
    return { ok: res.status >= 200 && res.status < 300, status: res.status, gone: res.status === 404 || res.status === 410, error: res.ok ? undefined : (await res.text().catch(() => '')).slice(0, 300) };
  } catch (err) {
    return { ok: false, status: 0, gone: false, error: (err as Error).message };
  } finally {
    clearTimeout(timer);
  }
}
