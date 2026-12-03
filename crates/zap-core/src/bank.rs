use crate::question::*;
use crate::rng::{seeded_shuffled, stable_seed64};
use std::collections::BTreeMap;
use tether_core::SeededRng;

/// Question packs keyed by category id (Swift `QuestionBank`). Pure: callers
/// pass already-loaded pack JSON (bundled files, fetched URLs, etc).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct QuestionBank {
    packs: BTreeMap<String, QuestionPack>,
}

impl QuestionBank {
    pub fn new(packs: Vec<QuestionPack>) -> Self {
        let mut map: BTreeMap<String, QuestionPack> = BTreeMap::new();
        for p in packs {
            if let Some(e) = map.get(&p.category.id) {
                if e.version >= p.version { continue; }
            }
            map.insert(p.category.id.clone(), p);
        }
        Self { packs: map }
    }

    /// Choose, per category, the first language in `preferred` that has a pack
    /// (base English is the floor) — Swift `ContentStore.offlineBank`.
    pub fn from_packs_for_languages(all: Vec<QuestionPack>, preferred: &[String]) -> Self {
        let mut by_slot: BTreeMap<(String, String), QuestionPack> = BTreeMap::new();
        for p in all {
            let slot = (p.category.id.clone(), p.language_key());
            if let Some(e) = by_slot.get(&slot) {
                if e.version >= p.version { continue; }
            }
            by_slot.insert(slot, p);
        }
        let order = preference_order(preferred);
        let cats: std::collections::BTreeSet<String> = by_slot.keys().map(|k| k.0.clone()).collect();
        let mut selected = Vec::new();
        for c in cats {
            for l in &order {
                if let Some(p) = by_slot.get(&(c.clone(), l.clone())) { selected.push(p.clone()); break; }
            }
        }
        Self::new(selected)
    }

    pub fn from_pack_json(jsons: &[&str]) -> Result<Self, serde_json::Error> {
        let packs = jsons.iter().map(|j| serde_json::from_str::<QuestionPack>(j)).collect::<Result<Vec<_>, _>>()?;
        Ok(Self::new(packs))
    }

    /// Sorted by title (byte order == Swift `<` for the shipped titles).
    pub fn categories(&self) -> Vec<TriviaCategory> {
        let mut c: Vec<_> = self.packs.values().map(|p| p.category.clone()).collect();
        c.sort_by(|a, b| a.title.cmp(&b.title));
        c
    }

    pub fn questions_in(&self, category_id: &str) -> Vec<Question> {
        self.packs.get(category_id).map(|p| p.valid_questions()).unwrap_or_default()
    }

    pub fn question_order(&self, category_id: &str, seed: u64) -> Vec<Question> {
        let mut rng = SeededRng::new(seed);
        let mut stable = self.questions_in(category_id);
        stable.sort_by(|a, b| a.id.cmp(&b.id)); // uppercase uuidString order
        seeded_shuffled(&stable, &mut rng)
    }

    /// The N questions a match uses, wrapping if the pack is small. Multiplayer
    /// path (no recently-seen exclusion) so both clients agree from the seed.
    pub fn match_questions(&self, category_id: &str, seed: u64, count: usize) -> Vec<Question> {
        let pool = self.question_order(category_id, seed);
        if pool.is_empty() { return vec![]; }
        let shuffle = |q: &Question| q.shuffling_answers(seed ^ stable_seed64(&q.id).unwrap_or(0));
        (0..count).map(|i| shuffle(&pool[i % pool.len()])).collect()
    }

    pub fn is_empty(&self) -> bool { self.packs.is_empty() }
}
