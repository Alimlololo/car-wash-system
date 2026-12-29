export const VARS = ["имя", "номер", "автомойка", "время"] as const;
/** Подставляет значения. Пустое поле убирается вместе с запятой и пробелом перед ним. */
export function renderTemplate(body: string, v: Partial<Record<(typeof VARS)[number], string | null>>): string {
  return VARS.reduce((s, k) => (v[k] ? s.replaceAll(`{${k}}`, v[k]!) : s.replaceAll(new RegExp(`,?\\s*\\{${k}\\}`, "g"), "")), body).trim();
}
