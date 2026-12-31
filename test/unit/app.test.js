const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { builtinModules } = require('node:module');
const { upgrade, fresh, setPref, callFields } = require('../../src/main/state');
const ROOT = path.join(__dirname, '../..'), read = f => fs.readFileSync(path.join(ROOT, f), 'utf8'), pkg = JSON.parse(read('package.json'));
const files = dir => fs.readdirSync(path.join(ROOT, dir), { recursive: true }).filter(f => f.endsWith('.js')).map(f => path.join(dir, f));

// A merge once dropped several of these without any test noticing, and the app would not start.
test('every file the app loads exists and is packaged', () => {
  for (const file of files('src')) for (const [, name] of read(file).matchAll(/(?:require\(|from |import )'([^']+)'/g)) {
    if (name.startsWith('.')) { const target = path.join(ROOT, path.dirname(file), name); assert.ok(fs.existsSync(target) || fs.existsSync(target + '.js'), `${file} loads ${name}`); }
    else assert.ok(name === 'electron' || name.startsWith('node:') && builtinModules.includes(name.slice(5)) || pkg.dependencies[name], `${file} loads ${name}`);
  }
  assert.ok(fs.existsSync(path.join(ROOT, pkg.main))); assert.ok(pkg.build.files.includes('src/**/*'));
  assert.equal(JSON.parse(read('package-lock.json')).packages[''].version, pkg.version, 'package-lock.json is out of step: run npm install');
});
test('everything the pages ask for is something the app answers', () => {
  const offered = new Set([...read('src/main/service.js').split('  api() {')[1].matchAll(/([a-zA-Z]+): (?:async )?(?:\(|[a-zA-Z]+ =>)/g)].map(m => m[1]));
  const asked = files('src/renderer').flatMap(f => [...read(f).matchAll(/request\('(\w+)'/g)].map(m => [f, m[1]]));
  assert.ok(asked.length > 40); for (const [f, name] of asked) assert.ok(offered.has(name), `${f} asks for ${name}`);
});
test('pages run only the app’s own code', () => {
  for (const page of ['src/renderer/index.html', 'src/recorder/recorder.html']) { assert.match(read(page), /default-src 'none'; script-src 'self'/); assert.doesNotMatch(read(page), /unsafe-|\son\w+=|https?:/); }
  for (const f of files('src/renderer')) assert.doesNotMatch(read(f), /innerHTML|insertAdjacentHTML|eval\(/, f);
});
test('data from version 0.1 is brought forward', () => {
  const next = upgrade({ calls: [{ id: 'a', url: 'https://event.webinarjam.com/x', status: 'scheduled' }, { id: 'b', url: 'https://zoom.us/j/1', status: 'complete', file: '/v/b.webm' }], timezone: 'Europe/Dublin', recordingFolder: '/drive', transcription: { whisper: '/x' }, defaults: { platform: 'Zoom', duration: 90, time: '20:00' } }, 'UTC');
  assert.deepEqual(next.calls.map(c => c.capture), ['window', 'screen']); assert.equal(next.calls[1].file, '/v/b.webm'); assert.equal(next.prefs.recordingFolder, '/drive'); assert.equal(next.timezone, 'Europe/Dublin'); assert.deepEqual(next.defaults, { time: '20:00', duration: 90 }); assert.equal(next.transcription, undefined);
  assert.equal(upgrade({ ...fresh('UTC'), prefs: { quality: 'high' } }).prefs.quality, 'high');
});
test('settings and forms are checked', () => {
  const { prefs } = fresh('UTC'); setPref(prefs, 'quality', 'small'); assert.equal(prefs.quality, 'small');
  for (const [k, v] of [['quality', 'huge'], ['keepAwake', 'yes'], ['recordingFolder', '/etc'], ['__proto__', {}], ['aiModel', 'other']]) assert.throws(() => setPref(prefs, k, v), undefined, k);
  const form = { title: ' A ', url: 'https://zoom.us/j/1', duration: '60' }; assert.deepEqual(callFields(form), { title: 'A', url: 'https://zoom.us/j/1', platform: 'Zoom', duration: 60, capture: 'window', windowOnly: false, record: true });
  for (const bad of [{ title: '' }, { url: 'zoom' }, { duration: 0 }, { duration: 'x' }]) assert.throws(() => callFields({ ...form, ...bad }));
});
