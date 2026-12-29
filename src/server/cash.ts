import { z } from "zod";
import type { Tx } from "./db";
import { fail } from "./errors";
import type { Member } from "./auth";

/** Открытая смена филиала под блокировкой. Администратор работает только в своей. */
async function openShift(tx: Tx, m: Member, branchId: string) {
  const [s] = await tx`select * from cash_shifts where branch_id = ${branchId} and closed_at is null for update`;
  if (!s) fail("cash_shift_required", 409);
  if (m.role !== "owner" && s!.opened_by !== (await tx`select app.user_id() as id`)[0]!.id) fail("cash_shift_foreign", 403);
  return s!;
}
/** Наличные всегда попадают в открытую смену. Для безналичной оплаты и при отключённом модуле смена не нужна. */
export async function cashShiftFor(tx: Tx, m: Member, branchId: string, isCash: boolean): Promise<string | null> {
  return isCash && m.modules.cash ? (await openShift(tx, m, branchId)).id : null;
}
async function expected(tx: Tx, shiftId: string): Promise<number> {
  const [r] = await tx`select (s.opening_amount + (select coalesce(sum(amount), 0) from payments where cash_shift_id = s.id) + (select coalesce(sum(amount), 0) from cash_movements where cash_shift_id = s.id))::bigint as v
    from cash_shifts s where s.id = ${shiftId}`;
  return r!.v;
}
export async function open(tx: Tx, m: Member, userId: string, branchId: string, amount: number) {
  await tx`insert into cash_shifts(company_id, branch_id, opened_by, opening_amount) values (${m.companyId}, ${branchId}, ${userId}, ${amount})`;
}
export async function current(tx: Tx, m: Member, branchId: string) {
  const [last] = await tx`select counted_amount from cash_shifts where branch_id = ${branchId} and closed_at is not null order by closed_at desc limit 1`;
  const [s] = await tx`select s.id, s.opened_at, s.opening_amount, s.opened_by = app.user_id() as mine, u.name as by from cash_shifts s left join app.user_names() u on u.id = s.opened_by where s.branch_id = ${branchId} and s.closed_at is null`;
  if (!s) return { shift: null, lastCounted: last?.counted_amount ?? 0 };
  if (m.role !== "owner" && !s.mine) return { shift: { id: s.id, opened_at: s.opened_at, by: s.by, mine: false }, lastCounted: 0 };
  const [p] = await tx`select coalesce(sum(amount) filter (where amount > 0), 0)::bigint as came, coalesce(sum(amount) filter (where amount < 0), 0)::bigint as gone from payments where cash_shift_id = ${s.id}`;
  return {
    shift: { ...s, cashIn: p!.came, cashOut: p!.gone, expected: await expected(tx, s.id),
      movements: await tx`select c.id, c.kind, c.amount, c.reason, c.created_at, u.name as by, exists (select 1 from cash_movements r where r.reversal_of = c.id) as reversed
        from cash_movements c left join app.user_names() u on u.id = c.created_by where c.cash_shift_id = ${s.id} order by c.created_at desc` },
    lastCounted: 0,
  };
}
export const history = (tx: Tx, m: Member, userId: string) => tx`select s.id, s.opened_at, s.closed_at, s.opening_amount, s.expected_amount, s.counted_amount, s.difference, s.close_note, u.name as by
  from cash_shifts s left join app.user_names() u on u.id = s.opened_by where s.closed_at is not null ${m.role === "owner" ? tx`` : tx`and s.opened_by = ${userId}`} order by s.closed_at desc limit 60`;

const amount = z.number().int().min(100).max(1e12).refine((v) => v % 100 === 0, "whole_tenge");
export const moveInput = z.object({ requestId: z.uuid(), kind: z.enum(["in", "out"]), amount, reason: z.string().trim().min(1).max(300) });
async function write(tx: Tx, m: Member, userId: string, s: { id: string }, v: { requestId?: string; kind: string; amount: number; reason: string; payroll?: string; expense?: string; reversalOf?: string }) {
  // Касса не уходит в минус: из неё нельзя выдать больше, чем в ней есть.
  if (v.amount < 0 && (await expected(tx, s.id)) + v.amount < 0) fail("not_enough_cash", 409);
  await tx`insert into cash_movements(company_id, cash_shift_id, request_id, kind, amount, reason, payroll_entry_id, expense_id, reversal_of, created_by)
    values (${m.companyId}, ${s.id}, ${v.requestId ?? tx`gen_random_uuid()`}, ${v.kind}, ${v.amount}, ${v.reason}, ${v.payroll ?? null}, ${v.expense ?? null}, ${v.reversalOf ?? null}, ${userId})`;
}
export async function move(tx: Tx, m: Member, userId: string, branchId: string, v: z.infer<typeof moveInput>) {
  const s = await openShift(tx, m, branchId);
  if ((await tx`select 1 from cash_movements where request_id = ${v.requestId}`).length) return;
  await write(tx, m, userId, s as { id: string }, { ...v, amount: v.kind === "in" ? v.amount : -v.amount });
}
export async function reverseMove(tx: Tx, m: Member, userId: string, moveId: string, reason: string) {
  const [c] = await tx`select c.*, s.branch_id from cash_movements c join cash_shifts s on s.id = c.cash_shift_id where c.id = ${moveId} ${m.branchId ? tx`and s.branch_id = ${m.branchId}` : tx``}`;
  if (!c) fail("not_found", 404);
  if (c!.kind !== "in" && c!.kind !== "out") fail("not_reversible", 409);
  const s = await openShift(tx, m, c!.branch_id);
  if (s.id !== c!.cash_shift_id) fail("cash_shift_closed", 409);
  await write(tx, m, userId, s as { id: string }, { kind: "reversal", amount: -c!.amount, reason, reversalOf: moveId });
}
export async function payrollFromCash(tx: Tx, m: Member, userId: string, branchId: string, requestId: string, sum: number, reason: string) {
  if (!m.modules.cash) fail("module_off", 403);
  const s = await openShift(tx, m, branchId);
  const [e] = await tx`select id from payroll_entries where request_id = ${requestId}`;
  await write(tx, m, userId, s as { id: string }, { kind: "payroll", amount: sum, reason, payroll: e!.id });
}
export async function expenseFromCash(tx: Tx, m: Member, userId: string, branchId: string, expenseId: string, sum: number, reason: string) {
  if (!m.modules.cash) fail("module_off", 403);
  await write(tx, m, userId, (await openShift(tx, m, branchId)) as { id: string }, { kind: "expense", amount: sum, reason, expense: expenseId });
}
/** Отменённая выплата или расход возвращает наличные в текущую открытую смену. */
export async function reverseLinkedCash(tx: Tx, m: Member, userId: string, link: "payroll_entry_id" | "expense_id", id: string, reason: string) {
  const [c] = await tx`select k.id, k.amount, k.cash_shift_id, s.branch_id from cash_movements k join cash_shifts s on s.id = k.cash_shift_id where k.${tx(link)} = ${id} and k.kind <> 'reversal'`;
  if (!c) return;
  const s = await openShift(tx, m, c.branch_id);
  if (m.role !== "owner" && s.id !== c.cash_shift_id) fail("only_own_shift", 403);
  await write(tx, m, userId, s as { id: string }, { kind: "reversal", amount: -c.amount, reason, reversalOf: c.id });
}
export async function close(tx: Tx, m: Member, userId: string, shiftId: string, v: { counted: number; note: string }) {
  const [s] = await tx`select id, branch_id from cash_shifts where id = ${shiftId} and closed_at is null ${m.branchId ? tx`and branch_id = ${m.branchId}` : tx``}`;
  if (!s) fail("cash_shift_closed", 409);
  await openShift(tx, m, s!.branch_id);
  const exp = await expected(tx, shiftId);
  if (exp !== v.counted && !v.note) fail("difference_note_required", 400, { expected: exp, difference: v.counted - exp });
  await tx`update cash_shifts set closed_at = now(), closed_by = ${userId}, expected_amount = ${exp}, counted_amount = ${v.counted}, close_note = ${v.note} where id = ${shiftId}`;
  return { expected: exp, counted: v.counted, difference: v.counted - exp };
}
