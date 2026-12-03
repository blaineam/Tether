use crate::bank::QuestionBank;
use crate::card::CardGrid;
use crate::question::Question;
use crate::scoring;
use serde::{Deserialize, Deserializer, Serialize, Serializer};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MatchOutcome { InProgress, Player1Won, Player2Won, Tied }

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PlayerSlot { One, Two }
impl PlayerSlot {
    pub fn opponent(self) -> PlayerSlot { if self == PlayerSlot::One { PlayerSlot::Two } else { PlayerSlot::One } }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Player {
    pub id: String,
    pub display_name: String,
    #[serde(default = "default_avatar")]
    pub avatar_symbol: String,
    #[serde(default = "default_color")]
    pub color_hex: String,
}
fn default_avatar() -> String { "person.crop.circle.fill".into() }
fn default_color() -> String { "FFD400".into() }
impl Player {
    pub fn new(id: &str, name: &str, color_hex: &str) -> Self {
        Player { id: id.into(), display_name: name.into(), avatar_symbol: default_avatar(), color_hex: color_hex.into() }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnsweredQuestion {
    #[serde(rename = "questionID")]
    pub question_id: String,
    pub round_index: i64,
    pub chosen_index: i64,
    pub correct: bool,
    pub seconds_taken: f64,
    pub points_awarded: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub draw_seed: Option<u64>,
    #[serde(default)]
    pub drawn_slots: Vec<i64>,
}

/// Swift encodes `[PlayerSlot: [AnsweredQuestion]]` (non-String key) as a flat
/// array `["one",[..],"two",[..]]`, in unspecified key order. Accept either order.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct Answers {
    pub one: Vec<AnsweredQuestion>,
    pub two: Vec<AnsweredQuestion>,
}
impl Answers {
    pub fn get(&self, s: PlayerSlot) -> &Vec<AnsweredQuestion> { if s == PlayerSlot::One { &self.one } else { &self.two } }
    pub fn get_mut(&mut self, s: PlayerSlot) -> &mut Vec<AnsweredQuestion> { if s == PlayerSlot::One { &mut self.one } else { &mut self.two } }
}
impl Serialize for Answers {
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
impl<'de> Deserialize<'de> for Answers {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        use serde::de::Error;
        let v = Vec::<serde_json::Value>::deserialize(d)?;
        if v.len() % 2 != 0 { return Err(D::Error::custom("odd answersByPlayer")); }
        let mut out = Answers::default();
        for pair in v.chunks(2) {
            let list: Vec<AnsweredQuestion> = serde_json::from_value(pair[1].clone()).map_err(D::Error::custom)?;
            match pair[0].as_str() {
                Some("one") => out.one = list,
                Some("two") => out.two = list,
                _ => return Err(D::Error::custom("bad slot key")),
            }
        }
        Ok(out)
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Match {
    pub id: String,
    #[serde(rename = "categoryID")]
    pub category_id: String,
    pub range_seed: u64,
    #[serde(default = "seven")]
    pub total_rounds: i64,
    pub player1: Player,
    pub player2: Player,
    pub current_responder: PlayerSlot,
    pub answers_by_player: Answers,
    pub outcome: MatchOutcome,
    #[serde(default, rename = "iMessageOriginatorId", skip_serializing_if = "Option::is_none")]
    pub imessage_originator_id: Option<String>,
}
fn seven() -> i64 { 7 }

impl Match {
    pub fn new(id: &str, category_id: &str, total_rounds: i64, player1: Player, player2: Player, range_seed: u64) -> Self {
        Match {
            id: id.to_uppercase(), category_id: category_id.into(), range_seed, total_rounds, player1, player2,
            current_responder: PlayerSlot::One, answers_by_player: Answers::default(),
            outcome: MatchOutcome::InProgress, imessage_originator_id: None,
        }
    }
    pub fn score(&self, s: PlayerSlot) -> i64 { self.answers_by_player.get(s).iter().map(|a| a.points_awarded).sum() }
    pub fn correct_count(&self, s: PlayerSlot) -> usize { self.answers_by_player.get(s).iter().filter(|a| a.correct).count() }
    pub fn answers_given(&self, s: PlayerSlot) -> i64 { self.answers_by_player.get(s).len() as i64 }
    pub fn total_answers(&self) -> i64 { self.answers_given(PlayerSlot::One) + self.answers_given(PlayerSlot::Two) }
    pub fn is_complete(&self) -> bool { self.outcome != MatchOutcome::InProgress }

    pub fn grid_seed(&self, round: i64) -> u64 { grid_seed(self.range_seed, round) }

    pub fn record_answer(&mut self, answer: AnsweredQuestion, by: PlayerSlot) {
        self.answers_by_player.get_mut(by).push(answer);
        self.advance_turn();
    }
    fn advance_turn(&mut self) {
        let one_done = self.answers_given(PlayerSlot::One) >= self.total_rounds;
        let two_done = self.answers_given(PlayerSlot::Two) >= self.total_rounds;
        if one_done && two_done { self.resolve_outcome(); return; }
        if self.answers_given(PlayerSlot::One) <= self.answers_given(PlayerSlot::Two) && !one_done {
            self.current_responder = PlayerSlot::One;
        } else if !two_done {
            self.current_responder = PlayerSlot::Two;
        } else {
            self.current_responder = PlayerSlot::One;
        }
    }
    fn resolve_outcome(&mut self) {
        let (s1, s2) = (self.score(PlayerSlot::One), self.score(PlayerSlot::Two));
        self.outcome = if s1 > s2 { MatchOutcome::Player1Won } else if s2 > s1 { MatchOutcome::Player2Won } else { MatchOutcome::Tied };
    }
}

/// Deterministic card-grid seed for a round's draw phase.
pub fn grid_seed(range_seed: u64, round: i64) -> u64 {
    range_seed ^ 0xC7E6_A1B2_3D4F_5061u64.wrapping_mul((round.wrapping_add(1)) as u64)
}

pub fn grid_for(range_seed: u64, round: i64) -> CardGrid { CardGrid::new(grid_seed(range_seed, round)) }

#[derive(Clone, Debug, PartialEq)]
pub struct GameSession {
    pub questions: Vec<Question>,
    pub m: Match,
}
impl GameSession {
    pub fn new(m: Match, bank: &QuestionBank) -> Self {
        let questions = bank.match_questions(&m.category_id, m.range_seed, m.total_rounds.max(0) as usize);
        GameSession { questions, m }
    }
    pub fn with_questions(m: Match, questions: Vec<Question>) -> Self { GameSession { questions, m } }
    pub fn question(&self, round: i64) -> Option<&Question> {
        if round < 0 { None } else { self.questions.get(round as usize) }
    }
    pub fn current_round(&self) -> i64 { self.m.answers_given(self.m.current_responder) }
    pub fn current_question(&self) -> Option<&Question> { self.question(self.current_round()) }
    pub fn responder_finished(&self) -> bool { self.m.answers_given(self.m.current_responder) >= self.m.total_rounds }

    /// `answer_index < 0` is a timeout.
    pub fn submit(&mut self, answer_index: i64, seconds_taken: f64) -> Option<AnsweredQuestion> {
        let round = self.current_round();
        let q = self.current_question()?.clone();
        let responder = self.m.current_responder;
        let correct = answer_index == q.correct_index as i64;
        let pts = scoring::points(correct, q.difficulty, seconds_taken);
        let a = AnsweredQuestion {
            question_id: q.id.clone(), round_index: round, chosen_index: answer_index, correct,
            seconds_taken, points_awarded: pts, draw_seed: None, drawn_slots: vec![],
        };
        self.m.record_answer(a.clone(), responder);
        Some(a)
    }
}

// ---- realtime decisions (port of RealtimeGameViewModel's pure statics) ----

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RaceVerdict { LocalDraws, RemoteDraws, Nobody }

/// Faster CORRECT reaction wins the draw; exact ties break to the host.
pub fn race_verdict(local_correct: bool, local_secs: f64, remote_correct: bool, remote_secs: f64, is_host: bool) -> RaceVerdict {
    match (local_correct, remote_correct) {
        (true, false) => RaceVerdict::LocalDraws,
        (false, true) => RaceVerdict::RemoteDraws,
        (true, true) => {
            let local_wins = if local_secs != remote_secs { local_secs < remote_secs } else { is_host };
            if local_wins { RaceVerdict::LocalDraws } else { RaceVerdict::RemoteDraws }
        }
        _ => RaceVerdict::Nobody,
    }
}

/// Host = lexically smallest id.
pub fn is_host(local_id: &str, other_ids: &[&str]) -> bool {
    other_ids.iter().all(|o| local_id <= *o)
}

/// The chooser's category wins; both/neither → host's.
pub fn agreed_category(local: &str, local_chose: bool, remote: Option<&str>, remote_chose: bool) -> String {
    let remote_cat = remote.unwrap_or(local);
    if local_chose && !remote_chose { local.into() }
    else if !local_chose && remote_chose { remote_cat.into() }
    else { local.into() }
}
