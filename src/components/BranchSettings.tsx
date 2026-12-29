"use client";
import { useState } from "react";
import { api, useApi } from "@/lib/client";
import { useMe, useTime } from "./Shell";
import { Badge, Check, Dialog, ErrorNote, Field, Loading, Money, useAction, useT } from "./ui";
import type { Branch, Settings } from "./types";

function BranchDialog({ b, onClose, onDone }: { b: Branch | null; onClose: () => void; onDone: () => Promise<void> }) {
  const { t } = useT();
  const [f, setF] = useState({ name: b?.name ?? "", address: b?.address ?? "", openTime: b?.open_time ?? "09:00", closeTime: b?.close_time ?? "21:00", active: b?.active ?? true });
  const a = useAction();
  return <Dialog title={b?.name ?? t("addBranch")} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); void a.run(async () => { await (b ? api("PUT", `/settings/branches/${b.id}`, f) : api("POST", "/settings/branches", f)); await onDone(); }); }}>
    <Field label={t("branchName")}>{(i) => <input id={i} required maxLength={100} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field><Field label={t("address")}>{(i) => <input id={i} maxLength={300} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} />}</Field>
    <div className="grid2"><Field label={t("openTime")}>{(i) => <input id={i} type="time" required value={f.openTime} onChange={(e) => setF({ ...f, openTime: e.target.value })} />}</Field><Field label={t("closeTime")}>{(i) => <input id={i} type="time" required value={f.closeTime} onChange={(e) => setF({ ...f, closeTime: e.target.value })} />}</Field></div>
    {b ? <Check label={t("branchActive")} checked={f.active} onChange={(active) => setF({ ...f, active })} /> : <small>{t("branchHint")}</small>}
    <ErrorNote error={a.error} /><button className="primary" disabled={a.busy || !f.name.trim()}>{t("save")}</button></form></Dialog>;
}
export function Branches({ s, onSaved, submitLabel }: { s: Settings; onSaved: () => Promise<void>; submitLabel?: string }) {
  const { t } = useT();
  const { reload } = useMe();
  const [open, setOpen] = useState<Branch | null | "new">(null);
  // В мастере onSaved ведёт на следующий шаг, поэтому список обновляем отдельно.
  const [list, setList] = useState([...s.branches.map((b) => ({ ...b, active: true })), ...(s.closedBranches ?? []).map((b) => ({ ...b, active: false }))]);
  const done = async () => { setOpen(null); const n = await api<Settings>("GET", "/settings"); setList([...n.branches.map((b) => ({ ...b, active: true })), ...n.closedBranches!.map((b) => ({ ...b, active: false }))]); await reload(); if (!submitLabel) await onSaved(); };
  return <div className="stack"><ul className="list">{list.map((b) => <li className="item" key={b.id}><span className="mid"><strong>{b.name}</strong><br /><small className="num">{[b.address, `${b.open_time}–${b.close_time}`].filter(Boolean).join(", ")}</small></span>{!b.active && <Badge kind="">{t("branchClosed")}</Badge>}<button type="button" onClick={() => setOpen(b)}>{t("edit")}</button></li>)}</ul>
    <div className="row"><button type="button" onClick={() => setOpen("new")}>+ {t("addBranch")}</button>{submitLabel && <button type="button" className="primary" onClick={() => void onSaved()}>{submitLabel}</button>}</div>
    {open && <BranchDialog b={open === "new" ? null : open} onClose={() => setOpen(null)} onDone={done} />}</div>;
}
type Sub = { plan: string | null; price: number | null; maxBranches: number | null; maxEmployees: number | null; paidUntil: string | null; state: "active" | "warning" | "grace" | "expired"; branches: number; employees: number; payments: { id: string; kind: "payment" | "reversal"; amount: number; from: string; to: string; at: string }[] };
export function Subscription() {
  const { t } = useT();
  const { day, dateTime } = useTime();
  const { data: s, error, reload } = useApi<Sub>("/subscription");
  if (!s) return error ? <ErrorNote error={error} retry={reload} /> : <Loading />;
  return <div className="stack"><dl className="lines"><div><dt>{t("tariff")}</dt><dd>{s.plan ?? t("noPlan")}{s.price !== null && <>, <Money v={s.price} /> {t("perBranchMonth")}</>}</dd></div><div><dt>{t("paidUntilField")}</dt><dd>{s.paidUntil ? day(s.paidUntil) : t("noLimit")}</dd></div><div><dt>{t("branches")}</dt><dd>{s.branches}{s.maxBranches && ` / ${s.maxBranches}`}</dd></div><div><dt>{t("employeesCount")}</dt><dd>{s.employees}{s.maxEmployees && ` / ${s.maxEmployees}`}</dd></div></dl><small>{t("subHint")}</small>
    {s.payments.length > 0 && <><h2>{t("subPayments")}</h2><ul className="list">{s.payments.map((p) => <li className="item" key={p.id}><span className="mid">{p.kind === "reversal" && `${t("m_reversal")}: `}{day(p.from)} – {day(p.to)}<br /><small>{dateTime(p.at)}</small></span><strong><Money v={p.amount} /></strong></li>)}</ul></>}</div>;
}
