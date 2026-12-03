import Foundation

// Clock-free transcription of GameState (app: @MainActor/@Observable/Date).
struct DetGame {
    var board: Board
    let rules: MatchRules
    var rng: DRng
    var selected: Int?
    var hinted: (Int, Int)?
    var score = 0, combo = 0, bestCombo = 0, matches = 0
    var undos = 0, hints = 0, shuffles = 0, lastAward = 0
    var win = false, deadlock = false
    var lastMatchMs: UInt64 = 0
    enum Move { case match(PlacedTile, PlacedTile, Int), hint, shuffle }
    var history: [Move] = []

    init?(seed: UInt64, layout: Layout, rules: MatchRules) {
        var r = DRng(seed: seed)
        guard let b = DetGen.makeBoard(layout, rules, &r) else { return nil }
        board = b; self.rules = rules; rng = r
    }

    mutating func tap(_ id: Int, _ nowMs: UInt64) -> String {
        if win || deadlock { return "ignored" }
        hinted = nil
        guard let placed = board.placedTiles.first(where: { $0.tile.id == id }) else { return "ignored" }
        if !board.isFree(at: placed.position) {
            if selected != nil { combo = 0 }
            return "ignored"
        }
        if let firstId = selected {
            if firstId == id { selected = nil; return "deselected" }
            guard let first = board.placedTiles.first(where: { $0.tile.id == firstId }) else { selected = id; return "selected" }
            if rules.matches(first.tile, placed.tile) { applyMatch(first, placed, nowMs); return "matched" }
            combo = 0; selected = id; return "invalid"
        }
        selected = id; return "selected"
    }

    mutating func applyMatch(_ a: PlacedTile, _ b: PlacedTile, _ nowMs: UInt64) {
        board.remove(tileId: a.tile.id); board.remove(tileId: b.tile.id)
        selected = nil; combo += 1; bestCombo = max(bestCombo, combo); matches += 1
        let since = nowMs >= lastMatchMs ? Double(nowMs - lastMatchMs) / 1000.0 : 0
        let award = ScoreEngine.award(combo: combo, secondsSinceLastMatch: since)
        score += award; lastAward = award; lastMatchMs = nowMs
        history.append(.match(a, b, award))
        if board.isClear { win = true } else { deadlock = DetSolver.isDeadlocked(board, rules) }
    }

    mutating func hint() -> Bool {
        if win || deadlock { return false }
        guard let (a, b) = DetSolver.suggest(board, rules) else { return false }
        score = max(0, score - ScoreEngine.hintPenalty); hints += 1
        hinted = (a.tile.id, b.tile.id); history.append(.hint); return true
    }

    mutating func shuffle() -> Bool {
        if win || deadlock { return false }
        _ = DetGen.reshuffle(&board, rules, &rng)
        score = max(0, score - ScoreEngine.shufflePenalty); shuffles += 1
        selected = nil; hinted = nil; history.append(.shuffle)
        deadlock = DetSolver.isDeadlocked(board, rules); return true
    }

    mutating func rescue() -> Bool {
        guard deadlock, !win else { return false }
        var rescued: Board?
        for _ in 0..<3 {
            var probe = board
            _ = DetGen.reshuffle(&probe, rules, &rng)
            if !DetSolver.isDeadlocked(probe, rules) { rescued = probe; break }
        }
        guard let r = rescued else { return false }
        board = r
        score = max(0, score - ScoreEngine.shufflePenalty); shuffles += 1
        selected = nil; hinted = nil; history.append(.shuffle); deadlock = false; return true
    }

    mutating func undo() -> Bool {
        guard !history.isEmpty, !win else { return false }
        switch history.removeLast() {
        case .match(let a, let b, let award):
            board.restore(a); board.restore(b)
            matches = max(0, matches - 1); score = max(0, score - award)
        case .hint, .shuffle: break
        }
        score = max(0, score - ScoreEngine.undoPenalty); undos += 1
        combo = 0; selected = nil; hinted = nil; deadlock = false; return true
    }
}
