# Integrating TetherKit into an iOS app (pattern from the Tri-Add pilot)

Reference implementation: `Tri-Add/TriAdd/CrossPlay/` (iOS host, web/Android guests).

## 1. Dependency
- `project.yml` (XcodeGen): `packages: TetherKit: { path: ../Tether/swift/TetherKit }`, add
  `- package: TetherKit` to the app target, `xcodegen generate`. Local path: Xcode Cloud cannot
  resolve `../Tether` — before cutting CI builds, vendor/publish the package (git URL) or clone Tether in `ci_post_clone.sh`.
- Info.plist key `TetherRelayURL` = relay base URL (fallback constant in code).
- Do NOT link the Rust FFI on iOS: the app's Swift engine is bit-identical to the Rust core (golden vectors). Rounds from the seed come from the Swift engine.

## 2. Files to add (all under `<App>/CrossPlay/`)
1. `…Wire.swift` — one `GameMessage` enum with hand-written Codable around `k`, matching `web/public/app.js` exactly. Include `.unknown(String)` so new kinds never throw. Seeds are u64 **decimal strings**. Validate on receive (parse seed, clamp round count).
2. `RaceScoreboard.swift` — pure value type (apply/rekey/prune/standings/allFinished/winners). Ignore stale/duplicate/out-of-range results, cap scores (guests are untrusted).
3. `CrossPlayModel.swift` — `@MainActor ObservableObject` owning `Lobby`; `begin()` creates the `channel` ONCE and runs one `for await` loop; phases lobby → racing → finished.
4. `CrossPlayView.swift` — `LobbyView` for the lobby phase, your own race view after; offline screen when `NWPathMonitor` is unsatisfied and not connected.
5. Menu entry (full-screen cover) beside, never replacing, Game Center / iMessage.

## 3. Behaviours that matter
- Only accept `start` from `lobby.hostId`. Host picks the seed (`random * 2^52 * 4093 + 17`, like the web host).
- Score with the **streak before this answer** (what the web client does) so points are equal across platforms. Each player reports the running total in `result.total`; scoreboards trust the reports.
- Views forward `lobby.myId` / `peers` / `state` changes to the model via `.onChange` (Lobby is `@Observable`, the model is an ObservableObject).
- Reconnect: the relay may hand out a NEW peer id in `welcome`. On `myId` change: rekey own progress, then re-broadcast the last `result`. Others' progress catches up on their next result (no sync message exists in the protocol).
- Host migration needs no code except letting the new host (`lobby.isHost`) use Play Again. A leaving player is pruned so they never block "everyone finished".
- Keep colors off yellow/gold; reuse the app's board/HUD/audio.

## 4. Localization — TetherKit change needed
`LobbyView` took plain `String` titles, which SwiftUI never localizes. In the pilot, `LobbyView.swift`
now uses `LocalizedStringKey` for `bigButton` titles, the error label, ternary `Text`s and "(you)"
(`Lobby.describe` errors are looked up as keys too). Add every LobbyView string
(Play together, Friends can join from any browser, Host a game, Join with a code, Creating lobby…, Try again,
Share invite link, Join my game, Start, Waiting for players…, Join, You're the host now, Waiting for the host to start…,
PLAYERS, Host, `%@ (you)`, Invite QR code, CODE, Reconnecting…, Back, Couldn't reach the lobby,
That lobby is full, Enter the lobby code) to the app's `Localizable.xcstrings` in every shipped language.

## 5. Testing
- Unit: codec (encode like web, decode web samples, unknown/malformed), scoreboard (stale, reorder, rekey, prune, ties), seed validation, scoring formula, model guards (start only from host). `TriAddTests/CrossPlayTests.swift` is a template.
- Real check: host from the simulator, open `https://tether-relay.wemiller.workers.dev/?c=CODE` in a browser, press Start, answer a round on each side, confirm both scoreboards. Simulator screenshots can lag several seconds behind taps — re-screenshot before concluding something is stuck.
- Remember to regenerate the project after adding a test file (new files are not picked up until `xcodegen generate`).

## 6. Gotchas
- Games whose web reference does not yet exist: add the `k:"start"/"result"` shapes to `web/public/app.js` first, then mirror them.
- One `lobby.channel(M.self)` per game per Lobby; channels are never unregistered, so create a new model (and Lobby) per presentation.
