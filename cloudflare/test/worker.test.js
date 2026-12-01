/*
 * Teste do Worker rodando de verdade no motor local da Cloudflare (wrangler dev).
 * Repete os cenários do servidor Node (server/test/relay.test.js): os dois precisam falar o mesmo protocolo.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const WebSocket = require('ws');

const KEY = 'a'.repeat(32);
const KEY2 = 'b'.repeat(32);
let dev, port, stateDir;

const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => resolve(p)); }); });

test.before(async () => {
  port = await freePort();
  stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'palco-cf-'));
  const bin = path.join(__dirname, '..', 'node_modules', '.bin', 'wrangler');
  dev = spawn(bin, ['dev', '--ip', '127.0.0.1', '--port', String(port), '--persist-to', stateDir, '--local'], { cwd: path.join(__dirname, '..'), env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' } });
  let log = '';
  dev.stdout.on('data', (d) => (log += d));
  dev.stderr.on('data', (d) => (log += d));
  const t0 = Date.now();
  for (;;) {
    if (/Ready on/.test(log)) break;
    if (dev.exitCode !== null) throw new Error('wrangler dev terminou:\n' + log);
    if (Date.now() - t0 > 90000) throw new Error('wrangler dev não ficou pronto:\n' + log);
    await new Promise((r) => setTimeout(r, 200));
  }
});

test.after(() => {
  if (dev) dev.kill('SIGTERM');
  if (stateDir) fs.rmSync(stateDir, { recursive: true, force: true });
});

function open() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    ws.inbox = []; ws.waiters = [];
    ws.on('message', (d) => {
      const m = JSON.parse(d.toString());
      const w = ws.waiters.findIndex((x) => x.pred(m));
      if (w >= 0) ws.waiters.splice(w, 1)[0].resolve(m); else ws.inbox.push(m);
    });
    ws.next = (pred = () => true, ms = 4000) => new Promise((res, rej) => {
      const i = ws.inbox.findIndex(pred);
      if (i >= 0) return res(ws.inbox.splice(i, 1)[0]);
      const t = setTimeout(() => rej(new Error('timeout esperando mensagem')), ms);
      ws.waiters.push({ pred, resolve: (m) => { clearTimeout(t); res(m); } });
    });
    ws.closed = new Promise((r) => ws.on('close', (code, reason) => r({ code, reason: reason.toString() })));
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });
}
const host = async (code, key = KEY) => { const ws = await open(); ws.send(JSON.stringify({ t: 'host', code, key })); return ws; };
const join = async (code) => { const ws = await open(); ws.send(JSON.stringify({ t: 'join', code })); return ws; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// cada teste usa o seu código, para um não interferir no outro
let n = 0;
const nextCode = () => 'ABCDEF'.slice(0, 5) + 'GHJKLMNPQRSTUVWXYZ'[n++];

test('app e celular se pareiam: estado vai ao celular, comando vai ao app', async () => {
  const code = nextCode();
  const app = await host(code);
  assert.equal((await app.next((m) => m.t === 'hosted')).code, code);
  const phone = await join(code.toLowerCase());
  assert.equal((await phone.next((m) => m.t === 'joined')).hostOnline, true);
  assert.equal((await app.next((m) => m.t === 'clients')).n, 1);
  app.send(JSON.stringify({ t: 'state', s: { remainingMs: 1234 } }));
  assert.equal((await phone.next((m) => m.t === 'state')).s.remainingMs, 1234);
  phone.send(JSON.stringify({ t: 'cmd', c: { cmd: 'toggle' } }));
  assert.deepEqual((await app.next((m) => m.t === 'cmd')).c, { cmd: 'toggle' });
  app.close(); phone.close();
});

test('quem entra depois recebe o último estado', async () => {
  const code = nextCode();
  const app = await host(code);
  await app.next((m) => m.t === 'hosted');
  app.send(JSON.stringify({ t: 'state', s: { n: 7 } }));
  await wait(150);
  const phone = await join(code);
  assert.equal((await phone.next((m) => m.t === 'state')).s.n, 7);
  app.close(); phone.close();
});

test('código inexistente é recusado', async () => {
  const phone = await join('ZZZZZZ');
  assert.equal((await phone.next((m) => m.t === 'error')).e, 'not_found');
  assert.equal((await phone.closed).code, 1008);
});

test('só quem tem a chave retoma o código; o mesmo app reconectando assume o lugar', async () => {
  const code = nextCode();
  const app = await host(code, KEY);
  await app.next((m) => m.t === 'hosted');
  const intruder = await host(code, KEY2);
  assert.equal((await intruder.next((m) => m.t === 'error')).e, 'code_taken');
  const again = await host(code, KEY);
  assert.equal((await again.next((m) => m.t === 'hosted')).code, code);
  assert.equal((await app.closed).code, 4000);
  again.close();
});

test('o celular é avisado quando o app cai e quando volta, e o código continua valendo', async () => {
  const code = nextCode();
  const app = await host(code);
  await app.next((m) => m.t === 'hosted');
  const phone = await join(code);
  await phone.next((m) => m.t === 'joined');
  app.close();
  await phone.next((m) => m.t === 'host_offline');
  phone.send(JSON.stringify({ t: 'cmd', c: { cmd: 'toggle' } }));
  assert.equal((await phone.next((m) => m.t === 'error')).e, 'host_offline');
  const back = await host(code);
  await back.next((m) => m.t === 'hosted');
  await phone.next((m) => m.t === 'host_online');
  const late = await join(code);                         // entrar com o app fora do ar também funciona
  assert.equal((await late.next((m) => m.t === 'joined')).hostOnline, true);
  back.close(); phone.close(); late.close();
});

test('celular não consegue se passar pelo app', async () => {
  const code = nextCode();
  const app = await host(code);
  await app.next((m) => m.t === 'hosted');
  const phone = await join(code), other = await join(code);
  await phone.next((m) => m.t === 'joined'); await other.next((m) => m.t === 'joined');
  phone.send(JSON.stringify({ t: 'state', s: { falso: true } }));
  await wait(200);
  assert.equal(other.inbox.some((m) => m.t === 'state'), false);
  app.close(); phone.close(); other.close();
});

test('mensagens inválidas, grandes demais e em excesso são descartadas', async () => {
  const code = nextCode();
  const app = await host(code);
  await app.next((m) => m.t === 'hosted');
  const phone = await join(code);
  await phone.next((m) => m.t === 'joined');
  phone.send(JSON.stringify({ t: 'cmd', c: { cmd: 'message', text: 'x'.repeat(5000) } }));
  for (let i = 0; i < 60; i++) phone.send(JSON.stringify({ t: 'cmd', c: { cmd: 'toggle' } }));
  await wait(600);
  const cmds = app.inbox.filter((m) => m.t === 'cmd');
  assert.ok(cmds.length >= 1 && cmds.length <= 18, `esperava a rajada de ~15, recebeu ${cmds.length}`);
  assert.equal(cmds.some((m) => m.c.text), false);
  const junk = await join(code); junk.send('isto não é json');
  assert.equal((await junk.closed).code, 1003);
  app.close(); phone.close();
});

test('conexão que não se identifica é encerrada', async () => {
  const ws = await open();
  ws.send(JSON.stringify({ t: 'cmd', c: { cmd: 'toggle' } }));
  assert.equal((await ws.closed).code, 1008);
});

test('o batimento do app é respondido', async () => {
  const code = nextCode();
  const app = await host(code);
  await app.next((m) => m.t === 'hosted');
  app.send(JSON.stringify({ t: 'ping' }));
  assert.equal((await app.next((m) => m.t === 'pong')).t, 'pong');
  app.close();
});

test('novo código: o celular antigo é avisado e o código antigo deixa de existir', async () => {
  const code = nextCode();
  const app = await host(code);
  await app.next((m) => m.t === 'hosted');
  const phone = await join(code);
  await phone.next((m) => m.t === 'joined');
  app.send(JSON.stringify({ t: 'revoke' }));
  assert.equal((await phone.next((m) => m.t === 'error')).e, 'revoked');
  await wait(150);
  const late = await join(code);
  assert.equal((await late.next((m) => m.t === 'error')).e, 'not_found');
  app.close();
});

test('serve a tela do celular com cabeçalhos de segurança e recusa o resto', async () => {
  const get = (p) => new Promise((resolve) => http.get({ host: '127.0.0.1', port, path: p }, (res) => {
    let body = ''; res.on('data', (d) => (body += d)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
  }));
  const page = await get('/');
  assert.equal(page.status, 200);
  assert.match(page.body, /Palco Timer/);
  assert.match(page.headers['content-security-policy'], /default-src 'none'/);
  assert.equal(page.headers['referrer-policy'], 'no-referrer');
  assert.equal((await get('/remote.js')).status, 200);
  assert.equal((await get('/healthz')).body, 'ok');
  assert.equal((await get('/_headers')).status, 404);       // arquivo de configuração não é servido
  assert.equal((await get('/package.json')).status, 404);
});

// por último: este teste esgota o limite de tentativas erradas do endereço local
test('muitas tentativas erradas bloqueiam o endereço (impede adivinhar códigos)', async () => {
  const results = [];
  for (let i = 0; i < 12; i++) { const p = await join('QQQQQQ'); results.push((await p.next((m) => m.t === 'error')).e); }
  assert.ok(results.includes('rate_limited'), JSON.stringify(results));
  assert.equal(results.indexOf('rate_limited') >= 1, true);
});
