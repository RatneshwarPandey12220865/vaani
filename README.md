# Vaani (वाणी)

AI phone agents for Indian small businesses. A Vaani agent answers the business's phone number in Hindi, English or Hinglish. It answers questions from the business's own price list and FAQs, books appointments into Google Calendar, confirms them on WhatsApp, and hands the call to a staff member when it should. Owners can watch calls live, listen in and take over from the AI. After each call they get a transcript, a recording and an analysis.

Built as a TypeScript monorepo: a real-time voice server, a REST API with background workers, and a Next.js dashboard.

## Features

- **Real-time voice pipeline.** Twilio Media Streams → Deepgram streaming STT (multilingual, with endpointing) → Claude (streaming, tool use) → ElevenLabs or Sarvam streaming TTS → back to the caller. Turns usually come in under a second.
- **Barge-in.** If the caller talks over the agent, playback stops right away (Twilio `clear`), the in-flight model request is aborted and the cut-off reply is marked in the transcript.
- **Code-switching.** The agent follows the caller between Hindi, English and Hinglish, and its filler phrases match the language.
- **Tools the owner switches on per agent.** Knowledge-base search (RAG over pgvector), availability checks (business hours plus Google Calendar free/busy), booking, cancellation, transfer to a human, WhatsApp confirmation, end call.
- **Live monitoring and takeover.** Live transcript, listen-in audio and one-click takeover, where the owner's microphone replaces the AI on the call, then hand-back.
- **Post-call analysis.** A worker runs Claude with structured outputs to extract the summary, intent, sentiment, lead score, language and follow-ups. The result goes to the dashboard and to a signed CRM webhook.
- **Browser test calls.** Talk to an agent from the dashboard before giving it a phone number.
- **Outbound calls.** Reminders and lead follow-ups.
- **Prepaid per-minute billing with Razorpay.** Billing is idempotent on the payment ID. The webhook is the source of truth.
- **Analytics.** Calls per day, intents, sentiment, transfer rate, hot leads, p50/p95 reply latency.

## Architecture

```
                 PSTN
                  │
              ┌───▼────┐  TwiML / Media Streams (µ-law 8 kHz over WebSocket)
              │ Twilio │───────────────────────────────┐
              └────────┘                               │
                                          ┌────────────▼─────────────┐
  Browser test call (PCM16 16 kHz) ──────►│  apps/voice  (N nodes)   │
  Live monitor (listen / takeover) ──────►│  CallSession per call:   │
                                          │  STT ─► Claude ─► TTS     │
                                          │  barge-in, recording,    │
                                          │  latency metrics         │
                                          └──┬──────────┬────────────┘
                     call registry, node     │          │ finish: recording → S3/disk,
                     heartbeats, pub/sub     │          │ charge minutes, enqueue analysis
                                          ┌──▼───┐   ┌──▼───────────────┐
                                          │Redis │   │ Postgres+pgvector│
                                          └──▲───┘   └──▲───────────────┘
                                             │          │
  Next.js dashboard ─── REST ──────────► apps/api ──────┘
  (apps/web)                             + BullMQ workers: analysis · KB ingest · webhooks
```

| Package | What it does |
| --- | --- |
| `packages/core` | Shared config, Drizzle schema and client, Redis keys, crypto (AES-256-GCM secrets, HMAC), voice tokens, storage, embeddings and KB search, Twilio, Calendar and WhatsApp clients, queues, billing |
| `apps/voice` | Fastify + WebSocket voice server: Twilio webhooks and media streams, browser calls, monitor sockets, capacity and draining |
| `apps/api` | Fastify REST API (auth, agents, knowledge base, calls, live, analytics, settings, billing) and BullMQ workers |
| `apps/web` | Next.js 15 dashboard: analytics, agent builder, test calls, live monitor, call reports, settings, billing |

## Design notes

**Latency budget.** The pipeline streams end to end. Deepgram endpointing (300 ms) marks the end of the caller's turn. The live model (`claude-haiku-5-5` at low effort) streams tokens. `SentenceChunker` hands the first clause to TTS as soon as it reaches a comma, so speech starts before the sentence is finished. TTS opens its socket when the turn starts. If the model goes straight to a tool call, the agent says a short filler ("Ek second, main check karti hoon") so the line never goes quiet. Every turn records `llmMs` and `totalMs` (caller stopped → first audio byte), and the dashboard shows p50/p95.

**Horizontal scaling.** A call is pinned to the voice node that accepted it. Each node heartbeats `{url, active, capacity, draining}` into Redis. When a node is full, its `/twilio/voice` webhook answers with a TwiML `<Redirect>` to a node with room. On SIGTERM a node stops taking calls, reports itself as draining and waits up to 15 minutes for live calls to finish. Monitor URLs point at the node that hosts the call.

**Barge-in.** While the agent is speaking, two or more words of caller speech trigger an interrupt: TTS stops, the transport clears its playback buffer, the model stream is aborted with an `AbortSignal`, and the agent's cut-off text is marked `interrupted` so the model knows what the caller actually heard.

**Recording.** Caller and agent audio go into a stereo WAV (caller left, agent right). If the agent is interrupted, its channel is truncated at the barge-in point so the recording matches what the caller heard.

**Billing.** Minutes are prepaid. Phone calls are charged per started minute when the call finishes. Browser test calls are free. Each grant has a unique external reference (`razorpay:<payment_id>`, `signup:<business_id>`), so a webhook arriving twice or a browser retry can never grant minutes twice.

**Secrets and webhooks.** Google refresh tokens and WhatsApp tokens are stored encrypted with AES-256-GCM. CRM webhooks are signed: `X-Vaani-Signature: sha256=HMAC(secret, "<timestamp>.<body>")`. Deliveries retry with backoff and are logged in `webhook_deliveries`.

**Models.** Live conversation uses `claude-haiku-5-5` for speed. Post-call analysis uses `claude-opus-5-5` with adaptive thinking and Zod structured outputs, and has server-side refusal fallbacks enabled (`fallbacks: "default"`). Both are configurable with `LIVE_MODEL` and `ANALYSIS_MODEL`.

## Getting started

Requirements: Node 20+, and Docker for Postgres (with pgvector) and Redis.

```bash
cp .env.example .env          # then fill in the keys you have
npm install
docker compose up -d postgres redis
npm run db:migrate

npm run dev:api               # http://localhost:4100
npm run dev:worker            # analysis, KB ingest and webhook workers
npm run dev:voice             # http://localhost:4200
npm run dev:web               # http://localhost:3100
```

Register at http://localhost:3100, create an agent, add a price list to its knowledge base and press **Start call** to talk to it in the browser.

To run the whole stack in containers: `docker compose up --build`.

### Accounts and keys you need to set up yourself

These steps need your own accounts, so they are not automated here:

| Service | Used for | Setting |
| --- | --- | --- |
| Anthropic | Live conversation and analysis | `ant auth login` locally, or `ANTHROPIC_API_KEY` |
| Deepgram | Streaming speech-to-text | `DEEPGRAM_API_KEY` |
| ElevenLabs or Sarvam | Text-to-speech | `ELEVENLABS_API_KEY` / `SARVAM_API_KEY`, `TTS_PROVIDER` |
| Voyage AI | Knowledge-base embeddings | `VOYAGE_API_KEY` |
| Twilio | Phone numbers | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`. Point each number's voice webhook at `https://<voice-host>/twilio/voice` and its status callback at `/twilio/status`. |
| Google Cloud | Calendar OAuth | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`; redirect URI `https://<api-host>/integrations/google/callback` |
| Meta WhatsApp Cloud API | Confirmations | Phone number ID and token, entered per business in Settings |
| Razorpay | Payments | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`; webhook URL `https://<api-host>/billing/razorpay-webhook` |
| S3-compatible storage (optional) | Recordings | `S3_*`. Without it, recordings are stored on local disk. |

For local phone testing, expose the voice server with a tunnel (ngrok or cloudflared) and set `VOICE_PUBLIC_URL` to the tunnel's URL.

## Scripts

```bash
npm run typecheck   # all workspaces
npm test            # vitest: audio codecs, sentence chunking, time zones, crypto, billing math, ...
npm run build       # bundles api/worker/voice with tsup, builds the Next.js app
npm run db:generate # new migration after a schema change
```

## License

MIT
