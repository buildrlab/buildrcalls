const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { sentences, tidy, exportAs, clock } = require('../../src/main/transcript');
const { find, best } = require('../../src/main/search');
const ai = require('../../src/main/ai');
const { SpeechModel } = require('../../src/main/models');
const { isNewer } = require('../../src/main/updates');
const seg = (start, text) => ({ start, end: start + 5, text });

test('invented text over silence is removed', () => {
  assert.deepEqual(tidy([seg(0, ' [BLANK_AUDIO] '), seg(1, '(music)'), seg(2, 'Hello  there'), seg(3, 'Thank you.'), seg(4, 'Thank you.'), seg(5, 'Thank you.'), seg(6, 'Thank you.'), seg(7, '(so) yes')]).map(s => s.text), ['Hello there', 'Thank you.', 'Thank you.', '(so) yes']);
});
test('exports hold the right times', () => {
  const info = { call: { title: 'Club', platform: 'Zoom', actions: [{ text: 'Call Sam', done: false }] }, date: 'Today', segments: [seg(3661.5, 'Hello.')], summary: null };
  assert.match(exportAs('srt', info), /^1\n01:01:01,500 --> 01:01:06,500\nHello\./); assert.match(exportAs('vtt', info), /^WEBVTT\n\n01:01:01\.500/); assert.match(exportAs('txt', info), /\[1:01:01\] Hello\./); assert.match(exportAs('md', info), /- \[ \] Call Sam/); assert.throws(() => exportAs('exe', info)); assert.equal(clock(59.9), '0:59');
});
test('search matches the start of words, and questions find the best passages', () => {
  const segments = [seg(0, 'We send invoices monthly'), seg(100, 'Shipping from Leeds takes two days')];
  assert.equal(find(segments, 'invoic month').length, 1); assert.equal(find(segments, 'voice').length, 0); assert.equal(find(segments, '').length, 0);
  assert.equal(best([{ id: 'x', segments }, { id: 'y', segments: [seg(0, 'Nothing here')] }], 'How long does shipping take?', 1)[0].start, 100); assert.deepEqual(best([{ id: 'x', segments }], 'the and of'), []);
});
test('times from Claude are read, and ones past the end are not trusted', async () => {
  assert.equal(ai.seconds('[1:02:03]'), 3723); assert.equal(ai.seconds('12:40'), 760); assert.equal(ai.seconds('soon'), null);
  const reply = { headline: 'h', summary: 's', keyPoints: [{ text: 'k', at: '9:59:59' }], actions: [], chapters: [{ title: 'b', at: '0:05' }, { title: 'a', at: '0:00' }] }; let sent;
  const client = { beta: { messages: { stream: r => { sent = r; return { on() {}, finalMessage: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(reply) }], usage: { input_tokens: 1e6, output_tokens: 0 } }) }; } } } };
  const out = await ai.summarise({ client, model: 'claude-opus-5-6' }, { call: { title: 'T' }, date: 'd', segments: [seg(0, 'Hi.')] });
  assert.equal(out.keyPoints[0].at, 0); assert.deepEqual(out.chapters.map(c => c.title), ['a', 'b']); assert.equal(out.cost, 4); assert.equal(sent.fallbacks, 'default');
  client.beta.messages.stream = () => ({ on() {}, finalMessage: async () => ({ stop_reason: 'refusal', content: [], usage: {} }) }); await assert.rejects(ai.summarise({ client, model: 'claude-opus-5-6' }, { call: { title: 'T' }, segments: [seg(0, 'Hi.')] }), /declined/);
});
test('a model download carries on from where it stopped and is checked', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buildrcalls-models-')), sha = b => createHash('sha256').update(b).digest('hex'), bodies = { 'a.txt': Buffer.alloc(40, 1), 'b.onnx': Buffer.alloc(500, 7) }, asked = [];
  const files = Object.entries(bodies).map(([name, b]) => ({ name, bytes: b.length, sha256: sha(b) }));
  const fetch = async (url, { headers = {} } = {}) => { const name = url.split('/').pop(); asked.push([name, headers.Range]); const from = Number(/\d+/.exec(headers.Range || '0')[0]); return new Response(bodies[name].subarray(from), { status: from ? 206 : 200 }); };
  const model = new SpeechModel({ dir, fetch, files }); fs.mkdirSync(model.dir, { recursive: true }); fs.writeFileSync(path.join(model.dir, 'b.onnx.part'), bodies['b.onnx'].subarray(0, 100));
  assert.equal(model.ready(), false); await model.download(); assert.ok(model.ready()); assert.deepEqual(asked, [['a.txt', undefined], ['b.onnx', 'bytes=100-']]); assert.deepEqual(fs.readFileSync(path.join(model.dir, 'b.onnx')), bodies['b.onnx']);
  await model.remove(); assert.equal(model.ready(), false); files[1].sha256 = '0'.repeat(64); await assert.rejects(model.download(), /damaged/); assert.equal(model.ready(), false);
});
test('words with times become sentences that start where they were said', () => {
  const t = (tokens, step = 0.5) => ({ tokens, timestamps: tokens.map((_, i) => i * step), durations: tokens.map(() => 0.2) });
  assert.deepEqual(sentences(t([' Test', ' £', '24', '.', '99', '.', ' Then', ' wait', '.']), 10).map(s => [s.start, s.text.trim()]), [[10, 'Test £24.99.'], [13, 'Then wait.']]);
  assert.equal(sentences(t([' one', ' two', ' three'], 3)).length, 3, 'a pause starts a new line');
  assert.ok(sentences(t(Array(100).fill(' word'))).every(s => s.end - s.start < 17), 'long speech is cut');
});
test('versions are compared as numbers', () => { assert.ok(isNewer('v1.10.0', '1.9.9')); assert.ok(!isNewer('1.0.0', '1.0.0')); assert.ok(!isNewer('0.1.1', '1.0.0')); });
