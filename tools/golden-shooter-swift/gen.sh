#!/usr/bin/env bash
# Regenerate PinlineGen.swift / RidgeshotGen.swift from Gen.swift.tmpl.
set -euo pipefail
cd "$(dirname "$0")"
sub() { sed -e "s/{{CORE}}/$1/g" -e "s/{{GAME}}/$2/g" -e "s/{{GAME_CAP}}/$3/g" -e "s/{{IDX}}/$4/g" -e "s/{{PER_END}}/$5/g" \
  -e "s/{{PHYS}}/$6/g" -e "s/{{PINARG}}/$7/g" -e "s/{{STAGETYPE}}/$8/g" -e "s/{{RAISING}}/$9/g" -e "s/{{HOLDING}}/${10}/g" \
  -e "s/{{FIRED}}/${11}/g" -e "s/{{OVERHELD}}/${12}/g" -e "s/{{BEGIN}}/${13}/g" -e "s/{{FIRE}}/${14}/g" -e "s/{{MODES}}/${15}/g" -e "s|{{CLOCKLINE}}|${16}|g" -e "s|{{ENGINE_GUARD}}|${17}|g" Gen.swift.tmpl; }
sub PinlineCore pinline Pinline arrowIndex arrowsPerEnd ArrowPhysics chosenPinYards DrawStage drawing fullDraw released overdraw beginDraw release \
  '[.olympic, .animalsOnly]' 'eng.now = { Date(timeIntervalSinceReferenceDate: clock) }' '' > Sources/golden/PinlineGen.swift
sub RidgeshotCore ridgeshot Ridgeshot shotIndex shotsPerEnd BulletPhysics chosenHoldoverYards ShotStage raising holding fired overheld beginAim fire \
  '[.olympic, .animalsOnly, .steelOnly, .bottleBlast]' '' 'return 0 // RidgeshotCore.ShotEngine reads Date() directly (no injectable clock); verified by diff review, see DESIGN.md' > Sources/golden/RidgeshotGen.swift
