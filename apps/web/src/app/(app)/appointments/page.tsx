"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Badge, Card, PageHeader } from "@/components/ui/card";
import { api } from "@/lib/api";

interface Appointment {
  id: string;
  callId: string | null;
  customerName: string;
  customerPhone: string;
  service: string;
  startsAt: string;
  endsAt: string;
  googleEventId: string | null;
  status: "booked" | "cancelled" | "completed";
}

const tone = { booked: "brand", cancelled: "danger", completed: "success" } as const;

function dayKey(iso: string) {
  return new Date(iso).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" });
}

export default function AppointmentsPage() {
  const [items, setItems] = useState<Appointment[] | null>(null);

  useEffect(() => {
    api<{ appointments: Appointment[] }>("/appointments").then((r) => setItems(r.appointments));
  }, []);

  const groups = new Map<string, Appointment[]>();
  for (const a of items ?? []) groups.set(dayKey(a.startsAt), [...(groups.get(dayKey(a.startsAt)) ?? []), a]);

  return (
    <>
      <PageHeader title="Appointments" description="Bookings your agents made, from yesterday onward." />
      {items === null && <p className="text-sm text-stone-400">Loading…</p>}
      {items?.length === 0 && <Card className="p-10 text-center text-sm text-stone-400">No appointments yet.</Card>}
      <div className="space-y-6">
        {[...groups.entries()].map(([day, list]) => (
          <section key={day}>
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-stone-500">{day}</h2>
            <Card className="divide-y divide-stone-100">
              {list.map((a) => (
                <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                  <div className="flex items-center gap-4">
                    <span className="w-24 tabular-nums text-sm font-medium text-stone-900">
                      {new Date(a.startsAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}
                    </span>
                    <span>
                      <span className="block text-sm font-medium text-stone-800">{a.customerName}</span>
                      <span className="block text-xs text-stone-500">
                        {a.service} · {a.customerPhone}
                      </span>
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-xs">
                    {a.googleEventId && <span className="text-stone-400">On Google Calendar</span>}
                    {a.callId && (
                      <Link href={`/calls/${a.callId}`} className="font-medium text-brand-700 hover:underline">
                        Call
                      </Link>
                    )}
                    <Badge tone={tone[a.status]}>{a.status}</Badge>
                  </div>
                </div>
              ))}
            </Card>
          </section>
        ))}
      </div>
    </>
  );
}
