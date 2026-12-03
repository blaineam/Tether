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
