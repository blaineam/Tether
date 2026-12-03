import { mountRename } from "/name-edit.js";
import init, { Game, constants_json, ghost_y_at } from "./pkg/wiseflyer_wasm.js";
import { Race, randomSeed } from "./wf-net.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const show = (id) => ["home", "lobby", "game"].forEach((s) => $(s).classList.toggle("hidden", s !== id));
const W = 390, H = 844;
await init();
const K = JSON.parse(constants_json());
const cv = $("cv"), ctx = cv.getContext("2d");
const COLORS = ["#ff6b5a", "#3b82f6", "#a855f7", "#14b8a6", "#ec4899", "#64748b", "#f97316", "#22c55e"];

let ws = null, me = { id: -1 }, hostId = -1, peers = new Map(), code = "";
let race = null, mode = "idle", pending = false, countdownEnd = 0, soloSeed = "", ghostJSON = null, endShown = false;

$("name").value = localStorage.getItem("name") || "";
const qcode = new URL(location.href).searchParams.get("c");
if (qcode) $("code").value = qcode.toUpperCase();
function renameSelf(n) {
  $("name").value = n; try { localStorage.setItem("name", n); } catch {}
  ws.send(JSON.stringify({ t: "name", name: n }));
  const p = peers.get(me.id); if (p) p.name = n;
  renderRoster();
}
const name = () => ($("name").value || "Guest").slice(0, 16);

// ---------- relay lobby ----------
function connect(c) {
  code = c.toUpperCase(); localStorage.setItem("name", name());
  ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/${code}`);
  ws.onmessage = (e) => onMsg(JSON.parse(e.data));
  ws.onclose = () => { $("wait").textContent = "Disconnected."; };
  ws.onerror = () => { $("wait").textContent = "Couldn't connect. Check the code."; };
}
const send = (data, to) => ws && ws.readyState === 1 && ws.send(JSON.stringify({ t: "msg", data, to }));
function renderRoster() {
  $("roster").innerHTML = [...peers.values()].sort((a, b) => a.id - b.id).map((p) =>
    `<div class="score"><span style="color:${COLORS[p.id % 8]}">●</span><span style="flex:1;margin-left:8px">${esc(p.name)}${p.id === me.id ? " (you)" : ""}</span><span class="dim">${p.id === hostId ? "host" : ""}</span></div>`).join("");
  const isHost = me.id === hostId;
  $("start").classList.toggle("hidden", !isHost); $("wait").classList.toggle("hidden", isHost);
}
function onMsg(m) {
  if (m.t === "welcome") {
    me.id = m.id; hostId = m.host; m.peers.forEach((p) => peers.set(p.id, p));
    ws.send(JSON.stringify({ t: "name", name: name() })); peers.get(me.id).name = name();
    $("lcode").textContent = code; show("lobby"); renderRoster(); mountRename($("roster"), renameSelf, name());
  } else if (m.t === "join") { peers.set(m.peer.id, m.peer); renderRoster(); }
  else if (m.t === "rename") { const p = peers.get(m.id); if (p) p.name = m.name; renderRoster(); }
  else if (m.t === "leave") { peers.delete(m.id); if (m.host !== null) hostId = m.host; renderRoster(); if (race) race.removeOpponent(m.id); }
  else if (m.t === "msg") {
    const d = m.data || {};
    if (d.k === "wf-start" && m.from === hostId && /^\d{1,20}$/.test(d.seed || "")) beginRace(d.seed, "race");
    else if (race && mode === "race") race.onMessage(m.from, d);
  }
}
$("host").onclick = async () => { const r = await (await fetch("/api/new")).json(); connect(r.code); };
$("join").onclick = () => $("code").value.trim() && connect($("code").value.trim());
$("share").onclick = async () => {
  const link = `${location.origin}${location.pathname}?c=${code}`;
  try { await navigator.clipboard.writeText(link); $("share").textContent = "Copied"; } catch { prompt("Invite link", link); }
};
$("start").onclick = () => { const seed = randomSeed(); send({ k: "wf-start", seed }); beginRace(seed, "race"); };

// ---------- game setup ----------
function dailySeed() { const d = new Date(); return String((BigInt(d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate()) * 6364136223846793005n + 1442695040888963407n) & 0xffffffffffffffffn); }
function beginRace(seed, m) {
  if (race) race.free();
  mode = m; endShown = false; pending = false;
  race = new Race({ Game, seed, width: W, height: H, send: m === "race" ? (d) => send(d) : () => {} });
  countdownEnd = m === "race" ? performance.now() + 3000 : 0;
  if (m === "race") for (const p of peers.values()) if (p.id !== me.id) race._opp(p.id);
  $("end").classList.add("hidden"); show("game");
}
$("solo").onclick = () => {
  soloSeed = ($("seed").value.trim().replace(/\D/g, "")) || dailySeed();
  ghostJSON = $("ghostjson").value.trim() || null;
  beginRace(soloSeed, "solo");
  try { const g = JSON.parse(localStorage.getItem("wf-ghost-" + soloSeed) || "null"); if (g) race.addGhost("best", g.taps); } catch {}
};
$("again").onclick = () => {
  $("end").classList.add("hidden");
  if (mode === "solo") $("solo").onclick();
  else if (me.id === hostId) $("start").onclick();
  else { mode = "idle"; show("lobby"); }
};
$("back").onclick = () => { $("end").classList.add("hidden"); mode = "idle"; show(ws && ws.readyState === 1 ? "lobby" : "home"); };

// ---------- input ----------
const flap = (e) => { if (mode !== "idle") { pending = true; if (e && e.cancelable) e.preventDefault(); } };
cv.addEventListener("pointerdown", flap);
addEventListener("keydown", (e) => { if (e.code === "Space" || e.code === "ArrowUp") flap(e); });

// ---------- loop ----------
let last = 0, acc = 0;
function frame(t) {
  requestAnimationFrame(frame);
  if (!race || mode === "idle") { last = t; return; }
  acc += Math.min(100, t - last); last = t;
  const step = 1000 / 60;
  if (countdownEnd && performance.now() < countdownEnd) { acc = 0; draw(Math.ceil((countdownEnd - performance.now()) / 1000)); return; }
  countdownEnd = 0;
  while (acc >= step) { acc -= step; const f = pending; pending = false; race.tick(f); }
  draw(0);
  checkEnd();
}
requestAnimationFrame(frame);

function nameMap() {
  const m = new Map([["me", name()]]);
  for (const p of peers.values()) m.set(p.id, p.name);
  m.set("best", "Your best");
  return m;
}
function checkEnd() {
  if (endShown || !race.me.dead()) return;
  const st = race.standings(nameMap());
  const done = mode === "solo" ? race.clock > race.me.frame() + 45 : st.over;
  if (!done) return;
  endShown = true;
  let best = null;
  try { best = JSON.parse(localStorage.getItem("wf-ghost-" + soloSeed) || "null"); } catch {}
  const isNew = mode === "solo" && (!best || race.me.score() > best.score);
  if (isNew) { try { localStorage.setItem("wf-ghost-" + soloSeed, JSON.stringify({ score: race.me.score(), taps: race.myTaps })); } catch {} }
  $("etitle").textContent = mode === "solo" ? `Score ${race.me.score()}${isNew ? " · new best!" : ` · best ${best.score}`}` :
    (st.rows[0].id === "me" ? "You win!" : `${st.rows[0].name} wins`);
  $("erows").innerHTML = st.rows.filter((r) => r.id !== "best").map((r) => `<div>${esc(r.name)} — ${r.score}${r.verified === false ? " ⚠ desync" : ""}</div>`).join("");
  $("end").classList.remove("hidden");
}

// ---------- render ----------
const sy = (y) => H - y;
function drawBird(x, y, rot, color, alpha) {
  ctx.save(); ctx.globalAlpha = alpha; ctx.translate(x, sy(y)); ctx.rotate(-rot);
  ctx.fillStyle = color; ctx.beginPath(); ctx.ellipse(0, 0, K.birdW / 2 + 3, K.birdH / 2 + 3, 0, 0, 7); ctx.fill();
  ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(7, -3, 4, 0, 7); ctx.fill();
  ctx.fillStyle = "#111"; ctx.beginPath(); ctx.arc(8, -3, 1.8, 0, 7); ctx.fill();
  ctx.fillStyle = "#ffffffcc"; ctx.beginPath(); ctx.ellipse(-5, 2, 6, 3.5, 0, 0, 7); ctx.fill();
  ctx.restore();
}
function draw(count) {
  const g = race.me;
  ctx.clearRect(0, 0, W, H);
  const sky = ctx.createLinearGradient(0, 0, 0, H); sky.addColorStop(0, "#5cb8f5"); sky.addColorStop(1, "#cdeafc");
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
  const pitch = g.pitch(), scroll = g.scroll(), gapH = g.gap_size();
  for (let i = Math.max(0, Math.floor((scroll - W - 100 - K.pipeW) / pitch)); ; i++) {
    const x = g.pipe_x(i); if (x > W) break;
    const gy = g.gap(i); if (Number.isNaN(gy)) break;
    ctx.fillStyle = "#3aa655"; ctx.strokeStyle = "#1f6b34"; ctx.lineWidth = 2;
    ctx.fillRect(x, sy(gy), K.pipeW, gy); ctx.strokeRect(x, sy(gy), K.pipeW, gy);
    ctx.fillRect(x, 0, K.pipeW, sy(gy + gapH)); ctx.strokeRect(x, 0, K.pipeW, sy(gy + gapH));
  }
  ctx.fillStyle = "#c9a36b"; ctx.fillRect(0, sy(K.floorH), W, K.floorH);
  ctx.fillStyle = "#7bc043"; ctx.fillRect(0, sy(K.floorH), W, 10);
  for (const [id, o] of race.opps) {
    const col = o.ghost ? "#ffffff" : COLORS[(typeof id === "number" ? id : 7) % 8];
    drawBird(K.birdX, o.game.y(), Math.PI * o.game.vy() * 0.0005, col, o.ghost ? 0.45 : 0.55);
  }
  if (ghostJSON) {
    try { const y = ghost_y_at(ghostJSON, (race.clock * 1000) / 60, H, K.floorH); if (!Number.isNaN(y)) drawBird(K.birdX, y, 0, "#ffffff", 0.45); } catch { ghostJSON = null; }
  }
  const mine = mode === "race" && me.id >= 0 ? COLORS[me.id % 8] : COLORS[0];
  drawBird(K.birdX, g.y(), Math.PI * g.vy() * 0.0005, mine, 1);
  ctx.fillStyle = "#fff"; ctx.strokeStyle = "#0006"; ctx.lineWidth = 4; ctx.font = "bold 64px system-ui"; ctx.textAlign = "center";
  ctx.strokeText(String(g.score()), W / 2, 110); ctx.fillText(String(g.score()), W / 2, 110);
  if (count) { ctx.font = "bold 96px system-ui"; ctx.strokeText(String(count), W / 2, H / 2); ctx.fillText(String(count), W / 2, H / 2); }
  else if (!g.started() && !g.dead()) { ctx.font = "bold 24px system-ui"; ctx.fillText("Tap or press Space", W / 2, H / 2 + 80); }
  const st = race.standings(nameMap());
  $("hl").textContent = mode === "race" ? st.rows.slice(0, 3).map((r) => `${r.name} ${r.score}`).join("  ·  ") : "";
}
