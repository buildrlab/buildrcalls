'use strict';
// Transcribes one recording at a time, in the order they were asked for.
const { utilityProcess } = require('electron');
const os = require('node:os');
const path = require('node:path');

class Transcriber {
  constructor({ onChange }) { this.queue = []; this.jobs = new Map(); this.onChange = onChange; this.child = null; }
  status() { return Object.fromEntries([...this.jobs].map(([id, j]) => [id, { waiting: j !== this.queue[0], progress: j.progress }])); }
  // prepare() returns { file, model } when the job's turn comes.
  // first: someone is waiting to read this one, so it goes ahead of any others that have not started.
  add(id, prepare, { first = false } = {}) {
    if (this.jobs.has(id)) return this.jobs.get(id).done;
    const job = { id, prepare, progress: 0 };
    job.done = new Promise((resolve, reject) => { job.resolve = resolve; job.reject = reject; });
    this.jobs.set(id, job); if (first && this.queue.length) this.queue.splice(1, 0, job); else this.queue.push(job);
    if (this.queue.length === 1) this.next(); else this.onChange();
    return job.done;
  }
  cancel(id) { const job = this.jobs.get(id); if (!job) return; job.cancelled = true; if (job === this.queue[0]) this.child?.kill(); else { this.queue = this.queue.filter(j => j !== job); this.jobs.delete(id); job.reject(Error('Transcription stopped.')); this.onChange(); } }
  async next() {
    const job = this.queue[0];
    if (!job) return;
    this.onChange();
    try { const work = await job.prepare(); if (job.cancelled) throw Error('Transcription stopped.'); job.resolve(await this.run(job, work)); }
    catch (error) { job.reject(error); }
    this.queue.shift(); this.jobs.delete(job.id); this.onChange(); this.next();
  }
  run(job, work) {
    return new Promise((resolve, reject) => {
      const child = this.child = utilityProcess.fork(path.join(__dirname, 'speech-worker.js'), [], { serviceName: 'BuildrCalls transcriber', stdio: 'ignore' });
      const end = (settle, value) => { this.child = null; settle(value); child.kill(); };
      child.on('message', m => {
        if (m.progress !== undefined) { job.progress = m.progress; this.onChange(); }
        else if (m.error) end(reject, Error(`Transcription failed: ${m.error}`)); else end(resolve, m.result);
      });
      child.on('exit', () => end(reject, Error(job.cancelled ? 'Transcription stopped.' : 'Transcription stopped unexpectedly. The computer may be short of memory. Close some apps and try again.')));
      // Leave some of the computer free, because another call may be recording.
      child.postMessage({ ...work, threads: Math.max(2, Math.min(8, Math.ceil(os.availableParallelism() / 2))) });
    });
  }
  stopAll() { this.child?.kill(); }
}
module.exports = { Transcriber };
