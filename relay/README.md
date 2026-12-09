# Tether relay (Cloudflare Worker, free plan)

One Durable Object per lobby code forwards small JSON messages between up to 8 peers.
Stores nothing, logs nothing; rooms vanish when the last peer leaves. The same Worker
serves the web guest client (`../web/public`).

Protocol (WebSocket `/ws/<CODE>`; `GET /api/new` returns a fresh code):
- server → client: `welcome {id, host, peers}`, `join {peer}`, `rename {id,name}`, `leave {id, host}`, `msg {from, data}`
- client → server: `name {name}`, `msg {data, to?}` (omit `to` to broadcast)
- limits: 8 peers, 16 KB/msg, 40 msg/s/peer. Host = lowest peer id; migrates on leave.

App links: `app-links.json` drives `/.well-known/assetlinks.json` (404 until the Android `sha256_cert_fingerprints` are filled in) and `/.well-known/apple-app-site-association` (Parlor, `/parlor/*`). Test: `npm run test:applinks`. The Parlor guest page shows "Open in the Neon Parlor app".

Dev: `npm install && npx wrangler dev --port 8799`, then `node e2e.mjs localhost:8799`.
Deploy: `npx wrangler deploy` (free plan; SQLite-backed Durable Objects).
Rebuild the web WASM first: `wasm-pack build crates/triadd-wasm --target web --release --out-dir ../../web/pkg && cp -R web/pkg web/public/pkg`.
