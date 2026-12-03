//! Parity with the real Swift ZapCore. `golden.json` is produced by
//! `tools/golden-zap-swift`; regenerate with:
//!   cd tools/golden-zap-swift && swift run -c release golden ../../web/public/zap/packs ../../crates/zap-core/tests/golden.json

use serde_json::Value;
use std::path::PathBuf;
use tether_core::SeededRng;
use zap_core::matchplay::*;
use zap_core::rng::{seeded_shuffled, stable_seed64};
use zap_core::*;

fn golden() -> Value { serde_json::from_str(include_str!("golden.json")).expect("golden.json parses") }

fn packs_dir() -> PathBuf { PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../web/public/zap/packs") }

fn all_packs() -> Vec<QuestionPack> {
    static C: std::sync::OnceLock<Vec<QuestionPack>> = std::sync::OnceLock::new();
    C.get_or_init(load_packs).clone()
}
fn load_packs() -> Vec<QuestionPack> {
    let mut v = vec![];
    for e in std::fs::read_dir(packs_dir()).unwrap() {
        let p = e.unwrap().path();
        if p.extension().map_or(false, |x| x == "json") {
            v.push(serde_json::from_str(&std::fs::read_to_string(&p).unwrap()).unwrap_or_else(|e| panic!("{p:?}: {e}")));
        }
    }
    v
}
fn bank(langs: &Value) -> QuestionBank {
    let l: Vec<String> = langs.as_array().unwrap().iter().map(|s| s.as_str().unwrap().to_string()).collect();
    QuestionBank::from_packs_for_languages(all_packs(), &l)
}

/// Swift emits `2` for 2.0; serde_json emits `2.0`. Normalize numbers so only real differences fail.
fn norm(v: &Value) -> Value {
    match v {
        Value::Number(n) => {
            if n.is_u64() || n.is_i64() { v.clone() }
            else { let f = n.as_f64().unwrap(); if f.fract() == 0.0 && f.abs() < 9e15 { Value::from(f as i64) } else { v.clone() } }
        }
        Value::Array(a) => Value::Array(a.iter().map(norm).collect()),
        Value::Object(o) => Value::Object(o.iter().map(|(k, x)| (k.clone(), norm(x))).collect()),
        _ => v.clone(),
    }
}
fn s(v: &Value) -> &str { v.as_str().unwrap() }
fn u(v: &Value) -> u64 { s(v).parse().unwrap() }

#[test]
fn rng_and_shuffle_match_swift() {
    for v in golden()["rng"].as_array().unwrap() {
        let seed = u(&v["seed"]);
        let mut r = SeededRng::new(seed);
        for e in v["u64"].as_array().unwrap() { assert_eq!(r.next_u64().to_string(), s(e)); }
        let mut r = SeededRng::new(seed);
        let sh = seeded_shuffled(&(0..10).collect::<Vec<i64>>(), &mut r);
        let exp: Vec<i64> = v["shuffle10"].as_array().unwrap().iter().map(|x| x.as_i64().unwrap()).collect();
        assert_eq!(sh, exp, "seed {seed}");
    }
    for v in golden()["stable"].as_array().unwrap() {
        assert_eq!(stable_seed64(s(&v["uuid"])).unwrap().to_string(), s(&v["seed"]));
    }
}

#[test]
fn scoring_matches_swift() {
    let g = golden();
    let rows = g["scoring"].as_array().unwrap();
    assert!(rows.len() >= 72);
    for v in rows {
        let d: Difficulty = serde_json::from_value(v["d"].clone()).unwrap();
        let got = scoring::points(v["correct"].as_bool().unwrap(), d, v["secs"].as_f64().unwrap());
        assert_eq!(got, v["points"].as_i64().unwrap(), "{v}");
    }
}

#[test]
fn grids_and_draws_match_swift() {
    let g = golden();
    for v in g["grids"].as_array().unwrap() {
        let grid = CardGrid::new(u(&v["seed"]));
        assert_eq!(norm(&serde_json::to_value(&grid.cards).unwrap()), norm(&v["cards"]), "seed {}", v["seed"]);
        for o in v["outcomes"].as_array().unwrap() {
            let slots: Vec<i64> = o["slots"].as_array().unwrap().iter().map(|x| x.as_i64().unwrap()).collect();
            let got = grid.outcome(&slots);
            assert_eq!((got.pot, got.streak, got.busted, got.cleared),
                (o["pot"].as_i64().unwrap(), o["streak"].as_i64().unwrap(), o["busted"].as_bool().unwrap(), o["cleared"].as_bool().unwrap()),
                "seed {} slots {:?}", v["seed"], slots);
        }
    }
    for v in g["gridSeeds"].as_array().unwrap() {
        assert_eq!(grid_seed(u(&v["range"]), v["round"].as_i64().unwrap()).to_string(), s(&v["seed"]));
    }
}

#[test]
fn banks_categories_and_languages_match_swift() {
    for v in golden()["banks"].as_array().unwrap() {
        let b = bank(&v["langs"]);
        let cats = b.categories();
        let exp = v["categories"].as_array().unwrap();
        assert_eq!(cats.len(), exp.len(), "{}", v["langs"]);
        assert_eq!(cats.len(), 27);
        for (c, e) in cats.iter().zip(exp) {
            assert_eq!(c.id, s(&e["id"]), "{}", v["langs"]);
            assert_eq!(c.title, s(&e["title"]));
            assert_eq!(b.questions_in(&c.id).len() as i64, e["count"].as_i64().unwrap());
        }
    }
}

#[test]
fn seeded_question_orders_match_swift() {
    let g = golden();
    let orders = g["orders"].as_array().unwrap();
    assert!(orders.len() > 100);
    for v in orders {
        let b = bank(&v["langs"]);
        let seed = u(&v["seed"]);
        let cat = s(&v["cat"]);
        let ids: Vec<String> = b.question_order(cat, seed).into_iter().take(60).map(|q| q.id).collect();
        let exp: Vec<String> = v["orderIDs"].as_array().unwrap().iter().map(|x| s(x).to_string()).collect();
        assert_eq!(ids, exp, "{} {} {}", v["langs"], cat, seed);
        let qs = b.match_questions(cat, seed, 12);
        assert_eq!(norm(&serde_json::to_value(&qs).unwrap()), norm(&v["questions"]), "{} {} {}", v["langs"], cat, seed);
    }
    let w = &g["wrap"];
    let b = bank(&serde_json::json!(["en"]));
    let ids: Vec<String> = b.match_questions(s(&w["cat"]), u(&w["seed"]) , w["count"].as_u64().unwrap() as usize).into_iter().map(|q| q.id).collect();
    let exp: Vec<String> = w["ids"].as_array().unwrap().iter().map(|x| s(x).to_string()).collect();
    assert_eq!(ids, exp);
}

#[test]
fn answer_shuffles_match_swift() {
    for v in golden()["shuffles"].as_array().unwrap() {
        let q: Question = serde_json::from_value(v["q"].clone()).unwrap();
        let out = q.shuffling_answers(u(&v["seed"]));
        assert_eq!(norm(&serde_json::to_value(&out).unwrap()), norm(&v["out"]), "seed {}", v["seed"]);
    }
}

#[test]
fn sessions_and_match_json_match_swift() {
    for v in golden()["sessions"].as_array().unwrap() {
        let b = bank(&v["langs"]);
        let first = &v["steps"][0]["match"];
        let mut m = Match::new(s(&first["id"]), s(&v["cat"]), v["rounds"].as_i64().unwrap(),
            Player::new("p1", "A", "FFD400"), Player::new("p2", "B", "1FB6FF"), u(&v["seed"]));
        m.id = "11111111-2222-3333-4444-555555555555".into();
        let mut gs = GameSession::new(m, &b);
        for (i, a) in v["answers"].as_array().unwrap().iter().enumerate() {
            if i >= v["steps"].as_array().unwrap().len() { break; }
            gs.submit(a[0].as_i64().unwrap(), a[1].as_f64().unwrap()).expect("question");
            assert_eq!(norm(&serde_json::to_value(&gs.m).unwrap()), norm(&v["steps"][i]["match"]), "step {i}");
            // Swift's own JSON must decode into our Match and re-encode identically.
            let dec: Match = serde_json::from_value(v["steps"][i]["match"].clone()).unwrap();
            assert_eq!(dec, gs.m);
        }
        assert_eq!(gs.m.is_complete(), v["complete"].as_bool().unwrap());
    }
    let sample: Match = serde_json::from_str(s(&golden()["matchSample"])).unwrap();
    assert_eq!(sample.range_seed, u64::MAX);
    assert_eq!(sample.player2.color_hex, "1FB6FF");
}

#[test]
fn realtime_messages_wire_compatible_with_swift() {
    let rust = [
        RealtimeMessage::Config { category_id: "general".into(), seed: 1, total_rounds: 7 },
        RealtimeMessage::Config { category_id: "bible".into(), seed: u64::MAX, total_rounds: 10 },
        RealtimeMessage::Answer { round: 3, correct: true, points: 240, seconds: 1.75 },
        RealtimeMessage::Answer { round: 0, correct: false, points: 0, seconds: 15.0 },
        RealtimeMessage::Flip { round: 2, slot: 8 },
        RealtimeMessage::Draw { round: 4, slots: vec![0, 4, 8], busted: false, pot: 6 },
        RealtimeMessage::Draw { round: 5, slots: vec![], busted: true, pot: 0 },
        RealtimeMessage::Rematch {},
        RealtimeMessage::Hello { name: "Ünï Cödé 🎉".into(), category: "science".into(), chose: true },
    ];
    let g = golden();
    let swift = g["messages"].as_array().unwrap();
    assert_eq!(swift.len(), rust.len());
    for (m, sw) in rust.iter().zip(swift) {
        let text = s(&sw["json"]);
        // Swift JSON decodes to our value…
        assert_eq!(RealtimeMessage::decode(text).as_ref(), Some(m), "{text}");
        // …and ours is structurally the same JSON as Swift's.
        let ours: Value = serde_json::from_str(&m.encoded()).unwrap();
        let theirs: Value = serde_json::from_str(text).unwrap();
        assert_eq!(norm(&ours), norm(&theirs), "{text}");
    }
}

#[test]
fn race_rules() {
    use RaceVerdict::*;
    assert_eq!(race_verdict(true, 3.0, false, 1.0, false), LocalDraws);
    assert_eq!(race_verdict(false, 1.0, true, 3.0, true), RemoteDraws);
    assert_eq!(race_verdict(true, 1.0, true, 2.0, false), LocalDraws);
    assert_eq!(race_verdict(true, 2.0, true, 2.0, true), LocalDraws);
    assert_eq!(race_verdict(true, 2.0, true, 2.0, false), RemoteDraws);
    assert_eq!(race_verdict(false, 1.0, false, 2.0, true), Nobody);
    assert!(is_host("a", &["b", "c"]) && !is_host("b", &["a"]));
    assert_eq!(agreed_category("g", true, Some("s"), false), "g");
    assert_eq!(agreed_category("g", false, Some("s"), true), "s");
    assert_eq!(agreed_category("g", true, Some("s"), true), "g");
}

#[test]
fn language_selection() {
    assert_eq!(zap_core::question::normalize_language("zh-TW"), "zh-hant");
    assert_eq!(zap_core::question::normalize_language("pt"), "pt-br");
    assert_eq!(zap_core::question::normalize_language("de-AT"), "de");
}
