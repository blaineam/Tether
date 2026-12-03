import Foundation
import Observation
import CoreImage
import CoreImage.CIFilterBuiltins

public enum LobbyRole: Sendable { case none, host, guest }

/// Observable lobby: roster, host tracking, invite link + QR, game channels.
/// Game Center / iMessage flows are untouched; this is an additional transport.
@MainActor @Observable
public final class Lobby {
    public private(set) var code: String?
    public private(set) var peers: [Peer] = []
    public private(set) var myId: Int?
    public private(set) var hostId: Int?
    public private(set) var state: ConnectionState = .idle
    public private(set) var lastError: String?
    public var displayName: String

    public var isHost: Bool { myId != nil && myId == hostId }
    public var me: Peer? { peers.first { $0.id == myId } }
    public var guests: [Peer] { peers.filter { $0.id != hostId } }
    public var isConnected: Bool { state == .connected }

    public let client: RelayClient
    /// Public base of the web guest client, e.g. `https://tether.example.workers.dev`.
    public let baseURL: URL
    /// Path of the game's web guest page on `baseURL` (default `/`; e.g. `/shooter/`, `/tilebreak/`).
    public let invitePath: String
    @ObservationIgnored private var pump: Task<Void, Never>?
    @ObservationIgnored private var dispatch: [@MainActor (Int, Data) -> Void] = []
    @ObservationIgnored private var finishers: [@MainActor () -> Void] = []

    public init(baseURL: URL, displayName: String = "Player", transport: Transport = WebSocketTransport(),
                policy: ReconnectPolicy = ReconnectPolicy(), pingInterval: TimeInterval = 20,
                invitePath: String = "/") {
        self.baseURL = baseURL
        self.invitePath = invitePath
        self.displayName = displayName
        client = RelayClient(baseURL: baseURL, transport: transport, policy: policy, pingInterval: pingInterval)
        startPump()
    }

    deinit { pump?.cancel() }

    private func startPump() {
        let events = client.events
        pump = Task { @MainActor [weak self] in
            for await e in events { self?.apply(e) }
        }
    }

    private func apply(_ e: RelayEvent) {
        switch e {
        case .state(let s): state = s
        case .welcome(let me, let host, let ps): myId = me; hostId = host; peers = ps
        case .join(let p): peers.removeAll { $0.id == p.id }; peers.append(p); peers.sort { $0.id < $1.id }
        case .rename(let id, let name): if let i = peers.firstIndex(where: { $0.id == id }) { peers[i].name = name }
        case .leave(let id, let host): peers.removeAll { $0.id == id }; hostId = host
        case .message(let from, let payload): for d in dispatch { d(from, payload) }
        }
    }

    // MARK: actions

    /// Host flow: ask the relay for a code and join it.
    @discardableResult
    public func createLobby() async -> String? {
        lastError = nil
        do {
            let c = try await RelayClient.newCode(baseURL: baseURL)
            try await client.connect(code: c, name: displayName)
            code = c
            return c
        } catch { lastError = Self.describe(error); return nil }
    }

    /// Guest flow.
    @discardableResult
    public func join(code raw: String) async -> Bool {
        lastError = nil
        let c = RelayClient.normalize(code: raw)
        guard (4...8).contains(c.count) else { lastError = "Enter the lobby code"; return false }
        do {
            try await client.connect(code: c, name: displayName)
            code = c
            return true
        } catch { lastError = Self.describe(error); return false }
    }

    public func leave() async {
        await client.leave()
        code = nil; peers = []; myId = nil; hostId = nil
    }

    public func rename(_ name: String) async {
        displayName = name
        try? await client.setName(name)
    }

    static func describe(_ e: Error) -> String {
        if let t = e as? TetherError, t == .lobbyFull { return "That lobby is full" }
        return "Couldn't reach the lobby"
    }

    // MARK: invite

    public var inviteURL: URL? { code.flatMap { Self.inviteURL(base: baseURL, code: $0, path: invitePath) } }

    public static func inviteURL(base: URL, code: String, path: String = "/") -> URL? {
        guard var c = URLComponents(url: base, resolvingAgainstBaseURL: false) else { return nil }
        c.path = path
        c.queryItems = [URLQueryItem(name: "c", value: code)]
        return c.url
    }

    /// Extract a lobby code from an invite URL (`…/?c=CODE`).
    public static func code(fromInvite url: URL) -> String? {
        URLComponents(url: url, resolvingAgainstBaseURL: false)?
            .queryItems?.first { $0.name == "c" }?.value.map(RelayClient.normalize(code:))
    }

    public static func qrImage(for string: String, scale: Int = 10) -> CGImage? {
        let f = CIFilter.qrCodeGenerator()
        f.message = Data(string.utf8)
        f.correctionLevel = "M"
        guard let out = f.outputImage?.transformed(by: CGAffineTransform(scaleX: CGFloat(scale), y: CGFloat(scale))) else { return nil }
        return CIContext().createCGImage(out, from: out.extent)
    }

    public func inviteQR(scale: Int = 10) -> CGImage? {
        inviteURL.flatMap { Self.qrImage(for: $0.absoluteString, scale: scale) }
    }

    // MARK: channels

    /// A typed channel for one game's messages. Call once per game.
    public func channel<M: GameMessage>(_ type: M.Type = M.self) -> GameChannel<M> {
        let client = self.client
        let ch = GameChannel<M> { data, to in try await client.send(payload: data, to: to) }
        dispatch.append { from, data in ch.deliver(from: from, payload: data) }
        finishers.append { ch.finish() }
        return ch
    }
}
