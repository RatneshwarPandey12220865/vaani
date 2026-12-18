import { describe, expect, it } from "vitest";
import { CallRecorder, mulawToPcm16, pcm16ToMulaw, resample, rms } from "./audio";
import { SentenceChunker } from "./agent/sentences";
import { zonedToUtc } from "./agent/time";

describe("µ-law codec", () => {
  it("round-trips speech-range samples within quantisation error", () => {
    const pcm = Int16Array.from([0, 100, -100, 1000, -1000, 8000, -8000, 30000, -30000]);
    const back = mulawToPcm16(pcm16ToMulaw(pcm));
    pcm.forEach((v, i) => expect(Math.abs(back[i]! - v)).toBeLessThanOrEqual(Math.max(16, Math.abs(v) * 0.07)));
  });
});

describe("resample", () => {
  it("halves sample count from 16k to 8k", () => {
    expect(resample(new Int16Array(320), 16000, 8000).length).toBe(160);
  });
  it("silence has zero energy", () => {
    expect(rms(new Int16Array(160))).toBe(0);
  });
});

describe("SentenceChunker", () => {
  it("emits complete sentences as they stream in", () => {
    const c = new SentenceChunker();
    expect(c.push("Namaste! Main aapki ")).toEqual(["Namaste!"]);
    expect(c.push("kya madad kar sakti hoon? ")).toEqual(["Main aapki kya madad kar sakti hoon?"]);
    expect(c.flush()).toBeNull();
  });
  it("splits on the Devanagari danda", () => {
    const c = new SentenceChunker();
    expect(c.push("आपका अपॉइंटमेंट बुक हो गया है। ")).toEqual(["आपका अपॉइंटमेंट बुक हो गया है।"]);
  });
  it("releases a long first clause early at a comma", () => {
    const c = new SentenceChunker();
    const out = c.push("Sure, I can check the available slots for tomorrow morning and evening for you");
    expect(out[0]).toBe("Sure,");
  });
});

describe("zonedToUtc", () => {
  it("converts IST local time to UTC", () => {
    expect(zonedToUtc("2026-03-05", "10:30", "Asia/Kolkata").toISOString()).toBe("2026-03-05T05:00:00.000Z");
  });
});

describe("CallRecorder", () => {
  it("produces a stereo WAV and truncates unplayed agent audio on barge-in", () => {
    const r = new CallRecorder();
    r.addCaller(new Int16Array(800));
    r.addAgent(new Int16Array(8000).fill(1000)); // 1s of agent audio queued
    r.addCaller(new Int16Array(800));
    r.truncateAgent();
    const wav = r.toWav();
    expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
    expect(wav.readUInt16LE(22)).toBe(2);
    // total = max(caller=1600, agent truncated to 1600) samples * 2 channels * 2 bytes + header
    expect(wav.length).toBe(44 + 1600 * 2 * 2);
  });
});
