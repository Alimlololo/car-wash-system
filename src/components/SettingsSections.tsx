"use client";
import { useRef, useState, type ReactNode } from "react";
import { api, ApiFail, fromBp, fromTiyn, toBp, toTiyn } from "@/lib/client";
import { Branches, Subscription } from "./BranchSettings";
import { useMe } from "./Shell";
import { Check, ErrorNote, Field, useAction, useT } from "./ui";
import type { Settings } from "./types";
import type { Key } from "@/lib/i18n";
import { MODULES } from "@/lib/permissions";

export const SECTIONS = ["company", "branches", "boxes", "types", "services", "prices", "methods", "schemes", "categories", "templates", "rules"] as const;
/** Подписка есть только в настройках, в мастере запуска её нет. */
export const ALL_SECTIONS = [...SECTIONS, "subscription"] as const;
export type Section = (typeof ALL_SECTIONS)[number];
type P = { s: Settings; onSaved: () => Promise<void>; submitLabel?: string };
const bad = () => { throw new ApiFail("bad_request", 400); };

function Form({ save, onSaved, submitLabel, children }: { save: () => Promise<unknown>; children: ReactNode } & Pick<P, "onSaved" | "submitLabel">) {
  const { t } = useT();
  const a = useAction();
  const [ok, setOk] = useState(false);
  return <form className="stack" onChange={() => setOk(false)} onSubmit={async (e) => { e.preventDefault(); if (await a.run(async () => { await save(); await onSaved(); })) setOk(true); }}>{children}
    <ErrorNote error={a.error} /><div className="row"><button className="primary" disabled={a.busy}>{submitLabel ?? t("save")}</button>{ok && <span className="note good" role="status">{t("saved")}</span>}</div></form>;
}

function Company({ s, ...p }: P) {
  const { t } = useT();
  const { reload } = useMe();
  const b = s.branches[0]!;
  const [f, setF] = useState({ companyName: s.settings.company_name, name: b.name, address: b.address, open: b.open_time, close: b.close_time, tz: s.settings.timezone, start: s.settings.day_start_minutes });
  const [logo, setLogo] = useState(s.settings.has_logo ? "/api/logo" : "");
  const file = useRef<HTMLInputElement>(null);
  const a = useAction();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const upload = (blob: File | null) => a.run(async () => {
    if (!blob) { await api("PUT", "/settings/logo", { data: null }); setLogo(""); }
    else {
      if (blob.size > 300000) throw new ApiFail("bad_logo", 400);
      const url = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result as string); r.onerror = rej; r.readAsDataURL(blob); });
      await api("PUT", "/settings/logo", { data: url.split(",")[1] }); setLogo(url);
    }
    await reload();
  });
  return <Form {...p} save={async () => { await api("PUT", "/settings/company", { companyName: f.companyName, timezone: f.tz, dayStartMinutes: Number(f.start), branch: { id: b.id, name: f.name, address: f.address, openTime: f.open, closeTime: f.close } }); await reload(); }}>
    <div className="grid2"><Field label={t("companyName")}>{(i) => <input id={i} required value={f.companyName} onChange={set("companyName")} />}</Field><Field label={t("branchName")}>{(i) => <input id={i} required value={f.name} onChange={set("name")} />}</Field></div>
    <Field label={t("address")}>{(i) => <input id={i} value={f.address} onChange={set("address")} />}</Field>
    <div className="grid2"><Field label={t("openTime")}>{(i) => <input id={i} type="time" required value={f.open} onChange={set("open")} />}</Field><Field label={t("closeTime")}>{(i) => <input id={i} type="time" required value={f.close} onChange={set("close")} />}</Field></div>
    <div className="grid2"><Field label={t("timezone")}>{(i) => <select id={i} value={f.tz} onChange={set("tz")}>{[...new Set([f.tz, "Asia/Almaty", "Asia/Tashkent", "Asia/Bishkek", "Europe/Moscow"])].map((z) => <option key={z}>{z}</option>)}</select>}</Field>
      <Field label={t("dayStart")} hint={t("dayStartHint")}>{(i) => <select id={i} value={f.start} onChange={set("start")}>{Array.from({ length: 13 }, (_, h) => <option key={h} value={h * 60}>{String(h).padStart(2, "0")}:00</option>)}</select>}</Field></div>
    <div className="row"><strong>{t("logo")}</strong>{logo && <img src={logo} alt="" style={{ height: 44 }} />}<input ref={file} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={(e) => { const x = e.target.files?.[0]; e.target.value = ""; if (x) void upload(x); }} /><button type="button" disabled={a.busy} onClick={() => file.current?.click()}>{t("logoUpload")}</button>{logo && <button type="button" className="link" onClick={() => upload(null)}>{t("logoRemove")}</button>}<small>{t("logoHint")}</small></div><ErrorNote error={a.error} />
  </Form>;
}

type Row = { key: number; id: string | null; name: string; nameKk: string; active: boolean; kind: "main" | "extra"; isCash: boolean };
let nextKey = 0;
function Rows({ s, section, ...p }: P & { section: "boxes" | "types" | "services" | "methods" | "categories" }) {
  const { t } = useT();
  const [branchId, setBranchId] = useState(s.branchId);
  const load = (branch: string): Row[] => (s[section] as any[]).filter((x) => section !== "boxes" || x.branch_id === branch).map((x) => ({ key: nextKey++, id: x.id, name: x.name, nameKk: x.name_kk ?? "", active: x.active, kind: x.kind ?? "main", isCash: x.is_cash ?? false }));
  const [rows, setRows] = useState<Row[]>(() => load(branchId));
  const set = (key: number, v: Partial<Row>) => setRows((c) => c.map((r) => (r.key === key ? { ...r, ...v } : r)));
  const kk = section !== "boxes";
  return <Form {...p} save={() => api("PUT", `/settings/${section}`, { ...(section === "boxes" ? { branchId } : {}), items: rows.filter((r) => r.id || r.name.trim()).map(({ key: _, ...r }) => r) })}>
    {section === "boxes" && s.branches.length > 1 && <Field label={t("branch")}>{(i) => <select id={i} value={branchId} onChange={(e) => { setBranchId(e.target.value); setRows(load(e.target.value)); }}>{s.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>}</Field>}
    <div className="scroll"><table><thead><tr><th>{t("name")}</th>{kk && <th>{t("nameKk")}</th>}{section === "services" && <th />}{section === "methods" && <th>{t("isCash")}</th>}<th>{t("active")}</th></tr></thead><tbody>
      {rows.map((r) => <tr key={r.key}><td><input aria-label={t("name")} style={{ minWidth: 130 }} value={r.name} required={!!r.id} onChange={(e) => set(r.key, { name: e.target.value })} /></td>{kk && <td><input aria-label={t("nameKk")} lang="kk" style={{ minWidth: 130 }} value={r.nameKk} onChange={(e) => set(r.key, { nameKk: e.target.value })} /></td>}
        {section === "services" && <td><select aria-label={t("services")} style={{ minWidth: 150 }} value={r.kind} onChange={(e) => set(r.key, { kind: e.target.value as Row["kind"] })}><option value="main">{t("kindMain")}</option><option value="extra">{t("kindExtra")}</option></select></td>}
        {section === "methods" && <td><input type="checkbox" aria-label={t("isCash")} checked={r.isCash} onChange={(e) => set(r.key, { isCash: e.target.checked })} /></td>}
        <td><input type="checkbox" aria-label={t("active")} checked={r.active} onChange={(e) => set(r.key, { active: e.target.checked })} /></td></tr>)}</tbody></table></div>
    <div><button type="button" onClick={() => setRows((c) => [...c, { key: nextKey++, id: null, name: "", nameKk: "", active: true, kind: "main", isCash: false }])}>+ {t("addRow")}</button></div></Form>;
}

function Prices({ s, ...p }: P) {
  const { t, nm } = useT();
  const types = s.types.filter((x) => x.active), services = s.services.filter((x) => x.active);
  const [v, setV] = useState<Record<string, { price: string; min: string }>>(() => Object.fromEntries(s.prices.map((x) => [`${x.service_id}|${x.vehicle_type_id}`, { price: fromTiyn(x.price), min: String(x.duration_min) }])));
  const set = (k: string, x: Partial<{ price: string; min: string }>) => setV((c) => ({ ...c, [k]: { ...(c[k] ?? { price: "", min: "30" }), ...x } }));
  return <Form {...p} save={async () => {
    const items = services.flatMap((sv) => types.map((ty) => {
      const x = v[`${sv.id}|${ty.id}`], empty = !x || !x.price.trim(), price = empty ? null : toTiyn(x.price), duration = empty ? 30 : Number(x.min);
      if (!empty && (price === null || !Number.isInteger(duration) || duration < 1)) bad();
      return { serviceId: sv.id, typeId: ty.id, price, duration };
    }));
    await api("PUT", "/settings/prices", { items });
  }}><small>{t("pricesHint")} {t("pastNote")}</small><div className="scroll"><table className="prices"><thead><tr><th>{t("price")} / {t("duration")}</th>{types.map((x) => <th key={x.id}>{nm(x)}</th>)}</tr></thead><tbody>
    {services.map((sv) => <tr key={sv.id}><td><strong>{nm(sv)}</strong></td>{types.map((ty) => { const k = `${sv.id}|${ty.id}`; return <td key={ty.id}><div><input inputMode="numeric" aria-label={`${nm(sv)}, ${nm(ty)}, ${t("price")}`} value={v[k]?.price ?? ""} onChange={(e) => set(k, { price: e.target.value })} /><input inputMode="numeric" aria-label={`${nm(sv)}, ${nm(ty)}, ${t("duration")}`} value={v[k]?.min ?? "30"} onChange={(e) => set(k, { min: e.target.value })} /></div></td>; })}</tr>)}</tbody></table></div></Form>;
}

function Schemes({ s, ...p }: P) {
  const { t, nm } = useT();
  const services = s.services.filter((x) => x.active);
  const [rows, setRows] = useState(() => s.schemes!.map((x) => ({ key: nextKey++, id: x.id as string | null, name: x.name, percent: fromBp(x.percent_bp), shift: fromTiyn(x.shift_rate), active: x.active, rates: Object.fromEntries(Object.entries(x.rates).map(([k, b]) => [k, fromBp(b)])) as Record<string, string> })));
  const set = (key: number, v: Partial<(typeof rows)[number]>) => setRows((c) => c.map((r) => (r.key === key ? { ...r, ...v } : r)));
  return <Form {...p} save={async () => {
    const items = rows.filter((r) => r.id || r.name.trim()).map((r) => {
      const percentBp = toBp(r.percent || "0"), shiftRate = toTiyn(r.shift || "0");
      const rates = Object.fromEntries(Object.entries(r.rates).filter(([, x]) => x.trim()).map(([k, x]) => [k, toBp(x) ?? bad()]));
      if (percentBp === null || shiftRate === null) bad();
      return { id: r.id, name: r.name, percentBp, shiftRate, active: r.active, rates };
    });
    await api("PUT", "/settings/schemes", { items });
  }}><small>{t("pastNote")}</small>{rows.map((r) => <fieldset key={r.key} className="card stack tight" style={{ margin: 0 }}>
    <div className="grid2"><Field label={t("name")}>{(i) => <input id={i} required={!!r.id} value={r.name} onChange={(e) => set(r.key, { name: e.target.value })} />}</Field><Field label={`${t("percent")}, %`}>{(i) => <input id={i} inputMode="decimal" value={r.percent} onChange={(e) => set(r.key, { percent: e.target.value })} />}</Field><Field label={t("shiftRate")}>{(i) => <input id={i} inputMode="numeric" value={r.shift} onChange={(e) => set(r.key, { shift: e.target.value })} />}</Field></div>
    <details><summary>{t("ratesByService")}</summary><div className="stack tight" style={{ paddingTop: 10 }}><small>{t("ratesHint")}</small><div className="grid2">{services.map((x) => <Field key={x.id} label={`${nm(x)}, %`}>{(i) => <input id={i} inputMode="decimal" placeholder={r.percent} value={r.rates[x.id] ?? ""} onChange={(e) => set(r.key, { rates: { ...r.rates, [x.id]: e.target.value } })} />}</Field>)}</div></div></details>
    <Check label={t("active")} checked={r.active} onChange={(active) => set(r.key, { active })} /></fieldset>)}
    <div><button type="button" onClick={() => setRows((c) => [...c, { key: nextKey++, id: null, name: "", percent: "30", shift: "0", active: true, rates: {} }])}>+ {t("addRow")}</button></div></Form>;
}

function Templates({ s, ...p }: P) {
  const { t } = useT();
  const [rows, setRows] = useState(() => s.templates!.map((x) => ({ key: nextKey++, id: x.id as string | null, name: x.name, purpose: x.purpose, body: x.body, bodyKk: x.body_kk, active: x.active })));
  const set = (key: number, v: Partial<(typeof rows)[number]>) => setRows((c) => c.map((r) => (r.key === key ? { ...r, ...v } : r)));
  return <Form {...p} save={() => api("PUT", "/settings/templates", { items: rows.filter((r) => r.id || r.name.trim()).map(({ key: _, ...r }) => r) })}><small>{t("tplHint")}</small>
    {rows.map((r) => <fieldset key={r.key} className="card stack tight"><div className="grid2"><Field label={t("name")}>{(i) => <input id={i} value={r.name} required={!!r.id} onChange={(e) => set(r.key, { name: e.target.value })} />}</Field>
      <Field label={t("tplPurpose")}>{(i) => <select id={i} value={r.purpose} onChange={(e) => set(r.key, { purpose: e.target.value as "service" })}><option value="service">{t("tpl_service")}</option><option value="marketing">{t("tpl_marketing")}</option></select>}</Field></div>
      <Field label={t("tplText")}>{(i) => <textarea id={i} rows={3} maxLength={800} required={!!r.name.trim()} value={r.body} onChange={(e) => set(r.key, { body: e.target.value })} />}</Field><Field label={t("tplTextKk")}>{(i) => <textarea id={i} lang="kk" rows={3} maxLength={800} value={r.bodyKk} onChange={(e) => set(r.key, { bodyKk: e.target.value })} />}</Field>
      <Check label={t("active")} checked={r.active} onChange={(active) => set(r.key, { active })} /></fieldset>)}
    <div><button type="button" onClick={() => setRows((c) => [...c, { key: nextKey++, id: null, name: "", purpose: "service", body: "", bodyKk: "", active: true }])}>+ {t("addRow")}</button></div></Form>;
}

function Rules({ s, ...p }: P) {
  const { t } = useT();
  const [f, setF] = useState({ payBase: s.settings.pay_base, max: fromBp(s.settings.max_discount_bp), washerAccess: s.settings.washer_access, modules: s.settings.modules });
  const { reload } = useMe();
  return <Form {...p} save={async () => { const maxDiscountBp = toBp(f.max) ?? bad(); await api("PUT", "/settings/rules", { payBase: f.payBase, maxDiscountBp, washerAccess: f.washerAccess, modules: f.modules }); await reload(); }}>
    <div className="field"><strong>{t("payBase")}</strong><div className="seg" style={{ justifySelf: "start" }}>{(["after", "before"] as const).map((x) => <button key={x} type="button" aria-pressed={f.payBase === x} onClick={() => setF({ ...f, payBase: x })}>{t(x === "after" ? "payAfter" : "payBefore")}</button>)}</div><small>{t("pastNote")}</small></div>
    <Field label={t("maxDiscount")}>{(i) => <input id={i} inputMode="decimal" style={{ maxWidth: 160 }} value={f.max} onChange={(e) => setF({ ...f, max: e.target.value })} />}</Field>
    <Check label={t("washerAccess")} checked={f.washerAccess} onChange={(washerAccess) => setF({ ...f, washerAccess })} />
    <div className="field"><strong>{t("modules")}</strong>{MODULES.map((x) => <Check key={x} label={t(`mod_${x}`)} checked={f.modules[x]} onChange={(v) => setF({ ...f, modules: { ...f.modules, [x]: v } })} />)}</div></Form>;
}
export const sectionKey = (x: Section) => `s_${x}` as Key;
export function SectionForm({ section, ...p }: P & { section: Section }) {
  return section === "company" ? <Company {...p} /> : section === "branches" ? <Branches {...p} /> : section === "subscription" ? <Subscription /> : section === "prices" ? <Prices {...p} /> : section === "schemes" ? <Schemes {...p} /> : section === "templates" ? <Templates {...p} /> : section === "rules" ? <Rules {...p} /> : <Rows section={section} {...p} />;
}
