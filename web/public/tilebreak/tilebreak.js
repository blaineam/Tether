import { mountRename } from "/name-edit.js";
import init, * as wasm from "./pkg/tilebreak_wasm.js";
import { Session } from "./net.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const show = (id) => { document.querySelector(".hero").classList.toggle("hidden", id === "game"); showSec(id); };
const showSec = (id) => ["home", "join", "lobby", "game"].forEach((s) => $(s).classList.toggle("hidden", s !== id));

// ---------- themes (from the app's Theme.swift; Lantern omitted: orange/gold accent) ----------
const THEMES = {
  ivory:    { name: "Ivory",    sw: "#e9dcc3", face: "#faf4e8", bevel: "#cabfa8", stroke: "#73706a", hl: "rgba(255,255,255,.55)", acc: "#4fd3e0", dark: false },
  jade:     { name: "Jade",     sw: "#80a880", face: "#d9ebd1", bevel: "#80a880", stroke: "#334a38", hl: "rgba(255,255,255,.5)", acc: "#73d98c", dark: false },
  cherry:   { name: "Cherry",   sw: "#ff8db8", face: "#fdeef0", bevel: "#d9a8b3", stroke: "#8c4d61", hl: "rgba(255,255,255,.55)", acc: "#ff8db8", dark: false },
  midnight: { name: "Midnight", sw: "#1f2433", face: "#1f2433", bevel: "#0f121a", stroke: "#738cd9", hl: "rgba(128,166,242,.35)", acc: "#8cb3ff", dark: true },
  cyber:    { name: "Cyber",    sw: "#33ffee", face: "#1a142e", bevel: "#0d0a1a", stroke: "#ff33d9", hl: "rgba(102,255,242,.35)", acc: "#33ffee", dark: true },
};
let themeId = "ivory";
try { const t = localStorage.getItem("tb-theme"); if (THEMES[t]) themeId = t; } catch {}
const TH = () => THEMES[themeId];
function applyTheme(id) {
  themeId = id; document.documentElement.dataset.theme = id;
  try { localStorage.setItem("tb-theme", id); } catch {}
  document.querySelectorAll("#themes button").forEach((b) => { b.classList.toggle("on", b.dataset.t === id); b.setAttribute("aria-pressed", b.dataset.t === id); });
  const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = id === "ivory" ? "#211a14" : getComputedStyle(document.documentElement).getPropertyValue("--bgT").trim() || "#211a14";
  if (typeof lastView !== "undefined" && lastView) draw(lastView);
}
$("themes").innerHTML = Object.entries(THEMES).map(([k, t]) => `<button data-t="${k}" aria-label="${t.name} theme" title="${t.name}" style="background:${t.sw}"></button>`).join("");
$("themes").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) applyTheme(b.dataset.t); });
document.querySelector(".motes").innerHTML = Array.from({ length: 14 }, (_, i) => `<i style="left:${(i * 37 + 11) % 100}%;top:${(i * 53 + 17) % 100}%;animation-delay:${-(i * 1.7) % 11}s"></i>`).join("");

await init();
const LAYOUTS = JSON.parse(wasm.layouts_json());
let mode = "classic", netMode = "coop";
const MODE_NOTE = { classic: "144 tiles, the full set", arcade: "Fewer, bigger tiles" };
let ws = null, code = "", peers = new Map(), me = { id: -1 }, hostId = -1, sel = null, flash = null, lastView = null;

const session = new Session({
  Game: wasm.Game,
  send: (data, to) => ws && ws.readyState === 1 && ws.send(JSON.stringify({ t: "msg", data, to })),
  now: () => performance.now(),
  onChange: (e) => { if (e.type === "start") { sel = null; lastScore = null; show("game"); closeOverlay(); } render(); },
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
  mode = b.dataset.m; $("modeNote").textContent = MODE_NOTE[mode]; document.querySelectorAll("#modeSeg button").forEach((x) => x.classList.toggle("on", x === b)); fillLayouts();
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
const COL = { bamboo: "#2e8c4d", dots: "#c73840", characters: "#1a1f29", winds: "#333f61", flowers: "#cc668c", seasons: "#e08c33" };
const NUM = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
const WIND = ["東", "南", "西", "北"], FLOWER = ["梅", "蘭", "菊", "竹"], SEASON = ["春", "夏", "秋", "冬"];
const DRAGON_COL = ["#d92e33", "#389a4d", "#47474d"];
// Arcade tiles: the app uses SF Symbols; the web uses colored text glyphs with the same outlined look.
const ICONS = ["★", "♥", "☾", "♣", "✿", "☀", "⚡", "❄", "♦", "☂", "✦", "☘"];
const ICON_COL = ["#f09a4a", "#bf3d80", "#f09a4a", "#2e9a4a", "#bf3d80", "#f09a4a", "#5b7fe0", "#4aa6d9", "#bf3d80", "#7a5bd1", "#f09a4a", "#2e9a4a"];
function lift(hex, k) { const n = parseInt(hex.slice(1), 16); const m = (v) => Math.round(v + (255 - v) * k); return `rgb(${m(n >> 16)},${m((n >> 8) & 255)},${m(n & 255)})`; }
const SUITN = { bamboo: 0, dots: 1, characters: 2, winds: 3, dragons: 4, flowers: 5, seasons: 6 };
function face(t) {
  const dk = TH().dark, L = (c) => (dk ? lift(c, 0.55) : c);
  if (mode === "arcade") { const i = (SUITN[t.suit] * 9 + t.rank) % ICONS.length; return { main: ICONS[i], color: L(ICON_COL[i]), icon: true }; }
  switch (t.suit) {
    case "bamboo": case "dots": return { kind: t.suit, rank: t.rank, color: L(COL[t.suit]) };
    case "characters": return { main: NUM[t.rank], sub: "萬", color: L(COL.characters) };
    case "winds": return { main: WIND[t.rank - 1], color: L(COL.winds) };
    case "dragons": return { main: ["中", "發", "白"][t.rank - 1], color: L(DRAGON_COL[t.rank - 1]), box: t.rank === 3 };
    case "flowers": return { main: FLOWER[t.rank - 1], color: L(COL.flowers), group: "#f28c4d" };
    default: return { main: SEASON[t.rank - 1], color: L(COL.seasons), group: "#4dccd9" };
  }
}
const DOTS = [[[.5,.5]],[[.3,.3],[.7,.7]],[[.28,.28],[.5,.5],[.72,.72]],[[.28,.3],[.72,.3],[.28,.7],[.72,.7]],[[.28,.25],[.72,.25],[.5,.5],[.28,.75],[.72,.75]],[[.3,.25],[.3,.5],[.3,.75],[.7,.25],[.7,.5],[.7,.75]],[[.3,.2],[.5,.3],[.7,.2],[.3,.55],[.5,.55],[.7,.55],[.5,.8]],[[.3,.2],[.7,.2],[.3,.4],[.7,.4],[.3,.6],[.7,.6],[.3,.8],[.7,.8]],[[.25,.2],[.5,.2],[.75,.2],[.25,.5],[.5,.5],[.75,.5],[.25,.8],[.5,.8],[.75,.8]]];
function bambooPts(r) {
  if (r === 5) return [[.25,.25],[.75,.25],[.5,.5],[.25,.75],[.75,.75]];
  if (r === 7) return [[.5,.16],[.25,.45],[.5,.45],[.75,.45],[.25,.78],[.5,.78],[.75,.78]];
  if (r === 9) return [0,1,2].flatMap((a) => [0,1,2].map((b) => [.18 + b * .32, .15 + a * .35]));
  const [rows, cols] = [[1,1],[1,2],[1,3],[2,2],null,[2,3],null,[4,2]][r - 1];
  const o = []; for (let a = 0; a < rows; a++) for (let b = 0; b < cols; b++) o.push([cols === 1 ? .5 : .2 + b * (.6 / (cols - 1)), rows === 1 ? .5 : .2 + a * (.6 / (rows - 1))]);
  return o;
}
function drawGlyph(c, f, x, y, w) {
  c.textAlign = "center"; c.textBaseline = "middle";
  if (f.kind === "dots") {
    const gx = x + w * .15, gy = y + w * .12, gw = w * .7, gh = w * .76, r = Math.min(gw, gh) * (f.rank <= 4 ? .16 : .13);
    for (const [nx, ny] of DOTS[f.rank - 1]) {
      c.beginPath(); c.arc(gx + nx * gw, gy + ny * gh, r, 0, 7); c.fillStyle = f.color; c.fill(); c.lineWidth = Math.max(1, r * .15); c.strokeStyle = "rgba(0,0,0,.45)"; c.stroke();
      c.beginPath(); c.arc(gx + nx * gw, gy + ny * gh, r * .42, 0, 7); c.fillStyle = "rgba(255,255,255,.9)"; c.fill();
    }
  } else if (f.kind === "bamboo") {
    const gx = x + w * .2, gy = y + w * .12, gw = w * .6, gh = w * .76, sw = gw * .17, sh = gh * (f.rank <= 3 ? .5 : .3);
    for (const [nx, ny] of bambooPts(f.rank)) {
      const cx = gx + nx * gw, cy = gy + ny * gh;
      c.fillStyle = f.color; c.beginPath(); c.roundRect(cx - sw / 2, cy - sh / 2, sw, sh, sw / 2); c.fill();
      c.fillStyle = "rgba(0,0,0,.35)"; c.fillRect(cx - sw / 2, cy - 1, sw, 2);
    }
  } else if (f.sub) {
    c.fillStyle = f.color; c.font = `600 ${w * .3}px "PingFang SC","Noto Sans CJK SC",serif`; c.fillText(f.main, x + w / 2, y + w * .3);
    c.font = `700 ${w * .46}px "PingFang SC","Noto Sans CJK SC",serif`; c.fillText(f.sub, x + w / 2, y + w * .67);
  } else if (f.icon) {
    c.font = `700 ${w * .62}px "Apple Symbols","Segoe UI Symbol","Noto Sans Symbols2",sans-serif`; c.lineWidth = w * .05; c.lineJoin = "round";
    c.strokeStyle = "rgba(15,12,10,.85)"; c.strokeText(f.main, x + w / 2, y + w * .54); c.fillStyle = f.color; c.fillText(f.main, x + w / 2, y + w * .54);
  } else {
    c.fillStyle = f.color; c.font = `700 ${w * .6}px "PingFang SC","Noto Sans CJK SC",serif`; c.fillText(f.main, x + w / 2, y + w * .54);
    if (f.box) { c.strokeStyle = f.color; c.lineWidth = w * .06; c.strokeRect(x + w * .25, y + w * .25, w * .5, w * .5); }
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
  c.save();
  const hinted = v.hinted ? new Set(v.hinted) : null;
  const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 160);
  for (const t of v.tiles) {
    const x = px(g, t), y = py(g, t);
    const R = g.u * 0.28, T = TH(), f = face(t), lay = Math.min(t.z, 4);
    c.fillStyle = "rgba(0,0,0,.28)"; rr(c, x + d * 0.9, y + d * 1.0, w, w, R); c.fill();                 // shadow
    c.fillStyle = T.bevel; rr(c, x + d * 0.5, y + d * 0.55, w, w, R); c.fill();                          // side wall
    c.fillStyle = T.face; rr(c, x, y, w, w, R); c.fill();                                                // face
    if (lay) { c.fillStyle = `rgba(255,255,255,${lay * 0.035})`; rr(c, x, y, w, w, R); c.fill(); }
    c.lineWidth = 1; c.strokeStyle = "rgba(60,50,40,.28)"; rr(c, x, y, w, w, R); c.stroke();
    c.fillStyle = T.hl; rr(c, x + w * .16, y + w * .05, w * .68, w * .1, w * .05); c.fill();            // top highlight pill
    drawGlyph(c, f, x, y, w);
    if (f.group) { c.lineWidth = Math.max(3, w * .04); c.strokeStyle = f.group; rr(c, x + 1.5, y + 1.5, w - 3, w - 3, R); c.stroke(); c.fillStyle = f.group; rr(c, x + w * .2, y + w * .035, w * .6, Math.max(4, w * .05), 3); c.fill(); }
    if (!t.free) { c.fillStyle = T.dark ? "rgba(0,0,0,.38)" : "rgba(35,25,15,.26)"; rr(c, x, y, w, w, R); c.fill(); }
    const isSel = v.selected === t.id || sel === t.id;
    if (isSel) { c.lineWidth = 4; c.strokeStyle = "#4fd3e0"; c.shadowColor = "#4fd3e0"; c.shadowBlur = 10; rr(c, x, y, w, w, g.u * 0.28); c.stroke(); c.shadowBlur = 0; }
    if (hinted && hinted.has(t.id)) { c.lineWidth = 3 + pulse * 2; c.strokeStyle = "#5fd68a"; rr(c, x, y, w, w, g.u * 0.28); c.stroke(); }
    if (flash && flash.id === t.id && performance.now() < flash.until) { c.lineWidth = 3; c.strokeStyle = "#ff7a7a"; rr(c, x, y, w, w, g.u * 0.28); c.stroke(); }
  }
  c.restore();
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

let lastScore = null;
const reduce = matchMedia("(prefers-reduced-motion: reduce)");
function popStat(id) { const e = $(id); e.classList.add("pop"); setTimeout(() => e.classList.remove("pop"), 160); }
function floatText(txt, big) {
  if (reduce.matches) return;
  const e = document.createElement("div"); e.className = "pop-s"; e.textContent = txt;
  e.style.left = "50%"; e.style.top = "40%"; if (big) { e.style.fontSize = "30px"; e.style.color = "var(--acc)"; }
  $("fx").appendChild(e); setTimeout(() => e.remove(), 950);
}
const scorePop = (n) => floatText("+" + n);
const comboPop = (c, n) => floatText(`Combo x${c}  +${n}`, true);

function render() {
  if (!session.game) return;
  const v = session.view();
  lastView = v;
  if (sel !== null && !v.tiles.some((t) => t.id === sel && t.free)) sel = null;
  draw(v);
  if (lastScore !== null && v.score > lastScore) { popStat("hScore"); if (v.combo >= 2) comboPop(v.combo, v.score - lastScore); else scorePop(v.score - lastScore); }
  lastScore = session.game ? v.score : null;
  $("hScore").textContent = v.score; $("hCombo").textContent = v.combo > 0 ? "x" + v.combo : "—"; $("hLeft").textContent = v.remaining;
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
      `<div class="score"><span>${esc(p.name)}</span><span class="dim">${+session.counts[p.id] || 0} pairs</span></div>`).join("");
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
    const mates = session.mode === "coop" ? [...peers.values()].map((p) => `<div class="score"><span>${esc(p.name)}</span><span class="dim">${+session.counts[p.id] || 0} pairs</span></div>`).join("") : "";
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
applyTheme(themeId);
window.tilebreak = { session };
