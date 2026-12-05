#!/usr/bin/env bash
# Start the relay locally (wrangler dev on a free port), run every two-client end-to-end script against it, stop it.
set -euo pipefail
cd "$(dirname "$0")/../relay"
PORT="$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])')"
LOG="$(mktemp -t tether-relay.XXXXXX)"
npx wrangler dev --port "$PORT" --ip 127.0.0.1 >"$LOG" 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null || true; wait $PID 2>/dev/null || true' EXIT
for _ in $(seq 1 90); do curl -sf "http://127.0.0.1:$PORT/api/new" >/dev/null 2>&1 && break; sleep 1; done
curl -sf "http://127.0.0.1:$PORT/api/new" >/dev/null || { echo "relay did not start:"; tail -20 "$LOG"; exit 1; }
for t in e2e.mjs e2e-kern.mjs e2e-tilebreak.mjs e2e-wiseflyer.mjs zap-e2e.mjs shooter-e2e.mjs; do
  echo "== $t"; node "$t" "127.0.0.1:$PORT"
done
