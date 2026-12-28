'use strict';
// Calendar import. Reads the iCal format that Google Calendar, Outlook and Apple Calendar all publish, and turns events
// that contain a join link into calls. Events without a link are ignored.
const { joinLink, identify } = require('./links');
const AHEAD_DAYS = 56, MAX_BYTES = 20 << 20;

const plain = html => String(html || '').replace(/<br\s*\/?>/gi, '\n').replace(/<a[^>]+href="([^"]+)"[^>]*>/gi, ' $1 ').replace(/<[^>]+>/g, ' ');
function eventLink(event) {
  const text = name => plain(event.component.getFirstPropertyValue(name));
  return joinLink([text('x-google-conference'), event.location, text('url'), plain(event.description)].filter(Boolean).join('\n'));
}
// Returns [{ key, title, url, platform, capture, start, duration }] for events between now and eight weeks ahead.
function readCalendar(text, now) {
  const ICAL = require('ical.js');
  let root;
  try { root = new ICAL.Component(ICAL.parse(text)); } catch { throw Error('That is not a calendar file or address BuildrCalls can read.'); }
  if (root.name !== 'vcalendar') throw Error('That is not a calendar file or address BuildrCalls can read.');
  for (const zone of root.getAllSubcomponents('vtimezone')) ICAL.TimezoneService.register(zone);
  const events = root.getAllSubcomponents('vevent').map(c => new ICAL.Event(c)), until = now + AHEAD_DAYS * 86400000, found = [];
  const add = (event, start, end, key) => {
    if (event.component.getFirstPropertyValue('status') === 'CANCELLED' || start.isDate) return;
    const from = start.toJSDate().getTime(), to = end ? end.toJSDate().getTime() : from + 3600000;
    if (to <= now || from > until) return;
    const url = eventLink(event);
    if (!url) return;
    const { platform, capture } = identify(url);
    found.push({ key, title: String(event.summary || 'Call').trim().slice(0, 100) || 'Call', url, platform, capture, start: new Date(from).toISOString(), duration: Math.min(720, Math.max(5, Math.round((to - from) / 60000))) });
  };
  const masters = events.filter(e => !e.isRecurrenceException());
  for (const event of masters) {
    if (!event.startDate) continue;
    if (!event.isRecurring()) { add(event, event.startDate, event.endDate, event.uid); continue; }
    for (const other of events) if (other.isRecurrenceException() && other.uid === event.uid) event.relateException(other);
    const each = event.iterator();
    // The cap covers a daily call that began years ago without letting a broken rule run for ever.
    for (let i = 0, next; i < 20000 && (next = each.next()); i++) {
      if (next.toJSDate().getTime() > until) break;
      if (next.toJSDate().getTime() < now - 2 * 86400000) continue;
      const seen = event.getOccurrenceDetails(next);
      add(seen.item, seen.startDate, seen.endDate, `${event.uid}/${next.toString()}`);
    }
  }
  return found;
}
// Brings the calendar's calls into line with the feed. A call the person changed, skipped or already recorded is left alone.
function mergeFeed(feed, calls, events, now, newId) {
  const skipped = new Set(feed.skipped || []), mine = new Map(calls.filter(c => c.feedId === feed.id).map(c => [c.feedKey, c])), keys = new Set(events.map(e => e.key));
  let added = 0, changed = 0, removed = 0;
  for (const { key, ...event } of events) {
    const call = mine.get(key);
    if (skipped.has(key)) continue;
    if (!call) { calls.push({ id: newId(), ...event, status: 'scheduled', feedId: feed.id, feedKey: key }); added++; continue; }
    if (call.status !== 'scheduled' || call.edited) continue;
    if (['title', 'url', 'start', 'duration'].some(k => call[k] !== event[k])) { Object.assign(call, event); changed++; }
  }
  for (let i = calls.length - 1; i >= 0; i--) {
    const c = calls[i];
    if (feed.kind === 'address' && c.feedId === feed.id && c.status === 'scheduled' && !c.edited && !keys.has(c.feedKey) && Date.parse(c.start) > now) { calls.splice(i, 1); removed++; }
  }
  return { added, changed, removed };
}
function feedAddress(value) {
  let url;
  try { url = new URL(String(value).trim().replace(/^webcal:/i, 'https:')); } catch { throw Error('Please paste the full calendar address, starting with https://'); }
  if (url.protocol !== 'https:') throw Error('The calendar address must start with https://');
  if (/calendar\.google\.com$/i.test(url.hostname) && !/\.ics$/i.test(url.pathname)) throw Error('That is the calendar’s web page. In Google Calendar, copy the “Secret address in iCal format”, which ends in .ics.');
  return url.href;
}
async function download(url, fetch) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30000), credentials: 'omit' });
  if (!response.ok) throw Error(response.status === 404 ? 'That calendar address was not found. It may have been reset.' : `The calendar could not be read (error ${response.status}).`);
  const text = await response.text();
  if (text.length > MAX_BYTES) throw Error('That calendar is too large to read.');
  return text;
}
module.exports = { readCalendar, mergeFeed, feedAddress, download };
