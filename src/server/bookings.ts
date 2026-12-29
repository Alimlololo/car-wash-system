import { z } from "zod";
import type { Tx } from "./db";
import { fail } from "./errors";
import type { Member } from "./auth";
import { checkBox, createOrder, orderInput, resolveBranch, resolveClient } from "./orders";

const id = z.uuid();
const local = z.string().regex(/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/); // время автомойки, без пояса
export const editInput = z.object({
  boxId: id, start: local, duration: z.number().int().min(5).max(1440).nullable().default(null),
  vehicleTypeId: id, serviceIds: z.array(id).min(1).max(30), comment: z.string().trim().max(500).default(""),
});
export const createInput = editInput.extend({ requestId: id, client: orderInput.shape.client });
export const statusInput = z.object({ status: z.enum(["booked", "cancelled", "no_show"]), reason: z.string().trim().max(300).default("") });
const orderInput2 = z.object({ start: z.boolean().default(false), workers: orderInput.shape.workers });
export { orderInput2 as orderInput };

const SELECT = (tx: Tx) => tx`select b.id, b.box_id, b.status, b.starts_at, b.ends_at, b.vehicle_type_id, t.name as type_name, t.name_kk as type_name_kk, b.comment, b.cancel_reason, b.order_id, b.client_id,
    to_char(b.starts_at at time zone s.timezone, 'YYYY-MM-DD"T"HH24:MI') as start_local, to_char(b.ends_at at time zone s.timezone, 'YYYY-MM-DD"T"HH24:MI') as end_local,
    v.plate, c.name as client_name, c.phone as client_phone, coalesce(i.items, '[]') as items, coalesce(i.price, 0)::bigint as price
  from bookings b join company_settings s on s.company_id = b.company_id join vehicle_types t on t.id = b.vehicle_type_id
  left join vehicles v on v.id = b.vehicle_id left join clients c on c.id = b.client_id
  left join lateral (select jsonb_agg(jsonb_build_object('id', sv.id, 'name', sv.name, 'nameKk', sv.name_kk) order by x.sort) as items, sum(p.price) as price
    from booking_items x join services sv on sv.id = x.service_id left join service_prices p on p.service_id = sv.id and p.vehicle_type_id = b.vehicle_type_id where x.booking_id = b.id) i on true`;

export async function list(tx: Tx, branchId: string, from: string, to: string) {
  const [b] = await tx`select to_char(b.open_time, 'HH24:MI') as open, to_char(b.close_time, 'HH24:MI') as close, to_char(now() at time zone s.timezone, 'YYYY-MM-DD"T"HH24:MI') as now
    from branches b join company_settings s on s.company_id = b.company_id where b.id = ${branchId}`;
  return {
    ...b!, boxes: await tx`select id, name from boxes where branch_id = ${branchId} and active order by sort, name`,
    bookings: await tx`${SELECT(tx)} where b.branch_id = ${branchId} and b.starts_at < ((${to}::date + 1)::timestamp at time zone s.timezone) and b.ends_at > (${from}::date::timestamp at time zone s.timezone) order by b.starts_at`,
  };
}
const one = async (tx: Tx, bookingId: string) => (await tx`${SELECT(tx)} where b.id = ${bookingId}`)[0]!;

async function slot(tx: Tx, branchId: string, b: z.infer<typeof editInput>, moved: boolean) {
  await checkBox(tx, branchId, b.boxId);
  const ids = [...new Set(b.serviceIds)];
  const rows = await tx`select p.duration_min from service_prices p join services s on s.id = p.service_id where s.id = any(${ids}) and p.vehicle_type_id = ${b.vehicleTypeId}`;
  if (rows.length !== ids.length) fail("no_price");
  const minutes = b.duration ?? rows.reduce((a, r) => a + r.duration_min, 0);
  const [t] = await tx`with x as (select ${b.start}::timestamp as ls, ${b.start}::timestamp + make_interval(mins => ${minutes}) as le, s.timezone, b.open_time as o, b.close_time as c
      from company_settings s join branches b on b.company_id = s.company_id where b.id = ${branchId})
    select ls at time zone timezone as starts, le at time zone timezone as ends, (ls at time zone timezone) < now() - interval '15 minutes' as past,
      case when o = c then true
        when o < c then ls::time >= o and le <= ls::date + c
        else (ls::time >= o and le <= ls::date + 1 + c) or (ls::time < c and le <= ls::date + c) end as inside from x`;
  if (moved && t!.past) fail("in_past");
  if (moved && !t!.inside) fail("outside_hours");
  return { ids, starts: t!.starts as Date, ends: t!.ends as Date };
}
async function writeItems(tx: Tx, companyId: string, bookingId: string, ids: string[]) {
  await tx`delete from booking_items where booking_id = ${bookingId}`;
  for (const [i, s] of ids.entries()) await tx`insert into booking_items(company_id, booking_id, service_id, sort) values (${companyId}, ${bookingId}, ${s}, ${i})`;
}
export async function create(tx: Tx, m: Member, userId: string, b: z.infer<typeof createInput>) {
  const branchId = await resolveBranch(tx, m, null);
  const [dup] = await tx`select id from bookings where request_id = ${b.requestId}`;
  if (dup) return one(tx, dup.id);
  const s = await slot(tx, branchId, b, true);
  const c = await resolveClient(tx, m, userId, b.client, b.vehicleTypeId);
  const [r] = await tx`insert into bookings(company_id, branch_id, request_id, box_id, starts_at, ends_at, client_id, vehicle_id, vehicle_type_id, comment, created_by)
    values (${m.companyId}, ${branchId}, ${b.requestId}, ${b.boxId}, ${s.starts}, ${s.ends}, ${c.clientId}, ${c.vehicleId}, ${b.vehicleTypeId}, ${b.comment}, ${userId}) returning id`;
  await writeItems(tx, m.companyId, r!.id, s.ids);
  return one(tx, r!.id);
}
async function lock(tx: Tx, m: Member, bookingId: string) {
  const [b] = await tx`select * from bookings where id = ${bookingId} ${m.branchId ? tx`and branch_id = ${m.branchId}` : tx``} for update`;
  return b ?? fail("not_found", 404);
}
export async function edit(tx: Tx, m: Member, bookingId: string, e: z.infer<typeof editInput>) {
  const b = await lock(tx, m, bookingId);
  if (b.status !== "booked") fail("bad_status", 409);
  const before = await one(tx, bookingId);
  const s = await slot(tx, b.branch_id, e, before.start_local !== e.start);
  await tx`update bookings set box_id = ${e.boxId}, starts_at = ${s.starts}, ends_at = ${s.ends}, vehicle_type_id = ${e.vehicleTypeId}, comment = ${e.comment} where id = ${bookingId}`;
  await writeItems(tx, m.companyId, bookingId, s.ids);
  return one(tx, bookingId);
}
export async function setStatus(tx: Tx, m: Member, bookingId: string, v: z.infer<typeof statusInput>) {
  const b = await lock(tx, m, bookingId);
  if (b.status === v.status) return one(tx, bookingId);
  if (b.status === "arrived" || (v.status !== "booked" && b.status !== "booked")) fail("bad_status", 409);
  if (v.status === "no_show" && new Date(b.starts_at) > new Date()) fail("too_early", 409);
  await tx`update bookings set status = ${v.status}, cancel_reason = ${v.reason} where id = ${bookingId}`;
  return one(tx, bookingId);
}
/** Клиент приехал: бронь становится заказом с ценами на этот момент. */
export async function toOrder(tx: Tx, m: Member, userId: string, bookingId: string, v: z.infer<typeof orderInput2>): Promise<string> {
  const b = await lock(tx, m, bookingId);
  if (b.order_id) return b.order_id;
  if (b.status !== "booked") fail("bad_status", 409);
  const items = await tx`select service_id from booking_items where booking_id = ${bookingId} order by sort`;
  const orderId = await createOrder(tx, m, userId, {
    requestId: bookingId, branchId: b.branch_id, vehicleTypeId: b.vehicle_type_id, serviceIds: items.map((i) => i.service_id), discount: { mode: "sum", value: 0 }, discountReason: "",
    workers: v.workers, split: "equal", boxId: b.box_id, client: { name: "", phone: "", plate: "", consent: false }, comment: b.comment, start: v.start,
  }, { clientId: b.client_id, vehicleId: b.vehicle_id });
  await tx`update bookings set status = 'arrived', order_id = ${orderId} where id = ${bookingId}`;
  return orderId;
}
