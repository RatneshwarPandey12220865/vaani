import type { AudioFormat } from "../audio";

/**
 * One streaming synthesis session per agent reply. Text is pushed sentence by
 * sentence while the LLM is still generating; audio is emitted as soon as the
 * provider produces it. `cancel()` is called on barge-in.
 */
export interface TtsStream {
  push(text: string): void;
  end(): void;
  cancel(): void;
  onAudio(cb: (chunk: Buffer) => void): void;
  /** Resolves when all audio for the pushed text has been emitted (or on cancel). */
  done: Promise<void>;
}

export interface TtsProvider {
  open(opts: { voiceId?: string | null; language: string; format: AudioFormat }): TtsStream;
}
