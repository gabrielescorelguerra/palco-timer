// Tela Operar: roteiro clicável à esquerda, controles do timer à direita.
App.views.operate = {
  stage: null,
  ticker: 0,

  init() {
    this.stage = Stage.create($('#live-stage'));

    $('#op-prev').append(icon('prev', 20));
    $('#op-next').append(icon('next', 20));
    $('#op-reset').append(icon('reset', 20));
    $('#op-prev').onclick = () => this.act((r, s, now) => Timing.gotoItem(r, s, r.index - 1, now));
    $('#op-next').onclick = () => this.act((r, s, now) => Timing.gotoItem(r, s, r.index + 1, now));
    $('#op-clock').onclick = () => this.act((r, _s, now) => Timing.toggleClockMode(r, now));
    $('#op-reset').onclick = () => this.act((r, _s, now) => Timing.resetItem(r, now));
    $('#op-play').onclick = () => this.act((r, _s, now) => Timing.toggleRun(r, now));
    $$('#op-adjust [data-adjust]').forEach((b) => (b.onclick = () => this.act((r, s) => Timing.adjustRun(r, s, Number(b.dataset.adjust) * 60000))));
    $('#op-service').onchange = (e) => {
      const started = Timing.hasStarted(App.run);
      if (started && !confirm('O culto atual está em andamento. Trocar de culto zera o timer. Continuar?')) {
        e.target.value = App.service().id;
        return;
      }
      App.selectService(e.target.value);
    };
    $('#op-msg-form').onsubmit = (e) => {
      e.preventDefault();
      const text = $('#op-msg-text').value.trim();
      if (!text) return;
      this.sendMessage(text);
      $('#op-msg-text').value = '';
    };

    App.on('data', () => this.render());
    App.on('run', () => this.render());
    App.on('view', (v) => this.setActive(v === 'operar'));
    this.setActive(true);
  },

  act(fn) { App.setRun(fn(App.run, App.service(), Date.now())); },
  sendMessage(text) { this.act((r, _s, now) => Timing.setMessage(r, text, now)); },

  setActive(on) {
    clearInterval(this.ticker);
    if (on) { this.render(); this.ticker = setInterval(() => this.tick(), 250); }
  },

  render() {
    if (App.view !== 'operar') return;
    const svc = App.service(), run = App.run;
    this.stage.setTheme(App.theme());
    this.stage.setSnapshot(App.lastSnapshot);

    $('#op-service').replaceChildren(...App.data.services.map((s) => h('option', { value: s.id, selected: s.id === svc.id }, s.name)));
    this.renderTimeline(svc, run);
    this.renderList(svc, run);
    this.renderParked(svc, run);
    this.renderNow(svc, run);
    this.renderMessages(run);
    this.tick();
  },

  renderTimeline(svc, run) {
    const total = Timing.totalMinutes(svc.items) || 1;
    $('#op-timeline').replaceChildren(...svc.items.map((it, i) => h('i', {
      class: i < run.index ? 'is-done' : i === run.index ? 'is-current' : '',
      style: { flexGrow: String(it.minutes / total || 0.001), '--mc': it.color },
    })));
  },

  renderList(svc, run) {
    const list = $('#op-list');
    const parked = new Map(Timing.parkedList(run, svc).map((p) => [p.itemId, p]));
    // só reconstrói quando algo visível mudou: assim a animação do momento atual toca uma vez por troca
    const key = JSON.stringify([svc.start, run.itemId, svc.items.map((it) => [it.id, it.kind, it.title, it.note, it.minutes, it.color]), [...parked.values()].map((p) => p.itemId)]);
    if (key === this.listKey) return;
    this.listKey = key;
    const focusedId = document.activeElement && document.activeElement.closest('#op-list') ? document.activeElement.dataset.id : null;
    const starts = Timing.plannedStarts(svc);
    if (!svc.items.length) {
      list.replaceChildren(h('li', { class: 'empty' }, 'Este culto ainda não tem momentos. Monte o roteiro na tela Culto.'));
      return;
    }
    list.replaceChildren(...svc.items.map((it, i) => {
      const cur = i === run.index;
      return h('li', {},
        h('button', {
          type: 'button', class: 'rd-row' + (cur ? ' is-current' : '') + (i < run.index && !parked.has(it.id) ? ' is-done' : '') + (parked.has(it.id) ? ' is-parked' : ''),
          style: { '--mc': it.color }, dataset: { id: it.id }, 'aria-current': cur ? 'step' : null,
          title: cur ? '' : 'Ir para este momento', onclick: () => !cur && this.act((r, s, now) => Timing.gotoItem(r, s, i, now)),
        },
        h('span', { class: 'rd-time' }, starts ? Timing.fmtHHMM(starts[i]) : String(i + 1)),
        h('span', { class: 'rd-main' },
          h('span', { class: 'rd-kind' }, it.kind),
          h('span', { class: 'rd-title' }, it.title || it.kind),
          it.note ? h('span', { class: 'rd-note' }, it.note) : null),
        parked.has(it.id)
          ? h('span', { class: 'rd-dur', title: 'Tempo que falta' }, h('small', {}, 'em espera'), Timing.fmtTimer(parked.get(it.id).remainingMs))
          : h('span', { class: 'rd-dur' }, it.mode === 'clock' ? 'hora' : it.mode === 'text' ? 'texto' : Timing.fmtDuration(it.minutes)),
        cur ? h('span', { class: 'rd-progress' }, h('i')) : null));
    }));
    if (focusedId) $(`#op-list [data-id="${focusedId}"]`)?.focus();
  },

  /** Momentos deixados pela metade, com atalho para retomá-los. */
  renderParked(svc, run) {
    const parked = Timing.parkedList(run, svc);
    $('#op-parked').hidden = parked.length === 0;
    const key = parked.map((p) => `${p.itemId}:${p.remainingMs}`).join();
    if (key === this.parkedKey) return;
    this.parkedKey = key;
    $('#op-parked-list').replaceChildren(...parked.map((p) => {
      const it = svc.items[p.index];
      return h('li', { class: 'parked-item', style: { '--mc': it.color } },
        h('span', { class: 'parked-info' },
          h('strong', {}, it.title || it.kind),
          h('span', { class: 'meta' }, `faltam ${Timing.fmtTimer(p.remainingMs)}`)),
        h('button', { type: 'button', class: 'btn-primary', onclick: () => this.act((r, s, now) => Timing.gotoItem(r, s, p.index, now)) }, icon('play', 14), 'Retomar'),
        iconButton('close', `Dispensar “${it.title || it.kind}” (não vou retomar)`, () => this.act((r) => Timing.dropParked(r, p.itemId))));
    }));
  },

  renderNow(svc, run) {
    const it = svc.items[run.index], next = svc.items[run.index + 1];
    const kind = $('#now-kind');
    kind.textContent = it ? it.kind : '';
    kind.style.setProperty('--mc', it ? it.color : 'transparent');
    $('#now-pos').textContent = it ? `${run.index + 1} de ${svc.items.length}` : '';
    const title = $('#now-title'), titleText = it ? it.title || it.kind : 'Nenhum momento';
    if (title.textContent !== titleText) {
      const changedMoment = title.dataset.id !== (it ? it.id : '');
      title.textContent = titleText;
      title.dataset.id = it ? it.id : '';
      if (changedMoment && this.rendered) { replay(title, 'swap'); replay(kind, 'swap'); }
    }
    this.rendered = true;

    const clockBtn = $('#op-clock');
    clockBtn.setAttribute('aria-pressed', String(run.clockMode));
    clockBtn.replaceChildren(icon('clock', 18), h('span', {}, run.clockMode ? 'Hora atual no palco — voltar ao timer' : 'Mostrar a hora atual (pausa o timer)'));

    const play = $('#op-play');
    const label = run.running ? 'Pausar' : run.elapsedBase > 0 ? 'Continuar' : 'Iniciar';
    play.replaceChildren(icon(run.running ? 'pause' : 'play', 22), h('span', {}, label));
    const countdown = !it || !it.mode || it.mode === 'timer';
    play.disabled = !it || (!countdown && !run.clockMode);
    play.title = countdown ? 'Iniciar ou pausar (Espaço)' : 'Este momento não tem contagem';
    $('#op-prev').disabled = run.index <= 0;
    $('#op-next').disabled = !next;
    $('#op-reset').disabled = !it || !countdown;
    $$('#op-adjust button').forEach((b) => (b.disabled = !it || !countdown));
  },

  renderMessages(run) {
    const active = run.message ? run.message.text : '';
    const live = $('#op-msg-live');
    live.hidden = !active;
    if (active) {
      live.replaceChildren(
        h('span', { class: 'msg-live-label' }, 'No palco'),
        h('strong', {}, active),
        h('button', { type: 'button', onclick: () => this.sendMessage('') }, 'Tirar do palco'));
    }
    const presets = App.data.messages.filter((m) => m.trim());
    $('#op-msgs').replaceChildren(...(presets.length
      ? presets.map((m) => h('button', {
        type: 'button', class: m === active ? 'is-active' : '', 'aria-pressed': String(m === active),
        onclick: () => this.sendMessage(m === active ? '' : m),
      }, m))
      : [h('p', { class: 'meta' }, 'Cadastre avisos prontos na tela Culto.')]));
  },

  /** Atualizações contínuas (4×/s): tempo, progresso e previsão. */
  tick() {
    const svc = App.service(), run = App.run, now = Date.now();
    const it = svc.items[run.index];
    const timeEl = $('#now-time');
    if (!it) {
      timeEl.textContent = '00:00'; timeEl.dataset.state = 'ok';
      $('#now-sub').textContent = ''; $('#op-meta').textContent = '';
      return;
    }
    const reading = Timing.readSnapshot({ ...App.lastSnapshot, clockMode: false, theme: App.theme() }, now);
    timeEl.textContent = reading.timer;
    timeEl.dataset.state = reading.state;
    timeEl.classList.toggle('is-text', reading.mode === 'text'); // texto livre usa letra menor e quebra linhas

    const total = Timing.durationMs(run, svc);
    const elapsed = Timing.elapsedMs(run, now);
    const next = svc.items[run.index + 1];
    const countdown = reading.mode === 'timer';
    const adj = run.adjMs ? ` (${run.adjMs > 0 ? '+' : '−'}${Timing.fmtDuration(Math.abs(run.adjMs) / 60000)})` : '';
    const after = next ? `depois: ${next.title || next.kind}` : 'último momento';
    $('#now-sub').textContent = countdown ? `${Timing.fmtTimer(elapsed).replace('-', '')} de ${Timing.fmtTimer(total)}${adj} · ${after}` : after;

    const row = $('#op-list .is-current');
    if (row) {
      row.querySelector('.rd-progress i').style.width = reading.pct * 100 + '%';
      const dur = row.querySelector('.rd-dur');
      if (countdown) dur.textContent = run.running || elapsed > 0 ? reading.timer : Timing.fmtDuration(it.minutes);
      dur.dataset.state = reading.state;
    }
    $('#op-meta').textContent = this.meta(svc, run, now);
  },

  meta(svc, run, now) {
    const totalMin = Timing.totalMinutes(svc.items);
    const parts = [`${svc.items.length} ${svc.items.length === 1 ? 'momento' : 'momentos'}`, Timing.fmtDuration(totalMin)];
    const start = Timing.parseHHMM(svc.start);
    if (start == null) return parts.join(' · ');
    const plannedEnd = start + totalMin;
    if (!Timing.hasStarted(run)) return [...parts, `das ${svc.start} às ${Timing.fmtHHMM(plannedEnd)}`].join(' · ');
    const end = new Date(Timing.forecastEnd(run, svc, now));
    const endMin = end.getHours() * 60 + end.getMinutes();
    let drift = endMin - plannedEnd;
    if (drift > 720) drift -= 1440; else if (drift < -720) drift += 1440; // culto que cruza a meia-noite
    const driftText = drift === 0 ? 'no horário' : drift > 0 ? `${drift} min atrasado` : `${-drift} min adiantado`;
    return [...parts, `término previsto ${Timing.fmtClock(end)} (${driftText})`].join(' · ');
  },
};
