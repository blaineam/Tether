//! Turn-based match state + pure transitions. JSON shape is wire-compatible
//! with the Swift `MatchState` (Game Center matchData / iMessage payload).

use crate::difficulty as diff;
use crate::mix::MixMode;
use crate::round::{Round, RoundGenerator};
use serde::{Deserialize, Serialize};
use tether_core::SeededRng;

const INVERSION_SALT: u64 = 0xD1B5_4A32_D192_ED03;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MatchMode {
    Coop,
    Competitive,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PlayerSlot {
    One,
    Two,
}

impl PlayerSlot {
    pub fn opponent(self) -> Self {
        match self {
            PlayerSlot::One => PlayerSlot::Two,
            PlayerSlot::Two => PlayerSlot::One,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MatchOutcome {
    InProgress,
    Player1Won,
    Player2Won,
    Tied,
    CoopSucceeded,
    CoopFailed,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoundResultLite {
    pub round_index: i64,
    pub correct: bool,
    pub exact: bool,
    pub score_awarded: i64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerProgress {
    pub slot: PlayerSlot,
    pub display_name: String,
    pub rounds_completed: i64,
    pub correct_count: i64,
    pub score: i64,
    pub still_alive: bool,
}

impl PlayerProgress {
    pub fn new(slot: PlayerSlot, name: &str) -> Self {
        Self { slot, display_name: name.into(), rounds_completed: 0, correct_count: 0, score: 0, still_alive: true }
    }
}



#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchState {
    pub id: String,
    pub mode: MatchMode,
    pub seed: u64,
    pub total_rounds: i64,
    #[serde(default = "dflt_additive")]
    pub base_mode: MixMode,
    #[serde(default = "dflt_one")]
    pub current_turn: PlayerSlot,
    #[serde(default)]
    pub turn_counter: i64,
    pub p1: PlayerProgress,
    pub p2: PlayerProgress,
    #[serde(default)]
    pub shared_streak: i64,
    #[serde(default)]
    pub shared_streak_broken: bool,
    #[serde(default)]
    pub results_p1: Vec<RoundResultLite>,
    #[serde(default)]
    pub results_p2: Vec<RoundResultLite>,
    #[serde(default = "dflt_in_progress")]
    pub outcome: MatchOutcome,
    #[serde(default, skip_serializing_if = "Option::is_none", rename = "iMessageOriginatorId")]
    pub i_message_originator_id: Option<String>,
    #[serde(default)]
    pub rematch_invite: bool,
    #[serde(default)]
    pub rematch_declined: bool,
}

fn dflt_additive() -> MixMode { MixMode::Additive }
fn dflt_one() -> PlayerSlot { PlayerSlot::One }
fn dflt_in_progress() -> MatchOutcome { MatchOutcome::InProgress }

impl MatchState {
    pub fn new(id: &str, mode: MatchMode, seed: u64, total_rounds: i64, p1: PlayerProgress, p2: PlayerProgress) -> Self {
        Self {
            id: id.into(), mode, seed,
            total_rounds: total_rounds.clamp(1, 30),
            base_mode: MixMode::Additive, current_turn: PlayerSlot::One, turn_counter: 0,
            p1, p2, shared_streak: 0, shared_streak_broken: false,
            results_p1: vec![], results_p2: vec![], outcome: MatchOutcome::InProgress,
            i_message_originator_id: None, rematch_invite: false, rematch_declined: false,
        }
    }

    /// Mirrors Swift's decode-time clamp so hostile payloads can't wedge a match.
    pub fn sanitized(mut self) -> Self {
        self.total_rounds = self.total_rounds.clamp(1, 30);
        self
    }

    pub fn progress(&self, slot: PlayerSlot) -> &PlayerProgress {
        match slot { PlayerSlot::One => &self.p1, PlayerSlot::Two => &self.p2 }
    }
}

/// Rebuild the deterministic round at `index`.
pub fn round_for(m: &MatchState, index: i64) -> Round {
    let mut rng = SeededRng::new(m.seed.wrapping_add((index as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15)));
    let d = diff::deterministic_d(index);
    let (mode, is_flip) = inversion_state(m, index);
    RoundGenerator.make_round(index, d, mode, is_flip, &mut rng)
}

pub fn inversion_state(m: &MatchState, index: i64) -> (MixMode, bool) {
    // InversionScheduler defaults
    let (unlock_d, min_spacing) = (0.05_f64, 5_i64);
    let mut last_flip: i64 = -1_000;
    let mut inverted = false;
    let mut is_flip_round = false;
    if index >= 1 {
        for i in 1..=index {
            let mut rng = SeededRng::new((m.seed ^ INVERSION_SALT).wrapping_add(i as u64));
            let d_at_i = diff::deterministic_d(i);
            let should = if i - last_flip >= min_spacing {
                let p = if d_at_i >= unlock_d {
                    let t = (f64::min(1.0, d_at_i) - unlock_d) / (1.0 - unlock_d);
                    0.10 + 0.20 * t
                } else {
                    0.0
                };
                rng.next_unit() < p
            } else {
                false
            };
            if should {
                inverted = !inverted;
                last_flip = i;
                if i == index { is_flip_round = true; }
            }
        }
    }
    let mode = if inverted { m.base_mode.inverted() } else { m.base_mode };
    (mode, is_flip_round)
}

pub fn apply(result: &RoundResultLite, slot: PlayerSlot, m: &MatchState) -> MatchState {
    let mut m = m.clone();
    m.turn_counter += 1;
    let mut p = m.progress(slot).clone();
    p.rounds_completed += 1;
    if result.correct { p.correct_count += 1; }
    p.score += result.score_awarded;
    match m.mode {
        MatchMode::Coop => {
            if result.correct { m.shared_streak += 1; } else { m.shared_streak_broken = true; }
        }
        MatchMode::Competitive => {
            match slot {
                PlayerSlot::One => m.results_p1.push(result.clone()),
                PlayerSlot::Two => m.results_p2.push(result.clone()),
            }
        }
    }
    match slot { PlayerSlot::One => m.p1 = p, PlayerSlot::Two => m.p2 = p }
    m.current_turn = slot.opponent();
    m.outcome = resolved_outcome(&m);
    m
}

pub fn is_complete(m: &MatchState) -> bool {
    resolved_outcome(m) != MatchOutcome::InProgress
}

pub fn resolved_outcome(m: &MatchState) -> MatchOutcome {
    match m.mode {
        MatchMode::Coop => {
            if m.shared_streak_broken {
                return if m.shared_streak >= m.total_rounds { MatchOutcome::CoopSucceeded } else { MatchOutcome::CoopFailed };
            }
            let combined = m.p1.rounds_completed + m.p2.rounds_completed;
            if m.shared_streak >= m.total_rounds || combined >= m.total_rounds {
                return MatchOutcome::CoopSucceeded;
            }
            MatchOutcome::InProgress
        }
        MatchMode::Competitive => {
            if m.p1.rounds_completed < m.total_rounds || m.p2.rounds_completed < m.total_rounds {
                return MatchOutcome::InProgress;
            }
            if m.p1.score > m.p2.score { return MatchOutcome::Player1Won; }
            if m.p2.score > m.p1.score { return MatchOutcome::Player2Won; }
            if m.p1.correct_count != m.p2.correct_count {
                return if m.p1.correct_count > m.p2.correct_count { MatchOutcome::Player1Won } else { MatchOutcome::Player2Won };
            }
            MatchOutcome::Tied
        }
    }
}
