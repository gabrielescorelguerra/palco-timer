const { app, BrowserWindow, ipcMain, dialog, screen, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const Model = require('../shared/model');
const { Store, writeAtomic } = require('./store');
const { RemoteLink } = require('./remote');

const RENDERER = path.join(__dirname, '..', 'renderer');
const PRELOAD = path.join(__dirname, 'preload.js');

let store;
let remote; // ligação com o servidor de ponte (controle pelo celular)
let control = null;
let stageWin = null;
let lastSnapshot = null;

// Pasta de dados fixa: o mesmo caminho em `npm start`, no instalador e entre versões,
// então atualizar o app nunca "perde" cultos e temas (ver README, "Dados do usuário").
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', path.join(app.getPath('appData'), 'palco-timer'));

// Duas instâncias gravando o mesmo arquivo apagariam o trabalho uma da outra.
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => {
  if (!control) return;
  if (control.isMinimized()) control.restore();
  control.focus();
});

function secureWindow(win) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
}

const webPreferences = { preload: PRELOAD, contextIsolation: true, sandbox: true, nodeIntegration: false };

// ---------- janela do palco ----------
const boundsFile = () => path.join(app.getPath('userData'), 'timer-window.json');

function displayList() {
  const primary = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays().map((d, i) => ({
    id: d.id,
    label: `Tela ${i + 1} — ${d.size.width}×${d.size.height}${d.id === primary ? ' (principal)' : ''}`,
  }));
}

function stageStatus() {
  const open = !!stageWin;
  let display = '';
  if (open) {
    const d = screen.getDisplayMatching(stageWin.getBounds());
    display = (displayList().find((x) => x.id === d.id) || {}).label || '';
  }
  return {
    open,
    fullscreen: open && stageWin.isFullScreen(),
    onTop: open && stageWin.isAlwaysOnTop(),
    display,
    displays: displayList(),
  };
}

function notifyStatus() {
  if (control && !control.isDestroyed()) control.webContents.send('stage:status', stageStatus());
}

function savedBounds() {
  try {
    const b = JSON.parse(fs.readFileSync(boundsFile(), 'utf8'));
    const visible = screen.getAllDisplays().some(({ workArea: a }) =>
      b.x >= a.x - 50 && b.x < a.x + a.width && b.y >= a.y - 50 && b.y < a.y + a.height);
    if (visible && b.width >= 320 && b.height >= 180) return b;
  } catch { /* primeira vez ou arquivo inválido: usa o padrão */ }
  return { width: 960, height: 540 };
}

function openStage() {
  if (stageWin) { stageWin.show(); stageWin.focus(); return; }
  stageWin = new BrowserWindow({
    ...savedBounds(), minWidth: 320, minHeight: 180, title: 'Palco Timer — Palco',
    backgroundColor: '#000000', autoHideMenuBar: true, webPreferences,
  });
  secureWindow(stageWin);
  stageWin.setMenuBarVisibility(false);
  stageWin.loadFile(path.join(RENDERER, 'timer.html'));
  const sendFullscreen = () => stageWin && !stageWin.isDestroyed() && stageWin.webContents.send('stage:fullscreenState', stageWin.isFullScreen());
  stageWin.webContents.on('did-finish-load', () => {
    if (lastSnapshot) stageWin.webContents.send('stage:snapshot', lastSnapshot);
    sendFullscreen();
  });

  const saveBounds = () => {
    if (!stageWin || stageWin.isFullScreen() || stageWin.isMinimized()) return;
    try { writeAtomic(boundsFile(), JSON.stringify(stageWin.getNormalBounds())); } catch { /* posição da janela não é crítica */ }
  };
  stageWin.on('close', saveBounds);
  stageWin.on('moved', () => { saveBounds(); notifyStatus(); });
  stageWin.on('resized', saveBounds);
  for (const ev of ['enter-full-screen', 'leave-full-screen']) stageWin.on(ev, () => { sendFullscreen(); notifyStatus(); });
  stageWin.on('closed', () => { stageWin = null; notifyStatus(); });
  notifyStatus();
}

function toggleFullscreen() {
  if (!stageWin) return openStage();
  stageWin.setFullScreen(!stageWin.isFullScreen());
}

function sendToDisplay(id) {
  const d = screen.getAllDisplays().find((x) => x.id === id);
  if (!d) return;
  if (!stageWin) openStage();
  stageWin.setFullScreen(false);
  const w = 960, h = 540;
  stageWin.setBounds({ x: d.bounds.x + Math.round((d.bounds.width - w) / 2), y: d.bounds.y + Math.round((d.bounds.height - h) / 2), width: w, height: h });
  // no macOS sair da tela cheia é animado; mudar de tela e voltar ao fullscreen no mesmo tick falha
  setTimeout(() => stageWin && stageWin.setFullScreen(true), 150);
}

function stageContextMenu() {
  const s = stageStatus();
  Menu.buildFromTemplate([
    { label: s.fullscreen ? 'Sair da tela cheia' : 'Tela cheia', accelerator: 'F11', click: toggleFullscreen },
    { label: 'Sempre por cima', type: 'checkbox', checked: s.onTop, click: (i) => { stageWin.setAlwaysOnTop(i.checked, 'screen-saver'); notifyStatus(); } },
    { label: 'Enviar para a tela', submenu: s.displays.map((d) => ({ label: d.label, click: () => sendToDisplay(d.id) })) },
    { type: 'separator' },
    { label: 'Fechar o timer do palco', click: () => stageWin && stageWin.close() },
  ]).popup({ window: stageWin });
}

// ---------- janela de controle ----------
function createControl(notice) {
  control = new BrowserWindow({
    width: 1360, height: 860, minWidth: 1024, minHeight: 640, title: 'Palco Timer',
    backgroundColor: '#12141f', autoHideMenuBar: true, show: false, webPreferences,
  });
  secureWindow(control);
  control.loadFile(path.join(RENDERER, 'control.html'));
  control.once('ready-to-show', () => control.show());
  control.webContents.once('did-finish-load', () => notice && control.webContents.send('app:notice', notice));
  control.on('closed', () => { control = null; if (stageWin) stageWin.close(); app.quit(); });
}

// ---------- IPC ----------
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fromControl = (e) => control && e.sender === control.webContents;

// ---------- controle remoto pelo celular ----------
const MAX_REMOTE_STATE_CHARS = 60 * 1024;
ipcMain.handle('remote:info', (e) => (fromControl(e) ? remote.info() : null));
ipcMain.handle('remote:configure', (e, cfg) => {
  if (!fromControl(e) || !isObj(cfg)) return { error: 'Pedido inválido.' };
  return remote.configure({ serverUrl: String(cfg.serverUrl || ''), enabled: cfg.enabled === true });
});
ipcMain.handle('remote:newCode', (e) => { if (fromControl(e)) remote.newCode(); });
ipcMain.on('remote:state', (e, state) => {
  if (!fromControl(e) || !isObj(state) || JSON.stringify(state).length > MAX_REMOTE_STATE_CHARS) return;
  remote.pushState(state);
});

ipcMain.handle('data:load', (e) => (fromControl(e) ? store.current : null));
ipcMain.on('data:save', (e, data) => { if (fromControl(e) && isObj(data)) store.save(data); });

ipcMain.on('stage:push', (e, snap) => {
  if (!fromControl(e) || !isObj(snap)) return;
  lastSnapshot = snap;
  if (stageWin) stageWin.webContents.send('stage:snapshot', snap);
});
ipcMain.handle('stage:status', () => stageStatus());
ipcMain.handle('stage:open', () => { openStage(); return stageStatus(); });
ipcMain.handle('stage:close', (e) => {
  if (stageWin && (fromControl(e) || e.sender === stageWin.webContents)) stageWin.close();
});
ipcMain.handle('stage:fullscreen', () => toggleFullscreen());
ipcMain.handle('stage:sendTo', (_e, id) => { if (Number.isInteger(id)) sendToDisplay(id); });
ipcMain.on('stage:contextMenu', (e) => { if (stageWin && e.sender === stageWin.webContents) stageContextMenu(); });
ipcMain.on('stage:exitFullscreen', () => { if (stageWin && stageWin.isFullScreen()) stageWin.setFullScreen(false); });

/** Menu nativo montado pelo renderer: [{ id, label, type?, checked?, enabled? } | { type: 'separator' }] → id escolhido ou null. */
ipcMain.handle('ui:menu', (e, items) => new Promise((resolve) => {
  if (!fromControl(e) || !Array.isArray(items)) return resolve(null);
  let chosen = null;
  const template = items.slice(0, 50).map((it) => (it && it.type === 'separator')
    ? { type: 'separator' }
    : {
      label: String(it && it.label || '').slice(0, 80),
      type: it && (it.type === 'radio' || it.type === 'checkbox') ? it.type : 'normal',
      checked: !!(it && it.checked),
      enabled: !(it && it.enabled === false),
      click: () => { chosen = it.id; },
    });
  // o callback de fechamento roda antes do click; adia a resposta para o click entrar
  Menu.buildFromTemplate(template).popup({ window: control, callback: () => setTimeout(() => resolve(chosen), 0) });
}));

ipcMain.handle('media:pickImage', async (e) => {
  if (!fromControl(e)) return null;
  const r = await dialog.showOpenDialog(control, {
    title: 'Escolher imagem', properties: ['openFile'],
    filters: [{ name: 'Imagens', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'] }],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  try {
    return { url: store.importImage(r.filePaths[0]) };
  } catch (err) {
    return { error: err.message };
  }
});

const FORMATS = { service: 'palco-timer/culto', theme: 'palco-timer/tema' };
const LEGACY = { service: 'culto', theme: 'tema' };
const safeName = (s) => String(s || 'arquivo').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80);

ipcMain.handle('file:export', async (e, kind, value) => {
  if (!fromControl(e) || !FORMATS[kind] || !isObj(value)) return { canceled: true };
  const clean = kind === 'theme' ? Model.normalizeTheme(value) : Model.normalizeService(value, null);
  const r = await dialog.showSaveDialog(control, {
    title: kind === 'theme' ? 'Exportar tema' : 'Exportar culto',
    defaultPath: safeName(clean.name) + '.json', filters: [{ name: 'Palco Timer', extensions: ['json'] }],
  });
  if (r.canceled || !r.filePath) return { canceled: true };
  const payload = kind === 'theme' ? store.embedImages(clean) : clean;
  try {
    fs.writeFileSync(r.filePath, JSON.stringify({ format: FORMATS[kind], version: Model.SCHEMA_VERSION, [kind]: payload }, null, 1));
    return { ok: true };
  } catch (err) {
    return { error: `Não foi possível salvar o arquivo: ${err.message}` };
  }
});

ipcMain.handle('file:import', async (e, kind) => {
  if (!fromControl(e) || !FORMATS[kind]) return { canceled: true };
  const r = await dialog.showOpenDialog(control, {
    title: kind === 'theme' ? 'Importar tema' : 'Importar culto',
    properties: ['openFile'], filters: [{ name: 'Palco Timer', extensions: ['json'] }],
  });
  if (r.canceled || !r.filePaths[0]) return { canceled: true };
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8'));
  } catch {
    return { error: 'O arquivo não pôde ser lido como JSON.' };
  }
  // formato atual: { format, [kind]: {...} }; formato antigo (v1.0): { palcoTimer: 'culto'|'tema', ...campos }
  const body = raw && raw.format === FORMATS[kind] ? raw[kind] : raw && raw.palcoTimer === LEGACY[kind] ? raw : null;
  if (!isObj(body)) return { error: kind === 'theme' ? 'Este arquivo não é um tema do Palco Timer.' : 'Este arquivo não é um culto do Palco Timer.' };
  try {
    if (kind === 'theme') {
      const t = Model.normalizeTheme({ ...body, id: '' });
      t.components.forEach((c) => (c.id = Model.uid()));
      return { value: store.extractImages(t) };
    }
    const s = Model.normalizeService({ ...body, id: '' }, null);
    s.items.forEach((it) => (it.id = Model.uid()));
    return { value: s };
  } catch (err) {
    return { error: `Falha ao importar: ${err.message}` };
  }
});

// ---------- ciclo de vida ----------
function buildMenu() {
  const isMac = process.platform === 'darwin';
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(isMac ? [{ role: 'appMenu' }] : []),
    { label: 'Editar', submenu: [{ role: 'undo', label: 'Desfazer' }, { role: 'redo', label: 'Refazer' }, { type: 'separator' }, { role: 'cut', label: 'Recortar' }, { role: 'copy', label: 'Copiar' }, { role: 'paste', label: 'Colar' }, { role: 'selectAll', label: 'Selecionar tudo' }] },
    { label: 'Ajuda', submenu: [{ label: 'Tutorial guiado', click: () => control && control.webContents.send('app:tutorial') }] },
    { label: 'Exibir', submenu: [{ role: 'reload', label: 'Recarregar' }, { role: 'toggleDevTools', label: 'Ferramentas do desenvolvedor' }, { type: 'separator' }, { role: 'resetZoom', label: 'Tamanho real' }, { role: 'zoomIn', label: 'Aumentar' }, { role: 'zoomOut', label: 'Diminuir' }] },
  ]));
}

app.whenReady().then(() => {
  store = new Store(app.getPath('userData'));
  store.onError = (err) => {
    if (control && !control.isDestroyed()) control.webContents.send('app:error', `Não foi possível salvar os dados: ${err.message}`);
  };
  let loaded;
  try {
    loaded = store.load();
  } catch (err) {
    dialog.showErrorBox('Palco Timer', `Não foi possível ler os dados em ${store.file}:\n${err.message}`);
    app.exit(1);
    return;
  }
  buildMenu();
  createControl(loaded.notice);
  remote = new RemoteLink(path.join(app.getPath('userData'), 'remote.json'));
  remote.on('status', (info) => control && !control.isDestroyed() && control.webContents.send('remote:status', info));
  remote.on('command', (cmd) => control && !control.isDestroyed() && control.webContents.send('remote:command', cmd));
  remote.start();
  screen.on('display-added', notifyStatus);
  screen.on('display-removed', notifyStatus);
});

app.on('before-quit', () => { if (remote) remote.stop(); if (store) store.flush(); });
app.on('window-all-closed', () => app.quit());
