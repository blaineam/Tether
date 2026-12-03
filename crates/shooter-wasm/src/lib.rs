//! Browser/Node binding for the shared Pinline/Ridgeshot core. `game` is
//! "pinline" | "ridgeshot". u64s cross as decimal strings; matches/shots cross
//! as the exact Swift-compatible JSON text (never JSON.parse a match in JS —
//! `match_view_json` gives a JS-safe view with seeds as strings).
use serde_json::{json, Value};
use shooter_core::matchengine;
use shooter_core::model::{wire, *};
use shooter_core::range;
use shooter_core::sim::*;
use tether_core::GameCore;
use wasm_bindgen::prelude::*;

fn err<E: std::fmt::Display>(e: E) -> JsError { JsError::new(&e.to_string()) }
fn game(s: &str) -> Result<Game, JsError> { Game::parse(s).ok_or_else(|| JsError::new("bad game")) }
fn u64s(s: &str) -> Result<u64, JsError> { s.parse().map_err(|_| JsError::new("bad u64")) }
fn jv<T: serde::Serialize>(v: &T) -> Result<String, JsError> { serde_json::to_string(v).map_err(err) }

#[wasm_bindgen]
pub fn new_match_json(g: &str, id: &str, format: &str, mode: &str, seed: &str, name1: &str, name2: &str, solo: bool) -> Result<String, JsError> {
    let g = game(g)?;
    let format: MatchFormat = serde_json::from_value(json!(format)).map_err(err)?;
    let mode: TargetMode = serde_json::from_value(json!(mode)).map_err(err)?;
    let m = Match::new(id, format, Player::new("p1", name1, "C03030"), Player::new(if solo { SOLO_ID } else { "p2" }, name2, "2E63C8"), mode, u64s(seed)?);
    Ok(wire::match_to_json(g, &m))
}

#[wasm_bindgen]
pub fn stations_json(g: &str, match_json: &str) -> Result<String, JsError> {
    let g = game(g)?;
    let m = wire::match_from_json(g, match_json).map_err(err)?;
    jv(&range::stations(g, &m))
}

/// Current station for the match (null when the round is over).
#[wasm_bindgen]
pub fn current_station_json(g: &str, match_json: &str) -> Result<String, JsError> {
    let g = game(g)?;
    let m = wire::match_from_json(g, match_json).map_err(err)?;
    jv(&matchengine::current_station(g, &m))
}

#[wasm_bindgen]
pub fn record_shot_json(g: &str, match_json: &str, shot_json: &str) -> Result<String, JsError> {
    let g = game(g)?;
    let m = wire::match_from_json(g, match_json).map_err(err)?;
    let s = wire::shot_from_json(g, shot_json).map_err(err)?;
    Ok(wire::match_to_json(g, &matchengine::record_shot(s, &m)))
}

#[wasm_bindgen]
pub fn start_shoot_off_json(g: &str, match_json: &str) -> Result<String, JsError> {
    let g = game(g)?;
    let m = wire::match_from_json(g, match_json).map_err(err)?;
    Ok(wire::match_to_json(g, &matchengine::start_shoot_off(&m)))
}

/// JS-safe neutral view of a match (seed as string, shots as plain objects).
#[wasm_bindgen]
pub fn match_view_json(g: &str, match_json: &str) -> Result<String, JsError> {
    let g = game(g)?;
    let m = wire::match_from_json(g, match_json).map_err(err)?;
    let mut v: Value = serde_json::to_value(&m).map_err(err)?;
    v["rangeSeed"] = Value::String(m.range_seed.to_string());
    v["scoreOne"] = json!(m.score(PlayerSlot::One));
    v["scoreTwo"] = json!(m.score(PlayerSlot::Two));
    v["totalPerPlayer"] = json!(m.total_shots_per_player());
    v["shotsPerEnd"] = json!(m.format.shots_per_end());
    v["shotsOne"] = serde_json::to_value(&m.shots_by_player.one).map_err(err)?;
    v["shotsTwo"] = serde_json::to_value(&m.shots_by_player.two).map_err(err)?;
    v["shotsByPlayer"] = Value::Null;
    Ok(v.to_string())
}

#[wasm_bindgen]
pub fn shot_seed(range_seed: &str, end: u32, shot: u32, slot_two: bool, shots_per_end: u32) -> Result<String, JsError> {
    let slot = if slot_two { PlayerSlot::Two } else { PlayerSlot::One };
    Ok(range::shot_seed(u64s(range_seed)?, end as usize, shot as usize, slot, shots_per_end as usize).to_string())
}

#[wasm_bindgen]
pub fn payload_encode(g: &str, match_json: &str) -> Result<String, JsError> {
    let g = game(g)?;
    let m = wire::match_from_json(g, match_json).map_err(err)?;
    Ok(shooter_core::codec::encode(g, &m))
}
#[wasm_bindgen]
pub fn payload_decode(g: &str, s: &str) -> Result<String, JsError> {
    let g = game(g)?;
    let m = shooter_core::codec::decode(g, s).map_err(err)?;
    Ok(wire::match_to_json(g, &m))
}

#[wasm_bindgen]
pub fn dt() -> f64 { DT }

fn stage_name(s: Stage) -> &'static str {
    match s { Stage::Idle => "idle", Stage::Raising => "raising", Stage::Holding => "holding", Stage::Fired => "fired", Stage::Overheld => "overheld" }
}

/// A live shot (one arrow/bullet). Step it at exactly `dt()` per call.
#[wasm_bindgen]
pub struct Shooter { g: Game, sim: ShotSim, id_seed: u64 }

#[wasm_bindgen]
impl Shooter {
    #[wasm_bindgen(constructor)]
    pub fn new(g: &str, station_json: &str, end: u32, shot: u32, seed: &str) -> Result<Shooter, JsError> {
        let g = game(g)?;
        let station: ShotStation = serde_json::from_str(station_json).map_err(err)?;
        let seed = u64s(seed)?;
        Ok(Shooter { g, sim: ShotSim::new(seed, ShotConfig::new(g, station, end as usize, shot as usize)), id_seed: seed })
    }
    /// action: 0 none, 1 begin, 2 release. Returns true once the shot has fired.
    pub fn step(&mut self, aim_x: f64, aim_y: f64, action: i32, aid: i32) -> bool {
        self.sim.step_input(ShotInput { aim_x, aim_y, action: Action::from_i32(action), aid_yards: aid });
        self.sim.stage == Stage::Fired
    }
    /// Render state: stage, power/hold, sway offset (sight), aim lag position.
    pub fn view_json(&self) -> String {
        let s = &self.sim;
        json!({"stage": stage_name(s.stage), "power": s.aim_progress, "hold": s.hold,
               "sightX": s.sight.0, "sightY": s.sight.1, "aimX": s.aim_adjust.0, "aimY": s.aim_adjust.1}).to_string()
    }
    pub fn shot_json(&self) -> Option<String> { self.sim.shot(self.id_seed).map(|s| wire::shot_to_json(self.g, &s)) }
    pub fn snapshot(&self) -> Vec<u8> { self.sim.snapshot() }
    pub fn restore(&mut self, b: &[u8]) -> bool { self.sim.restore(b) }
    pub fn state_hash(&self) -> String { self.sim.state_hash().to_string() }
}

/// Replay a recorded run-length script; returns the Shot JSON (or null) plus hash.
#[wasm_bindgen]
pub fn run_script_json(g: &str, station_json: &str, end: u32, shot: u32, seed: &str, script_json: &str) -> Result<String, JsError> {
    let gm = game(g)?;
    let station: ShotStation = serde_json::from_str(station_json).map_err(err)?;
    let script: Vec<Segment> = serde_json::from_str(script_json).map_err(err)?;
    let s = u64s(seed)?;
    let sim = run_script(ShotConfig::new(gm, station, end as usize, shot as usize), s, &script);
    let shot = sim.shot(s).map(|x| serde_json::from_str::<Value>(&wire::shot_to_json(gm, &x)).unwrap());
    Ok(json!({"shot": shot, "hash": sim.state_hash().to_string(), "stage": stage_name(sim.stage)}).to_string())
}

/// Sight marks for the 2D scope: Pinline pins / Ridgeshot holdover hashes. `dy` is the vertical offset
/// from the crosshair (meters on the target plane at `distance_m`, + = up) at which the mark for each
/// yardage sits, so putting the mark for the station's distance on the target lands the shot there.
#[wasm_bindgen]
pub fn marks_json(g: &str, distance_m: f64) -> Result<String, JsError> {
    use shooter_core::physics::*;
    let gm = game(g)?;
    let p = Params::for_game(gm);
    let yards: Vec<i32> = match gm { Game::Pinline => vec![20, 30, 40, 50, 60], Game::Ridgeshot => HOLDOVER_YARDS.to_vec() };
    let calm = Wind { heading_radians: 0.0, speed_meters_per_second: 0.0 };
    let marks: Vec<Value> = yards.iter().map(|&y| {
        let dm = y as f64 * YARD;
        let hit = compute_hit(&p, Point { x_meters: 0.0, y_meters: 0.0 }, dm, &calm);
        json!({"yards": y, "dy": distance_m * hit.y_meters / dm})
    }).collect();
    jv(&json!({"marks": marks, "zeroYards": p.zero_yards, "holdToOver": p.hold_to_over, "aimRamp": p.aim_ramp,
               "dragFactor": p.drag_factor, "speed": p.speed}))
}
