/*
 * Regras de tempo do Palco Timer, sem dependência de DOM ou Electron:
 * formatação, estado do timer (normal/atenção/estourado), horários previstos
 * e o "run" — o estado do culto em andamento, manipulado só por funções puras
 * que recebem `now` explicitamente (fácil de testar e de persistir).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Timing = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const pad = (n) => String(n).padStart(2, '0');

  /** Tempo restante no formato do palco: "04:32", "1:02:03", "-00:12". */
  function fmtTimer(ms) {
    const neg = ms < 0;
    // contagem regressiva arredonda para cima (mostra 00:01 até o fim); o estouro conta segundos cheios
    const sec = neg ? Math.floor(-ms / 1000) : Math.ceil(ms / 1000);
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    const body = h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
    return (neg && sec > 0 ? '-' : '') + body;
  }

  /** Minutos desde a meia-noite → "19:30" (dá a volta no dia). */
  function fmtHHMM(minutes) {
    const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
    return pad(Math.floor(m / 60)) + ':' + pad(m % 60);
  }
  const fmtClock = (date) => pad(date.getHours()) + ':' + pad(date.getMinutes());
  const fmtClockSeconds = (date) => fmtClock(date) + ':' + pad(date.getSeconds());

  /** Duração em minutos → "45 min", "1h20", "2,5 min". */
  function fmtDuration(minutes) {
    if (minutes >= 60) { const r = Math.round(minutes); return `${Math.floor(r / 60)}h${pad(r % 60)}`; }
    return `${String(Math.round(minutes * 10) / 10).replace('.', ',')} min`;
  }

  const parseHHMM = (s) => (/^\d{2}:\d{2}$/.test(s || '') ? Number(s.slice(0, 2)) * 60 + Number(s.slice(3)) : null);
  const totalMinutes = (items) => items.reduce((a, it) => a + it.minutes, 0);

  /** Horário previsto (minutos desde meia-noite) de início de cada item, ou null se o culto não tem horário. */
  function plannedStarts(service) {
    const start = parseHHMM(service.start);
    if (start == null) return null;
    let acc = start;
    return service.items.map((it) => { const at = acc; acc += it.minutes; return at; });
  }

  // ---------- run: culto em andamento ----------
  function initialRun(service) {
    const first = service.items[0];
    return { serviceId: service.id, itemId: first ? first.id : '', index: 0, running: false, anchor: 0, elapsedBase: 0, adjMs: 0, parked: [], clockMode: false, resumeOnClock: false, message: null };
  }

  /**
   * Reconcilia o run com o culto atual. O run aponta para o item pelo id, então
   * reordenar não muda o momento em execução; se o item foi excluído, assume o
   * que ficou na mesma posição, com o tempo zerado.
   */
  function resolveRun(run, service, now) {
    if (!run || run.serviceId !== service.id) return initialRun(service);
    const ids = new Set(service.items.map((it) => it.id));
    const parked = (run.parked || []).filter((p) => ids.has(p.itemId));
    const base = parked.length === (run.parked || []).length ? run : { ...run, parked };
    const idx = service.items.findIndex((it) => it.id === run.itemId);
    if (idx >= 0) return idx === run.index ? base : { ...base, index: idx };
    if (!service.items.length) return { ...base, itemId: '', index: 0, running: false, elapsedBase: 0, adjMs: 0 };
    const index = Math.min(run.index, service.items.length - 1);
    return { ...base, itemId: service.items[index].id, index, elapsedBase: 0, adjMs: 0, anchor: now };
  }

  const elapsedMs = (run, now) => run.elapsedBase + (run.running ? now - run.anchor : 0);
  const baseMs = (service, index) => (service.items[index] ? Math.round(service.items[index].minutes * 60000) : 0);
  const durationMs = (run, service) => Math.max(0, baseMs(service, run.index) + run.adjMs);
  const remainingMs = (run, service, now) => durationMs(run, service) - elapsedMs(run, now);
  const hasStarted = (run) => run.running || run.elapsedBase > 0 || run.index > 0;

  function toggleRun(run, now) {
    if (!run.itemId) return run;
    // com a hora no palco, "Iniciar" volta ao timer e já o põe para rodar
    if (run.clockMode) return { ...run, clockMode: false, resumeOnClock: false, running: true, anchor: now };
    return run.running
      ? { ...run, running: false, elapsedBase: elapsedMs(run, now) }
      : { ...run, running: true, anchor: now };
  }

  // Um momento só fica "em espera" se já usou algum tempo de verdade (passar por ele
  // sem querer não conta) e ainda falta bastante (senão é considerado concluído).
  const PARK_MIN_ELAPSED_MS = 10000;
  const PARK_MIN_REMAINING_MS = 20000;

  /**
   * Vai para o item `index`, mantendo o timer rodando se já estava.
   *
   * Um momento deixado pela metade (ex.: louvor interrompido por um aviso) fica
   * "em espera" com o tempo que já usou. Ao voltar a ele, continua de onde parou.
   * Momentos concluídos recomeçam do zero se forem revisitados.
   */
  function gotoItem(run, service, index, now) {
    const it = service.items[index];
    if (!it) return run;
    if (it.id === run.itemId) return run;
    let parked = (run.parked || []).filter((p) => p.itemId !== run.itemId);
    const leftover = durationMs(run, service) - elapsedMs(run, now);
    const leaving = service.items.find((x) => x.id === run.itemId);
    const countsDown = !leaving || !leaving.mode || leaving.mode === 'timer'; // relógio e texto não têm contagem para guardar
    if (run.itemId && countsDown && elapsedMs(run, now) >= PARK_MIN_ELAPSED_MS && leftover > PARK_MIN_REMAINING_MS) {
      parked.push({ itemId: run.itemId, elapsedMs: elapsedMs(run, now), adjMs: run.adjMs });
    }
    const back = parked.find((p) => p.itemId === it.id);
    parked = parked.filter((p) => p.itemId !== it.id);
    const wasRunning = run.running || run.resumeOnClock; // o momento novo continua o ritmo, mesmo vindo da hora no palco
    return { ...run, itemId: it.id, index, parked, clockMode: false, resumeOnClock: false, running: wasRunning, elapsedBase: back ? back.elapsedMs : 0, adjMs: back ? back.adjMs : 0, anchor: now };
  }

  /** Tempo que falta em cada momento em espera: [{ itemId, index, remainingMs }]. */
  function parkedList(run, service) {
    return (run.parked || []).map((p) => {
      const index = service.items.findIndex((it) => it.id === p.itemId);
      if (index < 0) return null;
      return { itemId: p.itemId, index, remainingMs: Math.max(0, baseMs(service, index) + p.adjMs - p.elapsedMs) };
    }).filter(Boolean).sort((a, b) => a.index - b.index);
  }

  const dropParked = (run, itemId) => ({ ...run, parked: (run.parked || []).filter((p) => p.itemId !== itemId) });

  /** Tempo que ainda falta nos momentos em espera (entra na previsão de término). */
  const parkedRemainingMs = (run, service) => parkedList(run, service).reduce((a, p) => a + p.remainingMs, 0);

  const resetItem = (run, now) => ({ ...run, elapsedBase: 0, adjMs: 0, anchor: now });

  /** Soma tempo ao item atual; nunca deixa a duração negativa. */
  function adjustRun(run, service, deltaMs) {
    const adjMs = Math.max(-baseMs(service, run.index), run.adjMs + deltaMs);
    return { ...run, adjMs };
  }

  /**
   * Mostra a hora atual no palco como se fosse outro timer: o timer do momento PAUSA onde está
   * e, ao voltar, retoma de onde parou (só volta a rodar se estava rodando antes).
   */
  function toggleClockMode(run, now) {
    if (!run.clockMode) {
      return { ...run, clockMode: true, resumeOnClock: run.running, running: false, elapsedBase: elapsedMs(run, now) };
    }
    return { ...run, clockMode: false, resumeOnClock: false, running: !!run.resumeOnClock, anchor: now };
  }

  const setMessage = (run, text, now) => ({ ...run, message: text ? { text, id: now } : null });

  /** Previsão de término do culto, em ms (epoch). */
  function forecastEnd(run, service, now) {
    const after = service.items.slice(run.index + 1).reduce((a, it) => a + it.minutes * 60000, 0);
    return now + Math.max(0, remainingMs(run, service, now)) + after + parkedRemainingMs(run, service);
  }

  /** Dados que a janela do palco precisa para se desenhar sozinha (contém só valores serializáveis). */
  function snapshot(run, service, theme) {
    const items = service.items, it = items[run.index], nx = items[run.index + 1];
    const colorOf = (x) => x.color;
    return {
      theme,
      serviceName: service.name,
      index: run.index,
      total: items.length,
      item: it ? { title: it.title || it.kind, kind: it.kind, note: it.note, color: colorOf(it), mode: it.mode || 'timer', text: it.text || '' } : null,
      next: nx ? { title: nx.title || nx.kind, kind: nx.kind } : null,
      running: run.running,
      clockMode: !!run.clockMode,
      anchor: run.anchor,
      elapsedBase: run.elapsedBase,
      durationMs: durationMs(run, service),
      afterMs: items.slice(run.index + 1).reduce((a, x) => a + x.minutes * 60000, 0) + parkedRemainingMs(run, service),
      message: run.message,
    };
  }

  // ---------- leitura de um snapshot (usado pelo palco e pelo painel) ----------
  /** Estado visível do timer num instante. */
  function readSnapshot(snap, now) {
    const clockText = fmtClock(new Date(now));
    const overlay = !!(snap && snap.clockMode);
    if (!snap || !snap.item) return { idle: true, plain: overlay, remaining: 0, elapsed: 0, state: 'ok', timer: overlay ? clockText : '00:00', pct: 0 };
    const mode = snap.item.mode || 'timer';
    const elapsed = snap.elapsedBase + (snap.running ? now - snap.anchor : 0);
    const remaining = snap.durationMs - elapsed;
    const warnMs = ((snap.theme && snap.theme.warnSeconds) ?? 60) * 1000;
    const started = snap.running || elapsed > 0;
    const state = remaining < 0 ? 'over' : remaining <= warnMs && started ? 'warn' : 'ok';
    // o que ocupa o lugar do timer: contagem, hora atual ou texto livre
    const timer = overlay || mode === 'clock' ? clockText : mode === 'text' ? snap.item.text : fmtTimer(remaining);
    // hora e texto não são contagem: sem cores de atenção/estouro e sem alerta
    const plain = overlay || mode !== 'timer';
    return {
      idle: false, plain, mode, remaining, elapsed, state: mode === 'timer' ? state : 'ok', timer,
      pct: snap.durationMs > 0 ? Math.min(1, Math.max(0, elapsed / snap.durationMs)) : 1,
    };
  }

  /** Valores das variáveis {{…}} usadas nos textos do tema. */
  function variables(snap, reading, now) {
    const s = snap || {};
    const has = !!s.item;
    return {
      timer: reading.timer,
      title: has ? s.item.title : '',
      kind: has ? s.item.kind : '',
      note: has ? s.item.note : '',
      next: s.next ? s.next.title : '',
      nextkind: s.next ? s.next.kind : '',
      service: s.serviceName || '',
      clock: fmtClock(new Date(now)),
      clocks: fmtClockSeconds(new Date(now)),
      index: has ? String(s.index + 1) : '',
      total: has ? String(s.total) : '',
      end: has ? fmtClock(new Date(now + Math.max(reading.remaining, 0) + (s.afterMs || 0))) : '',
      message: s.message ? s.message.text : '',
    };
  }

  /** Substitui {{variavel}}; `empty` indica se alguma variável usada estava vazia. */
  function expandTemplate(text, vars) {
    let empty = false;
    const out = String(text || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (_m, k) => {
      const v = vars[k];
      if (v === undefined) return '';
      if (v === '') empty = true;
      return v;
    });
    return { text: out, empty };
  }

  return {
    fmtTimer, fmtHHMM, fmtClock, fmtDuration, parseHHMM, totalMinutes, plannedStarts,
    initialRun, resolveRun, elapsedMs, durationMs, remainingMs, hasStarted,
    toggleRun, gotoItem, resetItem, adjustRun, toggleClockMode, setMessage, forecastEnd, snapshot,
    parkedList, dropParked, parkedRemainingMs,
    readSnapshot, variables, expandTemplate,
  };
});
