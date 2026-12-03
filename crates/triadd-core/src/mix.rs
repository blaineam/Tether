use crate::color::{math, ColorValue};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MixMode {
    Additive,
    Subtractive,
}

impl MixMode {
    pub fn inverted(self) -> Self {
        match self {
            MixMode::Additive => MixMode::Subtractive,
            MixMode::Subtractive => MixMode::Additive,
        }
    }
}

pub fn combine(a: ColorValue, b: ColorValue, mode: MixMode) -> ColorValue {
    match mode {
        MixMode::Additive => ColorValue::new(a.r + b.r, a.g + b.g, a.b + b.b).clamped(),
        MixMode::Subtractive => ColorValue::new(a.r * b.r, a.g * b.g, a.b * b.b),
    }
}

pub fn is_correct(a: ColorValue, b: ColorValue, target: ColorValue, mode: MixMode, step: f64) -> bool {
    let mixed = combine(a, b, mode).quantized(step);
    math::matches(mixed, target.quantized(step), step)
}

pub fn is_exact(a: ColorValue, b: ColorValue, target: ColorValue, mode: MixMode) -> bool {
    math::matches(combine(a, b, mode), target, 2e-4)
}
