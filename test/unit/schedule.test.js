const { test } = require('node:test');
const assert = require('node:assert/strict');
const { nextAction, shouldStop, hasEnded, conflict, MAX_ATTEMPTS } = require('../../src/main/schedule');
const START = Date.parse('2027-01-05T19:00:00Z'), MIN = 60000;
const call = extra => ({ id: 'a', start: new Date(START).toISOString(), duration: 60, status: 'scheduled', capture: 'window', ...extra });

test('a call opens early, records on time, and is not missed when the app starts late', () => {
  assert.equal(nextAction(call(), START - 6 * MIN), null);
  assert.equal(nextAction(call(), START - 5 * MIN), 'open');
  assert.equal(nextAction(call({ status: 'opening' }), START - MIN), null);
  assert.equal(nextAction(call({ status: 'opening' }), START), 'record');
  assert.equal(nextAction(call(), START + 40 * MIN), 'record');
  assert.equal(nextAction(call(), START + 60 * MIN), 'missed');
  assert.equal(nextAction(call({ status: 'complete' }), START), null);
  assert.equal(nextAction(call(), START - 9 * MIN, { leadMinutes: 10 }), 'open');
});
test('a failed start waits before trying again, and gives up in the end', () => {
  assert.equal(nextAction(call({ status: 'opening', attempts: 1, retryAt: START + 1000 }), START), null);
  assert.equal(nextAction(call({ status: 'opening', attempts: 1, retryAt: START - 1 }), START), 'record');
  assert.equal(nextAction(call({ status: 'opening', attempts: MAX_ATTEMPTS }), START), null);
});
test('a reminder opens and is never recorded', () => {
  assert.equal(nextAction(call({ record: false }), START - MIN), 'open');
  assert.equal(nextAction(call({ record: false }), START + MIN), 'open');
  assert.equal(nextAction(call({ record: false, status: 'opening' }), START + MIN), null);
});
test('recording runs over only while someone is talking', () => {
  const at = (minutes, quiet, overrunMinutes = 30) => shouldStop({ now: START + minutes * MIN, plannedEnd: START + 60 * MIN, lastSoundAt: START + minutes * MIN - quiet * 1000, overrunMinutes });
  assert.equal(at(59, 600), false); assert.equal(at(61, 5), false); assert.equal(at(61, 95), true); assert.equal(at(90, 1), true); assert.equal(at(60, 1, 0), true);
  assert.equal(shouldStop({ now: START, plannedEnd: START, lastSoundAt: 0 }), true);
});
test('a call that fell silent long ago has ended, but one not heard yet is waited for', () => {
  const quiet = minutes => hasEnded({ now: START + 60 * MIN, lastSoundAt: START + (60 - minutes) * MIN });
  assert.equal(quiet(19), false); assert.equal(quiet(20), true); assert.equal(hasEnded({ now: START, lastSoundAt: 0 }), false);
});
test('only calls that both record the screen clash', () => {
  const other = call({ id: 'b', capture: 'screen', start: new Date(START + 30 * MIN).toISOString() });
  assert.equal(conflict(call({ capture: 'screen' }), [other]), other);
  assert.equal(conflict(call(), [other]), null);
  assert.equal(conflict(call({ capture: 'screen' }), [{ ...other, record: false }]), null);
  assert.equal(conflict(call({ capture: 'screen' }), [{ ...other, start: new Date(START + 60 * MIN).toISOString() }]), null);
});
