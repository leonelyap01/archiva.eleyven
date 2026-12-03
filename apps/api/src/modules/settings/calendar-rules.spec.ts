import { addWorkingDays, addWorkingHours, ciDefaultHolidays, easterSunday, isoDay, isWorkingDay, workingDaysBetween } from './calendar-rules';

describe('calendrier des jours fériés ivoiriens (ADM-CB-06)', () => {
  it('calcule Pâques et génère les 10 jours fériés légaux CI', () => {
    expect(isoDay(easterSunday(2026))).toBe('2026-04-05');
    const list = ciDefaultHolidays(2026);
    expect(list).toHaveLength(10);
    expect(list.map((h) => h.date)).toEqual(
      expect.arrayContaining(['2026-01-01', '2026-04-06', '2026-05-01', '2026-05-14', '2026-05-25', '2026-08-07', '2026-08-15', '2026-11-01', '2026-11-15', '2026-12-25']),
    );
  });

  it('saute les week-ends et les jours fériés dans addWorkingDays', () => {
    // 2026-08-07 (Indépendance) est un vendredi → +1 jour ouvré depuis jeudi 6 août = lundi 10 août.
    const holidays = new Set(ciDefaultHolidays(2026).map((h) => h.date));
    expect(isWorkingDay(new Date('2026-08-07T09:00:00Z'), holidays)).toBe(false);
    const thu = new Date('2026-08-06T09:00:00Z');
    expect(isoDay(addWorkingDays(thu, 1, holidays))).toBe('2026-08-10');
    expect(isoDay(addWorkingHours(thu, 48, holidays))).toBe('2026-08-11');
  });

  it('compte les jours ouvrés entre deux dates', () => {
    const holidays = new Set(['2026-08-07']);
    // Jeu 6 août → Lun 10 août : ven 7 férié, sam 8, dim 9, lun 10 = 1 jour ouvré.
    expect(workingDaysBetween(new Date('2026-08-06T12:00:00Z'), new Date('2026-08-10T12:00:00Z'), holidays)).toBe(1);
  });
});
