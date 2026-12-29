"use client";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Shell } from "@/components/Shell";
import { BranchFilter } from "@/components/BranchFilter";
import { OrderList } from "@/components/OrderBits";
import { Empty, ErrorNote, Loading, Money, useT } from "@/components/ui";
import type { OrderRow } from "@/components/types";
import { useApi } from "@/lib/client";

function View() {
  const { t } = useT();
  const [debt, setDebt] = useState(false);
  const [date, setDate] = useState("");
  const asked = useSearchParams().get("q") ?? "";
  const [q, setQ] = useState(asked);
  useEffect(() => { if (asked) setQ(asked); }, [asked]);
  const { data: my } = useApi<{ date: string }>("/report/day");
  const [branch, setBranch] = useState("");
  const by = branch ? `&branch=${branch}` : "";
  const day = date || my?.date;
  const { data, error, reload } = useApi<OrderRow[]>(q.trim().length > 0 ? `/orders?q=${encodeURIComponent(q.trim())}${by}` : debt ? `/orders?debt=1${by}` : day ? `/orders?date=${day}${by}` : null);
  return <div className="stack"><h1>{t("navOrders")}</h1>
    <div className="row"><input type="search" className="grow" aria-label={t("search")} placeholder={t("search")} value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="seg"><button aria-pressed={!debt} onClick={() => setDebt(false)}>{t("byDay")}</button><button aria-pressed={debt} onClick={() => setDebt(true)}>{t("debts")}</button></div>
      {!debt && !q && <input type="date" aria-label={t("byDay")} style={{ width: 170 }} value={day ?? ""} onChange={(e) => setDate(e.target.value)} />}<BranchFilter value={branch} onChange={setBranch} /></div>
    {error ? <ErrorNote error={error} retry={reload} /> : !data ? <Loading /> : <>
      {debt && !q && data.length > 0 && <section className="hero"><div><span>{t("debtAll")}</span><strong className="big"><Money v={data.reduce((x, o) => x + o.total - o.paid, 0)} /></strong></div></section>}
      {data.length === 0 ? <Empty icon={q ? "search" : "orders"}>{t(q ? "nothingFound" : debt ? "debtsEmpty" : "ordersEmpty")}</Empty> : <section className="card"><OrderList orders={data} short={!q && !debt} /></section>}</>}
  </div>;
}
export default function Page() { return <Shell allow={["owner", "admin"]}><Suspense><View /></Suspense></Shell>; }
