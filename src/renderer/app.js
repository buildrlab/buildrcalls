import { h, app, act, request, toast, until, clock } from './ui.js';
import { callForm, recordForm } from './forms.js';
import { today } from './views/today.js';
import { calendar } from './views/calendar.js';
import { library } from './views/library.js';
import { recording } from './views/recording.js';
import { settings } from './views/settings.js';
const views = { today, calendar, library, recording, settings }, root = document.getElementById('view'), bar = document.getElementById('live');
let view = 'today', args = [], page = null, seen = '';

app.go = (name, ...rest) => {
  if (name === 'recording' && view === 'recording' && rest[0] === args[0]) { if (rest[1] !== undefined) page?.seek?.(rest[1]); return; }
  page?.leave?.(); page = null; view = name; args = rest;
  document.querySelector('main').scrollTop = 0; root.className = 'view-' + name;
  page = views[name](root, ...args) || null; seen = signature();
  for (const b of document.querySelectorAll('nav button')) { if (b.dataset.view === (name === 'recording' ? 'library' : name)) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); }
  if (view === name) root.focus({ preventScroll: true });
};
// State arrives often. The page is only redrawn when something it shows has changed, and the focus is put back.
const signature = () => JSON.stringify({ ...app.state, now: 0, live: Object.keys(app.state.live) });
function refresh() {
  if (signature() === seen) return;
  seen = signature();
  if (page?.update) return page.update();
  const focused = document.activeElement?.closest?.('[data-key]'), key = root.contains(focused) && focused.dataset.key, typed = new Map([...root.querySelectorAll('input[data-key]:not([type=checkbox])')].filter(i => i.value).map(i => [i.dataset.key, i.value]));
  views[view](root);
  for (const input of root.querySelectorAll('input[data-key]')) if (typed.has(input.dataset.key)) input.value = typed.get(input.dataset.key);
  if (key) root.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}
const meters = new Map();
function drawLive() {
  const calls = app.state.calls.filter(c => c.status === 'recording');
  if (JSON.stringify(calls.map(c => [c.id, c.title, app.state.live[c.id]?.paused])) !== bar.dataset.shown) {
    bar.dataset.shown = JSON.stringify(calls.map(c => [c.id, c.title, app.state.live[c.id]?.paused])); meters.clear();
    bar.replaceChildren(...calls.map(c => {
      const paused = app.state.live[c.id]?.paused, length = h('span', { class: 'length' }), level = h('meter', { min: 0, max: 1, 'aria-label': 'Sound level' }), hint = h('span', { class: 'hint' }), mark = h('input', { placeholder: 'Bookmark this moment', 'aria-label': 'Bookmark this moment', maxlength: 200, onkeydown: e => { if (e.key === 'Enter') { request('bookmark', c.id, mark.value).then(() => toast('Bookmarked.'), x => toast(x.message, 'error')); mark.value = ''; } } });
      meters.set(c.id, { length, level, hint });
      return h('div', { class: `live${paused ? ' paused' : ''}` }, h('span', { class: 'dot', 'aria-hidden': 'true' }), h('div', { class: 'live-name' }, h('strong', {}, c.title), hint), length, level, mark, h('div', { class: 'actions' }, c.capture === 'window' && c.url && h('button', { onclick: act(() => request('joinCall', c.id)) }, 'Show call'), h('button', { onclick: act(() => request('extend', c.id, 15), 'Fifteen minutes added.') }, 'Add 15 min'), h('button', { onclick: act(() => request('pause', c.id, !paused).then(() => { app.state.live[c.id].paused = !paused; drawLive(); })) }, paused ? 'Resume' : 'Pause'), h('button', { class: 'stop', onclick: act(() => request('stop', c.id)) }, 'Stop')));
    }));
  }
  for (const [id, m] of meters) {
    const live = app.state.live[id]; if (!live) continue;
    m.length.textContent = clock(live.seconds); m.level.value = Math.min(1, Math.sqrt(live.level) * 2);
    m.hint.textContent = live.paused ? 'Paused' : !live.hasSound ? 'No sound is reaching the recording' : !live.heard ? 'Listening, nothing heard yet' : live.quietFor > 60 ? `Quiet for ${Math.floor(live.quietFor / 60)} min` : Date.now() > live.plannedEnd ? 'Running over, still recording' : 'Recording';
  }
}
window.buildr.on('state', state => { const live = state.live; app.state = state; app.state.live = live; drawLive(); refresh(); });
window.buildr.on('live', live => { if (app.state) { app.state.live = live; drawLive(); } });
window.buildr.on('toast', text => toast(text));
window.buildr.on('details', id => page?.details?.(id));
window.buildr.on('go', id => { const call = app.state.calls.find(c => c.id === id); if (call?.file) app.go('recording', id); else if (call) app.go('calendar', call.start); });
setInterval(() => { for (const el of document.querySelectorAll('[data-until]')) el.textContent = until(el.dataset.until); }, 1000);
document.getElementById('add').addEventListener('click', () => callForm());
document.getElementById('record').addEventListener('click', recordForm);
for (const b of document.querySelectorAll('nav button')) b.addEventListener('click', () => app.go(b.dataset.view));
try { app.state = await request('state'); document.body.classList.add(app.state.platform); drawLive(); app.go('today'); } catch (error) { root.replaceChildren(h('p', {}, `BuildrCalls could not start: ${error.message}`)); }
