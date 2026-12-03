//! Port of `MatchEngine`: turn order, end/shot counters, outcome.
use crate::model::*;
use crate::range::stations;

pub fn current_station(game: Game, m: &Match) -> Option<ShotStation> {
    let abs = m.end_index * m.format.shots_per_end() + m.shot_index;
    stations(game, m).into_iter().nth(abs)
}

pub fn record_shot(shot: Shot, m: &Match) -> Match {
    let mut out = m.clone();
    let slot = out.current_shooter;
    out.shots_by_player.get_mut(slot).push(shot);
    advance(&mut out);
    check_outcome(&mut out);
    out
}

fn advance(out: &mut Match) {
    let spe = out.format.shots_per_end();
    if out.is_solo() {
        out.current_shooter = PlayerSlot::One;
        out.shot_index += 1;
        if out.shot_index >= spe { out.shot_index = 0; out.end_index += 1; }
        return;
    }
    out.current_shooter = out.current_shooter.opponent();
    if out.shots_by_player.one.len() == out.shots_by_player.two.len() {
        out.shot_index += 1;
        if out.shot_index >= spe { out.shot_index = 0; out.end_index += 1; }
    }
}

fn check_outcome(out: &mut Match) {
    let total = out.total_shots_per_player();
    if out.is_solo() {
        if out.shots_by_player.one.len() >= total { out.outcome = MatchOutcome::Player1Won; }
        return;
    }
    let (a, b) = (out.shots_by_player.one.len(), out.shots_by_player.two.len());
    let both_done = a >= total && b >= total;
    let (s1, s2) = (out.score(PlayerSlot::One), out.score(PlayerSlot::Two));
    let th = out.format.win_threshold();
    if a == b {
        if s1 > s2 && s1 >= th { out.outcome = MatchOutcome::Player1Won; return; }
        if s2 > s1 && s2 >= th { out.outcome = MatchOutcome::Player2Won; return; }
    }
    if both_done {
        out.outcome = if s1 == s2 { MatchOutcome::TiedAwaitingShootOff }
            else if s1 > s2 { MatchOutcome::Player1Won } else { MatchOutcome::Player2Won };
    }
}

pub fn start_shoot_off(m: &Match) -> Match {
    let mut out = m.clone();
    out.outcome = MatchOutcome::InProgress;
    out.end_index = m.format.ends_count();
    out.shot_index = 0;
    out.range_seed = (m.range_seed.wrapping_mul(0x9E37_79B9_7F4A_7C15)) ^ (m.end_index as u64 + 1);
    out
}
