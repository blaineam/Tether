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

/// Judge a selection of bubbles `x`,`y` for round `index`. Returns JSON
/// `{"correct":bool,"exact":bool,"score":int,"d":f64}`; score is 0 if wrong.
#[wasm_bindgen]
pub fn submit_json(seed: &str, subtractive: bool, index: u32, x: u32, y: u32, streak: u32) -> Result<String, JsError> {
    use triadd_core::{mix, score::award_points};
    let m = state(seed, subtractive)?;
    let r = round_for(&m, index as i64);
    let (x, y) = (x as usize, y as usize);
    let correct = r.is_solved_by(x, y);
    let exact = correct && mix::is_exact(r.bubbles[x].color, r.bubbles[y].color, r.target, r.mode);
    let score = if correct { award_points(exact, r.d, streak as i64) } else { 0 };
    Ok(format!("{{\"correct\":{},\"exact\":{},\"score\":{},\"d\":{}}}", correct, exact, score, r.d))
}

/// A fresh competitive match as JSON.
#[wasm_bindgen]
pub fn new_match_json(seed: &str, subtractive: bool, total_rounds: u32, name1: &str, name2: &str) -> Result<String, JsError> {
    let mut m = state(seed, subtractive)?;
    m.p1 = PlayerProgress::new(PlayerSlot::One, name1);
    m.p2 = PlayerProgress::new(PlayerSlot::Two, name2);
    m.total_rounds = (total_rounds as i64).clamp(1, 30);
    serde_json::to_string(&m).map_err(|e| JsError::new(&e.to_string()))
}
