'use strict';
// Transcripts are saved beside their recording as `<recording>.transcript.json`, so they travel with it to Google Drive.
const fs = require('node:fs/promises');
const pathFor = recording => recording + '.transcript.json';
const summaryPath = recording => recording + '.summary.json';

async function readJson(file) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT' || error instanceof SyntaxError) return null; throw error; }
}
async function writeJson(file, value) {
  await fs.writeFile(file + '.tmp', JSON.stringify(value, null, 1), { mode: 0o600 });
  await fs.rename(file + '.tmp', file);
}
async function read(recording) { const value = await readJson(pathFor(recording)); return Array.isArray(value?.segments) ? value : null; }
const write = (recording, value) => writeJson(pathFor(recording), { version: 2, ...value });
const readSummary = recording => readJson(summaryPath(recording));
const writeSummary = (recording, value) => writeJson(summaryPath(recording), { version: 1, ...value });

// Turns the model's word pieces and their times into sentences, so each one can be clicked. A piece that starts a word
// starts with a space. Long sentences are cut at a word, and a long pause always starts a new line.
function sentences({ tokens = [], timestamps = [], durations = [] }, offset = 0, longest = 15, pause = 1.5) {
  const out = []; let current = null;
  tokens.forEach((raw, i) => {
    const token = raw.replaceAll('▁', ' '), start = offset + timestamps[i], end = start + (durations[i] || 0.08), newWord = /^\s/.test(token);
    if (current && newWord && (/[.?!]["”’]?$/.test(current.text) || end - current.start > longest || start - current.end > pause)) { out.push(current); current = null; }
    if (current) { current.text += token; current.end = end; } else current = { start, end, text: token };
  });
  if (current) out.push(current);
  return out;
}
// Models sometimes invent text over silence: bracketed sound labels, and one phrase repeated for minutes.
const SOUND_LABEL = /^[\s♪]*([[(*][^\])*]*[\])*][\s♪.]*)*$/;
function tidy(segments) {
  const kept = [];
  let repeats = 0;
  for (const s of segments) {
    const text = String(s.text || '').replace(/\s+/g, ' ').trim();
    if (!text || SOUND_LABEL.test(text) || !Number.isFinite(s.start) || !Number.isFinite(s.end)) continue;
    const previous = kept.at(-1);
    repeats = previous && previous.text.toLowerCase() === text.toLowerCase() ? repeats + 1 : 0;
    if (repeats >= 2) continue;
    kept.push({ start: Math.round(s.start * 100) / 100, end: Math.round(Math.max(s.start, s.end) * 100) / 100, text });
  }
  return kept;
}
function clock(seconds) {
  const n = Math.max(0, Math.floor(seconds)), h = Math.floor(n / 3600), m = Math.floor(n % 3600 / 60), s = String(n % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}
function stamp(seconds, mark) {
  const ms = Math.max(0, Math.round(seconds * 1000)), pad = (v, n = 2) => String(v).padStart(n, '0');
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}${mark}${pad(ms % 1000, 3)}`;
}
// Joins short segments into readable paragraphs, breaking at pauses and at sentence ends.
function paragraphs(segments, longest = 45) {
  const out = [];
  for (const s of segments) {
    const p = out.at(-1);
    if (p && s.start - p.end < 2 && (p.end - p.start < longest || !/[.!?]["”’]?$/.test(p.text)) && s.end - p.start < longest * 2) { p.text += ' ' + s.text; p.end = s.end; }
    else out.push({ ...s });
  }
  return out;
}
function exportAs(format, { call, date, segments, summary, notes, bookmarks = [] }) {
  if (format === 'srt') return segments.map((s, i) => `${i + 1}\n${stamp(s.start, ',')} --> ${stamp(s.end, ',')}\n${s.text}\n`).join('\n');
  if (format === 'vtt') return 'WEBVTT\n\n' + segments.map(s => `${stamp(s.start, '.')} --> ${stamp(s.end, '.')}\n${s.text}\n`).join('\n');
  const lines = paragraphs(segments).map(p => [clock(p.start), p.text]);
  if (format === 'txt') return `${call.title}\n${date}\n\n` + lines.map(([t, x]) => `[${t}] ${x}`).join('\n\n') + '\n';
  if (format === 'plain') {
    const block = (title, body) => body?.length ? `\n${title}\n${body.join('\n')}\n` : '';
    return `${call.title}\n${date}\n\n${summary.headline}\n\n${summary.summary}\n` + block('Main points', summary.keyPoints.map(k => `• ${k.text}`)) + block('To do', (call.actions || []).map(a => `• ${a.text}${[a.owner, a.due].filter(Boolean).length ? ` (${[a.owner, a.due].filter(Boolean).join(', ')})` : ''}${a.done ? ', done' : ''}`));
  }
  if (format !== 'md') throw Error('Unknown export format');
  const part = (title, body) => body && body.length ? `\n## ${title}\n\n${[].concat(body).join('\n')}\n` : '';
  return `# ${call.title}\n\n${date} · ${call.platform}\n`
    + part('Summary', summary && [summary.summary])
    + part('Key points', summary?.keyPoints.map(k => `- ${k.text} (${clock(k.at)})`))
    + part('To do', (call.actions || []).map(a => `- [${a.done ? 'x' : ' '}] ${a.text}${a.owner ? ` (${a.owner})` : ''}${a.due ? `, ${a.due}` : ''}`))
    + part('Bookmarks', bookmarks.map(b => `- ${clock(b.at)} ${b.label}`))
    + part('Notes', notes)
    + part('Transcript', lines.map(([t, x]) => `**${t}** ${x}\n`));
}
module.exports = { read, write, readSummary, writeSummary, pathFor, summaryPath, sentences, tidy, clock, paragraphs, exportAs };
