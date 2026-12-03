use crate::boardscreen;
use crate::dict::WordDictionary;
use crate::rng::SplitMix64;
use crate::scoring::points_for_length;
use crate::worlds::{Resonance, WorldId};
use serde::Serialize;
use std::collections::BTreeSet;

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct SearchPlacement {
    pub word: String,
    pub row: i32,
    pub col: i32,
    pub dr: i32,
    pub dc: i32,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchPuzzle {
    pub size: usize,
    pub letters: String,
    pub placements: Vec<SearchPlacement>,
    pub par_points: i64,
    pub par_words: i64,
}

impl SearchPuzzle {
    pub fn generate(seed: u64, world: &Resonance, dict: &WordDictionary, recent: &BTreeSet<String>) -> Self {
        Self::generate_sized(seed, world, dict, 8, 8, recent)
    }

    pub fn generate_sized(
        seed: u64, world: &Resonance, dict: &WordDictionary, size: usize, word_target: usize,
        recent: &BTreeSet<String>,
    ) -> Self {
        let _ = dict;
        let mut p = attempt(seed, world, size, word_target, recent);
        let mut tries = 1;
        while tries < 64 && boardscreen::first_violation(size, p.letters.as_bytes()).is_some() {
            p = attempt(boardscreen::salted(seed, tries), world, size, word_target, recent);
            tries += 1;
        }
        p
    }
}

fn attempt(seed: u64, world: &Resonance, size: usize, word_target: usize, recent: &BTreeSet<String>) -> SearchPuzzle {
    let mut rng = SplitMix64::new(seed);
    let mut shuffled: Vec<String> =
        world.all_words().into_iter().filter(|w| w.len() >= 4 && w.len() <= size).collect();
    rng.shuffle(&mut shuffled);
    let pool: Vec<String> = if recent.is_empty() {
        shuffled
    } else {
        let mut a: Vec<String> = shuffled.iter().filter(|w| !recent.contains(*w)).cloned().collect();
        a.extend(shuffled.iter().filter(|w| recent.contains(*w)).cloned());
        a
    };

    let mut cells: Vec<Option<u8>> = vec![None; size * size];
    let mut placements: Vec<SearchPlacement> = Vec::new();
    let steps: [(i32, i32); 8] = [(0, 1), (1, 0), (1, 1), (1, -1), (0, -1), (-1, 0), (-1, -1), (-1, 1)];
    let n = size as i32;

    for word in &pool {
        if placements.len() >= word_target {
            break;
        }
        if placements.iter().any(|p| p.word.contains(word.as_str()) || word.contains(p.word.as_str())) {
            continue;
        }
        // try_place
        let wb = word.as_bytes();
        let len = wb.len() as i32;
        let mut spots: Vec<(i32, i32, i32, i32)> = Vec::new();
        for row in 0..n {
            for col in 0..n {
                for &(dr, dc) in &steps {
                    let er = row + dr * (len - 1);
                    let ec = col + dc * (len - 1);
                    if er >= 0 && er < n && ec >= 0 && ec < n {
                        spots.push((row, col, dr, dc));
                    }
                }
            }
        }
        rng.shuffle(&mut spots);
        for (row, col, dr, dc) in spots {
            let mut ok = true;
            for (i, &ch) in wb.iter().enumerate() {
                let i = i as i32;
                if let Some(c) = cells[((row + dr * i) * n + (col + dc * i)) as usize] {
                    if c != ch {
                        ok = false;
                        break;
                    }
                }
            }
            if !ok {
                continue;
            }
            for (i, &ch) in wb.iter().enumerate() {
                let i = i as i32;
                cells[((row + dr * i) * n + (col + dc * i)) as usize] = Some(ch);
            }
            placements.push(SearchPlacement { word: word.clone(), row, col, dr, dc });
            break;
        }
    }

    let mut histogram: Vec<u8> = Vec::new();
    for p in &placements {
        histogram.extend_from_slice(p.word.as_bytes());
    }
    if histogram.is_empty() {
        histogram = b"etaoinshrdlu".to_vec();
    }
    let letters: Vec<u8> = cells
        .iter()
        .map(|c| match c {
            Some(x) => *x,
            None => histogram[(rng.next() % histogram.len() as u64) as usize],
        })
        .collect();
    let par: i64 = placements.iter().map(|p| points_for_length(p.word.len()) as i64).sum();
    SearchPuzzle {
        size,
        letters: String::from_utf8(letters).unwrap(),
        par_words: placements.len() as i64,
        placements,
        par_points: par,
    }
}

#[allow(dead_code)]
fn _w(_: WorldId) {}
