"use client";
import { useParams } from "next/navigation";
import { useState } from "react";
import { Shell, useMember } from "@/components/Shell";
import { EmployeeForm } from "@/components/EmployeeForm";
import { Ledger } from "@/components/Ledger";
import { Avatar, Check, Dialog, ErrorNote, Field, Loading, Money, ReasonDialog, useAction, useT } from "@/components/ui";
import type { Entry, Scheme, Settings } from "@/components/types";
import { api, toTiyn, useApi, uuid } from "@/lib/client";

type Card = { id: string; name: string; phone: string | null; role: "owner" | "admin" | "washer"; scheme_id: string | null; branch_id: string | null; active: boolean; has_login: boolean; balance: number; from: string; to: string; entries: Entry[] };
function Access({ e, reload }: { e: Card; reload: () => void }) {
  const { t } = useT();
  const [phone, setPhone] = useState("");
  const [secret, setSecret] = useState<string | null>(null);
  const a = useAction();
  return <section className="card stack tight"><h2>{t("access")}</h2>{e.has_login ? <div className="row between"><span>{e.phone}</span><button disabled={a.busy} onClick={() => a.run(async () => setSecret((await api("POST", `/staff/${e.id}/reset`)).password))}>{t("resetPassword")}</button></div>
    : <form className="row" onSubmit={(ev) => { ev.preventDefault(); void a.run(async () => { setSecret((await api("POST", `/staff/${e.id}/login`, { phone })).password); reload(); }); }}><input className="grow" type="tel" aria-label={t("phone")} placeholder="+7" value={phone} onChange={(ev) => setPhone(ev.target.value)} /><button disabled={a.busy || !phone}>{t("giveAccess")}</button></form>}
    <ErrorNote error={a.error} />{secret && <Dialog title={t("access")} onClose={() => setSecret(null)}><div className="stack"><p>{t("tempPassword")}</p><p className="secret">{secret}</p></div></Dialog>}</section>;
}
function View() {
  const { id } = useParams<{ id: string }>();
  const { t } = useT();
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const { data: e, error, reload } = useApi<Card>(`/staff/${id}${range ? `?from=${range.from}&to=${range.to}` : ""}`);
  const { data: s } = useApi<Settings>("/settings");
  const [kind, setKind] = useState<"payout" | "advance" | "bonus" | "fine">("payout");
  const [f, setF] = useState({ requestId: uuid(), amount: "", reason: "" });
  const [fromCash, setFromCash] = useState(false);
  const m = useMember();
  const [rev, setRev] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const a = useAction();
  if (!e || !s) return error ? <ErrorNote error={error} retry={reload} /> : <Loading />;
  const amount = toTiyn(f.amount), needReason = kind === "bonus" || kind === "fine";
  return <div className="stack"><section className="hero" style={{ alignItems: "center" }}><div className="row" style={{ flexWrap: "nowrap" }}><Avatar name={e.name} big /><div><h1>{e.name}</h1><span>{t(`role_${e.role}`)}</span></div></div><div><span>{t("balance")}</span><strong className="big"><Money v={e.balance} /></strong></div></section>
    <div className="order-layout"><div className="stack">
      <section className="card stack tight"><h2>{t("entry")}</h2><div className="tabs">{(["payout", "advance", "bonus", "fine"] as const).map((k) => <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{t(k)}</button>)}</div>
        <form className="stack tight" onSubmit={(ev) => { ev.preventDefault(); void a.run(async () => { await api("POST", `/staff/${id}/payroll`, { requestId: f.requestId, kind, amount, reason: f.reason, fromCash: fromCash && !needReason }); setF({ requestId: uuid(), amount: "", reason: "" }); await reload(); }); }}>
          <div className="grid2"><Field label={`${t("amount")}, ₸`}>{(i) => <input id={i} inputMode="numeric" value={f.amount} onChange={(ev) => setF({ ...f, amount: ev.target.value })} />}</Field><Field label={needReason ? t("reason") : `${t("note")}, ${t("optional")}`}>{(i) => <input id={i} value={f.reason} onChange={(ev) => setF({ ...f, reason: ev.target.value })} />}</Field></div>
          {!needReason && m.modules.cash && <Check label={t("fromCash")} checked={fromCash} onChange={setFromCash} />}
          <ErrorNote error={a.error} /><button className="primary" disabled={a.busy || !amount || (needReason && !f.reason.trim())}>{t(kind)} {amount ? <Money v={amount} /> : null}</button></form></section>
      <section className="stack tight"><div className="row"><Field label={t("from")}>{(i) => <input id={i} type="date" value={range?.from ?? e.from} onChange={(ev) => ev.target.value && setRange({ from: ev.target.value, to: range?.to ?? e.to })} />}</Field><Field label={t("to")}>{(i) => <input id={i} type="date" value={range?.to ?? e.to} onChange={(ev) => ev.target.value && setRange({ from: range?.from ?? e.from, to: ev.target.value })} />}</Field></div>
        <Ledger entries={e.entries} links onReverse={setRev} /></section></div>
      <aside className="stack"><section className="card"><EmployeeForm key={e.id} employee={e} schemes={s.schemes as Scheme[]} onSaved={() => { setSaved(true); void reload(); }} />{saved && <p className="note good" style={{ marginTop: 10 }}>{t("saved")}</p>}</section><Access e={e} reload={reload} /></aside></div>
    {rev && <ReasonDialog title={t("reverse")} label={t("reason")} danger onClose={() => setRev(null)} onSubmit={async (reason) => { await api("POST", `/payroll/${rev}/reverse`, { reason }); await reload(); }} />}</div>;
}
export default function Page() { return <Shell allow={["owner"]}><View /></Shell>; }
