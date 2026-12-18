"use client";

import { Check } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, PageHeader } from "@/components/ui/card";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDateTime } from "@/lib/utils";

type PackKey = "starter" | "growth" | "scale";
interface Billing {
  minutesBalance: number;
  packs: Record<PackKey, { minutes: number; priceInr: number }>;
  ledger: { id: string; deltaSeconds: number; reason: string; createdAt: string; callId: string | null }[];
  razorpayKeyId: string | null;
}

interface RazorpayResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}
declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open(): void };
  }
}

function loadCheckout(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("Could not load Razorpay checkout"));
    document.body.appendChild(s);
  });
}

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });

export default function BillingPage() {
  const { me, refresh } = useAuth();
  const [data, setData] = useState<Billing | null>(null);
  const [busy, setBusy] = useState<PackKey | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = () => api<Billing>("/billing").then(setData);
  useEffect(() => {
    void load();
  }, []);

  async function buy(pack: PackKey) {
    setBusy(pack);
    setMsg(null);
    try {
      await loadCheckout();
      const order = await api<{ orderId: string; amount: number; currency: string; keyId: string }>("/billing/orders", { method: "POST", json: { pack } });
      const rzp = new window.Razorpay!({
        key: order.keyId,
        order_id: order.orderId,
        amount: order.amount,
        currency: order.currency,
        name: "Vaani",
        description: `${data?.packs[pack].minutes} minutes of talk time`,
        prefill: { name: me?.user.name, email: me?.user.email },
        theme: { color: "#11665b" },
        handler: async (res: RazorpayResponse) => {
          try {
            await api("/billing/verify", { method: "POST", json: res });
            setMsg({ ok: true, text: "Payment received. Minutes added." });
            await Promise.all([load(), refresh()]);
          } catch (err) {
            setMsg({ ok: false, text: err instanceof Error ? err.message : "Verification failed" });
          }
        },
        modal: { ondismiss: () => setBusy(null) },
      });
      rzp.open();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : "Checkout failed" });
    } finally {
      setBusy(null);
    }
  }

  if (!data) return <p className="text-sm text-stone-400">Loading…</p>;

  return (
    <>
      <PageHeader title="Billing" description="Prepaid talk time. Phone calls are billed per started minute; browser test calls are free." />
      <Card className="mb-6 flex items-center justify-between p-6">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-stone-500">Balance</p>
          <p className="font-display text-4xl font-semibold text-stone-900">
            {data.minutesBalance} <span className="text-base font-normal text-stone-500">minutes</span>
          </p>
        </div>
        {msg && <p className={msg.ok ? "text-sm text-emerald-700" : "text-sm text-red-600"}>{msg.text}</p>}
      </Card>

      <div className="grid gap-4 md:grid-cols-3">
        {(Object.keys(data.packs) as PackKey[]).map((key) => {
          const p = data.packs[key];
          const featured = key === "growth";
          return (
            <Card key={key} className={featured ? "relative border-brand-600 p-6 ring-1 ring-brand-600" : "p-6"}>
              {featured && <span className="absolute -top-2.5 left-6 rounded-full bg-marigold-400 px-2 py-0.5 text-xs font-medium text-stone-900">Most popular</span>}
              <h2 className="font-display text-lg font-semibold capitalize text-stone-900">{key}</h2>
              <p className="mt-2 font-display text-3xl font-semibold text-stone-900">{inr.format(p.priceInr)}</p>
              <p className="text-sm text-stone-500">
                {p.minutes} minutes · {inr.format(p.priceInr / p.minutes).replace(".00", "")}/min
              </p>
              <ul className="my-5 space-y-1.5 text-sm text-stone-600">
                {["All agents and languages", "Recordings and analysis", "Minutes never expire"].map((f) => (
                  <li key={f} className="flex items-center gap-2">
                    <Check className="h-4 w-4 text-brand-600" /> {f}
                  </li>
                ))}
              </ul>
              <Button className="w-full" variant={featured ? "default" : "outline"} disabled={!data.razorpayKeyId || busy !== null} onClick={() => void buy(key)}>
                {busy === key ? "Opening checkout…" : "Buy"}
              </Button>
            </Card>
          );
        })}
      </div>
      {!data.razorpayKeyId && <p className="mt-3 text-xs text-stone-500">Razorpay keys are not configured on this server, so purchases are disabled.</p>}

      <h2 className="mb-3 mt-10 text-sm font-semibold text-stone-900">History</h2>
      <Card>
        <table className="w-full text-sm">
          <tbody className="divide-y divide-stone-100">
            {data.ledger.map((l) => (
              <tr key={l.id}>
                <td className="px-5 py-3 text-stone-500">{formatDateTime(l.createdAt)}</td>
                <td className="px-5 py-3 text-stone-700">{l.reason}</td>
                <td className={l.deltaSeconds >= 0 ? "px-5 py-3 text-right tabular-nums text-emerald-700" : "px-5 py-3 text-right tabular-nums text-stone-700"}>
                  {l.deltaSeconds >= 0 ? "+" : "−"}
                  {Math.ceil(Math.abs(l.deltaSeconds) / 60)} min
                </td>
              </tr>
            ))}
            {!data.ledger.length && (
              <tr>
                <td className="px-5 py-6 text-center text-stone-400">No activity yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>
    </>
  );
}
