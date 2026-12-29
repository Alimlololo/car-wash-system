"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Car } from "@/components/Car";
import { Gauge } from "@/components/Bars";
import type { Booking } from "@/components/BookingDialogs";
import { Icon } from "@/components/icons";
import { Shell, useMe, useMember, useTime } from "@/components/Shell";
import { Badge, Dialog, Empty, ErrorNote, Loading, Money, PayBadge, Plate, useAction, useT } from "@/components/ui";
import { Faces, OrderList, PayDialog } from "@/components/OrderBits";
import type { OrderRow, Settings } from "@/components/types";
import { api, ApiFail, useApi } from "@/lib/client";
import { dayIn, dayTitle } from "@/lib/dates";

type Board = { boxes: { id: string; name: string }[]; orders: OrderRow[]; unpaid: OrderRow[]; bookings: { id: string; box_id: string; starts_at: string; plate: string | null }[] };
type Day = { date: string; revenue: number; received: number; dayDebt: number; methods: { name: string; name_kk: string; amount: number }[] };

function Hello({ now }: { now: number }) {
  const { t, locale } = useT();
  const { me } = useMe();
  const m = useMember();
  const h = Number(new Intl.DateTimeFormat("en-GB", { timeZone: m.timezone, hour: "2-digit", hourCycle: "h23" }).format(now));
  return <div className="hello row between"><div><h1>{t(h >= 5 && h < 12 ? "greetMorning" : h >= 12 && h < 18 ? "greetDay" : "greetEvening")}, {me.name.split(" ")[0]}!</h1><small>{dayTitle(dayIn(m.timezone, new Date(now)), locale)}</small></div>
    <div className="row">{m.modules.bookings && <Link className="btn" href="/bookings?new=1"><Icon name="bookings" />{t("newBooking")}</Link>}<Link className="btn" href="/expenses?new=1"><Icon name="expenses" />{t("addExpense")}</Link><Link className="btn primary" href="/orders/new"><Icon name="plus" />{t("newOrder")}</Link></div></div>;
}
function BoardView() {
  const { t, nm } = useT();
  const m = useMember();
  const { time } = useTime();
  const { data, error, reload } = useApi<Board>("/board", 10000);
  const { data: s } = useApi<Settings>("/settings");
  const { data: r, reload: reloadDay } = useApi<Day>(`/report/day?branch=${m.currentBranchId}`, 30000);
  const { data: today, reload: reloadToday } = useApi<OrderRow[]>(r ? `/orders?date=${r.date}&branch=${m.currentBranchId}` : null, 30000);
  const { data: books } = useApi<{ now: string; bookings: Booking[] }>(m.modules.bookings && r ? `/bookings?from=${r.date}&to=${r.date}` : null, 30000);
  const [now, setNow] = useState(() => Date.now());
  const [pay, setPay] = useState<OrderRow | null>(null);
  const [place, setPlace] = useState<OrderRow | null>(null);
  const [noWorkers, setNoWorkers] = useState<OrderRow | null>(null);
  const a = useAction();
  useEffect(() => { const h = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(h); }, []);
  if (!data) return error ? <ErrorNote error={error} retry={reload} /> : <Loading />;
  const refresh = async () => { await Promise.all([reload(), reloadDay(), reloadToday()]); };
  const washing = data.orders.filter((o) => o.status === "washing"), queue = data.orders.filter((o) => o.status === "queued");
  const go = (o: OrderRow, body: object) => a.run(async () => {
    try { await api("POST", `/orders/${o.id}/status`, body); }
    catch (e) { if (e instanceof ApiFail && e.code === "workers_required") { setNoWorkers(o); return; } throw e; }
    setPlace(null); setNoWorkers(null); await refresh();
  });
  const minutes = (o: OrderRow) => o.started_at ? Math.max(0, Math.floor((now - Date.parse(o.started_at)) / 60000)) : 0;
  const busy = new Set(washing.map((o) => o.box_id));
  const loose = washing.filter((o) => !data.boxes.some((b) => b.id === o.box_id));
  const next = (id: string) => data.bookings.filter((x) => x.box_id === id).map((x) => <Link key={x.id} href="/bookings" className="next"><Icon name="bookings" size={16} />{t("nextBooking")} {time(x.starts_at)}{x.plate && `, ${x.plate}`}</Link>);
  const car = (o: OrderRow, name: string, boxId?: string) => {
    const min = minutes(o), late = o.duration_min > 0 && min > o.duration_min;
    const label = o.duration_min === 0 ? "minGoing" : late ? "minOver" : "minLeft", n = o.duration_min === 0 ? min : Math.abs(o.duration_min - min);
    return <section key={o.id} className={`box on${late ? " late" : ""}`}>
      <div className="scene"><h2>{name}</h2><Badge kind={late ? "bad" : "washing"}>{t(label).replace("{n}", String(n))}</Badge><Car type={o.vehicle_type_name} /><div className="bar"><i style={{ width: `${o.duration_min ? Math.min(100, (min / o.duration_min) * 100) : 0}%` }} /></div></div>
      <div className="info"><Link href={`/orders/${o.id}`}><Plate value={o.plate} /></Link><div>{o.items.map(nm).join(", ")}</div>{o.workers.length > 0 && <div className="row" style={{ flexWrap: "nowrap", gap: 8, ["--face-bg" as string]: "var(--card)" }}><Faces names={o.workers} /><small className="cut" aria-hidden>{o.workers.map((w) => w.split(" ")[0]).join(", ")}</small></div>}</div>
      <div className="foot"><div className="row money"><strong><Money v={o.total} /></strong><PayBadge paid={o.paid} total={o.total} /></div>
        <div className="row">{o.paid < o.total && <button onClick={() => setPay(o)}>{t("payment")}</button>}<button className="soft" disabled={a.busy} onClick={() => go(o, { status: "ready" })}>{t("done")}</button></div>{boxId && next(boxId)}</div></section>;
  };
  const nowLocal = books?.now ?? "";
  const soon = (books?.bookings ?? []).filter((b) => b.status === "booked" && b.end_local > nowLocal).sort((x, y) => x.start_local.localeCompare(y.start_local)).slice(0, 4);
  const events = (today ?? []).flatMap((o) => o.status === "cancelled" ? [] : [{ o, at: o.created_at, key: "evCame" as const }, ...(o.started_at ? [{ o, at: o.started_at, key: "evStarted" as const }] : []), ...(o.ready_at ? [{ o, at: o.ready_at, key: "evReady" as const }] : [])]).sort((x, y) => y.at.localeCompare(x.at));
  // У одной машины показываем только последнее событие, иначе лента повторяется.
  const last = events.filter((e, i) => events.findIndex((x) => x.o.id === e.o.id) === i).slice(0, 4);
  return <div className="stack"><Hello now={now} />{error ? <ErrorNote error={error} retry={reload} /> : null}<ErrorNote error={a.error} />
    <div className="home"><div className="stack">
      <section className="card stack tight"><div className="head"><h2>{t("boxesTitle")}</h2></div>
        <div className="boxes"><div>{data.boxes.map((b) => { const o = washing.find((x) => x.box_id === b.id); return o ? car(o, b.name, b.id) : <section key={b.id} className="box empty-box"><div className="scene"><h2>{b.name}</h2><Badge kind="">{t("boxFree")}</Badge></div><div className="info">{next(b.id)}</div><div className="foot"><Link className="btn" href={`/orders/new?box=${b.id}`}>{t("putCar")}</Link></div></section>; })}{loose.map((o) => car(o, t("noBox")))}</div></div></section>
      <div className="pair">
        <section className="card stack tight queue"><div className="head"><h2>{t("queue")} {queue.length > 0 && <Badge kind="">{queue.length}</Badge>}</h2></div>
          {queue.length === 0 ? <Empty icon="queue">{t("queueEmpty")}</Empty> : <ul className="list">{queue.map((o) => <li className="item" key={o.id}><span className="mid"><Link href={`/orders/${o.id}`} style={{ textDecoration: "none" }}><Plate value={o.plate} /></Link><br /><small>{o.items.map(nm).join(", ")}, <Money v={o.total} /><br />{o.vehicle_type_name}, {time(o.created_at)}</small></span>
            <button className="soft" disabled={a.busy} onClick={() => o.box_id && !busy.has(o.box_id) ? go(o, { status: "washing" }) : setPlace(o)}>{t("start")}</button></li>)}</ul>}</section>
        {data.unpaid.length > 0 && <section className="card stack tight"><div className="head"><h2>{t("waitPay")} <Badge kind="warn">{data.unpaid.length}</Badge></h2></div><ul className="list">{data.unpaid.map((o) => <li className="item" key={o.id}><span className="mid"><Link href={`/orders/${o.id}`} style={{ textDecoration: "none" }}><Plate value={o.plate} /></Link><br /><small>{o.vehicle_type_name}, {t("readyAt").toLowerCase()} {time(o.ready_at!)}</small></span>
          <button onClick={() => setPay(o)}>{t("takePayment")} <strong><Money v={o.total - o.paid} /></strong></button></li>)}</ul></section>}</div>
      <section className="card stack tight"><div className="head"><h2>{t("todayOrders")}</h2><Link className="btn icon" href="/orders" aria-label={t("allOrders")}><Icon name="arrow" size={20} /></Link></div>
        {!today ? <Loading /> : today.length === 0 ? <Empty icon="orders">{t("ordersEmpty")}</Empty> : <OrderList orders={today.slice(0, 8)} short />}</section></div>
      <aside className="stack">
        <section className="card stack tight"><div className="head"><h2>{t("moneyToday")}</h2><Link className="btn icon" href="/report" aria-label={t("reportDay")}><Icon name="arrow" size={20} /></Link></div>{r && <><Gauge total={r.received} label={t("moneyGot")} empty={t("moneyEmpty")} other={t("otherMethods")} parts={r.methods.map((x) => ({ name: nm(x), value: x.amount }))}>
          <li className="cutline"><span>{t("revenue")}</span><strong><Money v={r.revenue} /></strong></li>{r.dayDebt > 0 && <li><span>{t("debt")}</span><strong><Money v={r.dayDebt} /></strong></li>}</Gauge></>}</section>
        {(m.modules.bookings || last.length > 0) && <section className="card stack tight">{m.modules.bookings && <><div className="head"><h2>{t("upcoming")}</h2><Link className="btn icon" href="/bookings" aria-label={t("navBookings")}><Icon name="arrow" size={20} /></Link></div>
          {books && (soon.length === 0 ? <Empty icon="bookings">{t("upcomingEmpty")}</Empty> : <ul className="feed">{soon.map((b) => <li key={b.id}><Link href="/bookings"><span className="when num">{b.start_local.slice(11)}</span><span className="cut"><strong>{b.client_name || b.client_phone || t("noPlate")}</strong><br /><small>{[data.boxes.find((x) => x.id === b.box_id)?.name, b.plate].filter(Boolean).join(", ")}</small></span></Link></li>)}</ul>)}</>}
          {last.length > 0 && <><h3 style={{ marginTop: 6 }}>{t("recent")}</h3><ul className="feed">{last.map((e) => <li key={e.o.id}><Link className="plain" href={`/orders/${e.o.id}`}><small className="num">{time(e.at)}</small><span><strong className="num">{e.o.plate ?? `№ ${e.o.no}`}</strong> {t(e.key)}</span></Link></li>)}</ul></>}</section>}
      </aside></div>
    {pay && s && <PayDialog order={pay} methods={s.methods} onClose={() => setPay(null)} onDone={() => { setPay(null); void refresh(); }} />}
    {place && <Dialog title={t("toBox")} onClose={() => setPlace(null)}><div className="stack"><ErrorNote error={a.error} /><div className="tiles">{data.boxes.map((b) => <button className="tile" key={b.id} disabled={busy.has(b.id) || a.busy} onClick={() => go(place, { status: "washing", boxId: b.id })}>{b.name}{busy.has(b.id) && <small>{t("busyBox")}</small>}</button>)}<button className="tile" disabled={a.busy} onClick={() => go(place, { status: "washing", boxId: null })}>{t("noBox")}</button></div></div></Dialog>}
    {noWorkers && <Dialog title={t("workers")} onClose={() => setNoWorkers(null)}><div className="stack"><p>{t("noWorkersConfirm")}</p><div className="row end"><Link className="btn" href={`/orders/${noWorkers.id}?edit=1`}>{t("edit")}</Link><button className="primary" disabled={a.busy} onClick={() => go(noWorkers, { status: "ready", noWorkers: true })}>{t("yes")}</button></div></div></Dialog>}
  </div>;
}
export default function Page() { return <Shell allow={["owner", "admin"]}><BoardView /></Shell>; }
