# TetherKit (Swift)

SPM package for the Apple side of Tether lobbies. iOS 17+, macOS 14+, tvOS 17+, no dependencies.

| Piece | File |
|---|---|
| `RelayClient` actor: welcome/join/rename/leave/msg, `GET /api/new`, reconnect with backoff, host migration, ping keepalive | `RelayClient.swift` |
| `Transport` / `TransportConnection` protocols + `WebSocketTransport` (URLSessionWebSocketTask) | `Transport.swift` |
| `Lobby` (`@Observable`): roster, host id, invite URL (`https://<host>/?c=CODE`), CoreImage QR, `channel(_:)` | `Lobby.swift` |
| `GameChannel<M: GameMessage>`: typed `{k: ...}` messages, one enum per game | `GameChannel.swift` |
| `LobbyView`: host (create → link/QR → Start) and guest (code entry) | `LobbyView.swift` |
| `TetherKitDemo`: CLI Tri-Add host using the Rust core | `Sources/TetherKitDemo` |

Game Center and iMessage stay as they are. The relay is an extra `Transport`; a future
WebRTC/GameKit/multipeer transport only has to implement `Transport`.

## Using it

```swift
let lobby = Lobby(baseURL: URL(string: "https://tether.<account>.workers.dev")!, displayName: "Blaine")
LobbyView(lobby: lobby) { startMatch() }      // host taps Start
let ch = lobby.channel(TriAddMsg.self)        // GameMessage enum encoding {"k":"start",...}
try await ch.send(.start(seed: seed, sub: false, total: 10))
for await m in ch.incoming { ... }            // m.from is the peer id
```
Message enums hand-write `Codable` around a `k` key (see `TriAddMsg` in the demo); wire
format matches `web/public/app.js`. Max 16 KB per message, 40 msg/s, 8 peers (relay limits).

## Tests

```bash
cd swift/TetherKit && swift test
```
Unit tests use an in-process `MockRelay`. `RelayIntegrationTests` talks to a real relay and
skips unless `cd relay && npx wrangler dev --port 8799` is running (verified passing against it).

## Rust core over C ABI (FFI plan)

`crates/triadd-ffi` is a `staticlib` exposing five C functions (header:
`crates/triadd-ffi/include/triadd_ffi.h`, Clang module `TriAddFFI`). Everything crosses as
JSON strings, exactly like `triadd-wasm`; u64 seeds are decimal strings. Returned strings must
be freed with `triadd_string_free`; NULL means error. (UniFFI was rejected: a hand-written
C ABI has no extra build dependency and the surface is tiny.)

Build the XCFramework (iOS device, iOS simulator, macOS; arm64 only):

```bash
scripts/build-xcframework.sh
```
which runs, per target `aarch64-apple-ios`, `aarch64-apple-ios-sim`, `aarch64-apple-darwin`:
`cargo build -j 2 --release -p triadd-ffi --target <t>`, then
`xcodebuild -create-xcframework -library target/<t>/release/libtriadd_ffi.a -headers crates/triadd-ffi/include ... -output swift/TetherKit/Frameworks/TriAddFFI.xcframework`.
(`Frameworks/` is git-ignored.) `Package.swift` adds the binary target and defines
`TRIADD_FFI` for the demo only when that folder exists, so `swift test` works either way.

### Wiring into the Tri-Add iOS app (later step, `/Users/blainemiller/Documents/mine/Personal/Apps/Tri-Add`)
1. Add TetherKit as a local package; add `TriAddFFI.xcframework` to the app target (Embed: do not embed, it is static).
2. Add a `RustTriAdd` shim (copy from `Demo.swift`) and a golden-parity unit test against the Swift engine, so cross-play can't drift.
3. New "Play with friends on the web" entry beside the existing Game Center / iMessage options (leave those untouched): `LobbyView(lobby:) { ... }` for the host.
4. On Start, host picks the seed, sends `{k:"start", seed, sub, total}`; each side derives rounds from the seed. Map `result` messages to `matchplay.apply` for the roster scores. Web guests already speak this protocol.
5. Set the relay base URL (Info.plist key) and give the host a Universal-Link-free flow: the web link opens the browser, not the app.
6. Paid-host gating lives in the app: only the host creates lobbies; guests never need the app.
