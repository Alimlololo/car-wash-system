"use client";
import { useEffect, useState } from "react";
import { api, useApi } from "@/lib/client";
import type { Locale } from "@/lib/i18n";
import { renderTemplate } from "@/lib/template";
import { useMember } from "./Shell";
import { Dialog, ErrorNote, Field, Loading, useAction, useT } from "./ui";
import type { Template } from "./types";

export type Recipient = { id: string; name: string | null; plate: string | null; time?: string; marketing: boolean };
/** Текст готовит шаблон, сотрудник может его поправить. Согласие и телефон ещё раз проверяет сервер. */
export function MessageDialog({ to, templateId, onClose, onDone }: { to: Recipient; templateId?: string; onClose: () => void; onDone: () => void }) {
  const { t, locale } = useT();
  const m = useMember();
  const { data } = useApi<Template[]>("/templates");
  const list = data?.filter((x) => x.active && (x.purpose === "service" || to.marketing)) ?? [];
  const [id, setId] = useState(templateId ?? "");
  const [lang, setLang] = useState<Locale>(locale);
  const [text, setText] = useState("");
  const a = useAction();
  const tpl = list.find((x) => x.id === id) ?? list[0];
  useEffect(() => { if (tpl) setText(renderTemplate((lang === "kk" && tpl.body_kk) || tpl.body, { имя: to.name, номер: to.plate, автомойка: m.companyName, время: to.time })); }, [tpl?.id, lang]);
  const send = () => {
    // Окно открывается сразу по нажатию: после ответа сервера браузер телефона его заблокирует.
    const w = window.open("", "_blank");
    void a.run(async () => {
      try {
        const r = await api<{ url: string | null }>("POST", `/clients/${to.id}/message`, { templateId: tpl!.id, text });
        if (r.url && w) { w.opener = null; w.location.href = r.url; } else if (r.url) location.href = r.url; else w?.close();
      } catch (e) { w?.close(); throw e; }
      onDone();
    });
  };
  return <Dialog title={t("writeWhatsapp")} onClose={onClose}>{!data ? <Loading /> : <form onSubmit={(e) => { e.preventDefault(); send(); }}>
    <Field label={t("template")}>{(i) => <select id={i} value={tpl?.id ?? ""} onChange={(e) => setId(e.target.value)}>{list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}</Field>
    <div className="seg small" role="group" aria-label={t("language")} style={{ justifySelf: "start" }}>{(["ru", "kk"] as const).map((l) => <button type="button" key={l} aria-pressed={lang === l} onClick={() => setLang(l)}>{l === "ru" ? "Рус" : "Қаз"}</button>)}</div>
    <Field label={t("messageText")} hint={t("messageHint")}>{(i) => <textarea id={i} rows={5} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />}</Field>
    <ErrorNote error={a.error} /><button className="primary" disabled={a.busy || !tpl || !text.trim()}>{t("openWhatsapp")}</button></form>}</Dialog>;
}
