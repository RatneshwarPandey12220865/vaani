"use client";

import { ArrowLeft, PhoneOutgoing, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { KnowledgeBase } from "@/components/knowledge-base";
import { TestCallPanel } from "@/components/test-call-panel";
import { Button } from "@/components/ui/button";
import { Card, PageHeader } from "@/components/ui/card";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { api, type Agent, type AgentAction } from "@/lib/api";

type Draft = Omit<Agent, "id" | "createdAt" | "voiceId" | "transferNumber" | "phoneNumber"> & {
  voiceId: string;
  transferNumber: string;
  phoneNumber: string;
};

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const ACTIONS: { key: AgentAction; label: string; help: string }[] = [
  { key: "check_availability", label: "Check availability", help: "Look up free slots in business hours and Google Calendar" },
  { key: "book_appointment", label: "Book appointments", help: "Create the booking and the calendar event" },
  { key: "cancel_appointment", label: "Cancel appointments", help: "Find and cancel the caller's booking" },
  { key: "transfer_to_human", label: "Transfer to staff", help: "Forward the call to your transfer number" },
  { key: "send_whatsapp_confirmation", label: "WhatsApp confirmations", help: "Send booking details on WhatsApp" },
];

const weekdayHours = { open: "10:00", close: "19:00" };
const BLANK: Draft = {
  name: "Front desk",
  persona:
    "You are the receptionist for our business. Be warm and brief. Answer questions using the knowledge base, help callers book appointments, and offer to connect them to staff when you cannot help.",
  language: "auto",
  greeting: "Namaste! Thank you for calling. How can I help you today?",
  voiceId: "",
  allowedActions: ["check_availability", "book_appointment", "send_whatsapp_confirmation"],
  services: [{ name: "Consultation", durationMin: 30, priceInr: 500 }],
  businessHours: { "0": null, "1": weekdayHours, "2": weekdayHours, "3": weekdayHours, "4": weekdayHours, "5": weekdayHours, "6": { open: "10:00", close: "15:00" } },
  transferNumber: "",
  phoneNumber: "",
  isActive: true,
};

function toDraft(a: Agent): Draft {
  return { ...a, voiceId: a.voiceId ?? "", transferNumber: a.transferNumber ?? "", phoneNumber: a.phoneNumber ?? "" };
}

export default function AgentBuilderPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const isNew = id === "new";
  const [draft, setDraft] = useState<Draft>(BLANK);
  const [loaded, setLoaded] = useState(isNew);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (isNew) return;
    api<{ agent: Agent }>(`/agents/${id}`)
      .then((r) => setDraft(toDraft(r.agent)))
      .catch((e: Error) => setMessage({ ok: false, text: e.message }))
      .finally(() => setLoaded(true));
  }, [id, isNew]);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v }));

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    const payload = {
      ...draft,
      voiceId: draft.voiceId.trim() || null,
      transferNumber: draft.transferNumber.trim() || null,
      phoneNumber: draft.phoneNumber.trim() || null,
    };
    try {
      if (isNew) {
        const r = await api<{ agent: Agent }>("/agents", { method: "POST", json: payload });
        router.replace(`/agents/${r.agent.id}`);
      } else {
        await api(`/agents/${id}`, { method: "PUT", json: payload });
        setMessage({ ok: true, text: "Saved" });
      }
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : "Save failed" });
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!confirm(`Delete ${draft.name}? Its knowledge base is deleted too. Call history is kept.`)) return;
    await api(`/agents/${id}`, { method: "DELETE" });
    router.replace("/agents");
  }

  if (!loaded) return <p className="text-sm text-stone-400">Loading…</p>;

  return (
    <>
      <Link href="/agents" className="mb-3 inline-flex items-center gap-1 text-sm text-stone-500 hover:text-stone-800">
        <ArrowLeft className="h-4 w-4" /> Agents
      </Link>
      <PageHeader
        title={isNew ? "New agent" : draft.name}
        description={isNew ? "Describe how the agent should behave. You can test it right after saving." : "Changes apply to the next call."}
        action={
          !isNew && (
            <Button variant="ghost" onClick={remove} className="text-red-600 hover:bg-red-50 hover:text-red-700">
              <Trash2 className="h-4 w-4" /> Delete
            </Button>
          )
        }
      />

      <div className="grid gap-6 lg:grid-cols-[1.15fr_1fr]">
        <form onSubmit={save} className="space-y-6">
          <Card className="space-y-4 p-5">
            <h2 className="text-sm font-semibold text-stone-900">Persona</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="name">Agent name</Label>
                <Input id="name" required maxLength={60} value={draft.name} onChange={(e) => set("name", e.target.value)} />
              </div>
              <div>
                <Label htmlFor="language">Language</Label>
                <Select id="language" value={draft.language} onChange={(e) => set("language", e.target.value as Draft["language"])}>
                  <option value="auto">Auto-detect (follow the caller)</option>
                  <option value="hinglish">Hinglish</option>
                  <option value="hi">Hindi</option>
                  <option value="en">English</option>
                </Select>
              </div>
            </div>
            <div>
              <Label htmlFor="persona" hint="(who the agent is and how it should talk)">
                Instructions
              </Label>
              <Textarea id="persona" required rows={6} maxLength={4000} value={draft.persona} onChange={(e) => set("persona", e.target.value)} />
            </div>
            <div>
              <Label htmlFor="greeting">Greeting</Label>
              <Input id="greeting" required maxLength={400} value={draft.greeting} onChange={(e) => set("greeting", e.target.value)} />
            </div>
            <div>
              <Label htmlFor="voice" hint="(optional ElevenLabs voice id; blank uses the default)">
                Voice
              </Label>
              <Input id="voice" value={draft.voiceId} onChange={(e) => set("voiceId", e.target.value)} />
            </div>
          </Card>

          <Card className="space-y-3 p-5">
            <h2 className="text-sm font-semibold text-stone-900">What the agent may do</h2>
            {ACTIONS.map((a) => (
              <label key={a.key} className="flex cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4 accent-brand-700"
                  checked={draft.allowedActions.includes(a.key)}
                  onChange={(e) =>
                    set("allowedActions", e.target.checked ? [...draft.allowedActions, a.key] : draft.allowedActions.filter((x) => x !== a.key))
                  }
                />
                <span>
                  <span className="block text-sm font-medium text-stone-800">{a.label}</span>
                  <span className="block text-xs text-stone-500">{a.help}</span>
                </span>
              </label>
            ))}
            {draft.allowedActions.includes("transfer_to_human") && (
              <div className="pl-7">
                <Label htmlFor="transfer">Transfer number</Label>
                <Input id="transfer" placeholder="+919876543210" value={draft.transferNumber} onChange={(e) => set("transferNumber", e.target.value)} />
              </div>
            )}
          </Card>

          <Card className="space-y-3 p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-stone-900">Services</h2>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => set("services", [...draft.services, { name: "", durationMin: 30 }])}
              >
                <Plus className="h-4 w-4" /> Add
              </Button>
            </div>
            {draft.services.map((s, i) => (
              <div key={i} className="grid grid-cols-[1fr_90px_100px_32px] items-center gap-2">
                <Input
                  aria-label="Service name"
                  placeholder="Haircut"
                  required
                  value={s.name}
                  onChange={(e) => set("services", draft.services.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                />
                <Input
                  aria-label="Duration in minutes"
                  type="number"
                  min={5}
                  max={480}
                  value={s.durationMin}
                  onChange={(e) => set("services", draft.services.map((x, j) => (j === i ? { ...x, durationMin: Number(e.target.value) } : x)))}
                />
                <Input
                  aria-label="Price in rupees"
                  type="number"
                  min={0}
                  placeholder="₹"
                  value={s.priceInr ?? ""}
                  onChange={(e) =>
                    set("services", draft.services.map((x, j) => (j === i ? { ...x, priceInr: e.target.value === "" ? undefined : Number(e.target.value) } : x)))
                  }
                />
                <button type="button" aria-label="Remove service" className="text-stone-400 hover:text-red-600" onClick={() => set("services", draft.services.filter((_, j) => j !== i))}>
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
            <p className="text-xs text-stone-500">Name, length in minutes, price in ₹. Bookings use the length to block calendar time.</p>
          </Card>

          <Card className="space-y-2 p-5">
            <h2 className="mb-2 text-sm font-semibold text-stone-900">Business hours</h2>
            {DAYS.map((label, i) => {
              const key = String(i);
              const h = draft.businessHours[key] ?? null;
              return (
                <div key={key} className="grid grid-cols-[60px_80px_1fr_1fr] items-center gap-2 text-sm">
                  <span className="font-medium text-stone-700">{label}</span>
                  <label className="flex items-center gap-1.5 text-xs text-stone-500">
                    <input
                      type="checkbox"
                      className="accent-brand-700"
                      checked={h !== null}
                      onChange={(e) => set("businessHours", { ...draft.businessHours, [key]: e.target.checked ? weekdayHours : null })}
                    />
                    Open
                  </label>
                  <Input
                    type="time"
                    aria-label={`${label} opening time`}
                    disabled={!h}
                    value={h?.open ?? ""}
                    onChange={(e) => h && set("businessHours", { ...draft.businessHours, [key]: { ...h, open: e.target.value } })}
                  />
                  <Input
                    type="time"
                    aria-label={`${label} closing time`}
                    disabled={!h}
                    value={h?.close ?? ""}
                    onChange={(e) => h && set("businessHours", { ...draft.businessHours, [key]: { ...h, close: e.target.value } })}
                  />
                </div>
              );
            })}
          </Card>

          <Card className="space-y-4 p-5">
            <h2 className="text-sm font-semibold text-stone-900">Phone</h2>
            <div>
              <Label htmlFor="phone" hint="(your Twilio number, E.164)">
                Agent phone number
              </Label>
              <Input id="phone" placeholder="+918047000000" value={draft.phoneNumber} onChange={(e) => set("phoneNumber", e.target.value)} />
              <p className="mt-1 text-xs text-stone-500">Point the number&apos;s voice webhook at your voice server&apos;s /twilio/voice.</p>
            </div>
            <label className="flex items-center gap-2 text-sm text-stone-700">
              <input type="checkbox" className="accent-brand-700" checked={draft.isActive} onChange={(e) => set("isActive", e.target.checked)} />
              Answer calls (turn off to pause this agent)
            </label>
          </Card>

          <div className="sticky bottom-0 -mx-1 flex items-center gap-3 bg-[#faf8f5]/90 px-1 py-3 backdrop-blur">
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : isNew ? "Create agent" : "Save changes"}
            </Button>
            {message && <span className={message.ok ? "text-sm text-emerald-700" : "text-sm text-red-600"}>{message.text}</span>}
          </div>
        </form>

        <div className="space-y-6">
          {isNew ? (
            <Card className="p-5 text-sm text-stone-500">Save the agent to add documents and start a test call.</Card>
          ) : (
            <>
              <TestCallPanel agentId={id} />
              <KnowledgeBase agentId={id} />
              <OutboundCall agentId={id} hasNumber={Boolean(draft.phoneNumber)} />
            </>
          )}
        </div>
      </div>
    </>
  );
}

function OutboundCall({ agentId, hasNumber }: { agentId: string; hasNumber: boolean }) {
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string; callId?: string } | null>(null);

  async function call(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setResult(null);
    try {
      const r = await api<{ call: { id: string } }>(`/agents/${agentId}/outbound`, { method: "POST", json: { to } });
      setResult({ ok: true, text: "Calling now.", callId: r.call.id });
    } catch (err) {
      setResult({ ok: false, text: err instanceof Error ? err.message : "Call failed" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-5">
      <h2 className="text-sm font-semibold text-stone-900">Outbound call</h2>
      <p className="text-xs text-stone-500">Have the agent call a customer, for reminders or lead follow-up.</p>
      <form onSubmit={call} className="mt-3 flex gap-2">
        <Input aria-label="Number to call" required placeholder="+919876543210" value={to} onChange={(e) => setTo(e.target.value)} disabled={!hasNumber} />
        <Button type="submit" variant="outline" disabled={busy || !hasNumber}>
          <PhoneOutgoing className="h-4 w-4" /> Call
        </Button>
      </form>
      {!hasNumber && <p className="mt-2 text-xs text-stone-500">Add the agent&apos;s phone number first.</p>}
      {result && (
        <p className={result.ok ? "mt-2 text-sm text-emerald-700" : "mt-2 text-sm text-red-600"}>
          {result.text}{" "}
          {result.callId && (
            <Link className="font-medium underline" href="/live">
              Watch live
            </Link>
          )}
        </p>
      )}
    </Card>
  );
}
