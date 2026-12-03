use crate::question::Difficulty;

pub const ANSWER_WINDOW_SECONDS: f64 = 15.0;
pub const MAX_SPEED_BONUS: i64 = 100;

/// Correct answers: difficulty base + linear speed bonus. Wrong → 0.
pub fn points(correct: bool, difficulty: Difficulty, seconds_taken: f64) -> i64 {
    if !correct {
        return 0;
    }
    // Swift: max(0, min(window, secs)) — NaN-free inputs only.
    let clamped = seconds_taken.min(ANSWER_WINDOW_SECONDS).max(0.0);
    let fraction = 1.0 - (clamped / ANSWER_WINDOW_SECONDS);
    // `.rounded()` is half-away-from-zero, same as f64::round.
    let bonus = (MAX_SPEED_BONUS as f64 * fraction).round() as i64;
    difficulty.base_points() + bonus
}
