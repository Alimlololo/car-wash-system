"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, ApiFail } from "@/lib/client";
import type { Key, Locale } from "@/lib/i18n";
import type { Module, Role } from "@/lib/permissions";
import { formatMoney } from "@/lib/money";
import { Icon, type IconName } from "./icons";
import type { OrderRow } from "./types";
import { Avatar, ErrorNote, LangSwitch, Loading, LocaleContext, Plate, useT } from "./ui";

export type Me = {
  name: string; phone: string; locale: Locale; mustChangePassword: boolean; isPlatform: boolean; companies: { id: string; name: string }[];
  member: null | { companyName: string; blocked: boolean; role: Role; setupDone: boolean; modules: Record<Module, boolean>; timezone: string; hasLogo: boolean; maxDiscountBp: number; branchId: string | null; currentBranchId: string; branches: { id: string; name: string }[]; subscription: null | { state: "active" | "warning" | "grace" | "expired"; paidUntil: string | null } };
};
const MeContext = createContext<{ me: Me; reload: () => Promise<void> } | null>(null);
export const useMe = () => useContext(MeContext)!;
export function useMember() { return useMe().me.member!; }
export function useTime() {
  const tz = useMe().me.member?.timezone ?? "Asia/Almaty";
  const f = (o: Intl.DateTimeFormatOptions) => (d: string) => new Intl.DateTimeFormat("ru-RU", { timeZone: tz, ...o }).format(new Date(d));
  return { time: f({ hour: "2-digit", minute: "2-digit" }), dateTime: f({ day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }), day: (d: string) => d.split("-").reverse().join(".") };
}

/** Язык хранится у пользователя, а до входа в браузере. */
export function Providers({ children }: { children: ReactNode }) {
  const [locale, set] = useState<Locale>("ru");
  useEffect(() => { try { if (localStorage.getItem("locale") === "kk") set("kk"); } catch {} }, []);
  useEffect(() => { document.documentElement.lang = locale; }, [locale]);
  const setLocale = (l: Locale) => { set(l); try { localStorage.setItem("locale", l); } catch {} void api("POST", "/me/locale", { locale: l }).catch(() => {}); };
  return <LocaleContext.Provider value={{ locale, setLocale }}>{children}</LocaleContext.Provider>;
}

type Nav = { href: string; key: Key; roles: Role[]; module?: Module; tab?: Role[]; icon: IconName };
/** `tab`: у этих ролей пункт стоит в нижнем меню телефона, остальное открывает «Ещё». */
const NAV: Nav[] = [
  { href: "/", key: "navBoard", roles: ["owner", "admin"], tab: ["owner", "admin"], icon: "home" },
  { href: "/orders", key: "navOrders", roles: ["owner", "admin"], tab: ["owner", "admin"], icon: "orders" },
  { href: "/bookings", key: "navBookings", roles: ["owner", "admin"], module: "bookings", tab: ["admin"], icon: "bookings" },
  { href: "/cash", key: "navCash", roles: ["owner", "admin"], module: "cash", icon: "cash" },
  { href: "/clients", key: "navClients", roles: ["owner", "admin"], icon: "clients" },
  { href: "/expenses", key: "navExpenses", roles: ["owner", "admin"], icon: "expenses" },
  { href: "/report", key: "navReport", roles: ["owner", "admin"], tab: ["owner"], icon: "report" },
  { href: "/analytics", key: "navAnalytics", roles: ["owner"], icon: "analytics" },
  { href: "/team", key: "navTeam", roles: ["owner"], icon: "team" },
  { href: "/team", key: "navShift", roles: ["admin"], icon: "shift" },
  { href: "/settings", key: "navSettings", roles: ["owner"], icon: "settings" },
  { href: "/my", key: "navMy", roles: ["washer"], tab: ["washer"], icon: "my" },
];
const allowed = (m: NonNullable<Me["member"]>) => NAV.filter((n) => n.roles.includes(m.role) && (!n.module || m.modules[n.module]));
export function MoreMenu() {
  const { t } = useT();
  const m = useMember();
  return <div className="stack"><h1>{t("navMore")}</h1><ul className="menu">{allowed(m).filter((n) => !n.tab?.includes(m.role)).map((n) => <li key={n.key}><Link href={n.href}><span className="logo"><Icon name={n.icon} /></span>{t(n.key)}</Link></li>)}</ul></div>;
}
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch {} };

type FoundClient = { id: string; name: string | null; phone: string | null; vehicle_id: string | null; plate: string | null };
function QuickSearch() {
  const { t } = useT();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [res, setRes] = useState<{ q: string; clients: FoundClient[]; orders: OrderRow[] } | null>(null);
  const box = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const s = q.trim();
    if (s.length < 3) { setRes(null); return; }
    let live = true;
    const h = setTimeout(() => { const e = encodeURIComponent(s); Promise.all([api<FoundClient[]>("GET", `/clients/search?q=${e}`), api<OrderRow[]>("GET", `/orders?q=${e}`)]).then(([clients, orders]) => live && setRes({ q: s, clients: clients.slice(0, 4), orders: orders.slice(0, 4) })).catch(() => {}); }, 250);
    return () => { live = false; clearTimeout(h); };
  }, [q]);
  useEffect(() => {
    const out = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.code === "KeyK") { e.preventDefault(); input.current?.focus(); } };
    document.addEventListener("pointerdown", out); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", out); document.removeEventListener("keydown", key); };
  }, []);
  const go = () => { setOpen(false); setQ(""); };
  return <div className="find" ref={box} onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}><form role="search" onSubmit={(e) => { e.preventDefault(); if (q.trim()) { router.push(`/orders?q=${encodeURIComponent(q.trim())}`); go(); } }}><Icon name="search" />
    <input ref={input} aria-label={t("quickSearch")} placeholder={t("quickHint")} autoComplete="off" value={q} onFocus={() => setOpen(true)} onChange={(e) => { setQ(e.target.value); setOpen(true); }} /></form>
    {open && res && <div className="pop">{!res.clients.length && !res.orders.length && <small>{t("nothingFound")}</small>}
      {res.clients.length > 0 && <small>{t("navClients")}</small>}{res.clients.map((c) => <Link key={c.id + c.vehicle_id} href={`/clients/${c.id}`} onClick={go}><Avatar name={c.name || "?"} /><span className="cut">{c.name || c.phone}</span>{c.plate && <Plate value={c.plate} />}</Link>)}
      {res.orders.length > 0 && <small>{t("navOrders")}</small>}{res.orders.map((o) => <Link key={o.id} href={`/orders/${o.id}`} onClick={go}><span className="num">№ {o.no}</span><Plate value={o.plate} /><span className="num" style={{ marginLeft: "auto" }}>{formatMoney(o.total)}</span></Link>)}</div>}</div>;
}
function ThemeButton() {
  const { t } = useT();
  const [dark, setDark] = useState(false);
  useEffect(() => setDark(document.documentElement.dataset.theme === "dark"), []);
  return <button type="button" onClick={() => { const n = !dark; setDark(n); if (n) document.documentElement.dataset.theme = "dark"; else delete document.documentElement.dataset.theme; write("theme", n ? "dark" : "light"); }}><Icon name={dark ? "sun" : "moon"} />{t(dark ? "themeLight" : "themeDark")}</button>;
}
/** Название раздела рядом с узким меню при наведении мышью и переходе клавишами. */
function useTip() {
  const [tip, setTip] = useState<{ text: string; x: number; y: number } | null>(null);
  const on = (e: { target: EventTarget }) => { const el = (e.target as Element).closest?.<HTMLElement>("a,button"), text = el?.querySelector(".cap")?.textContent; if (el && text) { const b = el.getBoundingClientRect(); setTip({ text, x: b.right + 12, y: b.top + b.height / 2 }); } else setTip(null); };
  return { tip, props: { onPointerOver: on, onFocus: on, onPointerLeave: () => setTip(null), onBlur: () => setTip(null), onClick: () => setTip(null) } };
}
export function Shell({ children, allow, bare }: { children: ReactNode; allow?: Role[]; bare?: "platform" | "setup" }) {
  const router = useRouter();
  const path = usePathname();
  const { t, locale } = useT();
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<unknown>(null);
  const load = async () => {
    try { setMe(await api<Me>("GET", "/me")); setError(null); }
    catch (e) { if (e instanceof ApiFail && e.status === 401) router.replace("/login"); else setError(e); }
  };
  useEffect(() => { void load(); }, []);
  const role = me?.member?.role;
  const target = !me ? null : me.mustChangePassword ? "/password"
    : bare === "platform" ? (me.isPlatform ? null : "/")
    : !me.member ? (me.isPlatform && !me.companies.length ? "/platform" : "/login?choose=1")
    : role === "owner" && !me.member.setupDone && bare !== "setup" && !me.member.blocked ? "/setup"
    : allow && !allow.includes(role!) ? (role === "washer" ? "/my" : "/") : null;
  useEffect(() => { if (target) router.replace(target); }, [target, router]);
  if (error && !me) return <main className="center"><ErrorNote error={error} retry={load} /></main>;
  if (!me || target) return <main className="center"><Loading /></main>;
  const logout = async () => { await api("POST", "/logout").catch(() => {}); router.replace("/login"); };
  return <MeContext.Provider value={{ me, reload: load }}><Frame me={me} bare={bare} path={path} logout={logout} locale={locale}>
    {!bare && me.member?.subscription && !me.member.blocked && me.member.subscription.state !== "active" && <div className="note warn"><span>{t(me.member.subscription.state === "warning" ? "subWarning" : "subGrace")} {me.member.subscription.paidUntil!.split("-").reverse().join(".")}.</span><Link href="/settings?s=subscription">{t("subscription")}</Link></div>}{me.member?.blocked && <div className="note warn">{t("blockedNote")}</div>}{children}</Frame></MeContext.Provider>;
}
function Frame({ me, bare, path, logout, locale, children }: { me: Me; bare?: "platform" | "setup"; path: string; logout: () => void; locale: Locale; children: ReactNode }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const { tip, props } = useTip();
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => { setOpen(read("menu") === "open"); const out = (e: PointerEvent) => { if (menu.current?.open && !menu.current.contains(e.target as Node)) menu.current.open = false; }; document.addEventListener("pointerdown", out); return () => document.removeEventListener("pointerdown", out); }, []);
  const role = me.member?.role, nav = bare ? [] : allowed(me.member!), washer = role === "washer";
  const isAt = (href: string) => href === "/" ? path === "/" : path.startsWith(href) && path !== "/orders/new";
  const title = bare === "platform" ? t("platform") : me.member!.companyName, home = bare === "platform" ? "/platform" : washer ? "/my" : "/";
  const logo = me.member?.hasLogo && !bare ? <img src="/api/logo" alt="" /> : <span className="logo"><Icon name="my" /></span>;
  const tabs = nav.filter((n) => n.tab?.includes(role!));
  return <div className={`shell${bare ? " bare" : ""}`} lang={locale}>
    {nav.length > 0 && <nav className={open ? "nav open" : "nav"} aria-label={t("menu")} {...(open ? {} : props)}>
      <Link href={home} className="brand" aria-label={title}>{logo}<strong className="cut">{title}</strong></Link>
      <button type="button" className="toggle" aria-expanded={open} onClick={() => { setOpen(!open); write("menu", open ? "" : "open"); }}><Icon name="panel" /><span className={open ? "cap" : "cap sr"}>{t(open ? "menuClose" : "menuOpen")}</span></button>
      {!washer && <Link href="/orders/new" className="cta" aria-label={t("newOrder")}><Icon name="plus" size={24} /><span className="cap">{t("newOrder")}</span></Link>}
      {nav.map((n) => { const i = tabs.indexOf(n); return <Link key={n.key} href={n.href} aria-label={t(n.key)} className={`${i < 0 ? "" : `tabbar ${i < 2 ? "t1" : "t2"}`}${n.href === "/settings" ? " low" : ""}`} aria-current={isAt(n.href) ? "page" : undefined}><Icon name={n.icon} /><span className="cap">{t(n.key)}</span></Link>; })}
      {!washer && <Link href="/more" className="phone" aria-label={t("navMore")} aria-current={path === "/more" || nav.some((n) => !n.tab?.includes(role!) && isAt(n.href)) ? "page" : undefined}><Icon name="more" /><span className="cap">{t("navMore")}</span></Link>}
    </nav>}
    {tip && !open && <div className="tip2" aria-hidden style={{ left: tip.x, top: tip.y }}>{tip.text}</div>}
    <div className="page"><header className="top">
      {bare ? <Link href={home} className="brand">{logo}<strong className="cut">{title}</strong></Link> : <Link href={home} className="brand phone-top" aria-label={title}>{logo}<strong className="cut">{title}</strong></Link>}
      {!bare && !washer && <QuickSearch />}<span className="spring" />
      {role === "owner" && !bare && me.member!.branches.length > 1 && <select className="branch" aria-label={t("branch")} value={me.member!.currentBranchId} onChange={async (e) => { await api("POST", "/me/branch", { branchId: e.target.value }).catch(() => {}); location.reload(); }}>{me.member!.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>}
      <LangSwitch />
      <details className="user" ref={menu}><summary aria-label={me.name}><Avatar name={me.name} /><span aria-hidden><strong className="cut">{me.name}</strong><small className="cut">{bare === "platform" ? t("platform") : title}</small></span></summary><div className="pop">
        <small>{me.name}{role && `, ${t(`role_${role}`).toLowerCase()}`}</small>
        {role === "owner" && !bare && <Link href="/audit"><Icon name="history" />{t("navAudit")}</Link>}
        {me.companies.length > 1 && <Link href="/login?choose=1"><Icon name="building" />{t("chooseCompany")}</Link>}
        <ThemeButton /><Link href="/password"><Icon name="key" />{t("changePassword")}</Link><button type="button" onClick={logout}><Icon name="logout" />{t("logout")}</button></div></details>
    </header><main>{children}</main></div></div>;
}
