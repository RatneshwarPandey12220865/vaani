import { env } from "@vaani/core";
import WebSocket from "ws";
import type { AudioFormat } from "../audio";
import type { TtsProvider, TtsStream } from "./types";

/**
 * ElevenLabs input-streaming WebSocket. Requests µ-law 8 kHz directly for
 * phone calls (no transcoding on our side) and 16 kHz PCM for browsers.
 * The flash model plus a short chunk schedule keeps time-to-first-audio low.
 */
export class ElevenLabsTts implements TtsProvider {
  open(opts: { voiceId?: string | null; language: string; format: AudioFormat }): TtsStream {
    const voice = opts.voiceId || env.ELEVENLABS_DEFAULT_VOICE;
    const outputFormat = opts.format === "mulaw8k" ? "ulaw_8000" : "pcm_16000";
    const params = new URLSearchParams({
      model_id: env.ELEVENLABS_MODEL,
      output_format: outputFormat,
      ...(opts.language === "hi" ? { language_code: "hi" } : {}),
    });
    const ws = new WebSocket(`wss://api.elevenlabs.io/v1/text-to-speech/${voice}/stream-input?${params}`);

    let listener: (chunk: Buffer) => void = () => undefined;
    const pending: string[] = [];
    let ended = false;
    let cancelled = false;
    let resolveDone!: () => void;
    const done = new Promise<void>((r) => (resolveDone = r));

    const sendJson = (obj: unknown) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
    };

    ws.on("open", () => {
      sendJson({
        text: " ",
        xi_api_key: env.ELEVENLABS_API_KEY,
        voice_settings: { stability: 0.5, similarity_boost: 0.8, speed: 1.0 },
        generation_config: { chunk_length_schedule: [50, 90, 120, 160] },
      });
      for (const t of pending) sendJson({ text: t, try_trigger_generation: true });
      pending.length = 0;
      if (ended) sendJson({ text: "" });
    });
    ws.on("message", (raw) => {
      if (cancelled) return;
      const msg = JSON.parse(raw.toString()) as { audio?: string | null; isFinal?: boolean };
      if (msg.audio) listener(Buffer.from(msg.audio, "base64"));
      if (msg.isFinal) resolveDone();
    });
    ws.on("close", () => resolveDone());
    ws.on("error", () => resolveDone());

    return {
      push(text) {
        const t = text.endsWith(" ") ? text : `${text} `;
        if (ws.readyState === WebSocket.OPEN) sendJson({ text: t, try_trigger_generation: true });
        else pending.push(t);
      },
      end() {
        ended = true;
        sendJson({ text: "" });
      },
      cancel() {
        cancelled = true;
        ws.terminate();
        resolveDone();
      },
      onAudio(cb) {
        listener = cb;
      },
      done,
    };
  }
}
