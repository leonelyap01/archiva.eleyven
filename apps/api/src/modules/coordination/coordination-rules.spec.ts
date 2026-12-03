import { canMoveMilestone, canMoveTransmittal, catalogEntry, milestoneDueAt, parseResponseDays, reminderAction, transmittalNumber } from './coordination-rules';

describe('jalons externes (CDC v2.2 EF-SY-13 / 14)', () => {
  it('suit le cycle d’une démarche administrative', () => {
    expect(canMoveMilestone('A_DEPOSER', 'DEPOSE')).toBe(true);
    expect(canMoveMilestone('DEPOSE', 'COMPLEMENT_DEMANDE')).toBe(true);
    expect(canMoveMilestone('COMPLEMENT_DEMANDE', 'DEPOSE')).toBe(true);
    expect(canMoveMilestone('REJETE', 'EN_RECOURS')).toBe(true);
    expect(canMoveMilestone('A_DEPOSER', 'DELIVRE')).toBe(false);
    expect(canMoveMilestone('DELIVRE', 'EN_RECOURS')).toBe(false);
  });

  it('calcule l’échéance de réponse de l’organisme', () => {
    expect(milestoneDueAt(new Date('2026-12-01T00:00:00Z'), 30)?.toISOString()).toBe('2026-12-31T00:00:00.000Z');
    expect(milestoneDueAt(null, 30)).toBeNull();
    expect(milestoneDueAt(new Date(), null)).toBeNull();
  });

  it('expose un catalogue de jalons normalisés', () => {
    expect(catalogEntry('J-URB-05')).toMatchObject({ parcelField: 'titleNumber' });
    expect(catalogEntry('J-XXX')).toBeNull();
  });
});

describe('bordereaux de transmission (CDC v2.2 EF-SY-09 / 10)', () => {
  it('suit le cycle préparé → émis → reçu → accepté', () => {
    expect(canMoveTransmittal('PREPARE', 'EMIS')).toBe(true);
    expect(canMoveTransmittal('EMIS', 'RECU')).toBe(true);
    expect(canMoveTransmittal('EMIS', 'ACCEPTE')).toBe(false);
    expect(canMoveTransmittal('RECU', 'ACCEPTE_RESERVES')).toBe(true);
    expect(canMoveTransmittal('ACCEPTE', 'REFUSE')).toBe(false);
  });

  it('lit les délais de réponse par type', () => {
    expect(parseResponseDays('ADMINISTRATION=30; notaire = 15\nCLIENT=8;bad;X=')).toEqual({ ADMINISTRATION: 30, NOTAIRE: 15, CLIENT: 8 });
    expect(parseResponseDays(null)).toEqual({});
  });

  it('relance puis escalade un bordereau sans réponse', () => {
    const now = new Date('2026-12-10T08:00:00Z');
    const base = { status: 'EMIS' as const, dueAt: new Date('2026-12-05T00:00:00Z'), lastReminderAt: null, reminderCount: 0, escalatedAt: null };
    expect(reminderAction(base, now, 3, 2)).toBe('REMIND');
    expect(reminderAction({ ...base, dueAt: new Date('2026-12-11T00:00:00Z') }, now, 3, 2)).toBeNull();
    expect(reminderAction({ ...base, lastReminderAt: new Date('2026-12-09T00:00:00Z'), reminderCount: 1 }, now, 3, 2)).toBeNull();
    expect(reminderAction({ ...base, lastReminderAt: new Date('2026-12-06T00:00:00Z'), reminderCount: 2 }, now, 3, 2)).toBe('ESCALATE');
    expect(reminderAction({ ...base, lastReminderAt: new Date('2026-12-06T00:00:00Z'), reminderCount: 3, escalatedAt: new Date('2026-12-06T00:00:00Z') }, now, 3, 2)).toBe('REMIND');
    expect(reminderAction({ ...base, status: 'ACCEPTE' }, now, 3, 2)).toBeNull();
  });

  it('numérote les bordereaux', () => {
    expect(transmittalNumber(2026, 7)).toBe('BT-2026-00007');
  });
});
