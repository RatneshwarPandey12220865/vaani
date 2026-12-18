"use client";

import { ArrowLeft, CalendarCheck, ListTodo } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { LatencyChart } from "@/components/charts";
import { Transcript } from "@/components/transcript";
import { Badge, Card, PageHeader } from "@/components/ui/card";
import { API_URL, api, getToken, type CallDetail } from "@/lib/api";
import { formatDateTime, formatDuration, INTENT_LABELS } from "@/lib/utils";

interface Appointment {
  id: string;
  customerName: string;
  customerPhone: string;
  service: string;
  startsAt: string;
  status: string;
}

const sentimentTone = { positive: "success", neutral: "neutral", negative: "danger" } as const;

function LeadMeter({ score }: { score: number }) {
  return (
    <div>
      <div className="h-2 overflow-hidden rounded-full bg-stone-100" role="meter" aria-valuenow={score} aria-valuemin={0} aria-valuemax={100} aria-label="Lead score">
        <div className="h-full rounded-full bg-brand-600" style={{ width: `${score}%` }} />
      </div>
      <p className="mt-1 text-xs text-stone-500">{score >= 70 ? "Hot lead" : score >= 40 ? "Warm" : "Cold"}</p>
    </div>
  );
}

export default function CallDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<{ call: CallDetail; appointments: Appointment[]; recordingUrl: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const load = () =>
      api<{ call: CallDetail; appointments: Appointment[]; recordingUrl: string | null }>(`/calls/${id}`)
        .then((r) => {
          setData(r);
          // The analysis runs in a worker after the call ends; poll until it lands.
          if (r.call.analysisStatus === "pending" && r.call.status !== "in_progress") timer = setTimeout(load, 4000);
          if (r.call.status === "in_progress") timer = setTimeout(load, 5000);
        })
        .catch((e: Error) => setError(e.message));
    void load();
    return () => clearTimeout(timer);
  }, [id]);

  if (error) return <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>;
  if (!data) return <p className="text-sm text-stone-400">Loading…</p>;
  const { call, appointments } = data;
  const recording = data.recordingUrl?.startsWith("/") ? `${API_URL}${data.recordingUrl}?token=${encodeURIComponent(getToken() ?? "")}` : data.recordingUrl;
  const who = call.direction === "outbound" ? call.toNumber : call.direction === "browser" ? "Browser test call" : (call.fromNumber ?? "Unknown caller");

  return (
    <>
      <Link href="/calls" className="mb-3 inline-flex items-center gap-1 text-sm text-stone-500 hover:text-stone-800">
        <ArrowLeft className="h-4 w-4" /> Calls
      </Link>
      <PageHeader
        title={who ?? "Call"}
        description={`${formatDateTime(call.startedAt)} · ${formatDuration(call.durationSec)} · ${call.direction}`}
        action={<Badge tone={call.status === "failed" ? "danger" : call.status === "in_progress" ? "live" : "success"}>{call.status.replace("_", " ")}</Badge>}
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          {recording && (
            <Card className="p-4">
              <audio controls src={recording} className="w-full" preload="none">
                Your browser cannot play this recording.
              </audio>
              <p className="mt-2 text-xs text-stone-500">Stereo: caller on the left channel, agent on the right.</p>
            </Card>
          )}
          <Card className="p-5">
            <h2 className="mb-4 text-sm font-semibold text-stone-900">Transcript</h2>
            <Transcript lines={call.transcript} empty="No speech was captured on this call." />
          </Card>
          {call.turnLatencies.length > 0 && (
            <Card className="p-5">
              <div className="mb-3 flex items-baseline justify-between">
                <h2 className="text-sm font-semibold text-stone-900">Reply latency per turn</h2>
                <span className="text-xs text-stone-500">
                  p50 {call.p50LatencyMs ?? "–"} ms · p95 {call.p95LatencyMs ?? "–"} ms
                </span>
              </div>
              <LatencyChart data={call.turnLatencies.map((t, i) => ({ turn: i + 1, totalMs: t.totalMs }))} />
              <p className="mt-2 text-xs text-stone-500">Time from the caller finishing a sentence to the first audio of the reply.</p>
            </Card>
          )}
        </div>

        <div className="space-y-6">
          <Card className="space-y-4 p-5">
            <h2 className="text-sm font-semibold text-stone-900">Analysis</h2>
            {call.analysisStatus === "pending" ? (
              <p className="text-sm text-stone-500">{call.status === "in_progress" ? "Available when the call ends." : "Analysing the call…"}</p>
            ) : call.analysisStatus === "failed" ? (
              <p className="text-sm text-red-600">Analysis failed for this call.</p>
            ) : (
              <>
                <p className="text-sm leading-relaxed text-stone-700">{call.summary}</p>
                <dl className="grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <dt className="text-xs text-stone-500">Intent</dt>
                    <dd className="font-medium text-stone-800">{call.intent ? (INTENT_LABELS[call.intent] ?? call.intent) : "–"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-stone-500">Sentiment</dt>
                    <dd>{call.sentiment ? <Badge tone={sentimentTone[call.sentiment as keyof typeof sentimentTone] ?? "neutral"}>{call.sentiment}</Badge> : "–"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-stone-500">Language</dt>
                    <dd className="font-medium text-stone-800">{call.detectedLanguage ?? "–"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-stone-500">Lead score</dt>
                    <dd className="font-medium text-stone-800">{call.leadScore ?? "–"}</dd>
                  </div>
                </dl>
                {call.leadScore != null && <LeadMeter score={call.leadScore} />}
              </>
            )}
          </Card>

          {call.followUps.length > 0 && (
            <Card className="p-5">
              <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-stone-900">
                <ListTodo className="h-4 w-4 text-brand-600" /> Follow-ups
              </h2>
              <ul className="space-y-2 text-sm">
                {call.followUps.map((f, i) => (
                  <li key={i} className="flex justify-between gap-3">
                    <span className="text-stone-700">{f.task}</span>
                    <span className="shrink-0 text-xs text-stone-500">{f.dueInDays === 0 ? "today" : `in ${f.dueInDays}d`}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {appointments.length > 0 && (
            <Card className="p-5">
              <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-stone-900">
                <CalendarCheck className="h-4 w-4 text-brand-600" /> Booked on this call
              </h2>
              <ul className="space-y-2 text-sm">
                {appointments.map((a) => (
                  <li key={a.id}>
                    <p className="font-medium text-stone-800">
                      {a.service} · {formatDateTime(a.startsAt)}
                    </p>
                    <p className="text-xs text-stone-500">
                      {a.customerName}, {a.customerPhone} · {a.status}
                    </p>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
