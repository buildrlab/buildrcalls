'use strict';
// Repeating calls. A series is a template; its occurrences are ordinary calls, created eight weeks ahead, so each one
// can be edited, skipped or recorded on its own. Occurrences keep the same wall-clock time when the clocks change.
const { toUtc, addDays, weekday } = require('./time');
const REPEATS = ['daily', 'weekdays', 'weekly', 'fortnightly', 'monthly'];
const HORIZON_DAYS = 56;

function* dates(series, until) {
  const last = series.until && series.until < until ? series.until : until;
  if (series.repeat === 'monthly') {
    const [y, m, day] = series.date.split('-').map(Number);
    for (let i = 0; ; i++) {
      const first = new Date(Date.UTC(y, m - 1 + i, 1)), days = new Date(Date.UTC(y, m + i, 0)).getUTCDate();
      const date = new Date(first.getTime() + (Math.min(day, days) - 1) * 86400000).toISOString().slice(0, 10);
      if (date > last) return;
      yield date;
    }
  }
  const step = { weekly: 7, fortnightly: 14 }[series.repeat] || 1;
  for (let date = series.date; date <= last; date = addDays(date, step)) {
    if (series.repeat === 'weekdays' && [0, 6].includes(weekday(date))) continue;
    yield date;
  }
}
// Returns the calls that should exist but do not yet. `known` holds the dates already created or skipped.
function missingOccurrences(series, calls, now, newId) {
  const known = new Set([...(series.skipped || []), ...calls.filter(c => c.seriesId === series.id).map(c => c.seriesDate)]);
  const until = new Date(now + HORIZON_DAYS * 86400000).toISOString().slice(0, 10), created = [];
  for (const date of dates(series, until)) {
    if (known.has(date)) continue;
    const start = toUtc(date, series.time, series.timezone, { strict: false });
    if (Date.parse(start) + series.duration * 60000 <= now) continue;
    created.push({ id: newId(), ...template(series), start, status: 'scheduled', seriesId: series.id, seriesDate: date });
  }
  return created;
}
const TEMPLATE_FIELDS = ['title', 'platform', 'url', 'duration', 'capture', 'windowOnly', 'record'];
function template(source) { return Object.fromEntries(TEMPLATE_FIELDS.filter(k => source[k] !== undefined).map(k => [k, source[k]])); }
module.exports = { REPEATS, missingOccurrences, template };
