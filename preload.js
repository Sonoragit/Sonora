'use strict';
const {contextBridge, ipcRenderer, webFrame, webUtils} = require('electron');

contextBridge.exposeInMainWorld('sd', {
  call: (ch, arg) => ipcRenderer.invoke('sd', ch, arg),
  on: (ch, fn) => { if (['cmd', 'downloads', 'mini', 'win-state', 'open-files', 'discord','social'].includes(ch)) ipcRenderer.on(ch, (_e, d) => fn(d)); },
  win: (action) => ipcRenderer.send('win', action),
  zoom: (f) => webFrame.setZoomFactor(Number(f) || 1),
  trim: () => { try { webFrame.clearCache(); } catch (e) { /* ок */ } },
  pathFor: (f) => { try { return webUtils.getPathForFile(f) || ''; } catch (e) { return ''; } },
  platform: process.platform,
});
