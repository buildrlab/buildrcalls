'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');
const CHANNELS = ['state', 'live', 'toast', 'go', 'details', 'answer'];
contextBridge.exposeInMainWorld('buildr', {
  request: (name, ...args) => ipcRenderer.invoke('api', name, args),
  pathOf: file => webUtils.getPathForFile(file),
  on: (channel, listener) => { if (CHANNELS.includes(channel)) ipcRenderer.on(channel, (_event, value) => listener(value)); }
});
