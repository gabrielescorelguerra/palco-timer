/*
 * Tela de controle do celular. Fala só com o servidor de ponte que a serve (mesmo endereço).
 * Tudo que aparece vem do app; o que é tocado aqui vira um comando que o app valida e aplica.
 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const STORAGE_KEY = 'palco-timer:code';
  const CODE_RE = /^[A-HJ-NP-Z]{6}$/;

  let code = '';
  let ws = null;
  let state = null;           // último estado recebido do app
  let receivedAt = 0;         // quando (performance.now) recebemos esse estado
  let hostOnline = false;
  let retry = 0;
  let retryTimer = 0;
  let closedByUs = false;
  let joinedOnce = false;     // já entrou com este código nesta visita (então o código é bom)
  let waits = 0;              // quantas vezes esperamos o app voltar, para aumentar o intervalo
  let waitingApp = false;     // esperando o app voltar (há uma nova tentativa agendada)
  let trusted = false;        // o código veio do QR ou do que ficou salvo (não foi digitado agora)
  let pingTimer = 0;
  let pongTimer = 0;
  let confirmed = null;       // último estado confirmado pelo app, enquanto mostramos um palpite (ver optimisticToggle)
  let undoTimer = 0;

  // ---------- util ----------
  const pad = (n) => String(n).padStart(2, '0');
  function fmtTimer(ms) {
    const neg = ms < 0;
    const s = neg ? Math.floor(-ms / 1000) : Math.ceil(ms / 1000);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    return (neg && s > 0 ? '-' : '') + (h ? `${h}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`);
  }
  const fmtMin = (m) => (m >= 60 ? `${Math.floor(m / 60)}h${pad(Math.round(m % 60))}` : `${String(Math.round(m * 10) / 10).replace('.', ',')} min`);

  function el(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'style') for (const [sk, sv] of Object.entries(v)) sk.startsWith('--') ? e.style.setProperty(sk, sv) : (e.style[sk] = sv);
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : String(c));
    return e;
  }
  const buzz = () => { try { navigator.vibrate && navigator.vibrate(12); } catch { /* sem vibração */ } };

  // ---------- código ----------
  const normalizeCode = (raw) => String(raw || '').toUpperCase().replace(/[^A-Z]/g, '');
  function formatCodeInput(raw) { const c = normalizeCode(raw).slice(0, 6); return c.length > 3 ? `${c.slice(0, 3)}-${c.slice(3)}` : c; }

  function readInitialCode() {
    const fromUrl = normalizeCode(new URLSearchParams(location.search).get('c'));
    if (fromUrl) history.replaceState(null, '', location.pathname); // tira o código da barra de endereço
    if (CODE_RE.test(fromUrl)) { trusted = true; return fromUrl; }
    try { const saved = normalizeCode(localStorage.getItem(STORAGE_KEY)); if (CODE_RE.test(saved)) { trusted = true; return saved; } } catch { /* armazenamento bloqueado */ }
    return '';
  }

  // ---------- telas ----------
  function showJoin(error) {
    closedByUs = true;
    waitingApp = false;
    clearTimeout(retryTimer);
    stopBeat();
    if (ws) ws.close();
    $('remote').hidden = true;
    $('join').hidden = false;
    $('join-error').hidden = !error;
    $('join-error').textContent = error || '';
    document.body.classList.remove('offline');
    setTimeout(() => $('code').focus(), 50);
  }
  function showRemote() { $('join').hidden = true; $('remote').hidden = false; }

  function setLink(kind, message) {
    $('link').dataset.state = kind;
    $('link').title = message;
    const banner = $('banner');
    banner.hidden = !message || kind === 'on';
    banner.textContent = message || '';
    document.body.classList.toggle('offline', kind !== 'on');
  }

  // ---------- conexão ----------
  function connect() {
    closedByUs = false;
    waitingApp = false;
    clearTimeout(retryTimer);
    stopBeat();
    if (ws) { const old = ws; ws = null; old.onclose = null; try { old.close(); } catch { /* já fechada */ } }
    setLink('wait', 'Conectando…');
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/ws`);
    const mine = ws;
    ws.onopen = () => { retry = 0; mine.send(JSON.stringify({ t: 'join', code })); startBeat(mine); };
    ws.onmessage = (ev) => { if (mine === ws) onMessage(ev.data); };
    ws.onclose = () => {
      if (mine !== ws || closedByUs) return;
      lost('Sem conexão. Tentando de novo…');
    };
  }

  /** A conexão caiu (ou morreu sem avisar): tenta de novo, rápido nas primeiras vezes. */
  function lost(message) {
    stopBeat();
    hostOnline = false;
    setLink('wait', message);
    clearTimeout(retryTimer);
    retryTimer = setTimeout(connect, Math.min(8000, 400 * 2 ** retry++));
  }

  // ---------- batimento ----------
  // Celular que bloqueia a tela ou troca de rede costuma ficar com a conexão "meio aberta": o navegador
  // ainda a vê como ativa, mas nada passa. Um ping periódico (o servidor responde na hora) revela isso.
  const PING_MS = 20000;
  function stopBeat() { clearInterval(pingTimer); clearTimeout(pongTimer); pingTimer = 0; pongTimer = 0; }
  function startBeat(sock) { stopBeat(); pingTimer = setInterval(() => probe(sock, 8000), PING_MS); }
  function probe(sock, waitMs) {
    if (sock !== ws || sock.readyState !== 1) return;
    try { sock.send('{"t":"ping"}'); } catch { return; }
    clearTimeout(pongTimer);
    pongTimer = setTimeout(() => {
      if (sock !== ws) return;
      ws = null; sock.onclose = null; // não espera o navegador perceber: descarta e reconecta já
      try { sock.close(); } catch { /* já fechada */ }
      retry = 0;
      lost('Reconectando…');
    }, waitMs);
  }
  /** Voltou à tela ou à rede: confere a conexão na hora em vez de esperar o próximo batimento. */
  function wake() {
    if (!code) return;
    if (waitingApp) { retry = 0; connect(); return; }
    if (closedByUs) return;
    if (!ws || ws.readyState > 1) { retry = 0; connect(); } else probe(ws, 3000);
  }

  function onMessage(data) {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    switch (msg.t) {
      case 'joined':
        try { localStorage.setItem(STORAGE_KEY, code); } catch { /* ignora */ }
        hostOnline = msg.hostOnline;
        joinedOnce = true;
        waits = 0;
        showRemote();
        setLink(hostOnline ? 'on' : 'wait', hostOnline ? '' : 'O app não está conectado agora. Aguardando…');
        break;
      case 'host_online': hostOnline = true; setLink('on', ''); break;
      case 'host_offline': hostOnline = false; setLink('wait', 'O app desconectou. Aguardando ele voltar…'); break;
      case 'pong': clearTimeout(pongTimer); break;
      case 'state': confirmed = null; clearTimeout(undoTimer); state = msg.s; receivedAt = performance.now(); render(); break;
      case 'error':
        if (msg.e === 'not_found') {
          // se já havíamos entrado, o servidor apenas reiniciou e o app ainda não voltou: espera em vez de desistir
          if (joinedOnce) waitForApp('O servidor reiniciou. Aguardando o app voltar…');
          else if (trusted && waits < 6) waitForApp('Aguardando o app abrir…'); // código salvo: o app pode só não ter voltado ainda
          else { try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignora */ } showJoin('Código não encontrado. Confira as letras no app.'); }
        } else if (msg.e === 'revoked') {
          try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignora */ }
          joinedOnce = false;
          showJoin('Este código foi encerrado. Digite o novo código que aparece no app.');
        } else if (msg.e === 'rate_limited') {
          if (joinedOnce) waitForApp('Aguardando para tentar de novo…', 30000);
          else showJoin('Muitas tentativas. Espere um minuto e tente de novo.');
        }
        else if (msg.e === 'room_full') showJoin('Há muitas pessoas conectadas a este código.');
        else if (msg.e === 'host_offline') setLink('wait', 'O app não está conectado agora.');
        break;
      default: break;
    }
  }

  /** O código é bom, mas o app ainda não está lá: tenta de novo com intervalos crescentes (2 s, 4 s… até 20 s). */
  function waitForApp(message, minMs = 0) {
    closedByUs = true; // a queda que o servidor provoca em seguida não deve disparar outra reconexão
    waitingApp = true;
    stopBeat();
    hostOnline = false;
    setLink('wait', message);
    clearTimeout(retryTimer);
    retryTimer = setTimeout(connect, Math.max(minMs, Math.min(20000, 2000 * 2 ** waits++)));
  }

  function command(c) {
    if (!ws || ws.readyState !== 1 || !hostOnline) return false;
    buzz();
    ws.send(JSON.stringify({ t: 'cmd', c }));
    return true;
  }

  /**
   * Iniciar/pausar responde na hora no celular, sem esperar a volta pelo servidor e pelo app.
   * É um palpite: o estado de verdade chega logo depois e o substitui; se não chegar em 3 s, volta ao anterior.
   */
  function optimisticToggle() {
    if (!state || state.mode !== 'timer' || state.clockMode) return;
    const now = performance.now();
    if (!confirmed) confirmed = { state, receivedAt };
    const remaining = state.remainingMs - (state.running ? now - receivedAt : 0);
    state = { ...state, running: !state.running, remainingMs: remaining, elapsedMs: Math.max(1, state.elapsedMs || 0) };
    receivedAt = now;
    render();
    clearTimeout(undoTimer);
    undoTimer = setTimeout(() => {
      if (!confirmed) return;
      ({ state, receivedAt } = confirmed);
      confirmed = null;
      render();
    }, 3000);
  }

  // ---------- desenho ----------
  function render() {
    if (!state) return;
    const s = state;
    $('service').textContent = s.serviceName;
    renderServices(s);
    $('ends').textContent = s.endsAt ? `término previsto ${s.endsAt}` : '';
    const cur = s.items[s.index];
    $('kind').textContent = cur ? cur.kind : '';
    $('kind').style.setProperty('--mc', cur ? cur.color : 'transparent');
    $('pos').textContent = cur ? `${s.index + 1} de ${s.items.length}` : '';
    $('title').textContent = cur ? cur.title : 'Nenhum momento';

    const next = s.items[s.index + 1];
    $('sub').textContent = next ? `depois: ${next.title}` : cur ? 'último momento' : '';

    // momentos de hora e de texto não têm contagem: só o que faz sentido fica ativo
    const countdown = !cur || s.mode === 'timer';
    $('play').replaceChildren(playIcon(s.running), el('span', {}, s.running ? 'Pausar' : s.elapsedMs > 0 ? 'Continuar' : 'Iniciar'));
    $('play').disabled = !cur || (!countdown && !s.clockMode);
    $('prev').disabled = s.index <= 0;
    $('next').disabled = !next;
    $('reset').disabled = !cur || !countdown;
    $('clock').setAttribute('aria-pressed', String(s.clockMode));
    $('clock').textContent = s.clockMode ? 'Hora atual no palco — voltar ao timer' : 'Mostrar a hora atual (pausa o timer)';
    document.querySelectorAll('.seg button').forEach((b) => (b.disabled = !cur || !countdown));

    renderParked(s);
    renderMessages(s);
    renderRundown(s);
    tick();
  }

  /** Com mais de um culto cadastrado, o nome vira um seletor para trocar de culto. */
  function renderServices(s) {
    const pick = $('service-pick');
    const many = (s.services || []).length > 1;
    pick.hidden = !many;
    $('service').hidden = many;
    if (!many) return;
    pick.replaceChildren(...s.services.map((x) => {
      const o = el('option', { value: x.id }, x.name);
      o.selected = x.id === s.serviceId;
      return o;
    }));
  }

  function playIcon(running) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.innerHTML = running
      ? '<rect x="7" y="5" width="3.5" height="14" rx="1" fill="currentColor" stroke="none"/><rect x="13.5" y="5" width="3.5" height="14" rx="1" fill="currentColor" stroke="none"/>'
      : '<path d="M8 5.5v13l10.5-6.5z" fill="currentColor" stroke="none"/>';
    return svg;
  }

  function renderParked(s) {
    $('parked-sec').hidden = s.parked.length === 0;
    $('parked').replaceChildren(...s.parked.map((p) => {
      const it = s.items.find((x) => x.id === p.itemId);
      if (!it) return null;
      return el('li', { style: { '--mc': it.color } },
        el('span', { class: 'info' }, el('strong', {}, it.title), el('span', { class: 'muted' }, `faltam ${fmtTimer(p.remainingMs)}`)),
        el('button', { class: 'primary', type: 'button', onclick: () => command({ cmd: 'goto', itemId: p.itemId }) }, 'Retomar'),
        el('button', { class: 'x', type: 'button', 'aria-label': `Dispensar ${it.title}`, onclick: () => command({ cmd: 'dropParked', itemId: p.itemId }) }, '✕'));
    }));
  }

  function renderMessages(s) {
    const live = $('live-msg');
    live.hidden = !s.message;
    if (s.message) live.replaceChildren(el('strong', {}, `No palco: ${s.message}`), el('button', { type: 'button', onclick: () => command({ cmd: 'clearMessage' }) }, 'Tirar'));
    $('msgs').replaceChildren(...s.messages.map((m) =>
      el('button', { type: 'button', 'aria-pressed': String(m === s.message), onclick: () => command(m === s.message ? { cmd: 'clearMessage' } : { cmd: 'message', text: m }) }, m)));
  }

  function renderRundown(s) {
    $('rundown').replaceChildren(...s.items.map((it, i) => el('li', { class: i === s.index ? 'cur' : i < s.index ? 'done' : '', style: { '--mc': it.color } },
      el('button', { type: 'button', 'aria-current': i === s.index ? 'step' : null, onclick: () => i !== s.index && command({ cmd: 'goto', itemId: it.id }) },
        el('span', { class: 'at' }, it.at || String(i + 1)),
        el('span', { class: 'what' }, el('small', {}, it.kind), el('span', {}, it.title)),
        el('span', { class: 'len' }, it.mode === 'clock' ? 'hora' : it.mode === 'text' ? 'texto' : fmtMin(it.minutes))))));
  }

  /** Contagem em tempo real: parte do tempo restante que o app informou e anda com o relógio local. */
  function tick() {
    if (!state) return;
    const timeEl = $('time');
    if (state.mode === 'clock') {                 // hora atual (a do celular)
      const d = new Date();
      timeEl.textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
      timeEl.dataset.state = 'ok';
      timeEl.classList.remove('is-text');
      return;
    }
    if (state.mode === 'text') {                  // texto livre (nomes, versículo…)
      timeEl.textContent = state.text;
      timeEl.dataset.state = 'ok';
      timeEl.classList.add('is-text');
      return;
    }
    timeEl.classList.remove('is-text');
    const dt = state.running ? performance.now() - receivedAt : 0;
    const remaining = state.remainingMs - dt;
    timeEl.textContent = fmtTimer(remaining);
    const warn = state.warnMs ?? 60000;
    timeEl.dataset.state = remaining < 0 ? 'over' : remaining <= warn && (state.running || state.elapsedMs > 0) ? 'warn' : 'ok';
  }
  setInterval(tick, 250);

  // ---------- eventos ----------
  $('join-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const c = normalizeCode($('code').value);
    if (!CODE_RE.test(c)) { $('join-error').hidden = false; $('join-error').textContent = 'O código tem 6 letras (sem I nem O).'; return; }
    code = c;
    trusted = false;
    waits = 0;
    $('join-error').hidden = true;
    connect();
  });
  $('code').addEventListener('input', (e) => { e.target.value = formatCodeInput(e.target.value); });

  $('service-pick').addEventListener('change', (e) => {
    const id = e.target.value;
    // trocar de culto zera o timer: pede confirmação se o atual já começou
    if (state && state.started && !confirm('O culto atual já começou. Trocar de culto zera o timer. Continuar?')) {
      e.target.value = state.serviceId;
      return;
    }
    command({ cmd: 'service', serviceId: id });
  });
  $('play').onclick = () => { if (command({ cmd: 'toggle' })) optimisticToggle(); };
  $('next').onclick = () => command({ cmd: 'next' });
  $('prev').onclick = () => command({ cmd: 'prev' });
  $('reset').onclick = () => command({ cmd: 'reset' });
  $('clock').onclick = () => command({ cmd: 'clock' });
  document.querySelectorAll('.seg button').forEach((b) => (b.onclick = () => command({ cmd: 'adjust', minutes: Number(b.dataset.min) })));
  $('msg-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = $('msg-text').value.trim();
    if (!text) return;
    command({ cmd: 'message', text });
    $('msg-text').value = '';
  });
  $('leave').onclick = () => { try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignora */ } state = null; joinedOnce = false; showJoin(''); };

  // ao voltar para a aba/tela do celular (ou quando a rede volta), confere a conexão na hora
  document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
  window.addEventListener('online', wake);
  window.addEventListener('pageshow', (e) => { if (e.persisted) wake(); });

  // ---------- início ----------
  code = readInitialCode();
  if (code) connect(); else showJoin('');
})();
