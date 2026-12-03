use crate::fmath::pow;

fn clamp(d: f64) -> f64 {
    f64::min(1.0, f64::max(0.0, d))
}

pub fn deterministic_d(index: i64) -> f64 {
    f64::min(1.0, index as f64 * 0.007)
}

/// If `d` is exactly a positional (multiplayer) difficulty, its table index.
fn positional_index(d: f64) -> Option<usize> {
    if !(0.0..=1.0).contains(&d) {
        return None;
    }
    let k = (d / 0.007).round() as i64;
    if (0..144).contains(&k) && deterministic_d(k) == d {
        Some(k as usize)
    } else {
        None
    }
}

/// Quantization step. For positional `d` (all cross-play rounds) this reads a
/// table generated from Apple libm so the stored value is bit-identical on web
/// and Android; solo-play `d` uses local libm (never crosses a wire).
pub fn channel_step(d: f64) -> f64 {
    if let Some(k) = positional_index(d) {
        return f64::from_bits(crate::det_tables::CHANNEL_STEP_BITS[k]);
    }
    let (coarse, fine) = (0.25, 0.02);
    coarse * pow(fine / coarse, clamp(d))
}

pub fn distractor_max_channel_gap(d: f64) -> f64 {
    if let Some(k) = positional_index(d) {
        return f64::from_bits(crate::det_tables::GAP_BITS[k]);
    }
    let (near, far) = (0.45, 0.12);
    near * pow(far / near, clamp(d))
}

pub fn min_perceptual_delta(d: f64) -> f64 {
    let (easy, hard) = (22.0, 6.5);
    easy + (hard - easy) * clamp(d)
}

pub fn preview_budget(d: f64) -> i64 {
    let dd = clamp(d);
    if dd < 0.07 {
        2
    } else if dd < 0.20 {
        1
    } else {
        0
    }
}

pub fn palette_size(d: f64) -> i64 {
    (6.0 + clamp(d) * 10.0).round() as i64
}

/// Solo-play difficulty advance (not used by deterministic multiplayer).
pub fn advanced(d: f64, correct: bool, streak: i64, elapsed: f64) -> f64 {
    let (per_correct, per_second, streak_bonus, miss_ease) = (0.006, 0.0003, 0.002, 0.5);
    let mut nd = d + per_second * elapsed;
    if correct {
        nd += per_correct;
        if streak > 3 {
            nd += streak_bonus * (streak - 3) as f64;
        }
    } else {
        nd -= per_correct * miss_ease;
    }
    f64::min(1.0, f64::max(0.0, nd))
}
