# Security Audit

- **Last audit:** 2026-12-09 (AI-assisted, Claude, iterative loop)
- **Audited commit:** 65d4e7b (main at audit start)
- **Result:** owner action pending (see below)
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

## Owner action required
- Add a Cloudflare rate-limiting rule on `/ws/*` and `/api/new` per IP (the Worker cannot rate-limit connection attempts; 5-char codes are guessable by enumeration, 4-char codes trivially so).
- Deploy the relay to activate findings 3, 5 and the headers (clients unaffected: native apps send no Origin; only a browser page hosted on a different origin than the relay would break, none are in this repo).
- No SECURITY.md / Dependabot / CI workflows exist (repo has no remote). Add if the repo is published.
- Seat CSP `connect-src` still allows any `ws:`/`wss:` host; tighten to `'self'` after confirming Safari/WebKit behaviour in QA.

## History
| Date | Commit | Passes | Result |
|------|--------|--------|--------|
| 2026-12-09 | 65d4e7b | 2 | fixes applied, owner action pending |
