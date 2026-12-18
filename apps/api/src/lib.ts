import { env, LIVE_CALLS_KEY, type LiveCall, redis, VOICE_NODES_KEY } from "@vaani/core";

export class HttpError extends Error {
  constructor(
    public statusCode: number,
    message: string,
    public code = "error",
  ) {
    super(message);
  }
}

export const notFound = (what = "Resource") => new HttpError(404, `${what} not found`, "not_found");
export const badRequest = (msg: string) => new HttpError(400, msg, "bad_request");

/** Pick the least-loaded healthy voice node for a new browser test call. */
export async function pickVoiceNode(): Promise<string> {
  const all = await redis.hgetall(VOICE_NODES_KEY);
  const now = Date.now();
  const nodes = Object.values(all)
    .map((v) => JSON.parse(v) as { url: string; active: number; capacity: number; draining: boolean; heartbeat: number })
    .filter((n) => !n.draining && now - n.heartbeat < 15_000 && n.active < n.capacity)
    .sort((a, b) => a.active / a.capacity - b.active / b.capacity);
  return nodes[0]?.url ?? env.VOICE_PUBLIC_URL;
}

export const toWs = (url: string) => url.replace(/^http/, "ws");

export async function liveCallsFor(businessId: string): Promise<LiveCall[]> {
  const all = await redis.hgetall(LIVE_CALLS_KEY);
  return Object.values(all)
    .map((v) => JSON.parse(v) as LiveCall)
    .filter((c) => c.businessId === businessId)
    .sort((a, b) => b.startedAt - a.startedAt);
}
