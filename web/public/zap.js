import init, * as w from "./pkg-zap/zap_wasm.js";
import { ZapGame } from "./zap-engine.js";

import { mountRename } from "/name-edit.js";
const $ = (id) => document.getElementById(id);
const show = (id) => { document.body.classList.toggle("playing", id === "game"); ["home", "lobby", "game"].forEach((s) => $(s).classList.toggle("hidden", s !== id)); };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const LANGS = { en: "English", de: "Deutsch", es: "Español", fr: "Français", it: "Italiano", ja: "日本語", ko: "한국어", "pt-BR": "Português (BR)", "zh-Hans": "简体中文" };

let ws, me = { id: -1 }, hostId = -1, peers = new Map(), code = "", game = null, index = null, lang = "en";
const loaded = new Set();
const setMsg = (t) => { $("msg").textContent = t; };
const reduced = matchMedia("(prefers-reduced-motion: reduce)");

$("name").value = localStorage.getItem("name") || "";
const qcode = new URL(location.href).searchParams.get("c");
if (qcode) $("code").value = qcode.toUpperCase();
const nav = (navigator.language || "en");
lang = Object.keys(LANGS).find((l) => nav.toLowerCase().startsWith(l.toLowerCase().split("-")[0]) && (l !== "zh-Hans" || nav.startsWith("zh"))) || "en";
$("lang").innerHTML = Object.entries(LANGS).map(([k, v]) => `<option value="${k}"${k === lang ? " selected" : ""}>${v}</option>`).join("");
$("lang").onchange = () => { lang = $("lang").value; };
function renameSelf(n) {
  $("name").value = n; try { localStorage.setItem("name", n); } catch {}
  ws.send(JSON.stringify({ t: "name", name: n }));
  const p = peers.get(me.id); if (p) p.name = n;
  renderRoster(); render();
}
const name = () => ($("name").value || "Guest").slice(0, 16);

async function loadPack(cat, l) {
  const key = `${cat}.${l}`; if (loaded.has(key)) return; loaded.add(key);
  const file = l === "en" ? `${cat}.json` : `${cat}.${l}.json`;
  const r = await fetch(`/zap/packs/${file}`); if (!r.ok) { loaded.delete(key); return; }
  w.load_pack(await r.text());
}
async function prepare(cfg) {
  await loadPack(cfg.categoryID, "en");          // base floor + same ids as translations
  if (lang !== "en") await loadPack(cfg.categoryID, lang);
  w.build_bank(JSON.stringify([lang]));
}

function connect(c) {
  code = c.toUpperCase(); localStorage.setItem("name", name());
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/ws/${code}`);
  ws.onmessage = (e) => onMsg(JSON.parse(e.data));
  ws.onclose = () => { $("wait").textContent = "Disconnected. Reload to rejoin."; if (!$("home").classList.contains("hidden")) setMsg("Disconnected."); };
  ws.onerror = () => { $("wait").textContent = "Couldn't connect. Check the code."; setMsg("Couldn't connect. Check the code and try again."); };
}
// Relay payload: { k:"zap", m:"<Swift RealtimeMessage JSON text>" } — kept as text so u64 seeds stay exact.
const send = (text) => ws.readyState === 1 && ws.send(JSON.stringify({ t: "msg", data: { k: "zap", m: text } }));

function opponentId() { return [...peers.keys()].filter((i) => i !== me.id).sort((a, b) => a - b)[0]; }
function renderRoster() {
  $("roster").innerHTML = [...peers.values()].sort((a, b) => a.id - b.id)
    .map((p) => `<div class="score"><span>${esc(p.name)}${p.id === me.id ? " (you)" : ""}</span><span class="dim">${p.id === hostId ? "host" : ""}</span></div>`).join("");
  const isHost = me.id === hostId;
  $("hostctl").classList.toggle("hidden", !isHost); $("start").classList.toggle("hidden", !isHost);
  $("start").disabled = peers.size < 2; $("wait").classList.toggle("hidden", isHost);
}
function onMsg(m) {
  if (m.t === "welcome") {
    me.id = m.id; hostId = m.host; m.peers.forEach((p) => peers.set(p.id, p));
    ws.send(JSON.stringify({ t: "name", name: name() })); peers.get(me.id).name = name();
    $("lcode").textContent = code; show("lobby"); renderRoster(); mountRename($("roster"), renameSelf, name());
    send(w.msg_hello(name(), $("cat").value || "general", me.id === hostId));
  } else if (m.t === "join") { peers.set(m.peer.id, m.peer); renderRoster(); }
  else if (m.t === "rename") { const p = peers.get(m.id); if (p) p.name = m.name; renderRoster(); render(); }
  else if (m.t === "leave") { peers.delete(m.id); if (m.host !== null) hostId = m.host; renderRoster(); }
  else if (m.t === "msg" && m.data && m.data.k === "zap") {
    // A guest builds its game when the host's first message (config) arrives.
    if (!game && m.from === hostId) { show("game"); newGame(); }
    if (game && m.from === opponentId()) game.receive(m.data.m);
  }
}

function newGame() {
  game = new ZapGame(w, {
    isHost: me.id === hostId, send, prepare, onState: render,
    onConfig: (cfg) => game.begin(cfg).catch(loadFail),
  });
  return game;
}

$("host").onclick = async (e) => { e.preventDefault(); try { const r = await (await fetch("/api/new")).json(); connect(r.code); } catch { setMsg("Couldn't reach the relay. Check your connection and try again."); } };
$("join").onclick = () => $("code").value.trim() && connect($("code").value.trim());
$("share").onclick = async () => {
  const link = `${location.origin}/zap.html?c=${code}`;
  try { await navigator.clipboard.writeText(link); $("share").textContent = "Copied"; } catch { prompt("Invite link", link); }
};
$("start").onclick = () => { show("game"); newGame().hostStart($("cat").value, +$("rounds").value).catch(loadFail); };
$("lock").onclick = () => game.lock();
$("again").onclick = () => game.rematch();

function loadFail() { game.phase = "error"; render(); }
const BOLT = '<svg viewBox="0 0 64 64"><path fill="#1FB6FF" stroke="#1FB6FF" stroke-width="5" stroke-linejoin="round" d="M37 7 15 35h14l-5 22 25-31H34z"/></svg>';
const ZAPI = '<svg viewBox="0 0 64 64"><path fill="#fff" stroke="#fff" stroke-width="5" stroke-linejoin="round" d="M37 7 15 35h14l-5 22 25-31H34z"/></svg>';
const BACKI = '<svg viewBox="0 0 64 64"><path fill="#1FB6FF" stroke="#1FB6FF" stroke-width="5" stroke-linejoin="round" d="M37 7 15 35h14l-5 22 25-31H34z"/></svg>';
let bolted = -1, gridKey = "";
function render() {
  if (!game) return;
  const g = game, q = g.q;
  const loading = g.phase === "loading" || g.phase === "error" || !q;
  ["topbar", "scores"].forEach((id) => { const e = $(id) || document.querySelector("." + id); if (e) e.classList.toggle("hidden", loading); });
  if (g.phase === "error") { show("game"); ["prompt", "answers", "drawbox"].forEach((id) => $(id).classList.add("hidden")); $("status").textContent = "Couldn't load the questions. Check your connection and reload to try again."; $("status").className = "lose"; return; }
  if (loading) { show("game"); ["prompt", "answers", "drawbox"].forEach((id) => $(id).classList.add("hidden")); $("status").textContent = "Charging up…"; return; }
  show("game");
  $("gmeta").textContent = `Round ${g.round + 1} / ${g.totalRounds}`;
  const showQ = ["answering", "waiting", "reveal"].includes(g.phase) && !(g.phase === "reveal" && g.grid);
  $("prompt").textContent = q.prompt;
  $("prompt").classList.toggle("hidden", !showQ);
  $("answers").classList.toggle("hidden", !showQ);
  $("answers").innerHTML = q.answers.map((a, i) => {
    const done = g.phase !== "answering";
    const cls = done ? (i === q.correctIndex ? "right" : i === g.selected ? "wrong" : "") : "";
    return `<button class="ans ${cls}" data-i="${i}" ${done ? "disabled" : ""}>${esc(a)}</button>`;
  }).join("");
  $("answers").querySelectorAll(".ans").forEach((el) => el.onclick = () => game.answer(+el.dataset.i));
  if (g.phase === "waiting" || g.phase === "drawing" || g.phase === "watching" || g.phase === "reveal") {
    if (g.selected === q.correctIndex && bolted !== g.round) { bolted = g.round; zapBolt(); }
  }
  const drawing = g.phase === "drawing", watching = g.phase === "watching";
  $("drawbox").classList.toggle("hidden", !(drawing || watching || (g.phase === "reveal" && g.grid)));
  if (g.grid || watching) {
    const cards = g.grid || JSON.parse(w.grid_json(g.cfg.seed, g.round));
    const flipped = drawing ? g.flips : g.phase === "reveal" ? (g.flips.length ? g.flips : g.oppFlips) : g.oppFlips;
    const key = `${g.cfg.seed}:${g.round}`;
    if (key !== gridKey) { // build once per round so the CSS flip can animate
      gridKey = key;
      $("grid").innerHTML = cards.map((c, i) => c === "z"
        ? `<button class="tile zap" data-i="${i}" aria-label="Card ${i + 1}"><span class="back">${BACKI}</span><span class="face">${ZAPI}ZAP!</span></button>`
        : `<button class="tile v${esc(c)}" data-i="${i}" aria-label="Card ${i + 1}"><span class="back">${BACKI}</span><span class="face">${esc(c)}<small>${c == 1 ? "point" : "points"}</small></span></button>`).join("");
      $("grid").querySelectorAll(".tile").forEach((el) => el.onclick = () => game.flip(+el.dataset.i));
    }
    $("grid").querySelectorAll(".tile").forEach((el, i) => { el.classList.toggle("up", flipped.includes(i)); el.disabled = !drawing; });
    const pot = flipped.reduce((a, i) => a + (cards[i] === "z" ? 0 : +cards[i]), 0), busted = flipped.some((i) => cards[i] === "z");
    $("pot").textContent = busted ? "0" : pot; $("lock").textContent = busted ? "Zapped!" : `Lock ${pot}`;
  }
  $("lock").classList.toggle("hidden", !drawing); $("lock").disabled = !g.flips.length;
  $("drawmsg").textContent = drawing ? "Press your luck" : "Opponent won the race and is drawing…";
  const st = ({
    answering: "Answer fast — the quickest correct answer draws.", waiting: "Waiting for your opponent…",
    reveal: g.verdict === "nobody" ? "Nobody got it." : g.lastDraw ? (g.lastDraw.busted ? "ZAPPED! Nothing banked." : `Banked ${g.lastDraw.pot}`) : "",
    done: g.score === g.oppScore ? "Tie game!" : g.score > g.oppScore ? "You win! ⚡" : "They win. Rematch?",
  })[g.phase] || "";
  $("status").textContent = st;
  $("status").className = g.phase === "done" ? (g.score > g.oppScore ? "win finalmsg" : g.score < g.oppScore ? "lose finalmsg" : "finalmsg") : "";
  $("again").classList.toggle("hidden", g.phase !== "done");
  const opp = peers.get(opponentId());
  $("scores").innerHTML = `<div class="chip me">${BOLT}<div><span>${esc(name())} (you)</span><em>${g.score}</em></div></div><div class="chip opp"><div><span>${esc(opp ? opp.name : "Opponent")}</span><em>${g.oppScore}</em></div></div>`;
}
// Lightning on a correct answer: jagged glowing bolt on a canvas (gentle flash if reduced motion).
function zapBolt() {
  const f = $("flash"); f.classList.remove("on"); void f.offsetWidth; f.classList.add("on");
  if (reduced.matches) return;
  const cv = $("bolt"), dpr = devicePixelRatio || 1, W = innerWidth, H = innerHeight;
  cv.width = W * dpr; cv.height = H * dpr; const x = cv.getContext("2d"); x.scale(dpr, dpr);
  const path = (x0, y0, x1, y1, d, out) => { if (d === 0) { out.push([x1, y1]); return; } const mx = (x0 + x1) / 2 + (Math.random() - .5) * (y1 - y0) * .25, my = (y0 + y1) / 2; path(x0, y0, mx, my, d - 1, out); path(mx, my, x1, y1, d - 1, out); };
  const bolts = [];
  for (let b = 0; b < 3; b++) { const sx = W * (.2 + Math.random() * .6), pts = [[sx, 0]]; path(sx, 0, sx + (Math.random() - .5) * W * .4, H * (.5 + Math.random() * .35), 6, pts); bolts.push(pts); }
  const t0 = performance.now();
  (function frame(t) {
    const k = (t - t0) / 600; x.clearRect(0, 0, W, H); if (k >= 1) return;
    const a = (1 - k) * (Math.sin(k * 40) > -.4 ? 1 : .35);
    bolts.forEach((pts, bi) => { x.beginPath(); pts.forEach((p, i) => i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]));
      x.lineJoin = "round"; x.lineCap = "round"; x.globalAlpha = a * (bi ? .5 : 1);
      x.strokeStyle = "#1FB6FF"; x.shadowColor = "#BF5AF2"; x.shadowBlur = 24; x.lineWidth = 7; x.stroke();
      x.strokeStyle = "#fff"; x.shadowBlur = 8; x.lineWidth = 2.5; x.stroke(); });
    requestAnimationFrame(frame);
  })(t0);
}
setInterval(() => { if (game) { game.tick(); if (game.phase === "answering") { const left = Math.max(0, 15 - game.elapsed()); $("timer").style.strokeDashoffset = 131.95 * (1 - left / 15); $("secs").textContent = Math.ceil(left); $("ring").classList.toggle("low", left <= 5); } } }, 100);

try {
  await init();
  const idx = await (await fetch("/zap/index.json")).json();
  index = idx;
  $("cat").innerHTML = Object.entries(idx.categories).map(([id, v]) => [id, (v.en || Object.values(v)[0]).title]).sort((a, b) => a[1].localeCompare(b[1]))
    .map(([id, t]) => `<option value="${id}">${esc(t)}</option>`).join("");
} catch (e) {
  setMsg("Couldn't load the game engine or question packs. Check your connection and reload.");
  $("host").disabled = true; $("join").disabled = true;
}
