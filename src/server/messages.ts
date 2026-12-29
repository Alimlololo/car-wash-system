import { z } from "zod";
import type { Tx } from "./db";
import { fail } from "./errors";
import type { Member } from "./auth";

/**
 * Канал доставки. Сейчас сообщение отправляет сам сотрудник по ссылке wa.me.
 * WhatsApp Business API подключается второй реализацией: она вернёт status "sent" и providerId, экраны и проверки согласий не меняются.
 */
type Delivery = { status: "link" | "sent"; url?: string; providerId?: string };
interface Channel { name: string; deliver(phone: string, text: string): Promise<Delivery> }
const waLink: Channel = {
  name: "wa_link",
  deliver: async (phone, text) => ({ status: "link", url: `https://wa.me/${phone.replace(/\D/g, "")}?text=${encodeURIComponent(text)}` }),
};
const channelFor = (_m: Member): Channel => waLink;

export const templates = (tx: Tx) => tx`select id, name, purpose, body, body_kk, active from message_templates order by sort, name`;
export const sendInput = z.object({ templateId: z.uuid(), text: z.string().trim().min(1).max(1000) });
export async function send(tx: Tx, m: Member, userId: string, clientId: string, v: z.infer<typeof sendInput>) {
  const [c] = await tx`select phone, array(select kind from consents k where k.client_id = c.id and k.withdrawn_at is null) as consents from clients c where id = ${clientId} and erased_at is null for update`;
  if (!c) fail("not_found", 404);
  const [t] = await tx`select id, purpose from message_templates where id = ${v.templateId} and active`;
  if (!t) fail("not_found", 404);
  if (!c!.phone) fail("no_phone", 409);
  if (!c!.consents.includes("processing")) fail("consent_withdrawn", 409);
  if (t!.purpose === "marketing" && !c!.consents.includes("marketing")) fail("no_marketing_consent", 409);
  const channel = channelFor(m), r = await channel.deliver(c!.phone, v.text);
  await tx`insert into messages(company_id, client_id, template_id, purpose, channel, status, provider_id, created_by) values (${m.companyId}, ${clientId}, ${t!.id}, ${t!.purpose}, ${channel.name}, ${r.status}, ${r.providerId ?? null}, ${userId})`;
  return { status: r.status, url: r.url ?? null };
}
