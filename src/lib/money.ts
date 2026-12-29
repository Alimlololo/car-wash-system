// Деньги: целое число тиынов. Округление до целого тенге (100 тиынов).
export const TENGE = 100;

/** Округление дроби num/den до целого тенге, половина вверх. Возвращает тиыны. */
export function roundToTenge(num: bigint, den: bigint): number {
  const d = den * 100n;
  return Number((2n * num + d) / (2n * d)) * TENGE;
}

/** Делит сумму по весам до целого тенге. Недостающие тенге получают первые в списке. */
export function allocate(amount: number, weights: number[]): number[] {
  const total = weights.reduce((a, b) => a + b, 0);
  if (total === 0) return weights.map(() => 0);
  const out = weights.map((w) => Number((BigInt(amount) * BigInt(w)) / (BigInt(total) * 100n)) * TENGE);
  let rest = amount - out.reduce((a, b) => a + b, 0);
  for (let i = 0; rest > 0; i = (i + 1) % out.length) {
    if (weights[i] === 0) continue;
    const step = Math.min(rest, TENGE);
    out[i]! += step;
    rest -= step;
  }
  return out;
}

export function formatMoney(tiyn: number): string {
  const sign = tiyn < 0 ? "−" : "";
  return `${sign}${Math.round(Math.abs(tiyn) / TENGE).toString().replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0")}\u00a0₸`;
}
