//! Daily boards: same day → same seed, world and puzzle everywhere, offline.
use crate::chain::ChainPuzzle;
use crate::dict::WordDictionary;
use crate::search::SearchPuzzle;
use crate::sha256::first_u64_be;
use crate::wheel::WheelPuzzle;
use crate::worlds::{Day, WorldData, WorldId};
use serde::Serialize;
use std::collections::BTreeSet;

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum GameMode {
    Wheel,
    Search,
    Chain,
}

impl GameMode {
    pub const ALL: [GameMode; 3] = [GameMode::Wheel, GameMode::Search, GameMode::Chain];
    pub fn name(self) -> &'static str {
        match self { GameMode::Wheel => "wheel", GameMode::Search => "search", GameMode::Chain => "chain" }
    }
    pub fn from_name(s: &str) -> Option<Self> {
        Self::ALL.iter().copied().find(|m| m.name() == s)
    }
}

/// SHA-256("kern.<mode>.<yyyy-MM-dd>") → first 8 bytes, big-endian.
pub fn daily_seed(mode: GameMode, day: Day) -> u64 {
    let key = format!("kern.{}.{:04}-{:02}-{:02}", mode.name(), day.year, day.month, day.day);
    first_u64_be(key.as_bytes())
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Board {
    pub mode: GameMode,
    pub world: WorldId,
    pub par_points: i64,
    pub par_words: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chain: Option<ChainPuzzle>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wheel: Option<WheelPuzzle>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub search: Option<SearchPuzzle>,
}

pub fn board(mode: GameMode, day: Day, dict: &WordDictionary, worlds: &WorldData) -> Board {
    build(mode, WorldId::of_day(day), daily_seed(mode, day), dict, worlds, &BTreeSet::new())
}

pub fn free_board(mode: GameMode, world: WorldId, seed: u64, dict: &WordDictionary, worlds: &WorldData,
                  recent: &BTreeSet<String>) -> Board {
    build(mode, world, seed, dict, worlds, recent)
}

fn build(mode: GameMode, world: WorldId, seed: u64, dict: &WordDictionary, worlds: &WorldData,
         recent: &BTreeSet<String>) -> Board {
    let res = worlds.get(world);
    match mode {
        GameMode::Chain => {
            let c = ChainPuzzle::generate(seed, dict);
            Board { mode, world, par_points: c.par_points, par_words: c.par_words, chain: Some(c), wheel: None, search: None }
        }
        GameMode::Wheel => {
            let w = WheelPuzzle::generate(seed, Some(&res), dict, recent);
            Board { mode, world, par_points: w.par_points, par_words: w.par_words, chain: None, wheel: Some(w), search: None }
        }
        GameMode::Search => {
            let s = SearchPuzzle::generate(seed, &res, dict, recent);
            Board { mode, world, par_points: s.par_points, par_words: s.par_words, chain: None, wheel: None, search: Some(s) }
        }
    }
}

/// Words a finished board showed (what the next free board steers away from).
pub fn shown_words(b: &Board) -> BTreeSet<String> {
    if let Some(w) = &b.wheel {
        return w.placements.iter().map(|p| p.word.clone()).collect();
    }
    if let Some(s) = &b.search {
        return s.placements.iter().map(|p| p.word.clone()).collect();
    }
    BTreeSet::new()
}
