import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
} from "drizzle-orm/pg-core";

export const EMBEDDING_DIMENSIONS = 1024;

export const languageEnum = pgEnum("agent_language", ["auto", "en", "hi", "hinglish"]);
export const callDirectionEnum = pgEnum("call_direction", ["inbound", "outbound", "browser"]);
export const callStatusEnum = pgEnum("call_status", ["ringing", "in_progress", "completed", "transferred", "failed"]);
export const analysisStatusEnum = pgEnum("analysis_status", ["pending", "done", "failed"]);
export const docStatusEnum = pgEnum("doc_status", ["processing", "ready", "failed"]);
export const appointmentStatusEnum = pgEnum("appointment_status", ["booked", "cancelled", "completed"]);

export const businesses = pgTable("businesses", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  timezone: text("timezone").notNull().default("Asia/Kolkata"),
  /** Prepaid talk time in seconds (per-minute billing). */
  secondsBalance: integer("seconds_balance").notNull().default(0),
  webhookUrl: text("webhook_url"),
  webhookSecret: text("webhook_secret"),
  /** AES-GCM encrypted Google OAuth refresh token. */
  googleRefreshToken: text("google_refresh_token"),
  googleCalendarId: text("google_calendar_id").default("primary"),
  whatsappPhoneNumberId: text("whatsapp_phone_number_id"),
  /** AES-GCM encrypted WhatsApp Cloud API token. */
  whatsappToken: text("whatsapp_token"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  businessId: uuid("business_id")
    .notNull()
    .references(() => businesses.id, { onDelete: "cascade" }),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export interface Service {
  name: string;
  durationMin: number;
  priceInr?: number;
}

export interface BusinessHours {
  /** 0 = Sunday ... 6 = Saturday; "HH:MM" 24h local time */
  [day: string]: { open: string; close: string } | null;
}

export const AGENT_ACTIONS = [
  "check_availability",
  "book_appointment",
  "cancel_appointment",
  "transfer_to_human",
  "send_whatsapp_confirmation",
] as const;
export type AgentAction = (typeof AGENT_ACTIONS)[number];

export const agents = pgTable(
  "agents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    persona: text("persona").notNull(),
    language: languageEnum("language").notNull().default("auto"),
    greeting: text("greeting").notNull(),
    voiceId: text("voice_id"),
    allowedActions: jsonb("allowed_actions").$type<AgentAction[]>().notNull().default([]),
    services: jsonb("services").$type<Service[]>().notNull().default([]),
    businessHours: jsonb("business_hours").$type<BusinessHours>().notNull().default({}),
    transferNumber: text("transfer_number"),
    /** E.164 phone number this agent answers (Twilio / Exotel / Plivo). */
    phoneNumber: text("phone_number"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("agents_phone_idx").on(t.phoneNumber), index("agents_business_idx").on(t.businessId)],
);

export const kbDocuments = pgTable("kb_documents", {
  id: uuid("id").primaryKey().defaultRandom(),
  agentId: uuid("agent_id")
    .notNull()
    .references(() => agents.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  kind: text("kind").notNull().default("text"),
  content: text("content").notNull(),
  status: docStatusEnum("status").notNull().default("processing"),
  error: text("error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const kbChunks = pgTable(
  "kb_chunks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => kbDocuments.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    content: text("content").notNull(),
    embedding: vector("embedding", { dimensions: EMBEDDING_DIMENSIONS }).notNull(),
  },
  (t) => [
    index("kb_chunks_agent_idx").on(t.agentId),
    index("kb_chunks_embedding_idx").using("hnsw", t.embedding.op("vector_cosine_ops")),
  ],
);

export interface TranscriptTurn {
  role: "caller" | "agent" | "human" | "system";
  text: string;
  at: number;
  interrupted?: boolean;
}

export interface TurnLatency {
  /** caller stopped speaking (endpoint) -> first LLM token */
  llmMs: number;
  /** caller stopped speaking -> first audio byte sent to caller */
  totalMs: number;
}

export const calls = pgTable(
  "calls",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id").references(() => agents.id, { onDelete: "set null" }),
    direction: callDirectionEnum("direction").notNull(),
    status: callStatusEnum("status").notNull().default("ringing"),
    providerCallId: text("provider_call_id"),
    fromNumber: text("from_number"),
    toNumber: text("to_number"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    durationSec: integer("duration_sec").notNull().default(0),
    recordingKey: text("recording_key"),
    transcript: jsonb("transcript").$type<TranscriptTurn[]>().notNull().default([]),
    turnLatencies: jsonb("turn_latencies").$type<TurnLatency[]>().notNull().default([]),
    p50LatencyMs: integer("p50_latency_ms"),
    p95LatencyMs: integer("p95_latency_ms"),
    analysisStatus: analysisStatusEnum("analysis_status").notNull().default("pending"),
    summary: text("summary"),
    intent: text("intent"),
    sentiment: text("sentiment"),
    leadScore: integer("lead_score"),
    detectedLanguage: text("detected_language"),
    followUps: jsonb("follow_ups").$type<{ task: string; dueInDays: number }[]>().notNull().default([]),
    llmCostUsd: real("llm_cost_usd").notNull().default(0),
  },
  (t) => [
    index("calls_business_idx").on(t.businessId, t.startedAt),
    uniqueIndex("calls_provider_idx").on(t.providerCallId),
  ],
);

export const appointments = pgTable(
  "appointments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id").references(() => agents.id, { onDelete: "set null" }),
    callId: uuid("call_id").references(() => calls.id, { onDelete: "set null" }),
    customerName: text("customer_name").notNull(),
    customerPhone: text("customer_phone").notNull(),
    service: text("service").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    googleEventId: text("google_event_id"),
    status: appointmentStatusEnum("status").notNull().default("booked"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("appointments_business_idx").on(t.businessId, t.startsAt)],
);

export const usageLedger = pgTable(
  "usage_ledger",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    deltaSeconds: integer("delta_seconds").notNull(),
    reason: text("reason").notNull(),
    callId: uuid("call_id"),
    externalRef: text("external_ref"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("usage_ledger_ref_idx").on(t.externalRef)],
);

export const webhookDeliveries = pgTable("webhook_deliveries", {
  id: uuid("id").primaryKey().defaultRandom(),
  businessId: uuid("business_id")
    .notNull()
    .references(() => businesses.id, { onDelete: "cascade" }),
  event: text("event").notNull(),
  payload: jsonb("payload").notNull(),
  status: text("status").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  responseCode: integer("response_code"),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export type Business = typeof businesses.$inferSelect;
export type Agent = typeof agents.$inferSelect;
export type Call = typeof calls.$inferSelect;
