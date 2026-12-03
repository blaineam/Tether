//! Browser/Node binding for kern-core. u64 seeds cross as decimal strings.
use kern_core::daily::{self, GameMode};
use kern_core::worlds::{Day, WorldId};
use kern_core::{scoring, Engine};
use std::collections::BTreeSet;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct KernEngine {
    inner: Engine,
}

fn mode(s: &str) -> Result<GameMode, JsError> {
    GameMode::from_name(s).ok_or_else(|| JsError::new("bad mode"))
}

#[wasm_bindgen]
impl KernEngine {
    /// `worlds_json`: `{"ocean": "<ocean.resonance.txt contents>", ...}`.
    #[wasm_bindgen(constructor)]
    pub fn new(dawg: &[u8], common_txt: &str, worlds_json: &str) -> Result<KernEngine, JsError> {
        let map: std::collections::BTreeMap<String, String> =
            serde_json::from_str(worlds_json).map_err(|e| JsError::new(&e.to_string()))?;
        let texts: Vec<(String, String)> = map.into_iter().collect();
        let inner = Engine::new(dawg, common_txt, &texts).map_err(|_| JsError::new("bad dawg"))?;
        Ok(KernEngine { inner })
    }

    pub fn contains(&self, word: &str) -> bool {
        self.inner.dict.contains(word)
    }

    /// Everyday-frequency rank, or -1 when the word is not common.
    pub fn common_rank(&self, word: &str) -> i32 {
        self.inner.dict.common_rank(word).map(|r| r as i32).unwrap_or(-1)
    }

    pub fn world_of_day(&self, y: i32, m: i32, d: i32) -> String {
        WorldId::of_day(Day::new(y, m, d)).name().to_string()
    }

    pub fn daily_seed(&self, mode_name: &str, y: i32, m: i32, d: i32) -> Result<String, JsError> {
        Ok(daily::daily_seed(mode(mode_name)?, Day::new(y, m, d)).to_string())
    }

    /// Today's board (any mode) as JSON, identical to the iOS app's.
    pub fn daily_json(&self, mode_name: &str, y: i32, m: i32, d: i32) -> Result<String, JsError> {
        let b = daily::board(mode(mode_name)?, Day::new(y, m, d), &self.inner.dict, &self.inner.worlds);
        serde_json::to_string(&b).map_err(|e| JsError::new(&e.to_string()))
    }

    pub fn free_json(&self, mode_name: &str, world: &str, seed: &str, recent_json: &str) -> Result<String, JsError> {
        let seed: u64 = seed.parse().map_err(|_| JsError::new("bad seed"))?;
        let world = WorldId::from_name(world).ok_or_else(|| JsError::new("bad world"))?;
        let recent: BTreeSet<String> =
            serde_json::from_str(recent_json).map_err(|e| JsError::new(&e.to_string()))?;
        let b = daily::free_board(mode(mode_name)?, world, seed, &self.inner.dict, &self.inner.worlds, &recent);
        serde_json::to_string(&b).map_err(|e| JsError::new(&e.to_string()))
    }

    /// Chain hint path for a word on a board given as its letters.
    pub fn chain_json(&self, letters: &str) -> Result<String, JsError> {
        let p = kern_core::chain::ChainPuzzle::new(4, letters.as_bytes(), &self.inner.dict);
        serde_json::to_string(&p).map_err(|e| JsError::new(&e.to_string()))
    }
}

#[wasm_bindgen]
pub fn points_for_length(len: u32) -> i32 {
    scoring::points_for_length(len as usize)
}

#[wasm_bindgen]
pub fn par_time(par_words: i32) -> f64 {
    scoring::par_time(par_words as i64)
}

/// Par-normalized score: 10_000 × quality + up to 1_000 × speed × quality.
#[wasm_bindgen]
pub fn score(earned: i32, par_points: i32, par_words: i32, elapsed: f64) -> i32 {
    scoring::score(earned as i64, par_points as i64, par_words as i64, elapsed) as i32
}
