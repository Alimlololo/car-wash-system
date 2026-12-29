"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Shell, useMe } from "@/components/Shell";
import { SECTIONS, SectionForm, sectionKey } from "@/components/SettingsSections";
import { ErrorNote, Loading, useT } from "@/components/ui";
import type { Settings } from "@/components/types";
import { api, useApi } from "@/lib/client";
function View() {
  const { t } = useT();
  const router = useRouter();
  const { reload: reloadMe } = useMe();
  const [step, setStep] = useState(0);
  const { data: s, error, reload } = useApi<Settings>("/settings");
  if (!s) return error ? <ErrorNote error={error} retry={reload} /> : <Loading />;
  const last = step === SECTIONS.length - 1, sec = SECTIONS[step]!;
  return <div className="stack"><h1>{t("setupTitle")}</h1><p className="muted">{t("setupIntro")}</p><div className="bar"><i style={{ width: `${((step + 1) / SECTIONS.length) * 100}%` }} /></div>
    <div className="row between"><h2>{t("step")} {step + 1} / {SECTIONS.length}: {t(sectionKey(sec))}</h2>{step > 0 && <button onClick={() => setStep(step - 1)}>{t("back")}</button>}</div>
    <section className="card"><SectionForm key={sec} section={sec} s={s} submitLabel={t(last ? "setupFinish" : "next")} onSaved={async () => { await reload(); if (last) { await api("POST", "/settings/setup-done"); await reloadMe(); router.replace("/team"); } else setStep(step + 1); }} /></section></div>;
}
export default function Page() { return <Shell allow={["owner"]} bare="setup"><View /></Shell>; }
