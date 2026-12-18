import Foundation

/// A live connection to a lobby backend. Implemented by `WebSocketTransport`
/// (relay) and the mock in tests; a WebRTC / GameKit / multipeer transport can
/// conform too.
public protocol TransportConnection: AnyObject, Sendable {
    /// Text frames. The stream finishes when the connection closes or fails.
    var incoming: AsyncStream<String> { get }
    func send(_ text: String) async throws
    /// Round-trip keepalive; throws if the connection is dead.
    func ping() async throws
    func close()
}

public protocol Transport: Sendable {
    func open(_ endpoint: URL) async throws -> TransportConnection
}

public enum TetherError: Error, Equatable {
    case badURL
    case lobbyFull
    case notConnected
    case badResponse
    case closed
}

/// `URLSessionWebSocketTask`-backed transport.
public struct WebSocketTransport: Transport {
    public init() {}

    public func open(_ endpoint: URL) async throws -> TransportConnection {
        let conn = WebSocketConnection(url: endpoint)
        try await conn.start()
        return conn
    }
}

final class WebSocketConnection: NSObject, TransportConnection, URLSessionWebSocketDelegate, @unchecked Sendable {
    let incoming: AsyncStream<String>
    private let continuation: AsyncStream<String>.Continuation
    private var task: URLSessionWebSocketTask?
    private var session: URLSession?
    private let url: URL
    private var opened: CheckedContinuation<Void, Error>?
    private let lock = NSLock()

    init(url: URL) {
        self.url = url
        var c: AsyncStream<String>.Continuation!
        incoming = AsyncStream { c = $0 }
        continuation = c
        super.init()
    }

    func start() async throws {
        let s = URLSession(configuration: .ephemeral, delegate: self, delegateQueue: nil)
        let t = s.webSocketTask(with: url)
        t.maximumMessageSize = 256 * 1024 // relay messages are <= 16 KB; refuse oversized frames
        session = s; task = t
        try await withCheckedThrowingContinuation { (c: CheckedContinuation<Void, Error>) in
            lock.lock(); opened = c; lock.unlock()
            t.resume()
        }
        receiveLoop(t)
    }

    private func resolveOpen(_ error: Error?) {
        lock.lock(); let c = opened; opened = nil; lock.unlock()
        if let error { c?.resume(throwing: error) } else { c?.resume() }
    }

    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol protocol: String?) {
        resolveOpen(nil)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if opened != nil {
            let status = (task.response as? HTTPURLResponse)?.statusCode
            resolveOpen(status == 409 ? TetherError.lobbyFull : (error ?? TetherError.closed))
        }
        continuation.finish()
    }

    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {
        continuation.finish()
    }

    private func receiveLoop(_ t: URLSessionWebSocketTask) {
        t.receive { [weak self] result in
            guard let self else { return }
            switch result {
            case .success(let m):
                switch m {
                case .string(let s): self.continuation.yield(s)
                case .data(let d): if let s = String(data: d, encoding: .utf8) { self.continuation.yield(s) }
                @unknown default: break
                }
                self.receiveLoop(t)
            case .failure:
                self.continuation.finish()
            }
        }
    }

    func send(_ text: String) async throws {
        guard let task else { throw TetherError.notConnected }
        try await task.send(.string(text))
    }

    /// How a ping is sent. Tests replace it; it defaults to the socket task's own `sendPing`.
    typealias PingSender = @Sendable (_ pong: @escaping @Sendable (Error?) -> Void) -> Void
    var pingSender: PingSender?

    func ping() async throws {
        let send: PingSender
        if let pingSender { send = pingSender }
        else { guard let task else { throw TetherError.notConnected }; send = { task.sendPing(pongReceiveHandler: $0) } }
        // URLSession can call the pong handler again (a pong, then the teardown error): the first result wins, later ones are dropped.
        let once = PingOnce()
        try await withCheckedThrowingContinuation { (c: CheckedContinuation<Void, Error>) in
            send { e in once.first { if let e { c.resume(throwing: e) } else { c.resume() } } }
        }
    }

    func close() {
        task?.cancel(with: .goingAway, reason: nil)
        session?.invalidateAndCancel()
        continuation.finish()
    }
}

private final class PingOnce: @unchecked Sendable {
    private let lock = NSLock(); private var done = false
    func first(_ body: () -> Void) { lock.lock(); let go = !done; done = true; lock.unlock(); if go { body() } }
}
