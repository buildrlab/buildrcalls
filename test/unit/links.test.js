const { test } = require('node:test');
const assert = require('node:assert/strict');
const { httpsLink, identify, joinLink, parseInvite } = require('../../src/main/links');
const NOW = new Date('2027-01-05T10:00:00Z');

test('only https links are accepted', () => {
  assert.equal(httpsLink(' https://zoom.us/j/1 '), 'https://zoom.us/j/1');
  for (const bad of ['http://zoom.us/j/1', 'file:///etc/passwd', 'javascript:alert(1)', 'http://127.0.0.1/', 'zoom']) assert.throws(() => httpsLink(bad));
});
test('platforms are known by their real address', () => {
  assert.equal(identify('https://event.webinarjam.com/t/x').capture, 'window'); assert.equal(identify('https://us02web.zoom.us/j/1').platform, 'Zoom');
  assert.equal(identify('https://zoom.us.attacker.example/j/1').known, false); assert.equal(identify('https://www.example.com/live').platform, 'example.com'); assert.equal(identify('nope').platform, 'Other');
});
test('the join link is picked out from the others', () => {
  assert.equal(joinLink('See https://example.com/privacy and <https://us02web.zoom.us/j/1?pwd=a>. Unsubscribe https://x.example/unsubscribe'), 'https://us02web.zoom.us/j/1?pwd=a');
  assert.equal(joinLink('Room: https://live.example.org/room.'), 'https://live.example.org/room'); assert.equal(joinLink('nothing'), '');
});
test('an invitation fills in the form', () => {
  const found = parseInvite('Subject: Growth clinic\nTuesday 12 January 2027, 7:00pm - 8:30pm GMT\nhttps://event.webinarjam.com/go/live/1', 'Europe/Dublin', NOW);
  assert.deepEqual({ ...found, known: undefined }, { url: 'https://event.webinarjam.com/go/live/1', platform: 'WebinarJam', capture: 'window', known: undefined, date: '2027-01-12', time: '19:00', duration: 90, title: 'Growth clinic' });
});
test('a named time zone is converted, and a plain time is read as written even across a clock change', () => {
  assert.equal(parseInvite('12 January 2027 at 2pm EST', 'Europe/Dublin', NOW).time, '19:00');
  assert.deepEqual((({ date, time }) => ({ date, time }))(parseInvite('6 July 2027 at 7pm', 'Europe/Dublin', NOW)), { date: '2027-07-06', time: '19:00' });
  assert.equal(parseInvite('see you on 12 January', 'Europe/Dublin', NOW).date, undefined);
});
