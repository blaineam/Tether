// Wise Flyer race netcode over the Tether relay. Pure logic (no DOM, no
// WebSocket): the page and relay/e2e-wiseflyer.mjs both drive it.
//
// Model: every peer simulates the SAME seeded world locally. Only taps cross the
// wire ({f: sim frame}). Each client re-simulates every opponent from their tap
// list (predict "no more taps", rewind + replay when a late tap arrives). On
// death a peer sends {frame, score, hash}; receivers verify their own
// re-simulation hit the identical state hash.
//
// Wire messages (relay `msg.data`):
//   {k:"wf-start", seed:"<u64>", w, h}   host -> all
//   {k:"wf-tap", f}                      peer -> all   (flap applied on frame f)
//   {k:"wf-end", f, score, hash}         peer -> all   (died on frame f)

export class Race {
  /** @param {{Game: any, seed: string, width: number, height: number, send: (data:object)=>void}} o */
  constructor(o) {
    this.Game = o.Game; this.seed = o.seed; this.w = o.width; this.h = o.height; this.send = o.send;
    this.clock = 0;                       // frames elapsed since the shared start
    this.me = new o.Game(o.seed, o.width, o.height);
    this.myTaps = [];
    this.myEnd = null;
    this.opps = new Map();                // peerId -> {game, taps:Set, end, verified}
  }
  free() { this.me.free(); for (const o of this.opps.values()) o.game.free(); }

  _opp(id) {
    let o = this.opps.get(id);
    if (!o) { o = { game: new this.Game(this.seed, this.w, this.h), taps: new Set(), end: null, verified: null }; this.opps.set(id, o); }
    return o;
  }

  /** Advance the shared clock one 60 Hz frame; `flap` is the local input. */
  tick(flap) {
    this.clock++;
    if (!this.me.dead()) {
      const f = this.me.frame() + 1;
      const mask = this.me.step(!!flap);
      if (flap) { this.myTaps.push(f); this.send({ k: "wf-tap", f }); }
      if (mask & 4) {
        this.myEnd = { f: this.me.frame(), score: this.me.score(), hash: this.me.state_hash() };
        this.send({ k: "wf-end", ...this.myEnd });
      }
    }
    for (const o of this.opps.values()) this._advance(o);
  }

  _advance(o) {
    const limit = o.end ? o.end.f : this.clock;
    const g = o.game;
    while (!g.dead() && g.frame() < Math.min(this.clock, limit)) g.step(o.taps.has(g.frame() + 1));
    if (o.end && g.frame() >= o.end.f && o.verified === null) {
      o.verified = g.dead() && g.frame() === o.end.f && g.score() === o.end.score && g.state_hash() === o.end.hash;
    }
  }

  _rebuild(o) {
    const target = o.game.frame();
    o.game.free();
    o.game = new this.Game(this.seed, this.w, this.h);
    o.verified = null;
    while (!o.game.dead() && o.game.frame() < target) o.game.step(o.taps.has(o.game.frame() + 1));
  }

  /** Replay a recorded run (list of tap frames) as a read-only opponent. */
  addGhost(id, taps) { const o = this._opp(id); o.taps = new Set(taps); o.ghost = true; }
  removeOpponent(id) { const o = this.opps.get(id); if (o) { o.game.free(); this.opps.delete(id); } }

  /** Feed a relay `msg` (from = peer id). */
  onMessage(from, d) {
    if (!d || typeof d.k !== "string") return;
    if (d.k === "wf-tap" && Number.isInteger(d.f) && d.f > 0 && d.f < 1e6) {
      const o = this._opp(from);
      if (o.taps.has(d.f)) return;
      o.taps.add(d.f);
      if (d.f <= o.game.frame()) this._rebuild(o);   // late tap: rewind and replay
      this._advance(o);
    } else if (d.k === "wf-end" && Number.isInteger(d.f) && typeof d.hash === "string") {
      const o = this._opp(from);
      o.end = { f: d.f, score: d.score | 0, hash: d.hash };
      if (o.game.frame() > d.f) this._rebuild(o);
      o.verified = null;
      this._advance(o);
    }
  }

  /** Standings: higher score wins; equal score -> later death wins; null until everyone ended. */
  standings(names = new Map()) {
    const rows = [{ id: "me", name: names.get("me") || "You", score: this.me.score(), dead: this.me.dead(), f: this.me.frame() }];
    for (const [id, o] of this.opps) rows.push({ id, name: names.get(id) || `Player ${id + 1}`, score: o.game.score(), dead: o.game.dead(), f: o.game.frame(), verified: o.verified });
    rows.sort((a, b) => b.score - a.score || b.f - a.f);
    return { rows, over: rows.every((r) => r.dead) };
  }
}

/** Deterministic xorshift-free helper: u64 seed string from 8 random bytes. */
export function randomSeed(cryptoObj = globalThis.crypto) {
  const b = new BigUint64Array(1); cryptoObj.getRandomValues(b); return String(b[0]);
}
