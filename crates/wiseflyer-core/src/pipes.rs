//! Port of `PipeGenerator` (ratio-based gap placement). The Swift original draws
//! from GameplayKit's Mersenne Twister, which is not reproducible off Apple
//! platforms, so the portable generator draws from Splitmix64 (`SeededRng`).
//! Everything else (ratios, variance clamps) is the original arithmetic.

/// Splitmix64, identical to `tether_core::SeededRng` (kept local so the state
/// is serializable without touching the shared crate).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Rng { pub state: u64 }
impl Rng {
    pub fn new(seed: u64) -> Self { Rng { state: if seed == 0 { 0x9E37_79B9_7F4A_7C15 } else { seed } } }
    pub fn next_u64(&mut self) -> u64 {
        self.state = self.state.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.state;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    pub fn next_unit(&mut self) -> f64 { (self.next_u64() >> 11) as f64 * (1.0 / 9_007_199_254_740_992.0) }
}

pub const UP_VARIANCE_RATIO: f64 = 0.25;
pub const DOWN_VARIANCE_RATIO: f64 = 0.35;

#[derive(Clone, Debug, PartialEq)]
pub struct PipeGenerator {
    pub rng: Rng,
    pub last_ratio: Option<f64>,
}

impl PipeGenerator {
    pub fn new(seed: u64) -> Self {
        Self { rng: Rng::new(seed), last_ratio: None }
    }

    /// Y of the BOTTOM of the gap (top edge of the bottom pipe).
    pub fn next_gap_position(&mut self, scene_h: f64, floor_h: f64, gap: f64, min_pipe: f64) -> f64 {
        let min_y = floor_h + min_pipe;
        let max_y = scene_h - gap - min_pipe;
        let range = max_y - min_y;
        if !(range > 0.0) {
            let center = floor_h + (scene_h - floor_h) / 2.0;
            return center - gap / 2.0;
        }
        match self.last_ratio {
            Some(prev) => {
                let lo = f64::max(0.0, prev - DOWN_VARIANCE_RATIO);
                let hi = f64::min(1.0, prev + UP_VARIANCE_RATIO);
                let r = hi - lo;
                if r > 0.0 {
                    let ratio = lo + self.rng.next_unit() * r;
                    self.last_ratio = Some(ratio);
                    min_y + ratio * range
                } else {
                    min_y + prev * range
                }
            }
            None => {
                let ratio = self.rng.next_unit();
                self.last_ratio = Some(ratio);
                min_y + ratio * range
            }
        }
    }
}
