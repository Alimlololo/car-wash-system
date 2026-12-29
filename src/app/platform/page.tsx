"use client";
import Link from "next/link";
import { useState } from "react";
import { PlansForm, StateBadge, type Company, type Summary } from "@/components/Platform";
import { Shell, useTime } from "@/components/Shell";
import { Icon } from "@/components/icons";
import { Badge, Dialog, Empty, ErrorNote, Field, Loading, Money, useAction, useT } from "@/components/ui";
import { api, useApi } from "@/lib/client";

function View() {
  const { t } = useT();
  const { day } = useTime();
  const { data, error, reload } = useApi<Company[]>("/platform/companies");
  const { data: sum, reload: reloadSum } = useApi<Summary>("/platform/summary");
  const [tab, setTab] = useState<"companies" | "plans">("companies");
  const [state, setState] = useState("");
  const [add, setAdd] = useState(false);
  const [f, setF] = useState({ name: "", ownerName: "", phone: "", planId: "", trialDays: "30" });
  const [secret, setSecret] = useState<{ phone: string; password: string } | null>(null);
  const a = useAction();
  if (!data || !sum) return error ? <ErrorNote error={error} retry={reload} /> : <Loading />;
  const of = (c: Company) => (c.status === "blocked" ? "blocked" : c.state);
  const list = data.filter((c) => !state || of(c) === state);
  const count = (s: string) => data.filter((c) => of(c) === s).length;
  return <div className="stack"><div className="row between"><div className="tabs">{(["companies", "plans"] as const).map((x) => <button key={x} aria-pressed={tab === x} onClick={() => setTab(x)}>{t(x)}</button>)}</div>{tab === "companies" && <button className="primary" onClick={() => setAdd(true)}><Icon name="plus" />{t("addCompany")}</button>}</div>
    {tab === "plans" ? <section className="card"><PlansForm plans={sum.plans} onSaved={reloadSum} /></section> : <>
      <div className="stats"><div className="stat"><span>{t("companies")}</span><b>{data.length}</b></div><div className="stat"><span>{t("receivedMonth")}</span><b><Money v={sum.totals.receivedMonth} /></b><small>{t("receivedAll")}: <Money v={sum.totals.receivedAll} /></small></div></div>
      <small>{t("noDataAccess")}</small>
      <div className="tabs" role="group" aria-label={t("subscription")}><button aria-pressed={!state} onClick={() => setState("")}>{t("all")} {data.length}</button>{(["active", "warning", "grace", "expired", "blocked"] as const).filter(count).map((s) => <button key={s} aria-pressed={state === s} onClick={() => setState(state === s ? "" : s)}>{t(`sub_${s}`)} {count(s)}</button>)}</div>
      {list.length === 0 ? <Empty icon="building">{t("companiesEmpty")}</Empty> : <ul className="list">{list.map((c) => <li key={c.id}><Link className="item" href={`/platform/${c.id}`}><span className="mid"><strong>{c.name}</strong><br /><small>{c.owner_name}, {c.owner_phone}</small></span>
        <small>{t("branches")}: {c.branches}, {t("employeesCount")}: {c.employees}</small>{!c.setup_done && <Badge kind="warn">{t("notSetUp")}</Badge>}<StateBadge c={c} /><span className="right"><small>{c.plan_name ?? t("noPlan")}<br />{c.paid_until ? `${t("paidUntil")} ${day(c.paid_until)}` : t("noLimit")}</small></span></Link></li>)}</ul>}</>}
    {add && <Dialog title={t("addCompany")} onClose={() => setAdd(false)}><form onSubmit={(e) => { e.preventDefault(); void a.run(async () => { setSecret(await api("POST", "/platform/companies", { ...f, planId: f.planId || null, trialDays: Number(f.trialDays) })); setAdd(false); setF({ ...f, name: "", ownerName: "", phone: "" }); await reload(); }); }}>
      <Field label={t("companyName")}>{(i) => <input id={i} required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field><Field label={t("ownerName")}>{(i) => <input id={i} required value={f.ownerName} onChange={(e) => setF({ ...f, ownerName: e.target.value })} />}</Field><Field label={t("ownerPhone")}>{(i) => <input id={i} type="tel" required value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />}</Field>
      <div className="grid2"><Field label={t("tariff")}>{(i) => <select id={i} value={f.planId} onChange={(e) => setF({ ...f, planId: e.target.value })}><option value="">{t("noPlan")}</option>{sum.plans.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}</Field><Field label={t("trialDays")}>{(i) => <input id={i} type="number" min={0} max={365} required value={f.trialDays} onChange={(e) => setF({ ...f, trialDays: e.target.value })} />}</Field></div>
      <ErrorNote error={a.error} /><button className="primary" disabled={a.busy}>{t("create")}</button></form></Dialog>}
    {secret && <Dialog title={secret.phone} onClose={() => setSecret(null)}><div className="stack"><p>{t("tempPassword")}</p><p className="secret">{secret.password}</p></div></Dialog>}</div>;
}
export default function Page() { return <Shell bare="platform"><View /></Shell>; }
