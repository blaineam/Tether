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

## 7. Turn-based shooters over the relay — Ridgeshot notes (Pinline mirrors this)
Reference: `Ridgeshot/Ridgeshot/CrossPlay/` + `RidgeshotCore/Game/ShotSim.swift`. Web peer: `web/public/shooter/engine.js`.
- **Invite path.** `Lobby(baseURL:…, invitePath: "/shooter/")` — without it the link opens the Tri-Add page (`/`). One Lobby/model per presentation.
- **Wire** (`{k:"shooter", t:…}`): `hello{name}` guest→host, `start{game,match:<Match JSON text>}` host→all, `shot{script:[[n,ax,ay,action,aid],…], shot:<Shot JSON text>}`, `rematch{}`. Matches/shots travel as JSON *text* (u64 `rangeSeed` exact); script rows are 5-number arrays. Host = slot one, guest = slot two (seat is fixed at match start, independent of relay host migration).
- **iOS must send a script.** The web receiver re-simulates `script` from `shot_seed` and rejects unequal shots (and a missing script). So cross-play shots must run on the pure fixed-step `ShotSim` (copy of `tools/golden-shooter-swift/RefSim.swift` with the game's `Params`): `ShotEngine(…, deterministicSeed:)` accumulates real dt into 1/60 steps, samples aim at 20 Hz / 1 mm, records run-length `ShotSegment`s (`engine.recordedScript`) and publishes the same `stage/holdSeconds/aimAdjust/sightOffset`, so the SceneKit UI is unchanged. Verify an incoming shot with `ShotNet.replay(...) == claimed` (Shot is Equatable; the deterministic id comes from the shot seed).
- **Golden parity in Swift.** Trim `crates/shooter-core/tests/golden.json` to the game's `shots` + `playthroughs` (`seed,end,shot,stationJson,script,fired,hit,aim,score,hold,aid` and `shotJson`), ship it as a test resource, replay with `ShotNet.replay`, assert aim/hit/score/hold/aid and full `Shot` equality (`ShotSimGoldenTests`, 96 shots + 8 playthroughs pass bit-for-bit for Ridgeshot).
- **Match UI reuse.** New `MatchOrigin.crossPlay` behaves like `.gameCenter` (post-shot → send, waiting overlay, opponent shot arrives as `route = .game(updated)` with the same `match.id`, which `GameView` already syncs). Keep the engine alive while waiting (don't nil it) so the waiting overlay shows. `GameView`'s `localPlayerId` must come from the seat (`model.localPlayerId`).
- **Forward lobby changes while playing.** The lobby screen is gone once the match starts, so `.onChange` of `lobby.myId/peers/state` must also live on a view that stays mounted in the match (a `ViewModifier` used by both) — otherwise "opponent left"/"reconnecting" never fire.
- **Resync.** On a guest `hello` mid-match the host re-sends `start` with the current match; a guest that sees the same `match.id` applies it as an update (no new GameView).
- **Verified for real** (simulator ↔ the built-in browser on the live relay): iOS host + web guest, and web host + iOS guest; shots both ways re-simulated and accepted; scores equal on both sides; closing the web page shows the opponent-left banner.

## 8. Pinline (archery) — what differed from Ridgeshot
Reference: `Pinline/Multiplayer/CrossPlaySession.swift`, `Pinline/UI/CrossPlayViews.swift`, `PinlineCore` `ShotSim` (+ golden tests). Same wire, same host=slot one rules as §7.
- **Core:** `ShotEngine` deterministic mode is bit-identical to `shooter-core` (golden tests in `PinlineCore`). Cross-play shots always carry a `script`.
- **Resync:** host re-sends full `start`/state on guest `hello`; do NOT also resend the last shot from the host (the web peer logs "shot out of turn"). Only a guest whose state is *behind* its own recorded shots resends its last shot.
- **UI gotcha:** don't gate `myTurn` on a replay being active (`GameView` `myTurn: isLocalTurn`), or the "opponent is shooting" pill shows during the replay of their arrow.
- **Verified** on simulator ↔ built-in browser on the live relay: round trip both directions (12–11 matching on both sides after a mid-match rejoin); closing the web tab shows the "Opponent disconnected" card, rejoin from the same link resumes.

## 9. Tilebreak (tile matching) — integration notes
Reference: `Tilebreak/Game/CrossPlay/` (model, session, `SeededGeneration`), `Tilebreak/UI/CrossPlay/FriendsPlayView.swift`; tests `CrossPlayGoldenTests`, `CrossPlaySessionTests` (+ `TilebreakTests/Fixtures`). TetherKit is a local XcodeGen package (`project.yml`), relay URL via `TetherRelayURL` in Info.plist.
- **Name collisions:** the seeded RNG for deterministic board generation is `SeededRNG`; a private RNG in `FloatingMotes` had the same name and broke the build — renamed to `MotesRNG`. Check for existing `SeededRNG` before copying.
- **Session optional:** `CrossPlayModel.session` is an implicitly-unwrapped optional; closures that bind `let s = model.session` need an explicit non-optional type.
- **Outbox:** inside the `Task` reading the AsyncStream, `self.channel` is already actor-isolated-safe; an extra `await` is a compile error (UnnecessaryEffectMarker).
- **Invite path:** `Lobby(..., invitePath: "/tilebreak/")` — without it the invite link opens the Tri-Add page (caught in the live check).
- **Board vs HUD:** the SpriteView runs full-bleed under the HUD/scoreboard/controls; set `scene.reserves` (top = safe-top + ~190, bottom = safe-bottom + ~100) from a GeometryReader or the board draws under the HUD.
- **Verified** (simulator iPhone 17 Pro <-> built-in browser on the live relay, `/tilebreak/?c=CODE`): iOS host + web guest, co-op (pairs matched from each side; left/score/combo/pairs equal on both) and race (each side's progress shows on the other's scoreboard). Unit suite (`TilebreakTests`) passes.
- **Browser-pane quirk:** when the pane is hidden its real clicks don't register and the viewport is 1024x768 (screenshots are 800x600); drive the page with JS (`joinBtn.click()`, dispatch mouse events on `#game canvas` at 1.28x screenshot coords).

## 10. Kern (word puzzles, race) — integration notes
Reference: `Kern/Kern/Friends/` (`RaceMessage`, `RaceSupport`, `RaceModel`, `FriendsView`, `RaceViews`), tests `KernTests/FriendsTests.swift`; web: `web/public/kern/` (`net.js` session + `kern.js` page), `relay/e2e-kern.mjs` (`node e2e-kern.mjs localhost:8799`). TetherKit is a local XcodeGen package; relay URL via `KernTetherRelayURL` (debug builds also `-KernRelayURL http://localhost:8799`).
- **Everyone races the SAME board.** Wire (flat `{k:…}`, seeds are u64 decimal strings): host → all `kn-start {round, mode, world, seed, daily}`; everyone → all `kn-prog {round, pts, n, done, ms}` (`ms` = played milliseconds, integer). Each client builds the board with `free_json(mode, world, seed, "[]")` / `Daily.freeBoard`. A *daily* race is the day's world+seed sent explicitly (a daily board equals the free board for its own seed+world — asserted in both `e2e-kern.mjs` and `FriendsTests`), so no one needs the same calendar day.
- **Par-normalized scoring on every client:** `score(pts, parPoints, parWords, ms/1000)`. Both sides score from whole milliseconds so scoreboards match exactly; the iOS completion card shows the scoreboard's number, not the session's unrounded one.
- **Rate limit:** relay allows 40 msg/s/peer. A fast Chain run finds dozens of words/s, which dropped the final `done` in the first e2e run. Progress is coalesced (iOS: 4 Hz ticker + ~2 s heartbeat; web: 250 ms trailing flush). Always flush the newest state last.
- **Late join / host migration:** on a join the host re-sends `kn-start` (same round is ignored if already running) and every peer sends its own `kn-prog` directly to the joiner. `kn-start` is only accepted from the current `hostId`; rounds only move forward. Stock `LobbyView` was NOT used: it hard-codes the root invite URL and Tri-Add styling; Kern builds its own Kern-themed lobby on `Lobby` and the invite is `<relay>/kern/?c=CODE` (`Lobby.invitePath` now exists upstream and would also work).
- **Clock:** the race clock is the app's `GameSession` clock (pauses when the app leaves the foreground, board hidden). No manual pause in races.
- **Play views reuse:** `Wheel/Search/ChainPlayView` take a `GameSession(isDaily: false)`; the completion card reads an environment `raceModel` to show the scoreboard instead of the record book and to send "Home" to the lobby. A race never submits to Game Center.
- **Colors:** race screens override the world accent with a teal (`World.friendsTinted()`); fresh races never draw the gold/yellow-accent worlds.
- **Verified:** `e2e-kern.mjs` (3 clients per mode incl. late join, identical scoreboards, host migration, forged start ignored); `KernTests` (84 + 12 friends tests) on an iPhone 17 Pro simulator; real cross-play against a local relay (`wrangler dev`): iOS simulator host + built-in browser guest, Chain: web 1,251 / iOS 625 on both screens. The live relay's `/kern/` page was NOT redeployed by this session (deploy was blocked by the permission classifier): run `cd relay && npx wrangler deploy`, then re-check `https://tether-relay.wemiller.workers.dev/kern/?c=CODE`.

## 11. Zap (real-time trivia duel) — integration notes
Reference: `Zap/Zap/Multiplayer/RealtimeLink.swift`, `Zap/Zap/UI/FriendsLobbyView.swift`, `RealtimeGameViewModel` (`init(link:…)`); tests `ZapTests/FriendsRelayTests.swift`; docs `Zap/docs/CROSSPLAY.md`. Web peer: `web/public/zap.js` + `zap-engine.js`. TetherKit is a local XcodeGen package; relay URL via `ZapTetherRelayURL` in Info.plist.
- **Reuse the Game Center duel, don't rewrite it.** The existing view model took a `GKMatch`; it now also takes a small `RealtimeLink` protocol (send, `onMessage`, `onEvent` = connectionLost/Restored/opponentLeft, `begin`, `disconnect`). `TetherRealtimeLink` adapts a `Lobby` + `GameChannel`. Game Center code paths are untouched.
- **Wire:** `{"k":"zap","m":"<Swift RealtimeMessage JSON text>"}`. The existing Codable `RealtimeMessage` already is the protocol (config/answer/flip/draw/rematch/hello); keep `m` as TEXT so u64 seeds stay exact in JS. A one-struct `GameMessage` envelope (`ZapRelayMsg`) is all the Swift side needs.
- **Host = relay lobby host.** It sends `config` immediately; no hello wait (the web guest's `hello` is ignored for starting). Never re-send `config` once a round has begun: the web guest restarts its game on every config. Resync after a reconnect only re-sends this round's `answer`/`draw`.
- **Opponent = lowest-id other peer**; drop messages from other peers and other `k`s; a vanished opponent gets a 10 s grace (they may return with a new id) before "Opponent left".
- **Stock `LobbyView` not used:** invite link must be `/zap.html?c=CODE` (and the Zap-styled lobby needs a category picker). `Lobby.invitePath` exists upstream and would also do it; Zap builds the URL itself. Create the `GameChannel` before the guest joins so early `hello`/`rematch` are buffered, and create one lobby per presentation.
- **Content parity / language:** translated packs share question ids, `correctIndex` and answer order with English (checked for all 27 categories × 9 languages), so seed → identical questions on iOS and web in ANY mix of languages; each device shows its own language. No language field in config. If a future pack drops or adds a question in one language only, order would diverge — keep the id sets identical (the content tests/scripts should enforce it).
- **Keep out of Game Center:** relay duels skip the leaderboard submit; achievements/stats still count.
- **Verified** (simulator host ↔ built-in browser guest on the live relay): same question + answer order on both, race verdict agreed, iOS bust synced to the web, web draw watched live on iOS, scores equal (iOS 1 / web 3), closing the tab → opponent-left screen. Unit: full `ZapTests` green incl. 15 new relay tests.

## 12. Wise Flyer (flappy-style, race) — integration notes
Reference: `Wise Flyer/WiseFlyer/src/CrossPlay/` (`WFSim`, `RaceWire`, `RaceSession`, `RaceModel`, `RaceScene`, `RaceView`), tests `WiseFlyerTests/CrossPlay/` (golden parity), doc `docs/cross-play.md`. Local Xcode package ref `../../Tether/swift/TetherKit`; relay via Info.plist `TetherRelayURL`. Entry: a RACE button on the title HUD → sheet with stock `LobbyView`.
- **Race mode only runs the shared integrator.** `WFSim.swift` is `tools/wiseflyer-ref-swift/.../Sim.swift` with symbols prefixed (`WFSimGame`, `WFSim_DT`…). Classic mode keeps SpriteKit physics untouched (parity is NOT cheap: SpriteKit flap/gravity constants are derived, and the classic scroll is 3 px per *display* frame, i.e. 2x faster on 120 Hz). Never rewrite its arithmetic (`a*b + c`, no libm/FMA).
- **Netcode** is a Swift port of `wf-net.js` `Race` (`RaceSession`): each peer simulates every opponent from tap frames, rewinds on late taps, verifies the `wf-end` hash (decimal u64). Wire is the web's: `wf-start {seed}`, `wf-tap {f}`, `wf-end {f, score, hash}`. Only the current host's `wf-start` is accepted; the world is always canonical 390×844.
- **Rendering:** `RaceScene` is a pure view (no physics bodies): fixed 60 Hz accumulator, interpolated render, world node uniformly scaled to fit; pipes are clipped to the 390-wide window so an iPad sees the same field as a phone. Opponents are tinted translucent birds with name tags (palette has no yellow/gold).
- **Gotchas:** `@MainActor` model static helpers used as default args (`relayURL`, `localPlayerName`, `defaultRelay`) must be `nonisolated` or `@StateObject` init fails. `SWIFT_TREAT_WARNINGS_AS_ERRORS=YES` on the command line breaks the MillerKit dependency (`-suppress-warnings` conflict) — check warnings in app files instead. Hand-edited pbxproj: a `PBXFileSystemSynchronizedRootGroup` per new folder avoids per-file refs; the Messages-extension test target compiles `Shared/` directly, so TetherKit code lives outside `Shared/`.
- **Resilience:** offline → "You're offline" card (rest of the app is offline-capable); reconnect re-sends all taps + `wf-end`; a peer that leaves counts as finished so results never hang; relay 40 msg/s is fine for taps.
- **Feel to check on device (not measured):** race flap/gravity are the derived constants in DESIGN.md; race scroll is 180 px/s on every device (classic is 360 px/s on ProMotion). The scene background reuses the game's night art.
- **Verified:** `WFSimGoldenTests` (8 golden cases / ~8.3k frames bit-for-bit incl. hashes) + wire/session tests (late-tap rewind, tamper detection, leave) on an iPhone 17 Pro simulator. Real cross-play on the live relay: iOS simulator host (invite code THUVQ) + built-in browser guest on `/wiseflyer/?c=CODE`; web flapped 3 pipes, iOS crashed; both screens showed Guest 3 / Player 0, no desync flag. A longer round with both sides scoring was not run.
