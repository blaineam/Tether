// Runs the Swift-derived Tilebreak golden vectors through the WASM build under Node:
// boards, full scripted games (taps/hints/shuffles/undos/rescues), layouts, scoring.
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const w = require('./pkg-node-tilebreak/tilebreak_wasm.js');
const g = JSON.parse(fs.readFileSync(new URL('../crates/tilebreak-core/tests/golden.json', import.meta.url), 'utf8'));
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
let n = 0, bad = 0;
const check = (ok, what) => { n++; if (!ok) { bad++; if (bad < 8) console.log('DIFF', what); } };
const cells = (v) => v.tiles.map((t) => [t.x, t.y, t.z, t.id]);

// layouts
const L = JSON.parse(w.layouts_json());
check(L.length === g.layouts.length, 'layout count');
L.forEach((l, i) => check(eq(l.positions.map((p) => [p.x, p.y, p.z]), g.layouts[i].positions) && l.id === g.layouts[i].id && l.name === g.layouts[i].name && l.mode === g.layouts[i].mode, 'layout ' + l.id));

// boards (all layouts x rules x seeds)
for (const b of g.boards) {
  const gm = new w.Game(b.seed, b.layout, b.rules);
  check(eq(JSON.parse(gm.view()).tiles.map((t) => t.id), b.ids), `board ${b.layout} ${b.rules} ${b.seed}`);
  gm.free();
}

// scoring
for (const s of g.scores) check(w.award(s.combo, s.seconds) === s.award, `award ${s.combo} ${s.seconds}`);

// full games
const outcome = (o) => JSON.parse(o).k;
let steps = 0;
for (const v of g.games) {
  const gm = new w.Game(v.seed, v.layout, v.rules);
  for (let i = 0; i < v.steps.length; i++) {
    const s = v.steps[i]; steps++;
    let res;
    if (s.op === 'tap') res = outcome(gm.tap(s.id, s.now));
    else if (s.op === 'hint') res = JSON.parse(gm.hint()) ? 'ok' : 'fail';
    else res = gm[s.op]() ? 'ok' : 'fail';
    const view = JSON.parse(gm.view());
    const tag = `${v.layout} ${v.rules} ${v.seed} step ${i}`;
    check(res === s.result, tag + ' result');
    check(view.score === s.score && view.combo === s.combo && view.bestCombo === s.bestCombo && view.matches === s.matches &&
          view.remaining === s.remaining && view.selected === (s.selected ?? null) &&
          eq(view.hinted ?? null, s.hinted ?? null) && view.didWin === s.win && view.didDeadlock === s.deadlock &&
          view.hintsUsed === s.hints && view.undosUsed === s.undos && view.shufflesUsed === s.shuffles && view.lastAward === s.lastAward, tag + ' state');
    if (s.board) check(eq(cells(view), s.board), tag + ' board');
  }
  check(eq(cells(JSON.parse(gm.view())), v.finalBoard), `final ${v.layout} ${v.seed}`);
  // save-state round trip determinism
  const h = gm.state_hash(); const copy = new w.Game('1', 'pebble', 'american');
  check(copy.restore(gm.state()) && copy.state_hash() === h, 'restore hash');
  gm.free(); copy.free();
}
console.log(`${n - bad}/${n} checks identical in WASM (${g.boards.length} boards, ${g.games.length} games, ${steps} steps)`);
process.exit(bad ? 1 : 0);
