//! Deterministic station generator (port of `RangeBuilder`) and the shot seed.
use crate::model::*;
use crate::rng::Sm64;

pub fn stations(game: Game, m: &Match) -> Vec<ShotStation> {
    let total = m.format.ends_count() * m.format.shots_per_end();
    let mut rng = Sm64::new(m.range_seed);
    let themes = [SceneTheme::AlpineMeadow, SceneTheme::DesertCanyon, SceneTheme::ForestClearing, SceneTheme::CoastalBluff];
    let theme = themes[rng.int_below(4)];
    let times = [TimeOfDay::Sunrise, TimeOfDay::Noon, TimeOfDay::Noon, TimeOfDay::Sunset, TimeOfDay::Night];
    let time = times[rng.int_below(5)];
    let roll = rng.int_below(10);
    let weather = match theme {
        SceneTheme::DesertCanyon => if roll < 9 { Weather::Clear } else { Weather::Rain },
        SceneTheme::CoastalBluff => if roll < 7 { Weather::Clear } else { Weather::Rain },
        SceneTheme::AlpineMeadow => if roll < 6 { Weather::Clear } else if roll < 8 { Weather::Rain } else { Weather::Snow },
        SceneTheme::ForestClearing => if roll < 7 { Weather::Clear } else if roll < 9 { Weather::Rain } else { Weather::Snow },
    };
    (0..total).map(|i| station(game, i, theme, time, weather, m.target_mode, &mut rng)).collect()
}

fn station(game: Game, idx: usize, theme: SceneTheme, time: TimeOfDay, weather: Weather, mode: TargetMode, rng: &mut Sm64) -> ShotStation {
    let distance = match game {
        Game::Pinline => rng.double_closed(18.0, 50.0),
        Game::Ridgeshot => {
            let t = rng.double_closed(0.0, 1.0);
            let biased = t * t;
            let max_yards = if mode == TargetMode::BottleBlast { 300.0 } else { 800.0 };
            (100.0 + biased * (max_yards - 100.0)) * 0.9144
        }
    };
    let target = match mode {
        TargetMode::Olympic => TargetKind::Olympic,
        TargetMode::AnimalsOnly => [TargetKind::FoamWhitetail, TargetKind::FoamTurkey, TargetKind::FoamBoar][(idx / 2) % 3],
        TargetMode::SteelOnly => TargetKind::SteelPlate,
        TargetMode::BottleBlast => [TargetKind::BottleSmall, TargetKind::BottleMedium, TargetKind::BottleSmall, TargetKind::BottleLarge][idx % 4],
    };
    let heading = if rng.swift_bool() { std::f64::consts::FRAC_PI_2 } else { -std::f64::consts::FRAC_PI_2 };
    let raw = rng.double_closed(0.0, 1.0);
    let speed = raw * raw * raw * 5.0;
    ShotStation { distance_meters: distance, target, wind: Wind { heading_radians: heading, speed_meters_per_second: speed },
                  scene_theme: theme, time_of_day: time, weather }
}

/// Seed for one shot's sway RNG: both peers derive the same value from the
/// match seed, so a recorded input script replays to the same result.
pub fn shot_seed(range_seed: u64, end: usize, shot: usize, slot: PlayerSlot, shots_per_end: usize) -> u64 {
    let abs = (end * shots_per_end + shot) as u64;
    let k = (abs << 1) | if slot == PlayerSlot::Two { 1 } else { 0 };
    Sm64::new(range_seed.wrapping_add(k.wrapping_mul(0xA24B_AED4_963E_E407))).next_u64()
}

/// Deterministic UUIDv4-shaped id (uppercase, like Swift) from a seed.
pub fn uuid_from(seed: u64) -> String {
    let mut r = Sm64::new(seed ^ 0x5555_AAAA_5555_AAAA);
    let hi = (r.next_u64() & 0xFFFF_FFFF_FFFF_0FFF) | 0x0000_0000_0000_4000;
    let lo = (r.next_u64() & 0x3FFF_FFFF_FFFF_FFFF) | 0x8000_0000_0000_0000;
    format!("{:08X}-{:04X}-{:04X}-{:04X}-{:012X}", (hi >> 32) as u32, (hi >> 16) & 0xFFFF, hi & 0xFFFF, (lo >> 48) & 0xFFFF, lo & 0xFFFF_FFFF_FFFF)
}
