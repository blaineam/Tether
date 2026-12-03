//! Transcendentals used by the engine, isolated so they can be made
//! bit-identical across platforms. Swift's `pow(x, 1.0/3.0)` and `pow(x, 2.4)`
//! come from Apple libm; WASM/Android use other libms, which may differ in the
//! last ulp. Golden tests tell us if that ever changes a game outcome; if it
//! does, replace these two functions here AND in Swift with a shared
//! implementation (the only seam that needs to change).

pub fn pow(x: f64, y: f64) -> f64 {
    x.powf(y)
}

/// Swift uses `pow(t, 1.0 / 3.0)`, NOT cbrt — keep that exact formula.
pub fn cbrt(t: f64) -> f64 {
    t.powf(1.0 / 3.0)
}
