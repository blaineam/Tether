import Foundation
import KernCore

// Emits golden vectors from the REAL KernCore. Rust must reproduce them exactly.
// Usage: golden-kern <out.json>
// Days are explicit y/m/d on a UTC Gregorian calendar (no local-time dependence).

var cal = Calendar(identifier: .gregorian)
cal.timeZone = TimeZone(identifier: "UTC")!
func date(_ y: Int, _ m: Int, _ d: Int) -> Date {
    cal.date(from: DateComponents(year: y, month: m, day: d, hour: 12))!
}
func dstr(_ y: Int, _ m: Int, _ d: Int) -> String { String(format: "%04d-%02d-%02d", y, m, d) }

let dict = try WordDictionary()
var root = [String: Any]()

// --- SplitMix + shuffle (Lemire bounded draws) ---
var rngOut = [[String: Any]]()
for seed in [UInt64(1), 42, 0, 0xDEADBEEFCAFEF00D, UInt64.max, 987654321] {
    var r = SplitMix64(seed: seed)
    let u = (0..<6).map { _ in String(r.next()) }
    var shuf = [[Int]]()
    for n in [2, 5, 16, 37, 200] {
        var g = SplitMix64(seed: seed)
        shuf.append(Array(0..<n).shuffled(using: &g))
    }
    rngOut.append(["seed": String(seed), "u64": u, "shuffles": shuf])
}
root["rng"] = rngOut

// --- Seeds (SHA-256) ---
var seedOut = [[String: Any]]()
for (y, m, d) in [(2026, 1, 1), (2026, 12, 2), (2027, 2, 29 - 1), (2000, 2, 29), (1999, 12, 31)] {
    for mode in GameMode.allCases {
        let s = DailySeed.seed(mode: mode, day: date(y, m, d), calendar: cal)
        seedOut.append(["date": dstr(y, m, d), "mode": mode.rawValue, "seed": String(s)])
    }
}
root["seeds"] = seedOut

// --- Dictionary membership / ranks ---
var all = [String]()
dict.enumerateWords(minLength: 3, maxLength: 15) { all.append($0) }
var fnv: UInt64 = 0xCBF29CE484222325
for w in all { for b in w.utf8 { fnv ^= UInt64(b); fnv = fnv &* 0x100000001B3 }; fnv ^= 0x0A; fnv = fnv &* 0x100000001B3 }
var lens = [Int](repeating: 0, count: 16)
for w in all { lens[w.count] += 1 }
var g = SplitMix64(seed: 2026)
var probes = [String]()
for _ in 0..<2500 { probes.append(all[Int(g.next() % UInt64(all.count))]) }
// Mutated non-words (and some accidental words), random strings, edge cases.
for i in 0..<2000 {
    var chars = Array(probes[i % probes.count])
    let k = Int(g.next() % UInt64(chars.count))
    chars[k] = Character(UnicodeScalar(97 + UInt8(g.next() % 26)))
    if g.next() % 3 == 0 { chars.append(Character(UnicodeScalar(97 + UInt8(g.next() % 26)))) }
    probes.append(String(chars))
}
for _ in 0..<500 {
    let n = 2 + Int(g.next() % 8)
    probes.append(String((0..<n).map { _ in Character(UnicodeScalar(97 + UInt8(g.next() % 26))) }))
}
probes += ["", "a", "ab", "cat", "CAT", "Cat", "cats", "kern", "qi", "zzz", "café", "ca t", "xylophones", "the", "you", "and", "aa", "aah", "aahed"]
var dictOut = [[Any]]()
for p in probes { dictOut.append([p, dict.contains(p), dict.commonRank(of: p) ?? -1]) }
root["dict"] = ["count": all.count, "lenCounts": lens, "fnv": String(fnv), "probes": dictOut]

var fl = [[String: Any]]()
for letters in ["retinas", "planet", "oceanic", "garden", "streaming", "qiblas"] {
    fl.append(["letters": letters, "words": dict.words(fromLetters: Array(letters)).sorted()])
}
root["fromLetters"] = fl

// --- Easter + availability ---
var easter = [[Int]]()
for y in 1990...2100 { let e = WorldID.easterSunday(year: y); easter.append([y, e.month, e.day]) }
root["easter"] = easter

// --- Daily boards ---
func jsonPoint(_ p: WheelPuzzle.Placement) -> [String: Any] { ["word": p.word, "row": p.row, "col": p.col, "across": p.across] }
func boardJSON(_ b: Daily.Board) -> [String: Any] {
    var o: [String: Any] = ["mode": b.mode.rawValue, "world": b.world.rawValue,
                            "parPoints": b.parPoints, "parWords": b.parWords]
    if let w = b.wheel {
        o["wheel"] = ["wheelLetters": String(w.wheelLetters), "placements": w.placements.map(jsonPoint),
                      "bonusWords": w.bonusWords.sorted(), "parPoints": w.parPoints, "parWords": w.parWords,
                      "rows": w.rows, "cols": w.cols,
                      "starters": w.starters.map { ["row": $0.row, "col": $0.col, "letter": String($0.letter)] as [String: Any] }] as [String: Any]
    }
    if let s = b.search {
        o["search"] = ["size": s.size, "letters": String(s.letters),
                       "placements": s.placements.map { ["word": $0.word, "row": $0.row, "col": $0.col, "dr": $0.dr, "dc": $0.dc] as [String: Any] },
                       "parPoints": s.parPoints, "parWords": s.parWords] as [String: Any]
    }
    if let c = b.chain {
        o["chain"] = ["size": c.size, "letters": String(c.letters), "allWords": c.allWords.sorted(),
                      "parPoints": c.parPoints, "parWords": c.parWords] as [String: Any]
    }
    return o
}

// 400 consecutive days from 2026-01-01, plus calendar edge cases.
var days = [(Int, Int, Int)]()
var c = date(2026, 1, 1)
for _ in 0..<400 {
    let k = cal.dateComponents([.year, .month, .day], from: c)
    days.append((k.year!, k.month!, k.day!))
    c = cal.date(byAdding: .day, value: 1, to: c)!
}
days += [(2028, 2, 29), (2030, 4, 21), (2038, 12, 31), (2024, 3, 31), (2025, 4, 20)]
var dailies = [[String: Any]]()
for (y, m, d) in days {
    let day = date(y, m, d)
    let world = WorldID.ofDay(day, calendar: cal)
    let avail = WorldID.available(on: day, calendar: cal).map(\.rawValue)
    var boards = [String: Any]()
    for mode in GameMode.allCases {
        boards[mode.rawValue] = boardJSON(Daily.board(mode: mode, day: day, dictionary: dict, calendar: cal))
    }
    dailies.append(["date": dstr(y, m, d), "y": y, "m": m, "d": d, "world": world.rawValue,
                    "available": avail, "boards": boards])
}
root["dailies"] = dailies

// --- Free boards: every world × seeds, with and without `recent` ---
var free = [[String: Any]]()
for world in WorldID.allCases {
    for seed in [UInt64(7), 0xABCDEF0123456789, 31337] {
        for mode in [GameMode.wheel, .search] {
            let b = Daily.freeBoard(mode: mode, world: world, seed: seed, dictionary: dict)
            let recent = Daily.shownWords(b)
            let b2 = Daily.freeBoard(mode: mode, world: world, seed: seed &+ 1, dictionary: dict, avoiding: recent)
            free.append(["world": world.rawValue, "seed": String(seed), "mode": mode.rawValue,
                         "recent": recent.sorted(), "board": boardJSON(b),
                         "nextSeed": String(seed &+ 1), "next": boardJSON(b2)])
        }
    }
}
root["free"] = free

// --- Chain explicit boards (solver, par, hint paths) ---
var chains = [[String: Any]]()
for letters in ["retinasdplanteco", "qusiaeronstlcmhy", "abcdefghijklmnop", "tseaiolnrdgumhwy"] {
    let ch = Array(letters)
    let p = ChainPuzzle(size: 4, letters: ch, dictionary: dict)
    let sample = p.allWords.sorted().prefix(25)
    chains.append(["letters": letters, "allWords": p.allWords.sorted(), "parPoints": p.parPoints, "parWords": p.parWords,
                   "paths": sample.map { ["word": $0, "path": p.path(for: $0) ?? []] as [String: Any] }])
}
root["chains"] = chains

// --- Scoring ---
var sc = [[String: Any]]()
for earned in [0, 1, 7, 20, 49, 50, 120] {
    for par in [0, 11, 49] {
        for pw in [0, 7, 43] {
            for el in [0.0, 10.5, 30.0, 144.0, 500.0, 1234.5, -3.0] {
                sc.append(["earned": earned, "par": par, "parWords": pw, "elapsed": el,
                           "score": Scoring.score(earnedPoints: earned, parPoints: par, parWords: pw, elapsed: el)])
            }
        }
    }
}
root["scoring"] = ["points": (0...12).map { Scoring.points(forLength: $0) },
                   "parTime": [-2, 0, 1, 7, 43].map { ["words": $0, "t": Scoring.parTime(forParWords: $0)] as [String: Any] },
                   "scores": sc]

// --- PlayClock script ---
let t0 = Date(timeIntervalSinceReferenceDate: 1000)
func t(_ s: Double) -> Date { t0.addingTimeInterval(s) }
var clk = PlayClock(startedAt: t0)
var clockLog = [[String: Any]]()
func log(_ op: String, _ at: Double) {
    clockLog.append(["op": op, "at": at, "elapsed": clk.elapsed(at: t(at)), "running": clk.isRunning,
                     "paused": clk.isPaused, "stopped": clk.isStopped, "played": clk.played])
}
log("start", 0)
clk.pause(for: .player, at: t(5)); log("pause_player", 5)
log("peek", 50)
clk.pause(for: .away, at: t(60)); log("pause_away", 60)
clk.resume(from: .player, at: t(70)); log("resume_player", 70)
clk.resume(from: .away, at: t(80)); log("resume_away", 80)
log("peek", 100)
log("backwards", 79)
clk.stop(at: t(120)); log("stop", 120)
clk.resume(from: .away, at: t(130)); log("resume_after_stop", 130)
log("peek", 200)
root["clock"] = clockLog

let data = try JSONSerialization.data(withJSONObject: root, options: [.sortedKeys])
try data.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
print("wrote \(data.count) bytes; dailies=\(dailies.count) dictWords=\(all.count)")
