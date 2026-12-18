import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { db, env, schema } from "@vaani/core";
import { eq } from "drizzle-orm";
import * as z from "zod/v4";
import { enqueueWebhook } from "./webhooks";

const anthropic = new Anthropic();

export const CallAnalysis = z.object({
  summary: z.string().describe("2-4 sentence summary of the call in English"),
  intent: z.enum(["booking", "reschedule", "cancellation", "pricing_inquiry", "general_inquiry", "complaint", "sales_lead", "spam", "other"]),
  sentiment: z.enum(["positive", "neutral", "negative"]),
  lead_score: z.number().int().min(0).max(100).describe("How likely this caller is to become or remain a paying customer"),
  language: z.enum(["en", "hi", "hinglish", "other"]),
  follow_ups: z
    .array(z.object({ task: z.string(), due_in_days: z.number().int().min(0).max(30) }))
    .describe("Concrete actions the business owner should take; empty if none"),
});
export type CallAnalysis = z.infer<typeof CallAnalysis>;

const SYSTEM = `You analyse phone calls between callers and an AI receptionist for small Indian businesses (clinics, salons, coaching institutes, real estate).
Read the transcript (it may be in Hindi, English or Hinglish) and produce a structured analysis for the business owner.
Be specific in follow-ups (e.g. "Call back Priya about the 3BHK price list"). Do not invent facts that are not in the transcript.`;

/** Post-call pipeline step: transcript -> structured insights (bigger model, not latency-sensitive). */
export async function analyzeCall(callId: string): Promise<CallAnalysis | null> {
  const [call] = await db.select().from(schema.calls).where(eq(schema.calls.id, callId));
  if (!call) return null;
  const transcript = call.transcript
    .map((t) => `${t.role.toUpperCase()}${t.interrupted ? " (interrupted)" : ""}: ${t.text}`)
    .join("\n");
  if (!transcript.trim()) return null;

  const response = await anthropic.beta.messages.parse({
    model: env.ANALYSIS_MODEL,
    max_tokens: 16000,
    system: SYSTEM,
    messages: [{ role: "user", content: `<transcript>\n${transcript}\n</transcript>` }],
    thinking: { type: "adaptive" },
    output_config: { effort: "medium", format: betaZodOutputFormat(CallAnalysis) },
    // Route to a fallback model if a safety classifier declines.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
  });

  if (response.stop_reason === "refusal" || !response.parsed_output) {
    await db.update(schema.calls).set({ analysisStatus: "failed" }).where(eq(schema.calls.id, callId));
    return null;
  }
  const a = response.parsed_output;
  const usd = (response.usage.input_tokens * 4 + response.usage.output_tokens * 20) / 1_000_000;
  await db
    .update(schema.calls)
    .set({
      analysisStatus: "done",
      summary: a.summary,
      intent: a.intent,
      sentiment: a.sentiment,
      leadScore: a.lead_score,
      detectedLanguage: a.language,
      followUps: a.follow_ups.map((f) => ({ task: f.task, dueInDays: f.due_in_days })),
      llmCostUsd: call.llmCostUsd + usd,
    })
    .where(eq(schema.calls.id, callId));

  await enqueueWebhook(call.businessId, "call.analyzed", {
    callId,
    agentId: call.agentId,
    from: call.fromNumber,
    durationSec: call.durationSec,
    startedAt: call.startedAt,
    ...a,
  });
  return a;
}
