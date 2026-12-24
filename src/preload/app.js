'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const CHANNELS = ['state', 'live', 'toast', 'go', 'details', 'answer'];
contextBridge.exposeInMainWorld('buildr', {
  request: (name, ...args) => ipcRenderer.invoke('api', name, args),
  on: (channel, listener) => { if (CHANNELS.includes(channel)) ipcRenderer.on(channel, (_event, value) => listener(value)); }
});
