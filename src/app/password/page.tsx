"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ErrorNote, Field, LangSwitch, useAction, useT } from "@/components/ui";
import { api } from "@/lib/client";
export default function Page() {
  const { t } = useT();
  const router = useRouter();
  const [f, setF] = useState({ current: "", next: "" });
  const a = useAction();
  return <main className="center"><div className="auth stack"><div className="row between"><h1>{t("changePassword")}</h1><LangSwitch /></div><form className="card stack" onSubmit={(e) => { e.preventDefault(); void a.run(async () => { await api("POST", "/me/password", f); router.replace("/"); }); }}>
    <p className="muted">{t("firstPassword")}</p>
    <Field label={t("currentPassword")}>{(i) => <input id={i} type="password" autoComplete="current-password" required value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} />}</Field>
    <Field label={t("newPassword")}>{(i) => <input id={i} type="password" autoComplete="new-password" minLength={8} required value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} />}</Field>
    <ErrorNote error={a.error} /><button className="primary" disabled={a.busy}>{t("save")}</button></form></div></main>;
}
