import { beforeAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import { Client, makeCompany, ownerUrl, platform, resetDb, staff, uuid } from "./helpers";

let A: Awaited<ReturnType<typeof makeCompany>>, B: typeof A, admin: Client, admin2: Client, washer: Client, w1: string, type: string, body: string, box: string, box2: string, cash: string, kaspi: string;
const T = 100;
const day = (n: number) => new Date(Date.now() + 5 * 36e5 + n * 864e5).toISOString().slice(0, 10);
const booking = (over: object = {}) => ({ requestId: uuid(), boxId: box, start: `${day(1)}T10:00`, vehicleTypeId: type, serviceIds: [body], client: {}, ...over });

beforeAll(async () => {
  await resetDb();
  const p = await platform();
  A = await makeCompany(p, "А", "+77010000001"); B = await makeCompany(p, "Б", "+77010000002");
  type = A.settings.types[0].id; body = A.settings.services.find((s: any) => s.name === "Кузов").id; [box, box2] = A.settings.boxes.map((b: any) => b.id);
  cash = A.settings.methods[0].id; kaspi = A.settings.methods[1].id;
  admin = (await staff(A.owner, "Админ", "admin", null, "+77010000012")).client;
  admin2 = (await staff(A.owner, "Админ 2", "admin", null, "+77010000013")).client;
  const w = await staff(A.owner, "Мойщик", "washer", A.settings.schemes.find((s: any) => s.name === "Ставка за смену").id, "+77010000011"); w1 = w.id; washer = w.client;
  // Круглосуточно, чтобы проверки не зависели от времени запуска.
  await A.owner.ok("PUT", "/settings/company", { companyName: "А", timezone: "Asia/Almaty", dayStartMinutes: 0, branch: { id: A.settings.branches[0].id, name: "А", address: "", openTime: "09:00", closeTime: "21:00" } });
});

describe("брони", () => {
  it("из десяти одновременных броней на одно время создаётся одна", async () => {
    const r = await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? admin : A.owner).call("POST", "/bookings", booking())));
    expect(r.filter((x) => x.status === 200)).toHaveLength(1);
    expect(r.filter((x) => x.status !== 200).every((x) => x.data.error === "slot_taken")).toBe(true);
  });
  it("база сама запрещает пересечение, даже в обход приложения", async () => {
    const sql = postgres(ownerUrl, { max: 1 });
    await expect(sql`insert into bookings(company_id, branch_id, request_id, box_id, starts_at, ends_at, vehicle_type_id, created_by)
      select company_id, branch_id, gen_random_uuid(), box_id, starts_at + interval '5 minutes', ends_at, vehicle_type_id, created_by from bookings limit 1`).rejects.toThrow(/booking_overlap/);
    await sql.end();
  });
  it("учитывает длительность: частичное пересечение нельзя, встык и в другой бокс можно", async () => {
    for (const start of ["09:45", "10:15"]) expect((await admin.call("POST", "/bookings", booking({ start: `${day(1)}T${start}` }))).data.error).toBe("slot_taken");
    await admin.ok("POST", "/bookings", booking({ start: `${day(1)}T10:30` }));
    await admin.ok("POST", "/bookings", booking({ start: `${day(1)}T09:30` }));
    await admin.ok("POST", "/bookings", booking({ boxId: box2 }));
  });
  it("отмена освобождает время, вернуть бронь на занятое время нельзя, перенос проверяется", async () => {
    const list = await admin.ok("GET", `/bookings?from=${day(1)}&to=${day(1)}`);
    const b = list.bookings.find((x: any) => x.box_id === box && x.start_local.endsWith("10:00"));
    await admin.ok("POST", `/bookings/${b.id}/status`, { status: "cancelled" });
    const n = await admin.ok("POST", "/bookings", booking());
    expect((await admin.call("POST", `/bookings/${b.id}/status`, { status: "booked" })).data.error).toBe("slot_taken");
    const move = (start: string) => admin.call("PUT", `/bookings/${n.id}`, { boxId: box, start: `${day(1)}T${start}`, vehicleTypeId: type, serviceIds: [body] });
    expect((await move("10:40")).data.error).toBe("slot_taken");
    expect((await move("15:00")).data.start_local).toBe(`${day(1)}T15:00`);
    expect((await move("20:45")).data.error).toBe("outside_hours");
    expect((await admin.call("POST", "/bookings", booking({ start: `${day(-1)}T10:00` }))).data.error).toBe("in_past");
    expect((await admin.call("POST", `/bookings/${n.id}/status`, { status: "no_show" })).data.error).toBe("too_early");
  });
  it("бронь превращается в заказ один раз", async () => {
    const b = await admin.ok("POST", "/bookings", booking({ start: `${day(2)}T12:00`, client: { name: "Асель", phone: "87012223344", plate: "555AAA05", consent: true } }));
    const r = await Promise.all([1, 2].map(() => admin.ok("POST", `/bookings/${b.id}/order`, {})));
    expect(r[0].id).toBe(r[1].id);
    expect(await admin.ok("GET", `/orders/${r[0].id}`)).toMatchObject({ plate: "555AAA05", client_name: "Асель", status: "queued", box_id: box });
    expect((await admin.call("POST", `/bookings/${b.id}/status`, { status: "cancelled" })).status).toBe(409);
  });
  it("чужая компания и мойщик броней не видят", async () => {
    const id = (await admin.ok("GET", `/bookings?from=${day(1)}&to=${day(2)}`)).bookings[0].id;
    expect((await B.owner.ok("GET", `/bookings?from=${day(1)}&to=${day(2)}`)).bookings).toEqual([]);
    expect((await B.owner.call("POST", `/bookings/${id}/status`, { status: "cancelled" })).status).toBe(404);
    expect((await washer.call("GET", "/bookings")).status).toBe(403);
    expect((await B.owner.call("POST", "/bookings", booking())).status).toBe(400);
  });
});

describe("касса", () => {
  const pay = (c: Client, id: string, methodId: string, amount: number) => c.call("POST", `/orders/${id}/payments`, { parts: [{ requestId: uuid(), methodId, amount: amount * T }] });
  let order: string, shift: string;
  it("наличные требуют открытой смены, Kaspi нет", async () => {
    order = (await admin.ok("POST", "/orders", { requestId: uuid(), vehicleTypeId: type, serviceIds: [body] })).id; // 2000
    expect((await pay(admin, order, cash, 500)).data.error).toBe("cash_shift_required");
    expect((await pay(admin, order, kaspi, 500)).status).toBe(200);
  });
  it("в филиале одна открытая смена, чужая смена недоступна другому администратору", async () => {
    const r = await Promise.all([admin, admin].map((c) => c.call("POST", "/cash/open", { amount: 5000 * T })));
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
    expect((await pay(admin2, order, cash, 100)).data.error).toBe("cash_shift_foreign");
    const c2 = await admin2.ok("GET", "/cash");
    expect(c2.shift.mine).toBe(false); expect(c2.shift.expected).toBeUndefined();
  });
  it("расчётный остаток: начало + оплаты + внесения − изъятия − авансы", async () => {
    await pay(admin, order, cash, 1000);
    const move = (kind: string, amount: number) => admin.call("POST", "/cash/move", { requestId: uuid(), kind, amount: amount * T, reason: "Размен" });
    await move("in", 700); await move("out", 200);
    expect((await move("out", 100000)).data.error).toBe("not_enough_cash");
    const adv = (over: object) => admin.call("POST", `/staff/${w1}/payroll`, { requestId: uuid(), kind: "advance", amount: 1500 * T, fromCash: true, ...over });
    expect((await adv({ kind: "bonus", reason: "x" })).status).toBe(403);
    expect((await adv({ fromCash: false })).status).toBe(403);
    expect((await adv({})).status).toBe(200);
    const c = await admin.ok("GET", "/cash"); shift = c.shift.id;
    expect(c.shift.expected).toBe((5000 + 1000 + 700 - 200 - 1500) * T);
    expect((await A.owner.ok("GET", `/staff/${w1}`)).balance).toBe(-1500 * T);
  });
  it("закрытие фиксирует расхождение и требует пояснения", async () => {
    expect((await admin2.call("POST", `/cash/${shift}/close`, { counted: 5000 * T })).data.error).toBe("cash_shift_foreign");
    const r = await admin.call("POST", `/cash/${shift}/close`, { counted: 4900 * T });
    expect(r.data).toMatchObject({ error: "difference_note_required", details: { difference: -100 * T } });
    expect(await admin.ok("POST", `/cash/${shift}/close`, { counted: 4900 * T, note: "Ошибка сдачи" })).toMatchObject({ difference: -100 * T });
    expect((await A.owner.ok("GET", "/cash/history"))[0]).toMatchObject({ expected_amount: 5000 * T, counted_amount: 4900 * T, difference: -100 * T, by: "Админ" });
    expect(await admin2.ok("GET", "/cash/history")).toEqual([]);
  });
  it("закрытую смену нельзя изменить даже прямым запросом", async () => {
    const sql = postgres(process.env.TEST_DATABASE_URL!, { max: 1 });
    const as = (f: (tx: any) => Promise<unknown>) => sql.begin(async (tx) => { await tx`select set_config('app.company_id', ${A.id}, true)`; await f(tx); });
    await expect(as((tx) => tx`update cash_shifts set counted_amount = 1 where id = ${shift}`)).rejects.toThrow(/cash_shift_closed/);
    await expect(as((tx) => tx`insert into cash_movements(company_id, cash_shift_id, kind, amount, reason, created_by) select company_id, id, 'in', 100, 'x', opened_by from cash_shifts where id = ${shift}`)).rejects.toThrow(/cash_shift_closed/);
    await expect(as((tx) => tx`delete from cash_movements`)).rejects.toThrow(/permission denied/);
    await sql.end();
  });
  it("отмена наличного платежа из закрытой смены идёт через новую и только владельцем", async () => {
    const p = (await admin.ok("GET", `/orders/${order}`)).payments.find((x: any) => x.amount === 1000 * T);
    await admin.ok("POST", "/cash/open", { amount: 4900 * T });
    expect((await admin.call("POST", `/payments/${p.id}/reverse`, { requestId: uuid(), reason: "x" })).data.error).toBe("only_own_shift");
    await A.owner.ok("POST", `/payments/${p.id}/reverse`, { requestId: uuid(), reason: "Ошибка" });
    expect((await admin.ok("GET", "/cash")).shift.expected).toBe(3900 * T);
  });
});

describe("график", () => {
  it("план, выход, уход и отмена выхода", async () => {
    const from = day(-1), to = day(7);
    const get = async () => (await admin.ok("GET", `/shifts?from=${from}&to=${to}`)).shifts;
    await admin.ok("PUT", "/shifts", { employeeId: w1, date: day(0), plan: { start: "09:00", end: "21:00" } });
    const b0 = (await A.owner.ok("GET", `/staff/${w1}`)).balance;
    expect((await admin.call("POST", "/attendance/out", { employeeId: w1 })).data.error).toBe("not_checked_in");
    await admin.ok("POST", "/attendance", { employeeId: w1, present: true });
    await admin.ok("POST", "/attendance/out", { employeeId: w1 });
    expect((await get())[0]).toMatchObject({ start: "09:00", end: "21:00", check_out_at: expect.any(String) });
    expect((await A.owner.ok("GET", `/staff/${w1}`)).balance).toBe(b0 + 8000 * T);
    expect((await washer.ok("GET", "/my")).shifts[0].start).toBe("09:00");
    await admin.ok("POST", "/attendance", { employeeId: w1, present: false });
    expect((await get())[0]).toMatchObject({ start: "09:00", check_in_at: null });
    await admin.ok("POST", "/shifts/copy", { from: day(0), to: day(7) });
    expect(await get()).toHaveLength(2);
    await admin.ok("PUT", "/shifts", { employeeId: w1, date: day(7), plan: null });
    expect(await get()).toHaveLength(1);
    expect((await B.owner.call("PUT", "/shifts", { employeeId: w1, date: day(0), plan: null })).status).toBe(404);
  });
});

describe("клиенты", () => {
  let c: any;
  it("карточка, фильтры и сумма трат", async () => {
    const o = await admin.ok("POST", "/orders", { requestId: uuid(), vehicleTypeId: type, serviceIds: [body], client: { phone: "87012223344" }, comment: "Асель просила воск" });
    await admin.ok("POST", `/orders/${o.id}/status`, { status: "ready", noWorkers: true });
    [c] = await admin.ok("GET", "/clients?q=асель");
    expect(c).toMatchObject({ phone: "+77012223344", visits: 1, spent: 2000 * T, plates: ["555AAA05"], marketing: false });
    for (const [q, n] of [["minSum=200000", 1], ["minSum=200100", 0], ["awayDays=30", 0], ["seenDays=1", 1], ["marketing=1", 0], ["q=555", 1]] as const) expect(await admin.ok("GET", `/clients?${q}`), q).toHaveLength(n);
    expect(await admin.ok("GET", `/clients/${c.id}`)).toMatchObject({ debt: 2000 * T, visits: 1 });
    expect((await B.owner.call("GET", `/clients/${c.id}`)).status).toBe(404);
    expect(await B.owner.ok("GET", "/clients")).toEqual([]);
  });
  it("клиент сам соглашается, отписывается и отзывает согласие по ссылке", async () => {
    const { token } = await admin.ok("POST", `/clients/${c.id}/link`);
    const pub = new Client();
    const d = await pub.ok("POST", "/public/consent", { token });
    expect(d).toEqual({ company: "А", phoneEnd: "3344", processing: true, marketing: false, eraseRequested: false });
    await pub.ok("POST", "/public/consent/set", { token, kind: "marketing", given: true });
    expect(await admin.ok("GET", "/clients?marketing=1")).toHaveLength(1);
    expect((await pub.ok("POST", "/public/consent/set", { token, kind: "marketing", given: false })).marketing).toBe(false);
    expect((await pub.ok("POST", "/public/consent/set", { token, kind: "processing", given: false }))).toMatchObject({ processing: false, eraseRequested: true });
    expect(await admin.ok("GET", "/clients?erase=1")).toHaveLength(1);
    const again = (consent: boolean) => admin.call("POST", "/orders", { requestId: uuid(), vehicleTypeId: type, serviceIds: [body], client: { phone: "87012223344", consent } });
    expect((await again(false)).data.error).toBe("consent_withdrawn");
    const o = await again(true); expect(o.status).toBe(200);
    expect(await admin.ok("GET", "/clients?erase=1")).toHaveLength(0);
    expect((await pub.call("POST", "/public/consent", { token: "x".repeat(32) })).status).toBe(404);
  });
  it("обезличивание стирает данные везде, но сохраняет деньги", async () => {
    const before = (await A.owner.ok("GET", "/report/day")).revenue;
    expect((await admin.call("POST", `/clients/${c.id}/erase`)).status).toBe(403);
    expect((await A.owner.call("POST", `/clients/${c.id}/erase`)).data.error).toBe("client_busy");
    for (const o of (await admin.ok("GET", `/clients/${c.id}`)).orders.filter((x: any) => x.status === "queued")) await admin.ok("POST", `/orders/${o.id}/status`, { status: "cancelled", reason: "x" });
    await A.owner.ok("POST", `/clients/${c.id}/erase`);
    expect((await admin.call("GET", `/clients/${c.id}`)).status).toBe(404);
    expect((await A.owner.ok("GET", "/report/day")).revenue).toBe(before);
    const sql = postgres(ownerUrl, { max: 1 });
    for (const { t } of await sql`select c.relname as t from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'`) {
      const [r] = await sql.unsafe(`select count(*)::int as n from "${t}" x where x::text ~ '(77012223344|Асель|555AAA05)'`);
      expect(r!.n, t).toBe(0);
    }
    await sql.end();
  });
});

describe("модули", () => {
  it("отключённый модуль недоступен через API", async () => {
    const set = (modules: object) => A.owner.call("PUT", "/settings/rules", { payBase: "after", maxDiscountBp: 1000, washerAccess: true, modules });
    expect((await set({ bookings: true, cash: false, schedule: true })).data.error).toBe("close_cash_first");
    expect((await set({ bookings: false, cash: true, schedule: false })).status).toBe(200);
    expect((await admin.call("GET", "/bookings")).data.error).toBe("module_off");
    expect((await admin.call("GET", "/shifts")).data.error).toBe("module_off");
    await set({ bookings: true, cash: true, schedule: true });
  });
});
