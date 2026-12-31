const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readData, saveData, listBackups, readBackup, restored } = require('../../src/main/data-store');

const temp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'buildrcalls-')), 'calls.json');
const good = { calls: [{ id: 'a' }], timezone: 'Europe/Dublin' };

test('a missing file is a fresh install with no notice', () => {
  assert.deepEqual(readData(temp()), { data: { calls: [], timezone: 'Etc/GMT' }, notice: '', lost: false });
});
test('saved data round-trips', () => {
  const file = temp(); saveData(file, good);
  assert.deepEqual(readData(file), { data: good, notice: '', lost: false });
});
test('a corrupt file is set aside, not overwritten, and the empty default is used without a backup', () => {
  const file = temp(); fs.writeFileSync(file, '{"calls": [');
  const { data, notice } = readData(file, new Date('2026-01-02T03:04:05.678Z'));
  assert.deepEqual(data, { calls: [], timezone: 'Etc/GMT' });
  assert.match(notice, /calls\.json\.corrupt-2026-01-02T03-04-05-678Z/);
  assert.equal(fs.existsSync(file), false);
  assert.equal(fs.readFileSync(file + '.corrupt-2026-01-02T03-04-05-678Z', 'utf8'), '{"calls": [');
});
test('valid JSON of the wrong shape is treated as corrupt', () => {
  const file = temp(); fs.writeFileSync(file, '[]');
  assert.match(readData(file).notice, /damaged/);
});
test('a corrupt file falls back to the last backup', () => {
  const file = temp(); saveData(file, good); saveData(file, { ...good, calls: [] });
  fs.writeFileSync(file, 'garbage');
  const { data, notice } = readData(file);
  assert.deepEqual(data, good);
  assert.match(notice, /backup was restored/);
});
test('saving never backs up a corrupt file', () => {
  const file = temp(); saveData(file, good); saveData(file, good); fs.writeFileSync(file, 'garbage'); saveData(file, { ...good, calls: [] });
  assert.deepEqual(JSON.parse(fs.readFileSync(file + '.bak', 'utf8')), good);
});
test('errors other than missing or unparsable are thrown', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buildrcalls-'));
  assert.throws(() => readData(dir), { code: 'EISDIR' });
});
test('each day keeps one copy of the calendar as it was, for two weeks, and the newest good one is used', () => {
  const file = temp(), day = n => new Date(Date.UTC(2026, 0, n, 9));
  for (let n = 1; n <= 20; n++) { saveData(file, { ...good, calls: [{ id: `day ${n}` }] }, day(n)); saveData(file, { ...good, calls: [{ id: `later on ${n}` }] }, day(n)); }
  const copies = fs.readdirSync(path.join(path.dirname(file), 'backups')).sort();
  assert.equal(copies.length, 14); assert.equal(copies.at(-1), 'calls-2026-01-20.json'); assert.equal(readBackup(file, copies.at(-1)).calls[0].id, 'later on 19', 'as it was before that day');
  fs.writeFileSync(path.join(path.dirname(file), 'backups', copies.at(-1)), 'garbage'); assert.equal(listBackups(file).length, 13);
  fs.writeFileSync(file, 'garbage'); fs.writeFileSync(file + '.bak', 'garbage');
  const { data, notice, lost } = readData(file); assert.equal(data.calls[0].id, 'later on 18'); assert.match(notice, /2026-01-19/); assert.equal(lost, false);
  assert.throws(() => readBackup(file, '../calls.json'), /could not be read/);
});
test('an emptied calendar is never copied over the good backups', () => {
  const file = temp(); saveData(file, good, new Date('2026-01-01')); saveData(file, { ...good, calls: [] }, new Date('2026-01-01')); saveData(file, { ...good, calls: [] }, new Date('2026-01-02'));
  assert.deepEqual(listBackups(file).map(b => b.name), ['calls-2026-01-01.json']);
});
test('restoring brings back upcoming calls and undoes nothing that has been recorded since', () => {
  const now = Date.parse('2026-01-10T12:00:00Z'), at = (id, start, status, extra) => ({ id, start, duration: 60, status, ...extra });
  const current = { timezone: 'Etc/GMT', prefs: { a: 1 }, series: [], feeds: [], calls: [at('new', '2026-01-09T10:00:00Z', 'complete', { file: 'new.webm' }), at('was', '2026-01-08T10:00:00Z', 'complete', { file: 'was.webm' }), at('wrong', '2026-02-01T10:00:00Z', 'scheduled')] };
  const backup = { calls: [at('was', '2026-01-08T10:00:00Z', 'scheduled'), at('past', '2026-01-07T10:00:00Z', 'scheduled'), at('next', '2026-01-11T10:00:00Z', 'opening'), at('old', '2026-01-01T10:00:00Z', 'complete', { file: 'old.webm' }), at('cut', '2026-01-01T10:00:00Z', 'recording')], series: [{ id: 's' }] };
  const back = restored(current, backup, now);
  assert.deepEqual(back.calls.map(c => [c.id, c.status]), [['new', 'complete'], ['was', 'complete'], ['next', 'scheduled'], ['old', 'complete']]); assert.deepEqual([back.series.length, back.prefs], [1, { a: 1 }]);
});
