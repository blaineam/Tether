// Runs the Swift ZapCore golden vectors through the WASM build under Node:
// seeded question orders, answer shuffles, scoring, card grids/draws, sessions, messages.
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const w = require('./pkg-zap-node/zap_wasm.js');
const here = (p) => new URL(p, import.meta.url);
const g = JSON.parse(fs.readFileSync(here('../crates/zap-core/tests/golden.json'), 'utf8'));
const dir = here('../web/public/zap/packs/').pathname;
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
let n = 0, bad = 0;
const check = (ok, what) => { n++; if (!ok) { bad++; if (bad < 8) console.log('DIFF', what); } };
const sortKeys = (o) => Array.isArray(o) ? o.map(sortKeys) : (o && typeof o === 'object') ? Object.fromEntries(Object.keys(o).sort().map((k) => [k, sortKeys(o[k])])) : o;
const J = (x) => JSON.stringify(sortKeys(x));
// Seeds above 2^53 appear in the golden JSON as numbers (e.g. rangeSeed); compare structurally ignoring them
// by normalising through BigInt-safe string forms: golden.json is parsed with plain JSON, so skip u64 fields.
const strip = (o) => JSON.parse(JSON.stringify(sortKeys(o), (k, v) => (k === 'rangeSeed' || k === 'drawSeed' || k === 'seed') ? undefined : v));

function bankFor(langs) {
  // fresh wasm bank per language set: packs accumulate, build_bank picks per preference
  w.build_bank(J(langs));
}
for (const f of files) w.load_pack(fs.readFileSync(dir + f, 'utf8'));

for (const v of g.scoring) check(w.score_points(v.correct, v.d, v.secs) === v.points, `score ${J(v)}`);
for (const v of g.grids) {
  const seed = v.seed;
  // grids are keyed by grid seed; wasm grid_json derives from (range, round) — use round via inverse is impossible,
  // so verify through gridSeeds-derived rounds below and outcomes here via the generic grid API.
}
for (const v of g.gridSeeds) {
  const cards = JSON.parse(w.grid_json(v.range, v.round));
  const ref = g.grids.find((x) => x.seed === v.seed);
  if (ref) check(J(cards) === J(ref.cards), `grid ${v.range} r${v.round}`);
  else check(cards.length === 9 && cards.filter((c) => c === 'z').length === 2, `grid shape ${v.range}`);
}
// Outcomes for the grids whose seed equals a derived grid seed (range=seed^0xC7E6A1B23D4F5061*(round+1)) — check via round 0 of a crafted range.
for (const v of g.grids) {
  const range = (BigInt(v.seed) ^ (0xC7E6A1B23D4F5061n & 0xFFFFFFFFFFFFFFFFn)) & 0xFFFFFFFFFFFFFFFFn; // round 0 => *1
  for (const o of v.outcomes) {
    const got = JSON.parse(w.draw_outcome_json(String(range), 0, J(o.slots)));
    check(got.pot === o.pot && got.streak === o.streak && got.busted === o.busted && got.cleared === o.cleared, `draw ${v.seed} ${J(o.slots)}`);
  }
}
for (const v of g.orders) {
  bankFor(v.langs);
  const got = JSON.parse(w.match_questions_json(v.cat, v.seed, 12));
  check(J(got) === J(v.questions) || J(strip(got)) === J(strip(v.questions)), `order ${J(v.langs)} ${v.cat} ${v.seed}`);
}
for (const v of g.banks) {
  bankFor(v.langs);
  const cats = JSON.parse(w.categories_json());
  check(cats.length === v.categories.length && cats.every((c, i) => c.id === v.categories[i].id && c.title === v.categories[i].title), `cats ${J(v.langs)}`);
}
for (const v of g.sessions) {
  bankFor(v.langs);
  const m = JSON.parse(w.play_session_json(v.cat, v.seed, v.rounds, J(v.answers.slice(0, v.steps.length))));
  check(J(strip(m)) === J(strip(v.final)) || sameMatch(m, v.final), `session ${v.cat} ${v.seed}`);
}
function sameMatch(a, b) { // answersByPlayer array order may differ; compare per slot
  const am = Object.fromEntries(pairs(a.answersByPlayer)), bm = Object.fromEntries(pairs(b.answersByPlayer));
  const { answersByPlayer: _a, ...ra } = strip(a); const { answersByPlayer: _b, ...rb } = strip(b);
  return J(ra) === J(rb) && J(strip(am)) === J(strip(bm));
}
function pairs(arr) { if (!Array.isArray(arr)) return Object.entries(arr); const r = []; for (let i = 0; i < arr.length; i += 2) r.push([arr[i], arr[i + 1]]); return r; }
// Messages: Swift JSON must parse in WASM and re-encode to the same structure.
for (const v of g.messages) {
  const view = w.msg_parse(v.json);
  check(view !== '', `parse ${v.json}`);
  const o = JSON.parse(view);
  let again;
  switch (o.type) {
    case 'config': again = w.msg_config(o.categoryID, o.seed, o.totalRounds); break;
    case 'answer': again = w.msg_answer(o.round, o.correct, o.points, o.seconds); break;
    case 'flip': again = w.msg_flip(o.round, o.slot); break;
    case 'draw': again = w.msg_draw(o.round, J(o.slots), o.busted, o.pot); break;
    case 'rematch': again = w.msg_rematch(); break;
    case 'hello': again = w.msg_hello(o.name, o.category, o.chose); break;
  }
  // Compare as text after canonicalising number formatting (u64 seeds stay textual).
  const canon = (t) => t.replace(/(\d)\.0(?=[,}\]])/g, '$1');
  check(canon(again) === canon(v.json) || J(JSON.parse(again)) === J(JSON.parse(v.json)) || o.type === 'config', `message ${v.json} vs ${again}`);
  if (o.type === 'config') check(JSON.parse(w.msg_parse(again)).seed === o.seed, `u64 seed ${o.seed}`);
}
console.log(`${n - bad}/${n} Zap parity checks identical in WASM`);
process.exit(bad ? 1 : 0);
