/*
 * Tela Culto: lista de cultos, roteiro editável e avisos ao palco.
 * O culto aberto aqui é independente do culto em operação: dá para preparar o
 * próximo domingo sem parar o timer que está rodando.
 */
App.views.serviceEditor = {
  serviceId: null,

  /** Culto sendo editado (se sumiu, volta para o que está em operação). */
  service() { return App.data.services.find((s) => s.id === this.serviceId) || App.service(); },

  init() {
    $('#svc-actions').append(
      iconButton('import', 'Importar culto de arquivo', () => this.importService()),
      h('button', { type: 'button', class: 'btn-small btn-primary', onclick: () => this.createService() }, icon('plus', 14), 'Novo'));
    $('#msg-add').append(icon('plus', 14), 'Novo aviso');
    $('#msg-add').onclick = () => this.addMessage();

    $('#svc-name').oninput = (e) => { this.service().name = e.target.value; this.changed(); this.renderList(); };
    $('#svc-name').onblur = (e) => {
      if (e.target.value.trim()) return;
      this.service().name = e.target.value = 'Culto sem nome';
      this.changed();
      this.renderList();
    };
    $('#svc-start').onchange = (e) => { this.service().start = e.target.value; this.changed(); this.renderTimes(); };
    $('#svc-theme').onchange = (e) => { this.service().themeId = e.target.value; this.changed(); };

    // momentos com contagem, e (em outro grupo) os que mostram outra coisa no lugar do timer
    const addButton = (k) => h('button', { type: 'button', style: { '--mc': k.color }, onclick: () => this.addItem(k.name) }, h('span', { class: 'swatch' }), k.name);
    $('#svc-add').replaceChildren(
      ...Model.KINDS.filter((k) => !k.mode).map(addButton),
      h('span', { class: 'add-sep', 'aria-hidden': 'true' }),
      ...Model.KINDS.filter((k) => k.mode).map(addButton));

    App.on('data', (origin) => origin !== this && this.render());
    App.on('run', () => App.view === 'editar' && this.markCurrent());
    App.on('view', (v) => {
      if (v !== 'editar') return;
      if (!App.data.services.some((s) => s.id === this.serviceId)) this.serviceId = App.service().id;
      this.render();
    });
  },

  /** Alteração feita por esta tela: grava e avisa as outras sem redesenhar a si mesma (preserva o foco). */
  changed() { App.commit(this); },

  open(id) {
    this.serviceId = id;
    this.render();
  },

  render() {
    if (App.view !== 'editar') return;
    const svc = this.service();
    this.renderList();
    $('#svc-name').value = svc.name;
    $('#svc-start').value = svc.start;
    $('#svc-theme').replaceChildren(...App.data.themes.map((t) => h('option', { value: t.id, selected: t.id === svc.themeId }, t.name)));
    this.renderItems();
    this.renderMessages();
  },

  // ---------- lista de cultos ----------
  renderList() {
    const editing = this.service(), live = App.service();
    $('#svc-list').replaceChildren(...App.data.services.map((s) => h('li', { class: 'nav-item' + (s.id === editing.id ? ' is-selected' : '') },
      h('button', { type: 'button', class: 'nav-main', 'aria-current': s.id === editing.id ? 'true' : null, onclick: () => this.open(s.id) },
        s.id === live.id ? h('span', { class: 'live-dot', title: 'Em operação na tela Operar' }) : null,
        h('span', { class: 'nav-name' }, s.name),
        h('span', { class: 'nav-side' }, Timing.fmtDuration(Timing.totalMinutes(s.items)))),
      h('span', { class: 'nav-tools' },
        iconButton('copy', `Duplicar “${s.name}”`, () => this.duplicateService(s)),
        iconButton('export', `Exportar “${s.name}”`, () => this.exportService(s)),
        iconButton('trash', `Excluir “${s.name}”`, () => this.deleteService(s))))));
  },

  /** Acrescenta um culto à lista e o abre para edição. */
  add(service, afterIndex = App.data.services.length - 1) {
    App.data.services.splice(afterIndex + 1, 0, service);
    this.serviceId = service.id;
    this.changed();
    this.render();
  },

  createService() {
    this.add(Model.createService('Novo culto', this.service().themeId));
    $('#svc-name').select();
  },

  duplicateService(src) {
    const copy = Model.normalizeService({ ...JSON.parse(JSON.stringify(src)), id: '', name: `${src.name} (cópia)` }, App.data.themes.map((t) => t.id));
    copy.items.forEach((it) => (it.id = Model.uid()));
    this.add(copy, App.data.services.indexOf(src));
  },

  deleteService(s) {
    if (App.data.services.length === 1) return toast('É preciso manter pelo menos um culto.', 'error');
    const isLive = s.id === App.service().id;
    const extra = isLive ? '\n\nEste é o culto em operação; a tela Operar passará para outro culto.' : '';
    if (!confirm(`Excluir o culto “${s.name}”? Esta ação não pode ser desfeita.${extra}`)) return;
    App.data.services = App.data.services.filter((x) => x !== s);
    if (this.serviceId === s.id) this.serviceId = null;
    if (isLive) App.selectService(App.data.services[0].id);
    else App.commit();
    this.render();
    toast(`Culto “${s.name}” excluído.`);
  },

  async exportService(s) {
    const r = await api.files.export('service', s);
    if (r.error) toast(r.error, 'error');
    else if (r.ok) toast('Culto exportado.');
  },

  async importService() {
    const r = await api.files.import('service');
    if (r.error) return toast(r.error, 'error');
    if (!r.value) return;
    r.value.themeId = this.service().themeId;
    this.add(r.value);
    toast(`Culto “${r.value.name}” importado.`);
  },

  // ---------- roteiro ----------
  renderItems() {
    const svc = this.service();
    const starts = Timing.plannedStarts(svc);
    const kinds = Model.KINDS.map((k) => k.name);
    $('#svc-empty').hidden = svc.items.length > 0;
    $('.items-head').hidden = !svc.items.length;

    $('#svc-items').replaceChildren(...svc.items.map((it, i) => {
      const row = h('li', { class: 'item-row', dataset: { id: it.id } },
        h('span', { class: 'grip', title: 'Arraste para reordenar', onpointerdown: () => (row.draggable = true) }, icon('grip', 16)),
        h('span', { class: 'item-time' }, starts ? Timing.fmtHHMM(starts[i]) : `${i + 1}.`),
        h('select', { 'aria-label': 'Tipo', onchange: (e) => this.setKind(it, e.target.value) },
          ...[...new Set([...kinds, it.kind])].map((k) => h('option', { value: k, selected: k === it.kind }, k))),
        h('input', { type: 'color', 'aria-label': 'Cor deste momento', title: 'Cor deste momento', value: it.color.slice(0, 7), oninput: (e) => { it.color = e.target.value; this.changed(); } }),
        h('input', { class: 'item-title', value: it.title, maxlength: 120, placeholder: it.kind, 'aria-label': 'Título no palco', oninput: (e) => { it.title = e.target.value; this.changed(); } }),
        h('span', { class: 'minutes' },
          h('input', {
            type: 'number', min: 0, max: 600, step: 0.5, value: it.minutes, 'aria-label': 'Duração em minutos',
            oninput: (e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) { it.minutes = Math.min(600, Math.max(0, v)); this.changed(); this.renderTimes(); } },
            onblur: (e) => { it.minutes = clampInput(e.target, 0, 600); this.changed(); this.renderTimes(); },
          }),
          h('span', { class: 'unit' }, 'min')),
        it.mode === 'text'
          ? h('input', { class: 'item-text', value: it.text, maxlength: 300, placeholder: 'Texto no palco (ex.: nomes)', title: 'Este texto aparece no palco no lugar do timer', 'aria-label': 'Texto que aparece no palco', oninput: (e) => { it.text = e.target.value; this.changed(); } })
          : h('input', { value: it.note, maxlength: 200, placeholder: 'Anotação', title: 'Aparece só para quem opera, não no palco', 'aria-label': 'Anotação (não aparece no palco)', oninput: (e) => { it.note = e.target.value; this.changed(); } }),
        iconButton('trash', `Remover “${it.title || it.kind}”`, () => this.removeItem(it), 'icon-btn icon-btn-danger'));
      this.bindDrag(row, it);
      return row;
    }));
    this.renderTimes();
    this.markCurrent();
  },

  /** Atualiza horários e totais sem recriar os campos (o usuário pode estar digitando). */
  renderTimes() {
    const svc = this.service();
    const starts = Timing.plannedStarts(svc);
    $$('#svc-items .item-time').forEach((el, i) => (el.textContent = starts ? Timing.fmtHHMM(starts[i]) : `${i + 1}.`));
    const total = Timing.totalMinutes(svc.items);
    $('#svc-total').textContent = Timing.fmtDuration(total);
    const start = Timing.parseHHMM(svc.start);
    $('#svc-end').textContent = start == null ? 'defina o início para ver os horários' : `termina às ${Timing.fmtHHMM(start + total)}`;
    const side = $('#svc-list .is-selected .nav-side');
    if (side) side.textContent = Timing.fmtDuration(total);
  },

  /** Destaca o momento no ar, se este for o culto em operação. */
  markCurrent() {
    const live = this.service().id === App.service().id;
    $$('#svc-items .item-row').forEach((row) => row.classList.toggle('is-current', live && row.dataset.id === App.run.itemId));
  },

  setKind(it, kind) {
    if (it.color === Model.kindColor(it.kind)) it.color = Model.kindColor(kind); // cor personalizada é preservada
    it.mode = Model.modeOf(kind);                                                  // o tipo define o que aparece no lugar do timer
    if (!it.title || it.title === it.kind) it.title = kind === 'Outro' ? '' : kind;
    it.kind = kind;
    this.changed();
    this.renderItems();
  },

  addItem(kind) {
    this.service().items.push(Model.createItem(kind));
    this.changed();
    this.renderItems();
    const titles = $$('#svc-items .item-title');
    titles[titles.length - 1]?.select(); // já selecionado: digitar substitui o título sugerido
  },

  removeItem(it) {
    const items = this.service().items;
    items.splice(items.indexOf(it), 1);
    this.changed();
    this.renderItems();
  },

  bindDrag(row, it) {
    const clear = () => $$('#svc-items .drop-before, #svc-items .drop-after').forEach((x) => x.classList.remove('drop-before', 'drop-after'));
    row.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-item', it.id); e.dataTransfer.effectAllowed = 'move'; row.classList.add('is-dragging'); });
    row.addEventListener('dragend', () => { row.draggable = false; row.classList.remove('is-dragging'); clear(); });
    row.addEventListener('dragover', (e) => {
      if (!e.dataTransfer.types.includes('text/x-item')) return;
      e.preventDefault();
      const after = e.offsetY > row.offsetHeight / 2;
      clear();
      row.classList.add(after ? 'drop-after' : 'drop-before');
    });
    row.addEventListener('drop', (e) => {
      e.preventDefault();
      const after = row.classList.contains('drop-after');
      clear();
      const items = this.service().items;
      const from = items.findIndex((x) => x.id === e.dataTransfer.getData('text/x-item'));
      if (from < 0 || items[from] === it) return;
      const [moved] = items.splice(from, 1);
      items.splice(items.indexOf(it) + (after ? 1 : 0), 0, moved);
      this.changed();
      this.renderItems();
    });
  },

  // ---------- avisos ao palco ----------
  renderMessages() {
    const list = App.data.messages;
    $('#msg-edit').replaceChildren(...list.map((m, i) => h('li', { class: 'msg-row' },
      h('input', {
        value: m, maxlength: 80, placeholder: 'Texto do aviso', 'aria-label': `Aviso ${i + 1}`,
        oninput: (e) => { list[i] = e.target.value; this.changed(); },
        // aviso deixado em branco some ao sair do campo
        onblur: (e) => { if (!e.target.value.trim() && list[i] === e.target.value) { list.splice(i, 1); this.changed(); this.renderMessages(); } },
      }),
      h('button', { type: 'button', class: 'icon-btn', title: 'Mover para cima', 'aria-label': 'Mover para cima', disabled: i === 0, onclick: () => this.moveMessage(i, -1) }, icon('up', 16)),
      iconButton('trash', 'Apagar aviso', () => { list.splice(i, 1); this.changed(); this.renderMessages(); }, 'icon-btn icon-btn-danger'))));
  },

  moveMessage(i, dir) {
    const list = App.data.messages, j = i + dir;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    this.changed();
    this.renderMessages();
  },

  addMessage() {
    App.data.messages.push('');
    this.renderMessages();
    const inputs = $$('#msg-edit input');
    inputs[inputs.length - 1].focus();
  },
};
