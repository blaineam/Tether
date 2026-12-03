import Foundation
import ZapCore

// Emits golden vectors from the REAL ZapCore. Rust (zap-core) and WASM must reproduce them exactly.
// usage: golden <packsDir> <out.json>
let packsDir = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let outPath = CommandLine.arguments[2]
let enc = JSONEncoder(); enc.outputFormatting = [.sortedKeys]
func jsonString<T: Encodable>(_ v: T) -> String { String(data: try! enc.encode(v), encoding: .utf8)! }
func jsonValue<T: Encodable>(_ v: T) -> Any { try! JSONSerialization.jsonObject(with: try! enc.encode(v), options: [.fragmentsAllowed]) }

let seeds: [UInt64] = [1, 42, 0, 0xDEADBEEFCAFEF00D, UInt64.max, 7_777_777, 123456789012345]

// --- RNG / shuffle / stableSeed ---
var rng: [[String: Any]] = []
for s in seeds {
    var r = SeededRNG(seed: s)
    let u = (0..<6).map { _ in String(r.next()) }
    var r2 = SeededRNG(seed: s)
    let sh = Array(0..<10).seededShuffled(using: &r2)
    rng.append(["seed": String(s), "u64": u, "shuffle10": sh])
}
let uuids = ["55B8C6EE-05C6-5AA6-90AC-4BE7BCDE42A4", "00000000-0000-0000-0000-000000000000", "FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF", "11111111-2222-3333-4444-555555555555"]
let stable = uuids.map { ["uuid": $0, "seed": String(UUID(uuidString: $0)!.stableSeed64)] }

// --- scoring ---
var scoring: [[String: Any]] = []
for d in Difficulty.allCases {
    for secs in [0.0, 0.01, 0.5, 1.0, 2.25, 3.3, 7.5, 7.4999, 14.99, 15.0, 20.0, -1.0] {
        for c in [true, false] {
            scoring.append(["d": d.rawValue, "secs": secs, "correct": c,
                            "points": Scoring.points(correct: c, difficulty: d, secondsTaken: secs)])
        }
    }
}

// --- card grids ---
var grids: [[String: Any]] = []
for s in seeds {
    let g = CardGrid(seed: s)
    var outcomes: [[String: Any]] = []
    let flipSets: [[Int]] = [[], [0], [0,1,2,3,4,5,6,7,8], [8,7,6,5,4,3,2,1,0], [4,4,4], [-1, 99, 2], [1,3,5,7]]
    for f in flipSets {
        let o = g.outcome(drawn: f)
        outcomes.append(["slots": f, "pot": o.pot, "streak": o.streak, "busted": o.busted, "cleared": o.cleared])
    }
    grids.append(["seed": String(s), "cards": jsonValue(g.cards), "outcomes": outcomes])
}
var gridSeeds: [[String: Any]] = []
for s in seeds { for r in [0, 1, 2, 6, 9, 100] { gridSeeds.append(["range": String(s), "round": r, "seed": String(Match.gridSeed(rangeSeed: s, round: r))]) } }

// --- content: real bank from the shipped packs ---
let emptyCache = FileManager.default.temporaryDirectory.appendingPathComponent("zap-golden-cache-\(UUID().uuidString)")
func bank(_ langs: [String]) -> QuestionBank {
    ContentStore.offlineBank(bundledPacksDirectory: packsDir, cacheDirectory: emptyCache, preferredLanguages: langs)
}
let langSets: [[String]] = [["en"], ["de"], ["ja"], ["zh-Hans"], ["pt-BR"], ["fr-CA", "ko"], ["zh-TW"], ["sv"]]
var banks: [[String: Any]] = []
var orders: [[String: Any]] = []
for langs in langSets {
    let b = bank(langs)
    banks.append(["langs": langs,
                  "categories": b.categories.map { ["id": $0.id, "title": $0.title, "count": b.questions(in: $0.id).count] as [String: Any] }])
    let cats = langs == ["en"] ? b.categories.map(\.id) : ["general", "science", "bible", "math"]
    for cat in cats {
        for s in (langs == ["en"] ? [seeds[1], seeds[3]] : [seeds[1], seeds[4]]) {
            let qs = b.matchQuestions(categoryID: cat, seed: s, count: 12)
            let ids = b.questionOrder(categoryID: cat, seed: s).prefix(60).map { $0.id.uuidString }
            orders.append(["langs": langs, "cat": cat, "seed": String(s), "orderIDs": ids, "questions": jsonValue(qs)])
        }
    }
}
// Wrap case: tiny request count larger than pool is covered by count > pool in a small category.
let benb = bank(["en"])
let smallest = benb.categories.min { benb.questions(in: $0.id).count < benb.questions(in: $1.id).count }!
let wrapN = benb.questions(in: smallest.id).count + 5
let wrap: [String: Any] = ["cat": smallest.id, "seed": String(seeds[1]), "count": wrapN,
                           "ids": benb.matchQuestions(categoryID: smallest.id, seed: seeds[1], count: wrapN).map { $0.id.uuidString }]

// --- question answer shuffles on synthetic questions (incl. duplicate answer strings, 2-answer) ---
var shuffles: [[String: Any]] = []
let synth: [Question] = [
    Question(id: UUID(uuidString: "AAAAAAAA-0000-0000-0000-000000000001")!, categoryID: "x", prompt: "p", answers: ["a", "b", "c", "d"], correctIndex: 2, difficulty: .hard),
    Question(id: UUID(uuidString: "AAAAAAAA-0000-0000-0000-000000000002")!, categoryID: "x", prompt: "p", answers: ["same", "same", "same", "x"], correctIndex: 1, difficulty: .easy),
    Question(id: UUID(uuidString: "AAAAAAAA-0000-0000-0000-000000000003")!, categoryID: "x", prompt: "p", answers: ["True", "False"], correctIndex: 0, difficulty: .medium),
]
for q in synth { for s in seeds { shuffles.append(["q": jsonValue(q), "seed": String(s), "out": jsonValue(q.shufflingAnswers(seed: s))]) } }

// --- sessions: replay answers through GameSession ---
struct Script { let cat: String; let langs: [String]; let seed: UInt64; let rounds: Int; let answers: [(Int, Double)] }
let scripts: [Script] = [
    Script(cat: "general", langs: ["en"], seed: 42, rounds: 4, answers: [(0, 1.5), (1, 3.0), (2, 0.2), (3, 14.0), (0, 8.8), (-1, 15.0), (1, 2.0), (2, 4.4)]),
    Script(cat: "science", langs: ["de"], seed: 0xDEADBEEFCAFEF00D, rounds: 3, answers: [(0, 0.1), (0, 0.1), (1, 0.1), (1, 0.1), (2, 6.0), (3, 12.0)]),
    Script(cat: "math", langs: ["en"], seed: UInt64.max, rounds: 2, answers: [(0, 5.0), (-1, 15.0), (0, 5.0), (-1, 15.0)]),
]
var sessions: [[String: Any]] = []
let fixedID = UUID(uuidString: "11111111-2222-3333-4444-555555555555")!
for sc in scripts {
    let b = bank(sc.langs)
    let m = Match(id: fixedID, categoryID: sc.cat, totalRounds: sc.rounds,
                  player1: Player(id: "p1", displayName: "A", colorHex: "FFD400"),
                  player2: Player(id: "p2", displayName: "B", colorHex: "1FB6FF"), rangeSeed: sc.seed)
    var gs = GameSession(match: m, bank: b)
    var steps: [[String: Any]] = []
    for (idx, secs) in sc.answers {
        guard gs.submit(answerIndex: idx, secondsTaken: secs) != nil else { break }
        steps.append(["match": jsonValue(gs.match)])
    }
    sessions.append(["cat": sc.cat, "langs": sc.langs, "seed": String(sc.seed), "rounds": sc.rounds,
                     "answers": sc.answers.map { [$0.0, $0.1] as [Any] }, "steps": steps,
                     "final": jsonValue(gs.match), "complete": gs.isComplete])
}

// --- realtime messages (Swift encoding is authoritative) ---
let msgs: [RealtimeMessage] = [
    .config(categoryID: "general", seed: 1, totalRounds: 7),
    .config(categoryID: "bible", seed: UInt64.max, totalRounds: 10),
    .answer(round: 3, correct: true, points: 240, seconds: 1.75),
    .answer(round: 0, correct: false, points: 0, seconds: 15.0),
    .flip(round: 2, slot: 8),
    .draw(round: 4, slots: [0, 4, 8], busted: false, pot: 6),
    .draw(round: 5, slots: [], busted: true, pot: 0),
    .rematch,
    .hello(name: "Ünï Cödé 🎉", category: "science", chose: true),
]
let messages: [[String: Any]] = msgs.map { ["json": String(data: $0.encoded(), encoding: .utf8)!] }

// --- race verdict / host / category (RealtimeGameViewModel statics are app-side; mirrored from source text) ---
// Not callable from ZapCore (lives in the app target), so these vectors are authored from the Swift source's documented rules in Rust tests.

let out: [String: Any] = ["rng": rng, "stable": stable, "scoring": scoring, "grids": grids, "gridSeeds": gridSeeds,
                          "banks": banks, "orders": orders, "wrap": wrap, "shuffles": shuffles,
                          "sessions": sessions, "messages": messages,
                          "matchSample": jsonString(Match(id: fixedID, categoryID: "general", totalRounds: 7,
                              player1: .localGuest, player2: .localChallenger, rangeSeed: UInt64.max))]
let data = try JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])
FileManager.default.createFile(atPath: outPath, contents: data)
print("wrote \(data.count) bytes")
