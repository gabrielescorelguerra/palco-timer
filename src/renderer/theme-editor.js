// Tela Temas do palco: lista de temas, camadas, canvas com arrastar/redimensionar e propriedades.
const TEXT_VARIABLES = [
  ['title', 'Título'], ['kind', 'Tipo'], ['next', 'Próximo'], ['service', 'Culto'], ['clock', 'Hora atual'], ['clocks', 'Hora com segundos'],
  ['end', 'Término previsto'], ['index', 'Nº do momento'], ['total', 'Total de momentos'], ['note', 'Anotação'],
  ['message', 'Aviso'], ['timer', 'Tempo'],
];
const SAMPLE_REMAINING = { ok: 272000, warn: 45000, over: -12000 };
const SNAP_DISTANCE = 1.2; // % do palco
const round1 = (v) => Math.round(v * 10) / 10;

// ---------- campos do painel de propriedades ----------
// Cada função devolve um <label> ligado a obj[key]; `on(rebuild)` é chamado a cada alteração.
const Field = {
  number(obj, key, label, { min = -1e6, max = 1e6, step = 1 } = {}, on) {
    return h('label', { class: 'field' }, h('span', {}, label), h('input', {
      type: 'number', min, max, step, value: obj[key], dataset: { key },
      oninput: (e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) { obj[key] = Math.min(max, Math.max(min, v)); on(); } },
      onblur: (e) => { obj[key] = clampInput(e.target, min, max); on(); },
    }));
  },
  text(obj, key, label, on, fallback) {
    return h('label', { class: 'field' }, h('span', {}, label), h('input', {
      value: obj[key], maxlength: 60,
      oninput: (e) => { obj[key] = e.target.value; on(); },
      onblur: (e) => { if (!e.target.value.trim()) { obj[key] = e.target.value = fallback; on(); } },
    }));
  },
  color(obj, key, label, on, { optional = false } = {}) {
    // o seletor nativo não tem transparência: preserva o canal alfa que a cor já tinha (#rrggbbaa)
    const alpha = /^#[0-9a-f]{8}$/i.test(obj[key] || '') ? obj[key].slice(7) : '';
    const input = h('input', { type: 'color', value: (obj[key] || '#000000').slice(0, 7), oninput: (e) => { obj[key] = e.target.value + alpha; on(); } });
    const none = optional && h('button', { type: 'button', class: 'btn-small', disabled: !obj[key], onclick: () => { obj[key] = ''; on(true); } }, 'Sem cor');
    return h('label', { class: 'field' }, h('span', {}, label), h('span', { class: 'row' }, input, none));
  },
  select(obj, key, label, options, on) {
    return h('label', { class: 'field' }, h('span', {}, label), h('select', {
      onchange: (e) => { const v = e.target.value; obj[key] = typeof obj[key] === 'number' ? Number(v) : v; on(true); },
    }, ...options.map(([v, text]) => h('option', { value: v, selected: String(obj[key]) === String(v) }, text))));
  },
  check(obj, key, label, on) {
    return h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: obj[key], onchange: (e) => { obj[key] = e.target.checked; on(true); } }), label);
  },
  range(obj, key, label, min, max, on, suffix = '') {
    const out = h('output', {}, obj[key] + suffix);
    return h('label', { class: 'field' }, h('span', { class: 'row-between' }, label, out),
      h('input', { type: 'range', min, max, value: obj[key], oninput: (e) => { obj[key] = Number(e.target.value); out.textContent = obj[key] + suffix; on(); } }));
  },
  group(title, ...children) {
    return h('section', { class: 'prop-group' }, title ? h('h3', { class: 'sec-title' }, title) : null, ...children);
  },
};

App.views.themeEditor = {
  themeId: null,
  selectedId: null,
  mode: 'live',
  sampleMessage: false,
  stage: null,

  theme() { return App.data.themes.find((t) => t.id === this.themeId) || App.theme(); },
  selected() { return this.theme().components.find((c) => c.id === this.selectedId) || null; },

  init() {
    this.stage = Stage.create($('#ed-stage'), { editor: true });
    new ResizeObserver(() => this.fitCanvas()).observe($('#canvas-host'));

    $('#th-actions').append(
      iconButton('import', 'Importar tema de arquivo', () => this.importTheme()),
      h('button', { type: 'button', class: 'btn-small btn-primary', onclick: () => this.createTheme() }, icon('plus', 14), 'Novo'));
    $('#layer-actions').append(h('button', { type: 'button', class: 'btn-small', onclick: () => this.addComponentMenu() }, icon('plus', 14), 'Adicionar'));

    $$('#ed-mode button').forEach((b) => (b.onclick = () => {
      this.mode = b.dataset.mode;
      $$('#ed-mode button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      this.pushSnapshot();
    }));
    $('#ed-msg').onchange = (e) => { this.sampleMessage = e.target.checked; this.pushSnapshot(); };
    $('#canvas').addEventListener('pointerdown', (e) => { if (e.target.id === 'overlay') this.select(null); });
    document.addEventListener('keydown', (e) => this.onKey(e));

    App.on('view', (v) => v === 'temas' && this.show());
    App.on('run', () => this.mode === 'live' && App.view === 'temas' && this.pushSnapshot());
    App.on('data', (origin) => origin !== this && App.view === 'temas' && this.renderAll());
  },

  show() {
    if (!App.data.themes.some((t) => t.id === this.themeId)) this.themeId = App.service().themeId;
    this.renderAll();
    this.fitCanvas();
  },

  renderAll() {
    this.renderThemes();
    this.renderLayers();
    this.renderProps();
    this.applyToStage();
  },

  /** Registra a alteração; `rebuild` redesenha camadas e propriedades (mudou a estrutura). */
  changed(rebuild) {
    App.commit(this);
    this.applyToStage();
    if (rebuild) { this.renderLayers(); this.renderProps(); }
  },

  applyToStage() {
    this.stage.setTheme(this.theme());
    this.pushSnapshot();
    this.renderOverlay();
  },

  pushSnapshot() {
    const theme = this.theme();
    let snap;
    if (this.mode === 'live') {
      snap = { ...App.lastSnapshot, theme };
    } else {
      const svc = App.service();
      const sample = svc.items.length >= 2 ? svc : Model.createService('Culto de exemplo', theme.id);
      const run = Timing.initialRun(sample);
      const duration = 10 * 60000;
      snap = { ...Timing.snapshot(run, sample, theme), durationMs: duration, elapsedBase: duration - SAMPLE_REMAINING[this.mode], running: false };
    }
    if (this.sampleMessage) snap.message = { text: 'Falta 1 minuto', id: 1 };
    else if (this.mode !== 'live') snap.message = null;
    this.stage.setSnapshot(snap);
  },

  fitCanvas() {
    const host = $('#canvas-host'), canvas = $('#canvas');
    const pad = 32;
    const w = Math.min(host.clientWidth - pad, (host.clientHeight - pad) * 16 / 9);
    if (w <= 0) return;
    canvas.style.width = w + 'px';
    canvas.style.height = (w * 9) / 16 + 'px';
  },

  // ---------- temas ----------
  renderThemes() {
    const inUse = new Set(App.data.services.map((s) => s.themeId));
    $('#th-list').replaceChildren(...App.data.themes.map((t) => h('li', { class: 'nav-item' + (t.id === this.themeId ? ' is-selected' : '') },
      h('button', { type: 'button', class: 'nav-main', 'aria-current': t.id === this.themeId ? 'true' : null, onclick: () => { this.themeId = t.id; this.selectedId = null; this.renderAll(); } },
        h('span', { class: 'nav-name' }, t.name), inUse.has(t.id) ? h('span', { class: 'nav-side' }, 'em uso') : null),
      h('span', { class: 'nav-tools' },
        iconButton('copy', `Duplicar “${t.name}”`, () => this.addTheme({ ...JSON.parse(JSON.stringify(t)), name: `${t.name} (cópia)` })),
        iconButton('export', `Exportar “${t.name}”`, () => this.exportTheme(t)),
        iconButton('trash', `Excluir “${t.name}”`, () => this.deleteTheme(t))))));
  },

  /** Adiciona um tema (com ids novos) e o seleciona. */
  addTheme(raw) {
    const t = Model.normalizeTheme({ ...raw, id: '' });
    t.components.forEach((c) => (c.id = Model.uid()));
    App.data.themes.push(t);
    this.themeId = t.id;
    this.selectedId = null;
    App.commit(this);
    this.renderAll();
    return t;
  },

  async createTheme() {
    const presets = Model.themePresets();
    const choice = await api.ui.menu([
      ...presets.map((p, i) => ({ id: String(i), label: `A partir de “${p.name}”` })),
      { type: 'separator' },
      { id: 'blank', label: 'Em branco' },
    ]);
    if (choice == null) return;
    const base = choice === 'blank' ? Model.blankTheme() : presets[Number(choice)];
    this.addTheme({ ...base, name: choice === 'blank' ? 'Novo tema' : `${base.name} (novo)` });
  },

  deleteTheme(t) {
    if (App.data.themes.length === 1) return toast('É preciso manter pelo menos um tema.', 'error');
    const users = App.data.services.filter((s) => s.themeId === t.id);
    const fallback = App.data.themes.find((x) => x !== t);
    const names = users.map((s) => `“${s.name}”`).join(', ');
    const warning = !users.length ? ''
      : users.length === 1 ? `\n\nO culto ${names} passará a usar o tema “${fallback.name}”.`
        : `\n\nOs cultos ${names} passarão a usar o tema “${fallback.name}”.`;
    if (!confirm(`Excluir o tema “${t.name}”?${warning}`)) return;
    App.data.themes = App.data.themes.filter((x) => x !== t);
    users.forEach((s) => (s.themeId = fallback.id));
    if (this.themeId === t.id) { this.themeId = fallback.id; this.selectedId = null; }
    App.commit(this);
    this.renderAll();
  },

  async exportTheme(t) {
    const r = await api.files.export('theme', t);
    if (r.error) toast(r.error, 'error');
    else if (r.ok) toast('Tema exportado com as imagens.');
  },

  async importTheme() {
    const r = await api.files.import('theme');
    if (r.error) return toast(r.error, 'error');
    if (!r.value) return;
    this.addTheme(r.value);
    toast(`Tema “${r.value.name}” importado.`);
  },

  // ---------- camadas ----------
  renderLayers() {
    const comps = this.theme().components;
    const rows = [...comps].reverse().map((c) => {
      const i = comps.indexOf(c);
      return h('li', { class: 'nav-item' + (c.id === this.selectedId ? ' is-selected' : '') },
        h('button', { type: 'button', class: 'nav-main', onclick: () => this.select(c.id) },
          h('span', { class: 'nav-name' }, c.name), h('span', { class: 'nav-side' }, Model.COMPONENT_NAMES[c.type])),
        h('span', { class: 'nav-tools' },
          iconButton('up', 'Trazer para frente', () => this.moveLayer(i, 1)),
          iconButton('down', 'Enviar para trás', () => this.moveLayer(i, -1)),
          iconButton('copy', 'Duplicar camada', () => this.duplicateLayer(c)),
          iconButton('trash', 'Excluir camada', () => this.removeLayer(c.id))));
    });
    $('#layers').replaceChildren(
      h('li', { class: 'nav-item' + (this.selectedId === null ? ' is-selected' : '') },
        h('button', { type: 'button', class: 'nav-main', onclick: () => this.select(null) }, h('span', { class: 'nav-name' }, 'Fundo e cores do tema'))),
      ...rows);
  },

  async addComponentMenu() {
    const choice = await api.ui.menu([
      ...Model.COMPONENT_TYPES.map((t) => ({ id: t, label: Model.COMPONENT_NAMES[t] })),
      { type: 'separator' },
      { id: 'clock', label: 'Relógio (hora atual)' },
      { id: 'clocks', label: 'Relógio com segundos' },
    ]);
    if (!choice) return;
    const isClock = choice === 'clock' || choice === 'clocks';
    const type = isClock ? 'text' : choice;
    const c = isClock
      ? Model.createComponent('text', {
        name: choice === 'clock' ? 'Relógio' : 'Relógio com segundos', text: `{{${choice}}}`,
        font: 'Oswald', weight: 400, size: 56, align: 'right', x: 74, y: 5, w: 23, h: 7,
      })
      : Model.createComponent(type);
    if (type === 'image') {
      const r = await api.files.pickImage();
      if (!r) return;
      if (r.error) return toast(r.error, 'error');
      c.src = r.url;
    }
    this.theme().components.push(c);
    this.selectedId = c.id;
    this.changed(true);
  },

  moveLayer(i, dir) {
    const comps = this.theme().components, j = i + dir;
    if (j < 0 || j >= comps.length) return;
    [comps[i], comps[j]] = [comps[j], comps[i]];
    this.changed(true);
  },

  duplicateLayer(c) {
    const comps = this.theme().components;
    const copy = { ...JSON.parse(JSON.stringify(c)), id: Model.uid(), name: `${c.name} (cópia)`, x: c.x + 2, y: c.y + 2 };
    comps.splice(comps.indexOf(c) + 1, 0, copy);
    this.selectedId = copy.id;
    this.changed(true);
  },

  removeLayer(id) {
    const t = this.theme();
    t.components = t.components.filter((c) => c.id !== id);
    if (this.selectedId === id) this.selectedId = null;
    this.changed(true);
  },

  select(id) {
    this.selectedId = id;
    this.renderLayers();
    this.renderProps();
    this.renderOverlay();
  },

  onKey(e) {
    if (App.view !== 'temas' || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    const c = this.selected();
    if (!c) return;
    const step = e.shiftKey ? 5 : 0.5;
    const move = { ArrowLeft: ['x', -step], ArrowRight: ['x', step], ArrowUp: ['y', -step], ArrowDown: ['y', step] }[e.key];
    if (move) {
      e.preventDefault();
      c[move[0]] = round1(c[move[0]] + move[1]);
      this.changed();
      this.syncBoxFields();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      this.removeLayer(c.id);
    }
  },

  // ---------- canvas: seleção, mover e redimensionar ----------
  renderOverlay() {
    $('#overlay').replaceChildren(...this.theme().components.map((c) => {
      const box = h('div', { class: 'sel-box' + (c.id === this.selectedId ? ' is-selected' : ''), dataset: { id: c.id }, title: c.name, onpointerdown: (e) => this.startDrag(e, c, 'move') });
      placeBox(box, c);
      if (c.id === this.selectedId) {
        for (const dir of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']) {
          // alças ficam por fora da caixa: em camadas finas (barra de progresso) o miolo continua arrastável
          const tx = dir.includes('w') ? '-100%' : dir.includes('e') ? '0' : '-50%';
          const ty = dir.includes('n') ? '-100%' : dir.includes('s') ? '0' : '-50%';
          box.append(h('span', {
            class: 'handle',
            style: { left: dir.includes('w') ? '0%' : dir.includes('e') ? '100%' : '50%', top: dir.includes('n') ? '0%' : dir.includes('s') ? '100%' : '50%', transform: `translate(${tx}, ${ty})`, cursor: dir + '-resize' },
            onpointerdown: (e) => this.startDrag(e, c, dir),
          }));
        }
      }
      return box;
    }));
  },

  startDrag(e, c, mode) {
    e.preventDefault();
    e.stopPropagation();
    if (this.selectedId !== c.id) this.select(c.id);
    const overlay = $('#overlay');
    const rect = $('#canvas').getBoundingClientRect();
    const box = overlay.querySelector(`[data-id="${c.id}"]`);
    const start = { px: e.clientX, py: e.clientY, x: c.x, y: c.y, w: c.w, h: c.h };
    const guides = [];
    const clearGuides = () => guides.splice(0).forEach((g) => g.remove());
    const showGuide = (axis, pos) => {
      const g = h('div', { class: 'guide guide-' + axis, style: { [axis === 'v' ? 'left' : 'top']: pos + '%' } });
      overlay.append(g);
      guides.push(g);
    };
    // encaixa a borda inicial, o centro ou a borda final da caixa em 0, 50 e 100%
    const snap = (pos, size, axis) => {
      for (const [target, line] of [[0, 0], [50 - size / 2, 50], [100 - size, 100], [50, 50]]) {
        if (Math.abs(pos - target) < SNAP_DISTANCE) { showGuide(axis, line); return target; }
      }
      return pos;
    };

    const onMove = (ev) => {
      const dx = ((ev.clientX - start.px) / rect.width) * 100;
      const dy = ((ev.clientY - start.py) / rect.height) * 100;
      clearGuides();
      if (mode === 'move') {
        c.x = round1(snap(start.x + dx, c.w, 'v'));
        c.y = round1(snap(start.y + dy, c.h, 'h'));
      } else {
        let { x, y, w, h: hh } = start;
        if (mode.includes('e')) w += dx;
        if (mode.includes('s')) hh += dy;
        if (mode.includes('w')) { w -= dx; x += dx; }
        if (mode.includes('n')) { hh -= dy; y += dy; }
        if (w < 1) { if (mode.includes('w')) x -= 1 - w; w = 1; }
        if (hh < 1) { if (mode.includes('n')) y -= 1 - hh; hh = 1; }
        Object.assign(c, { x: round1(x), y: round1(y), w: round1(w), h: round1(hh) });
      }
      placeBox(box, c);
      this.stage.setTheme(this.theme());
      this.syncBoxFields();
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      clearGuides();
      this.changed();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  },

  syncBoxFields() {
    const c = this.selected();
    if (!c) return;
    for (const k of ['x', 'y', 'w', 'h']) {
      const input = $(`#props [data-key="${k}"]`);
      if (input && document.activeElement !== input) input.value = c[k];
    }
  },

  // ---------- propriedades ----------
  renderProps() {
    const c = this.selected();
    $('#props').replaceChildren(...(c ? this.componentProps(c) : this.themeProps(this.theme())));
  },

  componentProps(c) {
    const update = () => this.changed();
    const rebuild = () => { this.changed(); this.renderProps(); };
    const out = [
      h('h2', { class: 'props-title' }, Model.COMPONENT_NAMES[c.type]),
      Field.text(c, 'name', 'Nome da camada', () => { App.commit(this); this.renderLayers(); }, Model.COMPONENT_NAMES[c.type]),
      h('div', { class: 'grid-4' },
        Field.number(c, 'x', 'X %', { min: -50, max: 150, step: 0.5 }, update), Field.number(c, 'y', 'Y %', { min: -50, max: 150, step: 0.5 }, update),
        Field.number(c, 'w', 'Largura %', { min: 0.5, max: 200, step: 0.5 }, update), Field.number(c, 'h', 'Altura %', { min: 0.5, max: 200, step: 0.5 }, update)),
    ];

    if (c.type === 'text') {
      const area = h('textarea', { value: c.text, maxlength: 500, rows: 3, oninput: (e) => { c.text = e.target.value; update(); } });
      const insert = (name) => {
        const at = area.selectionStart ?? area.value.length;
        area.value = area.value.slice(0, at) + `{{${name}}}` + area.value.slice(area.selectionEnd ?? at);
        c.text = area.value;
        area.focus();
        update();
      };
      out.push(Field.group('Conteúdo',
        h('label', { class: 'field' }, h('span', {}, 'Texto'), area),
        h('p', { class: 'meta' }, 'Inserir informação do culto:'),
        h('div', { class: 'var-buttons' }, ...TEXT_VARIABLES.map(([name, label]) => h('button', { type: 'button', title: `{{${name}}}`, onclick: () => insert(name) }, label))),
        Field.check(c, 'hideEmpty', 'Esconder quando a informação estiver vazia', rebuild)));
    }

    if (c.type === 'text' || c.type === 'timer') {
      out.push(Field.group('Tipografia',
        Field.select(c, 'font', 'Fonte', Model.FONTS.map((f) => [f, f]), rebuild),
        h('div', { class: 'grid-2' },
          Field.select(c, 'weight', 'Peso', [[400, 'Regular'], [700, 'Negrito'], [900, 'Black']], update),
          Field.color(c, 'color', 'Cor', update)),
        Field.check(c, 'fit', 'Preencher a caixa (tamanho automático)', rebuild),
        c.fit ? null : Field.number(c, 'size', 'Tamanho da fonte', { min: 4, max: 1000 }, update),
        h('div', { class: 'grid-2' },
          Field.select(c, 'align', 'Alinhamento', [['left', 'Esquerda'], ['center', 'Centro'], ['right', 'Direita']], rebuild),
          Field.select(c, 'valign', 'Vertical', [['top', 'Topo'], ['middle', 'Meio'], ['bottom', 'Base']], rebuild)),
        Field.range(c, 'shadow', 'Sombra', 0, 10, update),
        c.type === 'text' ? [
          h('div', { class: 'grid-2' }, Field.check(c, 'upper', 'Maiúsculas', rebuild), Field.check(c, 'italic', 'Itálico', rebuild)),
          Field.range(c, 'spacing', 'Espaço entre letras', 0, 30, update),
        ] : null));
      if (c.type === 'text') {
        out.push(Field.group('Faixa de fundo',
          Field.color(c, 'bgColor', 'Cor da faixa', rebuild, { optional: true }),
          h('div', { class: 'grid-2' }, Field.number(c, 'radius', 'Arredondamento', { min: 0, max: 500 }, update), Field.number(c, 'padX', 'Margem lateral', { min: 0, max: 500 }, update))));
      }
    }

    if (c.type === 'progress') {
      out.push(Field.group('Barra',
        h('div', { class: 'grid-2' }, Field.color(c, 'color', 'Cor da barra', update), Field.color(c, 'track', 'Cor do trilho', update)),
        Field.select(c, 'mode', 'Mostrar', [['remaining', 'Tempo restante (esvazia)'], ['elapsed', 'Tempo decorrido (enche)']], update),
        Field.number(c, 'radius', 'Arredondamento (100 = pílula)', { min: 0, max: 100 }, update)));
    }

    if (c.type === 'image') {
      out.push(Field.group('Imagem',
        h('div', { class: 'image-preview', style: { backgroundImage: c.src ? `url("${Media.url(c.src)}")` : 'none' } }),
        h('div', { class: 'row' },
          h('button', { type: 'button', onclick: () => this.pickImage((url) => { c.src = url; }) }, c.src ? 'Trocar imagem…' : 'Escolher imagem…'),
          c.src ? h('button', { type: 'button', class: 'btn-ghost', onclick: () => { c.src = ''; this.changed(true); } }, 'Remover') : null),
        Field.select(c, 'fit', 'Ajuste', [['contain', 'Caber inteira'], ['cover', 'Preencher (corta)'], ['fill', 'Esticar']], update),
        Field.number(c, 'radius', 'Arredondamento', { min: 0, max: 500 }, update)));
    }

    if (c.type === 'shape') {
      out.push(Field.group('Forma',
        h('div', { class: 'grid-2' }, Field.color(c, 'color', 'Cor', update), Field.color(c, 'borderColor', 'Cor da borda', update)),
        h('div', { class: 'grid-2' }, Field.number(c, 'radius', 'Arredondamento', { min: 0, max: 500 }, update), Field.number(c, 'borderWidth', 'Espessura da borda', { min: 0, max: 100 }, update))));
    }

    const colorBehavior = [];
    if ('itemColor' in c) colorBehavior.push(Field.check(c, 'itemColor', 'Usar a cor do momento', rebuild));
    if ('stateColors' in c) colorBehavior.push(Field.check(c, 'stateColors', 'Mudar de cor em atenção e ao estourar', rebuild));
    if (c.type === 'timer') colorBehavior.push(Field.check(c, 'blink', 'Piscar ao estourar', rebuild));
    if (colorBehavior.length) out.push(Field.group('Comportamento da cor', ...colorBehavior));

    out.push(Field.group('Visibilidade',
      Field.range(c, 'opacity', 'Opacidade', 0, 100, update, '%'),
      Field.select(c, 'showWhen', 'Mostrar', [['always', 'Sempre'], ['warn', 'Em atenção ou estourado'], ['over', 'Só quando estourar'], ['message', 'Só com aviso no palco'], ['running', 'Só com o timer rodando']], update)));
    out.push(h('button', { type: 'button', class: 'btn-danger btn-block', onclick: () => this.removeLayer(c.id) }, icon('trash', 14), 'Excluir camada'));
    return out;
  },

  themeProps(t) {
    const b = t.bg;
    const update = () => this.changed();
    const rebuild = () => { this.changed(); this.renderProps(); };
    return [
      h('h2', { class: 'props-title' }, 'Tema'),
      Field.text(t, 'name', 'Nome do tema', () => { App.commit(this); this.renderThemes(); }, 'Tema sem nome'),
      Field.group('Fundo',
        Field.check(b, 'gradient', 'Degradê', rebuild),
        h('div', { class: 'grid-2' }, Field.color(b, 'color', b.gradient ? 'Cor inicial' : 'Cor', update), b.gradient ? Field.color(b, 'color2', 'Cor final', update) : null),
        b.gradient ? Field.range(b, 'angle', 'Direção', 0, 360, update, '°') : null,
        h('div', { class: 'image-preview', style: { backgroundImage: b.image ? `url("${Media.url(b.image)}")` : 'none' } }),
        h('div', { class: 'row' },
          h('button', { type: 'button', onclick: () => this.pickImage((url) => { b.image = url; }) }, b.image ? 'Trocar imagem de fundo…' : 'Imagem de fundo…'),
          b.image ? h('button', { type: 'button', class: 'btn-ghost', onclick: () => { b.image = ''; this.changed(true); } }, 'Remover') : null),
        b.image ? [Field.select(b, 'imageFit', 'Ajuste da imagem', [['cover', 'Preencher (corta)'], ['contain', 'Caber inteira']], update), Field.range(b, 'dim', 'Escurecer imagem', 0, 90, update, '%')] : null,
        Field.check(t, 'bgItem', 'Brilho com a cor do momento', update)),
      Field.group('Alertas do timer',
        Field.number(t, 'warnSeconds', 'Entrar em atenção faltando (segundos)', { min: 0, max: 3600 }, update),
        h('div', { class: 'grid-2' }, Field.color(t, 'warnColor', 'Cor de atenção', update), Field.color(t, 'overColor', 'Cor ao estourar', update)),
        Field.check(t, 'tint', 'Pulsar o fundo ao estourar', update)),
    ];
  },

  async pickImage(apply) {
    const r = await api.files.pickImage();
    if (!r) return;
    if (r.error) return toast(r.error, 'error');
    apply(r.url);
    this.changed(true);
  },
};

function placeBox(box, c) {
  Object.assign(box.style, { left: c.x + '%', top: c.y + '%', width: c.w + '%', height: c.h + '%' });
}
