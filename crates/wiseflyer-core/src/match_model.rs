//! Attack-match models, JSON-compatible with Swift `PortableAttackMatch`.
//! Notes on the Swift default Codable shape: `Date` is a Double of seconds
//! since 2001-01-01 (reference date); `UInt64` seeds are JSON numbers; enums
//! use their raw string values; nil optionals are omitted by the encoder.
use crate::ghost::GhostReplayData;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum AttackLetter {
    #[serde(rename = "A")] A1,
    #[serde(rename = "T")] T1,
    #[serde(rename = "t")] T2,
    #[serde(rename = "a")] A2,
    #[serde(rename = "C")] C,
    #[serde(rename = "K")] K,
}
pub const ATTACK_SEQUENCE: [AttackLetter; 6] = [AttackLetter::A1, AttackLetter::T1, AttackLetter::T2, AttackLetter::A2, AttackLetter::C, AttackLetter::K];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AttackMatchStatus { Active, Completed, Abandoned }

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PortablePlayer {
    #[serde(rename = "playerID")] pub player_id: String,
    pub display_name: String,
    pub letters: Vec<AttackLetter>,
}
impl PortablePlayer {
    pub fn has_lost(&self) -> bool { self.letters.len() >= ATTACK_SEQUENCE.len() }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PortableAttempt {
    #[serde(rename = "playerID")] pub player_id: String,
    pub score: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ghost_data: Option<GhostReplayData>,
    /// seconds since 2001-01-01 UTC (Swift default Date coding)
    pub timestamp: f64,
    pub is_complete: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PortableRound {
    pub round_number: i64,
    pub seed: u64,
    pub attempts: Vec<PortableAttempt>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub score_to_beat: Option<i64>,
}
impl PortableRound {
    pub fn is_complete(&self) -> bool { self.attempts.len() == 2 && self.attempts.iter().all(|a| a.is_complete) }
    pub fn loser_player_id(&self) -> Option<&str> {
        if self.attempts.len() != 2 { return None; }
        let (a, b) = (&self.attempts[0], &self.attempts[1]);
        if b.score < a.score { Some(&b.player_id) } else if b.score > a.score { Some(&a.player_id) } else { None }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PortableAttackMatch {
    #[serde(rename = "matchID")] pub match_id: String,
    pub created_at: f64,
    pub current_round_number: i64,
    pub player1: PortablePlayer,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub player2: Option<PortablePlayer>,
    pub rounds: Vec<PortableRound>,
    pub status: AttackMatchStatus,
    #[serde(rename = "currentTurnPlayerID")] pub current_turn_player_id: String,
}

impl PortableAttackMatch {
    pub fn assign_letter(&mut self, pid: &str) {
        let p = if self.player1.player_id == pid { Some(&mut self.player1) }
                else { self.player2.as_mut().filter(|p| p.player_id == pid) };
        if let Some(p) = p {
            if p.letters.len() < ATTACK_SEQUENCE.len() { let l = ATTACK_SEQUENCE[p.letters.len()]; p.letters.push(l); }
        }
    }
    /// Seeds are supplied by the caller (Swift draws a random one).
    pub fn start_new_round(&mut self, first_player: &str, seed: u64) {
        self.current_round_number += 1;
        self.rounds.push(PortableRound { round_number: self.current_round_number, seed, attempts: vec![], score_to_beat: None });
        self.current_turn_player_id = first_player.to_string();
    }
    pub fn check_for_match_end(&mut self) {
        if self.player1.has_lost() || self.player2.as_ref().map_or(false, |p| p.has_lost()) {
            self.status = AttackMatchStatus::Completed;
        }
    }
    pub fn validate(&self) -> bool {
        if self.current_round_number <= 0 || self.rounds.is_empty() { return false; }
        if !self.rounds.iter().any(|r| r.round_number == self.current_round_number) { return false; }
        let max = ATTACK_SEQUENCE.len();
        if self.player1.letters.len() > max { return false; }
        if let Some(p) = &self.player2 { if p.letters.len() > max { return false; } }
        self.rounds.iter().all(|r| r.attempts.len() <= 2 && r.attempts.iter().all(|a| a.score >= 0))
    }
}
