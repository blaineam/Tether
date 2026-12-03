use serde::{Deserialize, Deserializer, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Difficulty {
    Easy,
    Medium,
    Hard,
}
impl Difficulty {
    pub fn base_points(self) -> i64 {
        match self {
            Difficulty::Easy => 100,
            Difficulty::Medium => 150,
            Difficulty::Hard => 200,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TriviaCategory {
    pub id: String,
    pub title: String,
    pub symbol: String,
    pub accent_hex: String,
}

fn upper_uuid<'de, D: Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    // Swift's UUID re-encodes as uppercase; ordering depends on that.
    Ok(String::deserialize(d)?.to_uppercase())
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Question {
    #[serde(deserialize_with = "upper_uuid")]
    pub id: String,
    #[serde(rename = "categoryID")]
    pub category_id: String,
    pub prompt: String,
    pub answers: Vec<String>,
    pub correct_index: usize,
    pub difficulty: Difficulty,
}

impl Question {
    pub fn is_valid(&self) -> bool {
        !self.prompt.trim().is_empty()
            && (2..=4).contains(&self.answers.len())
            && self.correct_index < self.answers.len()
            && self.answers.iter().all(|a| !a.trim().is_empty())
    }

    /// Deterministic answer shuffle (Swift `shufflingAnswers(seed:)`).
    pub fn shuffling_answers(&self, seed: u64) -> Question {
        if self.answers.len() <= 1 {
            return self.clone();
        }
        let mut rng = tether_core::SeededRng::new(seed);
        let idx: Vec<usize> = (0..self.answers.len()).collect();
        let order = crate::rng::seeded_shuffled(&idx, &mut rng);
        let answers = order.iter().map(|&i| self.answers[i].clone()).collect();
        let correct = order.iter().position(|&i| i == self.correct_index).unwrap_or(0);
        Question { answers, correct_index: correct, ..self.clone() }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct QuestionPack {
    pub category: TriviaCategory,
    #[serde(default)]
    pub version: i64,
    pub questions: Vec<Question>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
}

impl QuestionPack {
    pub fn valid_questions(&self) -> Vec<Question> {
        self.questions.iter().filter(|q| q.is_valid()).cloned().collect()
    }
    pub fn language_key(&self) -> String {
        normalize_language(self.language.as_deref().unwrap_or("en"))
    }
}

/// Swift `ContentLanguage.normalize`.
pub fn normalize_language(tag: &str) -> String {
    let lower = tag.to_lowercase().replace('_', "-");
    let parts: Vec<&str> = lower.split('-').filter(|s| !s.is_empty()).collect();
    let Some(primary) = parts.first() else { return lower };
    let sub = &parts[1..];
    match *primary {
        "zh" => {
            if sub.iter().any(|s| ["hant", "tw", "hk", "mo"].contains(s)) { "zh-hant".into() } else { "zh-hans".into() }
        }
        "pt" => if sub.contains(&"pt") { "pt-pt".into() } else { "pt-br".into() },
        p => p.to_string(),
    }
}

/// Swift `ContentLanguage.preferenceOrder`: normalized, deduped, ending in "en".
pub fn preference_order(preferred: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for t in preferred {
        let k = normalize_language(t);
        if !out.contains(&k) { out.push(k); }
    }
    if !out.iter().any(|k| k == "en") { out.push("en".into()); }
    out
}
