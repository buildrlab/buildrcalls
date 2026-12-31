'use strict';
// What a cut does to everything that goes with a recording. Times are in seconds from the start of the video.
const LEAD = 2, TAIL = 4;
const round = n => Math.round(n * 100) / 100;

// Silence in the transcript, for recordings made before silence was measured. Music would count as silence here, so
// only long gaps are used.
function gaps(segments, seconds, shortest = 6) {
  const out = []; let at = 0;
  for (const s of segments) { if (s.start - at >= shortest) out.push([round(at + 0.5), round(s.start - 0.5)]); at = Math.max(at, s.end); }
  if (seconds - at >= shortest) out.push([round(at + 0.5), round(seconds)]);
  return out;
}
// Where the call itself seems to start and end, or null when there is less than a minute to gain.
function suggest(quiet, seconds) {
  if (!seconds || !quiet?.length) return null;
  const [first, last] = [quiet[0], quiet.at(-1)];
  if (first[0] <= 1 && first[1] >= seconds - 1) return null; // nothing was heard at all
  const from = first[0] <= 1 ? Math.max(0, first[1] - LEAD) : 0, to = last[1] >= seconds - 1.5 ? Math.min(seconds, last[0] + TAIL) : seconds;
  return from + (seconds - to) >= 60 ? { from: round(from), to: round(to) } : null;
}
function shift({ from, to }) {
  const move = at => round(Math.min(to, Math.max(from, at)) - from), inside = at => at >= from && at <= to;
  return {
    segments: list => list.filter(s => s.end > from && s.start < to).map(s => ({ ...s, start: move(s.start), end: move(s.end) })),
    summary: s => s && { ...s, ...(s.actions ? { actions: s.actions.map(a => ({ ...a, at: move(a.at) })) } : {}), keyPoints: s.keyPoints.map(k => ({ ...k, at: move(k.at) })), chapters: s.chapters.filter((c, i, all) => c.at < to && (all[i + 1]?.at ?? to) > from).map(c => ({ ...c, at: move(c.at) })) },
    actions: list => list.map(a => ({ ...a, at: move(a.at) })),
    bookmarks: list => list.filter(b => inside(b.at)).map(b => ({ ...b, at: move(b.at) })),
    quiet: list => list.filter(([a, b]) => b > from && a < to).map(([a, b]) => [move(a), move(b)]).filter(([a, b]) => b - a >= 1),
    // The slide showing when the kept part begins stays, as its first one. Returns [old, new] pairs, oldest first.
    slides: list => { const showing = list.filter(s => s <= from).at(-1); return list.filter(s => s === showing || (s > from && s <= to)).map(s => [s, Math.round(move(s))]).filter(([, n], i, all) => i === all.length - 1 || all[i + 1][1] !== n); }
  };
}
module.exports = { gaps, suggest, shift };
