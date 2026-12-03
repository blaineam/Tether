// Zap realtime match state machine. UI-free: the browser page and the Node e2e
// both drive it, with the WASM core doing all rules (order, scoring, grids, races).
// Mirrors Zap/Multiplayer/RealtimeGameViewModel.swift. Messages are the exact
// Swift RealtimeMessage JSON text, passed as strings (u64 seeds never touch JS numbers).

export const ANSWER_WINDOW = 15;

export class ZapGame {
  /** o: { isHost, send(text), onState(g), prepare(cfg)->Promise, revealMs?, now?() } */
  constructor(w, o) { this.w = w; this.o = { revealMs: 1900, now: () => performance.now() / 1000, ...o }; this.clear(); }

  clear() {
    this.phase = 'idle'; this.cfg = null; this.questions = []; this.round = 0;
    this.local = new Map(); this.remote = new Map(); this.localPts = new Map(); this.remotePts = new Map();
    this.remoteDraws = new Map(); this.decided = new Set(); this.pending = [];
    this.score = 0; this.oppScore = 0; this.flips = []; this.oppFlips = []; this.grid = null; this.selected = null;
    this.raceDeadline = null; this.verdict = null; this.qStart = 0; this.localRematch = false; this.remoteRematch = false;
    this.lastDraw = null;
  }
  get q() { return this.questions[this.round]; }
  get totalRounds() { return this.cfg ? this.cfg.totalRounds : 0; }
  emit() { this.o.onState && this.o.onState(this); }

  /** Host: pick the seed, announce it, then start. */
  async hostStart(categoryID, totalRounds = 7) {
    const b = new BigUint64Array(1); (globalThis.crypto || (await import('node:crypto')).webcrypto).getRandomValues(b);
    const seed = b[0].toString();
    const cfg = { categoryID, seed, totalRounds };
    this.o.send(this.w.msg_config(categoryID, seed, totalRounds));
    await this.begin(cfg);
  }

  async begin(cfg) {
    this.clear(); this.phase = 'loading'; this.cfg = cfg; this.emit();
    await this.o.prepare(cfg);
    this.questions = JSON.parse(this.w.match_questions_json(cfg.categoryID, cfg.seed, cfg.totalRounds));
    if (!this.questions.length) { this.phase = 'error'; this.emit(); return; }
    this.startRound(0);
    const q = this.pending; this.pending = []; q.forEach((m) => this.handle(m));
  }

  startRound(r) {
    this.round = r; this.phase = 'answering'; this.selected = null; this.raceDeadline = null; this.verdict = null;
    this.flips = []; this.oppFlips = []; this.grid = null; this.lastDraw = null; this.qStart = this.o.now(); this.emit();
    // The opponent may already have answered this round (they were faster to start it).
    const ra = this.remote.get(r); if (ra && ra.correct) this.raceDeadline = ra.seconds;
  }

  elapsed() { return this.o.now() - this.qStart; }
  tick() {
    if (this.phase !== 'answering') return;
    const e = this.elapsed();
    if (this.raceDeadline != null && e >= this.raceDeadline) return this.answer(-1, e);
    if (e >= ANSWER_WINDOW) this.answer(-1, ANSWER_WINDOW);
  }

  /** index < 0 = timeout. `seconds` override is for tests. */
  answer(index, seconds) {
    if (this.phase !== 'answering') return;
    const secs = seconds ?? this.elapsed(); const q = this.q;
    const correct = index === q.correctIndex;
    this.selected = index >= 0 ? index : null;
    this.local.set(this.round, { correct, seconds: secs });
    this.o.send(this.w.msg_answer(this.round, correct, 0, secs));
    if (this.remote.has(this.round)) this.adjudicate(this.round);
    else { this.phase = 'waiting'; this.emit(); }
  }

  /** Both answered round r: identical verdict on both devices, no arbiter. */
  adjudicate(r) {
    if (this.decided.has(r)) return;
    const la = this.local.get(r), ra = this.remote.get(r); if (!la || !ra) return;
    this.decided.add(r);
    const v = this.w.race_verdict(la.correct, la.seconds, ra.correct, ra.seconds, this.o.isHost);
    this.verdict = v === 1 ? 'local' : v === 2 ? 'remote' : 'nobody';
    if (v === 0) { this.localPts.set(r, 0); this.remotePts.set(r, 0); return this.reveal(); }
    if (v === 1) { this.grid = JSON.parse(this.w.grid_json(this.cfg.seed, r)); this.phase = 'drawing'; this.emit(); }
    else {
      this.phase = 'watching'; this.emit();
      const d = this.remoteDraws.get(r); if (d) this.applyRemoteDraw(r, d);
    }
  }

  outcome(r, slots) { return JSON.parse(this.w.draw_outcome_json(this.cfg.seed, r, JSON.stringify(slots))); }

  flip(slot) {
    if (this.phase !== 'drawing' || this.flips.includes(slot) || slot < 0 || slot > 8) return;
    this.flips.push(slot); this.o.send(this.w.msg_flip(this.round, slot));
    const o = this.outcome(this.round, this.flips);
    if (o.busted || o.cleared) return this.lock();
    this.emit();
  }
  lock() {
    if (this.phase !== 'drawing' || !this.flips.length) return;
    const r = this.round, o = this.outcome(r, this.flips);
    this.localPts.set(r, o.pot); this.score += o.pot; this.lastDraw = o;
    this.o.send(this.w.msg_draw(r, JSON.stringify(this.flips), o.busted, o.pot));
    this.reveal();
  }
  applyRemoteDraw(r, slots) {
    const o = this.outcome(r, slots); // never trust the wire pot: recompute from the shared seed
    this.oppFlips = slots.slice(); this.remotePts.set(r, o.pot); this.oppScore += o.pot; this.lastDraw = o;
    this.reveal();
  }

  reveal() {
    this.phase = 'reveal'; this.emit();
    const r = this.round;
    setTimeout(() => {
      if (this.round !== r || this.phase !== 'reveal') return;
      if (r + 1 >= this.cfg.totalRounds) { this.phase = 'done'; this.emit(); } else this.startRound(r + 1);
    }, this.o.revealMs);
  }

  rematch() { this.localRematch = true; this.o.send(this.w.msg_rematch()); this.maybeRematch(); this.emit(); }
  maybeRematch() {
    if (this.o.isHost && this.localRematch && this.remoteRematch) this.hostStart(this.cfg.categoryID, this.cfg.totalRounds);
  }

  /** Feed one relay payload (the Swift JSON text). */
  receive(text) {
    const v = this.w.msg_parse(text); if (!v) return;
    const m = JSON.parse(v);
    if (m.type === 'config') return this.o.onConfig ? this.o.onConfig(m) : this.begin(m);
    if (m.type === 'rematch') { this.remoteRematch = true; this.maybeRematch(); return this.emit(); }
    if (this.phase === 'idle' || this.phase === 'loading') { this.pending.push(m); return; }
    this.handle(m);
  }
  handle(m) {
    if (m.type === 'answer') {
      this.remote.set(m.round, { correct: m.correct, seconds: m.seconds });
      if (m.round === this.round) {
        if (this.phase === 'answering' && m.correct && this.raceDeadline == null) this.raceDeadline = m.seconds;
        if (this.local.has(m.round)) this.adjudicate(m.round); else this.emit();
      }
    } else if (m.type === 'flip') {
      if (m.round === this.round && this.phase === 'watching' && !this.oppFlips.includes(m.slot)) { this.oppFlips.push(m.slot); this.emit(); }
    } else if (m.type === 'draw') {
      this.remoteDraws.set(m.round, m.slots);
      if (m.round === this.round && this.phase === 'watching') this.applyRemoteDraw(m.round, m.slots);
    }
  }
}
