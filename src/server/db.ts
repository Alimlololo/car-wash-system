import postgres from "postgres";

const g = globalThis as unknown as { __sql?: postgres.Sql };
export type Tx = postgres.TransactionSql;

export function db(): postgres.Sql {
  if (!g.__sql) {
    if (!process.env.DATABASE_URL) throw new Error("Нужен DATABASE_URL");
    g.__sql = postgres(process.env.DATABASE_URL, {
      max: 10,
      types: {
        // bigint приходит числом; суммы далеко не достигают 2^53, но выход за предел не пропускаем молча.
        bigint: {
          to: 20, from: [20], serialize: (v: number) => String(v),
          parse: (v: string) => { const n = Number(v); if (!Number.isSafeInteger(n)) throw new Error("bigint overflow"); return n; },
        },
        numeric: { to: 1700, from: [1700], serialize: (v: number) => String(v), parse: Number },
        date: { to: 1082, from: [1082], serialize: (v: string) => v, parse: (v: string) => v },
      },
    }) as unknown as postgres.Sql;
  }
  return g.__sql;
}

/** Транзакция внутри одной компании. RLS видит компанию и пользователя только до конца транзакции. */
export function inCompany<T>(companyId: string, userId: string, fn: (tx: Tx) => Promise<T>, reason = ""): Promise<T> {
  return db().begin(async (tx) => {
    await tx`select set_config('app.company_id', ${companyId}, true), set_config('app.user_id', ${userId}, true), set_config('app.reason', ${reason}, true)`;
    return fn(tx);
  }) as Promise<T>;
}
export const setReason = (tx: Tx, reason: string) => tx`select set_config('app.reason', ${reason}, true)`;
