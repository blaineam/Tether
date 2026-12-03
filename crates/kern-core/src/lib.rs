//! Kern engine, ported from `KernCore` (Swift). Deterministic: same seed → same
//! board as the iOS app. Data (kern.dawg, common.txt, world lists) is passed in.
pub mod boardscreen;
pub mod chain;
pub mod clock;
pub mod daily;
pub mod dict;
pub mod rng;
pub mod scoring;
pub mod search;
pub mod sha256;
pub mod wheel;
pub mod worlds;

use dict::WordDictionary;
use worlds::{Resonance, WorldData, WorldId, ALL_WORLDS};

/// Dictionary + world lists bundled for convenience.
pub struct Engine {
    pub dict: WordDictionary,
    pub worlds: WorldData,
}

impl Engine {
    /// `world_texts`: (world name, resonance.txt contents).
    pub fn new(dawg: &[u8], common_txt: &str, world_texts: &[(String, String)]) -> Result<Self, dict::BadFormat> {
        let dict = WordDictionary::new(dawg, common_txt)?;
        let mut w = WorldData::default();
        for (name, text) in world_texts {
            if let Some(id) = WorldId::from_name(name) {
                w.0.insert(id, Resonance::parse(text));
            }
        }
        Ok(Self { dict, worlds: w })
    }
}

pub fn world_names() -> Vec<&'static str> {
    ALL_WORLDS.iter().map(|w| w.name()).collect()
}
