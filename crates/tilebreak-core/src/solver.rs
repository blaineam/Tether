use crate::board::Board;
use crate::layout::Pos;
use crate::tiles::{Rules, Tile};

pub type Placed = (Pos, Tile);

/// All matching pairs of free tiles, in canonical (i < j over `(z,y,x)`-sorted free tiles) order.
pub fn available_pairs(board: &Board, rules: Rules) -> Vec<(Placed, Placed)> {
    let free = board.free_tiles();
    let mut out = Vec::new();
    for i in 0..free.len() {
        for j in i + 1..free.len() {
            if rules.matches(&free[i].1, &free[j].1) { out.push((free[i], free[j])); }
        }
    }
    out
}

pub fn is_deadlocked(board: &Board, rules: Rules) -> bool { available_pairs(board, rules).is_empty() }

fn pair_score(pair: &(Placed, Placed), board: &Board) -> i64 {
    let stack_bonus = (pair.0 .0.z + pair.1 .0.z) as i64;
    let mut probe = board.clone();
    probe.remove(pair.0 .1.id);
    probe.remove(pair.1 .1.id);
    let freed = probe.free_tiles().len() as i64 - board.free_tiles().len() as i64 + 2;
    stack_bonus * 10 + freed
}

/// Hint: highest score wins; ties keep the *first* in canonical order (Swift's
/// `max(by:)` keeps the earliest maximum).
pub fn suggest_pair(board: &Board, rules: Rules) -> Option<(Placed, Placed)> {
    let pairs = available_pairs(board, rules);
    let mut best: Option<((Placed, Placed), i64)> = None;
    for p in pairs {
        let s = pair_score(&p, board);
        match &best { Some((_, bs)) if s <= *bs => {} _ => best = Some((p, s)) }
    }
    best.map(|(p, _)| p)
}
