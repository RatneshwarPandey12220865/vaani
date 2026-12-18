import { describe, expect, it } from "vitest";
import { billableSeconds } from "./billing";
import { decryptSecret, encryptSecret } from "./crypto";
import { chunkText } from "./kb";

describe("chunkText", () => {
  it("keeps short FAQs as a single chunk", () => {
    expect(chunkText("Q: Timings?\nA: 10am to 8pm, Monday to Saturday.")).toHaveLength(1);
  });

  it("splits long text into bounded chunks", () => {
    const text = Array.from({ length: 60 }, (_, i) => `Haircut style number ${i} costs ${200 + i} rupees.`).join(" ");
    const chunks = chunkText(text, 300, 50);
    expect(chunks.length).toBeGreaterThan(3);
    for (const c of chunks) expect(c.length).toBeLessThan(420);
  });

  it("splits on Devanagari danda", () => {
    const hindi = Array.from({ length: 40 }, () => "हमारा क्लिनिक सुबह दस बजे खुलता है।").join(" ");
    expect(chunkText(hindi, 200, 20).length).toBeGreaterThan(1);
  });
});

describe("billableSeconds", () => {
  it("rounds up to whole minutes", () => {
    expect(billableSeconds(0)).toBe(0);
    expect(billableSeconds(1)).toBe(60);
    expect(billableSeconds(61)).toBe(120);
  });
});

describe("secret encryption", () => {
  it("round-trips and is not plaintext", () => {
    const enc = encryptSecret("refresh-token-123");
    expect(enc).not.toContain("refresh-token");
    expect(decryptSecret(enc)).toBe("refresh-token-123");
  });
});
