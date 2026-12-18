export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4100";

export type AgentAction = "check_availability" | "book_appointment" | "cancel_appointment" | "transfer_to_human" | "send_whatsapp_confirmation";

export interface Agent {
  id: string;
  name: string;
  persona: string;
  language: "auto" | "en" | "hi" | "hinglish";
  greeting: string;
  voiceId: string | null;
  allowedActions: AgentAction[];
  services: { name: string; durationMin: number; priceInr?: number }[];
  businessHours: Record<string, { open: string; close: string } | null>;
  transferNumber: string | null;
  phoneNumber: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface TranscriptTurn {
  role: "caller" | "agent" | "human" | "system";
  text: string;
  at: number;
  interrupted?: boolean;
}

export interface CallSummary {
  id: string;
  agentId: string | null;
  agentName: string | null;
  direction: "inbound" | "outbound" | "browser";
  status: string;
  fromNumber: string | null;
  toNumber: string | null;
  startedAt: string;
  durationSec: number;
  intent: string | null;
  sentiment: string | null;
  leadScore: number | null;
  summary: string | null;
  p50LatencyMs: number | null;
}

export interface CallDetail extends CallSummary {
  transcript: TranscriptTurn[];
  turnLatencies: { llmMs: number; totalMs: number }[];
  p95LatencyMs: number | null;
  followUps: { task: string; dueInDays: number }[];
  analysisStatus: string;
  detectedLanguage: string | null;
}

export interface LiveCall {
  callId: string;
  agentName: string;
  from: string | null;
  direction: string;
  startedAt: number;
  takenOver: boolean;
}

export type LiveEvent =
  | { type: "transcript"; role: "caller" | "agent" | "human"; text: string; final: boolean; at: number }
  | { type: "status"; status: string; at: number }
  | { type: "tool"; name: string; detail: string; at: number }
  | { type: "latency"; llmMs: number; totalMs: number; at: number }
  | { type: "ended"; at: number }
  | { type: "clear" }
  | { type: "call"; callId: string }
  | { type: "hangup" }
  | { type: "transfer"; number: string };

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

const TOKEN_KEY = "vaani.token";
export const getToken = () => (typeof window === "undefined" ? null : localStorage.getItem(TOKEN_KEY));
export const setToken = (t: string | null) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const token = getToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(init.json);
  }
  const res = await fetch(`${API_URL}${path}`, { ...init, headers, body });
  const data = (await res.json().catch(() => ({}))) as { message?: string };
  if (!res.ok) throw new ApiError(res.status, data.message ?? res.statusText);
  return data as T;
}
