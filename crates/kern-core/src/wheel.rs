use crate::dict::WordDictionary;
use crate::rng::SplitMix64;
use crate::scoring::points_for_length;
use crate::worlds::Resonance;
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct WheelPlacement {
    pub word: String,
    pub row: i32,
    pub col: i32,
    pub across: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Starter {
    pub row: i32,
    pub col: i32,
    pub letter: char,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WheelPuzzle {
    pub wheel_letters: String,
    pub placements: Vec<WheelPlacement>,
    pub bonus_words: BTreeSet<String>,
    pub par_points: i64,
    pub par_words: i64,
    pub rows: i32,
    pub cols: i32,
    pub starters: Vec<Starter>,
}

type Pt = (i32, i32);

fn distinct(w: &str) -> usize {
    w.bytes().collect::<HashSet<u8>>().len()
}

fn pick_weighted(rng: &mut SplitMix64, weights: &[f64]) -> usize {
    let unit = (rng.next() >> 11) as f64 * (1.0 / 9_007_199_254_740_992.0);
    let mut target = unit * weights.iter().fold(0.0, |a, b| a + b);
    let mut chosen = weights.len() - 1;
    for (i, w) in weights.iter().enumerate() {
        target -= w;
        if target <= 0.0 {
            chosen = i;
            break;
        }
    }
    chosen
}

impl WheelPuzzle {
    /// `world: None` mirrors Swift's `world == nil` (no themed anchors).
    pub fn generate(seed: u64, world: Option<&Resonance>, dict: &WordDictionary, recent: &BTreeSet<String>) -> Self {
        let mut rng = SplitMix64::new(seed);

        let mut themed: BTreeSet<String> = BTreeSet::new();
        let mut themed_bases: Vec<String> = Vec::new();
        if let Some(w) = world {
            themed = w.all_words();
            themed_bases = themed
                .iter()
                .filter(|s| {
                    s.len() >= 6 && s.len() <= 7 && distinct(s) >= 5 && dict.contains(s) && dict.is_common(s)
                })
                .cloned()
                .collect();
            rng.shuffle(&mut themed_bases);
        }

        let candidate_count = 12usize;
        let mut reservoir: Vec<String> = Vec::new();
        let mut seen: u64 = 0;
        dict.enumerate_words(6, 7, &mut |word: &str| {
            if distinct(word) < 5 || !dict.is_common(word) {
                return;
            }
            seen += 1;
            if reservoir.len() < candidate_count {
                reservoir.push(word.to_string());
            } else {
                let j = (rng.next() % seen) as usize;
                if j < candidate_count {
                    reservoir[j] = word.to_string();
                }
            }
        });
        rng.shuffle(&mut reservoir);

        let themed_leads = !themed_bases.is_empty() && rng.next() % 2 == 0;
        let bases: Vec<String> = if themed_leads {
            themed_bases.iter().chain(reservoir.iter()).cloned().collect()
        } else {
            reservoir.iter().chain(themed_bases.iter()).cloned().collect()
        };
        let ordered: Vec<String> = if recent.is_empty() {
            bases
        } else {
            let mut a: Vec<String> = bases.iter().filter(|b| !recent.contains(*b)).cloned().collect();
            a.extend(bases.iter().filter(|b| recent.contains(*b)).cloned());
            a
        };
        for (attempt, base) in ordered.iter().enumerate() {
            let mut letters: Vec<u8> = base.bytes().collect();
            rng.shuffle(&mut letters);
            let buildable = dict.words_from_letters(&letters, 3);
            if buildable.len() < 12 {
                continue;
            }
            if let Some(p) = layout(base, &letters, &buildable, &themed, recent, dict,
                                    layout_seed(seed, base, attempt as u64), 4) {
                return p;
            }
        }
        let base = reservoir[0].clone();
        let mut letters: Vec<u8> = base.bytes().collect();
        rng.shuffle(&mut letters);
        let buildable = dict.words_from_letters(&letters, 3);
        layout(&base, &letters, &buildable, &themed, recent, dict,
               layout_seed(seed, &base, ordered.len() as u64), 1)
            .expect("base word alone is a valid grid")
    }
}

/// Swift: `seed ^ hash &+ attempt &* C` — `^` and `&+` share precedence
/// (left-assoc), `&*` binds tighter: `(seed ^ hash) &+ (attempt &* C)`.
fn layout_seed(seed: u64, base: &str, attempt: u64) -> u64 {
    let mut hash: u64 = 0xCBF2_9CE4_8422_2325;
    for b in base.bytes() {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x0000_0100_0000_01B3);
    }
    (seed ^ hash).wrapping_add(attempt.wrapping_mul(0x9E37_79B9_7F4A_7C15))
}

fn cell_of(p: &WheelPlacement, index: usize) -> Pt {
    if p.across { (p.row, p.col + index as i32) } else { (p.row + index as i32, p.col) }
}

struct Grid {
    cells: HashMap<Pt, u8>,
    dirs: HashMap<Pt, [bool; 2]>, // [across, down]
    placements: Vec<WheelPlacement>,
    min_row: i32, max_row: i32, min_col: i32, max_col: i32,
}

const MAX_SPAN: i32 = 11;

impl Grid {
    fn fits_box(&self, word: &str, o: Pt, across: bool) -> bool {
        let n = word.len() as i32;
        let end_row = if across { o.0 } else { o.0 + n - 1 };
        let end_col = if across { o.1 + n - 1 } else { o.1 };
        let rows = self.max_row.max(end_row) - self.min_row.min(o.0) + 1;
        let cols = self.max_col.max(end_col) - self.min_col.min(o.1) + 1;
        rows <= MAX_SPAN && cols <= MAX_SPAN
    }

    fn can_place(&self, word: &str, o: Pt, across: bool) -> bool {
        let mut crosses = 0;
        for (i, ch) in word.bytes().enumerate() {
            let i = i as i32;
            let p = if across { (o.0, o.1 + i) } else { (o.0 + i, o.1) };
            if let Some(&e) = self.cells.get(&p) {
                let has = self.dirs.get(&p).map(|d| d[if across { 0 } else { 1 }]).unwrap_or(false);
                if e != ch || has {
                    return false;
                }
                crosses += 1;
            } else {
                let s1 = if across { (p.0 - 1, p.1) } else { (p.0, p.1 - 1) };
                let s2 = if across { (p.0 + 1, p.1) } else { (p.0, p.1 + 1) };
                if self.cells.contains_key(&s1) || self.cells.contains_key(&s2) {
                    return false;
                }
            }
        }
        let n = word.len() as i32;
        let before = if across { (o.0, o.1 - 1) } else { (o.0 - 1, o.1) };
        let after = if across { (o.0, o.1 + n) } else { (o.0 + n, o.1) };
        if self.cells.contains_key(&before) || self.cells.contains_key(&after) {
            return false;
        }
        if !self.fits_box(word, o, across) {
            return false;
        }
        self.placements.is_empty() || crosses > 0
    }

    fn place(&mut self, word: &str, o: Pt, across: bool) {
        for (i, ch) in word.bytes().enumerate() {
            let i = i as i32;
            let p = if across { (o.0, o.1 + i) } else { (o.0 + i, o.1) };
            self.cells.insert(p, ch);
            self.dirs.entry(p).or_default()[if across { 0 } else { 1 }] = true;
            self.min_row = self.min_row.min(p.0);
            self.max_row = self.max_row.max(p.0);
            self.min_col = self.min_col.min(p.1);
            self.max_col = self.max_col.max(p.1);
        }
        self.placements.push(WheelPlacement { word: word.to_string(), row: o.0, col: o.1, across });
    }
}

#[allow(clippy::too_many_arguments)]
fn layout(
    base: &str, wheel: &[u8], buildable: &BTreeSet<String>, themed: &BTreeSet<String>,
    recent: &BTreeSet<String>, dict: &WordDictionary, local_seed: u64, minimum_placed: usize,
) -> Option<WheelPuzzle> {
    let mut rng = SplitMix64::new(local_seed);

    let mut pools: BTreeMap<usize, Vec<String>> = BTreeMap::new();
    for w in buildable {
        if w != base && w.len() >= 3 && dict.is_common(w) {
            pools.entry(w.len()).or_default().push(w.clone());
        }
    }
    for words in pools.values_mut() {
        words.sort_by(|a, b| {
            let ra = dict.common_rank(a).unwrap_or(usize::MAX);
            let rb = dict.common_rank(b).unwrap_or(usize::MAX);
            if ra == rb { a.cmp(b) } else { ra.cmp(&rb) }
        });
    }

    let mut g = Grid {
        cells: HashMap::new(), dirs: HashMap::new(), placements: Vec::new(),
        min_row: 0, max_row: 0, min_col: 0, max_col: 0,
    };

    fn draw(pools: &mut BTreeMap<usize, Vec<String>>, length: usize, rng: &mut SplitMix64,
            dict: &WordDictionary, themed: &BTreeSet<String>, recent: &BTreeSet<String>) -> Option<String> {
        let words = pools.get_mut(&length)?;
        if words.is_empty() {
            return None;
        }
        let weights: Vec<f64> = words.iter().map(|w| {
            let rank = dict.common_rank(w).map(|r| r as f64).unwrap_or(50_000.0);
            let mut weight = 1.0 / (1.0 + rank / 1_200.0);
            if themed.contains(w) { weight *= 3.0; }
            if recent.contains(w) { weight *= 0.08; }
            weight
        }).collect();
        let chosen = pick_weighted(rng, &weights);
        Some(words.remove(chosen))
    }

    fn attempt_placement(g: &mut Grid, word: &str, rng: &mut SplitMix64) -> bool {
        let mut options: HashMap<Pt, bool> = HashMap::new();
        for placed in &g.placements {
            let across = !placed.across;
            for (ai, ach) in placed.word.bytes().enumerate() {
                for (wi, wch) in word.bytes().enumerate() {
                    if wch != ach { continue; }
                    let anchor = cell_of(placed, ai);
                    let origin = if across { (anchor.0, anchor.1 - wi as i32) } else { (anchor.0 - wi as i32, anchor.1) };
                    if options.contains_key(&origin) || !g.can_place(word, origin, across) { continue; }
                    options.insert(origin, across);
                }
            }
        }
        if options.is_empty() { return false; }
        let mut ordered: Vec<(Pt, bool)> = options.into_iter().collect();
        ordered.sort_by(|a, b| a.0.cmp(&b.0));
        let span = (g.max_row - g.min_row).max(g.max_col - g.min_col);
        let n = word.len() as i32;
        let weights: Vec<f64> = ordered.iter().map(|(k, across)| {
            let end_row = if *across { k.0 } else { k.0 + n - 1 };
            let end_col = if *across { k.1 + n - 1 } else { k.1 };
            let rows = g.max_row.max(end_row) - g.min_row.min(k.0);
            let cols = g.max_col.max(end_col) - g.min_col.min(k.1);
            1.0 / (1.0 + ((rows.max(cols) - span).max(0)) as f64)
        }).collect();
        let chosen = pick_weighted(rng, &weights);
        let (k, across) = ordered[chosen];
        g.place(word, k, across);
        true
    }

    fn fill_slot(g: &mut Grid, pools: &mut BTreeMap<usize, Vec<String>>, wish: usize, rng: &mut SplitMix64,
                 dict: &WordDictionary, themed: &BTreeSet<String>, recent: &BTreeSet<String>) -> bool {
        let mut keys: Vec<usize> = pools.keys().copied().collect();
        keys.sort_by(|&a, &b| {
            let da = (a as i64 - wish as i64).abs();
            let db = (b as i64 - wish as i64).abs();
            if da == db { b.cmp(&a) } else { da.cmp(&db) }
        });
        for length in keys {
            let mut tries = 0;
            while tries < 8 {
                let Some(word) = draw(pools, length, rng, dict, themed, recent) else { break };
                tries += 1;
                if attempt_placement(g, &word, rng) {
                    return true;
                }
            }
        }
        false
    }

    fn wished_length(rng: &mut SplitMix64) -> usize {
        let choices: [(usize, f64); 4] = [(3, 1.0), (4, 3.0), (5, 3.0), (6, 1.2)];
        let unit = (rng.next() >> 11) as f64 * (1.0 / 9_007_199_254_740_992.0);
        let mut target = unit * choices.iter().fold(0.0, |a, c| a + c.1);
        for c in choices {
            target -= c.1;
            if target <= 0.0 {
                return c.0;
            }
        }
        4
    }

    g.place(base, (0, 0), true);
    let target_count = 7;
    let mut wishes: Vec<usize> = vec![3, if rng.next() % 2 == 0 { 3 } else { 4 }];
    while wishes.len() < target_count - 1 {
        wishes.push(wished_length(&mut rng));
    }
    wishes.sort_by(|a, b| b.cmp(a));
    for wish in wishes {
        if g.placements.len() < target_count {
            fill_slot(&mut g, &mut pools, wish, &mut rng, dict, themed, recent);
        }
    }
    while g.placements.len() < target_count && fill_slot(&mut g, &mut pools, 3, &mut rng, dict, themed, recent) {}

    if g.placements.len() < minimum_placed {
        return None;
    }

    let normalized: Vec<WheelPlacement> = g.placements.iter().map(|p| WheelPlacement {
        word: p.word.clone(), row: p.row - g.min_row, col: p.col - g.min_col, across: p.across,
    }).collect();
    let placed_words: BTreeSet<String> = normalized.iter().map(|p| p.word.clone()).collect();
    let par: i64 = placed_words.iter().map(|w| points_for_length(w.len()) as i64).sum();
    let starters = pick_starters(&normalized, &mut rng);
    Some(WheelPuzzle {
        wheel_letters: String::from_utf8(wheel.to_vec()).unwrap(),
        par_words: normalized.len() as i64,
        placements: normalized,
        bonus_words: buildable.difference(&placed_words).cloned().collect(),
        par_points: par,
        rows: g.max_row - g.min_row + 1,
        cols: g.max_col - g.min_col + 1,
        starters,
    })
}

fn pick_starters(placements: &[WheelPlacement], rng: &mut SplitMix64) -> Vec<Starter> {
    let target = if placements.len() >= 6 { 3 } else { 2 };
    let mut starters = Vec::new();
    let mut used: HashSet<Pt> = HashSet::new();
    let mut order: Vec<&WheelPlacement> = placements.iter().collect();
    rng.shuffle(&mut order);
    for p in order {
        if starters.len() >= target { continue; }
        let word = p.word.as_bytes();
        let start = (rng.next() % word.len() as u64) as usize;
        for step in 0..word.len() {
            let index = (start + step) % word.len();
            let c = cell_of(p, index);
            if used.insert(c) {
                starters.push(Starter { row: c.0, col: c.1, letter: word[index] as char });
                break;
            }
        }
    }
    starters
}
