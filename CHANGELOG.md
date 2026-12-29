# Changelog

## Unreleased (seat-perf)

### Fixed
- Seat page: when video keeps arriving but none of it can be shown, the page asks for a key frame after about half a second even while buttons are being pressed. It used to put the request off for up to four seconds during input, so such a freeze lasted about 3.3 s while playing and 1.2 s otherwise; it is about 1.3 s either way now (simulated link, desktop Chrome). Connection details show how the last freeze went: `froze 2x, 1.3 s, lost data` (or `no data`, `decoder`, `not drawn`), so a screenshot tells the causes apart. Not measured on a phone.
- Seat page: tapping buttons no longer makes the picture and sound lag more. The page holds the picture back by the round trip while packets are being lost (and by half of it on a far link), and it took the round trip from its own ping. Chrome puts ordinary messages aside for up to about 90 ms after a touch, so while someone taps the ping reads far too long. It now goes by the connection's own measurement (`linkRtt`), and the target moves in steps of 20 ms. Measured with desktop Chrome and emulated touches against the real engine over a simulated 60 ms link, tapping: held back 39 ms before and 11 ms now on a clean link, 154 ms before and 102 ms now at 3 % loss; 60 fps in every run, before and after. Not measured on a phone. The ping in Connection details is the connection's own too.
- Seat page: sideways, the phone drew every video frame twice, so the picture lagged and dropped frames. Since the pad is drawn sideways again (#7) it was one full-width layer over the picture with an opacity around its parts, and the browser has to draw such a group into a side buffer first, on every video frame, pressed or not. The pad is now two pieces, one per hand, that end before the picture starts, and each control carries its own see-through look. Some upright pads (SG-1000, Master System, Atari 5200 and 7800, PSP) had the same second pass from the same opacity; it is gone there too. The controls look and work as before. Measured in desktop Chrome with a software GPU and a live 60 fps H.264 stream, N64 pad sideways: 25 ms of drawing per frame with no pad (before #7), 45 ms after #7, 30 ms now; with buttons held and a stick moving, 48 ms before this and 36 ms now. The frame rate itself did not separate the versions on that machine, and no phone was measured. `qa/seat-layers.mjs` (new, in CI) counts the drawing passes for every pad both ways round and fails on a second one.
- Seat page: the picture no longer collapses to a frame a second when a guest on a lossy or far-away link starts playing. The offer listed H.264 alone (`setCodecPreferences`), which drops the retransmission format (`video/rtx`), and the Parlor host cannot resend a lost packet to a guest that did not offer it: every lost packet froze the picture until the next keyframe. The offer now lists H.264 and `video/rtx` (`videoCodecs`). While the browser is asking for resends the picture is held back by a round trip plus 40 ms (60 to 200 ms, `bufferMs`, read from the video receiver's own report every 2 s), so a repair arrives before its frame is due; nothing is held ten seconds after the last one. A press or release is echoed twice, a frame apart, so one lost input packet costs 16 ms and not 50 to 100. Real Chrome against the Parlor Mac host over a simulated 90 ms round trip with 2 % loss, pressing a button: 3 frames a second before, 29.7 and no freeze after (Parlor docs/REMOTE-SEAT.md). `qa/seat-pure.mjs` covers the three rules. Not verified on a real link or on phones.
- Seat page, generic (unskinned) pad: a button could stay held after a resize or full screen change (the pad's cached rectangles were dropped and the release skipped its refresh; the move pass then threw). The rectangles are now re-measured on demand in press, move and release, the held mask is recomputed from the live pointer map, and everything is released on pointer cancel, lost capture, blur, tab hide and when the pad is rebuilt mid-press (release() also never reached the generic pad before).
- Seat page: Full screen hides itself when `document.fullscreenEnabled` is false, and an enter followed by an exit within 500 ms (an Android WebView whose client lacks `onShowCustomView`) counts as a failure: the entry hides and a toast says so.
- Seat page, Android feel (a friend on a phone: frame rate fell to 0-1 fps whenever buttons were pressed, worse with several fingers): the input path no longer does layout or builds anything per touch. Each move used to read the pad's geometry from the page (a forced layout), rebuild maps, sets and arrays for every finger, and rewrite SVG attributes; now a finger's move only records its position and one pass per frame routes every finger (cost per finger, nothing rebuilt), and the pad and the host hear about it only when the result changes. Held-button messages are built without `JSON.stringify`, the gamepad is polled only while one is connected, haptic ticks are spaced 35 ms apart. Nothing here could be measured on a device from this machine: the mechanism is reasoned from the code (see the PR), not profiled.
- Seat page: the frame rate shown (and the stall watchdog) now counts frames the video element put on screen, not `requestVideoFrameCallback` calls on the page's own thread, which lose every frame that finishes while the thread is busy and read as 0-1 fps exactly when input is heaviest.
- Seat page: a burst of input, or a page that was itself blocked, can no longer trigger "picture stalled, asking for a new frame" (a keyframe is the costliest thing the host sends: asking while the thread was busy made a freeze worse). A picture frozen for 4 s is still asked about.
- Seat page: the picture can no longer move. The ping/fps/Mbps/loss/stalled tags, Games, CRT and Haptics used to be a wrapping row under the picture, so a longer tag moved the picture up and down. The picture now has a box decided by the window alone (a fixed 30 px bar, the picture, the pad); the numbers are an overlay in the picture's corner.
- Seat page: on a phone no control overlaps another or sits on the picture. Upright: the picture on top, the pad under it. Sideways: each hand's controls live in the margin beside the picture (worked out from the picture's own shape, 4:3 or 16:9); where the shape leaves too little room the pad is drawn smaller, down to half size, and past that the picture narrows. NDS Select (anchored to the wrong edge in the skin data) is placed by the margin it is in.
- Seat page: Full screen works through the standard or the `webkit` API, hides itself where neither exists, hides itself and says so if the host app refuses (Android WebView without custom-view support), and reports its state as `fullscreenElement` and `<html data-fullscreen>`. No JavaScript bridge.

### Changed
- Seat page: connection details (ping, fps, Mbps, lossy link, picture stalled) are off by default and live behind one switch: Menu > Connection details, a long press on the player chip, or `?debug=1` in the link (remembered as `seat.debug`). While off, the stats, frame telemetry and per-frame timestamps do not run at all.
- Seat page: Games, CRT look, Haptics, Full screen and Connection details are one small menu button that opens a layer over the picture, not a row of buttons.

### Added
- `qa/seat-pure.mjs` (node, no browser; workflow `seat-page`, soren `seat-pure`): pad geometry for all 29 skins at 360x640, 412x915, 915x412, 640x360 and 768x1024 (no overlap, nothing over the picture, nothing off screen), touch routing, send rate, coalescing, stall decisions, and a text check that the input path calls no layout API.

## Unreleased (security-2026-12-10)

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
