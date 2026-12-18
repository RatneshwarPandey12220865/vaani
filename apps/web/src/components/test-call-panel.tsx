"use client";

import { Mic, PhoneOff } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Transcript, type Line } from "@/components/transcript";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { api, type LiveEvent } from "@/lib/api";
import { PcmPlayer, startMic } from "@/lib/audio";

type State = "idle" | "connecting" | "live" | "ended";

/**
 * Talk to the agent from the browser. Mic audio goes up as 16 kHz PCM16 frames,
 * agent audio comes back the same way, and JSON frames carry transcripts,
 * per-turn latency and `clear` (stop playback when the caller barges in).
 */
export function TestCallPanel({ agentId }: { agentId: string }) {
  const [state, setState] = useState<State>("idle");
  const [lines, setLines] = useState<Line[]>([]);
  const [latencies, setLatencies] = useState<number[]>([]);
  const [notes, setNotes] = useState<string[]>([]);
  const [callId, setCallId] = useState<string | null>(null);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const cleanup = useRef<() => void>(() => undefined);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => () => cleanup.current(), []);
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [lines]);

  function onEvent(e: LiveEvent, player: PcmPlayer) {
    switch (e.type) {
      case "call":
        setCallId(e.callId);
        break;
      case "clear":
        player.clear();
        break;
      case "transcript":
        setLines((prev) => {
          const next = prev.filter((l) => !(l.partial && l.role === e.role));
          // Agent text streams sentence by sentence: append to its open bubble.
          const last = next[next.length - 1];
          if (e.role === "agent" && last?.role === "agent" && !last.interrupted && e.final) {
            return [...next.slice(0, -1), { ...last, text: `${last.text} ${e.text}` }];
          }
          return [...next, { role: e.role, text: e.text, partial: !e.final }];
        });
        break;
      case "latency":
        setLatencies((l) => [...l, e.totalMs]);
        break;
      case "tool":
        setNotes((n) => [...n, `${e.name}: ${e.detail}`]);
        break;
      case "status":
        if (e.status === "barge_in") setLines((prev) => prev.map((l, i) => (i === prev.length - 1 && l.role === "agent" ? { ...l, interrupted: true } : l)));
        break;
      case "transfer":
        setNotes((n) => [...n, `Transfer to ${e.number} (simulated in test calls)`]);
        break;
      case "hangup":
        setNotes((n) => [...n, "Agent ended the call"]);
        break;
    }
  }

  async function start() {
    setError(null);
    setLines([]);
    setLatencies([]);
    setNotes([]);
    setCallId(null);
    setState("connecting");
    try {
      const { url } = await api<{ url: string }>(`/agents/${agentId}/test-call`, { method: "POST" });
      const player = new PcmPlayer(16000);
      player.onLevel = (p) => setLevel(p);
      const ws = new WebSocket(url);
      ws.binaryType = "arraybuffer";
      let stopMic: (() => void) | null = null;

      const stop = () => {
        stopMic?.();
        stopMic = null;
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close();
        void player.close();
        setLevel(0);
      };
      cleanup.current = stop;

      ws.onopen = async () => {
        try {
          stopMic = await startMic(16000, (pcm) => ws.readyState === WebSocket.OPEN && ws.send(pcm.buffer));
          setState("live");
        } catch {
          setError("Microphone permission is needed for a test call.");
          stop();
          setState("idle");
        }
      };
      ws.onmessage = (msg) => {
        if (msg.data instanceof ArrayBuffer) {
          const bytes = msg.data.byteLength - (msg.data.byteLength % 2);
          if (bytes) player.play(new Int16Array(msg.data, 0, bytes / 2));
          return;
        }
        try {
          onEvent(JSON.parse(msg.data as string) as LiveEvent, player);
        } catch {
          /* ignore malformed frames */
        }
      };
      ws.onclose = (e) => {
        if (e.code === 4503) setError("All voice servers are busy. Try again in a moment.");
        else if (e.code >= 4000) setError(`Call rejected: ${e.reason || e.code}`);
        stopMic?.();
        void player.close();
        setLevel(0);
        setState("ended");
      };
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the call");
      setState("idle");
    }
  }

  const avg = latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null;

  return (
    <Card className="flex h-full flex-col p-5">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold text-stone-900">Test call</h2>
          <p className="text-xs text-stone-500">Talk to this agent from your browser. Uses your talk time only for phone calls.</p>
        </div>
        {state === "live" ? (
          <Button variant="destructive" size="sm" onClick={() => cleanup.current()}>
            <PhoneOff className="h-4 w-4" /> End
          </Button>
        ) : (
          <Button size="sm" onClick={start} disabled={state === "connecting"}>
            <Mic className="h-4 w-4" /> {state === "connecting" ? "Connecting…" : state === "ended" ? "Call again" : "Start call"}
          </Button>
        )}
      </div>

      {state === "live" && (
        <div className="mb-3 flex items-center gap-3 rounded-lg bg-brand-50 px-3 py-2 text-xs text-brand-800">
          <span className="flex h-4 items-center gap-0.5" aria-hidden>
            {[0, 1, 2, 3, 4].map((i) => (
              <span
                key={i}
                className="voice-bar w-1 rounded-full bg-brand-600"
                style={{ height: `${Math.max(20, Math.min(100, level * 160))}%`, animationDelay: `${i * 0.12}s`, animationPlayState: level > 0.02 ? "running" : "paused" }}
              />
            ))}
          </span>
          Live. Speak naturally; you can interrupt the agent.
        </div>
      )}
      {error && <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      <div ref={scrollRef} className="min-h-[260px] flex-1 overflow-y-auto rounded-lg border border-stone-100 bg-stone-50/50 p-3" style={{ maxHeight: 420 }}>
        <Transcript lines={lines} empty="Start a call and say hello." />
      </div>

      {notes.length > 0 && (
        <ul className="mt-3 space-y-1 text-xs text-stone-500">
          {notes.map((n, i) => (
            <li key={i}>• {n}</li>
          ))}
        </ul>
      )}
      <div className="mt-3 flex items-center justify-between text-xs text-stone-500">
        <span>
          {latencies.length ? (
            <>
              Avg reply <span className="font-medium text-stone-800">{avg} ms</span> over {latencies.length} turns
            </>
          ) : (
            "Reply latency appears after the first turn."
          )}
        </span>
        {state === "ended" && callId && (
          <Link href={`/calls/${callId}`} className="font-medium text-brand-700 hover:underline">
            View call report
          </Link>
        )}
      </div>
    </Card>
  );
}
