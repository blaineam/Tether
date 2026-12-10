# Security Audit

- **Last audit:** 2026-12-09 (AI-assisted, Claude, iterative loop)
- **Audited commit:** 65d4e7b (main at audit start)
- **Result:** fixed and deployed 2026-12-10
- **Method:** see AUDIT-PROMPT.md template (checklist + fix-until-clean loop); no heavy builds run (host load ban), so Swift and WASM changes are parse-checked only.

## Findings fixed
| # | Severity | Area | Summary | Fix commit |
|---|----------|------|---------|------------|
| 1 | Medium | Web guest (DOM XSS) | Peer-supplied score/progress fields went unescaped into innerHTML (color game, Tilebreak); a hostile room member or host could inject script into other guests. Now coerced to numbers. | sec-audit-2026-12 |
| 2 | Low | Web guest | Shooter escaper omitted quotes while used inside an aria-label attribute (peer display name). | same |
| 3 | Low | Relay | No WebSocket Origin check; any website could drive the relay from a visitor's browser. | same |
| 4 | Low | Web | `?relay=` override in Parlor/Seat let a crafted link point the join (name, seat secret, SDP) at an arbitrary server. Loopback only now. | same |
| 5 | Low | Relay | Names allowed control/bidi characters; room-code generator had modulo bias; logging not explicitly disabled. | same |
| 6 | Low | TetherKit | http/ws base URLs produced cleartext ws:// for any host; now only loopback/LAN. Frame size capped; code normalisation ASCII-only. | same |
| 7 | Low | Deps | serde_json RUSTSEC-2026-0649/0650/0659, yanked serde 1.0.229; ws advisory in wrangler dev tooling. | same |
| 8 | Info | Headers | Baseline headers added for all pages. | same |

## Accepted risks (do not re-raise)
- Room code is the only credential (design); rooms are ephemeral, unauthenticated, 8 peers max.
- A joining peer can send any `msg.data` (relay forwards opaque JSON up to 16 KB); clients must treat it as hostile (done in web client; wasm engines validate).

## Closed 2026-12-10
- Per-IP rate limits (`/api/new` 20/min, `/ws` 60/min) via the Workers Rate Limiting binding in `relay/wrangler.toml` (commit 7b3ba8e), now covered by `relay/security-test.mjs` (deny -> 429, binding failure does not break service, key is CF-Connecting-IP).
- Seat CSP `connect-src` tightened from `'self' wss: ws:` to `'self'` plus loopback ws (the `?relay=` dev override is loopback-only); test asserts no blanket ws/wss.
- Relay deployed with Origin check, name sanitising, headers and the rate limits (see CHANGELOG).
- SECURITY.md, Dependabot and CodeQL exist; the repo has a GitHub remote (blaineam/Tether).
- Not verifiable on the host: Safari/WebKit seat connect after the CSP change (QA runs only in the Hank guest).

## History
| Date | Commit | Passes | Result |
|------|--------|--------|--------|
| 2026-12-09 | 65d4e7b | 2 | fixes applied, owner action pending |
| 2026-12-10 | - | 1 | rate-limit tests, CSP tightened, relay deployed |
