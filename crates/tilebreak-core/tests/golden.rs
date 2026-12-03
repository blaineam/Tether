//! Parity with the Swift app sources. `golden.json` comes from
//! `tools/golden-tilebreak` (real Layout/Board/Tile/TileSet/MatchRules/ScoreEngine
//! plus seeded twins of the generator/solver). Regenerate:
//!   tools/golden-tilebreak/sync-sources.sh
//!   cd tools/golden-tilebreak && swift run -c release golden ../../crates/tilebreak-core/tests/golden.json
use serde::Deserialize;
use std::collections::BTreeSet;
use tether_core::{GameCore, SeededRng};
use tilebreak_core::game::{Action, ActionKind, Event};
use tilebreak_core::gen::{make_board, reshuffle_solvable, shuffle};
use tilebreak_core::solver::{available_pairs, is_deadlocked, suggest_pair};
use tilebreak_core::tiles::{self, Rules};
use tilebreak_core::{catalog, layout_by_id, Board, Game, Outcome, Pos};

#[derive(Deserialize)] struct RngVec { seed: String, u64: Vec<String>, units: Vec<f64> }
#[derive(Deserialize)] struct ShuffleVec { seed: String, n: usize, result: Vec<usize> }
#[derive(Deserialize)] struct LayoutVec { id: String, name: String, mode: String, positions: Vec<[i32; 3]> }
#[derive(Deserialize)] struct BoardVec { layout: String, rules: String, seed: String, ok: bool, ids: Vec<i32> }
#[derive(Deserialize)] struct SolverVec { layout: String, rules: String, seed: String, free: Vec<i32>, pairs: usize, suggest: Option<Vec<i32>>, deadlocked: bool }
#[derive(Deserialize)] struct ReshuffleVec { layout: String, rules: String, seed: String, removed: Vec<i32>, ok: bool, cells: Vec<[i32; 4]> }
#[derive(Deserialize)] struct ScoreVec { combo: i64, seconds: f64, award: i64, multiplier: f64 }
#[derive(Deserialize)] #[serde(rename_all = "camelCase")]
struct StepVec {
    op: String, id: Option<i32>, now: u64, result: String,
    score: i64, combo: i64, best_combo: i64, matches: i64, remaining: usize,
    selected: Option<i32>, hinted: Option<Vec<i32>>, win: bool, deadlock: bool,
    hints: i64, undos: i64, shuffles: i64, last_award: i64, board: Option<Vec<[i32; 4]>>,
}
#[derive(Deserialize)] #[serde(rename_all = "camelCase")]
struct GameVec { layout: String, rules: String, seed: String, style: String, initial: Vec<i32>, steps: Vec<StepVec>, final_board: Vec<[i32; 4]> }
#[derive(Deserialize)] #[serde(rename_all = "camelCase")]
struct Golden {
    rng: Vec<RngVec>, shuffles: Vec<ShuffleVec>, standard_tiles: Vec<[String; 3]>, strict_tiles: Vec<[String; 3]>,
    layouts: Vec<LayoutVec>, boards: Vec<BoardVec>, solver: Vec<SolverVec>, reshuffles: Vec<ReshuffleVec>,
    scores: Vec<ScoreVec>, games: Vec<GameVec>,
}

fn golden() -> Golden { serde_json::from_str(include_str!("golden.json")).expect("golden.json parses") }
fn rules(s: &str) -> Rules { Rules::parse(s).unwrap() }
fn ids(b: &Board) -> Vec<i32> { b.tiles.values().map(|t| t.id).collect() }
fn cells(b: &Board) -> Vec<[i32; 4]> { b.tiles.iter().map(|(p, t)| [p.x, p.y, p.z, t.id]).collect() }

#[test]
fn rng_and_shuffle_match_swift() {
    let g = golden();
    for v in &g.rng {
        let seed: u64 = v.seed.parse().unwrap();
        let mut r = SeededRng::new(seed);
        for e in &v.u64 { assert_eq!(r.next_u64().to_string(), *e, "seed {}", v.seed); }
        let mut r = SeededRng::new(seed);
        for e in &v.units { assert_eq!(r.next_unit(), *e); }
    }
    for v in &g.shuffles {
        let mut a: Vec<usize> = (0..v.n).collect();
        shuffle(&mut a, &mut SeededRng::new(v.seed.parse().unwrap()));
        assert_eq!(a, v.result, "shuffle seed {} n {}", v.seed, v.n);
    }
}

#[test]
fn tile_pools_match_swift() {
    let g = golden();
    let row = |t: &tiles::Tile| [t.id.to_string(), t.suit.raw().to_string(), t.rank.to_string()];
    assert_eq!(tiles::standard().iter().map(row).collect::<Vec<_>>(), g.standard_tiles);
    assert_eq!(tiles::strict().iter().map(row).collect::<Vec<_>>(), g.strict_tiles);
}

#[test]
fn layouts_match_swift() {
    let g = golden();
    let cat = catalog();
    assert_eq!(cat.len(), g.layouts.len());
    for (l, v) in cat.iter().zip(&g.layouts) {
        assert_eq!(l.id, v.id);
        assert_eq!(l.name, v.name);
        assert_eq!(serde_json::to_value(l.mode).unwrap(), v.mode);
        let pos: Vec<[i32; 3]> = l.positions.iter().map(|p| [p.x, p.y, p.z]).collect();
        assert_eq!(pos, v.positions, "layout {}", l.id);
        let uniq: BTreeSet<Pos> = l.positions.iter().copied().collect();
        assert_eq!(uniq.len(), l.positions.len(), "duplicate positions in {}", l.id);
    }
}

#[test]
fn boards_match_swift_and_are_solvable() {
    let g = golden();
    let mut fails = 0;
    for v in &g.boards {
        let l = layout_by_id(&v.layout).unwrap();
        let mut rng = SeededRng::new(v.seed.parse().unwrap());
        let b = make_board(&l, rules(&v.rules), &mut rng);
        assert_eq!(b.is_some(), v.ok, "{} {} {}", v.layout, v.rules, v.seed);
        if let Some(b) = b { assert_eq!(ids(&b), v.ids, "{} {} {}", v.layout, v.rules, v.seed); } else { fails += 1; }
    }
    eprintln!("boards compared: {}, generation failures: {}", g.boards.len(), fails);
}

#[test]
fn solver_matches_swift() {
    let g = golden();
    for v in &g.solver {
        let l = layout_by_id(&v.layout).unwrap();
        let r = rules(&v.rules);
        let b = make_board(&l, r, &mut SeededRng::new(v.seed.parse().unwrap())).unwrap();
        assert_eq!(b.free_tiles().iter().map(|(_, t)| t.id).collect::<Vec<_>>(), v.free);
        assert_eq!(available_pairs(&b, r).len(), v.pairs);
        assert_eq!(is_deadlocked(&b, r), v.deadlocked);
        let s = suggest_pair(&b, r).map(|(a, c)| vec![a.1.id, c.1.id]);
        assert_eq!(s, v.suggest, "{} {} {}", v.layout, v.rules, v.seed);
    }
}

#[test]
fn reshuffle_matches_swift() {
    let g = golden();
    for v in &g.reshuffles {
        let l = layout_by_id(&v.layout).unwrap();
        let r = rules(&v.rules);
        let mut rng = SeededRng::new(v.seed.parse().unwrap());
        let mut b = make_board(&l, r, &mut rng).unwrap();
        for id in &v.removed { b.remove(*id).unwrap(); }
        let ok = reshuffle_solvable(&mut b, &l, r, &mut rng);
        assert_eq!(ok, v.ok, "{} {} {}", v.layout, v.rules, v.seed);
        assert_eq!(cells(&b), v.cells, "{} {} {}", v.layout, v.rules, v.seed);
    }
}

#[test]
fn scoring_matches_swift() {
    for v in golden().scores {
        assert_eq!(tilebreak_core::score::award(v.combo, v.seconds), v.award, "combo {} sec {}", v.combo, v.seconds);
        assert_eq!(tilebreak_core::score::multiplier(v.combo), v.multiplier);
    }
}

fn outcome_str(o: &Outcome) -> &'static str {
    match o { Outcome::Ignored => "ignored", Outcome::Selected => "selected", Outcome::Deselected => "deselected",
              Outcome::Invalid => "invalid", Outcome::Matched { .. } => "matched" }
}

/// Replays one recorded game; returns (game, #steps).
fn replay(v: &GameVec) -> Game {
    let mut game = Game::try_new(v.seed.parse().unwrap(), &v.layout, rules(&v.rules)).unwrap();
    assert_eq!(ids(&game.board), v.initial);
    for (i, s) in v.steps.iter().enumerate() {
        let kind = match s.op.as_str() {
            "tap" => ActionKind::Tap(s.id.unwrap()), "hint" => ActionKind::Hint, "shuffle" => ActionKind::Shuffle,
            "undo" => ActionKind::Undo, "rescue" => ActionKind::Rescue, o => panic!("op {o}"),
        };
        let ev = game.apply(&Action { now_ms: s.now, kind });
        let got = match &ev {
            Event::Tap(o) => outcome_str(o).to_string(),
            Event::Hint(h) => if h.is_some() { "ok" } else { "fail" }.into(),
            Event::Shuffle(b) | Event::Undo(b) | Event::Rescue(b) => if *b { "ok" } else { "fail" }.into(),
        };
        let ctx = format!("{} {} {} {} step {}", v.layout, v.rules, v.seed, v.style, i);
        assert_eq!(got, s.result, "{ctx} result");
        assert_eq!((game.score, game.combo, game.best_combo, game.matches), (s.score, s.combo, s.best_combo, s.matches), "{ctx} counters");
        assert_eq!(game.remaining(), s.remaining, "{ctx} remaining");
        assert_eq!(game.selected, s.selected, "{ctx} selected");
        assert_eq!(game.hinted.map(|(a, b)| vec![a, b]), s.hinted, "{ctx} hinted");
        assert_eq!((game.did_win, game.did_deadlock), (s.win, s.deadlock), "{ctx} flags");
        assert_eq!((game.hints_used, game.undos_used, game.shuffles_used, game.last_award), (s.hints, s.undos, s.shuffles, s.last_award), "{ctx} tools");
        if let Some(b) = &s.board { assert_eq!(&cells(&game.board), b, "{ctx} board"); }
    }
    assert_eq!(cells(&game.board), v.final_board);
    game
}

#[test]
fn full_games_match_swift() {
    let g = golden();
    let (mut wins, mut deadlocks, mut steps) = (0, 0, 0);
    let mut saw = [false; 3]; // rescue ok, shuffle, undo
    for v in &g.games {
        let game = replay(v);
        wins += game.did_win as i32; deadlocks += game.did_deadlock as i32; steps += v.steps.len();
        for s in &v.steps { if s.op == "rescue" && s.result == "ok" { saw[0] = true } if s.op == "shuffle" { saw[1] = true } if s.op == "undo" { saw[2] = true } }
    }
    eprintln!("games {} steps {} wins {} ended-deadlocked {} rescue/shuffle/undo seen {:?}", g.games.len(), steps, wins, deadlocks, saw);
    assert!(wins > 0 && saw[1] && saw[2], "golden should cover wins, shuffles and undos");
}

#[test]
fn snapshot_restore_roundtrips_mid_game() {
    let g = golden();
    let v = g.games.iter().find(|v| v.layout == "garden" && v.steps.len() > 120).expect("a long garden game");
    let mut game = Game::try_new(v.seed.parse().unwrap(), &v.layout, rules(&v.rules)).unwrap();
    for s in v.steps.iter().take(60) {
        let kind = match s.op.as_str() { "tap" => ActionKind::Tap(s.id.unwrap()), "hint" => ActionKind::Hint,
            "shuffle" => ActionKind::Shuffle, "undo" => ActionKind::Undo, _ => ActionKind::Rescue };
        game.apply(&Action { now_ms: s.now, kind });
    }
    let snap = game.snapshot();
    let mut other = Game::try_new(1, "pebble", Rules::American).unwrap();
    assert!(other.restore(&snap));
    assert_eq!(other.state_hash(), game.state_hash());
    // both continue identically, including future shuffles (rng state restored)
    for s in v.steps.iter().skip(60) {
        let kind = match s.op.as_str() { "tap" => ActionKind::Tap(s.id.unwrap()), "hint" => ActionKind::Hint,
            "shuffle" => ActionKind::Shuffle, "undo" => ActionKind::Undo, _ => ActionKind::Rescue };
        let a = Action { now_ms: s.now, kind };
        assert_eq!(game.apply(&a), other.apply(&a));
        assert_eq!(game.state_hash(), other.state_hash());
    }
    assert!(!other.restore(b"not json"));
}

#[test]
fn seeded_layout_pick_is_stable() {
    use tilebreak_core::{pick_layout, Mode};
    assert_eq!(pick_layout(Mode::Classic, 5).id, pick_layout(Mode::Classic, 5).id);
    assert_eq!(pick_layout(Mode::Arcade, 5).mode, Mode::Arcade);
}
