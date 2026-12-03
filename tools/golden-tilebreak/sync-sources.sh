#!/bin/sh
# Copies the app's plain-Foundation sources next to the golden tool (read-only use of the app repo).
# The copies are git-ignored; Tilebreak is never modified.
set -e
SRC="${TILEBREAK_GAME_DIR:-$HOME/Documents/mine/Personal/Apps/Tilebreak/Tilebreak/Game}"
DST="$(cd "$(dirname "$0")" && pwd)/Sources/golden/app"
mkdir -p "$DST"
for f in Model/Layout Model/Board Model/Tile Model/TileSet Model/Position Model/GameMode Rules/MatchRules Scoring/ScoreEngine; do
  cp "$SRC/$f.swift" "$DST/$(basename $f).swift"
done
# Reference copies (not compiled into logic checks, kept for diffing/auditing).
mkdir -p "$DST/ref"
for f in Rules/SolvableGenerator Rules/Solver; do cp "$SRC/$f.swift" "$DST/ref/$(basename $f).swift.txt"; done
shasum -a 256 "$DST"/*.swift "$DST"/ref/* > "$DST/SOURCES.sha256"
echo "synced to $DST"
