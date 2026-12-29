"use client";
import { addDays, monday } from "@/lib/dates";
import { DayStep, Field, useT } from "./ui";
export type Period = { kind: "day" | "week" | "month" | "custom"; from: string; to: string };
export function makePeriod(kind: Period["kind"], day: string, today: string): Period {
  if (kind === "week") { const from = monday(day), end = addDays(from, 6); return { kind, from, to: end > today && from <= today ? today : end }; }
  if (kind === "month") { const from = `${day.slice(0, 7)}-01`, end = addDays(`${addDays(from, 32).slice(0, 7)}-01`, -1); return { kind, from, to: end > today && from <= today ? today : end }; }
  return { kind, from: day, to: day };
}
export function PeriodPicker({ value: p, today, onChange }: { value: Period; today: string; onChange: (p: Period) => void }) {
  const { t } = useT();
  const step = (n: 1 | -1) => onChange(makePeriod(p.kind, n < 0 ? addDays(p.from, -1) : addDays(makePeriod(p.kind, p.from, "9999-12-31").to, 1), today));
  return <div className="row noprint"><div className="seg">{(["day", "week", "month", "custom"] as const).map((k) => <button type="button" key={k} aria-pressed={p.kind === k} onClick={() => onChange(k === "custom" ? { ...p, kind: k } : makePeriod(k, p.to, today))}>{t(`p_${k}`)}</button>)}</div>
    {p.kind === "custom" ? <><Field label={t("from")}>{(i) => <input id={i} type="date" value={p.from} max={p.to} onChange={(e) => e.target.value && onChange({ ...p, from: e.target.value })} />}</Field><Field label={t("to")}>{(i) => <input id={i} type="date" value={p.to} min={p.from} onChange={(e) => e.target.value && onChange({ ...p, to: e.target.value })} />}</Field></>
      : <DayStep onPrev={() => step(-1)} onNext={() => step(1)} nextOff={p.to >= today}><strong className="num">{p.from === p.to ? p.from.split("-").reverse().join(".") : `${p.from.slice(5).split("-").reverse().join(".")} – ${p.to.split("-").reverse().join(".")}`}</strong></DayStep>}</div>;
}
