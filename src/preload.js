'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('fleet', {
  call: (method, ...args) => ipcRenderer.invoke('call', method, args),
  on: (fn) => { ipcRenderer.on('event', (_e, name, data) => fn(name, data)); },
  pathOf: (file) => webUtils.getPathForFile(file),
});
