import { mountRename } from '/name-edit.js';
import init, { KernEngine, score, points_for_length } from './wasm/kern_wasm.js';
import { Session, MODES } from './net.js';
import { WORLD_IDS, worldName, applyWorld, react, initScene } from './scene.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const show = (id) => {
  ['home', 'lobby', 'game'].forEach((s) => $(s).classList.toggle('hidden', s !== id));
  $('result').classList.add('hidden');
  if (id !== 'game') applyWorld(homeWorld);
  scrollTo(0, 0);
};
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
let ending = false, homeWorld = 'ocean', resonance = {}, shown = null, lastBoardKey = '';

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
  initScene();
  homeWorld = eng.world_of_day(Y, M, D);
  applyWorld(homeWorld);
  resonance = parseResonance(worldsTxt);
  $('sub').textContent = `Daily Kern — ${now.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}`;
  renderHome();
  $('friendsBtn').onclick = () => { const f = $('friends'); f.classList.toggle('hidden'); $('friendsBtn').setAttribute('aria-expanded', String(!f.classList.contains('hidden'))); };
  $('rAgain').onclick = () => $('result').classList.add('hidden');
  $('reopen').onclick = () => showResult();
  $('rHome').onclick = () => { $('result').classList.add('hidden'); $('quit').onclick(new Event('x')); };
  $('rNext').onclick = () => { $('result').classList.add('hidden'); session.start({ mode: session.cfg.mode, daily: false, day: [Y, M, D] }); };
  $('name').value = store.get('kern-name') || '';
  $('modeSeg').innerHTML = MODES.map((m) => `<button data-m="${m}" class="${m === pickMode ? 'on' : ''}">${cap(m)}</button>`).join('');
  $('modeSeg').className = 'seg';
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
  catch { $('homeErr').textContent = "Couldn't reach the relay. Check your connection. The daily still works offline."; }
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
  celebrate(word);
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


const ICONS = {
  wheel: '<svg class="ico" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="6" r="3.4"/><circle cx="25" cy="11" r="3.4"/><circle cx="25" cy="21" r="3.4"/><circle cx="16" cy="26" r="3.4"/><circle cx="7" cy="21" r="3.4"/><circle cx="7" cy="11" r="3.4"/><circle cx="16" cy="16" r="3.4"/></svg>',
  search: '<svg class="ico" viewBox="0 0 32 32" aria-hidden="true"><rect x="4" y="4" width="6" height="6" rx="1.5"/><rect x="13" y="4" width="6" height="6" rx="1.5"/><rect x="22" y="4" width="6" height="6" rx="1.5"/><rect x="4" y="13" width="6" height="6" rx="1.5"/><rect x="13" y="13" width="6" height="6" rx="1.5"/><rect x="22" y="13" width="6" height="6" rx="1.5"/><rect x="4" y="22" width="6" height="6" rx="1.5"/><rect x="13" y="22" width="6" height="6" rx="1.5"/><rect x="22" y="22" width="6" height="6" rx="1.5"/></svg>',
  chain: '<svg class="ico" viewBox="0 0 32 32" aria-hidden="true"><circle cx="8" cy="7" r="3.4"/><circle cx="24" cy="25" r="3.4"/><path d="M10 9.500c5 3.500 -3 9 3 11.500s8 .5 9 1"/></svg>',
};
const CHEV = '<svg class="chev" viewBox="0 0 18 18" aria-hidden="true"><path d="m6 3 6 6-6 6"/></svg>';
const MODE_BLURB = { wheel: 'Spell the crossword from the wheel', search: 'Find the hidden words', chain: 'Drag a path through touching tiles' };
function renderHome() {
  $('modeCards').innerHTML = MODES.map((m) => {
    const sv = store.get(`kern.${dayKey}.${m}`);
    const st = sv && sv.done ? `Finished · ${sv.final.toLocaleString()}` : sv && sv.found?.length ? `${sv.found.length} found so far` : MODE_BLURB[m];
    return `<button class="mode ${sv && sv.done ? 'done' : ''}" data-m="${m}" role="listitem">${ICONS[m]}<span class="nm">${cap(m)}<span class="st">${st}</span></span>${CHEV}</button>`;
  }).join('');
  $('modeCards').onclick = (e) => {
    const b = e.target.closest('.mode'); if (!b) return;
    netMode = false; selectSolo(b.dataset.m); show('game'); applyWorld(solo.board.world); render();
  };
  const chipBg = (id) => { applyChipVars(id); };
  $('worldChips').innerHTML = WORLD_IDS.map((id) => `<button class="chip ${id === homeWorld ? 'on' : ''}" data-w="${id}" style="background:${CHIPS[id]}">${worldName(id)}</button>`).join('');
  $('worldChips').onclick = (e) => { const w = e.target.dataset?.w; if (!w) return; homeWorld = w; applyWorld(w); [...$('worldChips').children].forEach((c) => c.classList.toggle('on', c.dataset.w === w)); };
}
function applyChipVars() {}
// Chip backgrounds are each world's mid tone (dark enough for white text).
const CHIPS = { ocean: '#0A4A63', sunset: '#7A2E52', forest: '#1E4032', desert: '#7A4545', library: '#3E3226', park: '#2F6A41', river: '#1F5F6B', printshop: '#2E2E35', autumn: '#6E3A32', halloween: '#43265E', harvest: '#5C3A2B', snowfall: '#1C3A5F', midnight: '#232345', winter: '#2E4257', spring: '#3F6E4D', easter: '#6B4F8C', summer: '#1F6E73', fourthofjuly: '#1B2A52' };

// ---- resonance: words a world especially likes (visual reaction only; never scoring) ----
function parseResonance(txt) {
  const out = {};
  try { for (const [w, body] of Object.entries(JSON.parse(txt))) out[w] = new Set(body.split('\n').filter((l) => l && l[0] !== '#').map((l) => l.replace(/\*/g, '').trim())); } catch {}
  return out;
}
function celebrate(word) {
  const c = cur(); if (!c) return;
  const w = c.board.world;
  const big = !!(resonance[w] && resonance[w].has(word));
  const r = $('board').getBoundingClientRect();
  react(big, r.left + r.width / 2, r.top + Math.min(r.height / 2, 200));
  if (big) $('msg').textContent += `  ·  the ${worldName(w).toLowerCase()} stirs`;
}

function fmtTime(s) { s = Math.floor(s); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }

function render() {
  const c = cur(); if (!c || !game()) return;
  const b = c.board, pts = earnedOf(c);
  const live = c.done ? c.final : score(pts, b.parPoints, b.parWords, c.elapsed());
  applyWorld(b.world);
  const lbl = c.label === dayKey ? 'Daily Kern' : c.label;
  $('gtitle').textContent = cap(c.mode);
  $('world').textContent = `${lbl} · ${worldName(b.world)}`;
  $('par').textContent = b.parPoints; $('pw').textContent = b.parWords;
  $('pts').textContent = pts; $('score').textContent = live.toLocaleString();
  const pct = Math.min(100, Math.round(Math.min(1, pts / Math.max(1, b.parPoints)) * 100));
  $('q').textContent = `${pct}%`;
  $('barFill').style.width = `${pct}%`; $('barA').setAttribute('aria-valuenow', pct);
  $('word').disabled = $('go').disabled = $('finish').disabled = c.done;
  $('reopen').classList.toggle('hidden', !c.done);
  $('finish').classList.toggle('hidden', c.done);
  if (c.done) $('msg').textContent = `Final score locked: ${c.final.toLocaleString()}.`;
  const key = JSON.stringify([c.mode, b.world, netMode, c.found.length, c.done, b.parPoints, c.mode === 'chain' ? b.chain.letters : '']);
  $('board').innerHTML = boardHTML(c);
  $('found').innerHTML = foundHTML(c);
  $('boardCard').classList.toggle('hidden', !netMode);
  if ($('soloTabs')) $('soloTabs').classList.toggle('hidden', netMode);
  let sbHTML = '';
  if (netMode) {
    const st = session.standings();
    sbHTML = st.map((r, i) => {
      const p = peers.get(r.id);
      const nm = p ? p.name : `Player ${r.id}`;
      return `<li class="${r.id === meId ? 'me' : ''} ${i === 0 && r.score > 0 ? 'lead' : ''}"><span class="nm">${r.done ? i + 1 + '. ' : ''}${esc(nm)}${r.id === meId ? ' (you)' : ''}</span>` +
             `<span class="pt">${r.pts} pts · ${r.n} words${r.done ? '' : ' · playing'}</span><b>${r.score.toLocaleString()}</b></li>`;
    }).join('');
    $('sb').innerHTML = sbHTML;
    const everyone = [...peers.keys()].every((id) => session.prog[id]?.done);
    const canNext = session.isHost && c.done && everyone;
    $('again').classList.toggle('hidden', !canNext);
    $('note').textContent = ws && ws.readyState === 1 ? 'Same puzzle, same par, everyone.' : 'Disconnected from the lobby. Your score is kept.';
  } else {
    $('note').textContent = 'Same puzzle, same par, everywhere. Works offline.';
    soloTabs();
  }
  if (c.done) { const k = `${c.mode}|${b.world}|${netMode}|${session?.round}`; if (shown !== k) { shown = k; showResult(sbHTML); } else if (!$('result').classList.contains('hidden')) fillResult(sbHTML); }
  else shown = null;
  if (!netMode) renderHomeSoon();
}
let homeTimer = 0;
function renderHomeSoon() { clearTimeout(homeTimer); homeTimer = setTimeout(renderHome, 0); }

function fillResult(sbHTML) {
  const c = cur(); if (!c) return;
  const b = c.board, pts = earnedOf(c);
  const pct = Math.round(Math.min(1, pts / Math.max(1, b.parPoints)) * 100);
  $('rscore').textContent = (c.final ?? 0).toLocaleString();
  const badge = $('rbadge');
  if (c.mode === 'chain') { badge.textContent = pts >= b.parPoints ? 'Par reached!' : 'Short of par'; badge.className = 'parbadge' + (pts >= b.parPoints ? '' : ' short'); }
  else { badge.textContent = ''; }
  $('rline').textContent = `${pct}% of par · ${c.found.length} ${c.found.length === 1 ? 'word' : 'words'}`;
  $('rtime').textContent = fmtTime(c.elapsed());
  $('rpar').textContent = `${pts} / ${b.parPoints}`;
  const bestKey = `kern.best.${c.mode}`;
  const prev = store.get(bestKey);
  const best = Math.max(prev || 0, c.final || 0);
  if (c.final && best !== prev) store.set(bestKey, best);
  $('rbest').textContent = best ? best.toLocaleString() : '–';
  $('rsb').innerHTML = sbHTML || '';
  $('rNext').classList.toggle('hidden', !(netMode && session.isHost));
  $('rAgain').textContent = 'Review board';
  $('rHome').textContent = netMode ? 'Lobby' : 'Home';
}
function showResult(sbHTML) {
  if (sbHTML === undefined) sbHTML = netMode ? $('sb').innerHTML : '';
  fillResult(sbHTML);
  $('result').classList.remove('hidden');
  $('rAgain').focus({ preventScroll: true });
}
function soloTabs() {
  let t = $('soloTabs');
  if (!t) {
    t = document.createElement('div'); t.id = 'soloTabs'; t.className = 'seg';
    $('boardCardTop').parentNode.insertBefore(t, $('boardCardTop'));
    t.onclick = (e) => { const m = e.target.dataset?.m; if (m) { soloPause(); selectSolo(m); render(); } };
  }
  t.innerHTML = MODES.map((m) => `<button data-m="${m}" class="${m === solo.mode ? 'on' : ''}">${cap(m)}</button>`).join('');
}

function boardHTML(c) {
  const found = c.found;
  if (c.mode === 'wheel') {
    const w = c.board.wheel;
    w.cols = Number(w.cols) | 0; w.rows = Number(w.rows) | 0; // numeric-only: these land in style attributes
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
      const cls = cell.found ? 'show' : s ? 'start' : 'hole';
      g += `<div class="t ${cls}">${cell.found || s ? esc(cell.ch) : ''}</div>`;
    }
    const letters = [...w.wheelLetters];
    const n = letters.length;
    const ring = letters.map((ch, i) => {
      const a = (i / n) * 2 * Math.PI - Math.PI / 2;
      return `<button class="t" type="button" data-ch="${esc(ch)}" style="left:${50 + 39 * Math.cos(a)}%;top:${50 + 39 * Math.sin(a)}%" aria-label="Letter ${esc(ch)}">${esc(ch)}</button>`;
    }).join('');
    const colsMax = Math.min(w.cols * 52, 440);
    return `<div class="grid" style="--n:${w.cols};grid-template-columns:repeat(${w.cols},1fr);max-width:${colsMax}px">${g}</div><div class="ring" id="ring">${ring}</div>`;
  }
  if (c.mode === 'search') {
    const s = c.board.search, hit = new Set();
    s.size = Number(s.size) | 0; // numeric-only: lands in a style attribute
    for (const p of s.placements) if (found.includes(p.word))
      for (let i = 0; i < p.word.length; i++) hit.add((p.row + p.dr * i) * s.size + p.col + p.dc * i);
    const g = [...s.letters].map((ch, i) => `<div class="t ${hit.has(i) ? 'hit' : ''}">${esc(ch)}</div>`).join('');
    return `<div class="grid" style="--n:${s.size};grid-template-columns:repeat(${s.size},1fr);max-width:${Math.min(s.size * 56, 460)}px">${g}</div>`;
  }
  const ch = c.board.chain;
  ch.size = Number(ch.size) | 0; // numeric-only: lands in a style attribute
  const g = [...ch.letters].map((l) => `<div class="t">${esc(l)}</div>`).join('');
  return `<div class="chain" style="grid-template-columns:repeat(${ch.size},1fr)">${g}</div><p class="hint">Any path through touching tiles, 3+ letters.</p>`;
}
function foundHTML(c) {
  if (c.mode === 'search') return c.board.search.placements.map((p) => { const f = c.found.includes(p.word); return `<span class="${f ? 'f s' : ''}">${esc(p.word)}</span>`; }).join('');
  return c.found.map((w) => `<span class="f sm">${esc(w)}<em>${points_for_length(w.length)}</em></span>`).join('');
}

// Tapping a wheel letter types it (handy on a phone; the word box still takes the keyboard).
document.addEventListener('click', (e) => {
  const b = e.target.closest('#ring .t'); if (!b) return;
  const i = $('word'); if (i.disabled) return;
  i.value += b.dataset.ch.toLowerCase();
});

start().catch((e) => { $('sub').textContent = 'Failed to load: ' + e; });
