"use client";
import { Shell, useTime } from "@/components/Shell";
import { Ledger } from "@/components/Ledger";
import { Badge, Empty, ErrorNote, Loading, Money, Plate, useT } from "@/components/ui";
import type { Entry } from "@/components/types";
import { useApi } from "@/lib/client";
type My = { balance: number; todayAmount: number; entries: Entry[]; shifts: { date: string; start: string | null; end: string | null; check_in_at: string | null; check_out_at: string | null }[]; cars: { id: string; no: number; status: "queued" | "washing" | "ready"; vehicle_type_name: string; plate: string | null; box: string | null; pay: number | null; items: { name: string; nameKk: string }[] }[] };
function View() {
  const { t, nm } = useT();
  const { day, time } = useTime();
  const { data, error, reload } = useApi<My>("/my", 20000);
  if (!data) return error ? <ErrorNote error={error} retry={reload} /> : <Loading />;
  return <div className="stack"><ErrorNote error={error} retry={reload} /><section className="hero"><div><span>{t("myEarned")}</span><strong className="big"><Money v={data.todayAmount} /></strong></div><p>{t("balance")}: <strong><Money v={data.balance} /></strong></p></section>
    <h2>{t("myCars")}</h2>{data.cars.length === 0 ? <Empty icon="my">{t("myCarsEmpty")}</Empty> : <ul className="list">{data.cars.map((c) => <li className="item" key={c.id}><span className="mid"><Plate value={c.plate} /><br />{c.items.map(nm).join(", ")}<br /><small>{c.vehicle_type_name}, {c.box ?? t("noBox")}</small></span><span className="right">{c.pay !== null && <><strong><Money v={c.pay} /></strong><br /></>}<Badge kind={c.status}>{t(`st_${c.status}`)}</Badge></span></li>)}</ul>}
    {data.shifts.length > 0 && <><h2>{t("mySchedule")}</h2><ul className="list">{data.shifts.map((x) => <li className="item" key={x.date}><strong className="num">{day(x.date)}</strong><span className="mid num">{x.start ? `${x.start}–${x.end}` : t("offPlan")}</span>{x.check_in_at && <small>{t("cameAt")} {time(x.check_in_at)}{x.check_out_at && `, ${t("leftAt")} ${time(x.check_out_at)}`}</small>}</li>)}</ul></>}
    <h2>{t("myHistory")}</h2><Ledger entries={data.entries} /></div>;
}
export default function Page() { return <Shell allow={["washer"]}><View /></Shell>; }
