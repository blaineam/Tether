//! Bit-for-bit parity with the Swift reference (`tools/wiseflyer-ref-swift`).
//! Regenerate: cd tools/wiseflyer-ref-swift && swift run -c release wfref ../../crates/wiseflyer-core/tests/golden.json

use serde::Deserialize;
use tether_core::{GameCore, SlotInput};
use wiseflyer_core::*;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Case {
    name: String, seed: String, width: f64, height: f64, floor_h: f64,
    inputs: Vec<u32>, frames: Vec<Vec<String>>, gaps: Vec<String>, final_snapshot: String, pitch_bits: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Golden { cases: Vec<Case>, #[serde(rename = "matchJSON")] match_json: String, #[serde(rename = "ghostJSON")] ghost_json: String, loser: String, valid: bool }

fn golden() -> Golden { serde_json::from_str(include_str!("golden.json")).expect("golden.json parses") }
fn cfg(c: &Case) -> Config { Config { width: c.width, height: c.height, floor_h: c.floor_h } }
fn hex(b: &[u8]) -> String { b.iter().map(|x| format!("{x:02x}")).collect() }
fn row(g: &WiseFlyer, ev: u32) -> Vec<String> {
    vec![g.frame.to_string(), g.y.to_bits().to_string(), g.vy.to_bits().to_string(), g.scroll.to_bits().to_string(),
         g.score.to_string(), ((g.started as u32) | ((g.dead as u32) << 1)).to_string(), g.state_hash().to_string(), ev.to_string()]
}
fn evmask(ev: &[Event]) -> u32 { ev.iter().map(|e| match e { Event::Flap => 1, Event::Score(_) => 2, Event::Died => 4 }).fold(0, |a, b| a | b) }

#[test]
fn trajectories_match_swift_bit_for_bit() {
    let mut total = 0;
    for c in golden().cases {
        let mut g = WiseFlyer::new(c.seed.parse().unwrap(), cfg(&c));
        assert_eq!(g.pitch().to_bits().to_string(), c.pitch_bits, "{} pitch", c.name);
        for (i, expect) in c.frames.iter().enumerate() {
            let f = (i + 1) as u32;
            let flap = c.inputs.contains(&f);
            let ev = g.step(&[SlotInput { slot: 0, input: flap }]);
            assert_eq!(&row(&g, evmask(&ev)), expect, "{} frame {}", c.name, f);
            total += 1;
        }
        assert_eq!(hex(&g.snapshot()), c.final_snapshot, "{} final snapshot", c.name);
    }
    println!("{total} frames identical to Swift");
}

#[test]
fn gap_tables_match_swift() {
    for c in golden().cases {
        let mut g = WiseFlyer::new(c.seed.parse().unwrap(), cfg(&c));
        for (i, e) in c.gaps.iter().enumerate() {
            assert_eq!(&g.gap_at(i).to_bits().to_string(), e, "{} gap {}", c.name, i);
        }
    }
}

#[test]
fn snapshot_restore_resumes_identically() {
    let gd = golden();
    let c = gd.cases.iter().find(|c| c.name == "auto-42").unwrap();
    let mut a = WiseFlyer::new(c.seed.parse().unwrap(), cfg(c));
    let mut snap = None;
    for f in 1..=c.frames.len() as u32 {
        a.step(&[SlotInput { slot: 0, input: c.inputs.contains(&f) }]);
        if f == 700 { snap = Some(a.snapshot()); }
    }
    let mut b = WiseFlyer::new(0, Config::default());
    assert!(b.restore(&snap.unwrap()));
    for f in 701..=c.frames.len() as u32 {
        b.step(&[SlotInput { slot: 0, input: c.inputs.contains(&f) }]);
    }
    assert_eq!(a.state_hash(), b.state_hash());
    assert_eq!(a.snapshot(), b.snapshot());
    assert!(!b.restore(&[1, 2, 3]));
}

#[test]
fn swift_models_roundtrip() {
    let g = golden();
    let m: PortableAttackMatch = serde_json::from_str(&g.match_json).expect("decodes Swift match JSON");
    let back = serde_json::to_value(&m).unwrap();
    let orig: serde_json::Value = serde_json::from_str(&g.match_json).unwrap();
    assert_eq!(back, orig);
    assert_eq!(m.validate(), g.valid);
    assert_eq!(m.rounds[0].loser_player_id().unwrap_or(""), g.loser);
    let gh: GhostReplayData = serde_json::from_str(&g.ghost_json).unwrap();
    assert_eq!(serde_json::to_value(&gh).unwrap(), serde_json::from_str::<serde_json::Value>(&g.ghost_json).unwrap());
}

#[test]
fn ghost_recorder_samples_and_taps() {
    let mut r = GhostRecorder::new(844.0, 108.0);
    let mut g = WiseFlyer::new(3, Config::default());
    for f in 1..=120u32 {
        let tap = f == 1 || f == 30;
        g.step(&[SlotInput { slot: 0, input: tap }]);
        r.record(g.frame, g.y, tap);
    }
    let d = r.finalize(g.score as i64, g.frame);
    assert!(d.snapshots.iter().filter(|s| s.did_tap).count() == 2);
    assert!((d.snapshots.len() as u32) >= g.frame / 4 && (d.snapshots.len() as u32) <= g.frame / 4 + 3);
    assert!(wiseflyer_core::ghost::ghost_y_at(&d, 500.0, 844.0, 108.0).is_some());
}

#[test]
fn attack_match_rules() {
    let g = golden();
    let mut m: PortableAttackMatch = serde_json::from_str(&g.match_json).unwrap();
    for _ in 0..8 { m.assign_letter("gc:A"); }
    assert_eq!(m.player1.letters.len(), 6);
    m.check_for_match_end();
    assert_eq!(m.status, AttackMatchStatus::Completed);
    m.start_new_round("gc:B", 99);
    assert_eq!(m.current_round_number, 2);
    assert!(m.validate());
}
