import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Authentification forte TOTP (RFC 6238 / RFC 4226) et codes de secours (CDC ARCHIVA v2.2 SEC-01).
 * Implémentation autonome sans dépendance externe, compatible Google Authenticator / FreeOTP / Aegis / Microsoft Authenticator.
 */

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sans O/0/I/1 ambigus

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(str: string): Buffer {
  const clean = str.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** Secret TOTP aléatoire de 160 bits encodé en Base32 (32 caractères). */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

/** URI standard otpauth:// à encoder dans le QR code d'enrôlement. */
export function buildOtpAuthUri(secret: string, accountEmail: string, issuer = 'ARCHIVA'): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(accountEmail)}`;
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

/** Calcule le code TOTP à 6 chiffres pour un pas de temps donné (période 30 s). */
export function totpAt(secret: string, timestampMs = Date.now(), stepSeconds = 30): string {
  const counter = Math.floor(timestampMs / 1000 / stepSeconds);
  const msg = Buffer.alloc(8);
  msg.writeUInt32BE(Math.floor(counter / 0x1_0000_0000), 0);
  msg.writeUInt32BE(counter >>> 0, 4);
  const digest = createHmac('sha1', base32Decode(secret)).update(msg).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const code =
    (((digest[offset] & 0x7f) << 24) |
      ((digest[offset + 1] & 0xff) << 16) |
      ((digest[offset + 2] & 0xff) << 8) |
      (digest[offset + 3] & 0xff)) %
    1_000_000;
  return String(code).padStart(6, '0');
}

/** Vérifie un code TOTP à 6 chiffres avec tolérance de ±window périodes (±30 s par défaut). */
export function verifyTotp(secret: string, code: string, timestampMs = Date.now(), window = 1): boolean {
  const clean = code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean)) return false;
  const got = Buffer.from(clean);
  for (let w = -window; w <= window; w++) {
    const expected = Buffer.from(totpAt(secret, timestampMs + w * 30_000));
    if (expected.length === got.length && timingSafeEqual(expected, got)) return true;
  }
  return false;
}

/** Génère N codes de secours à usage unique au format XXXX-XXXX. */
export function generateRecoveryCodes(count = 8): string[] {
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const bytes = randomBytes(8);
    let s = '';
    for (let j = 0; j < 8; j++) s += RECOVERY_ALPHABET[bytes[j] % RECOVERY_ALPHABET.length];
    out.push(`${s.slice(0, 4)}-${s.slice(4)}`);
  }
  return out;
}

export function hashRecoveryCode(userId: string, code: string): string {
  const normalized = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return createHash('sha256').update(`mfa-recovery:${userId}:${normalized}`).digest('hex');
}

export function parseRequiredMfaRoles(raw: unknown): string[] {
  return String(raw ?? '')
    .split(/[;,]/)
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
}
