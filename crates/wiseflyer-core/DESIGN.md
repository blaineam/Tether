# Wise Flyer core — design

A fixed-step, pure-arithmetic reimplementation of Wise Flyer's physics so iOS (Swift),
native Rust and WASM produce **bit-identical** state. SpriteKit physics is engine-defined
and not portable; this replaces it.

## Determinism rules
- All sim math is `f64` using only `+ - * /` (plus exact `max/min` comparisons). No libm
  (`pow/sin/exp`), no `sqrt` was even needed, no FMA (Rust never contracts; Swift does not by
  default — keep expressions as written, do not "optimise" `a*b + c`).
- Fixed 60 Hz step; `DT = 1.0/60.0` as an f64 constant. Rendering interpolates; the sim never reads a clock.
- RNG is Splitmix64 (`SeededRng`, same as the other Tether games). `next_unit` = top 53 bits × 2⁻⁵³ (exact).
- `state_hash` = FNV-1a-64 over the little-endian `snapshot` (frame, flags, score, y, vy, scroll,
  seed, rng state, last gap ratio, generated gaps). The generated-gap window is canonical
  (`ensure_visible`, every pipe with left edge ≤ width + pitch), so renderers can never change a hash.

## Model (y-up, SpriteKit convention; world 390×844, floor 108 by default, `Config`)
| Quantity | Value | Source |
|---|---|---|
| gravity | 1470 px/s² | SpriteKit default 9.8 m/s² × 150 px/m (scene never overrides `physicsWorld.gravity`) |
| flap | `vy := 400` (velocity reset, then impulse) | `BirdNode.bounce`: velocity=0, impulse 40 / mass 0.1 |
| damping | `vy /= 1 + dt·0.1` after gravity | SKPhysicsBody default `linearDamping` 0.1 (Box2D formula) |
| integration | `vy' = (vy − g·dt)/(1+0.1·dt)`, `y += vy'·dt` (semi-implicit Euler) | Box2D/SpriteKit order |
| bird | 26×18 AABB centred at (100, y) | `GamePhysics.birdBodySize`, `xPos` for deviceScale 1 |
| scroll | 3 px/frame (`baseFloorSpeed`), starts at the first flap | `Scene.updateObstacles` returns while bird has no physics body |
| pipes | width 52, gap 162 (=9×18), min visible pipe 27 (=1.5×18); pitch = 52 + max(0.25·range, 100) → 182 px | `Scene.place`, `calculateOptimalPipeSpacing`, pipe textures 104 px @2x |
| first pipe | left edge at width + 100 | `FIRST_OBSTACLE_PADDING` |
| gap placement | `PipeGenerator` ratio walk (up 0.25 / down 0.35) | ported verbatim except the RNG |
| death | AABB overlap with a pipe, floor (y−9 ≤ floor) or ceiling (y+9 ≥ height) | edge-loop bodies in the scene |
| score | +1 when pipe centre crosses the bird x, in pipe order | see differences |

Rotation (`π·vy·0.0005`) is render-only and not part of the state.

## API (`GameCore`)
`WiseFlyer::new(seed, Config)`, `step(&[SlotInput<bool>]) -> Vec<Event{Flap,Score,Died}>` (any slot's `true` = flap; the core is single-bird — a
two-player race is two cores with the same seed), `snapshot/restore`, `state_hash`. WASM `Game` mirrors this and exposes
read-only render getters (`y`, `vy`, `scroll`, `pipe_x(i)`, `gap(i)`).

## Models & JSON compatibility
`PortableAttackMatch`, `PortableRound`, `PortableAttempt`, `PortablePlayer`, `AttackLetter`, `GhostReplayData/Snapshot` serialise
identically to Swift's default `Codable` (verified against JSON produced by the real encoders, vendored in
`tools/wiseflyer-ref-swift/Sources/wfref/Vendored`). Caveats: `Date` = seconds since 2001-01-01 as a Double; `seed` is a
JSON number up to 2⁶⁴−1 (JS `JSON.parse` loses precision above 2⁵³ — always go through the Rust/WASM parser or a string-preserving
parser); nil optionals are omitted. The compact binary/LZFSE URL format used by iMessage is **not** ported (iOS-only).

## Seeds: the one intentional incompatibility
The app's `SeededRandom` wraps `GKMersenneTwisterRandomSource`. Its seeding is not plain MT19937 (checked against `init_genrand`
and `init_by_array` variants; outputs differ), so reproducing it off Apple platforms means reverse-engineering GameplayKit.
Instead the portable `PipeGenerator` draws from Splitmix64. Consequence: the same numeric seed gives a *different* layout than
today's iOS build. For cross-platform matches iOS must use the shared generator; in-flight GameCenter/iMessage Attack matches
created by old builds must keep the old generator (gate on a new `PortableRound` field, e.g. `generator: 2`, absent = legacy GK).

## Adopting this in the iOS app (later step — nothing changed in the app repo)
1. Add `WiseFlyerSim` (the Swift reference, `Sim.swift`, is production-ready Swift with no Foundation beyond `Double`) to `WiseFlyerCore`
   as the in-app port, or link the Rust core via UniFFI like `triadd-ffi`. Keep the golden test in CI.
2. `Scene`: remove `SKPhysicsBody` from bird, pipes, floor, back; remove `SKPhysicsContactDelegate`. Each `update` call: accumulate
   `dt`, run `game.step(flap:)` at 60 Hz (0..n steps), then set `bird.position.y` (optionally lerp between last two states), `zRotation`,
   and pipe node positions from `pipeX(i)`/`gap(i)` — pipe nodes become pure views. Floor/background scrolling nodes stay cosmetic.
3. `touchesBegan` → set `pendingFlap`; `startPlaying()` no longer creates a body (the sim's `started` flag replaces `physicsBody == nil`).
4. Death: handle `Event.died` where `didBegin` is now. Score: handle `Event.score` (drop the 1 s `lastScoreTime` throttle).
5. Scale: the sim runs in the canonical 390×844 world; scale node positions by `scene.height/844` (width is letterboxed/cropped
   by `x - 100` anchor) rather than scaling physics. iPad `deviceScale` becomes a pure render scale.
6. `GhostRecorder` can sample from sim frames (frame-based 15 Hz, as in `ghost.rs`); ghost playback can then replay *taps* (exact) instead of Y samples.
7. Game Center / iMessage Attack flows are untouched; they just get the shared seed generator and sim.

## Feel differences to verify on device (constants are derived, not measured)
- **Flap velocity**: assumed SpriteKit impulse → Δv = impulse/mass = 400 pt/s. Peak rise per flap = v²/2g ≈ 54 pt (3 bird heights). Record the
  real app (a flap-only run, bird `position.y` per frame) and compare against `golden.json` frame traces; adjust `FLAP_VELOCITY`/`GRAVITY` and
  regenerate goldens if the measured curve differs. (Impulse unit scaling is the main uncertainty.)
- **Gravity** 1470 vs the scene's actual `physicsWorld.gravity` at runtime (print it once).
- **Damping**: terminal fall speed ≈ g/0.1 ≈ 14700 pt/s (irrelevant in play); confirm the apex height not the damping.
- **Frame rate**: SpriteKit steps physics per display frame at 60/120 Hz and scroll is per `update` (3 px/frame ⇒ 180 px/s at 60 Hz, **360 px/s on a 120 Hz ProMotion
  device today**). The fixed 60 Hz sim removes that disparity; confirm which speed testers consider "right" (the 60 Hz value is used).
- **Collision shape**: SpriteKit uses the rectangle body and edge-loop pipe bodies with a small contact skin; AABB overlap with `<=`/`>=` here. Expect ≤1 px difference.
- **Scoring moment**: app scores when pipe centre < bird x + frame.width/2 (sprite width ≈ 49 vs body 26) and throttles to 1/s; the sim scores at pipe centre = bird centre x.
- **Screen height**: pipe pitch depends on scene height via `calculateOptimalPipeSpacing`; the canonical world fixes it (182 px). Wide/tall devices will see a
  different pitch than today; if per-device difficulty matters, keep `Config` identical on both peers of a match (the relay lobby sends `w,h` of the host).
- **Pre-start bob** and `deviceScale` 2×/3× (Mac) become render-only.

## Parity gates
```
cd tools/wiseflyer-ref-swift && swift run -c release wfref ../../crates/wiseflyer-core/tests/golden.json   # regenerate
cargo test -p wiseflyer-core                                                                              # Rust vs Swift, per-frame bit-for-bit (8 cases / 8.3k frames)
wasm-pack build crates/wiseflyer-wasm --target nodejs --release --out-dir ../../web/pkg-node-wiseflyer
node web/wiseflyer-parity.mjs                                                                            # WASM vs Swift
node relay/e2e-wiseflyer.mjs localhost:8799                                                              # 3-peer race through a live relay
```
