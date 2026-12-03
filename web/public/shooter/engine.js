// UI-free turn-based match state machine for Pinline / Ridgeshot over the Tether relay.
// Shared by the web page and relay/shooter-e2e.mjs. All rules (stations, physics, scoring,
// turn order, outcome) live in the WASM core; this file only moves messages.
//
// Wire (relay `msg.data`, always `{k:'shooter', ...}`; u64 seeds stay exact because matches/shots
// travel as the exact Swift-compatible JSON *text*):
//   {t:'hello', name}                              guest -> host
//   {t:'start', game, match:<match json text>}    host  -> all
//   {t:'shot',  script:[[n,ax,ay,action,aid],..], shot:<shot json text>}
//        shooter -> other. The receiver RE-SIMULATES the script with the deterministic core from the
//        shot seed both sides derive, and rejects the shot unless it equals the claimed result.
//   {t:'rematch'}                                  host  -> all (host then sends a fresh 'start')
export const K = 'shooter';

export const randomSeed = () => {
  const b = new BigUint64Array(1);
  globalThis.crypto.getRandomValues(b);
  return (b[0] || 1n).toString();
};
const uuid = () => (globalThis.crypto?.randomUUID?.() ?? '00000000-0000-4000-8000-000000000000').toUpperCase();
const toSegments = (script) => script.map(([n, ax, ay, action, aid]) => ({ n, ax, ay, action, aid }));

export class ShooterGame {
  constructor(w, { send, isHost, name = 'Player', onChange = () => {} }) {
    this.w = w; this.sendRaw = send; this.isHost = isHost; this.name = name; this.onChange = onChange;
    this.game = null; this.matchJson = null; this.view = null; this.guestName = 'Guest';
    this.mySlot = isHost ? 'one' : 'two';
    this.lastShot = null; this.error = null; this.log = [];
  }
  send(o) { this.sendRaw({ k: K, ...o }); }

  /** Host: create + broadcast a match. */
  hostStart({ game, format = 'quickfire', mode = 'olympic', seed = randomSeed(), guestName, solo = false } = {}) {
    if (guestName) this.guestName = guestName;
    this.opts = { game, format, mode };
    const mj = this.w.new_match_json(game, uuid(), format, mode, seed, this.name, solo ? 'Solo' : this.guestName, solo);
    this.apply(game, mj);
    if (!solo) this.send({ t: 'start', game, match: mj });
  }
  sayHello() { this.send({ t: 'hello', name: this.name }); }

  apply(game, matchJson) {
    this.game = game; this.matchJson = matchJson;
    this.view = JSON.parse(this.w.match_view_json(game, matchJson));
    this.lastShot = null;
    this.onChange(this);
  }

  receive(d) {
    if (!d || d.k !== K) return;
    try {
      if (d.t === 'hello' && this.isHost) { this.guestName = String(d.name || 'Guest').slice(0, 16); this.onChange(this); }
      else if (d.t === 'start' && !this.isHost) {
        const v = JSON.parse(this.w.match_view_json(d.game, d.match));
        this.apply(d.game, d.match); this.guestName = v.player2.displayName;
      } else if (d.t === 'shot') this.acceptRemote(d);
      else if (d.t === 'rematch' && this.isHost) { /* host UI decides */ }
    } catch (e) { this.fail('bad message: ' + e.message); }
  }

  fail(msg) { this.error = msg; this.log.push(msg); this.onChange(this); }

  get turnSlot() { return this.view?.currentShooter; }
  get inProgress() { return this.view && this.view.outcome === 'inProgress'; }
  get myTurn() { return !!this.inProgress && this.turnSlot === this.mySlot; }
  get solo() { return this.view?.player2?.id === 'local.solo'; }
  station() { return JSON.parse(this.w.current_station_json(this.game, this.matchJson)); }
  shotSeed(slot = this.turnSlot) {
    const v = this.view;
    return this.w.shot_seed(v.rangeSeed, v.endIndex, v.arrowIndex, slot === 'two', v.shotsPerEnd);
  }
  marks() { return JSON.parse(this.w.marks_json(this.game, this.station().distanceMeters)); }

  /** Pure replay of a recorded input script for the current station/slot (what both peers run). */
  replay(script, slot = this.turnSlot) {
    const v = this.view; const st = this.station();
    const r = JSON.parse(this.w.run_script_json(this.game, JSON.stringify(st), v.endIndex, v.arrowIndex,
      this.shotSeed(slot), JSON.stringify(toSegments(script))));
    return r.shot; // null if the script never fired
  }

  /** Local player fired: commit the recorded script. Returns the Shot or null. */
  commitLocal(script, liveShotJson) {
    if (!this.myTurn && !this.solo) return null;
    const shot = this.replay(script);
    if (!shot) return null;
    if (liveShotJson && JSON.stringify(JSON.parse(liveShotJson)) !== JSON.stringify(shot)) this.fail('live sim != replay (bug)');
    this.record(shot);
    if (!this.solo) this.send({ t: 'shot', script, shot: JSON.stringify(shot) });
    return shot;
  }

  acceptRemote(d) {
    const opp = this.mySlot === 'one' ? 'two' : 'one';
    if (!this.inProgress || this.turnSlot !== opp) return this.fail('shot out of turn');
    const mine = this.replay(d.script, opp);
    if (!mine) return this.fail('script did not fire');
    if (d.shot) {
      // compare as parsed values (key order is irrelevant; every number must be identical)
      if (JSON.stringify(sortKeys(JSON.parse(d.shot))) !== JSON.stringify(sortKeys(mine))) return this.fail('claimed shot != re-simulated shot (rejected)');
    }
    this.record(mine);
  }

  record(shot) {
    const mj = this.w.record_shot_json(this.game, this.matchJson, JSON.stringify(shot));
    this.matchJson = mj;
    this.view = JSON.parse(this.w.match_view_json(this.game, mj));
    this.lastShot = shot;
    this.onChange(this);
  }
}

const sortKeys = (v) => Array.isArray(v) ? v.map(sortKeys)
  : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v;

/** Records a fixed-step input stream as a compact run-length script (see shooter-core `Segment`). */
export class ScriptRecorder {
  constructor() { this.segs = []; }
  /** One call per sim step, with already-quantized inputs. */
  push(ax, ay, action, aid) {
    const last = this.segs[this.segs.length - 1];
    if (last && action === 0 && last[1] === ax && last[2] === ay && last[4] === aid) last[0]++;
    else this.segs.push([1, ax, ay, action, aid]);
  }
}
export const quant = (v) => Math.round(v * 1000) / 1000;
