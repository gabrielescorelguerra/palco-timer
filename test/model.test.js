const test = require('node:test');
const assert = require('node:assert/strict');
const Model = require('../src/shared/model');

test('dados padrão já estão normalizados', () => {
  const d = Model.defaultData();
  assert.deepEqual(Model.normalizeData(JSON.parse(JSON.stringify(d))), d);
  assert.equal(d.services[0].themeId, d.themes[0].id);
});

test('entrada inválida vira dados padrão em vez de quebrar', () => {
  for (const raw of [null, 42, 'x', [], { services: 'nope', themes: {} }]) {
    const d = Model.normalizeData(raw);
    assert.ok(d.themes.length >= 1);
    assert.ok(d.services.length >= 1);
    assert.ok(d.services.some((s) => s.id === d.currentServiceId));
  }
});

test('itens: limites, cor por tipo e itens inválidos descartados', () => {
  const s = Model.normalizeService({ name: 'X', start: '25:99', items: [
    { kind: 'Palavra', title: 'Pregação', minutes: -3 },
    { kind: 'Louvor', minutes: 9999, color: 'red;}' },
    'lixo', null,
  ] }, ['t1']);
  assert.equal(s.start, '');
  assert.equal(s.themeId, 't1');
  assert.equal(s.items.length, 2);
  assert.equal(s.items[0].minutes, 0);
  assert.equal(s.items[0].color, Model.kindColor('Palavra'));
  assert.equal(s.items[1].minutes, 600);
  assert.equal(s.items[1].color, Model.kindColor('Louvor'));
});

test('ids duplicados são refeitos', () => {
  const s = Model.normalizeService({ items: [{ id: 'a' }, { id: 'a' }] }, ['t']);
  assert.notEqual(s.items[0].id, s.items[1].id);
});

test('componentes: tipo desconhecido é descartado e campos são validados', () => {
  const t = Model.normalizeTheme({ components: [
    { type: 'script', src: 'x' },
    { type: 'text', color: 'javascript:alert(1)', font: "Evil'; }", weight: 123, x: 9999, text: 'Oi' },
    { type: 'progress', track: '#ffffff22' },
  ] });
  assert.equal(t.components.length, 2);
  const [text, bar] = t.components;
  assert.equal(text.color, '#ffffff');
  assert.equal(text.font, 'Montserrat');
  assert.equal(text.weight, 700);
  assert.equal(text.x, 150);
  assert.equal(text.text, 'Oi');
  assert.equal(bar.track, '#ffffff22');
});

test('imagens: aceita locais e embutidas, recusa endereços de rede', () => {
  assert.equal(Model.imageSrc('assets/logo.png'), 'assets/logo.png');
  assert.equal(Model.imageSrc('assets/../../etc/passwd'), '');
  assert.equal(Model.imageSrc('file:///C:/Users/Ana%20Paula/media/a.png'), 'file:///C:/Users/Ana%20Paula/media/a.png');
  assert.equal(Model.imageSrc('data:image/png;base64,iVBORw0KGgo='), 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(Model.imageSrc('https://exemplo.com/rastreio.png'), '');
  assert.equal(Model.imageSrc('data:text/html;base64,PHNjcmlwdD4='), '');
});

test('faixa de texto aceita "sem cor"', () => {
  const c = Model.createComponent('text', { bgColor: '' });
  assert.equal(c.bgColor, '');
  assert.equal(Model.createComponent('text', { bgColor: 'nope' }).bgColor, '');
});

test('tema sem componentes válidos continua utilizável', () => {
  const t = Model.normalizeTheme({ name: '', bg: 'x' });
  assert.equal(t.name, 'Tema');
  assert.deepEqual(t.components, []);
  assert.equal(t.bg.imageFit, 'cover');
});

test('estado do culto em andamento é validado', () => {
  assert.equal(Model.normalizeRun('x'), null);
  const r = Model.normalizeRun({ running: 'yes', elapsedBase: -5, message: { text: '' } });
  assert.equal(r.running, false);
  assert.equal(r.elapsedBase, 0);
  assert.equal(r.message, null);
});

test('momentos em espera do culto salvo são validados', () => {
  const r = Model.normalizeRun({ parked: [{ itemId: 'a', elapsedMs: 5000, adjMs: 0 }, { itemId: '' }, 'lixo', { itemId: 'b', elapsedMs: -9 }] });
  assert.deepEqual(r.parked, [{ itemId: 'a', elapsedMs: 5000, adjMs: 0 }, { itemId: 'b', elapsedMs: 0, adjMs: 0 }]);
  assert.deepEqual(Model.normalizeRun({}).parked, []);
});

test('tutorial: começa como não visto e só aceita booleano', () => {
  assert.equal(Model.defaultData().tutorialSeen, false);
  assert.equal(Model.normalizeData({ tutorialSeen: true }).tutorialSeen, true);
  assert.equal(Model.normalizeData({ tutorialSeen: 'sim' }).tutorialSeen, false);
});

test('modo relógio e retomada do culto salvo são validados', () => {
  const r = Model.normalizeRun({ clockMode: true, resumeOnClock: true });
  assert.deepEqual([r.clockMode, r.resumeOnClock], [true, true]);
  const bad = Model.normalizeRun({ clockMode: 'sim', resumeOnClock: 1 });
  assert.deepEqual([bad.clockMode, bad.resumeOnClock], [false, false]);
});

test('tipos de momento: o modo vem sempre do tipo e o texto é limitado', () => {
  assert.equal(Model.modeOf('Louvor'), 'timer');
  assert.equal(Model.modeOf('Relógio'), 'clock');
  assert.equal(Model.modeOf('Nomes'), 'text');
  assert.equal(Model.modeOf('Algo inventado'), 'timer');
  const it = Model.normalizeItem({ kind: 'Nomes', mode: 'timer', text: 'x'.repeat(999), minutes: 0 });
  assert.equal(it.mode, 'text');            // não dá para "forçar" outro modo pelo arquivo
  assert.equal(it.text.length, 300);
  assert.equal(it.minutes, 0);
  assert.equal(Model.createItem('Relógio').mode, 'clock');
  assert.equal(Model.createItem('Relógio').minutes, 0);
  assert.equal(Model.createItem('Palavra').mode, 'timer');
});
