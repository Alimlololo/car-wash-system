"use client";
import { useEffect, useState } from "react";
import { Shell, useTime } from "@/components/Shell";
import { Empty, ErrorNote, Loading, useAction, useT } from "@/components/ui";
import type { Key } from "@/lib/i18n";
import { api } from "@/lib/client";
type A = { id: number; at: string; entity: string; action: "insert" | "update" | "delete"; old: Record<string, unknown> | null; new: Record<string, unknown> | null; reason: string; by: string | null };
const ENTITIES = ["orders", "payments", "payroll_entries", "employees", "service_prices", "pay_schemes", "company_settings", "clients", "bookings", "cash_shifts", "cash_movements", "work_shifts", "expenses", "export"];
const show = (v: unknown) => (v === null || v === undefined ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v));
function View() {
  const { t } = useT();
  const { dateTime } = useTime();
  const [entity, setEntity] = useState("");
  const [rows, setRows] = useState<A[] | null>(null);
  const [end, setEnd] = useState(false);
  const a = useAction();
  const load = (from: A[]) => a.run(async () => { const r = await api<A[]>("GET", `/audit?entity=${entity}${from.length ? `&before=${from.at(-1)!.id}` : ""}`); setRows([...from, ...r]); setEnd(r.length < 100); });
  useEffect(() => { setRows(null); void load([]); }, [entity]);
  return <div className="stack"><div className="row between"><h1>{t("navAudit")}</h1><select aria-label={t("navAudit")} style={{ width: 220 }} disabled={a.busy} value={entity} onChange={(e) => setEntity(e.target.value)}><option value="">{t("all")}</option>{ENTITIES.map((x) => <option key={x} value={x}>{t(`t_${x}` as Key)}</option>)}</select></div>
    <ErrorNote error={a.error} />{!rows ? <Loading /> : rows.length === 0 ? <Empty icon="history">{t("auditEmpty")}</Empty> : <ul className="list">{rows.map((x) => <li className="item" key={x.id}><span className="mid"><strong>{t(`t_${x.entity}` as Key)}</strong>, {t(`a_${x.action}`)}<br /><small>{dateTime(x.at)}, {x.by ?? t("system")}{x.reason && `. ${x.reason}`}</small>
      <details className="more"><summary><small>{t("details")}</small></summary><div className="diff">{Object.keys(x.new ?? x.old ?? {}).map((k) => <div key={k}><b>{k}</b>: {x.action === "update" ? `${t("was")} ${show(x.old?.[k])}, ${t("became")} ${show(x.new?.[k])}` : show((x.new ?? x.old)![k])}</div>)}</div></details></span></li>)}</ul>}
    {rows && rows.length > 0 && !end && <button disabled={a.busy} onClick={() => load(rows)}>{t("more")}</button>}</div>;
}
export default function Page() { return <Shell allow={["owner"]}><View /></Shell>; }
