#!/usr/bin/env bash
# Build crates/triadd-ffi into swift/TetherKit/Frameworks/TriAddFFI.xcframework
# (ios device, ios simulator, macOS; arm64 only). Usage: scripts/build-xcframework.sh
set -euo pipefail
export PATH="$HOME/.cargo/bin:$PATH"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/swift/TetherKit/Frameworks/TriAddFFI.xcframework"
TARGETS=(aarch64-apple-ios aarch64-apple-ios-sim aarch64-apple-darwin)
cd "$ROOT"
for t in "${TARGETS[@]}"; do
  rustup target add "$t" >/dev/null
  cargo build -j 2 --release -p triadd-ffi --target "$t"
done
rm -rf "$OUT"
args=()
for t in "${TARGETS[@]}"; do
  args+=(-library "$ROOT/target/$t/release/libtriadd_ffi.a" -headers "$ROOT/crates/triadd-ffi/include")
done
xcodebuild -create-xcframework "${args[@]}" -output "$OUT"
echo "built $OUT"
