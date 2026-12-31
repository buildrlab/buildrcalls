'use strict';
// 16 kHz mono 16-bit sound, written while a call records. It is what the transcriber reads, so no other program is
// needed to pull the sound out of the video. The length is worked out from the file, so a crash loses nothing.
const fs = require('node:fs');
const RATE = 16000, HEADER = 44, BYTES_PER_SECOND = RATE * 2;

function header(dataBytes) {
  const b = Buffer.alloc(HEADER);
  b.write('RIFF', 0); b.writeUInt32LE(Math.min(0xffffffff, 36 + dataBytes), 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(RATE, 24); b.writeUInt32LE(BYTES_PER_SECOND, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(Math.min(0xffffffff, dataBytes), 40);
  return b;
}
async function finishWav(file) {
  const handle = await fs.promises.open(file, 'r+');
  try { const { size } = await handle.stat(); await handle.write(header(Math.max(0, size - HEADER)), 0, HEADER, 0); }
  finally { await handle.close(); }
}
function rms(buffer) {
  const n = Math.floor(buffer.length / 2);
  if (!n) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) { const v = buffer.readInt16LE(i * 2) / 32768; sum += v * v; }
  return Math.sqrt(sum / n);
}
// Yields { start, seconds, pcm } pieces of about `target` seconds, cut at the quietest moment near the end of each so
// that words are not split.
async function* pieces(file, target = 300, search = 20) {
  const handle = await fs.promises.open(file, 'r');
  try {
    const total = Math.floor(((await handle.stat()).size - HEADER) / 2) * 2;
    for (let at = 0; at < total;) {
      let length = Math.min(total - at, target * BYTES_PER_SECOND);
      const pcm = Buffer.alloc(length);
      await handle.read(pcm, 0, length, HEADER + at);
      if (at + length < total) {
        const step = BYTES_PER_SECOND / 4; let quietest = Infinity, cut = length;
        for (let p = length - search * BYTES_PER_SECOND; p + step <= length; p += step) {
          if (p <= 0) continue;
          const level = rms(pcm.subarray(p, p + step));
          if (level < quietest) { quietest = level; cut = p + step / 2; }
        }
        length = Math.floor(cut / 2) * 2;
      }
      yield { start: at / BYTES_PER_SECOND, seconds: length / BYTES_PER_SECOND, total: total / BYTES_PER_SECOND, pcm: pcm.subarray(0, length) };
      at += length;
    }
  } finally { await handle.close(); }
}
// The stretches with nothing to hear, as [start, end] in seconds. `shortest` is how long one has to last to count.
async function quietParts(file, { level = 0.004, shortest = 4 } = {}) {
  const handle = await fs.promises.open(file, 'r'), step = BYTES_PER_SECOND / 4, chunk = Buffer.alloc(step * 240), parts = [];
  try {
    const total = Math.floor(((await handle.stat()).size - HEADER) / 2) * 2; let since = null;
    const close = end => { if (since !== null && end - since >= shortest) parts.push([Math.round(since * 100) / 100, Math.round(end * 100) / 100]); since = null; };
    for (let at = 0; at < total;) {
      const { bytesRead } = await handle.read(chunk, 0, Math.min(chunk.length, total - at), HEADER + at);
      if (!bytesRead) break;
      for (let p = 0; p < bytesRead; p += step) { const time = (at + p) / BYTES_PER_SECOND; if (rms(chunk.subarray(p, Math.min(bytesRead, p + step))) > level) close(time); else since ??= time; }
      at += bytesRead;
    }
    close(total / BYTES_PER_SECOND); return parts;
  } finally { await handle.close(); }
}
// Copies the sound recorded so far, from `from` seconds on, while more is still being written. Returns its length.
async function copySoFar(file, target, from = 0) {
  const input = await fs.promises.open(file, 'r'), output = await fs.promises.open(target, 'w');
  try {
    const start = HEADER + Math.floor(from * RATE) * 2, length = Math.max(0, Math.floor(((await input.stat()).size - start) / 2) * 2), buffer = Buffer.alloc(1 << 20);
    await output.write(header(length));
    for (let at = 0; at < length;) { const { bytesRead } = await input.read(buffer, 0, Math.min(buffer.length, length - at), start + at); if (!bytesRead) break; await output.write(buffer, 0, bytesRead); at += bytesRead; }
    return length / BYTES_PER_SECOND;
  } finally { await input.close(); await output.close(); }
}
module.exports = { RATE, HEADER, header, finishWav, rms, pieces, quietParts, copySoFar };
