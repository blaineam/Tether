// Runs the Swift golden Kern vectors through the WASM build under Node:
// proves the browser engine matches the iOS KernCore bit-for-bit.
//   wasm-pack build crates/kern-wasm --target nodejs --release --out-dir ../../web/pkg-node-kern
//   node web/kern-wasm-parity.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
const require = createRequire(import.meta.url);
const w = require('./pkg-node-kern/kern_wasm.js');
const data = new URL('../crates/kern-core/data/', import.meta.url).pathname;
const g = JSON.parse(fs.readFileSync(new URL('../crates/kern-core/tests/golden.json', import.meta.url), 'utf8'));

const worlds = {};
for (const f of fs.readdirSync(path.join(data, 'worlds'))) {
  worlds[f.replace('.resonance.txt', '')] = fs.readFileSync(path.join(data, 'worlds', f), 'utf8');
}
const eng = new w.KernEngine(fs.readFileSync(path.join(data, 'kern.dawg')),
  fs.readFileSync(path.join(data, 'common.txt'), 'utf8'), JSON.stringify(worlds));

let n = 0, bad = 0;
const check = (ok, what) => { n++; if (!ok) { bad++; if (bad < 8) console.log('DIFF', what); } };

for (const s of g.seeds) {
  const [y, m, d] = s.date.split('-').map(Number);
  check(eng.daily_seed(s.mode, y, m, d) === s.seed, `seed ${s.date} ${s.mode}`);
}
for (const [word, has, rank] of g.dict.probes) {
  check(eng.contains(word) === has && eng.common_rank(word) === rank, `dict ${word}`);
}
for (const v of g.dailies) {
  check(eng.world_of_day(v.y, v.m, v.d) === v.world, `world ${v.date}`);
  for (const mode of ['wheel', 'search', 'chain']) {
    const got = JSON.parse(eng.daily_json(mode, v.y, v.m, v.d));
    check(isDeepStrictEqual(got, v.boards[mode]), `daily ${v.date} ${mode}`);
  }
}
for (const v of g.free) {
  const got = JSON.parse(eng.free_json(v.mode, v.world, v.seed, '[]'));
  check(isDeepStrictEqual(got, v.board), `free ${v.world} ${v.seed} ${v.mode}`);
  const got2 = JSON.parse(eng.free_json(v.mode, v.world, v.nextSeed, JSON.stringify(v.recent)));
  check(isDeepStrictEqual(got2, v.next), `free-recent ${v.world} ${v.seed} ${v.mode}`);
}
for (const c of g.chains) {
  const got = JSON.parse(eng.chain_json(c.letters));
  check(isDeepStrictEqual(got.allWords, c.allWords) && got.parPoints === c.parPoints && got.parWords === c.parWords, `chain ${c.letters}`);
}
check(isDeepStrictEqual(Array.from({ length: 13 }, (_, i) => w.points_for_length(i)), g.scoring.points), 'points');
for (const v of g.scoring.scores) {
  check(w.score(v.earned, v.par, v.parWords, v.elapsed) === v.score, `score ${JSON.stringify(v)}`);
}
console.log(`${n - bad}/${n} Kern checks identical in WASM`);
process.exit(bad ? 1 : 0);
