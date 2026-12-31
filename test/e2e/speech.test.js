'use strict';
// Real speech recognition, from a call and from an added file. It needs the 672 MB speech model, so it runs only
// when asked: BUILDRCALLS_SPEECH=download fetches the model through the app, or give the folder of one you have.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { SPEECH, servers, tempDir, launch, until } = require('./harness');
const from = process.env.BUILDRCALLS_SPEECH;
let web, dir, run;

before(async () => {
  if (!from) return;
  web = await servers({ reply: () => '' }); dir = tempDir();
  run = await launch(dir, web.base, { version: 2, timezone: 'Europe/Dublin', calls: [], series: [], feeds: [], prefs: { keepAwake: false, notifications: false, autoTranscribe: true } });
});
after(async () => { if (!from) return; await run?.app.close().catch(() => {}); web?.server.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
const heard = async id => {
  await until(() => run.service((s, id) => s.call(id).transcribed, id), 120000, 'the transcript');
  const { transcript } = await run.service((s, id) => s.details(id), id);
  const text = transcript.segments.map(s => s.text).join(' ').toLowerCase();
  assert.match(text, /ask not what your country can do for you/);
  const last = transcript.segments.at(-1); assert.ok(last.end > 6 && last.end < 20, `the last words are at ${last.end} s`);
};

test('the speech model is ready', { skip: !from }, async () => {
  if (from === 'download') await run.service(s => s.downloadModel());
  else fs.cpSync(from, await run.service(s => s.speech.dir), { recursive: true });
  assert.ok(await run.service(s => s.speech.ready()));
});
test('a recorded call is transcribed by itself', { skip: !from }, async () => {
  await run.service((s, c) => { s.data.calls.push(c); s.changed(); }, { id: 'talk', title: 'Talk', platform: 'Test', url: `${web.base}/speech`, start: new Date(Date.now() - 1000).toISOString(), duration: 60, capture: 'window', status: 'scheduled' });
  await until(() => run.service(s => s.recorder.status().talk?.seconds > 13), 40000, 'thirteen seconds of sound');
  // Someone who joins late can read what has been said while the call is still recording.
  const soFar = await run.service(s => s.catchUp({ id: 'talk', token: '' })); assert.match(soFar.segments.map(s => s.text).join(' '), /country/i); assert.ok(await run.service(s => s.recorder.status().talk), 'still recording');
  await run.service(s => s.recorder.stop('talk'));
  await heard('talk');
});
test('an added file is transcribed', { skip: !from }, async () => {
  const [id] = await run.service((s, f) => s.addFiles([f]), SPEECH);
  await heard(id);
});
