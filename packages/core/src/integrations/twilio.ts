import { createHmac } from "node:crypto";
import { env } from "../config";
import { safeEqual } from "../crypto";

/**
 * Validate the X-Twilio-Signature header:
 * base64(HMAC-SHA1(authToken, fullUrl + sorted(key+value of POST params))).
 */
export function validateTwilioSignature(url: string, params: Record<string, string>, signature: string | undefined): boolean {
  if (env.TWILIO_SKIP_SIGNATURE) return true;
  if (!env.TWILIO_AUTH_TOKEN || !signature) return false;
  const data = Object.keys(params)
    .sort()
    .reduce((acc, key) => acc + key + params[key], url);
  const expected = createHmac("sha1", env.TWILIO_AUTH_TOKEN).update(Buffer.from(data, "utf8")).digest("base64");
  return safeEqual(expected, signature);
}

function authHeader() {
  return "Basic " + Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString("base64");
}

async function twilioPost(path: string, form: Record<string, string>) {
  if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN) throw new Error("Twilio is not configured");
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}${path}`, {
    method: "POST",
    headers: { Authorization: authHeader(), "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form),
  });
  const json = (await res.json()) as { sid?: string; message?: string };
  if (!res.ok) throw new Error(`Twilio error: ${json.message ?? res.status}`);
  return json;
}

/** Start an outbound call; Twilio fetches TwiML from `voiceUrl` when answered. */
export async function startOutboundCall(opts: { to: string; from: string; voiceUrl: string; statusCallback?: string }) {
  const form: Record<string, string> = { To: opts.to, From: opts.from, Url: opts.voiceUrl };
  if (opts.statusCallback) form.StatusCallback = opts.statusCallback;
  const json = await twilioPost("/Calls.json", form);
  return json.sid!;
}

/** Redirect a live call (used for warm transfer to a human). */
export async function updateCallTwiml(callSid: string, twiml: string) {
  await twilioPost(`/Calls/${callSid}.json`, { Twiml: twiml });
}

export function escapeXml(s: string): string {
  return s.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);
}
