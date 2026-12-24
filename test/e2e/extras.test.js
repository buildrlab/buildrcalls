'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { SPEECH, servers, tempDir, launch, until } = require('./harness');
let web, dir, run;
before(async () => {
  web = await servers({ reply: () => '' }); dir = tempDir();
  run = await launch(dir, web.base, { version: 2, timezone: 'Europe/Dublin', calls: [], series: [], feeds: [], prefs: { keepAwake: false, notifications: false } });
});
after(async () => { await run?.app.close().catch(() => {}); web?.server.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });

test('“Test a call” proves picture and sound, and leaves nothing behind', async () => {
  const { page, user, service } = run;
  await page.getByRole('navigation').getByRole('button', { name: 'Settings' }).click(); await page.getByRole('button', { name: 'Test a call' }).click();
  await page.locator('.item', { hasText: 'Working. Calls that open in BuildrCalls will record with picture and sound.' }).waitFor({ timeout: 20000 });
  assert.deepEqual(fs.readdirSync(path.join(user, 'in-progress')), []); assert.equal(await service(s => s.data.calls.length), 0);
});
test('slides are kept beside the recording and jump to their moment', async () => {
  const { page, service } = run;
  await service((s, c) => { s.data.calls.push(c); s.changed(); }, { id: 'deck', title: 'Deck', platform: 'Test', url: `${web.base}/slides`, start: new Date(Date.now() - 1000).toISOString(), duration: 60, capture: 'window', status: 'scheduled' });
  await until(() => service(s => s.recorder.status().deck?.seconds > 24), 45000, 'three slides, then the first again'); await service(s => s.recorder.stop('deck'));
  const call = await until(() => service(s => s.call('deck').status === 'complete' && s.call('deck')), 20000, 'the recording');
  assert.equal(call.slides.length, 3, `slides at ${call.slides}`); assert.ok(fs.existsSync(path.join(path.dirname(call.file), path.basename(call.file, '.webm') + ' slides', `${call.slides[1]}.jpg`)));
  // The page is already open when the transcript arrives, and the captions have to appear on it.
  await page.getByRole('button', { name: 'Library' }).click(); await page.locator('.item.recording', { hasText: 'Deck' }).click();
  await service(s => s.useTranscript(s.call('deck'), { segments: [{ start: 1, end: 3, text: 'Welcome to pricing.' }] }));
  await page.getByRole('tab', { name: 'Slides' }).click();
  await page.locator('.slides').scrollIntoViewIfNeeded();
  await until(() => page.evaluate(() => { const i = [...document.querySelectorAll('.slides img')]; return i.length === 3 && i.every(x => x.naturalWidth > 600); }), 8000, 'the pictures');
  await page.locator('.slides button').nth(2).click(); await until(() => page.evaluate(() => document.querySelector('video').currentTime), 5000, 'the jump'); assert.ok(await page.evaluate(() => document.querySelector('video').currentTime) >= call.slides[2] - 1);
  await until(() => page.evaluate(() => document.querySelector('video').textTracks.length === 1), 5000, 'the captions');
  const words = await page.evaluate(async () => { const t = document.querySelector('video').textTracks[0]; t.mode = 'showing'; for (let i = 0; i < 40 && !t.cues?.length; i++) await new Promise(r => setTimeout(r, 100)); return t.cues[0].text; }); assert.equal(words, 'Welcome to pricing.');
});
test('old videos go to the bin only when asked, and only once transcribed', async () => {
  const { page, service } = run, binned = () => service(async s => { const real = s.binFile; const gone = []; s.binFile = async f => { gone.push(f); }; await s.prune(); s.binFile = real; return gone; });
  await service(s => { const c = s.call('deck'); c.recordedAt = new Date(Date.now() - 40 * 86400000).toISOString(); });
  assert.deepEqual(await binned(), []); await service(s => s.setPref('keepVideoDays', 30));
  await service(s => s.updateCall('deck', { keep: true })); assert.deepEqual(await binned(), []); await service(s => s.updateCall('deck', { keep: false }));
  assert.equal((await binned()).length, 1); await page.getByText('The video went to the bin').waitFor(); await page.getByRole('tab', { name: 'Transcript' }).click(); await page.getByText('Welcome to pricing.').waitFor();
});
test('dropped files join the library once', async () => {
  assert.equal((await run.service((s, f) => s.api().addPaths([f, f + '.txt']), SPEECH)).length, 1); assert.equal((await run.service((s, f) => s.api().addPaths([f]), SPEECH)).length, 0);
  assert.deepEqual(run.problems, []);
});
