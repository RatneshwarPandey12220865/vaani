import { verifyVoiceToken } from "@vaani/core";
import type { WebSocket } from "ws";
import { bufferToInt16, int16ToBuffer } from "../audio";
import { sessions } from "../capacity";

/**
 * Live monitor for business owners: listen in and take over a call.
 * Server -> client: JSON events + binary frames [1 byte source][PCM16 8 kHz]
 *   (source 0 = caller, 1 = agent/staff).
 * Client -> server: {"type":"takeover"} / {"type":"handback"} and, while taken
 *   over, binary PCM16 8 kHz mic audio that is played to the caller.
 * The API hands out this node's URL, so the socket lands where the call lives.
 */
export async function handleMonitor(socket: WebSocket, callId: string, token: string | undefined) {
  let claims;
  try {
    claims = await verifyVoiceToken(token ?? "");
  } catch {
    socket.close(4401, "invalid token");
    return;
  }
  if (claims.kind !== "monitor" || claims.callId !== callId) {
    socket.close(4403, "forbidden");
    return;
  }
  const session = sessions.get(callId);
  if (!session || session.business.id !== claims.businessId) {
    socket.close(4404, "call not on this node");
    return;
  }

  const onEvent = (e: unknown) => socket.readyState === socket.OPEN && socket.send(JSON.stringify(e));
  const onAudio = (source: "caller" | "agent", pcm: Int16Array) => {
    if (socket.readyState !== socket.OPEN) return;
    socket.send(Buffer.concat([Buffer.from([source === "caller" ? 0 : 1]), int16ToBuffer(pcm)]));
  };
  const onEnded = () => socket.close(1000, "call ended");
  session.on("event", onEvent);
  session.on("audio", onAudio);
  session.once("ended", onEnded);

  socket.send(JSON.stringify({ type: "status", status: session.takenOver ? "human_takeover" : "in_progress", at: Date.now() }));

  socket.on("message", (data, isBinary) => {
    if (isBinary) {
      session.injectHumanAudio(bufferToInt16(data as Buffer));
      return;
    }
    try {
      const msg = JSON.parse(data.toString()) as { type: string };
      if (msg.type === "takeover") void session.setTakeover(true);
      if (msg.type === "handback") void session.setTakeover(false);
    } catch {
      /* ignore malformed control frames */
    }
  });

  socket.on("close", () => {
    session.off("event", onEvent);
    session.off("audio", onAudio);
    session.off("ended", onEnded);
    // Never leave a caller stranded in takeover mode with nobody listening.
    if (session.takenOver) void session.setTakeover(false);
  });
}
