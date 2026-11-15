const { app, BrowserWindow, ipcMain, dialog, screen, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { defaultData, themePresets, newService, KINDS, uid } = require('./defaults');

const PRELOAD = path.join(__dirname, 'preload.js');
let control = null;
let timerWin = null;
let lastSnap = null;

const dataFile = () => path.join(app.getPath('userData'), 'palco-data.json');
const boundsFile = () => path.join(app.getPath('userData'), 'timer-window.json');
const mediaDir = () => path.join(app.getPath('userData'), 'media');

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

function loadData() {
  try {
    return JSON.parse(fs.readFileSync(dataFile(), 'utf8'));
  } catch {
    return defaultData();
  }
}

// ---------- janela do timer (a que vai para o telão/monitor do palco) ----------
function timerInfo() {
  const displays = screen.getAllDisplays().map((d, i) => ({
    id: d.id, label: `Tela ${i + 1} (${d.size.width}×${d.size.height})${d.id === screen.getPrimaryDisplay().id ? ' – principal' : ''}`,
  }));
  return {
    open: !!timerWin,
    fullscreen: !!timerWin && timerWin.isFullScreen(),
    onTop: !!timerWin && timerWin.isAlwaysOnTop(),
    displays,
  };
}
const notifyTimer = () => control && !control.isDestroyed() && control.webContents.send('timer:status', timerInfo());

function openTimer() {
  if (timerWin) { timerWin.show(); timerWin.focus(); return; }
  let b = { width: 960, height: 540 };
  try { b = JSON.parse(fs.readFileSync(boundsFile(), 'utf8')); } catch {}
  // garante que a posição salva ainda cabe em alguma tela
  if (b.x != null && !screen.getAllDisplays().some((d) => {
    const a = d.workArea; return b.x >= a.x - 50 && b.x < a.x + a.width && b.y >= a.y - 50 && b.y < a.y + a.height;
  })) { delete b.x; delete b.y; }
  timerWin = new BrowserWindow({
    ...b, minWidth: 320, minHeight: 180, title: 'Palco Timer – Saída', backgroundColor: '#000000',
    autoHideMenuBar: true, webPreferences: { preload: PRELOAD },
  });
  timerWin.setMenuBarVisibility(false);
  timerWin.loadFile(path.join(__dirname, 'timer.html'));
  timerWin.webContents.on('did-finish-load', () => lastSnap && timerWin.webContents.send('snap', lastSnap));
  const saveBounds = () => {
    if (!timerWin || timerWin.isFullScreen() || timerWin.isMinimized()) return;
    try { writeAtomic(boundsFile(), JSON.stringify(timerWin.getNormalBounds())); } catch {}
  };
  timerWin.on('close', saveBounds);
  timerWin.on('moved', saveBounds);
  timerWin.on('resized', saveBounds);
  timerWin.on('closed', () => { timerWin = null; notifyTimer(); });
  for (const ev of ['enter-full-screen', 'leave-full-screen']) timerWin.on(ev, notifyTimer);
  notifyTimer();
}

function toggleFullscreen() {
  if (!timerWin) return;
  timerWin.setFullScreen(!timerWin.isFullScreen());
}

function sendToDisplay(id) {
  if (!timerWin) openTimer();
  const d = screen.getAllDisplays().find((x) => x.id === id);
  if (!d) return;
  timerWin.setFullScreen(false);
  const w = 960, h = 540;
  timerWin.setBounds({ x: d.bounds.x + Math.round((d.bounds.width - w) / 2), y: d.bounds.y + Math.round((d.bounds.height - h) / 2), width: w, height: h });
  setTimeout(() => timerWin && timerWin.setFullScreen(true), 150);
}

function timerMenu() {
  const info = timerInfo();
  return Menu.buildFromTemplate([
    { label: info.fullscreen ? 'Sair da tela cheia' : 'Tela cheia', accelerator: 'F11', click: toggleFullscreen },
    { label: 'Sempre por cima', type: 'checkbox', checked: info.onTop, click: (i) => { timerWin.setAlwaysOnTop(i.checked, 'screen-saver'); notifyTimer(); } },
    { label: 'Enviar para a tela…', submenu: info.displays.map((d) => ({ label: d.label, click: () => sendToDisplay(d.id) })) },
    { type: 'separator' },
    { label: 'Fechar timer', click: () => timerWin && timerWin.close() },
  ]);
}

// ---------- janela de controle ----------
function createControl() {
  control = new BrowserWindow({
    width: 1360, height: 860, minWidth: 1100, minHeight: 680, title: 'Palco Timer', backgroundColor: '#12141f',
    webPreferences: { preload: PRELOAD },
  });
  control.loadFile(path.join(__dirname, 'control.html'));
  control.on('closed', () => { control = null; if (timerWin) timerWin.close(); app.quit(); });
}

ipcMain.handle('data:load', () => ({ data: loadData(), presets: themePresets(), kinds: KINDS, version: app.getVersion() }));
ipcMain.handle('data:save', (_e, data) => { writeAtomic(dataFile(), JSON.stringify(data, null, 1)); return true; });
ipcMain.handle('data:newService', (_e, name, themeId) => newService(name, themeId));
ipcMain.on('snap:push', (_e, snap) => { lastSnap = snap; if (timerWin) timerWin.webContents.send('snap', snap); });
ipcMain.handle('timer:open', () => { openTimer(); return timerInfo(); });
ipcMain.handle('timer:close', () => { if (timerWin) timerWin.close(); });
ipcMain.handle('timer:info', () => timerInfo());
ipcMain.handle('timer:fullscreen', () => { if (!timerWin) openTimer(); else toggleFullscreen(); });
ipcMain.handle('timer:sendTo', (_e, id) => sendToDisplay(id));
ipcMain.handle('timer:onTop', (_e, on) => { if (timerWin) timerWin.setAlwaysOnTop(!!on, 'screen-saver'); notifyTimer(); });
ipcMain.on('timer:context', () => { if (timerWin) timerMenu().popup({ window: timerWin }); });
ipcMain.on('timer:escape', () => { if (timerWin && timerWin.isFullScreen()) timerWin.setFullScreen(false); });

ipcMain.handle('media:pick', async () => {
  const r = await dialog.showOpenDialog(control, {
    title: 'Escolher imagem', properties: ['openFile'],
    filters: [{ name: 'Imagens', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'] }],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  fs.mkdirSync(mediaDir(), { recursive: true });
  const dest = path.join(mediaDir(), uid() + path.extname(r.filePaths[0]).toLowerCase());
  fs.copyFileSync(r.filePaths[0], dest);
  return pathToFileURL(dest).href;
});

ipcMain.handle('file:export', async (_e, name, obj) => {
  const r = await dialog.showSaveDialog(control, { title: 'Exportar', defaultPath: name.replace(/[\\/:*?"<>|]/g, '_') + '.json', filters: [{ name: 'JSON', extensions: ['json'] }] });
  if (r.canceled || !r.filePath) return false;
  fs.writeFileSync(r.filePath, JSON.stringify(obj, null, 1));
  return true;
});
ipcMain.handle('file:import', async () => {
  const r = await dialog.showOpenDialog(control, { title: 'Importar', properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  try { return JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8')); } catch { return null; }
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' }, { role: 'editMenu' },
    { label: 'Exibir', submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { role: 'togglefullscreen' }] },
    { role: 'windowMenu' },
  ].filter((m) => process.platform === 'darwin' || m.role !== 'appMenu')));
  createControl();
});
app.on('window-all-closed', () => app.quit());
