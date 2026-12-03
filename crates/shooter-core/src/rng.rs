//! SplitMix64 with a readable state (for snapshots) plus Swift-stdlib-exact
//! `Int.random(in:)`, `Double.random(in:)` and `Bool.random()` so seeded
//! stations match the shipping apps.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Sm64 { pub state: u64 }

impl Sm64 {
    pub fn new(seed: u64) -> Sm64 { Sm64 { state: if seed == 0 { 0x9E37_79B9_7F4A_7C15 } else { seed } } }
    pub fn next_u64(&mut self) -> u64 {
        self.state = self.state.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.state;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    /// [0,1) from the top 53 bits (used by the sway sim, not by stations).
    pub fn unit(&mut self) -> f64 { (self.next_u64() >> 11) as f64 * (1.0 / 9_007_199_254_740_992.0) }

    // ---- Swift stdlib reproductions (stations only) ----
    pub fn next_bounded(&mut self, upper: u64) -> u64 {
        let mut random = self.next_u64();
        let mut m = (random as u128) * (upper as u128);
        if (m as u64) < upper {
            let t = upper.wrapping_neg() % upper;
            while (m as u64) < t { random = self.next_u64(); m = (random as u128) * (upper as u128); }
        }
        (m >> 64) as u64
    }
    /// `Int.random(in: 0..<n)`
    pub fn int_below(&mut self, n: usize) -> usize { self.next_bounded(n as u64) as usize }
    /// `Double.random(in: lo...hi)` (closed)
    pub fn double_closed(&mut self, lo: f64, hi: f64) -> f64 {
        let max = (1u64 << 53) as f64;
        let rand = self.next_bounded((1u64 << 53) + 1) as f64 / max;
        (hi - lo) * rand + lo
    }
    /// `Bool.random()`
    pub fn swift_bool(&mut self) -> bool { (self.next_u64() >> 17) & 1 == 0 }
}
