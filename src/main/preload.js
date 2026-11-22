// Ponte mínima entre as páginas e o processo principal (contextIsolation + sandbox).
const { contextBridge, ipcRenderer } = require('electron');

const subscribe = (channel) => (cb) => {
  const listener = (_e, value) => cb(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('api', {
  data: {
    load: () => ipcRenderer.invoke('data:load'),
    save: (data) => ipcRenderer.send('data:save', data),
  },
  stage: {
    push: (snapshot) => ipcRenderer.send('stage:push', snapshot),
    status: () => ipcRenderer.invoke('stage:status'),
    open: () => ipcRenderer.invoke('stage:open'),
    close: () => ipcRenderer.invoke('stage:close'),
    toggleFullscreen: () => ipcRenderer.invoke('stage:fullscreen'),
    sendTo: (displayId) => ipcRenderer.invoke('stage:sendTo', displayId),
    onStatus: subscribe('stage:status'),
    // usados pela própria janela do palco
    onSnapshot: subscribe('stage:snapshot'),
    onFullscreen: subscribe('stage:fullscreenState'),
    contextMenu: () => ipcRenderer.send('stage:contextMenu'),
    exitFullscreen: () => ipcRenderer.send('stage:exitFullscreen'),
  },
  files: {
    pickImage: () => ipcRenderer.invoke('media:pickImage'),
    export: (kind, value) => ipcRenderer.invoke('file:export', kind, value),
    import: (kind) => ipcRenderer.invoke('file:import', kind),
  },
  remote: {
    info: () => ipcRenderer.invoke('remote:info'),
    configure: (cfg) => ipcRenderer.invoke('remote:configure', cfg),
    newCode: () => ipcRenderer.invoke('remote:newCode'),
    pushState: (state) => ipcRenderer.send('remote:state', state),
    onStatus: subscribe('remote:status'),
    onCommand: subscribe('remote:command'),
  },
  ui: {
    menu: (items) => ipcRenderer.invoke('ui:menu', items),
    onNotice: subscribe('app:notice'),
    onError: subscribe('app:error'),
    onTutorial: subscribe('app:tutorial'),
  },
});
