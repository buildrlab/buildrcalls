// Small helpers shared by every view. Text always goes in as text, never as markup.
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else if (key === 'value') el.value = value;
    else if (key === 'data') Object.assign(el.dataset, value);
    else if (value === true) el.setAttribute(key, '');
    else el.setAttribute(key, value);
  }
  el.append(...children.flat(3).filter(c => c !== null && c !== undefined && c !== false && c !== ''));
  if (tag === 'select' && props?.value !== undefined) el.value = props.value;
  return el;
}
export const app = { state: null, go() {}, refresh() {} };
export function toast(text, kind = '') {
  const el = h('div', { class: `toast ${kind}` }, text);
  document.getElementById('toasts').append(el);
  setTimeout(() => el.remove(), kind === 'error' ? 9000 : 5000);
}
export async function request(name, ...args) {
  const reply = await window.buildr.request(name, ...args);
  if (reply.error) throw Error(reply.error);
  return reply.value;
}
// Runs a button's work, blocks a second press meanwhile, and shows any problem.
export function act(work, done) {
  return async event => {
    const button = event?.currentTarget; if (button) button.disabled = true;
    try { const value = await work(event); if (done && value !== false && value !== null) toast(done); }
    catch (error) { toast(error.message, 'error'); }
    finally { if (button) button.disabled = false; }
  };
}
export function dialog(title, body, { wide = false } = {}) {
  const el = h('dialog', { class: wide ? 'wide' : '', 'aria-label': title }, h('div', { class: 'dialog-head' }, h('h2', {}, title), h('button', { class: 'close', 'aria-label': 'Close', onclick: () => el.close() }, '×')), body);
  el.addEventListener('close', () => el.remove());
  document.body.append(el); el.showModal();
  return el;
}
export function confirmBox(title, text, options) {
  return new Promise(resolve => {
    let answer = null;
    const el = dialog(title, h('div', {}, h('p', {}, text), h('div', { class: 'actions' }, options.map(([label, value, style = '']) => h('button', { class: style, onclick: () => { answer = value; el.close(); } }, label)))));
    el.addEventListener('close', () => resolve(answer));
  });
}
// ---- dates and lengths ----
const cache = new Map();
function format(value, options, zone = app.state.timezone) {
  const key = zone + JSON.stringify(options);
  if (!cache.has(key)) cache.set(key, new Intl.DateTimeFormat('en-GB', { ...options, timeZone: zone }));
  return cache.get(key).format(new Date(value));
}
export const time = iso => format(iso, { hour: '2-digit', minute: '2-digit' });
export const day = (iso, long = false) => format(iso, long ? { weekday: 'long', day: 'numeric', month: 'long' } : { weekday: 'short', day: 'numeric', month: 'short' });
export const keyName = key => format(key + 'T12:00:00Z', { weekday: 'long', day: 'numeric', month: 'long' }, 'UTC');
export const dateKey = value => format(value, { year: 'numeric', month: '2-digit', day: '2-digit' }).split('/').reverse().join('-');
export const zoneName = () => app.state.timezone === 'Etc/GMT' ? 'GMT' : app.state.timezone.split('/').pop().replaceAll('_', ' ') + ' time';
export function relativeDay(iso) {
  const diff = Math.round((Date.parse(dateKey(iso)) - Date.parse(dateKey(Date.now()))) / 86400000);
  return diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : diff === -1 ? 'Yesterday' : day(iso);
}
export function clock(seconds) {
  const n = Math.max(0, Math.floor(seconds || 0)), hours = Math.floor(n / 3600), m = Math.floor(n % 3600 / 60), s = String(n % 60).padStart(2, '0');
  return hours ? `${hours}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}
export function minutes(n) { const hours = Math.floor(n / 60), m = Math.round(n % 60); return [hours && `${hours} hr`, (m || !hours) && `${m} min`].filter(Boolean).join(' '); }
export function until(iso) {
  const s = Math.round((Date.parse(iso) - Date.now()) / 1000);
  if (s <= 0) return 'Starting now';
  if (s < 3600) return `in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  if (s < 86400) return `in ${minutes(Math.floor(s / 60))}`;
  const days = Math.round((Date.parse(dateKey(iso)) - Date.parse(dateKey(Date.now()))) / 86400000);
  return days === 1 ? 'tomorrow' : `in ${days} days`;
}
export function size(bytes) { return bytes > 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round((bytes || 0) / 1e6))} MB`; }
// ---- calls ----
export const WAITING = ['scheduled', 'opening'];
export const upcoming = () => app.state.calls.filter(c => WAITING.includes(c.status)).sort((a, b) => a.start.localeCompare(b.start));
export const recordings = () => app.state.calls.filter(c => c.file).sort((a, b) => (b.recordedAt || b.start).localeCompare(a.recordedAt || a.start));
export const REPEAT_NAMES = { '': 'Does not repeat', daily: 'Every day', weekdays: 'Every weekday', weekly: 'Every week', fortnightly: 'Every two weeks', monthly: 'Every month' };
export function status(call) {
  const working = app.state.transcribing[call.id];
  if (working) return ['working', working.waiting ? 'Waiting to transcribe' : `Transcribing ${Math.round(working.progress * 100)}%`];
  if (call.job === 'summarise') return ['working', 'Claude is writing this up'];
  if (call.job === 'trim') return ['working', 'Trimming'];
  return { scheduled: call.record === false ? ['', 'Reminder only'] : ['ready', 'Will record'], opening: call.waiting ? ['warn', 'Waiting for you to join'] : ['ready', 'Open, waiting to start'], recording: ['live', 'Recording'], saving: ['working', 'Saving'], complete: call.transcribed ? ['done', 'Transcribed'] : ['', 'Recorded'], interrupted: ['warn', 'Part recorded'], failed: ['bad', 'Recording failed'], missed: ['bad', 'Missed'], attended: ['', 'Finished'] }[call.status] || ['', ''];
}
export function badge(call) { const [kind, text] = status(call); return text && h('span', { class: `badge ${kind}` }, text); }
// Stopping early cannot be undone, so it is checked. Near the end of the call it stops at once.
export function stopCall(call) {
  return async () => {
    const end = app.state.live[call.id]?.plannedEnd;
    if (end - Date.now() > 120000 && !await confirmBox(`Stop recording “${call.title}”?`, `It is set to record until ${time(end)}. What is recorded so far is kept.`, [['Keep recording', null], ['Stop recording', true, 'danger']])) return false;
    await request('stop', call.id); return true;
  };
}
export function removeCall(call) {
  return async () => {
    const options = [];
    if (call.file) options.push(['Keep the files', { recording: false }], ['Move files to the bin', { recording: true }, 'danger']);
    else if (call.seriesId) options.push(['Only this call', {}], ['This and later calls', { scope: 'series' }, 'danger']);
    else options.push(['Remove', {}, 'danger']);
    const choice = await confirmBox(`Remove “${call.title}”?`, call.file ? 'It will leave your library. Choose what happens to the recording, transcript and write-up on your computer.' : 'It will come off your calendar and will not be recorded.', [['Cancel', null], ...options]);
    if (!choice) return false;
    await request('removeCall', call.id, choice); return true;
  };
}
