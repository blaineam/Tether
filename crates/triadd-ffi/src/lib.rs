//! C-ABI binding for Apple platforms (static library inside an XCFramework).
//! Mirrors `triadd-wasm`: u64 seeds are decimal strings, everything else is JSON.
//! Every function returns a heap C string (free with `triadd_string_free`) or NULL on error.
use std::ffi::{c_char, CStr, CString};
use triadd_core::matchplay::*;
use triadd_core::mix::MixMode;

fn s<'a>(p: *const c_char) -> Option<&'a str> {
    if p.is_null() { return None; }
    unsafe { CStr::from_ptr(p) }.to_str().ok()
}
fn out(v: Option<String>) -> *mut c_char {
    v.and_then(|x| CString::new(x).ok()).map_or(std::ptr::null_mut(), CString::into_raw)
}
fn state(seed: &str, subtractive: bool) -> Option<MatchState> {
    let seed: u64 = seed.parse().ok()?;
    let mut m = MatchState::new(
        "00000000-0000-0000-0000-000000000000", MatchMode::Competitive, seed, 30,
        PlayerProgress::new(PlayerSlot::One, "A"), PlayerProgress::new(PlayerSlot::Two, "B"));
    m.base_mode = if subtractive { MixMode::Subtractive } else { MixMode::Additive };
    Some(m)
}

/// # Safety
/// `p` must come from one of this library's functions and be freed once.
#[no_mangle]
pub unsafe extern "C" fn triadd_string_free(p: *mut c_char) {
    if !p.is_null() { drop(CString::from_raw(p)); }
}

/// The deterministic round for a match seed, as JSON (same shape as Swift's `Round`).
#[no_mangle]
pub extern "C" fn triadd_round_json(seed: *const c_char, subtractive: bool, index: u32) -> *mut c_char {
    out((|| {
        let m = state(s(seed)?, subtractive)?;
        serde_json::to_string(&round_for(&m, index as i64)).ok()
    })())
}

/// Apply a result JSON to a match-state JSON; returns the next match-state JSON.
#[no_mangle]
pub extern "C" fn triadd_apply_json(match_json: *const c_char, slot_two: bool, result_json: *const c_char) -> *mut c_char {
    out((|| {
        let m: MatchState = serde_json::from_str(s(match_json)?).ok()?;
        let r: RoundResultLite = serde_json::from_str(s(result_json)?).ok()?;
        let slot = if slot_two { PlayerSlot::Two } else { PlayerSlot::One };
        serde_json::to_string(&apply(&r, slot, &m.sanitized())).ok()
    })())
}

/// Judge bubbles `x`,`y` for round `index`: `{"correct","exact","score","d"}`.
#[no_mangle]
pub extern "C" fn triadd_submit_json(seed: *const c_char, subtractive: bool, index: u32, x: u32, y: u32, streak: u32) -> *mut c_char {
    out((|| {
        use triadd_core::{mix, score::award_points};
        let m = state(s(seed)?, subtractive)?;
        let r = round_for(&m, index as i64);
        let (x, y) = (x as usize, y as usize);
        if x >= r.bubbles.len() || y >= r.bubbles.len() { return None; }
        let correct = r.is_solved_by(x, y);
        let exact = correct && mix::is_exact(r.bubbles[x].color, r.bubbles[y].color, r.target, r.mode);
        let score = if correct { award_points(exact, r.d, streak as i64) } else { 0 };
        Some(format!("{{\"correct\":{},\"exact\":{},\"score\":{},\"d\":{}}}", correct, exact, score, r.d))
    })())
}

/// A fresh competitive match as JSON.
#[no_mangle]
pub extern "C" fn triadd_new_match_json(seed: *const c_char, subtractive: bool, total_rounds: u32, name1: *const c_char, name2: *const c_char) -> *mut c_char {
    out((|| {
        let mut m = state(s(seed)?, subtractive)?;
        m.p1 = PlayerProgress::new(PlayerSlot::One, s(name1)?);
        m.p2 = PlayerProgress::new(PlayerSlot::Two, s(name2)?);
        m.total_rounds = (total_rounds as i64).clamp(1, 30);
        serde_json::to_string(&m).ok()
    })())
}
