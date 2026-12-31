import { h, app, act, request, recordings, relativeDay, clock, toast } from '../ui.js';
let show = 'open';

export const openCount = () => app.state.calls.reduce((n, c) => n + (c.file ? (c.actions || []).filter(a => !a.done).length : 0), 0);
// Everything that calls have left to do, newest call first.
export function todo(root) {
  const calls = recordings().map(call => ({ call, items: (call.actions || []).filter(a => Boolean(a.done) === (show === 'done')) })).filter(g => g.items.length);
  const say = a => [a.text, [a.owner, a.due].filter(Boolean).join(', ')].filter(Boolean).join(' – ');
  const copy = act(() => request('copy', calls.map(({ call, items }) => `${call.title}\n${items.map(a => `• ${say(a)}`).join('\n')}`).join('\n\n')), 'Copied. Paste it wherever you keep your list.');
  const pick = (value, label) => h('button', { 'aria-pressed': String(show === value), data: { key: 'show-' + value }, onclick: () => { show = value; todo(root); } }, label);
  const any = recordings().some(c => c.actions?.length);
  root.replaceChildren(h('header', { class: 'split' }, h('div', {}, h('h1', {}, 'To do'), h('p', {}, 'What people on your calls said to do.')), calls.length ? h('button', { onclick: copy }, 'Copy list') : ''),
    any ? h('div', { class: 'choices', role: 'group', 'aria-label': 'Show' }, pick('open', `To do (${openCount()})`), pick('done', 'Done')) : '',
    ...calls.map(({ call, items }) => h('section', {}, h('h2', {}, h('button', { class: 'link', onclick: () => app.go('recording', call.id) }, call.title), h('small', { class: 'muted' }, ` ${relativeDay(call.recordedAt || call.start)}`)), h('div', { class: 'card list' }, items.map(a => h('div', { class: 'item todo' },
      h('label', {}, h('input', { type: 'checkbox', checked: a.done, data: { key: 'todo-' + a.id }, onchange: e => request('updateCall', call.id, { action: { id: a.id, done: e.target.checked } }).catch(x => toast(x.message, 'error')) }), h('span', {}, a.text, (a.owner || a.due) && h('small', {}, ` ${[a.owner, a.due].filter(Boolean).join(', ')}`))),
      call.videoRemoved ? '' : h('button', { class: 'cite', 'aria-label': `Hear it, at ${clock(a.at)}`, onclick: () => app.go('recording', call.id, a.at) }, clock(a.at))))))),
    calls.length ? '' : h('p', { class: 'muted' }, !any ? 'When Claude writes up a call, anything you were asked to do is listed here.' : show === 'open' ? 'Nothing left to do.' : 'Nothing ticked off yet.'));
}
