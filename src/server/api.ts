import { z } from "zod";
import { can, type Module, type Permission, type Role } from "../lib/permissions";
import { normalizePhone, normalizePlate } from "../lib/normalize";
import { db, inCompany, setReason, type Tx } from "./db";
import { ApiError, fail } from "./errors";
import * as auth from "./auth";
import * as orders from "./orders";
import { createDefaults } from "./defaults";
import * as bookings from "./bookings";
import * as clients from "./clients";
import * as branches from "./branches";
import * as cash from "./cash";
import * as shifts from "./shifts";
import * as expenses from "./expenses";
import * as messages from "./messages";
import * as analytics from "./analytics";
import { clientSheet, reportSheets, workbook } from "./excel";

type Params = Record<string, string>;
type Ctx = { params: Params; query: URLSearchParams; body: unknown; ip: string; token: string | undefined };
type CompanyCtx = Ctx & { s: auth.Session; m: auth.Member; tx: Tx };
type Result = { data?: unknown; cookie?: string | null; raw?: Response };
type Route = { method: string; re: RegExp; keys: string[]; run: (c: Ctx) => Promise<Result> };
const routes: Route[] = [];

function add(method: string, path: string, run: Route["run"]) {
  const keys: string[] = [];
  const re = new RegExp("^" + path.replace(/:(\w+)/g, (_, k) => (keys.push(k), "([0-9a-f-]{36})")) + "$");
  routes.push({ method, re, keys, run });
}
const parse = <T extends z.ZodType>(schema: T, v: unknown): z.infer<T> => {
  const r = schema.safeParse(v);
  return r.success ? r.data : fail("bad_request", 400, r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })));
};
const session = async (c: Ctx) => (await auth.getSession(c.token)) ?? fail("unauthorized", 401);

/** Маршрут компании: сессия, роль и транзакция с изоляцией. Другого способа добраться до данных компании в API нет. */
function company(method: string, path: string, perm: Permission, run: (c: CompanyCtx) => Promise<unknown>, module?: Module) {
  add(method, path, async (c) => {
    const s = await session(c);
    if (s.mustChangePassword) fail("password_change_required", 403);
    const m = s.member ?? fail("company_not_selected", 403);
    if (!can(m.role, perm)) fail("forbidden", 403);
    if (m.role === "washer" && !m.washerAccess) fail("forbidden", 403);
    if (module && !m.modules[module]) fail("module_off", 403);
    if (m.blocked && (m.role !== "owner" || method !== "GET")) fail("company_blocked", 402);
    return inCompany(m.companyId, s.userId, async (tx) => {
      const data = await run({ ...c, s, m, tx });
      return data instanceof Response ? { raw: data } : { data };
    });
  });
}

const id = z.uuid();
const name = z.string().trim().min(1).max(100);
const nameKk = z.string().trim().max(100).default("");
const money = z.number().int().min(0).max(1e12).refine((v) => v % 100 === 0, "whole_tenge");
const bp = z.number().int().min(0).max(10000);
const newPassword = z.string().min(8).max(200);
const date = z.iso.date();
const phoneOf = (v: string) => normalizePhone(v) ?? fail("bad_phone");

// ---------- Вход ----------
add("POST", "/login", async (c) => {
  const b = parse(z.object({ phone: z.string().max(40), password: z.string().max(200) }), c.body);
  const phone = normalizePhone(b.phone) ?? fail("bad_credentials", 401);
  return { cookie: await auth.login(phone, b.password, c.ip), data: {} };
});
add("POST", "/logout", async (c) => {
  if (c.token) await db()`select app.session_delete(${auth.sha(c.token)})`;
  return { cookie: null, data: {} };
});
add("GET", "/me", async (c) => {
  const { tokenHash: _, ...me } = await session(c);
  return { data: me };
});
add("POST", "/me/password", async (c) => {
  const s = await session(c);
  const b = parse(z.object({ current: z.string().max(200), next: newPassword }), c.body);
  await auth.changePassword(s, b.current, b.next);
  return { data: {} };
});
add("POST", "/me/locale", async (c) => {
  const s = await session(c);
  const b = parse(z.object({ locale: z.enum(["ru", "kk"]) }), c.body);
  await db()`select app.locale_set(${s.tokenHash}, ${b.locale})`;
  return { data: {} };
});
add("POST", "/me/company", async (c) => {
  const s = await session(c);
  const b = parse(z.object({ companyId: id }), c.body);
  const [r] = await db()`select app.session_select_company(${s.tokenHash}, ${b.companyId}) as ok`;
  if (!r!.ok) fail("not_found", 404);
  return { data: {} };
});

add("POST", "/me/branch", async (c) => {
  const s = await session(c);
  const [r] = await db()`select app.session_select_branch(${s.tokenHash}, ${parse(z.object({ branchId: id }), c.body).branchId}) as ok`;
  if (!r!.ok) fail("branch_not_found", 404);
  return { data: {} };
});

// ---------- Платформа (право проверяет сама база по сессии) ----------
add("GET", "/platform/companies", async (c) => {
  const s = await session(c);
  return { data: await db()`select * from app.platform_companies(${s.tokenHash})` };
});
add("POST", "/platform/companies", async (c) => {
  const s = await session(c);
  const b = parse(z.object({ name, ownerName: name, phone: z.string().max(40), planId: id.nullable().default(null), trialDays: z.number().int().min(0).max(365).default(30) }), c.body);
  const password = auth.tempPassword();
  const hash = await auth.hashPassword(password);
  const phone = phoneOf(b.phone);
  const companyId = await db().begin(async (tx) => {
    const [r] = await tx`select app.platform_company_create(${s.tokenHash}, ${b.name}, ${b.ownerName}, ${phone}, ${hash}) as id`;
    await tx`select set_config('app.company_id', ${r!.id}, true), set_config('app.user_id', ${s.userId}, true)`;
    await tx`select app.platform_subscription_start(${s.tokenHash}, ${r!.id}, ${b.planId}, ${b.trialDays})`;
    await createDefaults(tx, r!.id, b.name);
    return r!.id as string;
  });
  return { data: { id: companyId, phone, password } };
});
add("POST", "/platform/companies/:id/status", async (c) => {
  const s = await session(c);
  const b = parse(z.object({ status: z.enum(["active", "blocked"]), reason: z.string().trim().max(300).default("") }), c.body);
  if (b.status === "blocked" && !b.reason) fail("reason_required");
  await db()`select app.platform_company_status(${s.tokenHash}, ${c.params.id!}, ${b.status}, ${b.reason})`;
  return { data: {} };
});
const platform = async (c: Ctx) => (await session(c)).tokenHash;
const limit = z.number().int().min(1).max(100000).nullable();
const why = z.string().trim().min(1).max(300);
add("GET", "/platform/summary", async (c) => {
  const h = await platform(c);
  const [r] = await db()`select app.platform_plans(${h}) as plans, app.platform_totals(${h}) as totals`;
  return { data: r };
});
add("PUT", "/platform/plans", async (c) => {
  const h = await platform(c);
  const b = parse(z.object({ items: z.array(z.object({ id: id.nullable(), name, price: money, maxBranches: limit, maxEmployees: limit, active: z.boolean() })).max(50) }), c.body);
  await db().begin(async (tx) => { for (const [i, x] of b.items.entries()) await tx`select app.platform_plan_save(${h}, ${x.id}, ${x.name}, ${x.price}, ${x.maxBranches}, ${x.maxEmployees}, ${x.active}, ${i})`; });
  return { data: {} };
});
add("GET", "/platform/companies/:id", async (c) => ({ data: (await db()`select app.platform_company_card(${await platform(c)}, ${c.params.id!}) as d`)[0]!.d }));
add("POST", "/platform/companies/:id/payment", async (c) => {
  const h = await platform(c);
  const b = parse(z.object({ requestId: id, planId: id, months: z.number().int().min(1).max(36), amount: money, note: z.string().trim().max(300).default("") }), c.body);
  await db()`select app.platform_payment_add(${h}, ${c.params.id!}, ${b.requestId}, ${b.planId}, ${b.months}, ${b.amount}, ${b.note})`;
  return { data: {} };
});
add("POST", "/platform/payments/:id/reverse", async (c) => {
  await db()`select app.platform_payment_reverse(${await platform(c)}, ${c.params.id!}, ${parse(z.object({ reason: why }), c.body).reason})`;
  return { data: {} };
});
add("PUT", "/platform/companies/:id/subscription", async (c) => {
  const h = await platform(c);
  const b = parse(z.object({ planId: id.nullable(), paidUntil: date.nullable(), reason: why }), c.body);
  await db()`select app.platform_subscription_set(${h}, ${c.params.id!}, ${b.planId}, ${b.paidUntil}, ${b.reason})`;
  return { data: {} };
});
add("POST", "/platform/companies/:id/reset", async (c) => {
  const s = await session(c);
  const password = auth.tempPassword();
  await db()`select app.platform_owner_reset(${s.tokenHash}, ${c.params.id!}, ${await auth.hashPassword(password)})`;
  return { data: { password } };
});

// ---------- Настройки ----------
company("GET", "/settings", "settings.read", async ({ tx, m }) => {
  const [settings] = await tx`select s.timezone, s.currency, s.day_start_minutes, s.pay_base, s.max_discount_bp, s.washer_access, s.modules, s.setup_done, s.logo is not null as has_logo, c.name as company_name
    from company_settings s join companies c on c.id = s.company_id`;
  return {
    settings,
    branches: await tx`select id, name, address, to_char(open_time, 'HH24:MI') as open_time, to_char(close_time, 'HH24:MI') as close_time from branches where active ${m.branchId ? tx`and id = ${m.branchId}` : tx``} order by created_at, id`,
    branchId: m.currentBranchId,
    boxes: await tx`select id, branch_id, name, sort, active from boxes ${m.branchId ? tx`where branch_id = ${m.branchId}` : tx``} order by sort, name`,
    types: await tx`select id, name, name_kk, sort, active from vehicle_types order by sort, name`,
    services: await tx`select id, name, name_kk, kind, sort, active from services order by kind desc, sort, name`,
    prices: await tx`select service_id, vehicle_type_id, price, duration_min from service_prices`,
    methods: await tx`select id, name, name_kk, is_cash, sort, active from payment_methods order by sort, name`,
    categories: await tx`select id, name, name_kk, sort, active from expense_categories order by sort, name`,
    ...(m.role === "owner" ? {
      closedBranches: await tx`select id, name, address, to_char(open_time, 'HH24:MI') as open_time, to_char(close_time, 'HH24:MI') as close_time from branches where not active order by created_at, id`,
      templates: await messages.templates(tx),
      schemes: await tx`select s.id, s.name, s.percent_bp, s.shift_rate, s.active,
        coalesce((select jsonb_object_agg(r.service_id, r.percent_bp) from pay_scheme_rates r where r.scheme_id = s.id), '{}') as rates from pay_schemes s order by s.name`,
    } : {}),
  };
});
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
company("PUT", "/settings/company", "settings.write", async ({ tx, body }) => {
  const b = parse(z.object({
    companyName: name, timezone: z.string().max(60), dayStartMinutes: z.number().int().min(0).max(720),
    branch: z.object({ id, name, address: z.string().trim().max(300), openTime: time, closeTime: time }),
  }), body);
  const [tz] = await tx`select 1 from pg_timezone_names where name = ${b.timezone}`;
  if (!tz) fail("bad_timezone");
  await tx`select app.company_rename(${b.companyName})`;
  await tx`update company_settings set timezone = ${b.timezone}, day_start_minutes = ${b.dayStartMinutes}`;
  const r = await tx`update branches set name = ${b.branch.name}, address = ${b.branch.address}, open_time = ${b.branch.openTime}, close_time = ${b.branch.closeTime} where id = ${b.branch.id}`;
  if (!r.count) fail("branch_not_found", 404);
});
company("POST", "/settings/branches", "settings.write", ({ tx, m, body }) => branches.create(tx, m, parse(branches.input, body)));
company("PUT", "/settings/branches/:id", "settings.write", ({ tx, params, body }) => branches.update(tx, params.id!, parse(branches.input, body)));
company("GET", "/subscription", "settings.write", async ({ tx }) => (await tx`select app.my_subscription() as d`)[0]!.d);
company("PUT", "/settings/rules", "settings.write", async ({ tx, body }) => {
  const b = parse(z.object({ payBase: z.enum(["before", "after"]), maxDiscountBp: bp, washerAccess: z.boolean(), modules: z.object({ bookings: z.boolean(), cash: z.boolean(), schedule: z.boolean() }).optional() }), body);
  await tx`update company_settings set pay_base = ${b.payBase}, max_discount_bp = ${b.maxDiscountBp}, washer_access = ${b.washerAccess}`;
  if (b.modules) {
    if (!b.modules.cash && (await tx`select 1 from cash_shifts where closed_at is null`).length) fail("close_cash_first", 409);
    await tx`update company_settings set modules = ${tx.json(b.modules)}`;
  }
});
company("POST", "/settings/setup-done", "settings.write", async ({ tx }) => { await tx`update company_settings set setup_done = true`; });

const listOf = <T extends z.ZodRawShape>(shape: T) => z.array(z.object({ id: id.nullable().default(null), active: z.boolean().default(true), ...shape })).max(100);
company("PUT", "/settings/boxes", "settings.write", async ({ tx, m, body }) => {
  const b = parse(z.object({ branchId: id, items: listOf({ name }) }), body);
  await orders.resolveBranch(tx, m, b.branchId);
  for (const [i, x] of b.items.entries()) {
    if (x.id) await tx`update boxes set name = ${x.name}, active = ${x.active}, sort = ${i} where id = ${x.id} and branch_id = ${b.branchId}`;
    else await tx`insert into boxes(company_id, branch_id, name, sort, active) values (${m.companyId}, ${b.branchId}, ${x.name}, ${i}, ${x.active})`;
  }
});
company("PUT", "/settings/types", "settings.write", async ({ tx, m, body }) => {
  const b = parse(z.object({ items: listOf({ name, nameKk }) }), body);
  for (const [i, x] of b.items.entries()) {
    if (x.id) await tx`update vehicle_types set name = ${x.name}, name_kk = ${x.nameKk}, active = ${x.active}, sort = ${i} where id = ${x.id}`;
    else await tx`insert into vehicle_types(company_id, name, name_kk, sort, active) values (${m.companyId}, ${x.name}, ${x.nameKk}, ${i}, ${x.active})`;
  }
});
company("PUT", "/settings/categories", "settings.write", async ({ tx, m, body }) => {
  const b = parse(z.object({ items: listOf({ name, nameKk }) }), body);
  for (const [i, x] of b.items.entries()) {
    if (x.id) await tx`update expense_categories set name = ${x.name}, name_kk = ${x.nameKk}, active = ${x.active}, sort = ${i} where id = ${x.id}`;
    else await tx`insert into expense_categories(company_id, name, name_kk, sort, active) values (${m.companyId}, ${x.name}, ${x.nameKk}, ${i}, ${x.active})`;
  }
});
company("PUT", "/settings/templates", "settings.write", async ({ tx, m, body }) => {
  const text = z.string().trim().max(800);
  const b = parse(z.object({ items: listOf({ name, purpose: z.enum(["service", "marketing"]), body: text.min(1), bodyKk: text.default("") }) }), body);
  for (const [i, x] of b.items.entries()) {
    if (x.id) await tx`update message_templates set name = ${x.name}, purpose = ${x.purpose}, body = ${x.body}, body_kk = ${x.bodyKk}, active = ${x.active}, sort = ${i} where id = ${x.id}`;
    else await tx`insert into message_templates(company_id, name, purpose, body, body_kk, sort, active) values (${m.companyId}, ${x.name}, ${x.purpose}, ${x.body}, ${x.bodyKk}, ${i}, ${x.active})`;
  }
});
company("PUT", "/settings/services", "settings.write", async ({ tx, m, body }) => {
  const b = parse(z.object({ items: listOf({ name, nameKk, kind: z.enum(["main", "extra"]) }) }), body);
  for (const [i, x] of b.items.entries()) {
    if (x.id) await tx`update services set name = ${x.name}, name_kk = ${x.nameKk}, kind = ${x.kind}, active = ${x.active}, sort = ${i} where id = ${x.id}`;
    else await tx`insert into services(company_id, name, name_kk, kind, sort, active) values (${m.companyId}, ${x.name}, ${x.nameKk}, ${x.kind}, ${i}, ${x.active})`;
  }
});
company("PUT", "/settings/methods", "settings.write", async ({ tx, m, body }) => {
  const b = parse(z.object({ items: listOf({ name, nameKk, isCash: z.boolean() }) }), body);
  if (!b.items.some((x) => x.active)) fail("bad_request");
  for (const [i, x] of b.items.entries()) {
    if (x.id) await tx`update payment_methods set name = ${x.name}, name_kk = ${x.nameKk}, is_cash = ${x.isCash}, active = ${x.active}, sort = ${i} where id = ${x.id}`;
    else await tx`insert into payment_methods(company_id, name, name_kk, is_cash, sort, active) values (${m.companyId}, ${x.name}, ${x.nameKk}, ${x.isCash}, ${i}, ${x.active})`;
  }
});
company("PUT", "/settings/prices", "settings.write", async ({ tx, m, body }) => {
  const b = parse(z.object({ items: z.array(z.object({ serviceId: id, typeId: id, price: money.nullable(), duration: z.number().int().min(1).max(1440) })).max(3000) }), body);
  for (const x of b.items) {
    if (x.price === null) await tx`delete from service_prices where service_id = ${x.serviceId} and vehicle_type_id = ${x.typeId}`;
    else await tx`insert into service_prices(company_id, service_id, vehicle_type_id, price, duration_min) values (${m.companyId}, ${x.serviceId}, ${x.typeId}, ${x.price}, ${x.duration})
      on conflict (company_id, service_id, vehicle_type_id) do update set price = excluded.price, duration_min = excluded.duration_min`;
  }
});
company("PUT", "/settings/schemes", "settings.write", async ({ tx, m, body }) => {
  const b = parse(z.object({ items: listOf({ name, percentBp: bp, shiftRate: money, rates: z.record(id, bp).default({}) }) }), body);
  for (const x of b.items) {
    let sid = x.id;
    if (sid) {
      const r = await tx`update pay_schemes set name = ${x.name}, percent_bp = ${x.percentBp}, shift_rate = ${x.shiftRate}, active = ${x.active} where id = ${sid}`;
      if (!r.count) fail("not_found", 404);
    } else sid = (await tx`insert into pay_schemes(company_id, name, percent_bp, shift_rate, active) values (${m.companyId}, ${x.name}, ${x.percentBp}, ${x.shiftRate}, ${x.active}) returning id`)[0]!.id as string;
    const ids = Object.keys(x.rates);
    await tx`delete from pay_scheme_rates where scheme_id = ${sid} and not (service_id = any(${ids}))`;
    for (const [service, p] of Object.entries(x.rates))
      await tx`insert into pay_scheme_rates(company_id, scheme_id, service_id, percent_bp) values (${m.companyId}, ${sid}, ${service}, ${p})
        on conflict (company_id, scheme_id, service_id) do update set percent_bp = excluded.percent_bp`;
  }
});
company("PUT", "/settings/logo", "settings.write", async ({ tx, body }) => {
  const b = parse(z.object({ data: z.string().max(400_000).nullable() }), body);
  if (b.data === null) { await tx`update company_settings set logo = null, logo_type = null`; return; }
  const buf = Buffer.from(b.data, "base64");
  // Тип определяем по содержимому, а не по словам клиента. SVG не принимаем: в нём бывают скрипты.
  const type = buf.subarray(0, 4).toString("hex") === "89504e47" ? "image/png" : buf.subarray(0, 3).toString("hex") === "ffd8ff" ? "image/jpeg"
    : buf.subarray(0, 4).toString() === "RIFF" && buf.subarray(8, 12).toString() === "WEBP" ? "image/webp" : null;
  if (!type || buf.length > 300_000) fail("bad_logo");
  await tx`update company_settings set logo = ${buf}, logo_type = ${type}`;
});
company("GET", "/logo", "my.read", async ({ tx }) => {
  const [r] = await tx`select logo, logo_type from company_settings`;
  if (!r?.logo) fail("not_found", 404);
  return new Response(new Uint8Array(r!.logo), { headers: { "Content-Type": r!.logo_type, "Cache-Control": "private, no-cache" } });
});

// ---------- Сотрудники и зарплата ----------
company("GET", "/staff", "staff.read", ({ tx }) => tx`select e.id, e.name, e.phone, e.role, e.branch_id, e.scheme_id, e.active, e.user_id is not null as has_login, s.name as scheme_name, b.name as branch_name,
    coalesce((select sum(p.amount) from payroll_entries p where p.employee_id = e.id), 0)::bigint as balance
  from employees e left join pay_schemes s on s.id = e.scheme_id left join branches b on b.id = e.branch_id order by e.active desc, e.role, e.name`);
company("GET", "/staff/workers", "staff.list", async ({ tx, m, query }) => tx`select e.id, e.name,
    exists (select 1 from payroll_entries p where p.employee_id = e.id and p.kind = 'shift' and p.business_date = app.business_date(now())
      and not exists (select 1 from payroll_entries r where r.reversal_of = p.id)) as present
  from employees e where e.active and e.role = 'washer' and e.branch_id = ${await orders.resolveBranch(tx, m, query.get("branch") && parse(id, query.get("branch")))} order by e.name`);
const employeeBody = z.object({ name, role: z.enum(["owner", "admin", "washer"]), schemeId: id.nullable(), branchId: id.nullable().default(null), active: z.boolean().default(true) });
company("POST", "/staff", "staff.write", async ({ tx, m, body }) => {
  const b = parse(employeeBody, body);
  const branchId = b.role === "owner" ? null : await orders.resolveBranch(tx, m, b.branchId);
  const [r] = await tx`insert into employees(company_id, branch_id, name, role, scheme_id) values (${m.companyId}, ${branchId}, ${b.name}, ${b.role}, ${b.schemeId}) returning id`;
  await tx`select app.check_plan_limits()`;
  return { id: r!.id };
});
company("PUT", "/staff/:id", "staff.write", async ({ tx, m, body, params }) => {
  const b = parse(employeeBody, body);
  if (params.id === m.employeeId && (b.role !== "owner" || !b.active)) fail("cannot_demote_self");
  const branchId = b.role === "owner" ? null : await orders.resolveBranch(tx, m, b.branchId);
  const [was] = await tx`select active from employees where id = ${params.id!} for update`;
  if (!was) fail("not_found", 404);
  const r = await tx`update employees set name = ${b.name}, role = ${b.role}, scheme_id = ${b.schemeId}, branch_id = ${branchId}, active = ${b.active} where id = ${params.id!}`;
  if (!r.count) fail("not_found", 404);
  if (b.active && !was!.active) await tx`select app.check_plan_limits()`;
  if (!b.active) await tx`select app.employee_sessions_drop(${params.id!})`;
});
company("POST", "/staff/:id/login", "staff.write", async ({ tx, body, params }) => {
  const b = parse(z.object({ phone: z.string().max(40) }), body);
  const phone = phoneOf(b.phone);
  const password = auth.tempPassword();
  await tx`select app.employee_login_create(${params.id!}, ${phone}, ${await auth.hashPassword(password)})`;
  return { phone, password };
});
company("POST", "/staff/:id/reset", "staff.write", async ({ tx, params }) => {
  const password = auth.tempPassword();
  await tx`select app.employee_password_reset(${params.id!}, ${await auth.hashPassword(password)})`;
  return { password };
});
const ledger = (tx: Tx, employeeId: string, from: string, to: string) => tx`select p.id, p.kind, p.amount, p.reason, p.business_date, p.created_at, p.order_id, o.no as order_no, src.kind as reversed_kind,
    exists (select 1 from payroll_entries r where r.reversal_of = p.id) as reversed
  from payroll_entries p left join orders o on o.id = p.order_id left join payroll_entries src on src.id = p.reversal_of
  where p.employee_id = ${employeeId} and p.business_date between ${from} and ${to} order by p.created_at desc`;
const period = async (tx: Tx, q: URLSearchParams) => {
  const [t] = await tx`select app.business_date(now()) as today, date_trunc('month', app.business_date(now()))::date as month`;
  return { today: t!.today as string, from: parse(date, q.get("from") ?? t!.month), to: parse(date, q.get("to") ?? t!.today) };
};
company("GET", "/staff/:id", "staff.read", async ({ tx, params, query }) => {
  const [e] = await tx`select e.id, e.name, e.phone, e.role, e.branch_id, e.scheme_id, e.active, e.user_id is not null as has_login,
    coalesce((select sum(p.amount) from payroll_entries p where p.employee_id = e.id), 0)::bigint as balance from employees e where e.id = ${params.id!}`;
  if (!e) fail("not_found", 404);
  const p = await period(tx, query);
  return { ...e!, ...p, entries: await ledger(tx, params.id!, p.from, p.to) };
});
company("POST", "/staff/:id/payroll", "cash.write", async ({ tx, m, s, body, params }) => {
  const b = parse(z.object({ fromCash: z.boolean().default(false), requestId: id, kind: z.enum(["bonus", "fine", "advance", "payout"]), amount: money.refine((v) => v > 0), reason: z.string().trim().max(300).default("") }), body);
  if ((b.kind === "bonus" || b.kind === "fine") && !b.reason) fail("reason_required");
  // Администратор может только выдать аванс из кассы своей смены.
  if (m.role !== "owner" && (b.kind !== "advance" || !b.fromCash)) fail("forbidden", 403);
  const [e] = await tx`select id, name, branch_id from employees where id = ${params.id!} ${m.branchId ? tx`and branch_id = ${m.branchId}` : tx``} for update`;
  if (!e) fail("not_found", 404);
  if ((await tx`select 1 from payroll_entries where request_id = ${b.requestId}`).length) return;
  const branchId = e!.branch_id ?? (await orders.resolveBranch(tx, m, null));
  await tx`insert into payroll_entries(company_id, branch_id, employee_id, request_id, kind, amount, reason, business_date, created_by)
    values (${m.companyId}, ${branchId}, ${e!.id}, ${b.requestId}, ${b.kind}, ${b.kind === "bonus" ? b.amount : -b.amount}, ${b.reason}, app.business_date(now()), ${s.userId})`;
  if (b.fromCash && (b.kind === "advance" || b.kind === "payout")) await cash.payrollFromCash(tx, m, s.userId, branchId, b.requestId, -b.amount, `${e!.name}${b.reason ? `: ${b.reason}` : ""}`);
});
company("POST", "/payroll/:id/reverse", "payroll.write", async ({ tx, m, s, body, params }) => {
  const b = parse(z.object({ reason: z.string().trim().min(1).max(300) }), body);
  const [p] = await tx`select * from payroll_entries where id = ${params.id!}`;
  if (!p) fail("not_found", 404);
  // Начисление за заказ меняется только вместе с самим заказом, выход на смену — отметкой.
  if (!["bonus", "fine", "advance", "payout"].includes(p!.kind)) fail("not_reversible", 409);
  await tx`insert into payroll_entries(company_id, branch_id, employee_id, kind, amount, reversal_of, reason, business_date, created_by)
    values (${m.companyId}, ${p!.branch_id}, ${p!.employee_id}, 'reversal', ${-p!.amount}, ${p!.id}, ${b.reason}, app.business_date(now()), ${s.userId})`;
  await cash.reverseLinkedCash(tx, m, s.userId, "payroll_entry_id", p!.id, b.reason);
});
// ---------- Клиенты: поиск при оформлении ----------
company("GET", "/clients/search", "clients.read", async ({ tx, query }) => {
  const q = (query.get("q") ?? "").slice(0, 40);
  const plate = normalizePlate(q).replace(/[%_\\]/g, "");
  const digits = q.replace(/\D/g, "").replace(/^8(?=\d{4,})/, "");
  if (plate.length < 3) return [];
  return tx`select c.id, c.name, c.phone, v.id as vehicle_id, v.plate, v.vehicle_type_id,
      exists (select 1 from consents k where k.client_id = c.id and k.kind = 'processing' and k.withdrawn_at is null) as consent,
      (select max(o.created_at) from orders o where o.client_id = c.id) as last_visit
    from clients c left join vehicles v on v.client_id = c.id
    where c.erased_at is null and (v.plate like ${`%${plate}%`} or ${digits.length >= 4 ? tx`c.phone like ${`%${digits}%`}` : tx`false`}) order by last_visit desc nulls last limit 8`;
});

// ---------- Заказы ----------
const full = (c: CompanyCtx, orderId: string) => orders.getOrder(c.tx, c.m, orderId);
const branchFilter = (m: auth.Member, q: URLSearchParams) => m.branchId ?? (q.get("branch") ? parse(id, q.get("branch")) : null);
company("GET", "/board", "orders.read", async ({ tx, m, query }) => orders.board(tx, m, await orders.resolveBranch(tx, m, query.get("branch") && parse(id, query.get("branch")))));
company("GET", "/orders", "orders.read", ({ tx, m, query }) => orders.listOrders(tx, branchFilter(m, query), {
  date: query.get("date") ? parse(date, query.get("date")) : undefined, debt: query.get("debt") === "1", q: query.get("q")?.slice(0, 40).trim() || undefined,
}));
company("POST", "/orders", "orders.write", async (c) => full(c, await orders.createOrder(c.tx, c.m, c.s.userId, parse(orders.createInput, c.body))));
company("GET", "/orders/:id", "orders.read", (c) => full(c, c.params.id!));
company("PUT", "/orders/:id", "orders.write", async (c) => { await orders.editOrder(c.tx, c.m, c.s.userId, c.params.id!, parse(orders.editInput, c.body)); return full(c, c.params.id!); });
company("POST", "/orders/:id/status", "orders.write", async (c) => { await orders.setStatus(c.tx, c.m, c.s.userId, c.params.id!, parse(orders.statusInput, c.body)); return full(c, c.params.id!); });
company("POST", "/orders/:id/payments", "payments.write", async (c) => { await orders.addPayments(c.tx, c.m, c.s.userId, c.params.id!, parse(orders.payInput, c.body)); return full(c, c.params.id!); });
company("POST", "/orders/:id/refund", "payments.write", async (c) => { await orders.addRefund(c.tx, c.m, c.s.userId, c.params.id!, parse(orders.refundInput, c.body)); return full(c, c.params.id!); });
company("POST", "/payments/:id/reverse", "payments.write", async (c) => full(c, await orders.reversePayment(c.tx, c.m, c.s.userId, c.params.id!, parse(orders.reverseInput, c.body))));

// ---------- Брони ----------
company("GET", "/bookings", "bookings.write", async ({ tx, m, query }) => {
  const p = await period(tx, query);
  return bookings.list(tx, await orders.resolveBranch(tx, m, null), p.from, p.to);
}, "bookings");
company("POST", "/bookings", "bookings.write", async (c) => bookings.create(c.tx, c.m, c.s.userId, parse(bookings.createInput, c.body)), "bookings");
company("PUT", "/bookings/:id", "bookings.write", async (c) => bookings.edit(c.tx, c.m, c.params.id!, parse(bookings.editInput, c.body)), "bookings");
company("POST", "/bookings/:id/status", "bookings.write", async (c) => bookings.setStatus(c.tx, c.m, c.params.id!, parse(bookings.statusInput, c.body)), "bookings");
company("POST", "/bookings/:id/order", "bookings.write", async (c) => ({ id: await bookings.toOrder(c.tx, c.m, c.s.userId, c.params.id!, parse(bookings.orderInput, c.body)) }), "bookings");

// ---------- Карточки клиентов ----------
company("GET", "/clients", "clients.read", ({ tx, query }) => clients.list(tx, parse(clients.filterInput, Object.fromEntries(query))));
company("GET", "/clients/:id", "clients.read", ({ tx, params }) => clients.get(tx, params.id!));
company("PUT", "/clients/:id", "clients.write", ({ tx, params, body }) => clients.update(tx, params.id!, parse(clients.updateInput, body)));
company("POST", "/clients/:id/vehicles", "clients.write", ({ tx, m, params, body }) => clients.addVehicle(tx, m, params.id!, parse(clients.vehicleInput, body)));
company("POST", "/clients/:id/marketing", "clients.write", ({ tx, m, s, params, body }) => clients.setMarketing(tx, m, s.userId, params.id!, parse(z.object({ given: z.boolean() }), body).given));
company("POST", "/clients/:id/link", "clients.write", ({ tx, m, params }) => clients.createLink(tx, m, params.id!));
company("POST", "/clients/:id/erase", "clients.erase", async ({ tx, params }) => { await tx`select app.client_erase(${params.id!})`; });
company("GET", "/clients/export", "clients.export", async ({ tx, m, s }) => {
  const rows = await clients.list(tx, {}, 50000);
  await tx`select app.log_export('clients', ${tx.json({ rows: rows.length })})`;
  return workbook(clientSheet(rows, s.locale, m.timezone), "clients.xlsx");
});
company("GET", "/templates", "clients.write", ({ tx }) => messages.templates(tx));
company("POST", "/clients/:id/message", "clients.write", ({ tx, m, s, params, body }) => messages.send(tx, m, s.userId, params.id!, parse(messages.sendInput, body)));
add("POST", "/public/consent", async (c) => ({ data: await clients.publicGet(parse(clients.tokenInput, c.body).token) }));
add("POST", "/public/consent/set", async (c) => { const b = parse(clients.publicSetInput, c.body); await clients.publicSet(b); return { data: await clients.publicGet(b.token) }; });

// ---------- График и выходы ----------
company("GET", "/shifts", "schedule.write", async ({ tx, m, query }) => {
  const p = await period(tx, query);
  return { today: p.today, ...(await shifts.list(tx, await orders.resolveBranch(tx, m, null), p.from, p.to)) };
}, "schedule");
company("PUT", "/shifts", "schedule.write", ({ tx, m, body }) => shifts.plan(tx, m, parse(shifts.planInput, body)), "schedule");
company("POST", "/shifts/copy", "schedule.write", ({ tx, m, body }) => shifts.copyWeek(tx, m, parse(z.object({ from: date, to: date }), body)), "schedule");
company("GET", "/attendance", "staff.list", ({ tx, m }) => shifts.today(tx, m));
company("POST", "/attendance", "attendance.write", ({ tx, m, s, body }) => shifts.attend(tx, m, s.userId, parse(z.object({ employeeId: id, present: z.boolean() }), body)));
company("POST", "/attendance/out", "attendance.write", ({ tx, m, body }) => shifts.checkOut(tx, m, parse(z.object({ employeeId: id }), body).employeeId));

// ---------- Касса ----------
company("GET", "/cash", "cash.write", async ({ tx, m }) => cash.current(tx, m, await orders.resolveBranch(tx, m, null)), "cash");
company("GET", "/cash/history", "cash.write", ({ tx, m, s }) => cash.history(tx, m, s.userId), "cash");
company("POST", "/cash/open", "cash.write", async ({ tx, m, s, body }) => cash.open(tx, m, s.userId, await orders.resolveBranch(tx, m, null), parse(z.object({ amount: money }), body).amount), "cash");
company("POST", "/cash/move", "cash.write", async ({ tx, m, s, body }) => cash.move(tx, m, s.userId, await orders.resolveBranch(tx, m, null), parse(cash.moveInput, body)), "cash");
company("POST", "/cash/move/:id/reverse", "cash.write", async ({ tx, m, s, params, body }) => cash.reverseMove(tx, m, s.userId, params.id!, parse(z.object({ reason: z.string().trim().min(1).max(300) }), body).reason), "cash");
company("POST", "/cash/:id/close", "cash.write", async ({ tx, m, s, params, body }) => cash.close(tx, m, s.userId, params.id!, parse(z.object({ counted: money, note: z.string().trim().max(300).default("") }), body)), "cash");

// ---------- Расходы и аналитика ----------
company("GET", "/expenses", "expenses.write", async ({ tx, m, s, query }) => {
  const p = await period(tx, query);
  return { ...p, items: await expenses.list(tx, m, s.userId, { ...p, branchId: branchFilter(m, query) }) };
});
company("POST", "/expenses", "expenses.write", ({ tx, m, s, body }) => expenses.create(tx, m, s.userId, parse(expenses.input, body)));
company("POST", "/expenses/:id/reverse", "expenses.write", ({ tx, m, s, params, body }) => expenses.reverse(tx, m, s.userId, params.id!, parse(z.object({ reason: z.string().trim().min(1).max(300) }), body).reason));
company("GET", "/analytics", "analytics.read", async ({ tx, m, query }) => {
  const p = await period(tx, query);
  return { today: p.today, ...(await analytics.report(tx, { from: p.from, to: p.to, branchId: branchFilter(m, query) })) };
});
company("GET", "/analytics/export", "analytics.read", async ({ tx, m, s, query }) => {
  const { from, to } = await period(tx, query), p = { from, to, branchId: branchFilter(m, query) };
  const r = await analytics.report(tx, p);
  await tx`select app.log_export('analytics', ${tx.json({ from, to })})`;
  return workbook(reportSheets(r, await analytics.exportOrders(tx, p), await analytics.exportExpenses(tx, p), s.locale), `report_${from}_${to}.xlsx`);
});

// ---------- Отчёт, мойщик, журнал ----------
company("GET", "/report/day", "report.read", async ({ tx, m, query }) => {
  const { today } = await period(tx, new URLSearchParams());
  return orders.dayReport(tx, m, branchFilter(m, query), query.get("date") ? parse(date, query.get("date")) : today);
});
company("GET", "/my", "my.read", async ({ tx, m, query }) => {
  const p = await period(tx, query);
  const [b] = await tx`select coalesce(sum(amount), 0)::bigint as balance, coalesce(sum(amount) filter (where business_date = ${p.today}), 0)::bigint as today_amount from payroll_entries where employee_id = ${m.employeeId}`;
  return {
    ...p, balance: b!.balance, todayAmount: b!.today_amount,
    // Мойщик не получает телефон клиента и сумму заказа.
    cars: await tx`select o.id, o.no, o.status, o.vehicle_type_name, v.plate, bx.name as box, case when o.status = 'ready' then w.pay_amount end as pay,
        (select jsonb_agg(jsonb_build_object('name', i.name, 'nameKk', i.name_kk) order by i.sort) from order_items i where i.order_id = o.id) as items
      from order_workers w join orders o on o.id = w.order_id left join vehicles v on v.id = o.vehicle_id left join boxes bx on bx.id = o.box_id
      where w.employee_id = ${m.employeeId} and (o.status in ('queued','washing') or (o.status = 'ready' and o.business_date = ${p.today})) order by o.status = 'ready', o.created_at`,
    entries: await ledger(tx, m.employeeId, p.from, p.to),
    shifts: m.modules.schedule ? await tx`select date, to_char(start_time, 'HH24:MI') as start, to_char(end_time, 'HH24:MI') as "end", check_in_at, check_out_at from work_shifts
      where employee_id = ${m.employeeId} and date between ${p.today}::date - 1 and ${p.today}::date + 13 order by date` : [],
  };
});
company("GET", "/audit", "audit.read", async ({ tx, query }) => {
  const before = Number(query.get("before")) || Number.MAX_SAFE_INTEGER;
  const entity = query.get("entity");
  return tx`select a.id, a.at, a.entity, a.entity_id, a.action, a.old, a.new, a.reason, u.name as by from audit_log a left join app.user_names() u on u.id = a.user_id
    where a.id < ${before} ${entity ? tx`and a.entity = ${entity}` : tx``} order by a.id desc limit 100`;
});

// ---------- Обработка запроса ----------
const DB_CODES: Record<string, [number, string]> = {
  unauthorized: [401, "unauthorized"], forbidden: [403, "forbidden"], not_found: [404, "not_found"],
  phone_taken: [409, "phone_taken"], login_exists: [409, "login_exists"], reset_by_platform: [409, "reset_by_platform"], client_busy: [409, "client_busy"], plan_branches: [409, "plan_branches"], plan_employees: [409, "plan_employees"], payment_not_last: [409, "payment_not_last"], cash_shift_closed: [409, "cash_shift_closed"],
};
function toApiError(e: unknown): ApiError {
  if (e instanceof ApiError) return e;
  const pg = e as { code?: string; message?: string; constraint_name?: string };
  if (pg.code === "P0001" && DB_CODES[pg.message ?? ""]) return new ApiError(...DB_CODES[pg.message!]!);
  if (pg.code === "23505") return pg.constraint_name === "one_washing_per_box" ? new ApiError(409, "box_busy") : pg.constraint_name === "one_open_cash_shift" ? new ApiError(409, "cash_already_open")
    : pg.constraint_name?.includes("reversal_of") ? new ApiError(409, "already_reversed") : new ApiError(409, "conflict");
  if (pg.code === "23P01") return new ApiError(409, "slot_taken");
  if (pg.code === "23503") return new ApiError(404, "not_found");
  if (pg.code === "23514") return new ApiError(400, "bad_request");
  console.error(e);
  return new ApiError(500, "server_error");
}

export async function handle(req: Request): Promise<Response> {
  const headers: Record<string, string> = { "Cache-Control": "no-store" };
  try {
    const url = new URL(req.url);
    const path = url.pathname.replace(/^\/api/, "");
    let body: unknown;
    if (req.method !== "GET") {
      // Защита от подделки запроса с чужого сайта, в дополнение к SameSite=Lax.
      const origin = req.headers.get("origin");
      if (origin && new URL(origin).host !== req.headers.get("host")) fail("bad_origin", 403);
      const text = await req.text();
      if (text.length > 500_000) fail("too_large", 413);
      try { body = text ? JSON.parse(text) : {}; } catch { fail("bad_request"); }
    }
    const token = req.headers.get("cookie")?.match(new RegExp(`(?:^|; )${auth.COOKIE}=([\\w-]+)`))?.[1];
    // Последний адрес в X-Forwarded-For дописывает наш прокси, остальные клиент мог придумать.
    const ip = req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "direct";
    for (const r of routes) {
      const hit = r.method === req.method && r.re.exec(path);
      if (!hit) continue;
      const params = Object.fromEntries(r.keys.map((k, i) => [k, hit[i + 1]!]));
      const res = await r.run({ params, query: url.searchParams, body, ip, token });
      if (res.raw) return res.raw;
      if (res.cookie !== undefined) {
        const secure = process.env.INSECURE_COOKIE === "1" ? "" : " Secure;";
        headers["Set-Cookie"] = `${auth.COOKIE}=${res.cookie ?? ""}; Path=/; HttpOnly;${secure} SameSite=Lax; Max-Age=${res.cookie ? auth.SESSION_DAYS * 86400 : 0}`;
      }
      return Response.json(res.data ?? {}, { headers });
    }
    return fail("not_found", 404);
  } catch (e) {
    const err = toApiError(e);
    return Response.json({ error: err.code, details: err.details }, { status: err.status, headers });
  }
}
export type { Role };
