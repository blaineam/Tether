import { mountRename } from "/name-edit.js";
import init, * as wasm from "./pkg/tilebreak_wasm.js";
import { Session } from "./net.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const show = (id) => ["home", "join", "lobby", "game"].forEach((s) => $(s).classList.toggle("hidden", s !== id));

await init();
const LAYOUTS = JSON.parse(wasm.layouts_json());
let mode = "classic", netMode = "coop";
let ws = null, code = "", peers = new Map(), me = { id: -1 }, hostId = -1, sel = null, flash = null, lastView = null;

const session = new Session({
  Game: wasm.Game,
  send: (data, to) => ws && ws.readyState === 1 && ws.send(JSON.stringify({ t: "msg", data, to })),
  now: () => performance.now(),
  onChange: (e) => { if (e.type === "start") { sel = null; show("game"); closeOverlay(); } render(); },
});

// ---------- menu ----------
$("name").value = localStorage.getItem("tb-name") || "";
function renameSelf(n) {
  $("name").value = n; try { localStorage.setItem("tb-name", n); } catch {}
  ws.send(JSON.stringify({ t: "name", name: n }));
  const p = peers.get(me.id); if (p) p.name = n;
  renderRoster(); render();
}
const name = () => ($("name").value || "Guest").slice(0, 16);
function fillLayouts() {
  const list = LAYOUTS.filter((l) => l.mode === mode);
  $("layout").innerHTML = `<option value="random">Random</option>` +
    list.map((l) => `<option value="${l.id}">${l.name} · ${l.count}</option>`).join("");
}
fillLayouts();
document.querySelectorAll("#modeSeg button").forEach((b) => b.onclick = () => {
  mode = b.dataset.m; document.querySelectorAll("#modeSeg button").forEach((x) => x.classList.toggle("on", x === b)); fillLayouts();
});
document.querySelectorAll("#netSeg button").forEach((b) => b.onclick = () => {
  netMode = b.dataset.m; document.querySelectorAll("#netSeg button").forEach((x) => x.classList.toggle("on", x === b));
});
const newSeed = () => { const a = crypto.getRandomValues(new BigUint64Array(1)); return a[0].toString(); };
function chosen(seed) {
  const sel = $("layout").value;
  return { seed, layout: sel === "random" ? wasm.pick_layout_id(mode, seed) : sel, rules: $("rules").value };
}

$("solo").onclick = () => { localStorage.setItem("tb-name", name()); session.setIdentity(0, 0); session.start({ ...chosen(newSeed()), mode: "solo" }); };
$("together").onclick = () => show("join");
$("backHome").onclick = (e) => { e.preventDefault(); show("home"); };
const qcode = new URL(location.href).searchParams.get("c");
if (qcode) { $("code").value = qcode.toUpperCase(); show("join"); }

// ---------- relay ----------
function connect(c) {
  code = c.toUpperCase();
  localStorage.setItem("tb-name", name());
  ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/${code}`);
  ws.onmessage = (e) => onRelay(JSON.parse(e.data));
  ws.onclose = () => { $("wait").textContent = "Disconnected."; $("status").textContent = "Disconnected from the lobby."; };
  ws.onerror = () => { $("wait").textContent = "Couldn't connect. Check the code."; };
}
$("host").onclick = async (e) => { e.preventDefault(); connect((await (await fetch("/api/new")).json()).code); };
$("joinBtn").onclick = () => $("code").value.trim() && connect($("code").value.trim());
$("share").onclick = async () => {
  const link = `${location.origin}${location.pathname}?c=${code}`;
  try { await navigator.clipboard.writeText(link); $("share").textContent = "Copied"; } catch { prompt("Invite link", link); }
};
$("start").onclick = () => session.start({ ...chosen(newSeed()), mode: netMode });

function renderRoster() {
  $("roster").innerHTML = [...peers.values()].sort((a, b) => a.id - b.id)
    .map((p) => `<div class="score"><span>${esc(p.name)}${p.id === me.id ? " (you)" : ""}</span><span class="dim">${p.id === hostId ? "host" : ""}</span></div>`).join("");
  const isHost = me.id === hostId;
  $("start").classList.toggle("hidden", !isHost);
  $("hostOnly").classList.toggle("hidden", !isHost);
  $("wait").classList.toggle("hidden", isHost);
  $("start").disabled = peers.size < 2;
  $("start").textContent = peers.size < 2 ? "Waiting for a friend…" : "Start";
}

function onRelay(m) {
  if (m.t === "welcome") {
    me.id = m.id; hostId = m.host; session.setIdentity(me.id, hostId);
    m.peers.forEach((p) => peers.set(p.id, p));
    ws.send(JSON.stringify({ t: "name", name: name() }));
    peers.get(me.id).name = name();
    $("lcode").textContent = code; show("lobby"); renderRoster(); mountRename($("roster"), renameSelf, name());
  } else if (m.t === "join") { peers.set(m.peer.id, m.peer); renderRoster(); session.onPeerJoin(m.peer.id); }
  else if (m.t === "rename") { const p = peers.get(m.id); if (p) p.name = m.name; renderRoster(); render(); }
  else if (m.t === "leave") {
    peers.delete(m.id); if (m.host !== null) { hostId = m.host; session.setIdentity(me.id, hostId); }
    renderRoster(); render();
  } else if (m.t === "msg") session.onMsg(m.from, m.data);
}

// ---------- board drawing ----------
const canvas = $("board"), ctx = canvas.getContext("2d");
const COL = { bamboo: "#1f7a4d", dots: "#2358c9", characters: "#b3261e", winds: "#1b1f2a", flowers: "#8a3ab9", seasons: "#0f7f8a" };
const SUB = { bamboo: "竹", dots: "筒", characters: "萬" };
const WIND = ["東", "南", "西", "北"], FLOWER = ["梅", "蘭", "菊", "竹"], SEASON = ["春", "夏", "秋", "冬"];
function face(t) {
  switch (t.suit) {
    case "bamboo": case "dots": case "characters": return { main: String(t.rank), sub: SUB[t.suit], color: COL[t.suit] };
    case "winds": return { main: WIND[t.rank - 1], color: COL.winds };
    case "dragons": return { main: ["中", "發", "白"][t.rank - 1], color: ["#b3261e", "#1f7a4d", "#2358c9"][t.rank - 1] };
    case "flowers": return { main: FLOWER[t.rank - 1], color: COL.flowers };
    default: return { main: SEASON[t.rank - 1], color: COL.seasons };
  }
}
let geo = null; // {u, ox, oy, s}
function layoutGeometry(v) {
  const cssW = Math.min(canvas.parentElement.clientWidth, 600);
  const [x0, x1, y0, y1, zmax] = v.bounds;
  const gw = x1 - x0, gh = y1 - y0;
  const s = 0.28; // depth shift per z, in grid units
  const u = cssW / (gw + 0.9 + zmax * s);
  const cssH = Math.round(u * (gh + 0.9 + zmax * s));
  const dpr = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
    canvas.width = Math.round(cssW * dpr); canvas.height = Math.round(cssH * dpr);
    canvas.style.width = cssW + "px"; canvas.style.height = cssH + "px";
  }
  return { u, x0, y0, zmax, s, dpr, ox: 0.1 * u + zmax * s * u, oy: 0.1 * u + zmax * s * u };
}
const px = (g, t) => g.ox + (t.x - g.x0) * g.u - t.z * g.s * g.u;
const py = (g, t) => g.oy + (t.y - g.y0) * g.u - t.z * g.s * g.u;
function rr(c, x, y, w, h, r) { c.beginPath(); c.roundRect(x, y, w, h, r); }

function draw(v) {
  geo = layoutGeometry(v);
  const g = geo, c = ctx;
  c.setTransform(g.dpr, 0, 0, g.dpr, 0, 0);
  c.clearRect(0, 0, canvas.width, canvas.height);
  const w = 2 * g.u * 0.94, d = g.u * 0.2;
  const hinted = v.hinted ? new Set(v.hinted) : null;
  const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 160);
  for (const t of v.tiles) {
    const x = px(g, t), y = py(g, t);
    c.fillStyle = "#a89f8c"; rr(c, x + d * 0.5, y + d * 0.5, w, w, g.u * 0.28); c.fill(); // thickness
    c.fillStyle = "#f4f1e8"; rr(c, x, y, w, w, g.u * 0.28); c.fill();
    const f = face(t);
    c.fillStyle = f.color; c.textAlign = "center"; c.textBaseline = "middle";
    if (f.sub) {
      c.font = `700 ${w * 0.52}px -apple-system,system-ui,sans-serif`; c.fillText(f.main, x + w / 2, y + w * 0.4);
      c.font = `${w * 0.3}px "PingFang SC","Noto Sans CJK SC",serif`; c.fillText(f.sub, x + w / 2, y + w * 0.76);
    } else {
      c.font = `${w * 0.62}px "PingFang SC","Noto Sans CJK SC",serif`; c.fillText(f.main, x + w / 2, y + w * 0.53);
    }
    if (!t.free) { c.fillStyle = "rgba(20,30,40,.30)"; rr(c, x, y, w, w, g.u * 0.28); c.fill(); }
    const isSel = v.selected === t.id || sel === t.id;
    if (isSel) { c.lineWidth = 3; c.strokeStyle = "#5b8cff"; rr(c, x, y, w, w, g.u * 0.28); c.stroke(); }
    if (hinted && hinted.has(t.id)) { c.lineWidth = 3 + pulse * 2; c.strokeStyle = "#20b486"; rr(c, x, y, w, w, g.u * 0.28); c.stroke(); }
    if (flash && flash.id === t.id && performance.now() < flash.until) { c.lineWidth = 3; c.strokeStyle = "#e5484d"; rr(c, x, y, w, w, g.u * 0.28); c.stroke(); }
  }
  if (hinted || (flash && performance.now() < flash.until)) requestAnimationFrame(() => lastView && draw(lastView));
}

function hit(ev) {
  const r = canvas.getBoundingClientRect();
  const mx = ev.clientX - r.left, my = ev.clientY - r.top, w = 2 * geo.u * 0.94;
  const v = lastView;
  for (let i = v.tiles.length - 1; i >= 0; i--) {
    const t = v.tiles[i], x = px(geo, t), y = py(geo, t);
    if (mx >= x && mx <= x + w && my >= y && my <= y + w) return t;
  }
  return null;
}

canvas.addEventListener("pointerdown", (ev) => {
  if (!session.game || !lastView || lastView.didWin) return;
  const t = hit(ev); if (!t) return;
  if (session.mode === "coop") coopTap(t); else {
    const res = session.act({ op: "tap", id: t.id });
    if (res === "invalid" || res === "ignored") flash = { id: t.id, until: performance.now() + 350 };
  }
});

// Co-op keeps each player's selection local; only completed pairs go to the host.
function coopTap(t) {
  if (!t.free) { flash = { id: t.id, until: performance.now() + 350 }; return render(); }
  if (sel === null) sel = t.id;
  else if (sel === t.id) sel = null;
  else if (session.game.can_match(sel, t.id)) { const a = sel; sel = null; session.act({ op: "match", a, b: t.id }); }
  else { flash = { id: t.id, until: performance.now() + 350 }; sel = t.id; }
  render();
}

// ---------- HUD ----------
const fmt = (ms) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const who = (id) => (peers.get(+id)?.name) || `Player ${+id + 1}`;

function render() {
  if (!session.game) return;
  const v = session.view();
  lastView = v;
  if (sel !== null && !v.tiles.some((t) => t.id === sel && t.free)) sel = null;
  draw(v);
  $("hScore").textContent = v.score; $("hCombo").textContent = v.combo; $("hLeft").textContent = v.remaining;
  $("hTime").textContent = fmt(session.elapsed());
  const over = v.didWin || v.didDeadlock;
  $("tHint").disabled = over; $("tShuffle").disabled = over; $("tUndo").disabled = over;
  $("status").textContent = v.didWin ? "Cleared!" : v.didDeadlock ? "No moves left." :
    session.mode === "coop" ? `Co-op with ${[...peers.values()].filter((p) => p.id !== me.id).map((p) => esc(p.name)).join(", ") || "…"} · shared board`
    : session.mode === "race" ? "Race: first to clear the board wins" : `${v.layout} · ${v.rules}`;
  renderSide(v);
  renderOverlay(v);
}

function renderSide(v) {
  const el = $("side");
  if (session.mode === "coop") {
    el.innerHTML = [...peers.values()].sort((a, b) => a.id - b.id).map((p) =>
      `<div class="score"><span>${esc(p.name)}</span><span class="dim">${session.counts[p.id] || 0} pairs</span></div>`).join("");
  } else if (session.mode === "race") {
    const rows = session.standings();
    el.innerHTML = rows.map((r, i) => `<div class="score"><span>${i + 1}. ${esc(who(r.id))}${r.id === me.id ? " (you)" : ""}</span><span class="dim">${r.w ? "cleared " + fmt(r.t) : r.r + " left · " + r.s}</span></div>`).join("");
  } else el.innerHTML = "";
}

function renderOverlay(v) {
  const ov = $("overlay"), box = $("ovl");
  const isHost = me.id === hostId;
  let html = null;
  if (session.mode === "race") {
    const rows = session.standings();
    const done = rows.length && rows.every((r) => r.w || r.d);
    if (v.didWin || v.didDeadlock) {
      const rank = rows.findIndex((r) => r.id === me.id) + 1;
      html = `<h2 style="margin:0 0 6px">${v.didWin ? (rank === 1 ? "You won the race!" : "Cleared!") : "No moves left"}</h2>
        <div class="dim">Score ${v.score} · ${fmt(session.elapsed())}</div><div style="margin:12px 0;text-align:left">${
        rows.map((r, i) => `<div class="score"><span>${i + 1}. ${esc(who(r.id))}</span><span class="dim">${r.w ? fmt(r.t) : r.r + " left"}</span></div>`).join("")}</div>`;
      if (v.didDeadlock && !v.didWin) html += `<button id="oRescue" class="primary">Shuffle to keep going −120</button> `;
      if (isHost) html += `<button id="oAgain" class="primary">New race</button> `;
      html += `<button id="oMenu">Menu</button>`;
      if (!done && !v.didDeadlock) html = null;
    }
  } else if (v.didWin || v.didDeadlock) {
    const mates = session.mode === "coop" ? [...peers.values()].map((p) => `<div class="score"><span>${esc(p.name)}</span><span class="dim">${session.counts[p.id] || 0} pairs</span></div>`).join("") : "";
    html = `<h2 style="margin:0 0 6px">${v.didWin ? (session.mode === "coop" ? "Cleared together!" : "Nicely done.") : "No moves left"}</h2>
      <div class="dim">Score ${v.score} · ${fmt(session.elapsed())} · best combo ${v.bestCombo}</div><div style="margin:12px 0;text-align:left">${mates}</div>`;
    if (v.didDeadlock) html += `<button id="oRescue" class="primary">Shuffle to keep going −120</button> `;
    if (session.mode === "solo" || isHost) html += `<button id="oAgain" class="primary">${session.mode === "solo" ? "New game" : "Play again"}</button> `;
    html += `<button id="oMenu">Menu</button>`;
  }
  ov.classList.toggle("hidden", !html);
  if (html) {
    box.innerHTML = html;
    $("oRescue")?.addEventListener("click", () => session.act({ op: "rescue" }));
    $("oAgain")?.addEventListener("click", () => {
      const c = session.cfg; const seed = newSeed();
      session.start({ seed, layout: c.layout, rules: c.rules, mode: c.mode });
    });
    $("oMenu")?.addEventListener("click", toMenu);
  }
}
function closeOverlay() { $("overlay").classList.add("hidden"); }
function toMenu() { closeOverlay(); if (ws) { ws.onclose = null; ws.close(); ws = null; peers.clear(); } show("home"); }

$("tHint").onclick = () => session.act({ op: "hint" });
$("tShuffle").onclick = () => session.act({ op: "shuffle" });
$("tUndo").onclick = () => session.act({ op: "undo" });
$("quit").onclick = toMenu;
window.addEventListener("resize", () => session.game && render());
setInterval(() => { if (session.game && !$("game").classList.contains("hidden")) $("hTime").textContent = fmt(session.elapsed()); }, 500);

// For the e2e / debugging
window.tilebreak = { session };
