/**
 * Audio helpers. Telephony uses 8 kHz G.711 µ-law; browsers send 16 kHz
 * 16-bit PCM. Everything is converted at the edges so the pipeline only
 * deals with two formats.
 */
export type AudioFormat = "mulaw8k" | "pcm16k";

const BIAS = 0x84;
const CLIP = 32635;

const MULAW_DECODE = new Int16Array(256);
for (let i = 0; i < 256; i++) {
  const u = ~i & 0xff;
  const sign = u & 0x80;
  const exponent = (u >> 4) & 0x07;
  const mantissa = u & 0x0f;
  let sample = (((mantissa << 3) + BIAS) << exponent) - BIAS;
  MULAW_DECODE[i] = sign ? -sample : sample;
}

export function mulawToPcm16(mulaw: Buffer): Int16Array {
  const out = new Int16Array(mulaw.length);
  for (let i = 0; i < mulaw.length; i++) out[i] = MULAW_DECODE[mulaw[i]!]!;
  return out;
}

function encodeSample(sample: number): number {
  let s = Math.max(-CLIP, Math.min(CLIP, sample));
  const sign = s < 0 ? 0x80 : 0;
  if (s < 0) s = -s;
  s += BIAS;
  let exponent = 7;
  for (let mask = 0x4000; (s & mask) === 0 && exponent > 0; mask >>= 1) exponent--;
  const mantissa = (s >> (exponent + 3)) & 0x0f;
  return ~(sign | (exponent << 4) | mantissa) & 0xff;
}

export function pcm16ToMulaw(pcm: Int16Array): Buffer {
  const out = Buffer.alloc(pcm.length);
  for (let i = 0; i < pcm.length; i++) out[i] = encodeSample(pcm[i]!);
  return out;
}

export function bufferToInt16(buf: Buffer): Int16Array {
  const copy = Buffer.from(buf); // ensure alignment
  return new Int16Array(copy.buffer, copy.byteOffset, Math.floor(copy.byteLength / 2));
}

export function int16ToBuffer(pcm: Int16Array): Buffer {
  return Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
}

/** Linear-interpolation resampler (good enough for speech at 8/16 kHz). */
export function resample(pcm: Int16Array, from: number, to: number): Int16Array {
  if (from === to) return pcm;
  const ratio = from / to;
  const length = Math.floor(pcm.length / ratio);
  const out = new Int16Array(length);
  for (let i = 0; i < length; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = pcm[idx] ?? 0;
    const b = pcm[idx + 1] ?? a;
    out[i] = Math.round(a + (b - a) * frac);
  }
  return out;
}

/** Root-mean-square energy, normalised to 0..1. Used as a cheap local VAD. */
export function rms(pcm: Int16Array): number {
  if (pcm.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < pcm.length; i++) sum += pcm[i]! * pcm[i]!;
  return Math.sqrt(sum / pcm.length) / 32768;
}

/** Convert any input chunk to 8 kHz PCM16 (the recording format). */
export function toPcm8k(chunk: Buffer, format: AudioFormat): Int16Array {
  return format === "mulaw8k" ? mulawToPcm16(chunk) : resample(bufferToInt16(chunk), 16000, 8000);
}

/** Convert 8 kHz PCM16 (e.g. a human operator's mic) to a transport's format. */
export function fromPcm8k(pcm: Int16Array, format: AudioFormat): Buffer {
  return format === "mulaw8k" ? pcm16ToMulaw(pcm) : int16ToBuffer(resample(pcm, 8000, 16000));
}

export function samplesPerSecond(format: AudioFormat): number {
  return format === "mulaw8k" ? 8000 : 16000;
}

/** Duration of a chunk in ms for the given format. */
export function chunkDurationMs(chunk: Buffer, format: AudioFormat): number {
  return format === "mulaw8k" ? chunk.length / 8 : chunk.length / 2 / 16;
}

/** Build a WAV file from interleaved or mono PCM16 samples. */
export function encodeWav(samples: Int16Array, sampleRate: number, channels: number): Buffer {
  const dataSize = samples.length * 2;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * 2, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(dataSize, 40);
  return Buffer.concat([header, int16ToBuffer(samples)]);
}

/** Strip a canonical WAV header and return its PCM16 payload. */
export function wavToPcm16(wav: Buffer): { pcm: Int16Array; sampleRate: number } {
  const sampleRate = wav.readUInt32LE(24);
  let offset = 12;
  while (offset < wav.length - 8) {
    const id = wav.toString("ascii", offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    if (id === "data") return { pcm: bufferToInt16(wav.subarray(offset + 8, offset + 8 + size)), sampleRate };
    offset += 8 + size;
  }
  return { pcm: new Int16Array(0), sampleRate };
}

/**
 * Two-track call recorder on a shared 8 kHz timeline. Caller audio arrives in
 * real time; agent audio arrives in bursts (TTS is faster than real time), so
 * it is placed at a playback cursor. A barge-in truncates queued agent audio.
 */
export class CallRecorder {
  private caller: Int16Array[] = [];
  private callerSamples = 0;
  private agent = new Map<number, Int16Array>();
  private agentCursor = 0;
  private readonly maxSamples = 8000 * 60 * 60; // 1 hour cap

  addCaller(pcm8k: Int16Array) {
    if (this.callerSamples > this.maxSamples) return;
    this.caller.push(pcm8k);
    this.callerSamples += pcm8k.length;
  }

  addAgent(pcm8k: Int16Array) {
    this.agentCursor = Math.max(this.agentCursor, this.callerSamples);
    this.agent.set(this.agentCursor, pcm8k);
    this.agentCursor += pcm8k.length;
  }

  /** Drop agent audio that had not been played yet (barge-in). */
  truncateAgent() {
    const now = this.callerSamples;
    for (const [start, chunk] of this.agent) {
      if (start >= now) this.agent.delete(start);
      else if (start + chunk.length > now) this.agent.set(start, chunk.subarray(0, now - start));
    }
    this.agentCursor = now;
  }

  toWav(): Buffer {
    let agentEnd = 0;
    for (const [start, c] of this.agent) agentEnd = Math.max(agentEnd, start + c.length);
    const total = Math.min(Math.max(this.callerSamples, agentEnd), this.maxSamples);
    const stereo = new Int16Array(total * 2);
    let pos = 0;
    for (const c of this.caller) {
      for (let i = 0; i < c.length && pos < total; i++, pos++) stereo[pos * 2] = c[i]!;
    }
    for (const [start, c] of this.agent) {
      for (let i = 0; i < c.length && start + i < total; i++) stereo[(start + i) * 2 + 1] = c[i]!;
    }
    return encodeWav(stereo, 8000, 2);
  }
}
