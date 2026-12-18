"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { CallsPerDayChart, IntentChart, SentimentBar } from "@/components/charts";
import { Card, PageHeader, Stat } from "@/components/ui/card";
import { api } from "@/lib/api";
import { cn, formatDateTime, formatDuration, INTENT_LABELS } from "@/lib/utils";

interface Analytics {
  days: number;
  totals: { calls: number; avgDurationSec: number; transferred: number; hotLeads: number; bookings: number };
  perDay: { day: string; calls: number; minutes: number }[];
  byIntent: { intent: string | null; calls: number }[];
  bySentiment: { sentiment: string | null; calls: number }[];
  latency: { p50: number | null; p95: number | null; samples: number };
}

interface Appointment {
  id: string;
  customerName: string;
  customerPhone: string;
  service: string;
  startsAt: string;
  status: string;
}

/** Fill days with no calls so the time axis is continuous. */
function fillDays(perDay: Analytics["perDay"], days: number) {
  const byDay = new Map(perDay.map((d) => [d.day, d.calls]));
  const out: { day: string; calls: number }[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86_400_000);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    out.push({ day: key, calls: byDay.get(key) ?? 0 });
  }
  return out;
}

export default function DashboardPage() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Analytics | null>(null);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Analytics>(`/analytics?days=${days}`)
      .then(setData)
      .catch((e: Error) => setError(e.message));
  }, [days]);

  useEffect(() => {
    api<{ appointments: Appointment[] }>("/appointments")
      .then((r) => setAppointments(r.appointments.filter((a) => a.status === "booked" && new Date(a.startsAt) > new Date()).slice(0, 6)))
      .catch(() => undefined);
  }, []);

  const series = useMemo(() => (data ? fillDays(data.perDay, data.days) : []), [data]);
  const intents = useMemo(
    () =>
      (data?.byIntent ?? [])
        .map((r) => ({ label: INTENT_LABELS[r.intent ?? "other"] ?? r.intent ?? "Other", calls: r.calls }))
        .sort((a, b) => b.calls - a.calls),
    [data],
  );

  return (
    <>
      <PageHeader
        title="Dashboard"
        description="How your agents are doing."
        action={
          <div className="flex rounded-lg border border-stone-200 bg-white p-0.5 text-sm" role="group" aria-label="Date range">
            {[7, 30, 90].map((d) => (
              <button
                key={d}
                onClick={() => setDays(d)}
                className={cn("rounded-md px-3 py-1.5", days === d ? "bg-brand-700 text-white" : "text-stone-600 hover:bg-stone-100")}
              >
                {d} days
              </button>
            ))}
          </div>
        }
      />
      {error && <p className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Stat label="Calls" value={data?.totals.calls ?? "–"} />
        <Stat label="Bookings" value={data?.totals.bookings ?? "–"} />
        <Stat label="Hot leads" value={data?.totals.hotLeads ?? "–"} sub="Lead score 70 or more" />
        <Stat label="Avg duration" value={data ? formatDuration(data.totals.avgDurationSec) : "–"} />
        <Stat
          label="Reply latency"
          value={data?.latency.p50 != null ? `${(data.latency.p50 / 1000).toFixed(2)} s` : "–"}
          sub={data?.latency.p95 != null ? `p50 · p95 ${(data.latency.p95 / 1000).toFixed(2)} s · ${data.latency.samples} turns` : "No turns yet"}
        />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-2">
          <h2 className="mb-4 text-sm font-semibold text-stone-900">Calls per day</h2>
          <CallsPerDayChart data={series} />
          <details className="mt-3 text-xs text-stone-500">
            <summary className="cursor-pointer select-none">View as table</summary>
            <table className="mt-2 w-full">
              <tbody>
                {series
                  .filter((s) => s.calls > 0)
                  .map((s) => (
                    <tr key={s.day} className="border-t border-stone-100">
                      <td className="py-1">{s.day}</td>
                      <td className="py-1 text-right text-stone-800">{s.calls}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </details>
        </Card>
        <Card className="p-5">
          <h2 className="mb-4 text-sm font-semibold text-stone-900">Caller sentiment</h2>
          <SentimentBar data={data?.bySentiment ?? []} />
          <h2 className="mb-3 mt-8 text-sm font-semibold text-stone-900">Transferred to staff</h2>
          <p className="font-display text-3xl font-semibold text-stone-900">
            {data?.totals.transferred ?? "–"}
            {data && data.totals.calls > 0 && (
              <span className="ml-2 text-sm font-normal text-stone-500">{Math.round((data.totals.transferred / data.totals.calls) * 100)}% of calls</span>
            )}
          </p>
        </Card>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="mb-4 text-sm font-semibold text-stone-900">Why people call</h2>
          {intents.length ? <IntentChart data={intents} /> : <p className="text-sm text-stone-400">Intents appear after calls are analysed.</p>}
        </Card>
        <Card className="p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-stone-900">Upcoming appointments</h2>
            <Link href="/appointments" className="text-xs font-medium text-brand-700 hover:underline">
              View all
            </Link>
          </div>
          {appointments.length ? (
            <ul className="divide-y divide-stone-100">
              {appointments.map((a) => (
                <li key={a.id} className="flex items-center justify-between py-2.5 text-sm">
                  <span>
                    <span className="font-medium text-stone-900">{a.customerName}</span>
                    <span className="text-stone-500"> · {a.service}</span>
                  </span>
                  <span className="text-stone-600">{formatDateTime(a.startsAt)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-stone-400">Nothing booked yet.</p>
          )}
        </Card>
      </div>
    </>
  );
}
