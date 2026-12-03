# tilebreak-core / tilebreak-wasm

Rust port of the Tilebreak (Mahjong solitaire) engine: 23 layouts (7 classic, 16 arcade), seeded
solvable-board generation, hint solver, reshuffle/rescue, match rules (American/Strict), scoring,
undo, snapshots. Part of Tether: `Game` implements `tether_core::GameCore`.

## Gates
```
cargo test -j2 -p tilebreak-core                 # vs Swift golden vectors
wasm-pack build crates/tilebreak-wasm --target nodejs --release --out-dir ../../web/pkg-node-tilebreak
node web/tilebreak-parity.mjs                    # same vectors through WASM
wasm-pack build crates/tilebreak-wasm --target web --release --out-dir ../../web/public/tilebreak/pkg
cd relay && npm i && npx wrangler dev --port 8799 &  node e2e-tilebreak.mjs localhost:8799
```
Regenerate vectors: `tools/golden-tilebreak/sync-sources.sh && cd tools/golden-tilebreak && swift run -c release golden ../../crates/tilebreak-core/tests/golden.json`
(the tool compiles *copies* of the app's Layout/Board/Tile/TileSet/Position/GameMode/MatchRules/ScoreEngine
sources, git-ignored; the Tilebreak repo is never modified).

Current result: 552 boards (23 layouts x 2 rules x 12 seeds), 506 reshuffles, 115 full games / 10,690
actions, scoring table: Rust == Swift == WASM; 0 generation failures.

## What the golden tool does and does not prove
Real app code: layouts, tile pools, free-tile rule (`Board.isFree`), `MatchRules`, `ScoreEngine`, `Solver`'s
scoring formula via the stdlib `max(by:)`. **Seeded twins** (`Det.swift`, `DetGame.swift`, written for
this tool, same algorithm and RNG call order as the Rust): `SolvableGenerator`, the solver's ordering,
and a clock-free `GameState`. The Rust/Swift agreement on those is two transcriptions of the same
algorithm, not the shipping binary (which cannot be reproduced; see below).

## Nondeterminism in the real Tilebreak app (all replaced here)
1. `Board.init(layout:)` and `Board.init(layout:tiles:rng:)`: `SystemRandomNumberGenerator` (fallback deal; would trap for any sub-144 arcade layout).
2. `SolvableGenerator.pickPair`: `shuffled.shuffle()` on the free list.
3. `generateTilePairs`: `group.shuffled()` per group and `pairs.shuffle()`.
4. `pairUp` (reshuffle): `group.shuffled()`; `deal`: `shuffledPairs.shuffle()`.
5. `Dictionary(grouping:)` group iteration order (Swift hashes per process): changes which groups get paired first.
6. `Set<Position>.filter` (free positions) and `Board.tiles` dictionary iteration (`placedTiles`, `freeTiles`, `Array(board.tiles.values)`): order differs per process. This also makes `Solver.suggestPair` tie-breaks nondeterministic.
7. `LayoutCatalog.layout(for: .random / .arcadeRandom)`: `randomElement()`.
8. `GameState`: `Date()` clock for the speed bonus (time is input, not state).

## Port's explicit seeded API
- `Game::try_new(seed, layout_id, rules)`: one `SeededRng` (Splitmix64) drives the deal and then every later shuffle/rescue; snapshot stores its state.
- Shuffle = Fisher-Yates from the end drawing `next_int(i+1)`. Positions order `(z,y,x)`, groups by key string, boards are `BTreeMap`s. Hint ties keep the first pair in that order.
- `pick_layout(mode, seed)` replaces the random selector. Actions take `now_ms` (game-elapsed ms) instead of reading a clock.
- Numerics: only `+ - * /` and `round` on f64 (half away from zero, same as Swift): no libm table needed.
- Intentional deviation: generation failure after 8 attempts returns `None` instead of the app's unseeded fallback.

## Multiplayer (web/public/tilebreak, relay protocol in net.js)
Co-op: one shared board, host-ordered `tb-apply {seq, op, t, h}` replayed by guests with the host's timestamp; hash mismatch -> `tb-state` resync; late joiners get the state on join (<= ~7.5 KB, relay cap 16 KB). Race: every peer plays an identical board from the shared seed and broadcasts progress.
