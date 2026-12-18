"use client";

import { FileText, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Badge, Card } from "@/components/ui/card";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { api } from "@/lib/api";

interface Doc {
  id: string;
  title: string;
  kind: string;
  status: "processing" | "ready" | "failed";
  error: string | null;
  createdAt: string;
}

const tone = { processing: "warning", ready: "success", failed: "danger" } as const;

export function KnowledgeBase({ agentId }: { agentId: string }) {
  const [docs, setDocs] = useState<Doc[]>([]);
  const [form, setForm] = useState({ title: "", kind: "faq", content: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => api<{ documents: Doc[] }>(`/agents/${agentId}/documents`).then((r) => setDocs(r.documents)), [agentId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Poll while anything is still being chunked and embedded.
  useEffect(() => {
    if (!docs.some((d) => d.status === "processing")) return;
    const t = setInterval(() => void load(), 3000);
    return () => clearInterval(t);
  }, [docs, load]);

  async function add(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(`/agents/${agentId}/documents`, { method: "POST", json: form });
      setForm({ title: "", kind: "faq", content: "" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    await api(`/agents/${agentId}/documents/${id}`, { method: "DELETE" });
    setDocs((d) => d.filter((x) => x.id !== id));
  }

  async function onFile(file: File) {
    const text = await file.text();
    setForm((f) => ({ ...f, title: f.title || file.name.replace(/\.[^.]+$/, ""), content: text }));
  }

  return (
    <Card className="p-5">
      <h2 className="text-sm font-semibold text-stone-900">Knowledge base</h2>
      <p className="text-xs text-stone-500">FAQs, price lists and policies. The agent searches these during calls instead of guessing.</p>

      <ul className="mt-4 divide-y divide-stone-100">
        {docs.map((d) => (
          <li key={d.id} className="flex items-center justify-between gap-3 py-2.5">
            <span className="flex min-w-0 items-center gap-2 text-sm">
              <FileText className="h-4 w-4 shrink-0 text-stone-400" />
              <span className="truncate font-medium text-stone-800">{d.title}</span>
              <span className="text-xs text-stone-400">{d.kind}</span>
            </span>
            <span className="flex items-center gap-2">
              <Badge tone={tone[d.status]} title={d.error ?? undefined}>
                {d.status}
              </Badge>
              <button onClick={() => void remove(d.id)} className="text-stone-400 hover:text-red-600" aria-label={`Delete ${d.title}`}>
                <Trash2 className="h-4 w-4" />
              </button>
            </span>
          </li>
        ))}
        {!docs.length && <li className="py-3 text-sm text-stone-400">No documents yet.</li>}
      </ul>

      <form onSubmit={add} className="mt-4 space-y-3 border-t border-stone-100 pt-4">
        <div className="grid grid-cols-[1fr_140px] gap-3">
          <div>
            <Label htmlFor="kb-title">Title</Label>
            <Input id="kb-title" required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Service price list" />
          </div>
          <div>
            <Label htmlFor="kb-kind">Type</Label>
            <Select id="kb-kind" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
              <option value="faq">FAQ</option>
              <option value="pricelist">Price list</option>
              <option value="policy">Policy</option>
              <option value="text">Other</option>
            </Select>
          </div>
        </div>
        <div>
          <Label htmlFor="kb-content" hint="(paste text or load a .txt / .md file)">
            Content
          </Label>
          <Textarea id="kb-content" required minLength={10} rows={6} value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} />
          <input
            type="file"
            accept=".txt,.md,.csv"
            className="mt-2 text-xs text-stone-500 file:mr-3 file:rounded-md file:border-0 file:bg-stone-100 file:px-3 file:py-1.5 file:text-stone-700"
            onChange={(e) => e.target.files?.[0] && void onFile(e.target.files[0])}
          />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <Button type="submit" variant="secondary" disabled={busy}>
          {busy ? "Adding…" : "Add to knowledge base"}
        </Button>
      </form>
    </Card>
  );
}
