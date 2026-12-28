'use strict';
// The app's own address, buildrcalls://app/. It serves the interface from inside the app and the person's recordings
// by their id, so a page never needs to know, or be able to ask for, a path on the computer.
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const ROOT = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg', '.webm': 'video/webm', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/mp4', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.ogg': 'audio/ogg' };

// Players ask for one part of a file at a time. Returns null when the part does not exist.
function byteRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header || '');
  if (!m || (!m[1] && !m[2])) return { start: 0, end: size - 1, partial: false };
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2])), end = m[1] && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
  return start > end || start >= size ? null : { start, end, partial: true };
}
function appFile(pathname) {
  const file = path.normalize(path.join(ROOT, decodeURIComponent(pathname)));
  return ['renderer', 'recorder'].some(d => file.startsWith(path.join(ROOT, d) + path.sep)) ? file : null;
}
// library: what the app can say about a recording: its file, one of its slides, and its captions.
async function respond(request, library) {
  const url = new URL(request.url), media = /^\/media\/([\w-]+)$/.exec(url.pathname), slide = /^\/slide\/([\w-]+)\/(\d+)$/.exec(url.pathname), captions = /^\/captions\/([\w-]+)$/.exec(url.pathname);
  if (url.host === 'app' && captions) return new Response(await library.captions(captions[1]), { headers: { 'content-type': 'text/vtt; charset=utf-8' } });
  const file = url.host !== 'app' ? null : media ? library.recordingFile(media[1]) : slide ? library.slideFile(slide[1], slide[2]) : appFile(url.pathname);
  const stat = file && await fs.promises.stat(file).catch(() => null);
  if (!stat?.isFile()) return new Response('Not found', { status: 404 });
  const headers = { 'content-type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'x-content-type-options': 'nosniff' };
  if (!media) return new Response(await fs.promises.readFile(file), { headers });
  const range = byteRange(request.headers.get('range'), stat.size);
  if (!range) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${stat.size}` } });
  Object.assign(headers, { 'accept-ranges': 'bytes', 'content-length': String(range.end - range.start + 1) });
  if (range.partial) headers['content-range'] = `bytes ${range.start}-${range.end}/${stat.size}`;
  return new Response(stat.size ? Readable.toWeb(fs.createReadStream(file, range)) : null, { status: range.partial ? 206 : 200, headers });
}
module.exports = { byteRange, appFile, respond, TYPES };
