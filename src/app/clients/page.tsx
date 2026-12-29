"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { MessageDialog } from "@/components/MessageDialog";
import { Shell, useMember, useTime } from "@/components/Shell";
import { Icon } from "@/components/icons";
import { Avatar, Badge, Check, Empty, ErrorNote, Field, Loading, Money, Plate, useT } from "@/components/ui";
import type { Template } from "@/components/types";
import { toTiyn, useApi } from "@/lib/client";

type Row = { id: string; name: string | null; phone: string | null; plates: string[]; visits: number; spent: number; last_visit: string | null; marketing: boolean; erase_requested_at: string | null; last_mail: string | null };
const EMPTY = { q: "", awayDays: "", seenDays: "", minSum: "", maxSum: "", marketing: false, erase: false };
function View() {
  const { t } = useT();
  const { dateTime } = useTime();
  const [f, setF] = useState(EMPTY);
  const [query, setQuery] = useState("");
  const m = useMember();
  const [mail, setMail] = useState(false);
  const [to, setTo] = useState<Row | null>(null);
  const { data: tpl } = useApi<Template[]>(mail ? "/templates" : null);
  useEffect(() => {
    const h = setTimeout(() => {
      const p = new URLSearchParams();
      if (f.q.trim()) p.set("q", f.q.trim());
      for (const k of ["awayDays", "seenDays"] as const) if (/^\d{1,5}$/.test(f[k])) p.set(k, f[k]);
      for (const k of ["minSum", "maxSum"] as const) { const v = toTiyn(f[k]); if (v !== null) p.set(k, String(v)); }
      if (f.marketing || mail) p.set("marketing", "1");
      if (f.erase) p.set("erase", "1");
      setQuery(p.toString());
    }, 250);
    return () => clearTimeout(h);
  }, [f, mail]);
  const { data, error, reload } = useApi<Row[]>(`/clients?${query}`);
  return <div className="stack"><div className="row between"><h1>{t("navClients")}</h1><div className="row"><button aria-pressed={mail} className={mail ? "primary" : ""} onClick={() => setMail(!mail)}>{t("mailing")}</button>{m.role === "owner" && <a className="btn" href="/api/clients/export" download><Icon name="download" />{t("exportClients")}</a>}</div></div>
    {mail && <small>{t("mailingHint")}</small>}
    <input type="search" aria-label={t("findClients")} placeholder={t("findClients")} value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
    <details className="card"><summary>{t("filters")}</summary><div className="stack tight" style={{ marginTop: 12 }}><div className="grid2">{(["awayDays", "seenDays", "minSum", "maxSum"] as const).map((k) => <Field key={k} label={t(k)}>{(i) => <input id={i} inputMode="numeric" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />}</Field>)}</div>
      <Check label={t("onlyMarketing")} checked={f.marketing} onChange={(marketing) => setF({ ...f, marketing })} /><Check label={t("onlyErase")} checked={f.erase} onChange={(erase) => setF({ ...f, erase })} /></div></details>
    <ErrorNote error={error} retry={reload} />
    {mail && data ? data.some((c) => c.phone && c.marketing) ? <ul className="list">{data.filter((c) => c.phone && c.marketing).map((c) => <li className="item" key={c.id}><Avatar name={c.name || "?"} /><span className="mid"><strong>{c.name || c.phone}</strong><br /><small>{t("lastVisit")}: {c.last_visit ? dateTime(c.last_visit) : t("never")}{c.last_mail && `. ${t("mailedAt")} ${dateTime(c.last_mail)}`}</small></span><button className="primary" onClick={() => setTo(c)}>{t("writeWhatsapp")}</button></li>)}</ul> : <Empty icon="message">{t("mailingEmpty")}</Empty>
    : !data ? !error && <Loading /> : data.length === 0 ? <Empty icon="clients">{t(query ? "nothingFound" : "clientsEmpty")}</Empty> : <ul className="list">{data.map((c) => <li key={c.id}><Link className="item" href={`/clients/${c.id}`}><Avatar name={c.name || "?"} /><span className="mid"><strong>{c.name || c.phone || c.plates[0] || "—"}</strong>{c.name && c.phone && `, ${c.phone}`}<br /><small>{t("lastVisit")}: {c.last_visit ? dateTime(c.last_visit) : t("never")}</small></span>
      {c.plates.slice(0, 2).map((p) => <Plate key={p} value={p} />)}{c.erase_requested_at && <Badge kind="bad">{t("onlyErase")}</Badge>}<span className="right"><strong><Money v={c.spent} /></strong><br /><small>{t("visits")}: {c.visits}</small></span></Link></li>)}</ul>}
    {to && tpl && <MessageDialog to={{ id: to.id, name: to.name, plate: to.plates[0] ?? null, marketing: true }} templateId={tpl.find((x) => x.active && x.purpose === "marketing")?.id} onClose={() => setTo(null)} onDone={() => { setTo(null); void reload(); }} />}</div>;
}
export default function Page() { return <Shell allow={["owner", "admin"]}><View /></Shell>; }
