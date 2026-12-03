// Two-client Pinline + Ridgeshot matches through the relay: host + guest, real WASM core on both, the
// exact web ShooterGame state machine. Each shot crosses the wire as an input script that the other
// peer re-simulates; the test also proves a tampered shot claim is rejected.
// usage: node shooter-e2e.mjs [host:port]   (relay: cd relay && npx wrangler dev --port 8799)
import fs from 'node:fs';
import * as w from '../web/public/shooter/wasm/shooter_wasm.js';
import { ShooterGame, ScriptRecorder, quant } from '../web/public/shooter/engine.js';
w.initSync({ module: fs.readFileSync(new URL('../web/public/shooter/wasm/shooter_wasm_bg.wasm', import.meta.url)) });
const base = process.argv[2] || 'localhost:8799';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, what, ms = 8000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timeout: ' + what); await sleep(5); } };

async function lobby(name1, name2) {
  const { code } = await (await fetch(`http://${base}/api/new`)).json();
  const open = (name, isHost) => new Promise((res) => {
    const ws = new WebSocket(`ws://${base}/ws/${code}`);
    const c = { ws, id: -1, host: -1, g: null };
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.t === 'welcome') { c.id = m.id; c.host = m.host; }
      if (m.t === 'msg' && c.g) c.g.receive(m.data); };
    ws.onopen = () => res(c);
  });
  const A = await open(name1), B = await open(name2);
  await until(() => A.id >= 0 && B.id >= 0, 'welcome');
  if (A.id !== A.host) throw new Error('A should host');
  const mkG = (c, name) => new ShooterGame(w, { isHost: c.id === c.host, name, send: (o) => c.ws.send(JSON.stringify({ t: 'msg', data: o })) });
  A.g = mkG(A, name1); B.g = mkG(B, name2);
  return { A, B };
}

// Bot: sway does not depend on the aim target, so replay the same hold with a corrected target a few
// times (fixed-point on the miss vector) -- what a human does by watching the reticle.
function botScript(g, long = false) {
  const mk = (ax, ay) => {
    const rec = new ScriptRecorder();
    rec.push(0, 0, 1, 0);
    for (let i = 0; i < 30; i++) rec.push(0, 0, 0, 0);
    const hold = long ? 900 : 90;
    for (let i = 0; i < hold; i++) rec.push(ax, ay, 0, 0);
    if (!long) rec.push(ax, ay, 2, 0);
    return rec.segs;
  };
  let ax = 0, ay = 0, s = mk(ax, ay);
  if (long) return s;
  for (let k = 0; k < 4; k++) {
    const hit = g.replay(s).hitPoint;
    ax = quant(ax - hit.xMeters); ay = quant(ay - hit.yMeters); s = mk(ax, ay);
  }
  return s;
}

const norm = (j) => { const m = JSON.parse(j); delete m.rangeSeed; return JSON.stringify(m); };
let shotsTotal = 0;
for (const [game, format, mode] of [['pinline', 'quickfire', 'olympic'], ['ridgeshot', 'classic', 'steelOnly'], ['pinline', 'classic', 'animalsOnly'], ['ridgeshot', 'quickfire', 'bottleBlast']]) {
  const { A, B } = await lobby('Ann', 'Bo');
  B.g.sayHello();
  await until(() => A.g.guestName === 'Bo', 'hello');
  A.g.hostStart({ game, format, mode });
  await until(() => B.g.view, 'start delivered');
  if (B.g.view.player2.displayName !== 'Bo' || B.g.view.rangeSeed !== A.g.view.rangeSeed) throw new Error('start mismatch');
  let n = 0;
  while (A.g.inProgress) {
    const shooter = A.g.myTurn ? A : B, other = shooter === A ? B : A;
    if (!shooter.g.myTurn) throw new Error('nobody can shoot?');
    const before = other.g.view.shotsOne.length + other.g.view.shotsTwo.length;
    const shot = shooter.g.commitLocal(botScript(shooter.g, n % 4 === 3)); // every 4th shot holds into auto-fire
    if (!shot) throw new Error('shot did not fire');
    await until(() => other.g.view.shotsOne.length + other.g.view.shotsTwo.length === before + 1, 'opponent applied shot');
    if (A.g.matchJson !== B.g.matchJson) throw new Error('match JSON diverged after shot ' + n);
    if (A.g.error || B.g.error) throw new Error('error: ' + (A.g.error || B.g.error));
    n++;
  }
  shotsTotal += n;
  const v = A.g.view;
  console.log(`${game}/${format}/${mode}: ${n} shots over the relay, ${v.outcome} (${v.scoreOne}-${v.scoreTwo}), peers agree`);

  // Tamper test: a rematch, then B-or-A sends a doctored claim; the other peer must reject it and keep state.
  A.g.hostStart({ game, format, mode });
  await until(() => B.g.view && B.g.view.shotsOne.length === 0 && B.g.view.outcome === 'inProgress', 'rematch');
  const shooter = A.g.myTurn ? A : B, other = shooter === A ? B : A;
  const script = botScript(shooter.g);
  const real = shooter.g.replay(script);
  const forged = JSON.parse(JSON.stringify(real));
  forged.score = 99; forged.hitPoint.xMeters = 0; forged.hitPoint.yMeters = 0;
  shooter.ws.send(JSON.stringify({ t: 'msg', data: { k: 'shooter', t: 'shot', script, shot: JSON.stringify(forged) } }));
  await until(() => other.g.error, 'forged shot rejected');
  if (other.g.view.shotsOne.length + other.g.view.shotsTwo.length !== 0) throw new Error('forged shot was applied');
  console.log(`  forged shot rejected: "${other.g.error}"`);
  A.ws.close(); B.ws.close();
}
console.log(`E2E OK (${shotsTotal} relay shots)`);
process.exit(0);
