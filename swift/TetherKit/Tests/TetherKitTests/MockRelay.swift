import Foundation
@testable import TetherKit

/// In-process stand-in for the relay Durable Object (same wire protocol).
final class MockRelay: Transport, @unchecked Sendable {
    final class Conn: TransportConnection, @unchecked Sendable {
        let incoming: AsyncStream<String>
        let cont: AsyncStream<String>.Continuation
        let id: Int
        weak var room: MockRelay?
        var pings = 0
        var pingFails = false
        init(id: Int, room: MockRelay) {
            self.id = id; self.room = room
            var c: AsyncStream<String>.Continuation!
            incoming = AsyncStream(bufferingPolicy: .unbounded) { c = $0 }
            cont = c
        }
        func send(_ text: String) async throws { room?.receive(text, from: self) }
        func ping() async throws {
            pings += 1
            if pingFails { throw TetherError.closed }
        }
        func close() { room?.drop(self) }
    }

    private let lock = NSLock()
    private(set) var conns: [Conn] = []
    private(set) var names: [Int: String] = [:]
    var opens = 0
    var failNextOpens = 0
    var capacity = 8
    private(set) var lastURL: URL?

    func open(_ endpoint: URL) async throws -> TransportConnection { try openSync(endpoint) }

    private func openSync(_ endpoint: URL) throws -> TransportConnection {
        lock.lock(); defer { lock.unlock() }
        opens += 1; lastURL = endpoint
        if failNextOpens > 0 { failNextOpens -= 1; throw TetherError.closed }
        if conns.count >= capacity { throw TetherError.lobbyFull }
        var id = 0
        while conns.contains(where: { $0.id == id }) { id += 1 }
        let c = Conn(id: id, room: self)
        names[id] = "Player \(id + 1)"
        let peers = conns.map { ["id": $0.id, "name": names[$0.id]!] } + [["id": id, "name": names[id]!]]
        let host = (conns.map(\.id) + [id]).min()!
        c.cont.yield(Self.enc(["t": "welcome", "id": id, "host": host, "peers": peers.sorted { ($0["id"] as! Int) < ($1["id"] as! Int) }]))
        for o in conns { o.cont.yield(Self.enc(["t": "join", "peer": ["id": id, "name": names[id]!]])) }
        conns.append(c)
        return c
    }

    /// Simulate a network drop of this connection (no `leave` from the client).
    func kill(_ c: Conn) { drop(c) }

    func drop(_ c: Conn) {
        lock.lock(); defer { lock.unlock() }
        guard conns.contains(where: { $0 === c }) else { return }
        conns.removeAll { $0 === c }
        c.cont.finish()
        let host = conns.map(\.id).min()
        for o in conns { o.cont.yield(Self.enc(["t": "leave", "id": c.id, "host": host as Any? ?? NSNull()])) }
    }

    func receive(_ text: String, from c: Conn) {
        lock.lock(); defer { lock.unlock() }
        guard let o = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else { return }
        switch o["t"] as? String {
        case "name":
            guard let n = o["name"] as? String else { return }
            names[c.id] = n
            for p in conns { p.cont.yield(Self.enc(["t": "rename", "id": c.id, "name": n])) }
        case "msg":
            let out = Self.enc(["t": "msg", "from": c.id, "data": o["data"] as Any])
            for p in conns where p !== c && (o["to"] as? Int).map({ $0 == p.id }) ?? true { p.cont.yield(out) }
        default: break
        }
    }

    static func enc(_ o: [String: Any]) -> String {
        String(data: try! JSONSerialization.data(withJSONObject: o, options: .fragmentsAllowed), encoding: .utf8)!
    }
}

/// Collects events until a predicate matches (with timeout).
func waitFor(_ client: RelayClient, timeout: TimeInterval = 3, _ match: @escaping @Sendable (RelayEvent) -> Bool) async -> RelayEvent? {
    await withTaskGroup(of: RelayEvent?.self) { g in
        g.addTask { for await e in client.events where match(e) { return e }; return nil }
        g.addTask { try? await Task.sleep(nanoseconds: UInt64(timeout * 1e9)); return nil }
        let r = await g.next() ?? nil
        g.cancelAll()
        return r
    }
}
