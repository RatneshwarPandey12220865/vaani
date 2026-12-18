import { env } from "@vaani/core";
import { ElevenLabsTts } from "./elevenlabs";
import { SarvamTts } from "./sarvam";
import type { TtsProvider } from "./types";

export const tts: TtsProvider = env.TTS_PROVIDER === "sarvam" ? new SarvamTts() : new ElevenLabsTts();
export type { TtsProvider, TtsStream } from "./types";
