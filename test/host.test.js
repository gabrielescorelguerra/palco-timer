// Camada de sistema (src/renderer/host): armazenamento, imagens e ligação com o servidor de ponte.
// O disco e o WebSocket são substituídos por versões em memória, então roda em Node puro.
const test = require('node:test');
const assert = require('node:assert/strict');
const Model = require('../src/shared/model');
const Media = require('../src/renderer/host/media');
const { HostStore, exportText, importText } = require('../src/renderer/host/store');
const RemoteLink = require('../src/renderer/host/remote-link');

function memoryIo(files = {}) {
  const calls = [];
  return {
    files, calls,
    read: async (n) => (n in files ? files[n] : null),
    write: async (n, t) => { calls.push(['write', n]); files[n] = t; },
    copy: async (a, b) => { calls.push(['copy', a, b]); if (a in files) files[b] = files[a]; },
    rename: async (a, b) => { files[b] = files[a]; delete files[a]; },
  };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('Media: caminhos e URLs file: de ida e volta (Linux, Windows, espaços e # no nome)', () => {
  for (const p of ['/home/ana/palco-timer/media/a b#1.png', 'C:\\Users\\Ana\\AppData\\Roaming\\palco-timer\\media\\x.png']) {
    const url = Media.toFileUrl(p);
    assert.match(url, /^file:\/\/\//);
    assert.equal(Media.toPath(url), p.replace(/\\/g, '/'));
    assert.equal(Model.imageSrc(url), url, 'o modelo aceita a URL gerada');
  }
  assert.equal(Media.toPath('file:///C:/Users/x/a%20b.png'), 'C:/Users/x/a b.png');
  assert.equal(Media.url('assets/logo.png'), 'assets/logo.png');
  assert.equal(Media.url(''), '');
});

test('HostStore: primeira vez usa os dados padrão', async () => {
  const store = new HostStore(memoryIo());
  const { data, notice } = await store.load();
  assert.equal(notice, null);
  assert.ok(data.services.length > 0);
});

test('HostStore: arquivo ilegível é preservado e o usuário é avisado', async () => {
  const io = memoryIo({ 'palco-data.json': '{ isto não é json' });
  const { notice } = await new HostStore(io).load();
  assert.match(notice, /danificado/);
  assert.equal('palco-data.json' in io.files, false);
  const kept = Object.keys(io.files).find((n) => n.startsWith('palco-data.ilegivel-'));
  assert.equal(io.files[kept], '{ isto não é json', 'o conteúdo original não se perde');
});

test('HostStore: agrupa gravações, guarda .bak uma vez e grava ao fechar', async () => {
  const io = memoryIo({ 'palco-data.json': JSON.stringify(Model.defaultData()) });
  const store = new HostStore(io);
  const { data } = await store.load();
  for (let i = 0; i < 20; i++) { data.run = { savedAt: i }; store.save(data); }
  await sleep(600);
  assert.equal(io.calls.filter((c) => c[0] === 'write').length, 1, 'muitas edições, uma gravação');
  assert.deepEqual(io.calls[0], ['copy', 'palco-data.json', 'palco-data.bak.json']);
  store.save(data);
  await store.flush(); // fechar o app não espera os 400 ms
  assert.equal(io.calls.filter((c) => c[0] === 'copy').length, 1, 'o backup é só da primeira gravação da sessão');
  assert.equal(io.calls.filter((c) => c[0] === 'write').length, 2);
});

test('HostStore: erro de disco é avisado e a gravação é tentada de novo', async () => {
  const io = memoryIo();
  let fail = true;
  io.write = async (n, t) => { if (fail) throw new Error('disco cheio'); io.files[n] = t; };
  const store = new HostStore(io);
  const errors = [];
  store.onError = (e) => errors.push(e.message);
  const { data } = await store.load();
  store.save(data);
  await store.flush();
  assert.deepEqual(errors, ['disco cheio']);
  fail = false;
  await store.flush();
  assert.ok(io.files['palco-data.json'], 'a gravação pendente não foi perdida');
});

test('exportar e importar tema leva as imagens junto (data: ↔ arquivos)', async () => {
  const disk = {};
  const media = {
    readBase64: async (p) => { if (!(p in disk)) throw new Error('fora'); return disk[p]; },
    writeBase64: async (name, ext, b64) => { const p = `/dados/media/${name}.${ext}`; disk[p] = b64; return p; },
  };
  disk['/dados/media/a.png'] = 'AAAA';
  const theme = Model.normalizeTheme({ ...Model.defaultData().themes[0], bg: { ...Model.defaultData().themes[0].bg, image: 'file:///dados/media/a.png' } });
  const { name, text } = await exportText('theme', theme, media);
  assert.match(name, /\.json$/);
  assert.match(JSON.parse(text).theme.bg.image, /^data:image\/png;base64,AAAA$/);

  const res = await importText('theme', text, media);
  assert.ok(res.value, res.error);
  assert.match(res.value.bg.image, /^file:\/\/\/dados\/media\/.+\.png$/);
  assert.equal(Object.keys(disk).length, 2, 'a imagem importada virou arquivo novo');
});

test('importar: recusa arquivo que não é do app e aceita o formato antigo', async () => {
  assert.match((await importText('service', 'não é json', {})).error, /JSON/);
  assert.match((await importText('service', '{"a":1}', {})).error, /não é um culto/);
  assert.match((await importText('theme', '{"format":"palco-timer/culto"}', {})).error, /não é um tema/);
  const service = Model.defaultData().services[0];
  const legacy = await importText('service', JSON.stringify({ palcoTimer: 'culto', ...service }), {});
  assert.ok(legacy.value);
  assert.notEqual(legacy.value.id, service.id, 'importar cria um culto novo');
});

// ---------- RemoteLink com WebSocket falso ----------
class FakeWS {
  static all = [];
  constructor(url) { this.url = url; this.sent = []; this.readyState = 0; this.l = {}; FakeWS.all.push(this); }
  addEventListener(ev, fn) { (this.l[ev] ||= []).push(fn); }
  send(s) { this.sent.push(JSON.parse(s)); }
  close() { this.readyState = 3; this.fire('close'); }
  fire(ev, data) { (this.l[ev] || []).forEach((fn) => fn(data)); }
  open() { this.readyState = 1; this.fire('open'); }
  say(msg) { this.fire('message', { data: JSON.stringify(msg) }); }
}

async function linked() {
  FakeWS.all = [];
  const io = memoryIo();
  const link = new RemoteLink(io, FakeWS);
  await link.load();
  const events = { status: [], command: [] };
  link.on('status', (s) => events.status.push(s));
  link.on('command', (c) => events.command.push(c));
  return { link, io, events };
}

test('RemoteLink: gera código e chave na primeira vez e os guarda', async () => {
  const { link, io } = await linked();
  const saved = JSON.parse(io.files['remote.json']);
  assert.match(saved.code, /^[A-HJ-NP-Z]{6}$/);
  assert.match(saved.key, /^[0-9a-f]{32}$/);
  const info = link.info();
  assert.equal(info.key, undefined, 'a chave secreta não vai para a tela');
  assert.equal(info.state, 'off');
});

test('RemoteLink: configura, anuncia-se como host e repassa só comandos válidos', async () => {
  const { link, events } = await linked();
  assert.match((await link.configure({ serverUrl: 'http://exemplo.com', enabled: true })).error, /https/);
  assert.deepEqual(await link.configure({ serverUrl: 'https://palco.example.dev', enabled: true }), { ok: true });
  const ws = FakeWS.all[0];
  assert.equal(ws.url, 'wss://palco.example.dev/ws');
  ws.open();
  assert.equal(ws.sent[0].t, 'host');
  assert.equal(ws.sent[0].code, link.config.code);
  ws.say({ t: 'hosted', clients: 0 });
  assert.equal(link.info().state, 'online');

  ws.say({ t: 'cmd', c: { cmd: 'next' } });
  ws.say({ t: 'cmd', c: { cmd: 'rm -rf' } });
  ws.say({ t: 'cmd', c: { cmd: 'adjust', minutes: 999 } });
  assert.deepEqual(events.command, [{ cmd: 'next' }], 'o resto é descartado');

  link.pushState({ x: 1 });
  assert.deepEqual(ws.sent.at(-1), { t: 'state', s: { x: 1 } });
  ws.say({ t: 'clients', n: 2 }); // entrou alguém: recebe o estado atual
  assert.equal(link.info().clients, 2);
  assert.deepEqual(ws.sent.at(-1), { t: 'state', s: { x: 1 } });
  link.stop();
});

test('RemoteLink: código em uso é erro definitivo (não fica tentando)', async () => {
  const { link } = await linked();
  await link.configure({ serverUrl: 'https://palco.example.dev', enabled: true });
  const ws = FakeWS.all[0];
  ws.open();
  ws.say({ t: 'error', e: 'code_taken' });
  ws.close();
  assert.equal(link.info().state, 'error');
  assert.match(link.info().error, /já está em uso/);
  assert.equal(FakeWS.all.length, 1, 'sem nova tentativa');
  link.stop();
});

test('RemoteLink: novo código avisa o servidor, troca o código e reconecta', async () => {
  const { link, io } = await linked();
  await link.configure({ serverUrl: 'https://palco.example.dev', enabled: true });
  const first = FakeWS.all[0];
  first.open();
  first.say({ t: 'hosted', clients: 1 });
  const oldCode = link.config.code;
  await link.newCode();
  assert.deepEqual(first.sent.at(-1), { t: 'revoke' });
  assert.notEqual(link.config.code, oldCode);
  assert.equal(JSON.parse(io.files['remote.json']).code, link.config.code);
  assert.equal(FakeWS.all.length, 2, 'abriu uma conexão nova');
  link.stop();
});

test('RemoteLink: queda de conexão reagenda a tentativa', async () => {
  const { link } = await linked();
  await link.configure({ serverUrl: 'https://palco.example.dev', enabled: true });
  FakeWS.all[0].open();
  FakeWS.all[0].close();
  assert.equal(link.info().state, 'connecting');
  link.stop(); // cancela o timer de retry
});

test('RemoteLink: o QR é um SVG com o endereço do site e o código', async () => {
  const { link } = await linked();
  await link.configure({ serverUrl: 'https://palco.example.dev', enabled: false });
  const info = link.info();
  assert.ok(info.url.includes(link.config.code));
  assert.match(info.qr, /^data:image\/svg\+xml;base64,/);
  assert.match(Buffer.from(info.qr.split(',')[1], 'base64').toString(), /^<svg/);
});
