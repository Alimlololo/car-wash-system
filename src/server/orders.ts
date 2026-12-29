import { z } from "zod";
import { calcOrderPay, type Scheme } from "../lib/payroll";
import { allocate, roundToTenge } from "../lib/money";
import { normalizePhone, normalizePlate } from "../lib/normalize";
import { type Tx, setReason } from "./db";
import { fail } from "./errors";
import type { Member } from "./auth";
import { cashShiftFor } from "./cash";

const id = z.uuid();
const money = z.number().int().min(0).max(1e12).refine((v) => v % 100 === 0, "whole_tenge");
export const CONSENT_VERSION = "2026-12-26.2";

export const orderInput = z.object({
  vehicleTypeId: id,
  serviceIds: z.array(id).min(1).max(30),
  discount: z.object({ mode: z.enum(["sum", "percent"]), value: z.number().int().min(0).max(1e12) }).default({ mode: "sum", value: 0 }),
  discountReason: z.string().trim().max(200).default(""),
  workers: z.array(z.object({ employeeId: id, shareBp: z.number().int().min(0).max(10000).nullable().default(null) })).max(10).default([]),
  split: z.enum(["equal", "manual"]).default("equal"),
  boxId: id.nullable().default(null),
  client: z.object({
    name: z.string().trim().max(100).default(""), phone: z.string().trim().max(30).default(""),
    plate: z.string().trim().max(20).default(""), consent: z.boolean().default(false),
  }).default({ name: "", phone: "", plate: "", consent: false }),
  comment: z.string().trim().max(500).default(""),
});
export const createInput = orderInput.extend({ requestId: id, branchId: id.nullable().default(null), start: z.boolean().default(false) });
export const editInput = orderInput.omit({ client: true }).extend({ reason: z.string().trim().max(300).default("") });
type OrderInput = z.infer<typeof orderInput>;

export async function resolveBranch(tx: Tx, m: Member, requested: string | null | undefined): Promise<string> {
  if (m.role !== "owner") {
    if (requested && requested !== m.branchId) fail("forbidden", 403);
    return m.branchId!;
  }
  // Владелец без явного выбора работает в филиале, выбранном в шапке.
  const [b] = await tx`select id from branches where id = ${requested ?? m.currentBranchId} and active`;
  return b ? b.id : fail("branch_not_found", 404);
}

export async function resolveClient(tx: Tx, m: Member, userId: string, c: OrderInput["client"], typeId: string) {
  if (!c.name && !c.phone && !c.plate) return { clientId: null, vehicleId: null };
  const phone = c.phone ? (normalizePhone(c.phone) ?? fail("bad_phone")) : null;
  const plate = c.plate ? normalizePlate(c.plate) : null;
  if (c.plate && (!plate || plate.length < 3)) fail("bad_plate");
  const [vehicle] = plate ? await tx`select v.id, v.client_id, c.phone from vehicles v join clients c on c.id = v.client_id where v.plate = ${plate}` : [];
  let clientId: string | undefined;
  if (phone) clientId = (await tx`select id from clients where phone = ${phone}`)[0]?.id;
  if (!clientId && vehicle && (!phone || !vehicle.phone)) {
    clientId = vehicle.client_id;
    if (phone) await tx`update clients set phone = ${phone} where id = ${clientId!}`;
  }
  if (!clientId) {
    // Закон № 94-V: данные клиента сохраняются только после его согласия.
    if (!c.consent) fail("consent_required");
    [{ id: clientId }] = (await tx`insert into clients(company_id, name, phone) values (${m.companyId}, ${c.name || null}, ${phone}) returning id`) as unknown as [{ id: string }];
    await tx`insert into consents(company_id, client_id, kind, method, text_version, given_by) values (${m.companyId}, ${clientId!}, 'processing', 'admin', ${CONSENT_VERSION}, ${userId})`;
  } else {
    // Согласие отозвано: новые данные этого клиента не собираем, пока он не согласится снова.
    if (!(await tx`select 1 from consents where client_id = ${clientId} and kind = 'processing' and withdrawn_at is null`).length) {
      if (!c.consent) fail("consent_withdrawn");
      await tx`insert into consents(company_id, client_id, kind, method, text_version, given_by) values (${m.companyId}, ${clientId}, 'processing', 'admin', ${CONSENT_VERSION}, ${userId})`;
      await tx`update clients set erase_requested_at = null where id = ${clientId} and erase_requested_at is not null`;
    }
    if (c.name) await tx`update clients set name = ${c.name} where id = ${clientId} and name is null`;
  }
  let vehicleId: string | null = vehicle?.id ?? null;
  if (vehicleId) await tx`update vehicles set vehicle_type_id = ${typeId} where id = ${vehicleId} and vehicle_type_id is distinct from ${typeId}`;
  else if (plate) vehicleId = (await tx`insert into vehicles(company_id, client_id, plate, vehicle_type_id) values (${m.companyId}, ${clientId!}, ${plate}, ${typeId}) returning id`)[0]!.id;
  return { clientId: clientId!, vehicleId };
}

type Item = { serviceId: string; name: string; nameKk: string; kind: string; price: number; duration: number };

async function buildItems(tx: Tx, typeId: string, serviceIds: string[], keep: Map<string, Item>): Promise<Item[]> {
  const ids = [...new Set(serviceIds)];
  const rows = await tx`select s.id, s.name, s.name_kk, s.kind, s.sort, p.price, p.duration_min from services s
    join service_prices p on p.service_id = s.id and p.vehicle_type_id = ${typeId} where s.id = any(${ids}) and s.active order by s.kind desc, s.sort`;
  const fresh = new Map(rows.map((r) => [r.id as string, { serviceId: r.id, name: r.name, nameKk: r.name_kk, kind: r.kind, price: r.price, duration: r.duration_min } as Item]));
  return ids.map((i) => keep.get(i) ?? fresh.get(i) ?? fail("no_price"));
}

function calcDiscount(m: Member, subtotal: number, d: OrderInput["discount"], reason: string, unchanged = false) {
  if (d.mode === "percent" && d.value > 10000) fail("bad_discount");
  const discount = d.mode === "percent" ? roundToTenge(BigInt(subtotal) * BigInt(d.value), 10000n) : d.value;
  if (discount % 100 !== 0) fail("bad_discount");
  if (discount > subtotal) fail("discount_over_total");
  if (discount > 0 && !reason) fail("discount_reason_required");
  // Скидку выше лимита, которую уже дал владелец, администратор может сохранить, но не увеличить.
  if (m.role !== "owner" && !unchanged && BigInt(discount) * 10000n > BigInt(subtotal) * BigInt(m.maxDiscountBp)) fail("discount_over_limit", 403);
  return discount;
}

type Worker = { employeeId: string; shareBp: number | null; scheme: Scheme };
async function buildWorkers(tx: Tx, branchId: string, o: Pick<OrderInput, "workers" | "split">, keep: Map<string, Scheme>): Promise<Worker[]> {
  const ids = o.workers.map((w) => w.employeeId);
  if (new Set(ids).size !== ids.length) fail("duplicate_worker");
  if (o.split === "manual" && ids.length && o.workers.reduce((a, w) => a + (w.shareBp ?? 0), 0) !== 10000) fail("shares_not_100");
  if (!ids.length) return [];
  const rows = await tx`select e.id, e.active, e.branch_id, s.name, s.percent_bp,
      coalesce((select jsonb_object_agg(r.service_id, r.percent_bp) from pay_scheme_rates r where r.scheme_id = s.id), '{}') as rates
    from employees e left join pay_schemes s on s.id = e.scheme_id where e.id = any(${ids})`;
  return o.workers.map((w) => {
    const e = rows.find((r) => r.id === w.employeeId);
    const kept = keep.get(w.employeeId);
    if (!e || (!kept && (!e.active || (e.branch_id && e.branch_id !== branchId)))) fail("worker_not_found");
    const scheme: Scheme = kept ?? { name: e!.name ?? "", percentBp: e!.percent_bp ?? 0, rates: e!.rates };
    return { employeeId: w.employeeId, shareBp: o.split === "manual" ? w.shareBp : null, scheme };
  });
}

export async function checkBox(tx: Tx, branchId: string, boxId: string | null) {
  if (!boxId) return;
  const [b] = await tx`select 1 from boxes where id = ${boxId} and branch_id = ${branchId} and active`;
  if (!b) fail("box_not_found");
}

async function writeParts(tx: Tx, companyId: string, orderId: string, items: Item[], workers: Worker[]) {
  await tx`delete from order_items where order_id = ${orderId}`;
  for (const [i, it] of items.entries())
    await tx`insert into order_items(company_id, order_id, service_id, name, name_kk, kind, price, duration_min, sort)
      values (${companyId}, ${orderId}, ${it.serviceId}, ${it.name}, ${it.nameKk}, ${it.kind}, ${it.price}, ${it.duration}, ${i})`;
  await tx`delete from order_workers where order_id = ${orderId}`;
  for (const [i, w] of workers.entries())
    await tx`insert into order_workers(company_id, order_id, employee_id, sort, share_bp, scheme)
      values (${companyId}, ${orderId}, ${w.employeeId}, ${i}, ${w.shareBp}, ${tx.json(w.scheme)})`;
}

export async function createOrder(tx: Tx, m: Member, userId: string, o: z.infer<typeof createInput>, known?: { clientId: string | null; vehicleId: string | null }): Promise<string> {
  const branchId = await resolveBranch(tx, m, o.branchId);
  // Блокировка строки настроек выстраивает создание в очередь: номера идут подряд, повтор запроса не создаёт дубль.
  const [st] = await tx`select next_order_no, pay_base from company_settings for update`;
  const [dup] = await tx`select id from orders where request_id = ${o.requestId}`;
  if (dup) return dup.id;
  const [type] = await tx`select name from vehicle_types where id = ${o.vehicleTypeId} and active`;
  if (!type) fail("type_not_found");
  const items = await buildItems(tx, o.vehicleTypeId, o.serviceIds, new Map());
  const subtotal = items.reduce((a, i) => a + i.price, 0);
  const discount = calcDiscount(m, subtotal, o.discount, o.discountReason);
  const workers = await buildWorkers(tx, branchId, o, new Map());
  await checkBox(tx, branchId, o.boxId);
  const { clientId, vehicleId } = known ?? await resolveClient(tx, m, userId, o.client, o.vehicleTypeId);
  await tx`update company_settings set next_order_no = next_order_no + 1`;
  const [row] = await tx`insert into orders(company_id, branch_id, request_id, no, status, box_id, client_id, vehicle_id, vehicle_type_id, vehicle_type_name,
      subtotal, discount, discount_reason, pay_base, split, duration_min, comment, created_by, started_at)
    values (${m.companyId}, ${branchId}, ${o.requestId}, ${st!.next_order_no}, ${o.start ? "washing" : "queued"}, ${o.boxId}, ${clientId}, ${vehicleId}, ${o.vehicleTypeId}, ${type!.name},
      ${subtotal}, ${discount}, ${discount ? o.discountReason : ""}, ${st!.pay_base}, ${o.split}, ${items.reduce((a, i) => a + i.duration, 0)}, ${o.comment}, ${userId}, ${o.start ? new Date() : null})
    returning id`;
  await writeParts(tx, m.companyId, row!.id, items, workers);
  return row!.id;
}

/** Заказ с блокировкой. Чужой филиал для администратора неотличим от несуществующего заказа. */
export async function lockOrder(tx: Tx, m: Member, orderId: string) {
  const [o] = await tx`select * from orders where id = ${orderId} ${m.role === "owner" ? tx`` : tx`and branch_id = ${m.branchId}`} for update`;
  if (!o) fail("not_found", 404);
  return o!;
}
export async function paidTotal(tx: Tx, orderId: string): Promise<number> {
  const [r] = await tx`select coalesce(sum(amount), 0)::bigint as s from payments where order_id = ${orderId}`;
  return r!.s;
}

async function reverseAccruals(tx: Tx, m: Member, userId: string, orderId: string, reason: string) {
  await tx`insert into payroll_entries(company_id, branch_id, employee_id, kind, amount, order_id, reversal_of, reason, business_date, created_by)
    select e.company_id, e.branch_id, e.employee_id, 'reversal', -e.amount, e.order_id, e.id, ${reason}, e.business_date, ${userId}
    from payroll_entries e where e.order_id = ${orderId} and e.kind = 'order'
      and not exists (select 1 from payroll_entries r where r.reversal_of = e.id)`;
}

async function accrue(tx: Tx, m: Member, userId: string, orderId: string) {
  const [o] = await tx`select * from orders where id = ${orderId}`;
  const items = await tx`select service_id, price from order_items where order_id = ${orderId} order by sort`;
  const workers = await tx`select employee_id, share_bp, scheme from order_workers where order_id = ${orderId} order by sort`;
  const lines = calcOrderPay({
    items: items.map((i) => ({ serviceId: i.service_id, price: i.price })), discount: o!.discount, payBase: o!.pay_base, split: o!.split,
    workers: workers.map((w) => ({ employeeId: w.employee_id, shareBp: w.share_bp, scheme: w.scheme })),
  });
  for (const l of lines) {
    await tx`update order_workers set share_amount = ${l.share}, pay_amount = ${l.pay} where order_id = ${orderId} and employee_id = ${l.employeeId}`;
    await tx`insert into payroll_entries(company_id, branch_id, employee_id, kind, amount, order_id, business_date, created_by)
      values (${m.companyId}, ${o!.branch_id}, ${l.employeeId}, 'order', ${l.pay}, ${orderId}, ${o!.business_date}, ${userId})`;
  }
}

export async function editOrder(tx: Tx, m: Member, userId: string, orderId: string, e: z.infer<typeof editInput>) {
  const o = await lockOrder(tx, m, orderId);
  if (o.status === "cancelled") fail("order_cancelled", 409);
  if (o.status === "ready") {
    if (m.role !== "owner") fail("order_closed", 403);
    if (!e.reason) fail("reason_required");
  }
  await setReason(tx, e.reason);
  const sameType = o.vehicle_type_id === e.vehicleTypeId;
  const [type] = await tx`select name from vehicle_types where id = ${e.vehicleTypeId} ${sameType ? tx`` : tx`and active`}`;
  if (!type) fail("type_not_found");
  // Уже выбранные услуги и мойщики сохраняют условия, действовавшие при оформлении.
  const oldItems = await tx`select * from order_items where order_id = ${orderId}`;
  const keepItems = new Map(sameType ? oldItems.map((r) => [r.service_id as string, { serviceId: r.service_id, name: r.name, nameKk: r.name_kk, kind: r.kind, price: r.price, duration: r.duration_min } as Item]) : []);
  const keepSchemes = new Map((await tx`select employee_id, scheme from order_workers where order_id = ${orderId}`).map((r) => [r.employee_id as string, r.scheme as Scheme]));
  const items = await buildItems(tx, e.vehicleTypeId, e.serviceIds, keepItems);
  const subtotal = items.reduce((a, i) => a + i.price, 0);
  const unchanged = e.discount.mode === "sum" && e.discount.value <= o.discount && subtotal >= o.subtotal;
  const discount = calcDiscount(m, subtotal, e.discount, e.discountReason, unchanged);
  if ((await paidTotal(tx, orderId)) > subtotal - discount) fail("paid_over_total", 409);
  const workers = await buildWorkers(tx, o.branch_id, e, keepSchemes);
  if (e.boxId !== o.box_id) await checkBox(tx, o.branch_id, e.boxId);
  if (o.status === "ready") await reverseAccruals(tx, m, userId, orderId, e.reason);
  await tx`update orders set vehicle_type_id = ${e.vehicleTypeId}, vehicle_type_name = ${sameType ? o.vehicle_type_name : type!.name}, subtotal = ${subtotal}, discount = ${discount},
    discount_reason = ${discount ? e.discountReason : ""}, split = ${e.split}, box_id = ${e.boxId}, comment = ${e.comment},
    duration_min = ${items.reduce((a, i) => a + i.duration, 0)} where id = ${orderId}`;
  await writeParts(tx, m.companyId, orderId, items, workers);
  if (o.status === "ready") await accrue(tx, m, userId, orderId);
}

export const statusInput = z.object({ status: z.enum(["queued", "washing", "ready", "cancelled"]), boxId: id.nullable().optional(), noWorkers: z.boolean().default(false), reason: z.string().trim().max(300).default("") });
export async function setStatus(tx: Tx, m: Member, userId: string, orderId: string, s: z.infer<typeof statusInput>) {
  const o = await lockOrder(tx, m, orderId);
  if (o.status === s.status) return;
  const allowed: Record<string, string[]> = { queued: ["washing", "ready", "cancelled"], washing: ["queued", "ready", "cancelled"], ready: ["cancelled"], cancelled: [] };
  if (!allowed[o.status]!.includes(s.status)) fail("bad_status", 409);
  await setReason(tx, s.reason);
  if (s.status === "cancelled") {
    if (o.status === "ready" && m.role !== "owner") fail("order_closed", 403);
    if (!s.reason) fail("reason_required");
    if ((await paidTotal(tx, orderId)) !== 0) fail("refund_first", 409);
    await reverseAccruals(tx, m, userId, orderId, s.reason);
    await tx`update bookings set ends_at = greatest(now(), starts_at + interval '1 minute') where order_id = ${orderId} and ends_at > now()`;
    await tx`update orders set status = 'cancelled', cancel_reason = ${s.reason}, cancelled_at = now() where id = ${orderId}`;
  } else if (s.status === "ready") {
    const [w] = await tx`select 1 from order_workers where order_id = ${orderId}`;
    if (!w && !s.noWorkers) fail("workers_required");
    await tx`update orders set status = 'ready', ready_at = now(), started_at = coalesce(started_at, created_at), business_date = app.business_date(now()) where id = ${orderId}`;
    await accrue(tx, m, userId, orderId);
    // Машину закончили раньше брони: остаток времени в боксе снова свободен.
    await tx`update bookings set ends_at = greatest(now(), starts_at + interval '1 minute') where order_id = ${orderId} and ends_at > now()`;
  } else {
    const boxId = s.boxId === undefined ? o.box_id : s.boxId;
    if (s.boxId) await checkBox(tx, o.branch_id, s.boxId);
    await tx`update orders set status = ${s.status}, box_id = ${boxId}, started_at = ${s.status === "washing" ? new Date() : null} where id = ${orderId}`;
  }
}

export const payInput = z.object({ parts: z.array(z.object({ requestId: id, methodId: id, amount: money.refine((v) => v > 0) })).min(1).max(5) });
export async function addPayments(tx: Tx, m: Member, userId: string, orderId: string, p: z.infer<typeof payInput>) {
  const o = await lockOrder(tx, m, orderId);
  const known = await tx`select request_id from payments where request_id = any(${p.parts.map((x) => x.requestId)}) and order_id = ${orderId}`;
  const parts = p.parts.filter((x) => !known.some((k) => k.request_id === x.requestId));
  if (!parts.length) return;
  if (o.status === "cancelled") fail("order_cancelled", 409);
  if ((await paidTotal(tx, orderId)) + parts.reduce((a, x) => a + x.amount, 0) > o.total) fail("overpaid", 409);
  for (const x of parts) {
    const [mt] = await tx`select is_cash from payment_methods where id = ${x.methodId} and active`;
    if (!mt) fail("method_not_found");
    const shift = await cashShiftFor(tx, m, o.branch_id, mt!.is_cash);
    await tx`insert into payments(company_id, branch_id, order_id, request_id, method_id, amount, kind, business_date, created_by, cash_shift_id)
      values (${m.companyId}, ${o.branch_id}, ${orderId}, ${x.requestId}, ${x.methodId}, ${x.amount}, 'payment', app.business_date(now()), ${userId}, ${shift})`;
  }
}

const reason = z.string().trim().min(1).max(300);
export const refundInput = z.object({ requestId: id, methodId: id, amount: money.refine((v) => v > 0), reason });
export async function addRefund(tx: Tx, m: Member, userId: string, orderId: string, r: z.infer<typeof refundInput>) {
  const o = await lockOrder(tx, m, orderId);
  const [dup] = await tx`select 1 from payments where request_id = ${r.requestId} and order_id = ${orderId}`;
  if (dup) return;
  if (r.amount > (await paidTotal(tx, orderId))) fail("refund_over_paid", 409);
  if (m.role !== "owner") {
    const [t] = await tx`select coalesce(sum(amount), 0)::bigint as s from payments where order_id = ${orderId} and business_date = app.business_date(now())`;
    if (r.amount > t!.s) fail("only_today", 403);
  }
  const [mt] = await tx`select is_cash from payment_methods where id = ${r.methodId}`;
  if (!mt) fail("method_not_found");
  const shift = await cashShiftFor(tx, m, o.branch_id, mt!.is_cash);
  await tx`insert into payments(company_id, branch_id, order_id, request_id, method_id, amount, kind, reason, business_date, created_by, cash_shift_id)
    values (${m.companyId}, ${o.branch_id}, ${orderId}, ${r.requestId}, ${r.methodId}, ${-r.amount}, 'refund', ${r.reason}, app.business_date(now()), ${userId}, ${shift})`;
}
export const reverseInput = z.object({ requestId: id, reason });
export async function reversePayment(tx: Tx, m: Member, userId: string, paymentId: string, r: z.infer<typeof reverseInput>) {
  const [ref] = await tx`select order_id from payments where id = ${paymentId}`;
  if (!ref) fail("not_found", 404);
  await lockOrder(tx, m, ref!.order_id);
  const [p] = await tx`select p.*, (select is_cash from payment_methods where id = p.method_id) as is_cash, p.business_date = app.business_date(now()) as today, (select r.request_id from payments r where r.reversal_of = p.id) as reversed from payments p where p.id = ${paymentId}`;
  if (p!.reversed === r.requestId) return ref!.order_id as string;
  if (p!.reversed || p!.kind === "reversal") fail("already_reversed", 409);
  if (m.role !== "owner" && !p!.today) fail("only_today", 403);
  const after = (await paidTotal(tx, p!.order_id)) - p!.amount;
  const [o] = await tx`select total from orders where id = ${p!.order_id}`;
  if (after < 0) fail("refund_over_paid", 409);
  if (after > o!.total) fail("overpaid", 409);
  // Наличные возвращаются через текущую открытую смену, закрытая не меняется.
  const shift = await cashShiftFor(tx, m, p!.branch_id, p!.is_cash);
  if (m.role !== "owner" && p!.cash_shift_id && p!.cash_shift_id !== shift) fail("only_own_shift", 403);
  await tx`insert into payments(company_id, branch_id, order_id, request_id, method_id, amount, kind, reversal_of, reason, business_date, created_by, cash_shift_id)
    values (${m.companyId}, ${p!.branch_id}, ${p!.order_id}, ${r.requestId}, ${p!.method_id}, ${-p!.amount}, 'reversal', ${paymentId}, ${r.reason}, app.business_date(now()), ${userId}, ${shift})`;
  return p!.order_id as string;
}

const LIST = (tx: Tx) => tx`o.id, o.no, o.status, o.branch_id, o.box_id, o.vehicle_type_id, o.vehicle_type_name, o.subtotal, o.discount, o.total, o.created_at, o.started_at, o.ready_at,
  o.business_date, o.duration_min, v.plate, c.name as client_name, c.phone as client_phone,
  (select coalesce(sum(p.amount), 0)::bigint from payments p where p.order_id = o.id) as paid,
  (select coalesce(jsonb_agg(jsonb_build_object('name', i.name, 'nameKk', i.name_kk) order by i.sort), '[]') from order_items i where i.order_id = o.id) as items,
  (select coalesce(jsonb_agg(e.name order by w.sort), '[]') from order_workers w join employees e on e.id = w.employee_id where w.order_id = o.id) as workers`;
const FROM = (tx: Tx) => tx`from orders o left join vehicles v on v.id = o.vehicle_id left join clients c on c.id = o.client_id`;
const inBranch = (tx: Tx, branchId: string | null) => (branchId ? tx`and o.branch_id = ${branchId}` : tx``);

export async function board(tx: Tx, m: Member, branchId: string) {
  const [boxes, orders, unpaid] = [
    await tx`select id, name from boxes where branch_id = ${branchId} and active order by sort, name`,
    await tx`select ${LIST(tx)} ${FROM(tx)} where o.branch_id = ${branchId} and o.status in ('queued','washing') order by o.created_at`,
    await tx`select * from (select ${LIST(tx)} ${FROM(tx)} where o.branch_id = ${branchId} and o.status = 'ready' and o.business_date = app.business_date(now())) x where paid < total order by ready_at desc`,
  ];
  const bookings = m.modules.bookings ? await tx`select distinct on (b.box_id) b.id, b.box_id, b.starts_at, v.plate from bookings b left join vehicles v on v.id = b.vehicle_id
    where b.branch_id = ${branchId} and b.status = 'booked' and b.starts_at between now() - interval '1 hour' and now() + interval '12 hours' order by b.box_id, b.starts_at` : [];
  return { branchId, boxes, orders, unpaid, bookings };
}
export async function listOrders(tx: Tx, branchId: string | null, f: { date?: string; debt?: boolean; q?: string }) {
  const plate = f.q ? `%${normalizePlate(f.q).replace(/[%_\\]/g, "")}%` : "";
  const digits = f.q?.replace(/\D/g, "") ?? "";
  return tx`select * from (select ${LIST(tx)} ${FROM(tx)} where true ${inBranch(tx, branchId)}
      ${f.date ? tx`and coalesce(o.business_date, app.business_date(o.created_at)) = ${f.date}` : tx``}
      ${f.debt ? tx`and o.status = 'ready'` : tx``}
      ${f.q ? tx`and (${plate.length > 2 ? tx`v.plate like ${plate}` : tx`false`} or ${digits.length >= 4 ? tx`c.phone like ${`%${digits}%`}` : tx`false`} or ${/^\d{1,9}$/.test(f.q) ? tx`o.no = ${Number(f.q)}` : tx`false`})` : tx``}
    ) x where ${f.debt ? tx`paid < total` : tx`true`} order by created_at desc limit 200`;
}
export async function getOrder(tx: Tx, m: Member, orderId: string) {
  const [o] = await tx`select ${LIST(tx)}, o.discount_reason, o.pay_base, o.split, o.comment, o.cancel_reason, o.client_id ${FROM(tx)}
    where o.id = ${orderId} ${m.role === "owner" ? tx`` : tx`and o.branch_id = ${m.branchId}`}`;
  if (!o) fail("not_found", 404);
  const lines = await tx`select service_id, name, name_kk, kind, price from order_items where order_id = ${orderId} order by sort`;
  const workers = await tx`select w.employee_id, e.name, w.share_bp, w.share_amount, w.pay_amount, w.scheme from order_workers w join employees e on e.id = w.employee_id where w.order_id = ${orderId} order by w.sort`;
  const payments = await tx`select p.id, p.kind, p.amount, p.reason, p.created_at, p.reversal_of, p.business_date = app.business_date(now()) as today, m.name as method, m.name_kk as method_kk, u.name as by,
      exists (select 1 from payments r where r.reversal_of = p.id) as reversed
    from payments p join payment_methods m on m.id = p.method_id left join app.user_names() u on u.id = p.created_by where p.order_id = ${orderId} order by p.created_at`;
  const wages = workers.reduce((a, w) => a + w.pay_amount, 0);
  return {
    ...o!, lines, payments,
    // Условия и суммы зарплаты видит только владелец.
    workers: workers.map((w) => (m.role === "owner" ? w : { employee_id: w.employee_id, name: w.name, share_bp: w.share_bp })),
    ...(m.role === "owner" && o!.status === "ready" ? { wages, remainder: o!.total - wages } : {}),
  };
}

export async function dayReport(tx: Tx, m: Member, branchId: string | null, date: string) {
  const b = branchId ? tx`and branch_id = ${branchId}` : tx``;
  const done = tx`status = 'ready' and business_date = ${date} ${b}`;
  const [t] = await tx`select count(*)::int as cars, coalesce(sum(total), 0)::bigint as revenue, coalesce(sum(discount), 0)::bigint as discounts from orders where ${done}`;
  const [d] = await tx`select coalesce(sum(o.total - coalesce(p.s, 0)) filter (where o.business_date = ${date}), 0)::bigint as day_debt, coalesce(sum(o.total - coalesce(p.s, 0)), 0)::bigint as all_debt
    from orders o left join (select order_id, sum(amount) as s from payments group by order_id) p on p.order_id = o.id where o.status = 'ready' ${inBranch(tx, branchId)}`;
  const methods = await tx`select m.name, m.name_kk, m.is_cash, sum(p.amount)::bigint as amount from payments p join payment_methods m on m.id = p.method_id
    where p.business_date = ${date} ${branchId ? tx`and p.branch_id = ${branchId}` : tx``} group by m.id, m.name, m.name_kk, m.is_cash, m.sort order by m.sort`;
  const rows = await tx`select i.order_id, i.name, i.name_kk, i.price, o.discount from order_items i join orders o on o.id = i.order_id
    where o.status = 'ready' and o.business_date = ${date} ${inBranch(tx, branchId)} order by i.order_id, i.sort`;
  // Скидка заказа относится к услугам так же, как в расчёте зарплаты, поэтому сумма по услугам равна выручке.
  const byOrder = Map.groupBy(rows, (r) => r.order_id as string);
  const services = new Map<string, { name: string; name_kk: string; count: number; amount: number }>();
  for (const items of byOrder.values()) {
    const cut = allocate(items[0]!.discount, items.map((i) => i.price));
    items.forEach((i, n) => {
      const s = services.get(i.name) ?? { name: i.name, name_kk: i.name_kk, count: 0, amount: 0 };
      s.count++; s.amount += i.price - cut[n]!;
      services.set(i.name, s);
    });
  }
  const base = {
    date, cars: t!.cars, revenue: t!.revenue, discounts: t!.discounts, average: t!.cars ? roundToTenge(BigInt(t!.revenue), BigInt(t!.cars)) : 0,
    received: methods.reduce((a, x) => a + x.amount, 0), methods, dayDebt: d!.day_debt, allDebt: d!.all_debt,
    services: [...services.values()].sort((a, z) => z.amount - a.amount),
  };
  if (m.role !== "owner") return base;
  const staff = await tx`select e.id, e.name, coalesce(sum(x.amount), 0)::bigint as amount,
      (select count(*)::int from order_workers w join orders o on o.id = w.order_id where w.employee_id = e.id and o.status = 'ready' and o.business_date = ${date} ${inBranch(tx, branchId)}) as cars
    from payroll_entries x left join payroll_entries src on src.id = x.reversal_of join employees e on e.id = x.employee_id
    where x.business_date = ${date} and coalesce(src.kind, x.kind) in ('order','shift') ${branchId ? tx`and x.branch_id = ${branchId}` : tx``} group by e.id, e.name order by 3 desc`;
  const wages = staff.reduce((a, x) => a + x.amount, 0);
  return { ...base, staff, wages, remainder: t!.revenue - wages };
}
