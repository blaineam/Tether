#!/usr/bin/env bash
# Build the Node-target WASM packages the parity and relay tests load, for any that are missing.
#   scripts/build-wasm-node.sh [--force]
set -euo pipefail
export PATH="$HOME/.cargo/bin:$PATH"   # a Homebrew rust formula would shadow rustup (no wasm32 target)
cd "$(dirname "$0")/.."
force="${1:-}"
build() {  # <crate> <out dir under web/> <entry file>
  if [ "$force" != "--force" ] && [ -f "web/$2/$3" ]; then return 0; fi
  echo "== wasm-pack $1 -> web/$2"
  wasm-pack build "crates/$1" --target nodejs --release --out-dir "../../web/$2" >/dev/null
}
build triadd-wasm pkg-node triadd_wasm.js
build kern-wasm pkg-node-kern kern_wasm.js
build tilebreak-wasm pkg-node-tilebreak tilebreak_wasm.js
build wiseflyer-wasm pkg-node-wiseflyer wiseflyer_wasm.js
build zap-wasm pkg-zap-node zap_wasm.js
