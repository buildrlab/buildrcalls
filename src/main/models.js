'use strict';
// The speech model: NVIDIA's Parakeet TDT 0.6B v3 (CC BY 4.0), as prepared for sherpa-onnx. It understands English and
// 24 other European languages, and is downloaded once, on request. Version and checksums are fixed here.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const SOURCE = 'https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/resolve/47ae16ffe8296c615b38407145d645adf5f9e8c0/';
const FILES = [
  { name: 'tokens.txt', bytes: 93939, sha256: 'd58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d' },
  { name: 'joiner.int8.onnx', bytes: 6355277, sha256: 'cbd02f3696e9944970111fb439d9c3fd365a80374565f13f2b9c7007d253fc98' },
  { name: 'decoder.int8.onnx', bytes: 11845274, sha256: '0222a86147299d4dee90edf95b6d13827edb42ad8b7c9cf0b2582f030937c0b5' },
  { name: 'encoder.int8.onnx', bytes: 653312901, sha256: '269c3819b33395c9a85b68afa6378d76cb52ccb2f38cb9e657285c23e0a1ebe8' }
];

class SpeechModel {
  constructor({ dir, fetch, onProgress = () => {}, files = FILES }) {
    this.dir = path.join(dir, 'parakeet-tdt-0.6b-v3-int8'); this.fetch = fetch; this.onProgress = onProgress; this.files = files;
    this.total = files.reduce((n, f) => n + f.bytes, 0); this.abort = null;
  }
  // A file gets its final name only once its checksum is right.
  ready() { return this.files.every(f => fs.existsSync(path.join(this.dir, f.name))); }
  status() { return { installed: this.ready(), megabytes: Math.round(this.total / 1e6) }; }
  cancel() { this.abort?.abort(); }
  // Carries on from where an earlier attempt stopped.
  async download() {
    if (this.abort) throw Error('The speech model is already downloading.');
    const abort = this.abort = new AbortController(); let before = 0;
    try {
      await fs.promises.mkdir(this.dir, { recursive: true });
      for (const file of this.files) {
        if (!fs.existsSync(path.join(this.dir, file.name))) await this.fetchFile(file, before, abort.signal);
        before += file.bytes;
      }
    } catch (error) { if (abort.signal.aborted) throw Error('Download stopped.'); throw error; }
    finally { this.abort = null; }
  }
  async fetchFile({ name, bytes, sha256 }, before, signal) {
    const target = path.join(this.dir, name), part = target + '.part';
    let have = await fs.promises.stat(part).then(s => s.size, () => 0);
    if (have > bytes) { await fs.promises.rm(part, { force: true }); have = 0; }
    if (have < bytes) {
      const response = await this.fetch(SOURCE + name, { headers: have ? { Range: `bytes=${have}-` } : {}, signal });
      if (!response.ok) throw Error(`The speech model could not be downloaded (error ${response.status}).`);
      if (response.status !== 206) have = 0;
      const out = await fs.promises.open(part, have ? 'a' : 'w');
      try {
        let reported = 0;
        for await (const chunk of response.body) {
          await out.write(chunk); have += chunk.length;
          if (Date.now() - reported > 300) { reported = Date.now(); this.onProgress({ done: before + have, total: this.total }); }
        }
      } finally { await out.close(); }
      if (have < bytes) throw Error('The download stopped early. Try again and it will carry on from where it stopped.');
    }
    const hash = createHash('sha256');
    for await (const chunk of fs.createReadStream(part, { highWaterMark: 1 << 20, signal })) hash.update(chunk);
    if (hash.digest('hex') !== sha256) { await fs.promises.rm(part, { force: true }); throw Error('The speech model was damaged on the way. Please download it again.'); }
    await fs.promises.rename(part, target);
  }
  async remove() { await fs.promises.rm(this.dir, { recursive: true, force: true }); }
}
module.exports = { FILES, SpeechModel };
