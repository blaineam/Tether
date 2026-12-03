// Tether relay: one Durable Object per lobby code. It only forwards small JSON
// messages between connected peers. It stores nothing, logs nothing, and the
// room disappears when the last peer leaves (hibernating sockets cost ~0).

const CODE_RE = /^[A-Z0-9]{4,8}$/;
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O/1/I/L
const MAX_PEERS = 8;
const MAX_MSG_BYTES = 16 * 1024;
const MAX_MSGS_PER_SEC = 40;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/new") {
      const bytes = crypto.getRandomValues(new Uint8Array(5));
      const code = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
      return Response.json({ code }, { headers: { "cache-control": "no-store" } });
    }

    const m = url.pathname.match(/^\/ws\/([A-Za-z0-9]+)$/);
    if (m) {
      const code = m[1].toUpperCase();
      if (!CODE_RE.test(code)) return new Response("bad code", { status: 400 });
      if (request.headers.get("Upgrade") !== "websocket") {
        return new Response("expected websocket", { status: 426 });
      }
      const stub = env.LOBBY.get(env.LOBBY.idFromName(code));
      return stub.fetch(request);
    }

    return env.ASSETS ? env.ASSETS.fetch(request) : new Response("not found", { status: 404 });
  },
};

export class Lobby {
  constructor(ctx) {
    this.ctx = ctx;
    this.buckets = new Map(); // ws -> {t0, n}  (in-memory rate limit)
  }

  peers() {
    return this.ctx.getWebSockets().map((ws) => ws.deserializeAttachment()).filter(Boolean);
  }

  async fetch(request) {
    const live = this.ctx.getWebSockets();
    if (live.length >= MAX_PEERS) return new Response("lobby full", { status: 409 });

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);

    // Lowest unused id; the lowest id present is host (first in, host migrates on leave).
    const used = new Set(this.peers().map((p) => p.id));
    let id = 0;
    while (used.has(id)) id++;
    server.serializeAttachment({ id, name: "Player " + (id + 1) });

    const peers = this.peers();
    server.send(JSON.stringify({ t: "welcome", id, host: Math.min(...peers.map((p) => p.id)), peers }));
    this.broadcast({ t: "join", peer: { id, name: "Player " + (id + 1) } }, server);
    return new Response(null, { status: 101, webSocket: client });
  }

  broadcast(obj, except) {
    const s = JSON.stringify(obj);
    for (const ws of this.ctx.getWebSockets()) if (ws !== except) { try { ws.send(s); } catch {} }
  }

  rateOk(ws) {
    const now = Date.now();
    let b = this.buckets.get(ws);
    if (!b || now - b.t0 >= 1000) { b = { t0: now, n: 0 }; this.buckets.set(ws, b); }
    return ++b.n <= MAX_MSGS_PER_SEC;
  }

  async webSocketMessage(ws, message) {
    if (typeof message !== "string" || message.length > MAX_MSG_BYTES) return;
    if (!this.rateOk(ws)) return;
    let msg;
    try { msg = JSON.parse(message); } catch { return; }
    const me = ws.deserializeAttachment();
    if (!me) return;

    if (msg.t === "name" && typeof msg.name === "string") {
      me.name = msg.name.slice(0, 24);
      ws.serializeAttachment(me);
      this.broadcast({ t: "rename", id: me.id, name: me.name });
      return;
    }
    if (msg.t === "msg") {
      const out = JSON.stringify({ t: "msg", from: me.id, data: msg.data });
      if (Number.isInteger(msg.to)) {
        for (const p of this.ctx.getWebSockets()) {
          if (p.deserializeAttachment()?.id === msg.to) { try { p.send(out); } catch {} }
        }
      } else {
        for (const p of this.ctx.getWebSockets()) if (p !== ws) { try { p.send(out); } catch {} }
      }
    }
  }

  async webSocketClose(ws) { this.left(ws); }
  async webSocketError(ws) { this.left(ws); }

  left(ws) {
    const me = ws.deserializeAttachment();
    this.buckets.delete(ws);
    if (!me) return;
    const rest = this.ctx.getWebSockets().filter((w) => w !== ws).map((w) => w.deserializeAttachment()).filter(Boolean);
    const host = rest.length ? Math.min(...rest.map((p) => p.id)) : null;
    this.broadcast({ t: "leave", id: me.id, host }, ws);
  }
}
