'use strict';
// Owns every recording. Each has its own hidden capture window and its own files, so calls that overlap stay separate.
const { BrowserWindow, desktopCapturer, ipcMain, session, systemPreferences } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { RATE, HEADER, header, finishWav } = require('./wav');
const { finishWebm, copyWebm } = require('./webm');
const { shouldStop, hasEnded } = require('./schedule');
const QUALITY = { small: { videoBits: 500000, frameRate: 10, maxHeight: 720 }, standard: { videoBits: 1200000, frameRate: 15, maxHeight: 1080 }, high: { videoBits: 3500000, frameRate: 30, maxHeight: 1080 } };
const LOUD = 0.004, LOW_DISK = 500 << 20;
// Minutes of hearing nothing at all after which the person is told, because the call is probably not being captured.
const WARN_AFTER = [2, 5, 10, 20, 40];
const RECORDER_PAGE = 'buildrcalls://app/recorder/recorder.html', RECORDER_PRELOAD = path.join(__dirname, '../preload/recorder.js');
let sessions = 0;

function fileName(title, when = new Date()) {
  const pad = n => String(n).padStart(2, '0');
  const safe = String(title).normalize('NFC').replace(/[\\/:*?"<>|\p{Cc}]/gu, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+|\.+$/g, '').slice(0, 80) || 'Call';
  return `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())} ${pad(when.getHours())}.${pad(when.getMinutes())} ${safe}`;
}
async function freeName(dir, base) {
  for (let i = 1; ; i++) { const file = path.join(dir, `${base}${i > 1 ? ` (${i})` : ''}.webm`); if (!fs.existsSync(file)) return file; }
}
async function moveFile(from, to) {
  try { await fs.promises.rename(from, to); }
  catch (error) { if (error.code !== 'EXDEV') throw error; await fs.promises.copyFile(from, to); await fs.promises.rm(from); }
}
function hiddenWindow(serve, configure = () => {}, preferences = {}) {
  const own = session.fromPartition(`recorder-${++sessions}`);
  serve(own); configure(own);
  const window = new BrowserWindow({ show: false, webPreferences: { session: own, preload: RECORDER_PRELOAD, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, ...preferences } });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  return window;
}

const slidesPath = recording => recording.replace(/\.[^.]+$/, '') + ' slides';
class Recorder extends EventEmitter {
  // workDir holds recordings in progress, on this computer's own disk, so a sync service never uploads half a file.
  // serve gives a browser session access to the app's own pages and recordings.
  constructor({ workDir, serve }) {
    super(); this.workDir = workDir; this.serve = serve; this.live = new Map(); this.byContents = new Map();
    const owner = event => { const live = this.byContents.get(event.sender.id); if (!live) throw Error('Unknown recorder'); return live; };
    ipcMain.handle('recorder:video', (event, bytes) => this.write(owner(event), 'video', bytes));
    ipcMain.handle('recorder:sound', (event, bytes, level) => this.sound(owner(event), bytes, level));
    ipcMain.handle('recorder:slide', (event, bytes) => this.slide(owner(event), bytes));
    ipcMain.on('recorder:failed', (event, message) => { const live = this.byContents.get(event.sender.id); if (live) this.stop(live.id, { error: message }); });
    ipcMain.on('recorder:ended', event => { const live = this.byContents.get(event.sender.id); if (live) this.stop(live.id, { reason: 'closed' }); });
  }
  paths(id) { return { video: path.join(this.workDir, id + '.webm'), sound: path.join(this.workDir, id + '.wav'), slides: path.join(this.workDir, id + '.slides') }; }
  recordingScreen() { return [...this.live.values()].some(l => l.capture === 'screen'); }
  status() {
    return Object.fromEntries([...this.live.values()].filter(l => !l.finishing).map(l => [l.id, { seconds: l.seconds, level: l.level, paused: l.paused, hasSound: l.hasSound, heard: Boolean(l.lastSoundAt), quietFor: l.paused ? 0 : Math.round((Date.now() - (l.lastSoundAt || l.startedAt)) / 1000), bytes: l.bytes, plannedEnd: l.plannedEnd, capture: l.capture, onlyWindow: l.onlyWindow }]));
  }
  // source: the webContents of a call window, or null for the screen. target: the id of one other app's window, to
  // record that and not the rest of the screen.
  async start(call, { source, target = null, quality, microphone, playAloud = true, overrunMinutes, slides = false }) {
    if (this.live.has(call.id)) throw Error('This call is already being recorded.');
    if (!source && this.recordingScreen()) throw Error('Your screen is already being recorded for another call.');
    if (!source && process.platform === 'darwin' && ['denied', 'restricted'].includes(systemPreferences.getMediaAccessStatus('screen'))) throw Error('macOS is blocking screen recording. Allow BuildrCalls in System Settings, Privacy & Security, Screen & System Audio Recording, then reopen the app.');
    const live = { id: call.id, capture: source ? 'window' : 'screen', startedAt: Date.now(), plannedEnd: Math.max(Date.parse(call.start) + call.duration * 60000, call.manual ? Date.now() + call.duration * 60000 : 0), overrunMinutes, seconds: 0, bytes: 0, level: 0, lastSoundAt: 0, warnings: 0, onlyWindow: Boolean(target), paused: false, hasSound: true, tail: Promise.resolve() };
    this.live.set(call.id, live);
    try {
      await fs.promises.mkdir(this.workDir, { recursive: true });
      if (await this.diskSpace() < LOW_DISK * 2) throw Error('There is not enough free disk space to record.');
      const files = this.paths(call.id);
      live.video = await fs.promises.open(files.video, 'w'); live.audio = await fs.promises.open(files.sound, 'w');
      await live.audio.write(header(0));
      live.window = hiddenWindow(this.serve, own => {
        own.setPermissionRequestHandler((_c, permission, done) => done(permission === 'display-capture' || (permission === 'media' && microphone)));
        own.setDisplayMediaRequestHandler(async (_request, done) => {
          try {
            if (source) { if (source.isDestroyed()) return done({}); return done({ video: source.mainFrame, audio: source.mainFrame, enableLocalEcho: playAloud }); }
            const all = await desktopCapturer.getSources({ types: [target ? 'window' : 'screen'], thumbnailSize: { width: 0, height: 0 } }), screen = target ? all.find(s => s.id === target) : all[0];
            // Linux has no way to give an app the computer's sound, and asking for it fails the whole recording.
            done(screen ? { video: screen, ...(process.platform === 'linux' ? {} : { audio: 'loopback' }) } : {});
          } catch { done({}); }
        });
      });
      const contents = live.window.webContents;
      this.byContents.set(contents.id, live); live.contentsId = contents.id;
      contents.on('render-process-gone', () => this.stop(call.id, { error: 'The recorder stopped unexpectedly.' }));
      await live.window.loadURL(RECORDER_PAGE);
      if (microphone && process.platform === 'darwin') await systemPreferences.askForMediaAccess('microphone');
      const options = { ...(QUALITY[quality] || QUALITY.standard), microphone: Boolean(microphone), slides: Boolean(slides) };
      const started = await contents.executeJavaScript(`start(${JSON.stringify(options)})`, true).catch(error => { throw Error(source ? `The call window could not be recorded: ${error.message}` : target ? 'The call window could not be recorded. It may have just closed.' : 'Your screen could not be recorded. Check the screen recording permission.'); });
      live.hasSound = started.hasSound; live.startedAt = Date.now();
      live.timer = setInterval(() => this.tick(live), 5000);
      return { hasSound: started.hasSound, voiceError: started.voiceError };
    } catch (error) { await this.discard(live); throw error; }
  }
  async discard(live) {
    this.release(live);
    await live.video?.close().catch(() => {}); await live.audio?.close().catch(() => {});
    if (!live.bytes) await this.clear(live.id);
  }
  release(live) { clearInterval(live.timer); this.live.delete(live.id); this.byContents.delete(live.contentsId); if (live.window && !live.window.isDestroyed()) live.window.destroy(); }
  async clear(id) { const files = this.paths(id); await fs.promises.rm(files.video, { force: true }); await fs.promises.rm(files.sound, { force: true }); await fs.promises.rm(files.slides, { recursive: true, force: true }); }
  write(live, kind, bytes) {
    const handle = kind === 'video' ? live.video : live.audio, data = Buffer.from(bytes);
    if (kind === 'video') live.bytes += data.length;
    live.tail = live.tail.then(async () => { for (let done = 0; done < data.length;) done += (await handle.write(data, done)).bytesWritten; });
    return live.tail;
  }
  sound(live, bytes, level) {
    live.seconds += bytes.byteLength / 2 / RATE; live.level = level;
    if (level > LOUD) live.lastSoundAt = Date.now();
    return this.write(live, 'sound', bytes);
  }
  // Each slide is a picture named by the second it appeared.
  async slide(live, bytes) {
    const { slides } = this.paths(live.id);
    await fs.promises.mkdir(slides, { recursive: true });
    await fs.promises.writeFile(path.join(slides, `${Math.max(0, Math.round(live.seconds) - 2)}.jpg`), Buffer.from(bytes));
  }
  async tick(live) {
    if (live.finishing) return;
    const now = Date.now();
    if (!live.paused && shouldStop({ now, plannedEnd: live.plannedEnd, lastSoundAt: live.lastSoundAt, overrunMinutes: live.overrunMinutes })) return this.stop(live.id);
    if (!live.paused && hasEnded({ now, lastSoundAt: live.lastSoundAt })) return this.stop(live.id, { reason: 'quiet' });
    if (await this.diskSpace().catch(() => Infinity) < LOW_DISK) return this.stop(live.id, { reason: 'disk' });
    if (!live.paused && !live.lastSoundAt && now - live.startedAt > WARN_AFTER[live.warnings] * 60000) this.emit('silent', live.id, WARN_AFTER[live.warnings++]);
  }
  async diskSpace() { const s = await fs.promises.statfs(this.workDir); return s.bavail * s.bsize; }
  async pause(id, paused) {
    const live = this.live.get(id); if (!live || live.finishing) return;
    await live.window.webContents.executeJavaScript(`setPaused(${Boolean(paused)})`); live.paused = Boolean(paused); live.level = 0;
    if (!paused) live.lastSoundAt = Date.now();
  }
  extend(id, minutes) { const live = this.live.get(id); if (live) live.plannedEnd = Math.max(Date.now(), live.plannedEnd) + minutes * 60000; }
  // Ends a recording once, however many reasons arrive to end it, and reports it with a 'stopped' event.
  stop(id, { reason = 'done', error = '' } = {}) {
    const live = this.live.get(id);
    if (!live) return Promise.resolve();
    return live.finishing ||= (async () => {
      clearInterval(live.timer);
      if (!live.window.isDestroyed() && !live.window.webContents.isCrashed()) await Promise.race([live.window.webContents.executeJavaScript('stop()').catch(() => {}), new Promise(resolve => setTimeout(resolve, 15000))]);
      await live.tail.catch(e => { error ||= e.message; });
      await live.video.close().catch(() => {}); await live.audio.close().catch(() => {});
      const { seconds, bytes, lastSoundAt } = live;
      this.release(live);
      this.emit('stopped', id, { reason, error, seconds, bytes, heard: Boolean(lastSoundAt) });
    })();
  }
  // Turns the raw files into a finished recording in the person's folder.
  async finish(id, { title, dir, when }) {
    const files = this.paths(id), ready = files.video + '.ready';
    await finishWav(files.sound).catch(() => {});
    const seconds = await finishWebm(files.video, ready);
    await fs.promises.mkdir(dir, { recursive: true });
    const file = await freeName(dir, fileName(title, when));
    await moveFile(ready, file);
    await fs.promises.rm(files.video, { force: true });
    const slides = await this.keepSlides(files.slides, slidesPath(file)).catch(() => []);
    return { file, slides, seconds, bytes: (await fs.promises.stat(file)).size };
  }
  // Replaces a finished recording with the part between two times. The new file is complete before the old one goes to
  // the bin, and if the old one cannot go there it stays and nothing changes.
  async trim(id, file, range, bin) {
    const work = path.join(this.workDir, id + '.trim.webm'), beside = file.replace(/\.webm$/, '') + '.trimmed.tmp';
    await fs.promises.mkdir(this.workDir, { recursive: true });
    try {
      const kept = await copyWebm(file, work, range);
      await moveFile(work, beside); await bin(file); await fs.promises.rename(beside, file);
      return { ...kept, bytes: (await fs.promises.stat(file)).size };
    } finally { await fs.promises.rm(work, { force: true }); if (fs.existsSync(file)) await fs.promises.rm(beside, { force: true }); }
  }
  async keepSlides(from, to) {
    const names = (await fs.promises.readdir(from).catch(() => [])).filter(n => /^\d+\.jpg$/.test(n));
    if (!names.length) return [];
    await fs.promises.mkdir(to, { recursive: true });
    for (const name of names) await moveFile(path.join(from, name), path.join(to, name));
    await fs.promises.rm(from, { recursive: true, force: true });
    return names.map(n => parseInt(n, 10)).sort((a, b) => a - b);
  }
  // Records a pretend call for a few seconds, or the screen, to prove this computer can. Nothing is kept.
  async test({ screen, playAloud }) {
    const id = 'check', call = { id, start: new Date().toISOString(), duration: 1 }, window = screen ? null : hiddenWindow(this.serve, () => {}, { autoplayPolicy: 'no-user-gesture-required' });
    try {
      if (window) await window.loadURL('buildrcalls://app/recorder/check.html');
      const { hasSound } = await this.start(call, { source: window?.webContents || null, quality: 'small', overrunMinutes: 0, playAloud });
      await new Promise(resolve => setTimeout(resolve, 4000));
      const result = await new Promise(resolve => { const done = (stopped, r) => { if (stopped === id) { this.off('stopped', done); resolve(r); } }; this.on('stopped', done); this.stop(id); });
      if (result.error) throw Error(result.error);
      const out = this.paths(id).video + '.ready', seconds = await finishWebm(this.paths(id).video, out);
      await fs.promises.rm(out, { force: true });
      return { picture: seconds > 2, sound: hasSound && result.heard };
    } finally { await this.clear(id); window?.destroy(); }
  }
  hasSoundFile(id) { try { return fs.statSync(this.paths(id).sound).size > HEADER + RATE; } catch { return false; } }
  // Makes the transcriber's sound file from a recording that has none, such as one added from elsewhere.
  async decode(id, url) {
    const files = this.paths(id), part = files.sound + '.part';
    await fs.promises.mkdir(this.workDir, { recursive: true });
    const live = { id: 'decode-' + id, tail: Promise.resolve(), seconds: 0, bytes: 0, audio: await fs.promises.open(part, 'w') };
    await live.audio.write(header(0));
    live.window = hiddenWindow(this.serve);
    live.contentsId = live.window.webContents.id; this.byContents.set(live.contentsId, live);
    try {
      await live.window.loadURL(RECORDER_PAGE);
      await live.window.webContents.executeJavaScript(`decode(${JSON.stringify(url)})`).catch(error => { throw Error(error.message.replace(/^.*Error: /, '')); });
      await live.tail; await live.audio.close(); await finishWav(part); await fs.promises.rename(part, files.sound);
    } catch (error) { await live.audio.close().catch(() => {}); await fs.promises.rm(part, { force: true }); throw error; }
    finally { this.byContents.delete(live.contentsId); live.window.destroy(); }
  }
}
module.exports = { Recorder, fileName, slidesPath };
