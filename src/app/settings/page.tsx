"use client";
import { useEffect, useState } from "react";
import { Shell } from "@/components/Shell";
import { ALL_SECTIONS, SectionForm, sectionKey, type Section } from "@/components/SettingsSections";
import { ErrorNote, Loading, useT } from "@/components/ui";
import type { Settings } from "@/components/types";
import { useApi } from "@/lib/client";
function View() {
  const { t } = useT();
  const [sec, setSec] = useState<Section>("company");
  useEffect(() => { if (new URLSearchParams(location.search).get("s") === "subscription") setSec("subscription"); }, []);
  const [ver, setVer] = useState(0);
  const { data: s, error, reload } = useApi<Settings>("/settings");
  if (!s) return error ? <ErrorNote error={error} retry={reload} /> : <Loading />;
  return <div className="stack"><h1>{t("navSettings")}</h1><div className="split"><div className="tabs">{ALL_SECTIONS.map((x) => <button key={x} aria-pressed={sec === x} onClick={() => { setSec(x); setVer(ver + 1); }}>{t(sectionKey(x))}</button>)}</div>
    <section className="card"><SectionForm key={`${sec}${ver}`} section={sec} s={s} onSaved={reload} /></section></div></div>;
}
export default function Page() { return <Shell allow={["owner"]}><View /></Shell>; }
