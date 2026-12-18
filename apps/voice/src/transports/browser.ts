import { db, env, schema, verifyVoiceToken } from "@vaani/core";
import { eq } from "drizzle-orm";
import type { WebSocket } from "ws";
import { canAccept, sessions } from "../capacity";
import { CallSession } from "../session";

/**
 * Browser test calls: the dashboard streams 16 kHz PCM16 mic audio as binary
 * frames and plays back 16 kHz PCM16. JSON text frames carry live transcripts,
 * latency numbers and `clear` (stop playback) on barge-in.
 */
export async function handleBrowserCall(socket: WebSocket, token: string | undefined) {
  let claims;
  try {
    claims = await verifyVoiceToken(token ?? "");
  } catch {
    socket.close(4401, "invalid token");
    return;
  }
  if (claims.kind !== "test") {
    socket.close(4403, "wrong token kind");
    return;
  }
  if (!canAccept()) {
    socket.close(4503, "node at capacity");
    return;
  }

  const [agent] = await db.select().from(schema.agents).where(eq(schema.agents.id, claims.agentId));
  const [business] = await db.select().from(schema.businesses).where(eq(schema.businesses.id, claims.businessId));
  if (!agent || !business || agent.businessId !== business.id) {
    socket.close(4404, "agent not found");
    return;
  }

  const [call] = await db
    .insert(schema.calls)
    .values({ businessId: business.id, agentId: agent.id, direction: "browser", status: "in_progress", fromNumber: "browser" })
    .returning();

  const send = (data: string | Buffer) => {
    if (socket.readyState === socket.OPEN) socket.send(data);
  };

  const session = new CallSession(call!.id, agent, business, "browser", null, {
    format: "pcm16k",
    sendAudio: (chunk) => send(chunk),
    clear: () => send(JSON.stringify({ type: "clear" })),
    hangup: () => {
      send(JSON.stringify({ type: "hangup" }));
      setTimeout(() => socket.close(1000, "call ended"), 500);
    },
    transfer: async (number) => {
      send(JSON.stringify({ type: "transfer", number }));
      return `This is a browser test call, so the transfer to ${number} was simulated. Tell the caller they are being connected.`;
    },
    sendEvent: (event) => send(JSON.stringify(event)),
  });
  sessions.set(call!.id, session);
  session.once("ended", () => sessions.delete(call!.id));

  send(JSON.stringify({ type: "call", callId: call!.id }));
  socket.on("message", (data, isBinary) => {
    if (isBinary) session.pushAudio(data as Buffer);
  });
  socket.on("close", () => void session.finish("completed"));
  await session.start(env.VOICE_PUBLIC_URL);
}
