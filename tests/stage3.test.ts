import { beforeAll, describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import postgres from "postgres";
import { previous } from "../src/server/analytics";
import { renderTemplate } from "../src/lib/template";
import { Client, makeCompany, ownerUrl, platform, resetDb, staff, uuid } from "./helpers";

let A: Awaited<ReturnType<typeof makeCompany>>, B: typeof A, admin: Client, washer: Client, order: string, chem: string, today: string, yesterday: string;
const T = 100, id = (list: any[], n: string) => list.find((x) => x.name === n).id as string;
const expense = (over: object = {}) => ({ requestId: uuid(), categoryId: chem, amount: 1000 * T, ...over });
const sum = async (q = "") => (await A.owner.ok("GET", `/analytics?from=${today}&to=${today}${q}`)).total;

beforeAll(async () => {
  await resetDb();
  const p = await platform();
  A = await makeCompany(p, "А", "+77010000001"); B = await makeCompany(p, "Б", "+77010000002");
  const s = A.settings, type = id(s.types, "Легковая"), complex = id(s.services, "Комплекс");
  chem = id(s.categories, "Химия");
  await A.owner.ok("PUT", "/settings/schemes", { items: [{ name: "Процент 40%", percentBp: 4000, shiftRate: 0 }] });
  await A.owner.ok("PUT", "/settings/prices", { items: [{ serviceId: complex, typeId: type, price: 5000 * T, duration: 60 }] });
  const schemes = (await A.owner.ok("GET", "/settings")).schemes;
  const w = await staff(A.owner, "Данияр", "washer", id(schemes, "Процент 30%"), "+77010000011"), r = await staff(A.owner, "Руслан", "washer", id(schemes, "Процент 40%"));
  washer = w.client; admin = (await staff(A.owner, "Админ", "admin", null, "+77010000012")).client;
  await admin.ok("POST", "/cash/open", { amount: 10000 * T });
  // Обязательный пример: 5000 − 500, зарплаты 675 и 900, остаток 2925.
  order = (await A.owner.ok("POST", "/orders", { requestId: uuid(), vehicleTypeId: type, serviceIds: [complex], discount: { mode: "sum", value: 500 * T }, discountReason: "x", workers: [{ employeeId: w.id }, { employeeId: r.id }], client: { name: "=Асель", phone: "87012223344", plate: "555AAA05", consent: true } })).id;
  await A.owner.ok("POST", `/orders/${order}/status`, { status: "ready" });
  await admin.ok("POST", `/orders/${order}/payments`, { parts: [{ requestId: uuid(), methodId: s.methods[0].id, amount: 3000 * T }] });
  await A.owner.ok("POST", `/staff/${w.id}/payroll`, { requestId: uuid(), kind: "advance", amount: 300 * T });
  today = (await A.owner.ok("GET", "/analytics")).today; yesterday = new Date(Date.parse(today) - 864e5).toISOString().slice(0, 10);
});

describe("расходы", () => {
  it("прибыль = выручка − зарплата − расходы, аванс её не меняет", async () => {
    expect(await sum()).toMatchObject({ revenue: 4500 * T, wages: 1575 * T, expenses: 0, profit: 2925 * T, received: 3000 * T, cars: 1, average: 4500 * T });
    const e = expense(); await A.owner.ok("POST", "/expenses", e); await A.owner.ok("POST", "/expenses", e);
    expect(await sum()).toMatchObject({ expenses: 1000 * T, profit: 1925 * T });
  });
  it("администратор платит только из кассы своей смены, отмена возвращает деньги", async () => {
    expect((await admin.call("POST", "/expenses", expense())).status).toBe(403);
    expect((await admin.call("POST", "/expenses", expense({ fromCash: true, amount: 1e8 }))).data.error).toBe("not_enough_cash");
    await admin.ok("POST", "/expenses", expense({ fromCash: true, amount: 700 * T, note: "Шампунь" }));
    expect((await admin.ok("GET", "/cash")).shift).toMatchObject({ expected: 12300 * T });
    const items = (await admin.ok("GET", "/expenses")).items;
    expect(items).toHaveLength(1); expect(items[0]).toMatchObject({ amount: 700 * T, from_cash: true, by: "Админ" });
    await admin.ok("POST", `/expenses/${items[0].id}/reverse`, { reason: "Ошибка" });
    expect((await admin.ok("GET", "/cash")).shift.expected).toBe(13000 * T);
    expect((await admin.call("POST", `/expenses/${items[0].id}/reverse`, { reason: "Ещё раз" })).status).toBe(409);
    expect(await sum()).toMatchObject({ expenses: 1000 * T });
  });
  it("прошлый период: расход и его отмена стоят одной датой; будущая дата запрещена", async () => {
    await A.owner.ok("POST", "/expenses", expense({ date: yesterday, amount: 5000 * T }));
    const r = await A.owner.ok("GET", `/analytics?from=${today}&to=${today}`);
    expect(r.previous).toEqual({ from: yesterday, to: yesterday }); expect(r.before).toMatchObject({ expenses: 5000 * T, profit: -5000 * T });
    const e = (await A.owner.ok("GET", `/expenses?from=${yesterday}&to=${yesterday}`)).items[0];
    await A.owner.ok("POST", `/expenses/${e.id}/reverse`, { reason: "Дубль" });
    expect((await A.owner.ok("GET", `/analytics?from=${today}&to=${today}`)).before.expenses).toBe(0);
    expect((await A.owner.call("POST", "/expenses", expense({ date: "2099-01-01" }))).data.error).toBe("future_date");
  });
  it("чужая компания и мойщик ничего не видят, запись нельзя изменить напрямую", async () => {
    expect((await B.owner.call("POST", "/expenses", expense())).status).toBe(404);
    expect((await B.owner.ok("GET", "/expenses")).items).toEqual([]);
    expect((await B.owner.ok("GET", "/analytics")).total).toMatchObject({ revenue: 0, expenses: 0, profit: 0 });
    for (const c of [admin, washer]) expect((await c.call("GET", "/analytics")).status).toBe(403);
    expect((await washer.call("GET", "/expenses")).status).toBe(403);
    const sql = postgres(process.env.TEST_DATABASE_URL!, { max: 1 });
    await expect(sql`update expenses set amount = 1`).rejects.toThrow(/permission denied/); await expect(sql`delete from expenses`).rejects.toThrow(/permission denied/);
    expect(await sql`select * from expenses`).toHaveLength(0);
    await sql.end();
  });
});

describe("аналитика", () => {
  it("разрезы сходятся с итогами", async () => {
    const r = await A.owner.ok("GET", `/analytics?from=${yesterday}&to=${today}`), add = (l: any[], k = "amount") => l.reduce((x, y) => x + y[k], 0);
    expect(r.days).toHaveLength(2);
    for (const l of [r.services, r.types, r.branches]) expect(add(l)).toBe(r.total.revenue);
    expect(add(r.days, "revenue")).toBe(r.total.revenue); expect(add(r.days, "expenses")).toBe(r.total.expenses); expect(add(r.categories)).toBe(r.total.expenses);
    expect(add(r.methods)).toBe(r.total.received); expect(add(r.hours, "cars")).toBe(r.total.cars);
    expect(r.workers.map((w: any) => [w.name, w.amount])).toEqual([["Руслан", 900 * T], ["Данияр", 675 * T]]);
  });
  it("период сравнения", () => {
    expect(previous("2026-03-01", "2026-03-31")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(previous("2026-02-01", "2026-02-28")).toEqual({ from: "2026-01-01", to: "2026-01-31" });
    expect(previous("2026-12-01", "2026-12-26")).toEqual({ from: "2026-11-01", to: "2026-11-26" });
    expect(previous("2026-12-21", "2026-12-26")).toEqual({ from: "2026-12-14", to: "2026-12-19" });
    expect(previous("2026-12-21", "2026-12-21")).toEqual({ from: "2026-12-20", to: "2026-12-20" });
    expect(previous("2026-12-10", "2026-12-12")).toEqual({ from: "2026-12-07", to: "2026-12-09" });
  });
  it("неверный период отклоняется", async () => {
    expect((await A.owner.call("GET", "/analytics?from=2024-01-01&to=2026-01-01")).data.error).toBe("period_too_long");
    expect((await A.owner.call("GET", "/analytics?from=2026-02-01&to=2026-01-01")).data.error).toBe("bad_period");
  });
});

describe("Excel", () => {
  const open = async (c: Client, path: string) => {
    const r = await c.raw("GET", path); expect(r.status).toBe(200);
    const z = unzipSync(new Uint8Array(await r.arrayBuffer()));
    return Object.entries(z).filter(([k]) => /worksheets\/sheet|sharedStrings|workbook\.xml$/.test(k)).map(([, v]) => strFromU8(v)).join("\n");
  };
  it("отчёт открывается, суммы числами, текст не становится формулой", async () => {
    const x = await open(A.owner, `/analytics/export?from=${today}&to=${today}`);
    expect(x).toContain("Итоги"); expect(x).toContain("Расходы"); expect(x).toMatch(/<v>4500<\/v>/); expect(x).toMatch(/<v>1925<\/v>/); expect(x).toContain("Данияр, Руслан");
    const c = await open(A.owner, "/clients/export");
    expect(c).toContain("=Асель"); expect(c).toContain("+77012223344"); expect(c).not.toContain("<f>");
  });
  it("выгружает только владелец, выгрузка видна в журнале", async () => {
    expect((await admin.call("GET", "/clients/export")).status).toBe(403); expect((await admin.call("GET", "/analytics/export")).status).toBe(403);
    expect(await open(B.owner, "/clients/export")).not.toContain("Асель");
    expect((await A.owner.ok("GET", "/audit?entity=export")).length).toBe(2);
  });
});

describe("WhatsApp", () => {
  let c: any, ready: string, promo: string;
  it("ссылка содержит номер и текст, рассылка только с согласием", async () => {
    [c] = await admin.ok("GET", "/clients"); const t = await admin.ok("GET", "/templates"); ready = id(t, "Машина готова"); promo = id(t, "Давно не виделись");
    const send = (who: Client, templateId: string) => who.call("POST", `/clients/${c.id}/message`, { templateId, text: "Привет & жду?" });
    expect((await send(admin, ready)).data.url).toBe("https://wa.me/77012223344?text=%D0%9F%D1%80%D0%B8%D0%B2%D0%B5%D1%82%20%26%20%D0%B6%D0%B4%D1%83%3F");
    expect((await send(admin, promo)).data.error).toBe("no_marketing_consent");
    await admin.ok("POST", `/clients/${c.id}/marketing`, { given: true }); expect((await send(admin, promo)).status).toBe(200);
    expect((await admin.ok("GET", "/clients?marketing=1"))[0].last_mail).toBeTruthy();
    await admin.ok("POST", `/clients/${c.id}/marketing`, { given: false }); expect((await send(admin, promo)).data.error).toBe("no_marketing_consent");
    expect((await send(B.owner, ready)).status).toBe(404); expect((await send(washer, ready)).status).toBe(403);
    expect((await admin.ok("GET", `/clients/${c.id}`)).messages).toHaveLength(2);
  });
  it("после обезличивания написать нельзя, данных в базе нет", async () => {
    await A.owner.ok("POST", `/clients/${c.id}/erase`);
    expect((await admin.call("POST", `/clients/${c.id}/message`, { templateId: ready, text: "x" })).status).toBe(404);
    const sql = postgres(ownerUrl, { max: 1 });
    for (const t of ["messages", "audit_log", "cash_movements", "expenses"]) expect((await sql.unsafe(`select 1 from ${t} x where x::text ~ '(77012223344|Асель|555AAA05)'`)).length, t).toBe(0);
    await sql.end();
  });
  it("пустые поля шаблона убираются вместе с запятой", () => {
    expect(renderTemplate("Здравствуйте, {имя}! Машина {номер} готова.", { имя: null, номер: "555AAA05" })).toBe("Здравствуйте! Машина 555AAA05 готова.");
    expect(renderTemplate("Здравствуйте, {имя}! Машина {номер} готова.", { имя: "Асель" })).toBe("Здравствуйте, Асель! Машина готова.");
  });
});
