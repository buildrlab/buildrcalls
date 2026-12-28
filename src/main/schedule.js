'use strict';
// The decisions behind unattended recording, with no timers or windows in them so every case can be tested.
const MINUTE = 60000;
const MAX_ATTEMPTS = 4;
const WAITING = ['scheduled', 'opening'];
const endOf = call => Date.parse(call.start) + call.duration * MINUTE;

// What should happen to this call now: 'open', 'record', 'missed' or null.
function nextAction(call, now, { leadMinutes = 5 } = {}) {
  if (!WAITING.includes(call.status)) return null;
  const start = Date.parse(call.start);
  if (now >= endOf(call)) return 'missed';
  if (now >= start) {
    if (call.record === false) return call.status === 'scheduled' ? 'open' : null;
    if (call.retryAt && now < call.retryAt) return null;
    return (call.attempts || 0) >= MAX_ATTEMPTS ? null : 'record'; // a late start still records what is left
  }
  return call.status === 'scheduled' && now >= start - leadMinutes * MINUTE ? 'open' : null;
}
// Calls often run over. After the planned end, keep going while someone is still talking, up to a limit.
function shouldStop({ now, plannedEnd, lastSoundAt, overrunMinutes = 30, quietSeconds = 90 }) {
  if (now < plannedEnd) return false;
  if (now >= plannedEnd + overrunMinutes * MINUTE) return true;
  return !lastSoundAt || now - lastSoundAt >= quietSeconds * 1000;
}
// A call that was heard and then went silent for this long has ended, even if it was planned to last longer. Until
// something has been heard, the host may just be late.
const ENDED_QUIET = 20 * MINUTE;
const hasEnded = ({ now, lastSoundAt }) => Boolean(lastSoundAt) && now - lastSoundAt >= ENDED_QUIET;
function overlaps(a, b) {
  const sa = Date.parse(a.start), sb = Date.parse(b.start);
  if (![sa, sb, a.duration, b.duration].every(Number.isFinite) || a.duration <= 0 || b.duration <= 0) return false;
  return sa < sb + b.duration * MINUTE && sb < sa + a.duration * MINUTE;
}
// Any number of call windows can record together. The screen can only be recorded once at a time.
function conflict(call, calls) {
  if (call.capture !== 'screen' || call.record === false) return null;
  return calls.find(c => c.id !== call.id && c.capture === 'screen' && c.record !== false && [...WAITING, 'recording'].includes(c.status) && overlaps(c, call)) || null;
}
module.exports = { nextAction, shouldStop, hasEnded, overlaps, conflict, endOf, MAX_ATTEMPTS };
