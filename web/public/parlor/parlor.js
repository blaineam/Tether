// SPDX-License-Identifier: AGPL-3.0-or-later
// Browser guest for Parlor remote play. Speaks the Tether relay protocol (JSON over WebSocket) and the same
// lobby-control + netcode messages as the native apps; the WASM module owns the deterministic game.
import init, { Guest } from "./pkg/parlor_netplay_web.js";

const $ = (id) => document.getElementById(id);
const q = new URLSearchParams(location.search);
const token = crypto.randomUUID();
const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { return null; } };
$("code").value = (q.get("c") || "").toUpperCase();
$("name").value = store("parlor.name") || "Guest";
// "Open in the Neon Parlor app": Android uses an intent link (opens the app, else the Play Store; the verified
// App Link normally opens the app straight from the invite); iPhone/iPad/Mac use the app's own scheme, since a
// same-site https link never hands off to an app by tapping. Always optional: the web join below keeps working.
(() => {
  const code = (q.get("c") || "").toUpperCase();
  if (!/^[A-Z0-9]{4,8}$/.test(code)) return;
  const ua = navigator.userAgent, a = $("openlink");
  let href = "";
  if (/Android/i.test(ua)) href = `intent://${location.host}/parlor/?c=${code}#Intent;scheme=https;package=com.blainemiller.parlor;end`;
  else if (/iPhone|iPad|iPod|Macintosh/i.test(ua)) href = `neonparlor://join?c=${code}`;
  if (!href) return;
  a.href = href;
  $("openapp").style.display = "block";
})();
let ws, myId = null, peers = new Map(), roster = null, ready = false, guest = null, firstRoster = true, joinedLate = false;
let masks = 0, started = false, audioCtx, audioT = 0, mySlots = [];

function send(data, to) { if (ws?.readyState === 1) ws.send(JSON.stringify(to == null ? { t: "msg", data } : { t: "msg", data, to })); }
const pl = (t, o = {}) => ({ k: "pl", t, tok: token, ...o });

$("joinBtn").onclick = () => {
  const code = $("code").value.trim().toUpperCase();
  if (code.length < 4) { $("jerr").textContent = "Enter the room code."; return; }
  store("parlor.name", $("name").value);
  $("jerr").textContent = "";
  // `?relay=host` lets the page be served elsewhere (local testing) while using a given relay.
  // Honoured only for loopback hosts, so a crafted link cannot redirect the join to another server.
  const rq = q.get("relay") || "";
  const relay = /^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/.test(rq) ? rq : "";
  const proto = relay ? "ws" : location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${relay || location.host}/ws/${encodeURIComponent(code)}`);
  ws.onerror = () => { $("jerr").textContent = "Couldn't reach the room."; };
  ws.onclose = (e) => { if (!started) { if ($("lobby").style.display === "none") $("jerr").textContent = e.code === 1006 ? "That room is full or doesn't exist." : "Disconnected."; } else hud("Disconnected", true); };
  ws.onopen = () => { ws.send(JSON.stringify({ t: "name", name: $("name").value.slice(0, 20) })); $("rcode").textContent = code; };
  ws.onmessage = (ev) => onRelay(JSON.parse(ev.data));
  audioCtx ||= new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 44100 });
};

function onRelay(m) {
  if (m.t === "welcome") { myId = m.id; peers = new Map(m.peers.map((p) => [p.id, p.name])); sendHello(); }
  else if (m.t === "join") peers.set(m.peer.id, m.peer.name);
  else if (m.t === "rename") { peers.set(m.id, m.name); renderRoster(); }
  else if (m.t === "leave") { peers.delete(m.id); renderRoster(); }
  else if (m.t === "msg" && m.data) {
    if (m.data.k === "np" && guest) { guest.handle(m.from, JSON.stringify(m.data), performance.now()); }
    else if (m.data.k === "pl" && m.data.t === "roster") onRoster(m.data);
  }
}
function sendHello() { send(pl("hello", { couch: 1, spec: $("watch").checked, core: "bumperbash", crc: "" })); }
setInterval(() => { if (ws?.readyState === 1 && myId !== null && !roster?.members.some((x) => x.tok === token)) sendHello(); }, 1500);

function onRoster(r) {
  if (firstRoster) { firstRoster = false; joinedLate = !!r.started; }
  roster = r;
  if (r.game.core !== "bumperbash") { $("jerr").textContent = "This page only plays Bumper Bash. Use the Parlor app for other games."; ws.close(); return; }
  $("join").style.display = "none"; $("lobby").style.display = ""; $("rgame").textContent = r.game.title;
  renderRoster();
  const me = r.members.find((x) => x.tok === token);
  if (r.started && me && !guest) startGame(r, me);
}
function renderRoster() {
  if (!roster) return;
  $("roster").innerHTML = "";
  for (const m of roster.members) {
    const d = document.createElement("div"); d.className = "row";
    const c = document.createElement("span"); c.className = "chip" + (m.spec ? " spec" : ""); c.textContent = m.spec ? "WATCH" : m.slots.map((s) => "P" + (s + 1)).join("+");
    const n = document.createElement("span"); n.textContent = (peers.get(m.peer) || (m.peer < 0 ? "Away" : "Player")) + (m.tok === token ? " (you)" : "");
    const r = document.createElement("span"); r.style.marginLeft = "auto"; r.textContent = m.spec ? "" : m.ready ? "Ready ✓" : "…";
    d.append(c, n, r); $("roster").append(d);
  }
  const me = roster.members.find((x) => x.tok === token);
  $("readyBtn").style.display = me && !me.spec ? "" : "none";
  $("readyBtn").textContent = me?.ready ? "Not ready" : "I'm ready";
}
$("readyBtn").onclick = () => { const me = roster?.members.find((x) => x.tok === token); send(pl("ready", { on: !me?.ready })); };
$("rename").value = $("name").value;
$("rename").onchange = () => { store("parlor.name", $("rename").value); ws?.send(JSON.stringify({ t: "name", name: $("rename").value.slice(0, 20) })); };

async function startGame(r, me) {
  started = true;
  await init();
  mySlots = me.slots;
  const slots = r.members.reduce((n, m) => n + m.slots.length, 0) || 1;
  guest = new Guest(JSON.stringify({ slots, local: me.slots, host: 0, spectator: !!me.spec, delay: r.delay, maxpred: r.pred, join: joinedLate && !me.spec }));
  $("lobby").style.display = "none"; $("game").style.display = "flex";
  window.__parlor = { guest, token };
  loop();
}

const keys = { ArrowUp: 4, KeyW: 4, ArrowDown: 5, KeyS: 5, ArrowLeft: 6, KeyA: 6, ArrowRight: 7, KeyD: 7, KeyZ: 0, KeyX: 8, Space: 8, KeyJ: 0, KeyK: 8, Enter: 3 };
addEventListener("keydown", (e) => { if (e.code in keys) { masks |= 1 << keys[e.code]; e.preventDefault(); audioCtx?.resume(); } });
addEventListener("keyup", (e) => { if (e.code in keys) { masks &= ~(1 << keys[e.code]); e.preventDefault(); } });
for (const b of document.querySelectorAll(".pb[data-b]")) {
  const bit = +b.dataset.b;
  b.addEventListener("pointerdown", (e) => { masks |= 1 << bit; b.classList.add("on"); audioCtx?.resume(); e.preventDefault(); });
  for (const t of ["pointerup", "pointercancel", "pointerleave"]) b.addEventListener(t, () => { masks &= ~(1 << bit); b.classList.remove("on"); });
}

const ctx = $("cv").getContext("2d");
let next = performance.now(), lastStatus = 0, stalls = 0;
function hud(text, bad) { const s = document.createElement("span"); if (bad) s.className = "bad"; s.textContent = text; $("hud").replaceChildren(s); }
function loop() {
  const now = performance.now();
  if (next < now - 250) next = now;
  let n = 0;
  while (next <= now && n++ < 5) {
    const r = guest.tick(new Uint16Array(mySlots.map(() => masks)), now);
    if (r === 1) { ctx.putImageData(new ImageData(new Uint8ClampedArray(guest.frame_rgba()), guest.frame_width(), guest.frame_height()), 0, 0); pushAudio(guest.take_audio()); }
    else if (r === -1) { hud("Remote play stopped", true); return; }
    flush(now);
    next += (1000 / 60) * guest.time_scale();
  }
  flush(now);
  if (now - lastStatus > 500) {
    lastStatus = now;
    const st = JSON.parse(guest.status());
    const wait = st.stall_ticks > stalls + 15; stalls = st.stall_ticks;
    const ev = st.events.map((e) => e.type === "desync" ? "Out of sync. Fixing…" : e.type === "resynced" ? "Back in sync" : "").filter(Boolean)[0];
    const parts = [];
    if (st.rtt_ms > 0) parts.push(Math.round(st.rtt_ms) + " ms");
    if (ws.readyState !== 1) parts.push("Disconnected");
    else if (wait) parts.push("Waiting for other players…");
    if (ev) parts.push(ev);
    const h = document.createDocumentFragment();
    for (const p of parts) { const s = document.createElement("span"); if (/Wait|Discon|Out/.test(p)) s.className = "bad"; s.textContent = p; h.append(s); }
    $("hud").replaceChildren(h);
  }
  requestAnimationFrame(loop);
}
function flush(now) {
  for (const o of JSON.parse(guest.drain(now))) { try { send(JSON.parse(o.text), o.to ?? undefined); } catch { /* ignore */ } }
}
function pushAudio(pcm) {
  if (!audioCtx || audioCtx.state !== "running" || pcm.length < 2) return;
  const frames = pcm.length >> 1, buf = audioCtx.createBuffer(2, frames, 44100);
  const l = buf.getChannelData(0), r = buf.getChannelData(1);
  for (let i = 0; i < frames; i++) { l[i] = pcm[2 * i] / 32768; r[i] = pcm[2 * i + 1] / 32768; }
  const src = audioCtx.createBufferSource(); src.buffer = buf; src.connect(audioCtx.destination);
  const t = audioCtx.currentTime; if (audioT < t + 0.02) audioT = t + 0.05; if (audioT > t + 0.4) return;
  src.start(audioT); audioT += buf.duration;
}
