//! Layouts, transcribed from `Layout.swift`. Positions keep the Swift
//! construction order (the golden vectors compare them in that order).
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use tether_core::SeededRng;

/// Grid position (half-tile units; a tile covers a 2x2 block). `Ord` is
/// `(z, y, x)`: the canonical iteration order used everywhere in this crate.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Pos { pub x: i32, pub y: i32, pub z: i32 }

impl Ord for Pos {
    fn cmp(&self, o: &Self) -> Ordering { (self.z, self.y, self.x).cmp(&(o.z, o.y, o.x)) }
}
impl PartialOrd for Pos { fn partial_cmp(&self, o: &Self) -> Option<Ordering> { Some(self.cmp(o)) } }

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode { Classic, Arcade }

#[derive(Clone, Debug)]
pub struct Layout {
    pub id: &'static str,
    pub name: &'static str,
    pub mode: Mode,
    pub positions: Vec<Pos>,
}

impl Layout {
    pub fn tile_count(&self) -> usize { self.positions.len() }
    /// (min x, max x + 2, min y, max y + 2, max z)
    pub fn bounds(&self) -> (i32, i32, i32, i32, i32) {
        let xs = self.positions.iter().map(|p| p.x);
        let ys = self.positions.iter().map(|p| p.y);
        (xs.clone().min().unwrap_or(0), xs.max().map_or(2, |v| v + 2),
         ys.clone().min().unwrap_or(0), ys.max().map_or(2, |v| v + 2),
         self.positions.iter().map(|p| p.z).max().unwrap_or(0))
    }
}

fn p(x: i32, y: i32, z: i32) -> Pos { Pos { x, y, z } }

/// (cols, rows, xOff, yOff) layers stacked z ascending.
fn stack(layers: &[(i32, i32, i32, i32)]) -> Vec<Pos> {
    let mut out = Vec::new();
    for (z, &(cols, rows, xo, yo)) in layers.iter().enumerate() {
        for r in 0..rows { for c in 0..cols { out.push(p(xo + c * 2, yo + r * 2, z as i32)); } }
    }
    out
}

fn mask(rows: &[&str], z: i32, xo: i32, yo: i32) -> Vec<Pos> {
    let mut out = Vec::new();
    for (r, row) in rows.iter().enumerate() {
        for (c, ch) in row.chars().enumerate() {
            if ch == '#' { out.push(p(xo + c as i32 * 2, yo + r as i32 * 2, z)); }
        }
    }
    out
}

fn diamond_layer(radius: i32, z: i32, cx: i32, cy: i32) -> Vec<Pos> {
    let mut out = Vec::new();
    for dy in -radius..=radius {
        let span = radius - dy.abs();
        for dx in -span..=span { out.push(p((cx + dx) * 2, (cy + dy) * 2, z)); }
    }
    out
}

fn mk(id: &'static str, name: &'static str, mode: Mode, positions: Vec<Pos>) -> Layout {
    assert!(positions.len() % 2 == 0 && positions.len() <= 144, "bad layout {id}");
    Layout { id, name, mode, positions }
}

fn cross() -> Vec<Pos> {
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    let mut add = |q: Pos, out: &mut Vec<Pos>| { if seen.insert(q) { out.push(q); } };
    for r in 0..12 { for c in 3..7 { add(p(c * 2, r * 2, 0), &mut out); } }
    for r in 3..6 { for c in 0..10 { add(p(c * 2, r * 2, 0), &mut out); } }
    for r in 0..10 { for cx in [7, 9, 11] { add(p(cx, 1 + r * 2, 1), &mut out); } }
    for r in 0..2 { let mut cx = 1; while cx <= 17 { add(p(cx, 7 + r * 2, 1), &mut out); cx += 2; } }
    for r in 2..6 { for c in 3..7 { add(p(c * 2, r * 2, 2), &mut out); } }
    for r in 2..6 { for c in 3..7 { add(p(c * 2, r * 2, 3), &mut out); } }
    for r in 3..5 { for c in 4..6 { add(p(c * 2, r * 2, 4), &mut out); } }
    out
}

fn turtle() -> Vec<Pos> {
    let mut out = Vec::new();
    let cols = [(0, 12), (2, 8), (4, 10), (6, 12), (8, 12), (10, 10), (12, 8), (14, 12)];
    for (x, h) in cols { let sy = 14 - h; for i in 0..h { out.push(p(x, sy + i * 2, 0)); } }
    out.push(p(6, -2, 0)); out.push(p(8, -2, 0)); out.push(p(7, 28, 0));
    for r in 0..6 { for c in 0..6 { out.push(p(3 + c * 2, 8 + r * 2, 1)); } }
    for r in 0..4 { for c in 0..4 { out.push(p(4 + c * 2, 10 + r * 2, 2)); } }
    for r in 0..2 { for c in 0..2 { out.push(p(5 + c * 2, 12 + r * 2, 3)); } }
    out.push(p(6, 13, 4));
    out
}

fn kite() -> Vec<Pos> {
    let mut out = Vec::new();
    for r in 0..6 { for c in 0..6 {
        if [(0, 0), (5, 0), (0, 5), (5, 5)].contains(&(c, r)) { continue; }
        out.push(p(c * 2, r * 2, 0));
    } }
    out.extend(stack(&[(4, 4, 2, 2)]).into_iter().map(|q| p(q.x, q.y, 1)));
    out.extend(stack(&[(2, 2, 4, 4)]).into_iter().map(|q| p(q.x, q.y, 2)));
    out
}

fn cat(parts: Vec<Vec<Pos>>) -> Vec<Pos> { parts.into_iter().flatten().collect() }

/// Every concrete layout: classic first, then arcade (Swift `allLayouts`).
pub fn catalog() -> Vec<Layout> {
    use Mode::*;
    let c = Classic; let a = Arcade;
    vec![
        mk("garden", "Garden", c, stack(&[(7, 8, 0, 0), (6, 6, 1, 2), (5, 4, 2, 4), (4, 4, 3, 4), (4, 4, 3, 4)])),
        mk("pyramid", "Pyramid", c, stack(&[(7, 8, 0, 0), (6, 6, 1, 2), (5, 4, 2, 4), (4, 4, 3, 4), (4, 4, 4, 4)])),
        mk("turtle", "Turtle", c, turtle()),
        mk("cross", "Cross", c, cross()),
        mk("diamond", "Diamond", c, cat(vec![
            diamond_layer(6, 0, 6, 6), diamond_layer(4, 1, 6, 6), diamond_layer(2, 2, 6, 6), diamond_layer(1, 3, 6, 6)])),
        mk("tower", "Tower", c, {
            let mut v = Vec::new();
            for row in 0..14 { for col in 0..8 { v.push(p(col * 2, row * 2, 0)); } }
            for row in 0..6 { for col in 0..4 { v.push(p(5 + col * 2, 4 + row * 2, 1)); } }
            for row in 0..4 { for col in 0..2 { v.push(p(6 + col * 2, 6 + row * 2, 2)); } }
            v
        }),
        mk("bricks", "Bricks", c, stack(&[(6, 8, 0, 0), (5, 8, 1, 0), (4, 6, 2, 2), (4, 4, 2, 3), (4, 4, 2, 3)])),
        // Arcade, smallest first (Swift `arcadeLayouts` order).
        mk("pebble", "Pebble", a, stack(&[(4, 4, 0, 0), (3, 2, 1, 2), (2, 1, 2, 2)])),
        mk("domino", "Domino", a, stack(&[(6, 4, 0, 0), (2, 2, 4, 2)])),
        mk("ladder", "Ladder", a, cat(vec![
            mask(&["####", "#..#", "####", "#..#", "####", "#..#", "####"], 0, 0, 0),
            mask(&["##"], 1, 1, 0), mask(&["##"], 1, 1, 4), mask(&["##"], 1, 1, 8), mask(&["##"], 1, 1, 12)])),
        mk("torii", "Torii", a, cat(vec![
            mask(&["######", "######", "##..##", "##..##", "##..##"], 0, 0, 0),
            mask(&["####"], 1, 1, 0), mask(&["##"], 2, 2, 0)])),
        mk("chevron", "Chevron", a, cat(vec![
            mask(&["######", "######", ".####.", ".####.", "..##..", "..##.."], 0, 0, 0),
            mask(&["####"], 1, 1, 0), mask(&["####"], 1, 1, 2), mask(&["##"], 2, 2, 0)])),
        mk("arch", "Arch", a, cat(vec![
            mask(&[".####.", "######", "##..##", "##..##", "##..##", "##..##"], 0, 0, 0),
            mask(&["####", "####"], 1, 1, 0), mask(&["##"], 2, 2, 0)])),
        mk("plus", "Plus", a, cat(vec![
            mask(&["..##..", "..##..", "######", "######", "..##..", "..##.."], 0, 0, 0),
            mask(&["####", "####"], 1, 1, 4), mask(&["####", "####"], 2, 1, 4), mask(&["##"], 3, 2, 6)])),
        mk("ring", "Ring", a, cat(vec![
            mask(&["######", "######", "##..##", "##..##", "######", "######"], 0, 0, 0),
            mask(&["####"], 1, 1, 0), mask(&["####"], 1, 1, 8)])),
        mk("hourglass", "Hourglass", a, cat(vec![
            mask(&["######", "######", ".####.", "..##..", ".####.", "######", "######"], 0, 0, 0),
            mask(&["####"], 1, 1, 0), mask(&["####"], 1, 1, 10), mask(&["##"], 2, 2, 0), mask(&["##"], 2, 2, 10)])),
        mk("bridge", "Bridge", a, stack(&[(6, 4, 0, 0), (5, 2, 1, 2), (4, 2, 2, 2), (3, 2, 3, 2)])),
        mk("kite", "Kite", a, kite()),
        mk("steps", "Steps", a, cat(vec![
            mask(&["######"; 6], 0, 0, 0), mask(&["..####"; 3], 1, 0, 4), mask(&["....##"; 2], 2, 0, 6)])),
        mk("lantern", "Lantern", a, stack(&[(6, 6, 0, 0), (4, 4, 2, 2), (2, 4, 4, 2)])),
        mk("crown", "Crown", a, stack(&[(6, 6, 0, 0), (5, 4, 1, 2), (4, 2, 2, 4)])),
        mk("blossom", "Blossom", a, stack(&[(6, 6, 0, 0), (5, 4, 1, 2), (4, 4, 2, 2)])),
        mk("mosaic", "Mosaic", a, stack(&[(6, 8, 0, 0), (5, 4, 1, 4), (4, 4, 2, 4)])),
    ]
}

pub fn layout_by_id(id: &str) -> Option<Layout> { catalog().into_iter().find(|l| l.id == id) }

/// Seeded replacement for `LayoutCatalog.layout(for: .random / .arcadeRandom)`
/// (Swift used `randomElement()`): picks among the mode's layouts using one draw
/// from a stream derived from `seed`, independent of the board-deal stream.
pub fn pick_layout(mode: Mode, seed: u64) -> Layout {
    let list: Vec<Layout> = catalog().into_iter().filter(|l| l.mode == mode).collect();
    let mut rng = SeededRng::new(seed ^ 0x4C41_594F_5554_5F50);
    let i = rng.next_int(list.len());
    list.into_iter().nth(i).unwrap()
}
