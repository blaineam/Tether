import init, * as w from "./pkg-zap/zap_wasm.js";
import { ZapGame } from "./zap-engine.js";

import { mountRename } from "/name-edit.js";
const $ = (id) => document.getElementById(id);
const show = (id) => ["home", "lobby", "game"].forEach((s) => $(s).classList.toggle("hidden", s !== id));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const LANGS = { en: "English", de: "Deutsch", es: "Español", fr: "Français", it: "Italiano", ja: "日本語", ko: "한국어", "pt-BR": "Português (BR)", "zh-Hans": "简体中文" };

let ws, me = { id: -1 }, hostId = -1, peers = new Map(), code = "", game = null, index = null, lang = "en";
const loaded = new Set();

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
  ws.onclose = () => { $("wait").textContent = "Disconnected."; };
  ws.onerror = () => { $("wait").textContent = "Couldn't connect. Check the code."; };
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
    onConfig: (cfg) => game.begin(cfg),
  });
  return game;
}

$("host").onclick = async (e) => { e.preventDefault(); const r = await (await fetch("/api/new")).json(); connect(r.code); };
$("join").onclick = () => $("code").value.trim() && connect($("code").value.trim());
$("share").onclick = async () => {
  const link = `${location.origin}/zap.html?c=${code}`;
  try { await navigator.clipboard.writeText(link); $("share").textContent = "Copied"; } catch { prompt("Invite link", link); }
};
$("start").onclick = () => { show("game"); newGame().hostStart($("cat").value, +$("rounds").value); };
$("lock").onclick = () => game.lock();
$("again").onclick = () => game.rematch();

function render() {
  if (!game) return;
  const g = game, q = g.q;
  if (g.phase === "loading" || !q) { $("status").textContent = "Loading questions…"; return; }
  show("game");
  $("gmeta").textContent = `Question ${g.round + 1} / ${g.totalRounds}`;
  const showQ = ["answering", "waiting", "reveal"].includes(g.phase);
  $("prompt").textContent = q.prompt;
  $("answers").classList.toggle("hidden", !showQ && g.phase !== "drawing" && g.phase !== "watching");
  $("answers").innerHTML = q.answers.map((a, i) => {
    const done = g.phase !== "answering";
    const cls = done ? (i === q.correctIndex ? "right" : i === g.selected ? "wrong" : "") : "";
    return `<button class="ans ${cls}" data-i="${i}" ${done ? "disabled" : ""}>${esc(a)}</button>`;
  }).join("");
  $("answers").querySelectorAll(".ans").forEach((el) => el.onclick = () => game.answer(+el.dataset.i));
  const drawing = g.phase === "drawing", watching = g.phase === "watching";
  $("drawbox").classList.toggle("hidden", !(drawing || watching || (g.phase === "reveal" && g.grid)));
  if (g.grid || watching) {
    const cards = g.grid || JSON.parse(w.grid_json(g.cfg.seed, g.round));
    const flipped = drawing ? g.flips : g.phase === "reveal" ? (g.flips.length ? g.flips : g.oppFlips) : g.oppFlips;
    $("grid").innerHTML = cards.map((c, i) => {
      const up = flipped.includes(i);
      return `<button class="tile ${up ? (c === "z" ? "zap" : "up") : ""}" data-i="${i}" ${drawing ? "" : "disabled"}>${up ? (c === "z" ? "⚡" : c) : "?"}</button>`;
    }).join("");
    $("grid").querySelectorAll(".tile").forEach((el) => el.onclick = () => game.flip(+el.dataset.i));
  }
  $("lock").classList.toggle("hidden", !drawing); $("lock").disabled = !g.flips.length;
  $("drawmsg").textContent = drawing ? "You won the race! Flip cards, avoid the two ⚡ — bank before you bust." : "Opponent won the race and is drawing…";
  $("status").textContent = ({
    answering: "Answer fast — the quickest correct answer draws.", waiting: "Waiting for your opponent…",
    reveal: g.verdict === "nobody" ? "Nobody got it." : g.lastDraw ? (g.lastDraw.busted ? "ZAPPED! Nothing banked." : `Banked ${g.lastDraw.pot}`) : "",
    done: g.score === g.oppScore ? "Tie game!" : g.score > g.oppScore ? "You win!" : "They win.",
  })[g.phase] || "";
  $("again").classList.toggle("hidden", g.phase !== "done");
  const opp = peers.get(opponentId());
  $("scores").innerHTML = `<div class="score"><span>${esc(name())} (you)</span><span>${g.score}</span></div><div class="score"><span>${esc(opp ? opp.name : "Opponent")}</span><span>${g.oppScore}</span></div>`;
}
setInterval(() => { if (game) { game.tick(); if (game.phase === "answering") $("timer").style.width = `${Math.max(0, 100 - (game.elapsed() / 15) * 100)}%`; } }, 100);

await init();
const idx = await (await fetch("/zap/index.json")).json();
index = idx;
$("cat").innerHTML = Object.entries(idx.categories).map(([id, v]) => [id, (v.en || Object.values(v)[0]).title]).sort((a, b) => a[1].localeCompare(b[1]))
  .map(([id, t]) => `<option value="${id}">${esc(t)}</option>`).join("");
