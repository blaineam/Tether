import Foundation

// Reference reimplementation of the pure fixed-step shot simulation, written
// to mirror crates/shooter-core line for line (scalar math, explicit operation
// order, no simd, no libm transcendentals). The real ShotEngine cannot be
// replayed bit-for-bit (SystemRandomNumberGenerator sway, wall clock), so
// Gen.swift cross-checks this against the real core: stages/holdSeconds/
// aimAdjust vs the real engine, and hit/score vs the real physics + Scoring.

// ---- deterministic math (same algorithms as crates/shooter-core/src/dmath.rs) ----
let LOG2E = 1.4426950408889634, LN2_HI = 6.93147180369123816490e-01, LN2_LO = 1.90821492927058770002e-10
let INV_FACT: [Double] = [1.0, 1.0, 1.0 / 2.0, 1.0 / 6.0, 1.0 / 24.0, 1.0 / 120.0, 1.0 / 720.0, 1.0 / 5040.0,
                          1.0 / 40320.0, 1.0 / 362880.0, 1.0 / 3628800.0, 1.0 / 39916800.0, 1.0 / 479001600.0, 1.0 / 6227020800.0]
func dexp(_ x: Double) -> Double {
    if x < -700.0 { return 0.0 }
    if x > 700.0 { return Double.infinity }
    let k = (x * LOG2E + 0.5).rounded(.down)
    let r = (x - k * LN2_HI) - k * LN2_LO
    var p = INV_FACT[13]
    var i = 13
    while i > 0 { i -= 1; p = p * r + INV_FACT[i] }
    return p * Double(bitPattern: UInt64(Int64(k) + 1023) << 52)
}
let TWO_OVER_PI = 0.6366197723675814, PIO2_1 = 1.57079632673412561417e+00, PIO2_1T = 6.07710050650619224932e-11
let SIN_C: [Double] = [1.0, -1.0 / 6.0, 1.0 / 120.0, -1.0 / 5040.0, 1.0 / 362880.0, -1.0 / 39916800.0,
                       1.0 / 6227020800.0, -1.0 / 1307674368000.0, 1.0 / 355687428096000.0]
let COS_C: [Double] = [1.0, -1.0 / 2.0, 1.0 / 24.0, -1.0 / 720.0, 1.0 / 40320.0, -1.0 / 3628800.0,
                       1.0 / 479001600.0, -1.0 / 87178291200.0, 1.0 / 20922789888000.0, -1.0 / 6402373705728000.0]
func dsincos(_ x: Double) -> (Double, Double) {
    let k = (x * TWO_OVER_PI + 0.5).rounded(.down)
    let r = (x - k * PIO2_1) - k * PIO2_1T
    let r2 = r * r
    var sp = SIN_C[8]
    var i = 8
    while i > 0 { i -= 1; sp = sp * r2 + SIN_C[i] }
    var cp = COS_C[9]
    var j = 9
    while j > 0 { j -= 1; cp = cp * r2 + COS_C[j] }
    let s = r * sp
    let c = cp
    switch Int64(k) & 3 {
    case 0: return (s, c)
    case 1: return (c, -s)
    case 2: return (-s, -c)
    default: return (-c, s)
    }
}
func windSincos(_ h: Double) -> (Double, Double) {
    let C = 6.123233995736766e-17
    if h == Double.pi / 2 { return (1.0, C) }
    if h == -Double.pi / 2 { return (-1.0, C) }
    return dsincos(h)
}

struct Sm64 {
    var state: UInt64
    init(_ seed: UInt64) { state = seed == 0 ? 0x9E37_79B9_7F4A_7C15 : seed }
    mutating func next() -> UInt64 {
        state = state &+ 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        return z ^ (z >> 31)
    }
    mutating func unit() -> Double { Double(next() >> 11) * (1.0 / 9_007_199_254_740_992.0) }
}

func shotSeed(rangeSeed: UInt64, end: Int, shot: Int, slotTwo: Bool, shotsPerEnd: Int) -> UInt64 {
    let abs = UInt64(end * shotsPerEnd + shot)
    let k = (abs << 1) | (slotTwo ? 1 : 0)
    var r = Sm64(rangeSeed &+ k &* 0xA24B_AED4_963E_E407)
    return r.next()
}
func uuidFrom(_ seed: UInt64) -> String {
    var r = Sm64(seed ^ 0x5555_AAAA_5555_AAAA)
    let hi = (r.next() & 0xFFFF_FFFF_FFFF_0FFF) | 0x0000_0000_0000_4000
    let lo = (r.next() & 0x3FFF_FFFF_FFFF_FFFF) | 0x8000_0000_0000_0000
    func h(_ v: UInt64, _ w: Int) -> String { let s = String(v, radix: 16, uppercase: true); return String(repeating: "0", count: max(0, w - s.count)) + s }
    return "\(h(hi >> 32, 8))-\(h((hi >> 16) & 0xFFFF, 4))-\(h(hi & 0xFFFF, 4))-\(h((lo >> 48) & 0xFFFF, 4))-\(h(lo & 0xFFFF_FFFF_FFFF, 12))"
}

// ---- per-game parameters / physics / scoring ----
struct Params {
    var aimRamp = 0.3, holdToOver: Double, baseSway = 0.012, swayGrowth = 0.040
    var lagFresh: Double, lagSlope: Double, lagMin: Double
    var speed: Double, dragFactor: Double, zeroYards: Double, anchorByDistance: Bool
    static let pinline = Params(holdToOver: 6.0, lagFresh: 4.0, lagSlope: 2.8, lagMin: 1.0, speed: 88.0, dragFactor: 0.30, zeroYards: 40.0, anchorByDistance: false)
    static let ridgeshot = Params(holdToOver: 9.0, lagFresh: 2.5, lagSlope: 1.6, lagMin: 0.7, speed: 800.0, dragFactor: 0.05, zeroYards: 200.0, anchorByDistance: true)
}
let YARD = 0.9144
func refHit(_ p: Params, ax: Double, ay: Double, distance d: Double, heading: Double, speedW: Double) -> (Double, Double) {
    let zeroM = p.zeroYards * YARD
    let coeff = 9.81 / (2.0 * p.speed * p.speed)
    let comp = coeff * d * (zeroM - d)
    let tof = d / p.speed
    let (s, c) = windSincos(heading)
    let lateral = (speedW * s) * p.dragFactor * tof
    let headDrop = max(0.0, speedW * c) * p.dragFactor * 0.25 * tof
    return (ax + lateral, ay + comp - headDrop)
}
func targetDiameter(_ t: String) -> Double {
    switch t {
    case "olympic": return 1.22; case "foamWhitetail": return 0.55; case "foamElk": return 0.80
    case "foamTurkey": return 0.32; case "foamBoar": return 0.60; case "steelPlate": return 0.30
    case "bottleSmall": return 0.07; case "bottleMedium": return 0.10; default: return 0.14
    }
}
func refScore(_ hx: Double, _ hy: Double, target t: String) -> Int {
    let r = (hx * hx + hy * hy).squareRoot()
    switch t {
    case "olympic":
        let w = 0.061
        if r <= w { return 10 }
        if r > 0.610 { return 0 }
        return max(0, 11 - (Int(r / w) + 1))
    case "steelPlate":
        if r <= 0.05 { return 10 }; if r <= 0.10 { return 9 }; if r <= 0.15 { return 8 }; return 0
    case "bottleSmall", "bottleMedium", "bottleLarge":
        if r > targetDiameter(t) / 2 { return 0 }
        return t == "bottleSmall" ? 15 : (t == "bottleMedium" ? 10 : 5)
    default:
        let kz = targetDiameter(t) / 2
        if r <= kz * 0.10 { return 11 }; if r <= kz * 0.22 { return 10 }; if r <= kz * 0.55 { return 8 }; if r <= kz { return 5 }; return 0
    }
}
func nearestHoldover(_ d: Double) -> Int {
    let yards = d / YARD
    var best = 100
    for h in [200, 300, 400, 500, 600, 700, 800] where abs(Double(h) - yards) < abs(Double(best) - yards) { best = h }
    return best
}

enum Stage: String { case idle, raising, holding, fired, overheld }

struct RefResult { var ax = 0.0, ay = 0.0, hx = 0.0, hy = 0.0, score = 0, hold = 0.0, aid = 0 }

final class RefSim {
    let p: Params, game: String, dt: Double
    let distance: Double, heading: Double, windSpeed: Double, target: String
    var stage = Stage.idle
    var aimProgress = 0.0, hold = 0.0
    var sight = (0.0, 0.0), aimAdjust = (0.0, 0.0), aimTarget = (0.0, 0.0)
    var aid = 0
    var vel = (0.0, 0.0), pos = (0.0, 0.0), anchor = (0.0, 0.0)
    var rng: Sm64
    var result: RefResult?

    init(game: String, distance: Double, heading: Double, windSpeed: Double, target: String, seed: UInt64, dt: Double = 1.0 / 60.0) {
        self.game = game; self.p = game == "pinline" ? .pinline : .ridgeshot
        self.distance = distance; self.heading = heading; self.windSpeed = windSpeed; self.target = target
        self.rng = Sm64(seed); self.dt = dt
    }

    /// action: 0 none, 1 begin, 2 release. Returns true once fired.
    @discardableResult
    func step(ax: Double, ay: Double, action: Int, aidYards: Int) -> Bool {
        aimTarget = (ax, ay)
        if aidYards != 0 { aid = aidYards }
        if action == 1 { begin() } else if action == 2 { release() }
        tick()
        return stage == .fired
    }
    func unitDir() -> (Double, Double) {
        while true {
            let x = rng.unit() * 2.0 - 1.0
            let y = rng.unit() * 2.0 - 1.0
            let r2 = x * x + y * y
            if r2 > 1e-4 && r2 <= 1.0 { let r = r2.squareRoot(); return (x / r, y / r) }
        }
    }
    func gaussian() -> Double { var s = 0.0; for _ in 0..<12 { s += rng.unit() }; return s - 6.0 }
    func begin() {
        if stage != .idle { return }
        aimProgress = 0.0; hold = 0.0
        let mag = p.anchorByDistance ? distance * (0.010 + 0.010 * rng.unit()) : 0.04 + 0.04 * rng.unit()
        let (dx, dy) = unitDir()
        anchor = (mag * dx, mag * dy)
        pos = anchor; vel = (0.0, 0.0); sight = pos
        stage = .raising
    }
    func release() {
        switch stage {
        case .holding, .overheld: finalize()
        case .raising: stage = .idle
        default: break
        }
    }
    func tick() {
        switch stage {
        case .idle, .fired: break
        case .raising:
            aimProgress = min(1.0, aimProgress + dt / p.aimRamp)
            if aimProgress >= 1.0 { stage = .holding; hold = 0.0 }
        case .holding:
            hold += dt
            sight = swayStep(hold)
            aimLag()
            if hold >= p.holdToOver { stage = .overheld }
        case .overheld:
            hold += dt
            sight = swayStep(hold)
            aimLag()
            if hold >= p.holdToOver + 1.0 { finalize() }
        }
    }
    func aimLag() {
        let n = hold / p.holdToOver
        let fatigue = n < 1.0 ? n : 1.0 + (n - 1.0) * 2.0
        let stiffness = max(p.lagMin, p.lagFresh - fatigue * p.lagSlope)
        let dx = aimTarget.0 - aimAdjust.0
        let dy = aimTarget.1 - aimAdjust.1
        let k = 1.0 - dexp(-stiffness * dt)
        aimAdjust = (aimAdjust.0 + dx * k, aimAdjust.1 + dy * k)
    }
    func swayStep(_ hold: Double) -> (Double, Double) {
        let n = hold / p.holdToOver
        let fatigue = n < 1.0 ? n : 1.0 + (n - 1.0) * 3.0
        let amplitude = p.baseSway + fatigue * p.swayGrowth * hold
        let stiffness = max(0.3, 2.4 - fatigue * 2.0)
        let damping = 1.0
        let ix = gaussian() * amplitude * 1.5
        let iy = gaussian() * amplitude * 1.5
        let jerkRate = 0.05 + fatigue * 0.45
        let jerkP = 1.0 - dexp(-jerkRate * dt)
        var jx = 0.0, jy = 0.0
        if rng.unit() < jerkP {
            let (dx, dy) = unitDir()
            let m = amplitude * (1.0 + fatigue * 3.0)
            jx = m * dx; jy = m * dy
        }
        let rx = (anchor.0 - pos.0) * stiffness
        let ry = (anchor.1 - pos.1) * stiffness
        let drx = -vel.0 * damping
        let dry = -vel.1 * damping
        vel.0 += (((rx + drx) + ix) + jx) * dt
        vel.1 += (((ry + dry) + iy) + jy) * dt
        pos.0 += vel.0 * dt
        pos.1 += vel.1 * dt
        let maxOff = max(amplitude * 4.0, 0.6)
        let mag = (pos.0 * pos.0 + pos.1 * pos.1).squareRoot()
        if mag > maxOff { pos = (pos.0 / mag * maxOff, pos.1 / mag * maxOff) }
        return pos
    }
    func finalize() {
        let ax = aimAdjust.0 + sight.0, ay = aimAdjust.1 + sight.1
        let defaultAid = game == "pinline" ? 40 : nearestHoldover(distance)
        let a = aid != 0 ? aid : defaultAid
        let (hx, hy) = refHit(p, ax: ax, ay: ay, distance: distance, heading: heading, speedW: windSpeed)
        result = RefResult(ax: ax, ay: ay, hx: hx, hy: hy, score: refScore(hx, hy, target: target), hold: hold, aid: a)
        stage = .fired
    }
}

struct Segment: Codable { var n: Int; var ax: Double; var ay: Double; var action: Int; var aid: Int }

struct TracePoint: Codable { var step: Int; var stage: String; var hold: Double; var sx: Double, sy: Double, mx: Double, my: Double }
struct ShotGolden: Codable {
    var seed: String; var end: Int; var shot: Int; var stationJson: String
    var script: [Segment]
    var trace: [TracePoint]
    var fired: Bool
    var hit: [Double]; var aim: [Double]; var score: Int; var hold: Double; var aid: Int
    var finalStage: String
}

func runRef(_ sim: RefSim, script: [Segment], traceEvery: Int = 20) -> [TracePoint] {
    var trace: [TracePoint] = []
    var stepNo = 0
    outer: for seg in script {
        for i in 0..<seg.n {
            let fired = sim.step(ax: seg.ax, ay: seg.ay, action: i == 0 ? seg.action : 0, aidYards: seg.aid)
            if stepNo % traceEvery == 0 || fired {
                trace.append(TracePoint(step: stepNo, stage: sim.stage.rawValue, hold: sim.hold, sx: sim.sight.0, sy: sim.sight.1, mx: sim.aimAdjust.0, my: sim.aimAdjust.1))
            }
            stepNo += 1
            if fired { break outer }
        }
    }
    return trace
}

struct MatchGolden: Codable { var seed: String; var matchJson: String; var stationsJson: String }
struct PlayStep: Codable { var slotTwo: Bool; var shot: ShotGolden; var shotJson: String; var afterJson: String? }
struct Playthrough: Codable { var initialJson: String; var steps: [PlayStep]; var shootOffJson: String? = nil }
struct GameGolden: Codable {
    var game: String
    var matches: [MatchGolden] = []
    var shots: [ShotGolden] = []
    var playthroughs: [Playthrough] = []
    var engineStepsChecked = 0
}
