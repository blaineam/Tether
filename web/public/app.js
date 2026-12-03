import init, { round_json, submit_json } from "./pkg/triadd_wasm.js";

import { mountRename } from "/name-edit.js";
const $ = (id) => document.getElementById(id);
const css = (c) => `rgb(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)})`;
const show = (id) => ["home", "lobby", "game"].forEach((s) => $(s).classList.toggle("hidden", s !== id));

let ws, me = { id: -1 }, hostId = -1, peers = new Map(), match = null, code = "";

$("name").value = localStorage.getItem("name") || "";
const qcode = new URL(location.href).searchParams.get("c");
if (qcode) $("code").value = qcode.toUpperCase();

function renameSelf(n) {
  $("name").value = n; try { localStorage.setItem("name", n); } catch {}
  ws.send(JSON.stringify({ t: "name", name: n }));
  const p = peers.get(me.id); if (p) p.name = n;
  renderRoster(); renderScores();
}
function name() { return ($("name").value || "Guest").slice(0, 16); }

function connect(c) {
  code = c.toUpperCase();
  localStorage.setItem("name", name());
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/ws/${code}`);
  ws.onmessage = (e) => onMsg(JSON.parse(e.data));
  ws.onclose = () => { $("wait").textContent = "Disconnected."; };
  ws.onerror = () => { $("wait").textContent = "Couldn't connect. Check the code."; };
}
const send = (data, to) => ws.readyState === 1 && ws.send(JSON.stringify({ t: "msg", data, to }));

function renderRoster() {
  $("roster").innerHTML = [...peers.values()].sort((a, b) => a.id - b.id)
    .map((p) => `<div class="score"><span>${esc(p.name)}${p.id === me.id ? " (you)" : ""}</span><span class="dim">${p.id === hostId ? "host" : ""}</span></div>`).join("");
  const isHost = me.id === hostId;
  $("start").classList.toggle("hidden", !isHost);
  $("wait").classList.toggle("hidden", isHost);
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function onMsg(m) {
  if (m.t === "welcome") {
    me.id = m.id; hostId = m.host;
    m.peers.forEach((p) => peers.set(p.id, p));
    ws.send(JSON.stringify({ t: "name", name: name() }));
    peers.get(me.id).name = name();
    $("lcode").textContent = code; show("lobby"); renderRoster(); mountRename($("roster"), renameSelf, name());
  } else if (m.t === "join") { peers.set(m.peer.id, m.peer); renderRoster(); }
  else if (m.t === "rename") { const p = peers.get(m.id); if (p) p.name = m.name; renderRoster(); renderScores(); }
  else if (m.t === "leave") { peers.delete(m.id); if (m.host !== null) hostId = m.host; renderRoster(); renderScores(); }
  else if (m.t === "msg") onGame(m.from, m.data);
}

function onGame(from, d) {
  if (d.k === "start" && from === hostId) startMatch(d);
  else if (d.k === "result" && match) {
    const s = (match.scores[from] ||= { score: 0, done: 0 });
    s.score = d.total; s.done = d.index + 1; renderScores();
  }
}

$("host").onclick = async (e) => { e.preventDefault(); const r = await (await fetch("/api/new")).json(); connect(r.code); };
$("join").onclick = () => $("code").value.trim() && connect($("code").value.trim());
$("share").onclick = async () => {
  const link = `${location.origin}/?c=${code}`;
  try { await navigator.clipboard.writeText(link); $("share").textContent = "Copied"; } catch { prompt("Invite link", link); }
};
$("start").onclick = () => {
  const d = { k: "start", seed: String(BigInt(Math.floor(Math.random() * 2 ** 52)) * 4093n + 17n), sub: false, total: 10 };
  send(d); startMatch(d);
};

function startMatch(d) {
  match = { ...d, index: 0, streak: 0, total_score: 0, scores: {}, picked: [], t0: 0 };
  show("game"); renderRound(); renderScores();
}

function renderRound() {
  if (match.index >= match.total) { $("status").textContent = "Finished. Waiting for others…"; $("bubbles").innerHTML = ""; return; }
  const r = JSON.parse(round_json(match.seed, match.sub, match.index));
  match.round = r; match.picked = [];
  $("gmeta").textContent = `Round ${match.index + 1} / ${match.total} · ${r.mode === "additive" ? "Light" : "Paint"}${r.isInversionRound ? " · FLIP" : ""}`;
  $("target").style.background = css(r.target);
  $("bubbles").innerHTML = r.bubbles.map((b, i) => `<div class="bubble" data-i="${i}" style="background:${css(b.color)}"></div>`).join("");
  $("status").textContent = "Pick the two colors that mix to the target.";
  $("bubbles").querySelectorAll(".bubble").forEach((el) => el.onclick = () => pick(+el.dataset.i, el));
}

function pick(i, el) {
  if (match.picked.includes(i)) return;
  match.picked.push(i); el.classList.add("sel");
  if (match.picked.length < 2) return;
  const [x, y] = match.picked;
  const res = JSON.parse(submit_json(match.seed, match.sub, match.index, x, y, match.streak));
  match.streak = res.correct ? match.streak + 1 : 0;
  match.total_score += res.score;
  send({ k: "result", index: match.index, total: match.total_score, correct: res.correct });
  const s = (match.scores[me.id] ||= { score: 0, done: 0 });
  s.score = match.total_score; s.done = match.index + 1;
  match.index++; renderScores();
  $("status").textContent = res.correct ? (res.exact ? "Perfect!" : "Correct") : "Not quite";
  setTimeout(renderRound, 450);
}

function renderScores() {
  if (!match) return;
  $("scores").innerHTML = [...peers.values()].map((p) => ({ p, s: match.scores[p.id] || { score: 0, done: 0 } }))
    .sort((a, b) => b.s.score - a.s.score)
    .map(({ p, s }) => `<div class="score"><span>${esc(p.name)}${p.id === me.id ? " (you)" : ""}</span><span>${s.score} <span class="dim">· ${s.done}/${match.total}</span></span></div>`).join("");
}

await init();
