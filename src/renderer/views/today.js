import { h, app, act, request, upcoming, recordings, relativeDay, time, until, minutes, badge, clock, removeCall, zoneName } from '../ui.js';
import { callForm, recordForm, windowPicker } from '../forms.js';

export function callActions(call, { compact = false } = {}) {
  const waiting = ['scheduled', 'opening'].includes(call.status), key = action => ({ key: `${action}-${call.id}` });
  return h('div', { class: 'actions left' },
    waiting && call.url && h('button', { class: compact ? '' : 'primary', data: key('join'), onclick: act(() => request('joinCall', call.id)) }, 'Join now'),
    waiting && !call.waiting && h('button', { data: key('record'), onclick: act(() => request('recordNow', { id: call.id })) }, 'Record now'),
    waiting && h('button', { data: key('edit'), onclick: () => callForm(call) }, 'Change'),
    call.file && h('button', { data: key('open'), onclick: () => app.go('recording', call.id) }, 'Open recording'),
    !['recording', 'saving'].includes(call.status) && h('button', { class: 'quiet', data: key('remove'), onclick: act(removeCall(call), 'Removed.') }, 'Remove'));
}
function hero(call) {
  if (!call) return h('section', { class: 'hero' }, h('div', {}, h('h2', {}, 'No calls coming up'), h('p', {}, 'Add a call or connect your calendar, and BuildrCalls will open it, record it and write it up.')),
    h('div', { class: 'actions left' }, h('button', { class: 'primary', onclick: () => callForm() }, 'Add a call'), h('button', { onclick: () => app.go('settings', 'calendars') }, 'Connect a calendar')));
  return h('section', { class: 'hero' },
    h('div', { class: 'hero-top' }, h('div', {}, h('p', { class: 'when' }, `${relativeDay(call.start)} at ${time(call.start)}`), h('h2', {}, call.title), h('p', {}, `${call.platform}, ${minutes(call.duration)}`)), h('div', { class: 'countdown', data: { until: call.start } }, until(call.start))),
    h('p', { class: 'plan' }, call.record === false ? 'BuildrCalls will open this on time. It will not record it.' : call.waiting ? `${call.rest ? 'The call’s window closed. If it opens again, recording carries on. If the call is over, remove this.' : 'Waiting for you to join. Recording starts when the call’s window opens, and nothing else is recorded.'}` : call.windowOnly ? `Your browser opens it ${app.state.prefs.leadMinutes} min early. Join, and only the call’s window is recorded.` : call.capture === 'screen' ? `Your browser opens it ${app.state.prefs.leadMinutes} min early. Join, then leave it on your main screen.` : `Opens by itself ${app.state.prefs.leadMinutes} min early and records in the background.`),
    call.windowStatus && h('p', { class: 'note warn' }, call.windowStatus), call.error && h('p', { class: 'note bad' }, call.error),
    call.waiting && h('div', { class: 'actions left' }, h('button', { data: { key: 'pick-window' }, onclick: () => windowPicker(call) }, 'Choose the window'), h('button', { data: { key: 'whole-screen' }, onclick: act(() => request('recordNow', { id: call.id, wholeScreen: true }), 'Recording your main screen.') }, 'Record my whole screen instead')),
    check(call), callActions(call));
}
// What would stop this call being recorded, with the button that puts it right.
const FIXES = { screen: ['Open settings', () => request('openScreenSettings')], folder: ['Choose a folder', () => request('chooseFolder')] };
function check(call) {
  const { ready } = app.state;
  if (ready?.id !== call.id || call.record === false || call.waiting) return null;
  if (!ready.problems.length) return h('p', { class: 'checked' }, 'Checked: this computer is ready to record it.');
  return ready.problems.map(p => h('div', { class: 'note warn fix' }, h('span', {}, p.text), FIXES[p.fix] && h('button', { data: { key: 'fix-' + p.fix }, onclick: act(FIXES[p.fix][1]) }, FIXES[p.fix][0])));
}
const nextPart = title => { const [, name, part] = title.match(/^(.*?)(?: \(part (\d+)\))?$/); return `${name.slice(0, 88)} (part ${Number(part || 1) + 1})`; };
// A recording that ended well before its call was due to finish, for as long as the call may still be on.
function stillOn(list, now) {
  const calls = app.state.calls.some(c => ['recording', 'saving'].includes(c.status) || c.rest) ? [] : list.filter(c => c.recordedAt && c.seconds && !c.trimmed && Date.parse(c.start) + c.duration * 60000 - Math.max(now, Date.parse(c.recordedAt) + c.seconds * 1000) > 120000 && !list.some(l => l.recordedAt > c.recordedAt));
  return calls.length ? h('section', {}, h('h2', {}, 'Stopped early'), h('div', { class: 'card list' }, calls.map(c => h('div', { class: 'item' }, h('div', {}, h('strong', {}, c.title), h('p', {}, `Due to finish at ${time(Date.parse(c.start) + c.duration * 60000)}. Still on? Record the rest as a new recording.`)),
    h('button', { data: { key: 'rest-' + c.id }, onclick: act(() => request('recordNow', { url: c.capture === 'window' ? c.url : '', title: nextPart(c.title), minutes: Math.ceil((Date.parse(c.start) + c.duration * 60000 - Date.now()) / 60000) }), 'Recording.') }, 'Record the rest'))))) : null;
}
// Only what still needs doing is listed, with the button that does it.
function setup() {
  const { state } = app, needs = [], next = upcoming();
  if (state.platform === 'darwin' && state.screenAccess !== 'granted' && next.some(c => c.capture === 'screen' && c.record !== false)) needs.push(['Allow screen recording', 'A call coming up records your screen, and macOS has not allowed that yet.', 'Open settings', act(() => request('openScreenSettings'))]);
  if (!state.speech.installed && !state.download) needs.push(['Turn on transcripts', `One download of ${state.speech.megabytes} MB. After that, transcripts are made on this computer.`, 'Download', act(() => request('downloadModel'), 'Transcripts are on.')]);
  if (state.download) needs.push(['Downloading the speech model', `${Math.round(state.download.done / 1e6)} of ${Math.round(state.download.total / 1e6)} MB`, 'Stop', act(() => request('cancelDownload'))]);
  if (!state.aiReady) needs.push(['Turn on write-ups', 'Claude can summarise each call, list what to do, and answer questions. It needs an API key.', 'Set up', () => app.go('settings', 'claude')]);
  return needs.length ? h('section', {}, h('h2', {}, 'Finish setting up'), h('div', { class: 'card list' }, needs.map(([title, text, label, run]) => h('div', { class: 'item' }, h('div', {}, h('strong', {}, title), h('p', {}, text)), h('button', { onclick: run }, label))))) : null;
}
export function todos(limit) {
  const open = recordings().flatMap(c => (c.actions || []).filter(a => !a.done).map(a => ({ ...a, call: c })));
  if (!open.length) return null;
  return h('section', {}, h('h2', {}, 'To do from your calls'), h('div', { class: 'card list' }, open.slice(0, limit).map(a => h('div', { class: 'item todo' },
    h('label', {}, h('input', { type: 'checkbox', data: { key: 'todo-' + a.id }, onchange: act(() => request('updateCall', a.call.id, { action: { id: a.id, done: true } })) }), h('span', {}, a.text, a.due && h('small', {}, ` ${a.due}`))),
    h('button', { class: 'link', onclick: () => app.go('recording', a.call.id, a.at) }, a.call.title)))), open.length > limit && h('button', { class: 'link more', onclick: () => app.go('todo') }, `See all ${open.length}`));
}
export function recordingRow(call, extra) {
  return h('button', { class: 'item recording', data: { key: 'rec-' + call.id }, onclick: () => app.go('recording', call.id) },
    h('div', {}, h('strong', {}, call.title), h('p', {}, call.headline || call.error || [call.platform, call.seconds && clock(call.seconds)].filter(Boolean).join(', ')), extra),
    h('div', { class: 'item-side' }, h('span', {}, relativeDay(call.recordedAt || call.start)), badge(call)));
}
export function today(root) {
  const next = upcoming(), list = recordings(), now = Date.now(), missed = app.state.calls.filter(c => ['missed', 'failed'].includes(c.status) && now - Date.parse(c.start) < 7 * 86400000);
  root.replaceChildren(h('header', {}, h('h1', {}, 'Today'), h('p', {}, new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: app.state.timezone }).format(now) + `, ${zoneName()}`)),
    hero(next[0]),
    ...[missed.length ? h('section', {}, h('h2', {}, 'Not recorded'), h('div', { class: 'card list' }, missed.map(c => h('div', { class: 'item' }, h('div', {}, h('strong', {}, c.title), h('p', {}, `${relativeDay(c.start)} at ${time(c.start)}. ${c.error || ''}`)), h('button', { class: 'quiet', onclick: act(() => request('removeCall', c.id)) }, 'Dismiss'))))) : null,
      stillOn(list, now), setup(), todos(6),
      next.length > 1 ? h('section', {}, h('h2', {}, 'Coming up'), h('div', { class: 'card list' }, next.slice(1, 6).map(c => h('button', { class: 'item recording', data: { key: 'up-' + c.id }, onclick: () => app.go('calendar', c.start) }, h('div', {}, h('strong', {}, c.title), h('p', {}, `${c.platform}, ${minutes(c.duration)}`)), h('div', { class: 'item-side' }, h('span', {}, `${relativeDay(c.start)} ${time(c.start)}`), badge(c)))))) : null,
      list.length ? h('section', {}, h('h2', {}, 'Latest recordings'), h('div', { class: 'card list' }, list.slice(0, 5).map(c => recordingRow(c)))) : null,
      !next.length && !list.length ? h('section', { class: 'empty' }, h('p', {}, 'Want to see it work first? Record any web page or your screen for a minute.'), h('button', { onclick: recordForm }, 'Try a recording')) : null].filter(Boolean));
}
