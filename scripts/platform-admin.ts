// Создаёт владельца платформы: npx tsx scripts/platform-admin.ts +77001234567 "Имя"
import postgres from "postgres";
import { hashPassword, tempPassword } from "../src/server/auth";
import { normalizePhone } from "../src/lib/normalize";

const phone = normalizePhone(process.argv[2] ?? "");
const name = process.argv[3];
if (!phone || !name || !process.env.DATABASE_OWNER_URL) throw new Error("Нужны телефон, имя и DATABASE_OWNER_URL");
const sql = postgres(process.env.DATABASE_OWNER_URL, { max: 1 });
const password = tempPassword();
await sql`insert into users(phone, name, password_hash, is_platform) values (${phone}, ${name}, ${await hashPassword(password)}, true)`;
await sql.end();
console.log(`Телефон ${phone}, временный пароль ${password}`);
