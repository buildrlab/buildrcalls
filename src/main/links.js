'use strict';
// Recognises meeting links, and reads a pasted invitation into the fields of the schedule form.
const { toLocal } = require('./time');
const PLATFORMS = [
  // capture: what works best for the platform. 'window' opens the call inside BuildrCalls and records only that window.
  // These services usually hand over to their own app or need a signed-in browser, so the screen is recorded instead.
  { name: 'WebinarJam', hosts: /(^|\.)(webinarjam\.(com|net)|everwebinar\.com)$/i, capture: 'window' },
  { name: 'Zoom', hosts: /(^|\.)zoom\.(us|com)$/i, capture: 'screen' },
  { name: 'Google Meet', hosts: /^meet\.google\.com$/i, capture: 'screen' },
  { name: 'Microsoft Teams', hosts: /(^|\.)teams\.(microsoft|live)\.com$/i, capture: 'screen' },
  { name: 'Webex', hosts: /(^|\.)webex\.com$/i, capture: 'screen' },
  { name: 'GoTo', hosts: /(^|\.)(gotowebinar|gotomeeting|goto)\.com$/i, capture: 'screen' },
  { name: 'YouTube', hosts: /(^|\.)(youtube\.com|youtu\.be)$/i, capture: 'window' },
  { name: 'StreamYard', hosts: /(^|\.)streamyard\.com$/i, capture: 'window' },
  { name: 'Demio', hosts: /(^|\.)demio\.com$/i, capture: 'window' },
  { name: 'Livestorm', hosts: /(^|\.)livestorm\.co$/i, capture: 'window' },
  { name: 'Crowdcast', hosts: /(^|\.)crowdcast\.io$/i, capture: 'window' }
];
// BUILDRCALLS_TEST lets the end-to-end tests use a page on this computer. A packaged app ignores it.
let allowLocal = false;
function allowLocalLinks() { allowLocal = true; }
function httpsLink(value) {
  let url;
  try { url = new URL(String(value).trim()); } catch { throw Error('Please paste the full link, starting with https://'); }
  if (url.protocol !== 'https:' && !(allowLocal && url.hostname === '127.0.0.1')) throw Error('Please use a link that starts with https://');
  return url.href;
}
function identify(value) {
  let host = '';
  try { host = new URL(value).hostname; } catch { /* not a link yet */ }
  const match = PLATFORMS.find(p => p.hosts.test(host));
  return match ? { platform: match.name, capture: match.capture, known: true } : { platform: host.replace(/^www\./, '') || 'Other', capture: 'window', known: false };
}
function findLinks(text) {
  return [...String(text || '').matchAll(/https:\/\/[^\s<>"')\]]+/gi)].map(m => m[0].replace(/[.,;:!?]+$/, '').replaceAll('&amp;', '&'));
}
const NOT_A_JOIN_LINK = /unsubscribe|calendar\.google\.com|\/(privacy|terms|help|support|optout|opt-out)\b|dial-?in|\.(png|jpe?g|gif)(\?|$)|zoom\.us\/u\//i;
function joinLink(text) {
  const links = findLinks(text).filter(l => !NOT_A_JOIN_LINK.test(l));
  return links.find(l => identify(l).known) || links[0] || '';
}
// An invitation that names no zone is read in the calendar's own zone; one that does ("7pm GMT") is converted.
function parseInvite(text, zone, now = new Date()) {
  const chrono = require('chrono-node');
  const body = String(text || '').slice(0, 20000), url = joinLink(body), result = {};
  if (url) Object.assign(result, { url, ...identify(url) });
  const prose = body.replace(/https?:\/\/\S+/gi, ' ');
  const offset = (Date.parse(toLocal(now, zone).date + 'T' + toLocal(now, zone).time + ':00Z') - Math.floor(now.getTime() / 60000) * 60000) / 60000;
  const found = chrono.en.GB.parse(prose, { instant: now, timezone: offset }, { forwardDate: true }).find(r => r.start.isCertain('hour'));
  if (found) {
    const part = k => String(found.start.get(k)).padStart(2, '0');
    // Without a named zone, use the words as written so a clock change between now and then cannot shift them.
    const local = found.start.isCertain('timezoneOffset') ? toLocal(found.start.date(), zone) : { date: `${found.start.get('year')}-${part('month')}-${part('day')}`, time: `${part('hour')}:${part('minute')}` };
    Object.assign(result, local);
    if (found.end) { const minutes = Math.round((found.end.date() - found.start.date()) / 60000); if (minutes >= 5 && minutes <= 720) result.duration = minutes; }
  }
  const label = prose.match(/^\s*(?:subject|topic|title|event|what)\s*:\s*(.+)$/im);
  const first = prose.split(/\r?\n/).map(l => l.trim()).find(l => l.length > 3 && !/^(hi|hello|hey|dear|when|time|date|join)\b/i.test(l));
  const title = (label ? label[1] : first || '').trim();
  if (title && title.length <= 100) result.title = title;
  return result;
}
module.exports = { PLATFORMS, httpsLink, identify, findLinks, joinLink, parseInvite, allowLocalLinks };
