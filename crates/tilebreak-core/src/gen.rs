//! Seeded port of `SolvableGenerator`. Same algorithm and same RNG *call
//! order* as the Swift golden tool's `DetGen`; see crate docs for what was
//! made canonical.
use crate::board::{pos_free, Board};
use crate::layout::{Layout, Pos};
use crate::tiles::{pool, Rules, Tile};
use std::collections::{BTreeMap, BTreeSet};
use tether_core::SeededRng;

/// Fisher-Yates from the end; draws `next_int(i + 1)` for i = n-1 ... 1.
pub fn shuffle<T>(v: &mut [T], rng: &mut SeededRng) {
    let n = v.len();
    if n < 2 { return; }
    for i in (1..n).rev() {
        let j = rng.next_int(i + 1);
        v.swap(i, j);
    }
}

type PosPair = (Pos, Pos);

/// Removes random pairs of currently-free positions until empty.
pub fn find_removal_order(positions: &BTreeSet<Pos>, rng: &mut SeededRng) -> Option<Vec<PosPair>> {
    let mut occ = positions.clone();
    let mut out = Vec::new();
    while occ.len() >= 2 {
        let mut free: Vec<Pos> = occ.iter().copied().filter(|p| pos_free(*p, &|q| occ.contains(&q))).collect();
        if free.len() < 2 { return None; }
        shuffle(&mut free, rng);
        let pair = (free[0], free[1]);
        occ.remove(&pair.0);
        occ.remove(&pair.1);
        out.push(pair);
    }
    if occ.is_empty() { Some(out) } else { None }
}

fn grouped(tiles: &[Tile], rules: Rules) -> BTreeMap<String, Vec<Tile>> {
    let mut g: BTreeMap<String, Vec<Tile>> = BTreeMap::new();
    for t in tiles { g.entry(rules.group_key(t)).or_default().push(*t); }
    g
}

fn pair_groups(groups: BTreeMap<String, Vec<Tile>>, rng: &mut SeededRng) -> Vec<(Tile, Tile)> {
    let mut pairs = Vec::new();
    for (_, mut g) in groups {
        shuffle(&mut g, rng);
        while g.len() >= 2 {
            let a = g.pop().unwrap();
            let b = g.pop().unwrap();
            pairs.push((a, b));
        }
    }
    pairs
}

/// Pairs for `pairs_needed` slots from the full pool (strict pool for strict rules).
fn generate_tile_pairs(rules: Rules, pairs_needed: usize, rng: &mut SeededRng) -> Option<Vec<(Tile, Tile)>> {
    let mut pairs = pair_groups(grouped(&pool(rules), rules), rng);
    if pairs.len() < pairs_needed { return None; }
    shuffle(&mut pairs, rng);
    pairs.truncate(pairs_needed);
    Some(pairs)
}

fn try_generate(layout: &Layout, rules: Rules, rng: &mut SeededRng) -> Option<Board> {
    let set: BTreeSet<Pos> = layout.positions.iter().copied().collect();
    let order = find_removal_order(&set, rng)?;
    if order.len() * 2 != layout.positions.len() { return None; }
    let pairs = generate_tile_pairs(rules, order.len(), rng)?;
    let mut tiles = BTreeMap::new();
    for (i, (pa, pb)) in order.iter().enumerate() {
        tiles.insert(*pa, pairs[i].0);
        tiles.insert(*pb, pairs[i].1);
    }
    Some(Board { tiles })
}

/// Solvable deal for `layout`, using (and advancing) `rng`. Up to 8 attempts
/// like Swift; `None` when all fail (Swift would fall back to an unseeded
/// shuffle, which traps for sub-144 layouts — we report instead).
pub fn make_board(layout: &Layout, rules: Rules, rng: &mut SeededRng) -> Option<Board> {
    for _ in 0..8 {
        if let Some(b) = try_generate(layout, rules, rng) { return Some(b); }
    }
    None
}

fn deal(tiles: &[Tile], order: &[PosPair], board: &mut Board, rules: Rules, rng: &mut SeededRng) -> bool {
    let mut pairs = pair_groups(grouped(tiles, rules), rng);
    if pairs.len() != order.len() { return false; }
    shuffle(&mut pairs, rng);
    let mut tiles = BTreeMap::new();
    for (i, (pa, pb)) in order.iter().enumerate() {
        tiles.insert(*pa, pairs[i].0);
        tiles.insert(*pb, pairs[i].1);
    }
    board.tiles = tiles;
    true
}

/// Re-deal the remaining tiles solvably: in place first, else relocate onto
/// the tail of a full-layout removal order. Returns true on success.
pub fn reshuffle_solvable(board: &mut Board, layout: &Layout, rules: Rules, rng: &mut SeededRng) -> bool {
    let positions: BTreeSet<Pos> = board.tiles.keys().copied().collect();
    let current: Vec<Tile> = board.tiles.values().copied().collect(); // (z,y,x) order
    for _ in 0..8 {
        let Some(order) = find_removal_order(&positions, rng) else { continue };
        if order.len() * 2 != positions.len() { continue; }
        if deal(&current, &order, board, rules, rng) { return true; }
    }
    let count = positions.len();
    for _ in 0..8 {
        if count % 2 != 0 || count == 0 || count > layout.positions.len() { continue; }
        let full_set: BTreeSet<Pos> = layout.positions.iter().copied().collect();
        let Some(full) = find_removal_order(&full_set, rng) else { continue };
        if full.len() * 2 != layout.positions.len() { continue; }
        let tail = &full[full.len() - count / 2..];
        if deal(&current, tail, board, rules, rng) { return true; }
    }
    false
}
