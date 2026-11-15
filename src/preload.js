const { contextBridge, ipcRenderer } = require('electron');

const on = (ch, cb) => { ipcRenderer.on(ch, (_e, v) => cb(v)); };

contextBridge.exposeInMainWorld('api', {
  load: () => ipcRenderer.invoke('data:load'),
  save: (d) => ipcRenderer.invoke('data:save', d),
  newService: (n, t) => ipcRenderer.invoke('data:newService', n, t),
  push: (snap) => ipcRenderer.send('snap:push', snap),
  onSnap: (cb) => on('snap', cb),
  onTimerStatus: (cb) => on('timer:status', cb),
  openTimer: () => ipcRenderer.invoke('timer:open'),
  closeTimer: () => ipcRenderer.invoke('timer:close'),
  timerInfo: () => ipcRenderer.invoke('timer:info'),
  fullscreen: () => ipcRenderer.invoke('timer:fullscreen'),
  sendTo: (id) => ipcRenderer.invoke('timer:sendTo', id),
  onTop: (v) => ipcRenderer.invoke('timer:onTop', v),
  context: () => ipcRenderer.send('timer:context'),
  escape: () => ipcRenderer.send('timer:escape'),
  pickImage: () => ipcRenderer.invoke('media:pick'),
  exportFile: (n, o) => ipcRenderer.invoke('file:export', n, o),
  importFile: () => ipcRenderer.invoke('file:import'),
});
