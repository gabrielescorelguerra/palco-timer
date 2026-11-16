// Motor de renderização do "palco": usado na janela do timer, no preview e no editor de temas.
// Tamanhos de fonte etc. são em "u" = 1/1080 da altura do palco, então o tema escala em qualquer tela.
(function (global) {
  const pad = (n) => String(n).padStart(2, '0');

  function fmt(ms) {
    const neg = ms < 0;
    const sec = neg ? Math.floor(-ms / 1000) : Math.ceil(ms / 1000);
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    const body = h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
    return (neg && sec > 0 ? '-' : '') + body;
  }
  const clock = (d) => pad(d.getHours()) + ':' + pad(d.getMinutes());

  const fam = (f) => (/,/.test(f || '') ? f : `'${f || 'Inter'}', 'Segoe UI', Arial, sans-serif`);

  function compute(s, theme, now) {
    if (!s || !s.item) return { idle: true, remaining: 0, elapsed: 0, duration: 0, state: 'ok', timer: '00:00', pct: 0 };
    const elapsed = s.elapsedBase + (s.running ? now - s.anchor : 0);
    const remaining = s.durationMs - elapsed;
    const warn = ((theme && theme.warnSeconds) ?? 60) * 1000;
    const state = remaining < 0 ? 'over' : remaining <= warn && (s.running || elapsed > 0) ? 'warn' : 'ok';
    return {
      idle: false, remaining, elapsed, duration: s.durationMs, state, timer: fmt(remaining),
      pct: s.durationMs > 0 ? Math.min(1, Math.max(0, elapsed / s.durationMs)) : 0,
    };
  }

  function variables(s, c, now) {
    const d = new Date(now);
    const end = new Date(now + Math.max(c.remaining, 0) + ((s && s.afterMs) || 0));
    return {
      timer: c.timer,
      title: s?.item?.title || '',
      kind: s?.item?.kind || '',
      note: s?.item?.note || '',
      next: s?.next?.title || '',
      nextkind: s?.next?.kind || '',
      service: s?.serviceName || '',
      clock: clock(d),
      index: s?.item ? String(s.index + 1) : '',
      total: s?.item ? String(s.total) : '',
      end: s?.item ? clock(end) : '',
      message: s?.message?.text || '',
    };
  }

  function expand(text, vars) {
    let empty = false;
    const str = String(text || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (_m, k) => {
      const v = vars[k];
      if (v === undefined) return '';
      if (v === '') empty = true;
      return v;
    });
    return { str, empty };
  }

  function create(root, opts = {}) {
    root.classList.add('stage');
    root.innerHTML = '<div class="st-bg"></div><div class="st-img"></div><div class="st-dim"></div><div class="st-moment"></div><div class="st-tint"></div><div class="st-comps"></div>';
    const q = (c) => root.querySelector(c);
    const bgEl = q('.st-bg'), imgEl = q('.st-img'), dimEl = q('.st-dim'), momEl = q('.st-moment'), tintEl = q('.st-tint'), compsEl = q('.st-comps');
    const entries = new Map();
    let theme = null, snap = null, raf = 0, dead = false, mkeyState = null;

    const u = () => root.clientHeight / 1080;
    const resize = () => { root.style.setProperty('--u', u() + 'px'); entries.forEach((e) => (e.fitKey = null)); };
    const ro = new ResizeObserver(resize);
    ro.observe(root);
    resize();
    if (document.fonts) {
      document.fonts.addEventListener?.('loadingdone', () => entries.forEach((e) => (e.fitKey = null)));
      document.fonts.ready.then(() => entries.forEach((e) => (e.fitKey = null)));
    }

    function makeEntry(c) {
      const el = document.createElement('div');
      el.className = 'cmp cmp-' + c.type;
      let inner = null;
      if (c.type === 'text' || c.type === 'timer') { inner = document.createElement('span'); inner.className = 'inner'; }
      else if (c.type === 'progress') { inner = document.createElement('div'); inner.className = 'fill'; }
      else if (c.type === 'image') { inner = document.createElement('img'); inner.draggable = false; }
      if (inner) el.appendChild(inner);
      return { el, inner, c, type: c.type, last: {}, fitKey: null };
    }

    const calc = (v, n) => `calc(var(--u) * ${n || 0})`;

    function applyStyle(en, c) {
      en.c = c; en.fitKey = null; en.last = {};
      const s = en.el.style;
      s.left = c.x + '%'; s.top = c.y + '%'; s.width = c.w + '%'; s.height = c.h + '%';
      const inner = en.inner;
      if (c.type === 'text' || c.type === 'timer') {
        s.display = 'flex';
        s.alignItems = { top: 'flex-start', middle: 'center', bottom: 'flex-end' }[c.valign || 'middle'];
        s.justifyContent = { left: 'flex-start', center: 'center', right: 'flex-end' }[c.align || 'center'];
        s.boxSizing = 'border-box';
        s.background = c.bgColor || 'transparent';
        s.borderRadius = calc(0, c.radius);
        s.padding = `0 ${calc(0, c.padX)}`;
        const is = inner.style;
        is.fontFamily = fam(c.font); is.fontWeight = c.weight || 700;
        is.textAlign = c.align || 'center';
        is.textTransform = c.upper ? 'uppercase' : 'none';
        is.fontStyle = c.italic ? 'italic' : 'normal';
        is.letterSpacing = calc(0, c.spacing);
        is.textShadow = c.shadow ? `0 ${calc(0, c.shadow * 0.5)} ${calc(0, c.shadow * 3)} rgba(0,0,0,.55)` : 'none';
        is.whiteSpace = c.fit || c.type === 'timer' ? 'pre' : 'pre-wrap';
        is.maxWidth = c.fit ? 'none' : '100%';
        is.lineHeight = '1.1';
        is.fontSize = c.fit ? '' : calc(0, c.size);
        if (c.type === 'timer') is.fontVariantNumeric = 'tabular-nums';
      } else if (c.type === 'progress') {
        s.background = c.track; s.borderRadius = calc(0, (c.radius || 0) / 10); s.overflow = 'hidden';
        if (c.radius >= 50) s.borderRadius = '999px';
      } else if (c.type === 'image') {
        inner.style.cssText = `width:100%;height:100%;object-fit:${c.fit || 'contain'};border-radius:${calc(0, c.radius)};display:block`;
        if (inner.getAttribute('src') !== c.src) { if (c.src) inner.setAttribute('src', c.src); else inner.removeAttribute('src'); }
        s.border = !c.src && opts.editor ? '2px dashed rgba(255,255,255,.4)' : 'none';
      } else if (c.type === 'shape') {
        s.background = c.color; s.borderRadius = calc(0, c.radius);
        s.border = c.borderWidth ? `${calc(0, c.borderWidth)} solid ${c.borderColor}` : 'none'; s.boxSizing = 'border-box';
      }
    }

    function applyBackground() {
      const b = theme.bg || {};
      bgEl.style.background = b.gradient ? `linear-gradient(${b.angle ?? 160}deg, ${b.color}, ${b.color2})` : b.color;
      imgEl.style.cssText = b.image ? `background:url("${b.image}") center/${b.imageFit || 'cover'} no-repeat` : '';
      dimEl.style.background = `rgba(0,0,0,${(b.dim || 0) / 100})`;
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
        if (en && en.type !== c.type) { en.el.remove(); entries.delete(c.id); en = null; }
        if (!en) { en = makeEntry(c); entries.set(c.id, en); }
        applyStyle(en, c);
        if (compsEl.children[i] !== en.el) compsEl.insertBefore(en.el, compsEl.children[i] || null);
      });
      for (const [id, en] of entries) if (!seen.has(id)) { en.el.remove(); entries.delete(id); }
    }

    function fit(en, str, W, H) {
      const c = en.c;
      const norm = c.type === 'timer' ? str.replace(/\d/g, '0') : str;
      const key = [norm, W, H, c.font, c.weight, c.spacing, c.upper, u()].join('|');
      if (en.fitKey === key) return;
      en.fitKey = key;
      const lines = Math.max(1, str.split('\n').length);
      let fs = H / (lines * 1.1);
      const is = en.inner.style;
      is.fontSize = fs + 'px';
      if (c.type === 'timer') en.inner.textContent = norm;
      const r = en.inner.getBoundingClientRect();
      if (c.type === 'timer') en.inner.textContent = str;
      if (r.width > W && r.width > 0) fs *= W / r.width;
      is.fontSize = Math.max(4, fs * 0.98) + 'px';
    }

    function tick(now) {
      if (!theme) return;
      const c = compute(snap, theme, now);
      const vars = variables(snap, c, now);
      const pulse = Math.floor(now / 500) % 2 === 0;
      const stateColor = (def) => (c.state === 'over' ? theme.overColor : c.state === 'warn' ? theme.warnColor : def);

      const mc = snap && snap.item && snap.item.color;
      const mkey = theme.bgItem && mc ? mc : '';
      if (mkeyState !== mkey) { mkeyState = mkey; momEl.style.background = mkey ? `radial-gradient(ellipse 90% 70% at 50% 105%, ${mkey}, transparent 75%)` : 'none'; momEl.style.opacity = mkey ? 0.5 : 0; }
      tintEl.style.opacity = theme.tint && c.state === 'over' ? (pulse ? 0.38 : 0.18) : 0;

      entries.forEach((en) => {
        const cp = en.c, el = en.el, last = en.last;
        let visible = true, str = '';
        if (cp.type === 'text') {
          const r = expand(cp.text, vars);
          str = r.str;
          if (cp.hideEmpty && (r.empty || !str.trim())) visible = false;
        } else if (cp.type === 'timer') str = c.timer;
        const sw = cp.showWhen || 'always';
        if (sw === 'warn' && c.state === 'ok') visible = false;
        if (sw === 'over' && c.state !== 'over') visible = false;
        if (sw === 'message' && !vars.message) visible = false;
        if (sw === 'running' && !(snap && snap.running)) visible = false;

        let op = (cp.opacity ?? 100) / 100;
        if (!visible) op = opts.editor ? 0.14 : 0;
        else if (cp.type === 'timer' && cp.blink && c.state === 'over' && !pulse) op *= 0.15;
        if (last.op !== op) { el.style.opacity = op; last.op = op; }
        if (!visible && !opts.editor) return;

        if (cp.type === 'text' || cp.type === 'timer') {
          const base = cp.itemColor && mc ? mc : cp.color;
          const col = cp.type === 'timer' && cp.stateColors ? stateColor(base) : base;
          if (last.col !== col) { en.inner.style.color = col; last.col = col; }
          if (last.str !== str) {
            en.inner.textContent = str; last.str = str;
            if (cp.type === 'text' && /\{\{\s*message/.test(cp.text) && str) { el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); }
          }
          if (cp.fit) {
            const pad = parseFloat(getComputedStyle(el).paddingLeft) * 2 || 0;
            fit(en, str, Math.max(10, el.clientWidth - pad), el.clientHeight);
          }
        } else if (cp.type === 'shape') {
          const col = cp.itemColor && mc ? mc : cp.color;
          if (last.col !== col) { el.style.background = col; last.col = col; }
        } else if (cp.type === 'progress') {
          const p = cp.mode === 'elapsed' ? c.pct : 1 - c.pct;
          const base = cp.itemColor && mc ? mc : cp.color;
          const col = cp.stateColors ? stateColor(base) : base;
          const key = p + col;
          if (last.key !== key) { en.inner.style.cssText = `width:${p * 100}%;height:100%;background:${col};border-radius:inherit`; last.key = key; }
        }
      });
    }

    function loop() {
      if (dead) return;
      try { tick(Date.now()); } catch (e) { console.error(e); }
      raf = requestAnimationFrame(loop);
    }
    raf = requestAnimationFrame(loop);

    return {
      root, setTheme, setSnap: (s) => { snap = s; },
      refit: () => entries.forEach((e) => (e.fitKey = null)),
      destroy: () => { dead = true; cancelAnimationFrame(raf); ro.disconnect(); },
    };
  }

  global.Stage = { create, fmt, compute, variables };
})(window);
