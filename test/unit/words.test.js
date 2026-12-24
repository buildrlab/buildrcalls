const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { tidy, exportAs, clock } = require('../../src/main/transcript');
const { find, best } = require('../../src/main/search');
const ai = require('../../src/main/ai');
const { ModelStore } = require('../../src/main/models');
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buildrcalls-models-')), body = Buffer.concat([Buffer.from('lmgg'), Buffer.alloc(500, 7)]), good = createHash('sha256').update(body).digest('hex'); let sum = good; const asked = [];
  const fetch = async (_url, { method, headers = {} } = {}) => { if (method === 'HEAD') return new Response(null, { headers: { 'x-linked-etag': `"${sum}"` } }); asked.push(headers.Range); const from = Number(/\d+/.exec(headers.Range || '0')[0]), part = body.subarray(from); return new Response(part, { status: from ? 206 : 200, headers: { 'content-length': part.length } }); };
  const store = new ModelStore({ dir, fetch }); fs.writeFileSync(store.path('base') + '.part', body.subarray(0, 100));
  await store.download('base'); assert.deepEqual(fs.readFileSync(store.path('base')), body); assert.deepEqual(asked, ['bytes=100-']); assert.ok(store.list()[0].installed);
  sum = '0'.repeat(64); await assert.rejects(store.download('small'), /damaged/); assert.equal(store.has('small'), false); assert.throws(() => store.path('../x'), /Unknown/);
});
test('versions are compared as numbers', () => { assert.ok(isNewer('v1.10.0', '1.9.9')); assert.ok(!isNewer('1.0.0', '1.0.0')); assert.ok(!isNewer('0.1.1', '1.0.0')); });
