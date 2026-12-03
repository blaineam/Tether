//! Fixed-step, pure-arithmetic Wise Flyer simulation. Only + - * / are used on
//! f64 (IEEE-754 exact everywhere); no libm, no sqrt needed, no fused ops.
//! Rust never contracts a*b+c into FMA; the Swift reference is built so that it
//! does not either (explicit temporaries, `-Xcc -ffp-contract=off` equivalent
//! is the default for Swift).

use crate::pipes::PipeGenerator;
use tether_core::{fnv1a64, GameCore, SlotInput};

// ---- constants (derived from GamePhysics.swift / Scene.swift) ----
pub const DT: f64 = 1.0 / 60.0;
/// SpriteKit default world gravity 9.8 m/s² × 150 px/m.
pub const GRAVITY: f64 = 1470.0;
/// SKPhysicsBody default linearDamping.
pub const LINEAR_DAMPING: f64 = 0.1;
/// flapImpulse 40 / birdMass 0.1.
pub const FLAP_VELOCITY: f64 = 400.0;
pub const BIRD_W: f64 = 26.0;
pub const BIRD_H: f64 = 18.0;
pub const BIRD_X: f64 = 100.0;
pub const GAP_MULT: f64 = 9.0;
pub const MIN_PIPE_MULT: f64 = 1.5;
/// Pixels per frame at 60 fps (baseFloorSpeed).
pub const SCROLL_PER_FRAME: f64 = 3.0;
pub const PIPE_W: f64 = 52.0;
pub const FIRST_PIPE_PADDING: f64 = 100.0;
pub const SPACING_RATIO: f64 = 0.25;
pub const MIN_SPACING: f64 = 100.0;
pub const FLOOR_H: f64 = 108.0;

#[derive(Clone, Debug, PartialEq)]
pub struct Config {
    pub width: f64,
    pub height: f64,
    pub floor_h: f64,
}
impl Default for Config {
    fn default() -> Self { Config { width: 390.0, height: 844.0, floor_h: FLOOR_H } }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Event { Flap, Score(u32), Died }

#[derive(Clone, Debug)]
pub struct WiseFlyer {
    pub cfg: Config,
    pub frame: u32,
    pub started: bool,
    pub dead: bool,
    pub score: u32,
    pub y: f64,
    pub vy: f64,
    /// Total distance the world has scrolled.
    pub scroll: f64,
    pub gen: PipeGenerator,
    /// Gap-bottom Y for pipe i (generated lazily, in order).
    pub gaps: Vec<f64>,
    pub seed: u64,
}

impl WiseFlyer {
    pub fn gap_size(&self) -> f64 { BIRD_H * GAP_MULT }
    pub fn min_pipe(&self) -> f64 { BIRD_H * MIN_PIPE_MULT }
    /// Horizontal distance between consecutive pipe left edges.
    pub fn pitch(&self) -> f64 {
        let min_gap = self.cfg.floor_h + self.min_pipe();
        let max_gap = self.cfg.height - self.gap_size() - self.min_pipe();
        let off = max_gap - min_gap;
        let spacing = if off > 0.0 { f64::max(off * SPACING_RATIO, MIN_SPACING) } else { MIN_SPACING };
        PIPE_W + spacing
    }
    /// Left edge of pipe `i` at the current scroll.
    pub fn pipe_x(&self, i: usize) -> f64 {
        let x0 = self.cfg.width + FIRST_PIPE_PADDING + (i as f64) * self.pitch();
        x0 - self.scroll
    }
    fn ensure_gaps(&mut self, upto: usize) {
        while self.gaps.len() <= upto {
            let g = self.gen.next_gap_position(self.cfg.height, self.cfg.floor_h, self.gap_size(), self.min_pipe());
            self.gaps.push(g);
        }
    }
    pub fn gap_at(&mut self, i: usize) -> f64 { self.ensure_gaps(i); self.gaps[i] }
    /// Read-only gap lookup for renderers (None if not generated yet).
    pub fn gap_peek(&self, i: usize) -> Option<f64> { self.gaps.get(i).copied() }
    /// Canonical generation window: every pipe that can be on screen
    /// (left edge <= width + pitch) has its gap generated at the end of each
    /// step, so snapshots never depend on how a renderer queries gaps.
    fn ensure_visible(&mut self) {
        let p = self.pitch();
        let t = (p + self.scroll - FIRST_PIPE_PADDING) / p;
        let upto = if t > 0.0 { t as usize } else { 0 };
        self.ensure_gaps(upto);
    }

    fn collides(&mut self) -> bool {
        let hw = BIRD_W / 2.0;
        let hh = BIRD_H / 2.0;
        if self.y - hh <= self.cfg.floor_h || self.y + hh >= self.cfg.height { return true; }
        let (bl, br) = (BIRD_X - hw, BIRD_X + hw);
        let pitch = self.pitch();
        // first pipe whose right edge could still be at/after the bird
        let first = {
            let t = (self.scroll + BIRD_X - hw - self.cfg.width - FIRST_PIPE_PADDING - PIPE_W) / pitch;
            if t > 0.0 { t as usize } else { 0 }
        };
        let mut i = first;
        loop {
            let x = self.pipe_x(i);
            if x > br { break; }
            if x + PIPE_W >= bl {
                let g = self.gap_at(i);
                let top = g + self.gap_size();
                if self.y - hh <= g || self.y + hh >= top { return true; }
            }
            i += 1;
        }
        false
    }

    fn do_score(&mut self, ev: &mut Vec<Event>) {
        // a pipe is scored when its centre crosses the bird's centre
        let pitch = self.pitch();
        let target = self.score as usize;
        let cx = self.pipe_x(target) + PIPE_W / 2.0;
        let _ = pitch;
        if cx < BIRD_X {
            self.score += 1;
            ev.push(Event::Score(self.score));
        }
    }

    pub fn snapshot_bytes(&self) -> Vec<u8> {
        let mut b = Vec::with_capacity(64 + self.gaps.len() * 8);
        b.extend_from_slice(&self.frame.to_le_bytes());
        b.push(self.started as u8);
        b.push(self.dead as u8);
        b.extend_from_slice(&self.score.to_le_bytes());
        b.extend_from_slice(&self.y.to_bits().to_le_bytes());
        b.extend_from_slice(&self.vy.to_bits().to_le_bytes());
        b.extend_from_slice(&self.scroll.to_bits().to_le_bytes());
        b.extend_from_slice(&self.seed.to_le_bytes());
        b.extend_from_slice(&self.gen.rng.state.to_le_bytes());
        match self.gen.last_ratio {
            Some(r) => { b.push(1); b.extend_from_slice(&r.to_bits().to_le_bytes()); }
            None => { b.push(0); b.extend_from_slice(&0u64.to_le_bytes()); }
        }
        b.extend_from_slice(&(self.gaps.len() as u32).to_le_bytes());
        for g in &self.gaps { b.extend_from_slice(&g.to_bits().to_le_bytes()); }
        b
    }
}

impl GameCore for WiseFlyer {
    type Config = Config;
    /// `true` = flap this frame.
    type Input = bool;
    type Event = Event;

    fn new(seed: u64, cfg: Config) -> Self {
        let y = cfg.height / 2.0;
        let mut g = WiseFlyer { cfg, frame: 0, started: false, dead: false, score: 0, y, vy: 0.0, scroll: 0.0,
            gen: PipeGenerator::new(seed), gaps: Vec::new(), seed };
        g.ensure_visible();
        g
    }

    fn step(&mut self, inputs: &[SlotInput<bool>]) -> Vec<Event> {
        let mut ev = Vec::new();
        if self.dead { return ev; }
        self.frame += 1;
        let flap = inputs.iter().any(|i| i.input);
        if flap {
            self.started = true;
            self.vy = FLAP_VELOCITY; // velocity reset to 0 then +impulse/mass
            ev.push(Event::Flap);
        }
        if !self.started { return ev; }
        // semi-implicit Euler with Box2D-style damping
        let v = self.vy - GRAVITY * DT;
        self.vy = v / (1.0 + DT * LINEAR_DAMPING);
        self.y = self.y + self.vy * DT;
        self.scroll = self.scroll + SCROLL_PER_FRAME;
        self.do_score(&mut ev);
        if self.collides() { self.dead = true; ev.push(Event::Died); }
        self.ensure_visible();
        ev
    }

    fn snapshot(&self) -> Vec<u8> { self.snapshot_bytes() }

    fn restore(&mut self, b: &[u8]) -> bool {
        const FIXED: usize = 4 + 1 + 1 + 4 + 8 * 3 + 8 + 8 + 1 + 8 + 4;
        if b.len() < FIXED { return false; }
        let u32at = |o: usize| u32::from_le_bytes(b[o..o + 4].try_into().unwrap());
        let u64at = |o: usize| u64::from_le_bytes(b[o..o + 8].try_into().unwrap());
        let n = u32at(FIXED - 4) as usize;
        if b.len() != FIXED + n * 8 { return false; }
        self.frame = u32at(0);
        self.started = b[4] != 0;
        self.dead = b[5] != 0;
        self.score = u32at(6);
        self.y = f64::from_bits(u64at(10));
        self.vy = f64::from_bits(u64at(18));
        self.scroll = f64::from_bits(u64at(26));
        self.seed = u64at(34);
        self.gen.rng = crate::pipes::Rng { state: u64at(42) };
        self.gen.last_ratio = if b[50] != 0 { Some(f64::from_bits(u64at(51))) } else { None };
        self.gaps = (0..n).map(|i| f64::from_bits(u64at(FIXED + i * 8))).collect();
        true
    }

    fn state_hash(&self) -> u64 { fnv1a64(&self.snapshot_bytes()) }
}
