/*
 * Núcleo da janela de controle: dados, culto em andamento ("run"), barra
 * superior e troca de telas. As telas (operate, service-editor, theme-editor)
 * leem App.data/App.run e reagem aos eventos 'data' e 'run'.
 */
const RUN_MAX_AGE_MS = 12 * 60 * 60 * 1000; // um culto interrompido há mais de 12 h não é retomado

const App = {
  data: null,
  run: null,
  view: 'operar',
  views: {},
  stageStatus: { open: false, fullscreen: false, displays: [] },
  listeners: { data: [], run: [], view: [] },

  // ---------- eventos ----------
  on(event, fn) { this.listeners[event].push(fn); },
  emit(event, origin) { this.listeners[event].forEach((fn) => fn(origin)); },

  // ---------- acesso ----------
  service() { return this.data.services.find((s) => s.id === this.data.currentServiceId) || this.data.services[0]; },
  theme(id) { return this.data.themes.find((t) => t.id === (id || this.service().themeId)) || this.data.themes[0]; },

  /**
   * Registra uma alteração em App.data: grava, reconcilia o run e avisa as telas.
   * `origin` é a tela que fez a alteração (ela já está atualizada e não precisa redesenhar).
   */
  commit(origin) {
    this.run = Timing.resolveRun(this.run, this.service(), Date.now());
    this.persist();
    this.emit('data', origin);
    this.publish();
  },

  /** Troca o estado do culto em andamento (iniciar, pausar, avançar…). */
  setRun(next) {
    this.run = next;
    this.persist();
    this.publish();
  },

  persist() {
    this.data.run = { ...this.run, savedAt: Date.now() };
    api.data.save(this.data);
  },

  selectService(id) {
    if (!this.data.services.some((s) => s.id === id)) return;
    this.data.currentServiceId = id;
    this.run = Timing.initialRun(this.service());
    this.commit();
  },

  /** Envia o estado atual ao palco e ao preview. */
  publish() {
    const snap = Timing.snapshot(this.run, this.service(), this.theme());
    this.lastSnapshot = snap;
    api.stage.push(snap);
    this.emit('run');
  },

  // ---------- telas ----------
  showView(name) {
    this.view = name;
    $$('.tabs [role=tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.view === name)));
    for (const v of ['operar', 'editar', 'temas']) $('#view-' + v).hidden = v !== name;
    this.emit('view', name);
  },

  // ---------- barra superior: janela do palco ----------
  renderOutput() {
    const s = this.stageStatus;
    const box = $('#output');
    const state = !s.open ? 'Timer do palco fechado' : s.fullscreen ? `Em tela cheia${s.display ? ' · ' + s.display.replace(/ —.*/, '') : ''}` : 'Em janela';
    const children = [h('span', { class: 'output-state', dataset: { on: String(s.open) } }, state)];
    if (!s.open) {
      children.push(h('button', { type: 'button', class: 'btn-primary', onclick: () => api.stage.open() }, icon('monitor', 16), 'Abrir timer do palco'));
    } else {
      children.push(h('button', { type: 'button', onclick: () => api.stage.toggleFullscreen() }, icon('expand', 16), s.fullscreen ? 'Sair da tela cheia' : 'Tela cheia'));
      if (s.displays.length > 1) children.push(h('button', { type: 'button', onclick: () => this.pickDisplay() }, 'Enviar para', icon('chevron', 14)));
      children.push(iconButton('close', 'Fechar o timer do palco', () => api.stage.close()));
    }
    box.replaceChildren(...children);
  },

  async pickDisplay() {
    const id = await api.ui.menu(this.stageStatus.displays.map((d) => ({ id: d.id, label: d.label })));
    if (id != null) api.stage.sendTo(id);
  },

  async pickAppearance() {
    const id = await api.ui.menu(Model.UI_THEMES.map((t) => ({ id: t.id, label: t.name, type: 'radio', checked: t.id === this.data.ui })));
    if (!id) return;
    this.data.ui = id;
    document.documentElement.dataset.ui = id;
    api.data.save(this.data);
  },

  // ---------- teclado (tela Operar) ----------
  onKey(e) {
    if (Tutorial.active || document.querySelector('dialog[open]') || this.view !== 'operar' || e.ctrlKey || e.metaKey || e.altKey) return;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
    if (typing && e.key !== 'Escape') return;
    const now = Date.now(), svc = this.service(), run = this.run;
    const actions = {
      ' ': () => Timing.toggleRun(run, now),
      ArrowRight: () => Timing.gotoItem(run, svc, run.index + 1, now),
      PageDown: () => Timing.gotoItem(run, svc, run.index + 1, now),
      ArrowLeft: () => Timing.gotoItem(run, svc, run.index - 1, now),
      PageUp: () => Timing.gotoItem(run, svc, run.index - 1, now),
      r: () => Timing.resetItem(run, now),
      h: () => Timing.toggleClockMode(run, now),
      H: () => Timing.toggleClockMode(run, now),
      R: () => Timing.resetItem(run, now),
      ArrowUp: () => Timing.adjustRun(run, svc, 60000),
      ArrowDown: () => Timing.adjustRun(run, svc, -60000),
      Escape: () => Timing.setMessage(run, '', now),
    };
    const act = actions[e.key];
    if (!act) return;
    // Espaço num botão focado já "clica" nele — exceto nas linhas do roteiro,
    // onde quem acabou de escolher um momento espera que Espaço inicie o timer
    if (e.key === ' ' && e.target.tagName === 'BUTTON' && !e.target.classList.contains('rd-row')) return;
    e.preventDefault();
    this.setRun(act());
  },

  // ---------- inicialização ----------
  async init() {
    const data = await api.data.load();
    if (!data) { banner('Não foi possível carregar os dados do aplicativo.'); return; }
    this.data = data;
    document.documentElement.dataset.ui = data.ui;

    const saved = data.run;
    const fresh = saved && Date.now() - saved.savedAt < RUN_MAX_AGE_MS;
    this.run = fresh ? Timing.resolveRun(saved, this.service(), Date.now()) : Timing.initialRun(this.service());

    const tickClock = () => { $('#clock').textContent = Timing.fmtClock(new Date()); };
    tickClock();
    setInterval(tickClock, 1000);

    $('#btn-tutorial').append(icon('help', 18));
    $('#btn-tutorial').onclick = () => Tutorial.start();
    api.ui.onTutorial(() => Tutorial.start());
    $('#btn-appearance').append(icon('palette', 18));
    $('#btn-appearance').onclick = () => this.pickAppearance();
    $$('.tabs [role=tab]').forEach((b) => (b.onclick = () => this.showView(b.dataset.view)));
    document.addEventListener('keydown', (e) => this.onKey(e));

    api.ui.onNotice((msg) => banner(msg, 'info'));
    api.ui.onError((msg) => banner(msg, 'error'));
    api.stage.onStatus((s) => { this.stageStatus = s; this.renderOutput(); });
    this.stageStatus = await api.stage.status();
    this.renderOutput();

    for (const view of Object.values(this.views)) view.init();
    this.emit('data');
    this.publish();
    if (fresh && saved.running) toast('O culto em andamento foi retomado de onde parou.');
    if (!data.tutorialSeen) setTimeout(() => Tutorial.start({ auto: true }), 700);
  },
};

document.addEventListener('DOMContentLoaded', () => App.init());
