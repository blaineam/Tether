# Changelog

## Unreleased (security-2026-12-10)

### Fixed
- Seat page: in a desktop browser (mouse and keyboard, no touch) the on-screen controller is a small fallback, at most 24% of the window height and 1x scale, so the game picture keeps the room. Phones and tablets keep the large pad.

### Security
- Web: peer-supplied ids can no longer reach `Object.prototype` (match scores use a null-prototype object); Kern word lists are HTML-escaped; Shooter tone lookup is guarded; Kern resonance parsing strips every `*`.
- Web Kern: board dimensions from a peer board are coerced to integers before they reach the style attributes in `boardHTML` (letters were already escaped).
- Seat page CSP `connect-src` is now `'self'` plus loopback ws only (was any ws/wss host).
- Relay tests cover the per-IP rate limits and the CSP.

## Unreleased (seat-polish)

### Added
- Seat page: era-accurate pads. Each system draws its own controller (shell colour, button shapes, colours and labels: NES red A/B pill pad, SNES four coloured diamond with shoulders, Genesis 6-button, GB/GBC/GBA shells, SMS, PC Engine, Lynx, Atari, Jaguar, N64 stick and C buttons, PlayStation symbols, Neo Geo Pocket, WonderSwan, Virtual Boy, Flash keys...), portrait and landscape, from `web/public/seat/skins.json`, which Parlor generates from the same Classic skins its iOS and Android touch controls use (`scripts/export-seat-skins.sh` in the Parlor repo). Touch routing is the app's: multi-touch, sliding between buttons, D-pad dead zone and diagonals, analog sticks.
- Seat page: the host's seat message may carry `sys` (the running system id); hosts that do not send it still work (layout name picks the nearest skin, unknown layouts keep the generic pad).
- Seat page: Haptics on/off button (remembered per device; follows Parlor's own Haptics setting inside the app).
- Seat page: stall watchdog. If no picture frame is shown for 700 ms while connected, the page asks the host for a keyframe (`{"t":"key","why":"stall"}` on the control channel, ignored by older hosts), gives the jitter buffer some room and keeps asking with back-off until frames flow.
- `qa/seat-test.mjs` (headless Chromium) and `qa/seat-shots.mjs` (a PNG per system and orientation); soren suite `seat-page`.

## Unreleased (relay-app-links)

### Added
- Relay serves `/.well-known/assetlinks.json` and `/.well-known/apple-app-site-association` from `relay/app-links.json` so Parlor invite links (`/parlor/?c=CODE`) can open the native apps (Android App Links, Apple universal links). Parlor guest page gains an "Open in the Neon Parlor app" button (Android intent link; `neonparlor://room` on Apple). Test: `npm run test:applinks`.

## Unreleased (sec-audit-2026-12)

### Security
- Relay: WebSocket upgrades from foreign browser origins are refused (native clients send no Origin and are unaffected; same-host and loopback origins allowed).
- Relay: display names are stripped of control and bidi-override characters; room codes from `/api/new` use unbiased sampling; Workers observability disabled explicitly (no-logs rule).
- Web guest client: peer-supplied numbers are coerced before reaching `innerHTML` (color game scores, Tilebreak race standings and counts); Shooter's escaper now covers quotes (attribute context); `?relay=` overrides in Parlor and Seat honoured for loopback only.
- Web: baseline headers on every page (nosniff, no-referrer, object-src/base-uri/form-action restrictions).
- TetherKit: plaintext `ws://` only for loopback/LAN hosts, all other hosts forced to `wss://`; lobby codes ASCII-only; inbound frames capped at 256 KB.
- Dependencies: serde/serde_json bumped (RUSTSEC-2026-0649/0650/0659); relay lockfile updated (wrangler/miniflare/ws advisory, dev tooling only).
- Added `relay/security-test.mjs` (`npm run test:security`).
