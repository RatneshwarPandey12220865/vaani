import { env } from "./config";
import { EMBEDDING_DIMENSIONS } from "./db/schema";

/**
 * Voyage AI embeddings (Anthropic's recommended embedding provider).
 * `input_type` matters: documents and queries are embedded differently.
 */
export async function embed(texts: string[], inputType: "document" | "query"): Promise<number[][]> {
  if (!env.VOYAGE_API_KEY) throw new Error("VOYAGE_API_KEY is not configured");
  const out: number[][] = [];
  // Voyage accepts up to 128 inputs per request.
  for (let i = 0; i < texts.length; i += 128) {
    const batch = texts.slice(i, i + 128);
    const res = await fetch("https://api.voyageai.com/v1/embeddings", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.VOYAGE_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        input: batch,
        model: env.EMBEDDING_MODEL,
        input_type: inputType,
        output_dimension: EMBEDDING_DIMENSIONS,
      }),
    });
    if (!res.ok) throw new Error(`Embedding request failed (${res.status}): ${await res.text()}`);
    const json = (await res.json()) as { data: { embedding: number[]; index: number }[] };
    out.push(...json.data.sort((a, b) => a.index - b.index).map((d) => d.embedding));
  }
  return out;
}
