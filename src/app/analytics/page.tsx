"use client";
import { useState } from "react";
import { BranchFilter } from "@/components/BranchFilter";
import { Breakdown, Columns } from "@/components/Bars";
import { makePeriod, PeriodPicker } from "@/components/PeriodPicker";
import { Shell, useMember, useTime } from "@/components/Shell";
import { Icon } from "@/components/icons";
import { Empty, ErrorNote, Loading, Money, useT } from "@/components/ui";
import { useApi } from "@/lib/client";
import { dayLabel, todayIn } from "@/lib/dates";
import { formatMoney } from "@/lib/money";

type Total = { cars: number; revenue: number; discounts: number; wages: number; expenses: number; received: number; profit: number; average: number };
type Row = { name: string; name_kk: string; count: number; amount: number };
type Data = { from: string; to: string; previous: { from: string; to: string }; total: Total; before: Total; days: { date: string; cars: number; revenue: number }[]; services: Row[]; types: Row[]; methods: Row[]; categories: Row[];
  workers: { name: string; count: number; share: number; amount: number }[]; branches: { name: string; count: number; amount: number; wages: number; expenses: number }[]; hours: { hour: number; cars: number }[] };
function View() {
  const { t, nm, locale } = useT();
  const m = useMember();
  const { day } = useTime();
  const [today] = useState(() => todayIn(m.timezone));
  const [p, setP] = useState(() => makePeriod("month", today, today));
  const [branch, setBranch] = useState("");
  const q = `from=${p.from}&to=${p.to}${branch ? `&branch=${branch}` : ""}`;
  const { data: r, error, reload } = useApi<Data>(`/analytics?${q}`);
  // Прошлый период нужен по дням, поэтому запрашиваем его тем же отчётом.
  const { data: old } = useApi<Data>(r && r.days.length > 1 ? `/analytics?from=${r.previous.from}&to=${r.previous.to}${branch ? `&branch=${branch}` : ""}` : null);
  const same = old && r && old.from === r.previous.from && old.to === r.previous.to ? old : null;
  if (!r) return error ? <ErrorNote error={error} retry={reload} /> : <Loading />;
  const stat = (key: keyof Total, label: string, hint?: string, good: 1 | -1 | 0 = 1, plain = false) => {
    const now = r.total[key], was = r.before[key], d = now - was, pct = was > 0 ? Math.round((d / was) * 100) : null;
    return <div className="stat"><span>{label}</span><b className={now < 0 ? "minus" : ""}>{plain ? now : <Money v={now} />}</b>{was === 0 ? <small>{t("noBase")}</small> : <small className={`delta ${d && good ? (d * good > 0 ? "up" : "minus") : ""}`}>{d !== 0 && <Icon name={d > 0 ? "up" : "down"} size={15} />}<span className="num">{d > 0 ? "+" : d < 0 ? "−" : ""}{pct === null ? formatMoney(Math.abs(d)) : `${Math.abs(pct)}%`}</span></small>}{hint && <small>{hint}</small>}</div>;
  };
  const rows = (l: Row[]) => l.map((x) => ({ name: nm(x), note: `× ${x.count}`, value: x.amount, text: <Money v={x.amount} /> }));
  const every = Math.ceil(r.days.length / 8), hours = r.hours.map((h) => h.hour), lo = Math.min(8, ...hours), hi = Math.max(20, ...hours);
  const empty = !r.total.cars && !r.total.expenses && !r.total.wages && !r.total.received;
  return <div className="stack"><div className="row between"><h1>{t("navAnalytics")}</h1><a className="btn noprint" href={`/api/analytics/export?${q}`} download><Icon name="download" />{t("downloadExcel")}</a></div>
    <div className="row"><PeriodPicker value={p} today={today} onChange={setP} /><BranchFilter value={branch} onChange={setBranch} /></div>
    <ErrorNote error={error} retry={reload} /><small>{t("comparedTo")}: {day(r.previous.from)}{r.previous.from !== r.previous.to && ` – ${day(r.previous.to)}`}</small>
    <div className="stats">{stat("profit", t("profit"), t("profitHint"))}{stat("revenue", t("revenue"), t("revenueHint"))}{stat("wages", t("wages"), t("wagesHint"), 0)}{stat("expenses", t("expenses"), undefined, -1)}</div>
    <div className="stats">{stat("cars", t("cars"), undefined, 1, true)}{stat("average", t("avg"))}{stat("received", t("received"))}{stat("discounts", t("discounts"), undefined, 0)}</div>
    {empty ? <Empty icon="analytics">{t("analyticsEmpty")}</Empty> : <>
      {r.days.length > 1 && <section className="card stack tight"><h2>{t("revenueByDay")}</h2><Columns title={t("date")} valueName={t("revenue")} tableLabel={t("tableView")} format={formatMoney} names={same ? [t("thisPeriod"), t("prevPeriod")] : undefined} bars={r.days.map((d, i) => ({ key: d.date, label: `${dayLabel(d.date, locale)}, ${t("cars").toLowerCase()}: ${d.cars}`, tick: i % every === 0 ? String(Number(d.date.slice(8))) : "", value: d.revenue, was: same ? same.days[i]?.revenue ?? 0 : undefined }))} /></section>}
      {r.hours.length > 0 && <section className="card stack tight"><h2>{t("loadByHour")}</h2><small>{t("loadHint")}</small><Columns title={t("loadByHour")} valueName={t("cars")} tableLabel={t("tableView")} format={String} bars={Array.from({ length: hi - lo + 1 }, (_, i) => lo + i).map((h) => ({ key: String(h), label: `${String(h).padStart(2, "0")}:00–${String(h + 1).padStart(2, "0")}:00`, tick: h % 3 === 0 ? String(h) : "", value: r.hours.find((x) => x.hour === h)?.cars ?? 0 }))} /></section>}
      <div className="cols3"><Breakdown title={t("byService")} rows={rows(r.services)} /><Breakdown title={t("byType")} rows={rows(r.types)} />
        <Breakdown title={t("byWorker")} rows={r.workers.map((w) => ({ name: w.name, note: `${t("cars").toLowerCase()}: ${w.count}`, value: w.amount, text: <Money v={w.amount} /> }))} hint={t("earned")} /><Breakdown title={t("byMethod")} rows={rows(r.methods)} /><Breakdown title={t("byCategory")} rows={rows(r.categories)} /></div>
      {r.branches.length > 1 && <section className="card stack tight"><h2>{t("byBranch")}</h2><div className="scroll"><table><thead><tr><th>{t("branch")}</th><th className="r">{t("cars")}</th><th className="r">{t("revenue")}</th><th className="r">{t("wages")}</th><th className="r">{t("expenses")}</th><th className="r">{t("profit")}</th></tr></thead><tbody>{r.branches.map((b) => <tr key={b.name}><td>{b.name}</td><td className="r">{b.count}</td><td className="r"><Money v={b.amount} /></td><td className="r"><Money v={b.wages} /></td><td className="r"><Money v={b.expenses} /></td><td className="r"><strong><Money v={b.amount - b.wages - b.expenses} /></strong></td></tr>)}</tbody></table></div><small>{t("branchesTotal")}</small></section>}</>}</div>;
}
export default function Page() { return <Shell allow={["owner"]}><View /></Shell>; }
