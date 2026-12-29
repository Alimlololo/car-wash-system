// Применяет SQL-миграции от имени владельца базы и создаёт роль приложения.
import { readFileSync, readdirSync } from "node:fs";
import postgres from "postgres";

export async function migrate(ownerUrl: string, appPassword: string) {
  const sql = postgres(ownerUrl, { max: 1, onnotice: () => {} });
  try {
    await sql`select pg_advisory_lock(727401)`;
    const [role] = await sql`select 1 from pg_roles where rolname = 'carwash_app'`;
    if (!role) await sql.unsafe("create role carwash_app login nosuperuser nobypassrls nocreatedb nocreaterole");
    const [quoted] = await sql`select quote_literal(${appPassword}) as q`;
    await sql.unsafe(`alter role carwash_app password ${quoted!.q}`);
    await sql`create table if not exists schema_migrations (name text primary key, at timestamptz not null default now())`;
    const dir = new URL("../db/migrations/", import.meta.url);
    for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      const [done] = await sql`select 1 from schema_migrations where name = ${f}`;
      if (done) continue;
      await sql.begin(async (tx) => {
        await tx.unsafe(readFileSync(new URL(f, dir), "utf8"));
        await tx`insert into schema_migrations(name) values (${f})`;
      });
      console.log("применена", f);
    }
  } finally {
    await sql.end();
  }
}

if (process.argv[1]?.endsWith("migrate.ts")) {
  const { DATABASE_OWNER_URL, APP_DB_PASSWORD } = process.env;
  if (!DATABASE_OWNER_URL || !APP_DB_PASSWORD) throw new Error("Нужны DATABASE_OWNER_URL и APP_DB_PASSWORD");
  await migrate(DATABASE_OWNER_URL, APP_DB_PASSWORD);
}
