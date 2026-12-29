"use client";
import { useEffect, useRef, useState } from "react";
import { BookingCard, BookingForm, type Booking } from "@/components/BookingDialogs";
import { Icon } from "@/components/icons";
import { Shell, useMember } from "@/components/Shell";
import { Badge, DayStep, ErrorNote, Loading, useT } from "@/components/ui";
import type { Settings } from "@/components/types";
import { useApi } from "@/lib/client";
import { addDays, dayLabel, monday, todayIn } from "@/lib/dates";

type Data = { open: string; close: string; now: string; boxes: { id: string; name: string }[]; bookings: Booking[] };
const PX = 1.6, STEP = 30; // точек на минуту и шаг сетки
const mins = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const live = (b: Booking) => b.status === "booked" || b.status === "arrived";

const soonest = (d: Data, day: string) => day === d.now.slice(0, 10) ? hm(Math.min(1410, Math.max(mins(d.open), Math.ceil(mins(d.now.slice(11)) / STEP) * STEP))) : d.open;

function View() {
  const { t, locale } = useT();
  const tz = useMember().timezone;
  const [day, setDay] = useState(() => todayIn(tz));
  const [week, setWeek] = useState(false);
  const from = week ? monday(day) : day, to = week ? addDays(from, 6) : day;
  const { data, error, reload } = useApi<Data>(`/bookings?from=${from}&to=${to}`, 20000);
  const { data: s } = useApi<Settings>("/settings");
  const [form, setForm] = useState<{ boxId: string; start: string; booking?: Booking } | null>(null);
  const [card, setCard] = useState<Booking | null>(null);
  const cal = useRef<HTMLDivElement>(null), ready = !!data && !!s;
  // Кнопка «Новая бронь» с главного экрана сразу открывает форму.
  useEffect(() => { if (ready && data!.boxes[0] && new URLSearchParams(location.search).has("new")) { history.replaceState(null, "", "/bookings"); setForm({ boxId: data!.boxes[0].id, start: `${day}T${soonest(data!, day)}` }); } }, [ready]);
  // Календарь открывается на текущем времени, а не на утренних часах.
  useEffect(() => { const el = cal.current, line = el?.querySelector<HTMLElement>(".now"); if (el) el.scrollTop = line ? Math.max(0, line.offsetTop - 110) : 0; }, [ready, day, week]);
  if (!data || !s) return error ? <ErrorNote error={error} retry={reload} /> : <Loading />;
  const done = () => { setForm(null); setCard(null); void reload(); };
  const today = data.now.slice(0, 10);
  // Ближайший шаг сетки сегодня, иначе открытие.
  const soon = soonest(data, day);
  const label = (b: Booking) => b.plate ?? b.client_name ?? b.client_phone ?? t("noPlate");
  const isLate = (b: Booking) => b.status === "booked" && b.start_local < data.now;
  const closed = data.bookings.filter((b) => !live(b));
  return <div className="stack"><div className="row between"><h1>{t("navBookings")}</h1><button className="primary" onClick={() => data.boxes[0] && setForm({ boxId: data.boxes[0].id, start: `${day}T${soon}` })}><Icon name="plus" />{t("newBooking")}</button></div>
    <div className="row"><div className="seg">{[false, true].map((w) => <button key={String(w)} aria-pressed={week === w} onClick={() => setWeek(w)}>{t(w ? "weekView" : "dayView")}</button>)}</div>
      <DayStep onPrev={() => setDay(addDays(day, week ? -7 : -1))} onNext={() => setDay(addDays(day, week ? 7 : 1))}><input type="date" aria-label={t("date")} style={{ width: 160 }} value={day} onChange={(e) => e.target.value && setDay(e.target.value)} /></DayStep>{day !== today && <button onClick={() => setDay(today)}>{t("today")}</button>}</div>
    {error ? <ErrorNote error={error} retry={reload} /> : null}
    {week ? weekGrid() : dayGrid()}
    {closed.length > 0 && <section className="stack tight"><h2>{t("closedBookings")}</h2><ul className="list">{closed.map((b) => <li key={b.id}><button className="item" style={{ width: "100%" }} onClick={() => setCard(b)}><span className="num">{week && `${dayLabel(b.start_local.slice(0, 10), locale)}, `}{b.start_local.slice(11)}</span><span>{label(b)}</span><Badge kind={b.status === "no_show" ? "bad" : ""}>{t(`bk_${b.status}`)}</Badge></button></li>)}</ul></section>}
    {form && <BookingForm s={s} slot={form} booking={form.booking} onClose={() => setForm(null)} onDone={done} />}
    {card && <BookingCard b={card} now={data.now} onClose={() => setCard(null)} onDone={done} onEdit={() => { setForm({ boxId: card.box_id, start: card.start_local, booking: card }); setCard(null); }} />}</div>;

  function dayGrid() {
    const at = (l: string) => (l.slice(0, 10) < day ? 0 : l.slice(0, 10) > day ? 1440 : mins(l.slice(11)));
    const mine = data!.bookings.filter(live);
    // Обычные часы работы; ночная мойка показывает сутки целиком. Брони вне часов расширяют сетку.
    const [o, c] = data!.open < data!.close ? [mins(data!.open), mins(data!.close)] : [0, 1440];
    const start = Math.floor(Math.min(o, ...mine.map((b) => at(b.start_local))) / 60) * 60, end = Math.ceil(Math.max(c, ...mine.map((b) => at(b.end_local))) / 60) * 60;
    const height = (end - start) * PX, nowAt = at(data!.now);
    const slots = Array.from({ length: (end - start) / STEP }, (_, i) => start + i * STEP);
    return <div className="card calbox" ref={cal} style={{ position: "relative" }}><div className="cal" style={{ ["--h" as string]: `${60 * PX}px` }}>
      <div className="hours"><h3>&nbsp;</h3><div className="track" style={{ height }}>{slots.filter((m) => m % 60 === 0 && m > start).map((m) => <span key={m} style={{ top: (m - start) * PX }}>{hm(m)}</span>)}</div></div>
      {data!.boxes.map((box) => <div key={box.id}><h3>{box.name}</h3><div className="track lane" style={{ height }}>
        {slots.map((m) => <button key={m} className="slot" aria-label={`${box.name}, ${hm(m)}`} style={{ top: (m - start) * PX, height: STEP * PX }} onClick={() => setForm({ boxId: box.id, start: `${day}T${hm(m)}` })} />)}
        {day === today && nowAt >= start && nowAt <= end && <div className="now" style={{ top: (nowAt - start) * PX }} />}
        {mine.filter((b) => b.box_id === box.id).map((b) => <button key={b.id} className={`bk ${b.status} ${isLate(b) ? "late" : ""}`} style={{ top: (at(b.start_local) - start) * PX, height: Math.max(22, (at(b.end_local) - at(b.start_local)) * PX - 2) }} onClick={() => setCard(b)}><b className="num">{b.start_local.slice(11)} {label(b)}</b><span>{b.client_name}</span></button>)}
      </div></div>)}</div></div>;
  }
  function weekGrid() {
    const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
    return <div className="card scroll" style={{ padding: 0 }}><table className="week"><thead><tr><th>{t("box")}</th>{days.map((d) => <th key={d} className={d === today ? "today" : ""}><button className="link" onClick={() => { setDay(d); setWeek(false); }}>{dayLabel(d, locale)}</button></th>)}</tr></thead>
      <tbody>{data!.boxes.map((box) => <tr key={box.id}><th>{box.name}</th>{days.map((d) => <td key={d}>{data!.bookings.filter((b) => live(b) && b.box_id === box.id && b.start_local.slice(0, 10) === d).map((b) => <button key={b.id} className="num" onClick={() => setCard(b)}><b>{b.start_local.slice(11)}</b> {label(b)}</button>)}{d >= today && <button className="add" aria-label={`${t("newBooking")}, ${box.name}, ${dayLabel(d, locale)}`} onClick={() => setForm({ boxId: box.id, start: `${d}T${d === today ? soon : data!.open}` })}>+</button>}</td>)}</tr>)}</tbody></table></div>;
  }
}
export default function Page() { return <Shell allow={["owner", "admin"]}><View /></Shell>; }
