const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readCalendar, mergeFeed, feedAddress } = require('../../src/main/feeds');
const NOW = Date.parse('2027-03-20T00:00:00Z');
const ZONE = 'BEGIN:VTIMEZONE\r\nTZID:Europe/Dublin\r\nBEGIN:STANDARD\r\nDTSTART:19701025T020000\r\nRRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU\r\nTZOFFSETFROM:+0100\r\nTZOFFSETTO:+0000\r\nEND:STANDARD\r\nBEGIN:DAYLIGHT\r\nDTSTART:19700329T010000\r\nRRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU\r\nTZOFFSETFROM:+0000\r\nTZOFFSETTO:+0100\r\nEND:DAYLIGHT\r\nEND:VTIMEZONE\r\n';
const cal = (...events) => 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\n' + ZONE + events.map(e => `BEGIN:VEVENT\r\n${e.join('\r\n')}\r\nEND:VEVENT\r\n`).join('') + 'END:VCALENDAR\r\n';
const ids = () => { let n = 0; return () => 'id' + ++n; };
const weekly = ['UID:w', 'SUMMARY:Club', 'DTSTART;TZID=Europe/Dublin:20270318T190000', 'DTEND;TZID=Europe/Dublin:20270318T200000', 'RRULE:FREQ=WEEKLY;COUNT=5', 'EXDATE;TZID=Europe/Dublin:20270408T190000', 'DESCRIPTION:Join <a href="https://us02web.zoom.us/j/1?pwd=a&amp;b=c">here</a>'];

test('repeating events follow the clocks, skip cancelled dates and use moved ones', () => {
  const moved = ['UID:w', 'SUMMARY:Club (moved)', 'RECURRENCE-ID;TZID=Europe/Dublin:20270401T190000', 'DTSTART;TZID=Europe/Dublin:20270402T200000', 'DTEND;TZID=Europe/Dublin:20270402T203000', 'LOCATION:https://meet.google.com/abc'];
  const found = readCalendar(cal(weekly, moved), NOW);
  assert.deepEqual(found.map(f => [f.title, f.start, f.duration]), [['Club', '2027-03-25T19:00:00.000Z', 60], ['Club (moved)', '2027-04-02T19:00:00.000Z', 30], ['Club', '2027-04-15T18:00:00.000Z', 60]]);
  assert.equal(found[0].url, 'https://us02web.zoom.us/j/1?pwd=a&b=c');
});
test('events with no link, all-day events and cancelled ones are left out', () => {
  const one = (...extra) => ['UID:' + extra.join(), 'SUMMARY:X', 'DTSTART:20270325T100000Z', ...extra];
  assert.equal(readCalendar(cal(one('LOCATION:Room 4'), ['UID:d', 'DTSTART;VALUE=DATE:20270325', 'LOCATION:https://zoom.us/j/1'], one('STATUS:CANCELLED', 'LOCATION:https://zoom.us/j/1')), NOW).length, 0);
  assert.throws(() => readCalendar('<html>', NOW), /not a calendar/);
});
test('a feed updates its own calls and leaves alone what the person did', () => {
  const feed = { id: 'f', kind: 'address', skipped: ['skip'] }, make = ids(), at = d => `2027-03-${d}T10:00:00.000Z`;
  const event = (key, start, title = key) => ({ key, title, url: 'https://zoom.us/j/1', platform: 'Zoom', capture: 'screen', start, duration: 60 });
  const calls = [{ id: 'own', start: at(22), status: 'scheduled' }];
  assert.deepEqual(mergeFeed(feed, calls, [event('a', at(22)), event('b', at(23)), event('c', at(24)), event('skip', at(25))], NOW, make), { added: 3, changed: 0, removed: 0 });
  calls.find(c => c.feedKey === 'b').edited = true; calls.find(c => c.feedKey === 'c').status = 'complete';
  assert.deepEqual(mergeFeed(feed, calls, [event('a', at(26), 'renamed'), event('b', at(27))], NOW, make), { added: 0, changed: 1, removed: 0 });
  assert.equal(calls.find(c => c.feedKey === 'a').start, at(26)); assert.equal(calls.find(c => c.feedKey === 'b').start, at(23));
  assert.deepEqual(mergeFeed(feed, calls, [], NOW, make), { added: 0, changed: 0, removed: 1 }); assert.equal(calls.length, 3);
});
test('calendar addresses must be the private iCal one', () => {
  assert.equal(feedAddress('webcal://example.com/a.ics'), 'https://example.com/a.ics');
  assert.throws(() => feedAddress('https://calendar.google.com/calendar/u/0/r'), /Secret address/); assert.throws(() => feedAddress('http://example.com/a.ics'), /https/);
});
