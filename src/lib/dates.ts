/** Действия с датами вида 2026-12-26 без часовых поясов. */
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
export const monday = (d: string) => addDays(d, -((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7));
export const dayIn = (tz: string, at: string | Date) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
export const todayIn = (tz: string) => dayIn(tz, new Date());
// В Chrome и Node часто нет казахских названий дней и месяцев, поэтому они записаны здесь.
const KK_DAYS = ["Жексенбі", "Дүйсенбі", "Сейсенбі", "Сәрсенбі", "Бейсенбі", "Жұма", "Сенбі"], KK_SHORT = ["Жс", "Дс", "Сс", "Ср", "Бс", "Жм", "Сб"];
const KK_MONTHS = ["қаңтар", "ақпан", "наурыз", "сәуір", "мамыр", "маусым", "шілде", "тамыз", "қыркүйек", "қазан", "қараша", "желтоқсан"], KK_MON = ["қаң", "ақп", "нау", "сәу", "мам", "мау", "шіл", "там", "қыр", "қаз", "қар", "жел"];
const label = (d: string, locale: "ru" | "kk", long: boolean) => {
  const at = new Date(`${d}T00:00:00Z`);
  if (locale === "kk") return `${(long ? KK_DAYS : KK_SHORT)[at.getUTCDay()]}, ${at.getUTCDate()} ${(long ? KK_MONTHS : KK_MON)[at.getUTCMonth()]}`;
  return new Intl.DateTimeFormat("ru-RU", { timeZone: "UTC", weekday: long ? "long" : "short", day: "numeric", month: long ? "long" : "short" }).format(at);
};
export const dayLabel = (d: string, locale: "ru" | "kk") => label(d, locale, false);
export const dayTitle = (d: string, locale: "ru" | "kk") => { const s = label(d, locale, true); return s[0]!.toUpperCase() + s.slice(1); };
