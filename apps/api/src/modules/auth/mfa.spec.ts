import { base32Decode, base32Encode, buildOtpAuthUri, generateRecoveryCodes, generateTotpSecret, hashRecoveryCode, parseRequiredMfaRoles, totpAt, verifyTotp } from './mfa';

describe('MFA TOTP (SEC-01)', () => {
  it('encode et décode Base32 sans perte', () => {
    const raw = Buffer.from('12345678901234567890', 'ascii');
    const b32 = base32Encode(raw);
    expect(b32).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(base32Decode(b32).equals(raw)).toBe(true);
  });

  it('respecte le vecteur de test RFC 6238 (SHA1)', () => {
    // RFC 6238 Appendix B : secret "12345678901234567890" à t = 59s → 287082 (6 derniers chiffres de 94287082)
    const secret = base32Encode(Buffer.from('12345678901234567890', 'ascii'));
    expect(totpAt(secret, 59_000)).toBe('287082');
    expect(verifyTotp(secret, '287082', 59_000, 0)).toBe(true);
    expect(verifyTotp(secret, '287082', 89_000, 1)).toBe(true); // fenêtre ±1 pas (30 s)
    expect(verifyTotp(secret, '287082', 150_000, 1)).toBe(false);
    expect(verifyTotp(secret, '000000', 59_000, 1)).toBe(false);
  });

  it('génère secret, URI otpauth et codes de secours', () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    const uri = buildOtpAuthUri(secret, 'expert@cabinet.ci');
    expect(uri).toContain(`otpauth://totp/ARCHIVA:expert%40cabinet.ci?secret=${secret}&issuer=ARCHIVA`);
    const codes = generateRecoveryCodes(8);
    expect(codes).toHaveLength(8);
    expect(codes[0]).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(hashRecoveryCode('u1', codes[0])).toBe(hashRecoveryCode('u1', codes[0].toLowerCase().replace('-', ' ')));
    expect(hashRecoveryCode('u1', codes[0])).not.toBe(hashRecoveryCode('u2', codes[0]));
  });

  it('analyse la liste des rôles tenus d’activer la MFA', () => {
    expect(parseRequiredMfaRoles('ADMIN; direction, GEOMETRE_EXPERT')).toEqual(['ADMIN', 'DIRECTION', 'GEOMETRE_EXPERT']);
    expect(parseRequiredMfaRoles('')).toEqual([]);
  });
});
