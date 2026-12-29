"use client";
import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { dict, type Key, type Locale } from "@/lib/i18n";
import { errKey } from "@/lib/client";
import { formatMoney } from "@/lib/money";
import { Icon, type IconName } from "./icons";

export const LocaleContext = createContext<{ locale: Locale; setLocale: (l: Locale) => void }>({ locale: "ru", setLocale: () => {} });
export function useT() {
  const { locale } = useContext(LocaleContext);
  const t = (k: Key) => dict[locale][k] ?? dict[locale].err_server_error;
  const nm = (x: { name: string; name_kk?: string; nameKk?: string }) => (locale === "kk" && (x.name_kk || x.nameKk)) || x.name;
  return { t, nm, locale };
}
export function LangSwitch() {
  const { locale, setLocale } = useContext(LocaleContext);
  return <div className="seg small" role="group" aria-label="Язык / Тіл">{(["ru", "kk"] as const).map((l) =>
    <button key={l} type="button" lang={l} aria-pressed={locale === l} onClick={() => setLocale(l)}>{l === "ru" ? "Рус" : "Қаз"}</button>)}</div>;
}
export function ErrorNote({ error, retry }: { error: unknown; retry?: () => void }) {
  const { t } = useT();
  if (!error) return null;
  return <div className="note bad" role="alert"><span className="row" style={{ flexWrap: "nowrap" }}><Icon name="alert" />{t(errKey(error))}</span>{retry && <button type="button" className="link" onClick={retry}>{t("retry")}</button>}</div>;
}
/** Заготовка страницы вместо надписи: видно, что экран уже открывается. */
export const Loading = () => <div className="skel" role="status"><span className="sr">{useT().t("loading")}</span><i /><i /><i /></div>;
export const Empty = ({ icon = "inbox", children }: { icon?: IconName; children: ReactNode }) => <div className="empty"><span><Icon name={icon} /></span><p>{children}</p></div>;
/** Кружок с инициалами. Цвет зависит только от имени, поэтому у человека он везде один. */
export function Avatar({ name, big }: { name: string; big?: boolean }) {
  const words = name.trim().split(/\s+/), sum = [...name].reduce((x, c) => x + c.charCodeAt(0), 0);
  return <span className={`avatar a${sum % 5}${big ? " xl" : ""}`} aria-hidden>{(words[0]?.[0] ?? "") + (words[1]?.[0] ?? "")}</span>;
}
export const Tick = () => <span className="tick" aria-hidden><Icon name="check" size={14} /></span>;
export const DayStep = ({ onPrev, onNext, nextOff, children }: { onPrev: () => void; onNext: () => void; nextOff?: boolean; children: ReactNode }) => { const { t } = useT(); return <div className="daystep"><button type="button" className="icon" aria-label={t("prevDay")} onClick={onPrev}><Icon name="chevronLeft" /></button>{children}<button type="button" className="icon" aria-label={t("nextDay")} disabled={nextOff} onClick={onNext}><Icon name="chevronRight" /></button></div>; };
export const Money = ({ v }: { v: number }) => <span className="num">{formatMoney(v)}</span>;

export function Field({ label, hint, children }: { label: string; hint?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return <div className="field"><label htmlFor={id}>{label}</label>{children(id)}{hint && <small>{hint}</small>}</div>;
}
export function Check({ label, checked, onChange, disabled }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return <label className="check"><input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /><span>{label}</span></label>;
}
export function Plate({ value }: { value: string | null }) {
  const { t } = useT();
  if (!value) return <span className="plate none">{t("noPlate")}</span>;
  const m = /^(\d{3})([A-Z]{2,3})(\d{2})$/.exec(value);
  return <span className="plate"><i aria-hidden>KZ</i>{m ? <><b>{m[1]} {m[2]}</b><em>{m[3]}</em></> : <b>{value}</b>}</span>;
}
export const Badge = ({ kind, children }: { kind: string; children: ReactNode }) => <span className={`badge ${kind}`}>{children}</span>;
export function PayBadge({ paid, total }: { paid: number; total: number }) {
  const { t } = useT();
  return paid >= total ? <Badge kind="good">{t("pay_full")}</Badge> : paid > 0 ? <Badge kind="warn">{t("pay_part")}</Badge> : <Badge kind="warn">{t("pay_none")}</Badge>;
}
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { t } = useT();
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  return <dialog ref={ref} onClose={onClose} aria-label={title}>
    <header><h2>{title}</h2><button type="button" className="icon" aria-label={t("close")} onClick={onClose}><Icon name="close" /></button></header>{children}</dialog>;
}
/** Действие с блокировкой кнопки и показом ошибки. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const lock = useRef(false);
  const run = async (fn: () => Promise<unknown>) => {
    if (lock.current) return false;
    lock.current = true; setBusy(true); setError(null);
    try { await fn(); return true; } catch (e) { setError(e); return false; } finally { lock.current = false; setBusy(false); }
  };
  return { busy, error, run, setError };
}
export function ReasonDialog({ title, label, danger, onClose, onSubmit }: { title: string; label: string; danger?: boolean; onClose: () => void; onSubmit: (reason: string) => Promise<unknown> }) {
  const { t } = useT();
  const [v, setV] = useState("");
  const a = useAction();
  return <Dialog title={title} onClose={onClose}><form onSubmit={async (e) => { e.preventDefault(); if (await a.run(() => onSubmit(v.trim()))) onClose(); }}>
    <Field label={label}>{(id) => <input id={id} value={v} onChange={(e) => setV(e.target.value)} required autoFocus maxLength={300} />}</Field>
    <ErrorNote error={a.error} />
    <div className="row end"><button type="button" onClick={onClose}>{t("cancel")}</button><button className={danger ? "danger" : "primary"} disabled={a.busy || !v.trim()}>{title}</button></div>
  </form></Dialog>;
}
