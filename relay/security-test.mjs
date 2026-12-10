import w from "./src/index.js";
const env={LOBBY:{idFromName:x=>x,get:()=>({fetch:async()=>new Response("ok")})}};
const r=async(o)=>(await w.fetch(new Request("https://r.example/ws/ABCDE",{headers:{Upgrade:"websocket",...(o?{Origin:o}:{})}}),env)).status;
import assert from "node:assert/strict";
// No Origin (native), same host, loopback and "null" are allowed; a foreign website is refused.
assert.deepEqual([await r(), await r("https://r.example"), await r("http://localhost:3000"), await r("null"), await r("https://evil.test")], [200, 200, 200, 200, 403]);
const codes=new Set();for(let i=0;i<200;i++){const j=await (await w.fetch(new Request("https://r.example/api/new"),env)).json();if(!/^[A-Z0-9]{5}$/.test(j.code))throw 1;codes.add(j.code)}assert.ok(codes.size > 150); console.log('relay security checks ok');

// Per-IP rate limits: a binding that denies must yield 429 on /api/new and /ws, and a throwing binding must not break service.
{
  const deny = { limit: async () => ({ success: false }) };
  const allow = { limit: async () => ({ success: true }) };
  const boom = { limit: async () => { throw new Error("down"); } };
  const get = async (path, e, h = {}) => (await w.fetch(new Request("https://r.example" + path, { headers: h }), { ...env, ...e })).status;
  assert.equal(await get("/api/new", { RL_NEW: deny }), 429);
  assert.equal(await get("/ws/ABCDE", { RL_WS: deny }, { Upgrade: "websocket" }), 429);
  assert.equal(await get("/api/new", { RL_NEW: allow }), 200);
  assert.equal(await get("/api/new", { RL_NEW: boom }), 200);
  const keys = [];
  await w.fetch(new Request("https://r.example/api/new", { headers: { "CF-Connecting-IP": "203.0.113.9" } }), { ...env, RL_NEW: { limit: async (o) => { keys.push(o.key); return { success: true }; } } });
  assert.deepEqual(keys, ["203.0.113.9"]);
}

// Seat CSP must not allow arbitrary ws/wss hosts.
{
  const { readFileSync } = await import("node:fs");
  const h = readFileSync(new URL("../web/public/_headers", import.meta.url), "utf8");
  const csp = h.split("\n").filter(l => l.includes("connect-src"));
  assert.ok(csp.length > 0);
  for (const l of csp) {
    const m = l.match(/connect-src ([^;]*);/);
    assert.ok(m, "no connect-src");
    assert.deepEqual(m[1].trim().split(/\s+/).sort(), ["'self'", "ws://127.0.0.1:*", "ws://[::1]:*", "ws://localhost:*"].sort());
  }
}
console.log("relay rate-limit + CSP checks ok");

// Optional live check: LIVE_RELAY=https://host node security-test.mjs asserts the deployed seat CSP.
if (process.env.LIVE_RELAY) {
  const res = await fetch(new URL("/seat/", process.env.LIVE_RELAY));
  const all = res.headers.get("content-security-policy") || "";
  const m = all.match(/connect-src ([^;,]*)/);
  assert.ok(m, "live seat page has no connect-src");
  assert.deepEqual(m[1].trim().split(/\s+/).sort(), ["'self'", "ws://127.0.0.1:*", "ws://[::1]:*", "ws://localhost:*"].sort());
  console.log("live seat CSP ok");
}
