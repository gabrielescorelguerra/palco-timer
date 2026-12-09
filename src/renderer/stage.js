/*
 * Renderizador do palco. Desenha um tema a partir de um snapshot e se atualiza
 * sozinho; é usado na janela do palco, no preview da tela Operar e no editor.
 *
 * Medidas de fonte, borda etc. usam a unidade --u = 1/1080 da altura do palco,
 * então o mesmo tema escala para qualquer tela.
 */
(function (global) {
  const { readSnapshot, variables, expandTemplate } = global.Timing;

  const FRAME_MS = 100; // o texto muda no máximo 1×/s; a barra é suavizada por transição CSS
  const ALIGN = { left: 'flex-start', center: 'center', right: 'flex-end' };
  const VALIGN = { top: 'flex-start', middle: 'center', bottom: 'flex-end' };

  const fontStack = (f) => `'${f}', 'Segoe UI', Arial, sans-serif`;
  const u = (n) => `calc(var(--u) * ${n || 0})`;
  const cssUrl = (src) => `url("${Media.url(src).replace(/["\\\n\r]/g, encodeURIComponent)}")`;
  const usesMessage = (c) => c.type === 'text' && /\{\{\s*message\s*\}\}/.test(c.text);
  // textos que mudam quando o momento muda (o relógio e o timer mudam o tempo todo e não animam)
  const usesMoment = (c) => c.type === 'text' && /\{\{\s*(title|kind|next|nextkind|note|service|index|total)\s*\}\}/.test(c.text);
  const ANIMATIONS = ['enter', 'pop', 'swap'];
  /** Reinicia uma animação CSS no elemento (remove, força o reflow e reaplica). */
  function play(el, name) {
    el.classList.remove(...ANIMATIONS);
    void el.offsetWidth;
    el.classList.add(name);
  }

  function create(root, { editor = false } = {}) {
    root.classList.add('stage');
    root.innerHTML = '<div class="st-bg"></div><div class="st-img"></div><div class="st-dim"></div><div class="st-moment"></div><div class="st-tint"></div><div class="st-comps"></div>';
    const layer = (name) => root.querySelector('.st-' + name);
    const bgEl = layer('bg'), imgEl = layer('img'), dimEl = layer('dim'), momentEl = layer('moment'), tintEl = layer('tint'), compsEl = layer('comps');

    const entries = new Map(); // id do componente → { el, inner, c, last, fitKey }
    let theme = null, snap = null, lastFrame = 0, momentColor = null, momentTimer = 0;
    let unit = 1;

    const invalidateFit = () => entries.forEach((e) => (e.fitKey = null));
    const ro = new ResizeObserver(() => {
      unit = root.clientHeight / 1080;
      root.style.setProperty('--u', unit + 'px');
      invalidateFit();
    });
    ro.observe(root);
    document.fonts.addEventListener('loadingdone', invalidateFit);

    function makeEntry(c) {
      const el = document.createElement('div');
      el.className = 'cmp cmp-' + c.type;
      const innerTag = { text: 'span', timer: 'span', progress: 'div', image: 'img' }[c.type];
      const inner = innerTag ? el.appendChild(document.createElement(innerTag)) : null;
      if (inner && c.type === 'image') inner.draggable = false;
      if (inner && innerTag === 'span') inner.className = 'inner';
      if (inner && c.type === 'progress') inner.className = 'fill';
      return { el, inner, c, last: {}, fitKey: null };
    }

    function applyStyle(en, c) {
      en.c = c; en.fitKey = null; en.last = {};
      const s = en.el.style;
      Object.assign(s, { left: c.x + '%', top: c.y + '%', width: c.w + '%', height: c.h + '%' });
      if (c.type === 'text' || c.type === 'timer') {
        Object.assign(s, {
          alignItems: VALIGN[c.valign], justifyContent: ALIGN[c.align],
          background: c.bgColor || 'transparent', borderRadius: u(c.radius), padding: `0 ${u(c.padX)}`,
        });
        Object.assign(en.inner.style, {
          fontFamily: fontStack(c.font), fontWeight: c.weight, textAlign: c.align,
          textTransform: c.upper ? 'uppercase' : 'none', fontStyle: c.italic ? 'italic' : 'normal',
          letterSpacing: u(c.spacing),
          textShadow: c.shadow ? `0 ${u(c.shadow * 0.5)} ${u(c.shadow * 3)} rgba(0,0,0,.55)` : 'none',
          whiteSpace: c.fit || c.type === 'timer' ? 'pre' : 'pre-wrap',
          maxWidth: c.fit ? 'none' : '100%',
          fontSize: c.fit ? '' : u(c.size),
        });
      } else if (c.type === 'progress') {
        Object.assign(s, { background: c.track, borderRadius: c.radius >= 50 ? '999px' : u(c.radius / 10) });
      } else if (c.type === 'image') {
        Object.assign(en.inner.style, { objectFit: c.fit, borderRadius: u(c.radius) });
        const shown = Media.url(c.src);
        if (en.inner.getAttribute('src') !== shown) shown ? en.inner.setAttribute('src', shown) : en.inner.removeAttribute('src');
        en.el.classList.toggle('is-empty', editor && !c.src);
      } else if (c.type === 'shape') {
        Object.assign(s, { borderRadius: u(c.radius), border: c.borderWidth ? `${u(c.borderWidth)} solid ${c.borderColor}` : 'none' });
      }
    }

    function applyBackground() {
      const b = theme.bg;
      bgEl.style.background = b.gradient ? `linear-gradient(${b.angle}deg, ${b.color}, ${b.color2})` : b.color;
      imgEl.style.background = b.image ? `${cssUrl(b.image)} center / ${b.imageFit} no-repeat` : 'none';
      dimEl.style.background = `rgba(0,0,0,${b.dim / 100})`;
      tintEl.style.background = theme.overColor;
    }

    function setTheme(t) {
      theme = t;
      if (!t) return;
      applyBackground();
      const seen = new Set();
      t.components.forEach((c, i) => {
        seen.add(c.id);
        let en = entries.get(c.id);
        if (en && en.c.type !== c.type) { en.el.remove(); en = null; }
        if (!en) { en = makeEntry(c); entries.set(c.id, en); }
        applyStyle(en, c);
        if (compsEl.children[i] !== en.el) compsEl.insertBefore(en.el, compsEl.children[i] || null);
      });
      for (const [id, en] of entries) if (!seen.has(id)) { en.el.remove(); entries.delete(id); }
      lastFrame = 0;
    }

    /** Maior fonte que cabe na caixa (uma linha por quebra explícita). */
    function fit(en, text) {
      const c = en.c;
      const W = en.el.clientWidth - 2 * c.padX * unit, H = en.el.clientHeight;
      // no timer mede com dígitos neutros, para a fonte não "pulsar" a cada segundo
      const probe = c.type === 'timer' ? text.replace(/\d/g, '0') : text;
      const key = `${probe}|${W}|${H}|${c.font}|${c.weight}|${c.spacing}|${c.upper}`;
      if (en.fitKey === key || W <= 0 || H <= 0) return;
      en.fitKey = key;
      const lines = Math.max(1, text.split('\n').length);
      let size = H / (lines * 1.1);
      en.inner.style.fontSize = size + 'px';
      if (probe !== text) en.inner.textContent = probe;
      const width = en.inner.getBoundingClientRect().width;
      if (probe !== text) en.inner.textContent = text;
      if (width > W) size *= W / width;
      en.inner.style.fontSize = Math.max(4, size * 0.98) + 'px';
    }

    function isVisible(c, reading, vars, hasEmptyVar) {
      if (c.type === 'text' && c.hideEmpty && hasEmptyVar) return false;
      switch (c.showWhen) {
        case 'warn': return reading.state !== 'ok';
        case 'over': return reading.state === 'over';
        case 'message': return !!vars.message;
        case 'running': return !!(snap && snap.running);
        default: return true;
      }
    }

    function draw(now) {
      const reading = readSnapshot(snap && { ...snap, theme }, now);
      const vars = variables(snap, reading, now);
      const blinkOn = Math.floor(now / 500) % 2 === 0;
      const stateColor = (base) => (reading.state === 'over' ? theme.overColor : reading.state === 'warn' ? theme.warnColor : base);
      const mc = snap && snap.item ? snap.item.color : null;

      // o brilho do fundo troca de cor com um fade: apaga, muda a cor e acende de novo
      const glow = theme.bgItem && mc ? mc : '';
      if (glow !== momentColor) {
        const first = momentColor === null;
        momentColor = glow;
        clearTimeout(momentTimer);
        momentEl.style.opacity = 0;
        const apply = () => {
          momentEl.style.background = glow ? `radial-gradient(ellipse 90% 70% at 50% 105%, ${glow}, transparent 75%)` : 'none';
          momentEl.style.opacity = glow ? 0.5 : 0;
        };
        first ? apply() : (momentTimer = setTimeout(apply, 260));
      }
      tintEl.style.opacity = theme.tint && reading.state === 'over' ? (blinkOn ? 0.38 : 0.18) : 0;

      for (const en of entries.values()) {
        const c = en.c, last = en.last;
        let text = '', hasEmptyVar = false;
        if (c.type === 'text') ({ text, empty: hasEmptyVar } = expandTemplate(c.text, vars));
        else if (c.type === 'timer') text = reading.timer;
        if (c.type === 'text' && !text.trim()) hasEmptyVar = true;

        const visible = isVisible(c, reading, vars, hasEmptyVar);
        let opacity = c.opacity / 100;
        if (!visible) opacity = editor ? 0.14 : 0; // no editor o oculto continua selecionável
        else if (c.type === 'timer' && c.blink && reading.state === 'over' && !reading.plain && !blinkOn) opacity *= 0.15;
        if (last.opacity !== opacity) { en.el.style.opacity = opacity; last.opacity = opacity; }
        if (!visible && !editor) continue;

        const base = c.itemColor && mc ? mc : c.color;
        if (c.type === 'text' || c.type === 'timer') {
          // hora atual e texto não são contagem: as cores de atenção/estouro não se aplicam
          const col = c.type === 'timer' && c.stateColors && !reading.plain ? stateColor(base) : base;
          if (last.color !== col) { en.inner.style.color = col; last.color = col; }
          if (last.text !== text) {
            const before = last.text;
            en.inner.textContent = text;
            last.text = text;
            if (before !== undefined && text) {
              if (usesMessage(c)) play(en.el, before ? 'pop' : 'enter');   // aviso novo entra; aviso trocado dá um toque
              else if (usesMoment(c) && before) play(en.el, 'swap');        // título/tipo/próximo mudam de momento
            }
          }
          if (c.fit) fit(en, text);
        } else if (c.type === 'shape') {
          if (last.color !== base) { en.el.style.background = base; last.color = base; }
        } else if (c.type === 'progress') {
          const pct = c.mode === 'elapsed' ? reading.pct : 1 - reading.pct;
          const col = c.stateColors ? stateColor(base) : base;
          if (last.pct !== pct) {
            // avanço normal acompanha o relógio; salto grande (trocou de momento) anima com suavidade
            const jump = last.pct !== undefined && Math.abs(pct - last.pct) > 0.04;
            en.inner.style.transition = jump ? 'width .7s cubic-bezier(.2,.8,.2,1), background-color .35s' : '';
            en.inner.style.width = pct * 100 + '%';
            last.pct = pct;
          }
          if (last.color !== col) { en.inner.style.background = col; last.color = col; }
        }
      }
    }

    function loop(now) {
      requestAnimationFrame(loop);
      // não desenha quando escondido (aba inativa) nem mais que ~10×/s
      if (!theme || root.clientHeight === 0 || now - lastFrame < FRAME_MS) return;
      lastFrame = now;
      try { draw(Date.now()); } catch (err) { console.error('Falha ao desenhar o palco', err); }
      if (!root.classList.contains('ready')) requestAnimationFrame(() => root.classList.add('ready'));
    }
    requestAnimationFrame(loop);

    return {
      setTheme,
      setSnapshot(s) { snap = s; lastFrame = 0; },
    };
  }

  global.Stage = { create };
})(window);
