use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Suit { Bamboo, Dots, Characters, Winds, Dragons, Flowers, Seasons }

impl Suit {
    pub fn raw(self) -> &'static str {
        match self {
            Suit::Bamboo => "bamboo", Suit::Dots => "dots", Suit::Characters => "characters",
            Suit::Winds => "winds", Suit::Dragons => "dragons", Suit::Flowers => "flowers",
            Suit::Seasons => "seasons",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Tile { pub id: i32, pub suit: Suit, pub rank: i32 }

impl Tile {
    /// American key: all flowers share one key, all seasons another.
    pub fn match_key(&self) -> String {
        match self.suit {
            Suit::Flowers => "flowers:any".into(),
            Suit::Seasons => "seasons:any".into(),
            s => format!("{}:{}", s.raw(), self.rank),
        }
    }
    pub fn identity_key(&self) -> String { format!("{}:{}", self.suit.raw(), self.rank) }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Rules { American, Strict }

impl Rules {
    pub fn parse(s: &str) -> Option<Rules> {
        match s { "american" => Some(Rules::American), "strict" => Some(Rules::Strict), _ => None }
    }
    pub fn raw(self) -> &'static str { match self { Rules::American => "american", Rules::Strict => "strict" } }
    pub fn group_key(self, t: &Tile) -> String {
        match self { Rules::American => t.match_key(), Rules::Strict => t.identity_key() }
    }
    pub fn matches(self, a: &Tile, b: &Tile) -> bool {
        a.id != b.id && self.group_key(a) == self.group_key(b)
    }
}

/// 144-tile American set. Suited tiles interleave by rank (bamboo, dots,
/// characters for rank 1, then rank 2, ...), exactly as the Swift loop does.
pub fn standard() -> Vec<Tile> {
    let mut tiles = Vec::with_capacity(144);
    let mut id = 0;
    let mut add = |suit: Suit, rank: i32, count: i32, tiles: &mut Vec<Tile>| {
        for _ in 0..count { tiles.push(Tile { id, suit, rank }); id += 1; }
    };
    for rank in 1..=9 { for s in [Suit::Bamboo, Suit::Dots, Suit::Characters] { add(s, rank, 4, &mut tiles); } }
    for rank in 1..=4 { add(Suit::Winds, rank, 4, &mut tiles); }
    for rank in 1..=3 { add(Suit::Dragons, rank, 4, &mut tiles); }
    for rank in 1..=4 { add(Suit::Flowers, rank, 1, &mut tiles); }
    for rank in 1..=4 { add(Suit::Seasons, rank, 1, &mut tiles); }
    debug_assert_eq!(tiles.len(), 144);
    tiles
}

/// Strict set: no flowers/seasons, 6 of each wind.
pub fn strict() -> Vec<Tile> {
    let mut tiles = Vec::with_capacity(144);
    let mut id = 0;
    let mut add = |suit: Suit, rank: i32, count: i32, tiles: &mut Vec<Tile>| {
        for _ in 0..count { tiles.push(Tile { id, suit, rank }); id += 1; }
    };
    for rank in 1..=9 { for s in [Suit::Bamboo, Suit::Dots, Suit::Characters] { add(s, rank, 4, &mut tiles); } }
    for rank in 1..=4 { add(Suit::Winds, rank, 6, &mut tiles); }
    for rank in 1..=3 { add(Suit::Dragons, rank, 4, &mut tiles); }
    debug_assert_eq!(tiles.len(), 144);
    tiles
}

pub fn pool(rules: Rules) -> Vec<Tile> { if rules == Rules::Strict { strict() } else { standard() } }
