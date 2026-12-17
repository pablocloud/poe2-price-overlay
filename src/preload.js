'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('overlay', {
  onItem: (cb) => ipcRenderer.on('item', (_e, item) => cb(item)),
  onLoading: (cb) => ipcRenderer.on('loading', (_e, info) => cb(info)),
  onError: (cb) => ipcRenderer.on('error', (_e, info) => cb(info)),
  search: (spec) => ipcRenderer.invoke('search', spec),
  listings: (args) => ipcRenderer.invoke('listings', args),
  exchange: () => ipcRenderer.invoke('exchange'),
  getHistory: () => ipcRenderer.invoke('history:get'),
  clearHistory: () => ipcRenderer.invoke('history:clear'),
  exportHistory: () => ipcRenderer.invoke('history:export'),
  getConfig: () => ipcRenderer.invoke('config:get'),
  setConfig: (patch) => ipcRenderer.invoke('config:set', patch),
  hide: () => ipcRenderer.send('window:hide'),
  pin: (value) => ipcRenderer.send('window:pin', value),
  quit: () => ipcRenderer.send('app:quit'),
  openUrl: (url) => ipcRenderer.send('open-url', url),
});
