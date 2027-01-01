# kern-core — data provenance and licensing notes

Findings from `Kern/Resources/Dictionary/PROVENANCE.txt` and the build tools
(checked 2026-12-02). Not legal advice; re-verify before a public launch.

| Data (in `data/`) | Source | Status for a web build |
|---|---|---|
| `kern.dawg` (119,383 words) | ENABLE word list (`enable1.txt`, public domain) minus a hand-kept exclusion list and two lists produced by yes/no lookups against the device dictionary. The outputs are subsets of the public-domain ENABLE list. | **OK to ship.** No third-party dictionary content is in the DAWG. |
| `common.txt` (21,282 words, rank = line) | hermitdave/FrequencyWords `en_50k` (MIT; derived from the 2018 OpenSubtitles corpus), intersected with ENABLE, gated by Kern's own rules. | **OK with attribution.** Ships only a frequency-ordered list of ordinary words, not subtitle text. Keep the MIT credit (below); the OpenSubtitles corpus has its own terms, so the owner should accept that residual risk knowingly. |
| `worlds/*.resonance.txt` | Authored in the Kern repo (themed word lists). | **OK to ship** (first-party). |
| Word **definitions** | The iOS app shows the player's on-device dictionary (Apple's New Oxford American Dictionary via the system definition sheet). | **Not shipped, not available on the web.** Apple's dictionary content must not be redistributed. The web client therefore shows no definitions. A web "define" feature would need a different, clearly licensed source (e.g. Wikipedia/Wiktionary links out, noting Wiktionary's CC BY-SA terms). |

Attribution to carry in any shipped web build:

> Word frequency ordering derived from hermitdave/FrequencyWords (MIT License).
> Word validity from the ENABLE word list (public domain).

The full MIT notice ships with the web page as `web/public/kern/data/NOTICE.txt`.

## Parity notes
* Seeds use SHA-256 (`sha256.rs`), replacing CryptoKit; first 8 bytes big-endian.
* Swift's `shuffle(using:)` / `Int.random(in:using:)` (Lemire bounded draw) are reproduced in `rng.rs`.
* Days are explicit (year, month, day) — the player's local calendar day, as in the app. No `Date`/`Calendar` in the core; Easter uses day numbers.
* All floating-point is IEEE `+ - * /` and `round` — no libm transcendental functions, so Apple vs WASM libm cannot differ.
* Swift precedence trap: `seed ^ hash &+ n &* K` is `(seed ^ hash) &+ (n &* K)`.

## Regenerating the golden vectors
```
cd tools/golden-kern && swift build -c release && .build/release/golden-kern ../../crates/kern-core/tests/golden.json
cargo test -p kern-core
wasm-pack build crates/kern-wasm --target nodejs --release --out-dir ../../web/pkg-node-kern && node web/kern-wasm-parity.mjs
```
