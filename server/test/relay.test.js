const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const WebSocket = require('ws');
const { createRelay, RateLimiter } = require('../index');

const KEY = 'a'.repeat(32);
const KEY2 = 'b'.repeat(32);

async function start() {
  const relay = await createRelay({ port: 0, host: '127.0.0.1' });
  const url = `ws://127.0.0.1:${relay.port}/ws`;
  const open = (extra = {}) => new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.inbox = [];
    ws.waiters = [];
    ws.on('message', (d) => {
      const m = JSON.parse(d.toString());
      const w = ws.waiters.findIndex((x) => x.pred(m));
      if (w >= 0) ws.waiters.splice(w, 1)[0].resolve(m); else ws.inbox.push(m);
    });
    ws.next = (pred = () => true, ms = 1500) => new Promise((res, rej) => {
      const i = ws.inbox.findIndex(pred);
      if (i >= 0) return res(ws.inbox.splice(i, 1)[0]);
      const t = setTimeout(() => rej(new Error('timeout esperando mensagem')), ms);
      ws.waiters.push({ pred, resolve: (m) => { clearTimeout(t); res(m); } });
    });
    ws.closed = new Promise((r) => ws.on('close', (code, reason) => r({ code, reason: reason.toString() })));
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });
  const host = async (code = 'ABCDEF', key = KEY) => { const ws = await open(); ws.send(JSON.stringify({ t: 'host', code, key })); return ws; };
  const join = async (code = 'ABCDEF') => { const ws = await open(); ws.send(JSON.stringify({ t: 'join', code })); return ws; };
  const done = relay.close;
  return { relay, open, host, join, done, port: relay.port };
}

test('app e celular se pareiam: estado vai ao celular, comando vai ao app', async () => {
  const { host, join, done } = await start();
  const app = await host();
  assert.equal((await app.next((m) => m.t === 'hosted')).code, 'ABCDEF');
  const phone = await join('abc-def'.replace('-', '')); // minúsculas também servem
  assert.equal((await phone.next((m) => m.t === 'joined')).hostOnline, true);
  assert.equal((await app.next((m) => m.t === 'clients')).n, 1);

  app.send(JSON.stringify({ t: 'state', s: { remainingMs: 1234 } }));
  assert.equal((await phone.next((m) => m.t === 'state')).s.remainingMs, 1234);

  phone.send(JSON.stringify({ t: 'cmd', c: { cmd: 'toggle' } }));
  assert.deepEqual((await app.next((m) => m.t === 'cmd')).c, { cmd: 'toggle' });
  app.close(); phone.close(); await done();
});

test('quem entra depois já recebe o último estado', async () => {
  const { host, join, done } = await start();
  const app = await host();
  await app.next((m) => m.t === 'hosted');
  app.send(JSON.stringify({ t: 'state', s: { n: 7 } }));
  await new Promise((r) => setTimeout(r, 50));
  const phone = await join();
  assert.equal((await phone.next((m) => m.t === 'state')).s.n, 7);
  app.close(); phone.close(); await done();
});

test('código inexistente é recusado', async () => {
  const { join, done } = await start();
  const phone = await join('ZZZZZZ');
  assert.equal((await phone.next((m) => m.t === 'error')).e, 'not_found');
  assert.equal((await phone.closed).code, 1008);
  await done();
});

test('muitas tentativas erradas bloqueiam o endereço (impede adivinhar códigos)', async () => {
  const { join, done } = await start();
  const results = [];
  for (let i = 0; i < 10; i++) { const p = await join('QQQQQQ'); results.push((await p.next((m) => m.t === 'error')).e); }
  assert.equal(results.slice(0, 8).every((e) => e === 'not_found'), true);
  assert.equal(results[9], 'rate_limited');
  await done();
});

test('só quem tem a chave retoma o código; outro app é recusado', async () => {
  const { host, done } = await start();
  const app = await host('ABCDEF', KEY);
  await app.next((m) => m.t === 'hosted');
  const intruder = await host('ABCDEF', KEY2);
  assert.equal((await intruder.next((m) => m.t === 'error')).e, 'code_taken');
  // o mesmo app reconectando (ex.: caiu o wifi) assume o lugar e o antigo é derrubado
  const again = await host('ABCDEF', KEY);
  assert.equal((await again.next((m) => m.t === 'hosted')).code, 'ABCDEF');
  assert.equal((await app.closed).code, 4000);
  again.close(); await done();
});

test('o celular é avisado quando o app cai e quando volta', async () => {
  const { host, join, done } = await start();
  const app = await host();
  await app.next((m) => m.t === 'hosted');
  const phone = await join();
  await phone.next((m) => m.t === 'joined');
  app.close();
  await phone.next((m) => m.t === 'host_offline');
  phone.send(JSON.stringify({ t: 'cmd', c: { cmd: 'toggle' } }));
  assert.equal((await phone.next((m) => m.t === 'error')).e, 'host_offline');
  const back = await host();
  await back.next((m) => m.t === 'hosted');
  await phone.next((m) => m.t === 'host_online');
  back.close(); phone.close(); await done();
});

test('celular não consegue fazer-se passar pelo app', async () => {
  const { host, join, done } = await start();
  const app = await host();
  await app.next((m) => m.t === 'hosted');
  const phone = await join();
  const other = await join();
  await phone.next((m) => m.t === 'joined'); await other.next((m) => m.t === 'joined');
  phone.send(JSON.stringify({ t: 'state', s: { falso: true } }));   // só o app pode enviar estado
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(other.inbox.some((m) => m.t === 'state'), false);
  app.close(); phone.close(); other.close(); await done();
});

test('mensagens inválidas e comandos em excesso são descartados', async () => {
  const { host, join, done } = await start();
  const app = await host();
  await app.next((m) => m.t === 'hosted');
  const phone = await join();
  await phone.next((m) => m.t === 'joined');
  phone.send(JSON.stringify({ t: 'cmd', c: { cmd: 'message', text: 'x'.repeat(5000) } })); // grande demais
  for (let i = 0; i < 60; i++) phone.send(JSON.stringify({ t: 'cmd', c: { cmd: 'toggle' } }));
  await new Promise((r) => setTimeout(r, 300));
  const cmds = app.inbox.filter((m) => m.t === 'cmd');
  assert.ok(cmds.length <= 16, `esperava no máximo a rajada de 15, recebeu ${cmds.length}`);
  assert.equal(cmds.some((m) => m.c.text), false);
  const junk = await join(); junk.send('isto não é json');
  assert.equal((await junk.closed).code, 1003);
  app.close(); phone.close(); await done();
});

test('conexão que não se identifica é encerrada', async () => {
  const { open, done } = await start();
  const ws = await open();
  ws.send(JSON.stringify({ t: 'cmd', c: { cmd: 'toggle' } }));
  assert.equal((await ws.closed).code, 1008);
  await done();
});

test('serve a tela do celular com cabeçalhos de segurança e recusa o resto', async () => {
  const { port, done } = await start();
  const get = (path) => new Promise((resolve) => http.get({ host: '127.0.0.1', port, path }, (res) => {
    let body = ''; res.on('data', (d) => (body += d)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
  }));
  const page = await get('/');
  assert.equal(page.status, 200);
  assert.match(page.body, /Palco Timer/);
  assert.match(page.headers['content-security-policy'], /default-src 'none'/);
  assert.equal(page.headers['referrer-policy'], 'no-referrer');
  assert.equal((await get('/remote.js')).status, 200);
  assert.equal((await get('/healthz')).body, 'ok');
  assert.equal((await get('/../index.js')).status, 404);
  assert.equal((await get('/package.json')).status, 404);
  await done();
});

test('novo código: o celular do código antigo é avisado e a sala some', async () => {
  const { host, join, relay, done } = await start();
  const app = await host();
  await app.next((m) => m.t === 'hosted');
  const phone = await join();
  await phone.next((m) => m.t === 'joined');
  app.send(JSON.stringify({ t: 'revoke' }));
  assert.equal((await phone.next((m) => m.t === 'error')).e, 'revoked');
  assert.equal(relay.rooms.has('ABCDEF'), false);
  const late = await join();                       // quem tentar o código antigo não entra
  assert.equal((await late.next((m) => m.t === 'error')).e, 'not_found');
  app.close(); await done();
});

test('limitador de taxa', () => {
  const rl = new RateLimiter(3, 1000);
  assert.deepEqual([1, 2, 3, 4].map(() => rl.allow('a', 0)), [true, true, true, false]);
  assert.equal(rl.allow('b', 0), true);
  assert.equal(rl.allow('a', 1500), true);   // a janela passou
});
