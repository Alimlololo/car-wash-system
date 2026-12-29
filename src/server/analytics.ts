import type { Tx } from "./db";
import { fail } from "./errors";
import { allocate, roundToTenge } from "../lib/money";
import { addDays } from "../lib/dates";

const days = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 864e5 + 1;
/** Период для сравнения: тот же отрезок прошлого месяца или недели, иначе столько же дней подряд до начала. */
export function previous(from: string, to: string): { from: string; to: string } {
  const n = days(from, to);
  if (from.endsWith("-01") && from.slice(0, 7) === to.slice(0, 7) && n > 7) {
    const last = addDays(from, -1), start = `${last.slice(0, 7)}-01`, monthEnd = addDays(to, 1).endsWith("-01");
    const same = addDays(start, n - 1);
    return { from: start, to: monthEnd || same > last ? last : same };
  }
  const isMonday = new Date(`${from}T00:00:00Z`).getUTCDay() === 1;
  const shift = isMonday && n > 1 && n <= 7 ? 7 : n;
  return { from: addDays(from, -shift), to: addDays(to, -shift) };
}
type P = { from: string; to: string; branchId: string | null };
const done = (tx: Tx, p: P) => tx`o.status = 'ready' and o.business_date between ${p.from} and ${p.to} ${p.branchId ? tx`and o.branch_id = ${p.branchId}` : tx``}`;
// Авансы и выплаты лишь передают уже начисленное, поэтому в затраты не входят.
const EARNED = ["order", "shift", "bonus", "fine"];
const wagesFrom = (tx: Tx, p: P) => tx`payroll_entries x left join payroll_entries src on src.id = x.reversal_of
  where x.business_date between ${p.from} and ${p.to} and coalesce(src.kind, x.kind) = any(${EARNED}) ${p.branchId ? tx`and x.branch_id = ${p.branchId}` : tx``}`;
const spentFrom = (tx: Tx, p: P) => tx`expenses e where e.date between ${p.from} and ${p.to} ${p.branchId ? tx`and e.branch_id = ${p.branchId}` : tx``}`;

async function totals(tx: Tx, p: P) {
  const [r] = await tx`select t.*, (select coalesce(sum(x.amount), 0)::bigint from ${wagesFrom(tx, p)}) as wages, (select coalesce(sum(e.amount), 0)::bigint from ${spentFrom(tx, p)}) as expenses,
      (select coalesce(sum(amount), 0)::bigint from payments y where y.business_date between ${p.from} and ${p.to} ${p.branchId ? tx`and y.branch_id = ${p.branchId}` : tx``}) as received
    from (select count(*)::int as cars, coalesce(sum(o.total), 0)::bigint as revenue, coalesce(sum(o.discount), 0)::bigint as discounts from orders o where ${done(tx, p)}) t`;
  const t = r as unknown as { cars: number; revenue: number; discounts: number; wages: number; expenses: number; received: number };
  return { ...t, profit: t.revenue - t.wages - t.expenses, average: t.cars ? roundToTenge(BigInt(t.revenue), BigInt(t.cars)) : 0 };
}

export async function report(tx: Tx, p: P) {
  if (p.from > p.to) fail("bad_period");
  if (days(p.from, p.to) > 366) fail("period_too_long");
  const prev = { ...previous(p.from, p.to), branchId: p.branchId };
  // Скидка относится к услугам так же, как в расчёте зарплаты: сумма по услугам равна выручке.
  const rows = await tx`select i.order_id, i.service_id, s.name, s.name_kk, i.price, o.discount from order_items i join orders o on o.id = i.order_id and o.company_id = i.company_id join services s on s.id = i.service_id where ${done(tx, p)} order by i.order_id, i.sort`;
  const services = new Map<string, { name: string; name_kk: string; count: number; amount: number }>();
  for (const items of Map.groupBy(rows, (r) => r.order_id as string).values()) {
    const cut = allocate(items[0]!.discount, items.map((i) => i.price));
    items.forEach((i, n) => {
      const s = services.get(i.service_id) ?? { name: i.name, name_kk: i.name_kk, count: 0, amount: 0 };
      s.count++; s.amount += i.price - cut[n]!;
      services.set(i.service_id, s);
    });
  }
  return {
    from: p.from, to: p.to, previous: { from: prev.from, to: prev.to }, total: await totals(tx, p), before: await totals(tx, prev),
    days: await tx`select d::date as date, coalesce(o.cars, 0) as cars, coalesce(o.revenue, 0)::bigint as revenue, coalesce(w.v, 0)::bigint as wages, coalesce(e.v, 0)::bigint as expenses
      from generate_series(${p.from}::date, ${p.to}::date, '1 day') d
      left join (select o.business_date, count(*)::int as cars, sum(o.total) as revenue from orders o where ${done(tx, p)} group by 1) o on o.business_date = d::date
      left join (select x.business_date, sum(x.amount) as v from ${wagesFrom(tx, p)} group by 1) w on w.business_date = d::date
      left join (select e.date, sum(e.amount) as v from ${spentFrom(tx, p)} group by 1) e on e.date = d::date order by 1`,
    services: [...services.values()].sort((a, z) => z.amount - a.amount),
    types: await tx`select t.name, t.name_kk, count(*)::int as count, sum(o.total)::bigint as amount from orders o join vehicle_types t on t.id = o.vehicle_type_id where ${done(tx, p)} group by t.id, t.name, t.name_kk order by 4 desc`,
    workers: await tx`select e.name, coalesce(w.count, 0) as count, coalesce(w.share, 0)::bigint as share, coalesce(x.v, 0)::bigint as amount from employees e
      left join (select w.employee_id, count(*)::int as count, sum(w.share_amount) as share from order_workers w join orders o on o.id = w.order_id where ${done(tx, p)} group by 1) w on w.employee_id = e.id
      left join (select x.employee_id, sum(x.amount) as v from ${wagesFrom(tx, p)} group by 1) x on x.employee_id = e.id where w.count is not null or x.v is not null order by 4 desc, 1`,
    branches: await tx`select b.name, coalesce(o.cars, 0) as count, coalesce(o.v, 0)::bigint as amount, coalesce(w.v, 0)::bigint as wages, coalesce(e.v, 0)::bigint as expenses from branches b
      left join (select o.branch_id, count(*)::int as cars, sum(o.total) as v from orders o where ${done(tx, p)} group by 1) o on o.branch_id = b.id
      left join (select x.branch_id, sum(x.amount) as v from ${wagesFrom(tx, p)} group by 1) w on w.branch_id = b.id
      left join (select e.branch_id, sum(e.amount) as v from ${spentFrom(tx, p)} group by 1) e on e.branch_id = b.id where ${p.branchId ? tx`b.id = ${p.branchId}` : tx`true`} order by 3 desc, 1`,
    methods: await tx`select t.name, t.name_kk, count(*) filter (where y.kind = 'payment')::int as count, sum(y.amount)::bigint as amount from payments y join payment_methods t on t.id = y.method_id
      where y.business_date between ${p.from} and ${p.to} ${p.branchId ? tx`and y.branch_id = ${p.branchId}` : tx``} group by t.id, t.name, t.name_kk order by 4 desc`,
    categories: await tx`select c.name, c.name_kk, count(*) filter (where e.kind = 'expense')::int as count, sum(e.amount)::bigint as amount from ${tx`expense_categories c join expenses e on e.category_id = c.id`}
      where e.date between ${p.from} and ${p.to} ${p.branchId ? tx`and e.branch_id = ${p.branchId}` : tx``} group by c.id, c.name, c.name_kk having sum(e.amount) <> 0 order by 4 desc`,
    // Час, когда машину начали мыть.
    hours: await tx`select extract(hour from coalesce(o.started_at, o.created_at) at time zone s.timezone)::int as hour, count(*)::int as cars from orders o join company_settings s on s.company_id = o.company_id where ${done(tx, p)} group by 1 order by 1`,
  };
}
export type Report = Awaited<ReturnType<typeof report>>;
export const exportOrders = (tx: Tx, p: P) => tx`select o.no, o.business_date, b.name as branch, o.vehicle_type_name, v.plate, o.subtotal, o.discount, o.total, coalesce((select sum(amount) from payments y where y.order_id = o.id), 0)::bigint as paid,
    coalesce((select sum(pay_amount) from order_workers w where w.order_id = o.id), 0)::bigint as wages, (select string_agg(i.name, ', ' order by i.sort) from order_items i where i.order_id = o.id) as services,
    (select string_agg(e.name, ', ' order by w.sort) from order_workers w join employees e on e.id = w.employee_id where w.order_id = o.id) as workers
  from orders o join branches b on b.id = o.branch_id left join vehicles v on v.id = o.vehicle_id where ${done(tx, p)} order by o.business_date, o.no`;
export const exportExpenses = (tx: Tx, p: P) => tx`select e.date, c.name as category, b.name as branch, e.amount, e.kind, e.note, e.reason, u.name as by from expenses e join expense_categories c on c.id = e.category_id
  left join branches b on b.id = e.branch_id left join app.user_names() u on u.id = e.created_by where e.date between ${p.from} and ${p.to} ${p.branchId ? tx`and e.branch_id = ${p.branchId}` : tx``} order by e.date, e.created_at`;
