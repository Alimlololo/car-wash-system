"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { StateBadge, type Company, type Plan, type Summary } from "@/components/Platform";
import { Shell, useTime } from "@/components/Shell";
import { Icon } from "@/components/icons";
import { Badge, Dialog, Empty, ErrorNote, Field, Loading, Money, ReasonDialog, useAction, useT } from "@/components/ui";
import { api, fromTiyn, toTiyn, useApi, uuid } from "@/lib/client";
import type { Key } from "@/lib/i18n";

type Pay = { id: string; kind: "payment" | "reversal"; plan: string; amount: number; months: number; branches: number; from: string; to: string; note: string; at: string; reversed: boolean };
type Card = { payments: Pay[]; log: { id: number; action: string; details: { reason?: string } | null; at: string; by: string }[] };
function PayDialog({ c, plans, onClose, onDone }: { c: Company; plans: Plan[]; onClose: () => void; onDone: () => void }) {
  const { t } = useT();
  const [requestId] = useState(uuid);
  const [planId, setPlan] = useState(c.plan_id ?? plans[0]?.id ?? "");
  const [months, setMonths] = useState("1");
  const [sum, setSum] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const a = useAction();
  const auto = (plans.find((p) => p.id === planId)?.price ?? 0) * c.branches * Number(months), amount = sum === null ? auto : toTiyn(sum);
  return <Dialog title={t("markPayment")} onClose={onClose}><form onSubmit={async (e) => { e.preventDefault(); if (await a.run(() => api("POST", `/platform/companies/${c.id}/payment`, { requestId, planId, months: Number(months), amount, note }))) onDone(); }}>
    <div className="grid2"><Field label={t("tariff")}>{(i) => <select id={i} value={planId} onChange={(e) => { setPlan(e.target.value); setSum(null); }}>{plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}</Field><Field label={t("months")}>{(i) => <select id={i} value={months} onChange={(e) => { setMonths(e.target.value); setSum(null); }}>{[1, 2, 3, 6, 12].map((x) => <option key={x}>{x}</option>)}</select>}</Field></div>
    <Field label={`${t("amount")}, ₸`} hint={`${t("branches")}: ${c.branches}`}>{(i) => <input id={i} inputMode="numeric" value={sum ?? fromTiyn(auto)} onChange={(e) => setSum(e.target.value)} />}</Field>
    <Field label={`${t("note")}, ${t("optional")}`}>{(i) => <input id={i} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
    <ErrorNote error={a.error} /><button className="primary" disabled={a.busy || amount === null || !planId}>{t("markPayment")} {amount !== null && <Money v={amount} />}</button></form></Dialog>;
}
function TermDialog({ c, plans, onClose, onDone }: { c: Company; plans: Plan[]; onClose: () => void; onDone: () => void }) {
  const { t } = useT();
  const [f, setF] = useState({ planId: c.plan_id ?? "", paidUntil: c.paid_until ?? "", reason: "" });
  const a = useAction();
  return <Dialog title={t("changeTerm")} onClose={onClose}><form onSubmit={async (e) => { e.preventDefault(); if (await a.run(() => api("PUT", `/platform/companies/${c.id}/subscription`, { planId: f.planId || null, paidUntil: f.paidUntil || null, reason: f.reason }))) onDone(); }}>
    <Field label={t("tariff")}>{(i) => <select id={i} value={f.planId} onChange={(e) => setF({ ...f, planId: e.target.value })}><option value="">{t("noPlan")}</option>{plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}</Field>
    <Field label={t("paidUntilField")} hint={t("noLimitHint")}>{(i) => <input id={i} type="date" value={f.paidUntil} onChange={(e) => setF({ ...f, paidUntil: e.target.value })} />}</Field>
    <Field label={t("reason")}>{(i) => <input id={i} required maxLength={300} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} />}</Field>
    <ErrorNote error={a.error} /><button className="primary" disabled={a.busy || !f.reason.trim()}>{t("save")}</button></form></Dialog>;
}
function View() {
  const { id } = useParams<{ id: string }>();
  const { t } = useT();
  const { day, dateTime } = useTime();
  const { data: all, error, reload } = useApi<Company[]>("/platform/companies");
  const { data: card, reload: reloadCard } = useApi<Card>(`/platform/companies/${id}`);
  const { data: sum } = useApi<Summary>("/platform/summary");
  const [dlg, setDlg] = useState<null | "pay" | "term" | "block" | { reverse: string } | { secret: string }>(null);
  const a = useAction();
  if (!all || !card || !sum) return error ? <ErrorNote error={error} retry={reload} /> : <Loading />;
  const c = all.find((x) => x.id === id);
  if (!c) return <p>{t("err_not_found")}</p>;
  const plans = sum.plans.filter((p) => p.active || p.id === c.plan_id), close = () => setDlg(null);
  const done = async () => { close(); await Promise.all([reload(), reloadCard()]); };
  return <div className="stack"><Link href="/platform" className="row" style={{ gap: 4, justifySelf: "start", minHeight: 40 }}><Icon name="chevronLeft" size={18} />{t("companies")}</Link><div className="row"><h1>{c.name}</h1><StateBadge c={c} /></div>{c.blocked_reason && <p className="note bad">{t("blockReason")}: {c.blocked_reason}</p>}<ErrorNote error={a.error} />
    <div className="order-layout"><div className="stack"><section className="card"><dl className="lines"><div><dt>{t("role_owner")}</dt><dd>{c.owner_name}, {c.owner_phone}</dd></div><div><dt>{t("tariff")}</dt><dd>{c.plan_name ?? t("noPlan")}{c.price !== null && <>, <Money v={c.price} /> × {c.branches}</>}</dd></div><div><dt>{t("paidUntilField")}</dt><dd>{c.paid_until ? day(c.paid_until) : t("noLimit")}</dd></div><div><dt>{t("branches")}</dt><dd>{c.branches}</dd></div><div><dt>{t("employeesCount")}</dt><dd>{c.employees}</dd></div>{c.last_seen && <div><dt>{t("lastLogin")}</dt><dd>{dateTime(c.last_seen)}</dd></div>}</dl></section>
      <section className="stack tight"><h2>{t("subPayments")}</h2>{card.payments.length === 0 ? <Empty icon="card">{t("subPaymentsEmpty")}</Empty> : <ul className="list">{card.payments.map((p) => <li className="item" key={p.id}><span className="mid">{p.kind === "reversal" && `${t("m_reversal")}: `}{p.plan}, {day(p.from)} – {day(p.to)} {p.reversed && <Badge kind="">{t("reversed")}</Badge>}<br /><small>{dateTime(p.at)}{p.note && `. ${p.note}`}</small></span><strong><Money v={p.amount} /></strong>{p.kind === "payment" && !p.reversed && p.to === c.paid_until && <button className="link" onClick={() => setDlg({ reverse: p.id })}>{t("reverse")}</button>}</li>)}</ul>}</section>
      <section className="card stack tight"><h2>{t("navAudit")}</h2><ul className="rows">{card.log.map((l) => <li key={l.id}><span>{t(`pl_${l.action}` as Key)}{l.details?.reason && `: ${l.details.reason}`}<br /><small>{dateTime(l.at)}, {l.by}</small></span></li>)}</ul></section></div>
    <aside className="card stack tight sum first"><button className="primary" onClick={() => setDlg("pay")}>{t("markPayment")}</button><button onClick={() => setDlg("term")}>{t("changeTerm")}</button><button disabled={a.busy} onClick={() => a.run(async () => { setDlg({ secret: (await api("POST", `/platform/companies/${id}/reset`)).password }); await reloadCard(); })}>{t("resetPassword")}</button>
      {c.status === "active" ? <button onClick={() => setDlg("block")}>{t("block")}</button> : <button disabled={a.busy} onClick={() => a.run(async () => { await api("POST", `/platform/companies/${id}/status`, { status: "active" }); await done(); })}>{t("unblock")}</button>}</aside></div>
    {dlg === "pay" && <PayDialog c={c} plans={plans} onClose={close} onDone={done} />}{dlg === "term" && <TermDialog c={c} plans={plans} onClose={close} onDone={done} />}
    {dlg === "block" && <ReasonDialog title={t("block")} label={t("blockReason")} danger onClose={close} onSubmit={async (reason) => { await api("POST", `/platform/companies/${id}/status`, { status: "blocked", reason }); await done(); }} />}
    {dlg && typeof dlg === "object" && "reverse" in dlg && <ReasonDialog title={t("reverse")} label={t("reason")} danger onClose={close} onSubmit={async (reason) => { await api("POST", `/platform/payments/${dlg.reverse}/reverse`, { reason }); await done(); }} />}
    {dlg && typeof dlg === "object" && "secret" in dlg && <Dialog title={c.owner_phone} onClose={close}><div className="stack"><p>{t("tempPassword")}</p><p className="secret">{dlg.secret}</p></div></Dialog>}</div>;
}
export default function Page() { return <Shell bare="platform"><View /></Shell>; }
