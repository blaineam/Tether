//! Browser/Node binding for the Tilebreak engine. u64 seeds cross as decimal
//! strings. All state lives in the wasm `Game`; JS only sees JSON views.
use tether_core::GameCore;
use tilebreak_core::{catalog, pick_layout, Game as Core, Mode, Rules};
use wasm_bindgen::prelude::*;

fn seed_of(s: &str) -> Result<u64, JsError> { s.parse().map_err(|_| JsError::new("bad seed")) }
fn js<T: serde::Serialize>(v: &T) -> Result<String, JsError> {
    serde_json::to_string(v).map_err(|e| JsError::new(&e.to_string()))
}

/// Every layout: `[{id,name,mode,count,positions:[{x,y,z}]}]` in catalog order.
#[wasm_bindgen]
pub fn layouts_json() -> Result<String, JsError> {
    let v: Vec<serde_json::Value> = catalog().iter().map(|l| serde_json::json!({
        "id": l.id, "name": l.name, "mode": l.mode, "count": l.tile_count(), "positions": l.positions,
    })).collect();
    js(&v)
}

/// Seeded stand-in for the app's random layout selector. `mode` is "classic" or "arcade".
#[wasm_bindgen]
pub fn pick_layout_id(mode: &str, seed: &str) -> Result<String, JsError> {
    let m = if mode == "arcade" { Mode::Arcade } else { Mode::Classic };
    Ok(pick_layout(m, seed_of(seed)?).id.to_string())
}

#[wasm_bindgen]
pub fn award(combo: u32, seconds: f64) -> f64 { tilebreak_core::score::award(combo as i64, seconds) as f64 }

#[wasm_bindgen]
pub struct Game { core: Core }

#[wasm_bindgen]
impl Game {
    #[wasm_bindgen(constructor)]
    pub fn new(seed: &str, layout: &str, rules: &str) -> Result<Game, JsError> {
        let rules = Rules::parse(rules).ok_or_else(|| JsError::new("bad rules"))?;
        let core = Core::try_new(seed_of(seed)?, layout, rules).ok_or_else(|| JsError::new("bad layout or generation failed"))?;
        Ok(Game { core })
    }

    pub fn view(&self) -> Result<String, JsError> { js(&self.core.view()) }
    pub fn tap(&mut self, tile_id: i32, now_ms: f64) -> Result<String, JsError> { js(&self.core.tap(tile_id, now_ms as u64)) }
    pub fn try_match(&mut self, a: i32, b: i32, now_ms: f64) -> bool { self.core.try_match(a, b, now_ms as u64) }
    pub fn can_match(&self, a: i32, b: i32) -> bool { self.core.can_match(a, b) }
    pub fn hint(&mut self) -> Result<String, JsError> { js(&self.core.hint()) }
    pub fn shuffle(&mut self) -> bool { self.core.shuffle() }
    pub fn rescue(&mut self) -> bool { self.core.rescue() }
    pub fn undo(&mut self) -> bool { self.core.undo() }
    /// Canonical state JSON (used for desync hashing and save states).
    pub fn state(&self) -> String { self.core.state_json() }
    /// FNV-1a 64 of the canonical state, decimal string.
    pub fn state_hash(&self) -> String { self.core.state_hash().to_string() }
    pub fn restore(&mut self, state: &str) -> bool { self.core.restore(state.as_bytes()) }
}
