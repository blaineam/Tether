//! The fairness contract: one formula across every mode, world and level.
pub const QUALITY_MAX: i64 = 10_000;
pub const SPEED_BONUS_MAX: i64 = 1_000;
pub const WARM_UP_SECONDS: f64 = 30.0;
pub const SECONDS_PER_PAR_WORD: f64 = 18.0;

pub fn points_for_length(length: usize) -> i32 {
    match length {
        0..=2 => 0,
        3 | 4 => 1,
        5 => 2,
        6 => 3,
        7 => 5,
        _ => 11,
    }
}

pub fn par_time(par_words: i64) -> f64 {
    WARM_UP_SECONDS + (par_words.max(0) as f64) * SECONDS_PER_PAR_WORD
}

/// Swift `Double.rounded()` = half away from zero = Rust `f64::round`.
pub fn score(earned_points: i64, par_points: i64, par_words: i64, elapsed: f64) -> i64 {
    if par_points <= 0 {
        return 0;
    }
    let quality = (earned_points as f64 / par_points as f64).clamp(0.0, 1.0);
    let pt = par_time(par_words);
    let speed = ((pt - elapsed) / pt).clamp(0.0, 1.0);
    (QUALITY_MAX as f64 * quality).round() as i64 + (SPEED_BONUS_MAX as f64 * speed * quality).round() as i64
}
