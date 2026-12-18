import { z } from "zod";

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  API_PORT: z.coerce.number().default(4100),
  VOICE_PORT: z.coerce.number().default(4200),
  WEB_ORIGIN: z.string().default("http://localhost:3100"),
  API_PUBLIC_URL: z.string().default("http://localhost:4100"),
  VOICE_PUBLIC_URL: z.string().default("http://localhost:4200"),
  JWT_SECRET: z.string().min(16).default("dev-only-secret-change-me"),
  ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-f]{64}$/i, "ENCRYPTION_KEY must be 32 bytes of hex")
    .default("0".repeat(64)),

  DATABASE_URL: z.string().default("postgres://vaani:vaani@localhost:5433/vaani"),
  REDIS_URL: z.string().default("redis://localhost:6380"),

  LIVE_MODEL: z.string().default("claude-haiku-5-5"),
  ANALYSIS_MODEL: z.string().default("claude-opus-5-5"),

  STT_PROVIDER: z.enum(["deepgram"]).default("deepgram"),
  DEEPGRAM_API_KEY: z.string().optional(),
  TTS_PROVIDER: z.enum(["elevenlabs", "sarvam"]).default("elevenlabs"),
  ELEVENLABS_API_KEY: z.string().optional(),
  ELEVENLABS_MODEL: z.string().default("eleven_flash_v2_5"),
  ELEVENLABS_DEFAULT_VOICE: z.string().default("21m00Tcm4TlvDq8ikWAM"),
  SARVAM_API_KEY: z.string().optional(),

  VOYAGE_API_KEY: z.string().optional(),
  EMBEDDING_MODEL: z.string().default("voyage-3"),

  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_SKIP_SIGNATURE: z
    .string()
    .optional()
    .transform((v) => v === "true"),

  MAX_CONCURRENT_CALLS: z.coerce.number().default(50),
  DRAIN_TIMEOUT_SECONDS: z.coerce.number().default(900),

  S3_BUCKET: z.string().optional(),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default("ap-south-1"),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),

  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  WHATSAPP_GRAPH_VERSION: z.string().default("v21.0"),

  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  FREE_SIGNUP_MINUTES: z.coerce.number().default(30),
});

export type Env = z.infer<typeof EnvSchema>;

function load(): Env {
  const raw = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined && v !== ""));
  const parsed = EnvSchema.safeParse(raw);
  if (!parsed.success) {
    console.error("Invalid environment:", parsed.error.flatten().fieldErrors);
    process.exit(1);
  }
  return parsed.data;
}

export const env = load();
export const isProd = env.NODE_ENV === "production";
