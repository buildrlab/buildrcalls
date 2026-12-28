'use strict';
// Wall-clock <-> UTC conversion for the calendar's time zone, using the zone data built into the runtime.
const formatters = new Map();
function formatter(zone) {
  if (!formatters.has(zone)) formatters.set(zone, new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));
  return formatters.get(zone);
}
function isTimeZone(zone) { try { formatter(zone); return typeof zone === 'string' && zone.length > 0; } catch { return false; } }
// Returns { date: 'YYYY-MM-DD', time: 'HH:MM' } as shown on a clock in that zone.
function toLocal(value, zone) {
  const parts = Object.fromEntries(formatter(zone).formatToParts(new Date(value)).map(p => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}
const asUtc = (date, time) => { const [y, m, d] = date.split('-').map(Number), [h, min] = time.split(':').map(Number); return Date.UTC(y, m - 1, d, h, min); };
// strict: throw when the clocks skip that time. Otherwise a repeating call moves to the first valid time after the gap.
function toUtc(date, time, zone, { strict = true } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) throw Error('Please choose a date and time.');
  const target = asUtc(date, time);
  if (!Number.isFinite(target)) throw Error('Please choose a date and time.');
  let guess = target;
  for (let i = 0; i < 4; i++) {
    const shown = toLocal(guess, zone), next = guess + (target - asUtc(shown.date, shown.time));
    if (next === guess) return new Date(guess).toISOString();
    guess = next;
  }
  if (strict) throw Error('That local time does not exist because the clocks change. Choose another time.');
  const candidates = [guess, guess + 3600000, guess - 3600000].filter(t => { const s = toLocal(t, zone); return asUtc(s.date, s.time) > target; });
  return new Date(Math.min(...candidates)).toISOString();
}
function addDays(date, days) { return new Date(Date.parse(date + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10); }
function weekday(date) { return new Date(date + 'T00:00:00Z').getUTCDay(); }
module.exports = { isTimeZone, toLocal, toUtc, addDays, weekday };
