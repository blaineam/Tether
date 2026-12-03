use crate::boardscreen;
use crate::dict::{Cursor, WordDictionary};
use crate::rng::SplitMix64;
use crate::scoring::points_for_length;
use serde::Serialize;
use std::collections::BTreeSet;

pub const PAR_WORD_COUNT: usize = 25;

const DICE: [&str; 16] = [
    "aaeegn", "abbjoo", "achops", "affkps",
    "aoottw", "cimotu", "deilrx", "delrvy",
    "distty", "eeghnw", "eeinsu", "ehrtvw",
    "eiosst", "elrtty", "himnqu", "hlnnrz",
];

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChainPuzzle {
    pub size: usize,
    pub letters: String,
    pub all_words: BTreeSet<String>,
    pub par_points: i64,
    pub par_words: i64,
}

impl ChainPuzzle {
    pub fn generate(seed: u64, dict: &WordDictionary) -> Self {
        let mut letters: Vec<u8> = Vec::new();
        for attempt in 0..64u64 {
            let mut rng = SplitMix64::new(boardscreen::salted(seed, attempt));
            let mut order: Vec<&str> = DICE.to_vec();
            rng.shuffle(&mut order);
            letters = order.iter().map(|d| d.as_bytes()[(rng.next() % 6) as usize]).collect();
            if boardscreen::first_violation(4, &letters).is_none() {
                break;
            }
        }
        Self::new(4, &letters, dict)
    }

    pub fn new(size: usize, letters: &[u8], dict: &WordDictionary) -> Self {
        assert_eq!(letters.len(), size * size);
        let all_words = solve(size, letters, dict);
        let mut pts: Vec<i32> = all_words.iter().map(|w| points_for_length(w.len())).collect();
        pts.sort_by(|a, b| b.cmp(a));
        let par: i64 = pts.iter().take(PAR_WORD_COUNT).map(|&p| p as i64).sum();
        let par_words = finds_to_reach(par, &all_words, dict);
        Self { size, letters: String::from_utf8(letters.to_vec()).unwrap(), all_words, par_points: par, par_words }
    }

    pub fn is_findable(&self, w: &str) -> bool {
        self.all_words.contains(w)
    }
}

fn finds_to_reach(par: i64, words: &BTreeSet<String>, dict: &WordDictionary) -> i64 {
    let mut order: Vec<&String> = words.iter().collect();
    let key = |w: &String| (if dict.is_common(w) { 0u8 } else { 1 }, w.len(), dict.common_rank(w).unwrap_or(usize::MAX), w.clone());
    order.sort_by(|a, b| key(a).cmp(&key(b)));
    let mut banked = 0i64;
    for (i, w) in order.iter().enumerate() {
        banked += points_for_length(w.len()) as i64;
        if banked >= par {
            return i as i64 + 1;
        }
    }
    order.len() as i64
}

fn neighbors(size: usize, index: usize) -> Vec<usize> {
    let (row, col) = ((index / size) as i32, (index % size) as i32);
    let n = size as i32;
    let mut out = Vec::new();
    for dr in -1..=1 {
        for dc in -1..=1 {
            if dr == 0 && dc == 0 {
                continue;
            }
            let (r, c) = (row + dr, col + dc);
            if r >= 0 && r < n && c >= 0 && c < n {
                out.push((r * n + c) as usize);
            }
        }
    }
    out
}

fn solve(size: usize, letters: &[u8], dict: &WordDictionary) -> BTreeSet<String> {
    let mut found = BTreeSet::new();
    let mut stack: Vec<u8> = Vec::new();
    fn walk(size: usize, letters: &[u8], dict: &WordDictionary, index: usize, cursor: Cursor, visited: u64,
            stack: &mut Vec<u8>, found: &mut BTreeSet<String>) {
        let Some(next) = dict.advance(cursor, letters[index].wrapping_sub(97)) else { return };
        stack.push(letters[index]);
        if next.is_word && stack.len() >= 3 {
            found.insert(String::from_utf8(stack.clone()).unwrap());
        }
        for n in neighbors(size, index) {
            if visited & (1u64 << n) == 0 {
                walk(size, letters, dict, n, next, visited | (1u64 << n), stack, found);
            }
        }
        stack.pop();
    }
    for start in 0..size * size {
        walk(size, letters, dict, start, dict.root_cursor(), 1u64 << start, &mut stack, &mut found);
    }
    found
}

impl ChainPuzzle {
    /// The tile path spelling `word` (lowest start, first found) — hints.
    pub fn path_for(&self, word: &str) -> Option<Vec<usize>> {
        if !self.all_words.contains(word) {
            return None;
        }
        let target = word.as_bytes();
        let letters = self.letters.as_bytes();
        fn matches(size: usize, letters: &[u8], target: &[u8], index: usize, position: usize, visited: u64, trail: &mut Vec<usize>) -> bool {
            if position + 1 > target.len() || target[position] != letters[index] {
                return false;
            }
            trail.push(index);
            let next = position + 1;
            if next == target.len() {
                return true;
            }
            for n in neighbors(size, index) {
                if visited & (1u64 << n) == 0 && matches(size, letters, target, n, next, visited | (1u64 << n), trail) {
                    return true;
                }
            }
            trail.pop();
            false
        }
        let mut trail = Vec::new();
        for start in 0..self.size * self.size {
            trail.clear();
            if matches(self.size, letters, target, start, 0, 1u64 << start, &mut trail) {
                return Some(trail);
            }
        }
        None
    }
}
