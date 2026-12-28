import { h, app, act, request, clock, day, time, badge, removeCall, toast, size } from '../ui.js';
import { askBox } from '../ask.js';
const SPEEDS = [1, 1.25, 1.5, 1.75, 2];
let tab = 'summary', speed = 1;

export function recording(root, id, startAt) {
  const get = () => app.state.calls.find(c => c.id === id);
  let call = get(), data = { transcript: null, summary: null }, segments = [], rows = [], current = -1, notesTimer = null, loaded = false;
  if (!call?.file) { app.go('library'); return {}; }
  const player = h('video', { controls: true, preload: 'metadata', src: call.videoRemoved ? null : `buildrcalls://app/media/${id}` }), marks = h('div', { class: 'marks' }), top = h('div', {}), panel = h('div', { class: 'panel', role: 'tabpanel' });
  player.playbackRate = speed;
  const jump = (at, play = true) => { player.currentTime = Math.max(0, at); if (play) player.play().catch(() => {}); };
  const seek = (_id, at) => jump(at);
  const at = (seconds, label = clock(seconds)) => h('button', { class: 'cite', onclick: () => jump(seconds) }, label);
  player.addEventListener('error', () => request('checkFile', id).then(() => toast('This file could not be played here. Use “Show file” to open it in another player.', 'error'), e => toast(e.message, 'error')), { once: true });
  player.addEventListener('loadedmetadata', () => { if (startAt) jump(startAt, false); if (Number.isFinite(player.duration)) { if (!get()?.seconds) request('updateCall', id, { seconds: player.duration }).catch(() => {}); drawMarks(); } });
  player.addEventListener('timeupdate', () => follow());

  const pickSpeed = h('select', { 'aria-label': 'Speed', value: String(speed), onchange: e => { speed = Number(e.target.value); player.playbackRate = speed; } }, SPEEDS.map(s => h('option', { value: s }, `${s}×`)));
  const addMark = act(async () => { const label = prompted.value.trim(); await request('updateCall', id, { addBookmark: { at: player.currentTime, label } }); prompted.value = ''; }, 'Bookmarked.');
  const prompted = h('input', { placeholder: 'Bookmark this moment', 'aria-label': 'Bookmark label', maxlength: 200, onkeydown: e => { if (e.key === 'Enter') addMark(); } });

  function drawTop() {
    const formats = h('select', { 'aria-label': 'Save a copy as', onchange: async e => { const f = e.target.value; e.target.value = ''; try { if (await request('exportCall', id, f)) toast('Saved.'); } catch (error) { toast(error.message, 'error'); } } }, h('option', { value: '' }, 'Save a copy'), h('option', { value: 'md' }, 'Everything (Markdown)'), h('option', { value: 'txt' }, 'Transcript (text)'), h('option', { value: 'srt' }, 'Subtitles (SRT)'), h('option', { value: 'vtt' }, 'Subtitles (VTT)'));
    const title = h('input', { class: 'title', value: call.title, maxlength: 100, 'aria-label': 'Name', onchange: () => request('updateCall', id, { title: title.value }).catch(e => toast(e.message, 'error')) });
    top.replaceChildren(h('button', { class: 'link', onclick: () => app.go('library') }, 'Library'), h('header', { class: 'split' }, h('div', { class: 'grow' }, h('h1', { class: 'hidden' }, call.title), title, h('p', {}, `${day(call.recordedAt || call.start, true)} at ${time(call.recordedAt || call.start)}, ${[call.platform, call.seconds && clock(call.seconds), size(call.bytes)].filter(Boolean).join(', ')} `, badge(call))),
      h('div', { class: 'actions' }, call.transcribed && formats, h('button', { onclick: act(() => request('showFile', id)), disabled: Boolean(call.videoRemoved) }, 'Show file'), h('button', { class: 'quiet', onclick: act(async () => { if (await removeCall(call)()) app.go('library'); }) }, 'Remove'))),
    call.videoRemoved ? h('p', { class: 'note' }, `The video went to the bin on ${day(call.videoRemoved, true)}, as you chose in Settings. Everything else is kept.`) : call.error ? h('p', { class: 'note warn' }, call.error) : '');
  }
  function drawMarks() {
    const length = player.duration || call.seconds || 0;
    marks.replaceChildren(...(length && Number.isFinite(length) ? [...(data.summary?.chapters || []).map(c => ({ at: c.at, label: c.title, kind: 'chapter' })), ...(call.bookmarks || []).map(b => ({ ...b, kind: 'bookmark' }))].map(m => { const b = h('button', { class: m.kind, title: `${clock(m.at)} ${m.label}`, 'aria-label': `${m.label}, ${clock(m.at)}`, onclick: () => jump(m.at) }); b.style.left = `${Math.min(99.5, m.at / length * 100)}%`; return b; }) : []));
  }
  const working = () => app.state.transcribing[id] || get()?.job;
  function transcribePrompt() {
    const job = app.state.transcribing[id];
    if (job) return h('div', { class: 'blank' }, h('p', {}, job.waiting ? 'Waiting for another transcript to finish.' : `Writing the transcript, ${Math.round(job.progress * 100)}% done. You can leave this page.`), h('progress', { max: 1, value: job.progress }), h('button', { onclick: act(() => request('cancelTranscribe', id)) }, 'Stop'));
    if (!app.state.speech.installed) return h('div', { class: 'blank' }, h('p', {}, 'Transcripts need one download first. They are then made on this computer.'), h('button', { class: 'primary', onclick: () => app.go('settings', 'transcripts') }, 'Set up transcripts'));
    return h('div', { class: 'blank' }, h('p', {}, 'This recording has no transcript yet.'), h('button', { class: 'primary', onclick: act(() => request('transcribe', id)) }, 'Transcribe'));
  }
  const views = {
    summary() {
      const s = data.summary;
      if (call.job === 'summarise') return h('div', { class: 'blank' }, h('p', {}, 'Claude is writing this up. It usually takes under a minute.'), h('progress'));
      if (!s) return !segments.length && !data.transcript ? transcribePrompt() : h('div', { class: 'blank' }, h('p', {}, app.state.aiReady ? 'Claude can read the transcript and write up the main points.' : 'Add a Claude API key to get a summary, the main points and a to-do list. Only the transcript is sent, never the video.'), app.state.aiReady ? h('button', { class: 'primary', onclick: act(() => request('summarise', id)) }, 'Write this up') : h('button', { class: 'primary', onclick: () => app.go('settings', 'claude') }, 'Set up Claude'));
      return h('div', { class: 'summary' }, h('p', { class: 'headline' }, s.headline), s.summary.split(/\n+/).filter(Boolean).map(p => h('p', {}, p)),
        call.actions?.length > 0 && [h('h3', {}, 'To do'), h('ul', { class: 'checks' }, call.actions.map(a => h('li', {}, h('label', {}, h('input', { type: 'checkbox', checked: a.done, onchange: e => request('updateCall', id, { action: { id: a.id, done: e.target.checked } }).catch(x => toast(x.message, 'error')) }), h('span', {}, a.text, (a.owner || a.due) && h('small', {}, ` ${[a.owner, a.due].filter(Boolean).join(', ')}`))), at(a.at))))],
        h('h3', {}, 'Main points'), h('ul', {}, s.keyPoints.map(k => h('li', {}, k.text, ' ', at(k.at)))),
        s.chapters.length > 0 && [h('h3', {}, 'Chapters'), h('ol', { class: 'chapters' }, s.chapters.map(c => h('li', {}, h('button', { class: 'line', onclick: () => jump(c.at) }, h('time', {}, clock(c.at)), h('span', {}, c.title)))))],
        h('p', { class: 'muted small' }, `Written by Claude from a computer-made transcript, so check anything important. ${s.cost < 0.01 ? 'It cost under 1 cent.' : `It cost about $${s.cost.toFixed(2)}.`} `, h('button', { class: 'link', onclick: act(() => request('summarise', id)) }, 'Write it again')));
    },
    transcript() {
      if (!data.transcript) return transcribePrompt();
      if (!segments.length) return h('div', { class: 'blank' }, h('p', {}, 'No speech was heard in this recording.'), h('button', { onclick: act(() => request('transcribe', id)) }, 'Try again'));
      const find = h('input', { type: 'search', placeholder: 'Find in this transcript', 'aria-label': 'Find in this transcript', oninput: () => { const q = find.value.trim().toLowerCase(); rows.forEach((row, i) => { row.hidden = Boolean(q) && !segments[i].text.toLowerCase().includes(q); }); } });
      rows = segments.map(s => h('button', { class: 'line', onclick: () => jump(s.start) }, h('time', {}, clock(s.start)), h('span', {}, s.text)));
      current = -1; return [find, h('div', { class: 'lines' }, rows)];
    },
    slides() {
      if (!call.slides?.length) return h('div', { class: 'blank' }, h('p', {}, app.state.prefs.slides ? 'No slides were found in this recording. They are picked out while a call records.' : 'Slides are turned off in Settings.'));
      return h('div', { class: 'slides' }, call.slides.map(s => h('button', { onclick: () => jump(s), 'aria-label': `Slide at ${clock(s)}` }, h('img', { src: `buildrcalls://app/slide/${id}/${s}`, alt: '', loading: 'lazy' }), h('time', {}, clock(s)))));
    },
    notes() {
      const text = h('textarea', { rows: 10, placeholder: 'Your own notes. Claude reads these too when it writes up the call.', 'aria-label': 'Notes', value: call.notes || '', oninput: () => { clearTimeout(notesTimer); notesTimer = setTimeout(save, 500); }, onblur: () => save() });
      const save = () => { clearTimeout(notesTimer); if (text.value !== (get()?.notes || '')) request('updateCall', id, { notes: text.value }).catch(e => toast(e.message, 'error')); };
      const list = h('ul', { class: 'bookmarks' }); drawBookmarks = () => list.replaceChildren(...[...(call.bookmarks || [])].sort((a, b) => a.at - b.at).map(b => h('li', {}, h('button', { class: 'line', onclick: () => jump(b.at) }, h('time', {}, clock(b.at)), h('span', {}, b.label)), h('button', { class: 'quiet', 'aria-label': `Remove bookmark ${b.label}`, onclick: act(() => request('updateCall', id, { removeBookmark: b.id })) }, 'Remove'))));
      drawBookmarks(); return [text, h('h3', {}, 'Bookmarks'), list, !call.bookmarks?.length && h('p', { class: 'muted' }, 'Bookmark a moment with the box under the video, or while a call is recording.')];
    },
    ask: () => segments.length ? askBox(id, { placeholder: 'Ask about this call', ideas: ['What should I do next?', 'What numbers or prices were mentioned?', 'What was the best advice?'], jump: seek }) : transcribePrompt()
  };
  let drawBookmarks = () => {};
  const names = { summary: 'Write-up', transcript: 'Transcript', slides: 'Slides', notes: 'Notes', ask: 'Ask' }, tabs = h('div', { class: 'tabs', role: 'tablist' }, Object.entries(names).map(([key, label]) => h('button', { role: 'tab', data: { tab: key }, onclick: () => { tab = key; draw(); } }, label)));
  function draw() { for (const b of tabs.children) b.setAttribute('aria-selected', String(b.dataset.tab === tab)); drawBookmarks = () => {}; rows = []; panel.replaceChildren(...[loaded ? views[tab]() : h('p', { class: 'muted' }, 'Loading…')].flat().filter(Boolean)); follow(true); }
  // Keeps the line being spoken in view, unless the person is scrolling or searching the transcript.
  let handsOff = 0; panel.addEventListener('wheel', () => { handsOff = Date.now(); }, { passive: true });
  function follow(force) {
    if (!rows.length) return;
    const now = player.currentTime; let i = segments.findLastIndex(s => s.start <= now + 0.2);
    if (i === current && !force) return;
    rows[current]?.classList.remove('now'); current = i;
    if (i < 0) return;
    rows[i].classList.add('now');
    if (!player.paused && Date.now() - handsOff > 5000 && !rows[i].hidden) panel.scrollTo({ top: rows[i].offsetTop - panel.clientHeight / 3, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  async function load() { data = await request('details', id).catch(e => { toast(e.message, 'error'); return data; }); segments = data.transcript?.segments || []; loaded = true; draw(); drawMarks(); drawCaptions(); }
  // Added once the transcript is there, which may be while this page is open, and again if it is remade.
  function drawCaptions() {
    const showing = player.textTracks[0]?.mode === 'showing';
    player.replaceChildren(...(segments.length ? [h('track', { kind: 'captions', label: 'Captions', src: `buildrcalls://app/captions/${id}?${Date.now()}` })] : []));
    if (showing && player.textTracks[0]) player.textTracks[0].mode = 'showing';
  }
  const keys = event => {
    if (event.target.closest('input,textarea,select,button,dialog,video') || event.metaKey || event.ctrlKey || event.altKey) return;
    const move = { ArrowLeft: -10, ArrowRight: 10 }[event.key];
    if (move) jump(player.currentTime + move, !player.paused); else if (event.key === ' ') { if (player.paused) player.play().catch(() => {}); else player.pause(); } else return;
    event.preventDefault();
  };
  document.addEventListener('keydown', keys);
  drawTop(); draw();
  root.replaceChildren(top, h('div', { class: 'recording-layout' }, h('div', { class: 'stage', hidden: Boolean(call.videoRemoved) }, player, marks, h('div', { class: 'under' }, prompted, h('button', { onclick: addMark }, 'Bookmark'), h('button', { onclick: () => jump(player.currentTime - 10, !player.paused) }, 'Back 10 s'), h('button', { onclick: () => jump(player.currentTime + 30, !player.paused) }, 'On 30 s'), pickSpeed), app.state.prefs.keepVideoDays > 0 && !call.added && h('label', { class: 'keep' }, h('input', { type: 'checkbox', checked: Boolean(call.keep), onchange: e => request('updateCall', id, { keep: e.target.checked }).catch(x => toast(x.message, 'error')) }), 'Always keep this video')), h('div', { class: 'side card' }, tabs, panel)));
  load();
  let before = JSON.stringify([call, working()]);
  return {
    update() {
      call = get(); if (!call) return app.go('library');
      const after = JSON.stringify([call, working()]); if (after === before) return;
      const was = JSON.parse(before)[0]; before = after;
      if (!top.contains(document.activeElement) || document.activeElement.tagName !== 'INPUT') drawTop();
      drawMarks();
      if (tab === 'notes') drawBookmarks(); else if (tab === 'summary' && was.actions && JSON.stringify(was.actions) !== JSON.stringify(call.actions) && was.job === call.job) return; else if (tab !== 'ask' && !(tab === 'transcript' && segments.length && !working())) draw();
    },
    details(which) { if (which === id) load(); },
    seek: seconds => jump(seconds, false),
    leave() { document.removeEventListener('keydown', keys); player.pause(); player.removeAttribute('src'); player.load(); }
  };
}
