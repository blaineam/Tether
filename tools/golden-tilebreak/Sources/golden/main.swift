import Foundation

struct Cell: Codable { let x: Int, y: Int, z: Int }
struct LayoutVec: Codable { let id: String, name: String, mode: String, positions: [[Int]] }
struct ShuffleVec: Codable { let seed: String, n: Int, result: [Int] }
struct RngVec: Codable { let seed: String, u64: [String], units: [Double] }
struct BoardVec: Codable { let layout: String, rules: String, seed: String, ok: Bool, ids: [Int] }
struct SolverVec: Codable {
    let layout: String, rules: String, seed: String
    let free: [Int], pairs: Int, suggest: [Int]?, deadlocked: Bool
}
struct ReshuffleVec: Codable { let layout: String, rules: String, seed: String, removed: [Int], ok: Bool, cells: [[Int]] }
struct ScoreVec: Codable { let combo: Int, seconds: Double, award: Int, multiplier: Double }
struct StepVec: Codable {
    let op: String, id: Int?, now: Int
    let result: String
    let score: Int, combo: Int, bestCombo: Int, matches: Int, remaining: Int
    let selected: Int?, hinted: [Int]?, win: Bool, deadlock: Bool
    let hints: Int, undos: Int, shuffles: Int, lastAward: Int
    let board: [[Int]]?
}
struct GameVec: Codable {
    let layout: String, rules: String, seed: String, style: String
    let initial: [Int]
    let steps: [StepVec]
    let finalBoard: [[Int]]
}
struct Golden: Codable {
    let rng: [RngVec]; let shuffles: [ShuffleVec]
    let standardTiles: [[String]]; let strictTiles: [[String]]
    let layouts: [LayoutVec]; let boards: [BoardVec]; let solver: [SolverVec]
    let reshuffles: [ReshuffleVec]; let scores: [ScoreVec]; let games: [GameVec]
}

let seeds: [UInt64] = [1, 2, 3, 42, 0, UInt64.max, 0xDEADBEEFCAFEF00D, 7_777_777, 123456789012345, 99, 100, 101]
let allLayouts = LayoutCatalog.allLayouts
func rulesList() -> [MatchRules] { [.american, .strict] }

var rngVecs: [RngVec] = []
for s in seeds {
    var a = DRng(seed: s); var b = DRng(seed: s)
    rngVecs.append(RngVec(seed: String(s), u64: (0..<8).map { _ in String(a.next()) }, units: (0..<8).map { _ in b.nextUnit() }))
}
var shuffleVecs: [ShuffleVec] = []
for s in seeds.prefix(6) { for n in [2, 10, 144] {
    var r = DRng(seed: s); var a = Array(0..<n); detShuffle(&a, &r)
    shuffleVecs.append(ShuffleVec(seed: String(s), n: n, result: a))
} }

let layoutVecs = allLayouts.map {
    LayoutVec(id: $0.id.rawValue, name: $0.displayName, mode: $0.mode.rawValue, positions: $0.positions.map { [$0.x, $0.y, $0.z] })
}

var boardVecs: [BoardVec] = [], solverVecs: [SolverVec] = [], reshuffleVecs: [ReshuffleVec] = []
var failures = 0
for layout in allLayouts { for rules in rulesList() { for s in seeds {
    var r = DRng(seed: s)
    guard let board = DetGen.makeBoard(layout, rules, &r) else {
        failures += 1
        boardVecs.append(BoardVec(layout: layout.id.rawValue, rules: rules.rawValue, seed: String(s), ok: false, ids: []))
        continue
    }
    boardVecs.append(BoardVec(layout: layout.id.rawValue, rules: rules.rawValue, seed: String(s), ok: true, ids: boardIds(board)))
    let pairs = DetSolver.availablePairs(board, rules)
    let sug = DetSolver.suggest(board, rules)
    solverVecs.append(SolverVec(layout: layout.id.rawValue, rules: rules.rawValue, seed: String(s),
        free: DetSolver.freeSorted(board).map { $0.tile.id }, pairs: pairs.count,
        suggest: sug.map { [$0.0.tile.id, $0.1.tile.id] }, deadlocked: DetSolver.isDeadlocked(board, rules)))
    // Reshuffle after clearing ~40% of the board with the solver's hints (exercises both passes).
    if s % 4 != 0 || s == 0 {
        var b = board
        let n = b.remainingCount * 2 / 5 / 2
        var removed: [Int] = []
        for _ in 0..<n {
            guard let (p, q) = DetSolver.suggest(b, rules) else { break }
            b.remove(tileId: p.tile.id); b.remove(tileId: q.tile.id)
            removed += [p.tile.id, q.tile.id]
        }
        let ok = DetGen.reshuffle(&b, rules, &r)
        reshuffleVecs.append(ReshuffleVec(layout: layout.id.rawValue, rules: rules.rawValue, seed: String(s),
            removed: removed, ok: ok, cells: boardCells(b)))
    }
} } }
FileHandle.standardError.write(Data("generation failures: \(failures) of \(boardVecs.count)\n".utf8))

var scoreVecs: [ScoreVec] = []
for combo in [0, 1, 2, 3, 5, 10, 17, 18, 19, 20, 21, 40] {
    for sec in [0.0, 0.4, 0.5, 1.5, 2.5, 3.49, 100.0, 199.5, 200.0, 250.0, 1234.567] {
        scoreVecs.append(ScoreVec(combo: combo, seconds: sec, award: ScoreEngine.award(combo: combo, secondsSinceLastMatch: sec),
                                  multiplier: ScoreEngine.multiplier(forCombo: combo)))
    }
}

func step(_ g: DetGame, op: String, id: Int?, now: UInt64, result: String, withBoard: Bool) -> StepVec {
    StepVec(op: op, id: id, now: Int(now), result: result, score: g.score, combo: g.combo, bestCombo: g.bestCombo,
            matches: g.matches, remaining: g.board.remainingCount, selected: g.selected,
            hinted: g.hinted.map { [$0.0, $0.1] }, win: g.win, deadlock: g.deadlock,
            hints: g.hints, undos: g.undos, shuffles: g.shuffles, lastAward: g.lastAward,
            board: withBoard ? boardCells(g.board) : nil)
}

var gameVecs: [GameVec] = []
for layout in allLayouts {
    for (gi, s) in seeds.prefix(5).enumerated() {
        let rules: MatchRules = gi % 3 == 2 ? .strict : .american
        let style = gi % 2 == 0 ? "smart" : "random"
        guard var g = DetGame(seed: s, layout: layout, rules: rules) else { continue }
        var play = DRng(seed: s ^ 0xABCDEF)
        let initial = boardIds(g.board)
        var steps: [StepVec] = []
        var now: UInt64 = 0
        var k = 0
        while steps.count < 600 && !g.win {
            k += 1
            now += UInt64(300 + (k * 37) % 1700)
            if g.deadlock {
                let ok = g.rescue()
                steps.append(step(g, op: "rescue", id: nil, now: now, result: ok ? "ok" : "fail", withBoard: true))
                if !ok {   // couldn't rescue: try undo once, then stop
                    let u = g.undo()
                    steps.append(step(g, op: "undo", id: nil, now: now, result: u ? "ok" : "fail", withBoard: true))
                    if !u { break }
                }
                continue
            }
            if k % 31 == 11 { let ok = g.undo(); steps.append(step(g, op: "undo", id: nil, now: now, result: ok ? "ok" : "fail", withBoard: true)); continue }
            if k % 43 == 7 { let ok = g.hint(); steps.append(step(g, op: "hint", id: nil, now: now, result: ok ? "ok" : "fail", withBoard: false)); continue }
            if k % 59 == 13 { let ok = g.shuffle(); steps.append(step(g, op: "shuffle", id: nil, now: now, result: ok ? "ok" : "fail", withBoard: true)); continue }
            let pairs = DetSolver.availablePairs(g.board, g.rules)
            guard !pairs.isEmpty else { break }
            if k % 9 == 4, let f = DetSolver.freeSorted(g.board).first {
                // a deliberate mis-tap: tap a covered tile if any, else same tile twice
                let covered = g.board.tiles.sorted { posLess($0.key, $1.key) }.first { !g.board.isFree(at: $0.key) }.map { $0.value.id }
                for id in [f.tile.id, covered ?? f.tile.id] {
                    let res = g.tap(id, now)
                    steps.append(step(g, op: "tap", id: id, now: now, result: res, withBoard: false))
                }
                continue
            }
            let pick = style == "smart" ? DetSolver.suggest(g.board, g.rules)! : pairs[play.nextInt(pairs.count)]
            for id in [pick.0.tile.id, pick.1.tile.id] {
                let res = g.tap(id, now)
                steps.append(step(g, op: "tap", id: id, now: now, result: res, withBoard: false))
            }
        }
        gameVecs.append(GameVec(layout: layout.id.rawValue, rules: rules.rawValue, seed: String(s), style: style,
                                initial: initial, steps: steps, finalBoard: boardCells(g.board)))
    }
}

func tileRows(_ t: [Tile]) -> [[String]] { t.map { [String($0.id), $0.suit.rawValue, String($0.rank)] } }
let golden = Golden(rng: rngVecs, shuffles: shuffleVecs, standardTiles: tileRows(TileSet.standard()),
                    strictTiles: tileRows(TileSet.strict()), layouts: layoutVecs, boards: boardVecs, solver: solverVecs,
                    reshuffles: reshuffleVecs, scores: scoreVecs, games: gameVecs)
let enc = JSONEncoder(); enc.outputFormatting = [.sortedKeys]
let out = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "golden.json"
try enc.encode(golden).write(to: URL(fileURLWithPath: out))
print("wrote \(out): \(boardVecs.count) boards, \(reshuffleVecs.count) reshuffles, \(gameVecs.count) games, \(gameVecs.reduce(0) { $0 + $1.steps.count }) steps, \(failures) generation failures")
