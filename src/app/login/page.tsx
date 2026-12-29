"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useContext, useEffect, useState } from "react";
import type { Me } from "@/components/Shell";
import { Car } from "@/components/Car";
import { ErrorNote, Field, LangSwitch, LocaleContext, useAction, useT } from "@/components/ui";
import { api } from "@/lib/client";
function View() {
  const { t } = useT();
  const { setLocale } = useContext(LocaleContext);
  const router = useRouter();
  const choose = useSearchParams().get("choose") === "1";
  const [me, setMe] = useState<Me | null>(null);
  const [f, setF] = useState({ phone: "", password: "" });
  const a = useAction();
  const go = async (forceChoose = false) => {
    const x = await api<Me>("GET", "/me");
    setLocale(x.locale);
    if (x.mustChangePassword) router.replace("/password");
    else if (x.isPlatform && !x.companies.length) router.replace("/platform");
    else if (x.member && !forceChoose) router.replace(x.member.role === "washer" ? "/my" : "/");
    else setMe(x);
  };
  useEffect(() => { go(choose).catch(() => {}); }, [choose]);
  return <main className="center"><div className="auth stack"><div className="scene"><Car type="Кроссовер" /></div><div className="row between"><h1>{t("app")}</h1><LangSwitch /></div><section className="card">
    {me ? <div className="stack"><h2>{t("chooseCompany")}</h2>{me.companies.length === 0 && <p>{t("noCompany")}</p>}{me.companies.map((c) => <button key={c.id} disabled={a.busy} onClick={() => a.run(async () => { await api("POST", "/me/company", { companyId: c.id }); router.replace("/"); })}>{c.name}</button>)}<ErrorNote error={a.error} /><button className="link" onClick={async () => { await api("POST", "/logout").catch(() => {}); setMe(null); }}>{t("logout")}</button></div>
    : <form className="stack" onSubmit={(e) => { e.preventDefault(); void a.run(async () => { await api("POST", "/login", f); await go(); }); }}>
      <Field label={t("phone")}>{(i) => <input id={i} type="tel" autoComplete="username" required placeholder="+7 701 123 45 67" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />}</Field>
      <Field label={t("password")}>{(i) => <input id={i} type="password" autoComplete="current-password" required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />}</Field>
      <ErrorNote error={a.error} /><button className="primary" disabled={a.busy}>{t("login")}</button></form>}</section></div></main>;
}
export default function Page() { return <Suspense><View /></Suspense>; }
