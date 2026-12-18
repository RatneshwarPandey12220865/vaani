import { and, cosineDistance, eq, sql } from "drizzle-orm";
import { db, schema } from "./db/client";
import { embed } from "./embeddings";

/**
 * Split text into ~`size` character chunks on paragraph / sentence
 * boundaries with a small overlap, so FAQ answers and price-list rows are
 * not cut in half. Handles Devanagari sentence enders (।) too.
 */
export function chunkText(text: string, size = 700, overlap = 120): string[] {
  const clean = text.replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").trim();
  if (!clean) return [];
  const paragraphs = clean.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const pieces: string[] = [];
  for (const p of paragraphs) {
    if (p.length <= size) {
      pieces.push(p);
      continue;
    }
    const sentences = p.split(/(?<=[.!?।])\s+/);
    let buf = "";
    for (const s of sentences) {
      if ((buf + " " + s).trim().length > size && buf) {
        pieces.push(buf.trim());
        buf = "";
      }
      buf += " " + s;
    }
    if (buf.trim()) pieces.push(buf.trim());
  }

  // Merge small pieces and add overlap between neighbouring chunks.
  const chunks: string[] = [];
  let current = "";
  for (const piece of pieces) {
    if ((current + "\n\n" + piece).length > size && current) {
      chunks.push(current);
      const tail = current.slice(-overlap);
      current = `${tail.slice(tail.indexOf(" ") + 1)}\n\n${piece}`;
    } else {
      current = current ? `${current}\n\n${piece}` : piece;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

export async function ingestDocument(documentId: string): Promise<number> {
  const [doc] = await db.select().from(schema.kbDocuments).where(eq(schema.kbDocuments.id, documentId));
  if (!doc) throw new Error("Document not found");
  const chunks = chunkText(`${doc.title}\n\n${doc.content}`);
  const vectors = await embed(chunks, "document");
  await db.transaction(async (tx) => {
    await tx.delete(schema.kbChunks).where(eq(schema.kbChunks.documentId, doc.id));
    if (chunks.length) {
      await tx.insert(schema.kbChunks).values(
        chunks.map((content, i) => ({ documentId: doc.id, agentId: doc.agentId, content, embedding: vectors[i]! })),
      );
    }
    await tx.update(schema.kbDocuments).set({ status: "ready", error: null }).where(eq(schema.kbDocuments.id, doc.id));
  });
  return chunks.length;
}

export interface KbHit {
  content: string;
  score: number;
}

/** Cosine-similarity search over one agent's knowledge base (pgvector HNSW). */
export async function searchKnowledge(agentId: string, query: string, k = 4): Promise<KbHit[]> {
  const [vector] = await embed([query], "query");
  const distance = cosineDistance(schema.kbChunks.embedding, vector!);
  const rows = await db
    .select({ content: schema.kbChunks.content, score: sql<number>`1 - (${distance})` })
    .from(schema.kbChunks)
    .where(and(eq(schema.kbChunks.agentId, agentId)))
    .orderBy(distance)
    .limit(k);
  return rows.filter((r) => r.score > 0.3);
}
