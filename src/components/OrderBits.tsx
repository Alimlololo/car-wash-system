"use client";
import Link from "next/link";
import { useState } from "react";
import { api, fromTiyn, toTiyn, uuid } from "@/lib/client";
import { useTime } from "./Shell";
import { Avatar, Badge, Dialog, ErrorNote, Field, Money, PayBadge, Plate, useAction, useT } from "./ui";
import type { Method, OrderRow } from "./types";

/** Таблица заказов. На узком экране те же строки складываются в карточки, разметка одна. */
export function OrderList({ orders, short }: { orders: OrderRow[]; short?: boolean }) {
  const { t, nm } = useT();
  const { dateTime, time } = useTime();
  return <ul className="orders"><li className="cap" aria-hidden><span>№</span><span>{t("plate")}</span><span>{t("colCar")}</span><span>{t("client")}</span><span>{t("workers")}</span><span>{t("amount")}</span><span>{t("colStatus")}</span><span>{t("payment")}</span></li>{orders.map((o) => <li key={o.id}><Link href={`/orders/${o.id}`}>
    <span className="o-no num"><span className="sr">№ </span>{o.no}</span><span className="o-plate"><Plate value={o.plate} /></span>
    <span className="o-car">{o.items.map(nm).join(", ")}<br /><small>{o.vehicle_type_name}, <span className="num">{(short ? time : dateTime)(o.created_at)}</span></small></span>
    <span className="o-client cut">{o.client_name || <span className="num">{o.client_phone}</span>}</span><span className="o-who"><Faces names={o.workers} /></span>
    <strong className="o-sum num"><Money v={o.total} /></strong><span className="o-st"><Badge kind={o.status}>{t(`st_${o.status}`)}</Badge></span><span className="o-pay">{o.status !== "cancelled" && <PayBadge paid={o.paid} total={o.total} />}</span></Link></li>)}</ul>;
}
export const Faces = ({ names }: { names: string[] }) => names.length ? <span className="faces" title={names.join(", ")}>{names.slice(0, 3).map((n) => <Avatar key={n} name={n} />)}<span className="sr">{names.join(", ")}</span></span> : null;
export function PayDialog({ order, methods, onClose, onDone }: { order: { id: string; no: number; total: number; paid: number }; methods: Method[]; onClose: () => void; onDone: () => void }) {
  const { t, nm } = useT();
  const left = order.total - order.paid;
  const active = methods.filter((m) => m.active);
  const [rows, setRows] = useState(() => active.map((m) => ({ id: m.id, requestId: uuid(), v: "" })));
  const a = useAction();
  const parts = rows.map((r) => ({ requestId: r.requestId, methodId: r.id, amount: r.v.trim() ? toTiyn(r.v) : 0 }));
  const bad = parts.some((p) => p.amount === null);
  const sum = parts.reduce((x, p) => x + (p.amount ?? 0), 0);
  const fill = (id: string) => setRows((c) => c.map((r) => ({ ...r, v: r.id === id ? fromTiyn(left) : "" })));
  return <Dialog title={`${t("takePayment")}, № ${order.no}`} onClose={onClose}><form onSubmit={async (e) => { e.preventDefault(); if (await a.run(() => api("POST", `/orders/${order.id}/payments`, { parts: parts.filter((p) => p.amount) }))) onDone(); }}>
    <div className="row between due"><span>{t("left")}</span><span className="big"><Money v={left} /></span></div>
    {rows.map((r) => { const m = active.find((x) => x.id === r.id)!; return <div className="payrow" key={r.id}><button type="button" onClick={() => fill(r.id)}>{nm(m)}</button><input aria-label={`${nm(m)}, ₸`} inputMode="numeric" value={r.v} placeholder="0" onChange={(e) => setRows((c) => c.map((x) => x.id === r.id ? { ...x, v: e.target.value } : x))} /></div>; })}
    <small>{t("mixedHint")}</small><ErrorNote error={a.error} />
    <button className="primary" disabled={a.busy || bad || sum <= 0 || sum > left}>{t("takePayment")} {sum > 0 && <Money v={sum} />}</button></form></Dialog>;
}
export function RefundDialog({ orderId, paid, methods, onClose, onDone }: { orderId: string; paid: number; methods: Method[]; onClose: () => void; onDone: () => void }) {
  const { t, nm } = useT();
  const [requestId] = useState(uuid);
  const [method, setMethod] = useState(methods[0]?.id ?? "");
  const [v, setV] = useState(fromTiyn(paid));
  const [reason, setReason] = useState("");
  const a = useAction();
  const amount = toTiyn(v);
  return <Dialog title={t("refund")} onClose={onClose}><form onSubmit={async (e) => { e.preventDefault(); if (await a.run(() => api("POST", `/orders/${orderId}/refund`, { requestId, methodId: method, amount, reason }))) onDone(); }}>
    <Field label={`${t("amount")}, ₸`}>{(id) => <input id={id} inputMode="numeric" value={v} onChange={(e) => setV(e.target.value)} />}</Field>
    <Field label={t("payment")}>{(id) => <select id={id} value={method} onChange={(e) => setMethod(e.target.value)}>{methods.map((m) => <option key={m.id} value={m.id}>{nm(m)}</option>)}</select>}</Field>
    <Field label={t("reason")}>{(id) => <input id={id} value={reason} required onChange={(e) => setReason(e.target.value)} />}</Field>
    <ErrorNote error={a.error} /><button className="danger" disabled={a.busy || !amount || !reason.trim()}>{t("refundMake")}</button></form></Dialog>;
}
