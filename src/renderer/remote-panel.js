/*
 * Controle remoto pelo celular: botão na barra superior, janela com o código e o QR,
 * envio do estado do culto aos celulares e aplicação dos comandos que chegam deles.
 * (A conexão em si fica no processo principal: src/main/remote.js.)
 */
App.views.remote = {
  info: null,
  editing: false,
  wasOnline: false,
  pushTimer: 0,

  init() {
    $('#btn-remote').append(icon('phone', 18), h('span', { class: 'badge', hidden: true }));
    $('#btn-remote').onclick = () => this.open();
    $('#remote-dialog').addEventListener('click', (e) => { if (e.target.id === 'remote-dialog') this.close(); }); // clique no fundo fecha

    api.remote.onStatus((info) => this.update(info));
    api.remote.onCommand((raw) => this.onCommand(raw));
    api.remote.info().then((info) => this.update(info));

    App.on('run', () => this.schedulePush());
    App.on('data', () => this.schedulePush());
    // o celular conta o tempo sozinho; reajusta de tempos em tempos para não acumular diferença
    setInterval(() => { if (App.run.running) this.push(); }, 8000);
  },

  // ---------- estado do culto → celulares ----------
  get online() { return !!this.info && this.info.state === 'online'; },

  schedulePush() {
    if (!this.online) return;
    clearTimeout(this.pushTimer);
    this.pushTimer = setTimeout(() => this.push(), 100); // agrupa várias mudanças seguidas
  },

  push() {
    if (!this.online) return;
    api.remote.pushState(Remote.buildState(App.run, App.service(), App.theme(), App.data.messages, Date.now(), App.data.services));
  },

  /** Comando vindo do celular: é validado de novo aqui e vira a mesma ação do botão correspondente. */
  onCommand(raw) {
    const cmd = Remote.parseCommand(raw);
    if (!cmd) return;
    if (cmd.cmd === 'service') { App.selectService(cmd.serviceId); return; } // o celular já confirmou, se o culto estava em andamento
    App.setRun(Remote.applyCommand(App.run, App.service(), cmd, Date.now()));
  },

  update(info) {
    this.info = info;
    this.renderButton();
    if ($('#remote-dialog').open) this.renderDialog();
    if (this.online && !this.wasOnline) this.push();
    this.wasOnline = this.online;
  },

  // ---------- botão da barra superior ----------
  renderButton() {
    const i = this.info, btn = $('#btn-remote'), badge = btn.querySelector('.badge');
    const state = !i || !i.enabled ? 'off' : i.state;
    btn.dataset.state = state;
    badge.hidden = !(state === 'online' && i.clients > 0);
    badge.textContent = i ? String(i.clients) : '';
    const label = state === 'online' ? (i.clients ? `Controle remoto: ${i.clients} conectado(s)` : 'Controle remoto: pronto, aguardando celular')
      : state === 'connecting' ? 'Controle remoto: conectando…' : state === 'error' ? 'Controle remoto: erro de conexão' : 'Controle remoto pelo celular';
    btn.title = label;
    btn.setAttribute('aria-label', label);
  },

  // ---------- janela ----------
  open() {
    this.editing = !this.info || !this.info.serverUrl;
    this.renderDialog();
    $('#remote-dialog').showModal();
  },

  close() { $('#remote-dialog').close(); },

  renderDialog() {
    const body = $('#remote-body');
    const i = this.info;
    const content = this.editing || !i.serverUrl ? this.renderForm(i) : this.renderPairing(i);
    body.replaceChildren(
      h('div', { class: 'dlg-head' },
        h('h2', { id: 'remote-title' }, 'Controle pelo celular'),
        iconButton('close', 'Fechar', () => this.close())),
      content);
  },

  renderForm(i) {
    const error = h('p', { class: 'dlg-error', role: 'alert', hidden: true });
    const input = h('input', { type: 'url', value: i.serverUrl || '', placeholder: 'https://timer.minhaigreja.com.br', 'aria-label': 'Endereço do seu site', spellcheck: 'false', autocomplete: 'off' });
    const form = h('form', { class: 'dlg-form' },
      h('p', {}, 'Para controlar o timer pelo celular, você publica o servidor de ponte (a pasta server do projeto) em um endereço seu. O app se conecta a ele e o celular também, então funciona em qualquer rede, sem abrir portas.'),
      h('label', { class: 'field' }, h('span', {}, 'Endereço do seu site'), input),
      error,
      h('div', { class: 'dlg-actions' },
        i.serverUrl ? h('button', { type: 'button', class: 'btn-ghost', onclick: () => { this.editing = false; this.renderDialog(); } }, 'Cancelar') : h('span'),
        h('button', { type: 'submit', class: 'btn-primary' }, 'Salvar e conectar')),
      h('p', { class: 'meta' }, 'Ainda não tem o site? O passo a passo está em server/README.md, dentro da pasta do projeto.'));
    form.onsubmit = async (e) => {
      e.preventDefault();
      const r = await api.remote.configure({ serverUrl: input.value, enabled: true });
      if (r.error) { error.hidden = false; error.textContent = r.error; return; }
      this.editing = false;
      this.renderDialog();
    };
    setTimeout(() => input.focus(), 50);
    return form;
  },

  statusText(i) {
    if (!i.enabled) return { kind: 'off', text: 'Desligado' };
    if (i.state === 'online') return { kind: 'on', text: i.clients ? `Conectado · ${i.clients} ${i.clients === 1 ? 'celular' : 'celulares'}` : 'Pronto · aguardando um celular' };
    if (i.state === 'error') return { kind: 'error', text: i.error || 'Erro de conexão' };
    return { kind: 'wait', text: i.error || 'Conectando ao site…' };
  },

  renderPairing(i) {
    const status = this.statusText(i);
    const host = new URL(i.serverUrl).host;
    return h('div', { class: 'dlg-pair' },
      h('p', { class: 'pair-status', dataset: { kind: status.kind } }, h('i'), status.text),
      i.enabled ? h('div', { class: 'pair-main' },
        h('div', { class: 'pair-code' },
          h('span', { class: 'meta' }, 'Código'),
          h('strong', { class: 'code', 'aria-label': `Código: ${i.code.split('').join(' ')}` }, i.codeText),
          h('p', {}, 'No celular, aponte a câmera para o QR code — ou abra ', h('b', {}, host), ' e digite o código.'),
          h('button', { type: 'button', onclick: () => this.copyLink(i.url) }, icon('copy', 16), 'Copiar link')),
        h('img', { class: 'pair-qr', src: i.qr, alt: `QR code para abrir ${host} já com o código ${i.codeText}`, width: 200, height: 200 }))
        : h('p', { class: 'meta' }, 'O controle remoto está desligado. Ligue para gerar a conexão.'),
      h('p', { class: 'meta pair-warn' }, 'Quem tiver o código controla o timer (iniciar, pausar, trocar de momento e enviar avisos). Não consegue editar cultos nem temas. Se precisar revogar o acesso, gere um novo código.'),
      h('div', { class: 'dlg-actions' },
        h('span', { class: 'row' },
          h('button', { type: 'button', onclick: () => { this.editing = true; this.renderDialog(); } }, 'Alterar endereço'),
          i.enabled ? h('button', { type: 'button', onclick: () => this.newCode() }, 'Novo código') : null),
        i.enabled
          ? h('button', { type: 'button', class: 'btn-danger', onclick: () => api.remote.configure({ serverUrl: i.serverUrl, enabled: false }) }, 'Desligar')
          : h('button', { type: 'button', class: 'btn-primary', onclick: () => api.remote.configure({ serverUrl: i.serverUrl, enabled: true }) }, 'Ligar')));
  },

  async newCode() {
    const n = this.info.clients;
    const extra = n ? `\n\n${n === 1 ? 'O celular conectado será desconectado' : `Os ${n} celulares conectados serão desconectados`}.` : '';
    if (!confirm(`Gerar um novo código? O QR e o código atuais deixam de funcionar.${extra}`)) return;
    await api.remote.newCode();
    toast('Novo código gerado.');
  },

  async copyLink(url) {
    try {
      await navigator.clipboard.writeText(url);
      toast('Link copiado.');
    } catch {
      toast('Não foi possível copiar. Selecione e copie o endereço manualmente.', 'error');
    }
  },
};
