/**
 * Splits streamed LLM text into speakable chunks. Sending whole sentences to
 * TTS gives natural prosody; the first chunk is released early (at a comma)
 * to cut time-to-first-audio.
 */
export class SentenceChunker {
  private buffer = "";
  private emitted = 0;

  push(delta: string): string[] {
    this.buffer += delta;
    const out: string[] = [];
    for (;;) {
      const match = /[.!?।]+["')\]]?\s/.exec(this.buffer);
      if (match) {
        const end = match.index + match[0].length;
        out.push(this.buffer.slice(0, end).trim());
        this.buffer = this.buffer.slice(end);
        continue;
      }
      // Release a long clause early, especially for the first chunk.
      const first = this.emitted + out.length === 0;
      if (this.buffer.length > (first ? 40 : 140)) {
        const comma = first ? this.buffer.indexOf(", ") : this.buffer.lastIndexOf(", ");
        if (comma > (first ? 3 : 15)) {
          out.push(this.buffer.slice(0, comma + 1).trim());
          this.buffer = this.buffer.slice(comma + 2);
          continue;
        }
      }
      break;
    }
    this.emitted += out.length;
    return out.filter(Boolean);
  }

  flush(): string | null {
    const rest = this.buffer.trim();
    this.buffer = "";
    return rest || null;
  }
}
