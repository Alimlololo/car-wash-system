"use client";
import { useState } from "react";
import { api, ApiFail, fromTiyn, toTiyn } from "@/lib/client";
import { Badge, Check, ErrorNote, Field, useAction, useT } from "./ui";

export type Plan = { id: string; name: string; price: number; maxBranches: number | null; maxEmployees: number | null; active: boolean };
export type Summary = { plans: Plan[]; totals: { receivedMonth: number; receivedAll: number } };
export type Company = { id: string; name: string; status: "active" | "blocked"; blocked_reason: string | null; owner_name: string; owner_phone: string; setup_done: boolean; plan_id: string | null; plan_name: string | null; price: number | null; paid_until: string | null; state: "active" | "warning" | "grace" | "expired"; branches: number; employees: number; last_seen: string | null };
export function StateBadge({ c }: { c: Company }) {
  const { t } = useT();
  const s = c.status === "blocked" ? "blocked" : c.state;
  return <Badge kind={{ active: "good", warning: "warn", grace: "warn", expired: "bad", blocked: "bad" }[s]}>{t(`sub_${s}`)}</Badge>;
}
let nextKey = 0;
export function PlansForm({ plans, onSaved }: { plans: Plan[]; onSaved: () => Promise<void> }) {
  const { t } = useT();
  const [rows, setRows] = useState(() => plans.map((p) => ({ key: nextKey++, id: p.id as string | null, name: p.name, price: fromTiyn(p.price), b: String(p.maxBranches ?? ""), e: String(p.maxEmployees ?? ""), active: p.active })));
  const [ok, setOk] = useState(false);
  const a = useAction();
  const set = (key: number, v: Partial<(typeof rows)[number]>) => { setOk(false); setRows((c) => c.map((r) => (r.key === key ? { ...r, ...v } : r))); };
  const num = (s: string) => { if (!s.trim()) return null; if (!/^\d{1,5}$/.test(s.trim())) throw new ApiFail("bad_request", 400); return Number(s); };
  const save = async () => {
    const items = rows.filter((r) => r.id || r.name.trim()).map((r) => { const price = toTiyn(r.price); if (price === null) throw new ApiFail("bad_request", 400); return { id: r.id, name: r.name, price, maxBranches: num(r.b), maxEmployees: num(r.e), active: r.active }; });
    await api("PUT", "/platform/plans", { items }); await onSaved();
  };
  return <form className="stack" onSubmit={async (e) => { e.preventDefault(); setOk(await a.run(save)); }}><small>{t("plansHint")}</small>
    {rows.map((r) => <fieldset className="card stack tight" key={r.key}><div className="grid2"><Field label={t("name")}>{(i) => <input id={i} required={!!r.id} value={r.name} onChange={(e) => set(r.key, { name: e.target.value })} />}</Field><Field label={t("planPrice")}>{(i) => <input id={i} inputMode="numeric" value={r.price} onChange={(e) => set(r.key, { price: e.target.value })} />}</Field>
      <Field label={t("maxBranches")}>{(i) => <input id={i} inputMode="numeric" placeholder={t("unlimited")} value={r.b} onChange={(e) => set(r.key, { b: e.target.value })} />}</Field><Field label={t("maxEmployees")}>{(i) => <input id={i} inputMode="numeric" placeholder={t("unlimited")} value={r.e} onChange={(e) => set(r.key, { e: e.target.value })} />}</Field></div><Check label={t("active")} checked={r.active} onChange={(active) => set(r.key, { active })} /></fieldset>)}
    <div><button type="button" onClick={() => setRows((c) => [...c, { key: nextKey++, id: null, name: "", price: "", b: "", e: "", active: true }])}>+ {t("addRow")}</button></div>
    <ErrorNote error={a.error} /><div className="row"><button className="primary" disabled={a.busy}>{t("save")}</button>{ok && <span className="note good" role="status">{t("saved")}</span>}</div></form>;
}
