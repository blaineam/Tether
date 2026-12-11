let init, round_json, submit_json, wasmOk = false;

import { mountRename } from "/name-edit.js";
const $ = (id) => document.getElementById(id);
const css = (c) => `rgb(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)})`;
const show = (id) => { document.body.classList.toggle("playing", id === "game"); showSec(id); };
const showSec = (id) => ["home", "lobby", "game"].forEach((s) => $(s).classList.toggle("hidden", s !== id));
const homeMsg = (t, info) => { $("homemsg").textContent = t || ""; $("homemsg").classList.toggle("info", !!info); };
$("mark").onclick = () => { const m = $("mark"); m.classList.remove("pop"); void m.offsetWidth; m.classList.add("pop"); };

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
  ws.onclose = () => { $("waittxt").textContent = "Disconnected. Reload to rejoin."; $("wait").classList.remove("hidden"); homeMsg("Disconnected from the lobby."); };
  ws.onerror = () => { $("waittxt").textContent = "Couldn't connect."; homeMsg("Couldn't connect. Check the code and your connection."); };
}
const send = (data, to) => ws.readyState === 1 && ws.send(JSON.stringify({ t: "msg", data, to }));

function renderRoster() {
  $("roster").innerHTML = [...peers.values()].sort((a, b) => a.id - b.id)
    .map((p) => `<div class="pl${p.id === me.id ? " me" : ""}"><span class="nm">${esc(p.name)}${p.id === me.id ? " (you)" : ""}</span><span class="tagh">${p.id === hostId ? "host" : ""}</span></div>`).join("");
  const isHost = me.id === hostId;
  $("start").classList.toggle("hidden", !isHost);
  $("wait").classList.toggle("hidden", isHost); if (isHost) $("waittxt").textContent = "Waiting for the host to start…";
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

// Peer-supplied numbers reach innerHTML templates: coerce to finite integers first.
const num = (x) => (Number.isFinite(+x) ? Math.max(-1e9, Math.min(1e9, Math.trunc(+x))) : 0);

function onGame(from, d) {
  if (!d || typeof d !== "object") return;
  if (d.k === "start" && from === hostId) startMatch(d);
  else if (d.k === "result" && match) {
    const s = (match.scores[from] ||= { score: 0, done: 0 });
    s.score = num(d.total); s.done = num(d.index) + 1; renderScores();
  }
}

$("host").onclick = async (e) => {
  e.preventDefault();
  try { const r = await (await fetch("/api/new")).json(); connect(r.code); }
  catch { homeMsg("Couldn't reach the lobby server. Check your connection and try again."); }
};
$("join").onclick = () => { if (!$("code").value.trim()) { homeMsg("Enter the lobby code from your friend."); $("code").focus(); } else { homeMsg(""); connect($("code").value.trim()); } };
$("leave").onclick = () => location.reload();
$("share").onclick = async () => {
  const link = `${location.origin}/?c=${code}`;
  try { await navigator.clipboard.writeText(link); $("share").textContent = "Copied ✓"; setTimeout(() => ($("share").textContent = "Copy invite link"), 2000); } catch { prompt("Invite link", link); }
};
$("start").onclick = () => {
  const d = { k: "start", seed: String(BigInt(Math.floor(Math.random() * 2 ** 52)) * 4093n + 17n), sub: false, total: 10 };
  send(d); startMatch(d);
};

function startMatch(d) {
  if (!wasmOk) { homeMsg("The game engine isn't loaded."); return; }
  d = { ...d, seed: String(d.seed), sub: !!d.sub, total: Math.max(1, Math.min(50, num(d.total))) };
  match = { ...d, index: 0, streak: 0, total_score: 0, scores: Object.create(null), picked: [], t0: 0 };
  show("game"); renderRound(); renderScores();
}

function setStatus(t, cls) { $("status").textContent = t; $("status").className = "status" + (cls ? " " + cls : ""); }

function renderRound() {
  if (match.index >= match.total) { finish(); return; }
  $("fin").classList.add("hidden"); $("play").classList.remove("hidden");
  const r = JSON.parse(round_json(match.seed, match.sub, match.index));
  match.round = r; match.picked = [];
  $("rnd").textContent = `${match.index + 1}/${match.total}`;
  const paint = r.mode !== "additive";
  const md = $("mode"); md.className = "mode" + (paint ? " paint" : "") + (r.isInversionRound ? " flip" : "");
  md.textContent = (paint ? "🎨 PAINT" : "☀︎ LIGHT") + (r.isInversionRound ? " ⟲" : "");
  $("target").style.background = css(r.target);
  $("bubbles").innerHTML = r.bubbles.map((b, i) => `<button type="button" class="bubble" data-i="${i}" aria-label="Color bubble ${i + 1}" style="--c:${css(b.color)}"></button>`).join("");
  setStatus("Pick the two colors that mix to the target.");
  $("bubbles").querySelectorAll(".bubble").forEach((el) => el.onclick = () => pick(+el.dataset.i, el));
}

function finish() {
  $("play").classList.add("hidden");
  const rows = [...peers.values()].map((p) => ({ p, s: match.scores[p.id] || { score: 0, done: 0 } }));
  const allDone = rows.every(({ s }) => s.done >= match.total);
  const fin = $("fin"); fin.classList.remove("hidden");
  if (!allDone) {
    fin.innerHTML = `<div class="wait" style="margin:8px 0"><span class="dots"><i></i><i></i><i></i></span></div><h2 style="font-size:22px">You're done! Waiting for the others…</h2>`;
    return;
  }
  const best = Math.max(...rows.map((r) => r.s.score));
  const winners = rows.filter((r) => r.s.score === best);
  const iWon = winners.some((w) => w.p.id === me.id);
  const title = iWon ? (winners.length > 1 ? "It's a tie!" : "You win! 🎉") : `${esc(winners[0].p.name)} wins`;
  fin.innerHTML = `<div class="ico">${iWon ? "🏆" : "🏁"}</div><h2>${title}</h2>` +
    (me.id === hostId ? `<button id="again" class="pill primary" type="button" style="width:100%;margin-top:10px">Play again</button>` : `<p class="dim">Waiting for the host to start another round…</p>`);
  const a = $("again");
  if (a) a.onclick = () => $("start").onclick();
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
  setStatus(res.correct ? (res.exact ? "Perfect!" : "Correct") : "Not quite", res.correct ? "ok" : "bad");
  setTimeout(renderRound, 450);
}

function renderScores() {
  if (!match) return;
  $("scores").innerHTML = [...peers.values()].map((p) => ({ p, s: match.scores[p.id] || { score: 0, done: 0 } }))
    .sort((a, b) => b.s.score - a.s.score)
    .map(({ p, s }, i) => `<div class="pl${p.id === me.id ? " me" : ""}"><span class="rk">${i + 1}</span><span class="nm">${esc(p.name)}${p.id === me.id ? " (you)" : ""}</span>${s.done >= match.total ? '<span class="flag" aria-label="finished">🏁</span>' : `<span class="dn">${num(s.done)}/${num(match.total)}</span>`}<span class="sc">${num(s.score)}</span></div>`).join("");
  if (match.index >= match.total && !$("fin").classList.contains("hidden")) finish();
}

try {
  const w = await import("./pkg/triadd_wasm.js");
  await w.default();
  ({ round_json, submit_json } = w); wasmOk = true;
} catch (e) {
  console.error(e);
  homeMsg("The game engine failed to load, so you can browse but not play. Reload to retry.");
  $("join").disabled = true; $("host").disabled = true;
}
