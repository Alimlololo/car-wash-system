import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { migrate } from "../scripts/migrate";
import { hashPassword } from "../src/server/auth";
import { handle } from "../src/server/api";

process.loadEnvFile?.(".env");
export const ownerUrl = process.env.TEST_OWNER_URL!;
if (!new URL(ownerUrl).pathname.includes("test")) throw new Error("Тесты стирают базу: имя должно содержать test");
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;

export async function resetDb() {
  const sql = postgres(ownerUrl, { max: 1, onnotice: () => {} });
  await sql.unsafe("drop schema if exists app cascade; drop schema public cascade; create schema public;");
  await sql.end();
  await migrate(ownerUrl, process.env.APP_DB_PASSWORD!);
}

let ipCounter = 0;
export class Client {
  cookie = "";
  ip = `10.0.0.${++ipCounter}`;
  raw(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    return handle(new Request(`http://test/api${path}`, { method, headers: { cookie: this.cookie, host: "test", "x-forwarded-for": this.ip, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }));
  }
  async call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await this.raw(method, path, body, headers);
    const set = res.headers.get("set-cookie");
    if (set) this.cookie = set.split(";")[0]!;
    return { status: res.status, data: (await res.json()) as any };
  }
  async ok(method: string, path: string, body?: unknown) {
    const r = await this.call(method, path, body);
    if (r.status !== 200) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(r.data)}`);
    return r.data;
  }
  async login(phone: string, password: string) {
    await this.ok("POST", "/login", { phone, password });
    if ((await this.ok("GET", "/me")).mustChangePassword) await this.ok("POST", "/me/password", { current: password, next: `${password}-new` });
    return this;
  }
}
export async function platform() {
  const sql = postgres(ownerUrl, { max: 1 });
  await sql`insert into users(phone, name, password_hash, is_platform) values ('+77000000001', 'Платформа', ${await hashPassword("platform-pass")}, true)`;
  await sql.end();
  return new Client().login("+77000000001", "platform-pass");
}
export async function makeCompany(p: Client, name: string, phone: string) {
  const c = await p.ok("POST", "/platform/companies", { name, ownerName: `Владелец ${name}`, phone });
  const owner = await new Client().login(phone, c.password);
  const settings = await owner.ok("GET", "/settings");
  return { id: c.id as string, owner, settings };
}
export async function staff(owner: Client, name: string, role: string, schemeId: string | null, phone?: string) {
  const { id } = await owner.ok("POST", "/staff", { name, role, schemeId });
  let client: Client | undefined, password = "";
  if (phone) { ({ password } = await owner.ok("POST", `/staff/${id}/login`, { phone })); client = await new Client().login(phone, password); password += "-new"; }
  return { id: id as string, client: client!, password };
}
export const uuid = randomUUID;
