use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct ColorValue {
    pub r: f64,
    pub g: f64,
    pub b: f64,
}

impl ColorValue {
    pub const BLACK: ColorValue = ColorValue { r: 0.0, g: 0.0, b: 0.0 };
    pub const WHITE: ColorValue = ColorValue { r: 1.0, g: 1.0, b: 1.0 };

    pub fn new(r: f64, g: f64, b: f64) -> Self {
        Self { r, g, b }
    }

    pub fn clamped(self) -> Self {
        let c = |v: f64| f64::min(1.0, f64::max(0.0, v));
        Self::new(c(self.r), c(self.g), c(self.b))
    }

    /// Round each channel to the nearest multiple of `step` (half away from zero).
    pub fn quantized(self, step: f64) -> Self {
        if step <= 0.0 {
            return self;
        }
        let q = |v: f64| {
            let levels = (v / step).round();
            f64::min(1.0, f64::max(0.0, levels * step))
        };
        Self::new(q(self.r), q(self.g), q(self.b))
    }

    pub fn is_near_black(self, eps: f64) -> bool {
        self.r <= eps && self.g <= eps && self.b <= eps
    }

    pub fn is_near_white(self, eps: f64) -> bool {
        self.r >= 1.0 - eps && self.g >= 1.0 - eps && self.b >= 1.0 - eps
    }
}

pub mod math {
    use super::ColorValue;
    use crate::fmath::{cbrt, pow};

    pub fn max_channel_distance(a: ColorValue, b: ColorValue) -> f64 {
        f64::max(
            (a.r - b.r).abs(),
            f64::max((a.g - b.g).abs(), (a.b - b.b).abs()),
        )
    }

    pub fn delta_e(a: ColorValue, b: ColorValue) -> f64 {
        let la = to_lab(a);
        let lb = to_lab(b);
        let dl = la.0 - lb.0;
        let da = la.1 - lb.1;
        let db = la.2 - lb.2;
        (dl * dl + da * da + db * db).sqrt()
    }

    pub fn to_lab(c: ColorValue) -> (f64, f64, f64) {
        let lin = |v: f64| {
            if v <= 0.04045 {
                v / 12.92
            } else {
                pow((v + 0.055) / 1.055, 2.4)
            }
        };
        let r = lin(c.r);
        let g = lin(c.g);
        let b = lin(c.b);
        let x = r * 0.4124 + g * 0.3576 + b * 0.1805;
        let y = r * 0.2126 + g * 0.7152 + b * 0.0722;
        let z = r * 0.0193 + g * 0.1192 + b * 0.9505;
        let (xn, yn, zn) = (0.95047, 1.0, 1.08883);
        let f = |t: f64| {
            if t > 0.008856 {
                cbrt(t)
            } else {
                (7.787 * t) + (16.0 / 116.0)
            }
        };
        let fx = f(x / xn);
        let fy = f(y / yn);
        let fz = f(z / zn);
        (116.0 * fy - 16.0, 500.0 * (fx - fy), 200.0 * (fy - fz))
    }

    pub fn matches(a: ColorValue, b: ColorValue, step: f64) -> bool {
        let eps = step / 2.0 + 1e-9;
        (a.r - b.r).abs() <= eps && (a.g - b.g).abs() <= eps && (a.b - b.b).abs() <= eps
    }
}
