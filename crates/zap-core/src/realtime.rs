use serde::{Deserialize, Serialize};

/// Wire format identical to Swift's synthesized `Codable` enum:
/// `{"config":{"categoryID":"general","seed":1,"totalRounds":7}}`, `{"rematch":{}}`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RealtimeMessage {
    #[serde(rename_all = "camelCase")]
    Config { #[serde(rename = "categoryID")] category_id: String, seed: u64, total_rounds: i64 },
    Answer { round: i64, correct: bool, points: i64, seconds: f64 },
    Flip { round: i64, slot: i64 },
    Draw { round: i64, slots: Vec<i64>, busted: bool, pot: i64 },
    Rematch {},
    Hello { name: String, category: String, chose: bool },
}

impl RealtimeMessage {
    pub fn encoded(&self) -> String { serde_json::to_string(self).unwrap_or_default() }
    pub fn decode(s: &str) -> Option<Self> { serde_json::from_str(s).ok() }
}
