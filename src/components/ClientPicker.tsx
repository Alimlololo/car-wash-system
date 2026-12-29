"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { useTime } from "./Shell";
import { Check, Field, Plate, useT } from "./ui";

type Found = { id: string; name: string | null; phone: string | null; vehicle_id: string | null; plate: string | null; vehicle_type_id: string | null; consent: boolean; last_visit: string | null };
export type ClientInput = { name: string; phone: string; plate: string; consent: boolean };
export const NO_CLIENT: ClientInput = { name: "", phone: "", plate: "", consent: false };

/** Поиск знакомого клиента или ввод нового. Наружу всегда отдаётся готовый для отправки набор полей. */
export function ClientPicker({ onChange, onType, autoFocus }: { onChange: (c: ClientInput) => void; onType: (typeId: string) => void; autoFocus?: boolean }) {
  const { t } = useT();
  const { day } = useTime();
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Found[]>([]);
  const [picked, setPicked] = useState<Found | null>(null);
  const [c, setC] = useState(NO_CLIENT);
  // Цифры в виде телефона считаем телефоном, остальное номером.
  const isPhone = (x: string) => /^[\d\s()+-]{10,}$/.test(x);
  const looksPhone = isPhone(q);
  const change = (nq: string, n: ClientInput) => {
    setQ(nq); setC(n);
    onChange({ ...n, plate: n.plate || (isPhone(nq) ? "" : nq.trim()), phone: n.phone || (isPhone(nq) ? nq.trim() : "") });
  };
  useEffect(() => {
    if (picked || q.trim().length < 3) { setFound([]); return; }
    let live = true;
    const h = setTimeout(() => { api<Found[]>("GET", `/clients/search?q=${encodeURIComponent(q)}`).then((r) => live && setFound(r)).catch(() => {}); }, 200);
    return () => { live = false; clearTimeout(h); };
  }, [q, picked]);
  const pick = (f: Found) => { setPicked(f); setFound([]); const n = { name: f.name ?? "", phone: f.phone ?? "", plate: f.plate ?? "", consent: false }; setC(n); onChange(n); if (f.vehicle_type_id) onType(f.vehicle_type_id); };
  const isNew = !!(c.name || c.phone || c.plate || q.trim());
  if (picked) return <><div className="row between"><span className="row"><Plate value={picked.plate} /><span>{[picked.name, picked.phone].filter(Boolean).join(", ")}</span></span><button type="button" onClick={() => { setPicked(null); change("", NO_CLIENT); }}>{t("edit")}</button></div>
    {!picked.consent && <Check label={t("consentAgain")} checked={c.consent} onChange={(v) => { const n = { ...c, consent: v }; setC(n); onChange(n); }} />}</>;
  return <>
    <input aria-label={t("findClient")} placeholder={t("findClient")} value={q} onChange={(e) => change(e.target.value, c)} autoComplete="off" autoFocus={autoFocus} />
    {found.length > 0 ? <div className="suggest">{found.map((f) => <button type="button" key={f.id + f.vehicle_id} onClick={() => pick(f)}><Plate value={f.plate} /> {[f.name, f.phone].filter(Boolean).join(", ")}{f.last_visit && <small>{day(f.last_visit.slice(0, 10))}</small>}</button>)}</div>
      : !isNew && <small>{t("findHint")}</small>}
    {isNew && <><div className="grid2">
      <Field label={t("plate")}>{(id) => <input id={id} value={c.plate} placeholder={looksPhone ? "" : q} onChange={(e) => change(q, { ...c, plate: e.target.value })} autoComplete="off" />}</Field>
      <Field label={t("phone")}>{(id) => <input id={id} type="tel" value={c.phone} placeholder={looksPhone ? q : "+7"} onChange={(e) => change(q, { ...c, phone: e.target.value })} autoComplete="off" />}</Field>
      <Field label={t("clientName")}>{(id) => <input id={id} value={c.name} onChange={(e) => change(q, { ...c, name: e.target.value })} autoComplete="off" />}</Field></div>
      <Check label={t("consent")} checked={c.consent} onChange={(v) => change(q, { ...c, consent: v })} /><small>{t("consentHint")}</small></>}
  </>;
}
