import { createDecipheriv, createECDH, createHmac, createPublicKey, randomBytes, verify } from 'node:crypto';
import { b64url, encryptPayload, generateVapidKeys, sendPush, vapidAuthorization } from './web-push';

/** Déchiffrement tel que le fait le navigateur (RFC 8291), pour vérifier l'aller-retour. */
function decrypt(body: Buffer, uaPrivate: Buffer, uaPublic: Buffer, authSecret: Buffer): string {
  const hmac = (k: Buffer, d: Buffer) => createHmac('sha256', k).update(d).digest();
  const expand = (prk: Buffer, info: Buffer, n: number) => hmac(prk, Buffer.concat([info, Buffer.from([1])])).subarray(0, n);
  const salt = body.subarray(0, 16);
  const idlen = body.readUInt8(20);
  const asPublic = body.subarray(21, 21 + idlen);
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(uaPrivate);
  const shared = ecdh.computeSecret(asPublic);
  const ikm = expand(hmac(authSecret, shared), Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]), 32);
  const prk = hmac(salt, ikm);
  const cek = expand(prk, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = expand(prk, Buffer.from('Content-Encoding: nonce\0'), 12);
  const data = body.subarray(21 + idlen);
  const decipher = createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(data.subarray(data.length - 16));
  const plain = Buffer.concat([decipher.update(data.subarray(0, data.length - 16)), decipher.final()]);
  expect(plain[plain.length - 1]).toBe(2);
  return plain.subarray(0, plain.length - 1).toString('utf8');
}

describe('Web Push (RFC 8291 / RFC 8292)', () => {
  const ua = createECDH('prime256v1');
  ua.generateKeys();
  const authSecret = randomBytes(16);
  const target = { endpoint: 'https://push.example.net/send/abc', p256dh: b64url.encode(ua.getPublicKey()), auth: b64url.encode(authSecret) };

  it('chiffre une charge que seul le navigateur abonné peut lire', () => {
    const body = encryptPayload(Buffer.from('{"title":"Affectation reçue"}'), target);
    expect(body.readUInt32BE(16)).toBe(4096);
    expect(decrypt(body, ua.getPrivateKey(), ua.getPublicKey(), authSecret)).toBe('{"title":"Affectation reçue"}');
    // Deux envois du même message sont chiffrés différemment (sel et clé éphémères).
    expect(encryptPayload(Buffer.from('x'), target).equals(encryptPayload(Buffer.from('x'), target))).toBe(false);
    expect(() => encryptPayload(Buffer.from('x'), { p256dh: 'AAAA', auth: target.auth })).toThrow('Abonnement push invalide');
  });

  it('signe un jeton VAPID ES256 vérifiable avec la clé publique', () => {
    const keys = { ...generateVapidKeys(), subject: 'mailto:exploitation@sigtaf.ci' };
    const header = vapidAuthorization(target.endpoint, keys, Date.UTC(2026, 8, 18));
    const [, jwt, k] = header.match(/^vapid t=([^,]+), k=(.+)$/)!;
    expect(k).toBe(keys.publicKey);
    const [h, c, sig] = jwt.split('.');
    expect(JSON.parse(b64url.decode(c).toString())).toEqual({ aud: 'https://push.example.net', exp: Date.UTC(2026, 8, 18) / 1000 + 43_200, sub: 'mailto:exploitation@sigtaf.ci' });
    const pub = b64url.decode(keys.publicKey);
    const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64url.encode(pub.subarray(1, 33)), y: b64url.encode(pub.subarray(33)) }, format: 'jwk' });
    expect(verify('sha256', Buffer.from(`${h}.${c}`), { key, dsaEncoding: 'ieee-p1363' }, b64url.decode(sig))).toBe(true);
  });

  it('signale les abonnements disparus (404/410) pour les révoquer', async () => {
    const keys = { ...generateVapidKeys(), subject: 'mailto:x@y.ci' };
    const fetchImpl = jest.fn().mockResolvedValue({ status: 410, ok: false, text: async () => 'gone' });
    const r = await sendPush(target, { title: 't' }, keys, { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(r).toMatchObject({ ok: false, gone: true, status: 410 });
    const init = fetchImpl.mock.calls[0][1];
    expect(init.headers['Content-Encoding']).toBe('aes128gcm');
    expect(init.headers.Authorization).toMatch(/^vapid t=/);
    const ok = await sendPush(target, { title: 't' }, keys, { fetchImpl: jest.fn().mockResolvedValue({ status: 201, ok: true, text: async () => '' }) as unknown as typeof fetch });
    expect(ok).toMatchObject({ ok: true, gone: false });
  });
});
