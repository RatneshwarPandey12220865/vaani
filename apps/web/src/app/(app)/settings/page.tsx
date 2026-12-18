"use client";

import { CalendarDays, Copy, MessageCircle, Webhook } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Badge, Card, PageHeader } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";

interface Settings {
  business: { id: string; name: string; timezone: string };
  integrations: {
    googleCalendar: { connected: boolean; calendarId: string | null; available: boolean };
    whatsapp: { connected: boolean; phoneNumberId: string | null };
    webhook: { url: string | null };
  };
}

const GOOGLE_MESSAGES: Record<string, string> = {
  connected: "Google Calendar connected.",
  cancelled: "Google sign-in was cancelled.",
  invalid_state: "The Google sign-in link expired. Try again.",
  failed: "Could not connect Google Calendar.",
};

function Status({ ok, text }: { ok: boolean; text: string }) {
  return <p className={ok ? "text-sm text-emerald-700" : "text-sm text-red-600"}>{text}</p>;
}

export default function SettingsPage() {
  const { refresh } = useAuth();
  const [s, setS] = useState<Settings | null>(null);
  const [biz, setBiz] = useState({ name: "", timezone: "Asia/Kolkata" });
  const [wa, setWa] = useState({ phoneNumberId: "", token: "" });
  const [hookUrl, setHookUrl] = useState("");
  const [secret, setSecret] = useState<string | null>(null);
  const [msg, setMsg] = useState<Record<string, { ok: boolean; text: string } | undefined>>({});

  const load = () =>
    api<Settings>("/settings").then((r) => {
      setS(r);
      setBiz({ name: r.business.name, timezone: r.business.timezone });
      setHookUrl(r.integrations.webhook.url ?? "");
      setWa((w) => ({ ...w, phoneNumberId: r.integrations.whatsapp.phoneNumberId ?? "" }));
    });

  useEffect(() => {
    void load();
    const google = new URLSearchParams(window.location.search).get("google");
    if (google) setMsg((m) => ({ ...m, google: { ok: google === "connected", text: GOOGLE_MESSAGES[google] ?? google } }));
  }, []);

  async function run(key: string, fn: () => Promise<string>) {
    setMsg((m) => ({ ...m, [key]: undefined }));
    try {
      const text = await fn();
      setMsg((m) => ({ ...m, [key]: { ok: true, text } }));
    } catch (err) {
      setMsg((m) => ({ ...m, [key]: { ok: false, text: err instanceof Error ? err.message : "Failed" } }));
    }
  }

  const saveBusiness = (e: FormEvent) => {
    e.preventDefault();
    void run("business", async () => {
      await api("/settings/business", { method: "PUT", json: biz });
      await refresh();
      return "Saved";
    });
  };

  const saveWhatsapp = (e: FormEvent) => {
    e.preventDefault();
    void run("whatsapp", async () => {
      await api("/settings/whatsapp", { method: "PUT", json: wa });
      setWa((w) => ({ ...w, token: "" }));
      await load();
      return "WhatsApp connected";
    });
  };

  const saveWebhook = (e: FormEvent) => {
    e.preventDefault();
    void run("webhook", async () => {
      const r = await api<{ url: string | null; secret: string | null }>("/settings/webhook", { method: "PUT", json: { url: hookUrl.trim() } });
      setSecret(r.secret);
      return r.url ? "Webhook saved. Copy the signing secret now; it is shown only once." : "Webhook removed";
    });
  };

  if (!s) return <p className="text-sm text-stone-400">Loading…</p>;
  const g = s.integrations.googleCalendar;

  return (
    <>
      <PageHeader title="Settings" description="Your business details and integrations." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="mb-4 text-sm font-semibold text-stone-900">Business</h2>
          <form onSubmit={saveBusiness} className="space-y-4">
            <div>
              <Label htmlFor="bname">Business name</Label>
              <Input id="bname" required value={biz.name} onChange={(e) => setBiz({ ...biz, name: e.target.value })} />
            </div>
            <div>
              <Label htmlFor="tz" hint="(used for business hours and bookings)">
                Time zone
              </Label>
              <Input id="tz" required value={biz.timezone} onChange={(e) => setBiz({ ...biz, timezone: e.target.value })} />
            </div>
            <div className="flex items-center gap-3">
              <Button type="submit">Save</Button>
              {msg.business && <Status {...msg.business} />}
            </div>
          </form>
        </Card>

        <Card className="p-5">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-stone-900">
              <CalendarDays className="h-4 w-4 text-brand-600" /> Google Calendar
            </h2>
            <Badge tone={g.connected ? "success" : "neutral"}>{g.connected ? "Connected" : "Not connected"}</Badge>
          </div>
          <p className="mb-4 text-sm text-stone-500">Agents check your calendar for free slots and add bookings to it.</p>
          {!g.available ? (
            <p className="text-sm text-stone-500">Google OAuth is not configured on this server (set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET).</p>
          ) : g.connected ? (
            <Button
              variant="outline"
              onClick={() =>
                void run("google", async () => {
                  await api("/integrations/google", { method: "DELETE" });
                  await load();
                  return "Disconnected";
                })
              }
            >
              Disconnect
            </Button>
          ) : (
            <Button
              onClick={() =>
                void run("google", async () => {
                  const { url } = await api<{ url: string }>("/integrations/google/start");
                  window.location.href = url;
                  return "Redirecting to Google…";
                })
              }
            >
              Connect Google Calendar
            </Button>
          )}
          {msg.google && (
            <div className="mt-3">
              <Status {...msg.google} />
            </div>
          )}
        </Card>

        <Card className="p-5">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-stone-900">
              <MessageCircle className="h-4 w-4 text-brand-600" /> WhatsApp Business
            </h2>
            <Badge tone={s.integrations.whatsapp.connected ? "success" : "neutral"}>{s.integrations.whatsapp.connected ? "Connected" : "Not connected"}</Badge>
          </div>
          <p className="mb-4 text-sm text-stone-500">Booking confirmations go out from your WhatsApp Cloud API number.</p>
          <form onSubmit={saveWhatsapp} className="space-y-4">
            <div>
              <Label htmlFor="waid">Phone number ID</Label>
              <Input id="waid" required value={wa.phoneNumberId} onChange={(e) => setWa({ ...wa, phoneNumberId: e.target.value })} />
            </div>
            <div>
              <Label htmlFor="watoken" hint="(stored encrypted)">
                Access token
              </Label>
              <Input
                id="watoken"
                type="password"
                required
                placeholder={s.integrations.whatsapp.connected ? "Saved. Enter a new token to replace it" : ""}
                value={wa.token}
                onChange={(e) => setWa({ ...wa, token: e.target.value })}
              />
            </div>
            <div className="flex items-center gap-3">
              <Button type="submit" variant="secondary">
                Save
              </Button>
              {msg.whatsapp && <Status {...msg.whatsapp} />}
            </div>
          </form>
        </Card>

        <Card className="p-5">
          <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-stone-900">
            <Webhook className="h-4 w-4 text-brand-600" /> CRM webhook
          </h2>
          <p className="mb-4 text-sm text-stone-500">
            We POST <code className="rounded bg-stone-100 px-1 text-xs">call.analyzed</code> events here, signed with HMAC-SHA256 in the{" "}
            <code className="rounded bg-stone-100 px-1 text-xs">X-Vaani-Signature</code> header.
          </p>
          <form onSubmit={saveWebhook} className="space-y-4">
            <div>
              <Label htmlFor="hook">HTTPS URL</Label>
              <Input id="hook" type="url" placeholder="https://crm.example.com/hooks/vaani" value={hookUrl} onChange={(e) => setHookUrl(e.target.value)} />
            </div>
            {secret && (
              <div className="rounded-lg border border-marigold-400 bg-marigold-300/20 p-3">
                <p className="mb-1 text-xs font-medium text-stone-700">Signing secret (shown once)</p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 break-all text-xs text-stone-900">{secret}</code>
                  <button type="button" onClick={() => void navigator.clipboard.writeText(secret)} aria-label="Copy secret" className="text-stone-500 hover:text-stone-900">
                    <Copy className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" variant="secondary">
                Save
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() =>
                  void run("webhook", async () => {
                    await api("/settings/webhook/test", { method: "POST" });
                    return "Test event queued";
                  })
                }
              >
                Send test event
              </Button>
              {msg.webhook && <Status {...msg.webhook} />}
            </div>
          </form>
        </Card>
      </div>
    </>
  );
}
