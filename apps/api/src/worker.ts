import { createRedisConnection, db, ingestDocument, QUEUES, schema, sql, type AnalysisJob, type KbJob, type WebhookJob } from "@vaani/core";
import { Worker } from "bullmq";
import { eq } from "drizzle-orm";
import { analyzeCall } from "./analysis";
import { deliverWebhook } from "./webhooks";

/**
 * Post-call pipeline: recording -> transcript (already captured live) ->
 * LLM analysis -> CRM webhooks. Plus knowledge-base embedding jobs.
 */
const analysis = new Worker<AnalysisJob>(
  QUEUES.analysis,
  async (job) => {
    const result = await analyzeCall(job.data.callId);
    return { analyzed: Boolean(result) };
  },
  { connection: createRedisConnection(), concurrency: 5 },
);

const kb = new Worker<KbJob>(
  QUEUES.kb,
  async (job) => {
    try {
      return { chunks: await ingestDocument(job.data.documentId) };
    } catch (err) {
      if (job.attemptsMade + 1 >= (job.opts.attempts ?? 1)) {
        await db
          .update(schema.kbDocuments)
          .set({ status: "failed", error: err instanceof Error ? err.message : String(err) })
          .where(eq(schema.kbDocuments.id, job.data.documentId));
      }
      throw err;
    }
  },
  { connection: createRedisConnection(), concurrency: 3 },
);

const webhooks = new Worker<WebhookJob>(
  QUEUES.webhooks,
  async (job) => deliverWebhook(job.data.deliveryId, job.attemptsMade + 1),
  { connection: createRedisConnection(), concurrency: 10 },
);

for (const w of [analysis, kb, webhooks]) {
  w.on("failed", (job, err) => console.error(`[worker:${w.name}] job ${job?.id} failed: ${err.message}`));
}
console.log("[worker] analysis, kb-ingest and webhook workers running");

async function shutdown() {
  await Promise.allSettled([analysis.close(), kb.close(), webhooks.close()]);
  await sql.end({ timeout: 5 });
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
