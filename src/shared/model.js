/*
 * Modelo de dados do Palco Timer: catálogos, valores padrão e normalização.
 *
 * Este é o único lugar que define a forma dos dados. Tudo que vem de fora
 * (arquivo salvo, JSON importado, o próprio renderer) passa por normalize*()
 * antes de ser usado ou gravado, então o resto do código pode confiar na forma.
 *
 * Carregado como módulo CommonJS no processo principal e como <script> no
 * renderer (expõe window.Model).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Model = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const SCHEMA_VERSION = 1;

  const KINDS = [
    { name: 'Louvor', minutes: 15, color: '#7c8cff' },
    { name: 'Oração', minutes: 3, color: '#5ad1c0' },
    { name: 'Avisos', minutes: 5, color: '#ffc94d' },
    { name: 'Oferta', minutes: 5, color: '#6ee787' },
    { name: 'Palavra', minutes: 40, color: '#ff8a5c' },
    { name: 'Ceia', minutes: 10, color: '#d18cff' },
    { name: 'Vídeo', minutes: 3, color: '#5cc8ff' },
    { name: 'Outro', minutes: 5, color: '#9aa0c8' },
    // Momentos sem contagem regressiva: o palco mostra outra coisa no lugar do timer.
    { name: 'Relógio', minutes: 0, color: '#4dd0e1', mode: 'clock' },   // hora atual
    { name: 'Nomes', minutes: 0, color: '#f48fb1', mode: 'text' },      // um texto livre (nomes, versículo…)
  ];
  const MODE_LABELS = { timer: 'Timer', clock: 'Relógio', text: 'Texto' };
  const FALLBACK_COLOR = '#9aa0c8';

  const FONTS = ['Montserrat', 'Inter', 'Oswald', 'Bebas Neue', 'Orbitron', 'Playfair Display', 'Arial', 'Georgia', 'Impact', 'Verdana', 'Trebuchet MS', 'Courier New', 'Segoe UI'];

  const UI_THEMES = [
    { id: 'noturno', name: 'Noturno' },
    { id: 'grafite', name: 'Grafite' },
    { id: 'preto', name: 'Preto' },
    { id: 'verbo', name: 'Verbo da Vida' },
    { id: 'claro', name: 'Claro' },
    { id: 'claro-quente', name: 'Claro quente' },
  ];

  const DEFAULT_MESSAGES = ['Falta 1 minuto', 'Encerrar', 'Acelerar', 'Pode descer'];

  // ---------- utilitários ----------
  function uid() {
    const b = new Uint8Array(6);
    (globalThis.crypto || require('crypto').webcrypto).getRandomValues(b);
    return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  }

  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const str = (v, max, def = '') => (typeof v === 'string' ? v.slice(0, max) : def);
  const num = (v, min, max, def) => {
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
  };
  const oneOf = (v, list, def) => (list.includes(v) ? v : def);
  const COLOR_RE = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
  const color = (v, def) => (typeof v === 'string' && COLOR_RE.test(v) ? v.toLowerCase() : def);
  const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

  /**
   * Fontes de imagem aceitas: arquivos do próprio app (assets/…), arquivos
   * locais (file:) e imagens embutidas (data:image/…). URLs de rede são
   * recusadas para que um tema importado não faça requisições externas.
   */
  function imageSrc(v) {
    if (typeof v !== 'string' || !v) return '';
    if (/^assets\/[\w./-]+$/.test(v) && !v.includes('..')) return v;
    if (/^file:\/\/\S+$/i.test(v)) return v;
    if (/^data:image\/(png|jpe?g|webp|gif|svg\+xml);base64,[a-z0-9+/=]+$/i.test(v)) return v;
    return '';
  }

  /** Como o momento aparece no palco: 'timer' (contagem), 'clock' (hora atual) ou 'text' (texto livre). */
  const modeOf = (kind) => (KINDS.find((k) => k.name === kind) || {}).mode || 'timer';
  const kindColor = (kind) => (KINDS.find((k) => k.name === kind) || {}).color || FALLBACK_COLOR;

  // ---------- componentes de tema ----------
  // Cada chave do padrão define o tipo aceito; RANGES/ENUMS/COLORS refinam.
  const COMPONENT_DEFAULTS = {
    text: { text: 'Texto', font: 'Montserrat', weight: 700, size: 48, fit: false, color: '#ffffff', align: 'center', valign: 'middle', upper: false, italic: false, spacing: 0, shadow: 0, bgColor: '', radius: 0, padX: 0, hideEmpty: false, itemColor: false },
    timer: { font: 'Oswald', weight: 700, size: 200, fit: true, color: '#ffffff', align: 'center', valign: 'middle', shadow: 4, stateColors: true, itemColor: false, blink: false },
    progress: { color: '#7c8cff', track: '#ffffff22', radius: 100, mode: 'remaining', stateColors: true, itemColor: false },
    image: { src: '', fit: 'contain', radius: 0 },
    shape: { color: '#000000', radius: 0, borderColor: '#ffffff', borderWidth: 0, itemColor: false },
  };
  const COMPONENT_BOX = {
    text: { x: 30, y: 40, w: 40, h: 10 },
    timer: { x: 5, y: 30, w: 90, h: 40 },
    progress: { x: 10, y: 80, w: 80, h: 2 },
    image: { x: 40, y: 35, w: 20, h: 30 },
    shape: { x: 30, y: 30, w: 40, h: 40 },
  };
  const COMPONENT_NAMES = { text: 'Texto', timer: 'Timer', progress: 'Barra de progresso', image: 'Imagem', shape: 'Forma' };
  const COMPONENT_TYPES = Object.keys(COMPONENT_DEFAULTS);

  const RANGES = {
    x: [-50, 150], y: [-50, 150], w: [0.5, 200], h: [0.5, 200], opacity: [0, 100],
    size: [4, 1000], shadow: [0, 10], spacing: [0, 50], radius: [0, 500], padX: [0, 500], borderWidth: [0, 100],
  };
  const ENUMS = {
    weight: [400, 700, 900], align: ['left', 'center', 'right'], valign: ['top', 'middle', 'bottom'],
    mode: ['remaining', 'elapsed'], fit_image: ['contain', 'cover', 'fill'], font: FONTS,
    showWhen: ['always', 'warn', 'over', 'message', 'running'],
  };
  const OPTIONAL_COLORS = new Set(['bgColor']);
  const COLOR_KEYS = new Set(['color', 'track', 'borderColor', 'bgColor']);

  function createComponent(type, overrides = {}) {
    return normalizeComponent({ type, ...overrides });
  }

  function normalizeComponent(raw) {
    if (!isObj(raw) || !COMPONENT_TYPES.includes(raw.type)) return null;
    const type = raw.type;
    const defs = { ...COMPONENT_BOX[type], ...COMPONENT_DEFAULTS[type], opacity: 100, showWhen: 'always' };
    const c = { id: str(raw.id, 40) || uid(), type, name: str(raw.name, 60) || COMPONENT_NAMES[type] };
    for (const [k, def] of Object.entries(defs)) {
      const v = raw[k];
      const en = ENUMS[k === 'fit' && type === 'image' ? 'fit_image' : k];
      if (en) c[k] = oneOf(v, en, def);
      else if (COLOR_KEYS.has(k)) c[k] = OPTIONAL_COLORS.has(k) && v === '' ? '' : color(v, def);
      else if (k === 'src') c[k] = imageSrc(v);
      else if (typeof def === 'number') c[k] = num(v, ...(RANGES[k] || [0, 1e6]), def);
      else if (typeof def === 'boolean') c[k] = typeof v === 'boolean' ? v : def;
      else c[k] = str(v, 500, def);
    }
    return c;
  }

  // ---------- temas ----------
  const THEME_DEFAULTS = {
    name: 'Tema', warnSeconds: 60, warnColor: '#ffc94d', overColor: '#ff5d5d', tint: false, bgItem: false,
    bg: { color: '#101223', color2: '#101223', gradient: false, angle: 160, image: '', imageFit: 'cover', dim: 0 },
  };

  function normalizeTheme(raw) {
    if (!isObj(raw)) return null;
    const d = THEME_DEFAULTS, b = isObj(raw.bg) ? raw.bg : {};
    const ids = new Set();
    const components = (Array.isArray(raw.components) ? raw.components : [])
      .slice(0, 100)
      .map(normalizeComponent)
      .filter(Boolean)
      .map((c) => { if (ids.has(c.id)) c.id = uid(); ids.add(c.id); return c; });
    return {
      id: str(raw.id, 40) || uid(),
      name: str(raw.name, 60) || d.name,
      warnSeconds: num(raw.warnSeconds, 0, 3600, d.warnSeconds),
      warnColor: color(raw.warnColor, d.warnColor),
      overColor: color(raw.overColor, d.overColor),
      tint: typeof raw.tint === 'boolean' ? raw.tint : d.tint,
      bgItem: typeof raw.bgItem === 'boolean' ? raw.bgItem : d.bgItem,
      bg: {
        color: color(b.color, d.bg.color),
        color2: color(b.color2, d.bg.color2),
        gradient: typeof b.gradient === 'boolean' ? b.gradient : d.bg.gradient,
        angle: num(b.angle, 0, 360, d.bg.angle),
        image: imageSrc(b.image),
        imageFit: oneOf(b.imageFit, ['cover', 'contain'], d.bg.imageFit),
        dim: num(b.dim, 0, 90, d.bg.dim),
      },
      components,
    };
  }

  const C = createComponent;
  function themePresets() {
    return [
      {
        name: 'Verbo da Vida', warnColor: '#ffc94d', overColor: '#ff5d5d', tint: true, bgItem: true,
        bg: { color: '#0b1026', color2: '#241660', gradient: true, angle: 160 },
        components: [
          C('image', { name: 'Logo', src: 'assets/logo.png', x: 3, y: 4, w: 5.6, h: 10 }),
          C('text', { name: 'Culto', text: '{{service}}', x: 9.5, y: 5.5, w: 50, h: 7, align: 'left', size: 40, color: '#cdd3ff', upper: true, spacing: 4 }),
          C('text', { name: 'Relógio', text: '{{clock}}', x: 78, y: 5.5, w: 19, h: 7, align: 'right', font: 'Oswald', weight: 400, size: 56, color: '#8d96d9' }),
          C('text', { name: 'Tipo', text: '{{kind}}', x: 5, y: 19, w: 90, h: 6, size: 38, color: '#8c9bff', itemColor: true, upper: true, spacing: 8, hideEmpty: true }),
          C('text', { name: 'Título', text: '{{title}}', x: 5, y: 25.5, w: 90, h: 13, fit: true, weight: 900 }),
          C('timer', { name: 'Timer', x: 5, y: 40, w: 90, h: 34 }),
          C('progress', { name: 'Progresso', x: 12, y: 77, w: 76, h: 1.8, itemColor: true }),
          C('text', { name: 'Próximo', text: 'Próximo: {{next}}', x: 5, y: 83, w: 90, h: 6, size: 42, weight: 400, color: '#aab2ff', hideEmpty: true }),
          C('text', { name: 'Mensagem', text: '{{message}}', x: 15, y: 90, w: 70, h: 8, fit: true, weight: 900, color: '#1a1300', bgColor: '#ffd75e', radius: 20, padX: 30, hideEmpty: true, upper: true }),
        ],
      },
      {
        name: 'Minimalista preto', warnColor: '#ffc94d', overColor: '#ff4d4d',
        bg: { color: '#000000', color2: '#000000' },
        components: [
          C('text', { name: 'Título', text: '{{title}}', x: 4, y: 3, w: 92, h: 10, fit: true, font: 'Inter', color: '#8a8a8a', align: 'left' }),
          C('timer', { name: 'Timer', x: 2, y: 16, w: 96, h: 66, font: 'Inter', weight: 900, shadow: 0 }),
          C('progress', { name: 'Progresso', x: 0, y: 97, w: 100, h: 3, radius: 0, itemColor: true }),
          C('text', { name: 'Próximo', text: 'Próximo: {{next}}', x: 4, y: 86, w: 60, h: 6, align: 'left', font: 'Inter', weight: 400, size: 40, color: '#8a8a8a', hideEmpty: true }),
          C('text', { name: 'Relógio', text: '{{clock}}', x: 70, y: 86, w: 26, h: 6, align: 'right', font: 'Inter', weight: 400, size: 40, color: '#8a8a8a' }),
          C('text', { name: 'Mensagem', text: '{{message}}', x: 4, y: 3, w: 92, h: 10, fit: true, font: 'Inter', weight: 900, color: '#000000', bgColor: '#ffd75e', radius: 12, hideEmpty: true, upper: true }),
        ],
      },
      {
        name: 'Claro', warnColor: '#e58a00', overColor: '#d62b2b',
        bg: { color: '#f5f6fb', color2: '#dfe3f5', gradient: true, angle: 180 },
        components: [
          C('text', { name: 'Culto', text: '{{service}}', x: 5, y: 5, w: 60, h: 6, align: 'left', size: 36, color: '#5560a8', upper: true, spacing: 4 }),
          C('text', { name: 'Relógio', text: '{{clock}}', x: 75, y: 5, w: 20, h: 6, align: 'right', font: 'Oswald', weight: 400, size: 50, color: '#5560a8' }),
          C('text', { name: 'Título', text: '{{title}}', x: 5, y: 17, w: 90, h: 13, fit: true, weight: 900, color: '#1b2250' }),
          C('timer', { name: 'Timer', x: 5, y: 33, w: 90, h: 42, color: '#1b2250', shadow: 0 }),
          C('progress', { name: 'Progresso', x: 10, y: 78, w: 80, h: 2, color: '#4b5bd6', track: '#1b225022', itemColor: true }),
          C('text', { name: 'Próximo', text: 'Próximo: {{next}}', x: 5, y: 84, w: 90, h: 6, size: 42, weight: 400, color: '#5560a8', hideEmpty: true }),
          C('text', { name: 'Mensagem', text: '{{message}}', x: 15, y: 91, w: 70, h: 7, fit: true, weight: 900, color: '#ffffff', bgColor: '#d62b2b', radius: 20, padX: 30, hideEmpty: true, upper: true }),
        ],
      },
    ].map(normalizeTheme);
  }

  function blankTheme() {
    return normalizeTheme({ name: 'Novo tema', components: [createComponent('timer')] });
  }

  // ---------- cultos ----------
  function normalizeItem(raw) {
    if (!isObj(raw)) return null;
    const kind = str(raw.kind, 30).trim() || 'Outro';
    return {
      id: str(raw.id, 40) || uid(),
      kind,
      mode: modeOf(kind), // sempre derivado do tipo, então nunca fica fora de sincronia
      title: str(raw.title, 120),
      text: str(raw.text, 300),
      minutes: Math.round(num(raw.minutes, 0, 600, 5) * 10) / 10,
      note: str(raw.note, 200),
      color: color(raw.color, kindColor(kind)),
    };
  }

  function createItem(kindName) {
    const k = KINDS.find((x) => x.name === kindName) || KINDS[KINDS.length - 1];
    return normalizeItem({ kind: k.name, title: k.name === 'Outro' ? '' : k.name, minutes: k.minutes });
  }

  function normalizeService(raw, themeIds) {
    if (!isObj(raw)) return null;
    const ids = new Set();
    const items = (Array.isArray(raw.items) ? raw.items : [])
      .slice(0, 200)
      .map(normalizeItem)
      .filter(Boolean)
      .map((it) => { if (ids.has(it.id)) it.id = uid(); ids.add(it.id); return it; });
    const start = typeof raw.start === 'string' && TIME_RE.test(raw.start) ? raw.start : '';
    const themeId = themeIds && themeIds.includes(raw.themeId) ? raw.themeId : (themeIds && themeIds[0]) || '';
    return { id: str(raw.id, 40) || uid(), name: str(raw.name, 80) || 'Culto', start, themeId, items };
  }

  function createService(name, themeId) {
    const template = [['Louvor', 'Louvor', 20], ['Oração', 'Oração de abertura', 3], ['Avisos', 'Avisos', 5], ['Oferta', 'Oferta', 5], ['Palavra', 'Palavra', 40], ['Louvor', 'Louvor final', 7]];
    return normalizeService({
      name, start: '19:30', themeId,
      items: template.map(([kind, title, minutes]) => ({ kind, title, minutes })),
    }, [themeId]);
  }

  // ---------- estado do culto em andamento ----------
  function normalizeRun(raw) {
    if (!isObj(raw)) return null;
    return {
      serviceId: str(raw.serviceId, 40),
      itemId: str(raw.itemId, 40),
      index: num(raw.index, 0, 1000, 0),
      running: raw.running === true,
      clockMode: raw.clockMode === true,
      resumeOnClock: raw.resumeOnClock === true,
      anchor: num(raw.anchor, 0, 1e15, 0),
      elapsedBase: num(raw.elapsedBase, 0, 1e9, 0),
      adjMs: num(raw.adjMs, -36e6, 36e6, 0),
      parked: (Array.isArray(raw.parked) ? raw.parked : []).filter(isObj).slice(0, 50).map((p) => ({
        itemId: str(p.itemId, 40), elapsedMs: num(p.elapsedMs, 0, 1e9, 0), adjMs: num(p.adjMs, -36e6, 36e6, 0),
      })).filter((p) => p.itemId),
      message: isObj(raw.message) && typeof raw.message.text === 'string' && raw.message.text
        ? { text: raw.message.text.slice(0, 120), id: num(raw.message.id, 0, 1e15, 0) } : null,
      savedAt: num(raw.savedAt, 0, 1e15, 0),
    };
  }

  // ---------- documento completo ----------
  function defaultData() {
    const themes = themePresets();
    const service = createService('Culto de Domingo', themes[0].id);
    return { version: SCHEMA_VERSION, ui: 'noturno', tutorialSeen: false, themes, services: [service], currentServiceId: service.id, messages: DEFAULT_MESSAGES.slice(), run: null };
  }

  function normalizeData(raw) {
    if (!isObj(raw)) return defaultData();
    const themeIdSet = new Set();
    let themes = (Array.isArray(raw.themes) ? raw.themes : []).map(normalizeTheme).filter(Boolean)
      .filter((t) => (themeIdSet.has(t.id) ? false : themeIdSet.add(t.id)));
    if (!themes.length) themes = themePresets();
    const themeIds = themes.map((t) => t.id);

    const svcIds = new Set();
    let services = (Array.isArray(raw.services) ? raw.services : []).map((s) => normalizeService(s, themeIds)).filter(Boolean)
      .map((s) => { if (svcIds.has(s.id)) s.id = uid(); svcIds.add(s.id); return s; });
    if (!services.length) services = [createService('Novo culto', themeIds[0])];

    const messages = (Array.isArray(raw.messages) ? raw.messages : DEFAULT_MESSAGES)
      .filter((m) => typeof m === 'string').map((m) => m.slice(0, 80)).slice(0, 40);

    return {
      version: SCHEMA_VERSION,
      ui: oneOf(raw.ui, UI_THEMES.map((u) => u.id), 'noturno'),
      tutorialSeen: raw.tutorialSeen === true,
      themes,
      services,
      currentServiceId: services.some((s) => s.id === raw.currentServiceId) ? raw.currentServiceId : services[0].id,
      messages,
      run: normalizeRun(raw.run),
    };
  }

  return {
    SCHEMA_VERSION, KINDS, FONTS, UI_THEMES, COMPONENT_TYPES, COMPONENT_NAMES,
    MODE_LABELS, uid, kindColor, modeOf, imageSrc,
    createComponent, normalizeComponent, normalizeTheme, themePresets, blankTheme,
    createItem, normalizeItem, normalizeService, createService, normalizeRun,
    defaultData, normalizeData,
  };
});
