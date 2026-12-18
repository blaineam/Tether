import XCTest
@testable import TetherKit

/// TestFlight crash (Parlor 1.1.1 build 22): the ping's completion handler ran twice (a pong, then the socket's teardown error), and
/// the second `CheckedContinuation.resume` trapped inside the Swift runtime on a dispatch thread. A ping must settle exactly once.
final class WebSocketPingTests: XCTestCase {
    func testPongThenTeardownErrorSettlesOnce() async throws {
        let c = WebSocketConnection(url: URL(string: "wss://example.invalid/ws/ABCDE")!)
        c.pingSender = { done in
            DispatchQueue.global().async { done(nil); done(TetherError.closed) }
        }
        try await c.ping()
        try await Task.sleep(nanoseconds: 200_000_000)   // let the second callback land; unfixed, it traps the process
    }

    func testErrorThenPongSettlesOnceWithTheError() async throws {
        let c = WebSocketConnection(url: URL(string: "wss://example.invalid/ws/ABCDE")!)
        c.pingSender = { done in
            DispatchQueue.global().async { done(TetherError.closed); done(nil) }
        }
        do { try await c.ping(); XCTFail("expected the first result, an error") } catch {}
        try await Task.sleep(nanoseconds: 200_000_000)
    }
}
