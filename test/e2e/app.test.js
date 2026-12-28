'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { servers, tempDir, launch, until, note, crash } = require('./harness');
const WRITE_UP = { headline: 'Raise the price before spending more on ads.', summary: 'The host went through pricing.\n\nThen questions.', keyPoints: [{ text: 'Aim for a 60% margin', at: '0:02' }], actions: [{ text: 'Test a higher price', owner: '', due: 'by Friday', at: '0:03' }], chapters: [{ title: 'Pricing', at: '0:00' }, { title: 'Questions', at: '0:03' }] };
const SEGMENTS = [{ start: 0, end: 2, text: 'Welcome everyone, today is about pricing.' }, { start: 2, end: 3, text: 'Aim for a sixty percent margin.' }, { start: 3, end: 4, text: 'Test a higher price by Friday.' }];
let web, dir, run;
const call = (id, extra) => ({ id, title: `Call ${id}`, platform: 'Test', url: `${web.base}/call/440`, start: new Date(Date.now() + 4000).toISOString(), duration: 60, capture: 'window', status: 'scheduled', ...extra });
const data = calls => ({ version: 2, timezone: 'Europe/Dublin', calls, series: [], feeds: [], prefs: { keepAwake: false, notifications: false } });

before(async () => {
  web = await servers({ reply: r => r.output_config?.format ? JSON.stringify(WRITE_UP) : 'They said to aim for a **60% margin** [A 0:02].' }); dir = tempDir();
  run = await launch(dir, web.base, data([call('one'), call('two', { url: `${web.base}/call/1000` })]));
});
after(async () => { await run?.app.close().catch(() => {}); web?.server.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });

test('two overlapping calls open and record by themselves, each with only its own sound', async () => {
  const { page, service, user, videos } = run;
  await until(() => service(s => Object.keys(s.recorder.status()).length === 2), 40000, 'both recordings');
  await page.waitForSelector('.live >> nth=1');
  await service(s => s.recorder.pause('two', true)); const held = await service(s => s.recorder.status().two.seconds);
  await until(() => service(s => s.recorder.status().one.seconds > 6), 30000, 'six seconds of sound');
  assert.ok(await service(s => s.recorder.status().two.seconds) - held < 1, 'a paused recording does not grow');
  await service(s => s.recorder.pause('two', false)); await until(() => service((s, h) => s.recorder.status().two.seconds > h + 3, held), 20000, 'the resumed recording');
  await page.locator('.live').first().getByPlaceholder('Bookmark this moment').fill('Good point'); await page.keyboard.press('Enter');
  await until(() => service(s => s.call('one').bookmarks?.length === 1), 5000, 'the bookmark');
  await page.locator('.live').first().getByRole('button', { name: 'Stop' }).click();
  await page.getByRole('button', { name: 'Keep recording' }).click(); assert.ok(await service(s => Boolean(s.recorder.status().one)), 'a slip does not end the recording');
  await page.locator('.live').first().getByRole('button', { name: 'Stop' }).click(); await page.getByRole('button', { name: 'Stop recording' }).click(); await service(s => s.recorder.stop('two'));
  const calls = await until(() => service(s => s.data.calls.every(c => c.status === 'complete') && s.data.calls), 30000, 'both to be saved');
  for (const c of calls) { assert.ok(c.seconds > 3 && c.seconds < 60, `length ${c.seconds}`); assert.ok(c.file.startsWith(videos)); assert.ok(fs.statSync(c.file).size > 20000); assert.equal(c.error, ''); }
  const one = path.join(user, 'in-progress/one.wav'), two = path.join(user, 'in-progress/two.wav');
  for (const [name, file, own, other] of [['one', one, 440, 1000], ['two', two, 1000, 440]]) {
    const mine = note(file, own), theirs = note(file, other), found = `${name}: own ${JSON.stringify(mine)}, other ${JSON.stringify(theirs)}`;
    assert.ok(mine.strength > 0.1, found); assert.ok(theirs.strength < 0.005, found);
  }
});
// A test Mac busy starting up skips sound before BuildrCalls hears any. How late a 10 ms timer runs shows whether the
// computer kept up: gaps on one that did are a fault, and on one that did not the recording is made again.
test('two overlapping calls have no gaps in their sound, in the transcript or the video', async t => {
  const { service, user } = run;
  for (let attempt = 1; ; attempt++) {
    const ids = await service(async (s, base) => [await s.recordNow({ url: `${base}/call/440` }), await s.recordNow({ url: `${base}/call/1000` })], web.base);
    const late = service(() => new Promise(done => { let last = performance.now(), slow = 0, all = 0; const timer = setInterval(() => { const now = performance.now(); all++; if (now - last > 30) slow++; last = now; if (all === 400) { clearInterval(timer); done(slow); } }, 10); }));
    await until(() => service((s, id) => s.recorder.status()[id]?.seconds > 5, ids[1]), 40000, 'five seconds of sound'); const slow = await late;
    await service((s, ids) => Promise.all(ids.map(id => s.recorder.stop(id))), ids); await until(() => service((s, ids) => ids.every(id => s.call(id).status === 'complete'), ids), 30000, 'both to be saved');
    const found = [];
    for (const [i, id] of ids.entries()) { await service((s, id) => s.recorder.decode(`video-${id}`, `buildrcalls://app/media/${id}`), id); for (const kind of ['', 'video-']) found.push(note(path.join(user, `in-progress/${kind}${id}.wav`), [440, 1000][i])); }
    for (const id of ids) { await service((s, id) => s.removeCall(id, { recording: false }), id); await service((s, id) => s.recorder.clear(`video-${id}`), id); }
    const gaps = found.filter(f => f.present <= 0.9).map(f => f.levels), told = `try ${attempt}, ${slow} of 400 timers late, present ${found.map(f => f.present.toFixed(2))} ${gaps.join(' ')}`;
    t.diagnostic(told);
    if (!gaps.length) return;
    assert.ok(slow > 4, `gaps on a computer that kept up: ${told}`); assert.ok(attempt < 6, `never kept up: ${told}`);
    await new Promise(resolve => setTimeout(resolve, 15000));
  }
});
test('a call that was stopped early can be picked up again', async () => {
  const { page, service } = run;
  await page.locator('nav [data-view=today]').click(); await page.getByRole('button', { name: 'Record the rest' }).first().click();
  const part = await until(() => service(s => s.data.calls.find(c => c.title.endsWith('(part 2)') && s.recorder.status()[c.id]?.seconds > 1)), 30000, 'the second part');
  assert.equal(part.url, await service((s, title) => s.data.calls.find(c => c.title === title).url, part.title.replace(' (part 2)', '')));
  await service((s, id) => s.recorder.stop(id), part.id); await until(() => service((s, id) => s.call(id).status === 'complete', part.id), 30000, 'the second part to be saved');
  await page.waitForFunction(() => !document.querySelector('.live')); assert.equal(await page.getByRole('button', { name: 'Record the rest' }).count(), 1, 'only the latest part is offered'); await service((s, id) => s.removeCall(id), part.id);
});
test('the recording plays, has a length and can be moved around in', async () => {
  const { page } = run;
  await page.getByRole('button', { name: 'Library' }).click(); await page.locator('.item.recording', { hasText: 'Call one' }).click();
  const seen = await page.evaluate(async () => { const v = document.querySelector('video'); while (v.readyState < 1) await new Promise(r => setTimeout(r, 50)); v.currentTime = 4; await new Promise(r => v.addEventListener('seeked', r, { once: true })); return { duration: v.duration, at: v.currentTime, width: v.videoWidth }; });
  assert.ok(Number.isFinite(seen.duration) && seen.duration > 5); assert.equal(Math.round(seen.at), 4); assert.ok(seen.width > 600);
});
test('a transcript leads to a write-up, a to-do list, search, answers and jumps to the moment', async () => {
  const { page, service, videos } = run;
  await service(s => { s.cachedKey = 'sk-ant-test'; }); await service((s, segments) => s.useTranscript(s.call('one'), { segments }), SEGMENTS);
  await page.getByText(WRITE_UP.headline).first().waitFor();
  assert.match(web.seen.at(-1).messages[0].content, /\[0:00\] Welcome everyone/); assert.equal(web.seen.at(-1).model, 'claude-opus-5-6');
  await page.getByRole('tab', { name: 'Transcript' }).click(); await page.locator('.line', { hasText: 'higher price' }).click();
  await until(() => page.evaluate(() => document.querySelector('video').currentTime >= 3), 5000, 'the jump');
  await page.getByRole('tab', { name: 'Ask' }).click(); await page.getByLabel('Your question').fill('What margin?'); await page.keyboard.press('Enter');
  await page.locator('.turn .cite', { hasText: '0:02' }).click();
  await page.getByRole('tab', { name: 'Notes' }).click(); await page.getByLabel('Notes').fill('Ask about shipping'); await until(() => service(s => s.call('one').notes === 'Ask about shipping'), 5000, 'the note');
  await page.getByRole('button', { name: 'Today' }).click(); await page.getByLabel('Test a higher price').check(); await until(() => service(s => s.call('one').actions[0].done), 5000, 'the tick');
  await page.getByRole('button', { name: 'Library' }).click(); await page.getByLabel('Search recordings').fill('sixty percent'); await page.locator('.hit', { hasText: 'sixty percent margin' }).click();
  await page.locator('video').waitFor(); assert.doesNotMatch(await page.locator('body').innerText(), /undefined|\[object|NaN/);
  assert.ok(fs.readdirSync(videos + '/BuildrCalls').some(f => f.endsWith('.transcript.json')));
});
test('the form adds a repeating call, reads an invitation, and changes or removes later ones', async () => {
  const { page, service } = run;
  await page.getByRole('button', { name: 'Add a call', exact: true }).click(); await page.getByText('Fill in from an invitation').click();
  await page.getByPlaceholder('Paste the invitation').fill('Growth clinic\nThursday 7pm to 8:30pm\nJoin: https://us02web.zoom.us/j/81234567890?pwd=abc'); await page.getByRole('button', { name: 'Read it' }).click();
  await until(() => page.getByLabel('Join link').inputValue(), 5000, 'the link'); assert.equal(await page.locator('dialog').getByLabel('Name', { exact: true }).inputValue(), 'Growth clinic'); assert.equal(await page.locator('dialog input[type=time]').inputValue(), '19:00');
  assert.ok(await page.locator('input[value=screen]').isChecked(), 'Zoom suggests recording the screen');
  await page.locator('dialog select').nth(1).selectOption('weekly'); await page.getByRole('button', { name: 'Add to calendar' }).click(); await page.locator('dialog').waitFor({ state: 'detached' });
  const first = await service(s => s.data.calls.filter(c => c.seriesId)); assert.ok(first.length >= 7, `${first.length} weeks`); assert.equal(first[0].duration, 90);
  await service((s, id) => s.removeCall(id, { scope: 'series' }), first[2].id); assert.equal(await service(s => s.data.calls.filter(c => c.seriesId).length), 2);
});
test('every page opens without errors', async () => {
  for (const name of ['Today', 'Calendar', 'Library', 'Settings']) { await run.page.getByRole('navigation').getByRole('button', { name }).click(); await run.page.waitForSelector('h1'); assert.doesNotMatch(await run.page.locator('body').innerText(), /undefined|\[object|NaN/, name); }
  assert.deepEqual(run.problems, []);
});
test('after a crash the recording is rescued and the call carries on', async () => {
  const { service } = run;
  await service((s, c) => { s.data.calls.push(c); s.changed(); }, call('three', { start: new Date().toISOString() }));
  await until(() => service(s => s.recorder.status().three?.seconds > 5), 30000, 'the third recording');
  const gone = new Promise(r => run.app.process().once('exit', r)); crash(run.app.process()); await gone;
  run = await launch(dir, web.base);
  const kept = await until(() => run.service(s => { const c = s.call('three'); return c.file && c; }), 20000, 'the rescue');
  assert.equal(kept.status, 'interrupted'); assert.ok(kept.seconds > 2, `kept ${kept.seconds} s`); assert.ok(fs.existsSync(kept.file));
  await until(() => run.service(s => s.data.calls.some(c => c.id !== 'three' && c.title === 'Call three' && c.status === 'recording')), 20000, 'the call to carry on');
});
