//! Port of `ScoreEngine`. Only `+ - * /` and `round` on doubles: IEEE-exact
//! everywhere, so no libm table is needed.
pub const BASE_PER_MATCH: i64 = 100;
pub const COMBO_STEP: f64 = 0.25;
pub const COMBO_CAP: f64 = 5.0;
pub const TIME_BONUS_BASE: i64 = 200;
pub const TIME_BONUS_PER_SECOND: i64 = 5;
pub const UNDO_PENALTY: i64 = 250;
pub const SHUFFLE_PENALTY: i64 = 120;
pub const HINT_PENALTY: i64 = 30;

pub fn multiplier(combo: i64) -> f64 {
    f64::min(COMBO_CAP, 1.0 + COMBO_STEP * (combo - 1).max(0) as f64)
}

/// `seconds_since_last_match` as Swift's `TimeInterval`. `round` is half away
/// from zero in both languages.
pub fn award(combo: i64, seconds_since_last_match: f64) -> i64 {
    let bonus_seconds = (TIME_BONUS_BASE - seconds_since_last_match.round() as i64).max(0);
    let bonus = bonus_seconds * TIME_BONUS_PER_SECOND;
    ((BASE_PER_MATCH + bonus) as f64 * multiplier(combo)).round() as i64
}
