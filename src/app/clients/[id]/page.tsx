"use client";
import Link from "next/link";
import QRCode from "qrcode";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { Shell, useMember, useTime } from "@/components/Shell";
import { MessageDialog } from "@/components/MessageDialog";
import { Icon } from "@/components/icons";
import { Avatar, Badge, Dialog, Empty, ErrorNote, Field, Loading, Money, Plate, useAction, useT } from "@/components/ui";
import { api, useApi } from "@/lib/client";

type Card = {
  id: string; name: string | null; phone: string | null; notes: string; visits: number; spent: number; debt: number; last_visit: string | null; erase_requested_at: string | null;
  vehicles: { id: string; plate: string | null; type_name: string | null; type_name_kk: string | null }[];
  orders: { id: string; no: number; status: "queued" | "washing" | "ready" | "cancelled"; total: number; created_at: string; plate: string | null; items: { name: string; nameKk: string }[] }[];
  messages: { id: string; name: string; created_at: string; by: string | null }[];
  consents: { kind: "processing" | "marketing"; method: "admin" | "qr"; given_at: string; withdrawn_at: string | null }[];
};
function Edit({ c, onSaved }: { c: Card; onSaved: () => Promise<void> }) {
  const { t } = useT();
  const [f, setF] = useState({ name: c.name ?? "", phone: c.phone ?? "", notes: c.notes });
  const [ok, setOk] = useState(false);
  const a = useAction();
  return <form className="card stack tight" onChange={() => setOk(false)} onSubmit={async (e) => { e.preventDefault(); if (await a.run(async () => { await api("PUT", `/clients/${c.id}`, f); await onSaved(); })) setOk(true); }}>
    <div className="grid2"><Field label={t("clientName")}>{(i) => <input id={i} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field><Field label={t("phone")}>{(i) => <input id={i} type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />}</Field></div>
    <Field label={t("notes")}>{(i) => <textarea id={i} rows={3} maxLength={2000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />}</Field>
    <ErrorNote error={a.error} /><div className="row"><button className="primary" disabled={a.busy}>{t("save")}</button>{ok && <span className="note good" role="status">{t("saved")}</span>}</div></form>;
}
function View() {
  const { id } = useParams<{ id: string }>();
  const { t, nm } = useT();
  const m = useMember();
  const router = useRouter();
  const { dateTime } = useTime();
  const { data: c, error, reload } = useApi<Card>(`/clients/${id}`);
  const [plate, setPlate] = useState("");
  const [link, setLink] = useState<{ url: string; img: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [msg, setMsg] = useState(false);
  const [erase, setErase] = useState(false);
  const a = useAction();
  if (!c) return error ? <ErrorNote error={error} retry={reload} /> : <Loading />;
  const marketing = c.consents.some((x) => x.kind === "marketing" && !x.withdrawn_at);
  // Ключ идёт после #, поэтому не попадает в журналы сервера.
  const makeLink = () => a.run(async () => { const { token } = await api<{ token: string }>("POST", `/clients/${id}/link`); const url = `${location.origin}/consent#${token}`; setCopied(false); setLink({ url, img: await QRCode.toDataURL(url, { width: 480, margin: 2 }) }); });
  return <div className="stack"><div className="row between"><div className="row" style={{ flexWrap: "nowrap" }}><Avatar name={c.name || "?"} big /><h1>{c.name || c.phone || c.vehicles[0]?.plate || t("client")}</h1></div>{c.phone && !c.erase_requested_at && <button className="primary" onClick={() => setMsg(true)}><Icon name="message" />{t("writeWhatsapp")}</button>}</div>
    {c.erase_requested_at && <p className="note warn">{t("eraseAsked")} {dateTime(c.erase_requested_at)}.</p>}<ErrorNote error={a.error} />
    <div className="stats"><div className="stat"><span>{t("visits")}</span><b>{c.visits}</b></div><div className="stat"><span>{t("spent")}</span><b><Money v={c.spent} /></b></div><div className="stat"><span>{t("lastVisit")}</span><b>{c.last_visit ? dateTime(c.last_visit) : t("never")}</b></div>{c.debt > 0 && <div className="stat"><span>{t("left")}</span><b className="minus"><Money v={c.debt} /></b></div>}</div>
    <div className="order-layout"><div className="stack"><Edit key={c.id} c={c} onSaved={reload} />
      <section className="stack tight"><h2>{t("history")}</h2>{c.orders.length === 0 ? <Empty icon="history">{t("historyEmpty")}</Empty> : <ul className="list">{c.orders.map((o) => <li key={o.id}><Link className="item" href={`/orders/${o.id}`}><strong>№ {o.no}</strong><span className="mid">{o.items.map(nm).join(", ")}<br /><small>{dateTime(o.created_at)}{o.plate && `, ${o.plate}`}</small></span><Badge kind={o.status}>{t(`st_${o.status}`)}</Badge><strong><Money v={o.total} /></strong></Link></li>)}</ul>}</section></div>
    <aside className="stack"><section className="card stack tight"><h2>{t("cars_")}</h2>{c.vehicles.map((v) => <div className="row" key={v.id}><Plate value={v.plate} /><small>{v.type_name && nm({ name: v.type_name, name_kk: v.type_name_kk ?? "" })}</small></div>)}
        <form className="row" onSubmit={(e) => { e.preventDefault(); void a.run(async () => { await api("POST", `/clients/${id}/vehicles`, { plate }); setPlate(""); await reload(); }); }}><input className="grow" style={{ width: 120 }} aria-label={t("plate")} placeholder={t("plate")} value={plate} onChange={(e) => setPlate(e.target.value)} /><button aria-label={t("addCar")} disabled={a.busy || plate.trim().length < 3}>{t("add")}</button></form></section>
      <section className="card stack tight"><h2>{t("consents")}</h2><ul className="rows">{c.consents.map((x, i) => <li key={i}><span>{t(`c_${x.kind}`)}: {t(x.withdrawn_at ? "withdrawn" : "given")} {dateTime(x.withdrawn_at ?? x.given_at)}<br /><small>{t(x.method === "qr" ? "byQr" : "byAdmin")}</small></span></li>)}</ul>
        <button disabled={a.busy} onClick={() => a.run(async () => { await api("POST", `/clients/${id}/marketing`, { given: !marketing }); await reload(); })}>{t(marketing ? "stopMarketing" : "giveMarketing")}</button>
        <button disabled={a.busy} onClick={makeLink}>{t("clientLink")}</button>{m.role === "owner" && <button className="link" onClick={() => setErase(true)}>{t("erase")}</button>}</section>
      {c.messages.length > 0 && <section className="card stack tight"><h2>{t("messages")}</h2><ul className="rows">{c.messages.map((x) => <li key={x.id}><span>{x.name}<br /><small>{dateTime(x.created_at)}{x.by && `, ${x.by}`}</small></span></li>)}</ul></section>}</aside></div>
    {msg && <MessageDialog to={{ id: c.id, name: c.name, plate: c.vehicles[0]?.plate ?? null, marketing }} onClose={() => setMsg(false)} onDone={() => { setMsg(false); void reload(); }} />}
    {link && <Dialog title={t("clientLink")} onClose={() => { setLink(null); void reload(); }}><div className="stack"><img className="qr" src={link.img} alt="QR" /><p>{t("clientLinkHint")}</p><button onClick={() => a.run(async () => { await navigator.clipboard.writeText(link.url); setCopied(true); })}>{t(copied ? "copied" : "copy")}</button></div></Dialog>}
    {erase && <Dialog title={t("erase")} onClose={() => setErase(false)}><div className="stack"><p>{t("eraseHint")}</p><ErrorNote error={a.error} /><div className="row end"><button onClick={() => setErase(false)}>{t("cancel")}</button><button className="danger" disabled={a.busy} onClick={async () => { if (await a.run(() => api("POST", `/clients/${id}/erase`))) router.replace("/clients"); }}>{t("erase")}</button></div></div></Dialog>}</div>;
}
export default function Page() { return <Shell allow={["owner", "admin"]}><View /></Shell>; }
