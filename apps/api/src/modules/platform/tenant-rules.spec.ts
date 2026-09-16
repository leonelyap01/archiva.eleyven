import { accessState, daysLeft, dbNameFor, PLANS, slugError, suggestSlug } from './tenant-rules';

describe('règles SaaS multi-cabinets', () => {
  it('valide les codes cabinet', () => {
    expect(slugError('cabinet-kouassi')).toBeNull();
    expect(slugError('ge2')).not.toBeNull(); // trop court
    expect(slugError('2cabinet')).not.toBeNull(); // commence par un chiffre
    expect(slugError('cabinet-')).not.toBeNull(); // finit par un tiret
    expect(slugError('Cabinet')).not.toBeNull(); // majuscule
    expect(slugError('cab--x')).not.toBeNull();
    expect(slugError('admin')).toBe('Ce code est réservé');
    expect(slugError('plateforme')).toBe('Ce code est réservé');
  });

  it('propose un code à partir du nom', () => {
    expect(suggestSlug('Cabinet Kouassi & Associés')).toBe('kouassi-associes');
    expect(suggestSlug('GÉO-EXPERT Yamoussoukro')).toBe('geo-expert-yamoussoukro');
    expect(suggestSlug('Cabinet N’Guessan & Fils')).toBe('n-guessan-fils');
    expect(suggestSlug('2G Topo')).toBe('cabinet-2g-topo');
    expect(slugError(suggestSlug('Cabinet Koné'))).toBeNull();
  });

  it('dérive un nom de base sûr', () => {
    expect(dbNameFor('kouassi-associes')).toBe('sigtaf_t_kouassi_associes');
    expect(dbNameFor('a'.repeat(80)).length).toBe(63);
  });

  it('définit des formules cohérentes', () => {
    expect(PLANS.ESSAI.trialDays).toBe(30);
    expect(PLANS.ENTREPRISE.maxUsers).toBeNull();
    expect(PLANS.PROFESSIONNEL.maxUsers!).toBeGreaterThan(PLANS.ESSENTIEL.maxUsers!);
  });

  it('calcule l’état d’accès', () => {
    const now = new Date('2026-09-16T12:00:00Z');
    const base = { status: 'ACTIVE' as const, plan: 'PROFESSIONNEL' as const, dbName: 'sigtaf_t_x', provisionedAt: new Date('2026-01-01'), trialEndsAt: null, paidUntil: null };
    expect(accessState(base, now)).toBe('OK');
    expect(accessState({ ...base, status: 'PENDING' }, now)).toBe('PENDING');
    expect(accessState({ ...base, status: 'SUSPENDED' }, now)).toBe('SUSPENDED');
    expect(accessState({ ...base, provisionedAt: null }, now)).toBe('NOT_PROVISIONED');
    expect(accessState({ ...base, plan: 'ESSAI', trialEndsAt: new Date('2026-09-15') }, now)).toBe('TRIAL_EXPIRED');
    expect(accessState({ ...base, plan: 'ESSAI', trialEndsAt: new Date('2026-09-20') }, now)).toBe('OK');
    expect(accessState({ ...base, paidUntil: new Date('2026-09-12') }, now)).toBe('OK'); // délai de grâce
    expect(accessState({ ...base, paidUntil: new Date('2026-09-01') }, now)).toBe('SUBSCRIPTION_EXPIRED');
    expect(daysLeft(new Date('2026-09-20T00:00:00Z'), now)).toBe(4);
    expect(daysLeft(null, now)).toBeNull();
  });
});
