// Первый запуск на компьютере: владелец платформы и демонстрационная автомойка с временными паролями.
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { handle } from "../src/server/api";
import { hashPassword, tempPassword } from "../src/server/auth";

async function client(phone: string, password: string, next?: string) {
  let cookie = "";
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await handle(new Request(`http://localhost/api${path}`, { method, headers: { cookie }, body: body === undefined ? undefined : JSON.stringify(body) }));
    cookie = r.headers.get("set-cookie")?.split(";")[0] ?? cookie;
    const d = (await r.json()) as any;
    if (!r.ok) throw new Error(`${method} ${path}: ${d.error}`);
    return d;
  };
  await call("POST", "/login", { phone, password });
  if (next) await call("POST", "/me/password", { current: password, next });
  return call;
}

export async function firstRun(ownerUrl: string): Promise<string | null> {
  const sql = postgres(ownerUrl, { max: 1 });
  try {
    if ((await sql`select 1 from users limit 1`).length) return null;
    const P = "+77000000000", O = "+77000000001", A = "+77000000002", W = "+77000000003";
    const [p0, platformPass, ownerPass] = [tempPassword(), tempPassword(), tempPassword()];
    await sql`insert into users(phone, name, password_hash, is_platform) values (${P}, 'Владелец платформы', ${await hashPassword(p0)}, true)`;
    const platform = await client(P, p0, platformPass);
    const c = await platform("POST", "/platform/companies", { name: "Демо автомойка", ownerName: "Владелец", phone: O });
    const owner = await client(O, c.password, ownerPass);
    const s = await owner("GET", "/settings");
    const by = (list: any[], name: string) => list.find((x) => x.name === name).id as string;
    await owner("PUT", "/settings/schemes", { items: [{ name: "Процент 40%", percentBp: 4000, shiftRate: 0 }] });
    const schemes = (await owner("GET", "/settings")).schemes;
    const add = async (name: string, role: string, scheme: string | null, phone?: string) => {
      const { id } = await owner("POST", "/staff", { name, role, schemeId: scheme && by(schemes, scheme) });
      return { id, password: phone ? (await owner("POST", `/staff/${id}/login`, { phone })).password : "" };
    };
    const a = await add("Администратор", "admin", null, A);
    const w1 = await add("Данияр", "washer", "Процент 30%", W), w2 = await add("Руслан", "washer", "Процент 40%");
    await owner("PUT", "/settings/prices", { items: [{ serviceId: by(s.services, "Комплекс"), typeId: by(s.types, "Легковая"), price: 500000, duration: 60 }] });
    const order = (type: string, service: string, over: object) => owner("POST", "/orders", { requestId: randomUUID(), vehicleTypeId: by(s.types, type), serviceIds: [by(s.services, service)], ...over });
    const o = await order("Легковая", "Комплекс", { discount: { mode: "sum", value: 50000 }, discountReason: "Постоянный клиент", workers: [{ employeeId: w1.id }, { employeeId: w2.id }], client: { name: "Пример клиента", plate: "123ABC02", consent: true } });
    await owner("POST", `/orders/${o.id}/status`, { status: "ready" });
    await owner("POST", `/orders/${o.id}/payments`, { parts: [{ requestId: randomUUID(), methodId: by(s.methods, "Kaspi"), amount: 450000 }] });
    await order("Кроссовер", "Кузов", { start: true, boxId: s.boxes[0].id, workers: [{ employeeId: w1.id }] });
    await order("Джип", "Салон", {});
    const { boxes, now } = await owner("GET", "/bookings");
    const tomorrow = new Date(Date.parse(`${now.slice(0, 10)}T00:00:00Z`) + 864e5).toISOString().slice(0, 10);
    await owner("POST", "/bookings", { requestId: randomUUID(), boxId: boxes[0].id, start: `${tomorrow}T11:00`, vehicleTypeId: by(s.types, "Легковая"), serviceIds: [by(s.services, "Кузов")], client: { plate: "123ABC02" } });
    await owner("PUT", "/shifts", { employeeId: w1.id, date: now.slice(0, 10), plan: { start: "09:00", end: "21:00" } });
    await owner("POST", "/expenses", { requestId: randomUUID(), categoryId: by(s.categories, "Химия"), amount: 100000, branchId: s.branches[0].id, note: "Пример" });
    await owner("POST", "/settings/setup-done");
    // Демонстрационная компания работает без срока подписки.
    await sql`update subscriptions set paid_until = null, plan_id = (select id from plans where name = 'Сеть')`;
    // Перед передачей человеку все пароли снова становятся временными.
    await sql`update users set must_change_password = true`;
    await sql`delete from sessions`;
    return ["Первый вход. Пароли временные, система попросит их сменить.", `Владелец автомойки: ${O}, пароль ${ownerPass}`, `Администратор: ${A}, пароль ${a.password}`, `Мойщик: ${W}, пароль ${w1.password}`, `Владелец платформы: ${P}, пароль ${platformPass}`].join("\n");
  } finally { await sql.end(); }
}
