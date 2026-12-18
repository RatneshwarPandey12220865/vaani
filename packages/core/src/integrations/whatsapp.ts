import { env } from "../config";
import { decryptSecret } from "../crypto";

/**
 * WhatsApp Cloud API. Free-form text only works inside the 24h customer
 * service window; outside it Meta requires an approved template, so we send
 * a template when one is given.
 */
export async function sendWhatsApp(opts: {
  phoneNumberId: string;
  encryptedToken: string;
  to: string;
  text?: string;
  template?: { name: string; language: string; params: string[] };
}): Promise<string> {
  const to = opts.to.replace(/[^\d]/g, "");
  const body = opts.template
    ? {
        messaging_product: "whatsapp",
        to,
        type: "template",
        template: {
          name: opts.template.name,
          language: { code: opts.template.language },
          components: [{ type: "body", parameters: opts.template.params.map((text) => ({ type: "text", text })) }],
        },
      }
    : { messaging_product: "whatsapp", to, type: "text", text: { body: opts.text ?? "" } };

  const res = await fetch(`https://graph.facebook.com/${env.WHATSAPP_GRAPH_VERSION}/${opts.phoneNumberId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${decryptSecret(opts.encryptedToken)}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json()) as { messages?: { id: string }[]; error?: { message: string } };
  if (!res.ok) throw new Error(`WhatsApp send failed: ${json.error?.message ?? res.status}`);
  return json.messages?.[0]?.id ?? "";
}
