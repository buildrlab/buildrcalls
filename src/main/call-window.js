'use strict';
// Opens a call inside BuildrCalls. Each call gets its own window, and sign-ins are remembered between calls in a
// browser profile kept apart from the app itself.
const { BrowserWindow, dialog, session } = require('electron');
const { WebinarSession, isWebinarJam } = require('./webinarjam');
const RETRY_MS = 15000;
let ready = false;

function callSession(ask) {
  const own = session.fromPartition('persist:calls');
  if (ready) return own;
  ready = true;
  // Sites look at the browser name; "Electron" makes some refuse to load. The rest is the real browser version.
  own.setUserAgent(own.getUserAgent().replace(/ (BuildrCalls|buildrcalls|Electron)\/\S+/g, ''));
  own.setPermissionCheckHandler((_c, permission) => ['fullscreen', 'media', 'clipboard-sanitized-write'].includes(permission));
  own.setPermissionRequestHandler(async (contents, permission, done, details) => {
    if (permission === 'fullscreen') return done(true);
    if (permission !== 'media') return done(false); // includes opening other apps
    done(await ask(contents, details));
  });
  own.on('will-download', event => event.preventDefault());
  return own;
}
async function askForDevices(contents, { mediaTypes = [], securityOrigin = '' }) {
  const window = BrowserWindow.fromWebContents(contents);
  if (!window) return false;
  const what = mediaTypes.includes('video') ? (mediaTypes.includes('audio') ? 'camera and microphone' : 'camera') : 'microphone';
  let host = 'This page'; try { host = new URL(securityOrigin || contents.getURL()).hostname; } catch { /* keep the general wording */ }
  const { response } = await dialog.showMessageBox(window, { type: 'question', message: `Let ${host} use your ${what}?`, detail: 'You can still watch and record the call if you say no.', buttons: ['Don’t allow', 'Allow'], defaultId: 0, cancelId: 0 });
  if (response !== 1) return false;
  if (process.platform === 'darwin') { const { systemPreferences } = require('electron'); for (const type of mediaTypes) await systemPreferences.askForMediaAccess(type === 'video' ? 'camera' : 'microphone'); }
  return true;
}
class CallWindows {
  constructor({ onStatus, getProfile, allowLocal = false }) { this.windows = new Map(); this.onStatus = onStatus; this.getProfile = getProfile; this.allowLocal = allowLocal; }
  get(id) { const w = this.windows.get(id); return w && !w.isDestroyed() ? w : null; }
  open(call, { focus = false } = {}) {
    const existing = this.get(call.id);
    if (existing) { if (focus) { existing.show(); existing.focus(); } return existing; }
    const window = new BrowserWindow({ show: false, width: 1280, height: 800, title: call.title, backgroundColor: '#111', autoHideMenuBar: true, webPreferences: { session: callSession(askForDevices), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' } });
    this.windows.set(call.id, window);
    const contents = window.webContents, safe = url => url.startsWith('https://') || (this.allowLocal && url.startsWith('http://127.0.0.1:'));
    // "Join" links that open a new tab stay in this window, because this is the window being recorded. Sign-in pop-ups
    // need to talk to the page that opened them, so they are allowed.
    contents.setWindowOpenHandler(({ url, disposition }) => {
      if (!safe(url)) return { action: 'deny' };
      if (disposition === 'new-window') return { action: 'allow', overrideBrowserWindowOptions: { parent: window, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } } };
      contents.loadURL(url).catch(() => {}); return { action: 'deny' };
    });
    contents.on('will-navigate', event => { if (!safe(event.url)) event.preventDefault(); });
    let retry; const load = () => contents.loadURL(call.url).catch(() => {});
    contents.on('did-fail-load', (_e, code, _text, url, main) => {
      if (!main || code === -3) return;
      this.onStatus(call.id, 'The call page did not load. Trying again.');
      clearTimeout(retry); retry = setTimeout(() => { if (!window.isDestroyed()) load(); }, RETRY_MS);
    });
    contents.on('did-finish-load', () => { if (!isWebinarJam(contents.getURL())) this.onStatus(call.id, ''); });
    contents.on('render-process-gone', () => { this.onStatus(call.id, 'The call page stopped working. Opening it again.'); clearTimeout(retry); retry = setTimeout(() => { if (!window.isDestroyed()) load(); }, 2000); });
    contents.on('page-title-updated', event => event.preventDefault());
    let helper;
    if (isWebinarJam(call.url)) { helper = new WebinarSession({ window, getProfile: this.getProfile, onStatus: text => this.onStatus(call.id, text) }); helper.start(); }
    window.on('closed', () => { clearTimeout(retry); helper?.stop(); this.windows.delete(call.id); this.onStatus(call.id, ''); });
    load();
    if (focus) window.show(); else window.showInactive();
    return window;
  }
  close(id) { this.get(id)?.destroy(); }
}
module.exports = { CallWindows };
