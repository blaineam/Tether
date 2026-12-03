# shooter-core — shared Pinline / Ridgeshot engine

One crate for both games. `diff -r PinlineCore RidgeshotCore` shows the shared engine is the same code
with renamed fields; the real differences are small and live in `physics::Params` and `Game`:

| | Pinline (bow) | Ridgeshot (rifle) |
|---|---|---|
| speed / wind drag factor / zero | 88 m/s / 0.30 / 40 yd | 800 m/s / 0.05 / 200 yd |
| hold before "overheld" | 6 s | 9 s |
| aim-lag stiffness (fresh → floor) | 4.0 − 2.8·fatigue, min 1.0 | 2.5 − 1.6·fatigue, min 0.7 |
| per-shot sway anchor | 4–8 cm | 1–2 % of distance |
| station distance | 18–50 m uniform | 100–800 yd, squared-bias (bottles ≤ 300 yd) |
| target modes | olympic, animalsOnly | + steelOnly, bottleBlast |
| JSON keys | `arrowIndex`, `chosenPinYards`, `bowColorHex`, `fletchingColorRaw` | `shotIndex`, `chosenHoldoverYards`, `rifleColorHex`, `trailColorRaw` |

Structs use Pinline's key names; `model::wire` renames the four keys at the JSON boundary, so one binding
(`shooter-wasm`, `game` = `"pinline" | "ridgeshot"`) serves both. Swift quirks reproduced: `shotsByPlayer`
is a flat `["one",[…],"two",[…]]` array (dictionary with enum keys), `targetMode` defaults to olympic when
missing/unknown, `iMessageOriginatorId` is omitted when nil, `rangeSeed` is a u64 JSON number (the WASM layer
hands matches around as JSON *text* and exposes `match_view_json` with the seed as a string for JS).

## What was wrong, and the pure replacement
`ShotEngine` is `@MainActor`/Combine, measures `dt` with `Date()`, and `SwayCalculator` uses
`SystemRandomNumberGenerator` plus `cos/sin/log/exp`. None of that can be reproduced across machines.
`sim::ShotSim` (implements `tether_core::GameCore`) is the same state machine
(`idle → raising → holding → overheld/fired`, hold timer, fatigue, aim lag, anchor, sway, auto-fire 1 s after
overheld, default holdover) as a pure function of **(station, shot seed, ordered per-tick `ShotInput`)** at a
fixed `DT = 1/60`. `ShotInput = {aim_x, aim_y, action: none|begin|release, aid_yards}`; `step()` applies the
action then advances one tick, mirroring "input arrives between `tick()`s". No clock, no global RNG.
`snapshot()/restore()` serialise every field (f64 as bits + the RNG state); `state_hash()` = FNV-1a of the
snapshot, so peers can detect divergence or rewind. The sway RNG is seeded by
`range::shot_seed(rangeSeed, end, shot, slot)`, derived identically on every peer.

## Transcendentals: per function, why
Values here are **stored and compared** (hit point → ring thresholds → score → match outcome), so a 1-ulp libm
difference must not be able to move a shot, and the arguments are **continuous state** (a lookup table keyed by
tick cannot cover them, unlike Tri-Add's index-keyed `pow`).

| function (where) | decision |
|---|---|
| `exp` (aim lag `1−e^(−k·dt)`, jerk probability) | **shared algorithm** `dmath::dexp`: range-reduce by ln2 (Cody-Waite), degree-13 Taylor, scale by exponent bits. Only `+ − × /` and `floor` → bit-identical on Apple, WASM, Android. Swift copy in `tools/golden-shooter-swift/Sources/golden/RefSim.swift`. |
| `sin`/`cos` (sway anchor/jerk direction) | **removed**: uniform direction by rejection sampling + `sqrt` (IEEE-exact). |
| `log`+`cos` (Box–Muller Gaussian) | **replaced** by Irwin–Hall(12) (sum of 12 uniforms − 6); same variance, bounded tails. |
| `sin`/`cos` of wind heading (ballistics) | **pinned for generated stations**: headings are only ±π/2 where every libm gives `sin=±1`, `cos=6.123233995736766e-17`, so Rust equals the shipping iOS apps bit-for-bit. Any other heading (hand-built JSON) uses `dsincos` (same algorithm in Swift, ≤1e-16 abs). |
| `pow` (`raw³`, `t²`) | already multiplications. |
| `sqrt` | IEEE-exact everywhere; used as is. |

Honest scope: the sway **noise is not bit-identical to the apps** — the apps use a non-seedable system RNG, so
there is nothing to match; the model (spring to a per-shot anchor, fatigue-scaled amplitude, Poisson jerks,
clamp) and constants are unchanged, and results are now *reproducible from the input recording*.
Everything the apps compute deterministically (stations, ballistics, scoring, match engine, Codables) is
bit-identical to the real Swift code.

## Verification (all green)
* `tools/golden-shooter-swift` depends on the **real** PinlineCore/RidgeshotCore by path and emits
  `tests/golden.json` (2.3 MB): stations for 8 seeds × 3 formats × target modes from the real `RangeBuilder`;
  full matches played through the real `MatchEngine` (shots built with the real `Shot` Codable, real
  `ArrowPhysics`/`BulletPhysics`/`Scoring` cross-checked bit-for-bit at generation time); shoot-off; scripted
  shots with per-step traces from the reference sim; `exp/sincos` bit vectors.
* The reference sim cannot be replayed against the real engine bit-for-bit (system RNG, `Date()`), so at
  generation time Pinline's real `ShotEngine` (its `now` clock is injectable) is driven in lock-step at
  dt = 1/64 (exact in binary): stage, `holdSeconds`, firing step, `aimAdjust` (≤1e-9: libm vs `dexp`) and the
  finalize formula all match over 5.6k ticks. Ridgeshot's `ShotEngine` reads `Date()` directly (no injectable
  clock) and is a constant-for-constant copy (see the table; checked by reading the diff).
* `cargo test -p shooter-core` replays all of it bit-for-bit; `node web/shooter-wasm-parity.mjs` replays it
  through the WASM build (1374 checks); `relay/shooter-e2e.mjs` plays 4 full matches through the relay.
Regenerate: `cd tools/golden-shooter-swift && ./gen.sh && swift run -c debug golden ../../crates/shooter-core/tests/golden.json`.

## Netplay
Matches stay turn-based. The shooter's browser sends `{k:"shooter", t:"shot", script, shot}`: `script` is the
run-length recording of the fixed-step inputs (`[[n, aimX, aimY, action, aid], …]`, aim quantised to 1 mm and
sampled at 20 Hz so a 10 s hold is < 10 KB, under the relay's 16 KB cap); `shot` is the claimed result as the
exact Swift-compatible JSON. The receiver re-runs `run_script` from the shot seed both sides derive and
**rejects any shot that differs by a single bit** — the deterministic core makes cheating on web↔web matches
impossible without a server. Matches/shots cross the relay as JSON text (u64 seeds exact). iOS ↔ web play
through Game Center / iMessage keeps today's trust model (a Swift `Shot` is accepted as-is via
`record_shot_json`; Swift has no input script to replay).
Known app quirk preserved: `currentStation` returns nil in a shoot-off (`endIndex = endsCount` is past the
generated stations), so a tie is reported as `tiedAwaitingShootOff` and the web page offers a rematch.

## Portable payload codec (`codec.rs`)
iOS `MatchPayloadCodec`: `"z." + base64(LZFSE(JSON))` (raw base64 JSON = legacy). LZFSE exists only in Apple's
Compression framework, so web/Android get **`"d." + base64(zlib(JSON))`** (RFC 1950 zlib/deflate, decodable
everywhere; `miniz_oxide` here, `Compression.framework`'s `COMPRESSION_ZLIB`/`zlib` on iOS). Decoder accepts
`d.` and legacy raw base64; `z.` is rejected with a clear error off-Apple. Proposed iOS change (apps are not
touched here): keep decoding `z.`, add decoding `d.`, and emit `d.` for matches that include a web/Android
player. Raw JSON stays under `shotsByPlayer` flat-array form on both sides.
