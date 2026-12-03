//! Pure fixed-timestep shot simulation (replaces the @MainActor/Combine/`Date()`
//! `ShotEngine` + `SwayCalculator`). No clock, no global RNG: state is a pure
//! function of (config, seed, ordered per-tick inputs).
use crate::dmath::dexp;
use crate::model::*;
use crate::physics::*;
use crate::range::uuid_from;
use crate::rng::Sm64;
use tether_core::{fnv1a64, GameCore, SlotInput};

/// Fixed simulation rate. All peers step at exactly this dt.
pub const DT: f64 = 1.0 / 60.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Action { None = 0, Begin = 1, Release = 2 }
impl Action {
    pub fn from_i32(v: i32) -> Action { match v { 1 => Action::Begin, 2 => Action::Release, _ => Action::None } }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ShotInput {
    /// Where the player is dragging the aim (meters on target plane); the muzzle follows with inertia.
    pub aim_x: f64,
    pub aim_y: f64,
    pub action: Action,
    /// Holdover/pin yards the player tapped (0 = none). Metadata only.
    pub aid_yards: i32,
}
impl Default for ShotInput {
    fn default() -> Self { ShotInput { aim_x: 0.0, aim_y: 0.0, action: Action::None, aid_yards: 0 } }
}

#[derive(Clone, Debug)]
pub struct ShotConfig {
    pub game: Game,
    pub station: ShotStation,
    pub end_index: usize,
    pub shot_index: usize,
    pub dt: f64,
}
impl ShotConfig {
    pub fn new(game: Game, station: ShotStation, end_index: usize, shot_index: usize) -> ShotConfig {
        ShotConfig { game, station, end_index, shot_index, dt: DT }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Stage { Idle, Raising, Holding, Fired, Overheld }
impl Stage {
    fn code(self) -> u8 { match self { Stage::Idle => 0, Stage::Raising => 1, Stage::Holding => 2, Stage::Fired => 3, Stage::Overheld => 4 } }
    fn from_code(c: u8) -> Option<Stage> {
        Some(match c { 0 => Stage::Idle, 1 => Stage::Raising, 2 => Stage::Holding, 3 => Stage::Fired, 4 => Stage::Overheld, _ => return None })
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct ShotResult {
    pub aim: Point,
    pub hit: Point,
    pub score: i32,
    pub hold_seconds: f64,
    pub aid_yards: i32,
}

#[derive(Clone, Debug, PartialEq)]
pub enum ShotEvent { StageChanged(Stage), Fired(ShotResult) }

pub struct ShotSim {
    cfg: ShotConfig,
    p: Params,
    pub stage: Stage,
    /// Raising: 0..1 ramp progress.
    pub aim_progress: f64,
    pub hold: f64,
    pub sight: (f64, f64),
    pub aim_adjust: (f64, f64),
    pub aim_target: (f64, f64),
    aid: i32,
    vel: (f64, f64),
    pos: (f64, f64),
    anchor: (f64, f64),
    rng: Sm64,
    pub result: Option<ShotResult>,
}

impl ShotSim {
    pub fn config(&self) -> &ShotConfig { &self.cfg }

    pub fn step_input(&mut self, inp: ShotInput) -> Vec<ShotEvent> {
        let mut ev = Vec::new();
        let before = self.stage;
        self.aim_target = (inp.aim_x, inp.aim_y);
        if inp.aid_yards != 0 { self.aid = inp.aid_yards; }
        match inp.action {
            Action::Begin => self.begin(),
            Action::Release => self.release(&mut ev),
            Action::None => {}
        }
        self.tick(&mut ev);
        if self.stage != before && !ev.iter().any(|e| matches!(e, ShotEvent::Fired(_))) {
            ev.insert(0, ShotEvent::StageChanged(self.stage));
        }
        ev
    }

    fn begin(&mut self) {
        if self.stage != Stage::Idle { return; }
        self.aim_progress = 0.0;
        self.hold = 0.0;
        // sway.reset: per-shot anchor away from the origin
        let d = self.cfg.station.distance_meters;
        let mag = if self.p.anchor_by_distance { d * (0.010 + 0.010 * self.rng.unit()) } else { 0.04 + 0.04 * self.rng.unit() };
        let (dx, dy) = self.unit_dir();
        self.anchor = (mag * dx, mag * dy);
        self.pos = self.anchor;
        self.vel = (0.0, 0.0);
        self.sight = self.pos;
        self.stage = Stage::Raising;
    }

    fn release(&mut self, ev: &mut Vec<ShotEvent>) {
        match self.stage {
            Stage::Holding | Stage::Overheld => self.finalize(ev),
            Stage::Raising => self.stage = Stage::Idle,
            _ => {}
        }
    }

    fn tick(&mut self, ev: &mut Vec<ShotEvent>) {
        let dt = self.cfg.dt;
        match self.stage {
            Stage::Idle | Stage::Fired => {}
            Stage::Raising => {
                self.aim_progress = f64::min(1.0, self.aim_progress + dt / self.p.aim_ramp);
                if self.aim_progress >= 1.0 { self.stage = Stage::Holding; self.hold = 0.0; }
            }
            Stage::Holding => {
                self.hold += dt;
                self.sight = self.sway_step(dt, self.hold);
                self.aim_lag(dt);
                if self.hold >= self.p.hold_to_over { self.stage = Stage::Overheld; }
            }
            Stage::Overheld => {
                self.hold += dt;
                self.sight = self.sway_step(dt, self.hold);
                self.aim_lag(dt);
                if self.hold >= self.p.hold_to_over + 1.0 { self.finalize(ev); }
            }
        }
    }

    fn aim_lag(&mut self, dt: f64) {
        let n = self.hold / self.p.hold_to_over;
        let fatigue = if n < 1.0 { n } else { 1.0 + (n - 1.0) * 2.0 };
        let stiffness = f64::max(self.p.lag_min, self.p.lag_fresh - fatigue * self.p.lag_slope);
        let dx = self.aim_target.0 - self.aim_adjust.0;
        let dy = self.aim_target.1 - self.aim_adjust.1;
        let k = 1.0 - dexp(-stiffness * dt);
        self.aim_adjust = (self.aim_adjust.0 + dx * k, self.aim_adjust.1 + dy * k);
    }

    // ---- sway (SwayCalculator, with a seeded RNG and no trig/log) ----
    /// Uniform direction by rejection sampling (replaces cos/sin of a random angle).
    fn unit_dir(&mut self) -> (f64, f64) {
        loop {
            let x = self.rng.unit() * 2.0 - 1.0;
            let y = self.rng.unit() * 2.0 - 1.0;
            let r2 = x * x + y * y;
            if r2 > 1e-4 && r2 <= 1.0 { let r = r2.sqrt(); return (x / r, y / r); }
        }
    }
    /// Irwin–Hall(12) standard normal approximation (replaces Box–Muller's log/cos).
    fn gaussian(&mut self) -> f64 {
        let mut s = 0.0;
        for _ in 0..12 { s += self.rng.unit(); }
        s - 6.0
    }
    fn sway_step(&mut self, dt: f64, hold: f64) -> (f64, f64) {
        let n = hold / self.p.hold_to_over;
        let fatigue = if n < 1.0 { n } else { 1.0 + (n - 1.0) * 3.0 };
        let amplitude = self.p.base_sway + fatigue * self.p.sway_growth * hold;
        let stiffness = f64::max(0.3, 2.4 - fatigue * 2.0);
        let damping = 1.0;
        let ix = self.gaussian() * amplitude * 1.5;
        let iy = self.gaussian() * amplitude * 1.5;
        let jerk_rate = 0.05 + fatigue * 0.45;
        let jerk_p = 1.0 - dexp(-jerk_rate * dt);
        let (mut jx, mut jy) = (0.0, 0.0);
        if self.rng.unit() < jerk_p {
            let (dx, dy) = self.unit_dir();
            let m = amplitude * (1.0 + fatigue * 3.0);
            jx = m * dx; jy = m * dy;
        }
        let rx = (self.anchor.0 - self.pos.0) * stiffness;
        let ry = (self.anchor.1 - self.pos.1) * stiffness;
        let drx = -self.vel.0 * damping;
        let dry = -self.vel.1 * damping;
        self.vel.0 += (((rx + drx) + ix) + jx) * dt;
        self.vel.1 += (((ry + dry) + iy) + jy) * dt;
        self.pos.0 += self.vel.0 * dt;
        self.pos.1 += self.vel.1 * dt;
        let max_off = f64::max(amplitude * 4.0, 0.6);
        let mag = (self.pos.0 * self.pos.0 + self.pos.1 * self.pos.1).sqrt();
        if mag > max_off { self.pos = (self.pos.0 / mag * max_off, self.pos.1 / mag * max_off); }
        self.pos
    }

    fn finalize(&mut self, ev: &mut Vec<ShotEvent>) {
        let aim = Point { x_meters: self.aim_adjust.0 + self.sight.0, y_meters: self.aim_adjust.1 + self.sight.1 };
        let default_aid = match self.cfg.game {
            Game::Pinline => 40,
            Game::Ridgeshot => nearest_holdover_yards(self.cfg.station.distance_meters),
        };
        let aid = if self.aid != 0 { self.aid } else { default_aid };
        let hit = compute_hit(&self.p, aim, self.cfg.station.distance_meters, &self.cfg.station.wind);
        let sc = score(hit, self.cfg.station.target);
        let r = ShotResult { aim, hit, score: sc, hold_seconds: self.hold, aid_yards: aid };
        self.result = Some(r.clone());
        self.stage = Stage::Fired;
        ev.push(ShotEvent::Fired(r));
    }

    /// The recorded `Shot` (same record the Swift engine produces).
    pub fn shot(&self, id_seed: u64) -> Option<Shot> {
        let r = self.result.as_ref()?;
        Some(Shot { id: uuid_from(id_seed), end_index: self.cfg.end_index, shot_index: self.cfg.shot_index,
            station: self.cfg.station.clone(), chosen_aid_yards: r.aid_yards, aim_offset: r.aim, hit_point: r.hit,
            score: r.score, hold_seconds: r.hold_seconds })
    }
}

const SNAP_VER: u8 = 1;

impl GameCore for ShotSim {
    type Config = ShotConfig;
    type Input = ShotInput;
    type Event = ShotEvent;

    /// `seed` is the per-shot sway seed (`range::shot_seed`).
    fn new(seed: u64, config: ShotConfig) -> Self {
        let p = Params::for_game(config.game);
        ShotSim { cfg: config, p, stage: Stage::Idle, aim_progress: 0.0, hold: 0.0, sight: (0.0, 0.0),
            aim_adjust: (0.0, 0.0), aim_target: (0.0, 0.0), aid: 0, vel: (0.0, 0.0), pos: (0.0, 0.0),
            anchor: (0.0, 0.0), rng: Sm64::new(seed), result: None }
    }

    fn step(&mut self, inputs: &[SlotInput<ShotInput>]) -> Vec<ShotEvent> {
        let inp = inputs.iter().find(|i| i.slot == 0).map(|i| i.input).unwrap_or(ShotInput {
            aim_x: self.aim_target.0, aim_y: self.aim_target.1, action: Action::None, aid_yards: 0 });
        self.step_input(inp)
    }

    fn snapshot(&self) -> Vec<u8> {
        let mut b = vec![SNAP_VER, self.stage.code()];
        b.extend_from_slice(&self.aid.to_le_bytes());
        for v in [self.aim_progress, self.hold, self.sight.0, self.sight.1, self.aim_adjust.0, self.aim_adjust.1,
                  self.aim_target.0, self.aim_target.1, self.vel.0, self.vel.1, self.pos.0, self.pos.1,
                  self.anchor.0, self.anchor.1] { b.extend_from_slice(&v.to_bits().to_le_bytes()); }
        b.extend_from_slice(&self.rng.state.to_le_bytes());
        match &self.result {
            None => b.push(0),
            Some(r) => {
                b.push(1);
                for v in [r.aim.x_meters, r.aim.y_meters, r.hit.x_meters, r.hit.y_meters, r.hold_seconds] {
                    b.extend_from_slice(&v.to_bits().to_le_bytes());
                }
                b.extend_from_slice(&r.score.to_le_bytes());
                b.extend_from_slice(&r.aid_yards.to_le_bytes());
            }
        }
        b
    }

    fn restore(&mut self, bytes: &[u8]) -> bool {
        let mut o = 0usize;
        let take = |o: &mut usize, n: usize| -> Option<&[u8]> { let s = bytes.get(*o..*o + n)?; *o += n; Some(s) };
        let mut parse = || -> Option<ShotSim> {
            if *take(&mut o, 1)?.first()? != SNAP_VER { return None; }
            let stage = Stage::from_code(take(&mut o, 1)?[0])?;
            let aid = i32::from_le_bytes(take(&mut o, 4)?.try_into().ok()?);
            let mut f = [0f64; 14];
            for x in f.iter_mut() { *x = f64::from_bits(u64::from_le_bytes(take(&mut o, 8)?.try_into().ok()?)); }
            let st = u64::from_le_bytes(take(&mut o, 8)?.try_into().ok()?);
            let result = match take(&mut o, 1)?[0] {
                0 => None,
                1 => {
                    let mut g = [0f64; 5];
                    for x in g.iter_mut() { *x = f64::from_bits(u64::from_le_bytes(take(&mut o, 8)?.try_into().ok()?)); }
                    let score = i32::from_le_bytes(take(&mut o, 4)?.try_into().ok()?);
                    let aid_y = i32::from_le_bytes(take(&mut o, 4)?.try_into().ok()?);
                    Some(ShotResult { aim: Point { x_meters: g[0], y_meters: g[1] }, hit: Point { x_meters: g[2], y_meters: g[3] },
                        hold_seconds: g[4], score, aid_yards: aid_y })
                }
                _ => return None,
            };
            if o != bytes.len() { return None; }
            let mut s = ShotSim::new(1, self.cfg.clone());
            s.stage = stage; s.aid = aid;
            s.aim_progress = f[0]; s.hold = f[1]; s.sight = (f[2], f[3]); s.aim_adjust = (f[4], f[5]);
            s.aim_target = (f[6], f[7]); s.vel = (f[8], f[9]); s.pos = (f[10], f[11]); s.anchor = (f[12], f[13]);
            s.rng = Sm64 { state: st }; s.result = result;
            Some(s)
        };
        match parse() { Some(s) => { *self = s; true } None => false }
    }

    fn state_hash(&self) -> u64 { fnv1a64(&self.snapshot()) }
}

/// One run-length segment of a recorded input script. `action` applies on the
/// first step of the segment only; the rest of the segment sends `None`.
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Segment { pub n: u32, pub ax: f64, pub ay: f64, pub action: i32, pub aid: i32 }

/// Replay a script; returns the sim after the script ends (or after firing).
pub fn run_script(cfg: ShotConfig, seed: u64, script: &[Segment]) -> ShotSim {
    let mut sim = ShotSim::new(seed, cfg);
    'outer: for seg in script {
        for i in 0..seg.n {
            let action = if i == 0 { Action::from_i32(seg.action) } else { Action::None };
            sim.step_input(ShotInput { aim_x: seg.ax, aim_y: seg.ay, action, aid_yards: seg.aid });
            if sim.stage == Stage::Fired { break 'outer; }
        }
    }
    sim
}
