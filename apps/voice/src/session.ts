import Anthropic from "@anthropic-ai/sdk";
import {
  type Agent,
  type Business,
  callEventsChannel,
  chargeCall,
  db,
  env,
  getAnalysisQueue,
  LIVE_CALLS_KEY,
  type LiveCall,
  type LiveCallEvent,
  putRecording,
  redis,
  schema,
} from "@vaani/core";
import { eq } from "drizzle-orm";
import { EventEmitter } from "node:events";
import { buildCallContext, buildSystemPrompt, fillerFor } from "./agent/prompt";
import { SentenceChunker } from "./agent/sentences";
import { executeTool, toolsFor, type ToolContext } from "./agent/tools";
import { type AudioFormat, CallRecorder, chunkDurationMs, fromPcm8k, toPcm8k } from "./audio";
import { DeepgramStt } from "./stt/deepgram";
import { tts, type TtsStream } from "./tts";

type TranscriptTurn = (typeof schema.calls.$inferSelect)["transcript"][number];
type TurnLatency = (typeof schema.calls.$inferSelect)["turnLatencies"][number];

const anthropic = new Anthropic();
const MAX_TOOL_ROUNDS = 4;
/** Words of overlapping caller speech needed before we treat it as a barge-in (ignores "hmm", coughs, line noise). */
const BARGE_IN_MIN_WORDS = 2;

export interface Transport {
  format: AudioFormat;
  sendAudio(chunk: Buffer): void;
  /** Drop audio the transport has queued but not yet played (barge-in). */
  clear(): void;
  hangup(): void;
  /** Hand the call to a human number. Returns a message for the model. */
  transfer(number: string, reason: string): Promise<string>;
  /** Optional side channel (browser test calls show live transcripts). */
  sendEvent?(event: LiveCallEvent): void;
}

interface ActiveTurn {
  abort: AbortController;
  tts: TtsStream;
  spoken: string;
  userEndAt: number;
  firstTokenAt: number;
  firstAudioAt: number;
  fillerSaid: boolean;
}

export interface SessionEvents {
  event: [LiveCallEvent];
  /** 8 kHz PCM16 audio for live monitors. */
  audio: ["caller" | "agent", Int16Array];
  ended: [];
}

function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!;
}

/**
 * One live conversation: streaming STT -> Claude (streaming, tool use) ->
 * streaming TTS, with endpointing, barge-in, filler phrases during tool calls,
 * human takeover, recording and per-turn latency measurement.
 */
export class CallSession extends EventEmitter<SessionEvents> {
  private stt: DeepgramStt;
  private recorder = new CallRecorder();
  private messages: Anthropic.MessageParam[] = [];
  private transcript: TranscriptTurn[] = [];
  private latencies: TurnLatency[] = [];
  private pendingUserText = "";
  private current: ActiveTurn | null = null;
  private agentAudioUntil = 0;
  private interruptedNote: string | null = null;
  private greetingSaid: string | null = null;
  private detectedLanguage?: string;
  private hangupAfterReply = false;
  private ended = false;
  private readonly startedAt = Date.now();
  private readonly systemPrompt: string;
  private readonly tools: Anthropic.Tool[];
  takenOver = false;

  constructor(
    readonly callId: string,
    readonly agent: Agent,
    readonly business: Business,
    readonly direction: "inbound" | "outbound" | "browser",
    readonly callerNumber: string | null,
    private transport: Transport,
  ) {
    super();
    this.setMaxListeners(20);
    this.systemPrompt = buildSystemPrompt(agent, business);
    this.tools = toolsFor(agent);
    this.stt = new DeepgramStt(transport.format, agent.language);
    this.stt.on("transcript", (t) => this.onTranscript(t));
    this.stt.on("utteranceEnd", () => this.endOfUserTurn());
    this.stt.on("error", (err) => console.error(`[call ${callId}] stt error`, err.message));
  }

  // ------------------------------------------------------------------ lifecycle

  async start(nodeUrl: string) {
    await db.update(schema.calls).set({ status: "in_progress" }).where(eq(schema.calls.id, this.callId));
    const live: LiveCall = {
      callId: this.callId,
      businessId: this.business.id,
      agentId: this.agent.id,
      agentName: this.agent.name,
      from: this.callerNumber,
      direction: this.direction,
      startedAt: this.startedAt,
      nodeUrl,
      takenOver: false,
    };
    await redis.hset(LIVE_CALLS_KEY, this.callId, JSON.stringify(live));
    this.publish({ type: "status", status: "in_progress", at: Date.now() });
    await this.say(this.agent.greeting);
    this.greetingSaid = this.agent.greeting;
  }

  /** Raw caller audio in the transport's format. */
  pushAudio(chunk: Buffer) {
    if (this.ended) return;
    this.stt.send(chunk);
    const pcm8k = toPcm8k(chunk, this.transport.format);
    this.recorder.addCaller(pcm8k);
    this.emit("audio", "caller", pcm8k);
  }

  private get agentSpeaking() {
    return this.current !== null || Date.now() < this.agentAudioUntil;
  }

  // ------------------------------------------------------------------ turn taking

  private onTranscript(t: { text: string; isFinal: boolean; speechFinal: boolean; language?: string }) {
    if (t.language) this.detectedLanguage = t.language;
    const words = t.text.split(/\s+/).filter(Boolean).length;

    // Barge-in: the caller talks over the agent.
    if (words >= BARGE_IN_MIN_WORDS && this.agentSpeaking && !this.takenOver) this.interrupt();

    if (t.text) {
      this.publish({ type: "transcript", role: "caller", text: t.text, final: t.isFinal, at: Date.now() });
    }
    if (t.isFinal && t.text) this.pendingUserText += ` ${t.text}`;
    if (t.speechFinal) this.endOfUserTurn();
  }

  private endOfUserTurn() {
    const text = this.pendingUserText.trim();
    if (!text || this.ended) return;
    this.pendingUserText = "";
    const userEndAt = Date.now();
    this.transcript.push({ role: "caller", text, at: userEndAt - this.startedAt });
    if (this.takenOver) return; // a human is handling the call
    if (this.current) this.interrupt();
    void this.respond(text, userEndAt);
  }

  private interrupt() {
    const turn = this.current;
    this.transport.clear();
    this.recorder.truncateAgent();
    this.agentAudioUntil = 0;
    if (!turn) return;
    turn.abort.abort();
    turn.tts.cancel();
    this.current = null;
    this.interruptedNote = turn.spoken.trim();
    const last = this.transcript[this.transcript.length - 1];
    if (last?.role === "agent") last.interrupted = true;
    else if (turn.spoken.trim()) {
      this.transcript.push({ role: "agent", text: turn.spoken.trim(), at: Date.now() - this.startedAt, interrupted: true });
    }
    this.publish({ type: "status", status: "barge_in", at: Date.now() });
  }

  // ------------------------------------------------------------------ speaking

  private newTurn(userEndAt: number): ActiveTurn {
    const turn = {
      abort: new AbortController(),
      spoken: "",
      userEndAt,
      firstTokenAt: 0,
      firstAudioAt: 0,
      fillerSaid: false,
    } as ActiveTurn;
    turn.tts = this.openTts(turn);
    return turn;
  }

  private openTts(turn: ActiveTurn): TtsStream {
    const stream = tts.open({
      voiceId: this.agent.voiceId,
      language: this.agent.language === "en" ? "en" : "hi",
      format: this.transport.format,
    });
    stream.onAudio((chunk) => {
      if (turn.abort.signal.aborted) return;
      const now = Date.now();
      if (!turn.firstAudioAt) {
        turn.firstAudioAt = now;
        if (turn.userEndAt) this.recordLatency(turn);
      }
      this.transport.sendAudio(chunk);
      const pcm8k = toPcm8k(chunk, this.transport.format);
      this.recorder.addAgent(pcm8k);
      this.emit("audio", "agent", pcm8k);
      this.agentAudioUntil = Math.max(now, this.agentAudioUntil) + chunkDurationMs(chunk, this.transport.format);
    });
    return stream;
  }

  /** Speak a fixed line (greeting) without the LLM. */
  private async say(text: string) {
    const turn = this.newTurn(0);
    turn.spoken = text;
    turn.tts.push(text);
    turn.tts.end();
    this.transcript.push({ role: "agent", text, at: Date.now() - this.startedAt });
    this.publish({ type: "transcript", role: "agent", text, final: true, at: Date.now() });
    await turn.tts.done;
  }

  private recordLatency(turn: ActiveTurn) {
    const latency = {
      llmMs: turn.firstTokenAt ? turn.firstTokenAt - turn.userEndAt : turn.firstAudioAt - turn.userEndAt,
      totalMs: turn.firstAudioAt - turn.userEndAt,
    };
    this.latencies.push(latency);
    this.publish({ type: "latency", ...latency, at: Date.now() });
    void redis
      .multi()
      .lpush(`latency:${this.business.id}`, latency.totalMs)
      .ltrim(`latency:${this.business.id}`, 0, 999)
      .exec();
  }

  // ------------------------------------------------------------------ thinking

  private buildUserContent(text: string): string {
    const parts: string[] = [];
    if (this.messages.length === 0) {
      parts.push(buildCallContext(this.business, this.callerNumber));
      if (this.greetingSaid) parts.push(`[You already greeted the caller with: "${this.greetingSaid}"]`);
    }
    if (this.interruptedNote !== null) {
      parts.push(`[The caller interrupted you. They heard only: "${this.interruptedNote || "(nothing)"}"]`);
      this.interruptedNote = null;
    }
    parts.push(text);
    return parts.join("\n");
  }

  private async respond(userText: string, userEndAt: number) {
    const turn = this.newTurn(userEndAt);
    this.current = turn;

    const speak = (sentence: string) => {
      if (turn.abort.signal.aborted || !sentence.trim()) return;
      turn.spoken += `${sentence} `;
      turn.tts.push(sentence);
      this.publish({ type: "transcript", role: "agent", text: sentence, final: true, at: Date.now() });
    };

    this.messages.push({ role: "user", content: this.buildUserContent(userText) });

    const toolCtx: ToolContext = {
      agent: this.agent,
      business: this.business,
      callId: this.callId,
      callerNumber: this.callerNumber,
      transfer: async (reason) => {
        if (!this.agent.transferNumber) return "No staff number is configured. Offer to take a message instead.";
        this.hangupAfterReply = false;
        const result = await this.transport.transfer(this.agent.transferNumber, reason);
        await db.update(schema.calls).set({ status: "transferred" }).where(eq(schema.calls.id, this.callId));
        return result;
      },
      endCall: () => {
        this.hangupAfterReply = true;
      },
    };

    try {
      for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
        const chunker = new SentenceChunker();
        const stream = anthropic.messages.stream(
          {
            model: env.LIVE_MODEL,
            max_tokens: 1024,
            system: [{ type: "text", text: this.systemPrompt, cache_control: { type: "ephemeral" } }],
            tools: this.tools,
            messages: this.messages,
            // Low effort keeps time-to-first-token small for live speech.
            output_config: { effort: "low" },
          },
          { signal: turn.abort.signal },
        );
        stream.on("text", (delta) => {
          if (!turn.firstTokenAt) turn.firstTokenAt = Date.now();
          for (const sentence of chunker.push(delta)) speak(sentence);
        });
        stream.on("streamEvent", (event) => {
          // Cover tool latency: say a filler if the model goes straight to a tool.
          if (
            event.type === "content_block_start" &&
            event.content_block.type === "tool_use" &&
            !turn.spoken.trim() &&
            !turn.fillerSaid
          ) {
            turn.fillerSaid = true;
            speak(fillerFor(this.agent.language, this.detectedLanguage));
          }
        });

        const message = await stream.finalMessage();
        const rest = chunker.flush();
        if (rest) speak(rest);
        this.messages.push({ role: "assistant", content: message.content });

        const toolUses = message.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
        if (message.stop_reason !== "tool_use" || toolUses.length === 0) break;

        for (const t of toolUses) this.publish({ type: "tool", name: t.name, detail: JSON.stringify(t.input), at: Date.now() });
        const results = await Promise.all(toolUses.map((t) => executeTool(t, toolCtx)));
        if (turn.abort.signal.aborted) return;
        this.messages.push({ role: "user", content: results });
      }

      turn.tts.end();
      await turn.tts.done;
      if (turn.spoken.trim()) this.transcript.push({ role: "agent", text: turn.spoken.trim(), at: Date.now() - this.startedAt });
    } catch (err) {
      if (turn.abort.signal.aborted) {
        // Barge-in. Keep the history valid (user/assistant alternation) by
        // appending what was actually said; never edit earlier turns.
        if (this.messages[this.messages.length - 1]?.role === "user") {
          this.messages.push({ role: "assistant", content: turn.spoken.trim() || "(interrupted before speaking)" });
        }
        return;
      }
      console.error(`[call ${this.callId}] llm error`, err);
      if (this.messages[this.messages.length - 1]?.role === "user") {
        this.messages.push({ role: "assistant", content: "(technical problem)" });
      }
      speak(fillerFor(this.agent.language, this.detectedLanguage).startsWith("Ek") ? "Maaf kijiye, ek technical problem hai. Kripya thodi der baad call karein." : "Sorry, I'm having a technical problem. Please call again in a little while.");
      turn.tts.end();
      await turn.tts.done;
      this.hangupAfterReply = true;
    } finally {
      if (this.current === turn) this.current = null;
      if (this.hangupAfterReply && !turn.abort.signal.aborted) {
        const wait = Math.max(0, this.agentAudioUntil - Date.now()) + 400;
        setTimeout(() => this.transport.hangup(), wait);
      }
    }
  }

  // ------------------------------------------------------------------ human takeover

  async setTakeover(on: boolean) {
    this.takenOver = on;
    if (on) this.interrupt();
    this.transcript.push({ role: "system", text: on ? "Staff member took over the call" : "Staff handed the call back to the AI", at: Date.now() - this.startedAt });
    const raw = await redis.hget(LIVE_CALLS_KEY, this.callId);
    if (raw) await redis.hset(LIVE_CALLS_KEY, this.callId, JSON.stringify({ ...(JSON.parse(raw) as LiveCall), takenOver: on }));
    this.publish({ type: "status", status: on ? "human_takeover" : "ai_resumed", at: Date.now() });
  }

  /** Audio from a staff member's microphone (8 kHz PCM16) during takeover. */
  injectHumanAudio(pcm8k: Int16Array) {
    if (!this.takenOver || this.ended) return;
    this.transport.sendAudio(fromPcm8k(pcm8k, this.transport.format));
    this.recorder.addAgent(pcm8k);
    this.emit("audio", "agent", pcm8k);
  }

  // ------------------------------------------------------------------ events & teardown

  private publish(event: LiveCallEvent) {
    this.emit("event", event);
    this.transport.sendEvent?.(event);
    void redis.publish(callEventsChannel(this.callId), JSON.stringify(event));
  }

  async finish(status: "completed" | "failed" = "completed") {
    if (this.ended) return;
    this.ended = true;
    this.current?.abort.abort();
    this.current?.tts.cancel();
    this.stt.close();

    const endedAt = new Date();
    const durationSec = Math.round((endedAt.getTime() - this.startedAt) / 1000);
    const totals = this.latencies.map((l) => l.totalMs);

    let recordingKey: string | null = null;
    try {
      recordingKey = await putRecording(`calls/${this.business.id}/${this.callId}.wav`, this.recorder.toWav());
    } catch (err) {
      console.error(`[call ${this.callId}] recording upload failed`, err);
    }

    const [existing] = await db.select({ status: schema.calls.status }).from(schema.calls).where(eq(schema.calls.id, this.callId));
    await db
      .update(schema.calls)
      .set({
        status: existing?.status === "transferred" ? "transferred" : status,
        endedAt,
        durationSec,
        transcript: this.transcript,
        turnLatencies: this.latencies,
        p50LatencyMs: percentile(totals, 50),
        p95LatencyMs: percentile(totals, 95),
        recordingKey,
        detectedLanguage: this.detectedLanguage ?? null,
      })
      .where(eq(schema.calls.id, this.callId));

    // Browser test calls are free; phone calls are billed per minute.
    if (this.direction !== "browser") await chargeCall(this.business.id, this.callId, durationSec);
    if (this.transcript.some((t) => t.role === "caller")) {
      await getAnalysisQueue().add("analyze", { callId: this.callId }, { jobId: `analyze-${this.callId}` });
    }

    await redis.hdel(LIVE_CALLS_KEY, this.callId);
    this.publish({ type: "ended", at: Date.now() });
    this.emit("ended");
  }
}

/** Load everything a session needs for a call row created by the webhook or API. */
export async function loadCallContext(callId: string) {
  const [row] = await db
    .select({ call: schema.calls, agent: schema.agents, business: schema.businesses })
    .from(schema.calls)
    .innerJoin(schema.agents, eq(schema.calls.agentId, schema.agents.id))
    .innerJoin(schema.businesses, eq(schema.calls.businessId, schema.businesses.id))
    .where(eq(schema.calls.id, callId));
  return row ?? null;
}
