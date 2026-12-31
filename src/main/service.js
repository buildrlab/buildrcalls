'use strict';
// Everything BuildrCalls does, apart from drawing it. The interface sends requests here and is sent the new state.
const { app, BrowserWindow, clipboard, desktopCapturer, dialog, globalShortcut, net, Notification, powerMonitor, powerSaveBlocker, safeStorage, shell, systemPreferences } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const store = require('./data-store');
const attendee = require('./attendee-profile');
const { fresh, upgrade, setPref, callFields } = require('./state');
const { toLocal, toUtc, isTimeZone } = require('./time');
const { REPEATS, missingOccurrences, template } = require('./recurrence');
const { nextAction, conflict, endOf, MAX_ATTEMPTS } = require('./schedule');
const { httpsLink, identify, parseInvite, PLATFORMS } = require('./links');
const feeds = require('./feeds');
const transcript = require('./transcript');
const search = require('./search');
const ai = require('./ai');
const { SpeechModel } = require('./models');
const { Recorder, slidesPath } = require('./recorder');
const { CallWindows } = require('./call-window');
const { Transcriber } = require('./transcriber');
const { newerRelease } = require('./updates');
const { problems, findCallWindow } = require('./ready');
const { quietParts, copySoFar } = require('./wav');
const { webmLength } = require('./webm');
const trimming = require('./trim');
const BOOKMARK_KEY = 'Control+Alt+M', SAVED_NAME = /^(\d{4})-(\d\d)-(\d\d) (\d\d)\.(\d\d) (.+?)(?: \(\d+\))?\.webm$/;
const HOUR = 3600000, WAITING = ['scheduled', 'opening'], MEDIA = ['webm', 'mp4', 'm4v', 'mov', 'mp3', 'm4a', 'wav', 'ogg'];

class Service {
  constructor({ serve, send, window, test }) {
    this.send = send; this.window = window; this.test = test;
    this.dir = app.getPath('userData');
    const { data, notice, lost } = store.readData(this.file('calls.json'));
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    this.data = fs.existsSync(this.file('calls.json')) || data.calls.length ? upgrade(data, zone) : fresh(zone);
    this.lost = lost; this.ready = null; this.told = new Map(); this.chosen = new Map(); this.soFar = new Map(); this.shortcut = false;
    this.notice = notice; this.jobs = {}; this.windowStatus = {}; this.transcripts = new Map(); this.starting = new Set(); this.download = null; this.update = null; this.closing = false;
    this.recorder = new Recorder({ workDir: this.file('in-progress'), serve });
    this.windows = new CallWindows({ allowLocal: test, getProfile: () => attendee.readProfile(this.file('attendee-profile.json')), onStatus: (id, text) => { if (text) this.windowStatus[id] = text; else delete this.windowStatus[id]; this.changed(false); } });
    this.transcriber = new Transcriber({ onChange: () => this.changed(false) });
    this.speech = new SpeechModel({ dir: this.file('models'), fetch: (...a) => fetch(...a), onProgress: p => { this.download = p; this.changed(false); } });
    this.recorder.on('stopped', (id, result) => this.stopped(id, result).catch(e => this.toast(e.message)));
    this.recorder.on('silent', (id, minutes) => { const call = this.call(id); if (call) this.notify(minutes > 2 ? 'Still no sound' : 'No sound yet', `“${call.title}” has been recording for ${minutes} minutes and nothing has been heard. ${call.capture === 'window' ? 'Check that the call has started and does not need you to press play.' : 'Check that you have joined it on this computer and that its sound is on.'}`, id); });
  }
  file(name) { return path.join(this.dir, name); }
  get prefs() { return this.data.prefs; }
  call(id) { return this.data.calls.find(c => c.id === id); }
  need(id) { const c = this.call(id); if (!c) throw Error('That call is no longer on your calendar.'); return c; }
  recorded(id) { const c = this.need(id); if (!c.file) throw Error('This call has no recording yet.'); if (!fs.existsSync(c.file)) throw Error('The recording is not where it was saved. It may have been moved, or its drive or Google Drive folder may be offline.'); return c; }
  recordingFile(id) { return this.call(id)?.file || null; }
  slideFile(id, at) { const c = this.call(id); return c?.file && c.slides?.includes(Number(at)) ? path.join(slidesPath(c.file), `${Number(at)}.jpg`) : null; }
  async captions(id) { const t = await this.readTranscript(this.call(id) || {}); return transcript.exportAs('vtt', { segments: t?.segments || [] }); }
  folder() { return this.prefs.recordingFolder || this.defaultFolder(); }
  defaultFolder() { const videos = app.getPath('videos'), now = path.join(videos, 'BuildrCalls'), old = path.join(videos, 'Callkeeper'); return !fs.existsSync(now) && fs.existsSync(old) ? old : now; }
  when(iso) { return new Intl.DateTimeFormat('en-GB', { timeZone: this.data.timezone, dateStyle: 'full', timeStyle: 'short' }).format(new Date(iso)); }

  // ---- state ----
  changed(save = true) {
    if (save) store.saveData(this.file('calls.json'), this.data);
    if (this.pushing) return;
    this.pushing = setTimeout(() => { this.pushing = null; this.send('state', this.state()); this.onChange?.(); }, 60);
  }
  state() {
    const { calls, series, feeds: list, prefs, timezone, defaults } = this.data;
    return {
      version: app.getVersion(), platform: process.platform, timezone, defaults, prefs, series, now: Date.now(),
      calls: calls.map(({ quiet, ...c }) => ({ ...c, windowOpen: Boolean(this.windows.get(c.id)), windowStatus: this.windowStatus[c.id] || '', job: this.jobs[c.id] || null })),
      feeds: list.map(({ url, skipped, ...f }) => ({ ...f, host: url ? new URL(url).hostname : '' })),
      live: this.recorder.status(), transcribing: this.transcriber.status(), speech: this.speech.status(), download: this.download,
      folder: this.folder(), aiReady: Boolean(this.key()), aiModels: ai.MODELS.map(({ id, name, note }) => ({ id, name, note })), platforms: PLATFORMS.map(p => p.name),
      screenAccess: process.platform === 'darwin' ? systemPreferences.getMediaAccessStatus('screen') : 'granted', update: this.update, ready: this.ready, shortcut: this.shortcut
    };
  }
  toast(text) { this.send('toast', text); }
  notify(title, body, id) {
    if (!this.prefs.notifications || !Notification.isSupported()) return;
    const n = new Notification({ title, body }); n.on('click', () => this.show(id)); n.show();
  }
  show(id) { const w = this.window(); w.show(); w.focus(); if (id) this.send('go', id); }

  // ---- start-up and the clock ----
  async start() {
    await this.recover();
    this.topUp(); this.applyLogin();
    this.changed();
    await this.tick();
    this.clock = setInterval(() => this.tick(), this.test ? 500 : 5000);
    this.meter = setInterval(() => { const live = this.recorder.status(); if (Object.keys(live).length) this.send('live', live); }, 500);
    powerMonitor.on('resume', () => this.tick());
    this.refreshFeeds(); this.lookForUpdate();
    this.hourly = setInterval(() => { this.topUp(); this.refreshFeeds(); this.lookForUpdate(); }, HOUR);
    if (this.lost) { const found = await this.findRecordings().catch(() => 0); if (found) this.notice += ` ${found} ${found === 1 ? 'recording was' : 'recordings were'} put back in your library.`; }
    if (this.notice) this.toast(this.notice);
  }
  // A recording that was cut off by a crash or a power cut is finished from what reached the disk.
  async recover() {
    for (const call of this.data.calls) {
      if (call.status === 'opening') call.status = 'scheduled';
      if (!['recording', 'saving'].includes(call.status)) continue;
      // If the call is still on, carry on with it: the first part is kept as its own recording.
      const rest = Date.now() < endOf(call) - 60000 && !call.manual ? { ...template(call), id: randomUUID(), start: call.start, status: 'scheduled', title: call.title } : null;
      call.status = 'interrupted';
      this.save(call, { note: 'BuildrCalls closed while this was recording. Everything up to that point was saved.' }).catch(() => {});
      if (rest) this.data.calls.push(rest);
    }
    const mine = new Set(this.data.calls.map(c => c.id));
    for (const name of await fs.promises.readdir(this.recorder.workDir).catch(() => [])) if (!mine.has(name.split('.')[0])) await fs.promises.rm(path.join(this.recorder.workDir, name), { recursive: true, force: true });
  }
  async tick() {
    if (this.ticking || this.closing) return;
    this.ticking = true;
    try {
      const now = Date.now();
      for (const call of [...this.data.calls]) {
        const action = nextAction(call, now, this.prefs);
        if (action === 'missed' && call.rest) { this.data.calls = this.data.calls.filter(c => c !== call); this.changed(); continue; }
        if (action === 'missed' && call.waiting) { call.error = 'The call window never opened on this computer, so there was nothing to record.'; delete call.waiting; }
        if (action === 'missed') { call.status = call.record === false ? 'attended' : 'missed'; call.error ||= call.record === false ? '' : 'BuildrCalls was closed, or this computer was asleep, while the call was on.'; if (call.status === 'missed') this.notify('Call missed', call.title, call.id); this.changed(); }
        if (action === 'open') { await this.open(call).catch(e => { call.error = e.message; }); call.status = 'opening'; this.changed(); this.notify(`${call.title} starts soon`, call.capture === 'window' ? 'The call is open. Check whether it needs you to sign in or be let in.' : 'The link is open in your browser. Join the call and keep it on your main screen.', call.id); }
        if (action === 'record') await this.record(call);
      }
      this.keepAwake(now);
      await this.checkReady(now).catch(() => {});
    } finally { this.ticking = false; }
  }
  // Looks ahead at the next call, so that there is time to fix whatever would stop it being recorded.
  async checkReady(now) {
    if (now - (this.checkedAt || 0) < (this.test ? 0 : 30000)) return;
    this.checkedAt = now;
    const call = this.data.calls.filter(c => WAITING.includes(c.status) && c.record !== false && !c.rest && endOf(c) > now && Date.parse(c.start) - now < 12 * HOUR).sort((a, b) => a.start.localeCompare(b.start))[0];
    const minutes = call && (Date.parse(call.start) - now) / 60000, found = call ? problems(call, this.prefs, await this.facts(minutes)) : [];
    const ready = call ? { id: call.id, problems: found } : null;
    if (JSON.stringify(ready) !== JSON.stringify(this.ready)) { this.ready = ready; this.changed(false); }
    const key = found.map(p => p.text).join(' ');
    if (key && minutes < 15 && this.told.get(call.id) !== key) { this.told.set(call.id, key); this.notify(`Check before “${call.title}”`, key, call.id); }
  }
  async facts(minutes) {
    const disk = await fs.promises.statfs(this.dir).catch(() => null), folder = this.prefs.recordingFolder;
    return {
      screenAccess: process.platform === 'darwin' ? systemPreferences.getMediaAccessStatus('screen') : 'granted', freeMb: disk ? disk.bavail * disk.bsize / 1e6 : Infinity,
      folderOk: !folder || await fs.promises.access(folder, fs.constants.W_OK).then(() => true, () => false), online: minutes > 30 || net.isOnline(), onBattery: minutes < 30 && powerMonitor.isOnBatteryPower()
    };
  }
  // Holds off sleep while recording, and through a day with a call to come if the computer is plugged in.
  keepAwake(now) {
    const live = Object.values(this.recorder.status()), screen = live.some(l => l.capture === 'screen');
    const soon = this.data.calls.some(c => WAITING.includes(c.status) && c.record !== false && Date.parse(c.start) - now < 12 * HOUR);
    const want = live.length ? (screen ? 'prevent-display-sleep' : 'prevent-app-suspension') : this.prefs.keepAwake && soon && !powerMonitor.isOnBatteryPower() ? 'prevent-app-suspension' : null;
    if (want === this.awake?.type) return;
    if (this.awake) powerSaveBlocker.stop(this.awake.id);
    this.awake = want && { type: want, id: powerSaveBlocker.start(want) };
  }
  topUp() {
    let added = 0;
    for (const s of this.data.series) { const more = missingOccurrences(s, this.data.calls, Date.now(), randomUUID); this.data.calls.push(...more); added += more.length; }
    if (added) this.changed();
    this.prune().catch(() => {});
  }
  // Sound files wait for a speech model. After two weeks they go; the sound can still be read from the video.
  // Old videos go to the bin if the person asked for that, but only once their words have been written down.
  async prune() {
    const days = this.prefs.keepVideoDays;
    if (days) for (const c of this.data.calls) {
      if (!c.file || !c.transcribed || c.added || c.keep || c.videoRemoved || Date.now() - Date.parse(c.recordedAt || c.start) < days * 24 * HOUR || !fs.existsSync(c.file)) continue;
      await this.binFile(c.file); c.videoRemoved = new Date().toISOString(); c.bytes = 0; this.changed();
    }
    for (const c of this.data.calls) {
      const { sound } = this.recorder.paths(c.id), stat = c.file && await fs.promises.stat(sound).catch(() => null);
      if (stat && Date.now() - stat.mtimeMs > 14 * 24 * HOUR && !this.transcriber.jobs.has(c.id)) await fs.promises.rm(sound, { force: true });
    }
  }
  applyLogin() { if (app.isPackaged && process.platform !== 'linux') app.setLoginItemSettings({ openAtLogin: this.prefs.openAtLogin, args: ['--hidden'] }); }
  async lookForUpdate() {
    if (!this.prefs.checkUpdates || !app.isPackaged || Date.now() - (this.lastUpdateCheck || 0) < 20 * HOUR) return;
    this.lastUpdateCheck = Date.now();
    this.update = await newerRelease(app.getVersion(), (...a) => net.fetch(...a)).catch(() => null); this.changed(false);
  }

  // ---- calls ----
  async open(call, { focus = false } = {}) {
    if (call.capture === 'window') this.windows.open(call, { focus }); else await shell.openExternal(httpsLink(call.url));
  }
  // Other apps' open windows, for recording just one of them.
  async listWindows() {
    const mine = new Set(BrowserWindow.getAllWindows().map(w => w.getMediaSourceId()));
    return (await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 } })).filter(s => s.name && !mine.has(s.id)).map(({ id, name }) => ({ id, name }));
  }
  saveCall(form) {
    const now = Date.now(), fields = callFields(form), zone = this.data.timezone, existing = form.id ? this.need(form.id) : null;
    if (existing && !WAITING.includes(existing.status)) throw Error('This call has already started, so it can no longer be changed.');
    const shown = existing && toLocal(existing.start, zone), sameTime = shown && shown.date === form.date && shown.time === form.time;
    const start = sameTime ? existing.start : toUtc(form.date, form.time, zone);
    if (Date.parse(start) + fields.duration * 60000 <= now) throw Error('That time has already passed. Please choose a later one.');
    const repeat = REPEATS.includes(form.repeat) ? form.repeat : '';
    this.data.defaults = { time: form.time, duration: fields.duration };
    let call = existing;
    if (existing) {
      const moved = existing.start !== start || existing.url !== fields.url || existing.capture !== fields.capture || Boolean(existing.windowOnly) !== fields.windowOnly;
      if (moved && existing.status === 'opening') { this.windows.close(existing.id); existing.status = 'scheduled'; }
      Object.assign(existing, fields, { start, attempts: 0 }); delete existing.waiting; delete existing.error; delete existing.retryAt;
      if (existing.feedId) existing.edited = true;
      const series = this.data.series.find(s => s.id === existing.seriesId);
      if (series && form.scope === 'series') this.replaceSeries(series, existing, { ...fields, repeat: repeat || series.repeat, date: form.date, time: form.time });
      else if (!series && repeat) this.addSeries(existing, { ...fields, repeat, date: form.date, time: form.time });
    } else {
      call = { id: randomUUID(), ...fields, start, status: 'scheduled' };
      this.data.calls.push(call);
      if (repeat) this.addSeries(call, { ...fields, repeat, date: form.date, time: form.time });
    }
    this.changed(); this.tick();
    return { id: call.id, clash: conflict(call, this.data.calls)?.title || '' };
  }
  addSeries(call, { repeat, date, time, ...fields }) {
    const series = { id: randomUUID(), ...template(fields), repeat, date, time, timezone: this.data.timezone, skipped: [] };
    this.data.series.push(series); Object.assign(call, { seriesId: series.id, seriesDate: date });
    this.topUp();
  }
  // "This and later": the old series ends before this call, and a new one starts from it.
  replaceSeries(series, call, next) {
    const from = call.seriesDate;
    this.data.calls = this.data.calls.filter(c => c === call || c.seriesId !== series.id || c.status !== 'scheduled' || c.seriesDate < from);
    this.endSeries(series, from);
    this.addSeries(call, next);
  }
  endSeries(series, from) {
    if (from <= series.date) this.data.series = this.data.series.filter(s => s !== series);
    else series.until = new Date(Date.parse(from) - 86400000).toISOString().slice(0, 10);
  }
  // Takes a call off the calendar. Its recording, if any, is only touched when asked for.
  async removeCall(id, { scope = 'one', recording = false } = {}) {
    const call = this.need(id);
    if (['recording', 'saving'].includes(call.status)) throw Error('Stop the recording before removing this call.');
    this.windows.close(id); this.transcriber.cancel(id);
    if (recording && call.file) for (const f of [call.file, transcript.pathFor(call.file), transcript.summaryPath(call.file), slidesPath(call.file)]) if (fs.existsSync(f)) await this.binFile(f);
    const series = this.data.series.find(s => s.id === call.seriesId), feed = this.data.feeds.find(f => f.id === call.feedId);
    if (series && scope === 'series') { this.data.calls = this.data.calls.filter(c => c.seriesId !== series.id || c.status !== 'scheduled' || c.seriesDate < call.seriesDate); this.endSeries(series, call.seriesDate); }
    else if (series) series.skipped.push(call.seriesDate);
    if (feed) (feed.skipped ||= []).push(call.feedKey);
    this.data.calls = this.data.calls.filter(c => c.id !== id); this.transcripts.delete(id);
    await this.recorder.clear(id);
    this.changed();
  }
  async joinCall(id) {
    const call = this.need(id);
    await this.open(call, { focus: true });
    if (call.status === 'scheduled' && Date.parse(call.start) - Date.now() < 15 * 60000) call.status = 'opening';
    this.changed();
  }

  // ---- recording ----
  async record(call) {
    if (this.recorder.live.has(call.id) || this.starting.has(call.id)) return;
    this.starting.add(call.id);
    try {
      let source = null, target = null;
      if (call.capture === 'window') source = this.windows.open(call).webContents;
      else if (call.status === 'scheduled') await this.open(call);
      if (call.capture === 'screen' && call.windowOnly) {
        const windows = await this.listWindows();
        target = windows.find(w => w.id === this.chosen.get(call.id)) || findCallWindow(call.platform, windows);
        if (!target) return this.waitForWindow(call);
      }
      const { hasSound, voiceError } = await this.recorder.start(call, { source, target: target?.id, ...this.prefs });
      Object.assign(call, { status: 'recording', recordedAt: new Date().toISOString(), bookmarks: [] }); delete call.error; delete call.retryAt; delete call.waiting; delete call.rest; this.syncShortcut();
      this.notify('Recording started', call.title, call.id);
      if (!hasSound) this.toast(process.platform === 'darwin' && call.capture === 'screen' ? 'Recording without sound. Allow BuildrCalls under System Settings, Privacy & Security, Screen & System Audio Recording.' : 'Recording without sound. This computer gave no sound to record.');
      if (voiceError) this.toast('Your microphone could not be used, so only the call is being recorded.');
    } catch (error) {
      call.attempts = (call.attempts || 0) + 1; call.error = error.message; call.retryAt = Date.now() + 20000;
      if (call.manual || call.attempts >= MAX_ATTEMPTS) { call.status = 'failed'; this.notify('Recording failed', `${call.title}: ${error.message}`, call.id); }
      else if (call.status === 'scheduled') call.status = 'opening';
      if (call.manual) { this.changed(); throw error; }
    } finally { this.starting.delete(call.id); }
    this.changed();
  }
  // Only the call's own window is wanted, and it is not there yet: the person has still to join. Recording begins as
  // soon as it opens. Until then nothing is recorded, because whatever else is on the screen is private.
  waitForWindow(call) {
    if (!call.waiting || call.status !== 'opening') { call.waiting ||= new Date().toISOString(); call.status = 'opening'; delete call.error; this.changed(); }
    const since = Date.now() - Date.parse(call.waiting), asked = this.told.get('wait-' + call.id) || 0;
    if (call.rest || since < 30000 || Date.now() - asked < 5 * 60000) return;
    this.told.set('wait-' + call.id, Date.now());
    this.notify('Waiting for you to join', `“${call.title}” has started. Recording begins when its window opens on this computer.`, call.id);
  }
  // Records straight away: a call on the calendar, a pasted link, the screen, or one window of another app. For a call
  // that is waiting for its window, windowId picks the window and wholeScreen gives up on finding one.
  async recordNow({ id, url, title, minutes = 60, windowId = '', wholeScreen = false }) {
    let call = id ? this.need(id) : null;
    if (call && wholeScreen) call.windowOnly = false;
    if (call && windowId) { call.windowOnly = true; call.capture = 'screen'; this.chosen.set(call.id, String(windowId)); }
    if (call && !WAITING.includes(call.status)) throw Error('This call has already been recorded.');
    const manual = !call;
    if (!call) {
      const link = url ? httpsLink(url) : '', known = identify(link);
      call = { id: randomUUID(), title: String(title || '').trim().slice(0, 100) || (link ? `${known.platform} call` : 'Screen recording'), platform: link ? known.platform : 'Screen', url: link, start: new Date().toISOString(), duration: Math.min(720, Math.max(1, Number(minutes) || 60)), capture: link ? known.capture : 'screen', status: link ? 'scheduled' : 'opening', manual: true };
      if (windowId && !link) { call.windowOnly = true; this.chosen.set(call.id, String(windowId)); }
      this.data.calls.push(call);
    } else if (Date.parse(call.start) > Date.now()) call.start = new Date().toISOString();
    try { await this.record(call); } catch (error) { if (manual) { this.data.calls = this.data.calls.filter(c => c !== call); this.windows.close(call.id); this.changed(); } throw error; }
    return call.id;
  }
  async stopped(id, { reason, error, bytes, heard }) {
    const call = this.call(id);
    if (!call) return;
    call.status = 'saving'; this.soFar.delete(id); this.syncShortcut(); this.changed();
    if (['done', 'quiet'].includes(reason)) this.windows.close(id);
    // Something broke while the call is still on: save this part, then pick the call up again.
    if (error && !this.closing && Date.now() < endOf(call) - 60000 && !call.manual && (call.attempts || 0) < MAX_ATTEMPTS) this.data.calls.push({ ...template(call), id: randomUUID(), start: call.start, attempts: (call.attempts || 0) + 1, status: 'opening' });
    // The call's window went, perhaps to be replaced by another when it moved to a new room. Watch for one until the
    // call is due to end, without opening the link again.
    if (reason === 'closed' && call.windowOnly && call.url && !this.closing && Date.now() < endOf(call) - 60000) this.data.calls.push({ ...template(call), id: randomUUID(), start: call.start, status: 'opening', rest: true, waiting: new Date().toISOString() });
    const note = error ? `The recording stopped early: ${error}` : reason === 'disk' ? 'The recording stopped because the disk was nearly full.' : reason === 'quiet' ? 'Recording stopped by itself after 20 minutes of silence.' : reason === 'closed' && call.windowOnly ? 'The call’s window closed, so the recording ended.' : reason === 'closed' && call.capture === 'screen' ? 'Your computer stopped sharing its screen, so the recording ended. If you did not do that, check nothing pressed “Stop sharing”.' : !heard && bytes ? 'No sound was heard in this recording.' : '';
    await this.save(call, { note, status: error ? 'interrupted' : 'complete' });
  }
  async save(call, { note = '', status = 'interrupted' } = {}) {
    try {
      const work = { title: call.title, when: new Date(call.recordedAt || call.start) };
      let done;
      try { done = await this.recorder.finish(call.id, { ...work, dir: this.folder() }); }
      catch (error) {
        // An unplugged drive or a folder that has gone should not cost the recording.
        if (!['ENOENT', 'EACCES', 'EPERM', 'EROFS', 'ENOSPC', 'EIO', 'ENOTDIR', 'EEXIST'].includes(error.code) || this.folder() === this.defaultFolder()) throw error;
        done = await this.recorder.finish(call.id, { ...work, dir: this.defaultFolder() });
        note = [note, 'Your chosen folder was not available, so this was saved in ' + this.defaultFolder() + '.'].filter(Boolean).join(' ');
      }
      Object.assign(call, { file: done.file, slides: done.slides, seconds: done.seconds, bytes: done.bytes, status, error: note });
      call.quiet = await quietParts(this.recorder.paths(call.id).sound).catch(() => undefined);
      this.notify('Recording saved', call.title, call.id);
      if (this.prefs.autoTranscribe && this.speech.ready() && !this.closing) this.transcribe(call.id).catch(e => { if (e.message !== 'Transcription stopped.') this.toast(`${call.title}: ${e.message}`); });
    } catch (error) { Object.assign(call, { status: 'failed', error: error.message }); this.notify('Recording failed', `${call.title}: ${error.message}`, call.id); }
    this.changed();
  }
  bookmark(id, label = '') {
    const live = this.recorder.live.get(id), call = this.need(id);
    if (!live) throw Error('This call is not being recorded.');
    (call.bookmarks ||= []).push({ id: randomUUID(), at: Math.max(0, Math.round(live.seconds) - 5), label: String(label).trim().slice(0, 200) || 'Bookmark' }); this.changed();
  }

  // The shortcut only exists while something is recording, so it never gets in the way of another app's.
  syncShortcut() {
    const want = this.prefs.bookmarkKey && this.recorder.live.size > 0 && !this.closing;
    if (want === this.shortcut) return;
    if (want) { try { this.shortcut = globalShortcut.register(BOOKMARK_KEY, () => this.bookmarkAll()); } catch { this.shortcut = false; } }
    else { globalShortcut.unregister(BOOKMARK_KEY); this.shortcut = false; }
  }
  bookmarkAll() {
    const ids = [...this.recorder.live.values()].filter(l => !l.paused && !l.finishing && this.call(l.id)).map(l => l.id);
    for (const id of ids) this.bookmark(id);
    if (ids.length) this.notify('Bookmarked', ids.map(id => `${this.call(id).title}, ${transcript.clock(this.call(id).bookmarks.at(-1).at)}`).join('\n'), ids[0]);
    return ids.length;
  }
  // Writes down what has been said so far in a call that is still recording. Each time, only the new part is listened
  // to. The full transcript is made afresh when the call ends.
  async catchUp({ id, token }) {
    const call = this.need(id), live = this.recorder.live.get(id);
    if (!live) throw Error('This call is not being recorded.');
    if (!this.speech.ready()) throw Error('Download the speech model in Settings first.');
    const before = this.soFar.get(id) || { upto: 0, segments: [] }, { sound } = this.recorder.paths(id), part = path.join(this.recorder.workDir, `${id}.sofar.wav`);
    let now = before;
    if (live.seconds - before.upto > 5) {
      let length = 0;
      try {
        const heard = await this.transcriber.add(`${id}:live`, async () => { length = await copySoFar(sound, part, before.upto); return { file: part, model: this.speech.dir }; }, { first: true });
        now = { upto: before.upto + length, segments: transcript.tidy([...before.segments, ...heard.segments.map(s => ({ ...s, start: s.start + before.upto, end: s.end + before.upto }))]) };
        if (this.recorder.live.has(id)) this.soFar.set(id, now);
      } catch (error) { throw this.recorder.live.has(id) ? error : Error('The call has ended. Its recording is being saved.'); }
      finally { await fs.promises.rm(part, { force: true }); }
    }
    if (!now.segments.length) return { text: '', segments: [], upto: now.upto };
    const text = this.key() ? (await ai.catchUp(this.claude(), { title: call.title, segments: now.segments, notes: call.notes }, t => this.send('answer', { token, text: t }))).text : '';
    return { text, segments: now.segments, upto: now.upto };
  }

  // Proves that this computer can record, with a pretend call lasting a few seconds.
  async testRecording({ screen = false } = {}) {
    if (this.recorder.live.size) throw Error('Wait until nothing is recording, then try again.');
    if (!screen) await fs.promises.mkdir(this.folder(), { recursive: true }).then(() => fs.promises.access(this.folder(), fs.constants.W_OK)).catch(() => { throw Error('Recordings cannot be saved in the folder you chose. Choose another above.'); });
    return this.recorder.test({ screen: Boolean(screen), playAloud: false });
  }

  binFile(file) { return shell.trashItem(file); }

  // ---- library ----
  async addFile() {
    const result = await dialog.showOpenDialog(this.window(), { title: 'Add a recording', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Video and sound', extensions: MEDIA }] });
    return result.canceled ? [] : this.addFiles(result.filePaths);
  }
  addFiles(files) {
    const ids = [];
    for (const file of files.map(String)) {
      if (!MEDIA.includes(path.extname(file).slice(1).toLowerCase()) || this.data.calls.some(c => c.file === file)) continue;
      const { mtime, size } = fs.statSync(file), call = { id: randomUUID(), title: path.basename(file, path.extname(file)).slice(0, 100), platform: 'Added file', url: '', start: mtime.toISOString(), recordedAt: mtime.toISOString(), duration: 60, capture: 'window', status: 'complete', file, bytes: size, added: true };
      this.data.calls.push(call); ids.push(call.id);
      if (this.prefs.autoTranscribe && this.speech.ready()) this.transcribe(call.id).catch(e => this.toast(`${call.title}: ${e.message}`));
    }
    this.changed(); return ids;
  }
  async details(id) {
    const call = this.need(id);
    if (!call.file) return { transcript: null, summary: null, quiet: [], cut: null };
    const words = await this.readTranscript(call);
    // Recordings made before silence was measured: use the sound if it is still here, or else the gaps between words.
    if (!call.quiet && this.recorder.hasSoundFile(id)) call.quiet = await quietParts(this.recorder.paths(id).sound).catch(() => undefined);
    const quiet = call.quiet || (words?.segments.length ? trimming.gaps(words.segments, call.seconds || 0) : []);
    return { transcript: words, summary: await transcript.readSummary(call.file), quiet, cut: this.canTrim(call) ? trimming.suggest(quiet, call.seconds) : null };
  }
  canTrim(call) { return Boolean(call.file && !call.added && !call.videoRemoved && call.seconds && /\.webm$/i.test(call.file)); }
  // Keeps only the part between two times, and moves everything that points into the recording to match.
  async trim(id, { from, to }) {
    const call = this.recorded(id), range = { from: Math.max(0, Number(from) || 0), to: Math.min(call.seconds, Number(to) || call.seconds) };
    if (!this.canTrim(call)) throw Error('Only recordings made by BuildrCalls can be trimmed.');
    if (this.jobs[id] || this.transcriber.jobs.has(id)) throw Error('Wait until the transcript and write-up are finished, then trim.');
    if (range.to - range.from < 5) throw Error('Keep at least five seconds.');
    if (range.from < 1 && range.to > call.seconds - 1) throw Error('Choose a later start or an earlier end first.');
    const { quiet } = await this.details(id), words = await this.readTranscript(call), summary = await transcript.readSummary(call.file);
    this.jobs[id] = 'trim'; this.changed(false);
    try {
      const kept = await this.recorder.trim(id, call.file, range, f => this.binFile(f)), move = trimming.shift({ from: kept.from, to: kept.from + kept.seconds });
      Object.assign(call, { seconds: kept.seconds, bytes: kept.bytes, trimmed: true, quiet: move.quiet(quiet), bookmarks: move.bookmarks(call.bookmarks || []), ...(call.actions ? { actions: move.actions(call.actions) } : {}) });
      // The sound kept for transcribing is of the whole recording. It is read again from the video when needed.
      await fs.promises.rm(this.recorder.paths(id).sound, { force: true });
      if (words) { const value = { ...words, segments: move.segments(words.segments) }; await transcript.write(call.file, value); this.transcripts.set(id, value); }
      if (summary) await transcript.writeSummary(call.file, move.summary(summary));
      if (call.slides?.length) {
        const dir = slidesPath(call.file), pairs = move.slides(call.slides), keep = new Set(pairs.map(p => p[0])), file = n => path.join(dir, `${n}.jpg`);
        for (const s of call.slides) if (!keep.has(s)) await this.binFile(file(s)).catch(() => {});
        for (const [a, b] of pairs) if (a !== b) await fs.promises.rename(file(a), file(b)).catch(() => {});
        call.slides = pairs.map(p => p[1]);
      }
      return { seconds: kept.seconds };
    } finally { delete this.jobs[id]; this.changed(); this.send('details', id); }
  }
  // Puts recordings that are in the folder but not in the library back, with their transcripts, write-ups and slides.
  async findRecordings() {
    const dir = this.folder(), known = new Set(this.data.calls.map(c => c.file)); let found = 0;
    for (const name of await fs.promises.readdir(dir).catch(() => { throw Error('Your recordings folder is not available.'); })) {
      const parts = SAVED_NAME.exec(name), file = path.join(dir, name);
      if (!parts || known.has(file)) continue;
      const stat = await fs.promises.stat(file), when = new Date(...parts.slice(1, 6).map((v, i) => Number(v) - (i === 1 ? 1 : 0))).toISOString(), seconds = await webmLength(file).catch(() => 0);
      const words = await transcript.read(file).catch(() => null), summary = await transcript.readSummary(file).catch(() => null), slides = (await fs.promises.readdir(slidesPath(file)).catch(() => [])).filter(n => /^\d+\.jpg$/.test(n)).map(n => parseInt(n, 10)).sort((a, b) => a - b);
      this.data.calls.push({ id: randomUUID(), title: parts[6].slice(0, 100), platform: 'Recording', url: '', start: when, recordedAt: when, duration: Math.max(1, Math.ceil(seconds / 60)), capture: 'window', status: 'complete', file, bytes: stat.size, slides, ...(seconds ? { seconds } : {}), ...(words ? { transcribed: true, words: words.segments.reduce((n, s) => n + s.text.split(' ').length, 0) } : {}), ...(summary ? { headline: summary.headline, actions: (summary.actions || []).map(a => ({ id: randomUUID(), done: false, ...a })) } : {}) });
      found++;
    }
    if (found) this.changed();
    return found;
  }
  backups() { return store.listBackups(this.file('calls.json')).map(b => ({ ...b, when: this.when(b.at) })); }
  restoreBackup(name) {
    const file = this.file('calls.json'), backup = upgrade(store.readBackup(file, name), this.data.timezone);
    store.saveData(file, this.data); store.backUp(file, new Date(), { restoring: true });
    for (const c of this.data.calls) if (c.status === 'opening') this.windows.close(c.id);
    this.data = store.restored(this.data, backup); this.topUp(); this.changed();
    return { calls: this.data.calls.filter(c => WAITING.includes(c.status)).length };
  }
  async copyWriteUp(id) {
    const call = this.need(id), summary = call.file && await transcript.readSummary(call.file);
    if (!summary) throw Error('This call has not been written up yet.');
    clipboard.writeText(transcript.exportAs('plain', { call, date: this.when(call.recordedAt || call.start), segments: [], summary }));
  }
  async readTranscript(call) {
    if (!call.file) return null;
    if (!this.transcripts.has(call.id)) { const value = await transcript.read(call.file).catch(() => null); if (!value) return null; this.transcripts.set(call.id, value); }
    return this.transcripts.get(call.id);
  }
  async everyTranscript() {
    const all = [];
    for (const call of this.data.calls.filter(c => c.file).sort((a, b) => (b.recordedAt || b.start).localeCompare(a.recordedAt || a.start))) { const t = await this.readTranscript(call); if (t?.segments.length) all.push({ id: call.id, call, segments: t.segments }); }
    return all;
  }
  async search(query) {
    const q = String(query || '').slice(0, 200), out = [], spoken = new Map((await this.everyTranscript()).map(t => [t.id, t.segments]));
    for (const call of this.data.calls.filter(c => c.file)) {
      const hits = search.find(spoken.get(call.id) || [], q), about = search.find([{ text: `${call.title} ${call.platform} ${call.notes || ''} ${call.headline || ''}` }], q).length > 0;
      if (hits.length || about) out.push({ id: call.id, total: hits.length, hits: hits.slice(0, 4).map(({ start, text }) => ({ start, text })) });
    }
    return out;
  }
  async updateCall(id, changes) {
    const call = this.need(id);
    if (typeof changes.notes === 'string') call.notes = changes.notes.slice(0, 50000);
    if (typeof changes.title === 'string' && changes.title.trim()) call.title = changes.title.trim().slice(0, 100);
    if (changes.action) { const a = call.actions?.find(a => a.id === changes.action.id); if (a) a.done = Boolean(changes.action.done); }
    if (changes.addBookmark) (call.bookmarks ||= []).push({ id: randomUUID(), at: Math.max(0, Number(changes.addBookmark.at) || 0), label: String(changes.addBookmark.label || '').trim().slice(0, 200) || 'Bookmark' });
    if (changes.removeBookmark) call.bookmarks = (call.bookmarks || []).filter(b => b.id !== changes.removeBookmark);
    if (typeof changes.keep === 'boolean') call.keep = changes.keep;
    if (Number.isFinite(changes.seconds) && !call.seconds) call.seconds = changes.seconds;
    this.changed();
  }
  async exportCall(id, format) {
    const call = this.need(id), t = await this.readTranscript(call);
    if (!t) throw Error('Transcribe this recording first.');
    if (!['txt', 'md', 'srt', 'vtt'].includes(format)) throw Error('Unknown export format');
    const body = transcript.exportAs(format, { call, date: this.when(call.recordedAt || call.start), segments: t.segments, summary: await transcript.readSummary(call.file), notes: call.notes, bookmarks: call.bookmarks });
    const { canceled, filePath } = await dialog.showSaveDialog(this.window(), { defaultPath: path.join(path.dirname(call.file), `${path.basename(call.file, path.extname(call.file))}.${format}`) });
    if (canceled) return false;
    await fs.promises.writeFile(filePath, body); return true;
  }

  // ---- transcripts ----
  async transcribe(id) {
    const call = this.recorded(id);
    if (!this.speech.ready()) throw Error('Download the speech model in Settings first.');
    const result = await this.transcriber.add(id, async () => {
      if (!this.recorder.hasSoundFile(id)) await this.recorder.decode(id, `buildrcalls://app/media/${id}`);
      return { file: this.recorder.paths(id).sound, model: this.speech.dir };
    });
    await this.useTranscript(call, { segments: transcript.tidy(result.segments) });
  }
  async useTranscript(call, value) {
    await transcript.write(call.file, value); this.transcripts.set(call.id, value);
    call.transcribed = true; call.words = value.segments.reduce((n, s) => n + s.text.split(' ').length, 0);
    await fs.promises.rm(this.recorder.paths(call.id).sound, { force: true });
    this.changed(); this.send('details', call.id);
    if (this.prefs.autoSummarise && this.key() && value.segments.length) await this.summarise(call.id).catch(e => this.toast(`${call.title}: ${e.message}`));
  }
  async downloadModel() {
    try { await this.speech.download(); } finally { this.download = null; this.changed(); }
    // Catch up on anything recorded before the model was there.
    if (this.prefs.autoTranscribe) for (const c of this.data.calls) if (c.file && !c.transcribed && !c.added && fs.existsSync(c.file)) this.transcribe(c.id).catch(() => {});
  }

  // ---- Claude ----
  key() {
    if (this.cachedKey === undefined) { try { this.cachedKey = safeStorage.decryptString(Buffer.from(JSON.parse(fs.readFileSync(this.file('secrets.json'), 'utf8')).claude, 'base64')); } catch { this.cachedKey = ''; } }
    return this.cachedKey;
  }
  claude() { const apiKey = this.key(); if (!apiKey) throw Error('Add your Claude API key in Settings first.'); return { apiKey, model: this.prefs.aiModel, ...(this.test && process.env.BUILDRCALLS_CLAUDE ? { baseURL: process.env.BUILDRCALLS_CLAUDE } : {}) }; }
  async setKey(value) {
    const key = String(value || '').trim();
    if (!key) { await fs.promises.rm(this.file('secrets.json'), { force: true }); this.cachedKey = ''; return this.changed(); }
    if (!/^sk-ant-[\w-]{20,}$/.test(key)) throw Error('That does not look like a Claude API key. It starts with sk-ant-.');
    if (!safeStorage.isEncryptionAvailable()) throw Error('This computer has no secure place to keep the key, so it was not saved.');
    await ai.check({ ...this.claudeWith(key) });
    await fs.promises.writeFile(this.file('secrets.json'), JSON.stringify({ claude: safeStorage.encryptString(key).toString('base64') }), { mode: 0o600 });
    this.cachedKey = key; this.changed();
  }
  claudeWith(key) { const before = this.cachedKey; this.cachedKey = key; try { return this.claude(); } finally { this.cachedKey = before; } }
  async summarise(id) {
    const call = this.recorded(id), t = await this.readTranscript(call);
    if (!t?.segments.length) throw Error('There is no speech to write up. Transcribe the recording first.');
    if (this.jobs[id]) throw Error('Claude is already writing this up.');
    const options = this.claude();
    this.jobs[id] = 'summarise'; this.changed(false);
    try {
      const { actions, ...summary } = await ai.summarise(options, { call, date: this.when(call.recordedAt || call.start), length: call.seconds, segments: t.segments, notes: call.notes });
      await transcript.writeSummary(call.file, { ...summary, actions, at: new Date().toISOString() });
      const done = new Set((call.actions || []).filter(a => a.done).map(a => a.text));
      call.actions = actions.map(a => ({ id: randomUUID(), ...a, done: done.has(a.text) })); call.headline = summary.headline;
      this.send('details', id);
    } finally { delete this.jobs[id]; this.changed(); }
  }
  // Asks about one call (its whole transcript) or all of them (the passages that fit the question best).
  async ask({ token, id, question, history }) {
    const q = String(question || '').trim().slice(0, 2000), options = this.claude();
    if (!q) throw Error('Type a question first.');
    let sources, partial = false;
    if (id) { const call = this.recorded(id), t = await this.readTranscript(call); if (!t?.segments.length) throw Error('Transcribe this recording first.'); sources = [{ id, ref: 'A', title: call.title, date: this.when(call.recordedAt || call.start), lines: ai.timed(t.segments) }]; }
    else {
      const all = await this.everyTranscript(), chars = all.reduce((n, t) => n + t.segments.reduce((m, s) => m + s.text.length, 0), 0);
      if (!all.length) throw Error('There are no transcripts to search yet.');
      partial = chars > 200000;
      const chosen = partial ? search.best(all, [q, ...(history || []).slice(-2).map(h => h.question)].join(' '), 60) : null;
      const groups = partial ? all.map(t => ({ ...t, segments: chosen.filter(p => p.id === t.id) })).filter(t => t.segments.length) : all;
      if (!groups.length) return { text: 'None of your transcripts mention that.', sources: {} };
      sources = groups.map(({ call, segments }, i) => ({ id: call.id, ref: `C${i + 1}`, title: call.title, date: this.when(call.recordedAt || call.start), lines: partial ? segments.map(p => `[${transcript.clock(p.start)}] ${p.text}`).join('\n') : ai.timed(segments) }));
    }
    const past = (Array.isArray(history) ? history : []).filter(h => h?.question && h?.answer).map(h => ({ question: String(h.question), answer: String(h.answer) }));
    const reply = await ai.ask(options, { sources, question: q, history: past, partial }, text => this.send('answer', { token, text }));
    return { ...reply, sources: Object.fromEntries(sources.map(s => [s.ref, { id: s.id, title: s.title }])) };
  }

  // ---- calendars ----
  async addFeed({ url, name }) {
    const address = feeds.feedAddress(url);
    if (this.data.feeds.some(f => f.url === address)) throw Error('That calendar is already connected.');
    const feed = { id: randomUUID(), kind: 'address', name: String(name || '').trim().slice(0, 60) || new URL(address).hostname, url: address, skipped: [] };
    const result = await this.readFeed(feed);
    this.data.feeds.push(feed); this.changed(); return result;
  }
  async readFeed(feed) {
    const events = feeds.readCalendar(await feeds.download(feed.url, (...a) => net.fetch(...a)), Date.now());
    const result = feeds.mergeFeed(feed, this.data.calls, events, Date.now(), randomUUID);
    feed.readAt = new Date().toISOString(); delete feed.error; return result;
  }
  async refreshFeeds() {
    for (const feed of this.data.feeds.filter(f => f.kind === 'address')) await this.readFeed(feed).catch(e => { feed.error = e.message; });
    if (this.data.feeds.length) this.changed();
  }
  async importCalendar() {
    const { canceled, filePaths } = await dialog.showOpenDialog(this.window(), { title: 'Import a calendar file', properties: ['openFile'], filters: [{ name: 'Calendar', extensions: ['ics'] }] });
    return canceled ? null : this.importIcs(await fs.promises.readFile(filePaths[0], 'utf8'));
  }
  importIcs(text) {
    let feed = this.data.feeds.find(f => f.kind === 'file');
    if (!feed) this.data.feeds.push(feed = { id: 'file', kind: 'file', name: 'Imported files', skipped: [] });
    const result = feeds.mergeFeed(feed, this.data.calls, feeds.readCalendar(text, Date.now()), Date.now(), randomUUID);
    this.changed(); return result;
  }
  removeFeed(id) {
    this.data.feeds = this.data.feeds.filter(f => f.id !== id);
    this.data.calls = this.data.calls.filter(c => c.feedId !== id || c.status !== 'scheduled'); this.changed();
  }

  // ---- settings ----
  setPref(key, value) { setPref(this.prefs, key, value); if (key === 'openAtLogin') this.applyLogin(); if (key === 'bookmarkKey') this.syncShortcut(); this.changed(); }
  setZone(zone) { if (!isTimeZone(zone)) throw Error('Unknown time zone'); this.data.timezone = zone; this.changed(); }
  async chooseFolder() {
    const { canceled, filePaths } = await dialog.showOpenDialog(this.window(), { title: 'Choose where recordings are saved', properties: ['openDirectory', 'createDirectory'] });
    if (canceled) return;
    await fs.promises.access(filePaths[0], fs.constants.W_OK).catch(() => { throw Error('BuildrCalls cannot save files in that folder.'); });
    this.prefs.recordingFolder = filePaths[0]; this.changed();
  }
  async close() {
    this.closing = true; this.syncShortcut(); clearInterval(this.clock); clearInterval(this.meter); clearInterval(this.hourly);
    this.transcriber.stopAll(); this.speech.cancel();
    const ids = [...this.recorder.live.keys()];
    await Promise.all(ids.map(id => this.recorder.stop(id)));
    for (let i = 0; i < 600 && this.data.calls.some(c => c.status === 'saving'); i++) await new Promise(r => setTimeout(r, 200));
    store.saveData(this.file('calls.json'), this.data);
  }
  // What the interface may ask for. Nothing else is reachable from a page.
  api() {
    return {
      state: () => this.state(), details: id => this.details(id), saveCall: f => this.saveCall(f), removeCall: (id, o) => this.removeCall(id, o), joinCall: id => this.joinCall(id),
      recordNow: o => this.recordNow(o), stop: id => this.recorder.stop(id, { reason: 'user' }), pause: (id, on) => this.recorder.pause(id, on), extend: (id, m) => this.recorder.extend(id, Math.min(240, Math.max(5, Number(m) || 15))), bookmark: (id, label) => this.bookmark(id, label),
      invite: text => { const found = parseInvite(text, this.data.timezone); if (!found.url && !found.date) throw Error('No link or time was found in that text.'); return found; }, identify: url => identify(url), clash: c => conflict({ id: c.id, capture: c.capture, record: c.record, duration: Number(c.duration), start: toUtc(c.date, c.time, this.data.timezone, { strict: false }) }, this.data.calls)?.title || '',
      addFile: () => this.addFile(), addPaths: paths => this.addFiles([].concat(paths || []).slice(0, 100)), testRecording: o => this.testRecording(o), search: q => this.search(q), updateCall: (id, c) => this.updateCall(id, c || {}), exportCall: (id, f) => this.exportCall(id, f), showFile: id => shell.showItemInFolder(this.recorded(id).file), checkFile: id => { this.recorded(id); },
      transcribe: id => this.transcribe(id), cancelTranscribe: id => this.transcriber.cancel(id), downloadModel: () => this.downloadModel(), cancelDownload: () => this.speech.cancel(), removeModel: async () => { await this.speech.remove(); this.changed(); },
      windows: () => this.listWindows(), trim: (id, o) => this.trim(id, o || {}), catchUp: o => this.catchUp(o || {}), cancelCatchUp: id => this.transcriber.cancel(`${id}:live`), copy: text => clipboard.writeText(String(text).slice(0, 200000)), copyWriteUp: id => this.copyWriteUp(id),
      findRecordings: () => this.findRecordings(), backups: () => this.backups(), restoreBackup: name => this.restoreBackup(String(name)),
      setKey: k => this.setKey(k), summarise: id => this.summarise(id), ask: o => this.ask(o),
      addFeed: o => this.addFeed(o), refreshFeeds: () => this.refreshFeeds(), importCalendar: () => this.importCalendar(), removeFeed: id => this.removeFeed(id),
      setPref: (k, v) => this.setPref(k, v), setZone: z => this.setZone(z), chooseFolder: () => this.chooseFolder(), readProfile: () => attendee.readProfile(this.file('attendee-profile.json')), saveProfile: p => attendee.saveProfile(this.file('attendee-profile.json'), p),
      openPage: name => shell.openExternal({ keys: 'https://platform.claude.com/settings/keys', releases: 'https://github.com/buildrlab/buildrcalls/releases/latest', credits: 'https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-ultra-and-team-plans' }[name] || (() => { throw Error('Unknown page'); })()),
      openScreenSettings: () => shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture')
    };
  }
}
module.exports = { Service };
