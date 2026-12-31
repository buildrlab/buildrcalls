'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { servers, tempDir, launch, until, crash } = require('./harness');
const SAID = [{ start: 0, end: 2, text: 'Is this on?' }, { start: 9, end: 11, text: 'Welcome everyone.' }, { start: 12, end: 14, text: 'Put your prices up.' }];
const WRITE_UP = { headline: 'Put prices up.', summary: 'Prices.', keyPoints: [{ text: 'Raise prices', at: '0:12' }], actions: [{ text: 'Raise one price', owner: 'You', due: 'Friday', at: '0:12' }], chapters: [{ title: 'Start', at: '0:00' }, { title: 'Prices', at: '0:12' }] };
let web, dir, run;
const call = (id, extra) => ({ id, title: `Call ${id}`, platform: 'Test', url: `${web.base}/call/440`, start: new Date().toISOString(), duration: 60, capture: 'window', status: 'scheduled', ...extra });
const add = c => run.service((s, c) => { s.data.calls.push(c); s.changed(); }, c);
const nav = name => run.page.getByRole('navigation').getByRole('button', { name }).click();
const length = () => run.page.evaluate(async () => { const v = document.querySelector('video'); while (v.readyState < 1) await new Promise(r => setTimeout(r, 50)); return v.duration; });

before(async () => {
  web = await servers({ reply: r => r.output_config?.format ? JSON.stringify(WRITE_UP) : 'They are on pricing now.\n• Raise prices' }); dir = tempDir();
  run = await launch(dir, web.base, { version: 2, timezone: 'Europe/Dublin', calls: [], series: [], feeds: [], prefs: { keepAwake: false, notifications: false, slides: false } });
  run.page.setDefaultTimeout(12000);
  // The tests must not open a browser, use a real speech model, or depend on this computer's power and disk.
  await run.service(s => {
    globalThis.opened = 0; const open = s.open.bind(s); s.open = async (c, o) => { if (c.capture === 'window') return open(c, o); globalThis.opened++; };
    globalThis.facts = {}; const facts = s.facts.bind(s); s.facts = async m => ({ ...await facts(m), screenAccess: 'granted', freeMb: 90000, online: true, onBattery: false, ...globalThis.facts });
    s.speech.ready = () => true; s.cachedKey = 'sk-ant-test'; s.prefs.autoTranscribe = false; s.changed();
  });
});
after(async () => { await run?.app.close().catch(() => {}); web?.server.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });

test('the next call is checked early, and what is wrong is shown until it is put right', async () => {
  await run.service(() => { globalThis.facts = { freeMb: 300 }; }); await add(call('later', { start: new Date(Date.now() + 10 * 60000).toISOString() }));
  await run.page.getByText('Only 300 MB of disk space is free').waitFor(); await run.service(() => { globalThis.facts = {}; });
  await run.page.getByText('Checked: this computer is ready to record it.').waitFor(); await run.service(s => s.removeCall('later'));
});
test('a call in another app waits for its own window, records only that, and carries on in the next one', async t => {
  await run.service(s => { globalThis.real = s.listWindows; s.listWindows = async () => [{ id: 'window:1:0', name: 'Inbox - Mail' }]; });
  await add(call('zoom', { capture: 'screen', windowOnly: true, platform: 'Zoom' }));
  await run.page.getByText('Waiting for you to join. Recording starts when').waitFor(); await new Promise(r => setTimeout(r, 1200));
  assert.deepEqual(await run.service(s => [s.call('zoom').status, s.recorder.live.size, globalThis.opened]), ['opening', 0, 1], 'the link is opened once and nothing is recorded');
  await run.page.getByRole('button', { name: 'Choose the window' }).click(); await run.page.getByRole('button', { name: 'Inbox - Mail' }).waitFor(); await run.page.getByRole('button', { name: 'Close' }).click();
  await run.service(s => { s.listWindows = globalThis.real; });
  // A real second app needs a window manager here, and on a Mac a permission that only a person can give.
  if (process.platform !== 'linux' || spawnSync('which', ['openbox']).status || spawnSync('which', ['xterm']).status) { t.diagnostic('waiting was checked, but not recording a real window'); await run.service(s => s.removeCall('zoom')); return; }
  const manager = spawn('openbox', { stdio: 'ignore' }), open = () => spawn('xterm', ['-title', 'Zoom Meeting', '-geometry', '60x20', '-e', 'sh', '-c', 'while :; do date +%N; sleep 0.1; done'], { stdio: 'ignore' }); await new Promise(r => setTimeout(r, 1000));
  let zoom = open();
  try {
    await until(() => run.service(s => s.recorder.status().zoom?.onlyWindow && s.recorder.live.get('zoom').bytes > 20000), 20000, 'the window to be recorded'); await new Promise(r => setTimeout(r, 4000)); zoom.kill();
    const done = await until(() => run.service(s => s.call('zoom').file && s.call('zoom')), 20000, 'the recording to end with its window'); assert.match(done.error, /window closed/);
    const rest = await run.service(s => s.data.calls.find(c => c.rest)); assert.equal(rest.status, 'opening'); zoom = open();
    await until(() => run.service((s, id) => s.recorder.status()[id], rest.id), 20000, 'the next window'); assert.equal(await run.service(() => globalThis.opened), 1);
    await new Promise(r => setTimeout(r, 3000)); await run.service((s, id) => s.recorder.stop(id, { reason: 'user' }), rest.id); await until(() => run.service((s, id) => s.call(id).status === 'complete', rest.id), 20000, 'the second part');
    assert.equal(await run.service(s => s.data.calls.some(c => c.rest)), false, 'pressing Stop ends it for good');
    await nav('Library'); await run.page.locator('.item.recording', { hasText: 'Call zoom' }).last().click(); await length();
    const size = await run.page.evaluate(() => { const v = document.querySelector('video'); return [v.videoWidth, v.videoHeight]; }); assert.ok(size[0] < 700 && size[1] < 500, `only the window: ${size}`);
  } finally { zoom.kill(); manager.kill(); }
});
test('a recording that hears nothing says so, loudly', async () => {
  await add(call('mute', { url: `${web.base}/slides` })); await until(() => run.service(s => s.recorder.live.get('mute')?.bytes > 0), 20000, 'the recording');
  await run.service(s => { globalThis.silent = []; s.recorder.on('silent', (id, m) => globalThis.silent.push(m)); const l = s.recorder.live.get('mute'); l.startedAt -= 6 * 60000; });
  await run.page.locator('.live.deaf', { hasText: 'Nothing heard in 6 min' }).waitFor(); await until(() => run.service(() => globalThis.silent.length > 1), 15000, 'both warnings'); assert.deepEqual(await run.service(() => globalThis.silent), [2, 5]);
  await run.service(s => s.recorder.stop('mute', { reason: 'user' })); await until(() => run.service(s => s.call('mute').status === 'complete'), 20000, 'it to be saved');
});
test('“What did I miss?” listens to the call so far, then only to what is new', async () => {
  await add(call('live')); await until(() => run.service(s => s.recorder.status().live?.seconds > 7), 30000, 'some sound');
  await run.service(s => { globalThis.parts = []; const { statSync } = process.getBuiltinModule('fs'); s.transcriber.run = async (_job, { file }) => { globalThis.parts.push((statSync(file).size - 44) / 32000); return { segments: [{ start: 1, end: 3, text: `Part ${globalThis.parts.length}.` }] }; }; });
  await run.page.getByRole('button', { name: 'What did I miss?' }).click(); await run.page.locator('dialog .told', { hasText: 'They are on pricing now.' }).waitFor(); await run.page.locator('dialog .line', { hasText: 'Part 1.' }).waitFor();
  assert.match(web.seen.at(-1).messages[0].content, /Part 1/); await run.page.getByRole('button', { name: 'Close' }).click();
  const at = await run.service(s => s.soFar.get('live').upto); await until(() => run.service((s, n) => s.recorder.status().live.seconds > n, at + 6), 20000, 'more sound');
  const more = await run.service(s => s.catchUp({ id: 'live', token: 'x' })); assert.deepEqual(more.segments.map(s => s.text), ['Part 1.', 'Part 2.']); assert.ok(Math.abs(more.segments[1].start - at - 1) < 0.1);
  const parts = await run.service(() => globalThis.parts); assert.ok(parts[1] < parts[0] + 4 && parts[0] > 6, `heard ${parts}`);
  assert.equal(fs.existsSync(path.join(run.user, 'in-progress', 'live.sofar.wav')), false);
});
test('the shortcut bookmarks the moment while recording, and lets go of the keys afterwards', async () => {
  const held = () => run.app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('Control+Alt+M')); assert.equal(await held(), true);
  assert.equal(await run.service(s => s.bookmarkAll()), 1); assert.equal(await run.service(s => s.call('live').bookmarks.length), 1);
  await until(() => run.service(s => s.recorder.status().live.seconds > 18), 30000, 'eighteen seconds'); await run.service(s => s.recorder.stop('live', { reason: 'user' })); await until(() => run.service(s => s.call('live').status === 'complete'), 20000, 'it to be saved'); assert.equal(await held(), false);
});
test('trimming keeps the chosen part, and everything that points into it moves too', async () => {
  const { page, service } = run;
  await service((s, segments) => s.useTranscript(s.call('live'), { segments }), SAID); await until(() => service(s => s.call('live').actions), 10000, 'the write-up');
  await service(s => { globalThis.binned = []; s.binFile = async f => { globalThis.binned.push(f); await process.getBuiltinModule('fs').promises.rename(f, f + '.binned'); }; const c = s.call('live'); c.bookmarks = [{ id: 'a', at: 2, label: 'Early' }, { id: 'b', at: 13, label: 'Price' }]; s.changed(); });
  await nav('Library'); await page.locator('.item.recording', { hasText: 'Call live' }).click(); const before = await length();
  await page.getByRole('button', { name: 'Trim', exact: true }).click(); await page.getByLabel('Keep from').fill('0:08'); await page.getByLabel('Keep until').fill('0:15'); await page.locator('.trim').getByRole('button', { name: 'Trim' }).click();
  await page.getByText(/^Trimmed to 0:/).waitFor(); const now = await until(async () => { const l = await length(); return l < before - 2 && l; }, 10000, 'the shorter video'), c = await service(s => s.call('live')), from = 15 - now;
  assert.ok(from > 2.5 && from <= 8.01, `starts at ${from}`); assert.ok(Math.abs(c.seconds - now) < 0.1); assert.equal(await service(() => globalThis.binned.length), 1);
  const words = JSON.parse(fs.readFileSync(c.file + '.transcript.json')).segments; assert.deepEqual(words.map(w => w.text), ['Welcome everyone.', 'Put your prices up.']); assert.ok(Math.abs(words[1].start - (12 - from)) < 0.1);
  assert.deepEqual(c.bookmarks.map(b => b.label), ['Price']); assert.ok(Math.abs(c.actions[0].at - (12 - from)) < 0.1);
  assert.equal(Math.round(await page.evaluate(async () => { const v = document.querySelector('video'); v.currentTime = 5; await new Promise(r => v.addEventListener('seeked', r, { once: true })); return v.currentTime; })), 5);
  fs.rmSync(c.file + '.binned');
});
test('silences are jumped over when asked', async () => {
  const { page, service } = run; await service(s => { s.call('live').quiet = [[1, 5]]; s.send('details', 'live'); }); await page.getByText('Skip silences').click();
  const took = await page.evaluate(async () => { const v = document.querySelector('video'); v.muted = true; v.currentTime = 0; const began = performance.now(); await v.play(); while (v.currentTime < 5) await new Promise(r => setTimeout(r, 30)); v.pause(); return (performance.now() - began) / 1000; });
  assert.ok(took < 4, `took ${took} s to get past a four second silence`);
});
test('the to-do page gathers every call’s jobs, and write-ups can be copied', async () => {
  const { page, app, service } = run, copied = () => app.evaluate(({ clipboard }) => clipboard.readText());
  await page.getByRole('button', { name: 'Copy write-up' }).click(); await until(async () => /Put prices up\.[\s\S]*To do\n• Raise one price \(You, Friday\)/.test(await copied()), 5000, 'the copy');
  await nav('To do'); await page.getByRole('button', { name: 'Copy list' }).click(); await until(async () => (await copied()) === 'Call live\n• Raise one price – You, Friday', 5000, 'the list');
  await page.getByLabel('Raise one price').check(); await page.getByText('Nothing left to do.').waitFor(); await page.getByRole('button', { name: 'Done' }).click(); await page.getByLabel('Raise one price').waitFor(); assert.ok(await service(s => s.call('live').actions[0].done));
});
test('a damaged calendar comes back, and with no backup at all the recordings do', async () => {
  const quit = async () => { const gone = new Promise(r => run.app.process().once('exit', r)); crash(run.app.process()); await gone; }, file = path.join(run.user, 'calls.json');
  assert.deepEqual(run.problems, []);
  await add(call('soon', { start: new Date(Date.now() + 86400000).toISOString() })); await run.service(s => s.changed()); const before = run.saved().calls.length; await quit();
  for (const f of [file, file + '.bak']) fs.writeFileSync(f, '{"calls": [');
  const copy = path.join(run.user, 'backups', fs.readdirSync(path.join(run.user, 'backups'))[0]), yesterday = path.join(path.dirname(copy), 'calls-2026-01-01.json');
  fs.rmSync(copy); fs.writeFileSync(yesterday, JSON.stringify({ version: 2, timezone: 'Europe/Dublin', calls: [call('soon', { start: new Date(Date.now() + 86400000).toISOString() })], series: [], feeds: [] }));
  run = await launch(dir, web.base); assert.equal(await run.service(s => s.call('soon')?.title), 'Call soon');
  await run.page.getByRole('navigation').getByRole('button', { name: 'Settings' }).click(); await run.page.getByRole('button', { name: 'Look', exact: true }).click(); await run.page.getByText(/put back in your library/).waitFor();
  const back = await run.service(s => s.data.calls.find(c => c.title === 'Call live')); assert.ok(back.seconds > 5 && back.transcribed && back.headline && back.actions.length === 1, JSON.stringify(back)); assert.ok(before > 1);
  await run.service(s => s.removeCall('soon')); await run.page.getByRole('button', { name: 'Go back', exact: true }).click(); await run.page.locator('dialog').getByRole('button', { name: 'Go back' }).click(); await run.page.getByText('You have 1 upcoming call.').waitFor();
  assert.ok(await run.service(s => s.data.calls.some(c => c.title === 'Call live')), 'the recordings stay'); const count = await run.service(s => s.data.calls.filter(c => c.file).length); assert.deepEqual(run.problems, []); await quit();
  fs.rmSync(path.join(run.user, 'backups'), { recursive: true }); for (const f of [file, file + '.bak']) fs.writeFileSync(f, 'x');
  run = await launch(dir, web.base); await until(() => run.service((s, n) => s.data.calls.filter(c => c.file).length === n, count), 10000, 'the library'); 
});
