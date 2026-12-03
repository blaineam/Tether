// Kern race sessions over the Tether relay. No DOM, no network code of its own: the
// page and relay/e2e-kern.mjs both feed it `send(data, to?)` and call `onMsg(from, data)`.
//
// Everyone races the SAME board. The host picks (mode, world, seed); every peer builds
// the board locally with `KernEngine.free_json(mode, world, seed, "[]")` (a daily is
// just free_json with the day's world and seed, so the host sends those explicitly and
// nobody needs the same calendar day). Scoring is the shared par-normalized formula,
// score(earnedPoints, parPoints, parWords, playedSeconds), computed locally by every
// client from the integers each peer reports, so all scoreboards agree.
//
// Wire messages (all `{k: ...}`; relay limit 16 KB, these are tiny):
//   kn-start {round, mode, world, seed:"<u64 decimal>", daily:bool}   host -> all (and to late joiners)
//   kn-prog  {round, pts, n, done, ms}                               everyone -> all
//        pts = points earned, n = words found, done = score locked, ms = played milliseconds
export const MODES = ['wheel', 'search', 'chain'];

export class Session {
  constructor({ eng, score, pointsFor, worlds, send = () => {}, now = () => Date.now(), onChange = () => {} }) {
    Object.assign(this, { eng, scoreFn: score, pointsFor, worlds, send, now, onChange });
    this.meId = -1; this.hostId = -1;
    this.round = 0; this.cfg = null; this.board = null;
    this.found = []; this.done = false; this.prog = {};
    this.played = 0; this.since = null; this.finalMs = null;
  }

  get isHost() { return this.meId === this.hostId; }
  get active() { return !!this.board; }
  setIdentity(meId, hostId) { this.meId = meId; this.hostId = hostId; }

  // ----- clock (runs only while the player is looking at the board) -----
  elapsedMs() { return Math.floor(this.played + (this.since != null ? this.now() - this.since : 0)); }
  pause() { if (this.since != null) { this.played += this.now() - this.since; this.since = null; } }
  resume() { if (this.board && !this.done && this.since == null) this.since = this.now(); }

  // ----- host -----
  /** Host starts (or restarts) a round. opts: {mode, daily, day:[y,m,d]}. */
  start(opts) {
    const mode = opts.mode;
    let world, seed;
    if (opts.daily) {
      const [y, m, d] = opts.day;
      world = this.eng.world_of_day(y, m, d);
      seed = this.eng.daily_seed(mode, y, m, d);
    } else {
      world = this.worlds[Math.floor(Math.random() * this.worlds.length)];
      seed = ((BigInt(Math.floor(Math.random() * 2 ** 32)) << 32n) | BigInt(Math.floor(Math.random() * 2 ** 32))).toString();
    }
    const msg = { k: 'kn-start', round: this.round + 1, mode, world, seed, daily: !!opts.daily };
    this._begin(msg);
    this.send(msg);
    this._broadcast();
  }

  _begin(d) {
    this.round = d.round;
    this.cfg = { mode: d.mode, world: d.world, seed: String(d.seed), daily: !!d.daily };
    this.board = JSON.parse(this.eng.free_json(d.mode, d.world, String(d.seed), '[]'));
    this.found = []; this.done = false; this.finalMs = null; this.prog = {};
    this.played = 0; this.since = this.now(); this._last = 0;
    this.onChange({ type: 'start' });
  }

  // ----- play -----
  isValid(word) {
    const b = this.board, m = this.cfg.mode;
    if (m === 'wheel') return b.wheel.placements.some((p) => p.word === word) || b.wheel.bonusWords.includes(word);
    if (m === 'search') return b.search.placements.some((p) => p.word === word);
    return b.chain.allWords.includes(word);
  }
  earned() { return this.found.reduce((a, w) => a + this.pointsFor(w.length), 0); }
  allPlacedFound() {
    const b = this.board, m = this.cfg.mode;
    const ps = m === 'wheel' ? b.wheel.placements : m === 'search' ? b.search.placements : null;
    return ps ? ps.every((p) => this.found.includes(p.word)) : false;
  }

  /** Returns 'ok' | 'dup' | 'bad' | 'locked'. */
  submit(raw) {
    if (!this.board || this.done) return 'locked';
    const w = String(raw).trim().toLowerCase();
    if (this.found.includes(w)) return 'dup';
    if (w.length < 3 || !this.isValid(w)) return 'bad';
    this.found.push(w);
    if (this.allPlacedFound()) this.finish(); else { this._broadcast(); this.onChange({ type: 'local' }); }
    return 'ok';
  }

  finish() {
    if (!this.board || this.done) return;
    this.pause();
    this.done = true;
    this.finalMs = this.elapsedMs();
    this._broadcast();
    this.onChange({ type: 'local' });
  }

  scoreOf(p) { return this.board ? this.scoreFn(p.pts, this.board.parPoints, this.board.parWords, p.ms / 1000) : 0; }
  myProg() { return { round: this.round, pts: this.earned(), n: this.found.length, done: this.done, ms: this.done ? this.finalMs : this.elapsedMs() }; }
  // Progress is coalesced to ~4 msg/s (the relay allows 40/s per peer; a fast chain run can
  // find dozens of words a second). The newest state always goes out: a trailing flush
  // carries the final `done`.
  _broadcast(to) {
    if (!this.board) return;
    const p = this.myProg();
    this.prog[this.meId] = p;
    if (to != null) { this.send({ k: 'kn-prog', ...p }, to); return; }
    const t = this.now();
    if (!this._last || t - this._last >= 250) this._flush();
    else if (!this._timer) this._timer = setTimeout(() => this._flush(), 250 - (t - this._last));
  }
  _flush() {
    if (this._timer) { clearTimeout(this._timer); this._timer = null; }
    if (!this.board) return;
    this._last = this.now();
    this.send({ k: 'kn-prog', ...this.myProg() });
  }

  // ----- relay events -----
  onPeerJoin(id) {
    if (!this.board) return;
    if (this.isHost) this.send({ k: 'kn-start', round: this.round, ...this.cfg }, id);
    this._broadcast(id);
  }
  onPeerLeave(id) { delete this.prog[id]; this.onChange({ type: 'leave', id }); }

  onMsg(from, d) {
    if (!d || typeof d.k !== 'string' || !d.k.startsWith('kn-')) return;
    if (d.k === 'kn-start') {
      if (from !== this.hostId) return;
      if (d.round === this.round && this.board) return; // already in this round (late-join resend)
      if (!MODES.includes(d.mode) || typeof d.seed !== 'string' || !/^\d+$/.test(d.seed)) return;
      if (!this.worlds.includes(d.world)) return;
      this._begin(d);
      this._broadcast();
    } else if (d.k === 'kn-prog') {
      if (d.round !== this.round || !this.board) return;
      if (![d.pts, d.n, d.ms].every(Number.isFinite)) return;
      this.prog[from] = { round: d.round, pts: d.pts, n: d.n, done: !!d.done, ms: d.ms };
      this.onChange({ type: 'prog', from });
    }
  }

  /** Finished players by score (ties: faster), then the rest by points. */
  standings() {
    return Object.entries(this.prog).map(([id, p]) => ({ id: +id, ...p, score: this.scoreOf(p) }))
      .sort((a, b) => (b.done - a.done) || (a.done ? (b.score - a.score) || (a.ms - b.ms) : (b.pts - a.pts) || (a.ms - b.ms)));
  }
}
