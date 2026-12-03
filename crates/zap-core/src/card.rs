use crate::rng::seeded_shuffled;
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use tether_core::SeededRng;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Card {
    Points(i64),
    Zap,
}
impl Card {
    pub fn value(self) -> i64 { if let Card::Points(v) = self { v } else { 0 } }
    pub fn is_zap(self) -> bool { matches!(self, Card::Zap) }
}
// Compact wire form, same as Swift: "z" or the number.
impl Serialize for Card {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        match self { Card::Zap => s.serialize_str("z"), Card::Points(v) => s.serialize_i64(*v) }
    }
}
impl<'de> Deserialize<'de> for Card {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let v = serde_json::Value::deserialize(d)?;
        match v {
            serde_json::Value::String(s) if s == "z" => Ok(Card::Zap),
            serde_json::Value::Number(n) => n.as_i64().map(Card::Points).ok_or_else(|| serde::de::Error::custom("bad card")),
            _ => Err(serde::de::Error::custom("bad card")),
        }
    }
}

pub const GRID_SIZE: usize = 9;
pub const ZAP_COUNT: usize = 2;
pub const SAFE_COUNT: usize = GRID_SIZE - ZAP_COUNT;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct DrawOutcome {
    pub pot: i64,
    pub streak: i64,
    pub busted: bool,
    pub cleared: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CardGrid {
    pub seed: u64,
    pub cards: Vec<Card>,
}
impl CardGrid {
    pub fn new(seed: u64) -> Self {
        let mut rng = SeededRng::new(seed);
        let mut deck = Vec::with_capacity(GRID_SIZE);
        for _ in 0..SAFE_COUNT { deck.push(Card::Points((rng.next_u64() % 3) as i64 + 1)); }
        for _ in 0..ZAP_COUNT { deck.push(Card::Zap); }
        Self { seed, cards: seeded_shuffled(&deck, &mut rng) }
    }

    /// Walk the flipped slots banking points until a Zap busts the round.
    pub fn outcome(&self, slots: &[i64]) -> DrawOutcome {
        let (mut pot, mut streak, mut busted) = (0, 0, false);
        for &s in slots {
            if s < 0 || s as usize >= self.cards.len() { continue; }
            let c = self.cards[s as usize];
            if c.is_zap() { busted = true; break; }
            pot += c.value();
            streak += 1;
        }
        let cleared = !busted && streak >= SAFE_COUNT as i64;
        DrawOutcome { pot: if busted { 0 } else { pot }, streak, busted, cleared }
    }
}
