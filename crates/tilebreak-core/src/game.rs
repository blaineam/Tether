//! `GameState` without the clock, SwiftUI or persistence: a pure state machine
//! driven by `(action, now_ms)`. `now_ms` is game-elapsed milliseconds (the
//! caller owns the clock, pause included) so every peer can replay identically.
use crate::board::Board;
use crate::gen::{make_board, reshuffle_solvable};
use crate::layout::{layout_by_id, Layout, Pos};
use crate::score::{self, HINT_PENALTY, SHUFFLE_PENALTY, UNDO_PENALTY};
use crate::solver::{is_deadlocked, suggest_pair};
use crate::tiles::{Rules, Tile};
use serde::{Deserialize, Serialize};
use tether_core::{GameCore, SeededRng, SlotInput};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "k", rename_all = "lowercase")]
pub enum Outcome {
    Ignored,
    Selected,
    Deselected,
    Invalid,
    Matched { first: i32, second: i32 },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "k", rename_all = "lowercase")]
enum Move {
    Match { first: (Pos, Tile), second: (Pos, Tile), award: i64 },
    Hint,
    Shuffle,
}

#[derive(Clone, Debug)]
pub struct GameConfig { pub layout: String, pub rules: Rules }

#[derive(Clone, Debug, PartialEq)]
pub struct Action { pub now_ms: u64, pub kind: ActionKind }
#[derive(Clone, Debug, PartialEq)]
pub enum ActionKind { Tap(i32), Hint, Shuffle, Undo, Rescue }
#[derive(Clone, Debug, PartialEq)]
pub enum Event { Tap(Outcome), Hint(Option<(i32, i32)>), Shuffle(bool), Undo(bool), Rescue(bool) }

#[derive(Clone, Debug)]
pub struct Game {
    layout: Layout,
    pub rules: Rules,
    pub board: Board,
    rng: SeededRng,
    pub selected: Option<i32>,
    pub hinted: Option<(i32, i32)>,
    pub score: i64,
    pub combo: i64,
    pub best_combo: i64,
    pub matches: i64,
    pub undos_used: i64,
    pub hints_used: i64,
    pub shuffles_used: i64,
    pub last_award: i64,
    pub shuffle_generation: i64,
    pub undo_generation: i64,
    pub did_win: bool,
    pub did_deadlock: bool,
    last_match_ms: u64,
    history: Vec<Move>,
}

impl Game {
    /// New solvable deal. Everything random derives from `seed`: two peers with
    /// the same `(seed, layout, rules)` get the identical board and, given the
    /// same action list, identical shuffles. `None` if the layout id is unknown
    /// or generation failed 8 times.
    pub fn try_new(seed: u64, layout_id: &str, rules: Rules) -> Option<Game> {
        let layout = layout_by_id(layout_id)?;
        let mut rng = SeededRng::new(seed);
        let board = make_board(&layout, rules, &mut rng)?;
        Some(Game {
            layout, rules, board, rng, selected: None, hinted: None, score: 0, combo: 0, best_combo: 0,
            matches: 0, undos_used: 0, hints_used: 0, shuffles_used: 0, last_award: 0,
            shuffle_generation: 0, undo_generation: 0, did_win: false, did_deadlock: false,
            last_match_ms: 0, history: Vec::new(),
        })
    }

    pub fn layout(&self) -> &Layout { &self.layout }
    pub fn starting_tiles(&self) -> usize { self.layout.tile_count() }
    pub fn remaining(&self) -> usize { self.board.remaining() }
    pub fn can_undo(&self) -> bool { !self.history.is_empty() && !self.did_win }
    fn over(&self) -> bool { self.did_win || self.did_deadlock }

    pub fn tap(&mut self, tile_id: i32, now_ms: u64) -> Outcome {
        if self.over() { return Outcome::Ignored; }
        self.hinted = None;
        let Some(placed) = self.board.find(tile_id) else { return Outcome::Ignored };
        if !self.board.is_free(placed.0) {
            if self.selected.is_some() { self.combo = 0; }
            return Outcome::Ignored;
        }
        match self.selected {
            Some(first_id) => {
                if first_id == tile_id { self.selected = None; return Outcome::Deselected; }
                let Some(first) = self.board.find(first_id) else {
                    self.selected = Some(tile_id);
                    return Outcome::Selected;
                };
                if self.rules.matches(&first.1, &placed.1) {
                    self.apply_match(first, placed, now_ms);
                    Outcome::Matched { first: first_id, second: tile_id }
                } else {
                    self.combo = 0;
                    self.selected = Some(tile_id);
                    Outcome::Invalid
                }
            }
            None => { self.selected = Some(tile_id); Outcome::Selected }
        }
    }

    /// Direct pair match (for shared-board co-op where each player holds their
    /// own selection client-side). Both tiles must exist, be free and match.
    pub fn try_match(&mut self, a: i32, b: i32, now_ms: u64) -> bool {
        if self.over() || a == b { return false; }
        let (Some(pa), Some(pb)) = (self.board.find(a), self.board.find(b)) else { return false };
        if !self.board.is_free(pa.0) || !self.board.is_free(pb.0) || !self.rules.matches(&pa.1, &pb.1) {
            return false;
        }
        self.hinted = None;
        self.apply_match(pa, pb, now_ms);
        true
    }

    /// True if `a` and `b` are both free and match under the rules (no state change).
    pub fn can_match(&self, a: i32, b: i32) -> bool {
        if a == b { return false; }
        let (Some(pa), Some(pb)) = (self.board.find(a), self.board.find(b)) else { return false };
        self.board.is_free(pa.0) && self.board.is_free(pb.0) && self.rules.matches(&pa.1, &pb.1)
    }

    fn apply_match(&mut self, first: (Pos, Tile), second: (Pos, Tile), now_ms: u64) {
        self.board.remove(first.1.id);
        self.board.remove(second.1.id);
        self.selected = None;
        self.combo += 1;
        self.best_combo = self.best_combo.max(self.combo);
        self.matches += 1;
        let since = now_ms.saturating_sub(self.last_match_ms) as f64 / 1000.0;
        let award = score::award(self.combo, since);
        self.score += award;
        self.last_award = award;
        self.last_match_ms = now_ms;
        self.history.push(Move::Match { first, second, award });
        if self.board.is_clear() { self.did_win = true; } else { self.did_deadlock = is_deadlocked(&self.board, self.rules); }
    }

    pub fn hint(&mut self) -> Option<(i32, i32)> {
        if self.over() { return None; }
        let (a, b) = suggest_pair(&self.board, self.rules)?;
        self.score = (self.score - HINT_PENALTY).max(0);
        self.hints_used += 1;
        self.hinted = Some((a.1.id, b.1.id));
        self.history.push(Move::Hint);
        self.hinted
    }

    pub fn shuffle(&mut self) -> bool {
        if self.over() { return false; }
        let layout = self.layout.clone();
        let _ = reshuffle_solvable(&mut self.board, &layout, self.rules, &mut self.rng);
        self.score = (self.score - SHUFFLE_PENALTY).max(0);
        self.shuffles_used += 1;
        self.shuffle_generation += 1;
        self.selected = None;
        self.hinted = None;
        self.history.push(Move::Shuffle);
        self.did_deadlock = is_deadlocked(&self.board, self.rules);
        true
    }

    pub fn rescue(&mut self) -> bool {
        if !self.did_deadlock || self.did_win { return false; }
        let layout = self.layout.clone();
        let mut rescued = None;
        for _ in 0..3 {
            let mut probe = self.board.clone();
            let _ = reshuffle_solvable(&mut probe, &layout, self.rules, &mut self.rng);
            if !is_deadlocked(&probe, self.rules) { rescued = Some(probe); break; }
        }
        let Some(b) = rescued else { return false };
        self.board = b;
        self.score = (self.score - SHUFFLE_PENALTY).max(0);
        self.shuffles_used += 1;
        self.shuffle_generation += 1;
        self.selected = None;
        self.hinted = None;
        self.history.push(Move::Shuffle);
        self.did_deadlock = false;
        true
    }

    pub fn undo(&mut self) -> bool {
        if self.history.is_empty() || self.did_win { return false; }
        match self.history.pop().unwrap() {
            Move::Match { first, second, award } => {
                self.board.restore(first.0, first.1);
                self.board.restore(second.0, second.1);
                self.matches = (self.matches - 1).max(0);
                self.score = (self.score - award).max(0);
                self.undo_generation += 1;
            }
            Move::Hint | Move::Shuffle => {}
        }
        self.score = (self.score - UNDO_PENALTY).max(0);
        self.undos_used += 1;
        self.combo = 0;
        self.selected = None;
        self.hinted = None;
        self.did_deadlock = false;
        true
    }

    pub fn apply(&mut self, a: &Action) -> Event {
        match a.kind {
            ActionKind::Tap(id) => Event::Tap(self.tap(id, a.now_ms)),
            ActionKind::Hint => Event::Hint(self.hint()),
            ActionKind::Shuffle => Event::Shuffle(self.shuffle()),
            ActionKind::Undo => Event::Undo(self.undo()),
            ActionKind::Rescue => Event::Rescue(self.rescue()),
        }
    }

    pub fn view(&self) -> View {
        let (x0, x1, y0, y1, zmax) = self.layout.bounds();
        View {
            layout: self.layout.id.to_string(),
            rules: self.rules,
            bounds: [x0, x1, y0, y1, zmax],
            tiles: self.board.tiles.iter().map(|(p, t)| ViewTile {
                id: t.id, suit: t.suit.raw().to_string(), rank: t.rank, x: p.x, y: p.y, z: p.z,
                free: self.board.is_free(*p),
            }).collect(),
            selected: self.selected,
            hinted: self.hinted,
            score: self.score, combo: self.combo, best_combo: self.best_combo, matches: self.matches,
            remaining: self.remaining(), total: self.starting_tiles(),
            undos_used: self.undos_used, hints_used: self.hints_used, shuffles_used: self.shuffles_used,
            last_award: self.last_award, shuffle_generation: self.shuffle_generation,
            undo_generation: self.undo_generation, did_win: self.did_win, did_deadlock: self.did_deadlock,
        }
    }

    pub fn state_json(&self) -> String { serde_json::to_string(&self.snap()).unwrap() }

    fn snap(&self) -> Snap {
        Snap {
            layout: self.layout.id.to_string(), rules: self.rules,
            tiles: self.board.tiles.iter().map(|(p, t)| (*p, *t)).collect(),
            rng: self.rng.state().to_string(), selected: self.selected, hinted: self.hinted,
            score: self.score, combo: self.combo, best_combo: self.best_combo, matches: self.matches,
            undos_used: self.undos_used, hints_used: self.hints_used, shuffles_used: self.shuffles_used,
            last_award: self.last_award, shuffle_generation: self.shuffle_generation,
            undo_generation: self.undo_generation, did_win: self.did_win, did_deadlock: self.did_deadlock,
            last_match_ms: self.last_match_ms, history: self.history.clone(),
        }
    }
}

#[derive(Serialize, Deserialize)]
struct Snap {
    layout: String, rules: Rules, tiles: Vec<(Pos, Tile)>, rng: String,
    selected: Option<i32>, hinted: Option<(i32, i32)>,
    score: i64, combo: i64, best_combo: i64, matches: i64,
    undos_used: i64, hints_used: i64, shuffles_used: i64, last_award: i64,
    shuffle_generation: i64, undo_generation: i64, did_win: bool, did_deadlock: bool,
    last_match_ms: u64, history: Vec<Move>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ViewTile { pub id: i32, pub suit: String, pub rank: i32, pub x: i32, pub y: i32, pub z: i32, pub free: bool }

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct View {
    pub layout: String, pub rules: Rules,
    /// `[minX, maxX+2, minY, maxY+2, maxZ]` in half-tile grid units.
    pub bounds: [i32; 5],
    pub tiles: Vec<ViewTile>,
    pub selected: Option<i32>, pub hinted: Option<(i32, i32)>,
    pub score: i64, pub combo: i64, pub best_combo: i64, pub matches: i64,
    pub remaining: usize, pub total: usize,
    pub undos_used: i64, pub hints_used: i64, pub shuffles_used: i64, pub last_award: i64,
    pub shuffle_generation: i64, pub undo_generation: i64, pub did_win: bool, pub did_deadlock: bool,
}

impl GameCore for Game {
    type Config = GameConfig;
    type Input = Action;
    type Event = Event;

    /// Panics only if the layout id is unknown or the generator exhausts its
    /// 8 attempts; use `Game::try_new` to handle either.
    fn new(seed: u64, config: GameConfig) -> Self {
        Game::try_new(seed, &config.layout, config.rules).expect("tilebreak: layout/generation failed")
    }

    fn step(&mut self, inputs: &[SlotInput<Action>]) -> Vec<Event> {
        inputs.iter().map(|i| self.apply(&i.input)).collect()
    }

    fn snapshot(&self) -> Vec<u8> { self.state_json().into_bytes() }

    fn restore(&mut self, bytes: &[u8]) -> bool {
        let Ok(s) = serde_json::from_slice::<Snap>(bytes) else { return false };
        let Some(layout) = layout_by_id(&s.layout) else { return false };
        let Ok(rng) = s.rng.parse::<u64>() else { return false };
        let slots: std::collections::HashSet<Pos> = layout.positions.iter().copied().collect();
        if s.tiles.iter().any(|(p, _)| !slots.contains(p)) { return false; }
        self.layout = layout;
        self.rules = s.rules;
        self.board = Board { tiles: s.tiles.into_iter().collect() };
        self.rng = SeededRng::from_state(rng);
        self.selected = s.selected; self.hinted = s.hinted;
        self.score = s.score; self.combo = s.combo; self.best_combo = s.best_combo; self.matches = s.matches;
        self.undos_used = s.undos_used; self.hints_used = s.hints_used; self.shuffles_used = s.shuffles_used;
        self.last_award = s.last_award; self.shuffle_generation = s.shuffle_generation;
        self.undo_generation = s.undo_generation; self.did_win = s.did_win; self.did_deadlock = s.did_deadlock;
        self.last_match_ms = s.last_match_ms; self.history = s.history;
        true
    }
}
