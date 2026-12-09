// Tilebreak play sessions over the Tether relay. No DOM, no network code of its
// own: the page and relay/e2e-tilebreak.mjs both feed it `send(data, to?)` and
// call `onMsg(from, data)`. `Game` is the wasm class (web or nodejs build).
//
// Modes
//   solo  one local Game, no messages.
//   race  every peer plays its OWN Game from the same (seed, layout, rules), so the
//         boards are identical (and so are their shuffles). Peers broadcast progress.
//   coop  ONE shared board. Everybody holds an identical Game; only the host mutates
//         it first. Guests send `tb-try`, the host validates + applies in arrival
//         order and broadcasts `tb-apply {seq, op, t, h}`; guests replay it with the
//         host's timestamp `t`, so scores/shuffles match bit for bit. `h` is the
//         state hash after the move: a mismatch triggers a full `tb-state` resync.
//
// Relay limits to respect: 16 KB/message, 40 msg/s/peer, 8 peers.

export const MODES = ['solo', 'race', 'coop'];

export class Session {
  constructor({ Game, send = () => {}, now = () => Date.now(), onChange = () => {} }) {
    Object.assign(this, { Game, send, now, onChange });
    this.meId = -1; this.hostId = -1;
    this.game = null; this.mode = 'solo'; this.cfg = null;
    this.t0 = 0; this.seq = 0; this.counts = {}; this.prog = {};
    this.desyncs = 0; this.resyncs = 0; this.maxMsg = 0;
  }

  get isHost() { return this.meId === this.hostId; }
  setIdentity(meId, hostId) { this.meId = meId; this.hostId = hostId; }
  elapsed() { return Math.max(0, Math.floor(this.now() - this.t0)); }
  view() { return this.game ? JSON.parse(this.game.view()) : null; }

  _send(data, to) {
    const n = JSON.stringify(data).length;
    if (n > this.maxMsg) this.maxMsg = n;
    this.send(data, to);
  }

  /** Host (or solo) starts a game. cfg: {seed, layout, rules, mode}. */
  start(cfg) {
    this._begin({ ...cfg });
    if (cfg.mode !== 'solo') this._send({ k: 'tb-start', ...cfg });
  }

  _begin(d) {
    if (this.game) { try { this.game.free(); } catch {} }
    this.cfg = { seed: d.seed, layout: d.layout, rules: d.rules, mode: d.mode };
    this.mode = d.mode;
    this.game = new this.Game(d.seed, d.layout, d.rules);
    this.t0 = this.now() - (d.t || 0);
    this.seq = d.seq || 0;
    this.counts = d.counts && typeof d.counts === "object" ? d.counts : {};
    this.prog = {};
    if (d.state && !this.game.restore(d.state)) this._requestSync();
    this.onChange({ type: 'start' });
  }

  /** Local player input. a: {op:'tap',id} | {op:'match',a,b} | {op:'hint'|'shuffle'|'undo'|'rescue'}. */
  act(a) {
    if (!this.game) return false;
    if (this.mode === 'coop') {
      if (this.isHost) return this._hostApply(a, this.meId);
      this._send({ k: 'tb-try', ...a }, this.hostId);
      return true;
    }
    const res = this._exec(a, this.elapsed());
    if (this.mode === 'race') this._sendProgress();
    this.onChange({ type: 'local', res });
    return res;
  }

  _exec(a, t) {
    const g = this.game;
    switch (a.op) {
      case 'tap': return JSON.parse(g.tap(a.id, t)).k;
      case 'match': return g.try_match(a.a, a.b, t);
      case 'hint': return JSON.parse(g.hint()) !== null;
      case 'shuffle': return g.shuffle();
      case 'undo': return g.undo();
      case 'rescue': return g.rescue();
    }
    return false;
  }

  _hostApply(a, by) {
    const t = this.elapsed();
    const ok = this._exec(a, t);
    if (!ok) return false;
    this.seq++;
    if (a.op === 'match') this.counts[by] = (this.counts[by] || 0) + 1;
    this._send({ k: 'tb-apply', seq: this.seq, op: a.op, a: a.a, b: a.b, t, by, h: this.game.state_hash() });
    this.onChange({ type: 'apply', by, op: a.op });
    return true;
  }

  _sendProgress() {
    const v = this.view();
    const p = { k: 'tb-prog', r: v.remaining, s: v.score, m: v.matches, w: v.didWin, d: v.didDeadlock, t: this.elapsed() };
    this.prog[this.meId] = p;
    this._send(p);
  }

  _requestSync() { this.resyncs++; if (!this.isHost) this._send({ k: 'tb-sync' }, this.hostId); }

  /** A peer joined: the host brings late joiners up to date. */
  onPeerJoin(id) {
    if (this.isHost && this.game && this.mode !== 'solo') this._sendState(id, true);
  }

  _sendState(to, asStart) {
    const base = { seed: this.cfg.seed, layout: this.cfg.layout, rules: this.cfg.rules, mode: this.mode,
                   state: this.game.state(), seq: this.seq, t: this.elapsed(), counts: this.counts };
    this._send({ k: asStart ? 'tb-start' : 'tb-state', ...base }, to);
  }

  onMsg(from, d) {
    if (!d || typeof d.k !== 'string' || !d.k.startsWith('tb-')) return;
    switch (d.k) {
      case 'tb-start':
        if (from === this.hostId) this._begin(d);
        break;
      case 'tb-try':
        if (this.isHost && this.mode === 'coop' && this.game) this._hostApply(d, from);
        break;
      case 'tb-apply': {
        if (from !== this.hostId || this.mode !== 'coop' || !this.game) break;
        if (d.seq <= this.seq) break;
        if (d.seq !== this.seq + 1) { this.desyncs++; this._requestSync(); break; }
        const ok = this._exec(d, d.t);
        if (!ok || this.game.state_hash() !== d.h) { this.desyncs++; this._requestSync(); break; }
        this.seq = d.seq;
        if (d.op === 'match') this.counts[d.by] = (this.counts[d.by] || 0) + 1;
        this.onChange({ type: 'apply', by: d.by, op: d.op });
        break;
      }
      case 'tb-sync':
        if (this.isHost && this.game) this._sendState(from, false);
        break;
      case 'tb-state':
        if (from !== this.hostId || !this.game) break;
        if (this.game.restore(d.state)) { this.seq = d.seq; this.counts = d.counts && typeof d.counts === "object" ? d.counts : {}; this.t0 = this.now() - (d.t || 0); }
        this.onChange({ type: 'resync' });
        break;
      case 'tb-prog':
        if (this.mode === 'race') { this.prog[from] = d; this.onChange({ type: 'prog', from }); }
        break;
    }
  }

  /** Race standings: finishers by time, then everyone else by tiles left, then score. */
  standings() {
    const n = (x) => (Number.isFinite(+x) ? +x : 0); // peer-supplied: coerce before it can reach innerHTML
    const rows = Object.entries(this.prog).map(([id, p]) => ({ id: +id, r: n(p.r), s: n(p.s), m: n(p.m), w: !!p.w, d: !!p.d, t: n(p.t) }));
    return rows.sort((a, b) => (b.w - a.w) || (a.w && b.w ? a.t - b.t : (a.r - b.r) || (b.s - a.s)));
  }
}
