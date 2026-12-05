// Tilebreak 2-player e2e through the real relay: host + guest (+ a late joiner) play
// co-op on one shared board, then race on identical boards. The WASM engine runs on
// every client and the shared `net.js` session logic drives the protocol, exactly as
// the web page does. Usage: node e2e-tilebreak.mjs [host:port]   (default localhost:8799)
import { createRequire } from 'node:module';
import { Session } from '../web/public/tilebreak/net.js';
const require = createRequire(import.meta.url);
const wasm = require('../web/pkg-node-tilebreak/tilebreak_wasm.js');
const base = process.argv[2] || 'localhost:8799';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); process.exit(1); } };

async function client(code, name) {
  const ws = new WebSocket(`ws://${base}/ws/${code}`);
  const c = { name, ws, peers: new Map(), id: -1, host: -1 };
  c.session = new Session({ Game: wasm.Game, now: () => performance.now(),
    send: (data, to) => ws.readyState === 1 && ws.send(JSON.stringify({ t: 'msg', data, to })) });
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.t === 'welcome') { c.id = m.id; c.host = m.host; c.session.setIdentity(c.id, c.host); m.peers.forEach((p) => c.peers.set(p.id, p)); }
    else if (m.t === 'join') { c.peers.set(m.peer.id, m.peer); c.session.onPeerJoin(m.peer.id); }
    else if (m.t === 'leave') { c.peers.delete(m.id); if (m.host !== null) { c.host = m.host; c.session.setIdentity(c.id, c.host); } }
    else if (m.t === 'msg') c.session.onMsg(m.from, m.data);
  };
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  while (c.id < 0) await sleep(10);
  return c;
}
const newCode = async () => (await (await fetch(`http://${base}/api/new`)).json()).code;

// A free matching pair from the client's own view of its board.
function nextPair(game) {
  const free = JSON.parse(game.view()).tiles.filter((t) => t.free);
  for (let i = 0; i < free.length; i++) for (let j = i + 1; j < free.length; j++)
    if (game.can_match(free[i].id, free[j].id)) return [free[i].id, free[j].id];
  return null;
}
const hash = (c) => c.session.game.state_hash();
const ids = (c) => JSON.parse(c.session.game.view()).tiles.map((t) => t.id).join(',');

// ---------------- co-op ----------------
{
  const code = await newCode();
  const A = await client(code, 'A'), B = await client(code, 'B');
  assert(A.host === A.id && B.host === A.id, 'host is first peer');
  A.session.start({ seed: '987654321987654321', layout: 'mosaic', rules: 'american', mode: 'coop' });
  await sleep(250);
  assert(B.session.game, 'guest got tb-start');
  assert(hash(A) === hash(B) && ids(A) === ids(B), 'identical board at start');

  let C = null, step = 0, simultaneous = 0;
  while (!JSON.parse(A.session.game.view()).didWin && step < 400) {
    const v = JSON.parse(A.session.game.view());
    if (v.didDeadlock) { A.session.act({ op: 'rescue' }); await sleep(40); continue; }
    const pair = nextPair(A.session.game);
    assert(pair, 'a playable pair exists');
    const who = step % 2 ? B : A;
    if (step === 8) B.session.act({ op: 'shuffle' });
    else if (step === 13) A.session.act({ op: 'hint' });
    else if (step === 17) B.session.act({ op: 'undo' });
    else if (step % 11 === 5) { // both race for the same pair; the host decides
      A.session.act({ op: 'match', a: pair[0], b: pair[1] }); B.session.act({ op: 'match', a: pair[0], b: pair[1] }); simultaneous++;
    } else who.session.act({ op: 'match', a: pair[0], b: pair[1] });
    step++;
    await sleep(45);
    if (step === 20) { // late join mid-game
      C = await client(code, 'C'); await sleep(300);
      assert(C.session.game && hash(C) === hash(A), 'late joiner synced from host state');
      console.log('late join ok; largest relay message so far', A.session.maxMsg, 'chars');
    }
    if (step % 15 === 0) { await sleep(120); assert(hash(A) === hash(B) && hash(A) === hash(C || A), `hash drift at step ${step}`); }
  }
  await sleep(400);
  const va = JSON.parse(A.session.game.view()), vb = JSON.parse(B.session.game.view()), vc = JSON.parse(C.session.game.view());
  assert(va.didWin && vb.didWin && vc.didWin, 'everyone sees the clear');
  assert(hash(A) === hash(B) && hash(B) === hash(C), 'final state hashes identical on all three');
  assert(va.score === vb.score && vb.score === vc.score, 'scores identical');
  const total = Object.values(A.session.counts).reduce((a, b) => a + b, 0);
  assert(JSON.stringify(A.session.counts) === JSON.stringify(B.session.counts), 'per-player counts agree');
  assert(A.session.desyncs + B.session.desyncs + C.session.desyncs === 0, 'no desyncs');
  assert(Math.max(A.session.maxMsg, B.session.maxMsg) < 16000, 'messages stay under the 16 KB relay cap');
  console.log(`co-op OK: ${step} actions (${simultaneous} contested), score ${va.score}, pairs by player`, A.session.counts, `total ${total}; max msg ${A.session.maxMsg}`);
  for (const c of [A, B, C]) c.ws.close();
  await sleep(100);
}

// ---------------- race ----------------
{
  const code = await newCode();
  const A = await client(code, 'A'), B = await client(code, 'B');
  A.session.start({ seed: '424242424242', layout: 'crown', rules: 'strict', mode: 'race' });
  await sleep(250);
  assert(B.session.game && ids(A) === ids(B), 'race boards identical');
  const play = async (c, delay) => {
    let n = 0;
    while (!JSON.parse(c.session.game.view()).didWin && n++ < 300) {
      const v = JSON.parse(c.session.game.view());
      if (v.didDeadlock) { c.session.act({ op: 'rescue' }); await sleep(delay); continue; }
      const p = nextPair(c.session.game);
      c.session.act({ op: 'tap', id: p[0] }); c.session.act({ op: 'tap', id: p[1] });
      await sleep(delay);
    }
  };
  await Promise.all([play(A, 40), play(B, 90)]);
  // the results travel through the relay: wait until both sides hold both finishes (not a fixed pause: it raced under load)
  for (let i = 0; i < 150; i++) {
    const x = A.session.standings(), y = B.session.standings();
    if (x.length === 2 && y.length === 2 && x.every((r) => r.w) && y.every((r) => r.w)) break;
    await sleep(100);
  }
  const sa = A.session.standings(), sb = B.session.standings();
  assert(sa.length === 2 && sb.length === 2 && sa.every((r) => r.w) && sb.every((r) => r.w), 'both finish, both see both results');
  assert(sa[0].id === sb[0].id, 'both agree who won');
  console.log(`race OK: winner is peer ${sa[0].id} (${sa[0].t} ms vs ${sa[1].t} ms)`);
  for (const c of [A, B]) c.ws.close();
}
console.log('E2E TILEBREAK OK');
process.exit(0);
