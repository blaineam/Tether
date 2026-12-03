//! Worlds: identity, calendar availability, world-of-the-day, resonance lists.
//! All dates are explicit (year, month, day) — no time zones, no `Date`.
use crate::sha256::first_u64_be;
use serde::Serialize;
use std::collections::{BTreeSet, HashMap};

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum WorldId {
    Ocean, Sunset, Forest, Desert, Library, Park, River, Printshop,
    Autumn, Halloween, Harvest, Snowfall, Midnight,
    Winter, Spring, Easter, Summer, Fourthofjuly,
}

pub const ALL_WORLDS: [WorldId; 18] = [
    WorldId::Ocean, WorldId::Sunset, WorldId::Forest, WorldId::Desert, WorldId::Library,
    WorldId::Park, WorldId::River, WorldId::Printshop, WorldId::Autumn, WorldId::Halloween,
    WorldId::Harvest, WorldId::Snowfall, WorldId::Midnight, WorldId::Winter, WorldId::Spring,
    WorldId::Easter, WorldId::Summer, WorldId::Fourthofjuly,
];

/// A calendar day in the player's local calendar (proleptic Gregorian).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Day {
    pub year: i32,
    pub month: i32,
    pub day: i32,
}

impl Day {
    pub fn new(year: i32, month: i32, day: i32) -> Self {
        Self { year, month, day }
    }
    /// Days since 1970-01-01 (Hinnant's days_from_civil).
    pub fn number(&self) -> i64 {
        days_from_civil(self.year as i64, self.month as i64, self.day as i64)
    }
}

pub fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

impl WorldId {
    pub fn name(self) -> &'static str {
        match self {
            WorldId::Ocean => "ocean", WorldId::Sunset => "sunset", WorldId::Forest => "forest",
            WorldId::Desert => "desert", WorldId::Library => "library", WorldId::Park => "park",
            WorldId::River => "river", WorldId::Printshop => "printshop", WorldId::Autumn => "autumn",
            WorldId::Halloween => "halloween", WorldId::Harvest => "harvest", WorldId::Snowfall => "snowfall",
            WorldId::Midnight => "midnight", WorldId::Winter => "winter", WorldId::Spring => "spring",
            WorldId::Easter => "easter", WorldId::Summer => "summer", WorldId::Fourthofjuly => "fourthofjuly",
        }
    }
    pub fn from_name(s: &str) -> Option<Self> {
        ALL_WORLDS.iter().copied().find(|w| w.name() == s)
    }

    /// Inclusive (month, day) windows; `None` = evergreen (or Easter, computed).
    fn season(self) -> Option<((i32, i32), (i32, i32))> {
        Some(match self {
            WorldId::Winter => ((1, 8), (3, 19)),
            WorldId::Spring => ((3, 20), (6, 20)),
            WorldId::Summer => ((6, 21), (9, 21)),
            WorldId::Fourthofjuly => ((6, 28), (7, 5)),
            WorldId::Autumn => ((9, 22), (11, 30)),
            WorldId::Halloween => ((10, 15), (11, 1)),
            WorldId::Harvest => ((11, 15), (11, 30)),
            WorldId::Snowfall => ((12, 1), (12, 26)),
            WorldId::Midnight => ((12, 27), (1, 7)),
            _ => return None,
        })
    }

    pub fn is_available(self, day: Day) -> bool {
        if self == WorldId::Easter {
            return is_easter_season(day);
        }
        let Some((from, through)) = self.season() else { return true };
        let now = day.month * 100 + day.day;
        let from = from.0 * 100 + from.1;
        let through = through.0 * 100 + through.1;
        if from <= through { now >= from && now <= through } else { now >= from || now <= through }
    }

    pub fn available(day: Day) -> Vec<WorldId> {
        ALL_WORLDS.iter().copied().filter(|w| w.is_available(day)).collect()
    }

    pub fn of_day(day: Day) -> WorldId {
        let pool = Self::available(day);
        let key = format!("kern.world.{:04}-{:02}-{:02}", day.year, day.month, day.day);
        let value = first_u64_be(key.as_bytes());
        pool[(value % pool.len() as u64) as usize]
    }
}

/// Anonymous Gregorian computus (Meeus).
pub fn easter_sunday(year: i32) -> (i32, i32) {
    let a = year % 19;
    let b = year / 100;
    let c = year % 100;
    let d = b / 4;
    let e = b % 4;
    let f = (b + 8) / 25;
    let g = (b - f + 1) / 3;
    let h = (19 * a + b - d - g + 15) % 30;
    let i = c / 4;
    let k = c % 4;
    let l = (32 + 2 * e + 2 * i - h - k) % 7;
    let m = (a + 11 * h + 22 * l) / 451;
    ((h + l - 7 * m + 114) / 31, ((h + l - 7 * m + 114) % 31) + 1)
}

fn is_easter_season(day: Day) -> bool {
    let (m, d) = easter_sunday(day.year);
    let easter = Day::new(day.year, m, d).number();
    let today = day.number();
    today >= easter - 14 && today <= easter + 7
}

#[derive(Clone, Debug, Default)]
pub struct Resonance {
    pub common: BTreeSet<String>,
    pub rare: BTreeSet<String>,
}

impl Resonance {
    pub fn parse(text: &str) -> Self {
        let mut r = Resonance::default();
        for line in text.split('\n') {
            let s = line.trim_matches(|c| c == ' ' || c == '\t');
            if s.is_empty() || s.starts_with('#') {
                continue;
            }
            if let Some(rest) = s.strip_prefix('*') {
                r.rare.insert(rest.to_ascii_lowercase());
            } else {
                r.common.insert(s.to_ascii_lowercase());
            }
        }
        r
    }
    pub fn all_words(&self) -> BTreeSet<String> {
        self.common.union(&self.rare).cloned().collect()
    }
}

#[derive(Default)]
pub struct WorldData(pub HashMap<WorldId, Resonance>);

impl WorldData {
    pub fn get(&self, w: WorldId) -> Resonance {
        self.0.get(&w).cloned().unwrap_or_default()
    }
}
