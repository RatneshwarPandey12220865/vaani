import { describe, expect, it } from "vitest";
import { CallAnalysis } from "./analysis";

describe("CallAnalysis schema", () => {
  it("accepts a well-formed analysis", () => {
    const parsed = CallAnalysis.safeParse({
      summary: "Caller booked a haircut for Saturday at 5pm.",
      intent: "booking",
      sentiment: "positive",
      lead_score: 80,
      language: "hinglish",
      follow_ups: [{ task: "Send price list on WhatsApp", due_in_days: 0 }],
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects out-of-range lead scores and unknown intents", () => {
    expect(CallAnalysis.safeParse({ summary: "x", intent: "weather", sentiment: "neutral", lead_score: 150, language: "en", follow_ups: [] }).success).toBe(false);
  });
});
