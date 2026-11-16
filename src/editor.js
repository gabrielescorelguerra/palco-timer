// Editor de temas: arrastar/redimensionar componentes + painel de propriedades
const FONTS = ['Montserrat', 'Inter', 'Oswald', 'Bebas Neue', 'Orbitron', 'Playfair Display', 'Arial', 'Georgia', 'Impact', 'Verdana', 'Trebuchet MS', 'Courier New', 'Segoe UI'];
const VARS = [['title', 'Título'], ['kind', 'Tipo'], ['next', 'Próximo'], ['service', 'Culto'], ['clock', 'Relógio'], ['end', 'Fim previsto'], ['index', 'Nº item'], ['total', 'Qtd itens'], ['note', 'Anotação'], ['message', 'Mensagem'], ['timer', 'Tempo']];
const SAMPLE_TEXT = { title: 'Louvor', kind: 'Louvor', next: 'Palavra', message: 'Falta 1 minuto', note: '', };

const Editor = {
  themeId: null, selId: null, mode: 'live', sampleMsg: false, stage: null, liveSnap: null,
  T() { return App.D.themes.find((t) => t.id === this.themeId) || App.D.themes[0]; },
  C() { return this.T().components.find((c) => c.id === this.selId); },

  init() {
    this.themeId = App.svc().themeId;
    this.stage = Stage.create($('#ed-stage'), { editor: true });
    const host = $('#canvas-host');
    new ResizeObserver(() => this.fitCanvas()).observe(host);
    $$('#ed-mode button').forEach((b) => (b.onclick = () => { this.mode = b.dataset.m; $$('#ed-mode button').forEach((x) => x.classList.toggle('on', x === b)); this.pushSnap(); }));
    $('#ed-msg').onchange = (e) => { this.sampleMsg = e.target.checked; this.pushSnap(); };
    $('#canvas').addEventListener('pointerdown', (e) => { if (e.target.id === 'overlay' || e.target.id === 'canvas') this.select(null); });
    document.addEventListener('keydown', (e) => this.onKey(e));
    setInterval(() => this.pushSnap(), 500);

    const nw = $('#th-new');
    App.presets.forEach((p, i) => nw.append(h('option', { value: i }, p.name)));
    nw.append(h('option', { value: 'blank' }, 'Em branco'));
    nw.onchange = () => {
      const v = nw.value; nw.value = ''; if (v === '') return;
      const t = v === 'blank' ? { id: uid(), name: 'Novo tema', bg: { color: '#101223', color2: '#101223', gradient: false, angle: 160, image: '', imageFit: 'cover', dim: 0 }, warnSeconds: 60, warnColor: '#ffc94d', overColor: '#ff5d5d', tint: false, components: [this.newComp('timer')] }
        : JSON.parse(JSON.stringify(App.presets[+v]));
      t.id = uid(); t.components.forEach((c) => (c.id = uid()));
      if (v !== 'blank') t.name += ' (novo)';
      App.D.themes.push(t); this.themeId = t.id; this.selId = null; App.save(); this.renderAll();
    };
    $('#th-dup').onclick = () => {
      const t = JSON.parse(JSON.stringify(this.T())); t.id = uid(); t.name += ' (cópia)'; t.components.forEach((c) => (c.id = uid()));
      App.D.themes.push(t); this.themeId = t.id; this.selId = null; App.save(); this.renderAll();
    };
    $('#th-del').onclick = () => {
      if (App.D.themes.length < 2) return App.toast('É preciso manter ao menos um tema');
      if (!confirm(`Excluir o tema "${this.T().name}"?`)) return;
      App.D.themes = App.D.themes.filter((t) => t !== this.T()); App.normalize();
      this.themeId = App.D.themes[0].id; this.selId = null; App.save(); this.renderAll(); App.publish();
    };
    $('#th-exp').onclick = () => api.exportFile(this.T().name, { palcoTimer: 'tema', ...this.T() }).then((ok) => ok && App.toast('Tema exportado (imagens locais não vão junto)'));
    $('#th-imp').onclick = async () => {
      const o = await api.importFile();
      if (!o || o.palcoTimer !== 'tema' || !Array.isArray(o.components)) return o && App.toast('Arquivo não é um tema válido');
      delete o.palcoTimer; o.id = uid(); o.components.forEach((c) => (c.id = uid()));
      App.D.themes.push(o); this.themeId = o.id; this.selId = null; App.save(); this.renderAll(); App.toast('Tema importado');
    };

    const add = $('#th-add');
    const mk = (label, fn) => add.append(h('button', { onclick: fn }, label));
    mk('+ Timer', () => this.addComp('timer'));
    mk('+ Texto', () => this.addComp('text'));
    mk('+ Barra', () => this.addComp('progress'));
    mk('+ Imagem', async () => { const c = this.addComp('image'); const u = await api.pickImage(); if (u) { c.src = u; c.name = 'Imagem'; this.changed(true); } });
    mk('+ Forma', () => this.addComp('shape'));
    this.renderAll();
  },

  newComp(type) {
    const d = {
      text: { text: 'Texto', font: 'Montserrat', weight: 700, size: 48, fit: false, color: '#ffffff', align: 'center', valign: 'middle', upper: false, italic: false, spacing: 0, shadow: 0, bgColor: '', radius: 0, padX: 0, hideEmpty: false, x: 30, y: 40, w: 40, h: 10 },
      timer: { font: 'Oswald', weight: 700, size: 200, fit: true, color: '#ffffff', align: 'center', valign: 'middle', shadow: 4, stateColors: true, blink: false, x: 5, y: 30, w: 90, h: 40 },
      progress: { color: '#7c8cff', track: '#ffffff22', radius: 100, mode: 'remaining', stateColors: true, x: 10, y: 80, w: 80, h: 2 },
      image: { src: '', fit: 'contain', radius: 0, x: 40, y: 35, w: 20, h: 30 },
      shape: { color: '#000000', radius: 0, borderColor: '#ffffff', borderWidth: 0, x: 30, y: 30, w: 40, h: 40 },
    }[type];
    const names = { text: 'Texto', timer: 'Timer', progress: 'Progresso', image: 'Imagem', shape: 'Forma' };
    return { id: uid(), type, name: names[type], opacity: 100, showWhen: 'always', ...d };
  },
  addComp(type, over) {
    const c = Object.assign(this.newComp(type), over);
    this.T().components.push(c); this.selId = c.id; this.changed(true); return c;
  },

  show() { this.themeId = this.themeId && App.D.themes.some((t) => t.id === this.themeId) ? this.themeId : App.svc().themeId; this.renderAll(); this.fitCanvas(); },
  renderAll() { this.renderThemes(); this.renderLayers(); this.renderProps(); this.apply(); },

  // chamado depois de qualquer alteração
  changed(structural) {
    App.save(); this.apply();
    if (structural) { this.renderLayers(); this.renderProps(); }
    if (this.T().id === App.svc().themeId) App.publish();
  },
  apply() {
    this.stage.setTheme(this.T()); this.pushSnap(); this.renderOverlay();
  },
  pushSnap() {
    const live = this.liveSnap || {};
    let s;
    if (this.mode === 'live') s = { ...live, theme: this.T() };
    else {
      const svc = App.svc(), it = svc.items[0];
      const dur = 600000, rem = { ok: 272000, warn: 45000, over: -12000 }[this.mode];
      s = {
        theme: this.T(), serviceName: svc.name, index: 0, total: svc.items.length || 1,
        item: { title: it?.title || SAMPLE_TEXT.title, kind: it?.kind || SAMPLE_TEXT.kind, note: '', color: itemColor(it || { kind: 'Louvor' }) },
        next: { title: svc.items[1]?.title || SAMPLE_TEXT.next, kind: '' },
        running: false, anchor: 0, elapsedBase: dur - rem, durationMs: dur, afterMs: 3600000,
      };
      if (this.mode === 'ok') s.elapsedBase = dur - rem;
    }
    if (this.sampleMsg) s.message = { text: SAMPLE_TEXT.message, id: 1 };
    else if (this.mode !== 'live') s.message = null;
    this.stage.setSnap(s);
  },

  fitCanvas() {
    const host = $('#canvas-host'), cv = $('#canvas');
    const aw = host.clientWidth - 36, ah = host.clientHeight - 36;
    if (aw <= 0 || ah <= 0) return;
    const w = Math.min(aw, ah * 16 / 9);
    cv.style.width = w + 'px'; cv.style.height = w * 9 / 16 + 'px';
  },

  // ---------- listas ----------
  renderThemes() {
    $('#th-list').replaceChildren(...App.D.themes.map((t) => h('div', { class: 'row' + (t.id === this.themeId ? ' on' : ''), onclick: () => { this.themeId = t.id; this.selId = null; this.renderAll(); } },
      h('span', { class: 'nm' }, t.name), t.id === App.svc().themeId ? h('small', {}, 'em uso') : null)));
  },
  renderLayers() {
    const T = this.T(), list = $('#layers');
    const icon = { text: 'T', timer: '⏱', progress: '▬', image: '🖼', shape: '◼' };
    list.replaceChildren(
      h('div', { class: 'row' + (this.selId === null ? ' on' : ''), onclick: () => this.select(null) }, h('span', { class: 'nm' }, '⚙ Fundo e cores do tema')),
      ...[...T.components].reverse().map((c) => {
        const idx = T.components.indexOf(c);
        const mv = (d) => (e) => { e.stopPropagation(); const j = idx + d; if (j < 0 || j >= T.components.length) return; [T.components[idx], T.components[j]] = [T.components[j], T.components[idx]]; this.changed(true); };
        return h('div', { class: 'row' + (c.id === this.selId ? ' on' : ''), onclick: () => this.select(c.id) },
          h('span', { style: { width: '16px', textAlign: 'center', opacity: .7 } }, icon[c.type]),
          h('span', { class: 'nm' }, c.name || c.type),
          h('span', { class: 'tools' },
            h('button', { title: 'Para frente', onclick: mv(1) }, '▲'), h('button', { title: 'Para trás', onclick: mv(-1) }, '▼'),
            h('button', { title: 'Duplicar', onclick: (e) => { e.stopPropagation(); const n = { ...JSON.parse(JSON.stringify(c)), id: uid(), x: c.x + 2, y: c.y + 2 }; T.components.splice(idx + 1, 0, n); this.selId = n.id; this.changed(true); } }, '⧉'),
            h('button', { title: 'Excluir', onclick: (e) => { e.stopPropagation(); this.remove(c.id); } }, '✕')));
      }));
  },
  remove(id) {
    const T = this.T(); T.components = T.components.filter((c) => c.id !== id);
    if (this.selId === id) this.selId = null; this.changed(true);
  },
  select(id) { this.selId = id; this.renderLayers(); this.renderProps(); this.renderOverlay(); },

  onKey(e) {
    if (App.tab !== 'temas' || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    const c = this.C(); if (!c) return;
    const step = e.shiftKey ? 5 : 0.5;
    const mv = { ArrowLeft: ['x', -step], ArrowRight: ['x', step], ArrowUp: ['y', -step], ArrowDown: ['y', step] }[e.key];
    if (mv) { e.preventDefault(); c[mv[0]] = round(c[mv[0]] + mv[1]); this.changed(); this.syncPos(); }
    else if (e.key === 'Delete' || e.key === 'Backspace') this.remove(c.id);
  },

  // ---------- overlay de seleção ----------
  renderOverlay() {
    const ov = $('#overlay');
    ov.replaceChildren(...this.T().components.map((c) => {
      const box = h('div', { class: 'sbox' + (c.id === this.selId ? ' sel' : ''), dataset: { id: c.id }, onpointerdown: (e) => this.drag(e, c, 'move') });
      place(box, c);
      if (c.id === this.selId) {
        for (const d of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']) {
          const hd = h('div', { class: 'hnd', onpointerdown: (e) => { e.stopPropagation(); this.drag(e, c, d); } });
          hd.style.left = d.includes('w') ? '0%' : d.includes('e') ? '100%' : '50%';
          hd.style.top = d.includes('n') ? '0%' : d.includes('s') ? '100%' : '50%';
          hd.style.cursor = d + '-resize';
          box.append(hd);
        }
      }
      return box;
    }));
  },

  drag(e, c, mode) {
    e.preventDefault(); e.stopPropagation();
    if (this.selId !== c.id) { this.selId = c.id; this.renderLayers(); this.renderProps(); this.renderOverlay(); }
    const cv = $('#canvas').getBoundingClientRect();
    const sx = e.clientX, sy = e.clientY, s = { x: c.x, y: c.y, w: c.w, h: c.h };
    const ov = $('#overlay');
    const box = ov.querySelector(`[data-id="${c.id}"]`);
    const guides = [];
    const clear = () => guides.splice(0).forEach((g) => g.remove());
    const guide = (cls, pos) => { const g = h('div', { class: 'guide ' + cls }); g.style[cls === 'v' ? 'left' : 'top'] = pos + '%'; ov.append(g); guides.push(g); };
    const SNAP = 1.2;
    const move = (ev) => {
      const dx = (ev.clientX - sx) / cv.width * 100, dy = (ev.clientY - sy) / cv.height * 100;
      clear();
      if (mode === 'move') {
        let x = s.x + dx, y = s.y + dy;
        const sn = (v, size, axis) => {
          const cands = [[0, 0], [50 - size / 2, 50], [100 - size, 100], [50, 50]];
          for (const [t, g] of cands) if (Math.abs(v - t) < SNAP) { guide(axis, g); return t; }
          return v;
        };
        // centro
        x = sn(x, c.w, 'v'); y = sn(y, c.h, 'h');
        c.x = round(x); c.y = round(y);
      } else {
        let { x, y, w, h: hh } = s;
        if (mode.includes('e')) w = s.w + dx;
        if (mode.includes('s')) hh = s.h + dy;
        if (mode.includes('w')) { w = s.w - dx; x = s.x + dx; }
        if (mode.includes('n')) { hh = s.h - dy; y = s.y + dy; }
        if (w < 1) { if (mode.includes('w')) x -= 1 - w; w = 1; }
        if (hh < 1) { if (mode.includes('n')) y -= 1 - hh; hh = 1; }
        Object.assign(c, { x: round(x), y: round(y), w: round(w), h: round(hh) });
      }
      place(box, c); this.stage.setTheme(this.T()); this.syncPos();
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); clear(); this.changed(); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  },
  syncPos() {
    const c = this.C(); if (!c) return;
    for (const k of ['x', 'y', 'w', 'h']) { const i = $(`#props [data-k="${k}"]`); if (i && document.activeElement !== i) i.value = c[k]; }
  },

  // ---------- painel de propriedades ----------
  renderProps() {
    const box = $('#props'); const c = this.C();
    box.replaceChildren(...(c ? this.compProps(c) : this.themeProps()));
  },

  // helpers de campos
  F: {
    num(obj, k, label, o = {}, on) { return h('label', {}, label, h('input', { type: 'number', 'data-k': k, step: o.step ?? 1, min: o.min, max: o.max, value: obj[k] ?? '', oninput: (e) => { obj[k] = e.target.value === '' ? 0 : parseFloat(e.target.value); on(); } })); },
    text(obj, k, label, on) { return h('label', {}, label, h('input', { value: obj[k] ?? '', oninput: (e) => { obj[k] = e.target.value; on(); } })); },
    color(obj, k, label, on, clearable) {
      const inp = h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(obj[k] || '') ? obj[k] : '#000000', oninput: (e) => { obj[k] = e.target.value; on(); } });
      return h('label', {}, label, h('div', { class: 'inline' }, inp, clearable ? h('button', { class: 'mini', onclick: () => { obj[k] = ''; on(true); } }, 'nenhum') : null));
    },
    select(obj, k, label, opts, on) { return h('label', {}, label, h('select', { onchange: (e) => { const v = e.target.value; obj[k] = /^\d+$/.test(v) ? +v : v; on(true); } }, ...opts.map(([v, t]) => h('option', { value: v, selected: String(obj[k]) === String(v) }, t)))); },
    chk(obj, k, label, on) { return h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!obj[k], onchange: (e) => { obj[k] = e.target.checked; on(true); } }), label); },
    range(obj, k, label, min, max, on) { return h('label', {}, label + ' — ' + (obj[k] ?? 0), h('input', { type: 'range', min, max, value: obj[k] ?? 0, oninput: (e) => { obj[k] = +e.target.value; e.target.parentElement.firstChild.textContent = label + ' — ' + obj[k]; on(); } })); },
  },

  compProps(c) {
    const F = this.F;
    const done = () => this.changed(false);
    const redo = () => { this.changed(false); this.renderProps(); };
    const out = [h('h3', {}, { text: 'Texto', timer: 'Timer', progress: 'Barra de progresso', image: 'Imagem', shape: 'Forma' }[c.type])];
    out.push(F.text(c, 'name', 'Nome da camada', () => { this.apply(); App.save(); this.renderLayers(); }));
    out.push(h('div', { class: 'grid4' }, F.num(c, 'x', 'X %', { step: 0.5 }, done), F.num(c, 'y', 'Y %', { step: 0.5 }, done), F.num(c, 'w', 'Larg %', { step: 0.5 }, done), F.num(c, 'h', 'Alt %', { step: 0.5 }, done)));

    if (c.type === 'text') {
      out.push(h('label', {}, 'Texto', h('textarea', { value: c.text, id: 'txt', oninput: (e) => { c.text = e.target.value; done(); } })));
      out.push(h('div', { class: 'vars' }, ...VARS.map(([k, n]) => h('button', { class: 'mini', title: '{{' + k + '}}', onclick: () => { const t = $('#txt'); const p = t.selectionStart ?? t.value.length; t.value = t.value.slice(0, p) + `{{${k}}}` + t.value.slice(p); c.text = t.value; done(); } }, n))));
    }
    if (c.type === 'text' || c.type === 'timer') {
      out.push(F.select(c, 'font', 'Fonte', FONTS.map((f) => [f, f]), redo));
      out.push(h('div', { class: 'grid2' },
        F.select(c, 'weight', 'Peso', [[400, 'Normal'], [700, 'Negrito'], [900, 'Super negrito']], done),
        F.color(c, 'color', 'Cor', done)));
      out.push(F.chk(c, 'fit', 'Ajustar tamanho à caixa (preenche)', redo));
      if (!c.fit) out.push(F.num(c, 'size', 'Tamanho da fonte', { min: 4, max: 800 }, done));
      out.push(h('div', { class: 'grid2' },
        F.select(c, 'align', 'Alinhar', [['left', 'Esquerda'], ['center', 'Centro'], ['right', 'Direita']], redo),
        F.select(c, 'valign', 'Vertical', [['top', 'Topo'], ['middle', 'Meio'], ['bottom', 'Base']], redo)));
      out.push(F.range(c, 'shadow', 'Sombra', 0, 10, done));
      if (c.type === 'text') {
        out.push(h('div', { class: 'grid2' }, F.chk(c, 'upper', 'MAIÚSCULAS', redo), F.chk(c, 'italic', 'Itálico', redo)));
        out.push(F.range(c, 'spacing', 'Espaçamento letras', 0, 30, done));
        out.push(h('div', { class: 'grp' }, F.color(c, 'bgColor', 'Fundo do texto (faixa)', redo, true),
          h('div', { class: 'grid2' }, F.num(c, 'radius', 'Arredond.', { min: 0 }, done), F.num(c, 'padX', 'Margem lat.', { min: 0 }, done))));
        out.push(F.chk(c, 'itemColor', 'Usar a cor do momento (no lugar da cor acima)', redo));
        out.push(F.chk(c, 'hideEmpty', 'Ocultar se alguma variável estiver vazia', redo));
      } else {
        out.push(F.chk(c, 'stateColors', 'Mudar de cor em atenção/estouro', redo));
        out.push(F.chk(c, 'itemColor', 'Usar a cor do momento', redo));
        out.push(F.chk(c, 'blink', 'Piscar quando estourar', redo));
      }
    }
    if (c.type === 'progress') {
      out.push(h('div', { class: 'grid2' }, F.color(c, 'color', 'Cor da barra', done), F.color(c, 'track', 'Cor do fundo', done)));
      out.push(F.select(c, 'mode', 'Mostrar', [['remaining', 'Tempo restante (esvazia)'], ['elapsed', 'Tempo decorrido (enche)']], done));
      out.push(F.chk(c, 'stateColors', 'Mudar de cor em atenção/estouro', redo));
      out.push(F.chk(c, 'itemColor', 'Usar a cor do momento', redo));
      out.push(F.num(c, 'radius', 'Arredondamento (100 = pílula)', { min: 0, max: 100 }, done));
    }
    if (c.type === 'image') {
      out.push(h('div', { class: 'imgprev', style: { backgroundImage: c.src ? `url("${c.src}")` : 'none' } }));
      out.push(h('div', { class: 'inline', style: { marginBottom: '8px' } },
        h('button', { onclick: async () => { const u = await api.pickImage(); if (u) { c.src = u; this.changed(true); } } }, c.src ? 'Trocar imagem…' : 'Escolher imagem…'),
        c.src ? h('button', { onclick: () => { c.src = ''; this.changed(true); } }, 'Remover') : null));
      out.push(F.select(c, 'fit', 'Ajuste', [['contain', 'Caber inteira'], ['cover', 'Preencher (corta)'], ['fill', 'Esticar']], done));
      out.push(F.num(c, 'radius', 'Arredondamento', { min: 0 }, done));
    }
    if (c.type === 'shape') {
      out.push(h('div', { class: 'grid2' }, F.color(c, 'color', 'Cor', done), F.color(c, 'borderColor', 'Cor da borda', done)));
      out.push(h('div', { class: 'grid2' }, F.num(c, 'radius', 'Arredondamento', { min: 0 }, done), F.num(c, 'borderWidth', 'Borda', { min: 0 }, done)));
      out.push(F.chk(c, 'itemColor', 'Usar a cor do momento', redo));
    }
    out.push(h('div', { class: 'grp' },
      F.range(c, 'opacity', 'Opacidade %', 0, 100, done),
      F.select(c, 'showWhen', 'Mostrar quando', [['always', 'Sempre'], ['warn', 'Em atenção ou estourado'], ['over', 'Só quando estourar'], ['message', 'Só se houver mensagem'], ['running', 'Só com o timer rodando']], done)));
    out.push(h('button', { class: 'danger', style: { width: '100%' }, onclick: () => this.remove(c.id) }, 'Excluir componente'));
    return out;
  },

  themeProps() {
    const T = this.T(), b = T.bg, F = this.F;
    const done = () => this.changed(false), redo = () => { this.changed(false); this.renderProps(); };
    const out = [h('h3', {}, 'Tema')];
    out.push(F.text(T, 'name', 'Nome do tema', () => { App.save(); this.renderThemes(); App.renderCultoTheme(); }));
    out.push(h('div', { class: 'grp' }, h('h3', {}, 'Fundo'),
      F.chk(b, 'gradient', 'Usar degradê', redo),
      F.chk(T, 'bgItem', 'Brilho de fundo com a cor do momento', done),
      h('div', { class: 'grid2' }, F.color(b, 'color', b.gradient ? 'Cor 1' : 'Cor', done), b.gradient ? F.color(b, 'color2', 'Cor 2', done) : h('span')),
      b.gradient ? F.range(b, 'angle', 'Ângulo', 0, 360, done) : null,
      h('div', { class: 'imgprev', style: { backgroundImage: b.image ? `url("${b.image}")` : 'none' } }),
      h('div', { class: 'inline', style: { marginBottom: '8px' } },
        h('button', { onclick: async () => { const u = await api.pickImage(); if (u) { b.image = u; this.changed(true); } } }, b.image ? 'Trocar imagem de fundo…' : 'Imagem de fundo…'),
        b.image ? h('button', { onclick: () => { b.image = ''; this.changed(true); } }, 'Remover') : null),
      b.image ? [F.select(b, 'imageFit', 'Ajuste', [['cover', 'Preencher (corta)'], ['contain', 'Caber inteira']], done), F.range(b, 'dim', 'Escurecer imagem %', 0, 90, done)] : null));
    out.push(h('div', { class: 'grp' }, h('h3', {}, 'Alertas do timer'),
      F.num(T, 'warnSeconds', 'Avisar (cor de atenção) faltando… segundos', { min: 0 }, done),
      h('div', { class: 'grid2' }, F.color(T, 'warnColor', 'Cor de atenção', done), F.color(T, 'overColor', 'Cor ao estourar', done)),
      F.chk(T, 'tint', 'Pulsar o fundo quando estourar', done)));
    out.push(h('p', { class: 'muted' }, 'Dica: use as variáveis {{title}}, {{next}}, {{clock}}, {{message}} etc. nos componentes de texto.'));
    return out;
  },
};

function round(v) { return Math.round(v * 10) / 10; }
function place(box, c) { box.style.left = c.x + '%'; box.style.top = c.y + '%'; box.style.width = c.w + '%'; box.style.height = c.h + '%'; }
