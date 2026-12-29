"use client";
import Link from "next/link";
import { useTime } from "./Shell";
import { Badge, Empty, Money, useT } from "./ui";
import type { Entry } from "./types";
import type { Key } from "@/lib/i18n";
const label = (k: string): Key => (k === "order" || k === "shift" || k === "reversal" ? `e_${k}` : k) as Key;
export function Ledger({ entries, links, onReverse }: { entries: Entry[]; links?: boolean; onReverse?: (id: string) => void }) {
  const { t } = useT();
  const { day } = useTime();
  if (!entries.length) return <Empty icon="history">{t("entriesEmpty")}</Empty>;
  return <ul className="list">{entries.map((e) => <li className="item" key={e.id}><span className="mid">{t(label(e.kind))}{e.reversed_kind && `: ${t(label(e.reversed_kind))}`} {e.order_no && (links ? <Link href={`/orders/${e.order_id}`}>№ {e.order_no}</Link> : `№ ${e.order_no}`)} {e.reversed && <Badge kind="">{t("reversed")}</Badge>}<br /><small>{day(e.business_date)}{e.reason && `. ${e.reason}`}</small></span>
    <strong><Money v={e.amount} /></strong>{onReverse && !e.reversed && ["bonus", "fine", "advance", "payout"].includes(e.kind) && <button className="link" onClick={() => onReverse(e.id)}>{t("reverse")}</button>}</li>)}</ul>;
}
