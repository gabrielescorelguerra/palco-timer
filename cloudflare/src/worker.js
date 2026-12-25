/*
 * Servidor de ponte do Palco Timer para Cloudflare Workers.
 *
 * Faz o mesmo que ../server/index.js (mesmo protocolo: o app e o site do celular não mudam), mas roda na
 * Cloudflare, sem servidor para manter e sem "hibernar" como planos gratuitos de hospedagem comum.
 *
 *   - a tela do celular (../server/web) é servida pelos "assets" do Worker;
 *   - as conexões WebSocket (/ws) vão para um Durable Object único ("Hub"), que junta app e celulares por código.
 *
 * O Hub usa a API de hibernação: quando ninguém está falando, ele sai da memória sem derrubar as conexões.
 * Por isso NADA importante fica só em memória: as salas são remontadas a partir das conexões abertas
 * (cada uma carrega sua função e seu código como "attachment") e a chave de cada código fica no storage.
 */
import { DurableObject } from 'cloudflare:workers';

const CODE_RE = /^[A-HJ-NP-Z]{6}$/;   // 6 letras, sem I e O (igual ao app)
const KEY_RE = /^[0-9a-f]{32}$/;
const MAX_MESSAGE = 64 * 1024;        // estado enviado pelo app
const MAX_COMMAND = 1024;             // comando enviado pelo celular
const MAX_CLIENTS_PER_ROOM = 20;
const ROOM_GRACE_MS = 14 * 24 * 60 * 60 * 1000; // código sem app conectado é esquecido após 14 dias (o celular guarda o código)
const BURST = 15;                     // comandos por segundo, por celular

// Onde criar o Hub: perto de quem o usa. Cada comando do celular vai até ele e volta, então um Hub do outro lado do
// mundo soma centenas de milissegundos a cada toque. A dica só vale na CRIAÇÃO do objeto (a primeira conexão decide);
// por isso o nome inclui a versão: mudar o nome cria um Hub novo, já no lugar certo.
const HUB_NAME = 'hub-v2';
const HINTS = { SA: 'sam', NA: 'enam', EU: 'weur', AS: 'apac', OC: 'oc', AF: 'afr' };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('Esperava uma conexão WebSocket', { status: 426 });
      const hint = HINTS[request.cf && request.cf.continent];
      return env.HUB.get(env.HUB.idFromName(HUB_NAME), hint ? { locationHint: hint } : undefined).fetch(request);
    }
    if (url.pathname === '/healthz') return new Response('ok');
    return new Response('Não encontrado', { status: 404 }); // a tela do celular é entregue pelos assets, antes de chegar aqui
  },
};

const send = (ws, obj) => { try { ws.send(JSON.stringify(obj)); } catch { /* conexão já fechada */ } };
const closeQuietly = (ws, code, reason) => { try { ws.close(code, reason); } catch { /* já fechada */ } };

async function sha256(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Limita ocorrências por janela de tempo, por chave (ex.: endereço IP). Fica em memória: basta para barrar rajadas. */
class RateLimiter {
  constructor(max, windowMs) { this.max = max; this.windowMs = windowMs; this.hits = new Map(); }
  allow(key, now = Date.now()) {
    const recent = (this.hits.get(key) || []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.max) { this.hits.set(key, recent); return false; }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 5000) for (const [k, v] of this.hits) if (!v.some((t) => now - t < this.windowMs)) this.hits.delete(k);
    return true;
  }
}

export class Hub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.failedJoins = new RateLimiter(8, 60 * 1000);   // código errado: poucas tentativas por minuto
    this.newHosts = new RateLimiter(30, 60 * 1000);
    this.states = new Map();                            // código → último estado (cache; se sumir, o app reenvia ao ser avisado)
    this.tokens = new WeakMap();                        // celular → fichas de comando
    // o batimento do app ({"t":"ping"}) é respondido pela própria plataforma, sem acordar o Hub
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'));
  }

  // ---------- conexão ----------
  async fetch(request) {
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ ip: request.headers.get('CF-Connecting-IP') || 'desconhecido', role: null, room: null });
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Salas atuais, remontadas a partir das conexões abertas: código → { host, clients[] }. */
  rooms() {
    const rooms = new Map();
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== 1) continue;
      const att = ws.deserializeAttachment() || {};
      if (!att.room) continue;
      const room = rooms.get(att.room) || { host: null, clients: [] };
      if (att.role === 'host') room.host = ws; else if (att.role === 'client') room.clients.push(ws);
      rooms.set(att.room, room);
    }
    return rooms;
  }

  async webSocketMessage(ws, data) {
    if (typeof data !== 'string') return closeQuietly(ws, 1003, 'texto apenas');
    if (data.length > MAX_MESSAGE) return closeQuietly(ws, 1009, 'mensagem grande demais');
    let msg;
    try { msg = JSON.parse(data); } catch { return closeQuietly(ws, 1003, 'json inválido'); }
    if (!msg || typeof msg.t !== 'string') return;

    const att = ws.deserializeAttachment() || {};
    if (msg.t === 'ping') return send(ws, { t: 'pong' });

    if (!att.role) {
      if (msg.t === 'host') return this.registerHost(ws, att, msg);
      if (msg.t === 'join') return this.registerClient(ws, att, msg);
      return closeQuietly(ws, 1008, 'identifique-se primeiro');
    }
    if (att.role === 'host' && msg.t === 'state') return this.relayState(ws, att, data);
    if (att.role === 'host' && msg.t === 'revoke') return this.revokeRoom(ws, att);
    if (att.role === 'client' && msg.t === 'cmd') return this.relayCommand(ws, att, data);
  }

  async webSocketClose(ws, code, reason) {
    await this.leave(ws);
    closeQuietly(ws, code === 1005 || code === 1006 ? 1000 : code, reason);
  }

  async webSocketError(ws) { await this.leave(ws); closeQuietly(ws, 1011, 'erro'); }

  // ---------- entrar ----------
  async registerHost(ws, att, msg) {
    const code = String(msg.code || '');
    if (!CODE_RE.test(code) || !KEY_RE.test(String(msg.key || ''))) return this.rejectHost(ws, 'bad_request');
    if (!this.newHosts.allow(att.ip)) return this.rejectHost(ws, 'rate_limited');
    const hash = await sha256(msg.key);
    const known = await this.ctx.storage.get('k:' + code);
    if (known && known.hash !== hash) return this.rejectHost(ws, 'code_taken'); // outro app já usa este código
    await this.ctx.storage.put('k:' + code, { hash, seen: Date.now() });

    const room = this.rooms().get(code);
    if (room && room.host && room.host !== ws) {          // reconexão do mesmo app: a conexão antiga é derrubada
      room.host.serializeAttachment({ ...(room.host.deserializeAttachment() || {}), role: null, room: null });
      closeQuietly(room.host, 4000, 'substituído');
    }
    ws.serializeAttachment({ ...att, role: 'host', room: code });
    send(ws, { t: 'hosted', code, clients: room ? room.clients.length : 0 });
    if (room) for (const c of room.clients) send(c, { t: 'host_online' });
  }

  rejectHost(ws, reason) { send(ws, { t: 'error', e: reason }); closeQuietly(ws, 1008, reason); }

  async registerClient(ws, att, msg) {
    const code = String(msg.code || '').toUpperCase().replace(/[^A-Z]/g, '');
    const known = CODE_RE.test(code) ? await this.ctx.storage.get('k:' + code) : null;
    if (!known) {
      // código errado conta como tentativa: depois de poucas, o endereço fica bloqueado por um tempo
      if (!this.failedJoins.allow(att.ip)) { send(ws, { t: 'error', e: 'rate_limited' }); return closeQuietly(ws, 1008, 'rate_limited'); }
      send(ws, { t: 'error', e: 'not_found' });
      return closeQuietly(ws, 1008, 'not_found');
    }
    const room = this.rooms().get(code) || { host: null, clients: [] };
    if (room.clients.length >= MAX_CLIENTS_PER_ROOM) { send(ws, { t: 'error', e: 'room_full' }); return closeQuietly(ws, 1008, 'room_full'); }
    ws.serializeAttachment({ ...att, role: 'client', room: code });
    send(ws, { t: 'joined', hostOnline: !!room.host });
    const cached = this.states.get(code);
    if (cached) ws.send(cached);
    // avisa o app: ele reenvia o estado atual ao saber que alguém entrou (cobre o cache vazio após hibernar)
    if (room.host) send(room.host, { t: 'clients', n: room.clients.length + 1 });
  }

  // ---------- repasse ----------
  relayState(ws, att, text) {
    const room = this.rooms().get(att.room);
    if (!room || room.host !== ws) return;
    this.states.set(att.room, text);
    for (const c of room.clients) { try { c.send(text); } catch { /* celular saiu */ } }
  }

  relayCommand(ws, att, text) {
    if (text.length > MAX_COMMAND) return;
    const now = Date.now();
    const bucket = this.tokens.get(ws) || { n: BURST, at: now };
    bucket.n = Math.min(BURST, bucket.n + ((now - bucket.at) / 1000) * BURST); // repõe ao longo do tempo
    bucket.at = now;
    if (bucket.n < 1) { this.tokens.set(ws, bucket); return; } // rajada acima do limite: descarta
    bucket.n -= 1;
    this.tokens.set(ws, bucket);
    const room = this.rooms().get(att.room);
    if (!room || !room.host) return send(ws, { t: 'error', e: 'host_offline' });
    room.host.send(text);
  }

  /** O app gerou um código novo: avisa e desconecta quem estava no código antigo, que não voltará. */
  async revokeRoom(ws, att) {
    const room = this.rooms().get(att.room);
    if (!room || room.host !== ws) return;
    for (const c of room.clients) {
      send(c, { t: 'error', e: 'revoked' });
      c.serializeAttachment({ ...(c.deserializeAttachment() || {}), room: null });
      closeQuietly(c, 1000, 'revoked');
    }
    await this.ctx.storage.delete('k:' + att.room);
    this.states.delete(att.room);
    ws.serializeAttachment({ ...att, room: null }); // a conexão do app segue; ele reconecta com o código novo
  }

  async leave(ws) {
    const att = ws.deserializeAttachment() || {};
    if (!att.room) return;
    const room = this.rooms().get(att.room);
    const others = room ? room.clients.filter((c) => c !== ws) : [];
    if (att.role === 'client') {
      if (room && room.host) send(room.host, { t: 'clients', n: others.length });
    } else if (att.role === 'host' && !(room && room.host && room.host !== ws)) {
      // o app saiu (e não foi só trocado por uma conexão nova): avisa os celulares e marca quando foi visto
      const known = await this.ctx.storage.get('k:' + att.room);
      if (known) await this.ctx.storage.put('k:' + att.room, { ...known, seen: Date.now() });
      for (const c of others) send(c, { t: 'host_offline' });
      if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + ROOM_GRACE_MS + 1000);
    }
  }

  /** Limpeza: esquece códigos cujo app não aparece há mais de 14 dias. */
  async alarm() {
    const now = Date.now();
    const rooms = this.rooms();
    let remaining = 0;
    for (const [key, value] of await this.ctx.storage.list({ prefix: 'k:' })) {
      const code = key.slice(2);
      const online = rooms.get(code) && rooms.get(code).host;
      if (!online && now - value.seen > ROOM_GRACE_MS) await this.ctx.storage.delete(key);
      else if (!online) remaining++;
    }
    if (remaining) await this.ctx.storage.setAlarm(now + ROOM_GRACE_MS / 4);
  }
}
