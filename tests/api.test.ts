import { beforeAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import { Client, makeCompany, platform, resetDb, staff, uuid } from "./helpers";

let p: Client, A: Awaited<ReturnType<typeof makeCompany>>, B: typeof A;
let w1: string, w2: string, washer: Client, admin: Client, type: string, body: string, cash: string, kaspi: string, orderA: any;
const T = 100;

const order = (over: object = {}) => ({ requestId: uuid(), vehicleTypeId: type, serviceIds: [body], ...over });
const get = (o: any, k: string) => o.settings[k];

beforeAll(async () => {
  await resetDb();
  p = await platform();
  A = await makeCompany(p, "А", "+77010000001");
  B = await makeCompany(p, "Б", "+77010000002");
  type = get(A, "types")[0].id;
  body = get(A, "services").find((s: any) => s.name === "Кузов").id;
  cash = get(A, "methods")[0].id; kaspi = get(A, "methods")[1].id;
  await A.owner.ok("PUT", "/settings/prices", { items: [{ serviceId: body, typeId: type, price: 5000 * T, duration: 30 }] });
  await A.owner.ok("PUT", "/settings/schemes", { items: [{ name: "30", percentBp: 3000, shiftRate: 0 }, { name: "40", percentBp: 4000, shiftRate: 3000 * T }] });
  const schemes = (await A.owner.ok("GET", "/settings")).schemes;
  const x = await staff(A.owner, "Мойщик 30", "washer", schemes.find((s: any) => s.name === "30").id, "+77010000011");
  w1 = x.id; washer = x.client;
  w2 = (await staff(A.owner, "Мойщик 40", "washer", schemes.find((s: any) => s.name === "40").id)).id;
  admin = (await staff(A.owner, "Админ", "admin", null, "+77010000012")).client;
  await admin.ok("POST", "/cash/open", { amount: 10000 * T });
});

describe("главная проверка: 5000, скидка 500, 30% и 40%", () => {
  it("даёт 675 и 900, остаток 2925", async () => {
    let o = await admin.ok("POST", "/orders", order({
      discount: { mode: "sum", value: 500 * T }, discountReason: "Постоянный клиент", workers: [{ employeeId: w1 }, { employeeId: w2 }],
      client: { name: "Айдар", phone: "8 701 555 44 33", plate: "123 авс 02", consent: true },
    }));
    expect(o).toMatchObject({ subtotal: 500000, discount: 50000, total: 450000, status: "queued", plate: "123ABC02" });
    expect(o.wages).toBeUndefined();
    await admin.ok("POST", `/orders/${o.id}/status`, { status: "ready" });
    o = orderA = await A.owner.ok("GET", `/orders/${o.id}`);
    expect(o.workers.map((w: any) => w.pay_amount)).toEqual([67500, 90000]);
    expect(o.remainder).toBe(292500);
  });
  it("выручка, полученные деньги и долг считаются раздельно", async () => {
    await admin.ok("POST", `/orders/${orderA.id}/payments`, { parts: [{ requestId: uuid(), methodId: cash, amount: 1000 * T }, { requestId: uuid(), methodId: kaspi, amount: 1500 * T }] });
    const r = await A.owner.ok("GET", "/report/day");
    expect(r).toMatchObject({ cars: 1, revenue: 450000, received: 250000, dayDebt: 200000, allDebt: 200000, wages: 157500, remainder: 292500, average: 450000 });
    expect(r.services[0].amount).toBe(450000);
    const a = await admin.ok("GET", "/report/day");
    expect(a.wages).toBeUndefined(); expect(a.staff).toBeUndefined();
  });
  it("новые цены и схемы не меняют прошлый заказ", async () => {
    await A.owner.ok("PUT", "/settings/prices", { items: [{ serviceId: body, typeId: type, price: 9000 * T, duration: 30 }] });
    const schemes = (await A.owner.ok("GET", "/settings")).schemes.filter((s: any) => ["30", "40"].includes(s.name));
    await A.owner.ok("PUT", "/settings/schemes", { items: schemes.map((s: any) => ({ id: s.id, name: s.name, percentBp: 9000, shiftRate: s.shift_rate })) });
    await A.owner.ok("PUT", "/settings/rules", { payBase: "before", maxDiscountBp: 1000, washerAccess: true });
    // Правка комментария владельцем пересчитывает заказ по старым условиям.
    await A.owner.ok("PUT", `/orders/${orderA.id}`, { ...order(), discount: { mode: "sum", value: 50000 }, discountReason: "x", workers: [{ employeeId: w1 }, { employeeId: w2 }], comment: "правка", reason: "Проверка" });
    const o = await A.owner.ok("GET", `/orders/${orderA.id}`);
    expect(o).toMatchObject({ total: 450000, wages: 157500, remainder: 292500, comment: "правка" });
    expect((await A.owner.ok("GET", "/report/day")).wages).toBe(157500);
    await A.owner.ok("PUT", "/settings/schemes", { items: schemes.map((s: any) => ({ id: s.id, name: s.name, percentBp: s.percent_bp, shiftRate: s.shift_rate })) });
    await A.owner.ok("PUT", "/settings/prices", { items: [{ serviceId: body, typeId: type, price: 5000 * T, duration: 30 }] });
    await A.owner.ok("PUT", "/settings/rules", { payBase: "after", maxDiscountBp: 1000, washerAccess: true });
  });
});

describe("изоляция компаний", () => {
  it("компания Б не видит и не меняет данные компании А через API", async () => {
    const paid = (await A.owner.ok("GET", `/orders/${orderA.id}`)).payments[0].id;
    const calls: [string, string, unknown?][] = [
      ["GET", `/orders/${orderA.id}`], ["POST", `/orders/${orderA.id}/status`, { status: "cancelled", reason: "x" }],
      ["PUT", `/orders/${orderA.id}`, { ...order(), reason: "x" }],
      ["POST", `/orders/${orderA.id}/payments`, { parts: [{ requestId: uuid(), methodId: cash, amount: 100 }] }],
      ["POST", `/payments/${paid}/reverse`, { requestId: uuid(), reason: "x" }],
      ["GET", `/staff/${w1}`], ["PUT", `/staff/${w1}`, { name: "x", role: "washer", schemeId: null }],
      ["POST", `/staff/${w1}/reset`], ["POST", `/staff/${w1}/payroll`, { requestId: uuid(), kind: "payout", amount: 100 }],
    ];
    for (const [m, path, b] of calls) expect((await B.owner.call(m, path, b)).status, `${m} ${path}`).toBe(404);
    expect(await B.owner.ok("GET", "/orders")).toEqual([]);
    expect(await B.owner.ok("GET", "/clients/search?q=123ABC")).toEqual([]);
    expect((await B.owner.ok("GET", "/orders?branch=" + get(A, "branches")[0].id))).toEqual([]);
    expect((await B.owner.call("POST", "/me/company", { companyId: A.id })).status).toBe(404);
  });
  it("в заказ Б нельзя подставить услугу, мойщика, бокс или филиал А", async () => {
    const t = get(B, "types")[0].id, s = get(B, "services")[0].id;
    const base = { requestId: uuid(), vehicleTypeId: t, serviceIds: [s] };
    for (const bad of [{ serviceIds: [body] }, { vehicleTypeId: type }, { workers: [{ employeeId: w1 }] }, { boxId: get(A, "boxes")[0].id }, { branchId: get(A, "branches")[0].id }])
      expect((await B.owner.call("POST", "/orders", { ...base, ...bad })).status).toBeGreaterThanOrEqual(400);
    expect((await B.owner.call("PUT", "/settings/prices", { items: [{ serviceId: body, typeId: type, price: 100, duration: 1 }] })).status).toBe(404);
  });
  it("прямой запрос к базе под ролью приложения не отдаёт чужое", async () => {
    const sql = postgres(process.env.TEST_DATABASE_URL!, { max: 1 });
    const tables = await sql`select c.relname as t, c.relrowsecurity as rls from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname <> 'schema_migrations'`;
    expect(tables.length).toBeGreaterThan(20);
    for (const { t, rls } of tables) {
      expect(rls, t).toBe(true);
      const rows = await sql.unsafe(`select 1 from ${t} limit 1`).catch((e) => { expect(e.code).toBe("42501"); return []; });
      expect(rows.length, `${t} без компании`).toBe(0);
    }
    await sql.begin(async (tx) => {
      await tx`select set_config('app.company_id', ${B.id}, true)`;
      const cols = await tx`select table_name as t from information_schema.columns where table_schema = 'public' and column_name = 'company_id'`;
      for (const { t } of cols) {
        const [r] = await tx.unsafe(`select count(*)::int as n from ${t} where company_id = '${A.id}'`);
        expect(r!.n, t).toBe(0);
      }
      expect((await tx`update orders set comment = 'x' where id = ${orderA.id}`).count).toBe(0);
    });
    await expect(sql.begin(async (tx) => {
      await tx`select set_config('app.company_id', ${B.id}, true)`;
      await tx`insert into clients(company_id, name) values (${A.id}, 'чужой')`;
    })).rejects.toThrow(/row-level security/);
    await sql.end();
  });
  it("финансовые записи нельзя изменить или удалить даже из приложения", async () => {
    const sql = postgres(process.env.TEST_DATABASE_URL!, { max: 1 });
    for (const q of ["delete from payments", "update payments set amount = 1", "delete from payroll_entries", "update payroll_entries set amount = 1", "delete from audit_log", "update audit_log set reason = ''", "insert into audit_log(company_id, entity, action) values (gen_random_uuid(), 'x', 'x')", "delete from orders", "select * from users", "select * from sessions"])
      await expect(sql.unsafe(q), q).rejects.toThrow(/permission denied/);
    await sql.end();
  });
});

describe("права", () => {
  it("администратор не даёт скидку выше лимита и не правит готовый заказ", async () => {
    expect((await admin.call("POST", "/orders", order({ discount: { mode: "sum", value: 501 * T }, discountReason: "x" }))).data.error).toBe("discount_over_limit");
    expect((await admin.call("POST", "/orders", order({ discount: { mode: "percent", value: 1000 } }))).data.error).toBe("discount_reason_required");
    expect((await admin.call("PUT", `/orders/${orderA.id}`, { ...order(), reason: "x" })).data.error).toBe("order_closed");
    for (const path of ["/staff", "/audit", `/staff/${w1}`]) expect((await admin.call("GET", path)).status).toBe(403);
    expect((await admin.call("PUT", "/settings/rules", { payBase: "after", maxDiscountBp: 10000, washerAccess: true })).status).toBe(403);
    expect((await admin.ok("GET", "/settings")).schemes).toBeUndefined();
  });
  it("мойщик видит только свои машины и заработок", async () => {
    for (const path of ["/orders", "/board", "/settings", "/report/day", "/staff", "/clients/search?q=123", `/orders/${orderA.id}`]) expect((await washer.call("GET", path)).status, path).toBe(403);
    const my = await washer.ok("GET", "/my");
    expect(my.balance).toBe(67500);
    expect(my.cars[0]).toMatchObject({ plate: "123ABC02", pay: 67500 });
    expect(JSON.stringify(my)).not.toMatch(/7015554433|450000|90000/);
  });
  it("владелец автомойки не управляет платформой, платформа не видит заказы", async () => {
    expect((await A.owner.call("GET", "/platform/companies")).status).toBe(403);
    expect((await A.owner.call("POST", `/platform/companies/${B.id}/status`, { status: "blocked", reason: "x" })).status).toBe(403);
    expect((await p.call("GET", "/orders")).status).toBe(403);
  });
  it("отключённый сотрудник сразу теряет доступ", async () => {
    const e = await staff(A.owner, "Временный", "admin", null, "+77010000013");
    await e.client.ok("GET", "/board");
    await A.owner.ok("PUT", `/staff/${e.id}`, { name: "Временный", role: "admin", schemeId: null, active: false });
    expect((await e.client.call("GET", "/board")).status).toBeGreaterThanOrEqual(401);
  });
  it("заблокированная компания: владелец читает, но не меняет; данные на месте", async () => {
    await p.ok("POST", `/platform/companies/${A.id}/status`, { status: "blocked", reason: "Неоплата" });
    expect((await admin.call("GET", "/board")).status).toBe(402);
    expect((await A.owner.call("POST", "/orders", order())).status).toBe(402);
    expect((await A.owner.ok("GET", "/orders")).length).toBeGreaterThan(0);
    await p.ok("POST", `/platform/companies/${A.id}/status`, { status: "active" });
    await admin.ok("GET", "/board");
  });
});

describe("вход", () => {
  it("после 5 ошибок вход закрывается даже с верным паролем", async () => {
    const c = new Client();
    for (let i = 0; i < 5; i++) expect((await c.call("POST", "/login", { phone: "+77010000002", password: "wrong" })).status).toBe(401);
    expect((await c.call("POST", "/login", { phone: "+77010000002", password: "wrong" })).status).toBe(429);
  });
  it("временный пароль нужно сменить до начала работы", async () => {
    const { id } = await A.owner.ok("POST", "/staff", { name: "Новый", role: "admin", schemeId: null });
    const { password } = await A.owner.ok("POST", `/staff/${id}/login`, { phone: "+77010000014" });
    const c = new Client();
    await c.ok("POST", "/login", { phone: "+77010000014", password });
    expect((await c.call("GET", "/board")).data.error).toBe("password_change_required");
  });
  it("чужой телефон нельзя присвоить сотруднику", async () => {
    const { id } = await A.owner.ok("POST", "/staff", { name: "Чужой", role: "washer", schemeId: null });
    expect((await A.owner.call("POST", `/staff/${id}/login`, { phone: "+77010000002" })).data.error).toBe("phone_taken");
  });
  it("запрос с чужого сайта отклоняется", async () => {
    expect((await A.owner.call("POST", "/orders", order(), { origin: "https://evil.example" })).data.error).toBe("bad_origin");
    expect((await new Client().call("GET", "/orders")).status).toBe(401);
  });
});

describe("заказы и деньги", () => {
  it("повтор запроса не создаёт дубль, даже одновременно", async () => {
    const o = order();
    const r = await Promise.all([1, 2, 3].map(() => admin.ok("POST", "/orders", o)));
    expect(new Set(r.map((x) => x.id)).size).toBe(1);
    const nos = await Promise.all([1, 2, 3, 4].map(() => admin.ok("POST", "/orders", order())));
    expect(new Set(nos.map((x) => x.no)).size).toBe(4);
  });
  it("клиент без согласия не сохраняется, заказ без данных клиента оформляется", async () => {
    expect((await admin.call("POST", "/orders", order({ client: { plate: "777XYZ01" } }))).data.error).toBe("consent_required");
    expect((await admin.ok("POST", "/orders", order())).client_id).toBeNull();
    // Известный клиент находится, согласие второй раз не нужно.
    expect((await admin.ok("POST", "/orders", order({ client: { plate: "123АВС02" } }))).client_phone).toBe("+77015554433");
    expect((await admin.ok("GET", "/clients/search?q=5554433")).length).toBe(1);
  });
  it("в одном боксе моется одна машина", async () => {
    const boxId = get(A, "boxes")[0].id;
    await admin.ok("POST", "/orders", order({ boxId, start: true }));
    expect((await admin.call("POST", "/orders", order({ boxId, start: true }))).data.error).toBe("box_busy");
  });
  it("переплата невозможна, возврат и отмена платежа остаются в истории", async () => {
    const o = await admin.ok("POST", "/orders", order({ workers: [{ employeeId: w1 }] }));
    const pay = (amount: number) => admin.call("POST", `/orders/${o.id}/payments`, { parts: [{ requestId: uuid(), methodId: cash, amount }] });
    const both = await Promise.all([pay(3000 * T), pay(3000 * T)]);
    expect(both.map((x) => x.status).sort()).toEqual([200, 409]);
    await admin.ok("POST", `/orders/${o.id}/status`, { status: "ready" });
    expect((await A.owner.call("POST", `/orders/${o.id}/status`, { status: "cancelled", reason: "x" })).data.error).toBe("refund_first");
    await admin.ok("POST", `/orders/${o.id}/refund`, { requestId: uuid(), methodId: cash, amount: 1000 * T, reason: "Жалоба" });
    let full = await A.owner.ok("GET", `/orders/${o.id}`);
    expect(full.paid).toBe(200000);
    // Отмена исходного платежа после возврата увела бы оплату в минус.
    const first = full.payments.find((x: any) => x.kind === "payment"), refund = full.payments.find((x: any) => x.kind === "refund");
    expect((await admin.call("POST", `/payments/${first.id}/reverse`, { requestId: uuid(), reason: "x" })).data.error).toBe("refund_over_paid");
    await admin.ok("POST", `/payments/${refund.id}/reverse`, { requestId: uuid(), reason: "Ошибка" });
    await admin.ok("POST", `/payments/${first.id}/reverse`, { requestId: uuid(), reason: "Ошибка" });
    expect((await admin.call("POST", `/payments/${first.id}/reverse`, { requestId: uuid(), reason: "x" })).data.error).toBe("already_reversed");
    const before = (await washer.ok("GET", "/my")).balance;
    await A.owner.ok("POST", `/orders/${o.id}/status`, { status: "cancelled", reason: "Не мыли" });
    expect((await washer.ok("GET", "/my")).balance).toBe(before - 150000);
    full = await A.owner.ok("GET", `/orders/${o.id}`);
    expect(full).toMatchObject({ paid: 0, status: "cancelled" });
    expect(full.payments).toHaveLength(4);
  });
  it("ставка за смену начисляется по отметке и снимается вместе с ней", async () => {
    const bal = async () => (await A.owner.ok("GET", `/staff/${w2}`)).balance;
    const b0 = await bal();
    await Promise.all([1, 2].map(() => admin.ok("POST", "/attendance", { employeeId: w2, present: true })));
    expect(await bal()).toBe(b0 + 300000);
    await admin.ok("POST", "/attendance", { employeeId: w2, present: false });
    expect(await bal()).toBe(b0);
  });
  it("премия, штраф, аванс и выплата меняют остаток, отмена требует причины", async () => {
    const b0 = (await A.owner.ok("GET", `/staff/${w2}`)).balance;
    const put = (kind: string, amount: number, reason = "r") => A.owner.ok("POST", `/staff/${w2}/payroll`, { requestId: uuid(), kind, amount: amount * T, reason });
    await put("bonus", 1000); await put("fine", 200); await put("advance", 300); await put("payout", 100);
    let e = await A.owner.ok("GET", `/staff/${w2}`);
    expect(e.balance).toBe(b0 + 40000);
    const fine = e.entries.find((x: any) => x.kind === "fine");
    expect((await A.owner.call("POST", `/payroll/${fine.id}/reverse`, { reason: "" })).status).toBe(400);
    await A.owner.ok("POST", `/payroll/${fine.id}/reverse`, { reason: "Ошибка" });
    expect((await A.owner.call("POST", `/payroll/${fine.id}/reverse`, { reason: "x" })).data.error).toBe("already_reversed");
    expect((await A.owner.ok("GET", `/staff/${w2}`)).balance).toBe(b0 + 60000);
  });
  it("журнал хранит автора, старое и новое значение", async () => {
    await A.owner.ok("PUT", "/settings/rules", { payBase: "after", maxDiscountBp: 1500, washerAccess: true });
    const [e] = await A.owner.ok("GET", "/audit?entity=company_settings");
    expect(e).toMatchObject({ action: "update", old: { max_discount_bp: 1000 }, new: { max_discount_bp: 1500 }, by: "Владелец А" });
    expect((await B.owner.ok("GET", "/audit")).some((x: any) => JSON.stringify(x).includes(A.id))).toBe(false);
  });
});
