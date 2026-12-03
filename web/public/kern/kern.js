import { mountRename } from '/name-edit.js';
import init, { KernEngine, score, points_for_length } from './wasm/kern_wasm.js';
import { Session, MODES } from './net.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const show = (id) => ['home', 'lobby', 'game'].forEach((s) => $(s).classList.toggle('hidden', s !== id));
const cap = (m) => m[0].toUpperCase() + m.slice(1);
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
// The player's calendar day, like the iOS app (explicit y/m/d, no time zone maths).
const now = new Date();
const Y = now.getFullYear(), M = now.getMonth() + 1, D = now.getDate();
const dayKey = `${Y}-${String(M).padStart(2, '0')}-${String(D).padStart(2, '0')}`;

let eng, worlds, session, netMode = false;
let solo = null; // {mode, board, found, played, since, done, final, key}
let ws = null, code = '', peers = new Map(), meId = -1, hostId = -1, pickMode = 'wheel', pickDaily = false;
let ending = false;

async function start() {
  await init();
  const [dawg, common, worldsTxt] = await Promise.all([
    fetch('data/kern.dawg').then((r) => r.arrayBuffer()),
    fetch('data/common.txt').then((r) => r.text()),
    fetch('data/worlds.json').then((r) => r.text()),
  ]);
  eng = new KernEngine(new Uint8Array(dawg), common, worldsTxt);
  worlds = Object.keys(JSON.parse(worldsTxt));
  session = new Session({
    eng, score, pointsFor: points_for_length, worlds,
    now: () => performance.now(),
    send: (data, to) => ws && ws.readyState === 1 && ws.send(JSON.stringify({ t: 'msg', data, to })),
    onChange: (e) => { if (e.type === 'start') { netMode = true; show('game'); $('msg').textContent = ''; } render(); },
  });
  $('sub').textContent = 'Word puzzles. Same board and same par for everyone.';
  $('name').value = store.get('kern-name') || '';
  $('modeSeg').innerHTML = MODES.map((m) => `<button data-m="${m}" class="${m === pickMode ? 'on' : ''}">${cap(m)}</button>`).join('');
  $('modeSeg').onclick = (e) => { const m = e.target.dataset?.m; if (m) { pickMode = m; [...$('modeSeg').children].forEach((b) => b.classList.toggle('on', b.dataset.m === m)); } };
  $('srcSeg').onclick = (e) => { const d = e.target.dataset?.d; if (d != null) { pickDaily = d === '1'; [...$('srcSeg').children].forEach((b) => b.classList.toggle('on', b.dataset.d === d)); } };
  $('hostBtn').onclick = hostLobby;
  $('joinGo').onclick = () => $('joinRow').classList.toggle('hidden');
  $('joinBtn').onclick = () => $('code').value.trim() && connect($('code').value.trim());
  $('share').onclick = copyInvite;
  $('start').onclick = () => { session.start({ mode: pickMode, daily: pickDaily, day: [Y, M, D] }); };
  $('again1').onclick = () => { session.start({ mode: session.cfg.mode, daily: false, day: [Y, M, D] }); };
  $('toLobby').onclick = () => { renderLobby(); show('lobby'); };
  $('leave').onclick = (e) => { e.preventDefault(); leaveLobby(); };
  $('quit').onclick = (e) => { e.preventDefault(); if (netMode) { renderLobby(); show('lobby'); } else { soloPause(); show('home'); } };
  $('solo').onclick = () => { netMode = false; selectSolo('wheel'); show('game'); };
  $('go').onclick = submit;
  $('word').onkeydown = (e) => { if (e.key === 'Enter') submit(); };
  $('finish').onclick = finish;
  setInterval(tick, 250);
  document.addEventListener('visibilitychange', () => {
    if (netMode) { if (session.active && !session.done) document.hidden ? session.pause() : session.resume(); }
    else if (solo && !solo.done) document.hidden ? soloPause() : soloResume();
  });
  const q = new URL(location.href).searchParams.get('c');
  if (q) { $('code').value = q.toUpperCase(); $('joinRow').classList.remove('hidden'); }
}

// ---------------- relay ----------------
function renameSelf(n) {
  $('name').value = n;
  ws.send(JSON.stringify({ t: 'name', name: n }));
  const p = peers.get(meId); if (p) p.name = n;
  renderLobbyOrGame();
}
const name = () => ($('name').value.trim() || 'Guest').slice(0, 16);
async function hostLobby() {
  $('homeErr').textContent = '';
  try { connect((await (await fetch('/api/new')).json()).code); }
  catch { $('homeErr').textContent = "Couldn't reach the relay. Check your connection."; }
}
function connect(c) {
  store.set('kern-name', name());
  code = c.toUpperCase().replace(/[^A-Z0-9]/g, '');
  ending = false;
  $('homeErr').textContent = '';
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/${code}`);
  ws.onopen = () => ws.send(JSON.stringify({ t: 'name', name: name() }));
  ws.onmessage = (e) => onRelay(JSON.parse(e.data));
  ws.onerror = () => { if (!ending) $('homeErr').textContent = "Couldn't connect. Check the code."; };
  ws.onclose = () => {
    if (ending) return;
    $('lstatus').textContent = 'Disconnected from the lobby.';
    $('lstatus').classList.add('err');
    $('note').textContent = 'Disconnected from the lobby. Your score is kept.';
  };
}
function onRelay(m) {
  if (m.t === 'welcome') {
    meId = m.id; hostId = m.host; peers = new Map(m.peers.map((p) => [p.id, p]));
    session.setIdentity(meId, hostId);
    $('lstatus').classList.remove('err');
    if (game()) renderLobbyOrGame(); else { renderLobby(); show('lobby'); }
  } else if (m.t === 'join') {
    peers.set(m.peer.id, m.peer); session.onPeerJoin(m.peer.id); renderLobbyOrGame();
  } else if (m.t === 'rename') {
    const p = peers.get(m.id); if (p) p.name = m.name; renderLobbyOrGame();
  } else if (m.t === 'leave') {
    peers.delete(m.id); session.onPeerLeave(m.id);
    if (m.host !== null && m.host !== undefined) { hostId = m.host; session.setIdentity(meId, hostId); }
    renderLobbyOrGame();
  } else if (m.t === 'msg') {
    session.onMsg(m.from, m.data);
  }
}
const game = () => !$('game').classList.contains('hidden');
function renderLobbyOrGame() { renderLobby(); render(); }
function leaveLobby() {
  ending = true; try { ws.close(); } catch {}
  ws = null; peers.clear(); netMode = false; show('home');
  history.replaceState(null, '', location.pathname);
}
async function copyInvite() {
  const link = `${location.origin}${location.pathname}?c=${code}`;
  try { await navigator.clipboard.writeText(link); $('share').textContent = 'Copied'; setTimeout(() => ($('share').textContent = 'Copy invite link'), 1500); }
  catch { prompt('Invite link', link); }
}
function renderLobby() {
  $('lcode').textContent = code;
  mountRename($('roster'), renameSelf, name());
  const isHost = meId === hostId;
  $('roster').innerHTML = [...peers.values()].sort((a, b) => a.id - b.id).map((p) =>
    `<li><span>${esc(p.name)}${p.id === meId ? ' (you)' : ''}</span><span class="dim">${p.id === hostId ? 'Host' : ''}</span></li>`).join('');
  $('hostCtl').classList.toggle('hidden', !isHost);
  $('guestWait').classList.toggle('hidden', isHost);
  $('lstatus').textContent = isHost ? 'Share the link, pick a puzzle, then Start.' : '';
}

// ---------------- solo daily ----------------
function selectSolo(m) {
  const board = JSON.parse(eng.daily_json(m, Y, M, D));
  const key = `kern.${dayKey}.${m}`;
  const saved = store.get(key);
  solo = { mode: m, board, key, found: [], played: 0, done: false, final: null, ...(saved || {}) };
  solo.since = (solo.done || document.hidden) ? null : performance.now();
  render();
}
function soloPause() { if (solo && solo.since != null) { solo.played += (performance.now() - solo.since) / 1000; solo.since = null; soloSave(); } }
function soloResume() { if (solo && !solo.done) solo.since = performance.now(); }
function soloSave() { store.set(solo.key, { found: solo.found, played: solo.played, done: solo.done, final: solo.final }); }

// ---------------- shared play view ----------------
// A single shape for the board renderer, whichever mode feeds it.
function cur() {
  if (netMode) {
    if (!session.board) return null;
    const s = session;
    return { mode: s.cfg.mode, board: s.board, found: s.found, done: s.done, final: s.done ? s.scoreOf(s.myProg()) : null,
             elapsed: () => s.elapsedMs() / 1000, label: s.cfg.daily ? "Today's daily" : 'Fresh puzzle' };
  }
  if (!solo) return null;
  return { mode: solo.mode, board: solo.board, found: solo.found, done: solo.done, final: solo.final,
           elapsed: () => solo.played + (solo.since != null ? (performance.now() - solo.since) / 1000 : 0), label: dayKey };
}
function tick() {
  const c = cur(); if (!c || !game()) return;
  const s = Math.floor(c.elapsed());
  $('clock').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  if (!c.done) $('score').textContent = score(earnedOf(c), c.board.parPoints, c.board.parWords, c.elapsed()).toLocaleString();
}
const earnedOf = (c) => c.found.reduce((a, w) => a + points_for_length(w.length), 0);

function submit() {
  const c = cur(); if (!c || c.done) return;
  const word = $('word').value.trim().toLowerCase();
  $('word').value = '';
  if (!word) return;
  if (c.found.includes(word)) { $('msg').textContent = `Already found “${word}”.`; return; }
  if (word.length < 3 || !validWord(c, word)) {
    $('msg').textContent = eng.contains(word) ? `“${word}” is a word, but not on this board.` : `“${word}” isn't in the dictionary.`;
    return;
  }
  $('msg').textContent = `+${points_for_length(word.length)}  ${word}`;
  if (netMode) { session.submit(word); return; }
  solo.found.push(word);
  if (allPlacedFound(cur())) finish(); else { soloSave(); render(); }
}
function validWord(c, w) {
  const b = c.board;
  if (c.mode === 'wheel') return b.wheel.placements.some((p) => p.word === w) || b.wheel.bonusWords.includes(w);
  if (c.mode === 'search') return b.search.placements.some((p) => p.word === w);
  return b.chain.allWords.includes(w);
}
function allPlacedFound(c) {
  const ps = c.mode === 'wheel' ? c.board.wheel.placements : c.mode === 'search' ? c.board.search.placements : null;
  return ps ? ps.every((p) => c.found.includes(p.word)) : false;
}
function finish() {
  if (netMode) { session.finish(); return; }
  if (!solo || solo.done) return;
  soloPause();
  solo.done = true;
  solo.final = score(earnedOf(cur()), solo.board.parPoints, solo.board.parWords, solo.played);
  soloSave();
  render();
}

function render() {
  const c = cur(); if (!c || !game()) return;
  const b = c.board, pts = earnedOf(c);
  const live = c.done ? c.final : score(pts, b.parPoints, b.parWords, c.elapsed());
  $('world').textContent = `${c.label} · ${cap(c.mode)} · ${b.world}`;
  $('par').textContent = b.parPoints; $('pw').textContent = b.parWords;
  $('pts').textContent = pts; $('score').textContent = live.toLocaleString();
  $('q').textContent = `${Math.round(Math.min(1, pts / Math.max(1, b.parPoints)) * 100)}%`;
  $('word').disabled = $('go').disabled = $('finish').disabled = c.done;
  if (c.done) $('msg').textContent = `Final score locked: ${c.final.toLocaleString()}.`;
  $('board').innerHTML = boardHTML(c);
  $('found').innerHTML = foundHTML(c);
  $('boardCard').classList.toggle('hidden', !netMode);
  if ($('soloTabs')) $('soloTabs').classList.toggle('hidden', netMode);
  if (netMode) {
    const st = session.standings();
    $('sb').innerHTML = st.map((r, i) => {
      const p = peers.get(r.id);
      const nm = p ? p.name : `Player ${r.id}`;
      return `<li class="${r.id === meId ? 'me' : ''}"><span class="nm">${r.done ? i + 1 + '. ' : ''}${esc(nm)}${r.id === meId ? ' (you)' : ''}</span>` +
             `<span class="pt">${r.pts} pts · ${r.n} words${r.done ? '' : ' · playing'}</span><b>${r.score.toLocaleString()}</b></li>`;
    }).join('');
    const everyone = [...peers.keys()].every((id) => session.prog[id]?.done);
    $('again').classList.toggle('hidden', !(session.isHost && c.done && everyone));
    $('note').textContent = 'Same puzzle, same par, everyone.';
  } else {
    $('note').textContent = 'Same puzzle, same par, everywhere. No server.';
    soloTabs();
  }
}
function soloTabs() {
  let t = $('soloTabs');
  if (!t) {
    t = document.createElement('div'); t.id = 'soloTabs'; t.className = 'tabs'; t.style.marginBottom = '8px';
    $('board').parentNode.insertBefore(t, $('board').parentNode.firstChild);
    t.onclick = (e) => { const m = e.target.dataset?.m; if (m) { soloPause(); selectSolo(m); } };
  }
  t.innerHTML = MODES.map((m) => `<button data-m="${m}" class="${m === solo.mode ? 'on' : ''}">${cap(m)}</button>`).join('');
}

function boardHTML(c) {
  const found = c.found;
  if (c.mode === 'wheel') {
    const w = c.board.wheel;
    const shown = new Map();
    for (const s of w.starters) shown.set(`${s.row},${s.col}`, { ch: s.letter, start: true });
    const cells = new Map();
    for (const p of w.placements) {
      const f = found.includes(p.word);
      [...p.word].forEach((ch, i) => {
        const k = p.across ? `${p.row},${p.col + i}` : `${p.row + i},${p.col}`;
        const cell = cells.get(k) ?? { ch, found: false };
        cell.found ||= f;
        cells.set(k, cell);
      });
    }
    let g = '';
    for (let r = 0; r < w.rows; r++) for (let col = 0; col < w.cols; col++) {
      const cell = cells.get(`${r},${col}`);
      if (!cell) { g += '<div class="t empty"></div>'; continue; }
      const s = shown.get(`${r},${col}`);
      g += `<div class="t ${cell.found ? 'show' : ''} ${s && !cell.found ? 'start' : ''}">${cell.found || s ? cell.ch : ''}</div>`;
    }
    const wheel = [...w.wheelLetters].map((ch) => `<div class="t">${ch}</div>`).join('');
    return `<div class="wheel">${wheel}</div><div class="grid" style="grid-template-columns:repeat(${w.cols},minmax(0,34px))">${g}</div>`;
  }
  if (c.mode === 'search') {
    const s = c.board.search, hit = new Set();
    for (const p of s.placements) if (found.includes(p.word))
      for (let i = 0; i < p.word.length; i++) hit.add((p.row + p.dr * i) * s.size + p.col + p.dc * i);
    const g = [...s.letters].map((ch, i) => `<div class="t ${hit.has(i) ? 'hit' : ''}">${ch}</div>`).join('');
    return `<div class="grid" style="grid-template-columns:repeat(${s.size},minmax(0,40px))">${g}</div>`;
  }
  const ch = c.board.chain;
  const g = [...ch.letters].map((l) => `<div class="t" style="font-size:24px">${l}</div>`).join('');
  return `<div class="grid" style="grid-template-columns:repeat(${ch.size},minmax(0,64px))">${g}</div><p class="dim" style="text-align:center;margin:0">Any path through touching tiles, 3+ letters.</p>`;
}
function foundHTML(c) {
  if (c.mode === 'search') return c.board.search.placements.map((p) => `<span class="${c.found.includes(p.word) ? 'f' : ''}">${p.word}</span>`).join('');
  return c.found.map((w) => `<span class="f">${w}</span>`).join('');
}

start().catch((e) => { $('sub').textContent = 'Failed to load: ' + e; });
