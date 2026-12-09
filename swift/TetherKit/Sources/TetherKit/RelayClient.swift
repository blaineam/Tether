import Foundation

public struct Peer: Codable, Hashable, Identifiable, Sendable {
    public var id: Int
    public var name: String
    public init(id: Int, name: String) { self.id = id; self.name = name }
}

public enum ConnectionState: Equatable, Sendable {
    case idle, connecting, connected
    case reconnecting(attempt: Int)
}

public enum RelayEvent: Sendable, Equatable {
    case state(ConnectionState)
    /// Sent on every (re)connect. `me` may differ after a reconnect.
    case welcome(me: Int, host: Int, peers: [Peer])
    case join(Peer)
    case rename(id: Int, name: String)
    /// `host` is the new host id (host migration), nil when the room is empty.
    case leave(id: Int, host: Int?)
    /// `payload` is the raw JSON of the message's `data`.
    case message(from: Int, payload: Data)
}

public struct ReconnectPolicy: Sendable {
    public var base: TimeInterval = 0.5
    public var cap: TimeInterval = 8
    public var maxAttempts: Int = 12
    public var jitter: Double = 0.25
    public init() {}
    public func delay(attempt: Int) -> TimeInterval {
        let d = min(cap, base * pow(2, Double(max(0, attempt - 1))))
        return d * (1 + Double.random(in: -jitter...jitter))
    }
}

/// Async client for the Tether relay (`relay/README.md`).
public actor RelayClient {
    public let baseURL: URL
    public nonisolated let events: AsyncStream<RelayEvent>
    private let emit: AsyncStream<RelayEvent>.Continuation
    private let transport: Transport
    private let policy: ReconnectPolicy
    private let pingInterval: TimeInterval

    private var conn: TransportConnection?
    private var runner: Task<Void, Never>?
    private var pinger: Task<Void, Never>?
    private var code: String?
    private var name: String?
    public private(set) var state: ConnectionState = .idle
    public private(set) var myId: Int?
    public private(set) var hostId: Int?
    public private(set) var peers: [Peer] = []

    public init(baseURL: URL, transport: Transport = WebSocketTransport(),
                policy: ReconnectPolicy = ReconnectPolicy(), pingInterval: TimeInterval = 20) {
        self.baseURL = baseURL
        self.transport = transport
        self.policy = policy
        self.pingInterval = pingInterval
        var c: AsyncStream<RelayEvent>.Continuation!
        events = AsyncStream(bufferingPolicy: .unbounded) { c = $0 }
        emit = c
    }

    /// `GET /api/new`.
    public static func newCode(baseURL: URL, session: URLSession = .shared) async throws -> String {
        let (data, resp) = try await session.data(from: baseURL.appendingPathComponent("api/new"))
        guard (resp as? HTTPURLResponse)?.statusCode == 200,
              let o = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let code = o["code"] as? String else { throw TetherError.badResponse }
        return code
    }

    public static func normalize(code: String) -> String {
        code.uppercased().filter { $0.isASCII && ($0.isLetter || $0.isNumber) }
    }

    /// Hosts where plaintext `ws://` is acceptable (local development / LAN relays).
    /// Everything else is forced onto TLS, even if the base URL says `http`/`ws`.
    static func allowsCleartext(host: String?) -> Bool {
        guard let h = host?.lowercased() else { return false }
        if h == "localhost" || h == "127.0.0.1" || h == "::1" || h.hasSuffix(".local") || h.hasSuffix(".localhost") { return true }
        let p = h.split(separator: ".").compactMap { Int($0) }
        if p.count == 4 {
            return p[0] == 10 || (p[0] == 192 && p[1] == 168) || (p[0] == 172 && (16...31).contains(p[1]))
        }
        return false
    }

    func wsURL(code: String) throws -> URL {
        guard var c = URLComponents(url: baseURL, resolvingAgainstBaseURL: false) else { throw TetherError.badURL }
        let wantsPlain = c.scheme == "http" || c.scheme == "ws"
        c.scheme = (wantsPlain && Self.allowsCleartext(host: c.host)) ? "ws" : "wss"
        c.path = "/ws/\(code)"
        guard let u = c.url else { throw TetherError.badURL }
        return u
    }

    /// Connect (first attempt throws on failure; later drops reconnect automatically).
    public func connect(code: String, name: String? = nil) async throws {
        disconnectInternal(emitState: false)
        let code = Self.normalize(code: code)
        self.code = code; self.name = name
        setState(.connecting)
        do { try await openOnce() } catch { setState(.idle); self.code = nil; throw error }
    }

    private func openOnce() async throws {
        guard let code else { throw TetherError.notConnected }
        let c = try await transport.open(try wsURL(code: code))
        conn = c
        if let name { try? await c.send(Self.json(["t": "name", "name": name])) }
        runner = Task { [weak self] in await self?.run(c) }
        pinger = Task { [weak self, pingInterval] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: UInt64(pingInterval * 1e9))
                if Task.isCancelled { return }
                guard let self else { return }
                if await !self.pingOnce(c) { c.close(); return }
            }
        }
    }

    private func pingOnce(_ c: TransportConnection) async -> Bool {
        do { try await c.ping(); return true } catch { return false }
    }

    private func run(_ c: TransportConnection) async {
        for await text in c.incoming { handle(text) }
        pinger?.cancel()
        // Stream ended: dropped. Reconnect unless we were closed deliberately.
        guard code != nil, conn === c else { return }
        conn = nil
        await reconnectLoop()
    }

    private func reconnectLoop() async {
        var attempt = 0
        while let _ = code, !Task.isCancelled {
            attempt += 1
            if attempt > policy.maxAttempts { disconnectInternal(emitState: true); return }
            setState(.reconnecting(attempt: attempt))
            try? await Task.sleep(nanoseconds: UInt64(policy.delay(attempt: attempt) * 1e9))
            if Task.isCancelled || code == nil { return }
            do { try await openOnce(); return } catch TetherError.lobbyFull {
                // keep trying; a slot may free up
            } catch {}
        }
    }

    private func handle(_ text: String) {
        guard let d = text.data(using: .utf8),
              let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
              let t = o["t"] as? String else { return }
        switch t {
        case "welcome":
            guard let id = o["id"] as? Int, let host = o["host"] as? Int else { return }
            let ps = Self.peers(o["peers"])
            myId = id; hostId = host; peers = ps
            setState(.connected)
            emit.yield(.welcome(me: id, host: host, peers: ps))
        case "join":
            guard let p = (o["peer"] as? [String: Any]).flatMap(Self.peer) else { return }
            peers.removeAll { $0.id == p.id }; peers.append(p)
            emit.yield(.join(p))
        case "rename":
            guard let id = o["id"] as? Int, let n = o["name"] as? String else { return }
            if let i = peers.firstIndex(where: { $0.id == id }) { peers[i].name = n }
            emit.yield(.rename(id: id, name: n))
        case "leave":
            guard let id = o["id"] as? Int else { return }
            let host = o["host"] as? Int
            peers.removeAll { $0.id == id }
            hostId = host
            emit.yield(.leave(id: id, host: host))
        case "msg":
            guard let from = o["from"] as? Int, let data = o["data"],
                  let payload = try? JSONSerialization.data(withJSONObject: data, options: .fragmentsAllowed) else { return }
            emit.yield(.message(from: from, payload: payload))
        default: break
        }
    }

    private static func peer(_ o: [String: Any]) -> Peer? {
        guard let id = o["id"] as? Int, let n = o["name"] as? String else { return nil }
        return Peer(id: id, name: n)
    }
    private static func peers(_ v: Any?) -> [Peer] {
        ((v as? [[String: Any]]) ?? []).compactMap(peer).sorted { $0.id < $1.id }
    }
    private static func json(_ o: [String: Any]) -> String {
        String(data: try! JSONSerialization.data(withJSONObject: o), encoding: .utf8)!
    }

    private func setState(_ s: ConnectionState) {
        guard s != state else { return }
        state = s
        emit.yield(.state(s))
    }

    // MARK: sending

    public func setName(_ name: String) async throws {
        self.name = name
        try await conn?.send(Self.json(["t": "name", "name": name]))
    }

    /// Send raw JSON (`payload` must be valid JSON). Omit `to` to broadcast.
    public func send(payload: Data, to: Int? = nil) async throws {
        guard let conn else { throw TetherError.notConnected }
        guard let body = String(data: payload, encoding: .utf8) else { throw TetherError.badResponse }
        let toPart = to.map { ",\"to\":\($0)" } ?? ""
        try await conn.send("{\"t\":\"msg\",\"data\":\(body)\(toPart)}")
    }

    public func send<M: Encodable>(_ message: M, to: Int? = nil) async throws {
        try await send(payload: try JSONEncoder().encode(message), to: to)
    }

    public func leave() {
        disconnectInternal(emitState: true)
    }

    private func disconnectInternal(emitState: Bool) {
        code = nil
        runner?.cancel(); pinger?.cancel(); runner = nil; pinger = nil
        let c = conn; conn = nil
        c?.close()
        myId = nil; hostId = nil; peers = []
        if emitState { setState(.idle) } else { state = .idle }
    }
}
