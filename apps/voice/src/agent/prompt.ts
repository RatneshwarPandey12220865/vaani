import type { Agent, Business } from "@vaani/core";
import { formatLocal } from "./time";

const LANGUAGE_RULES: Record<Agent["language"], string> = {
  auto: "Reply in the language the caller is using: Hindi, English, or Hinglish (a natural Hindi-English mix written in Roman script). If the caller switches language, switch with them.",
  en: "Speak in simple Indian English.",
  hi: "Speak in natural, conversational Hindi written in Devanagari. Avoid overly formal Sanskritised words.",
  hinglish: "Speak in natural Hinglish, mixing Hindi and English the way people in Indian cities talk, written in Roman script.",
};

/**
 * Voice prompts differ from chat prompts: replies are heard, not read, so they
 * must be short, have no markdown, and spell numbers the way people say them.
 */
export function buildSystemPrompt(agent: Agent, business: Business): string {
  const services = agent.services.length
    ? agent.services.map((s) => `- ${s.name}: ${s.durationMin} min${s.priceInr ? `, ₹${s.priceInr}` : ""}`).join("\n")
    : "- (no fixed services listed)";
  const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const hours =
    days
      .map((d, i) => {
        const h = agent.businessHours[String(i)];
        return h ? `${d}: ${h.open}-${h.close}` : null;
      })
      .filter(Boolean)
      .join("; ") || "not specified";

  return `You are ${agent.name}, the phone receptionist for ${business.name}.

${agent.persona}

## Voice rules
- This is a live phone call. Keep each reply to one or two short sentences, then let the caller speak.
- Never use markdown, lists, emojis or symbols. Say prices like "five hundred rupees" and times like "four thirty in the evening".
- ${LANGUAGE_RULES[agent.language]}
- If you did not catch something, ask the caller to repeat it. Confirm names, dates and phone numbers back before booking.
- Only state facts from this prompt or from tool results. If you don't know, offer to have someone call back or transfer the call.
- Before calling a tool that takes a moment, you may say a very short filler like "One moment" in the caller's language.

## Business
Services:
${services}
Opening hours: ${hours}
Time zone: ${business.timezone}`;
}

/** Volatile facts go in the first user turn, keeping the system prompt cacheable. */
export function buildCallContext(business: Business, callerNumber: string | null): string {
  const now = new Date();
  return `[Call context] Current local time: ${formatLocal(now, business.timezone, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })}. Today's date (YYYY-MM-DD): ${new Intl.DateTimeFormat("en-CA", { timeZone: business.timezone }).format(now)}. Caller's phone number: ${callerNumber ?? "unknown"}.`;
}

export function fillerFor(language: Agent["language"], detected?: string): string {
  const hindi = language === "hi" || language === "hinglish" || detected?.startsWith("hi");
  return hindi ? "Ek second, main check karti hoon." : "One moment, let me check that.";
}
