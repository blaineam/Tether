// Two-client Zap duel through the relay: host + guest, real WASM core on both,
// the exact web ZapGame state machine, scripted answers. Verifies lockstep
// agreement (verdicts, draws, scores) and that Swift-compatible messages cross the wire.
// usage: node zap-e2e.mjs [host:port]
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { ZapGame } from '../web/public/zap-engine.js';
const require = createRequire(import.meta.url);
const w = require('../web/pkg-zap-node/zap_wasm.js');
const base = process.argv[2] || 'localhost:8799';
const packs = new URL('../web/public/zap/packs/', import.meta.url).pathname;
const loaded = new Set();
const prepare = async (cfg) => {
  for (const f of [`${cfg.categoryID}.json`, `${cfg.categoryID}.de.json`]) if (!loaded.has(f)) { loaded.add(f); w.load_pack(fs.readFileSync(packs + f, 'utf8')); }
  w.build_bank(JSON.stringify(['en']));
};
const { code } = await (await fetch(`http://${base}/api/new`)).json();
const open = () => new Promise((res) => { const ws = new WebSocket(`ws://${base}/ws/${code}`); const c = { ws, id: -1, host: -1, handlers: [] }; ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.t === 'welcome') { c.id = m.id; c.host = m.host; } c.handlers.forEach((h) => h(m)); }; ws.onopen = () => res(c); });
const A = await open(); const B = await open();
await new Promise((r) => setTimeout(r, 300));
if (A.id !== A.host) throw new Error('A should host');
const wire = [];
const mk = (c, name, script) => {
  const g = new ZapGame(w, {
    isHost: c.id === A.host, revealMs: 15, prepare,
    send: (text) => { wire.push([name, text]); c.ws.send(JSON.stringify({ t: 'msg', data: { k: 'zap', m: text } })); },
    onConfig: (cfg) => g.begin(cfg),
    onState: (s) => script(s),
  });
  c.handlers.push((m) => { if (m.t === 'msg' && m.data.k === 'zap') g.receive(m.data.m); });
  return g;
};
let doneCount = 0; const finished = new Promise((res) => { globalThis.__done = () => { if (++doneCount === 2) res(); }; });
const acted = new Set();
// A: always right and fast. B: right but slower on even rounds, wrong on odd rounds.
const scriptA = (s) => {
  const key = `A${s.phase}${s.round}`; if (acted.has(key)) return; acted.add(key);
  if (s.phase === 'answering') queueMicrotask(() => s.answer(s.q.correctIndex, 1.0 + s.round * 0.01));
  if (s.phase === 'drawing') queueMicrotask(() => { s.flip(4); s.flip(0); s.lock(); });
  if (s.phase === 'done') globalThis.__done();
};
const scriptB = (s) => {
  const key = `B${s.phase}${s.round}`; if (acted.has(key)) return; acted.add(key);
  if (s.phase === 'answering') queueMicrotask(() => s.answer(s.round % 2 ? (s.q.correctIndex + 1) % s.q.answers.length : s.q.correctIndex, 2.0));
  if (s.phase === 'drawing') queueMicrotask(() => { s.flip(8); s.flip(7); s.lock(); });
  if (s.phase === 'done') globalThis.__done();
};
const gA = mk(A, 'A', scriptA), gB = mk(B, 'B', scriptB);
await gA.hostStart('general', 4);
await Promise.race([finished, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout; phases ' + gA.phase + '/' + gB.phase + ' r' + gA.round + '/' + gB.round)), 15000))]);

const fail = (m) => { console.error('FAIL', m); process.exit(1); };
if (gA.cfg.seed !== gB.cfg.seed) fail('seed mismatch');
if (gA.score !== gB.oppScore || gB.score !== gA.oppScore) fail(`score disagreement A=${gA.score}/${gA.oppScore} B=${gB.score}/${gB.oppScore}`);
for (let r = 0; r < 4; r++) {
  // A is always correct and faster, so A wins every race and draws.
  if (gA.localPts.get(r) === undefined || gB.remotePts.get(r) !== gA.localPts.get(r)) fail(`round ${r} pot mismatch`);
}
const kinds = new Set(wire.map(([, t]) => Object.keys(JSON.parse(t))[0]));
for (const k of ['config', 'answer', 'flip', 'draw']) if (!kinds.has(k)) fail('missing message kind ' + k);
const cfgText = wire.find(([, t]) => t.startsWith('{"config"'))[1];
if (!/^\{"config":\{.*"categoryID":"general".*"seed":\d+/.test(cfgText)) fail('config wire shape ' + cfgText);
console.log([...gA.localPts].join(), [...gB.remotePts].join(), gA.cfg.seed);
console.log(`scores A=${gA.score} B=${gB.score}; wire kinds ${[...kinds].join(',')}`);
A.ws.close(); B.ws.close();
console.log('ZAP E2E OK'); process.exit(0);
