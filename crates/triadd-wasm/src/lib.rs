//! Browser binding. u64 seeds cross the JS boundary as decimal strings
//! (JSON numbers lose precision above 2^53).
use triadd_core::matchplay::*;
use triadd_core::mix::MixMode;
use wasm_bindgen::prelude::*;

fn state(seed: &str, subtractive: bool) -> Result<MatchState, JsError> {
    let seed: u64 = seed.parse().map_err(|_| JsError::new("bad seed"))?;
    let mut m = MatchState::new(
        "00000000-0000-0000-0000-000000000000", MatchMode::Competitive, seed, 30,
        PlayerProgress::new(PlayerSlot::One, "A"), PlayerProgress::new(PlayerSlot::Two, "B"));
    m.base_mode = if subtractive { MixMode::Subtractive } else { MixMode::Additive };
    Ok(m)
}

/// The deterministic round for a match seed, as JSON (same shape as Swift's `Round`).
#[wasm_bindgen]
pub fn round_json(seed: &str, subtractive: bool, index: u32) -> Result<String, JsError> {
    let m = state(seed, subtractive)?;
    serde_json::to_string(&round_for(&m, index as i64)).map_err(|e| JsError::new(&e.to_string()))
}

/// Apply a result to a match-state JSON; returns the next match-state JSON.
#[wasm_bindgen]
pub fn apply_json(match_json: &str, slot_two: bool, result_json: &str) -> Result<String, JsError> {
    let m: MatchState = serde_json::from_str(match_json).map_err(|e| JsError::new(&e.to_string()))?;
    let r: RoundResultLite = serde_json::from_str(result_json).map_err(|e| JsError::new(&e.to_string()))?;
    let slot = if slot_two { PlayerSlot::Two } else { PlayerSlot::One };
    serde_json::to_string(&apply(&r, slot, &m.sanitized())).map_err(|e| JsError::new(&e.to_string()))
}
