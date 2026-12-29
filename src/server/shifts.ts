import { z } from "zod";
import type { Tx } from "./db";
import { fail } from "./errors";
import type { Member } from "./auth";

const mine = (tx: Tx, m: Member) => (m.branchId ? tx`and e.branch_id = ${m.branchId}` : tx``);
export async function list(tx: Tx, branchId: string, from: string, to: string) {
  return {
    employees: await tx`select id, name, role from employees where branch_id = ${branchId} and active and role <> 'owner' order by role desc, name`,
    shifts: await tx`select employee_id, date, to_char(start_time, 'HH24:MI') as start, to_char(end_time, 'HH24:MI') as "end", check_in_at, check_out_at from work_shifts where branch_id = ${branchId} and date between ${from} and ${to}`,
  };
}
/** Сегодняшние люди: план, приход и уход. Незакрытый вчерашний выход тоже виден, чтобы отметить уход утром. */
export const today = (tx: Tx, m: Member) => tx`select e.id, e.name, e.role, coalesce(s.date = app.business_date(now()) and s.check_in_at is not null, false) as present,
    to_char(s.start_time, 'HH24:MI') as start, to_char(s.end_time, 'HH24:MI') as "end", s.check_in_at, s.check_out_at
  from employees e left join lateral (select * from work_shifts w where w.employee_id = e.id and (w.date = app.business_date(now())
      or (w.date = app.business_date(now()) - 1 and w.check_out_at is null and w.check_in_at > now() - interval '24 hours'))
    order by (w.date = app.business_date(now()) and w.check_in_at is not null) desc, w.check_in_at desc nulls last limit 1) s on true
  where e.active and e.role <> 'owner' and e.branch_id = ${m.currentBranchId} order by e.role desc, e.name`;
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const planInput = z.object({ employeeId: z.uuid(), date: z.iso.date(), plan: z.object({ start: time, end: time }).nullable() });
async function employee(tx: Tx, m: Member, employeeId: string) {
  const [e] = await tx`select e.id, e.branch_id, coalesce(sc.shift_rate, 0) as rate from employees e left join pay_schemes sc on sc.id = e.scheme_id
    where e.id = ${employeeId} and e.active and e.role <> 'owner' ${mine(tx, m)} for update of e`;
  return e ?? fail("not_found", 404);
}
export async function plan(tx: Tx, m: Member, v: z.infer<typeof planInput>) {
  const e = await employee(tx, m, v.employeeId);
  if (v.plan) {
    await tx`insert into work_shifts(company_id, branch_id, employee_id, date, start_time, end_time) values (${m.companyId}, ${e.branch_id}, ${e.id}, ${v.date}, ${v.plan.start}, ${v.plan.end})
      on conflict (company_id, employee_id, date) do update set start_time = excluded.start_time, end_time = excluded.end_time`;
  } else {
    // Фактический выход остаётся, убирается только план.
    await tx`update work_shifts set start_time = null, end_time = null where employee_id = ${e.id} and date = ${v.date} and check_in_at is not null`;
    await tx`delete from work_shifts where employee_id = ${e.id} and date = ${v.date} and check_in_at is null`;
  }
}
export async function copyWeek(tx: Tx, m: Member, v: { from: string; to: string }) {
  await tx`insert into work_shifts(company_id, branch_id, employee_id, date, start_time, end_time)
    select s.company_id, e.branch_id, s.employee_id, s.date + (${v.to}::date - ${v.from}::date), s.start_time, s.end_time from work_shifts s join employees e on e.id = s.employee_id
    where s.date between ${v.from}::date and ${v.from}::date + 6 and s.start_time is not null and e.active and e.branch_id = ${m.currentBranchId}
    on conflict (company_id, employee_id, date) do nothing`;
}
/** Выход на смену начисляет ставку, снятие отметки отменяет начисление. */
export async function attend(tx: Tx, m: Member, userId: string, v: { employeeId: string; present: boolean }) {
  const e = await employee(tx, m, v.employeeId);
  const [cur] = await tx`select p.id, p.amount from payroll_entries p where p.employee_id = ${e.id} and p.kind = 'shift' and p.business_date = app.business_date(now())
    and not exists (select 1 from payroll_entries r where r.reversal_of = p.id)`;
  if (!!cur === v.present) return;
  if (v.present) {
    await tx`insert into payroll_entries(company_id, branch_id, employee_id, kind, amount, business_date, created_by) values (${m.companyId}, ${e.branch_id}, ${e.id}, 'shift', ${e.rate}, app.business_date(now()), ${userId})`;
    await tx`insert into work_shifts(company_id, branch_id, employee_id, date, check_in_at) values (${m.companyId}, ${e.branch_id}, ${e.id}, app.business_date(now()), now())
      on conflict (company_id, employee_id, date) do update set check_in_at = excluded.check_in_at, check_out_at = null`;
  } else {
    await tx`insert into payroll_entries(company_id, branch_id, employee_id, kind, amount, reversal_of, reason, business_date, created_by)
      values (${m.companyId}, ${e.branch_id}, ${e.id}, 'reversal', ${-cur!.amount}, ${cur!.id}, 'Снята отметка о выходе', app.business_date(now()), ${userId})`;
    await tx`delete from work_shifts where employee_id = ${e.id} and date = app.business_date(now()) and start_time is null`;
    await tx`update work_shifts set check_in_at = null, check_out_at = null where employee_id = ${e.id} and date = app.business_date(now())`;
  }
}
/** Уход закрывает последнюю открытую смену, в том числе начатую вчера вечером. */
export async function checkOut(tx: Tx, m: Member, employeeId: string) {
  const e = await employee(tx, m, employeeId);
  const r = await tx`update work_shifts set check_out_at = now() where id = (select id from work_shifts where employee_id = ${e.id} and check_in_at > now() - interval '24 hours' and check_out_at is null order by check_in_at desc limit 1)`;
  if (!r.count) fail("not_checked_in", 409);
}
