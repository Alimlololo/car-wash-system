"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { api, fromBp, fromTiyn, toBp, toTiyn, useApi, uuid } from "@/lib/client";
import { roundToTenge } from "@/lib/money";
import { useMember } from "./Shell";
import { ClientPicker, NO_CLIENT, type ClientInput } from "./ClientPicker";
import { Avatar, ErrorNote, Field, Loading, Money, Tick, useAction, useT } from "./ui";
import { Car } from "./Car";
import { formatMoney } from "@/lib/money";
import type { Order, OrderRow, Settings } from "./types";

export function OrderForm({ order }: { order?: Order }) {
  const { t, nm } = useT();
  const m = useMember();
  const router = useRouter();
  const { data: s, error, reload } = useApi<Settings>("/settings");
  const { data: staff } = useApi<{ id: string; name: string; present: boolean }[]>(`/staff/workers${order ? `?branch=${order.branch_id}` : ""}`);
  const { data: board } = useApi<{ orders: OrderRow[] }>(order ? null : "/board");
  const [requestId] = useState(uuid);
  const [client, setClient] = useState<ClientInput>(NO_CLIENT);
  const [typeId, setTypeId] = useState(order?.vehicle_type_id ?? "");
  const [chosen, setChosen] = useState<string[]>(order?.lines.map((l) => l.service_id) ?? []);
  const [mode, setMode] = useState<"sum" | "percent">("sum");
  const [disc, setDisc] = useState(order?.discount ? fromTiyn(order.discount) : "");
  const [discReason, setDiscReason] = useState(order?.discount_reason ?? "");
  const [workers, setWorkers] = useState<{ id: string; name: string; share: string }[]>(order?.workers.map((w) => ({ id: w.employee_id, name: w.name, share: w.share_bp === null ? "" : fromBp(w.share_bp) })) ?? []);
  const [split, setSplit] = useState<"equal" | "manual">(order?.split ?? "equal");
  const [boxId, setBoxId] = useState(() => order ? order.box_id ?? "" : new URLSearchParams(location.search).get("box") ?? "");
  const [comment, setComment] = useState(order?.comment ?? "");
  const [reason, setReason] = useState("");
  const a = useAction();

  const price = useMemo(() => {
    const map = new Map(s?.prices.filter((p) => p.vehicle_type_id === typeId).map((p) => [p.service_id, { price: p.price, min: p.duration_min }]));
    // При правке выбранные раньше услуги сохраняют цену заказа.
    if (order && typeId === order.vehicle_type_id) for (const l of order.lines) map.set(l.service_id, { price: l.price, min: map.get(l.service_id)?.min ?? 0 });
    return map;
  }, [s, typeId, order]);
  if (error && !s) return <ErrorNote error={error} retry={reload} />;
  if (!s || !staff) return <Loading />;

  const ids = chosen.filter((i) => price.has(i));
  const subtotal = ids.reduce((x, i) => x + price.get(i)!.price, 0);
  const minutes = ids.reduce((x, i) => x + price.get(i)!.min, 0);
  const discValue = disc.trim() === "" ? 0 : mode === "sum" ? toTiyn(disc) : toBp(disc);
  const discount = discValue === null ? 0 : mode === "sum" ? discValue : roundToTenge(BigInt(subtotal) * BigInt(discValue), 10000n);
  const shares = workers.reduce((x, w) => x + (toBp(w.share) ?? 0), 0);
  const busy = new Set(board?.orders.filter((o) => o.status === "washing").map((o) => o.box_id));
  const boxes = s.boxes.filter((b) => b.branch_id === (order?.branch_id ?? s.branchId) && (b.active || b.id === boxId));
  // До выбора авто показываем самую низкую цену, чтобы услугу можно было отметить сразу.
  const from = (id: string) => { const all = s.prices.filter((p) => p.service_id === id).map((p) => p.price); return all.length ? t("priceFrom").replace("{p}", formatMoney(Math.min(...all))) : ""; };
  const services = s.services.filter((x) => x.active || chosen.includes(x.id));
  const people = [...staff, ...workers.filter((w) => !staff.some((x) => x.id === w.id)).map((w) => ({ ...w, present: true }))].sort((x, y) => Number(y.present) - Number(x.present));
  const toggle = (id: string) => setChosen((c) => c.includes(id) ? c.filter((x) => x !== id) : [...c, id]);
  const submit = (start: boolean) => a.run(async () => {
    const body = {
      vehicleTypeId: typeId, serviceIds: ids, discount: { mode, value: discValue ?? -1 }, discountReason: discReason, split,
      workers: workers.map((w) => ({ employeeId: w.id, shareBp: split === "manual" ? toBp(w.share) ?? 0 : null })), boxId: boxId || null, comment,
    };
    if (order) { await api("PUT", `/orders/${order.id}`, { ...body, reason }); router.push(`/orders/${order.id}`); }
    else { await api("POST", "/orders", { ...body, requestId, start, client }); router.push("/"); }
  });
  const ready = typeId && ids.length > 0 && !a.busy && (order?.status !== "ready" || reason.trim());

  return <div className="order-layout"><div className="stack">
    {!order && <section className="card stack tight"><h2>{t("client")} <small>{t("optional")}</small></h2>
      <ClientPicker autoFocus onChange={setClient} onType={(id) => { if (s.types.some((x) => x.id === id && x.active)) setTypeId(id); }} /></section>}
    <section className="card stack tight"><h2>{t("carType")}</h2><div className="tiles">{s.types.filter((x) => x.active || x.id === typeId).map((x) =>
      <button type="button" className="tile auto" key={x.id} aria-pressed={typeId === x.id} onClick={() => setTypeId(x.id)}><Car type={x.name} />{nm(x)}<Tick /></button>)}</div></section>
    {(["main", "extra"] as const).map((k) => services.some((x) => x.kind === k) && <section className="card stack tight" key={k}><h2>{t(k === "main" ? "services" : "extras")}</h2><div className="tiles">
      {services.filter((x) => x.kind === k).map((x) => { const p = price.get(x.id); return <button type="button" className="tile" key={x.id} disabled={!!typeId && !p} aria-pressed={(!typeId || !!p) && chosen.includes(x.id)} onClick={() => toggle(x.id)}>{nm(x)}<small className="num">{p ? <Money v={p.price} /> : typeId ? t("noPriceForType") : from(x.id)}</small><Tick /></button>; })}</div></section>)}
    <section className="card stack tight"><div className="row between"><h2>{t("workers")}</h2>{workers.length > 1 && <div className="seg small">{(["equal", "manual"] as const).map((x) => <button type="button" key={x} aria-pressed={split === x} onClick={() => setSplit(x)}>{t(x === "equal" ? "splitEqual" : "splitManual")}</button>)}</div>}</div>
      {people.length === 0 ? <small>{t("noWorkersYet")}</small> : <div className="tiles">{people.map((w) => <button type="button" className="tile who" key={w.id} aria-pressed={workers.some((x) => x.id === w.id)}
        onClick={() => setWorkers((c) => c.some((x) => x.id === w.id) ? c.filter((x) => x.id !== w.id) : [...c, { id: w.id, name: w.name, share: "" }])}><Avatar name={w.name} />{w.name}<Tick /></button>)}</div>}
      {split === "manual" && workers.length > 1 && <><div className="grid2">{workers.map((w) => <Field key={w.id} label={`${w.name}, %`}>{(id) => <input id={id} inputMode="decimal" value={w.share} onChange={(e) => setWorkers((c) => c.map((x) => x.id === w.id ? { ...x, share: e.target.value } : x))} />}</Field>)}</div>
        <small>{t("sharesSum")}: {fromBp(shares)}%</small></>}</section>
    <section className="card stack tight"><h2>{t("box")}</h2><div className="tiles">{[{ id: "", name: t("noBox") }, ...boxes].map((b) => <button type="button" className="tile" key={b.id} aria-pressed={boxId === b.id} onClick={() => setBoxId(b.id)}>{b.name}{busy.has(b.id) && <small>{t("busyBox")}</small>}<Tick /></button>)}</div>
      <Field label={t("comment")}>{(id) => <input id={id} value={comment} maxLength={500} onChange={(e) => setComment(e.target.value)} />}</Field></section>
  </div>
  <aside className="card stack sum">
    <dl className="lines">{ids.map((i) => <div key={i}><dt>{nm(services.find((x) => x.id === i)!)}</dt><dd><Money v={price.get(i)!.price} /></dd></div>)}{discount > 0 && <div><dt>{t("discount")}</dt><dd><Money v={-discount} /></dd></div>}</dl>
    <div className="stack tight"><div className="row between"><strong>{t("discount")}</strong><div className="seg small">{(["sum", "percent"] as const).map((x) => <button type="button" key={x} aria-pressed={mode === x} onClick={() => { setMode(x); setDisc(""); }}>{x === "sum" ? "₸" : "%"}</button>)}</div></div>
      <input aria-label={t("discount")} inputMode="decimal" value={disc} placeholder="0" onChange={(e) => setDisc(e.target.value)} />
      {m.role === "admin" && <small>{t("limit")}: {fromBp(m.maxDiscountBp)}%</small>}
      {discount > 0 && <input aria-label={t("discountReason")} placeholder={t("discountReason")} value={discReason} onChange={(e) => setDiscReason(e.target.value)} />}</div>
    {order?.status === "ready" && <Field label={t("editReason")}>{(id) => <input id={id} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>}
        <div className="paybar"><div className="row between"><span>{t("total")}{minutes > 0 && <><br /><small>{minutes} {t("minutes")}</small></>}</span><span className="big"><Money v={Math.max(0, subtotal - discount)} /></span></div>
      <ErrorNote error={a.error} />
      {order ? <button className="primary" disabled={!ready} onClick={() => submit(false)}>{t("saveOrder")}</button>
        : <div className="acts"><button className="primary" disabled={!ready} onClick={() => submit(true)}>{t("createStart")}</button><button disabled={!ready} onClick={() => submit(false)}>{t("createQueue")}</button></div>}</div>
  </aside></div>;
}
