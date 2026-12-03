// Replays the Swift golden trajectories through the WASM build under Node:
// proves the browser core agrees with the Swift reference bit-for-bit.
// Build first: wasm-pack build crates/wiseflyer-wasm --target nodejs --release --out-dir ../../web/pkg-node-wiseflyer
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const w = require('./pkg-node-wiseflyer/wiseflyer_wasm.js');
const g = JSON.parse(fs.readFileSync(new URL('../crates/wiseflyer-core/tests/golden.json', import.meta.url), 'utf8'));
let n = 0, bad = 0;
const f64bits = (x) => { const b = new DataView(new ArrayBuffer(8)); b.setFloat64(0, x); return b.getBigUint64(0).toString(); };
for (const c of g.cases) {
  const game = new w.Game(c.seed, c.width, c.height);
  const inputs = new Set(c.inputs);
  for (let i = 0; i < c.frames.length; i++) {
    const f = i + 1;
    const ev = game.step(inputs.has(f));
    const got = [String(game.frame()), game.y_bits(), game.vy_bits(), f64bits(game.scroll()), String(game.score()),
      String((game.started() ? 1 : 0) | (game.dead() ? 2 : 0)), game.state_hash(), String(ev)];
    n++;
    if (got.join() !== c.frames[i].join()) { bad++; if (bad < 4) console.log('DIFF', c.name, f, got, c.frames[i]); break; }
  }
  const snap = Buffer.from(game.snapshot()).toString('hex');
  if (snap !== c.finalSnapshot) { bad++; console.log('SNAPSHOT DIFF', c.name); }
  const g2 = new w.Game('1', 0, 0); // restore into a different game
  if (!g2.restore(game.snapshot()) || g2.state_hash() !== game.state_hash()) { bad++; console.log('RESTORE DIFF', c.name); }
  const gg = new w.Game(c.seed, c.width, c.height);
  for (let i = 0; i < c.gaps.length; i++) if (f64bits(gg.gap_at(i)) !== c.gaps[i]) { bad++; console.log('GAP DIFF', c.name, i); break; }
}
// Swift-encoded models round-trip through the Rust (WASM) serde types.
const m2 = JSON.parse(w.match_roundtrip_json(g.matchJSON)), m1 = JSON.parse(g.matchJSON);
const dq = (a, b) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
function sortKeys(o) { return Array.isArray(o) ? o.map(sortKeys) : o && typeof o === 'object' ? Object.fromEntries(Object.keys(o).sort().map(k => [k, sortKeys(o[k])])) : o; }
if (!dq(m1, m2)) { bad++; console.log('MATCH JSON DIFF'); }
// u64 seed beyond 2^53 survives inside the Rust string output
if (!w.match_roundtrip_json(g.matchJSON).includes('18446744073709551615')) { bad++; console.log('U64 SEED LOST'); }
if (!dq(JSON.parse(w.ghost_roundtrip_json(g.ghostJSON)), JSON.parse(g.ghostJSON))) { bad++; console.log('GHOST JSON DIFF'); }
console.log(`${n - bad}/${n} frames identical in WASM (${g.cases.length} cases)`);
process.exit(bad ? 1 : 0);
