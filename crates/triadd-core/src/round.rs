use crate::color::{math, ColorValue};
use crate::difficulty as diff;
use crate::mix::{self, MixMode};
use serde::{Deserialize, Serialize};
use tether_core::SeededRng;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ComponentColor {
    pub id: String,
    pub color: ColorValue,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct BubblePair {
    pub a: usize,
    pub b: usize,
}

impl BubblePair {
    pub fn matches_selection(&self, x: usize, y: usize) -> bool {
        (self.a == x && self.b == y) || (self.a == y && self.b == x)
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Round {
    pub id: String,
    pub index: i64,
    pub mode: MixMode,
    pub target: ColorValue,
    pub bubbles: Vec<ComponentColor>,
    pub step: f64,
    pub d: f64,
    pub is_inversion_round: bool,
    pub preview_budget: i64,
    pub solution_pair: BubblePair,
}

impl Round {
    pub fn is_solved_by(&self, x: usize, y: usize) -> bool {
        if x >= self.bubbles.len() || y >= self.bubbles.len() || x == y {
            return false;
        }
        mix::is_correct(self.bubbles[x].color, self.bubbles[y].color, self.target, self.mode, self.step)
    }
}

/// Deterministic UUID drawn from the generator (uppercase, as Foundation prints).
pub fn next_uuid(rng: &mut SeededRng) -> String {
    let hi = rng.next_u64();
    let lo = rng.next_u64();
    let b = [hi.to_be_bytes(), lo.to_be_bytes()].concat();
    format!(
        "{:02X}{:02X}{:02X}{:02X}-{:02X}{:02X}-{:02X}{:02X}-{:02X}{:02X}-{:02X}{:02X}{:02X}{:02X}{:02X}{:02X}",
        b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15]
    )
}

#[derive(Default, Clone, Copy)]
pub struct RoundGenerator;

impl RoundGenerator {
    pub fn make_round(
        &self,
        index: i64,
        d: f64,
        mode: MixMode,
        is_inversion_round: bool,
        rng: &mut SeededRng,
    ) -> Round {
        let step = diff::channel_step(d);
        let gap = diff::distractor_max_channel_gap(d);
        let min_de = diff::min_perceptual_delta(d);
        let id_eps = step * 0.5 + 1e-9;
        let levels = std::cmp::max(2, (1.0 / step).round() as i64 + 1);

        let mut attempt_de = min_de;
        let mut attempt_gap = gap;
        for _ in 0..6 {
            if let Some(r) = self.attempt(index, d, mode, is_inversion_round, step, attempt_de, attempt_gap, id_eps, levels, rng) {
                return r;
            }
            attempt_de *= 0.7;
            attempt_gap = f64::min(0.9, attempt_gap * 1.4);
        }
        self.fallback_round(index, d, mode, is_inversion_round, step, rng)
    }

    fn random_color(&self, mode: MixMode, levels: i64, step: f64, id_eps: f64, rng: &mut SeededRng) -> ColorValue {
        for _ in 0..24 {
            let c = ColorValue::new(
                f64::min(1.0, rng.next_int(levels as usize) as f64 * step),
                f64::min(1.0, rng.next_int(levels as usize) as f64 * step),
                f64::min(1.0, rng.next_int(levels as usize) as f64 * step),
            );
            let is_identity = match mode {
                MixMode::Additive => c.is_near_black(id_eps),
                MixMode::Subtractive => c.is_near_white(id_eps),
            };
            if !is_identity {
                return c;
            }
        }
        let top = f64::min(1.0, step * (levels - 1) as f64);
        match mode {
            MixMode::Additive => ColorValue::new(top, 0.0, 0.0),
            MixMode::Subtractive => ColorValue::new(0.0, top, top),
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn attempt(
        &self,
        index: i64,
        d: f64,
        mode: MixMode,
        is_inv: bool,
        step: f64,
        min_de: f64,
        gap: f64,
        id_eps: f64,
        levels: i64,
        rng: &mut SeededRng,
    ) -> Option<Round> {
        for _ in 0..160 {
            let a = self.random_color(mode, levels, step, id_eps, rng);
            let b = self.random_color(mode, levels, step, id_eps, rng);
            if math::delta_e(a, b) < min_de {
                continue;
            }
            let target = mix::combine(a, b, mode).quantized(step);
            if target.is_near_black(id_eps) || target.is_near_white(id_eps) {
                continue;
            }
            if !mix::is_correct(a, b, target, mode, step) {
                continue;
            }
            for _ in 0..120 {
                let c = self.random_color(mode, levels, step, id_eps, rng);
                if math::delta_e(c, a) < min_de {
                    continue;
                }
                if math::delta_e(c, b) < min_de {
                    continue;
                }
                if mix::is_correct(a, c, target, mode, step) {
                    continue;
                }
                if mix::is_correct(b, c, target, mode, step) {
                    continue;
                }
                let mix_ac = mix::combine(a, c, mode);
                let mix_bc = mix::combine(b, c, mode);
                let tempting_ac = math::max_channel_distance(mix_ac, target) <= gap
                    && math::delta_e(mix_ac, target) >= min_de * 0.5;
                let tempting_bc = math::max_channel_distance(mix_bc, target) <= gap
                    && math::delta_e(mix_bc, target) >= min_de * 0.5;
                if !(tempting_ac || tempting_bc) {
                    continue;
                }
                return Some(self.assemble(index, d, mode, is_inv, step, target, (a, b), c, rng));
            }
        }
        None
    }

    #[allow(clippy::too_many_arguments)]
    fn assemble(
        &self,
        index: i64,
        d: f64,
        mode: MixMode,
        is_inv: bool,
        step: f64,
        target: ColorValue,
        components: (ColorValue, ColorValue),
        distractor: ColorValue,
        rng: &mut SeededRng,
    ) -> Round {
        let mut slots = [components.0, components.1, distractor];
        let mut i = slots.len() - 1;
        while i > 0 {
            let j = rng.next_int(i + 1);
            slots.swap(i, j);
            i -= 1;
        }
        let a_idx = slots.iter().position(|c| *c == components.0).unwrap();
        let mut b_idx = slots.iter().position(|c| *c == components.1).unwrap();
        if b_idx == a_idx {
            b_idx = (0..slots.len())
                .find(|&k| k != a_idx && slots[k] == components.1)
                .unwrap_or(b_idx);
        }
        let bubbles: Vec<ComponentColor> = slots
            .iter()
            .map(|c| ComponentColor { id: next_uuid(rng), color: *c })
            .collect();
        Round {
            id: next_uuid(rng),
            index,
            mode,
            target,
            bubbles,
            step,
            d,
            is_inversion_round: is_inv,
            preview_budget: diff::preview_budget(d),
            solution_pair: BubblePair { a: a_idx, b: b_idx },
        }
    }

    fn fallback_round(&self, index: i64, d: f64, mode: MixMode, is_inv: bool, step: f64, rng: &mut SeededRng) -> Round {
        let (a, b, c) = match mode {
            MixMode::Additive => (
                ColorValue::new(1.0, 0.0, 0.0),
                ColorValue::new(0.0, 1.0, 0.0),
                ColorValue::new(0.0, 0.0, 1.0),
            ),
            MixMode::Subtractive => (
                ColorValue::new(0.0, 1.0, 1.0),
                ColorValue::new(1.0, 1.0, 0.0),
                ColorValue::new(1.0, 0.0, 1.0),
            ),
        };
        let target = mix::combine(a, b, mode).quantized(step);
        self.assemble(index, d, mode, is_inv, step, target, (a, b), c, rng)
    }
}
