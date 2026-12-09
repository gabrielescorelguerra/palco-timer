// Ponte entre a interface e o sistema: monta `window.api` (o mesmo formato que o preload do Electron tinha),
// então as telas não sabem que o app roda em Tauri. A janela de controle é a "dona" dos dados e do
// controle remoto; a janela do palco só recebe o que a de controle manda.
(function (root) {
  const T = root.__TAURI__;
  if (!T) return; // fora do app (testes em navegador comum): `api` fica indefinido
  const { invoke } = T.core;
  const { listen, emit } = T.event;
  const label = T.window.getCurrentWindow().label;

  const subscribe = (event) => (cb) => {
    const unlisten = listen(event, (e) => cb(e.payload));
    return () => unlisten.then((fn) => fn());
  };

  // ---------- janela do palco ----------
  if (label !== 'main') {
    const win = T.window.getCurrentWindow();
    const fullscreenCallbacks = [];
    const notifyFullscreen = async () => { const on = await win.isFullscreen(); fullscreenCallbacks.forEach((cb) => cb(on)); };
    let saveTimer;
    win.onResized(() => { notifyFullscreen(); emit('stage:changed'); clearTimeout(saveTimer); saveTimer = setTimeout(() => StageOps.saveBounds(), 600); });
    win.onMoved(() => { emit('stage:changed'); clearTimeout(saveTimer); saveTimer = setTimeout(() => StageOps.saveBounds(), 600); });
    win.onCloseRequested(() => { StageOps.saveBounds(); });

    root.api = {
      stage: {
        onSnapshot: (cb) => {
          const off = subscribe('stage:snapshot')(cb);
          emit('stage:ready'); // a janela de controle responde com o último estado
          return off;
        },
        onFullscreen: (cb) => { fullscreenCallbacks.push(cb); notifyFullscreen(); },
        close: () => StageOps.close(),
        toggleFullscreen: () => StageOps.toggleFullscreen(),
        exitFullscreen: () => StageOps.exitFullscreen(),
        contextMenu: () => StageOps.contextMenu(),
      },
    };
    return;
  }

  // ---------- janela de controle ----------
  const win = T.window.getCurrentWindow();
  const call = (name, args) => invoke(name, args);
  const io = {
    read: (name) => call('read_data', { name }),
    write: (name, text) => call('write_data', { name, text }),
    copy: (from, to) => call('copy_data', { from, to }),
    rename: (from, to) => call('rename_data', { from, to }),
  };
  const media = {
    readBase64: (path) => call('read_media', { path }),
    writeBase64: (name, ext, base64) => call('write_media', { name, ext, base64 }),
  };
  const { HostStore, exportText, importText } = root.HostStoreModule;
  const store = new HostStore(io);
  const remote = new root.RemoteLink(io);
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

  let pendingNotice = null;
  let errorCallbacks = [];
  store.onError = (err) => errorCallbacks.forEach((cb) => cb(`Não foi possível salvar os dados: ${err.message || err}`));

  let lastSnapshot = null;
  listen('stage:ready', () => { if (lastSnapshot) emit('stage:snapshot', lastSnapshot); });

  // atualiza o estado do palco quando algo muda (e de tempos em tempos: telas conectadas/desconectadas não geram evento)
  const statusCallbacks = [];
  let lastStatus = '';
  const refreshStatus = async () => {
    try {
      const s = await StageOps.status();
      const key = JSON.stringify(s);
      if (key === lastStatus) return;
      lastStatus = key;
      statusCallbacks.forEach((cb) => cb(s));
    } catch { /* janela fechando */ }
  };
  listen('stage:changed', refreshStatus);
  setInterval(refreshStatus, 2000);

  let menuResolve = null;
  const pickMenu = async (items) => {
    if (!Array.isArray(items)) return null;
    if (menuResolve) menuResolve(null); // um menu aberto e abandonado não deixa a promessa pendurada
    return new Promise(async (resolve) => {
      menuResolve = resolve;
      const choose = (id) => { menuResolve = null; resolve(id); };
      const entries = items.slice(0, 50).map((it) => (it && it.type === 'separator'
        ? { item: 'Separator' }
        : {
          id: String(it.id),
          text: String(it.label || '').slice(0, 80),
          enabled: it.enabled !== false,
          ...(it.type === 'radio' || it.type === 'checkbox' ? { checked: !!it.checked } : {}),
          action: () => choose(it.id),
        }));
      const menu = await T.menu.Menu.new({ items: entries });
      await menu.popup();
    });
  };

  root.api = {
    data: {
      load: async () => {
        const { data, notice } = await store.load();
        pendingNotice = notice;
        remote.load().then(() => remote.start());
        // mostra a janela depois que a tela montou (rAF não roda em janela oculta); o fundo escuro evita o flash branco
        setTimeout(() => win.show(), 120);
        return data;
      },
      save: (data) => { if (isObj(data)) store.save(data); },
    },
    stage: {
      push: (snap) => { if (!isObj(snap)) return; lastSnapshot = snap; emit('stage:snapshot', snap); },
      status: () => StageOps.status(),
      open: async () => { await StageOps.open(); return StageOps.status(); },
      close: () => StageOps.close(),
      toggleFullscreen: () => StageOps.toggleFullscreen(),
      sendTo: (id) => { if (Number.isInteger(id)) return StageOps.sendTo(id); },
      onStatus: (cb) => { statusCallbacks.push(cb); },
    },
    files: {
      pickImage: async () => {
        try {
          const path = await call('pick_image', { name: root.Model.uid() });
          return path ? { url: root.Media.toFileUrl(path) } : null;
        } catch (err) {
          return { error: String(err) };
        }
      },
      export: async (kind, value) => {
        if (!root.HostStoreModule.FORMATS[kind] || !isObj(value)) return { canceled: true };
        try {
          const { name, text } = await exportText(kind, value, media);
          const saved = await call('save_text', { title: kind === 'theme' ? 'Exportar tema' : 'Exportar culto', defaultName: name, text });
          return saved ? { ok: true } : { canceled: true };
        } catch (err) {
          return { error: String(err) };
        }
      },
      import: async (kind) => {
        if (!root.HostStoreModule.FORMATS[kind]) return { canceled: true };
        let text;
        try {
          text = await call('open_text', { title: kind === 'theme' ? 'Importar tema' : 'Importar culto' });
        } catch (err) {
          return { error: String(err) };
        }
        return text == null ? { canceled: true } : importText(kind, text, media);
      },
    },
    remote: {
      info: async () => remote.info(),
      configure: async (cfg) => (isObj(cfg) ? remote.configure({ serverUrl: String(cfg.serverUrl || ''), enabled: cfg.enabled === true }) : { error: 'Pedido inválido.' }),
      newCode: () => remote.newCode(),
      pushState: (state) => { if (isObj(state) && JSON.stringify(state).length <= 60 * 1024) remote.pushState(state); },
      onStatus: (cb) => remote.on('status', cb),
      onCommand: (cb) => remote.on('command', cb),
    },
    ui: {
      menu: pickMenu,
      onNotice: (cb) => { if (pendingNotice) { const msg = pendingNotice; pendingNotice = null; setTimeout(() => cb(msg), 0); } },
      onError: (cb) => errorCallbacks.push(cb),
      onTutorial: () => {}, // o botão de ajuda da própria tela abre o tutorial
    },
  };

  // No macOS, copiar/colar nos campos de texto depende de um menu "Editar" no app.
  if (/Mac/i.test(navigator.platform)) {
    const { Menu, Submenu, PredefinedMenuItem } = T.menu;
    const sub = async (text, names) => Submenu.new({ text, items: await Promise.all(names.map((item) => PredefinedMenuItem.new({ item }))) });
    Promise.all([sub('Palco Timer', ['Hide', 'HideOthers', 'Separator', 'Quit']), sub('Editar', ['Undo', 'Redo', 'Separator', 'Cut', 'Copy', 'Paste', 'SelectAll'])])
      .then((items) => Menu.new({ items }))
      .then((menu) => menu.setAsAppMenu())
      .catch(() => { /* sem o menu, só os atalhos de edição deixam de funcionar */ });
  }

  // Fechar a janela de controle encerra o app: grava o que estiver pendente e fecha o palco antes.
  win.onCloseRequested(async (event) => {
    event.preventDefault();
    remote.stop();
    try { await store.flush(); } catch { /* o erro já foi avisado */ }
    const stage = await StageOps.get();
    if (stage) await stage.destroy();
    await win.destroy();
  });
})(typeof self !== 'undefined' ? self : this);
