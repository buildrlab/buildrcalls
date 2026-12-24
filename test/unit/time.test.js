const { test } = require('node:test');
const assert = require('node:assert/strict');
const { toUtc, toLocal, addDays } = require('../../src/main/time');
const { missingOccurrences } = require('../../src/main/recurrence');
const ids = () => { let n = 0; return () => 'id' + ++n; };
const series = extra => ({ id: 's', title: 'Weekly', url: 'https://x.example/', platform: 'X', duration: 60, repeat: 'weekly', date: '2027-03-18', time: '19:00', timezone: 'Europe/Dublin', skipped: [], ...extra });

test('wall-clock times convert both ways across a clock change', () => {
  assert.equal(toUtc('2027-01-05', '19:00', 'Europe/Dublin'), '2027-01-05T19:00:00.000Z');
  assert.equal(toUtc('2027-07-05', '19:00', 'Europe/Dublin'), '2027-07-05T18:00:00.000Z');
  assert.deepEqual(toLocal('2027-07-05T18:00:00Z', 'Europe/Dublin'), { date: '2027-07-05', time: '19:00' });
  assert.throws(() => toUtc('2027-03-28', '01:30', 'Europe/Dublin'), /clocks change/);
  assert.equal(toUtc('2027-03-28', '01:30', 'Europe/Dublin', { strict: false }), '2027-03-28T01:30:00.000Z');
  assert.throws(() => toUtc('', '19:00', 'Europe/Dublin'), /date and time/); assert.equal(addDays('2027-02-28', 1), '2027-03-01');
});
test('a weekly call keeps its local time when summer time starts', () => {
  const made = missingOccurrences(series(), [], Date.parse('2027-03-17T00:00:00Z'), ids());
  assert.deepEqual(made.slice(0, 3).map(c => c.start), ['2027-03-18T19:00:00.000Z', '2027-03-25T19:00:00.000Z', '2027-04-01T18:00:00.000Z']);
  assert.equal(made.length, 8); assert.equal(made[0].title, 'Weekly');
});
test('existing, skipped, past and ended dates are not made again', () => {
  const now = Date.parse('2027-03-26T00:00:00Z');
  const made = missingOccurrences(series({ skipped: ['2027-04-08'], until: '2027-04-20' }), [{ seriesId: 's', seriesDate: '2027-04-01' }], now, ids());
  assert.deepEqual(made.map(c => c.seriesDate), ['2027-04-15']);
});
test('weekday, fortnightly and month-end repeats land on the right days', () => {
  const dates = (s, from = '2027-01-01') => missingOccurrences(s, [], Date.parse(from), ids()).map(c => c.seriesDate);
  assert.deepEqual(dates(series({ repeat: 'weekdays', date: '2027-01-01' })).slice(0, 3), ['2027-01-01', '2027-01-04', '2027-01-05']);
  assert.deepEqual(dates(series({ repeat: 'fortnightly', date: '2027-01-01' })).slice(0, 2), ['2027-01-01', '2027-01-15']);
  assert.deepEqual(dates(series({ repeat: 'monthly', date: '2027-01-31' }), '2027-01-10'), ['2027-01-31', '2027-02-28']);
});
