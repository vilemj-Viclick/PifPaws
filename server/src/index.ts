import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  MAX_PEERS,
  MAX_PLAYERS,
  type ClientMsg,
  type IceServer,
  type PeerInfo,
  type ServerMsg,
} from '../../shared/protocol.js';

/**
 * PifPaws signaling server.
 *
 * It only (a) hands out ids and animal slots, (b) tells everybody who is
 * connected and (c) relays WebRTC offers/answers/ICE candidates. All game
 * traffic flows peer-to-peer, so the game keeps running for everyone even
 * if any single player (including the first one) leaves.
 */

const PORT = Number(process.env.PORT ?? 8080);
const here = path.dirname(fileURLToPath(import.meta.url));
const STATIC_DIR = path.resolve(process.env.STATIC_DIR ?? path.join(here, '../../../../client/dist'));

interface Peer {
  id: number;
  ws: WebSocket;
  slot: number | null;
  alive: boolean;
  /** relay rate limiting: messages in the current second */
  relayWindow: number;
  relayCount: number;
}

/** Relayed messages per second and client before the server starts dropping them. */
const RELAY_LIMIT_PER_SEC = 400;
const RELAY_MAX_TARGETS = MAX_PEERS;

/**
 * ICE servers handed to every client. STUN is always there; a TURN server (relays WebRTC traffic when a
 * direct connection is impossible) is optional:
 *   STUN_URLS        comma separated, default stun:stun.l.google.com:19302
 *   TURN_URLS        comma separated, e.g. turn:turn.example.com:3478,turns:turn.example.com:5349
 *   TURN_SECRET      coturn `static-auth-secret` (use-auth-secret): short-lived credentials are generated per client
 *   TURN_USERNAME / TURN_CREDENTIAL   alternative: fixed credentials (coturn `user=`)
 */
function iceServers(): IceServer[] {
  const list = (v: string | undefined) => (v ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  const servers: IceServer[] = [{ urls: list(process.env.STUN_URLS).length ? list(process.env.STUN_URLS) : ['stun:stun.l.google.com:19302'] }];
  const turn = list(process.env.TURN_URLS);
  if (turn.length) {
    const secret = process.env.TURN_SECRET;
    if (secret) {
      const username = `${Math.floor(Date.now() / 1000) + 24 * 3600}:pifpaws`;
      servers.push({ urls: turn, username, credential: crypto.createHmac('sha1', secret).update(username).digest('base64') });
    } else if (process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) {
      servers.push({ urls: turn, username: process.env.TURN_USERNAME, credential: process.env.TURN_CREDENTIAL });
    } else {
      console.warn('TURN_URLS is set but neither TURN_SECRET nor TURN_USERNAME/TURN_CREDENTIAL: ignoring TURN');
    }
  }
  return servers;
}

const peers = new Map<number, Peer>();
let nextId = 1;

const info = (p: Peer): PeerInfo => ({ id: p.id, slot: p.slot });

function send(ws: WebSocket, msg: ServerMsg): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

function broadcast(msg: ServerMsg, exceptId?: number): void {
  for (const p of peers.values()) if (p.id !== exceptId) send(p.ws, msg);
}

function freeSlot(): number | null {
  const used = new Set<number>();
  for (const p of peers.values()) if (p.slot !== null) used.add(p.slot);
  for (let s = 0; s < MAX_PLAYERS; s++) if (!used.has(s)) return s;
  return null;
}

// ---------- static file hosting (production build of the client) ----------

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end();
    return;
  }
  let urlPath: string;
  try {
    urlPath = decodeURIComponent((req.url ?? '/').split('?')[0] ?? '/');
  } catch {
    res.writeHead(400).end(); // malformed %-escape; would otherwise crash the server
    return;
  }
  let file = path.join(STATIC_DIR, urlPath);
  if (!file.startsWith(STATIC_DIR)) {
    res.writeHead(403).end();
    return;
  }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(STATIC_DIR, 'index.html');
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('Client not built. Run `npm run build` first.');
      return;
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' });
    res.end(req.method === 'HEAD' ? undefined : data);
  });
});

// ---------- signaling ----------

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });

wss.on('connection', (ws) => {
  if (peers.size >= MAX_PEERS) {
    ws.close(1013, 'server full');
    return;
  }
  const peer: Peer = { id: nextId++, ws, slot: null, alive: true, relayWindow: 0, relayCount: 0 };
  peers.set(peer.id, peer);
  send(ws, { t: 'hello', id: peer.id, peers: [...peers.values()].map(info), ice: iceServers() });
  broadcast({ t: 'peer-update', peer: info(peer) }, peer.id);

  ws.on('pong', () => (peer.alive = true));

  ws.on('message', (raw) => {
    let msg: ClientMsg;
    try {
      msg = JSON.parse(raw.toString()) as ClientMsg;
    } catch {
      return;
    }
    switch (msg?.t) {
      case 'join': {
        if (peer.slot !== null) return;
        const slot = freeSlot();
        if (slot === null) {
          send(ws, { t: 'join-denied' });
          return;
        }
        peer.slot = slot;
        broadcast({ t: 'peer-update', peer: info(peer) });
        break;
      }
      case 'leave':
        if (peer.slot === null) return;
        peer.slot = null;
        broadcast({ t: 'peer-update', peer: info(peer) });
        break;
      case 'ping':
        // clock sync for the clients (physics is replayed on a shared server-time axis)
        if (typeof msg.c === 'number') send(ws, { t: 'pong', c: msg.c, s: Date.now() });
        break;
      case 'relay': {
        // Dumb forwarding for peers that cannot reach each other directly.
        if (!Array.isArray(msg.to) || typeof msg.data !== 'string' || msg.to.length > RELAY_MAX_TARGETS) return;
        const sec = Math.floor(Date.now() / 1000);
        if (peer.relayWindow !== sec) {
          peer.relayWindow = sec;
          peer.relayCount = 0;
        }
        if (++peer.relayCount > RELAY_LIMIT_PER_SEC) return;
        for (const id of msg.to) {
          const target = typeof id === 'number' ? peers.get(id) : undefined;
          if (target && target.id !== peer.id) send(target.ws, { t: 'relay', from: peer.id, data: msg.data });
        }
        break;
      }
      case 'signal': {
        const target = peers.get(msg.to);
        if (target && target.id !== peer.id && msg.data) {
          send(target.ws, { t: 'signal', from: peer.id, data: msg.data });
        }
        break;
      }
    }
  });

  ws.on('close', () => {
    peers.delete(peer.id);
    broadcast({ t: 'peer-left', id: peer.id });
  });
  ws.on('error', () => ws.terminate());
});

// Drop dead connections so their slots free up.
setInterval(() => {
  for (const p of peers.values()) {
    if (!p.alive) {
      p.ws.terminate();
      continue;
    }
    p.alive = false;
    p.ws.ping();
  }
}, 30_000).unref();

server.listen(PORT, () => {
  console.log(`PifPaws server listening on http://localhost:${PORT} (static: ${STATIC_DIR})`);
});

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    wss.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 500).unref();
  });
}
