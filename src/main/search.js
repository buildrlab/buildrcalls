'use strict';
// Search over transcripts. Used by the search box, and to choose which passages to give Claude for a question that
// spans many calls.
const COMMON = new Set('a an and are as at be been but by can could did do does for from had has have he her his how i if in is it its just me my no not of on or our said say says she should so some than that the their them then there these they this to up us was we were what when where which who why will with would you your about any all call calls tell'.split(' '));
const words = text => String(text).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z0-9]+/g) || [];
const stem = w => w.length > 4 ? w.replace(/(ing|ers|er|ed|es|s)$/, '') : w.replace(/s$/, '');
const terms = text => [...new Set(words(text).filter(w => !COMMON.has(w)).map(stem))];

// Every word must appear; words match by their start, so "invoic" finds "invoice". Returns the matching segments.
function find(segments, query) {
  const wanted = words(query);
  if (!wanted.length) return [];
  return segments.filter(s => { const have = words(s.text); return wanted.every(w => have.some(h => h.startsWith(w))); });
}
// Groups segments into passages of about a minute.
function passages(segments, seconds = 60) {
  const out = [];
  for (const s of segments) {
    const p = out.at(-1);
    if (p && s.end - p.start <= seconds) { p.text += ' ' + s.text; p.end = s.end; } else out.push({ ...s });
  }
  return out;
}
// Ranks passages from all calls with BM25 and returns the best ones, in call and time order.
function best(calls, question, limit = 40) {
  const wanted = terms(question), docs = [];
  for (const { id, segments } of calls) for (const p of passages(segments)) docs.push({ id, ...p, tokens: words(p.text).map(stem) });
  if (!wanted.length || !docs.length) return [];
  const average = docs.reduce((n, d) => n + d.tokens.length, 0) / docs.length || 1;
  const weight = new Map(wanted.map(w => { const n = docs.filter(d => d.tokens.includes(w)).length; return [w, Math.log(1 + (docs.length - n + 0.5) / (n + 0.5))]; }));
  for (const d of docs) d.score = wanted.reduce((sum, w) => { const f = d.tokens.filter(t => t === w).length; return sum + weight.get(w) * f * 2.2 / (f + 1.2 * (0.25 + 0.75 * d.tokens.length / average)); }, 0);
  const order = new Map(calls.map((c, i) => [c.id, i]));
  return docs.filter(d => d.score > 0).sort((a, b) => b.score - a.score).slice(0, limit).sort((a, b) => order.get(a.id) - order.get(b.id) || a.start - b.start).map(({ id, start, end, text }) => ({ id, start, end, text }));
}
module.exports = { find, best, words };
