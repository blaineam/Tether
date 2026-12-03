//! Tilebreak (Mahjong solitaire) engine, ported from the Tilebreak app's
//! `Game/{Model,Rules,Scoring}` Swift sources.
//!
//! # Determinism contract (differs from the Swift app on purpose)
//!
//! The shipping Swift code is *not* reproducible: it uses the global
//! `SystemRandomNumberGenerator` (`shuffle()`, `shuffled()`,
//! `randomElement()`), iterates `Dictionary`/`Set` (per-process hash order)
//! and reads `Date()`. The full list is in `README.md`. This port makes every
//! one of those explicit:
//!
//! * randomness: only [`SeededRng`] (Splitmix64), threaded through every call;
//!   shuffles are Fisher-Yates from the end drawing `next_int(i + 1)`.
//! * iteration: positions sort by `(z, y, x)` ([`Pos`]'s `Ord`); tile groups
//!   sort by key string; boards are `BTreeMap`s.
//! * time: callers pass `now_ms` (game-elapsed milliseconds) into every action.
//!
//! No floating point beyond `+ - * /` and `round`, so Apple libm vs WASM libm
//! (see the repo README) cannot matter here.

pub mod board;
pub mod game;
pub mod gen;
pub mod layout;
pub mod score;
pub mod solver;
pub mod tiles;

pub use board::Board;
pub use game::{Action, Event, Game, GameConfig, Outcome, View};
pub use layout::{catalog, layout_by_id, pick_layout, Layout, Mode, Pos};
pub use tiles::{Rules, Suit, Tile};
