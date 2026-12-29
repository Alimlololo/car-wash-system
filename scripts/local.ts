// Запуск на одном компьютере без установки PostgreSQL: npm run local
// База и пароли лежат вне папки проекта, чтобы их не копировало облако вроде OneDrive.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import EmbeddedPostgres from "embedded-postgres";
import postgres from "postgres";
import { migrate } from "./migrate";

const PORT = Number(process.env.PORT ?? 3000), DB_PORT = Number(process.env.DB_PORT ?? 54329);
const home = process.env.CARWASH_HOME ?? join(process.env.LOCALAPPDATA ?? join(homedir(), ".local", "share"), "carwash");
mkdirSync(home, { recursive: true });
const secretsFile = join(home, "secrets.json");
if (!existsSync(secretsFile)) writeFileSync(secretsFile, JSON.stringify({ owner: randomBytes(18).toString("hex"), app: randomBytes(18).toString("hex") }), { mode: 0o600 });
const secrets = JSON.parse(readFileSync(secretsFile, "utf8")) as { owner: string; app: string };

const dataDir = join(home, "db");
const pg = new EmbeddedPostgres({
  databaseDir: dataDir, user: "carwash_owner", password: secrets.owner, port: DB_PORT, persistent: true,
  initdbFlags: ["--encoding=UTF8", "--locale=C"], postgresFlags: ["-c", "listen_addresses=127.0.0.1"], onLog: () => {}, onError: (e) => { if (e) console.error(String(e)); },
});
if (!existsSync(join(dataDir, "PG_VERSION"))) await pg.initialise();
await pg.start();
const ownerUrl = `postgres://carwash_owner:${secrets.owner}@127.0.0.1:${DB_PORT}/carwash`;
const admin = postgres(ownerUrl.replace(/carwash$/, "postgres"), { max: 1 });
if (!(await admin`select 1 from pg_database where datname = 'carwash'`).length) await admin.unsafe("create database carwash");
await admin.end();
await migrate(ownerUrl, secrets.app);
process.env.DATABASE_URL = `postgres://carwash_app:${secrets.app}@127.0.0.1:${DB_PORT}/carwash`;

const { firstRun } = await import("./demo");
const access = await firstRun(ownerUrl);
if (access) {
  const file = join(home, "first-login.txt");
  writeFileSync(file, access, { mode: 0o600 });
  console.log(`\n${access}\nЭти данные сохранены в ${file}\n`);
}
const next = createRequire(import.meta.url).resolve("next/dist/bin/next");
const web = spawn(process.execPath, [next, "start", "-H", "127.0.0.1", "-p", String(PORT)], {
  stdio: "inherit", env: { ...process.env, NODE_ENV: "production", INSECURE_COOKIE: "1" },
});
console.log(`Автомойка: http://localhost:${PORT}  (остановить: Ctrl+C)`);
let stopping = false;
const stop = async () => { if (stopping) return; stopping = true; web.kill(); await pg.stop().catch(() => {}); process.exit(0); };
for (const s of ["SIGINT", "SIGTERM", "SIGBREAK"] as const) process.on(s, stop);
web.on("exit", stop);
