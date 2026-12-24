'use strict';
// The speech models. They are downloaded once, on request, from the whisper.cpp project's own Hugging Face page.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const SOURCE = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/';
const MODELS = [
  { id: 'base', file: 'ggml-base.bin', name: 'Quick', megabytes: 148, note: 'Fast on any computer. Misses some names and accents.' },
  { id: 'small', file: 'ggml-small.bin', name: 'Balanced', megabytes: 488, note: 'Good accuracy. A sensible choice for an Intel Mac or Windows.' },
  { id: 'turbo', file: 'ggml-large-v3-turbo-q5_0.bin', name: 'Most accurate', megabytes: 574, note: 'Best accuracy. Fast on a Mac with Apple silicon, slow elsewhere.' }
];
const MAGIC = Buffer.from('lmgg');
const recommended = (platform = process.platform, arch = process.arch) => platform === 'darwin' && arch === 'arm64' ? 'turbo' : 'small';
const get = id => { const m = MODELS.find(m => m.id === id); if (!m) throw Error('Unknown speech model'); return m; };

class ModelStore {
  constructor({ dir, fetch, onProgress = () => {} }) { this.dir = dir; this.fetch = fetch; this.onProgress = onProgress; this.current = null; }
  path(id) { return path.join(this.dir, get(id).file); }
  has(id) { return fs.existsSync(this.path(id)); }
  list() { return MODELS.map(({ id, name, megabytes, note }) => ({ id, name, megabytes, note, installed: this.has(id), recommended: id === recommended() })); }
  cancel() { this.current?.abort.abort(); }
  // Resumes a part-finished download, and checks the result against the checksum the server publishes.
  async download(id) {
    if (this.current) throw Error('A speech model is already downloading.');
    if (this.has(id)) return this.path(id);
    const model = get(id), target = this.path(id), part = target + '.part', abort = new AbortController();
    this.current = { id, abort };
    try {
      await fs.promises.mkdir(this.dir, { recursive: true });
      let have = await fs.promises.stat(part).then(s => s.size, () => 0);
      const head = await this.fetch(SOURCE + model.file, { method: 'HEAD', redirect: 'manual', signal: abort.signal }).catch(() => null);
      const sum = head?.headers.get('x-linked-etag')?.replace(/"/g, '');
      let response = await this.fetch(SOURCE + model.file, { headers: have ? { Range: `bytes=${have}-` } : {}, signal: abort.signal });
      if (response.status === 416) { await fs.promises.rm(part, { force: true }); have = 0; response = await this.fetch(SOURCE + model.file, { signal: abort.signal }); }
      if (!response.ok) throw Error(`The speech model could not be downloaded (error ${response.status}).`);
      if (response.status !== 206) have = 0;
      const total = have + Number(response.headers.get('content-length') || 0);
      const out = await fs.promises.open(part, have ? 'a' : 'w');
      try {
        let reported = 0;
        for await (const chunk of response.body) {
          await out.write(chunk); have += chunk.length;
          if (Date.now() - reported > 300) { reported = Date.now(); this.onProgress({ id, done: have, total }); }
        }
      } finally { await out.close(); }
      if (total && have < total) throw Error('The download stopped early. Try again and it will carry on from where it stopped.');
      const hash = createHash('sha256'); let magic = null;
      for await (const chunk of fs.createReadStream(part, { highWaterMark: 1 << 20 })) { magic ??= chunk.subarray(0, 4); hash.update(chunk); }
      if (!magic?.equals(MAGIC) || (/^[0-9a-f]{64}$/.test(sum || '') && hash.digest('hex') !== sum)) { await fs.promises.rm(part, { force: true }); throw Error('The speech model was damaged on the way. Please download it again.'); }
      await fs.promises.rename(part, target);
      return target;
    } catch (error) { if (abort.signal.aborted) throw Error('Download stopped.'); throw error; }
    finally { this.current = null; }
  }
  async remove(id) { await fs.promises.rm(this.path(id), { force: true }); }
}
module.exports = { MODELS, ModelStore, recommended };
