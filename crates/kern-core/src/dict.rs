//! `kern.dawg` reader + commonness ranks. Data is passed in as bytes/text.
use std::collections::{BTreeSet, HashMap};

pub struct WordDictionary {
    nodes: Vec<u32>,
    root: u32,
    common_ranks: HashMap<String, usize>,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Cursor {
    run: u32,
    pub is_word: bool,
}

#[derive(Debug)]
pub struct BadFormat;

impl WordDictionary {
    pub fn new(dawg: &[u8], common_txt: &str) -> Result<Self, BadFormat> {
        if dawg.len() < 16 || &dawg[..4] != b"KDWG" {
            return Err(BadFormat);
        }
        let rd = |o: usize| u32::from_le_bytes(dawg[o..o + 4].try_into().unwrap());
        let count = rd(8) as usize;
        let root = rd(12);
        if dawg.len() != 16 + count * 4 || (root as usize) >= count {
            return Err(BadFormat);
        }
        let nodes = (0..count).map(|i| rd(16 + 4 * i)).collect();
        // One word per line, most common first; line order IS the rank.
        // (Later duplicates overwrite, as in Swift.)
        let mut common_ranks = HashMap::new();
        let mut rank = 0;
        for line in common_txt.split('\n') {
            let w = line.trim_matches(|c| c == ' ' || c == '\t');
            if w.is_empty() {
                continue;
            }
            common_ranks.insert(w.to_string(), rank);
            rank += 1;
        }
        Ok(Self { nodes, root, common_ranks })
    }

    pub fn is_common(&self, w: &str) -> bool {
        self.common_ranks.contains_key(w)
    }
    pub fn common_rank(&self, w: &str) -> Option<usize> {
        self.common_ranks.get(w).copied()
    }

    pub fn contains(&self, word: &str) -> bool {
        let b = word.as_bytes();
        let mut run = self.root;
        for (i, &c) in b.iter().enumerate() {
            if !(97..=122).contains(&c) || run == 0 {
                return false;
            }
            let target = (c - 97) as u32;
            let mut index = run;
            loop {
                let node = self.nodes[index as usize];
                if node & 0x1F == target {
                    if i == b.len() - 1 {
                        return node & 0x20 != 0;
                    }
                    run = node >> 7;
                    break;
                }
                if node & 0x40 != 0 {
                    return false;
                }
                index += 1;
            }
        }
        false
    }

    pub fn root_cursor(&self) -> Cursor {
        Cursor { run: self.root, is_word: false }
    }

    /// `letter`: 0 = 'a' … 25 = 'z'.
    pub fn advance(&self, cursor: Cursor, letter: u8) -> Option<Cursor> {
        let mut index = cursor.run;
        if index == 0 {
            return None;
        }
        loop {
            let node = self.nodes[index as usize];
            if node & 0x1F == letter as u32 {
                return Some(Cursor { run: node >> 7, is_word: node & 0x20 != 0 });
            }
            if node & 0x40 != 0 {
                return None;
            }
            index += 1;
        }
    }

    /// DFS over every word with `min..=max` letters, in DAWG order.
    pub fn enumerate_words(&self, min: usize, max: usize, body: &mut dyn FnMut(&str)) {
        let mut letters: Vec<u8> = Vec::with_capacity(max);
        self.walk_enum(self.root_cursor(), min, max, &mut letters, body);
    }

    fn walk_enum(&self, c: Cursor, min: usize, max: usize, letters: &mut Vec<u8>, body: &mut dyn FnMut(&str)) {
        if letters.len() >= max {
            return;
        }
        for letter in 0u8..=25 {
            let Some(next) = self.advance(c, letter) else { continue };
            letters.push(letter + 97);
            if next.is_word && letters.len() >= min {
                body(std::str::from_utf8(letters).unwrap());
            }
            self.walk_enum(next, min, max, letters, body);
            letters.pop();
        }
    }

    /// All words buildable from a letter multiset (letters a–z; others ignored).
    pub fn words_from_letters(&self, letters: &[u8], min: usize) -> BTreeSet<String> {
        let mut counts = [0i32; 26];
        for &a in letters {
            if (97..=122).contains(&a) {
                counts[(a - 97) as usize] += 1;
            }
        }
        let mut found = BTreeSet::new();
        let mut stack: Vec<u8> = Vec::new();
        self.walk_letters(self.root_cursor(), &mut counts, &mut stack, min, &mut found);
        found
    }

    fn walk_letters(&self, c: Cursor, counts: &mut [i32; 26], stack: &mut Vec<u8>, min: usize, found: &mut BTreeSet<String>) {
        for letter in 0..26usize {
            if counts[letter] <= 0 {
                continue;
            }
            let Some(next) = self.advance(c, letter as u8) else { continue };
            counts[letter] -= 1;
            stack.push(letter as u8 + 97);
            if next.is_word && stack.len() >= min {
                found.insert(String::from_utf8(stack.clone()).unwrap());
            }
            self.walk_letters(next, counts, stack, min, found);
            stack.pop();
            counts[letter] += 1;
        }
    }
}
