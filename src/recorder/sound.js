'use strict';
// Reads a call's sound straight from the capture, for the transcript. Going through an audio device's clock instead
// can leave short gaps when the computer is busy; here late sound waits its turn and nothing is skipped.
const SPEECH_RATE = 16000, BLOCK = 4000, PHASES = 160, STALL = 0.25;
// Turns sound of any rate into the 16,000 samples a second that the speech model hears, a piece at a time.
class Downsampler {
  constructor(rate) {
    this.step = rate / SPEECH_RATE; this.half = Math.ceil(10 * Math.max(1, this.step)); this.at = this.half; this.rest = new Float32Array(this.half * 2);
    const cutoff = 0.92 / Math.max(1, this.step), length = this.half * 2;
    this.kernels = Array.from({ length: PHASES + 1 }, (_, phase) => {
      const kernel = new Float32Array(length); let sum = 0;
      for (let i = 0; i < length; i++) {
        const x = i - this.half + 1 - phase / PHASES, angle = Math.PI * x * cutoff;
        sum += kernel[i] = (x ? Math.sin(angle) / angle : 1) * (Math.abs(x) < this.half ? 0.5 + 0.5 * Math.cos(Math.PI * x / this.half) : 0);
      }
      return kernel.map(v => v / sum);
    });
  }
  push(samples) {
    const all = new Float32Array(this.rest.length + samples.length), out = [];
    all.set(this.rest); all.set(samples, this.rest.length);
    for (; Math.floor(this.at) + this.half < all.length; this.at += this.step) {
      const whole = Math.floor(this.at), kernel = this.kernels[Math.round((this.at - whole) * PHASES)], from = whole - this.half + 1;
      let sum = 0; for (let i = 0; i < kernel.length; i++) sum += all[from + i] * kernel[i];
      out.push(sum);
    }
    const drop = Math.max(0, Math.min(all.length, Math.floor(this.at) - this.half));
    this.rest = all.slice(drop); this.at -= drop;
    return out;
  }
}
// Calls block(pcm, level) for every quarter of a second, until the track ends or the reader is cancelled.
function readSound(track, block) {
  const reader = new MediaStreamTrackProcessor({ track, maxBufferSize: 1000 }).readable.getReader();
  let down = null, rate = 0, next = 0, filled = 0, sum = 0, pcm = new Int16Array(BLOCK);
  const add = samples => {
    for (const raw of down.push(samples)) {
      const v = Math.max(-1, Math.min(1, raw)); pcm[filled++] = v * 32767; sum += v * v;
      if (filled === BLOCK) { block(pcm.buffer, Math.sqrt(sum / BLOCK)); pcm = new Int16Array(BLOCK); filled = 0; sum = 0; }
    }
  };
  const done = (async () => {
    for (;;) {
      const { value: data, done: over } = await reader.read();
      if (over) return;
      const { numberOfFrames: frames, numberOfChannels: channels, timestamp } = data, mono = new Float32Array(frames), one = new Float32Array(frames);
      if (data.sampleRate !== rate) { rate = data.sampleRate; down = new Downsampler(rate); next = timestamp; }
      for (let c = 0; c < channels; c++) { data.copyTo(one, { planeIndex: c, format: 'f32-planar' }); for (let i = 0; i < frames; i++) mono[i] += one[i] / channels; }
      data.close();
      // If the capture itself stood still, silence keeps the transcript in step with the video.
      for (let missing = (timestamp - next) / 1e6 > STALL ? Math.round((timestamp - next) / 1e6 * rate) : 0; missing > 0; missing -= rate) { const size = Math.min(missing, rate); add(new Float32Array(size)); next += size / rate * 1e6; }
      add(mono); next += frames / rate * 1e6;
    }
  })();
  return { done, stop: () => reader.cancel().catch(() => {}) };
}
if (typeof module !== 'undefined') module.exports = { Downsampler, SPEECH_RATE };
