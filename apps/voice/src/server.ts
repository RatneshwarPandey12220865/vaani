import formbody from "@fastify/formbody";
import websocket from "@fastify/websocket";
import { db, env, hasTalkTime, schema, sql, twilio } from "@vaani/core";
import { and, eq } from "drizzle-orm";
import Fastify from "fastify";
import { canAccept, drain, findSpareNode, isDraining, nodeId, reserve, sessions, startHeartbeat } from "./capacity";
import { handleBrowserCall } from "./transports/browser";
import { handleMonitor } from "./transports/monitor";
import { handleTwilioStream } from "./transports/twilio";

const app = Fastify({ logger: { level: env.NODE_ENV === "production" ? "info" : "debug" } });
await app.register(formbody);
await app.register(websocket, { options: { maxPayload: 1 << 20 } });

const wsBase = env.VOICE_PUBLIC_URL.replace(/^http/, "ws");
const twiml = (body: string) => `<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`;
const sayBusy = `<Say language="en-IN">Sorry, all our lines are busy right now. Please call again in a few minutes.</Say><Hangup/>`;

app.get("/health", async () => ({ ok: true, node: nodeId, activeCalls: sessions.size }));
// Readiness fails while draining so the load balancer stops sending new calls here.
app.get("/health/ready", async (_req, reply) =>
  isDraining() ? reply.status(503).send({ ready: false }) : { ready: true, canAccept: canAccept() },
);

/**
 * Twilio voice webhook (inbound calls, and outbound calls once answered).
 * Responds with TwiML that opens a bidirectional media stream to THIS node.
 */
app.post<{ Body: Record<string, string>; Querystring: { callId?: string } }>("/twilio/voice", async (req, reply) => {
  reply.type("text/xml");
  const signature = req.headers["x-twilio-signature"];
  if (!twilio.validateTwilioSignature(`${env.VOICE_PUBLIC_URL}${req.url}`, req.body, Array.isArray(signature) ? signature[0] : signature)) {
    return reply.status(403).send(twiml("<Reject/>"));
  }

  if (!canAccept()) {
    const spare = await findSpareNode();
    const qs = req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "";
    return spare
      ? twiml(`<Redirect method="POST">${twilio.escapeXml(`${spare}/twilio/voice${qs}`)}</Redirect>`)
      : twiml(sayBusy);
  }

  const { CallSid, From, To } = req.body;
  let callId = req.query.callId;

  if (callId) {
    // Outbound call created by the API: attach the provider call id.
    await db.update(schema.calls).set({ providerCallId: CallSid }).where(eq(schema.calls.id, callId));
  } else {
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(and(eq(schema.agents.phoneNumber, To ?? ""), eq(schema.agents.isActive, true)));
    if (!agent) return twiml(`<Say>This number is not in service.</Say><Hangup/>`);
    if (!(await hasTalkTime(agent.businessId))) {
      return agent.transferNumber
        ? twiml(`<Dial>${twilio.escapeXml(agent.transferNumber)}</Dial>`)
        : twiml(`<Say>Sorry, this service is temporarily unavailable.</Say><Hangup/>`);
    }
    const [call] = await db
      .insert(schema.calls)
      .values({
        businessId: agent.businessId,
        agentId: agent.id,
        direction: "inbound",
        providerCallId: CallSid,
        fromNumber: From,
        toNumber: To,
      })
      .onConflictDoNothing()
      .returning();
    if (!call) return twiml(sayBusy); // duplicate webhook delivery
    callId = call.id;
  }

  reserve();
  return twiml(
    `<Connect><Stream url="${wsBase}/twilio/stream"><Parameter name="callId" value="${twilio.escapeXml(callId)}"/></Stream></Connect>`,
  );
});

/** Outbound calls that never connected (busy / no-answer / failed). */
app.post<{ Body: Record<string, string>; Querystring: { callId?: string } }>("/twilio/status", async (req) => {
  const status = req.body.CallStatus;
  if (req.query.callId && ["busy", "no-answer", "failed", "canceled"].includes(status ?? "")) {
    await db.update(schema.calls).set({ status: "failed", endedAt: new Date() }).where(eq(schema.calls.id, req.query.callId));
  }
  return { ok: true };
});

app.register(async (scope) => {
  scope.get("/twilio/stream", { websocket: true }, (socket) => handleTwilioStream(socket));
  scope.get<{ Querystring: { token?: string } }>("/browser", { websocket: true }, (socket, req) => {
    void handleBrowserCall(socket, req.query.token);
  });
  scope.get<{ Params: { callId: string }; Querystring: { token?: string } }>(
    "/monitor/:callId",
    { websocket: true },
    (socket, req) => void handleMonitor(socket, req.params.callId, req.query.token),
  );
});

const heartbeat = startHeartbeat();
await app.listen({ port: env.VOICE_PORT, host: "0.0.0.0" });
app.log.info(`voice node ${nodeId} ready (capacity ${env.MAX_CONCURRENT_CALLS})`);

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info(`${signal}: draining voice node`);
  await drain();
  clearInterval(heartbeat);
  await app.close();
  await sql.end({ timeout: 5 });
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
