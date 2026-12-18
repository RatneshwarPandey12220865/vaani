"use client";

import { Bot, Phone, Plus } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge, Card, PageHeader } from "@/components/ui/card";
import { api, type Agent } from "@/lib/api";

const LANG: Record<Agent["language"], string> = { auto: "Auto-detect", en: "English", hi: "Hindi", hinglish: "Hinglish" };

export default function AgentsPage() {
  const [agents, setAgents] = useState<Agent[] | null>(null);

  useEffect(() => {
    api<{ agents: Agent[] }>("/agents").then((r) => setAgents(r.agents));
  }, []);

  return (
    <>
      <PageHeader
        title="Agents"
        description="Each agent has its own persona, knowledge base and phone number."
        action={
          <Link href="/agents/new">
            <Button>
              <Plus className="h-4 w-4" /> New agent
            </Button>
          </Link>
        }
      />
      {agents === null ? (
        <p className="text-sm text-stone-400">Loading…</p>
      ) : agents.length === 0 ? (
        <Card className="flex flex-col items-center p-12 text-center">
          <Bot className="mb-3 h-8 w-8 text-brand-600" />
          <h2 className="font-display text-lg font-semibold">Create your first agent</h2>
          <p className="mt-1 max-w-sm text-sm text-stone-500">Describe your business, add your price list and FAQs, then talk to it right here in the browser.</p>
          <Link href="/agents/new" className="mt-5">
            <Button>Create agent</Button>
          </Link>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {agents.map((a) => (
            <Link key={a.id} href={`/agents/${a.id}`}>
              <Card className="h-full p-5 transition-shadow hover:shadow-md">
                <div className="flex items-start justify-between">
                  <h2 className="font-display text-lg font-semibold text-stone-900">{a.name}</h2>
                  <Badge tone={a.isActive ? "success" : "neutral"}>{a.isActive ? "Active" : "Paused"}</Badge>
                </div>
                <p className="mt-2 line-clamp-2 text-sm text-stone-500">{a.persona}</p>
                <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-stone-500">
                  <Badge tone="brand">{LANG[a.language]}</Badge>
                  <span className="flex items-center gap-1">
                    <Phone className="h-3 w-3" /> {a.phoneNumber ?? "No number"}
                  </span>
                </div>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
