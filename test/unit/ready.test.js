const { test } = require('node:test');
const assert = require('node:assert/strict');
const { problems, findCallWindow } = require('../../src/main/ready');
const { suggest, gaps, shift } = require('../../src/main/trim');
const fine = { platform: 'darwin', screenAccess: 'granted', freeMb: 50000, folderOk: true, online: true, onBattery: false }, prefs = { quality: 'standard', overrunMinutes: 30 };

test('a call that can be recorded raises nothing, and each thing in its way is named', () => {
  const zoom = { capture: 'screen', duration: 60 }, fixes = (call, facts) => problems(call, prefs, { ...fine, ...facts }).map(p => p.fix || p.text.slice(0, 12));
  assert.deepEqual(fixes(zoom, {}), []); assert.deepEqual(fixes(zoom, { screenAccess: 'denied', folderOk: false }), ['screen', 'folder']); assert.deepEqual(fixes({ ...zoom, capture: 'window' }, { screenAccess: 'denied' }), []);
  assert.match(problems(zoom, prefs, { ...fine, freeMb: 900 })[0].text, /Only 900 MB .* need 1\.4 GB/); assert.equal(fixes(zoom, { online: false, onBattery: true }).length, 2); assert.deepEqual(fixes({ ...zoom, record: false }, { online: false }), []);
});
test('only the call’s own window is picked, never the app’s other windows', () => {
  const pick = (platform, ...names) => findCallWindow(platform, names.map((name, id) => ({ id, name })))?.name ?? null;
  assert.equal(pick('Zoom', 'Zoom Workplace', 'Launch Meeting - Zoom', 'Zoom Meeting'), 'Zoom Meeting'); assert.equal(pick('Zoom', 'Zoom Workplace', 'Inbox - Gmail'), null);
  assert.equal(pick('Google Meet', 'Google Calendar - Google Chrome', 'Meet - abc-defg-hij - Google Chrome'), 'Meet - abc-defg-hij - Google Chrome');
  assert.equal(pick('Microsoft Teams', 'Chat | Ann | Microsoft Teams', 'Calendar | Microsoft Teams', 'Weekly review | Microsoft Teams'), 'Weekly review | Microsoft Teams'); assert.equal(pick('Other', 'Zoom Meeting'), null);
});
test('the silent start and end are offered for cutting, but not small ones or a wholly silent recording', () => {
  assert.deepEqual(suggest([[0, 40], [600, 605], [2400, 5400]], 5400), { from: 38, to: 2404 }); assert.equal(suggest([[0, 5400]], 5400), null); assert.equal(suggest([[0, 20], [600, 700]], 3600), null);
  assert.deepEqual(gaps([{ start: 10, end: 20 }, { start: 21, end: 30 }, { start: 90, end: 95 }], 200), [[0.5, 9.5], [30.5, 89.5], [95.5, 200]]);
});
test('a cut moves the words, write-up, bookmarks, silence and slides with it', () => {
  const m = shift({ from: 100, to: 200 });
  assert.deepEqual(m.segments([{ start: 90, end: 99 }, { start: 98, end: 104 }, { start: 150, end: 155 }, { start: 201, end: 205 }]), [{ start: 0, end: 4 }, { start: 50, end: 55 }]);
  assert.deepEqual(m.bookmarks([{ at: 5 }, { at: 120 }, { at: 300 }]), [{ at: 20 }]); assert.deepEqual(m.quiet([[0, 90], [95, 110], [190, 260]]), [[0, 10], [90, 100]]);
  assert.deepEqual(m.slides([3, 60, 130, 199, 250]), [[60, 0], [130, 30], [199, 99]]); assert.deepEqual(m.slides([100, 120]), [[100, 0], [120, 20]]);
  assert.deepEqual(m.summary({ headline: 'x', keyPoints: [{ at: 50 }, { at: 150 }], chapters: [{ at: 0 }, { at: 80 }, { at: 160 }, { at: 220 }] }), { headline: 'x', keyPoints: [{ at: 0 }, { at: 50 }], chapters: [{ at: 0 }, { at: 60 }] }); assert.equal(m.summary(null), null);
});
