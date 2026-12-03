import Foundation

// Seeded, canonical-order twins of the Tilebreak pieces that are not
// reproducible in the app (global RNG, Dictionary/Set order). Algorithms and
// RNG call order are 1:1 with the Rust port in crates/tilebreak-core.

struct DRng {
    var state: UInt64
    init(seed: UInt64) { state = seed == 0 ? 0x9E37_79B9_7F4A_7C15 : seed }
    mutating func next() -> UInt64 {
        state &+= 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        return z ^ (z >> 31)
    }
    mutating func nextUnit() -> Double { Double(next() >> 11) * (1.0 / 9_007_199_254_740_992.0) }
    mutating func nextInt(_ n: Int) -> Int { Int(nextUnit() * Double(n)) }
}

func detShuffle<T>(_ a: inout [T], _ r: inout DRng) {
    guard a.count >= 2 else { return }
    for i in stride(from: a.count - 1, through: 1, by: -1) {
        let j = r.nextInt(i + 1)
        a.swapAt(i, j)
    }
}

func posLess(_ a: Position, _ b: Position) -> Bool {
    if a.z != b.z { return a.z < b.z }
    if a.y != b.y { return a.y < b.y }
    return a.x < b.x
}

func boardIds(_ b: Board) -> [Int] { b.tiles.sorted { posLess($0.key, $1.key) }.map { $0.value.id } }
func boardCells(_ b: Board) -> [[Int]] {
    b.tiles.sorted { posLess($0.key, $1.key) }.map { [$0.key.x, $0.key.y, $0.key.z, $0.value.id] }
}

enum DetGen {
    static func isFree(_ p: Position, in occupied: Set<Position>) -> Bool {
        for dx in -1...1 { for dy in -1...1 {
            if occupied.contains(Position(x: p.x + dx, y: p.y + dy, z: p.z + 1)) { return false }
        } }
        let l = (-1...1).contains { occupied.contains(Position(x: p.x - 2, y: p.y + $0, z: p.z)) }
        let r = (-1...1).contains { occupied.contains(Position(x: p.x + 2, y: p.y + $0, z: p.z)) }
        return !l || !r
    }

    static func findRemovalOrder(_ positions: Set<Position>, _ r: inout DRng) -> [(Position, Position)]? {
        var occ = positions
        var out: [(Position, Position)] = []
        while occ.count >= 2 {
            var free = occ.filter { isFree($0, in: occ) }.sorted(by: posLess)
            guard free.count >= 2 else { return nil }
            detShuffle(&free, &r)
            let pair = (free[0], free[1])
            out.append(pair); occ.remove(pair.0); occ.remove(pair.1)
        }
        return occ.isEmpty ? out : nil
    }

    static func key(_ t: Tile, _ rules: MatchRules) -> String { rules == .american ? t.matchKey : t.identityKey }

    static func pairGroups(_ tiles: [Tile], _ rules: MatchRules, _ r: inout DRng) -> [(Tile, Tile)] {
        let groups = Dictionary(grouping: tiles) { key($0, rules) }.sorted { $0.key < $1.key }
        var pairs: [(Tile, Tile)] = []
        for (_, g0) in groups {
            var g = g0
            detShuffle(&g, &r)
            while g.count >= 2 { let a = g.removeLast(); let b = g.removeLast(); pairs.append((a, b)) }
        }
        return pairs
    }

    static func tryGenerate(_ layout: Layout, _ rules: MatchRules, _ r: inout DRng) -> Board? {
        guard let order = findRemovalOrder(Set(layout.positions), &r), order.count * 2 == layout.positions.count
        else { return nil }
        let pool = rules == .strict ? TileSet.strict() : TileSet.standard()
        var pairs = pairGroups(pool, rules, &r)
        guard pairs.count >= order.count else { return nil }
        detShuffle(&pairs, &r)
        var tiles: [Position: Tile] = [:]
        for (i, pp) in order.enumerated() { tiles[pp.0] = pairs[i].0; tiles[pp.1] = pairs[i].1 }
        return Board(layout: layout, tiles: tiles)
    }

    static func makeBoard(_ layout: Layout, _ rules: MatchRules, _ r: inout DRng) -> Board? {
        for _ in 0..<8 { if let b = tryGenerate(layout, rules, &r) { return b } }
        return nil
    }

    static func deal(_ tiles: [Tile], _ order: [(Position, Position)], _ board: inout Board,
                     _ rules: MatchRules, _ r: inout DRng) -> Bool {
        var pairs = pairGroups(tiles, rules, &r)
        guard pairs.count == order.count else { return false }
        detShuffle(&pairs, &r)
        var nt: [Position: Tile] = [:]
        for (i, pp) in order.enumerated() { nt[pp.0] = pairs[i].0; nt[pp.1] = pairs[i].1 }
        board.replaceTiles(nt)
        return true
    }

    static func reshuffle(_ board: inout Board, _ rules: MatchRules, _ r: inout DRng) -> Bool {
        let positions = Set(board.tiles.keys)
        let current = board.tiles.sorted { posLess($0.key, $1.key) }.map { $0.value }
        for _ in 0..<8 {
            guard let order = findRemovalOrder(positions, &r), order.count * 2 == positions.count else { continue }
            if deal(current, order, &board, rules, &r) { return true }
        }
        let count = positions.count
        for _ in 0..<8 {
            guard count % 2 == 0, count > 0, count <= board.layout.positions.count else { continue }
            guard let full = findRemovalOrder(Set(board.layout.positions), &r),
                  full.count * 2 == board.layout.positions.count else { continue }
            if deal(current, Array(full.suffix(count / 2)), &board, rules, &r) { return true }
        }
        return false
    }
}

enum DetSolver {
    static func freeSorted(_ b: Board) -> [PlacedTile] { b.freeTiles().sorted { posLess($0.position, $1.position) } }

    static func availablePairs(_ b: Board, _ rules: MatchRules) -> [(PlacedTile, PlacedTile)] {
        let free = freeSorted(b)
        var out: [(PlacedTile, PlacedTile)] = []
        for i in 0..<free.count { for j in (i + 1)..<free.count where rules.matches(free[i].tile, free[j].tile) {
            out.append((free[i], free[j]))
        } }
        return out
    }

    static func isDeadlocked(_ b: Board, _ rules: MatchRules) -> Bool { availablePairs(b, rules).isEmpty }

    static func score(_ pair: (PlacedTile, PlacedTile), _ b: Board) -> Int {
        let stack = pair.0.position.z + pair.1.position.z
        var probe = b
        probe.remove(tileId: pair.0.tile.id); probe.remove(tileId: pair.1.tile.id)
        return stack * 10 + (probe.freeTiles().count - b.freeTiles().count + 2)
    }

    static func suggest(_ b: Board, _ rules: MatchRules) -> (PlacedTile, PlacedTile)? {
        let pairs = availablePairs(b, rules)
        guard !pairs.isEmpty else { return nil }
        return pairs.max { score($0, b) < score($1, b) }   // the app's own stdlib call
    }
}
