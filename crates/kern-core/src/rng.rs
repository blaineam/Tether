//! SplitMix64 + Swift's `Int.random(in:using:)` (Lemire) and `shuffle(using:)`,
//! reproduced exactly so seeded boards match the Swift engine.
#[derive(Clone)]
pub struct SplitMix64(u64);

impl SplitMix64 {
    pub fn new(seed: u64) -> Self {
        Self(seed)
    }
    pub fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E3779B97F4A7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58476D1CE4E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D049BB133111EB);
        z ^ (z >> 31)
    }
    /// Swift `RandomNumberGenerator.next(upperBound:)` for UInt64.
    pub fn next_bounded(&mut self, upper: u64) -> u64 {
        let mut random = self.next();
        let mut m = (random as u128) * (upper as u128);
        if (m as u64) < upper {
            let t = upper.wrapping_neg() % upper;
            while (m as u64) < t {
                random = self.next();
                m = (random as u128) * (upper as u128);
            }
        }
        (m >> 64) as u64
    }
    /// `x.shuffle(using:)`.
    pub fn shuffle<T>(&mut self, v: &mut [T]) {
        let mut amount = v.len();
        let mut cur = 0usize;
        while amount > 1 {
            let r = self.next_bounded(amount as u64) as usize;
            amount -= 1;
            v.swap(cur, cur + r);
            cur += 1;
        }
    }
}
