import { mountRename } from "/name-edit.js";
import init, { Game, constants_json, ghost_y_at } from "./pkg/wiseflyer_wasm.js";
import { Race, randomSeed } from "./wf-net.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const show = (id) => { ["home", "lobby", "game"].forEach((s) => $(s).classList.toggle("hidden", s !== id)); $("foot").classList.toggle("hidden", id === "game"); };
const W = 390, H = 844;
let K = { birdW: 26, birdH: 18, birdX: 100, pipeW: 52, floorH: 108 }, engineOK = true;
try { await init(); K = JSON.parse(constants_json()); } catch (e) {
  engineOK = false; $("solo").disabled = $("host").disabled = $("join").disabled = true;
  note("Couldn't load the game engine. Reload the page to try again.", true);
}
function note(t, err) { const m = $("hmsg"); m.textContent = t; m.classList.toggle("err", !!err); }
const S = 2; // canvas backing-store scale (logical 390x844)
const cv = $("cv"), ctx = cv.getContext("2d");
cv.width = W * S; cv.height = H * S;
// ---- art (from the iOS app; yellow recolored to teal, see README note in commit) ----
const IMG = {};
const artLoad = Promise.all(["bird1", "bird2", "bird3", "pipe_top", "pipe_bottom", "floor", "get_ready", "taptap"].map((n) => new Promise((res) => {
  const i = new Image(); i.onload = i.onerror = () => res(); i.src = `assets/${n}.png`; IMG[n] = i;
})).concat(new Promise((res) => { const i = new Image(); i.onload = i.onerror = () => res(); i.src = "assets/back.webp"; IMG.back = i; })));
await artLoad;
const ok = (i) => i && i.complete && i.naturalWidth > 0;
const tintCache = new Map();
function owlTinted(frame, color, a) {
  const key = frame + color + a;
  let c = tintCache.get(key);
  if (!c) {
    const src = IMG["bird" + (frame + 1)];
    c = document.createElement("canvas"); c.width = 49; c.height = 48;
    if (ok(src)) {
      const t = c.getContext("2d"); t.drawImage(src, 0, 0);
      t.globalCompositeOperation = "source-atop"; t.globalAlpha = a; t.fillStyle = color; t.fillRect(0, 0, 49, 48);
    }
    tintCache.set(key, c);
  }
  return c;
}
const avatar = (color) => owlTinted(0, color, 0.5).toDataURL();
const medalFor = (s) => (s >= 50 ? "platinum" : s >= 30 ? "gold" : s >= 15 ? "silver" : s >= 5 ? "bronze" : null);
const COLORS = ["#ff5d6e", "#4d8dff", "#b56cff", "#2fe0c8", "#ff62b8", "#9fb0d0", "#ff8a5c", "#52e07a"];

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
  ws.onclose = () => { $("wait").textContent = "Disconnected."; if ($("home").classList.contains("hidden") === false) note("Disconnected.", true); };
  ws.onerror = () => { $("wait").textContent = "Couldn't connect. Check the code."; note("Couldn't connect. Check the code.", true); };
}
const send = (data, to) => ws && ws.readyState === 1 && ws.send(JSON.stringify({ t: "msg", data, to }));
function renderRoster() {
  $("roster").innerHTML = [...peers.values()].sort((a, b) => a.id - b.id).map((p) =>
    `<div class="score"><img alt="" src="${avatar(COLORS[p.id % 8])}"><span class="n">${esc(p.name)}${p.id === me.id ? " (you)" : ""}</span>${p.id === hostId ? '<span class="badge">host</span>' : ""}</div>`).join("");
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
$("host").onclick = async () => {
  note("Creating lobby…");
  try { const r = await (await fetch("/api/new")).json(); if (!r.code) throw 0; note(""); connect(r.code); }
  catch { note("Couldn't reach the relay. Check your connection, or play solo.", true); }
};
$("join").onclick = () => { if ($("code").value.trim()) connect($("code").value.trim()); else note("Enter the lobby code from your host.", true); };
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
$("game").addEventListener("pointerdown", flap);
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
  const myScore = race.me.score();
  if (mode === "solo") {
    $("etitle").textContent = isNew && myScore > 0 ? "New best!" : "";
    const bestScore = isNew ? myScore : best ? best.score : myScore;
    const md = medalFor(myScore);
    $("eplate").innerHTML = `<div class="plate" role="group" aria-label="Score ${myScore}, best ${bestScore}${md ? ", " + md + " medal" : ""}">${md ? `<img class="medal" alt="" src="assets/medal_${md}.png">` : ""}<span class="v sc">${myScore}</span><span class="v bs">${bestScore}</span></div>`;
  } else {
    $("etitle").textContent = st.rows[0].id === "me" ? "You win!" : `${st.rows[0].name} wins`;
    $("eplate").innerHTML = '<div class="panel">' + st.rows.filter((r) => r.id !== "best").map((r) => {
      const idx = r.id === "me" ? me.id : r.id; const col = COLORS[(typeof idx === "number" && idx >= 0 ? idx : 0) % 8];
      return `<div class="r"><img alt="" src="${avatar(col)}"><span class="n">${esc(r.name)}${r.verified === false ? ' <span class="w">⚠ desync</span>' : ""}</span><b>${r.score}</b></div>`;
    }).join("") + "</div>";
  }
  $("end").classList.remove("hidden");
  $("again").focus({ preventScroll: true });
}

// ---------- render ----------
const sy = (y) => H - y;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
function drawBird(x, y, rot, frame, color, alpha, label) {
  ctx.save(); ctx.globalAlpha = alpha; ctx.translate(x, sy(y)); ctx.rotate(-rot);
  ctx.imageSmoothingEnabled = false;
  const spr = color ? owlTinted(frame, color, 0.55) : IMG["bird" + (frame + 1)];
  if (spr && (spr.width || spr.naturalWidth)) ctx.drawImage(spr, -24.5, -24);
  else { ctx.fillStyle = color || "#fff"; ctx.beginPath(); ctx.ellipse(0, 0, 16, 12, 0, 0, 7); ctx.fill(); }
  ctx.restore();
  if (label) {
    ctx.save(); ctx.globalAlpha = Math.min(1, alpha + 0.3); ctx.font = "700 11px -apple-system,Helvetica,Arial,sans-serif"; ctx.textAlign = "center";
    ctx.lineWidth = 3; ctx.strokeStyle = "#000b"; ctx.fillStyle = "#fff";
    ctx.strokeText(label, x, sy(y) - 30); ctx.fillText(label, x, sy(y) - 30); ctx.restore();
  }
}
function tile(img, w, h, off, y) {
  if (!ok(img)) return;
  let x = -(((off % w) + w) % w);
  for (; x < W; x += w) ctx.drawImage(img, x, y, w, h);
}
function draw(count) {
  const g = race.me;
  const wing = reduced.matches ? 0 : Math.floor(race.clock / 12) % 3;
  ctx.setTransform(S, 0, 0, S, 0, 0);
  ctx.fillStyle = "#00002e"; ctx.fillRect(0, 0, W, H);
  const pitch = g.pitch(), scroll = g.scroll(), gapH = g.gap_size();
  ctx.imageSmoothingEnabled = true;
  tile(IMG.back, 320, 850, scroll * 0.17, H - 850);
  // big translucent score behind the pipes, like the app
  ctx.save(); ctx.fillStyle = "#8c96ff"; ctx.globalAlpha = 0.24; ctx.font = "700 300px Helvetica,Arial,sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
  ctx.fillText(String(g.score()), W / 2, H / 2 + 105); ctx.restore();
  ctx.imageSmoothingEnabled = false;
  for (let i = Math.max(0, Math.floor((scroll - W - 100 - K.pipeW) / pitch)); ; i++) {
    const x = g.pipe_x(i); if (x > W) break;
    const gy = g.gap(i); if (Number.isNaN(gy)) break;
    const cx = Math.round(x + K.pipeW / 2 - 26);
    if (ok(IMG.pipe_bottom)) ctx.drawImage(IMG.pipe_bottom, cx, sy(gy), 52, 568);
    else { ctx.fillStyle = "#2c7fc0"; ctx.fillRect(x, sy(gy), K.pipeW, gy); }
    if (ok(IMG.pipe_top)) ctx.drawImage(IMG.pipe_top, cx, sy(gy + gapH) - 568, 52, 568);
    else { ctx.fillStyle = "#2c7fc0"; ctx.fillRect(x, 0, K.pipeW, sy(gy + gapH)); }
  }
  ctx.fillStyle = "#091202"; ctx.fillRect(0, sy(K.floorH), W, K.floorH);
  tile(IMG.floor, 308, 108, scroll, sy(K.floorH));
  for (const [id, o] of race.opps) {
    const col = o.ghost ? null : COLORS[(typeof id === "number" ? id : 7) % 8];
    const nm = o.ghost ? "Best" : (peers.get(id) || {}).name;
    drawBird(K.birdX, o.game.y(), Math.PI * o.game.vy() * 0.0005, wing, col, o.ghost ? 0.4 : 0.6, nm);
  }
  if (ghostJSON) {
    try { const y = ghost_y_at(ghostJSON, (race.clock * 1000) / 60, H, K.floorH); if (!Number.isNaN(y)) drawBird(K.birdX, y, 0, wing, null, 0.4, "Ghost"); } catch { ghostJSON = null; }
  }
  const mine = mode === "race" && me.id >= 0 ? COLORS[me.id % 8] : null;
  drawBird(K.birdX, g.y(), Math.PI * g.vy() * 0.0005, g.dead() ? 0 : wing, mine, 1, mode === "race" ? "You" : "");
  if (count) {
    ctx.font = "800 110px Helvetica,Arial,sans-serif"; ctx.textAlign = "center"; ctx.lineWidth = 8; ctx.strokeStyle = "#000a"; ctx.fillStyle = "#fff";
    ctx.strokeText(String(count), W / 2, H / 2 - 40); ctx.fillText(String(count), W / 2, H / 2 - 40);
  } else if (!g.started() && !g.dead()) {
    ctx.imageSmoothingEnabled = false;
    if (ok(IMG.get_ready)) ctx.drawImage(IMG.get_ready, W / 2 - 98, H / 2 - 150, 196, 60);
    if (ok(IMG.taptap)) ctx.drawImage(IMG.taptap, W / 2 - 60, H / 2 - 60, 120, 100);
    ctx.font = "700 15px -apple-system,Helvetica,Arial,sans-serif"; ctx.textAlign = "center"; ctx.fillStyle = "#fff"; ctx.lineWidth = 3; ctx.strokeStyle = "#000b";
    ctx.strokeText("Tap or press Space", W / 2, H / 2 + 72); ctx.fillText("Tap or press Space", W / 2, H / 2 + 72);
  }
  const st = race.standings(nameMap());
  $("hl").textContent = mode === "race" ? st.rows.slice(0, 3).map((r) => `${r.name} ${r.score}`).join("  ·  ") : "";
}
