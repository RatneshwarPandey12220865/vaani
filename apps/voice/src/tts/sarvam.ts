import { env } from "@vaani/core";
import { type AudioFormat, fromPcm8k, int16ToBuffer, resample, wavToPcm16 } from "../audio";
import type { TtsProvider, TtsStream } from "./types";

/**
 * Sarvam AI (Bulbul) — natural Indian-language voices. Its REST API is not
 * streaming, so we synthesise sentence by sentence and emit each as soon as
 * it is ready, which still overlaps synthesis with LLM generation.
 */
export class SarvamTts implements TtsProvider {
  open(opts: { voiceId?: string | null; language: string; format: AudioFormat }): TtsStream {
    let listener: (chunk: Buffer) => void = () => undefined;
    let cancelled = false;
    let chain = Promise.resolve();
    let resolveDone!: () => void;
    const done = new Promise<void>((r) => (resolveDone = r));
    const languageCode = opts.language === "en" ? "en-IN" : "hi-IN";

    const synth = async (text: string) => {
      if (cancelled || !text.trim()) return;
      const res = await fetch("https://api.sarvam.ai/text-to-speech", {
        method: "POST",
        headers: { "api-subscription-key": env.SARVAM_API_KEY ?? "", "Content-Type": "application/json" },
        body: JSON.stringify({
          inputs: [text],
          target_language_code: languageCode,
          speaker: opts.voiceId || "anushka",
          model: "bulbul:v2",
          speech_sample_rate: 8000,
        }),
      });
      if (!res.ok || cancelled) return;
      const json = (await res.json()) as { audios: string[] };
      const { pcm, sampleRate } = wavToPcm16(Buffer.from(json.audios[0] ?? "", "base64"));
      const pcm8k = resample(pcm, sampleRate, 8000);
      const out = opts.format === "mulaw8k" ? fromPcm8k(pcm8k, "mulaw8k") : int16ToBuffer(resample(pcm8k, 8000, 16000));
      if (!cancelled) listener(out);
    };

    return {
      push(text) {
        chain = chain.then(() => synth(text)).catch(() => undefined);
      },
      end() {
        void chain.then(() => resolveDone());
      },
      cancel() {
        cancelled = true;
        resolveDone();
      },
      onAudio(cb) {
        listener = cb;
      },
      done,
    };
  }
}
