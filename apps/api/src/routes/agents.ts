import { AGENT_ACTIONS, db, env, getKbQueue, hasTalkTime, schema, signVoiceToken, twilio } from "@vaani/core";
import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { badRequest, HttpError, notFound, pickVoiceNode, toWs } from "../lib";

const Hours = z.record(z.string().regex(/^[0-6]$/), z.object({ open: z.string().regex(/^\d{2}:\d{2}$/), close: z.string().regex(/^\d{2}:\d{2}$/) }).nullable());

const AgentBody = z.object({
  name: z.string().min(1).max(60),
  persona: z.string().min(1).max(4000),
  language: z.enum(["auto", "en", "hi", "hinglish"]),
  greeting: z.string().min(1).max(400),
  voiceId: z.string().max(100).nullish(),
  allowedActions: z.array(z.enum(AGENT_ACTIONS)).default([]),
  services: z.array(z.object({ name: z.string().min(1), durationMin: z.number().int().min(5).max(480), priceInr: z.number().nonnegative().optional() })).default([]),
  businessHours: Hours.default({}),
  transferNumber: z.string().regex(/^\+?[0-9]{8,15}$/).nullish(),
  phoneNumber: z.string().regex(/^\+[0-9]{8,15}$/, "Use E.164 format, e.g. +919876543210").nullish(),
  isActive: z.boolean().default(true),
});

async function ownedAgent(businessId: string, agentId: string) {
  const [agent] = await db
    .select()
    .from(schema.agents)
    .where(and(eq(schema.agents.id, agentId), eq(schema.agents.businessId, businessId)));
  if (!agent) throw notFound("Agent");
  return agent;
}

export async function agentRoutes(app: FastifyInstance) {
  app.addHook("preHandler", app.authenticate);

  app.get("/", async (req) => ({
    agents: await db.select().from(schema.agents).where(eq(schema.agents.businessId, req.user.businessId)).orderBy(desc(schema.agents.createdAt)),
  }));

  app.post("/", async (req) => {
    const body = AgentBody.parse(req.body);
    const [agent] = await db
      .insert(schema.agents)
      .values({ ...body, businessId: req.user.businessId, voiceId: body.voiceId ?? null, transferNumber: body.transferNumber ?? null, phoneNumber: body.phoneNumber ?? null })
      .returning();
    return { agent };
  });

  app.get<{ Params: { id: string } }>("/:id", async (req) => ({ agent: await ownedAgent(req.user.businessId, req.params.id) }));

  app.put<{ Params: { id: string } }>("/:id", async (req) => {
    await ownedAgent(req.user.businessId, req.params.id);
    const body = AgentBody.parse(req.body);
    const [agent] = await db
      .update(schema.agents)
      .set({ ...body, voiceId: body.voiceId ?? null, transferNumber: body.transferNumber ?? null, phoneNumber: body.phoneNumber ?? null, updatedAt: new Date() })
      .where(eq(schema.agents.id, req.params.id))
      .returning();
    return { agent };
  });

  app.delete<{ Params: { id: string } }>("/:id", async (req) => {
    await ownedAgent(req.user.businessId, req.params.id);
    await db.delete(schema.agents).where(eq(schema.agents.id, req.params.id));
    return { ok: true };
  });

  // ---------- knowledge base ----------
  app.get<{ Params: { id: string } }>("/:id/documents", async (req) => {
    await ownedAgent(req.user.businessId, req.params.id);
    const docs = await db
      .select({ id: schema.kbDocuments.id, title: schema.kbDocuments.title, kind: schema.kbDocuments.kind, status: schema.kbDocuments.status, error: schema.kbDocuments.error, createdAt: schema.kbDocuments.createdAt })
      .from(schema.kbDocuments)
      .where(eq(schema.kbDocuments.agentId, req.params.id))
      .orderBy(desc(schema.kbDocuments.createdAt));
    return { documents: docs };
  });

  app.post<{ Params: { id: string } }>("/:id/documents", async (req) => {
    await ownedAgent(req.user.businessId, req.params.id);
    const body = z
      .object({ title: z.string().min(1).max(200), kind: z.enum(["faq", "pricelist", "policy", "text"]).default("text"), content: z.string().min(10).max(200_000) })
      .parse(req.body);
    const [doc] = await db.insert(schema.kbDocuments).values({ ...body, agentId: req.params.id }).returning();
    await getKbQueue().add("ingest", { documentId: doc!.id });
    return { document: doc };
  });

  app.delete<{ Params: { id: string; docId: string } }>("/:id/documents/:docId", async (req) => {
    await ownedAgent(req.user.businessId, req.params.id);
    await db.delete(schema.kbDocuments).where(and(eq(schema.kbDocuments.id, req.params.docId), eq(schema.kbDocuments.agentId, req.params.id)));
    return { ok: true };
  });

  // ---------- calls ----------
  /** Token + URL for a browser test call straight to the least-loaded voice node. */
  app.post<{ Params: { id: string } }>("/:id/test-call", async (req) => {
    const agent = await ownedAgent(req.user.businessId, req.params.id);
    const token = await signVoiceToken({ kind: "test", agentId: agent.id, businessId: agent.businessId }, "5m");
    const node = await pickVoiceNode();
    return { url: `${toWs(node)}/browser?token=${encodeURIComponent(token)}` };
  });

  app.post<{ Params: { id: string } }>("/:id/outbound", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    const agent = await ownedAgent(req.user.businessId, req.params.id);
    const { to } = z.object({ to: z.string().regex(/^\+[0-9]{8,15}$/, "Use E.164 format") }).parse(req.body);
    if (!agent.phoneNumber) throw badRequest("Assign a phone number to this agent first");
    if (!(await hasTalkTime(agent.businessId))) throw new HttpError(402, "No talk time left. Top up to place calls.", "no_minutes");
    const [call] = await db
      .insert(schema.calls)
      .values({ businessId: agent.businessId, agentId: agent.id, direction: "outbound", fromNumber: agent.phoneNumber, toNumber: to })
      .returning();
    const node = await pickVoiceNode();
    const sid = await twilio.startOutboundCall({
      to,
      from: agent.phoneNumber,
      voiceUrl: `${node}/twilio/voice?callId=${call!.id}`,
      statusCallback: `${node}/twilio/status?callId=${call!.id}`,
    });
    await db.update(schema.calls).set({ providerCallId: sid }).where(eq(schema.calls.id, call!.id));
    return { call: { ...call, providerCallId: sid } };
  });

  app.get("/meta/options", async () => ({
    actions: AGENT_ACTIONS,
    languages: ["auto", "en", "hi", "hinglish"],
    defaultVoice: env.ELEVENLABS_DEFAULT_VOICE,
  }));
}
