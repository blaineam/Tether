/// Port of `ScoreModel.award` points computation (pure part).
pub fn award_points(exact: bool, d: f64, streak: i64) -> i64 {
    let base = 100.0;
    let diff_mult = 1.0 + d * 2.0;
    let streak_mult = 1.0 + (streak.min(10)) as f64 * 0.1;
    let exact_bonus = if exact { 1.25 } else { 1.0 };
    (base * diff_mult * streak_mult * exact_bonus).round() as i64
}
