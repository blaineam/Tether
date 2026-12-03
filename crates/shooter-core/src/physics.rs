//! Per-game tuning, ballistics and scoring (pure; ports of ArrowPhysics /
//! BulletPhysics / Scoring).
use crate::model::*;

#[derive(Clone, Copy, Debug)]
pub struct Params {
    pub aim_ramp: f64,
    pub hold_to_over: f64,
    pub base_sway: f64,
    pub sway_growth: f64,
    /// aim-lag stiffness = max(lag_min, lag_fresh - fatigue*lag_slope)
    pub lag_fresh: f64, pub lag_slope: f64, pub lag_min: f64,
    pub speed: f64,
    pub drag_factor: f64,
    pub zero_yards: f64,
    /// Ridgeshot scales the per-shot anchor with distance.
    pub anchor_by_distance: bool,
}

pub const YARD: f64 = 0.9144;

impl Params {
    pub fn for_game(g: Game) -> Params {
        match g {
            Game::Pinline => Params { aim_ramp: 0.3, hold_to_over: 6.0, base_sway: 0.012, sway_growth: 0.040,
                lag_fresh: 4.0, lag_slope: 2.8, lag_min: 1.0, speed: 88.0, drag_factor: 0.30, zero_yards: 40.0,
                anchor_by_distance: false },
            Game::Ridgeshot => Params { aim_ramp: 0.3, hold_to_over: 9.0, base_sway: 0.012, sway_growth: 0.040,
                lag_fresh: 2.5, lag_slope: 1.6, lag_min: 0.7, speed: 800.0, drag_factor: 0.05, zero_yards: 200.0,
                anchor_by_distance: true },
        }
    }
}

pub const GRAVITY: f64 = 9.81;
pub const HOLDOVER_YARDS: [i32; 8] = [100, 200, 300, 400, 500, 600, 700, 800];

pub fn nearest_holdover_yards(distance_m: f64) -> i32 {
    let yards = distance_m / YARD;
    // Swift `min(by:)` keeps the first minimal element.
    let mut best = HOLDOVER_YARDS[0];
    for &h in &HOLDOVER_YARDS[1..] {
        if (h as f64 - yards).abs() < (best as f64 - yards).abs() { best = h; }
    }
    best
}

pub fn compute_hit(p: &Params, aim: Point, distance_m: f64, wind: &Wind) -> Point {
    let zero_m = p.zero_yards * YARD;
    let coeff = GRAVITY / (2.0 * p.speed * p.speed);
    let distance_comp = coeff * distance_m * (zero_m - distance_m);
    let tof = distance_m / p.speed;
    let lateral = wind.lateral() * p.drag_factor * tof;
    let head_drop = f64::max(0.0, wind.head_on()) * p.drag_factor * 0.25 * tof;
    Point { x_meters: aim.x_meters + lateral, y_meters: aim.y_meters + distance_comp - head_drop }
}

pub fn olympic_score(r: f64) -> i32 {
    let w = 0.061;
    if r <= w { return 10; }
    if r > 0.610 { return 0; }
    let ring = (r / w) as i32 + 1;
    i32::max(0, 11 - ring)
}
pub fn animal_score(r: f64, t: TargetKind) -> i32 {
    let kz = t.hit_diameter() / 2.0;
    if r <= kz * 0.10 { 11 } else if r <= kz * 0.22 { 10 } else if r <= kz * 0.55 { 8 } else if r <= kz { 5 } else { 0 }
}
pub fn steel_score(r: f64) -> i32 { if r <= 0.05 { 10 } else if r <= 0.10 { 9 } else if r <= 0.15 { 8 } else { 0 } }
pub fn bottle_score(r: f64, t: TargetKind) -> i32 {
    if r > t.hit_diameter() / 2.0 { return 0; }
    match t { TargetKind::BottleSmall => 15, TargetKind::BottleMedium => 10, TargetKind::BottleLarge => 5, _ => 0 }
}
pub fn score(hit: Point, t: TargetKind) -> i32 {
    let r = hit.radius();
    match t {
        TargetKind::Olympic => olympic_score(r),
        TargetKind::SteelPlate => steel_score(r),
        k if k.is_animal() => animal_score(r, k),
        k => bottle_score(r, k),
    }
}
