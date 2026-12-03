//! Browser/Node binding. u64 values (seed, hash, f64 bit patterns) cross the
//! JS boundary as decimal strings; f64 state is also exposed directly.
use tether_core::{GameCore, SlotInput};
use wasm_bindgen::prelude::*;
use wiseflyer_core::{Config, Event, PortableAttackMatch, GhostReplayData, WiseFlyer};

#[wasm_bindgen]
pub struct Game { inner: WiseFlyer }

#[wasm_bindgen]
impl Game {
    #[wasm_bindgen(constructor)]
    pub fn new(seed: &str, width: f64, height: f64) -> Result<Game, JsError> {
        let seed: u64 = seed.parse().map_err(|_| JsError::new("bad seed"))?;
        let mut cfg = Config::default();
        if width > 0.0 { cfg.width = width; }
        if height > 0.0 { cfg.height = height; }
        Ok(Game { inner: WiseFlyer::new(seed, cfg) })
    }
    /// Advance one 60 Hz frame. Returns events bitmask: 1 flap, 2 score, 4 died.
    pub fn step(&mut self, flap: bool) -> u32 {
        let mut m = 0;
        for e in self.inner.step(&[SlotInput { slot: 0, input: flap }]) {
            m |= match e { Event::Flap => 1, Event::Score(_) => 2, Event::Died => 4 };
        }
        m
    }
    pub fn frame(&self) -> u32 { self.inner.frame }
    pub fn started(&self) -> bool { self.inner.started }
    pub fn dead(&self) -> bool { self.inner.dead }
    pub fn score(&self) -> u32 { self.inner.score }
    pub fn y(&self) -> f64 { self.inner.y }
    pub fn vy(&self) -> f64 { self.inner.vy }
    pub fn scroll(&self) -> f64 { self.inner.scroll }
    pub fn y_bits(&self) -> String { self.inner.y.to_bits().to_string() }
    pub fn vy_bits(&self) -> String { self.inner.vy.to_bits().to_string() }
    pub fn state_hash(&self) -> String { self.inner.state_hash().to_string() }
    pub fn snapshot(&self) -> Vec<u8> { self.inner.snapshot() }
    pub fn restore(&mut self, bytes: &[u8]) -> bool { self.inner.restore(bytes) }
    pub fn pipe_x(&self, i: u32) -> f64 { self.inner.pipe_x(i as usize) }
    pub fn pitch(&self) -> f64 { self.inner.pitch() }
    pub fn gap_size(&self) -> f64 { self.inner.gap_size() }
    /// Gap-bottom Y for pipe `i` (NaN if not generated yet). Read-only, so
    /// rendering can never perturb the simulation state.
    pub fn gap(&self, i: u32) -> f64 { self.inner.gap_peek(i as usize).unwrap_or(f64::NAN) }
    /// Gap-bottom Y for pipe `i`, generating it if needed (test use).
    pub fn gap_at(&mut self, i: u32) -> f64 { self.inner.gap_at(i as usize) }
}

/// Constants for renderers, as JSON.
#[wasm_bindgen]
pub fn constants_json() -> String {
    use wiseflyer_core::sim::*;
    format!("{{\"dt\":{},\"birdW\":{},\"birdH\":{},\"birdX\":{},\"pipeW\":{},\"floorH\":{},\"scrollPerFrame\":{}}}",
        DT, BIRD_W, BIRD_H, BIRD_X, PIPE_W, FLOOR_H, SCROLL_PER_FRAME)
}

/// Round-trip a Swift-encoded `PortableAttackMatch` JSON through the Rust model.
#[wasm_bindgen]
pub fn match_roundtrip_json(json: &str) -> Result<String, JsError> {
    let m: PortableAttackMatch = serde_json::from_str(json).map_err(|e| JsError::new(&e.to_string()))?;
    serde_json::to_string(&m).map_err(|e| JsError::new(&e.to_string()))
}

#[wasm_bindgen]
pub fn ghost_roundtrip_json(json: &str) -> Result<String, JsError> {
    let m: GhostReplayData = serde_json::from_str(json).map_err(|e| JsError::new(&e.to_string()))?;
    serde_json::to_string(&m).map_err(|e| JsError::new(&e.to_string()))
}

/// Interpolated ghost Y at `t_ms`, or NaN if the ghost has no samples.
#[wasm_bindgen]
pub fn ghost_y_at(json: &str, t_ms: f64, scene_h: f64, floor_h: f64) -> Result<f64, JsError> {
    let g: GhostReplayData = serde_json::from_str(json).map_err(|e| JsError::new(&e.to_string()))?;
    Ok(wiseflyer_core::ghost::ghost_y_at(&g, t_ms, scene_h, floor_h).unwrap_or(f64::NAN))
}
