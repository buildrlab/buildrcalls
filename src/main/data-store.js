'use strict';
// calls.json persistence, free of Electron so it can be unit tested. A missing file is a fresh install. A file that
// cannot be parsed is set aside (never overwritten) and the newest good backup is used instead when there is one.
// There are two kinds: calls.json.bak, one save old, and a copy for each of the last two weeks in backups/.
const fs = require('node:fs');
const path = require('node:path');
const KEEP = 14, COPY = /^calls-(\d{4}-\d\d-\d\d)( before restoring)?\.json$/;

const defaults = () => ({ calls: [], timezone: 'Etc/GMT' });
const isCallData = value => Boolean(value) && Array.isArray(value.calls) && typeof value.timezone === 'string';
function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return undefined; if (error instanceof SyntaxError) return null; throw error; }
}
// The new contents reach the disk before they take the old file's place, so a power cut leaves one or the other.
function writeWhole(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp', handle = fs.openSync(tmp, 'w', 0o600);
  try { fs.writeFileSync(handle, text); fs.fsyncSync(handle); } finally { fs.closeSync(handle); }
  fs.renameSync(tmp, file);
}
const backupDir = file => path.join(path.dirname(file), 'backups');
// Newest first. One that cannot be read is left out, so it is never offered.
function listBackups(file) {
  let names; try { names = fs.readdirSync(backupDir(file)); } catch { return []; }
  return names.filter(n => COPY.test(n)).sort().reverse().flatMap(name => {
    try { const full = path.join(backupDir(file), name), data = readJson(full); return isCallData(data) ? [{ name, at: fs.statSync(full).mtime.toISOString(), beforeRestoring: Boolean(COPY.exec(name)[2]), calls: data.calls.filter(c => ['scheduled', 'opening'].includes(c.status)).length, recordings: data.calls.filter(c => c.file).length }] : []; } catch { return []; }
  }).sort((a, b) => b.at.localeCompare(a.at));
}
function readBackup(file, name) {
  const data = COPY.test(name) ? readJson(path.join(backupDir(file), name)) : null;
  if (!isCallData(data)) throw Error('That backup could not be read.');
  return data;
}
// Returns { data, notice, lost }. lost means the calendar was damaged and nothing could be put in its place. Errors
// other than "missing" or "unparsable" (for example a permissions problem) are thrown so that the caller does not
// treat them as an empty calendar and overwrite the real file.
function readData(file, now = new Date()) {
  const parsed = readJson(file);
  if (isCallData(parsed)) return { data: parsed, notice: '', lost: false };
  let kept = '';
  if (parsed !== undefined) { const aside = `${file}.corrupt-${now.toISOString().replace(/[:.]/g, '-')}`; fs.renameSync(file, aside); kept = ` The damaged file was kept as ${path.basename(aside)}.`; }
  const last = readJson(file + '.bak'), copies = isCallData(last) ? [] : listBackups(file);
  if (isCallData(last)) return { data: last, notice: `Your calendar file was ${kept ? 'damaged' : 'missing'}, so the last backup was restored.${kept}`, lost: false };
  if (copies.length) return { data: readBackup(file, copies[0].name), notice: `Your calendar file was ${kept ? 'damaged' : 'missing'}, so the backup from ${copies[0].name.slice(6, 16)} was restored. Check your upcoming calls.${kept}`, lost: false };
  return { data: defaults(), notice: kept && `Your calendar file was damaged and there was no backup to restore, so please add your upcoming calls again.${kept}`, lost: Boolean(kept) };
}
function saveData(file, data, now = new Date()) {
  const before = readJson(file);
  if (isCallData(before)) { fs.copyFileSync(file, file + '.bak'); if (before.calls.length) backUp(file, now); }
  writeWhole(file, JSON.stringify(data, null, 2));
}
// The first save of each day keeps the calendar as it was before that day's changes.
function backUp(file, now = new Date(), { restoring = false } = {}) {
  const target = path.join(backupDir(file), `calls-${now.toISOString().slice(0, 10)}${restoring ? ' before restoring' : ''}.json`);
  if (!restoring && fs.existsSync(target)) return;
  // A backup that cannot be written must not stop the calendar itself being saved.
  try { writeWhole(target, fs.readFileSync(file, 'utf8')); for (const old of fs.readdirSync(backupDir(file)).filter(n => COPY.test(n)).sort().reverse().slice(KEEP)) fs.rmSync(path.join(backupDir(file), old)); }
  catch (error) { if (restoring) throw error; }
}
// Puts back the calendar in `backup` without undoing anything that has happened since: whatever has been recorded, or
// is under way, stays as it is now, and calls that have already passed are not brought back only to be marked missed.
function restored(current, backup, now = Date.now()) {
  const waiting = c => ['scheduled', 'opening'].includes(c.status), done = current.calls.filter(c => !waiting(c)), known = new Set(done.map(c => c.id)), files = new Set(done.map(c => c.file).filter(Boolean));
  const back = backup.calls.filter(c => !known.has(c.id) && !files.has(c.file) && (waiting(c) ? Date.parse(c.start) + c.duration * 60000 > now : c.file)).map(c => c.status === 'opening' ? { ...c, status: 'scheduled' } : c);
  return { ...current, calls: [...done, ...back], series: backup.series || [], feeds: backup.feeds || [] };
}

module.exports = { readData, saveData, backUp, listBackups, readBackup, restored };
