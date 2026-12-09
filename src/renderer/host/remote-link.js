/*
 * Ligação do app com o servidor de ponte (controle remoto pelo celular).
 *
 * O app abre uma conexão de saída (como um navegador faria), então funciona em qualquer rede, sem
 * abrir portas. Ela reconecta sozinha. Os comandos recebidos são validados aqui e entregues ao
 * resto do app, que decide o que fazer; esta classe não conhece o culto.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../../shared/remote'), require('../vendor/qrcode'));
  else root.RemoteLink = factory(root.Remote, root.qrcode);
})(typeof self !== 'undefined' ? self : this, function (Remote, qrcode) {
  const FILE = 'remote.json';
  const PING_MS = 20000;
  const PONG_TIMEOUT_MS = 15000;
  const MAX_BACKOFF_MS = 30000;
  const FATAL = {
    code_taken: 'Este código já está em uso por outro app. Gere um novo código.',
    bad_request: 'O servidor recusou o pedido. Atualize o app e o servidor para a mesma versão.',
    server_full: 'O servidor está cheio no momento. Tente de novo em instantes.',
  };

  class RemoteLink {
    /** io: { read(name), write(name,text) }; WS: construtor de WebSocket (injetável nos testes). */
    constructor(io, WS = (typeof WebSocket !== 'undefined' ? WebSocket : null)) {
      this.io = io;
      this.WS = WS;
      this.config = Remote.normalizeConfig(null);
      this.ws = null;
      this.state = 'off';      // off | connecting | online | error
      this.error = '';
      this.clients = 0;
      this.lastState = null;   // último estado do culto (reenviado ao reconectar)
      this.retry = 0;
      this.timers = { retry: null, ping: null, pong: null };
      this.listeners = { status: [], command: [] };
    }

    on(event, fn) { this.listeners[event].push(fn); }
    emit(event, value) { this.listeners[event].forEach((fn) => fn(value)); }

    // ---------- configuração ----------
    async load() {
      let raw = null;
      try { raw = JSON.parse(await this.io.read(FILE)); } catch { /* primeira vez ou arquivo ilegível: gera de novo */ }
      this.config = Remote.normalizeConfig(raw);
      if (JSON.stringify(raw) !== JSON.stringify(this.config)) await this.persist();
    }

    async persist() {
      try { await this.io.write(FILE, JSON.stringify(this.config, null, 1)); } catch { /* sem disco: segue com a configuração em memória */ }
    }

    /** Dados para a tela (o QR vai pronto como imagem). A chave secreta nunca é repassada. */
    info() {
      const { serverUrl, enabled, code } = this.config;
      const url = serverUrl ? Remote.buildRemoteUrl(serverUrl, code) : '';
      return {
        serverUrl, enabled, state: this.state, error: this.error, clients: this.clients,
        code, codeText: Remote.formatCode(code), url, qr: url ? this.qrImage(url) : '',
      };
    }

    qrImage(text) {
      const qr = qrcode(0, 'M');
      qr.addData(text);
      qr.make();
      const svg = qr.createSvgTag({ cellSize: 6, margin: 0, scalable: true });
      return 'data:image/svg+xml;base64,' + btoa(svg);
    }

    /** Salva o endereço e liga/desliga. Devolve { error } se o endereço for inválido. */
    async configure({ serverUrl, enabled }) {
      const checked = Remote.normalizeServerUrl(serverUrl);
      if (checked.error) return { error: checked.error };
      if (enabled && !checked.url) return { error: 'Informe o endereço do seu site.' };
      const changed = checked.url !== this.config.serverUrl || !!enabled !== this.config.enabled;
      this.config = { ...this.config, serverUrl: checked.url, enabled: !!enabled && !!checked.url };
      await this.persist();
      if (changed) this.restart();
      this.emitStatus();
      return { ok: true };
    }

    /** Novo código (e nova chave): quem estava conectado com o código antigo perde o acesso. */
    async newCode() {
      // avisa o servidor, para os celulares do código antigo saberem que ele foi encerrado
      if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify({ t: 'revoke' }));
      this.config = { ...this.config, code: Remote.newCode(), key: Remote.newKey() };
      await this.persist();
      this.restart();
      this.emitStatus();
    }

    // ---------- conexão ----------
    start() { this.connect(); this.emitStatus(); }

    stop() {
      this.disconnect();
      this.state = 'off';
      this.error = '';
      this.clients = 0;
    }

    restart() {
      this.disconnect();
      this.retry = 0;
      this.error = '';
      this.clients = 0;
      this.connect();
    }

    setStatus(state, error = '') {
      this.state = state;
      this.error = error;
      this.emitStatus();
    }

    emitStatus() { this.emit('status', this.info()); }

    connect() {
      if (!this.config.enabled || !this.config.serverUrl) { this.state = 'off'; return; }
      if (this.ws) return;
      this.setStatus('connecting');
      let ws;
      try {
        ws = new this.WS(Remote.toSocketUrl(this.config.serverUrl));
      } catch (err) {
        return this.scheduleRetry(`Não foi possível conectar: ${err.message}`);
      }
      this.ws = ws;
      let fatal = false;

      ws.addEventListener('open', () => {
        this.retry = 0;
        ws.send(JSON.stringify({ t: 'host', code: this.config.code, key: this.config.key }));
        this.timers.ping = setInterval(() => this.ping(), PING_MS);
      });

      ws.addEventListener('message', (ev) => {
        let msg;
        try { msg = JSON.parse(String(ev.data)); } catch { return; }
        switch (msg.t) {
          case 'hosted':
            this.clients = msg.clients || 0;
            this.setStatus('online');
            if (this.lastState) this.sendState(this.lastState);
            break;
          case 'clients':
            this.clients = msg.n || 0;
            this.emitStatus();
            if (this.lastState) this.sendState(this.lastState); // quem entrou já vê o estado atual
            break;
          case 'cmd': {
            const cmd = Remote.parseCommand(msg.c);
            if (cmd) this.emit('command', cmd);
            break;
          }
          case 'pong': clearTimeout(this.timers.pong); break;
          case 'error':
            if (FATAL[msg.e]) { fatal = true; this.error = FATAL[msg.e]; } // não adianta tentar de novo
            break;
          default: break;
        }
      });

      ws.addEventListener('close', () => {
        if (this.ws !== ws) return; // já foi substituída (reconfiguração)
        this.clearTimers();
        this.ws = null;
        this.clients = 0;
        if (fatal) return this.setStatus('error', this.error);
        this.scheduleRetry(this.retry > 1 ? 'Sem conexão com o site. Tentando de novo…' : '');
      });
      ws.addEventListener('error', () => { /* o 'close' vem em seguida e cuida da reconexão */ });
    }

    ping() {
      if (!this.ws || this.ws.readyState !== 1) return;
      this.ws.send(JSON.stringify({ t: 'ping' }));
      clearTimeout(this.timers.pong);
      // sem resposta: a conexão morreu sem avisar (wifi caiu, por exemplo); fecha para reconectar
      this.timers.pong = setTimeout(() => this.ws && this.ws.close(), PONG_TIMEOUT_MS);
    }

    scheduleRetry(message) {
      this.state = 'connecting';
      this.error = message || '';
      this.emitStatus();
      clearTimeout(this.timers.retry);
      const wait = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(this.retry++, 5));
      this.timers.retry = setTimeout(() => this.connect(), wait);
    }

    clearTimers() {
      for (const k of Object.keys(this.timers)) { clearTimeout(this.timers[k]); clearInterval(this.timers[k]); this.timers[k] = null; }
    }

    disconnect() {
      this.clearTimers();
      const ws = this.ws;
      this.ws = null; // o 'close' desta conexão passa a ser ignorado
      if (ws) { try { ws.close(); } catch { /* já fechada */ } }
    }

    // ---------- estado do culto → celulares ----------
    pushState(state) {
      this.lastState = state;
      this.sendState(state);
    }

    sendState(state) {
      if (this.state === 'online' && this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify({ t: 'state', s: state }));
    }
  }

  return RemoteLink;
});
