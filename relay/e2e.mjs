// Two-client end-to-end: host + guest through the relay, WASM engine on both.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const w = require('../web/pkg-node/triadd_wasm.js');
const base = process.argv[2] || 'localhost:8799';
const { code } = await (await fetch(`http://${base}/api/new`)).json();
const open = () => new Promise((res) => { const ws = new WebSocket(`ws://${base}/ws/${code}`); const q = []; ws.onmessage = (e) => q.push(JSON.parse(e.data)); ws.onopen = () => res({ ws, q }); });
const A = await open(); const B = await open();
await new Promise((r) => setTimeout(r, 300));
const wel = (c) => c.q.find((m) => m.t === 'welcome');
console.log('host id', wel(A).id, 'guest id', wel(B).id, 'host=', wel(B).host);
const seed = '1234567890123';
A.ws.send(JSON.stringify({ t: 'msg', data: { k: 'start', seed } }));
await new Promise((r) => setTimeout(r, 200));
const got = B.q.find((m) => m.t === 'msg' && m.data.k === 'start');
if (!got || got.data.seed !== seed) throw new Error('guest did not receive start');
// Both compute the same round from the seed, independently.
const ra = w.round_json(seed, false, 7), rb = w.round_json(got.data.seed, false, 7);
if (ra !== rb) throw new Error('round mismatch');
A.ws.close(); await new Promise((r) => setTimeout(r, 200));
const leave = B.q.find((m) => m.t === 'leave');
console.log('leave host migrated to', leave.host);
if (leave.host !== wel(B).id) throw new Error('host did not migrate');
console.log('E2E OK'); process.exit(0);
