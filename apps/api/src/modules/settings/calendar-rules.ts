/**
 * Calendrier des jours fériés ivoiriens et calcul des jours ouvrés (CDC ARCHIVA v2.2 ADM-CB-06).
 * Fuseau de référence : Africa/Abidjan (UTC+0, sans changement d'heure).
 */

export interface HolidaySeed {
  date: string; // YYYY-MM-DD
  name: string;
  category: 'NATIONAL' | 'RELIGIEUX' | 'CABINET';
}

const pad2 = (n: number) => String(n).padStart(2, '0');
export const isoDay = (d: Date): string => `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;

/** Dimanche de Pâques (algorithme grégorien de Meeus / Butcher), date UTC à 00:00. */
export function easterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31); // 3=mars, 4=avril
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

function addCalendarDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * 86_400_000);
}

/**
 * Jours fériés légaux de Côte d'Ivoire (décret n° 96-205) dont la date est déterministe :
 * - 7 fêtes fixes nationales et chrétiennes ;
 * - 3 fêtes mobiles liées à Pâques (Lundi de Pâques, Ascension, Lundi de Pentecôte).
 * Les fêtes musulmanes mobiles (Lailatou Qadr, Aïd el-Fitr / Korité, Aïd el-Kébir / Tabaski, Maouloud)
 * sont publiées chaque année par décret et ajoutées/ajustées dans le calendrier du cabinet.
 */
export function ciDefaultHolidays(year: number): HolidaySeed[] {
  const easter = easterSunday(year);
  const items: HolidaySeed[] = [
    { date: `${year}-01-01`, name: 'Jour de l’An', category: 'NATIONAL' },
    { date: isoDay(addCalendarDays(easter, 1)), name: 'Lundi de Pâques', category: 'RELIGIEUX' },
    { date: `${year}-05-01`, name: 'Fête du Travail', category: 'NATIONAL' },
    { date: isoDay(addCalendarDays(easter, 39)), name: 'Jeudi de l’Ascension', category: 'RELIGIEUX' },
    { date: isoDay(addCalendarDays(easter, 50)), name: 'Lundi de Pentecôte', category: 'RELIGIEUX' },
    { date: `${year}-08-07`, name: 'Fête nationale de l’Indépendance', category: 'NATIONAL' },
    { date: `${year}-08-15`, name: 'Assomption', category: 'RELIGIEUX' },
    { date: `${year}-11-01`, name: 'Toussaint', category: 'RELIGIEUX' },
    { date: `${year}-11-15`, name: 'Journée nationale de la Paix', category: 'NATIONAL' },
    { date: `${year}-12-25`, name: 'Noël', category: 'RELIGIEUX' },
  ];
  return items.sort((a, b) => a.date.localeCompare(b.date));
}

/** Vrai si la date (UTC / Africa/Abidjan) n'est ni un week-end (samedi/dimanche) ni un jour férié. */
export function isWorkingDay(date: Date, holidayIsoSet: ReadonlySet<string>): boolean {
  const dow = date.getUTCDay();
  if (dow === 0 || dow === 6) return false;
  return !holidayIsoSet.has(isoDay(date));
}

/** Ajoute `days` jours ouvrés (en conservant l'heure du jour). Si days <= 0, retourne une copie de `start`. */
export function addWorkingDays(start: Date, days: number, holidayIsoSet: ReadonlySet<string>): Date {
  if (days <= 0) return new Date(start.getTime());
  let cursor = new Date(start.getTime());
  let remaining = Math.ceil(days);
  while (remaining > 0) {
    cursor = addCalendarDays(cursor, 1);
    if (isWorkingDay(cursor, holidayIsoSet)) remaining--;
  }
  return cursor;
}

/**
 * Ajoute `hours` heures en sautant les week-ends et jours fériés :
 * pour un SLA exprimé en heures (ex. 48 h = 2 jours ouvrés, 72 h = 3 jours ouvrés),
 * avance tranche par tranche en sautant les journées chômées.
 */
export function addWorkingHours(start: Date, hours: number, holidayIsoSet: ReadonlySet<string>): Date {
  if (hours <= 0) return new Date(start.getTime());
  const wholeDays = Math.floor(hours / 24);
  const remHours = hours - wholeDays * 24;
  let cursor = wholeDays > 0 ? addWorkingDays(start, wholeDays, holidayIsoSet) : new Date(start.getTime());
  if (remHours > 0) {
    cursor = new Date(cursor.getTime() + remHours * 3_600_000);
    while (!isWorkingDay(cursor, holidayIsoSet)) {
      cursor = addCalendarDays(cursor, 1);
    }
  }
  return cursor;
}

/** Compte le nombre de jours ouvrés strictement après `from` jusqu'à `to` inclus. */
export function workingDaysBetween(from: Date, to: Date, holidayIsoSet: ReadonlySet<string>): number {
  const start = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate());
  const end = Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate());
  if (end <= start) return 0;
  let count = 0;
  for (let t = start + 86_400_000; t <= end; t += 86_400_000) {
    if (isWorkingDay(new Date(t), holidayIsoSet)) count++;
  }
  return count;
}
