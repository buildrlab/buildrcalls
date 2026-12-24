'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('bridge', {
  video: bytes => ipcRenderer.invoke('recorder:video', bytes),
  sound: (bytes, level) => ipcRenderer.invoke('recorder:sound', bytes, level),
  slide: bytes => ipcRenderer.invoke('recorder:slide', bytes),
  failed: message => ipcRenderer.send('recorder:failed', message),
  ended: () => ipcRenderer.send('recorder:ended')
});
