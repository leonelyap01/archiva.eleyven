import { boundaryNumber, boundaryOutcome, DAY_MS, maskPhone, minutesHash, newOtp, noticeRespected, otpHash } from './boundary-rules';

describe('bornage contradictoire', () => {
  it('numérotation', () => {
    expect(boundaryNumber(2026, 3)).toBe('BN-2026-00003');
  });

  it('délai de prévenance', () => {
    const at = new Date('2026-12-20T09:00:00Z');
    expect(noticeRespected(new Date(at.getTime() - 8 * DAY_MS), at, 8)).toBe(true);
    expect(noticeRespected(new Date(at.getTime() - 7 * DAY_MS), at, 8)).toBe(false);
  });

  it('issue du PV', () => {
    const p = (name: string, attendance: 'PRESENT' | 'REPRESENTE' | 'ABSENT', signature: 'EN_ATTENTE' | 'SIGNE' | 'REFUS' | 'CONTESTE' = 'EN_ATTENTE') => ({ name, attendance, signature });
    expect(boundaryOutcome([p('A', 'PRESENT', 'SIGNE')], false)).toMatchObject({ ok: false, error: 'SURVEYOR_SIGNATURE_REQUIRED' });
    expect(boundaryOutcome([p('A', 'PRESENT', 'SIGNE'), p('B', 'REPRESENTE')], true)).toMatchObject({ ok: false, error: 'SIGNATURES_PENDING', pending: ['B'] });
    expect(boundaryOutcome([p('A', 'PRESENT', 'SIGNE'), p('B', 'REPRESENTE', 'REFUS')], true)).toMatchObject({ ok: true, status: 'PV_SIGNE', refused: ['B'], absent: [] });
    expect(boundaryOutcome([p('A', 'PRESENT', 'SIGNE'), p('C', 'ABSENT')], true)).toMatchObject({ ok: true, status: 'CARENCE', absent: ['C'] });
    // La contestation l'emporte, même sans signature du géomètre ni des autres parties.
    expect(boundaryOutcome([p('A', 'PRESENT'), p('B', 'PRESENT', 'CONTESTE'), p('C', 'ABSENT')], false)).toMatchObject({ ok: true, status: 'CONTESTE', contested: ['B'], absent: ['C'] });
    // Tous absents : PV de carence.
    expect(boundaryOutcome([p('A', 'ABSENT'), p('B', 'ABSENT')], true)).toMatchObject({ ok: true, status: 'CARENCE', absent: ['A', 'B'] });
  });

  it('codes de signature et empreintes', () => {
    const code = newOtp();
    expect(code).toMatch(/^\d{6}$/);
    expect(otpHash('i1', code)).toBe(otpHash('i1', ` ${code} `));
    expect(otpHash('i1', code)).not.toBe(otpHash('i2', code));
    expect(minutesHash('PV\r\nligne')).toBe(minutesHash('PV\nligne\n'));
    expect(maskPhone('+225 07 08 45 67 89')).toBe('••••6789');
  });
});
