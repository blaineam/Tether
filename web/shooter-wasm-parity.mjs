// Runs the Swift golden vectors (real PinlineCore/RidgeshotCore + reference sim) through the
// WASM build under Node: proves browser results are bit-identical to Apple/native.
import fs from 'node:fs';
import * as w from './public/shooter/wasm/shooter_wasm.js';
w.initSync({ module: fs.readFileSync(new URL('./public/shooter/wasm/shooter_wasm_bg.wasm', import.meta.url)) });
const g = JSON.parse(fs.readFileSync(new URL('../crates/shooter-core/tests/golden.json', import.meta.url), 'utf8'));
const deepEq = (a, b) => Object.is(a, b) || (a && b && typeof a === 'object' && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => deepEq(a[k], b[k])));
const norm = (m) => { // Swift encodes [PlayerSlot:[Shot]] as a flat array; order is unspecified
  if (Array.isArray(m.shotsByPlayer)) { const o = {}; for (let i = 0; i < m.shotsByPlayer.length; i += 2) o[m.shotsByPlayer[i]] = m.shotsByPlayer[i + 1]; m.shotsByPlayer = o; }
  return m;
};
let n = 0, bad = 0;
const check = (ok, what) => { n++; if (!ok) { bad++; if (bad < 8) console.log('DIFF', what); } };

for (const game of ['pinline', 'ridgeshot']) {
  const gg = g[game];
  for (const m of gg.matches) check(deepEq(JSON.parse(w.stations_json(game, m.matchJson)), JSON.parse(m.stationsJson)), `${game} stations ${m.seed}`);
  for (const sg of gg.shots) {
    const r = JSON.parse(w.run_script_json(game, sg.stationJson, sg.end, sg.shot, sg.seed, JSON.stringify(sg.script)));
    check(!!r.shot === sg.fired && r.stage === sg.finalStage, `${game} stage ${sg.seed}`);
    if (r.shot) check(Object.is(r.shot.hitPoint.xMeters, sg.hit[0]) && Object.is(r.shot.hitPoint.yMeters, sg.hit[1]) &&
      Object.is(r.shot.aimOffset.xMeters, sg.aim[0]) && Object.is(r.shot.aimOffset.yMeters, sg.aim[1]) &&
      r.shot.score === sg.score && Object.is(r.shot.holdSeconds, sg.hold), `${game} shot ${sg.seed}`);
  }
  for (const pt of gg.playthroughs) {
    let m = pt.initialJson;
    for (const ps of pt.steps) {
      const st = JSON.parse(w.current_station_json(game, m));
      check(deepEq(st, JSON.parse(ps.shot.stationJson)), `${game} current station`);
      const shot = JSON.parse(w.run_script_json(game, ps.shot.stationJson, ps.shot.end, ps.shot.shot, ps.shot.seed, JSON.stringify(ps.shot.script))).shot;
      check(deepEq(shot, JSON.parse(ps.shotJson)), `${game} replayed shot (wire-exact)`);
      m = w.record_shot_json(game, m, ps.shotJson);
      if (ps.afterJson) check(deepEq(norm(JSON.parse(m)), norm(JSON.parse(ps.afterJson))), `${game} match after`);
    }
    // portable codec round-trip
    const enc = w.payload_encode(game, m);
    check(enc.startsWith('d.') && deepEq(norm(JSON.parse(w.payload_decode(game, enc))), norm(JSON.parse(m))), `${game} codec`);
  }
}
console.log(`${n - bad}/${n} checks identical in WASM`);
process.exit(bad ? 1 : 0);
