import { h, app, request, toast } from './ui.js';
// A question box with its answers. Used for one call, and for all of them. Conversations last until the app closes.
const talks = new Map();
let waiting = null;
window.buildr.on('answer', ({ token, text }) => { if (waiting?.token === token) { waiting.entry.answer += text; waiting.draw(); } });
const toSeconds = t => t.split(':').map(Number).reduce((n, p) => n * 60 + p, 0);

// Turns [C2 12:40] into a button that opens that moment.
function rich(text, sources, jump) {
  return text.split(/\n{2,}/).filter(Boolean).map(block => h('p', {}, block.split(/(\[[A-Z]\d*\s+[\d:]+(?:\s*[,;]\s*(?:[A-Z]\d*\s+)?[\d:]+)*\]|\*\*[^*]+\*\*)/).map(part => {
    if (part.startsWith('**')) return h('strong', {}, part.slice(2, -2));
    const cite = /^\[([A-Z]\d*)\s/.exec(part);
    if (!cite) return part;
    let ref = cite[1];
    return part.slice(1, -1).split(/[,;]/).map(piece => {
      const [, own, at] = /(?:([A-Z]\d*)\s+)?([\d:]+)/.exec(piece.trim()) || []; if (own) ref = own;
      const source = sources?.[ref]; if (!at || (sources && !source)) return '';
      return h('button', { class: 'cite', title: source?.title, disabled: !source, onclick: () => jump(source.id, toSeconds(at)) }, sources && Object.keys(sources).length > 1 ? `${source.title}, ${at}` : at);
    });
  })));
}
export function askBox(id, { placeholder, ideas = [], jump }) {
  const key = id || 'all'; if (!talks.has(key)) talks.set(key, []);
  const talk = talks.get(key), log = h('div', { class: 'talk', 'aria-live': 'polite' }), input = h('input', { placeholder, 'aria-label': 'Your question', maxlength: 2000 }), button = h('button', { class: 'primary' }, 'Ask');
  const draw = () => log.replaceChildren(...talk.map(t => h('div', { class: 'turn' }, h('p', { class: 'question' }, t.question), t.answer ? rich(t.answer, t.sources, jump) : h('p', { class: 'muted' }, t.error || 'Reading…'), t.cost !== undefined && h('small', { class: 'muted' }, t.cost < 0.01 ? 'Cost under 1 cent' : `Cost about $${t.cost.toFixed(2)}`))));
  const ask = async question => {
    if (!question.trim() || waiting) return;
    const entry = { question: question.trim(), answer: '' }, token = String(Math.random()), history = talk.filter(t => t.answer && !t.error).map(({ question: q, answer }) => ({ question: q, answer }));
    talk.push(entry); waiting = { token, entry, draw }; input.value = ''; button.disabled = true; draw(); log.lastElementChild.scrollIntoView({ block: 'nearest' });
    try { const { text, sources, cost } = await request('ask', { token, id, question: entry.question, history }); Object.assign(entry, { answer: text, sources, cost }); }
    catch (error) { entry.answer = ''; entry.error = error.message; toast(error.message, 'error'); }
    waiting = null; button.disabled = false; draw();
  };
  draw();
  if (!app.state.aiReady) return h('div', { class: 'ask' }, h('p', { class: 'muted' }, 'Claude can answer questions about your calls once you add an API key.'), h('button', { onclick: () => app.go('settings', 'claude') }, 'Set up Claude'));
  return h('div', { class: 'ask' }, log, !talk.length && ideas.length > 0 && h('div', { class: 'ideas' }, ideas.map(q => h('button', { onclick: event => { event.currentTarget.parentElement.remove(); ask(q); } }, q))), h('form', { onsubmit: event => { event.preventDefault(); ask(input.value); } }, input, button));
}
