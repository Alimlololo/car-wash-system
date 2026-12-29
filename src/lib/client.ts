"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Key } from "./i18n";

export class ApiFail extends Error { constructor(public code: string, public status: number) { super(code); } }

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method, headers: body === undefined ? undefined : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch { throw new ApiFail("network", 0); }
  const data = await res.json().catch(() => ({ error: "server_error" }));
  if (!res.ok) throw new ApiFail(data.error ?? "server_error", res.status);
  return data as T;
}
export const errKey = (e: unknown): Key => `err_${e instanceof ApiFail ? e.code : "server_error"}` as Key;

/** Загрузка с повтором по таймеру. При обрыве связи прежние данные остаются на экране. */
export function useApi<T = any>(path: string | null, everyMs?: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!path) return;
    const n = ++seq.current;
    try { const d = await api<T>("GET", path); if (n === seq.current) { setData(d); setError(null); } }
    catch (e) { if (n === seq.current) setError(e); }
  }, [path]);
  useEffect(() => {
    void load();
    if (!everyMs) return;
    const t = setInterval(() => { if (!document.hidden) void load(); }, everyMs);
    return () => clearInterval(t);
  }, [load, everyMs]);
  return { data, error, reload: load, setData };
}
// crypto.randomUUID недоступен при открытии по http с телефона в локальной сети.
export function uuid(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 15) | 64; b[8] = (b[8]! & 63) | 128;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
/** «1 500» → 150000 тиынов; пустая строка → null. */
export function toTiyn(s: string): number | null {
  const d = s.replace(/\s/g, "");
  return /^\d{1,9}$/.test(d) ? Number(d) * 100 : null;
}
export const fromTiyn = (v: number) => String(Math.round(v / 100));
/** «12,5» → 1250. */
export function toBp(s: string): number | null {
  const v = Number(s.replace(",", "."));
  return s.trim() && Number.isFinite(v) && v >= 0 && v <= 100 ? Math.round(v * 100) : null;
}
export const fromBp = (v: number) => String(v / 100);
