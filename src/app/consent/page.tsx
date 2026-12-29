"use client";
import { useEffect, useState } from "react";
import { Check, ErrorNote, LangSwitch, Loading, useAction, useT } from "@/components/ui";
import { api, ApiFail } from "@/lib/client";
type D = { company: string; phoneEnd: string | null; processing: boolean; marketing: boolean; eraseRequested: boolean };
export default function Page() {
  const { t } = useT();
  const [d, setD] = useState<D | null>(null);
  const [error, setError] = useState<unknown>(null);
  const a = useAction();
  const load = () => { setError(null); api<D>("POST", "/public/consent", { token: location.hash.slice(1) }).then(setD, setError); };
  useEffect(load, []);
  const set = (kind: "processing" | "marketing") => (given: boolean) => a.run(async () => setD(await api<D>("POST", "/public/consent/set", { token: location.hash.slice(1), kind, given })));
  const dead = error instanceof ApiFail && (error.status === 404 || error.status === 400);
  return <main className="center"><LangSwitch /><div className="card stack auth">{!d ? dead ? <p>{t("pubBad")}</p> : error ? <ErrorNote error={error} retry={load} /> : <Loading /> : <>
    <h1>{d.company}</h1><h2>{t("pubTitle")}</h2><p>{t("pubText")}</p>{d.phoneEnd && <small>{t("pubPhone")} {d.phoneEnd}</small>}
    <div><Check label={t("pubProcessing")} checked={d.processing} disabled={a.busy} onChange={set("processing")} /><Check label={t("pubMarketing")} checked={d.marketing} disabled={a.busy || !d.processing} onChange={set("marketing")} /></div>
    {d.eraseRequested && <p className="note good" role="status">{t("pubErase")}</p>}<ErrorNote error={a.error} /><small>{t("pubDone")}</small></>}</div></main>;
}
