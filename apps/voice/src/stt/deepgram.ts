import { EventEmitter } from "node:events";
import { env } from "@vaani/core";
import WebSocket from "ws";
import type { AudioFormat } from "../audio";

export interface SttEvents {
  /** Interim and final transcript segments. */
  transcript: [{ text: string; isFinal: boolean; speechFinal: boolean; language?: string }];
  /** Deepgram's VAD detected the start of speech. */
  speechStarted: [];
  /** No more words for utterance_end_ms: the caller finished a turn. */
  utteranceEnd: [];
  error: [Error];
  close: [];
}

/**
 * Streaming speech-to-text over Deepgram's live WebSocket API.
 * `language=multi` lets nova-3 follow Hindi-English code switching (Hinglish).
 * Endpointing (300 ms of silence) marks `speech_final`; utterance_end_ms is a
 * backstop for noisy lines where endpointing never fires.
 */
export class DeepgramStt extends EventEmitter<SttEvents> {
  private ws: WebSocket;
  private queue: Buffer[] = [];
  private keepAlive: NodeJS.Timeout;
  private closed = false;

  constructor(format: AudioFormat, language: "auto" | "en" | "hi" | "hinglish") {
    super();
    const params = new URLSearchParams({
      model: "nova-3",
      language: language === "en" ? "en-IN" : language === "hi" ? "hi" : "multi",
      encoding: format === "mulaw8k" ? "mulaw" : "linear16",
      sample_rate: format === "mulaw8k" ? "8000" : "16000",
      channels: "1",
      interim_results: "true",
      smart_format: "true",
      punctuate: "true",
      endpointing: "300",
      utterance_end_ms: "1000",
      vad_events: "true",
    });
    this.ws = new WebSocket(`wss://api.deepgram.com/v1/listen?${params}`, {
      headers: { Authorization: `Token ${env.DEEPGRAM_API_KEY ?? ""}` },
    });
    this.ws.on("open", () => {
      for (const chunk of this.queue) this.ws.send(chunk);
      this.queue = [];
    });
    this.ws.on("message", (raw) => this.onMessage(raw.toString()));
    this.ws.on("error", (err) => this.emit("error", err));
    this.ws.on("close", () => {
      this.closed = true;
      this.emit("close");
    });
    this.keepAlive = setInterval(() => {
      if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ type: "KeepAlive" }));
    }, 8_000);
  }

  private onMessage(raw: string) {
    const msg = JSON.parse(raw) as {
      type: string;
      is_final?: boolean;
      speech_final?: boolean;
      channel?: { alternatives: { transcript: string; languages?: string[] }[] };
    };
    if (msg.type === "Results") {
      const alt = msg.channel?.alternatives[0];
      const text = alt?.transcript?.trim() ?? "";
      if (!text && !msg.speech_final) return;
      this.emit("transcript", {
        text,
        isFinal: Boolean(msg.is_final),
        speechFinal: Boolean(msg.speech_final),
        language: alt?.languages?.[0],
      });
    } else if (msg.type === "SpeechStarted") {
      this.emit("speechStarted");
    } else if (msg.type === "UtteranceEnd") {
      this.emit("utteranceEnd");
    }
  }

  send(audio: Buffer) {
    if (this.closed) return;
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(audio);
    else if (this.ws.readyState === WebSocket.CONNECTING) this.queue.push(audio);
  }

  close() {
    clearInterval(this.keepAlive);
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ type: "CloseStream" }));
    setTimeout(() => this.ws.terminate(), 500);
  }
}
