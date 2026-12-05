// Wise Flyer race end-to-end through the relay: 3 peers (host + 2 guests) run the
// REAL wasm core + web netcode (web/public/wiseflyer/wf-net.js), each with an
// autopilot, over live WebSockets. Passes only if every peer's re-simulation of
// every other peer reproduces that peer's own final state hash (verified === true).
// Usage: node e2e-wiseflyer.mjs [host:port]     (relay: npx wrangler dev --port 8799)
import { createRequire } from 'node:module';
import { Race } from '../web/public/wiseflyer/wf-net.js';
const require = createRequire(import.meta.url);
const w = require('../web/pkg-node-wiseflyer/wiseflyer_wasm.js');
const base = process.argv[2] || 'localhost:8799';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (m) => { console.error('FAIL:', m); process.exit(1); };

// the page itself must be served by the same Worker
for (const p of ['/wiseflyer/index.html', '/wiseflyer/wf.js', '/wiseflyer/wf-net.js']) {
  const r = await fetch(`http://${base}${p}`); if (!r.ok) fail(`${p} -> ${r.status}`);
}

const { code } = await (await fetch(`http://${base}/api/new`)).json();
const clients = [];
for (let n = 0; n < 3; n++) {
  const c = { n, q: [], ws: new WebSocket(`ws://${base}/ws/${code}`), race: null, id: -1, rng: 1000 + n };
  c.ws.onmessage = (e) => c.q.push(JSON.parse(e.data));
  await new Promise((res) => (c.ws.onopen = res));
  clients.push(c); await sleep(100);
}
await sleep(200);
for (const c of clients) { const wel = c.q.find((m) => m.t === 'welcome'); c.id = wel.id; }
const hostC = clients.find((c) => c.q.find((m) => m.t === 'welcome').host === c.id);
const seed = String(0xCAFEF00DDEADBEEFn);
hostC.ws.send(JSON.stringify({ t: 'msg', data: { k: 'wf-start', seed } }));
await sleep(200);
for (const c of clients) {
  const st = c.q.find((m) => m.t === 'msg' && m.data.k === 'wf-start');
  if (c !== hostC && (!st || st.data.seed !== seed)) fail(`client ${c.n} missed start`);
  c.q = c.q.filter((m) => m.t !== 'welcome');
  c.race = new Race({ Game: w.Game, seed, width: 390, height: 844, send: (d) => c.ws.send(JSON.stringify({ t: 'msg', data: d })) });
  for (const o of clients) if (o !== c) c.race._opp(o.id);
}

// deterministic per-client bot (own noise stream) aiming below the next gap centre
function bot(c) {
  const g = c.race.me;
  if (!g.started()) return c.race.clock === 1 + c.n * 7;           // staggered first tap
  let i = 0; while (g.pipe_x(i) + 52 < 87) i++;
  const gy = g.gap(i); if (Number.isNaN(gy)) return false;
  let f = g.y() < gy + g.gap_size() / 2 - 24 && g.vy() < 120;
  c.rng = (Math.imul(c.rng, 1103515245) + 12345) >>> 0;
  if (c.n > 0 && (c.rng >>> 8) % 100 < 4 + 3 * c.n) f = !f;       // guests make mistakes
  return f;
}
let ticks = 0;
await new Promise((resolve) => {
  const iv = setInterval(() => {
    for (let k = 0; k < 8; k++) {
      for (const c of clients) { while (c.q.length) { const m = c.q.shift(); if (m.t === 'msg') c.race.onMessage(m.from, m.data); } c.race.tick(bot(c)); }
      ticks++;
    }
    if (clients.every((c) => c.race.me.dead()) || ticks > 4000) { clearInterval(iv); resolve(); }
  }, 16);
});
// drain the relay until every peer has verified every other peer's final state (a fixed pause raced under load)
const settled = () => clients.every((c) => [...c.race.opps].every(([id, o]) => {
  const other = clients.find((x) => x.id === id);
  return o.verified === true && o.game.state_hash() === other.race.me.state_hash();
}));
for (let i = 0; i < 200; i++) {
  await sleep(100);
  for (const c of clients) { while (c.q.length) { const m = c.q.shift(); if (m.t === 'msg') c.race.onMessage(m.from, m.data); } c.race.tick(false); }
  if (i >= 5 && settled()) break;
}

let bad = 0;
for (const c of clients) {
  const mine = c.race.me;
  console.log(`client ${c.n} (peer ${c.id}) score ${mine.score()} dead@${mine.frame()} hash ${mine.state_hash()}`);
  for (const [id, o] of c.race.opps) {
    const other = clients.find((x) => x.id === id);
    const ok = o.verified === true && o.game.state_hash() === other.race.me.state_hash() && o.game.score() === other.race.me.score();
    console.log(`   sees peer ${id}: score ${o.game.score()} frame ${o.game.frame()} verified=${o.verified} ${ok ? 'OK' : 'MISMATCH'}`);
    if (!ok) bad++;
  }
}
if (!clients.every((c) => c.race.me.dead())) fail('not everyone died within the frame budget');
if (clients.every((c) => c.race.me.score() === 0)) fail('degenerate run (nobody scored)');
for (const c of clients) c.ws.close();
if (bad) fail(`${bad} opponent re-simulations did not reproduce the peer's state`);
console.log('WISEFLYER E2E OK'); process.exit(0);
