"use client";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Shell, useMember, useTime } from "@/components/Shell";
import { OrderForm } from "@/components/OrderForm";
import { MessageDialog } from "@/components/MessageDialog";
import { PayDialog, RefundDialog } from "@/components/OrderBits";
import { Car } from "@/components/Car";
import { Avatar, Badge, Dialog, ErrorNote, Loading, Money, PayBadge, Plate, ReasonDialog, useAction, useT } from "@/components/ui";
import type { Order, Settings } from "@/components/types";
import { api, ApiFail, fromBp, useApi, uuid } from "@/lib/client";

function View() {
  const { id } = useParams<{ id: string }>();
  const edit = useSearchParams().get("edit") === "1";
  const { t, nm } = useT();
  const m = useMember();
  const router = useRouter();
  const { dateTime } = useTime();
  const { data: o, error, reload } = useApi<Order>(`/orders/${id}`);
  const { data: s } = useApi<Settings>("/settings");
  const [dlg, setDlg] = useState<null | "pay" | "refund" | "cancel" | "noWorkers" | "message" | { reverse: string }>(null);
  const a = useAction();
  if (!o) return error ? <ErrorNote error={error} retry={reload} /> : <Loading />;
  if (edit) return <div className="stack"><h1>{t("order")} № {o.no}</h1><OrderForm order={o} /></div>;
  const close = () => setDlg(null);
  const status = (body: object) => a.run(async () => {
    try { await api("POST", `/orders/${id}/status`, body); close(); await reload(); }
    catch (e) { if (e instanceof ApiFail && e.code === "workers_required") setDlg("noWorkers"); else throw e; }
  });
  const open = o.status === "queued" || o.status === "washing", canEdit = open || (o.status === "ready" && m.role === "owner");
  return <div className="stack"><div className="row"><h1>{t("order")} № {o.no}</h1><Badge kind={o.status}>{t(`st_${o.status}`)}</Badge>{o.status !== "cancelled" && <PayBadge paid={o.paid} total={o.total} />}</div>
    <ErrorNote error={a.error} />
    <div className="order-layout"><div className="stack">
      <section className="card stack tight"><div className="row" style={{ gap: 18 }}><div style={{ width: 120, ["--arch" as string]: "var(--block)" }}><Car type={o.vehicle_type_name} /></div><div className="stack" style={{ gap: 6 }}><span style={{ fontSize: "1.25rem", justifySelf: "start" }}><Plate value={o.plate} /></span><span>{[o.vehicle_type_name, o.client_name, o.client_phone].filter(Boolean).join(", ")}</span></div></div>
        <small>{t("created")} {dateTime(o.created_at)}{o.ready_at && `. ${t("readyAt")} ${dateTime(o.ready_at)}`}</small>{o.comment && <p>{o.comment}</p>}{o.cancel_reason && <p className="note bad">{t("cancelReason")}: {o.cancel_reason}</p>}</section>
      <section className="card stack tight"><h2>{t("services")}</h2><dl className="lines">{o.lines.map((l) => <div key={l.service_id}><dt>{nm(l)}</dt><dd><Money v={l.price} /></dd></div>)}
        {o.discount > 0 && <div><dt>{t("discount")}: {o.discount_reason}</dt><dd><Money v={-o.discount} /></dd></div>}<div className="sumline"><dt>{t("total")}</dt><dd><Money v={o.total} /></dd></div></dl></section>
      <section className="card stack tight"><h2>{o.wages !== undefined ? t("wagesTitle") : t("workers")}</h2>{o.workers.length === 0 ? <p className="muted">—</p> : <dl className="lines">{o.workers.map((w) => <div key={w.employee_id}><dt className="row" style={{ flexWrap: "nowrap" }}><Avatar name={w.name} /><span>{w.name}{o.split === "manual" && w.share_bp !== null && `, ${fromBp(w.share_bp)}%`}{o.wages !== undefined && <><br /><small>{t("share")} <Money v={w.share_amount!} /></small></>}</span></dt><dd>{o.wages !== undefined && <Money v={w.pay_amount!} />}</dd></div>)}
        {o.wages !== undefined && <><div className="sumline"><dt>{t("wages")}</dt><dd><Money v={o.wages} /></dd></div><div><dt>{t("remainder")}</dt><dd><strong><Money v={o.remainder!} /></strong></dd></div></>}</dl>}</section>
      {o.payments.length > 0 && <section className="card stack tight"><h2>{t("payment")}</h2><ul className="list">{o.payments.map((p) => <li key={p.id} className="row between"><span>{t(`k_${p.kind}`)}, {nm({ name: p.method, name_kk: p.method_kk })} {p.reversed && <Badge kind="">{t("reversed")}</Badge>}<br /><small>{dateTime(p.created_at)}{p.by && `, ${p.by}`}{p.reason && `. ${p.reason}`}</small></span>
        <span className="row"><strong><Money v={p.amount} /></strong>{p.kind !== "reversal" && !p.reversed && (p.today || m.role === "owner") && <button className="link" onClick={() => setDlg({ reverse: p.id })}>{t("reverse")}</button>}</span></li>)}</ul></section>}
    </div>
    <aside className="card stack tight sum first"><div className="row between"><span>{t("left")}</span><span className="big"><Money v={o.status === "cancelled" ? 0 : o.total - o.paid} /></span></div>
      {o.status !== "cancelled" && o.paid < o.total && <button className="primary" onClick={() => setDlg("pay")}>{t("takePayment")}</button>}
      {o.status === "queued" && <button disabled={a.busy} onClick={() => status({ status: "washing" })}>{t("start")}</button>}
      {open && <button disabled={a.busy} onClick={() => status({ status: "ready" })}>{t("done")}</button>}
      {o.status === "washing" && <button disabled={a.busy} onClick={() => status({ status: "queued" })}>{t("backToQueue")}</button>}
      {canEdit && <button onClick={() => router.push(`/orders/${id}?edit=1`)}>{t("edit")}</button>}
      {o.paid > 0 && <button onClick={() => setDlg("refund")}>{t("refundMake")}</button>}
      {o.status !== "cancelled" && o.client_id && o.client_phone && <button onClick={() => setDlg("message")}>{t("writeWhatsapp")}</button>}
      {canEdit && <button className="link" onClick={() => setDlg("cancel")}>{t("cancelOrder")}</button>}</aside></div>
    {dlg === "pay" && s && <PayDialog order={o} methods={s.methods} onClose={close} onDone={() => { close(); void reload(); }} />}
    {dlg === "refund" && s && <RefundDialog orderId={id} paid={o.paid} methods={s.methods} onClose={close} onDone={() => { close(); void reload(); }} />}
    {dlg === "cancel" && <ReasonDialog title={t("cancelOrder")} label={t("cancelReason")} danger onClose={close} onSubmit={async (reason) => { await api("POST", `/orders/${id}/status`, { status: "cancelled", reason }); await reload(); }} />}
    {dlg && typeof dlg === "object" && <ReasonDialog title={t("reverse")} label={t("reason")} danger onClose={close} onSubmit={async (reason) => { await api("POST", `/payments/${dlg.reverse}/reverse`, { requestId: uuid(), reason }); await reload(); }} />}
    {dlg === "message" && <MessageDialog to={{ id: o.client_id!, name: o.client_name, plate: o.plate, marketing: false }} onClose={close} onDone={close} />}
    {dlg === "noWorkers" && <Dialog title={t("workers")} onClose={close}><div className="stack"><p>{t("noWorkersConfirm")}</p><div className="row end"><button onClick={() => router.push(`/orders/${id}?edit=1`)}>{t("edit")}</button><button className="primary" disabled={a.busy} onClick={() => status({ status: "ready", noWorkers: true })}>{t("yes")}</button></div></div></Dialog>}
  </div>;
}
export default function Page() { return <Shell allow={["owner", "admin"]}><Suspense><View /></Suspense></Shell>; }
