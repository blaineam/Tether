# Tether

Portable deterministic game-core framework for cross-platform play (iOS ⇄ web ⇄ Android, later an emulator host).

- `crates/tether-core` — `GameCore` contract (step / snapshot / restore / state hash) + Splitmix64 RNG bit-identical to the Swift apps.
- `crates/triadd-core` — Tri-Add engine ported from `TriAddCore` (rounds, inversion schedule, match state, scoring). JSON is wire-compatible with the Swift `MatchState`.
- `crates/triadd-wasm` — browser/Node binding (u64 seeds cross as strings).
- `tools/golden-swift` — generates golden vectors + libm tables from the real Swift engine.

## Parity gates
```
cargo test                                  # native Rust vs Swift golden vectors
wasm-pack build crates/triadd-wasm --target nodejs --release --out-dir ../../web/pkg-node
node web/wasm-parity.mjs                    # WASM vs Swift golden vectors
```
Use rustup's toolchain (`PATH=$HOME/.cargo/bin:$PATH`); Homebrew rustc has no wasm32 target.

## Lesson recorded
Apple libm and WASM libm `pow` differ by 1 ulp, which changed the stored `step` in ~10% of rounds. Fixed with tables generated from Apple libm for positional difficulty (`det_tables.rs`). Regenerate with the golden tool whenever the difficulty curve changes.

## Zap (trivia, press-your-luck)
- `crates/zap-core` — port of `ZapCore`: seeded question order + answer shuffle, scoring, card grids / draws, `Match`/`GameSession`, `RealtimeMessage` (config/answer/flip/draw/rematch/hello; JSON identical to Swift's synthesized `Codable`), race/host/category rules from `RealtimeGameViewModel`. No transcendental math (scoring is one divide + round), so there is no libm table.
- `crates/zap-wasm` — browser/Node binding (u64 seeds as decimal strings; messages as the exact Swift JSON text).
- `tools/golden-zap-swift` — vectors from the real ZapCore incl. the real question bank → `crates/zap-core/tests/golden.json`
  (`cd tools/golden-zap-swift && swift run -c release golden ../../web/public/zap/packs ../../crates/zap-core/tests/golden.json`).
- Content: all 27 categories × 9 languages as pack JSON in `web/public/zap/packs/` (loaded by the page / passed to `load_pack`, nothing hardcoded). Questions are largely Open Trivia Database content, **CC BY-SA 4.0** — keep `web/public/zap/ATTRIBUTION.md` with the packs; ShareAlike covers the question data only, not code.
- Web: `web/public/zap.html` + `zap.js` (UI) + `zap-engine.js` (UI-free state machine shared with the e2e). The relay carries `{k:"zap", m:"<RealtimeMessage JSON text>"}` — text, so u64 seeds stay exact.
```
cargo test -p zap-core
wasm-pack build crates/zap-wasm --target nodejs --release --out-dir ../../web/pkg-zap-node
wasm-pack build crates/zap-wasm --target web --release --out-dir ../../web/public/pkg-zap
node web/zap-wasm-parity.mjs                # WASM vs Swift golden vectors
cd relay && npx wrangler dev --port 8799 &  node zap-e2e.mjs localhost:8799   # two-client duel through the relay
```
Race rules (faster correct answer draws; ties → host) are ported from the app's view model, which lives outside ZapCore, so they are covered by rule tests rather than Swift vectors.

## Wise Flyer
`crates/wiseflyer-core` (fixed-step integrator, models, ghosts; see its `DESIGN.md`), `crates/wiseflyer-wasm`, `tools/wiseflyer-ref-swift` (Swift reference + golden generator),
`web/public/wiseflyer/` (canvas page: solo + ghost, N-player race over the relay), gates `web/wiseflyer-parity.mjs` and `relay/e2e-wiseflyer.mjs`.
Web WASM: `wasm-pack build crates/wiseflyer-wasm --target web --release --out-dir ../../web/public/wiseflyer/pkg`.

## Kern (word game)
- `crates/kern-core` — Kern engine ported from `KernCore` (DAWG reader, seeded Wheel/Search/Chain boards, daily seeds via SHA-256, par + scoring, PlayClock). Data is passed in as bytes; see `crates/kern-core/NOTICE.md` for word-list licensing.
- `crates/kern-wasm` — browser/Node binding. `web/public/kern/` is the offline daily-puzzle page.
- `tools/golden-kern` — golden vectors from the real KernCore (405 dates × 3 modes, dictionary probes, solver, scoring, clock). Gates: `cargo test -p kern-core`, `node web/kern-wasm-parity.mjs`.

## Pinline & Ridgeshot (shared shooting engine)
- `crates/shooter-core` — one engine for both games: deterministic station generator, ballistics, scoring, `MatchEngine`, Swift-compatible `Match`/`Shot` JSON, a pure fixed-step `ShotSim` (`GameCore`: step / snapshot / restore / hash) and a portable zlib payload codec. See `crates/shooter-core/DESIGN.md` (transcendental-math decisions, netplay, codec).
- `crates/shooter-wasm` — browser/Node binding (`game` = `pinline` | `ridgeshot`).
- `tools/golden-shooter-swift` — vectors from the real PinlineCore/RidgeshotCore (+ a reference sim cross-checked against Pinline's real `ShotEngine`).
- `web/public/shooter/` — 2D scope view, touch-drag aim + hold/release, turn-based 2-player over the relay; every shot is re-simulated by the opponent.
```
cargo test -p shooter-core
wasm-pack build crates/shooter-wasm --target web --release --out-dir ../../web/public/shooter/wasm   # then delete the generated .gitignore/package.json
node web/shooter-wasm-parity.mjs            # WASM vs Swift golden vectors
cd relay && npx wrangler dev --port 8799 &  node shooter-e2e.mjs localhost:8799    # 4 full matches through the relay
```
