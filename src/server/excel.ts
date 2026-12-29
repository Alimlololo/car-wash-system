import writeExcelFile from "write-excel-file/node";
import { dict, type Locale } from "../lib/i18n";
import { dayIn } from "../lib/dates";
import type { Report } from "./analytics";

type Cell = string | number | null | { money: number } | { day: string };
export const money = (v: number) => ({ money: v });
export const day = (v: string) => ({ day: v });
type Sheet = { name: string; head: string[]; rows: Cell[][] };

/** Деньги уходят числами в тенге, даты датами: в Excel по ним работают суммы и фильтры. Текст всегда остаётся текстом, а не формулой. */
export async function workbook(sheets: Sheet[], filename: string): Promise<Response> {
  const cell = (c: Cell) => c === null || c === "" ? null
    : typeof c === "string" ? { value: c, type: String } : typeof c === "number" ? { value: c, type: Number }
    : "money" in c ? { value: c.money / 100, type: Number, format: "#,##0" } : { value: new Date(`${c.day}T00:00:00Z`), type: Date, format: "dd.mm.yyyy" };
  const buf = await writeExcelFile(sheets.map((s) => ({
    sheet: s.name, stickyRowsCount: 1,
    columns: s.head.map((h, i) => ({ width: Math.min(50, Math.max(12, h.length + 2, ...s.rows.slice(0, 200).map((r) => (typeof r[i] === "string" ? (r[i] as string).length + 2 : 0)))) })),
    data: [s.head.map((value) => ({ value, type: String, fontWeight: "bold" as const })), ...s.rows.map((r) => r.map(cell))],
  })) as any).toBuffer();
  return new Response(new Uint8Array(buf), { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "no-store" } });
}

export function reportSheets(r: Report, orders: readonly any[], expenses: readonly any[], locale: Locale): Sheet[] {
  const t = dict[locale], nm = (x: any) => (locale === "kk" && x.name_kk) || x.name;
  const now = r.total, was = r.before;
  const line = (k: string, a: number, b: number) => [k, money(a), money(b), money(a - b)];
  const list = (name: string, rows: readonly any[]): Sheet => ({ name, head: [t.name, t.count, t.amount], rows: rows.map((x) => [nm(x), x.count, money(x.amount)]) });
  return [
    { name: t.xlTotals, head: ["", `${r.from} – ${r.to}`, `${r.previous.from} – ${r.previous.to}`, t.change], rows: [line(t.revenue, now.revenue, was.revenue), line(t.wages, now.wages, was.wages), line(t.expenses, now.expenses, was.expenses), line(t.profit, now.profit, was.profit), line(t.received, now.received, was.received), line(t.discounts, now.discounts, was.discounts), [t.cars, now.cars, was.cars, now.cars - was.cars], line(t.avg, now.average, was.average)] },
    { name: t.byDay, head: [t.date, t.cars, t.revenue, t.wages, t.expenses, t.profit], rows: r.days.map((d) => [day(d.date), d.cars, money(d.revenue), money(d.wages), money(d.expenses), money(d.revenue - d.wages - d.expenses)]) },
    { name: t.navOrders, head: ["№", t.date, t.branch, t.carType, t.plate, t.services, t.workers, t.price.replace(", ₸", ""), t.discount, t.total, t.paid, t.wages], rows: orders.map((o) => [o.no, day(o.business_date), o.branch, o.vehicle_type_name, o.plate, o.services, o.workers, money(o.subtotal), money(o.discount), money(o.total), money(o.paid), money(o.wages)]) },
    { name: t.expenses, head: [t.date, t.category, t.branch, t.amount, t.note, t.reason, t.employee], rows: expenses.map((e) => [day(e.date), e.category, e.branch, money(e.amount), e.note, e.reason, e.by]) },
    list(t.services, r.services), list(t.byType, r.types),
    { name: t.workers, head: [t.name, t.cars, t.share, t.earned], rows: r.workers.map((w) => [w.name, w.count, money(w.share), money(w.amount)]) },
    { name: t.byBranch, head: [t.name, t.cars, t.revenue, t.wages, t.expenses], rows: r.branches.map((b) => [b.name, b.count, money(b.amount), money(b.wages), money(b.expenses)]) },
    list(t.payment, r.methods),
  ];
}
export function clientSheet(rows: readonly any[], locale: Locale, tz: string): Sheet[] {
  const t = dict[locale];
  return [{ name: t.navClients, head: [t.clientName, t.phone, t.cars_, t.visits, t.spent, t.lastVisit, t.c_marketing], rows: rows.map((c) => [c.name, c.phone, c.plates.join(", "), c.visits, money(c.spent), c.last_visit ? day(dayIn(tz, c.last_visit)) : null, c.marketing ? t.yes : t.no]) }];
}
