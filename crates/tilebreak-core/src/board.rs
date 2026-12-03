use crate::layout::Pos;
use crate::tiles::Tile;
use std::collections::BTreeMap;

/// A position is free when nothing covers it (2x2 block at z+1 overlapping
/// its footprint) and at least one horizontal side is open. `has` answers
/// "is this slot occupied". Shared by `Board` and the generator.
pub fn pos_free(p: Pos, has: &dyn Fn(Pos) -> bool) -> bool {
    for dx in -1..=1 { for dy in -1..=1 {
        if has(Pos { x: p.x + dx, y: p.y + dy, z: p.z + 1 }) { return false; }
    } }
    let blocked = |dx: i32| (-1..=1).any(|dy| has(Pos { x: p.x + dx, y: p.y + dy, z: p.z }));
    !blocked(-2) || !blocked(2)
}

/// Tiles still on the board, keyed by position (`BTreeMap`: iteration is
/// always `(z, y, x)` ascending, unlike the Swift `Dictionary`).
#[derive(Clone, Debug, PartialEq, Eq, Default)]
pub struct Board { pub tiles: BTreeMap<Pos, Tile> }

impl Board {
    pub fn remaining(&self) -> usize { self.tiles.len() }
    pub fn is_clear(&self) -> bool { self.tiles.is_empty() }

    pub fn is_free(&self, p: Pos) -> bool {
        self.tiles.contains_key(&p) && pos_free(p, &|q| self.tiles.contains_key(&q))
    }

    pub fn free_tiles(&self) -> Vec<(Pos, Tile)> {
        self.tiles.iter().filter(|(p, _)| self.is_free(**p)).map(|(p, t)| (*p, *t)).collect()
    }

    pub fn find(&self, tile_id: i32) -> Option<(Pos, Tile)> {
        self.tiles.iter().find(|(_, t)| t.id == tile_id).map(|(p, t)| (*p, *t))
    }

    pub fn remove(&mut self, tile_id: i32) -> Option<(Pos, Tile)> {
        let (p, t) = self.find(tile_id)?;
        self.tiles.remove(&p);
        Some((p, t))
    }

    pub fn restore(&mut self, p: Pos, t: Tile) { self.tiles.insert(p, t); }
}
