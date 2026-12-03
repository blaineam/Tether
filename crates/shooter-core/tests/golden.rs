//! Bit-for-bit parity with the Swift tool in `tools/golden-shooter-swift`
//! (real PinlineCore/RidgeshotCore for stations, physics, scoring, match
//! engine, Codables; reference sim for the fixed-step shot — itself checked
//! against the real engine at generation time). Regenerate:
//!   cd tools/golden-shooter-swift && swift run -c debug golden ../../crates/shooter-core/tests/golden.json
use serde::Deserialize;
use shooter_core::dmath::{dexp, dsincos};
use shooter_core::matchengine::{current_station, record_shot, start_shoot_off};
use shooter_core::model::{wire, Game, Match, Shot, ShotStation};
use shooter_core::range::{shot_seed, stations};
use shooter_core::sim::*;
use tether_core::GameCore;

#[derive(Deserialize)] struct Dm { x: f64, exp: f64, sin: f64, cos: f64 }
#[derive(Deserialize)] struct MG { seed: String, #[serde(rename = "matchJson")] match_json: String, #[serde(rename = "stationsJson")] stations_json: String }
#[derive(Deserialize)] struct Tp { step: usize, stage: String, hold: f64, sx: f64, sy: f64, mx: f64, my: f64 }
#[derive(Deserialize)]
struct SG {
    seed: String, end: usize, shot: usize, #[serde(rename = "stationJson")] station_json: String,
    script: Vec<Segment>, trace: Vec<Tp>, fired: bool, hit: Vec<f64>, aim: Vec<f64>, score: i32, hold: f64, aid: i32,
    #[serde(rename = "finalStage")] final_stage: String,
}
#[derive(Deserialize)] struct PS { #[serde(rename = "slotTwo")] slot_two: bool, shot: SG, #[serde(rename = "shotJson")] shot_json: String, #[serde(rename = "afterJson")] after_json: Option<String> }
#[derive(Deserialize)] struct PT { #[serde(rename = "initialJson")] initial_json: String, steps: Vec<PS>, #[serde(rename = "shootOffJson")] shoot_off_json: Option<String> }
#[derive(Deserialize)] struct GG { matches: Vec<MG>, shots: Vec<SG>, playthroughs: Vec<PT> }
#[derive(Deserialize)] struct Golden { dmath: Vec<Dm>, pinline: GG, ridgeshot: GG }

fn golden() -> Golden { serde_json::from_str(include_str!("golden.json")).expect("golden.json") }
fn stage_name(s: Stage) -> &'static str {
    match s { Stage::Idle => "idle", Stage::Raising => "raising", Stage::Holding => "holding", Stage::Fired => "fired", Stage::Overheld => "overheld" }
}
fn games(g: &Golden) -> [(Game, &GG); 2] { [(Game::Pinline, &g.pinline), (Game::Ridgeshot, &g.ridgeshot)] }

#[test]
fn dmath_matches_swift_bits() {
    for d in golden().dmath {
        assert_eq!(dexp(d.x).to_bits(), d.exp.to_bits(), "exp {}", d.x);
        let (s, c) = dsincos(d.x);
        assert_eq!((s.to_bits(), c.to_bits()), (d.sin.to_bits(), d.cos.to_bits()), "sincos {}", d.x);
    }
}

#[test]
fn stations_and_match_json_match_swift() {
    let g = golden();
    let mut n = 0;
    for (game, gg) in games(&g) {
        for m in &gg.matches {
            let mt = wire::match_from_json(game, &m.match_json).unwrap();
            let want: Vec<ShotStation> = serde_json::from_str(&m.stations_json).unwrap();
            assert_eq!(stations(game, &mt), want, "{game:?} seed {}", m.seed);
            // JSON round trip is stable
            assert_eq!(wire::match_from_json(game, &wire::match_to_json(game, &mt)).unwrap(), mt);
            n += 1;
        }
    }
    println!("{n} station sets identical");
}

fn check_shot(game: Game, sg: &SG) -> Option<Shot> {
    let st: ShotStation = serde_json::from_str(&sg.station_json).unwrap();
    let seed: u64 = sg.seed.parse().unwrap();
    let mut sim = ShotSim::new(seed, ShotConfig::new(game, st, sg.end, sg.shot));
    let mut stepno = 0usize;
    let mut ti = 0usize;
    'o: for seg in &sg.script {
        for i in 0..seg.n {
            let act = if i == 0 { Action::from_i32(seg.action) } else { Action::None };
            sim.step_input(ShotInput { aim_x: seg.ax, aim_y: seg.ay, action: act, aid_yards: seg.aid });
            let fired = sim.stage == Stage::Fired;
            if ti < sg.trace.len() && sg.trace[ti].step == stepno {
                let t = &sg.trace[ti];
                assert_eq!(stage_name(sim.stage), t.stage, "stage @{stepno}");
                assert_eq!(sim.hold.to_bits(), t.hold.to_bits(), "hold @{stepno}");
                assert_eq!((sim.sight.0.to_bits(), sim.sight.1.to_bits()), (t.sx.to_bits(), t.sy.to_bits()), "sway @{stepno}");
                assert_eq!((sim.aim_adjust.0.to_bits(), sim.aim_adjust.1.to_bits()), (t.mx.to_bits(), t.my.to_bits()), "aim @{stepno}");
                ti += 1;
            }
            stepno += 1;
            if fired { break 'o; }
        }
    }
    assert_eq!(ti, sg.trace.len(), "all trace points visited");
    assert_eq!(stage_name(sim.stage), sg.final_stage);
    assert_eq!(sim.result.is_some(), sg.fired);
    if let Some(r) = &sim.result {
        assert_eq!((r.hit.x_meters.to_bits(), r.hit.y_meters.to_bits()), (sg.hit[0].to_bits(), sg.hit[1].to_bits()));
        assert_eq!((r.aim.x_meters.to_bits(), r.aim.y_meters.to_bits()), (sg.aim[0].to_bits(), sg.aim[1].to_bits()));
        assert_eq!((r.score, r.aid_yards, r.hold_seconds.to_bits()), (sg.score, sg.aid, sg.hold.to_bits()));
    }
    // run_script (the WASM entry point) agrees with manual stepping
    let st2: ShotStation = serde_json::from_str(&sg.station_json).unwrap();
    let rs = run_script(ShotConfig::new(game, st2, sg.end, sg.shot), seed, &sg.script);
    assert_eq!(rs.state_hash(), sim.state_hash());
    sim.shot(seed)
}

#[test]
fn shot_scripts_match_swift_bit_for_bit() {
    let g = golden();
    let (mut n, mut fired) = (0, 0);
    for (game, gg) in games(&g) {
        for sg in &gg.shots { if check_shot(game, sg).is_some() { fired += 1; } n += 1; }
    }
    assert!(fired > n / 2);
    println!("{n} shot scripts identical ({fired} fired)");
}

#[test]
fn full_matches_replay_identically() {
    let g = golden();
    let mut steps = 0;
    for (game, gg) in games(&g) {
        for pt in &gg.playthroughs {
            let mut m: Match = wire::match_from_json(game, &pt.initial_json).unwrap();
            for ps in &pt.steps {
                let st = current_station(game, &m).expect("station");
                let sg_station: ShotStation = serde_json::from_str(&ps.shot.station_json).unwrap();
                assert_eq!(st, sg_station);
                assert_eq!(m.current_shooter == shooter_core::model::PlayerSlot::Two, ps.slot_two);
                let spe = m.format.shots_per_end();
                let seed = shot_seed(m.range_seed, m.end_index, m.shot_index, if ps.slot_two { shooter_core::model::PlayerSlot::Two } else { shooter_core::model::PlayerSlot::One }, spe);
                assert_eq!(seed.to_string(), ps.shot.seed);
                let mine = check_shot(game, &ps.shot).expect("fired");
                let want = wire::shot_from_json(game, &ps.shot_json).unwrap();
                assert_eq!(mine, want, "shot differs");
                m = record_shot(want, &m);
                if let Some(after) = &ps.after_json {
                    assert_eq!(m, wire::match_from_json(game, after).unwrap(), "match after step");
                }
                steps += 1;
            }
            if let Some(so) = &pt.shoot_off_json {
                assert_eq!(start_shoot_off(&m), wire::match_from_json(game, so).unwrap());
            }
        }
    }
    println!("{steps} match steps identical");
}

#[test]
fn snapshot_restore_hash_roundtrip() {
    let g = golden();
    let sg = &g.pinline.shots[3];
    let st: ShotStation = serde_json::from_str(&sg.station_json).unwrap();
    let mut a = ShotSim::new(99, ShotConfig::new(Game::Pinline, st.clone(), 0, 0));
    let mut b = ShotSim::new(1, ShotConfig::new(Game::Pinline, st, 0, 0));
    let inp = |i: usize| ShotInput { aim_x: 0.01 * i as f64, aim_y: -0.2, action: if i == 0 { Action::Begin } else { Action::None }, aid_yards: 0 };
    for i in 0..90 { a.step_input(inp(i)); }
    let snap = a.snapshot();
    assert!(b.restore(&snap));
    assert_eq!(a.state_hash(), b.state_hash());
    for i in 90..400 {
        a.step_input(inp(i)); b.step_input(inp(i));
        assert_eq!(a.state_hash(), b.state_hash(), "diverged at {i}");
    }
    assert!(!b.restore(&snap[..snap.len() - 1]));
    assert!(!b.restore(&[]));
}

#[test]
fn payload_codec_roundtrip_and_legacy() {
    let g = golden();
    for (game, gg) in games(&g) {
        let pt = gg.playthroughs.iter().max_by_key(|p| p.steps.len()).unwrap();
        let last = pt.steps.iter().rev().find_map(|s| s.after_json.clone()).unwrap();
        let m = wire::match_from_json(game, &last).unwrap();
        let enc = shooter_core::codec::encode(game, &m);
        assert!(enc.starts_with("d."), "compressible");
        assert!(enc.len() < wire::match_to_json(game, &m).len());
        assert_eq!(shooter_core::codec::decode(game, &enc).unwrap(), m);
        // legacy raw-JSON base64 (what old iOS builds emit)
        let legacy = shooter_core::codec::b64_encode(last.as_bytes());
        assert_eq!(shooter_core::codec::decode(game, &legacy).unwrap(), m);
        assert!(shooter_core::codec::decode(game, "z.AAAA").is_err());
    }
}
