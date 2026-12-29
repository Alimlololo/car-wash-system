"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, uuid } from "@/lib/client";
import { ClientPicker, NO_CLIENT } from "./ClientPicker";
import { MessageDialog } from "./MessageDialog";
import { Car } from "./Car";
import { formatMoney } from "@/lib/money";
import { Badge, Dialog, ErrorNote, Field, Money, Plate, ReasonDialog, Tick, useAction, useT } from "./ui";
import type { Settings } from "./types";

export type Booking = {
  id: string; box_id: string; status: "booked" | "arrived" | "cancelled" | "no_show"; starts_at: string; start_local: string; end_local: string; vehicle_type_id: string; type_name: string; type_name_kk: string;
  comment: string; cancel_reason: string; order_id: string | null; client_id: string | null; plate: string | null; client_name: string | null; client_phone: string | null; items: { id: string; name: string; nameKk: string }[]; price: number;
};
type Slot = { boxId: string; start: string };

export function BookingForm({ s, slot, booking, onClose, onDone }: { s: Settings; slot: Slot; booking?: Booking; onClose: () => void; onDone: () => void }) {
  const { t, nm } = useT();
  const [requestId] = useState(uuid);
  const [client, setClient] = useState(NO_CLIENT);
  const [boxId, setBoxId] = useState(slot.boxId);
  const [day, setDay] = useState(slot.start.slice(0, 10));
  const [time, setTime] = useState(slot.start.slice(11));
  const [typeId, setTypeId] = useState(booking?.vehicle_type_id ?? "");
  const [chosen, setChosen] = useState<string[]>(booking?.items.map((i) => i.id) ?? []);
  const [comment, setComment] = useState(booking?.comment ?? "");
  const price = new Map(s.prices.filter((p) => p.vehicle_type_id === typeId).map((p) => [p.service_id, p]));
  const from = (id: string) => { const all = s.prices.filter((p) => p.service_id === id).map((p) => p.price); return all.length ? t("priceFrom").replace("{p}", formatMoney(Math.min(...all))) : ""; };
  const ids = chosen.filter((i) => price.has(i));
  const auto = ids.reduce((x, i) => x + price.get(i)!.duration_min, 0);
  const old = booking ? (Date.parse(`${booking.end_local}Z`) - Date.parse(`${booking.start_local}Z`)) / 60000 : 0;
  const [dur, setDur] = useState(booking && old !== auto ? String(old) : "");
  const a = useAction();
  const save = async () => {
    const body = { boxId, start: `${day}T${time}`, duration: dur.trim() ? Number(dur) : null, vehicleTypeId: typeId, serviceIds: ids, comment };
    if (booking) await api("PUT", `/bookings/${booking.id}`, body); else await api("POST", "/bookings", { ...body, requestId, client });
  };
  return <Dialog title={t(booking ? "booking" : "newBooking")} onClose={onClose}><form onSubmit={async (e) => { e.preventDefault(); if (await a.run(save)) onDone(); }}>
    {!booking && <ClientPicker onChange={setClient} onType={(id) => { if (s.types.some((x) => x.id === id && x.active)) setTypeId(id); }} />}
    <div className="grid2" style={{ gridTemplateColumns: "1fr 1fr" }}><Field label={t("date")}>{(i) => <input id={i} type="date" required value={day} onChange={(e) => setDay(e.target.value)} />}</Field><Field label={t("bookingTime")}>{(i) => <input id={i} type="time" required value={time} onChange={(e) => setTime(e.target.value)} />}</Field>
      <Field label={t("box")}>{(i) => <select id={i} value={boxId} onChange={(e) => setBoxId(e.target.value)}>{s.boxes.filter((b) => b.branch_id === s.branchId && (b.active || b.id === boxId)).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>}</Field>
      <Field label={t("durationMin")}>{(i) => <input id={i} type="number" min={5} max={1440} value={dur} placeholder={auto ? String(auto) : t("durationAuto")} onChange={(e) => setDur(e.target.value)} />}</Field></div>
    <div className="stack tight"><h3>{t("carType")}</h3><div className="tiles">{s.types.filter((x) => x.active || x.id === typeId).map((x) => <button type="button" className="tile auto" key={x.id} aria-pressed={typeId === x.id} onClick={() => setTypeId(x.id)}><Car type={x.name} />{nm(x)}<Tick /></button>)}</div></div>
    <div className="stack tight"><h3>{t("services")}</h3><div className="tiles">{s.services.filter((x) => x.active || chosen.includes(x.id)).map((x) => { const p = price.get(x.id); return <button type="button" className="tile" key={x.id} disabled={!!typeId && !p} aria-pressed={(!typeId || !!p) && chosen.includes(x.id)} onClick={() => setChosen((c) => c.includes(x.id) ? c.filter((y) => y !== x.id) : [...c, x.id])}>{nm(x)}<small className="num">{p ? <Money v={p.price} /> : typeId ? t("noPriceForType") : from(x.id)}</small><Tick /></button>; })}</div></div>
    <Field label={t("comment")}>{(i) => <input id={i} value={comment} maxLength={500} onChange={(e) => setComment(e.target.value)} />}</Field>
    <ErrorNote error={a.error} /><button className="primary" disabled={a.busy || !typeId || !ids.length || !day || !time}>{t("save")} {ids.length > 0 && <Money v={ids.reduce((x, i) => x + price.get(i)!.price, 0)} />}</button></form></Dialog>;
}

export function BookingCard({ b, now, onClose, onEdit, onDone }: { b: Booking; now: string; onClose: () => void; onEdit: () => void; onDone: () => void }) {
  const { t, nm } = useT();
  const router = useRouter();
  const [cancel, setCancel] = useState(false);
  const [msg, setMsg] = useState(false);
  const a = useAction();
  const status = (body: object) => api("POST", `/bookings/${b.id}/status`, body);
  const act = async (f: () => Promise<unknown>) => { if (await a.run(f)) onDone(); };
  if (cancel) return <ReasonDialog title={t("cancelBooking")} label={t("cancelReason")} danger onClose={() => setCancel(false)} onSubmit={async (reason) => { await status({ status: "cancelled", reason }); onDone(); }} />;
  if (msg) return <MessageDialog to={{ id: b.client_id!, name: b.client_name, plate: b.plate, time: `${b.start_local.slice(8, 10)}.${b.start_local.slice(5, 7)} ${b.start_local.slice(11)}`, marketing: false }} onClose={() => setMsg(false)} onDone={() => setMsg(false)} />;
  return <Dialog title={`${t("booking")}, ${b.start_local.slice(11)}–${b.end_local.slice(11)}`} onClose={onClose}><div className="stack">
    <div className="row"><Plate value={b.plate} /><Badge kind={{ booked: "washing", arrived: "good", cancelled: "", no_show: "bad" }[b.status]}>{t(`bk_${b.status}`)}</Badge></div>
    {(b.client_name || b.client_phone) && <p>{b.client_name} {b.client_phone && <a href={`tel:${b.client_phone}`}>{b.client_phone}</a>}</p>}
    <p>{nm({ name: b.type_name, name_kk: b.type_name_kk })}: {b.items.map(nm).join(", ")}<br /><small>{t("approx")} <Money v={b.price} /></small></p>
    {b.comment && <p>{b.comment}</p>}{b.cancel_reason && <p className="note bad">{t("cancelReason")}: {b.cancel_reason}</p>}
    <ErrorNote error={a.error} />
    {b.status === "booked" && <><button className="primary" disabled={a.busy} onClick={() => a.run(async () => { const r = await api<{ id: string }>("POST", `/bookings/${b.id}/order`, {}); router.push(`/orders/${r.id}`); })}>{t("makeOrder")}</button>
      <div className="row"><button className="grow" onClick={onEdit}>{t("edit")}</button>{b.start_local <= now && <button className="grow" disabled={a.busy} onClick={() => act(() => status({ status: "no_show" }))}>{t("noShow")}</button>}<button className="link" onClick={() => setCancel(true)}>{t("cancelBooking")}</button></div></>}
    {b.status === "booked" && b.client_id && b.client_phone && <button onClick={() => setMsg(true)}>{t("writeWhatsapp")}</button>}
    {b.order_id && <button className="primary" onClick={() => router.push(`/orders/${b.order_id}`)}>{t("openOrder")}</button>}
    {(b.status === "cancelled" || b.status === "no_show") && <button disabled={a.busy} onClick={() => act(() => status({ status: "booked" }))}>{t("restore")}</button>}</div></Dialog>;
}
