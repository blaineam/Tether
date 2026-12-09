// Tether relay: one Durable Object per lobby code. It only forwards small JSON
// messages between connected peers. It stores nothing, logs nothing, and the
// room disappears when the last peer leaves (hibernating sockets cost ~0).
import { wellKnown } from "./wellknown.js";

const CODE_RE = /^[A-Z0-9]{4,8}$/;
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O/1/I/L
const MAX_PEERS = 8;
const MAX_MSG_BYTES = 16 * 1024;
const MAX_MSGS_PER_SEC = 40;

// Cross-site WebSocket check. Native clients send no Origin header; browser pages
// are served from this same Worker, so their Origin host equals the request host.
// Loopback origins stay allowed for local dev. Anything else (another website
// trying to use this relay from a visitor's browser) is refused.
function originAllowed(request, url) {
  const origin = request.headers.get("Origin");
  if (!origin) return true;
  let o;
  try { o = new URL(origin); } catch { return true; } // "null" (sandboxed/file) carries no site identity
  if (o.protocol !== "http:" && o.protocol !== "https:") return true;
  if (o.host === url.host) return true;
  return o.hostname === "localhost" || o.hostname === "127.0.0.1" || o.hostname === "[::1]";
}

// Display names: printable text only, no control/bidi-override characters, max 24.
function cleanName(s) {
  const t = s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "").trim();
  return Array.from(t).slice(0, 24).join("");
}

// Per-IP rate limit through the Workers Rate Limiting binding (counters live in
// Cloudflare, the Worker stores and logs nothing). Absent binding (dev/test) = no limit.
async function limited(binding, request) {
  if (!binding) return false;
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  try { return !(await binding.limit({ key: ip })).success; } catch { return false; }
}
const tooMany = () => new Response("slow down", { status: 429, headers: { "retry-after": "60", "cache-control": "no-store" } });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    const wk = wellKnown(url);
    if (wk) return wk;

    if (url.pathname === "/api/new") {
      if (await limited(env.RL_NEW, request)) return tooMany();
      // Rejection sampling: no modulo bias in the room code.
      let code = "";
      while (code.length < 5) {
        for (const b of crypto.getRandomValues(new Uint8Array(16))) {
          if (b < 248 && code.length < 5) code += ALPHABET[b % ALPHABET.length]; // 248 = 31 * 8
        }
      }
      return Response.json({ code }, { headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" } });
    }

    const m = url.pathname.match(/^\/ws\/([A-Za-z0-9]+)$/);
    if (m) {
      const code = m[1].toUpperCase();
      if (!CODE_RE.test(code)) return new Response("bad code", { status: 400 });
      if (request.headers.get("Upgrade") !== "websocket") {
        return new Response("expected websocket", { status: 426 });
      }
      if (!originAllowed(request, url)) return new Response("forbidden origin", { status: 403 });
      if (await limited(env.RL_WS, request)) return tooMany();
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
      me.name = cleanName(msg.name) || "Player " + (me.id + 1);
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
