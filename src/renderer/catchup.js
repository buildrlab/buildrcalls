import { h, app, request, dialog, toast, clock } from './ui.js';
// "What did I miss?" for a call that is still recording.
let waiting = null;
window.buildr.on('answer', ({ token, text }) => { if (waiting?.token === token) { waiting.text += text; waiting.draw(); } });

export async function catchUp(call) {
  if (!app.state.speech.installed) return toast(app.state.download ? 'The speech model is still downloading.' : 'This needs the speech model. Download it under Settings, Transcripts.', 'error');
  const body = h('div', { class: 'catchup' }, h('p', { class: 'muted' }, 'Listening back to the call so far…'), h('progress')), box = dialog(`What did I miss in “${call.title}”?`, body), mine = waiting = { token: crypto.randomUUID(), text: '', draw() {} };
  const lines = text => text.split(/\n+/).filter(Boolean).map(t => h('p', {}, t.replaceAll('**', '')));
  const answer = h('div', { class: 'told' }); let done = false;
  mine.draw = () => { if (!answer.isConnected) body.replaceChildren(answer); answer.replaceChildren(...lines(mine.text)); };
  const shown = setInterval(() => { const job = app.state.transcribing[`${call.id}:live`], bar = body.querySelector('progress'); if (bar && job?.progress) { bar.max = 1; bar.value = job.progress; } }, 300);
  // Closing the box stops the listening too, so it does not slow the computer for nothing.
  box.addEventListener('close', () => { clearInterval(shown); if (waiting === mine) waiting = null; if (!done) request('cancelCatchUp', call.id).catch(() => {}); });
  try {
    const { text, segments, upto } = await request('catchUp', { id: call.id, token: mine.token });
    const recent = segments.filter(s => s.end > upto - 180);
    body.replaceChildren(...(!segments.length ? [h('p', {}, 'Nobody has spoken yet.')] : [text && h('div', { class: 'told' }, lines(text)),
      h('h3', {}, recent.length ? 'The last three minutes' : 'The last thing said'), h('div', { class: 'lines' }, (recent.length ? recent : segments.slice(-3)).map(s => h('p', { class: 'line' }, h('time', {}, clock(s.start)), h('span', {}, s.text)))),
      !app.state.aiReady && h('p', { class: 'muted small' }, 'With a Claude API key in Settings, this starts with a short summary of everything so far.')].filter(Boolean)));
  } catch (error) { if (box.open) body.replaceChildren(h('p', { class: 'form-error' }, error.message)); }
  finally { done = true; clearInterval(shown); }
}
