'use strict';
// The browser's recorder writes a live stream: no length, and no index to jump around with. This copies the recording
// into a normal WebM with both, and keeps everything up to the last whole frame when a recording was cut short.
const fs = require('node:fs');
const ID = { EBML: 0x1a45dfa3, Segment: 0x18538067, SeekHead: 0x114d9b74, Info: 0x1549a966, Tracks: 0x1654ae6b, Cluster: 0x1f43b675, Cues: 0x1c53bb6b, Tags: 0x1254c367, Chapters: 0x1043a770, Attachments: 0x1941a469 };
const TOP = new Set(Object.values(ID));

class Reader {
  constructor(handle, size) { this.handle = handle; this.size = size; this.at = 0; this.buffer = Buffer.alloc(0); this.base = 0; }
  // Returns `n` bytes at the current position without moving, or null past the end.
  async peek(n) {
    if (this.at + n > this.size) return null;
    if (this.at < this.base || this.at + n > this.base + this.buffer.length) {
      const length = Math.min(this.size - this.at, Math.max(n, 1 << 20)), next = Buffer.alloc(length);
      const { bytesRead } = await this.handle.read(next, 0, length, this.at);
      this.buffer = next.subarray(0, bytesRead); this.base = this.at;
      if (bytesRead < n) return null;
    }
    return this.buffer.subarray(this.at - this.base, this.at - this.base + n);
  }
  // Reads an element header: { id, start, data, size } where size is null when unknown. Null at the end of the file.
  async element() {
    const start = this.at, first = await this.peek(1);
    if (!first || !first[0]) return null;
    const idLength = Math.clz32(first[0]) - 23, idBytes = idLength <= 4 && await this.peek(idLength + 1);
    if (!idBytes) return null;
    const id = idBytes.readUIntBE(0, idLength), lead = idBytes[idLength];
    if (!lead) return null;
    const sizeLength = Math.clz32(lead) - 23, all = await this.peek(idLength + sizeLength);
    if (!all) return null;
    let size = lead & (0xff >> sizeLength), ones = size === (0xff >> sizeLength);
    for (let i = 1; i < sizeLength; i++) { const byte = all[idLength + i]; size = size * 256 + byte; ones &&= byte === 0xff; }
    return { id, start, data: start + idLength + sizeLength, size: ones ? null : size };
  }
}
const uint = b => { let v = 0; for (const x of b) v = v * 256 + x; return v; };
function idBytes(id) { const hex = id.toString(16); return Buffer.from(hex.length % 2 ? '0' + hex : hex, 'hex'); }
// Sizes are always written in 8 bytes, so positions can be computed before the contents are known.
function sized(id, size) { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(size) | (1n << 56n)); return Buffer.concat([idBytes(id), b]); }
const box = (id, ...parts) => { const data = Buffer.concat(parts); return Buffer.concat([sized(id, data.length), data]); };
const number = (id, value) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(Math.round(value))); return box(id, b); };
const float = (id, value) => { const b = Buffer.alloc(8); b.writeDoubleBE(value); return box(id, b); };
function children(buffer) {
  const list = [];
  for (let at = 0; at < buffer.length;) {
    const idLength = Math.clz32(buffer[at]) - 23, lead = buffer[at + idLength], sizeLength = Math.clz32(lead) - 23;
    let size = lead & (0xff >> sizeLength);
    for (let i = 1; i < sizeLength; i++) size = size * 256 + buffer[at + idLength + i];
    const data = at + idLength + sizeLength, end = data + size;
    if (!(size >= 0) || end > buffer.length) break;
    list.push({ id: buffer.readUIntBE(at, idLength), raw: buffer.subarray(at, end), data: buffer.subarray(data, end) });
    at = end;
  }
  return list;
}
async function scan(reader) {
  const ebml = await reader.element();
  if (ebml?.id !== ID.EBML) throw Error('This recording has no readable video in it.');
  reader.at = ebml.data + ebml.size;
  const segment = await reader.element();
  if (segment?.id !== ID.Segment) throw Error('This recording has no readable video in it.');
  reader.at = segment.data;
  const found = { info: null, tracks: null, clusters: [], video: null, last: 0 };
  for (let el; (el = await reader.element());) {
    if (el.id === ID.Cluster) { if (!await readCluster(reader, el, found)) break; continue; }
    if (el.size === null || el.data + el.size > reader.size) break;
    if (el.id === ID.Info || el.id === ID.Tracks) {
      reader.at = el.data; const body = Buffer.from(await reader.peek(el.size));
      if (el.id === ID.Info) found.info = body;
      else {
        found.tracks = body;
        const track = children(body).filter(c => c.id === 0xae).map(c => children(c.data)).find(t => t.some(c => c.id === 0x83 && c.data[0] === 1));
        if (track) found.video = uint(track.find(c => c.id === 0xd7).data);
      }
    }
    reader.at = el.data + el.size;
  }
  return found;
}
async function readCluster(reader, el, found) {
  const cluster = { data: el.data, end: el.data, time: 0, keys: [] }, stop = el.size === null ? reader.size : Math.min(reader.size, el.data + el.size);
  let whole = true;
  reader.at = el.data;
  while (reader.at < stop) {
    const child = await reader.element();
    if (!child) { whole = false; break; }
    if (el.size === null && TOP.has(child.id)) { reader.at = child.start; break; }
    if (child.size === null || child.data + child.size > stop) { whole = false; break; }
    if (child.id === 0xe7) { reader.at = child.data; cluster.time = uint(await reader.peek(child.size)); }
    if (child.id === 0xa3) {
      reader.at = child.data; const head = await reader.peek(4);
      const time = cluster.time + head.readInt16BE(1);
      found.last = Math.max(found.last, time);
      if ((head[3] & 0x80) && (found.video === null ? !cluster.keys.length : (head[0] & 0x7f) === found.video)) cluster.keys.push({ time, at: child.start - el.data });
    }
    reader.at = child.data + child.size; cluster.end = reader.at;
  }
  if (cluster.end > cluster.data) found.clusters.push(cluster);
  return whole;
}
// Drops what is outside `from` to `to` (in the file's own time units) from one cluster, and starts the clock at `from`.
function cutCluster(body, from, to) {
  const parts = children(body), time = uint(parts.find(c => c.id === 0xe7)?.data || [0]), start = Math.max(0, time - from), kept = [], keys = [];
  let size = number(0xe7, start).length, last = 0;
  for (const block of parts) {
    if (block.id !== 0xa3) continue;
    const at = time + block.data.readInt16BE(1);
    if (at < from || at > to) continue;
    const raw = Buffer.from(block.raw), head = raw.length - block.data.length;
    raw.writeInt16BE(at - from - start, head + 1);
    kept.push(raw); keys.push({ time: at - from, at: size, key: Boolean(raw[head + 3] & 0x80), track: raw[head] & 0x7f });
    size += raw.length; last = Math.max(last, at - from);
  }
  return { data: Buffer.concat([number(0xe7, start), ...kept]), blocks: keys, last };
}
// Writes a complete, seekable copy of `source` to `target`. With `from` and `to`, in seconds, it keeps only that part.
// Nothing is re-encoded, so a cut is quick and loses no quality, but it has to begin at a whole picture. There is one
// about every five seconds, so the part kept starts at the last one before `from`. Returns { seconds, from }.
async function copyWebm(source, target, range = null) {
  const input = await fs.promises.open(source, 'r');
  let output;
  try {
    const found = await scan(new Reader(input, (await input.stat()).size));
    if (!found.tracks || !found.clusters.length) throw Error('This recording has no readable video in it.');
    const old = children(found.info || Buffer.alloc(0)), scale = uint(old.find(c => c.id === 0x2ad7b1)?.data || [0x0f, 0x42, 0x40]), track = found.video ?? 1;
    let first = 0, end = found.last, clusters = found.clusters;
    if (range) {
      const wanted = range.from * 1e9 / scale;
      first = clusters.flatMap(c => c.keys).reduce((best, k) => k.time <= wanted && k.time > best ? k.time : best, 0);
      end = Math.min(found.last, Math.round((range.to ?? Infinity) * 1e9 / scale));
      // A block can sit up to half a minute from its cluster's own time.
      clusters = clusters.filter((c, i) => (clusters[i + 1]?.time ?? Infinity) >= first && c.time <= end + 33000);
    }
    let length = range ? 0 : found.last, position = 0;
    const info = () => box(ID.Info, ...old.filter(c => c.id !== 0x4489).map(c => c.raw), float(0x4489, length)), tracks = box(ID.Tracks, found.tracks);
    const seek = (id, at) => box(0x4dbb, box(0x53ab, idBytes(id)), number(0x53ac, at));
    const seekHead = (...at) => box(ID.SeekHead, seek(ID.Info, at[0]), seek(ID.Tracks, at[1]), seek(ID.Cues, at[2]));
    const seekSize = seekHead(0, 0, 0).length, infoSize = info().length;
    const ebml = box(ID.EBML, number(0x4286, 1), number(0x42f7, 1), number(0x42f2, 4), number(0x42f3, 8), box(0x4282, Buffer.from('webm')), number(0x4287, 4), number(0x4285, 2));
    const head = size => Buffer.concat([ebml, sized(ID.Segment, size), seekHead(seekSize, seekSize + infoSize, position), info(), tracks]);
    output = await fs.promises.open(target, 'w');
    let at = 0; const write = async (b, where = null) => { for (let done = 0; done < b.length;) done += (await output.write(b, done, b.length - done, (where ?? at) + done)).bytesWritten; if (where === null) at += b.length; };
    await write(head(0)); position = seekSize + infoSize + tracks.length;
    const points = [], buffer = Buffer.alloc(4 << 20);
    const point = key => points.push(box(0xbb, number(0xb3, key.time), box(0xb7, number(0xf7, track), number(0xf1, position), number(0xf0, key.at))));
    const copy = async (c, take) => { for (let from = c.data; from < c.end;) { const { bytesRead } = await input.read(buffer, 0, Math.min(buffer.length, c.end - from), from); if (!bytesRead) throw Error('The recording could not be read to the end.'); await take(buffer.subarray(0, bytesRead)); from += bytesRead; } };
    for (const c of clusters) {
      if (range) {
        const pieces = []; await copy(c, b => { pieces.push(Buffer.from(b)); });
        const { data, blocks, last } = cutCluster(Buffer.concat(pieces), first, end);
        if (!blocks.length) continue;
        length = Math.max(length, last);
        blocks.filter((b, i) => b.key && (found.video === null ? i === 0 : b.track === found.video)).forEach(point);
        await write(Buffer.concat([sized(ID.Cluster, data.length), data])); position += 12 + data.length;
      } else {
        c.keys.forEach(point);
        await write(sized(ID.Cluster, c.end - c.data)); await copy(c, b => write(b)); position += 12 + (c.end - c.data);
      }
    }
    if (range && !length) throw Error('There is nothing to keep between those two times.');
    const cues = box(ID.Cues, ...points);
    await write(cues); await write(head(position + cues.length), 0); await output.sync();
    return { seconds: length * scale / 1e9, from: first * scale / 1e9 };
  } finally { await input.close(); await output?.close(); }
}
const finishWebm = async (source, target) => (await copyWebm(source, target)).seconds;
// The length a finished recording says it has, read from its first few bytes. 0 if it does not say.
async function webmLength(file) {
  const input = await fs.promises.open(file, 'r');
  try {
    const reader = new Reader(input, (await input.stat()).size), ebml = await reader.element();
    if (ebml?.id !== ID.EBML) return 0;
    reader.at = ebml.data + ebml.size; const segment = await reader.element(); if (segment?.id !== ID.Segment) return 0;
    reader.at = segment.data;
    for (let el; (el = await reader.element()) && el.id !== ID.Cluster && el.size !== null; reader.at = el.data + el.size) {
      if (el.id !== ID.Info) continue;
      reader.at = el.data; const info = children(await reader.peek(el.size) || Buffer.alloc(0)), length = info.find(c => c.id === 0x4489)?.data, scale = uint(info.find(c => c.id === 0x2ad7b1)?.data || [0x0f, 0x42, 0x40]);
      return length ? (length.length === 8 ? length.readDoubleBE() : length.readFloatBE()) * scale / 1e9 : 0;
    }
    return 0;
  } finally { await input.close(); }
}
module.exports = { finishWebm, copyWebm, webmLength };
