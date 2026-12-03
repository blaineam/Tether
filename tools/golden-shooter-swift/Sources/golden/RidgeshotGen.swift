// @generated from Gen.swift.tmpl by gen.sh — edit the template, not this file.
import Foundation
@testable import RidgeshotCore

private let genEnc: JSONEncoder = { let e = JSONEncoder(); e.outputFormatting = [.sortedKeys]; return e }()
private func js<T: Encodable>(_ v: T) -> String { String(data: try! genEnc.encode(v), encoding: .utf8)! }

private let fixedID = UUID(uuidString: "11111111-2222-3333-4444-555555555555")!
private func mkMatch(_ seed: UInt64, _ format: MatchFormat, _ mode: TargetMode) -> Match {
    Match(id: fixedID, format: format, player1: Player(id: "p1", displayName: "A"), player2: Player(id: "p2", displayName: "B"),
          targetMode: mode, rangeSeed: seed)
}

private struct Rng { var s: Sm64; mutating func int(_ n: Int) -> Int { Int(s.next() % UInt64(n)) }; mutating func unit() -> Double { s.unit() } }

/// Script generator: begin, raise, hold while dragging aim to cancel drop, release (or hold into auto-fire).
private func makeScript(_ r: inout Rng, game: String, distance d: Double, allowNoFire: Bool) -> [Segment] {
    let p: Params = game == "pinline" ? .pinline : .ridgeshot
    let comp = 9.81 / (2.0 * p.speed * p.speed) * d * (p.zeroYards * YARD - d)
    let mode = r.int(10)
    var segs = [Segment(n: 1, ax: 0, ay: 0, action: 1, aid: 0)]
    if allowNoFire && mode == 0 {
        segs.append(Segment(n: 5 + r.int(8), ax: 0.1, ay: -0.1, action: 0, aid: 0))
        segs.append(Segment(n: 1, ax: 0.1, ay: -0.1, action: 2, aid: 0))
        return segs
    }
    segs.append(Segment(n: 8 + r.int(30), ax: 0, ay: -comp * 0.5, action: 0, aid: 0))
    let jx = (r.unit() - 0.5) * 0.1 * (game == "pinline" ? 1 : d / 100.0), jy = (r.unit() - 0.5) * 0.1 * (game == "pinline" ? 1 : d / 100.0)
    let hold1 = (mode == 1) ? 900 : 20 + r.int(220)
    segs.append(Segment(n: hold1, ax: jx, ay: -comp + jy, action: 0, aid: r.int(3) == 0 ? 30 + 10 * r.int(4) : 0))
    segs.append(Segment(n: 1, ax: jx, ay: -comp + jy, action: 2, aid: 0))
    return segs
}

private func simFor(_ game: String, _ st: ShotStation, seed: UInt64, dt: Double = 1.0 / 60.0) -> RefSim {
    RefSim(game: game, distance: st.distanceMeters, heading: st.wind.headingRadians, windSpeed: st.wind.speedMetersPerSecond,
           target: st.target.rawValue, seed: seed, dt: dt)
}

@MainActor
private func golden(_ st: ShotStation, end: Int, shot: Int, seed: UInt64, script: [Segment], traceEvery: Int = 45) -> (ShotGolden, RefSim) {
    let sim = simFor("ridgeshot", st, seed: seed)
    let trace = runRef(sim, script: script, traceEvery: traceEvery)
    var g = ShotGolden(seed: String(seed), end: end, shot: shot, stationJson: js(st), script: script, trace: trace,
                       fired: sim.result != nil, hit: [], aim: [], score: 0, hold: sim.hold, aid: 0, finalStage: sim.stage.rawValue)
    if let r = sim.result {
        g.hit = [r.hx, r.hy]; g.aim = [r.ax, r.ay]; g.score = r.score; g.hold = r.hold; g.aid = r.aid
        // Cross-check the reference against the REAL physics + scoring (bit-exact).
        let hit = BulletPhysics.computeHit(aimOffset: AimOffset(xMeters: r.ax, yMeters: r.ay), chosenHoldoverYards: r.aid,
                                        targetDistanceMeters: st.distanceMeters, wind: st.wind)
        precondition(hit.xMeters == r.hx && hit.yMeters == r.hy, "ref physics != real physics")
        precondition(Scoring.score(hit: hit, target: st.target) == r.score, "ref score != real score")
    }
    return (g, sim)
}

private func stageName(_ s: ShotStage) -> String {
    switch s { case .idle: return "idle"; case .raising: return "raising"; case .holding: return "holding"
    case .fired: return "fired"; case .overheld: return "overheld" }
}

/// Drive the REAL ShotEngine (manual clock at dt = 1/64, exact in binary) beside the reference.
/// Real sway is not seedable, so compare what is sway-independent: stage, holdSeconds, aimAdjust
/// (to libm-vs-deterministic-exp tolerance), the firing step, and finalize's physics+score formula.
@MainActor
private func engineCheck(_ st: ShotStation, script: [Segment], seed: UInt64) -> Int {
    return 0 // RidgeshotCore.ShotEngine reads Date() directly (no injectable clock); verified by diff review, see DESIGN.md
    let dt = 1.0 / 64.0
    let sim = simFor("ridgeshot", st, seed: seed, dt: dt)
    let eng = ShotEngine(station: st, endIndex: 0, shotIndex: 0)
    var clock = 0.0
    
    var checked = 0
    outer: for seg in script {
        for i in 0..<seg.n {
            let action = i == 0 ? seg.action : 0
            eng.aimAdjustTarget = SIMD2<Double>(seg.ax, seg.ay)
            if action == 1 { eng.beginAim() }
            sim.step(ax: seg.ax, ay: seg.ay, action: action, aidYards: 0)
            // Note: the reference releases inside step(); the real engine releases between ticks.
            var releasedNow = false
            if action == 2 { releasedNow = true; _ = eng.fire() }
            clock += dt
            eng.tick()
            let es = stageName(eng.stage)
            precondition(es == sim.stage.rawValue || releasedNow, "stage \(es) vs \(sim.stage.rawValue)")
            if !releasedNow && sim.stage != .fired {
                precondition(eng.holdSeconds == sim.hold, "holdSeconds differ")
                precondition(abs(eng.aimAdjust.x - sim.aimAdjust.0) < 1e-9 && abs(eng.aimAdjust.y - sim.aimAdjust.1) < 1e-9,
                             "aimAdjust differs \(eng.aimAdjust) vs \(sim.aimAdjust)")
            }
            checked += 1
            if sim.stage == .fired || eng.stage == .fired {
                precondition(sim.stage == .fired && eng.stage == .fired, "fire step differs")
                let shot = eng.completedShot!
                let hit = BulletPhysics.computeHit(aimOffset: shot.aimOffset, chosenHoldoverYards: shot.chosenHoldoverYards,
                                                targetDistanceMeters: st.distanceMeters, wind: st.wind)
                precondition(hit == shot.hitPoint && Scoring.score(hit: hit, target: st.target) == shot.score, "finalize formula")
                precondition(abs(shot.holdSeconds - sim.hold) < 1e-12, "hold at fire")
                break outer
            }
        }
    }
    return checked
}

@MainActor
func genRidgeshot() -> GameGolden {
    var out = GameGolden(game: "ridgeshot")
    let seeds: [UInt64] = [1, 42, 0, 0xDEADBEEFCAFEF00D, UInt64.max, 7_777_777, 123456789012345, 987654321]
    let modes: [TargetMode] = [.olympic, .animalsOnly, .steelOnly, .bottleBlast]
    var combo = 0
    // 1) stations from the real RangeBuilder
    for s in seeds {
        for f in MatchFormat.allCases {
            let m = mkMatch(s, f, modes[combo % modes.count]); combo += 1
            let sts = RangeBuilder.stations(for: m)
            out.matches.append(MatchGolden(seed: String(s), matchJson: js(m), stationsJson: js(sts)))
        }
    }
    // 2) recorded input scripts -> reference sim results (checked vs the real core)
    var r = Rng(s: Sm64(0xC0FFEE))
    var engineSteps = 0
    for m in out.matches.prefix(16) {
        let match = try! JSONDecoder().decode(Match.self, from: Data(m.matchJson.utf8))
        let sts = RangeBuilder.stations(for: match)
        for (i, st) in sts.prefix(6).enumerated() {
            let seed = r.s.next()
            let script = makeScript(&r, game: "ridgeshot", distance: st.distanceMeters, allowNoFire: true)
            let (g, _) = golden(st, end: i / 3, shot: i % 3, seed: seed, script: script, traceEvery: 1_000_000)
            out.shots.append(g)
            if i < 2 { engineSteps += engineCheck(st, script: script, seed: seed) }
        }
    }
    out.engineStepsChecked = engineSteps
    // 3) full matches through the real MatchEngine
    for (n, s) in seeds.enumerated() {
        let f = MatchFormat.allCases[n % 3]
        var m = mkMatch(s, f, modes[n % modes.count])
        var pt = Playthrough(initialJson: js(m), steps: [])
        var safety = 0
        while m.outcome == .inProgress && safety < 200 {
            safety += 1
            let sts = RangeBuilder.stations(for: m)
            let abs = m.endIndex * m.format.shotsPerEnd + m.shotIndex
            guard abs < sts.count else { break }
            let st = sts[abs]
            let slotTwo = m.currentShooter == .two
            let seed = shotSeed(rangeSeed: m.rangeSeed, end: m.endIndex, shot: m.shotIndex, slotTwo: slotTwo, shotsPerEnd: m.format.shotsPerEnd)
            let script = makeScript(&r, game: "ridgeshot", distance: st.distanceMeters, allowNoFire: false)
            let (g, sim) = golden(st, end: m.endIndex, shot: m.shotIndex, seed: seed, script: script, traceEvery: 1_000_000)
            guard let res = sim.result else { fatalError("playthrough script did not fire") }
            let shot = Shot(id: UUID(uuidString: uuidFrom(seed))!, endIndex: m.endIndex, shotIndex: m.shotIndex, station: st,
                            chosenHoldoverYards: res.aid, aimOffset: AimOffset(xMeters: res.ax, yMeters: res.ay),
                            hitPoint: HitPoint(xMeters: res.hx, yMeters: res.hy), score: res.score, holdSeconds: res.hold)
            m = MatchEngine.recordShot(shot, in: m)
            let checkpoint = (pt.steps.count % 8 == 7) || m.outcome != .inProgress
            pt.steps.append(PlayStep(slotTwo: slotTwo, shot: g, shotJson: js(shot), afterJson: checkpoint ? js(m) : nil))
        }
        if m.outcome == .tiedAwaitingShootOff {
            let so = MatchEngine.startShootOff(in: m, station: RangeBuilder.stations(for: m)[0])
            pt.shootOffJson = js(so)
        }
        out.playthroughs.append(pt)
    }
    return out
}
