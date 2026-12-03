import XCTest
@testable import TetherKit

struct Ping: GameMessage, Equatable {
    var k = "ping"
    var n: Int
}

final class RelayClientTests: XCTestCase {
    let base = URL(string: "https://tether.example.dev")!

    func testWelcomeJoinRenameAndMessages() async throws {
        let relay = MockRelay()
        let a = RelayClient(baseURL: base, transport: relay)
        let b = RelayClient(baseURL: base, transport: relay)
        try await a.connect(code: "abcde", name: "Ann")
        let w = await waitFor(a) { if case .welcome = $0 { return true }; return false }
        XCTAssertEqual(w, .welcome(me: 0, host: 0, peers: [Peer(id: 0, name: "Player 1")]))
        XCTAssertEqual(relay.lastURL?.absoluteString, "wss://tether.example.dev/ws/ABCDE")

        try await b.connect(code: "ABCDE", name: "Bo")
        let j = await waitFor(a) { if case .join = $0 { return true }; return false }
        XCTAssertEqual(j, .join(Peer(id: 1, name: "Player 2")))
        let r = await waitFor(a) { if case .rename(1, _) = $0 { return true }; return false }
        XCTAssertEqual(r, .rename(id: 1, name: "Bo"))

        try await a.send(Ping(n: 7), to: 1)
        let m = await waitFor(b) { if case .message = $0 { return true }; return false }
        guard case .message(let from, let payload)? = m else { return XCTFail("no message") }
        XCTAssertEqual(from, 0)
        XCTAssertEqual(try JSONDecoder().decode(Ping.self, from: payload), Ping(n: 7))
    }

    func testHostMigrationOnLeave() async throws {
        let relay = MockRelay()
        let a = RelayClient(baseURL: base, transport: relay)
        let b = RelayClient(baseURL: base, transport: relay)
        try await a.connect(code: "ROOM1")
        try await b.connect(code: "ROOM1")
        _ = await waitFor(b) { if case .welcome = $0 { return true }; return false }
        await a.leave()
        let l = await waitFor(b) { if case .leave = $0 { return true }; return false }
        XCTAssertEqual(l, .leave(id: 0, host: 1))
        let host = await b.hostId, peers = await b.peers
        XCTAssertEqual(host, 1)
        XCTAssertEqual(peers.map(\.id), [1])
    }

    func testReconnectWithBackoffAfterDrop() async throws {
        var policy = ReconnectPolicy(); policy.base = 0.02; policy.cap = 0.05; policy.jitter = 0
        let relay = MockRelay()
        let a = RelayClient(baseURL: base, transport: relay, policy: policy)
        try await a.connect(code: "ROOM2")
        _ = await waitFor(a) { if case .welcome = $0 { return true }; return false }
        relay.failNextOpens = 2
        relay.kill(relay.conns[0])
        let w = await waitFor(a, timeout: 5) { if case .welcome = $0 { return true }; return false }
        XCTAssertNotNil(w)
        XCTAssertEqual(relay.opens, 4) // initial + 2 failures + success
        let st = await a.state
        XCTAssertEqual(st, .connected)
    }

    func testPingFailureTriggersReconnect() async throws {
        var policy = ReconnectPolicy(); policy.base = 0.02; policy.jitter = 0
        let relay = MockRelay()
        let a = RelayClient(baseURL: base, transport: relay, policy: policy, pingInterval: 0.05)
        try await a.connect(code: "ROOM3")
        _ = await waitFor(a) { if case .welcome = $0 { return true }; return false }
        relay.conns[0].pingFails = true
        let w = await waitFor(a, timeout: 5) { if case .welcome = $0 { return true }; return false }
        XCTAssertNotNil(w)
        XCTAssertGreaterThanOrEqual(relay.opens, 2)
    }

    func testLobbyFullThrowsOnFirstConnect() async {
        let relay = MockRelay(); relay.capacity = 0
        let a = RelayClient(baseURL: base, transport: relay)
        do { try await a.connect(code: "FULL1"); XCTFail() } catch { XCTAssertEqual(error as? TetherError, .lobbyFull) }
        let st = await a.state
        XCTAssertEqual(st, .idle)
    }

    func testReconnectPolicyDelays() {
        var p = ReconnectPolicy(); p.jitter = 0
        XCTAssertEqual(p.delay(attempt: 1), 0.5)
        XCTAssertEqual(p.delay(attempt: 3), 2)
        XCTAssertEqual(p.delay(attempt: 20), 8)
    }
}

@MainActor
final class LobbyTests: XCTestCase {
    let base = URL(string: "https://tether.example.dev")!

    func testInviteURLAndParsing() {
        let u = Lobby.inviteURL(base: base, code: "ABCDE")
        XCTAssertEqual(u?.absoluteString, "https://tether.example.dev/?c=ABCDE")
        XCTAssertEqual(Lobby.code(fromInvite: u!), "ABCDE")
        XCTAssertEqual(RelayClient.normalize(code: " ab-cd e "), "ABCDE")
    }

    func testQRGenerates() {
        let img = Lobby.qrImage(for: "https://tether.example.dev/?c=ABCDE")
        XCTAssertNotNil(img)
        XCTAssertGreaterThan(img!.width, 100)
    }

    func testRosterHostAndChannels() async throws {
        let relay = MockRelay()
        let host = Lobby(baseURL: base, displayName: "Host", transport: relay)
        let guest = Lobby(baseURL: base, displayName: "Guest", transport: relay)
        let ok = await guest.join(code: "ZZZZ9")
        XCTAssertTrue(ok)
        let ok2 = await host.join(code: "ZZZZ9")
        XCTAssertTrue(ok2)
        try await settle { host.peers.count == 2 && guest.peers.count == 2 }
        XCTAssertTrue(guest.isHost) // joined first → lowest id
        XCTAssertFalse(host.isHost)
        XCTAssertEqual(host.inviteURL?.absoluteString, "https://tether.example.dev/?c=ZZZZ9")
        XCTAssertEqual(Set(host.peers.map(\.name)), ["Host", "Guest"])

        let hc = host.channel(Ping.self), gc = guest.channel(Ping.self)
        try await hc.send(Ping(n: 1))
        var it = gc.incoming.makeAsyncIterator()
        let got = await it.next()
        XCTAssertEqual(got?.message, Ping(n: 1))
        _ = hc

        await guest.leave()
        try await settle { host.isHost && host.peers.count == 1 }
    }

    func testBadCodeRejected() async {
        let l = Lobby(baseURL: base, transport: MockRelay())
        let ok = await l.join(code: "x")
        XCTAssertFalse(ok)
        XCTAssertNotNil(l.lastError)
    }

    private func settle(_ cond: @MainActor () -> Bool) async throws {
        for _ in 0..<200 { if cond() { return }; try await Task.sleep(nanoseconds: 10_000_000) }
        XCTFail("condition not met")
    }
}

/// Runs only when `npx wrangler dev --port 8799` is up in relay/.
final class RelayIntegrationTests: XCTestCase {
    func testAgainstLocalWrangler() async throws {
        let base = URL(string: "http://localhost:8799")!
        let code: String
        do { code = try await RelayClient.newCode(baseURL: base, session: Self.fastSession()) }
        catch { throw XCTSkip("relay not running on :8799") }
        XCTAssertEqual(code.count, 5)

        let a = RelayClient(baseURL: base), b = RelayClient(baseURL: base)
        try await a.connect(code: code, name: "Swift A")
        let w = await waitFor(a) { if case .welcome = $0 { return true }; return false }
        guard case .welcome(let me, let host, _)? = w else { return XCTFail("no welcome") }
        XCTAssertEqual(me, host)
        try await b.connect(code: code, name: "Swift B")
        let j = await waitFor(a) { if case .join = $0 { return true }; return false }
        XCTAssertNotNil(j)
        try await b.send(["k": "hello"])
        let m = await waitFor(a) { if case .message = $0 { return true }; return false }
        guard case .message(let from, let p)? = m else { return XCTFail("no msg") }
        XCTAssertEqual(from, 1)
        XCTAssertEqual(String(data: p, encoding: .utf8), "{\"k\":\"hello\"}")
        await a.leave()
        let l = await waitFor(b) { if case .leave = $0 { return true }; return false }
        XCTAssertEqual(l, .leave(id: 0, host: 1))
        await b.leave()
    }

    static func fastSession() -> URLSession {
        let c = URLSessionConfiguration.ephemeral; c.timeoutIntervalForRequest = 2
        return URLSession(configuration: c)
    }
}
