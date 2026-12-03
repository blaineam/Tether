// Kern cross-play e2e through the real relay: host + guest (+ a late joiner) race the same
// board, scores must agree on every client; then the host drops, the lowest peer takes over
// and starts the next round. The WASM engine runs on every client and the shared
// `web/public/kern/net.js` drives the protocol, exactly as the web page does.
// Usage: node e2e-kern.mjs [host:port]   (default localhost:8799)
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { Session, MODES } from '../web/public/kern/net.js';
const require = createRequire(import.meta.url);
const w = require('../web/pkg-node-kern/kern_wasm.js');
const data = new URL('../web/public/kern/data/', import.meta.url).pathname;
const worldsTxt = fs.readFileSync(data + 'worlds.json', 'utf8');
const eng = new w.KernEngine(fs.readFileSync(data + 'kern.dawg'), fs.readFileSync(data + 'common.txt', 'utf8'), worldsTxt);
const worlds = Object.keys(JSON.parse(worldsTxt));
const base = process.argv[2] || 'localhost:8799';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); process.exit(1); } };

async function client(code, name) {
  const ws = new WebSocket(`ws://${base}/ws/${code}`);
  const c = { name, ws, peers: new Map(), id: -1, host: -1 };
  c.session = new Session({ eng, score: w.score, pointsFor: w.points_for_length, worlds, now: () => performance.now(),
    send: (d, to) => ws.readyState === 1 && ws.send(JSON.stringify({ t: 'msg', data: d, to })) });
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.t === 'welcome') { c.id = m.id; c.host = m.host; c.session.setIdentity(c.id, c.host); m.peers.forEach((p) => c.peers.set(p.id, p)); }
    else if (m.t === 'join') { c.peers.set(m.peer.id, m.peer); c.session.onPeerJoin(m.peer.id); }
    else if (m.t === 'leave') { c.peers.delete(m.id); c.session.onPeerLeave(m.id); if (m.host !== null) { c.host = m.host; c.session.setIdentity(c.id, c.host); } }
    else if (m.t === 'msg') c.session.onMsg(m.from, m.data);
  };
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.send(JSON.stringify({ t: 'name', name }));
  while (c.id < 0) await sleep(10);
  return c;
}
const newCode = async () => (await (await fetch(`http://${base}/api/new`)).json()).code;

// Every word on the board the way the page would accept it (placements first, then bonus).
function words(b, mode) {
  if (mode === 'wheel') return [...b.wheel.placements.map((p) => p.word), ...b.wheel.bonusWords];
  if (mode === 'search') return b.search.placements.map((p) => p.word);
  return [...b.chain.allWords].sort((a, b2) => b2.length - a.length);
}

// A daily is just the free board for the day's world + seed, which is what the wire carries.
for (const mode of MODES) {
  const world = eng.world_of_day(2026, 12, 2), seed = eng.daily_seed(mode, 2026, 12, 2);
  assert(eng.daily_json(mode, 2026, 12, 2) === eng.free_json(mode, world, seed, '[]'), `daily == free(world,seed) for ${mode}`);
}

for (const mode of MODES) {
  const code = await newCode();
  const A = await client(code, 'A'), B = await client(code, 'B');
  assert(A.host === A.id && B.host === A.id, 'host is first peer');
  A.session.start({ mode, daily: mode === 'chain', day: [2026, 12, 2] });
  await sleep(250);
  assert(B.session.board && B.session.round === 1, `${mode}: guest got kn-start`);
  assert(JSON.stringify(A.session.board) === JSON.stringify(B.session.board), `${mode}: identical boards`);
  const par = A.session.board.parPoints;

  // A plays everything fast; B plays about half, then finishes late. C joins mid-race.
  const list = words(A.session.board, mode);
  let C = null;
  for (let i = 0; i < list.length; i++) {
    if (A.session.done) break;
    A.session.submit(list[i]);
    if (i === 2) { C = await client(code, 'C'); await sleep(250); assert(C.session.board && C.session.round === 1, `${mode}: late joiner got the round`); }
    if (i % 2 === 0) B.session.submit(list[i]);
    await sleep(15);
  }
  assert(B.session.submit('zzzzz') === 'bad' && B.session.submit(list[0]) === 'dup', `${mode}: invalid and duplicate words rejected`);
  A.session.finish(); await sleep(60); B.session.finish();
  for (const w2 of list) C.session.submit(w2); // C finds all but only after the others
  await sleep(80); C.session.finish();
  await sleep(400);

  const rows = [A, B, C].map((c) => JSON.stringify(c.session.standings()));
  assert(rows[0] === rows[1] && rows[1] === rows[2], `${mode}: all three scoreboards identical\n${rows.join('\n')}`);
  const st = A.session.standings();
  assert(st.length === 3 && st.every((r) => r.done), `${mode}: three finishers`);
  for (const r of st) assert(r.score === w.score(r.pts, par, A.session.board.parWords, r.ms / 1000), `${mode}: score matches the shared formula`);
  assert(st.every((r, i) => i === 0 || st[i - 1].score >= r.score), `${mode}: sorted by score`);
  console.log(`${mode} OK: ${st.map((r) => `${r.id}:${r.pts}pts/${r.score}`).join('  ')}  (par ${par})`);
  for (const c of [A, B, C]) c.ws.close();
  await sleep(100);
}

// Host migration: the host leaves mid-lobby-game, the lowest remaining peer is host and can start round 2.
{
  const code = await newCode();
  const A = await client(code, 'A'), B = await client(code, 'B'), C = await client(code, 'C');
  A.session.start({ mode: 'search', daily: false, day: [2026, 12, 2] });
  await sleep(250);
  A.ws.close();
  await sleep(300);
  assert(B.host === B.id && C.host === B.id, 'host migrated to the lowest peer');
  B.session.start({ mode: 'wheel', daily: false, day: [2026, 12, 2] });
  await sleep(250);
  assert(C.session.round === 2 && C.session.cfg.mode === 'wheel', 'new host started round 2');
  assert(JSON.stringify(B.session.board) === JSON.stringify(C.session.board), 'round 2 boards identical');
  assert(!(A.id in B.session.prog) , 'departed peer dropped from the scoreboard');
  // A forged start from a non-host is ignored.
  C.session.onMsg(99, { k: 'kn-start', round: 3, mode: 'chain', world: 'ocean', seed: '1', daily: false });
  assert(C.session.round === 2, 'start from a non-host ignored');
  console.log('host migration OK');
  for (const c of [B, C]) c.ws.close();
}
console.log('E2E KERN OK');
process.exit(0);
