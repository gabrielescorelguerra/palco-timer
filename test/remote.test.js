const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../src/shared/remote');
const T = require('../src/shared/timing');

const svc = {
  id: 's1', name: 'Culto', start: '19:30',
  items: [
    { id: 'a', kind: 'Louvor', title: 'Louvor', minutes: 20, note: 'n', color: '#111111' },
    { id: 'b', kind: 'Oração', title: '', minutes: 3, note: '', color: '#222222' },
    { id: 'c', kind: 'Palavra', title: 'Palavra', minutes: 40, note: '', color: '#333333' },
  ],
};
const MIN = 60000;

test('código: 6 letras sem I e O, sempre válido e variado', () => {
  const seen = new Set();
  for (let i = 0; i < 300; i++) {
    const c = R.newCode();
    assert.match(c, /^[A-HJ-NP-Z]{6}$/);
    assert.equal(R.normalizeCode(c), c);
    seen.add(c);
  }
  assert.ok(seen.size > 295);
});

test('código digitado de qualquer jeito é normalizado; inválido vira vazio', () => {
  assert.equal(R.normalizeCode('abc-def'), 'ABCDEF');
  assert.equal(R.normalizeCode(' k f m t q x '), 'KFMTQX');
  assert.equal(R.normalizeCode('ABCDE'), '');
  assert.equal(R.normalizeCode('ABCDEI'), '');   // I não existe no alfabeto
  assert.equal(R.normalizeCode('ABC123'), '');
  assert.equal(R.normalizeCode(null), '');
  assert.equal(R.formatCode('ABCDEF'), 'ABC-DEF');
});

test('endereço do site: exige https, aceita http só na rede local', () => {
  assert.equal(R.normalizeServerUrl('').url, '');
  assert.equal(R.normalizeServerUrl('timer.igreja.com.br').url, 'https://timer.igreja.com.br');
  assert.equal(R.normalizeServerUrl('https://timer.igreja.com.br/').url, 'https://timer.igreja.com.br');
  assert.equal(R.normalizeServerUrl('https://x.com/palco/').url, 'https://x.com/palco');
  assert.equal(R.normalizeServerUrl('http://192.168.0.10:8080').url, 'http://192.168.0.10:8080');
  assert.equal(R.normalizeServerUrl('http://localhost:3000').url, 'http://localhost:3000');
  assert.ok(R.normalizeServerUrl('http://timer.igreja.com.br').error);
  assert.ok(R.normalizeServerUrl('ftp://x.com').error);
  assert.ok(R.normalizeServerUrl('https://user:pass@x.com').error);
  assert.ok(R.normalizeServerUrl('https://').error);
});

test('endereços derivados', () => {
  assert.equal(R.toSocketUrl('https://x.com'), 'wss://x.com/ws');
  assert.equal(R.toSocketUrl('http://localhost:8080'), 'ws://localhost:8080/ws');
  assert.equal(R.buildRemoteUrl('https://x.com', 'ABCDEF'), 'https://x.com/?c=ABCDEF');
});

test('configuração: gera código e chave, e só liga com endereço válido', () => {
  const c = R.normalizeConfig(null);
  assert.equal(c.enabled, false);
  assert.match(c.code, /^[A-HJ-NP-Z]{6}$/);
  assert.match(c.key, /^[0-9a-f]{32}$/);
  assert.equal(R.normalizeConfig({ enabled: true }).enabled, false);
  const ok = R.normalizeConfig({ serverUrl: 'https://x.com', enabled: true, code: 'ABCDEF', key: c.key });
  assert.deepEqual([ok.enabled, ok.code, ok.key], [true, 'ABCDEF', c.key]);
  assert.notEqual(R.normalizeConfig({ code: 'xx', key: 'curta' }).key, 'curta');
});

test('comandos: só as ações previstas, com argumentos validados', () => {
  for (const cmd of ['toggle', 'next', 'prev', 'reset', 'clock', 'clearMessage']) assert.deepEqual(R.parseCommand({ cmd, extra: 1 }), { cmd });
  assert.deepEqual(R.parseCommand({ cmd: 'goto', itemId: 'abc' }), { cmd: 'goto', itemId: 'abc' });
  assert.equal(R.parseCommand({ cmd: 'goto' }), null);
  assert.equal(R.parseCommand({ cmd: 'goto', itemId: 'x'.repeat(41) }), null);
  assert.deepEqual(R.parseCommand({ cmd: 'adjust', minutes: -5 }), { cmd: 'adjust', minutes: -5 });
  assert.deepEqual(R.parseCommand({ cmd: 'service', serviceId: 'abc' }), { cmd: 'service', serviceId: 'abc' });
  assert.equal(R.parseCommand({ cmd: 'service' }), null);
  assert.equal(R.parseCommand({ cmd: 'service', serviceId: 42 }), null);
  assert.equal(R.parseCommand({ cmd: 'adjust', minutes: 600 }), null);   // só os passos oferecidos
  assert.equal(R.parseCommand({ cmd: 'adjust', minutes: '1' }), null);
  assert.deepEqual(R.parseCommand({ cmd: 'message', text: '  Oi  ' }), { cmd: 'message', text: 'Oi' });
  assert.equal(R.parseCommand({ cmd: 'message', text: '   ' }), null);
  assert.equal(R.parseCommand({ cmd: 'message', text: 'a'.repeat(500) }).text.length, R.MAX_MESSAGE);
  for (const bad of [null, 'toggle', 42, [], {}, { cmd: 7 }, { cmd: 'format-disk' }, { cmd: 'deleteService' }, { cmd: '__proto__' }]) assert.equal(R.parseCommand(bad), null);
});

test('aplicar comandos muda o culto como os botões do app', () => {
  let run = T.initialRun(svc);
  run = R.applyCommand(run, svc, { cmd: 'toggle' }, 0);
  assert.equal(run.running, true);
  run = R.applyCommand(run, svc, { cmd: 'goto', itemId: 'c' }, 12 * MIN);
  assert.equal(run.itemId, 'c');
  assert.deepEqual(T.parkedList(run, svc).map((p) => p.itemId), ['a']);   // louvor ficou em espera
  run = R.applyCommand(run, svc, { cmd: 'adjust', minutes: 5 }, 12 * MIN);
  assert.equal(T.durationMs(run, svc), 45 * MIN);
  run = R.applyCommand(run, svc, { cmd: 'message', text: 'Encerrar' }, 1);
  assert.equal(run.message.text, 'Encerrar');
  run = R.applyCommand(run, svc, { cmd: 'clearMessage' }, 2);
  assert.equal(run.message, null);
  run = R.applyCommand(run, svc, { cmd: 'clock' }, 2);
  assert.equal(run.clockMode, true);
  run = R.applyCommand(run, svc, { cmd: 'dropParked', itemId: 'a' }, 2);
  assert.deepEqual(run.parked, []);
});

test('comando para item que não existe é ignorado', () => {
  const run = T.initialRun(svc);
  assert.equal(R.applyCommand(run, svc, { cmd: 'goto', itemId: 'fantasma' }, 0), run);
  assert.equal(R.applyCommand(run, svc, { cmd: 'desconhecido' }, 0), run);
});

test('estado enviado ao celular traz tudo pronto para exibir', () => {
  let run = T.toggleRun(T.initialRun(svc), 0);
  run = T.gotoItem(run, svc, 1, 12 * MIN);
  const other = { id: 's9', name: 'Culto de quinta', items: [] };
  const s = R.buildState(run, svc, { warnSeconds: 90 }, ['Encerrar', '  ', 'Acelerar'], 12 * MIN, [svc, other]);
  assert.deepEqual(s.services, [{ id: 's1', name: 'Culto' }, { id: 's9', name: 'Culto de quinta' }]);
  assert.equal(s.serviceId, 's1');
  assert.equal(s.started, true);
  assert.equal(s.serviceName, 'Culto');
  assert.deepEqual(s.items.map((i) => [i.id, i.title, i.at]), [['a', 'Louvor', '19:30'], ['b', 'Oração', '19:50'], ['c', 'Palavra', '19:53']]);
  assert.equal(s.itemId, 'b');
  assert.equal(s.remainingMs, 3 * MIN);
  assert.equal(s.warnMs, 90000);
  assert.deepEqual(s.parked, [{ itemId: 'a', remainingMs: 8 * MIN }]);
  assert.deepEqual(s.messages, ['Encerrar', 'Acelerar']);
  assert.equal(s.running, true);
  assert.doesNotThrow(() => JSON.stringify(s));
});
