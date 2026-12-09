# Changelog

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
