//! Browser/Node binding for the Zap core. u64 seeds cross the JS boundary as
//! decimal strings; realtime messages cross as the exact Swift-compatible JSON
//! text (JS must forward it as a string — never JSON.parse a number seed).
use std::cell::RefCell;
use wasm_bindgen::prelude::*;
use zap_core::matchplay::{self, RaceVerdict};
use zap_core::*;

thread_local! {
    static PACKS: RefCell<Vec<QuestionPack>> = RefCell::new(vec![]);
    static BANK: RefCell<QuestionBank> = RefCell::new(QuestionBank::default());
}

fn err<E: std::fmt::Display>(e: E) -> JsError { JsError::new(&e.to_string()) }
fn seed(s: &str) -> Result<u64, JsError> { s.parse().map_err(|_| JsError::new("bad seed")) }
fn json<T: serde::Serialize>(v: &T) -> Result<String, JsError> { serde_json::to_string(v).map_err(err) }

/// Add one pack (any language) to the pool; call `build_bank` afterwards.
#[wasm_bindgen]
pub fn load_pack(pack_json: &str) -> Result<(), JsError> {
    let p: QuestionPack = serde_json::from_str(pack_json).map_err(err)?;
    PACKS.with(|v| v.borrow_mut().push(p));
    Ok(())
}

/// Select per-category packs by language preference (JSON array of BCP-47 tags).
#[wasm_bindgen]
pub fn build_bank(languages_json: &str) -> Result<(), JsError> {
    let langs: Vec<String> = serde_json::from_str(languages_json).map_err(err)?;
    let packs = PACKS.with(|v| v.borrow().clone());
    BANK.with(|b| *b.borrow_mut() = QuestionBank::from_packs_for_languages(packs, &langs));
    Ok(())
}

#[wasm_bindgen]
pub fn categories_json() -> Result<String, JsError> { BANK.with(|b| json(&b.borrow().categories())) }

/// The match's questions (answers already seed-shuffled), as JSON.
#[wasm_bindgen]
pub fn match_questions_json(category_id: &str, seed_str: &str, count: u32) -> Result<String, JsError> {
    let s = seed(seed_str)?;
    BANK.with(|b| json(&b.borrow().match_questions(category_id, s, count as usize)))
}

#[wasm_bindgen]
pub fn score_points(correct: bool, difficulty: &str, seconds: f64) -> Result<i32, JsError> {
    let d: Difficulty = serde_json::from_str(&format!("\"{difficulty}\"")).map_err(err)?;
    Ok(scoring::points(correct, d, seconds) as i32)
}

/// The shared 3x3 grid for a round (cards: 1/2/3 or "z").
#[wasm_bindgen]
pub fn grid_json(range_seed: &str, round: u32) -> Result<String, JsError> {
    json(&matchplay::grid_for(seed(range_seed)?, round as i64).cards)
}

/// Resolve flipped slots (JSON int array) against a round's grid.
#[wasm_bindgen]
pub fn draw_outcome_json(range_seed: &str, round: u32, slots_json: &str) -> Result<String, JsError> {
    let slots: Vec<i64> = serde_json::from_str(slots_json).map_err(err)?;
    json(&matchplay::grid_for(seed(range_seed)?, round as i64).outcome(&slots))
}

/// 1 = local draws, 2 = remote draws, 0 = nobody.
#[wasm_bindgen]
pub fn race_verdict(lc: bool, ls: f64, rc: bool, rs: f64, is_host: bool) -> u8 {
    match matchplay::race_verdict(lc, ls, rc, rs, is_host) { RaceVerdict::LocalDraws => 1, RaceVerdict::RemoteDraws => 2, RaceVerdict::Nobody => 0 }
}

#[wasm_bindgen]
pub fn is_host(local_id: &str, others_json: &str) -> Result<bool, JsError> {
    let o: Vec<String> = serde_json::from_str(others_json).map_err(err)?;
    let r: Vec<&str> = o.iter().map(|s| s.as_str()).collect();
    Ok(matchplay::is_host(local_id, &r))
}

#[wasm_bindgen]
pub fn agreed_category(local: &str, local_chose: bool, remote: &str, remote_chose: bool) -> String {
    matchplay::agreed_category(local, local_chose, if remote.is_empty() { None } else { Some(remote) }, remote_chose)
}

// ---- messages ----
#[wasm_bindgen]
pub fn msg_config(category_id: &str, seed_str: &str, total_rounds: u32) -> Result<String, JsError> {
    Ok(RealtimeMessage::Config { category_id: category_id.into(), seed: seed(seed_str)?, total_rounds: total_rounds as i64 }.encoded())
}
#[wasm_bindgen]
pub fn msg_answer(round: u32, correct: bool, points: i32, seconds: f64) -> String {
    RealtimeMessage::Answer { round: round as i64, correct, points: points as i64, seconds }.encoded()
}
#[wasm_bindgen]
pub fn msg_flip(round: u32, slot: u32) -> String { RealtimeMessage::Flip { round: round as i64, slot: slot as i64 }.encoded() }
#[wasm_bindgen]
pub fn msg_draw(round: u32, slots_json: &str, busted: bool, pot: i32) -> Result<String, JsError> {
    let slots: Vec<i64> = serde_json::from_str(slots_json).map_err(err)?;
    Ok(RealtimeMessage::Draw { round: round as i64, slots, busted, pot: pot as i64 }.encoded())
}
#[wasm_bindgen]
pub fn msg_rematch() -> String { RealtimeMessage::Rematch {}.encoded() }
#[wasm_bindgen]
pub fn msg_hello(name: &str, category: &str, chose: bool) -> String {
    RealtimeMessage::Hello { name: name.into(), category: category.into(), chose }.encoded()
}

/// Parse a Swift-compatible message into a JS-friendly view
/// `{"type":"config","categoryID":..,"seed":"<decimal string>","totalRounds":..}`; "" if invalid.
#[wasm_bindgen]
pub fn msg_parse(text: &str) -> String {
    let Some(m) = RealtimeMessage::decode(text) else { return String::new() };
    let mut v = serde_json::to_value(&m).unwrap_or_default();
    let (ty, mut body) = match v.as_object_mut().and_then(|o| o.iter_mut().next().map(|(k, b)| (k.clone(), b.take()))) {
        Some(x) => x, None => return String::new(),
    };
    if let RealtimeMessage::Config { seed, .. } = &m { body["seed"] = serde_json::Value::String(seed.to_string()); }
    body["type"] = serde_json::Value::String(ty);
    body.to_string()
}

/// Full Match JSON round-trip helpers (for parity tests and result screens).
#[wasm_bindgen]
pub fn match_normalize(match_json: &str) -> Result<String, JsError> {
    let m: Match = serde_json::from_str(match_json).map_err(err)?;
    json(&m)
}

/// Replay a whole match through `GameSession::submit` given `[[answerIndex, seconds], ...]`; returns Match JSON.
#[wasm_bindgen]
pub fn play_session_json(category_id: &str, seed_str: &str, rounds: u32, answers_json: &str) -> Result<String, JsError> {
    let s = seed(seed_str)?;
    let answers: Vec<(i64, f64)> = serde_json::from_str(answers_json).map_err(err)?;
    let m = Match::new("11111111-2222-3333-4444-555555555555", category_id, rounds as i64,
        Player::new("p1", "A", "FFD400"), Player::new("p2", "B", "1FB6FF"), s);
    let mut gs = BANK.with(|b| GameSession::new(m, &b.borrow()));
    for (i, s) in answers { if gs.submit(i, s).is_none() { break; } }
    json(&gs.m)
}
