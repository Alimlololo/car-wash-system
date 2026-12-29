"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Shell, useMember, useTime } from "@/components/Shell";
import { EmployeeForm } from "@/components/EmployeeForm";
import { Icon } from "@/components/icons";
import { Avatar, Badge, Check, Empty, Dialog, ErrorNote, Loading, Money, useAction, useT } from "@/components/ui";
import type { Scheme, Settings } from "@/components/types";
import { api, useApi } from "@/lib/client";

export type Staff = { id: string; name: string; phone: string | null; role: "owner" | "admin" | "washer"; scheme_id: string | null; scheme_name: string | null; branch_name: string | null; active: boolean; has_login: boolean; balance: number };
function StaffList() {
  const { t } = useT();
  const router = useRouter();
  const { data, error, reload } = useApi<Staff[]>("/staff");
  const { data: s } = useApi<Settings>("/settings");
  const [add, setAdd] = useState(false);
  const many = useMember().branches.length > 1;
  if (!data) return error ? <ErrorNote error={error} retry={reload} /> : <Loading />;
  return <section className="stack tight"><div className="row between"><h1>{t("navTeam")}</h1><button className="primary" onClick={() => setAdd(true)}><Icon name="plus" />{t("addEmployee")}</button></div>
    <ul className="list">{data.map((e) => <li key={e.id}><Link className="item" href={`/team/${e.id}`} style={e.active ? undefined : { opacity: .6 }}><Avatar name={e.name} /><span className="mid"><strong>{e.name}</strong><br /><small>{t(`role_${e.role}`)}{e.scheme_name && `, ${e.scheme_name}`}{many && e.branch_name && `, ${e.branch_name}`}</small></span>{e.has_login && <Badge kind="">{t("hasAccess")}</Badge>}<span className="right"><small>{t("balance")}</small><br /><strong><Money v={e.balance} /></strong></span></Link></li>)}</ul>
    {add && s && <Dialog title={t("addEmployee")} onClose={() => setAdd(false)}><EmployeeForm schemes={s.schemes as Scheme[]} onSaved={(id) => router.push(`/team/${id}`)} /></Dialog>}</section>;
}
type Present = { id: string; name: string; role: "admin" | "washer"; present: boolean; start: string | null; end: string | null; check_in_at: string | null; check_out_at: string | null };
function Attendance() {
  const { t } = useT();
  const { time } = useTime();
  const m = useMember();
  const { data, error, reload } = useApi<Present[]>("/attendance");
  const a = useAction();
  const send = (path: string, body: object) => a.run(async () => { await api("POST", path, body); await reload(); });
  return <section className="card stack tight"><div className="row between"><h2>{t("shiftTitle")}</h2>{m.modules.schedule && <Link className="btn" href="/schedule">{t("schedule")}</Link>}</div><small>{t("shiftHint")}</small><ErrorNote error={a.error ?? error} />{!data ? <Loading /> : data.length === 0 ? <Empty icon="team">{t("noWorkersYet")}</Empty> : <ul className="rows">{data.map((e) =>
    <li key={e.id}><Check label={<span className="row" style={{ flexWrap: "nowrap" }}><Avatar name={e.name} />{e.name}</span>} checked={e.present} disabled={a.busy} onChange={(present) => send("/attendance", { employeeId: e.id, present })} />
      <small className="num">{[e.start && `${t("plan")} ${e.start}–${e.end}`, e.check_in_at && `${t("cameAt")} ${time(e.check_in_at)}`, e.check_out_at && `${t("leftAt")} ${time(e.check_out_at)}`].filter(Boolean).join(", ")}</small>
      {e.check_in_at && !e.check_out_at && <button type="button" disabled={a.busy} onClick={() => send("/attendance/out", { employeeId: e.id })}>{t("markLeft")}</button>}</li>)}</ul>}</section>;
}
function View() { const m = useMember(); return <div className="stack">{m.role === "owner" && <StaffList />}<Attendance /></div>; }
export default function Page() { return <Shell allow={["owner", "admin"]}><View /></Shell>; }
