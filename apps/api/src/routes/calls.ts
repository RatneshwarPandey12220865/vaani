import { db, readLocalRecording, recordingUrl, schema, signVoiceToken } from "@vaani/core";
import { and, desc, eq, gte, type SQL } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { HttpError, liveCallsFor, notFound, toWs } from "../lib";

export async function callRoutes(app: FastifyInstance) {
  app.get("/calls", { preHandler: app.authenticate }, async (req) => {
    const q = z
      .object({
        agentId: z.string().uuid().optional(),
        status: z.enum(["ringing", "in_progress", "completed", "transferred", "failed"]).optional(),
        intent: z.string().optional(),
        page: z.coerce.number().int().min(1).default(1),
      })
      .parse(req.query);
    const where: SQL[] = [eq(schema.calls.businessId, req.user.businessId)];
    if (q.agentId) where.push(eq(schema.calls.agentId, q.agentId));
    if (q.status) where.push(eq(schema.calls.status, q.status));
    if (q.intent) where.push(eq(schema.calls.intent, q.intent));
    const rows = await db
      .select({
        id: schema.calls.id,
        agentId: schema.calls.agentId,
        agentName: schema.agents.name,
        direction: schema.calls.direction,
        status: schema.calls.status,
        fromNumber: schema.calls.fromNumber,
        toNumber: schema.calls.toNumber,
        startedAt: schema.calls.startedAt,
        durationSec: schema.calls.durationSec,
        intent: schema.calls.intent,
        sentiment: schema.calls.sentiment,
        leadScore: schema.calls.leadScore,
        summary: schema.calls.summary,
        p50LatencyMs: schema.calls.p50LatencyMs,
      })
      .from(schema.calls)
      .leftJoin(schema.agents, eq(schema.calls.agentId, schema.agents.id))
      .where(and(...where))
      .orderBy(desc(schema.calls.startedAt))
      .limit(50)
      .offset((q.page - 1) * 50);
    return { calls: rows };
  });

  app.get<{ Params: { id: string } }>("/calls/:id", { preHandler: app.authenticate }, async (req) => {
    const [call] = await db
      .select()
      .from(schema.calls)
      .where(and(eq(schema.calls.id, req.params.id), eq(schema.calls.businessId, req.user.businessId)));
    if (!call) throw notFound("Call");
    const appointments = await db.select().from(schema.appointments).where(eq(schema.appointments.callId, call.id));
    const url = call.recordingKey ? await recordingUrl(call.recordingKey) : null;
    return { call, appointments, recordingUrl: url ?? (call.recordingKey ? `/calls/${call.id}/recording` : null) };
  });

  /** Local-disk fallback for recordings (S3 deployments use presigned URLs). Token via query for <audio>. */
  app.get<{ Params: { id: string }; Querystring: { token?: string } }>("/calls/:id/recording", async (req, reply) => {
    let businessId: string;
    try {
      const claims = app.jwt.verify<{ sub?: string; businessId: string; purpose?: string }>(req.query.token ?? "");
      if (!claims.sub || claims.purpose) throw new Error("not a session token");
      businessId = claims.businessId;
    } catch {
      throw new HttpError(401, "Invalid token");
    }
    const [call] = await db
      .select({ key: schema.calls.recordingKey })
      .from(schema.calls)
      .where(and(eq(schema.calls.id, req.params.id), eq(schema.calls.businessId, businessId)));
    if (!call?.key) throw notFound("Recording");
    const audio = await readLocalRecording(call.key);
    if (!audio) throw notFound("Recording");
    return reply.type("audio/wav").send(audio);
  });

  app.get("/appointments", { preHandler: app.authenticate }, async (req) => {
    const rows = await db
      .select()
      .from(schema.appointments)
      .where(and(eq(schema.appointments.businessId, req.user.businessId), gte(schema.appointments.startsAt, new Date(Date.now() - 86_400_000))))
      .orderBy(schema.appointments.startsAt)
      .limit(100);
    return { appointments: rows };
  });

  // ---------- live calls ----------
  app.get("/live", { preHandler: app.authenticate }, async (req) => ({ calls: await liveCallsFor(req.user.businessId) }));

  /** Monitor URL on the node that hosts the call (calls are pinned to one node). */
  app.post<{ Params: { callId: string } }>("/live/:callId/monitor", { preHandler: app.authenticate }, async (req) => {
    const live = (await liveCallsFor(req.user.businessId)).find((c) => c.callId === req.params.callId);
    if (!live) throw notFound("Live call");
    const token = await signVoiceToken({ kind: "monitor", callId: live.callId, businessId: req.user.businessId }, "30m");
    return { url: `${toWs(live.nodeUrl)}/monitor/${live.callId}?token=${encodeURIComponent(token)}` };
  });
}
