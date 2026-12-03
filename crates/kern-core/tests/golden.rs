//! Parity against golden vectors emitted by the real Swift KernCore
//! (`tools/golden-kern`). Regenerate: see crates/kern-core/NOTICE.md / README.
use kern_core::chain::ChainPuzzle;
use kern_core::clock::*;
use kern_core::daily::{self, GameMode};
use kern_core::rng::SplitMix64;
use kern_core::worlds::{easter_sunday, Day, WorldId};
use kern_core::{scoring, Engine};
use serde_json::{json, Value};
use std::collections::BTreeSet;

const DAWG: &[u8] = include_bytes!("../data/kern.dawg");
const COMMON: &str = include_str!("../data/common.txt");

fn engine() -> Engine {
    let mut texts = Vec::new();
    for w in kern_core::world_names() {
        let p = format!("{}/data/worlds/{}.resonance.txt", env!("CARGO_MANIFEST_DIR"), w);
        texts.push((w.to_string(), std::fs::read_to_string(p).unwrap()));
    }
    Engine::new(DAWG, COMMON, &texts).unwrap()
}

fn golden() -> Value {
    let p = format!("{}/tests/golden.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).expect("run tools/golden-kern first")).unwrap()
}

fn board_value(b: &daily::Board) -> Value {
    serde_json::to_value(b).unwrap()
}

#[test]
fn rng_and_shuffle_match_swift() {
    for v in golden()["rng"].as_array().unwrap() {
        let seed: u64 = v["seed"].as_str().unwrap().parse().unwrap();
        let mut r = SplitMix64::new(seed);
        let u: Vec<String> = (0..6).map(|_| r.next().to_string()).collect();
        assert_eq!(json!(u), v["u64"]);
        for s in v["shuffles"].as_array().unwrap() {
            let n = s.as_array().unwrap().len();
            let mut g = SplitMix64::new(seed);
            let mut a: Vec<usize> = (0..n).collect();
            g.shuffle(&mut a);
            assert_eq!(json!(a), *s, "shuffle n={n} seed={seed}");
        }
    }
}

#[test]
fn seeds_match_swift_sha256() {
    for v in golden()["seeds"].as_array().unwrap() {
        let d: Vec<i32> = v["date"].as_str().unwrap().split('-').map(|x| x.parse().unwrap()).collect();
        let mode = GameMode::from_name(v["mode"].as_str().unwrap()).unwrap();
        assert_eq!(daily::daily_seed(mode, Day::new(d[0], d[1], d[2])).to_string(), v["seed"].as_str().unwrap());
    }
}

#[test]
fn dictionary_matches_swift() {
    let g = golden();
    let e = engine();
    let mut all: Vec<String> = Vec::new();
    e.dict.enumerate_words(3, 15, &mut |w| all.push(w.to_string()));
    assert_eq!(all.len() as u64, g["dict"]["count"].as_u64().unwrap());
    let mut fnv: u64 = 0xCBF29CE484222325;
    let mut lens = [0u64; 16];
    for w in &all {
        for b in w.bytes() { fnv ^= b as u64; fnv = fnv.wrapping_mul(0x100000001B3); }
        fnv ^= 0x0A;
        fnv = fnv.wrapping_mul(0x100000001B3);
        lens[w.len()] += 1;
    }
    assert_eq!(fnv.to_string(), g["dict"]["fnv"].as_str().unwrap());
    assert_eq!(json!(lens), g["dict"]["lenCounts"]);
    let probes = g["dict"]["probes"].as_array().unwrap();
    assert!(probes.len() > 4000);
    for p in probes {
        let w = p[0].as_str().unwrap();
        assert_eq!(e.dict.contains(w), p[1].as_bool().unwrap(), "contains {w:?}");
        let r = e.dict.common_rank(w).map(|r| r as i64).unwrap_or(-1);
        assert_eq!(r, p[2].as_i64().unwrap(), "rank {w:?}");
    }
    for f in g["fromLetters"].as_array().unwrap() {
        let l = f["letters"].as_str().unwrap();
        let got: Vec<String> = e.dict.words_from_letters(l.as_bytes(), 3).into_iter().collect();
        assert_eq!(json!(got), f["words"], "fromLetters {l}");
    }
}

#[test]
fn easter_matches_swift() {
    for r in golden()["easter"].as_array().unwrap() {
        let (m, d) = easter_sunday(r[0].as_i64().unwrap() as i32);
        assert_eq!((m as i64, d as i64), (r[1].as_i64().unwrap(), r[2].as_i64().unwrap()));
    }
}

#[test]
fn daily_boards_match_swift() {
    let g = golden();
    let e = engine();
    let days = g["dailies"].as_array().unwrap();
    assert!(days.len() >= 400);
    let mut n = 0;
    for v in days {
        let day = Day::new(v["y"].as_i64().unwrap() as i32, v["m"].as_i64().unwrap() as i32, v["d"].as_i64().unwrap() as i32);
        assert_eq!(WorldId::of_day(day).name(), v["world"].as_str().unwrap(), "world {}", v["date"]);
        let avail: Vec<&str> = WorldId::available(day).iter().map(|w| w.name()).collect();
        assert_eq!(json!(avail), v["available"], "available {}", v["date"]);
        for mode in GameMode::ALL {
            let b = daily::board(mode, day, &e.dict, &e.worlds);
            assert_eq!(board_value(&b), v["boards"][mode.name()], "{} {}", v["date"], mode.name());
            n += 1;
        }
    }
    eprintln!("{n} daily boards identical");
}

#[test]
fn free_boards_match_swift() {
    let g = golden();
    let e = engine();
    for v in g["free"].as_array().unwrap() {
        let mode = GameMode::from_name(v["mode"].as_str().unwrap()).unwrap();
        let world = WorldId::from_name(v["world"].as_str().unwrap()).unwrap();
        let seed: u64 = v["seed"].as_str().unwrap().parse().unwrap();
        let b = daily::free_board(mode, world, seed, &e.dict, &e.worlds, &BTreeSet::new());
        assert_eq!(board_value(&b), v["board"], "free {} {}", v["world"], v["seed"]);
        assert_eq!(json!(daily::shown_words(&b)), v["recent"]);
        let recent: BTreeSet<String> = serde_json::from_value(v["recent"].clone()).unwrap();
        let ns: u64 = v["nextSeed"].as_str().unwrap().parse().unwrap();
        let b2 = daily::free_board(mode, world, ns, &e.dict, &e.worlds, &recent);
        assert_eq!(board_value(&b2), v["next"], "free-recent {} {}", v["world"], v["seed"]);
    }
}

#[test]
fn chain_solver_matches_swift() {
    let g = golden();
    let e = engine();
    for v in g["chains"].as_array().unwrap() {
        let letters = v["letters"].as_str().unwrap();
        let p = ChainPuzzle::new(4, letters.as_bytes(), &e.dict);
        assert_eq!(json!(p.all_words), v["allWords"], "{letters}");
        assert_eq!(p.par_points, v["parPoints"].as_i64().unwrap());
        assert_eq!(p.par_words, v["parWords"].as_i64().unwrap());
        for pw in v["paths"].as_array().unwrap() {
            let path = p.path_for(pw["word"].as_str().unwrap()).unwrap();
            assert_eq!(json!(path), pw["path"], "path {}", pw["word"]);
        }
    }
}

#[test]
fn scoring_matches_swift() {
    let g = golden();
    let s = &g["scoring"];
    let pts: Vec<i32> = (0..=12).map(scoring::points_for_length).collect();
    assert_eq!(json!(pts), s["points"]);
    for t in s["parTime"].as_array().unwrap() {
        assert_eq!(scoring::par_time(t["words"].as_i64().unwrap()), t["t"].as_f64().unwrap());
    }
    for v in s["scores"].as_array().unwrap() {
        let got = scoring::score(v["earned"].as_i64().unwrap(), v["par"].as_i64().unwrap(),
                                 v["parWords"].as_i64().unwrap(), v["elapsed"].as_f64().unwrap());
        assert_eq!(got, v["score"].as_i64().unwrap(), "{v}");
    }
}

#[test]
fn play_clock_matches_swift() {
    let g = golden();
    let mut c = PlayClock::started_at(0.0);
    for step in g["clock"].as_array().unwrap() {
        let at = step["at"].as_f64().unwrap();
        match step["op"].as_str().unwrap() {
            "pause_player" => c.pause(REASON_PLAYER, at),
            "pause_away" => c.pause(REASON_AWAY, at),
            "resume_player" => c.resume(REASON_PLAYER, at),
            "resume_away" | "resume_after_stop" => c.resume(REASON_AWAY, at),
            "stop" => c.stop(at),
            _ => {}
        }
        assert_eq!(c.elapsed(at), step["elapsed"].as_f64().unwrap(), "{step}");
        assert_eq!(c.is_running(), step["running"].as_bool().unwrap(), "{step}");
        assert_eq!(c.is_paused(), step["paused"].as_bool().unwrap(), "{step}");
        assert_eq!(c.is_stopped, step["stopped"].as_bool().unwrap(), "{step}");
        assert_eq!(c.played, step["played"].as_f64().unwrap(), "{step}");
    }
}
