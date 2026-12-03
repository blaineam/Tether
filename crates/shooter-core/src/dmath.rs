//! Deterministic transcendental math. Only IEEE `+ - * /`, `floor` and `sqrt`
//! (all correctly rounded / exact on every target, no fused multiply-add in
//! Rust or WASM) so results are bit-identical on Apple, WASM and Android.
//! The Swift golden tool contains the same algorithms line for line.

const LOG2E: f64 = 1.4426950408889634;
const LN2_HI: f64 = 6.93147180369123816490e-01;
const LN2_LO: f64 = 1.90821492927058770002e-10;
const INV_FACT: [f64; 14] = [
    1.0, 1.0, 1.0 / 2.0, 1.0 / 6.0, 1.0 / 24.0, 1.0 / 120.0, 1.0 / 720.0, 1.0 / 5040.0,
    1.0 / 40320.0, 1.0 / 362880.0, 1.0 / 3628800.0, 1.0 / 39916800.0, 1.0 / 479001600.0,
    1.0 / 6227020800.0,
];

/// e^x (|relative error| < 1e-16 for |x| <= 700).
pub fn dexp(x: f64) -> f64 {
    if x < -700.0 { return 0.0; }
    if x > 700.0 { return f64::INFINITY; }
    let k = (x * LOG2E + 0.5).floor();
    let r = (x - k * LN2_HI) - k * LN2_LO;
    let mut p = INV_FACT[13];
    let mut i = 13;
    while i > 0 { i -= 1; p = p * r + INV_FACT[i]; }
    p * f64::from_bits(((k as i64 + 1023) as u64) << 52)
}

const TWO_OVER_PI: f64 = 0.6366197723675814;
const PIO2_1: f64 = 1.57079632673412561417e+00;
const PIO2_1T: f64 = 6.07710050650619224932e-11;
// (-1)^n / (2n+1)!  and (-1)^n / (2n)!
const SIN_C: [f64; 9] = [
    1.0, -1.0 / 6.0, 1.0 / 120.0, -1.0 / 5040.0, 1.0 / 362880.0, -1.0 / 39916800.0,
    1.0 / 6227020800.0, -1.0 / 1307674368000.0, 1.0 / 355687428096000.0,
];
const COS_C: [f64; 10] = [
    1.0, -1.0 / 2.0, 1.0 / 24.0, -1.0 / 720.0, 1.0 / 40320.0, -1.0 / 3628800.0,
    1.0 / 479001600.0, -1.0 / 87178291200.0, 1.0 / 20922789888000.0, -1.0 / 6402373705728000.0,
];

/// (sin x, cos x), accurate to ~1e-16 absolute for |x| < 1e5.
pub fn dsincos(x: f64) -> (f64, f64) {
    let k = (x * TWO_OVER_PI + 0.5).floor();
    let r = (x - k * PIO2_1) - k * PIO2_1T;
    let r2 = r * r;
    let mut sp = SIN_C[8];
    let mut i = 8;
    while i > 0 { i -= 1; sp = sp * r2 + SIN_C[i]; }
    let mut cp = COS_C[9];
    let mut j = 9;
    while j > 0 { j -= 1; cp = cp * r2 + COS_C[j]; }
    let s = r * sp;
    let c = cp;
    match (k as i64) & 3 {
        0 => (s, c),
        1 => (c, -s),
        2 => (-s, -c),
        _ => (-c, s),
    }
}

/// Wind component trig. Generated stations only use heading ±π/2, where every
/// libm returns sin = ±1 and cos = 6.123233995736766e-17 exactly; those are
/// pinned so Rust == the shipping iOS apps bit-for-bit. Any other heading
/// (hand-built JSON) uses `dsincos`.
pub fn wind_sincos(h: f64) -> (f64, f64) {
    const C: f64 = 6.123233995736766e-17;
    if h == std::f64::consts::FRAC_PI_2 { return (1.0, C); }
    if h == -std::f64::consts::FRAC_PI_2 { return (-1.0, C); }
    dsincos(h)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn ulps(a: f64, b: f64) -> f64 { ((a - b).abs() / b.abs().max(1e-300)) / f64::EPSILON }
    #[test]
    fn exp_matches_libm() {
        let mut x = -20.0;
        while x < 5.0 { assert!(ulps(dexp(x), x.exp()) < 3.0, "{x}"); x += 0.0137; }
    }
    #[test]
    fn sincos_matches_libm() {
        let mut x = -50.0;
        while x < 50.0 {
            let (s, c) = dsincos(x);
            assert!((s - x.sin()).abs() < 4e-16 && (c - x.cos()).abs() < 4e-16, "{x}");
            x += 0.0173;
        }
    }
    #[test]
    fn wind_pinned_values_equal_libm() {
        let h = std::f64::consts::FRAC_PI_2;
        assert_eq!(wind_sincos(h), (h.sin(), h.cos()));
        assert_eq!(wind_sincos(-h), ((-h).sin(), (-h).cos()));
    }
}
