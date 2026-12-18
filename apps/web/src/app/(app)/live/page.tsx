"use client";

import { Hand, Headphones, Radio, Undo2, Volume2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Transcript, type Line } from "@/components/transcript";
import { Button } from "@/components/ui/button";
import { Badge, Card, PageHeader } from "@/components/ui/card";
import { api, type LiveCall, type LiveEvent } from "@/lib/api";
import { PcmPlayer, startMic } from "@/lib/audio";
import { cn, formatDuration } from "@/lib/utils";

export default function LivePage() {
  const [calls, setCalls] = useState<LiveCall[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const load = () => api<{ calls: LiveCall[] }>("/live").then((r) => setCalls(r.calls)).catch(() => undefined);
    void load();
    const poll = setInterval(load, 3000);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
    };
  }, []);

  const current = calls.find((c) => c.callId === selected);

  return (
    <>
      <PageHeader title="Live calls" description="Follow calls as they happen. Listen in, or take over from the AI." />
      <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
        <Card className="h-fit p-2">
          {calls.length === 0 && (
            <div className="flex flex-col items-center px-4 py-10 text-center text-sm text-stone-400">
              <Radio className="mb-2 h-6 w-6" />
              No calls right now.
            </div>
          )}
          {calls.map((c) => (
            <button
              key={c.callId}
              onClick={() => setSelected(c.callId)}
              className={cn("w-full rounded-lg px-3 py-3 text-left transition-colors", selected === c.callId ? "bg-brand-50" : "hover:bg-stone-50")}
            >
              <span className="flex items-center justify-between">
                <span className="font-medium text-stone-800">{c.direction === "browser" ? "Test call" : (c.from ?? "Unknown")}</span>
                <span className="tabular-nums text-xs text-stone-500">{formatDuration(Math.max(0, Math.floor((now - c.startedAt) / 1000)))}</span>
              </span>
              <span className="mt-1 flex items-center gap-2 text-xs text-stone-500">
                {c.agentName}
                {c.takenOver ? <Badge tone="warning">Staff on call</Badge> : <Badge tone="live">AI</Badge>}
              </span>
            </button>
          ))}
        </Card>

        {current ? (
          <Monitor key={current.callId} call={current} onEnded={() => setSelected(null)} />
        ) : (
          <Card className="flex items-center justify-center p-12 text-sm text-stone-400">Pick a call to monitor it.</Card>
        )}
      </div>
    </>
  );
}

/**
 * Monitor socket protocol (served by the voice node hosting the call):
 * JSON events, plus binary frames [1 byte source][PCM16 8 kHz] (0 = caller, 1 = agent/staff).
 * During takeover we stream our own mic up as PCM16 8 kHz.
 */
function Monitor({ call, onEnded }: { call: LiveCall; onEnded: () => void }) {
  const [lines, setLines] = useState<Line[]>([]);
  const [listening, setListening] = useState(false);
  const [takenOver, setTakenOver] = useState(call.takenOver);
  const [tools, setTools] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [ended, setEnded] = useState(false);
  const ws = useRef<WebSocket | null>(null);
  const players = useRef<[PcmPlayer, PcmPlayer] | null>(null);
  const listeningRef = useRef(false);
  const stopMic = useRef<(() => void) | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [lines]);

  useEffect(() => {
    let socket: WebSocket | null = null;
    let cancelled = false;
    api<{ url: string }>(`/live/${call.callId}/monitor`, { method: "POST" })
      .then(({ url }) => {
        if (cancelled) return;
        socket = new WebSocket(url);
        socket.binaryType = "arraybuffer";
        ws.current = socket;
        socket.onmessage = (msg) => {
          if (msg.data instanceof ArrayBuffer) {
            if (!listeningRef.current || !players.current || msg.data.byteLength < 3) return;
            const source = new Uint8Array(msg.data, 0, 1)[0]!;
            const body = msg.data.slice(1, 1 + ((msg.data.byteLength - 1) & ~1));
            players.current[source === 0 ? 0 : 1].play(new Int16Array(body));
            return;
          }
          const e = JSON.parse(msg.data as string) as LiveEvent;
          if (e.type === "transcript") {
            setLines((prev) => {
              const next = prev.filter((l) => !(l.partial && l.role === e.role));
              return [...next, { role: e.role, text: e.text, partial: !e.final }];
            });
          } else if (e.type === "status") {
            if (e.status === "human_takeover") setTakenOver(true);
            if (e.status === "ai_resumed") setTakenOver(false);
            if (e.status === "human_takeover" || e.status === "ai_resumed")
              setLines((prev) => [...prev, { role: "system", text: e.status === "human_takeover" ? "You took over the call" : "Handed back to the AI" }]);
          } else if (e.type === "tool") {
            setTools((t) => [...t.slice(-4), `${e.name} ${e.detail}`]);
          } else if (e.type === "ended") {
            setEnded(true);
          }
        };
        socket.onclose = (e) => {
          if (e.code === 4404) setError("This call has already ended.");
          setEnded(true);
        };
      })
      .catch((e: Error) => setError(e.message));

    return () => {
      cancelled = true;
      socket?.close();
      stopMic.current?.();
      void players.current?.[0].close();
      void players.current?.[1].close();
      players.current = null;
    };
  }, [call.callId]);

  function toggleListen() {
    if (!players.current) players.current = [new PcmPlayer(8000), new PcmPlayer(8000)];
    listeningRef.current = !listening;
    if (listening) players.current.forEach((p) => p.clear());
    setListening(!listening);
  }

  async function takeover() {
    const socket = ws.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    try {
      stopMic.current = await startMic(8000, (pcm) => socket.readyState === WebSocket.OPEN && socket.send(pcm.buffer));
    } catch {
      setError("Microphone permission is needed to take over.");
      return;
    }
    socket.send(JSON.stringify({ type: "takeover" }));
    if (!listening) toggleListen();
  }

  function handback() {
    stopMic.current?.();
    stopMic.current = null;
    ws.current?.send(JSON.stringify({ type: "handback" }));
  }

  return (
    <Card className="flex flex-col p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-semibold text-stone-900">{call.direction === "browser" ? "Test call" : (call.from ?? "Unknown caller")}</h2>
          <p className="text-xs text-stone-500">
            {call.agentName} · {ended ? "ended" : takenOver ? "you are on the call" : "AI is handling the call"}
          </p>
        </div>
        {!ended && (
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={toggleListen}>
              {listening ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              {listening ? "Mute" : "Listen in"}
            </Button>
            {takenOver ? (
              <Button variant="secondary" size="sm" onClick={handback}>
                <Undo2 className="h-4 w-4" /> Hand back to AI
              </Button>
            ) : (
              <Button variant="accent" size="sm" onClick={() => void takeover()}>
                <Hand className="h-4 w-4" /> Take over
              </Button>
            )}
          </div>
        )}
      </div>
      {takenOver && !ended && (
        <p className="mb-3 flex items-center gap-2 rounded-lg bg-marigold-300/40 px-3 py-2 text-xs text-stone-800">
          <Headphones className="h-4 w-4" /> The AI is paused. The caller hears your microphone.
        </p>
      )}
      {error && <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      <div ref={scrollRef} className="h-[440px] overflow-y-auto rounded-lg border border-stone-100 bg-stone-50/50 p-3">
        <Transcript lines={lines} empty="Waiting for speech…" />
      </div>
      {tools.length > 0 && (
        <ul className="mt-3 space-y-1 font-mono text-[11px] text-stone-500">
          {tools.map((t, i) => (
            <li key={i} className="truncate">
              → {t}
            </li>
          ))}
        </ul>
      )}
      {ended && (
        <Button variant="ghost" size="sm" className="mt-3 self-start" onClick={onEnded}>
          Close
        </Button>
      )}
    </Card>
  );
}
