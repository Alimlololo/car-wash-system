import { z } from "zod";
import type { Tx } from "./db";
import { fail } from "./errors";
import type { Member } from "./auth";

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const input = z.object({ name: z.string().trim().min(1).max(100), address: z.string().trim().max(300).default(""), openTime: time, closeTime: time, active: z.boolean().default(true) });
export async function create(tx: Tx, m: Member, v: z.infer<typeof input>) {
  const [b] = await tx`insert into branches(company_id, name, address, open_time, close_time) values (${m.companyId}, ${v.name}, ${v.address}, ${v.openTime}, ${v.closeTime}) returning id`;
  for (const i of [1, 2]) await tx`insert into boxes(company_id, branch_id, name, sort) values (${m.companyId}, ${b!.id}, ${`Бокс ${i}`}, ${i})`;
  await tx`select app.check_plan_limits()`;
  return { id: b!.id as string };
}
/** Филиал не удаляется, а закрывается: история и отчёты по нему остаются. */
export async function update(tx: Tx, branchId: string, v: z.infer<typeof input>) {
  const all = await tx`select id, active from branches order by id for update`;
  const old = all.find((b) => b.id === branchId) ?? fail("branch_not_found", 404);
  if (old.active && !v.active) {
    if (all.filter((b) => b.active).length === 1) fail("last_branch", 409);
    const [busy] = await tx`select exists (select 1 from orders where branch_id = ${branchId} and status in ('queued','washing')) or exists (select 1 from cash_shifts where branch_id = ${branchId} and closed_at is null)
      or exists (select 1 from bookings where branch_id = ${branchId} and status = 'booked' and ends_at > now()) or exists (select 1 from employees where branch_id = ${branchId} and active) as v`;
    if (busy!.v) fail("branch_busy", 409);
  }
  await tx`update branches set name = ${v.name}, address = ${v.address}, open_time = ${v.openTime}, close_time = ${v.closeTime}, active = ${v.active} where id = ${branchId}`;
  if (!old.active && v.active) await tx`select app.check_plan_limits()`;
}
