"use client";
import Link from "next/link";
import { useState } from "react";
import { Shell, useMember, useTime } from "@/components/Shell";
import { Icon } from "@/components/icons";
import { Badge, Dialog, Empty, ErrorNote, Field, Loading, Money, ReasonDialog, useAction, useT } from "@/components/ui";
import { api, fromTiyn, toTiyn, useApi, uuid } from "@/lib/client";

type Move = { id: string; kind: "in" | "out" | "payroll" | "expense" | "reversal"; amount: number; reason: string; created_at: string; by: string | null; reversed: boolean };
type Shift = { id: string; opened_at: string; by: string; mine: boolean; opening_amount: number; cashIn: number; cashOut: number; expected: number; movements: Move[] };
type Closed = { id: string; opened_at: string; closed_at: string; expected_amount: number; counted_amount: number; difference: number; close_note: string; by: string };
type Data = { shift: Shift | null; lastCounted: number };

function Open({ last, onDone }: { last: number; onDone: () => Promise<void> }) {
  const { t } = useT();
  const [v, setV] = useState(fromTiyn(last));
  const a = useAction();
  const amount = toTiyn(v);
  return <form className="card stack tight" style={{ maxWidth: 460 }} onSubmit={(e) => { e.preventDefault(); void a.run(async () => { await api("POST", "/cash/open", { amount }); await onDone(); }); }}><h2>{t("cashClosed")}</h2><p>{t("cashClosedHint")}</p>
    <Field label={t("cashStart")}>{(i) => <input id={i} inputMode="numeric" value={v} onChange={(e) => setV(e.target.value)} />}</Field><ErrorNote error={a.error} /><button className="primary" disabled={a.busy || amount === null}>{t("cashOpen")}</button></form>;
}
function MoveDialog({ kind, onClose, onDone }: { kind: "in" | "out" | "advance"; onClose: () => void; onDone: () => void }) {
  const { t } = useT();
  const { data: people } = useApi<{ id: string; name: string }[]>(kind === "advance" ? "/staff/workers" : null);
  const [requestId] = useState(uuid);
  const [who, setWho] = useState("");
  const [v, setV] = useState("");
  const [reason, setReason] = useState("");
  const a = useAction();
  const amount = toTiyn(v);
  const send = () => kind === "advance" ? api("POST", `/staff/${who}/payroll`, { requestId, kind: "advance", amount, reason, fromCash: true }) : api("POST", "/cash/move", { requestId, kind, amount, reason });
  const title = t(kind === "advance" ? "cashAdvance" : kind === "in" ? "cashIn" : "cashOut");
  return <Dialog title={title} onClose={onClose}><form onSubmit={async (e) => { e.preventDefault(); if (await a.run(send)) onDone(); }}>
    {kind === "advance" && <Field label={t("employee")}>{(i) => <select id={i} required value={who} onChange={(e) => setWho(e.target.value)}><option value="" />{people?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}</Field>}
    <Field label={`${t("amount")}, ₸`}>{(i) => <input id={i} inputMode="numeric" value={v} onChange={(e) => setV(e.target.value)} />}</Field>
    <Field label={kind === "advance" ? `${t("note")}, ${t("optional")}` : t("reason")}>{(i) => <input id={i} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
    <ErrorNote error={a.error} /><button className="primary" disabled={a.busy || !amount || (kind === "advance" ? !who : !reason.trim())}>{title}</button></form></Dialog>;
}
/** Сначала пересчёт, потом сверка: расчётная сумма появляется после ввода фактической. */
function CloseDialog({ s, onClose, onDone }: { s: Shift; onClose: () => void; onDone: () => void }) {
  const { t } = useT();
  const [v, setV] = useState("");
  const [note, setNote] = useState("");
  const a = useAction();
  const counted = toTiyn(v), diff = counted === null ? null : counted - s.expected;
  return <Dialog title={t("cashClose")} onClose={onClose}><form onSubmit={async (e) => { e.preventDefault(); if (await a.run(() => api("POST", `/cash/${s.id}/close`, { counted, note }))) onDone(); }}>
    <Field label={t("cashCounted")}>{(i) => <input id={i} inputMode="numeric" autoFocus value={v} onChange={(e) => setV(e.target.value)} />}</Field>
    {diff !== null && <dl className="lines"><div><dt>{t("cashExpected")}</dt><dd><Money v={s.expected} /></dd></div><div className="sumline"><dt>{t("cashDiff")}</dt><dd className={diff ? "minus" : ""}>{diff ? <Money v={diff} /> : t("noDiff")}</dd></div></dl>}
    {!!diff && <Field label={t("cashDiffNote")}>{(i) => <input id={i} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>}
    <ErrorNote error={a.error} /><button className="primary" disabled={a.busy || counted === null || (!!diff && !note.trim())}>{t("cashClose")}</button></form></Dialog>;
}
function View() {
  const { t } = useT();
  const m = useMember();
  const { dateTime, time } = useTime();
  const { data, error, reload } = useApi<Data>("/cash", 20000);
  const { data: past, reload: reloadPast } = useApi<Closed[]>("/cash/history");
  const [dlg, setDlg] = useState<null | "in" | "out" | "advance" | "close" | { reverse: string }>(null);
  if (!data) return error ? <ErrorNote error={error} retry={reload} /> : <Loading />;
  const s = data.shift, mine = s && (s.mine || m.role === "owner");
  const done = async () => { setDlg(null); await Promise.all([reload(), reloadPast()]); };
  return <div className="stack"><h1>{t("navCash")}</h1>{error ? <ErrorNote error={error} retry={reload} /> : null}
    {!s && <Open key={data.lastCounted} last={data.lastCounted} onDone={done} />}
    {s && !mine && <p className="card">{t("cashOpenedBy")}: {s.by}, {dateTime(s.opened_at)}. {t("cashForeign")}</p>}
    {s && mine && <><section className="hero"><div><span>{t("cashExpected")}</span><strong className="big"><Money v={s.expected} /></strong></div><p>{t("cashOpenedBy")}: {s.by}, {dateTime(s.opened_at)}</p></section>
      <div className="order-layout"><div className="stack"><section className="card"><dl className="lines">
        <div><dt>{t("cashStart").replace(", ₸", "")}</dt><dd><Money v={s.opening_amount} /></dd></div><div><dt>{t("cashCame")}</dt><dd><Money v={s.cashIn} /></dd></div>{s.cashOut < 0 && <div><dt>{t("cashGone")}</dt><dd><Money v={s.cashOut} /></dd></div>}<div><dt>{t("cashMoves")}</dt><dd><Money v={s.movements.reduce((x, y) => x + y.amount, 0)} /></dd></div></dl></section>
      {s.movements.length > 0 && <ul className="list">{s.movements.map((x) => <li className="item" key={x.id}><span className="mid">{t(`m_${x.kind}`)} {x.reversed && <Badge kind="">{t("reversed")}</Badge>}<br /><small>{time(x.created_at)}, {x.by}. {x.reason}</small></span><strong><Money v={x.amount} /></strong>{(x.kind === "in" || x.kind === "out") && !x.reversed && <button className="link" onClick={() => setDlg({ reverse: x.id })}>{t("reverse")}</button>}</li>)}</ul>}</div>
      <aside className="card stack tight sum first"><button className="primary" onClick={() => setDlg("close")}><Icon name="lock" />{t("cashClose")}</button><div className="grid2" style={{ gap: 10, gridTemplateColumns: "1fr 1fr" }}><button onClick={() => setDlg("in")}><Icon name="down" size={18} />{t("cashIn")}</button><button onClick={() => setDlg("out")}><Icon name="up" size={18} />{t("cashOut")}</button></div><button onClick={() => setDlg("advance")}>{t("cashAdvance")}</button><Link className="btn" href="/expenses">{t("addExpense")}</Link></aside></div></>}
    <small>{t("cashNotFiscal")}</small>
    <section className="stack tight"><h2>{t("cashHistory")}</h2>{!past ? <Loading /> : past.length === 0 ? <Empty icon="history">{t("cashHistoryEmpty")}</Empty> : <ul className="list">{past.map((x) => <li className="item" key={x.id}><span className="mid">{dateTime(x.opened_at)} – {dateTime(x.closed_at)}, {x.by}<br /><small>{t("cashExpected")} <Money v={x.expected_amount} />{x.close_note && `. ${x.close_note}`}</small></span><span className="right"><strong><Money v={x.counted_amount} /></strong><br />{x.difference ? <Badge kind="bad">{t("cashDiff")} <Money v={x.difference} /></Badge> : <Badge kind="good">{t("noDiff")}</Badge>}</span></li>)}</ul>}</section>
    {(dlg === "in" || dlg === "out" || dlg === "advance") && <MoveDialog kind={dlg} onClose={() => setDlg(null)} onDone={done} />}
    {dlg === "close" && s && <CloseDialog s={s} onClose={() => setDlg(null)} onDone={done} />}
    {dlg && typeof dlg === "object" && <ReasonDialog title={t("reverse")} label={t("reason")} danger onClose={() => setDlg(null)} onSubmit={async (reason) => { await api("POST", `/cash/move/${dlg.reverse}/reverse`, { reason }); await done(); }} />}</div>;
}
export default function Page() { return <Shell allow={["owner", "admin"]}><View /></Shell>; }
