// Usage: wfref <out.json>
// Emits golden trajectories for crates/wiseflyer-core/tests/golden.json.
import Foundation

struct Case { var name: String; var seed: UInt64; var cfg: Config; var mode: String; var maxFrames: Int }

/// Scripted input generators. The scripts are recorded, then replayed by Rust/WASM.
func inputFor(mode: String, game: inout Game, frame: Int, noise: inout SplitMix) -> Bool {
    switch mode {
    case "single": return frame == 1
    case "periodic": return frame % 25 == 1
    default: // autopilot aiming below the next gap's centre, with occasional mistakes
        if !game.started { return frame == 1 }
        // next pipe whose right edge is still ahead of the bird's left
        var probe = game  // gap lookups mutate lazily-generated state: use a copy
        var i = 0
        while game.pipeX(i) + PIPE_W < BIRD_X - BIRD_W / 2.0 { i += 1 }
        let g = probe.gapAt(i)
        let target = g + game.gapSize / 2.0 - 24.0
        var f = game.y < target && game.vy < 120.0
        if mode == "noisy" && noise.nextUnit() < 0.05 { f = !f }
        return f
    }
}

func bits(_ d: Double) -> String { String(d.bitPattern) }

var cases: [Case] = [
    Case(name: "auto-1", seed: 1, cfg: Config(), mode: "auto", maxFrames: 3000),
    Case(name: "auto-42", seed: 42, cfg: Config(), mode: "auto", maxFrames: 3000),
    Case(name: "auto-big-seed", seed: 0xDEADBEEFCAFEF00D, cfg: Config(), mode: "auto", maxFrames: 3000),
    Case(name: "noisy-777", seed: 777, cfg: Config(), mode: "noisy", maxFrames: 3000),
    Case(name: "noisy-small-screen", seed: 987654321987654321, cfg: Config(width: 360, height: 640, floorH: FLOOR_H), mode: "noisy", maxFrames: 3000),
    Case(name: "periodic-9", seed: 9, cfg: Config(), mode: "periodic", maxFrames: 3000),
    Case(name: "single-flap", seed: 5, cfg: Config(), mode: "single", maxFrames: 600),
    Case(name: "zero-seed", seed: 0, cfg: Config(), mode: "auto", maxFrames: 1500),
]

var out: [[String: Any]] = []
for c in cases {
    var g = Game(seed: c.seed, cfg: c.cfg)
    var noise = SplitMix(seed: c.seed &+ 12345)
    var inputs: [Int] = []   // frames (1-based) on which flap was pressed
    var frames: [[String]] = []
    var f = 1
    while f <= c.maxFrames {
        let flap = inputFor(mode: c.mode, game: &g, frame: f, noise: &noise)
        if flap { inputs.append(f) }
        let ev = g.step(flap: flap)
        // [frame, yBits, vyBits, scrollBits, score, flags(started|dead<<1), hash, events]
        frames.append([String(g.frame), bits(g.y), bits(g.vy), bits(g.scroll), String(g.score),
                       String((g.started ? 1 : 0) | (g.dead ? 2 : 0)), String(g.stateHash()), String(ev)])
        if g.dead { break }
        f += 1
    }
    // gap table for the config/seed
    var gg = Game(seed: c.seed, cfg: c.cfg)
    let gapBits = (0..<40).map { bits(gg.gapAt($0)) }
    // snapshot at final state
    let snap = g.snapshot().map { String(format: "%02x", $0) }.joined()
    out.append(["name": c.name, "seed": String(c.seed), "width": c.cfg.width, "height": c.cfg.height,
                "floorH": c.cfg.floorH, "inputs": inputs, "frames": frames, "gaps": gapBits,
                "finalSnapshot": snap, "pitchBits": bits(g.pitch)])
    print(c.name, "frames", frames.count, "score", g.score, "dead", g.dead)
}

// ---- model fixtures from the REAL Codable types ----
let ghost = GhostReplayData(finalScore: 7, deathTimestamp: 12.5, snapshots: [
    GhostSnapshot(timestampMs: 0, yPosition: 16000, didTap: true),
    GhostSnapshot(timestampMs: 66, yPosition: 17020, didTap: false),
    GhostSnapshot(timestampMs: 133, yPosition: -300, didTap: false)])
let t0 = Date(timeIntervalSinceReferenceDate: 750_000_000.5)
var m = PortableAttackMatch(matchID: "11111111-2222-3333-4444-555555555555", createdAt: t0,
    player1: PortablePlayer(playerID: "gc:A", displayName: "Ann", letters: [.A1, .T1]),
    player2: PortablePlayer(playerID: "gc:B", displayName: "Bo", letters: []),
    rounds: [PortableRound(roundNumber: 1, seed: 18446744073709551615, attempts: [
        PortableAttempt(playerID: "gc:A", score: 7, ghostData: ghost, timestamp: t0, isComplete: true),
        PortableAttempt(playerID: "gc:B", score: 3, ghostData: nil, timestamp: t0, isComplete: true)], scoreToBeat: 7)],
    status: .active, currentTurnPlayerID: "gc:A")
m.assignLetter(to: "gc:B")
let enc = JSONEncoder(); enc.outputFormatting = [.sortedKeys]
let matchJSON = String(data: try! enc.encode(m), encoding: .utf8)!
let ghostJSON = String(data: try! enc.encode(ghost), encoding: .utf8)!

let doc: [String: Any] = ["cases": out, "matchJSON": matchJSON, "ghostJSON": ghostJSON,
    "loser": m.rounds[0].loserPlayerID() ?? "", "valid": m.validate()]
let data = try! JSONSerialization.data(withJSONObject: doc, options: [.sortedKeys])
let path = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "golden.json"
try! data.write(to: URL(fileURLWithPath: path))
print("wrote", path, data.count, "bytes")
