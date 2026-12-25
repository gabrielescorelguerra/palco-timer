/*
 * Servidor de ponte do Palco Timer.
 *
 *   celular (site) ──▶ [ este servidor ] ◀── app (conexão de saída)
 *
 * Não guarda culto, tema nem arquivo: só junta quem tem o mesmo código e repassa
 * mensagens entre eles. Serve também a tela de controle do celular (pasta web/).
 * Tudo fica em memória; reiniciar o servidor apenas derruba as conexões (o app reconecta sozinho).
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const CODE_RE = /^[A-HJ-NP-Z]{6}$/; // 6 letras, sem I e O (igual ao app)
const KEY_RE = /^[0-9a-f]{32}$/;
const MAX_STATE_BYTES = 64 * 1024;       // estado enviado pelo app
const MAX_COMMAND_BYTES = 1024;          // comando enviado pelo celular
const MAX_CLIENTS_PER_ROOM = 20;
const MAX_ROOMS = 2000;
const ROOM_GRACE_MS = 14 * 24 * 60 * 60 * 1000; // sala sem app conectado é esquecida após 14 dias
const HEARTBEAT_MS = 25000;

const WEB_FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/remote.js': ['remote.js', 'text/javascript; charset=utf-8'],
  '/remote.css': ['remote.css', 'text/css; charset=utf-8'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
};

const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' ws: wss:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer', // o código vai na URL do QR: não pode vazar em referências
  'Cache-Control': 'no-store',
};

/** Limita quantas vezes algo pode acontecer por janela de tempo, por chave (ex.: endereço IP). */
class RateLimiter {
  constructor(max, windowMs) { this.max = max; this.windowMs = windowMs; this.hits = new Map(); }
  /** Registra uma ocorrência; false se passou do limite. */
  allow(key, now = Date.now()) {
    const recent = (this.hits.get(key) || []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.max) { this.hits.set(key, recent); return false; }
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }
  sweep(now = Date.now()) {
    for (const [k, v] of this.hits) if (!v.some((t) => now - t < this.windowMs)) this.hits.delete(k);
  }
}

function createRelay({ port = 8080, host = '0.0.0.0', webDir = path.join(__dirname, 'web'), trustProxy = false, log = () => {} } = {}) {
  /** código → { key, host: ws|null, clients: Set<ws>, state: string|null, lastSeen } */
  const rooms = new Map();
  // tentativas de entrar com código errado: pouquíssimas por minuto, para impedir adivinhação
  const failedJoins = new RateLimiter(8, 60 * 1000);
  const newHosts = new RateLimiter(30, 60 * 1000);

  const clientIp = (req) => {
    if (trustProxy && req.headers['x-forwarded-for']) return String(req.headers['x-forwarded-for']).split(',')[0].trim();
    return req.socket.remoteAddress || 'desconhecido';
  };

  // ---------- HTTP: tela do celular ----------
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
    const entry = req.method === 'GET' ? WEB_FILES[url.pathname] : null;
    if (!entry) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS }); return res.end('Não encontrado'); }
    fs.readFile(path.join(webDir, entry[0]), (err, data) => {
      if (err) { res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Erro ao ler o arquivo'); }
      res.writeHead(200, { 'Content-Type': entry[1], ...SECURITY_HEADERS });
      res.end(data);
    });
  });

  // ---------- WebSocket ----------
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_STATE_BYTES });
  const send = (ws, obj) => { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); };
  const countClients = (room) => send(room.host, { t: 'clients', n: room.clients.size });

  wss.on('connection', (ws, req) => {
    ws.ip = clientIp(req);
    ws.alive = true;
    ws.role = null;
    ws.room = null;
    ws.tokens = 15; // comandos permitidos em rajada
    ws.on('pong', () => { ws.alive = true; });

    ws.on('message', (data, isBinary) => {
      ws.alive = true;
      if (isBinary) return ws.close(1003, 'texto apenas');
      let msg;
      try { msg = JSON.parse(data.toString()); } catch { return ws.close(1003, 'json inválido'); }
      if (!msg || typeof msg.t !== 'string') return;

      if (msg.t === 'ping') return send(ws, { t: 'pong' });

      if (!ws.role) {
        if (msg.t === 'host') return registerHost(ws, msg);
        if (msg.t === 'join') return registerClient(ws, msg);
        return ws.close(1008, 'identifique-se primeiro');
      }
      if (ws.role === 'host' && msg.t === 'state') return relayState(ws, data.toString());
      if (ws.role === 'host' && msg.t === 'revoke') return revokeRoom(ws);
      if (ws.role === 'client' && msg.t === 'cmd') return relayCommand(ws, data);
    });

    ws.on('close', () => leave(ws));
    ws.on('error', () => {});
  });

  function registerHost(ws, msg) {
    const code = String(msg.code || '');
    if (!CODE_RE.test(code) || !KEY_RE.test(String(msg.key || ''))) return rejectHost(ws, 'bad_request');
    if (!newHosts.allow(ws.ip)) return rejectHost(ws, 'rate_limited');
    let room = rooms.get(code);
    if (room && room.key !== msg.key) return rejectHost(ws, 'code_taken'); // outro app já usa este código
    if (!room) {
      if (rooms.size >= MAX_ROOMS) return rejectHost(ws, 'server_full');
      room = { key: msg.key, host: null, clients: new Set(), state: null, lastSeen: Date.now() };
      rooms.set(code, room);
    }
    if (room.host && room.host !== ws) { room.host.room = null; room.host.close(4000, 'substituído'); } // reconexão do mesmo app
    room.host = ws;
    room.lastSeen = Date.now();
    ws.role = 'host';
    ws.room = code;
    send(ws, { t: 'hosted', code, clients: room.clients.size });
    for (const c of room.clients) send(c, { t: 'host_online' });
    log(`app conectado: ${code}`);
  }

  function rejectHost(ws, reason) { send(ws, { t: 'error', e: reason }); ws.close(1008, reason); }

  function registerClient(ws, msg) {
    const code = String(msg.code || '').toUpperCase().replace(/[^A-Z]/g, '');
    const room = CODE_RE.test(code) ? rooms.get(code) : null;
    if (!room) {
      // código errado conta como tentativa: depois de poucas, o endereço fica bloqueado por um tempo
      if (!failedJoins.allow(ws.ip)) { send(ws, { t: 'error', e: 'rate_limited' }); return ws.close(1008, 'rate_limited'); }
      send(ws, { t: 'error', e: 'not_found' });
      return ws.close(1008, 'not_found');
    }
    if (room.clients.size >= MAX_CLIENTS_PER_ROOM) { send(ws, { t: 'error', e: 'room_full' }); return ws.close(1008, 'room_full'); }
    room.clients.add(ws);
    ws.role = 'client';
    ws.room = code;
    send(ws, { t: 'joined', hostOnline: !!room.host });
    if (room.state) ws.send(room.state);
    if (room.host) countClients(room);
  }

  /** O app gerou um código novo: avisa e desconecta quem estava no código antigo, que não voltará. */
  function revokeRoom(ws) {
    const room = rooms.get(ws.room);
    if (!room || room.host !== ws) return;
    for (const c of room.clients) { send(c, { t: 'error', e: 'revoked' }); c.room = null; c.close(1000, 'revoked'); }
    rooms.delete(ws.room);
    ws.room = null; // a conexão do app em si segue (ele reconecta com o código novo)
    log('código encerrado pelo app');
  }

  function relayState(ws, text) {
    const room = rooms.get(ws.room);
    if (!room || room.host !== ws) return;
    // guarda o último estado para quem entrar depois; repassa como veio
    room.state = text;
    for (const c of room.clients) if (c.readyState === 1) c.send(text);
  }

  function relayCommand(ws, data) {
    if (data.length > MAX_COMMAND_BYTES) return;
    if (ws.tokens < 1) return; // rajada acima do limite: descarta
    ws.tokens -= 1;
    const room = rooms.get(ws.room);
    if (!room || !room.host) return send(ws, { t: 'error', e: 'host_offline' });
    room.host.send(data.toString());
  }

  function leave(ws) {
    const room = ws.room && rooms.get(ws.room);
    if (!room) return;
    if (ws.role === 'client') {
      room.clients.delete(ws);
      if (room.host) countClients(room);
    } else if (ws.role === 'host' && room.host === ws) {
      room.host = null;
      room.lastSeen = Date.now();
      for (const c of room.clients) send(c, { t: 'host_offline' });
      log(`app desconectado: ${ws.room}`);
    }
  }

  // ---------- manutenção ----------
  const timer = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) { ws.terminate(); continue; } // não respondeu ao ping: conexão morta
      ws.alive = false;
      ws.ping();
    }
    const now = Date.now();
    for (const [code, room] of rooms) {
      if (!room.host && room.clients.size === 0 && now - room.lastSeen > ROOM_GRACE_MS) rooms.delete(code);
    }
    failedJoins.sweep(); newHosts.sweep();
  }, HEARTBEAT_MS);
  timer.unref();
  // limite de comandos por conexão: rajada de 15, reposta a cada segundo
  const refill = setInterval(() => { for (const ws of wss.clients) ws.tokens = Math.min(15, ws.tokens + 15); }, 1000);
  refill.unref();

  return new Promise((resolve) => {
    server.listen(port, host, () => resolve({
      port: server.address().port,
      rooms,
      close: () => new Promise((done) => {
        clearInterval(timer); clearInterval(refill);
        for (const ws of wss.clients) ws.terminate();
        server.close(() => done());
      }),
    }));
  });
}

module.exports = { createRelay, RateLimiter };

if (require.main === module) {
  const port = Number(process.env.PORT) || 8080;
  createRelay({ port, trustProxy: process.env.TRUST_PROXY === '1', log: (m) => console.log(new Date().toISOString(), m) })
    .then((r) => console.log(`Palco Timer — servidor de ponte em http://0.0.0.0:${r.port}`));
}
