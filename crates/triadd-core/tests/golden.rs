//! Parity with the Swift engine. `golden.json` is produced by
//! `tools/golden-swift` from the real TriAddCore; regenerate with:
//!   cd tools/golden-swift && swift run -c release golden ../../crates/triadd-core/tests/golden.json

use serde::Deserialize;
use tether_core::SeededRng;
use triadd_core::matchplay::*;
use triadd_core::mix::MixMode;
use triadd_core::round::Round;

#[derive(Deserialize)]
struct RngVec { seed: String, u64: Vec<String>, units: Vec<f64> }
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MatchVec { seed: String, base_mode: MixMode, rounds: Vec<Round> }
#[derive(Deserialize)]
struct Step { slot: PlayerSlot, result: RoundResultLite, after: MatchState }
#[derive(Deserialize)]
struct ApplyVec { initial: MatchState, steps: Vec<Step> }
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Golden { rng: Vec<RngVec>, matches: Vec<MatchVec>, applies: Vec<ApplyVec>, decode_sample: String }

fn golden() -> Golden {
    serde_json::from_str(include_str!("golden.json")).expect("golden.json parses")
}

#[test]
fn rng_streams_match_swift() {
    for v in golden().rng {
        let seed: u64 = v.seed.parse().unwrap();
        let mut r = SeededRng::new(seed);
        for e in &v.u64 { assert_eq!(r.next_u64().to_string(), *e, "seed {}", v.seed); }
        let mut r = SeededRng::new(seed);
        for e in &v.units { assert_eq!(r.next_unit(), *e, "seed {}", v.seed); }
    }
}

#[test]
fn rounds_match_swift_bit_for_bit() {
    let mut total = 0;
    let mut diffs = Vec::new();
    for v in golden().matches {
        let seed: u64 = v.seed.parse().unwrap();
        let mut m = MatchState::new("11111111-2222-3333-4444-555555555555", MatchMode::Competitive, seed, 30,
            PlayerProgress::new(PlayerSlot::One, "A"), PlayerProgress::new(PlayerSlot::Two, "B"));
        m.base_mode = v.base_mode;
        for (i, expect) in v.rounds.iter().enumerate() {
            let got = round_for(&m, i as i64);
            total += 1;
            if &got != expect { diffs.push(format!("seed {} base {:?} idx {}", v.seed, v.base_mode, i)); }
        }
    }
    assert!(diffs.is_empty(), "{} of {} rounds differ, first: {:?}", diffs.len(), total, &diffs[..diffs.len().min(5)]);
    println!("{total} rounds identical to Swift");
}

#[test]
fn apply_sequences_match_swift() {
    for v in golden().applies {
        let mut m = v.initial.clone();
        for s in &v.steps {
            m = apply(&s.result, s.slot, &m);
            assert_eq!(m, s.after);
        }
    }
}

#[test]
fn swift_match_state_json_roundtrips() {
    let g = golden();
    let m: MatchState = serde_json::from_str(&g.decode_sample).expect("decodes Swift JSON");
    let back = serde_json::to_value(&m).unwrap();
    let orig: serde_json::Value = serde_json::from_str(&g.decode_sample).unwrap();
    assert_eq!(back, orig);
}
