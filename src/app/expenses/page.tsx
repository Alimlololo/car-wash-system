"use client";
import { useState } from "react";
import { BranchFilter } from "@/components/BranchFilter";
import { makePeriod, PeriodPicker } from "@/components/PeriodPicker";
import { Shell, useMember, useTime } from "@/components/Shell";
import { Icon } from "@/components/icons";
import { Badge, Check, Dialog, Empty, ErrorNote, Field, Loading, Money, ReasonDialog, Tick, useAction, useT } from "@/components/ui";
import type { Settings } from "@/components/types";
import { api, toTiyn, useApi, uuid } from "@/lib/client";
import { todayIn } from "@/lib/dates";

type Item = { id: string; kind: "expense" | "reversal"; amount: number; date: string; note: string; reason: string; category: string; category_kk: string; branch: string | null; by: string | null; reversed: boolean; from_cash: boolean };
function Add({ s, today, onClose, onDone }: { s: Settings; today: string; onClose: () => void; onDone: () => void }) {
  const { t, nm } = useT();
  const m = useMember();
  const owner = m.role === "owner";
  const [f, setF] = useState({ requestId: uuid(), categoryId: "", amount: "", date: today, note: "", branchId: s.branchId, fromCash: !owner });
  const a = useAction();
  const amount = toTiyn(f.amount);
  return <Dialog title={t("addExpense")} onClose={onClose}><form onSubmit={async (e) => { e.preventDefault(); if (await a.run(() => api("POST", "/expenses", { ...f, amount, branchId: f.branchId || null }))) onDone(); }}>
    <div className="stack tight"><h3>{t("category")}</h3><div className="tiles">{s.categories.filter((c) => c.active).map((c) => <button type="button" className="tile" key={c.id} aria-pressed={f.categoryId === c.id} onClick={() => setF({ ...f, categoryId: c.id })}>{nm(c)}<Tick /></button>)}</div></div>
    <Field label={`${t("amount")}, ₸`}>{(i) => <input id={i} inputMode="numeric" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />}</Field>
    <Field label={`${t("note")}, ${t("optional")}`}>{(i) => <input id={i} maxLength={300} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />}</Field>
    {owner && <>{m.modules.cash && <Check label={t("fromCash")} checked={f.fromCash} onChange={(fromCash) => setF({ ...f, fromCash, branchId: f.branchId || s.branchId })} />}
      <div className="grid2">{!f.fromCash && <Field label={t("date")}>{(i) => <input id={i} type="date" required max={today} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />}</Field>}
        <Field label={t("branch")}>{(i) => <select id={i} value={f.branchId} onChange={(e) => setF({ ...f, branchId: e.target.value })}>{!f.fromCash && <option value="">{t("wholeCompany")}</option>}{s.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>}</Field></div></>}
    <ErrorNote error={a.error} /><button className="primary" disabled={a.busy || !amount || !f.categoryId}>{t("save")} {amount ? <Money v={amount} /> : null}</button></form></Dialog>;
}
function View() {
  const { t, nm } = useT();
  const m = useMember();
  const { day } = useTime();
  const [today] = useState(() => todayIn(m.timezone));
  const [p, setP] = useState(() => makePeriod("month", today, today));
  const [branch, setBranch] = useState("");
  const { data, error, reload } = useApi<{ today: string; items: Item[] }>(`/expenses?from=${p.from}&to=${p.to}${branch ? `&branch=${branch}` : ""}`);
  const { data: s } = useApi<Settings>("/settings");
  const [add, setAdd] = useState(() => new URLSearchParams(location.search).has("new"));
  const [rev, setRev] = useState<string | null>(null);
  if (!data || !s) return error ? <ErrorNote error={error} retry={reload} /> : <Loading />;
  return <div className="stack"><div className="row between"><h1>{t("navExpenses")}</h1><button className="primary" onClick={() => setAdd(true)}><Icon name="plus" />{t("addExpense")}</button></div>
    <small>{t(m.role === "owner" ? "expensesHint" : "adminExpenses")}</small><div className="row"><PeriodPicker value={p} today={today} onChange={setP} /><BranchFilter value={branch} onChange={setBranch} /></div><ErrorNote error={error} retry={reload} />
    <section className="hero"><div><span>{t("total")}</span><strong className="big"><Money v={data.items.reduce((x, y) => x + y.amount, 0)} /></strong></div></section>
    {data.items.length === 0 ? <Empty icon="expenses">{t("expensesEmpty")}</Empty> : <ul className="list">{data.items.map((x) => <li className="item" key={x.id}><span className="mid">{x.kind === "reversal" && `${t("m_reversal")}: `}{nm({ name: x.category, name_kk: x.category_kk })}{x.note && `, ${x.note}`} {x.reversed && <Badge kind="">{t("reversed")}</Badge>} {x.from_cash && x.kind === "expense" && <Badge kind="">{t("fromCashTag")}</Badge>}<br /><small>{[day(x.date), x.branch ?? t("wholeCompany"), x.by].filter(Boolean).join(", ")}{x.reason && `. ${x.reason}`}</small></span><strong><Money v={x.amount} /></strong>
      {x.kind === "expense" && !x.reversed && <button className="link" onClick={() => setRev(x.id)}>{t("reverse")}</button>}</li>)}</ul>}
    {add && <Add s={s} today={data.today} onClose={() => setAdd(false)} onDone={() => { setAdd(false); void reload(); }} />}
    {rev && <ReasonDialog title={t("reverse")} label={t("reason")} danger onClose={() => setRev(null)} onSubmit={async (reason) => { await api("POST", `/expenses/${rev}/reverse`, { reason }); await reload(); }} />}</div>;
}
export default function Page() { return <Shell allow={["owner", "admin"]}><View /></Shell>; }
