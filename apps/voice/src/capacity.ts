import { env, redis, VOICE_NODES_KEY } from "@vaani/core";
import { randomUUID } from "node:crypto";
import type { CallSession } from "./session";

/**
 * Voice nodes are stateful: every call is a long-lived WebSocket pinned to
 * the node that accepted it. Each node advertises capacity in Redis, refuses
 * (or redirects) calls when full, and drains gracefully on deploys.
 */
interface NodeInfo {
  id: string;
  url: string;
  active: number;
  capacity: number;
  draining: boolean;
  heartbeat: number;
}

export const nodeId = process.env.VOICE_NODE_ID ?? randomUUID().slice(0, 8);
export const sessions = new Map<string, CallSession>();
let reserved = 0;
let draining = false;

export function activeCount() {
  return sessions.size + reserved;
}

export function canAccept() {
  return !draining && activeCount() < env.MAX_CONCURRENT_CALLS;
}

/** Hold a slot between the TwiML webhook and the media stream connecting. */
export function reserve(): () => void {
  reserved++;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    reserved--;
  };
  setTimeout(release, 30_000);
  return release;
}

export function isDraining() {
  return draining;
}

async function heartbeat() {
  const info: NodeInfo = {
    id: nodeId,
    url: env.VOICE_PUBLIC_URL,
    active: activeCount(),
    capacity: env.MAX_CONCURRENT_CALLS,
    draining,
    heartbeat: Date.now(),
  };
  await redis.hset(VOICE_NODES_KEY, nodeId, JSON.stringify(info));
}

/** Another healthy node with free capacity, for redirecting overflow calls. */
export async function findSpareNode(): Promise<string | null> {
  const all = await redis.hgetall(VOICE_NODES_KEY);
  const now = Date.now();
  const candidates = Object.values(all)
    .map((v) => JSON.parse(v) as NodeInfo)
    .filter((n) => n.id !== nodeId && !n.draining && now - n.heartbeat < 15_000 && n.active < n.capacity)
    .sort((a, b) => a.active / a.capacity - b.active / b.capacity);
  return candidates[0]?.url ?? null;
}

export function startHeartbeat() {
  void heartbeat();
  return setInterval(() => void heartbeat().catch(() => undefined), 5_000);
}

/**
 * Graceful drain: stop accepting new calls (readiness probe fails, webhooks
 * redirect elsewhere), wait for in-flight calls to finish, then exit.
 */
export async function drain(): Promise<void> {
  draining = true;
  await heartbeat().catch(() => undefined);
  const deadline = Date.now() + env.DRAIN_TIMEOUT_SECONDS * 1000;
  while (sessions.size > 0 && Date.now() < deadline) {
    console.log(`[voice] draining: ${sessions.size} call(s) still active`);
    await new Promise((r) => setTimeout(r, 5_000));
  }
  for (const s of sessions.values()) await s.finish("completed");
  await redis.hdel(VOICE_NODES_KEY, nodeId);
}
