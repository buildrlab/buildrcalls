'use strict';
const { app, BrowserWindow, Menu, Tray, dialog, ipcMain, nativeImage, protocol, session } = require('electron');
const path = require('node:path');
const { respond } = require('./protocol');
const { allowLocalLinks } = require('./links');
const PRELOAD = path.join(__dirname, '../preload/app.js'), HOME = 'buildrcalls://app/renderer/index.html';
// The end-to-end tests set this to use a pretend call on this computer. A packaged app ignores it.
const test = !app.isPackaged && process.env.BUILDRCALLS_TEST === '1';
let win = null, tray = null, service = null, quitting = false;

protocol.registerSchemesAsPrivileged([{ scheme: 'buildrcalls', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
const serve = target => target.protocol.handle('buildrcalls', request => respond(request, service));

function createWindow({ hidden = false } = {}) {
  win = new BrowserWindow({ width: 1320, height: 880, minWidth: 900, minHeight: 640, show: false, backgroundColor: '#fbf9f6', title: 'BuildrCalls', autoHideMenuBar: true, titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default', webPreferences: { preload: PRELOAD, contextIsolation: true, nodeIntegration: false, sandbox: true } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  if (!hidden) win.once('ready-to-show', () => win.show());
  // Closing the window leaves the app running, because calls still need recording. Quit is in the menu.
  win.on('close', event => { if (quitting || !service?.prefs.runInBackground || !tray) return; event.preventDefault(); win.hide(); });
  win.on('closed', () => { win = null; });
  win.loadURL(HOME);
  return win;
}
const openWindow = () => { if (!win) createWindow(); win.show(); win.focus(); return win; };

function buildTray() {
  // Drawn in code: a ring with a dot, which macOS recolours to suit the menu bar.
  const size = 32, pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const d = Math.hypot(x - 15.5, y - 15.5), edge = r => Math.max(0, Math.min(1, r - d + 0.5)), alpha = Math.max(edge(13) - edge(10), edge(5.5)), at = (y * size + x) * 4;
    const [r, g, b] = process.platform === 'darwin' ? [0, 0, 0] : [124, 58, 237]; // premultiplied, in BGRA order
    pixels.set([b * alpha, g * alpha, r * alpha, 255 * alpha], at);
  }
  const icon = nativeImage.createFromBitmap(pixels, { width: size, height: size, scaleFactor: 2 });
  icon.setTemplateImage(process.platform === 'darwin');
  try { tray = new Tray(icon); } catch { return; }
  tray.setToolTip('BuildrCalls'); tray.on('click', () => { if (process.platform !== 'darwin') openWindow(); });
  refreshTray();
}
// The same question the app's own Stop button asks: stopping a call that has time left cannot be undone.
function stopFromTray(call) {
  const left = (service.recorder.live.get(call.id)?.plannedEnd || 0) - Date.now();
  if (left > 120000 && dialog.showMessageBoxSync({ type: 'question', message: `Stop recording “${call.title}”?`, detail: `It has ${Math.round(left / 60000)} minutes left. What is recorded so far is kept.`, buttons: ['Keep recording', 'Stop recording'], defaultId: 0, cancelId: 0 }) === 0) return;
  service.recorder.stop(call.id, { reason: 'user' });
}
let trayText = '';
function refreshTray() {
  if (!tray) return;
  const { calls } = service.data, live = calls.filter(c => c.status === 'recording'), next = calls.filter(c => ['scheduled', 'opening'].includes(c.status)).sort((a, b) => a.start.localeCompare(b.start))[0];
  const when = next && new Intl.DateTimeFormat('en-GB', { timeZone: service.data.timezone, weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(next.start));
  const text = JSON.stringify([live.map(c => c.id), next?.title, when]);
  if (text === trayText) return;
  trayText = text;
  if (process.platform === 'darwin') tray.setTitle(live.length ? ' REC' : '');
  tray.setContextMenu(Menu.buildFromTemplate([
    ...(live.length ? [{ label: 'Bookmark this moment', click: () => service.bookmarkAll() }] : []),
    ...live.map(c => ({ label: `Stop recording “${c.title}”`, click: () => stopFromTray(c) })),
    { label: next ? `Next: ${next.title}, ${when}` : 'No calls coming up', enabled: Boolean(next), click: () => { openWindow(); service.show(next.id); } },
    { type: 'separator' }, { label: 'Open BuildrCalls', click: openWindow }, { label: 'Quit BuildrCalls', click: () => app.quit() }
  ]));
}
function menu() {
  const mac = process.platform === 'darwin';
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ role: 'appMenu' }] : [{ label: 'File', submenu: [{ role: 'close' }, { role: 'quit' }] }]),
    { role: 'editMenu' }, { label: 'View', submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' }] }, { role: 'windowMenu' }
  ]));
}
function listen() {
  const api = service.api();
  // Only the app's own page may call this. Errors go back as text, ready to show.
  ipcMain.handle('api', async (event, name, args) => {
    if (event.sender !== win?.webContents || !event.senderFrame?.url.startsWith('buildrcalls://app/renderer/')) return { error: 'Not allowed' };
    if (!Object.hasOwn(api, name) || !Array.isArray(args)) return { error: 'Unknown request' };
    try { return { value: await api[name](...args) }; } catch (error) { return { error: error.message || 'Something went wrong.' }; }
  });
}

// A second copy would record everything twice, so it hands over to the first and stops.
if (!app.requestSingleInstanceLock()) app.quit();
else {
  if (test) { allowLocalLinks(); if (process.env.BUILDRCALLS_VIDEOS) app.setPath('videos', process.env.BUILDRCALLS_VIDEOS); }
  app.on('second-instance', () => { if (service) openWindow(); });
  app.on('activate', () => { if (service) openWindow(); });
  app.on('window-all-closed', () => { if (!tray) app.quit(); });
  app.on('before-quit', event => {
    if (quitting || !service) return;
    event.preventDefault();
    if (service.recorder.live.size && !test) {
      const answer = dialog.showMessageBoxSync({ type: 'warning', message: 'A call is being recorded', detail: 'If you quit now, the recording ends here and is saved.', buttons: ['Keep recording', 'Save and quit'], defaultId: 0, cancelId: 0 });
      if (answer === 0) return;
    }
    quitting = true;
    service.close().catch(() => {}).finally(() => { tray?.destroy(); app.exit(0); });
  });
  app.whenReady().then(async () => {
    const hidden = process.argv.includes('--hidden') || (process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin);
    serve(session.defaultSession); menu();
    const { Service } = require('./service');
    service = new Service({ serve, test, window: openWindow, send: (channel, ...args) => { if (win && !win.isDestroyed()) win.webContents.send(channel, ...args); } });
    service.onChange = refreshTray;
    listen(); buildTray(); createWindow({ hidden: hidden && Boolean(tray) });
    await service.start();
    // Used by the build checks to prove that a packaged copy starts.
    if (process.argv.includes('--smoke')) { await new Promise(r => win.webContents.isLoading() ? win.webContents.once('did-finish-load', r) : r()); const heading = await win.webContents.executeJavaScript('new Promise(r => { const t = setInterval(() => { const h = document.querySelector("h1"); if (h) { clearInterval(t); r(h.textContent); } }, 100); })'); require('sherpa-onnx-node'); console.log(`SMOKE OK: ${heading}`); app.exit(0); }
  }).catch(error => { dialog.showErrorBox('BuildrCalls could not start', error.message); app.exit(1); });
}
if (test) globalThis.buildrcalls = { get service() { return service; } };
