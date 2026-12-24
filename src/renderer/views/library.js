import { h, app, act, request, recordings, clock, toast, size } from '../ui.js';
import { askBox } from '../ask.js';
import { recordingRow } from './today.js';
let query = '', results = null, timer = null, turn = 0;

export function library(root) {
  const list = h('div', { class: 'card list' }), box = h('input', { type: 'search', placeholder: 'Search everything said in your calls', 'aria-label': 'Search recordings', value: query });
  const draw = () => {
    const all = recordings(), hits = results && new Map(results.map(r => [r.id, r])), shown = hits ? all.filter(c => hits.has(c.id)) : all;
    list.replaceChildren(...shown.map(call => {
      const found = hits?.get(call.id), row = recordingRow(call);
      return found?.hits.length ? h('div', { class: 'found' }, row, h('div', { class: 'hits' }, found.hits.map(s => h('button', { class: 'hit', onclick: () => app.go('recording', call.id, s.start) }, h('time', {}, clock(s.start)), h('span', {}, s.text))), found.total > found.hits.length && h('small', { class: 'muted' }, `${found.total - found.hits.length} more in this call`))) : row;
    }));
    if (!shown.length) list.replaceChildren(h('p', { class: 'muted pad' }, hits ? `Nothing found for “${query}”.` : 'Recordings appear here once a call has been recorded. You can also drop a video or sound file here.'));
  };
  const run = async () => { const mine = ++turn; results = query.trim() ? await request('search', query).catch(e => { toast(e.message, 'error'); return []; }) : null; if (mine === turn) draw(); };
  box.addEventListener('input', () => { query = box.value; clearTimeout(timer); timer = setTimeout(run, 200); });
  const total = recordings().reduce((n, c) => n + (c.bytes || 0), 0);
  root.replaceChildren(h('header', { class: 'split' }, h('div', {}, h('h1', {}, 'Library'), h('p', {}, recordings().length ? `${recordings().length} ${recordings().length === 1 ? 'recording' : 'recordings'}, ${size(total)}` : 'Your recorded calls')), h('button', { onclick: act(() => request('addFile')) }, 'Add a file')),
    box, list, recordings().some(c => c.transcribed) ? h('section', {}, h('h2', {}, 'Ask about all your calls'), askBox(null, { placeholder: 'What did they say about pricing?', jump: (id, at) => app.go('recording', id, at) })) : '');
  // A video or sound file can be dropped anywhere on this page.
  root.ondragover = e => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); root.classList.add('dropping'); } };
  root.ondragleave = e => { if (!root.contains(e.relatedTarget)) root.classList.remove('dropping'); };
  root.ondrop = async e => { e.preventDefault(); root.classList.remove('dropping'); try { const ids = await request('addPaths', [...e.dataTransfer.files].map(f => window.buildr.pathOf(f))); toast(ids.length ? `${ids.length} ${ids.length === 1 ? 'recording' : 'recordings'} added.` : 'Only video and sound files that are not already here can be added.', ids.length ? '' : 'error'); } catch (error) { toast(error.message, 'error'); } };
  draw(); if (query) run();
  return { update: () => { draw(); if (query) run(); }, leave() { root.ondragover = root.ondragleave = root.ondrop = null; root.classList.remove('dropping'); } };
}
