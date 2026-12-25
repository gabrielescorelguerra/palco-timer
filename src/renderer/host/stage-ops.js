// Janela do palco (o timer que vai para o telão). Usado pelas duas janelas:
// a de controle abre/fecha e mostra o estado; a do palco tem o menu de contexto e a tela cheia.
(function (root) {
  const T = root.__TAURI__;
  if (!T) return; // fora do app (testes em navegador comum)
  const { WebviewWindow } = T.webviewWindow;
  const { PhysicalPosition, PhysicalSize } = T.dpi;
  const { availableMonitors, primaryMonitor } = T.window;
  const LABEL = 'stage';
  const BOUNDS_FILE = 'timer-window.json';
  // Windows: sem isto o WebView2 atrasa os timers de janelas minimizadas/cobertas e o controle remoto perde o batimento.
  const BROWSER_ARGS = '--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows';
  const DEFAULT_SIZE = { width: 960, height: 540 };

  const get = () => T.window.Window.getByLabel(LABEL);
  const changed = () => T.event.emit('stage:changed');
  const call = (name, args) => T.core.invoke(name, args);

  async function monitors() {
    const [all, primary] = await Promise.all([availableMonitors(), primaryMonitor()]);
    const same = (a, b) => a && b && a.position.x === b.position.x && a.position.y === b.position.y;
    return all.map((m, i) => ({
      id: i, monitor: m,
      label: `Tela ${i + 1} — ${m.size.width}×${m.size.height}${same(m, primary) ? ' (principal)' : ''}`,
    }));
  }

  async function status() {
    const [w, list] = await Promise.all([get(), monitors()]);
    const displays = list.map(({ id, label }) => ({ id, label }));
    if (!w) return { open: false, fullscreen: false, onTop: false, display: '', displays };
    const [fullscreen, onTop, pos, size] = await Promise.all([w.isFullscreen(), w.isAlwaysOnTop(), w.outerPosition(), w.outerSize()]);
    // a tela é a que contém o centro da janela
    const cx = pos.x + size.width / 2, cy = pos.y + size.height / 2;
    const here = list.find(({ monitor: m }) => cx >= m.position.x && cx < m.position.x + m.size.width && cy >= m.position.y && cy < m.position.y + m.size.height);
    return { open: true, fullscreen, onTop, display: here ? here.label : '', displays };
  }

  async function savedBounds() {
    try {
      const b = JSON.parse(await call('read_data', { name: BOUNDS_FILE }));
      const list = await monitors();
      const visible = list.some(({ monitor: m }) => b.x >= m.position.x - 50 && b.x < m.position.x + m.size.width
        && b.y >= m.position.y - 50 && b.y < m.position.y + m.size.height);
      if (visible && b.width >= 320 && b.height >= 180) return b;
    } catch { /* primeira vez ou arquivo inválido: usa o padrão */ }
    return null;
  }

  async function open() {
    const existing = await get();
    if (existing) { await existing.show(); await existing.setFocus(); return; }
    const bounds = await savedBounds();
    const win = new WebviewWindow(LABEL, {
      url: 'renderer/timer.html', title: 'Palco Timer — Palco', width: DEFAULT_SIZE.width, height: DEFAULT_SIZE.height,
      minWidth: 320, minHeight: 180, backgroundColor: '#000000', visible: false, dragDropEnabled: false,
      additionalBrowserArgs: BROWSER_ARGS, // igual à janela de controle (o WebView2 exige o mesmo ambiente nas duas)
    });
    await new Promise((resolve, reject) => { win.once('tauri://created', resolve); win.once('tauri://error', (e) => reject(new Error(String(e.payload)))); });
    if (bounds) {
      await win.setSize(new PhysicalSize(bounds.width, bounds.height));
      await win.setPosition(new PhysicalPosition(bounds.x, bounds.y));
    }
    await win.show();
    await changed();
  }

  async function close() { const w = await get(); if (w) await w.close(); await changed(); }

  async function toggleFullscreen() {
    const w = await get();
    if (!w) return open();
    await w.setFullscreen(!(await w.isFullscreen()));
    await changed();
  }

  async function exitFullscreen() {
    const w = await get();
    if (w && await w.isFullscreen()) { await w.setFullscreen(false); await changed(); }
  }

  async function setOnTop(on) { const w = await get(); if (w) { await w.setAlwaysOnTop(on); await changed(); } }

  async function sendTo(id) {
    const target = (await monitors()).find((d) => d.id === id);
    if (!target) return;
    if (!(await get())) await open();
    const w = await get();
    const m = target.monitor;
    await w.setFullscreen(false);
    const width = Math.min(Math.round(DEFAULT_SIZE.width * m.scaleFactor), m.size.width);
    const height = Math.min(Math.round(DEFAULT_SIZE.height * m.scaleFactor), m.size.height);
    await w.setSize(new PhysicalSize(width, height));
    await w.setPosition(new PhysicalPosition(m.position.x + Math.round((m.size.width - width) / 2), m.position.y + Math.round((m.size.height - height) / 2)));
    // no macOS sair da tela cheia é animado; mudar de tela e voltar ao fullscreen no mesmo tick falha
    setTimeout(async () => { await w.setFullscreen(true); await changed(); }, 150);
  }

  /** Grava a posição/tamanho da janela do palco (chamada pela própria janela, fora da tela cheia). */
  async function saveBounds() {
    const w = await get();
    if (!w || (await w.isFullscreen()) || (await w.isMinimized())) return;
    const [p, s] = await Promise.all([w.outerPosition(), w.outerSize()]);
    try { await call('write_data', { name: BOUNDS_FILE, text: JSON.stringify({ x: p.x, y: p.y, width: s.width, height: s.height }) }); } catch { /* posição da janela não é crítica */ }
  }

  /** Menu de clique direito do palco. */
  async function contextMenu() {
    const s = await status();
    const { Menu } = T.menu;
    const menu = await Menu.new({
      items: [
        { id: 'fs', text: s.fullscreen ? 'Sair da tela cheia' : 'Tela cheia', accelerator: 'F11', action: toggleFullscreen },
        { id: 'top', text: 'Sempre por cima', checked: s.onTop, action: () => setOnTop(!s.onTop) },
        { id: 'to', text: 'Enviar para a tela', items: s.displays.map((d) => ({ id: `d${d.id}`, text: d.label, action: () => sendTo(d.id) })) },
        { item: 'Separator' },
        { id: 'close', text: 'Fechar o timer do palco', action: close },
      ],
    });
    await menu.popup();
  }

  root.StageOps = { status, open, close, toggleFullscreen, exitFullscreen, setOnTop, sendTo, saveBounds, contextMenu, get };
})(typeof self !== 'undefined' ? self : this);
