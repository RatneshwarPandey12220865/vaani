import { Redis } from "ioredis";
import { env } from "./config";

export const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });

export function createRedisConnection(): Redis {
  return new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
}

/**
 * Live-call state shared between voice nodes and the dashboard API.
 *   calls:live              HASH  callId -> LiveCall JSON
 *   voice:nodes             HASH  nodeId -> { url, active, capacity, draining, heartbeat }
 *   call:<id>:events        PUBSUB transcript / status events for monitors
 *   latency:<businessId>    LIST  recent per-turn total latency (ms) for dashboards
 */
export interface LiveCall {
  callId: string;
  businessId: string;
  agentId: string;
  agentName: string;
  from: string | null;
  direction: "inbound" | "outbound" | "browser";
  startedAt: number;
  nodeUrl: string;
  takenOver: boolean;
}

export const LIVE_CALLS_KEY = "calls:live";
export const VOICE_NODES_KEY = "voice:nodes";
export const callEventsChannel = (callId: string) => `call:${callId}:events`;

export type LiveCallEvent =
  | { type: "transcript"; role: "caller" | "agent" | "human"; text: string; final: boolean; at: number }
  | { type: "status"; status: string; at: number }
  | { type: "tool"; name: string; detail: string; at: number }
  | { type: "latency"; llmMs: number; totalMs: number; at: number }
  | { type: "ended"; at: number };
