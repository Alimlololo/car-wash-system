import { beforeAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import { Client, makeCompany, ownerUrl, platform, resetDb, staff, uuid } from "./helpers";

let P: Client, A: Awaited<ReturnType<typeof makeCompany>>, B: typeof A, admin: Client, plans: any[];
const T = 100, sql = postgres(ownerUrl, { max: 1 });
const today = () => new Date(Date.now() + 5 * 36e5).toISOString().slice(0, 10), plus = (n: number) => new Date(Date.parse(today()) + n * 864e5).toISOString().slice(0, 10);
const card = async (id: string) => (await P.ok("GET", "/platform/companies")).find((c: any) => c.id === id);
const until = (id: string, d: string | null, planId: string | null = null) => P.ok("PUT", `/platform/companies/${id}/subscription`, { planId, paidUntil: d, reason: "Проверка" });
const order = (c: Client, s: any, over: object = {}) => c.call("POST", "/orders", { requestId: uuid(), vehicleTypeId: s.types[0].id, serviceIds: [s.services[0].id], ...over });

beforeAll(async () => {
  await resetDb();
  P = await platform(); A = await makeCompany(P, "А", "+77010000001"); B = await makeCompany(P, "Б", "+77010000002");
  admin = (await staff(A.owner, "Админ", "admin", null, "+77010000012")).client;
  plans = (await P.ok("GET", "/platform/summary")).plans;
});

describe("подписка", () => {
  it("новая компания получает пробный срок", async () => { expect(await card(A.id)).toMatchObject({ state: "active", paid_until: plus(30), branches: 1, employees: 2 }); });
  it("7 дней до конца предупреждение, 7 дней после ещё работает, затем только просмотр и выгрузка", async () => {
    for (const [d, state, status] of [[plus(7), "warning", 200], [today(), "warning", 200], [plus(-7), "grace", 200], [plus(-8), "expired", 402]] as const) {
      await until(A.id, d);
      expect((await A.owner.ok("GET", "/me")).member.subscription.state, d).toBe(state);
      expect((await order(A.owner, A.settings)).status, d).toBe(status);
    }
    expect((await A.owner.ok("GET", "/orders")).length).toBe(3); expect((await A.owner.raw("GET", "/analytics/export")).status).toBe(200);
    expect((await admin.call("GET", "/orders")).data.error).toBe("company_blocked");
    expect((await order(B.owner, B.settings)).status).toBe(200);
  });
  it("оплата открывает доступ, повтор запроса не продлевает дважды, данные целы", async () => {
    const pay = { requestId: uuid(), planId: plans[1].id, months: 1, amount: 12000 * T, note: "Kaspi" };
    await P.ok("POST", `/platform/companies/${A.id}/payment`, pay); await P.ok("POST", `/platform/companies/${A.id}/payment`, pay);
    const c = await card(A.id); expect(c).toMatchObject({ state: "active", plan_name: "Сеть" });
    const first = c.paid_until; expect(first > plus(26) && first <= plus(30)).toBe(true);
    expect((await order(admin, A.settings)).status).toBe(200);
    await P.ok("POST", `/platform/companies/${A.id}/payment`, { ...pay, requestId: uuid(), months: 2 });
    const d = await P.ok("GET", `/platform/companies/${A.id}`); expect(d.payments).toHaveLength(2);
    expect(d.payments[0].from).toBe(new Date(Date.parse(first) + 864e5).toISOString().slice(0, 10));
    expect((await P.call("POST", `/platform/payments/${d.payments[1].id}/reverse`, { reason: "x" })).data.error).toBe("payment_not_last");
    await P.ok("POST", `/platform/payments/${d.payments[0].id}/reverse`, { reason: "Ошибка" });
    expect((await card(A.id)).paid_until).toBe(first);
    expect((await P.ok("GET", "/platform/summary")).totals.receivedMonth).toBe(12000 * T);
    expect((await A.owner.ok("GET", "/subscription")).payments).toHaveLength(3);
    expect((await P.ok("GET", `/platform/companies/${A.id}`)).log.map((l: any) => l.action)).toContain("subscription_reversal");
  });
  it("тарифы и подписки меняет только платформа", async () => {
    for (const c of [A.owner, admin]) {
      for (const [m, p, b] of [["GET", "/platform/summary"], ["GET", `/platform/companies/${A.id}`], ["PUT", "/platform/plans", { items: [] }], ["PUT", `/platform/companies/${A.id}/subscription`, { planId: null, paidUntil: null, reason: "x" }], ["POST", `/platform/companies/${A.id}/payment`, { requestId: uuid(), planId: plans[0].id, months: 1, amount: 0 }]] as const)
        if (!(m === "PUT" && p === "/platform/plans")) expect((await c.call(m, p, b)).status, p).toBe(403);
      expect((await c.call("PUT", "/platform/plans", { items: [{ id: null, name: "Своё", price: 0, maxBranches: null, maxEmployees: null, active: true }] })).status).toBe(403);
    }
    expect((await admin.call("GET", "/subscription")).status).toBe(403);
    const app = postgres(process.env.TEST_DATABASE_URL!, { max: 1 });
    for (const t of ["plans", "subscriptions", "subscription_payments"]) await expect(app.unsafe(`select * from ${t}`)).rejects.toThrow(/permission denied/);
    await app.end();
  });
});

describe("филиалы", () => {
  let first: string, second: string, admin2: Client;
  const branch = (name: string) => ({ name, address: "", openTime: "00:00", closeTime: "00:00" });
  it("тариф ограничивает число филиалов, даже при одновременных запросах", async () => {
    await until(A.id, plus(100), plans[0].id);
    expect((await A.owner.call("POST", "/settings/branches", branch("Второй"))).data.error).toBe("plan_branches");
    await P.ok("PUT", "/platform/plans", { items: [{ ...plans[0] }, { ...plans[1], maxBranches: 2 }] }); await until(A.id, plus(100), plans[1].id);
    const r = await Promise.all([1, 2, 3].map((i) => A.owner.call("POST", "/settings/branches", branch(`Филиал ${i}`))));
    expect(r.filter((x) => x.status === 200)).toHaveLength(1);
    second = r.find((x) => x.status === 200)!.data.id; first = A.settings.branches[0].id;
  });
  it("заказы, касса и график идут в выбранный филиал, отчёты раздельные и общие", async () => {
    const { id } = await A.owner.ok("POST", "/staff", { name: "Админ 2", role: "admin", schemeId: null, branchId: second });
    admin2 = await new Client().login("+77010000013", (await A.owner.ok("POST", `/staff/${id}/login`, { phone: "+77010000013" })).password);
    const before = (await A.owner.ok("GET", "/board")).orders.length;
    await A.owner.ok("POST", "/me/branch", { branchId: second });
    const s = await A.owner.ok("GET", "/settings"); expect(s.branchId).toBe(second);
    expect((await A.owner.ok("GET", "/board")).orders).toHaveLength(0);
    const o = await order(A.owner, s); expect(o.data.branch_id).toBe(second);
    await A.owner.ok("POST", "/cash/open", { amount: 0 }); await admin.ok("POST", "/cash/open", { amount: 100 * T });
    await A.owner.ok("POST", `/orders/${o.data.id}/status`, { status: "ready", noWorkers: true });
    const rep = async (b?: string) => (await A.owner.ok("GET", `/report/day${b ? `?branch=${b}` : ""}`)).cars;
    expect([await rep(), await rep(first), await rep(second)]).toEqual([1, 0, 1]);
    expect((await A.owner.ok("GET", "/analytics")).branches.map((x: any) => x.count).sort()).toEqual([0, 1]);
    expect((await admin.ok("GET", "/board")).orders).toHaveLength(before);
    expect((await admin.call("GET", `/orders/${o.data.id}`)).status).toBe(404); expect((await admin2.call("GET", `/orders/${o.data.id}`)).status).toBe(200);
    expect((await admin.ok("GET", `/orders?branch=${second}`)).every((x: any) => x.branch_id === first)).toBe(true);
    expect((await order(A.owner, s, { boxId: A.settings.boxes[0].id })).status).toBe(400);
  });
  it("чужой филиал выбрать нельзя, администратор филиал не меняет", async () => {
    expect((await B.owner.call("POST", "/me/branch", { branchId: second })).status).toBe(404); expect((await admin.call("POST", "/me/branch", { branchId: second })).status).toBe(404);
    expect((await B.owner.call("PUT", `/settings/branches/${second}`, branch("x"))).status).toBe(404); expect((await admin.call("POST", "/settings/branches", branch("x"))).status).toBe(403);
    expect((await order(B.owner, B.settings, { branchId: second })).status).toBe(404);
  });
  it("филиал с делами не закрыть, закрытый сохраняет историю", async () => {
    const close = (id: string) => A.owner.call("PUT", `/settings/branches/${id}`, { ...branch("Филиал"), active: false });
    expect((await close(second)).data.error).toBe("branch_busy");
    const s = (await A.owner.ok("GET", "/cash")).shift; await A.owner.ok("POST", `/cash/${s.id}/close`, { counted: 0 });
    const e = (await A.owner.ok("GET", "/staff")).find((x: any) => x.name === "Админ 2"); await A.owner.ok("PUT", `/staff/${e.id}`, { name: e.name, role: "admin", schemeId: null, branchId: second, active: false });
    expect((await close(second)).status).toBe(200);
    expect((await A.owner.ok("GET", "/me")).member.currentBranchId).toBe(first);
    expect((await A.owner.ok("GET", "/analytics")).total.cars).toBe(1);
    expect((await close(first)).data.error).toBe("last_branch");
  });
  it("тариф ограничивает сотрудников", async () => {
    await P.ok("PUT", "/platform/plans", { items: [{ ...plans[0] }, { ...plans[1], maxEmployees: 2 }] });
    expect((await A.owner.call("POST", "/staff", { name: "Лишний", role: "washer", schemeId: null })).data.error).toBe("plan_employees");
    await sql.end();
  });
});
