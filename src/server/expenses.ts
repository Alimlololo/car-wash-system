import { z } from "zod";
import type { Tx } from "./db";
import { fail } from "./errors";
import type { Member } from "./auth";
import { expenseFromCash, reverseLinkedCash } from "./cash";
import { resolveBranch } from "./orders";

export const input = z.object({
  requestId: z.uuid(), categoryId: z.uuid(), amount: z.number().int().min(100).max(1e12).refine((v) => v % 100 === 0, "whole_tenge"),
  date: z.iso.date().nullable().default(null), branchId: z.uuid().nullable().default(null), note: z.string().trim().max(300).default(""), fromCash: z.boolean().default(false),
});
/** Администратор видит и вносит только свои расходы из кассы своей смены. */
export const list = (tx: Tx, m: Member, userId: string, f: { from: string; to: string; branchId: string | null }) => tx`select e.id, e.kind, e.amount, e.date, e.note, e.reason, e.created_at, c.name as category, c.name_kk as category_kk, b.name as branch, u.name as by,
    exists (select 1 from expenses r where r.reversal_of = e.id) as reversed, exists (select 1 from cash_movements k where k.expense_id = e.id) as from_cash
  from expenses e join expense_categories c on c.id = e.category_id left join branches b on b.id = e.branch_id left join app.user_names() u on u.id = e.created_by
  where e.date between ${f.from} and ${f.to} ${f.branchId ? tx`and e.branch_id = ${f.branchId}` : tx``}
    ${m.role === "owner" ? tx`` : tx`and exists (select 1 from expenses o where o.id = coalesce(e.reversal_of, e.id) and o.created_by = ${userId})`} order by e.date desc, e.created_at desc limit 1000`;

export async function create(tx: Tx, m: Member, userId: string, v: z.infer<typeof input>) {
  if (m.role !== "owner" && !v.fromCash) fail("forbidden", 403);
  const [today] = await tx`select app.business_date(now()) as d`;
  // Деньги из кассы уходят сейчас, поэтому и дата расхода сегодняшняя.
  const day = v.fromCash ? today!.d : v.date ?? today!.d;
  if (day > today!.d) fail("future_date");
  const branchId = v.fromCash || v.branchId ? await resolveBranch(tx, m, v.branchId) : null;
  const [c] = await tx`select name from expense_categories where id = ${v.categoryId} and active for share`;
  if (!c) fail("not_found", 404);
  const [e] = await tx`insert into expenses(company_id, branch_id, category_id, request_id, amount, date, note, created_by)
    values (${m.companyId}, ${branchId}, ${v.categoryId}, ${v.requestId}, ${v.amount}, ${day}, ${v.note}, ${userId}) on conflict (company_id, request_id) do nothing returning id`;
  if (e && v.fromCash) await expenseFromCash(tx, m, userId, branchId!, e.id, -v.amount, c!.name + (v.note ? `: ${v.note}` : ""));
}
export async function reverse(tx: Tx, m: Member, userId: string, expenseId: string, reason: string) {
  const [e] = await tx`select * from expenses where id = ${expenseId} ${m.role === "owner" ? tx`` : tx`and created_by = ${userId}`}`;
  if (!e || e.kind !== "expense") fail("not_found", 404);
  // Отмена ставится той же датой: ошибочная запись не искажает прибыль ни прошлого, ни текущего периода.
  await tx`insert into expenses(company_id, branch_id, category_id, kind, amount, date, note, reversal_of, reason, created_by)
    values (${m.companyId}, ${e!.branch_id}, ${e!.category_id}, 'reversal', ${-e!.amount}, ${e!.date}, ${e!.note}, ${expenseId}, ${reason}, ${userId})`;
  await reverseLinkedCash(tx, m, userId, "expense_id", expenseId, reason);
}
