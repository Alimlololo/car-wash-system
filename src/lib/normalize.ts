// Кириллические буквы, похожие на латинские, приводятся к латинице: «А123ВС» и «A123BC» это один номер.
const LOOKALIKE: Record<string, string> = { А: "A", В: "B", Е: "E", К: "K", М: "M", Н: "H", О: "O", Р: "P", С: "C", Т: "T", У: "Y", Х: "X", І: "I" };

export const normalizePlate = (s: string) =>
  s.toUpperCase().replace(/[^\p{L}\p{N}]/gu, "").replace(/./gu, (c) => LOOKALIKE[c] ?? c);

/** 8 701 ..., +7701..., 701... приводятся к +7701... Возвращает null, если номер не похож на телефон. */
export function normalizePhone(s: string): string | null {
  const plus = s.trim().startsWith("+");
  let d = s.replace(/\D/g, "");
  if (!plus && d.length === 11 && d.startsWith("8")) d = "7" + d.slice(1);
  if (!plus && d.length === 10) d = "7" + d;
  return /^\d{10,15}$/.test(d) && (plus || (d.length === 11 && d.startsWith("7"))) ? "+" + d : null;
}
