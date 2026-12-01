/*
 * Controle remoto: regras puras usadas pelo app (processo principal e janela de controle) e pelos testes.
 *
 *   celular ──(site)──▶ servidor de ponte ◀──(conexão de saída)── app
 *
 * O servidor (pasta server/) só repassa mensagens entre quem tem o mesmo código. Quem decide o que
 * vale é o app: todo comando recebido passa por parseCommand() antes de mexer no culto.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./timing'));
  else root.Remote = factory(root.Timing);
})(typeof self !== 'undefined' ? self : this, function (Timing) {
  // Sem I e O (confundem com 1 e 0 quando o código é ditado ou digitado)
  const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const CODE_LENGTH = 6;
  const ADJUST_MINUTES = [-5, -1, 1, 5];
  const MAX_MESSAGE = 120;

  function randomBytes(n) {
    const b = new Uint8Array(n);
    (globalThis.crypto || require('crypto').webcrypto).getRandomValues(b);
    return b;
  }

  /** Código de pareamento: 6 letras sorteadas de forma segura. */
  function newCode() {
    let out = '';
    // rejeita bytes que enviesariam o sorteio (256 não é múltiplo de 24)
    while (out.length < CODE_LENGTH) {
      for (const byte of randomBytes(16)) {
        if (byte < 240 && out.length < CODE_LENGTH) out += CODE_ALPHABET[byte % CODE_ALPHABET.length];
      }
    }
    return out;
  }

  /** Chave secreta do app (prova que quem reconecta é o dono do código). */
  const newKey = () => Array.from(randomBytes(16), (x) => x.toString(16).padStart(2, '0')).join('');

  /** Aceita "abc-def", "ABC DEF" etc.; devolve as 6 letras em maiúsculas ou ''. */
  function normalizeCode(raw) {
    const letters = String(raw || '').toUpperCase().replace(/[^A-Z]/g, '');
    return letters.length === CODE_LENGTH && [...letters].every((c) => CODE_ALPHABET.includes(c)) ? letters : '';
  }

  /** "ABCDEF" → "ABC-DEF" (para mostrar). */
  const formatCode = (code) => (code ? `${code.slice(0, 3)}-${code.slice(3)}` : '');

  const isLocalHost = (host) =>
    host === 'localhost' || /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host) || host.endsWith('.local');

  /**
   * Valida o endereço do site. Exige https:// (o código e os comandos trafegam por ele);
   * http:// só vale na rede local, para testes. Devolve { url } ou { error }.
   */
  function normalizeServerUrl(raw) {
    let text = String(raw || '').trim();
    if (!text) return { url: '' };
    if (!/^[a-z]+:\/\//i.test(text)) text = 'https://' + text; // "meusite.com" → https://meusite.com
    let u;
    try { u = new URL(text); } catch { return { error: 'Endereço inválido. Exemplo: https://timer.meusite.com' }; }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return { error: 'O endereço precisa começar com https://' };
    if (u.protocol === 'http:' && !isLocalHost(u.hostname)) return { error: 'Use https:// — com http:// o código e os comandos viajam sem proteção.' };
    if (u.username || u.password) return { error: 'O endereço não pode conter usuário ou senha.' };
    return { url: u.origin + (u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '')) };
  }

  /** https://site → wss://site/ws */
  const toSocketUrl = (serverUrl) => serverUrl.replace(/^http/, 'ws') + '/ws';

  /** Endereço que o QR abre no celular: o site já com o código preenchido. */
  const buildRemoteUrl = (serverUrl, code) => `${serverUrl}/?c=${code}`;

  /** Configuração guardada pelo app (arquivo próprio, não faz parte dos cultos). */
  function normalizeConfig(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const url = normalizeServerUrl(r.serverUrl).url || '';
    return {
      serverUrl: url,
      enabled: r.enabled === true && !!url,
      code: normalizeCode(r.code) || newCode(),
      key: typeof r.key === 'string' && /^[0-9a-f]{32}$/.test(r.key) ? r.key : newKey(),
    };
  }

  // ---------- comandos vindos do celular ----------
  /**
   * Valida e normaliza um comando recebido. Devolve null se for inválido.
   * Só existem as ações abaixo: o celular não consegue editar cultos, temas nem arquivos.
   */
  function parseCommand(raw) {
    if (!raw || typeof raw !== 'object' || typeof raw.cmd !== 'string') return null;
    const id = (v) => (typeof v === 'string' && v.length > 0 && v.length <= 40 ? v : null);
    switch (raw.cmd) {
      case 'toggle': case 'next': case 'prev': case 'reset': case 'clock': case 'clearMessage':
        return { cmd: raw.cmd };
      case 'service': {
        const serviceId = id(raw.serviceId);
        return serviceId ? { cmd: 'service', serviceId } : null;
      }
      case 'goto': case 'dropParked': {
        const itemId = id(raw.itemId);
        return itemId ? { cmd: raw.cmd, itemId } : null;
      }
      case 'adjust':
        return ADJUST_MINUTES.includes(raw.minutes) ? { cmd: 'adjust', minutes: raw.minutes } : null;
      case 'message': {
        const text = typeof raw.text === 'string' ? raw.text.trim().slice(0, MAX_MESSAGE) : '';
        return text ? { cmd: 'message', text } : null;
      }
      default: return null;
    }
  }

  /** Aplica um comando (já validado) ao run. Devolve o novo run, ou o mesmo se nada mudou. */
  function applyCommand(run, service, cmd, now) {
    switch (cmd.cmd) {
      case 'toggle': return Timing.toggleRun(run, now);
      case 'next': return Timing.gotoItem(run, service, run.index + 1, now);
      case 'prev': return Timing.gotoItem(run, service, run.index - 1, now);
      case 'goto': {
        const index = service.items.findIndex((it) => it.id === cmd.itemId);
        return index < 0 ? run : Timing.gotoItem(run, service, index, now);
      }
      case 'reset': return Timing.resetItem(run, now);
      case 'adjust': return Timing.adjustRun(run, service, cmd.minutes * 60000);
      case 'clock': return Timing.toggleClockMode(run, now);
      case 'message': return Timing.setMessage(run, cmd.text, now);
      case 'clearMessage': return Timing.setMessage(run, '', now);
      case 'dropParked': return Timing.dropParked(run, cmd.itemId);
      case 'service': return run; // trocar de culto muda mais que o run: quem chama trata (ver remote-panel.js)
      default: return run;
    }
  }

  // ---------- estado enviado ao celular ----------
  /**
   * Retrato do culto para a tela do celular. Os tempos vão já calculados (restante, decorrido):
   * o celular só conta a partir do instante em que recebe, sem depender do relógio dele.
   */
  function buildState(run, service, theme, messages, now, services = []) {
    const starts = Timing.plannedStarts(service);
    const item = service.items[run.index];
    const forecast = Timing.forecastEnd(run, service, now);
    return {
      serviceName: service.name,
      serviceId: service.id,
      services: services.map((s) => ({ id: s.id, name: s.name })),
      started: Timing.hasStarted(run),
      items: service.items.map((it, i) => ({
        id: it.id, kind: it.kind, mode: it.mode || 'timer', title: it.title || it.kind, minutes: it.minutes, color: it.color, note: it.note,
        at: starts ? Timing.fmtHHMM(starts[i]) : '',
      })),
      itemId: item ? item.id : '',
      mode: item ? item.mode || 'timer' : 'timer',
      text: item ? item.text || '' : '',
      index: run.index,
      running: run.running,
      clockMode: !!run.clockMode,
      durationMs: Timing.durationMs(run, service),
      elapsedMs: Math.round(Timing.elapsedMs(run, now)),
      remainingMs: Math.round(Timing.remainingMs(run, service, now)),
      parked: Timing.parkedList(run, service).map((p) => ({ itemId: p.itemId, remainingMs: p.remainingMs })),
      message: run.message ? run.message.text : '',
      messages: messages.filter((m) => m.trim()),
      warnMs: ((theme && theme.warnSeconds) ?? 60) * 1000,
      endsAt: Timing.fmtClock(new Date(forecast)),
    };
  }

  return {
    CODE_LENGTH, CODE_ALPHABET, ADJUST_MINUTES, MAX_MESSAGE,
    newCode, newKey, normalizeCode, formatCode, normalizeServerUrl, toSocketUrl, buildRemoteUrl,
    normalizeConfig, parseCommand, applyCommand, buildState,
  };
});
