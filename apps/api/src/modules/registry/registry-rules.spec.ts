import { canMoveMail, DAY_MS, isMailOverdue, loanReminderAction, locationLabel, mailNumber, mailReminderAction, normalizePhysicalCode, physicalCode } from './registry-rules';

describe('registre des originaux et du courrier', () => {
  const now = new Date('2026-12-10T08:00:00Z');
  const daysAgo = (d: number) => new Date(now.getTime() - d * DAY_MS);

  it('codes des chemises', () => {
    expect(physicalCode(42)).toBe('OR-000042');
    expect(normalizePhysicalCode('https://x.ci/originaux/scan/OR-000042')).toBe('OR-000042');
    expect(normalizePhysicalCode(' or 42 ')).toBe('OR-000042');
    expect(normalizePhysicalCode('ARC-2026-1')).toBeNull();
  });

  it('libellé d’emplacement', () => {
    expect(locationLabel({ room: 'A', cabinet: '2', shelf: null, box: 'B7' })).toBe('Salle A, armoire 2, boîte B7');
    expect(locationLabel({})).toBe('Emplacement non renseigné');
  });

  it('relances de prêt', () => {
    const loan = { dueAt: daysAgo(1), returnedAt: null, reminderCount: 0, lastReminderAt: null, escalatedAt: null };
    expect(loanReminderAction({ ...loan, dueAt: new Date(now.getTime() + DAY_MS) }, now, 3, 2)).toBeNull();
    expect(loanReminderAction(loan, now, 3, 2)).toBe('REMIND');
    expect(loanReminderAction({ ...loan, returnedAt: now }, now, 3, 2)).toBeNull();
    expect(loanReminderAction({ ...loan, reminderCount: 1, lastReminderAt: daysAgo(1) }, now, 3, 2)).toBeNull();
    expect(loanReminderAction({ ...loan, reminderCount: 2, lastReminderAt: daysAgo(3) }, now, 3, 2)).toBe('ESCALATE');
    expect(loanReminderAction({ ...loan, reminderCount: 3, lastReminderAt: daysAgo(3), escalatedAt: daysAgo(6) }, now, 3, 2)).toBe('REMIND');
  });

  it('numérotation et transitions du courrier', () => {
    expect(mailNumber('ARRIVEE', 2026, 7)).toBe('CA-2026-00007');
    expect(mailNumber('DEPART', 2026, 12)).toBe('CD-2026-00012');
    expect(canMoveMail('ARRIVEE', 'A_TRAITER', 'REPONDU')).toBe(true);
    expect(canMoveMail('ARRIVEE', 'A_TRAITER', 'ENVOYE')).toBe(false);
    expect(canMoveMail('DEPART', 'A_TRAITER', 'ENVOYE')).toBe(true);
    expect(canMoveMail('DEPART', 'CLASSE', 'ENVOYE')).toBe(false);
  });

  it('rappels de réponse au courrier', () => {
    const m = { direction: 'ARRIVEE' as const, status: 'A_TRAITER' as const, responseRequired: true, responseDueAt: new Date(now.getTime() + 5 * DAY_MS), lastReminderAt: null };
    expect(mailReminderAction(m, now, 2, 3)).toBeNull();
    expect(mailReminderAction({ ...m, responseDueAt: new Date(now.getTime() + DAY_MS) }, now, 2, 3)).toBe('SOON');
    expect(mailReminderAction({ ...m, responseDueAt: new Date(now.getTime() + DAY_MS), lastReminderAt: daysAgo(0.5) }, now, 2, 3)).toBeNull();
    // Échéance dépassée : rappel même si un « bientôt dû » a déjà été envoyé avant l'échéance.
    expect(mailReminderAction({ ...m, responseDueAt: daysAgo(1), lastReminderAt: daysAgo(2) }, now, 2, 3)).toBe('OVERDUE');
    expect(mailReminderAction({ ...m, responseDueAt: daysAgo(4), lastReminderAt: daysAgo(1) }, now, 2, 3)).toBeNull();
    expect(mailReminderAction({ ...m, responseDueAt: daysAgo(4), lastReminderAt: daysAgo(3) }, now, 2, 3)).toBe('OVERDUE');
    expect(mailReminderAction({ ...m, status: 'REPONDU', responseDueAt: daysAgo(4) }, now, 2, 3)).toBeNull();
    expect(mailReminderAction({ ...m, responseRequired: false, responseDueAt: daysAgo(4) }, now, 2, 3)).toBeNull();
    expect(isMailOverdue({ ...m, responseDueAt: daysAgo(1) }, now)).toBe(true);
  });
});
