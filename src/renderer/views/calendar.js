import { h, app, dateKey, time, minutes, badge, keyName, zoneName } from '../ui.js';
import { callForm } from '../forms.js';
import { callActions } from './today.js';
let selected = '', month = '';
const iso = (y, m, d) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);

export function calendar(root, arg) {
  if (arg) { selected = dateKey(arg); month = selected.slice(0, 7); }
  selected ||= dateKey(Date.now()); month ||= selected.slice(0, 7);
  const [y, m] = month.split('-').map(Number), lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7, days = new Date(Date.UTC(y, m, 0)).getUTCDate(), today = dateKey(Date.now());
  const byDay = Map.groupBy([...app.state.calls].filter(c => !c.added).sort((a, b) => a.start.localeCompare(b.start)), c => dateKey(c.start));
  const again = () => calendar(root), shift = n => () => { month = iso(y, m - 1 + n, 1).slice(0, 7); again(); };
  const choose = key => { selected = key; if (!key.startsWith(month)) month = key.slice(0, 7); again(); root.querySelector(`[data-key="day-${key}"]`)?.focus(); };
  const arrows = event => { const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key]; if (!step) return; event.preventDefault(); const [a, b, c] = event.currentTarget.dataset.key.slice(4).split('-').map(Number); choose(iso(a, b - 1, c + step)); };
  const cells = Array.from({ length: Math.ceil((lead + days) / 7) * 7 }, (_, i) => iso(y, m - 1, 1 - lead + i)).map(key => {
    const calls = byDay.get(key) || [];
    return h('button', { class: `day${key.startsWith(month) ? '' : ' out'}${key === today ? ' today' : ''}`, 'aria-pressed': String(key === selected), 'aria-label': `${keyName(key)}, ${calls.length} ${calls.length === 1 ? 'call' : 'calls'}`, tabindex: key === selected ? 0 : -1, data: { key: 'day-' + key }, onclick: () => choose(key), onkeydown: arrows, ondblclick: () => callForm(null, key) },
      h('span', { class: 'number' }, Number(key.slice(8))), calls.slice(0, 3).map(c => h('span', { class: `chip ${c.status}${c.record === false ? ' plain' : ''}` }, h('b', {}, time(c.start)), ' ', c.title)), calls.length > 3 && h('span', { class: 'more' }, `${calls.length - 3} more`));
  });
  const calls = byDay.get(selected) || [];
  root.replaceChildren(h('header', { class: 'split' }, h('div', {}, h('h1', {}, new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(Date.UTC(y, m - 1, 1))), h('p', {}, zoneName())),
    h('div', { class: 'actions' }, h('button', { 'aria-label': 'Previous month', data: { key: 'prev' }, onclick: shift(-1) }, '‹'), h('button', { data: { key: 'now' }, onclick: () => choose(today) }, 'Today'), h('button', { 'aria-label': 'Next month', data: { key: 'next' }, onclick: shift(1) }, '›'))),
  h('div', { class: 'calendar-layout' },
    h('div', { class: 'card month' }, h('div', { class: 'weekdays', 'aria-hidden': 'true' }, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => h('span', {}, d))), h('div', { class: 'days' }, cells)),
    h('section', { class: 'agenda' }, h('h2', {}, keyName(selected)),
      calls.length ? calls.map(c => h('div', { class: 'card call' }, h('div', { class: 'call-top' }, h('strong', {}, c.title), badge(c)), h('p', {}, `${time(c.start)}, ${minutes(c.duration)}, ${c.platform}`), (c.windowStatus || c.error) && h('p', { class: 'note warn' }, c.windowStatus || c.error), callActions(c, { compact: true }))) : h('p', { class: 'muted' }, 'Nothing planned.'),
      selected >= today && h('button', { onclick: () => callForm(null, selected) }, 'Add a call on this day'))));
}
