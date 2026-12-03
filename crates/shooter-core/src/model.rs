//! Data model, JSON wire-compatible with the Swift `Match`/`Shot` Codables.
//! Canonical field names are Pinline's; Ridgeshot differs only in four key
//! names, remapped at the JSON boundary (`wire::*`).
use serde::de::Error as _;
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use serde_json::Value;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Game { Pinline, Ridgeshot }

impl Game {
    pub fn parse(s: &str) -> Option<Game> {
        match s { "pinline" => Some(Game::Pinline), "ridgeshot" => Some(Game::Ridgeshot), _ => None }
    }
}

macro_rules! str_enum {
    ($name:ident { $($var:ident = $s:literal),+ $(,)? }) => {
        #[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
        pub enum $name { $( #[serde(rename = $s)] $var ),+ }
    };
}
str_enum!(TargetKind { Olympic = "olympic", FoamWhitetail = "foamWhitetail", FoamElk = "foamElk",
    FoamTurkey = "foamTurkey", FoamBoar = "foamBoar", SteelPlate = "steelPlate",
    BottleSmall = "bottleSmall", BottleMedium = "bottleMedium", BottleLarge = "bottleLarge" });
str_enum!(TargetMode { Olympic = "olympic", AnimalsOnly = "animalsOnly", SteelOnly = "steelOnly", BottleBlast = "bottleBlast" });
str_enum!(SceneTheme { AlpineMeadow = "alpineMeadow", DesertCanyon = "desertCanyon", ForestClearing = "forestClearing", CoastalBluff = "coastalBluff" });
str_enum!(TimeOfDay { Sunrise = "sunrise", Noon = "noon", Sunset = "sunset", Night = "night" });
str_enum!(Weather { Clear = "clear", Rain = "rain", Snow = "snow" });
str_enum!(MatchFormat { Quickfire = "quickfire", Classic = "classic", Tournament = "tournament" });
str_enum!(MatchOutcome { InProgress = "inProgress", Player1Won = "player1Won", Player2Won = "player2Won", TiedAwaitingShootOff = "tiedAwaitingShootOff" });
str_enum!(PlayerSlot { One = "one", Two = "two" });

impl PlayerSlot {
    pub fn opponent(self) -> PlayerSlot { if self == PlayerSlot::One { PlayerSlot::Two } else { PlayerSlot::One } }
}
impl MatchFormat {
    pub fn ends_count(self) -> usize { match self { Self::Quickfire => 3, Self::Classic => 6, Self::Tournament => 10 } }
    pub fn shots_per_end(self) -> usize { match self { Self::Quickfire => 3, Self::Classic => 5, Self::Tournament => 3 } }
    pub fn win_threshold(self) -> i32 { match self { Self::Quickfire => 18, _ => 30 } }
}
impl TargetKind {
    pub fn hit_diameter(self) -> f64 {
        match self {
            Self::Olympic => 1.22, Self::FoamWhitetail => 0.55, Self::FoamElk => 0.80, Self::FoamTurkey => 0.32,
            Self::FoamBoar => 0.60, Self::SteelPlate => 0.30, Self::BottleSmall => 0.07, Self::BottleMedium => 0.10,
            Self::BottleLarge => 0.14,
        }
    }
    pub fn bullseye_height(self) -> f64 {
        match self {
            Self::Olympic => 1.30, Self::FoamWhitetail => 0.95, Self::FoamElk => 1.15, Self::FoamTurkey => 0.78,
            Self::FoamBoar => 0.62, Self::SteelPlate => 1.40, _ => 1.05,
        }
    }
    pub fn is_animal(self) -> bool { matches!(self, Self::FoamWhitetail | Self::FoamElk | Self::FoamTurkey | Self::FoamBoar) }
    pub fn is_bottle(self) -> bool { matches!(self, Self::BottleSmall | Self::BottleMedium | Self::BottleLarge) }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Wind { pub heading_radians: f64, pub speed_meters_per_second: f64 }
impl Wind {
    pub fn lateral(&self) -> f64 { self.speed_meters_per_second * crate::dmath::wind_sincos(self.heading_radians).0 }
    pub fn head_on(&self) -> f64 { self.speed_meters_per_second * crate::dmath::wind_sincos(self.heading_radians).1 }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShotStation {
    pub distance_meters: f64,
    pub target: TargetKind,
    pub wind: Wind,
    pub scene_theme: SceneTheme,
    #[serde(default = "noon")] pub time_of_day: TimeOfDay,
    #[serde(default = "clear")] pub weather: Weather,
}
fn noon() -> TimeOfDay { TimeOfDay::Noon }
fn clear() -> Weather { Weather::Clear }

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Point { pub x_meters: f64, pub y_meters: f64 }
impl Point { pub fn radius(&self) -> f64 { (self.x_meters * self.x_meters + self.y_meters * self.y_meters).sqrt() } }

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Shot {
    pub id: String,
    pub end_index: usize,
    #[serde(rename = "arrowIndex")] pub shot_index: usize,
    pub station: ShotStation,
    #[serde(rename = "chosenPinYards")] pub chosen_aid_yards: i32,
    pub aim_offset: Point,
    pub hit_point: Point,
    pub score: i32,
    pub hold_seconds: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Player {
    pub id: String,
    pub display_name: String,
    #[serde(default = "avatar")] pub avatar_symbol: String,
    #[serde(default = "color")] pub bow_color_hex: String,
    #[serde(default = "white")] pub fletching_color_raw: String,
}
fn avatar() -> String { "person.crop.circle.fill".into() }
fn color() -> String { "C03030".into() }
fn white() -> String { "white".into() }
impl Player {
    pub fn new(id: &str, name: &str, color_hex: &str) -> Player {
        Player { id: id.into(), display_name: name.into(), avatar_symbol: avatar(), bow_color_hex: color_hex.into(),
                 fletching_color_raw: white() }
    }
}

/// Swift encodes `[PlayerSlot: [Shot]]` as a flat `["one",[..],"two",[..]]` array.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct ShotsByPlayer { pub one: Vec<Shot>, pub two: Vec<Shot> }
impl ShotsByPlayer {
    pub fn get(&self, s: PlayerSlot) -> &Vec<Shot> { if s == PlayerSlot::One { &self.one } else { &self.two } }
    pub fn get_mut(&mut self, s: PlayerSlot) -> &mut Vec<Shot> { if s == PlayerSlot::One { &mut self.one } else { &mut self.two } }
}
impl Serialize for ShotsByPlayer {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeSeq;
        let mut seq = s.serialize_seq(Some(4))?;
        seq.serialize_element("one")?;
        seq.serialize_element(&self.one)?;
        seq.serialize_element("two")?;
        seq.serialize_element(&self.two)?;
        seq.end()
    }
}
impl<'de> Deserialize<'de> for ShotsByPlayer {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let v = Value::deserialize(d)?;
        let mut out = ShotsByPlayer::default();
        let mut put = |k: &str, val: Value| -> Result<(), D::Error> {
            let list: Vec<Shot> = serde_json::from_value(val).map_err(D::Error::custom)?;
            match k { "one" => out.one = list, "two" => out.two = list, _ => return Err(D::Error::custom("bad slot")) }
            Ok(())
        };
        match v {
            Value::Array(a) => {
                if a.len() % 2 != 0 { return Err(D::Error::custom("odd shotsByPlayer")); }
                let mut it = a.into_iter();
                while let (Some(k), Some(val)) = (it.next(), it.next()) {
                    put(k.as_str().ok_or_else(|| D::Error::custom("slot key"))?, val)?;
                }
            }
            Value::Object(m) => { for (k, val) in m { put(&k, val)?; } }
            _ => return Err(D::Error::custom("shotsByPlayer")),
        }
        Ok(out)
    }
}

fn lenient_mode<'de, D: Deserializer<'de>>(d: D) -> Result<TargetMode, D::Error> {
    let v = Option::<Value>::deserialize(d)?;
    Ok(v.and_then(|v| serde_json::from_value(v).ok()).unwrap_or(TargetMode::Olympic))
}
fn default_mode() -> TargetMode { TargetMode::Olympic }

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Match {
    pub id: String,
    pub format: MatchFormat,
    pub player1: Player,
    pub player2: Player,
    pub end_index: usize,
    #[serde(rename = "arrowIndex")] pub shot_index: usize,
    pub current_shooter: PlayerSlot,
    pub shots_by_player: ShotsByPlayer,
    pub outcome: MatchOutcome,
    pub range_seed: u64,
    #[serde(default = "default_mode", deserialize_with = "lenient_mode")] pub target_mode: TargetMode,
    #[serde(default, skip_serializing_if = "Option::is_none", rename = "iMessageOriginatorId")]
    pub i_message_originator_id: Option<String>,
}

pub const SOLO_ID: &str = "local.solo";

impl Match {
    pub fn new(id: &str, format: MatchFormat, p1: Player, p2: Player, mode: TargetMode, range_seed: u64) -> Match {
        Match { id: id.into(), format, player1: p1, player2: p2, end_index: 0, shot_index: 0,
                current_shooter: PlayerSlot::One, shots_by_player: ShotsByPlayer::default(),
                outcome: MatchOutcome::InProgress, range_seed, target_mode: mode, i_message_originator_id: None }
    }
    pub fn score(&self, s: PlayerSlot) -> i32 { self.shots_by_player.get(s).iter().map(|x| x.score).sum() }
    pub fn is_solo(&self) -> bool { self.player2.id == SOLO_ID }
    pub fn total_shots_per_player(&self) -> usize { self.format.ends_count() * self.format.shots_per_end() }
}

/// JSON boundary: canonical (Pinline) <-> per-game wire names.
pub mod wire {
    use super::*;
    const PAIRS: [(&str, &str); 4] = [
        ("arrowIndex", "shotIndex"), ("chosenPinYards", "chosenHoldoverYards"),
        ("bowColorHex", "rifleColorHex"), ("fletchingColorRaw", "trailColorRaw"),
    ];
    fn rename(v: &mut Value, to_ridge: bool) {
        match v {
            Value::Object(m) => {
                for (a, b) in PAIRS {
                    let (from, to) = if to_ridge { (a, b) } else { (b, a) };
                    if let Some(x) = m.remove(from) { m.insert(to.to_string(), x); }
                }
                for (_, x) in m.iter_mut() { rename(x, to_ridge); }
            }
            Value::Array(a) => for x in a { rename(x, to_ridge); },
            _ => {}
        }
    }
    fn default_trail(v: &mut Value) {
        for k in ["player1", "player2"] {
            if let Some(Value::Object(p)) = v.get_mut(k) {
                p.entry("trailColorRaw").or_insert(Value::String("amber".into()));
            }
        }
    }
    pub fn to_canonical(game: Game, mut v: Value) -> Value {
        if game == Game::Ridgeshot { default_trail(&mut v); rename(&mut v, false); }
        v
    }
    pub fn to_wire(game: Game, mut v: Value) -> Value {
        if game == Game::Ridgeshot { rename(&mut v, true); }
        v
    }
    pub fn match_from_json(game: Game, s: &str) -> Result<Match, String> {
        let v: Value = serde_json::from_str(s).map_err(|e| e.to_string())?;
        serde_json::from_value(to_canonical(game, v)).map_err(|e| e.to_string())
    }
    pub fn match_to_json(game: Game, m: &Match) -> String {
        to_wire(game, serde_json::to_value(m).unwrap()).to_string()
    }
    pub fn shot_from_json(game: Game, s: &str) -> Result<Shot, String> {
        let v: Value = serde_json::from_str(s).map_err(|e| e.to_string())?;
        serde_json::from_value(to_canonical(game, v)).map_err(|e| e.to_string())
    }
    pub fn shot_to_json(game: Game, m: &Shot) -> String {
        to_wire(game, serde_json::to_value(m).unwrap()).to_string()
    }
}
