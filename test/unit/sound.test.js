'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Downsampler, SPEECH_RATE } = require('../../src/recorder/sound');
const tone = (rate, hz, seconds = 1) => Float32Array.from({ length: rate * seconds }, (_, i) => 0.5 * Math.sin(2 * Math.PI * hz * i / rate));
const loudness = v => Math.sqrt(v.reduce((s, x) => s + x * x, 0) / v.length);
function run(rate, samples, size) { const down = new Downsampler(rate), out = []; for (let i = 0; i < samples.length; i += size) out.push(...down.push(samples.subarray(i, i + size))); return out; }

test('sound is brought down to the speech rate without changing pitch, level or length, however it is cut up', () => {
  for (const rate of [44100, 48000, 16000]) {
    const whole = run(rate, tone(rate, 1000), rate), pieces = run(rate, tone(rate, 1000), 441);
    assert.ok(Math.abs(whole.length - SPEECH_RATE) < 30, `${rate}: ${whole.length}`);
    assert.ok(Math.abs(pieces.length - whole.length) <= 1); assert.ok(pieces.slice(0, 15900).every((v, i) => Math.abs(v - whole[i]) < 1e-4), `${rate}: joins are seamless`);
    const middle = whole.slice(100, 15700), part = f => middle.reduce((t, v, i) => t + v * f(2 * Math.PI * 1000 * i / SPEECH_RATE), 0) * 2 / middle.length;
    assert.ok(Math.abs(Math.hypot(part(Math.sin), part(Math.cos)) - 0.5) < 0.01, `${rate}: the note is as loud as before`);
    assert.ok(Math.abs(loudness(middle) - 0.5 / Math.SQRT2) < 0.005, `${rate}: and nothing was added to it`);
  }
});
test('sound too high for the speech rate is taken out, not folded into the voice', () => {
  assert.ok(loudness(run(48000, tone(48000, 11000), 480).slice(100)) < 0.005);
});
