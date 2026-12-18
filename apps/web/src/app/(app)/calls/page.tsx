"use client";

import { PhoneIncoming, PhoneOutgoing, Laptop } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge, Card, PageHeader } from "@/components/ui/card";
import { Select } from "@/components/ui/input";
import { api, type CallSummary } from "@/lib/api";
import { formatDateTime, formatDuration, INTENT_LABELS } from "@/lib/utils";

const statusTone = { ringing: "neutral", in_progress: "live", completed: "success", transferred: "brand", failed: "danger" } as const;
const sentimentTone = { positive: "success", neutral: "neutral", negative: "danger" } as const;
const DirectionIcon = { inbound: PhoneIncoming, outbound: PhoneOutgoing, browser: Laptop };

export default function CallsPage() {
  const router = useRouter();
  const [calls, setCalls] = useState<CallSummary[] | null>(null);
  const [status, setStatus] = useState("");
  const [intent, setIntent] = useState("");
  const [page, setPage] = useState(1);

  useEffect(() => {
    const q = new URLSearchParams({ page: String(page) });
    if (status) q.set("status", status);
    if (intent) q.set("intent", intent);
    setCalls(null);
    api<{ calls: CallSummary[] }>(`/calls?${q}`).then((r) => setCalls(r.calls));
  }, [status, intent, page]);

  return (
    <>
      <PageHeader title="Calls" description="Every call with its transcript, recording and analysis." />
      <div className="mb-4 flex flex-wrap gap-3">
        <Select aria-label="Status" className="w-44" value={status} onChange={(e) => (setPage(1), setStatus(e.target.value))}>
          <option value="">All statuses</option>
          <option value="completed">Completed</option>
          <option value="transferred">Transferred</option>
          <option value="in_progress">In progress</option>
          <option value="failed">Failed</option>
        </Select>
        <Select aria-label="Intent" className="w-44" value={intent} onChange={(e) => (setPage(1), setIntent(e.target.value))}>
          <option value="">All intents</option>
          {Object.entries(INTENT_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
      </div>

      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-stone-200 text-left text-xs uppercase tracking-wide text-stone-500">
            <tr>
              <th className="px-4 py-3 font-medium">Caller</th>
              <th className="px-4 py-3 font-medium">Agent</th>
              <th className="px-4 py-3 font-medium">When</th>
              <th className="px-4 py-3 font-medium">Length</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium">Intent</th>
              <th className="px-4 py-3 font-medium">Sentiment</th>
              <th className="px-4 py-3 text-right font-medium">Lead</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {calls?.map((c) => {
              const Icon = DirectionIcon[c.direction];
              return (
                <tr key={c.id} onClick={() => router.push(`/calls/${c.id}`)} className="cursor-pointer hover:bg-stone-50">
                  <td className="px-4 py-3">
                    <span className="flex items-center gap-2 font-medium text-stone-800">
                      <Icon className="h-4 w-4 text-stone-400" aria-label={c.direction} />
                      {c.direction === "outbound" ? c.toNumber : c.direction === "browser" ? "Test call" : (c.fromNumber ?? "Unknown")}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-stone-600">{c.agentName ?? "–"}</td>
                  <td className="px-4 py-3 text-stone-600">{formatDateTime(c.startedAt)}</td>
                  <td className="px-4 py-3 tabular-nums text-stone-600">{formatDuration(c.durationSec)}</td>
                  <td className="px-4 py-3">
                    <Badge tone={statusTone[c.status as keyof typeof statusTone] ?? "neutral"}>{c.status.replace("_", " ")}</Badge>
                  </td>
                  <td className="px-4 py-3 text-stone-600">{c.intent ? (INTENT_LABELS[c.intent] ?? c.intent) : "–"}</td>
                  <td className="px-4 py-3">
                    {c.sentiment ? <Badge tone={sentimentTone[c.sentiment as keyof typeof sentimentTone] ?? "neutral"}>{c.sentiment}</Badge> : "–"}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums font-medium text-stone-800">{c.leadScore ?? "–"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {calls === null && <p className="p-6 text-center text-sm text-stone-400">Loading…</p>}
        {calls?.length === 0 && <p className="p-6 text-center text-sm text-stone-400">No calls match these filters.</p>}
      </Card>
      <div className="mt-4 flex items-center justify-end gap-2">
        <Button variant="outline" size="sm" disabled={page === 1} onClick={() => setPage((p) => p - 1)}>
          Previous
        </Button>
        <span className="text-sm text-stone-500">Page {page}</span>
        <Button variant="outline" size="sm" disabled={(calls?.length ?? 0) < 50} onClick={() => setPage((p) => p + 1)}>
          Next
        </Button>
      </div>
    </>
  );
}
