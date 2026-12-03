// TetherKitDemo — a Tri-Add cross-play host on the command line.
//   swift run TetherKitDemo [relay-base-url]      (default http://localhost:8799)
// Hosts a lobby, prints the invite link, and when a web guest joins sends `start`
// and scores `result` messages using the Rust core (when TriAddFFI is built in).
import Foundation
import TetherKit

enum TriAddMsg: GameMessage {
    case start(seed: String, sub: Bool, total: Int)
    case result(index: Int, total: Int, correct: Bool)
    case unknown(String)

    private enum K: String, CodingKey { case k, seed, sub, total, index, correct }
    init(from d: Decoder) throws {
        let c = try d.container(keyedBy: K.self)
        switch try c.decode(String.self, forKey: .k) {
        case "start": self = .start(seed: try c.decode(String.self, forKey: .seed),
                                    sub: try c.decode(Bool.self, forKey: .sub),
                                    total: try c.decode(Int.self, forKey: .total))
        case "result": self = .result(index: try c.decode(Int.self, forKey: .index),
                                      total: try c.decode(Int.self, forKey: .total),
                                      correct: try c.decode(Bool.self, forKey: .correct))
        case let other: self = .unknown(other)
        }
    }
    func encode(to e: Encoder) throws {
        var c = e.container(keyedBy: K.self)
        switch self {
        case .start(let s, let sub, let t):
            try c.encode("start", forKey: .k); try c.encode(s, forKey: .seed)
            try c.encode(sub, forKey: .sub); try c.encode(t, forKey: .total)
        case .result(let i, let t, let ok):
            try c.encode("result", forKey: .k); try c.encode(i, forKey: .index)
            try c.encode(t, forKey: .total); try c.encode(ok, forKey: .correct)
        case .unknown(let k): try c.encode(k, forKey: .k)
        }
    }
}

#if TRIADD_FFI
import TriAddFFI
/// Thin wrapper over the C ABI (see crates/triadd-ffi). Every call returns JSON.
enum RustTriAdd {
    private static func call(_ f: () -> UnsafeMutablePointer<CChar>?) -> String? {
        guard let p = f() else { return nil }
        defer { triadd_string_free(p) }
        return String(cString: p)
    }
    static func roundJSON(seed: String, subtractive: Bool, index: UInt32) -> String? {
        call { triadd_round_json(seed, subtractive, index) }
    }
    static func submitJSON(seed: String, subtractive: Bool, index: UInt32, x: UInt32, y: UInt32, streak: UInt32) -> String? {
        call { triadd_submit_json(seed, subtractive, index, x, y, streak) }
    }
}
#endif

@main @MainActor
struct Demo {
    static func main() async {
        let base = URL(string: CommandLine.arguments.dropFirst().first ?? "http://localhost:8799")!
        let lobby = Lobby(baseURL: base, displayName: "iOS host")
        guard await lobby.createLobby() != nil, let url = lobby.inviteURL else {
            print("could not create lobby: \(lobby.lastError ?? "?")"); exit(1)
        }
        print("Invite: \(url)\nWaiting for a guest…")
        let ch = lobby.channel(TriAddMsg.self)
        while lobby.peers.count < 2 { try? await Task.sleep(nanoseconds: 200_000_000) }

        let seed = String(UInt64.random(in: 1..<(1 << 52)))
        try? await ch.send(.start(seed: seed, sub: false, total: 10))
        #if TRIADD_FFI
        print("round 0:", RustTriAdd.roundJSON(seed: seed, subtractive: false, index: 0) ?? "nil")
        #else
        print("(TriAddFFI not built: run scripts/build-xcframework.sh to score rounds with the Rust core)")
        #endif
        for await m in ch.incoming {
            print("guest \(m.from):", m.message)
            if case .result(let i, _, _) = m.message, i >= 9 { break }
        }
        await lobby.leave()
    }
}
