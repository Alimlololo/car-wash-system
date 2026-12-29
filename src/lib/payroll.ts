// Расчёт зарплаты по заказу. Чистая функция без обращения к базе.
import { allocate, roundToTenge } from "./money";

export type Scheme = { name: string; percentBp: number; rates: Record<string, number> };
export type PayInput = {
  items: { serviceId: string; price: number }[];
  discount: number;
  payBase: "before" | "after";
  split: "equal" | "manual";
  workers: { employeeId: string; shareBp: number | null; scheme: Scheme }[];
};
export type PayLine = { employeeId: string; share: number; pay: number };

/**
 * 1. Скидка распределяется по услугам пропорционально цене.
 * 2. База каждой услуги делится между мойщиками поровну или по заданным долям.
 * 3. К доле каждого применяется процент его схемы для этой услуги.
 */
export function calcOrderPay(o: PayInput): PayLine[] {
  if (o.workers.length === 0) return [];
  const cut = o.payBase === "after" ? allocate(o.discount, o.items.map((i) => i.price)) : o.items.map(() => 0);
  const weights = o.workers.map((w) => (o.split === "manual" ? (w.shareBp ?? 0) : 1));
  const shares = o.workers.map(() => 0);
  const pays = o.workers.map(() => 0n);
  o.items.forEach((item, i) => {
    allocate(item.price - cut[i]!, weights).forEach((part, w) => {
      const s = o.workers[w]!.scheme;
      shares[w]! += part;
      pays[w]! += BigInt(part) * BigInt(s.rates[item.serviceId] ?? s.percentBp);
    });
  });
  return o.workers.map((w, i) => ({ employeeId: w.employeeId, share: shares[i]!, pay: roundToTenge(pays[i]!, 10000n) }));
}
