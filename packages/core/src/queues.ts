import { Queue } from "bullmq";
import { createRedisConnection } from "./redis";

export const QUEUES = {
  analysis: "call-analysis",
  kb: "kb-ingest",
  webhooks: "webhook-delivery",
} as const;

export interface AnalysisJob {
  callId: string;
}
export interface KbJob {
  documentId: string;
}
export interface WebhookJob {
  deliveryId: string;
}

let analysisQueue: Queue<AnalysisJob> | null = null;
let kbQueue: Queue<KbJob> | null = null;
let webhookQueue: Queue<WebhookJob> | null = null;

const defaults = {
  attempts: 5,
  backoff: { type: "exponential" as const, delay: 10_000 },
  removeOnComplete: { age: 86_400, count: 5000 },
  removeOnFail: { age: 7 * 86_400 },
};

export function getAnalysisQueue() {
  analysisQueue ??= new Queue<AnalysisJob>(QUEUES.analysis, { connection: createRedisConnection(), defaultJobOptions: defaults });
  return analysisQueue;
}
export function getKbQueue() {
  kbQueue ??= new Queue<KbJob>(QUEUES.kb, { connection: createRedisConnection(), defaultJobOptions: defaults });
  return kbQueue;
}
export function getWebhookQueue() {
  webhookQueue ??= new Queue<WebhookJob>(QUEUES.webhooks, {
    connection: createRedisConnection(),
    defaultJobOptions: { ...defaults, attempts: 8 },
  });
  return webhookQueue;
}
