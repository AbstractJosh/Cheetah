// Mixes to mono and hands over 20 ms blocks of 16-bit samples at 16 kHz.
class Pcm extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Int16Array(320);
    this.filled = 0;
  }

  process([input]) {
    const frames = input[0]?.length ?? 128; // no input means nothing is playing: that is silence, not a gap
    for (let i = 0; i < frames; i++) {
      let sample = 0;
      for (const channel of input) sample += channel[i] / input.length;
      this.block[this.filled++] = Math.max(-1, Math.min(1, sample)) * 32767;
      if (this.filled === this.block.length) {
        this.port.postMessage(this.block.buffer, [this.block.buffer]);
        this.block = new Int16Array(320);
        this.filled = 0;
      }
    }
    return true;
  }
}
registerProcessor('pcm', Pcm);
