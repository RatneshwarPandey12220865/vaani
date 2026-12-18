import { env, twilio } from "@vaani/core";
import type { WebSocket } from "ws";
import { sessions } from "../capacity";
import { CallSession, loadCallContext } from "../session";

interface TwilioMessage {
  event: "connected" | "start" | "media" | "mark" | "stop";
  start?: { streamSid: string; callSid: string; customParameters: Record<string, string> };
  media?: { payload: string; track?: string };
}

/**
 * Twilio Media Streams protocol: base64 µ-law 8 kHz frames in both directions.
 * A `clear` message flushes audio Twilio has buffered — that is what makes
 * barge-in feel instant to the caller.
 */
export function handleTwilioStream(socket: WebSocket) {
  let session: CallSession | null = null;
  let streamSid = "";

  socket.on("message", async (raw) => {
    let msg: TwilioMessage;
    try {
      msg = JSON.parse(raw.toString()) as TwilioMessage;
    } catch {
      return;
    }

    if (msg.event === "start" && msg.start) {
      streamSid = msg.start.streamSid;
      const callSid = msg.start.callSid;
      const callId = msg.start.customParameters.callId;
      const ctx = callId ? await loadCallContext(callId) : null;
      if (!ctx) {
        socket.close();
        return;
      }
      session = new CallSession(
        ctx.call.id,
        ctx.agent,
        ctx.business,
        ctx.call.direction,
        ctx.call.direction === "outbound" ? ctx.call.toNumber : ctx.call.fromNumber,
        {
          format: "mulaw8k",
          sendAudio(chunk) {
            if (socket.readyState === socket.OPEN) {
              socket.send(JSON.stringify({ event: "media", streamSid, media: { payload: chunk.toString("base64") } }));
            }
          },
          clear() {
            if (socket.readyState === socket.OPEN) socket.send(JSON.stringify({ event: "clear", streamSid }));
          },
          hangup() {
            socket.close();
          },
          async transfer(number, reason) {
            const twiml = `<Response><Say language="en-IN">Connecting you to our team now.</Say><Dial>${twilio.escapeXml(number)}</Dial></Response>`;
            await twilio.updateCallTwiml(callSid, twiml);
            return `Transferring to staff (${reason}).`;
          },
        },
      );
      sessions.set(session.callId, session);
      session.once("ended", () => sessions.delete(ctx.call.id));
      await session.start(env.VOICE_PUBLIC_URL);
      return;
    }

    if (msg.event === "media" && msg.media && session) {
      if (msg.media.track && msg.media.track !== "inbound") return;
      session.pushAudio(Buffer.from(msg.media.payload, "base64"));
      return;
    }

    if (msg.event === "stop") void session?.finish("completed");
  });

  socket.on("close", () => void session?.finish("completed"));
  socket.on("error", () => void session?.finish("failed"));
}
