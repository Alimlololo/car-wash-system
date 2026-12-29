import { randomBytes } from "node:crypto";
import { z } from "zod";
import { normalizePhone, normalizePlate } from "../lib/normalize";
import { db, type Tx } from "./db";
import { fail } from "./errors";
import { type Member, sha } from "./auth";
import { CONSENT_VERSION } from "./orders";

const int = z.coerce.number().int().min(0).max(1e12).optional();
export const filterInput = z.object({ q: z.string().trim().max(40).optional(), awayDays: int, seenDays: int, minSum: int, maxSum: int, marketing: z.literal("1").optional(), erase: z.literal("1").optional() });
export function list(tx: Tx, f: z.infer<typeof filterInput>, limit = 300) {
  const plate = f.q ? normalizePlate(f.q) : "", digits = f.q?.replace(/\D/g, "").replace(/^8(?=\d{4,})/, "") ?? "", text = f.q?.replace(/[%_\\]/g, "") ?? "";
  return tx`select * from (select c.id, c.name, c.phone, c.erase_requested_at, c.created_at,
      (select coalesce(jsonb_agg(v.plate order by v.created_at), '[]') from vehicles v where v.client_id = c.id and v.plate is not null) as plates,
      count(o.id)::int as visits, coalesce(sum(o.total), 0)::bigint as spent, max(o.ready_at) as last_visit,
      exists (select 1 from consents k where k.client_id = c.id and k.kind = 'marketing' and k.withdrawn_at is null) as marketing,
      (select max(g.created_at) from messages g where g.client_id = c.id and g.purpose = 'marketing') as last_mail
    from clients c left join orders o on o.client_id = c.id and o.status = 'ready' where c.erased_at is null
      ${f.q ? tx`and (c.name ilike ${`%${text}%`} or ${digits.length >= 4 ? tx`c.phone like ${`%${digits}%`}` : tx`false`} or ${plate.length >= 3 ? tx`exists (select 1 from vehicles v where v.client_id = c.id and v.plate like ${`%${plate}%`})` : tx`false`})` : tx``}
    group by c.id) x where true
      ${f.awayDays !== undefined ? tx`and last_visit < now() - make_interval(days => ${f.awayDays})` : tx``}
      ${f.seenDays !== undefined ? tx`and last_visit >= now() - make_interval(days => ${f.seenDays})` : tx``}
      ${f.minSum !== undefined ? tx`and spent >= ${f.minSum}` : tx``} ${f.maxSum !== undefined ? tx`and spent <= ${f.maxSum}` : tx``}
      ${f.marketing ? tx`and marketing` : tx``} ${f.erase ? tx`and erase_requested_at is not null` : tx``}
    order by last_visit desc nulls last, created_at desc limit ${limit}`;
}
const exists = async (tx: Tx, clientId: string) => (await tx`select * from clients where id = ${clientId} and erased_at is null for update`)[0] ?? fail("not_found", 404);
export async function get(tx: Tx, clientId: string) {
  const [c] = await tx`select id, name, phone, notes, erase_requested_at, created_at from clients where id = ${clientId} and erased_at is null`;
  if (!c) fail("not_found", 404);
  const [s] = await tx`select count(*)::int as visits, coalesce(sum(total), 0)::bigint as spent, max(ready_at) as last_visit,
    coalesce(sum(total - (select coalesce(sum(p.amount), 0) from payments p where p.order_id = o.id)), 0)::bigint as debt from orders o where client_id = ${clientId} and status = 'ready'`;
  return {
    ...c!, ...s!,
    vehicles: await tx`select v.id, v.plate, t.name as type_name, t.name_kk as type_name_kk from vehicles v left join vehicle_types t on t.id = v.vehicle_type_id where v.client_id = ${clientId} order by v.created_at`,
    orders: await tx`select o.id, o.no, o.status, o.total, o.created_at, v.plate, (select jsonb_agg(jsonb_build_object('name', i.name, 'nameKk', i.name_kk) order by i.sort) from order_items i where i.order_id = o.id) as items
      from orders o left join vehicles v on v.id = o.vehicle_id where o.client_id = ${clientId} order by o.created_at desc limit 100`,
    messages: await tx`select g.id, t.name, g.purpose, g.created_at, u.name as by from messages g join message_templates t on t.id = g.template_id left join app.user_names() u on u.id = g.created_by where g.client_id = ${clientId} order by g.created_at desc limit 20`,
    consents: await tx`select kind, method, given_at, withdrawn_at from consents where client_id = ${clientId} order by given_at desc`,
  };
}
export const updateInput = z.object({ name: z.string().trim().max(100), phone: z.string().trim().max(30), notes: z.string().trim().max(2000) });
export async function update(tx: Tx, clientId: string, v: z.infer<typeof updateInput>) {
  await exists(tx, clientId);
  const phone = v.phone ? (normalizePhone(v.phone) ?? fail("bad_phone")) : null;
  await tx`update clients set name = ${v.name || null}, phone = ${phone}, notes = ${v.notes} where id = ${clientId}`;
}
export const vehicleInput = z.object({ plate: z.string().trim().min(3).max(20), vehicleTypeId: z.uuid().nullable().default(null) });
export async function addVehicle(tx: Tx, m: Member, clientId: string, v: z.infer<typeof vehicleInput>) {
  await exists(tx, clientId);
  const plate = normalizePlate(v.plate);
  if (plate.length < 3) fail("bad_plate");
  await tx`insert into vehicles(company_id, client_id, plate, vehicle_type_id) values (${m.companyId}, ${clientId}, ${plate}, ${v.vehicleTypeId})`;
}
export async function setMarketing(tx: Tx, m: Member, userId: string, clientId: string, given: boolean) {
  await exists(tx, clientId);
  const [cur] = await tx`select 1 from consents where client_id = ${clientId} and kind = 'marketing' and withdrawn_at is null`;
  if (!!cur === given) return;
  if (given) await tx`insert into consents(company_id, client_id, kind, method, text_version, given_by) values (${m.companyId}, ${clientId}, 'marketing', 'admin', ${CONSENT_VERSION}, ${userId})`;
  else await tx`update consents set withdrawn_at = now() where client_id = ${clientId} and kind = 'marketing' and withdrawn_at is null`;
}
export async function createLink(tx: Tx, m: Member, clientId: string) {
  await exists(tx, clientId);
  const token = randomBytes(24).toString("base64url");
  await tx`insert into client_links(token_hash, company_id, client_id) values (${sha(token)}, ${m.companyId}, ${clientId})`;
  return { token };
}
export const tokenInput = z.object({ token: z.string().regex(/^[\w-]{32}$/) });
export const publicSetInput = tokenInput.extend({ kind: z.enum(["processing", "marketing"]), given: z.boolean() });
export async function publicGet(token: string) {
  const [r] = await db()`select app.public_consent_get(${sha(token)}) as d`;
  return r?.d ?? fail("not_found", 404);
}
export const publicSet = (v: z.infer<typeof publicSetInput>) => db()`select app.public_consent_set(${sha(v.token)}, ${v.kind}, ${v.given}, ${CONSENT_VERSION})`;
