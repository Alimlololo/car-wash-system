import { createHash, randomBytes, randomInt } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";
import { db } from "./db";
import { fail } from "./errors";
import type { Module, Role } from "../lib/permissions";

export const COOKIE = "cw_session";
export const SESSION_DAYS = 30;
export const sha = (t: string) => createHash("sha256").update(t).digest("hex");
export const hashPassword = (p: string) => hash(p, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
export const tempPassword = () => Array.from({ length: 10 }, () => "abcdefghjkmnpqrstuvwxyz23456789"[randomInt(31)]).join("");

export type Member = {
  companyId: string; companyName: string; blocked: boolean; employeeId: string; role: Role; branchId: string | null; currentBranchId: string;
  washerAccess: boolean; modules: Record<Module, boolean>; setupDone: boolean; timezone: string; hasLogo: boolean; maxDiscountBp: number;
};
export type Session = {
  tokenHash: string; userId: string; name: string; phone: string; locale: "ru" | "kk"; mustChangePassword: boolean; isPlatform: boolean;
  companies: { id: string; name: string }[]; member: Member | null;
};

let dummy: Promise<string> | undefined;
export async function login(phone: string, password: string, ip: string): Promise<string> {
  const sql = db();
  const [a] = await sql`select app.login_allowed(${phone}, ${ip}) as ok`;
  if (!a!.ok) fail("too_many_attempts", 429);
  const [u] = await sql`select * from app.login_find(${phone})`;
  // Для неизвестного телефона тоже считаем хеш, чтобы время ответа не выдавало, есть ли такой пользователь.
  const ok = await verify(u?.password_hash ?? (await (dummy ??= hashPassword("dummy"))), password);
  await sql`select app.login_record(${phone}, ${ip}, ${!!u && ok})`;
  if (!u || !ok) fail("bad_credentials", 401);
  const token = randomBytes(32).toString("base64url");
  await sql`select app.session_create(${sha(token)}, ${u!.id}, ${SESSION_DAYS})`;
  return token;
}
export async function getSession(token: string | undefined): Promise<Session | null> {
  if (!token) return null;
  const tokenHash = sha(token);
  const [r] = await db()`select app.session_get(${tokenHash}) as s`;
  return r?.s ? { ...(r.s as Omit<Session, "tokenHash">), tokenHash } : null;
}
export async function changePassword(s: Session, current: string, next: string) {
  const sql = db();
  const [a] = await sql`select app.login_allowed(${s.phone}, 'session') as ok`;
  if (!a!.ok) fail("too_many_attempts", 429);
  const [r] = await sql`select app.session_password(${s.tokenHash}) as h`;
  if (!r?.h || !(await verify(r.h, current))) {
    await sql`select app.login_record(${s.phone}, 'session', false)`;
    fail("bad_current_password", 400);
  }
  if (current === next) fail("password_same");
  await sql`select app.password_change(${s.tokenHash}, ${await hashPassword(next)})`;
}
