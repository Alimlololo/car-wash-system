"use client";
import { useState } from "react";
import { Shell, useMember, useTime } from "@/components/Shell";
import { Icon } from "@/components/icons";
import { Dialog, Empty, ErrorNote, Field, Loading, useAction, useT } from "@/components/ui";
import { api, useApi } from "@/lib/client";
import { addDays, dayLabel, monday, todayIn } from "@/lib/dates";
type Shift = { employee_id: string; date: string; start: string | null; end: string | null; check_in_at: string | null; check_out_at: string | null };
type Data = { today: string; employees: { id: string; name: string; role: "admin" | "washer" }[]; shifts: Shift[] };
function View() {
  const { t, locale } = useT();
  const { time } = useTime();
  const tz = useMember().timezone;
  const [from, setFrom] = useState(() => monday(todayIn(tz)));
  const { data, error, reload } = useApi<Data>(`/shifts?from=${from}&to=${addDays(from, 6)}`);
  const [cell, setCell] = useState<{ id: string; name: string; date: string; planned: boolean } | null>(null);
  const [hours, setHours] = useState({ start: "09:00", end: "21:00" });
  const a = useAction();
  if (!data) return error ? <ErrorNote error={error} retry={reload} /> : <Loading />;
  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
  const save = (plan: typeof hours | null) => a.run(async () => { await api("PUT", "/shifts", { employeeId: cell!.id, date: cell!.date, plan }); setCell(null); await reload(); });
  return <div className="stack"><h1>{t("schedule")}</h1><div className="row"><button onClick={() => setFrom(addDays(from, -7))}><Icon name="chevronLeft" />{t("prevWeek")}</button><button onClick={() => setFrom(addDays(from, 7))}>{t("nextWeek")}<Icon name="chevronRight" /></button><button disabled={a.busy || !data.shifts.some((x) => x.start)} onClick={() => a.run(async () => { await api("POST", "/shifts/copy", { from, to: addDays(from, 7) }); setFrom(addDays(from, 7)); })}>{t("copyWeek")}</button></div>
    {!cell && <ErrorNote error={a.error ?? error} />}
    {data.employees.length === 0 ? <Empty icon="shift">{t("scheduleEmpty")}</Empty> : <div className="card scroll" style={{ padding: 0 }}><table className="week"><thead><tr><th>{t("employee")}</th>{days.map((d) => <th key={d} className={d === data.today ? "today" : ""}>{dayLabel(d, locale)}</th>)}</tr></thead>
      <tbody>{data.employees.map((e) => <tr key={e.id}><th>{e.name}<br /><small>{t(`role_${e.role}`)}</small></th>{days.map((d) => { const x = data.shifts.find((y) => y.employee_id === e.id && y.date === d); return <td key={d}><button className={x?.start ? "num" : "add"} aria-label={`${e.name}, ${dayLabel(d, locale)}${x?.start ? `, ${x.start}–${x.end}` : ""}`} onClick={() => { a.setError(null); if (x?.start) setHours({ start: x.start, end: x.end! }); setCell({ id: e.id, name: e.name, date: d, planned: !!x?.start }); }}>{x?.start ? `${x.start}–${x.end}` : "+"}</button>
        {x?.check_in_at && <small className="num">{t("cameAt")} {time(x.check_in_at)}{x.check_out_at && <><br />{t("leftAt")} {time(x.check_out_at)}</>}</small>}</td>; })}</tr>)}</tbody></table></div>}
    {cell && <Dialog title={`${cell.name}, ${dayLabel(cell.date, locale)}`} onClose={() => setCell(null)}><form onSubmit={(e) => { e.preventDefault(); void save(hours); }}><div className="grid2" style={{ gridTemplateColumns: "1fr 1fr" }}><Field label={t("shiftStart")}>{(i) => <input id={i} type="time" required value={hours.start} onChange={(e) => setHours({ ...hours, start: e.target.value })} />}</Field><Field label={t("shiftEnd")}>{(i) => <input id={i} type="time" required value={hours.end} onChange={(e) => setHours({ ...hours, end: e.target.value })} />}</Field></div>
      <ErrorNote error={a.error} /><div className="row end">{cell.planned && <button type="button" disabled={a.busy} onClick={() => save(null)}>{t("dayOff")}</button>}<button className="primary" disabled={a.busy}>{t("save")}</button></div></form></Dialog>}</div>;
}
export default function Page() { return <Shell allow={["owner", "admin"]}><View /></Shell>; }
