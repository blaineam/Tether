// Runs the Swift golden rounds through the WASM build under Node: proves the
// browser engine (wasm libm) agrees with Apple libm bit-for-bit.
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const w = require('./pkg-node/triadd_wasm.js');
const g = JSON.parse(fs.readFileSync(new URL('../crates/triadd-core/tests/golden.json', import.meta.url), 'utf8'),
  // keep numbers exact enough: compare via re-serialization of both sides
);
const deepEq = (a, b) => Object.is(a, b) || (a && b && typeof a === 'object' && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => deepEq(a[k], b[k])));
let n = 0, bad = 0;
for (const v of g.matches) {
  for (let i = 0; i < v.rounds.length; i++) {
    const got = JSON.parse(w.round_json(v.seed, v.baseMode === 'subtractive', i));
    n++;
    if (!deepEq(got, v.rounds[i])) { bad++; if (bad < 4) console.log('DIFF', v.seed, v.baseMode, i); }
  }
}
console.log(`${n - bad}/${n} rounds identical in WASM`);
process.exit(bad ? 1 : 0);
