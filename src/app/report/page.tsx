"use client";
import { useState } from "react";
import { Shell } from "@/components/Shell";
import { BranchFilter } from "@/components/BranchFilter";
import { Gauge } from "@/components/Bars";
import { Avatar, DayStep, Empty, ErrorNote, Loading, Money, useT } from "@/components/ui";
import { useApi } from "@/lib/client";

type Report = { date: string; cars: number; revenue: number; discounts: number; average: number; received: number; dayDebt: number; allDebt: number; methods: { name: string; name_kk: string; amount: number }[]; services: { name: string; name_kk: string; count: number; amount: number }[]; staff?: { id: string; name: string; amount: number; cars: number }[]; wages?: number; remainder?: number };
function View() {
  const { t, nm } = useT();
  const [date, setDate] = useState("");
  const [branch, setBranch] = useState("");
  const { data: r, error, reload } = useApi<Report>(`/report/day?${new URLSearchParams({ ...(date && { date }), ...(branch && { branch }) })}`, 30000);
  if (!r) return error ? <ErrorNote error={error} retry={reload} /> : <Loading />;
  const shift = (n: number) => setDate(new Date(Date.parse(r.date) + n * 864e5).toISOString().slice(0, 10));
  const stat = (label: string, v: number, hint?: string) => <div className="stat"><span>{label}</span><b><Money v={v} /></b>{hint && <small>{hint}</small>}</div>;
  return <div className="stack"><div className="row between"><h1>{t("reportDay")}</h1><div className="row noprint"><BranchFilter value={branch} onChange={setBranch} /><DayStep onPrev={() => shift(-1)} onNext={() => shift(1)}><input type="date" aria-label={t("reportDay")} style={{ width: 170 }} value={date || r.date} onChange={(e) => setDate(e.target.value)} /></DayStep></div></div>
    <ErrorNote error={error} retry={reload} />
    <section className="hero"><div><span>{t("revenue")}</span><strong className="big"><Money v={r.revenue} /></strong><small>{t("revenueHint")}</small></div>
      <p>{t("cars")}: <strong className="num">{r.cars}</strong><br />{t("avg")}: <strong><Money v={r.average} /></strong><br />{t("discounts")}: <strong><Money v={r.discounts} /></strong></p></section>
    <div className="stats">{stat(t("received"), r.received, t("receivedHint"))}{stat(t("debt"), r.dayDebt, `${t("debtAll")}: ${Math.round(r.allDebt / 100).toLocaleString("ru-RU")} ₸`)}
      {r.wages !== undefined && <>{stat(t("wages"), r.wages)}{stat(t("remainder"), r.remainder!, t("noExpenses"))}</>}</div>
    {r.cars === 0 && r.methods.length === 0 && <Empty icon="report">{t("reportEmpty")}</Empty>}
    <div className="grid2">
      {r.methods.length > 0 && <section className="card stack tight"><h2>{t("byMethod")}</h2><Gauge total={r.received} label={t("moneyGot")} empty={t("moneyEmpty")} other={t("otherMethods")} parts={r.methods.map((x) => ({ name: nm(x), value: x.amount }))} /></section>}
      {r.services.length > 0 && <section className="card stack tight"><h2>{t("byService")}</h2><dl className="lines">{r.services.map((x) => <div key={x.name}><dt>{nm(x)} × {x.count}</dt><dd><Money v={x.amount} /></dd></div>)}<div className="sumline"><dt>{t("revenue")}</dt><dd><Money v={r.revenue} /></dd></div></dl></section>}
      {r.staff && r.staff.length > 0 && <section className="card stack tight"><h2>{t("byWorker")}</h2><dl className="lines">{r.staff.map((x) => <div key={x.id}><dt className="row" style={{ flexWrap: "nowrap" }}><Avatar name={x.name} /><span>{x.name}<br /><small>{t("cars")}: {x.cars}</small></span></dt><dd><Money v={x.amount} /></dd></div>)}<div className="sumline"><dt>{t("wages")}</dt><dd><Money v={r.wages!} /></dd></div></dl></section>}
    </div></div>;
}
export default function Page() { return <Shell allow={["owner", "admin"]}><View /></Shell>; }
