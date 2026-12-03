// Swift reference of the Wise Flyer fixed-step integrator. Mirrors
// crates/wiseflyer-core/src/{sim,pipes}.rs operation-for-operation: only + - * /
// on Double (IEEE-exact), no libm, no FMA (explicit temporaries), no CGFloat.
import Foundation

let DT: Double = 1.0 / 60.0
let GRAVITY: Double = 1470.0
let LINEAR_DAMPING: Double = 0.1
let FLAP_VELOCITY: Double = 400.0
let BIRD_W: Double = 26.0
let BIRD_H: Double = 18.0
let BIRD_X: Double = 100.0
let GAP_MULT: Double = 9.0
let MIN_PIPE_MULT: Double = 1.5
let SCROLL_PER_FRAME: Double = 3.0
let PIPE_W: Double = 52.0
let FIRST_PIPE_PADDING: Double = 100.0
let SPACING_RATIO: Double = 0.25
let MIN_SPACING: Double = 100.0
let FLOOR_H: Double = 108.0
let UP_VAR: Double = 0.25
let DOWN_VAR: Double = 0.35

struct SplitMix {
    var state: UInt64
    init(seed: UInt64) { state = seed == 0 ? 0x9E37_79B9_7F4A_7C15 : seed }
    mutating func nextU64() -> UInt64 {
        state = state &+ 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        return z ^ (z >> 31)
    }
    mutating func nextUnit() -> Double { Double(nextU64() >> 11) * (1.0 / 9_007_199_254_740_992.0) }
}

func fnv1a64(_ bytes: [UInt8]) -> UInt64 {
    var h: UInt64 = 0xcbf2_9ce4_8422_2325
    for b in bytes { h ^= UInt64(b); h = h &* 0x0000_0100_0000_01b3 }
    return h
}

struct Config { var width = 390.0; var height = 844.0; var floorH = FLOOR_H }

struct PipeGen {
    var rng: SplitMix
    var lastRatio: Double? = nil
    init(seed: UInt64) { rng = SplitMix(seed: seed) }
    mutating func nextGap(sceneH: Double, floorH: Double, gap: Double, minPipe: Double) -> Double {
        let minY = floorH + minPipe
        let maxY = sceneH - gap - minPipe
        let range = maxY - minY
        if !(range > 0.0) {
            let center = floorH + (sceneH - floorH) / 2.0
            return center - gap / 2.0
        }
        if let prev = lastRatio {
            let lo = max(0.0, prev - DOWN_VAR)
            let hi = min(1.0, prev + UP_VAR)
            let r = hi - lo
            if r > 0.0 {
                let ratio = lo + rng.nextUnit() * r
                lastRatio = ratio
                return minY + ratio * range
            }
            return minY + prev * range
        }
        let ratio = rng.nextUnit()
        lastRatio = ratio
        return minY + ratio * range
    }
}

struct Game {
    var cfg: Config
    var frame: UInt32 = 0
    var started = false
    var dead = false
    var score: UInt32 = 0
    var y: Double
    var vy: Double = 0
    var scroll: Double = 0
    var gen: PipeGen
    var gaps: [Double] = []
    var seed: UInt64

    init(seed: UInt64, cfg: Config = Config()) {
        self.cfg = cfg; self.seed = seed; y = cfg.height / 2.0; gen = PipeGen(seed: seed)
        ensureVisible()
    }
    /// Canonical generation window (see sim.rs `ensure_visible`).
    mutating func ensureVisible() {
        let p = pitch
        let t = (p + scroll - FIRST_PIPE_PADDING) / p
        _ = gapAt(t > 0.0 ? Int(t) : 0)
    }
    var gapSize: Double { BIRD_H * GAP_MULT }
    var minPipe: Double { BIRD_H * MIN_PIPE_MULT }
    var pitch: Double {
        let minGap = cfg.floorH + minPipe
        let maxGap = cfg.height - gapSize - minPipe
        let off = maxGap - minGap
        let spacing = off > 0.0 ? max(off * SPACING_RATIO, MIN_SPACING) : MIN_SPACING
        return PIPE_W + spacing
    }
    func pipeX(_ i: Int) -> Double {
        let x0 = cfg.width + FIRST_PIPE_PADDING + Double(i) * pitch
        return x0 - scroll
    }
    mutating func gapAt(_ i: Int) -> Double {
        while gaps.count <= i { gaps.append(gen.nextGap(sceneH: cfg.height, floorH: cfg.floorH, gap: gapSize, minPipe: minPipe)) }
        return gaps[i]
    }
    mutating func collides() -> Bool {
        let hw = BIRD_W / 2.0, hh = BIRD_H / 2.0
        if y - hh <= cfg.floorH || y + hh >= cfg.height { return true }
        let bl = BIRD_X - hw, br = BIRD_X + hw
        let p = pitch
        let t = (scroll + BIRD_X - hw - cfg.width - FIRST_PIPE_PADDING - PIPE_W) / p
        var i = t > 0.0 ? Int(t) : 0
        while true {
            let x = pipeX(i)
            if x > br { break }
            if x + PIPE_W >= bl {
                let g = gapAt(i)
                let top = g + gapSize
                if y - hh <= g || y + hh >= top { return true }
            }
            i += 1
        }
        return false
    }
    /// Returns bit0 flap, bit1 score, bit2 died.
    @discardableResult
    mutating func step(flap: Bool) -> Int {
        var ev = 0
        if dead { return ev }
        frame += 1
        if flap { started = true; vy = FLAP_VELOCITY; ev |= 1 }
        if !started { return ev }
        let v = vy - GRAVITY * DT
        vy = v / (1.0 + DT * LINEAR_DAMPING)
        y = y + vy * DT
        scroll = scroll + SCROLL_PER_FRAME
        let cx = pipeX(Int(score)) + PIPE_W / 2.0
        if cx < BIRD_X { score += 1; ev |= 2 }
        if collides() { dead = true; ev |= 4 }
        ensureVisible()
        return ev
    }
    func snapshot() -> [UInt8] {
        var b: [UInt8] = []
        func le<T: FixedWidthInteger>(_ v: T) { var x = v.littleEndian; withUnsafeBytes(of: &x) { b.append(contentsOf: $0) } }
        le(frame); b.append(started ? 1 : 0); b.append(dead ? 1 : 0); le(score)
        le(y.bitPattern); le(vy.bitPattern); le(scroll.bitPattern); le(seed); le(gen.rng.state)
        if let r = gen.lastRatio { b.append(1); le(r.bitPattern) } else { b.append(0); le(UInt64(0)) }
        le(UInt32(gaps.count))
        for g in gaps { le(g.bitPattern) }
        return b
    }
    func stateHash() -> UInt64 { fnv1a64(snapshot()) }
}
