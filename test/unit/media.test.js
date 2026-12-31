const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { finishWebm, copyWebm, webmLength } = require('../../src/main/webm');
const { header, finishWav, pieces, rms, quietParts, copySoFar, RATE } = require('../../src/main/wav');
const { byteRange, appFile } = require('../../src/main/protocol');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buildrcalls-media-'));
const at = name => path.join(dir, name);
// A live stream as the browser writes it: sizes unknown, no length, no index.
const el = (id, data, unknown) => Buffer.concat([Buffer.from(id, 'hex'), unknown ? Buffer.from('01ffffffffffffff', 'hex') : Buffer.from([0x10 | 0, 0, 0, 0].map((v, i) => i === 0 ? 0x10 | data.length >> 24 : data.length >> (24 - 8 * i) & 255)), data]);
const block = (ms, key) => el('a3', Buffer.concat([Buffer.from([0x81, ms >> 8, ms & 255, key ? 0x80 : 0]), Buffer.alloc(50, ms & 255)]));
const cluster = (time, ...blocks) => el('1f43b675', Buffer.concat([el('e7', Buffer.from([time >> 8, time & 255])), ...blocks]), true);
const live = () => Buffer.concat([el('1a45dfa3', el('4282', Buffer.from('webm'))), el('18538067', Buffer.concat([el('1549a966', el('2ad7b1', Buffer.from([0x0f, 0x42, 0x40]))), el('1654ae6b', el('ae', Buffer.concat([el('d7', Buffer.from([1])), el('83', Buffer.from([1])), el('86', Buffer.from('V_VP9'))]))), cluster(0, block(0, true), block(500)), cluster(1000, block(0, true), block(900))]), true)]);

test('a live recording gains its length and an index, and a cut-off one keeps every whole frame', async () => {
  fs.writeFileSync(at('live.webm'), live());
  assert.equal(await finishWebm(at('live.webm'), at('done.webm')), 1.9);
  const done = fs.readFileSync(at('done.webm')); assert.ok(done.includes(Buffer.from('1c53bb6b', 'hex')), 'has an index'); assert.ok(done.includes(Buffer.from('4489', 'hex')), 'has a length');
  assert.equal(await finishWebm(at('done.webm'), at('again.webm')), 1.9);
  fs.writeFileSync(at('cut.webm'), live().subarray(0, -20)); assert.equal(await finishWebm(at('cut.webm'), at('cut-done.webm')), 1);
  fs.writeFileSync(at('empty.webm'), ''); await assert.rejects(finishWebm(at('empty.webm'), at('x.webm')), /no readable video/);
});
test('sound is cut into pieces at a quiet moment, with nothing lost', async () => {
  const pcm = Buffer.alloc(RATE * 2 * 25); for (let i = 0; i < RATE * 25; i++) pcm.writeInt16LE(i > RATE * 8 && i < RATE * 9 ? 0 : (i % 2 ? 9000 : -9000), i * 2);
  fs.writeFileSync(at('a.wav'), Buffer.concat([header(0), pcm])); await finishWav(at('a.wav'));
  assert.equal(fs.readFileSync(at('a.wav')).readUInt32LE(40), pcm.length);
  const cut = []; for await (const p of pieces(at('a.wav'), 10, 4)) cut.push(p);
  assert.ok(cut[0].seconds > 8 && cut[0].seconds < 9, `cut at ${cut[0].seconds}`); assert.equal(cut.reduce((n, p) => n + p.pcm.length, 0), pcm.length); assert.equal(cut[1].start, cut[0].seconds); assert.equal(rms(Buffer.alloc(100)), 0);
});
test('players can ask for part of a file, and only app files are served', () => {
  assert.deepEqual(byteRange('bytes=10-19', 100), { start: 10, end: 19, partial: true }); assert.deepEqual(byteRange('bytes=-5', 100), { start: 95, end: 99, partial: true });
  assert.deepEqual(byteRange('', 100), { start: 0, end: 99, partial: false }); assert.equal(byteRange('bytes=100-', 100), null);
  assert.ok(appFile('/renderer/index.html')); for (const p of ['/main/main.js', '/renderer/../main/main.js', '/renderer/%2e%2e/main/main.js', '/../package.json']) assert.equal(appFile(p), null, p);
});
test('a new slide is kept once, when it has settled, and faces in a corner are ignored', () => {
  const { SlideFinder } = require('../../src/recorder/slides'), size = 48 * 27, slide = (seed, face = 0) => Uint8Array.from({ length: size }, (_, i) => i > size - 25 ? 100 + face : i % (seed + 4) === 0 ? 40 : 230), finder = new SlideFinder();
  assert.deepEqual([slide(1), slide(1), slide(1, 60), slide(3), slide(3), slide(1), slide(1), new Uint8Array(size), new Uint8Array(size)].map(s => finder.isNew(s)), [false, true, false, false, true, false, false, false, false]);
});
test('a recording is cut at a whole picture, without re-encoding, and stays seekable', async () => {
  const long = Buffer.concat([live(), ...[3, 4, 5, 6].map(s => cluster(s * 1000, block(0, true), block(400), block(900)))]);
  fs.writeFileSync(at('long.webm'), long); assert.equal(await finishWebm(at('long.webm'), at('whole.webm')), 6.9); assert.equal(await webmLength(at('whole.webm')), 6.9);
  assert.deepEqual(await copyWebm(at('whole.webm'), at('part.webm'), { from: 3.6, to: 5.5 }), { seconds: 2.4, from: 3 });
  assert.equal(await webmLength(at('part.webm')), 2.4); assert.equal(await finishWebm(at('part.webm'), at('part-again.webm')), 2.4, 'the cut file reads back whole');
  assert.deepEqual(fs.readFileSync(at('part.webm')), fs.readFileSync(at('part-again.webm')));
  assert.equal((await copyWebm(at('whole.webm'), at('same.webm'), { from: 0 })).seconds, 6.9); await assert.rejects(copyWebm(at('whole.webm'), at('none.webm'), { from: 6.95, to: 1 }), /nothing to keep/);
});
test('silence is found, and the sound so far can be read while more is written', async () => {
  const pcm = Buffer.alloc(RATE * 2 * 20); for (let i = 0; i < RATE * 20; i++) { const s = i / RATE; pcm.writeInt16LE(s < 5 || (s >= 8 && s < 9) || s >= 12 ? 0 : (i % 2 ? 5000 : -5000), i * 2); }
  fs.writeFileSync(at('q.wav'), Buffer.concat([header(0), pcm])); assert.deepEqual(await quietParts(at('q.wav')), [[0, 5], [12, 20]]);
  assert.equal(await copySoFar(at('q.wav'), at('rest.wav'), 15), 5); const rest = fs.readFileSync(at('rest.wav')); assert.equal(rest.length, 44 + RATE * 10); assert.equal(rest.readUInt32LE(40), RATE * 10);
});
