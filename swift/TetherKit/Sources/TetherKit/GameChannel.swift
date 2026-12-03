import Foundation

/// A typed message pipe over a `Lobby`. Define one `Codable` enum per game that
/// encodes to the `{ "k": "...", ... }` shape the web clients send, e.g.
///
///     enum TriAddMsg: GameMessage {
///         case start(seed: String, sub: Bool, total: Int)
///         case result(index: Int, total: Int, correct: Bool)
///         ... CodingKeys incl. k, init(from:), encode(to:)
///     }
public protocol GameMessage: Codable, Sendable {}

public struct Incoming<M: GameMessage>: Sendable {
    public let from: Int
    public let message: M
}

public final class GameChannel<M: GameMessage>: @unchecked Sendable {
    private let sendRaw: @Sendable (Data, Int?) async throws -> Void
    public let incoming: AsyncStream<Incoming<M>>
    /// Messages that arrived but failed to decode as `M` (other games' or malformed).
    public private(set) var droppedCount = 0
    private let cont: AsyncStream<Incoming<M>>.Continuation

    init(send: @escaping @Sendable (Data, Int?) async throws -> Void) {
        sendRaw = send
        var c: AsyncStream<Incoming<M>>.Continuation!
        incoming = AsyncStream(bufferingPolicy: .unbounded) { c = $0 }
        cont = c
    }

    /// Broadcast or direct-send.
    public func send(_ m: M, to: Int? = nil) async throws {
        try await sendRaw(try JSONEncoder().encode(m), to)
    }

    func deliver(from: Int, payload: Data) {
        if let m = try? JSONDecoder().decode(M.self, from: payload) {
            cont.yield(Incoming(from: from, message: m))
        } else { droppedCount += 1 }
    }

    func finish() { cont.finish() }
}
