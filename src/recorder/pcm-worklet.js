// Passes on mono 16-bit sound in quarter-second blocks, with how loud each block was.
registerProcessor('pcm', class extends AudioWorkletProcessor {
  constructor() { super(); this.block = new Int16Array(4000); this.filled = 0; this.sum = 0; }
  process([input]) {
    const samples = input[0], count = samples ? samples.length : 128;
    for (let i = 0; i < count; i++) {
      const v = samples ? Math.max(-1, Math.min(1, samples[i])) : 0;
      this.block[this.filled++] = v * 32767; this.sum += v * v;
      if (this.filled === this.block.length) {
        const pcm = this.block.buffer; this.port.postMessage({ pcm, level: Math.sqrt(this.sum / this.filled) }, [pcm]);
        this.block = new Int16Array(4000); this.filled = 0; this.sum = 0;
      }
    }
    return true;
  }
});
