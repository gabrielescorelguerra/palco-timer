// Janela de controle: cultos, itens e operação do timer
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') { for (const [sk, sv] of Object.entries(v)) sk.startsWith('--') ? el.style.setProperty(sk, sv) : (el.style[sk] = sv); }
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k.nodeType ? k : document.createTextNode(k));
  return el;
}

const uid = () => Math.random().toString(16).slice(2, 12);
const KIND_COLORS = { Louvor: '#7c8cff', Oração: '#5ad1c0', Avisos: '#ffc94d', Oferta: '#6ee787', Palavra: '#ff8a5c', Ceia: '#d18cff', Vídeo: '#5cc8ff', Outro: '#9aa0c8' };
const kindColor = (k) => KIND_COLORS[k] || '#9aa0c8';
const itemColor = (it) => (it && (it.color || kindColor(it.kind))) || '#7c8cff';
const UI_THEMES = [['noturno', 'Noturno (azul)'], ['grafite', 'Grafite (cinza escuro)'], ['preto', 'Preto (OLED)'], ['verbo', 'Verbo da Vida (roxo)'], ['claro', 'Claro'], ['claro-quente', 'Claro quente']];

const App = {
  D: null, presets: [], kinds: {}, version: '',
  rt: { index: 0, running: false, anchor: 0, elapsedBase: 0, adj: 0, message: null },
  tab: 'operar', liveStage: null, timerOpen: false,

  svc() { return this.D.services.find((s) => s.id === this.D.currentServiceId) || this.D.services[0]; },
  theme(id) { return this.D.themes.find((t) => t.id === (id || this.svc().themeId)) || this.D.themes[0]; },

  toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('show'), 1800); },

  _saveT: 0,
  save() { clearTimeout(this._saveT); this._saveT = setTimeout(() => api.save(this.D), 250); },

  async init() {
    const r = await api.load();
    Object.assign(this, { D: r.data, presets: r.presets, kinds: r.kinds, version: r.version });
    this.normalize();
    this.applyUi();
    this.liveStage = Stage.create($('#live-stage'));
    $$('.tab').forEach((b) => b.addEventListener('click', () => this.setTab(b.dataset.tab)));
    this.bindHeader();
    this.bindCulto();
    this.renderAll();
    Editor.init();
    api.onTimerStatus((i) => this.timerStatus(i));
    api.timerInfo().then((i) => this.timerStatus(i));
    document.addEventListener('keydown', (e) => this.onKey(e));
    setInterval(() => this.tickReadout(), 200);
    document.fonts.ready.then(() => this.liveStage.refit());
  },

  applyUi() {
    const sel = $('#ui-theme');
    document.documentElement.dataset.ui = this.D.ui;
    sel.replaceChildren(...UI_THEMES.map(([v, n]) => h('option', { value: v, selected: v === this.D.ui }, n)));
    sel.onchange = () => { this.D.ui = sel.value; document.documentElement.dataset.ui = this.D.ui; this.save(); };
  },

  normalize() {
    if (!UI_THEMES.some(([v]) => v === this.D.ui)) this.D.ui = 'noturno';
    const D = this.D;
    D.messages ||= ['Falta 1 minuto', 'Encerrar', 'Acelerar'];
    if (!D.themes.length) D.themes = this.presets;
    if (!D.services.length) D.services.push({ id: uid(), name: 'Novo culto', start: '', themeId: D.themes[0].id, items: [] });
    D.services.forEach((s) => { if (!D.themes.some((t) => t.id === s.themeId)) s.themeId = D.themes[0].id; });
    if (!D.services.some((s) => s.id === D.currentServiceId)) D.currentServiceId = D.services[0].id;
  },

  setTab(t) {
    this.tab = t;
    $$('.tab').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
    for (const n of ['operar', 'editar', 'temas']) $('#tab-' + n).hidden = n !== t;
    if (t === 'temas') Editor.show();
    else { this.renderCultoTheme(); this.renderOperar(); this.liveStage.refit(); }
  },

  // ---------- janela do timer ----------
  bindHeader() {
    $('#btn-open').onclick = async () => { await api.openTimer(); this.publish(); };
    $('#btn-full').onclick = async () => { await api.fullscreen(); this.publish(); };
    $('#display-pick').onchange = async (e) => { if (e.target.value) { await api.sendTo(+e.target.value); this.publish(); } e.target.value = ''; };
  },
  timerStatus(i) {
    this.timerOpen = i.open;
    $('#btn-open').textContent = i.open ? 'Timer aberto ✓' : 'Abrir timer ↗';
    $('#btn-open').classList.toggle('primary', !i.open);
    $('#timer-status').textContent = i.open ? (i.fullscreen ? 'em tela cheia' : 'em janela') : '';
    const sel = $('#display-pick');
    sel.replaceChildren(h('option', { value: '' }, 'Enviar para tela…'), ...i.displays.map((d) => h('option', { value: d.id }, d.label)));
    sel.hidden = i.displays.length < 2;
    if (i.open) this.publish();
  },

  // ---------- estado de execução ----------
  items() { return this.svc().items; },
  cur() { return this.items()[this.rt.index] || null; },
  durMs(i) { const it = this.items()[i]; return it ? Math.round((+it.minutes || 0) * 60000) + (i === this.rt.index ? this.rt.adj : 0) : 0; },
  elapsed() { const r = this.rt; return r.elapsedBase + (r.running ? Date.now() - r.anchor : 0); },
  remaining() { return this.durMs(this.rt.index) - this.elapsed(); },

  play() { const r = this.rt; if (r.running) { r.elapsedBase += Date.now() - r.anchor; r.running = false; } else { r.anchor = Date.now(); r.running = true; } this.afterRun(); },
  goto(i) {
    const r = this.rt; if (i < 0 || i >= this.items().length) return;
    r.index = i; r.elapsedBase = 0; r.adj = 0; r.anchor = Date.now();
    this.afterRun(true);
  },
  reset() { const r = this.rt; r.elapsedBase = 0; r.adj = 0; r.anchor = Date.now(); this.afterRun(); },
  adjust(ms) { this.rt.adj += ms; this.afterRun(); },
  setMessage(text) { this.rt.message = text ? { text, id: Date.now() } : null; this.afterRun(); this.renderChips(); },
  afterRun(structural) { this.publish(); if (structural) this.renderItems(); this.renderTransport(); },

  snapshot() {
    const items = this.items(), r = this.rt, it = this.cur();
    return {
      theme: this.theme(), serviceName: this.svc().name,
      index: r.index, total: items.length,
      item: it ? { title: it.title, kind: it.kind, note: it.note, color: itemColor(it) } : null,
      next: items[r.index + 1] ? { title: items[r.index + 1].title, kind: items[r.index + 1].kind } : null,
      running: r.running, anchor: r.anchor, elapsedBase: r.elapsedBase, durationMs: this.durMs(r.index),
      afterMs: items.slice(r.index + 1).reduce((a, x) => a + (+x.minutes || 0) * 60000, 0),
      message: r.message,
    };
  },
  publish() {
    const s = this.snapshot();
    this.liveStage.setTheme(s.theme); this.liveStage.setSnap(s);
    Editor.liveSnap = s;
    if (this.timerOpen) api.push(JSON.parse(JSON.stringify(s)));
    this.tickReadout(); this.renderNow(); this.renderOperar();
  },

  tickReadout() {
    const c = Stage.compute(this.snapshot(), this.theme(), Date.now());
    const el = $('#now-time');
    el.textContent = c.timer; el.className = 'now-time ' + (c.state === 'ok' ? '' : c.state);
  },

  onKey(e) {
    const t = e.target;
    if (/INPUT|TEXTAREA|SELECT/.test(t.tagName) && !(e.key === 'Escape')) return;
    if (this.tab !== 'operar') return;
    const k = e.key;
    if (k === ' ') { e.preventDefault(); this.play(); }
    else if (k === 'ArrowRight' || k === 'PageDown') this.goto(this.rt.index + 1);
    else if (k === 'ArrowLeft' || k === 'PageUp') this.goto(this.rt.index - 1);
    else if (k.toLowerCase() === 'r') this.reset();
    else if (k === 'ArrowUp') this.adjust(60000);
    else if (k === 'ArrowDown') this.adjust(-60000);
    else if (k === 'Escape') this.setMessage('');
  },

  // ---------- render do culto ----------
  renderAll() { this.renderServices(); this.renderHead(); this.renderItems(); this.renderChips(); this.renderMsgEdit(); this.renderTransport(); this.renderCultoTheme(); this.publish(); },

  renderServices() {
    const list = $('#svc-list');
    list.replaceChildren(...this.D.services.map((s) => {
      const tot = s.items.reduce((a, x) => a + (+x.minutes || 0), 0);
      return h('div', { class: 'row' + (s.id === this.svc().id ? ' on' : ''), onclick: () => this.selectService(s.id) },
        h('span', { class: 'nm' }, s.name || '(sem nome)'), h('small', {}, fmtMin(tot)));
    }));
  },
  selectService(id) {
    this.D.currentServiceId = id; this.rt = { index: 0, running: false, anchor: 0, elapsedBase: 0, adj: 0, message: null };
    this.save(); this.renderAll();
  },
  renderHead() {
    const s = this.svc();
    $('#svc-name').value = s.name; $('#svc-start').value = s.start || '';
    this.renderCultoTheme();
    this.renderTotals();
  },
  renderCultoTheme() {
    const sel = $('#svc-theme');
    sel.replaceChildren(...this.D.themes.map((t) => h('option', { value: t.id, selected: t.id === this.svc().themeId }, t.name)));
  },
  renderTotals() {
    const s = this.svc();
    const tot = s.items.reduce((a, x) => a + (+x.minutes || 0), 0);
    $('#svc-total').textContent = fmtMin(tot);
    let end = '';
    if (s.start) { const [hh, mm] = s.start.split(':').map(Number); end = 'termina ~' + hhmm(hh * 60 + mm + tot); }
    $('#svc-end').textContent = end;
    $$('#items .item').forEach((row, i) => { const t = $('.go small', row); if (t) t.textContent = plannedAt(s, i); });
    $$('#svc-list .row')[this.D.services.indexOf(s)]?.querySelector('small')?.replaceChildren(fmtMin(tot));
  },

  bindCulto() {
    $('#svc-name').oninput = (e) => { this.svc().name = e.target.value; this.save(); this.renderServices(); this.publish(); };
    $('#svc-start').oninput = (e) => { this.svc().start = e.target.value; this.save(); this.renderTotals(); };
    $('#svc-theme').onchange = (e) => { this.svc().themeId = e.target.value; this.save(); this.publish(); };
    $('#svc-new').onclick = async () => {
      const s = await api.newService('Novo culto', this.svc().themeId);
      s.items.forEach((x) => (x.id = uid())); s.id = uid();
      this.D.services.push(s); this.selectService(s.id); $('#svc-name').select();
    };
    $('#svc-dup').onclick = () => {
      const c = JSON.parse(JSON.stringify(this.svc())); c.id = uid(); c.name += ' (cópia)'; c.items.forEach((x) => (x.id = uid()));
      this.D.services.push(c); this.selectService(c.id);
    };
    $('#svc-del').onclick = () => {
      if (this.D.services.length < 2) return this.toast('É preciso manter ao menos um culto');
      if (!confirm(`Excluir o culto "${this.svc().name}"?`)) return;
      this.D.services = this.D.services.filter((s) => s !== this.svc()); this.selectService(this.D.services[0].id);
    };
    $('#svc-exp').onclick = () => api.exportFile(this.svc().name, { palcoTimer: 'culto', ...this.svc() }).then((ok) => ok && this.toast('Culto exportado'));
    $('#svc-imp').onclick = async () => {
      const o = await api.importFile();
      if (!o || o.palcoTimer !== 'culto' || !Array.isArray(o.items)) return o && this.toast('Arquivo não é um culto válido');
      delete o.palcoTimer; o.id = uid(); o.items.forEach((x) => (x.id = uid())); o.themeId = this.svc().themeId;
      this.D.services.push(o); this.selectService(o.id); this.toast('Culto importado');
    };
    $('#op-svc').onchange = (e) => this.selectService(e.target.value);
    $('#msg-add').onclick = () => { this.D.messages.push(''); this.renderMsgEdit(); const ins = $$('#msg-edit input'); ins[ins.length - 1].focus(); };
    $('#b-play').onclick = () => this.play();
    $('#b-next').onclick = () => this.goto(this.rt.index + 1);
    $('#b-prev').onclick = () => this.goto(this.rt.index - 1);
    $('#b-reset').onclick = () => this.reset();
    $$('[data-adj]').forEach((b) => (b.onclick = () => this.adjust(+b.dataset.adj)));
    const send = () => { const v = $('#msg-text').value.trim(); if (v) { this.setMessage(v); $('#msg-text').value = ''; } };
    $('#msg-send').onclick = send;
    $('#msg-text').onkeydown = (e) => { if (e.key === 'Enter') send(); };
    $('#msg-clear').onclick = () => this.setMessage('');
    $('#adders').replaceChildren(...Object.entries(this.kinds).map(([k, m]) =>
      h('button', { onclick: () => this.addItem(k, m) }, '+ ', k)));
  },

  addItem(kind, minutes) {
    this.items().push({ id: uid(), kind, title: kind === 'Outro' ? '' : kind, minutes, note: '', color: kindColor(kind) });
    this.save(); this.renderItems(); this.renderTotals(); this.renderServices(); this.publish();
    const inputs = $$('#items .item .ti'); inputs[inputs.length - 1]?.focus();
  },

  renderItems() {
    const box = $('#items'), items = this.items(), s = this.svc();
    const kinds = Object.keys(this.kinds);
    const rows = items.map((it, i) => {
      const row = h('div', { class: 'item' + (i === this.rt.index ? ' cur' : ''), draggable: false },
        h('span', { class: 'grip', title: 'Arraste para reordenar', onmousedown: () => (row.draggable = true) }, '⠿'),
        h('button', { class: 'go', title: 'Ir para este item', onclick: () => this.goto(i) }, i === this.rt.index ? '▶ ' : '', h('small', {}, plannedAt(s, i))),
        h('select', { onchange: (e) => { if (!it.color || it.color === kindColor(it.kind)) it.color = kindColor(e.target.value); it.kind = e.target.value; this.save(); this.publish(); this.renderItems(); } },
          ...[...new Set([...kinds, it.kind].filter(Boolean))].map((k) => h('option', { value: k, selected: k === it.kind }, k))),
        h('input', { type: 'color', title: 'Cor deste momento', value: itemColor(it), oninput: (e) => { it.color = e.target.value; this.save(); this.publish(); } }),
        h('input', { class: 'ti', value: it.title, placeholder: 'Título (aparece no timer)', oninput: (e) => { it.title = e.target.value; this.save(); this.publish(); } }),
        h('div', { class: 'mins' }, h('input', { type: 'number', min: 0, step: 0.5, value: it.minutes, oninput: (e) => { it.minutes = parseFloat(e.target.value) || 0; this.save(); this.renderTotals(); this.publish(); } })),
        h('input', { value: it.note || '', placeholder: 'Anotação (opcional)', oninput: (e) => { it.note = e.target.value; this.save(); this.publish(); } }),
        h('button', { class: 'del', title: 'Remover', onclick: () => { items.splice(i, 1); if (this.rt.index >= items.length) this.rt.index = Math.max(0, items.length - 1); this.save(); this.renderItems(); this.renderTotals(); this.renderServices(); this.publish(); } }, '✕'));
      row.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', String(i)); e.dataTransfer.effectAllowed = 'move'; });
      row.addEventListener('dragend', () => { row.draggable = false; $$('.item.drop').forEach((x) => x.classList.remove('drop')); });
      row.addEventListener('dragover', (e) => { e.preventDefault(); $$('.item.drop').forEach((x) => x.classList.remove('drop')); row.classList.add('drop'); });
      row.addEventListener('drop', (e) => {
        e.preventDefault();
        const from = +e.dataTransfer.getData('text/plain'); if (Number.isNaN(from) || from === i) return;
        const curItem = this.cur();
        const [m] = items.splice(from, 1); items.splice(i > from ? i - 1 : i, 0, m);
        this.rt.index = Math.max(0, items.indexOf(curItem));
        this.save(); this.renderItems(); this.renderTotals(); this.publish();
      });
      return row;
    });
    box.replaceChildren(...(items.length ? [h('div', { class: 'items-h' }, h('span'), h('span', {}, 'Horário'), h('span', {}, 'Tipo'), h('span', {}, 'Cor'), h('span', {}, 'Título'), h('span', {}, 'Duração'), h('span', {}, 'Anotação'), h('span'))] : [h('p', { class: 'muted' }, 'Culto vazio — adicione itens abaixo.')]), ...rows);
  },

  renderOperar() {
    const sel = $('#op-svc');
    sel.replaceChildren(...this.D.services.map((x) => h('option', { value: x.id, selected: x.id === this.svc().id }, x.name || '(sem nome)')));
    const svc = this.svc(), items = svc.items, tot = items.reduce((a, x) => a + (+x.minutes || 0), 0);
    $('#op-total').textContent = items.length ? `${items.length} momentos · ${fmtMin(tot)}` : '';
    const bar = h('div', { class: 'op-total-bar' }, ...items.map((it, i) => h('i', { title: it.title, style: { width: ((+it.minutes || 0) / (tot || 1)) * 100 + '%', background: itemColor(it), opacity: i < this.rt.index ? 0.3 : 0.9 } })));
    const cards = items.map((it, i) => h('div', { class: 'card' + (i === this.rt.index ? ' cur' : '') + (i < this.rt.index ? ' done' : ''), style: { '--mc': itemColor(it) }, onclick: () => (i !== this.rt.index ? this.goto(i) : this.play()) },
      h('span', { class: 'c-time' }, plannedAt(svc, i)),
      h('div', { class: 'c-main' }, h('div', { class: 'c-kind' }, it.kind), h('div', { class: 'c-title' }, it.title || it.kind), it.note ? h('div', { class: 'c-note' }, it.note) : null),
      h('span', { class: 'c-dur' }, fmtMin(+it.minutes || 0).replace(' min', '′'))));
    $('#op-items').replaceChildren(...(items.length ? [bar, ...cards] : [h('p', { class: 'muted' }, 'Culto vazio — adicione itens na aba Editar culto.')]));
  },

  renderMsgEdit() {
    const box = $('#msg-edit'), list = this.D.messages;
    box.replaceChildren(...list.map((m, i) => h('div', { class: 'm' },
      h('input', { value: m, placeholder: 'Texto do aviso', oninput: (e) => { list[i] = e.target.value; this.save(); this.renderChips(); } }),
      h('button', { title: 'Subir', onclick: () => { if (i > 0) { [list[i - 1], list[i]] = [list[i], list[i - 1]]; this.save(); this.renderMsgEdit(); this.renderChips(); } } }, '▲'),
      h('button', { class: 'danger', title: 'Apagar', onclick: () => { list.splice(i, 1); this.save(); this.renderMsgEdit(); this.renderChips(); } }, '✕'))));
  },

  renderChips() {
    const wrap = $('#msg-chips'); const cur = this.rt.message?.text;
    wrap.replaceChildren(...this.D.messages.filter((m) => m.trim()).map((m) => h('button', { class: m === cur ? 'on' : '', onclick: () => this.setMessage(m === cur ? '' : m) }, m)));
  },
  renderTransport() {
    $('#b-play').textContent = this.rt.running ? '⏸ Pausar' : (this.elapsed() > 0 ? '▶ Continuar' : '▶ Iniciar');
    $('#b-prev').disabled = this.rt.index <= 0;
    $('#b-next').disabled = this.rt.index >= this.items().length - 1;
  },
  renderNow() {
    const it = this.cur(), nx = this.items()[this.rt.index + 1];
    $('#now-kind').textContent = it?.kind || '';
    $('#now-kind').style.background = it ? kindColor(it.kind) + '33' : '';
    $('#now-idx').textContent = it ? `${this.rt.index + 1} de ${this.items().length}` : '';
    $('#now-title').textContent = it?.title || it?.kind || 'Nenhum item';
    $('#now-next').textContent = nx ? 'Próximo: ' + (nx.title || nx.kind) : it ? 'Último item' : '';
    this.renderTransport();
  },
};

function fmtMin(m) { m = Math.round(m); return m >= 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}` : m + ' min'; }
function hhmm(min) { min = ((Math.round(min) % 1440) + 1440) % 1440; return String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0'); }
function plannedAt(s, i) {
  if (!s.start) return String(i + 1);
  const [hh, mm] = s.start.split(':').map(Number);
  return hhmm(hh * 60 + mm + s.items.slice(0, i).reduce((a, x) => a + (+x.minutes || 0), 0));
}
