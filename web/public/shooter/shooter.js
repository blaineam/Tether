import { mountRename } from '/name-edit.js';
// Pinline & Ridgeshot web client: a clean 2D scope view over the deterministic core (WASM).
// The sim is the star: sway, wind, drop and holdover marks all come from shooter-core.
import init, * as w from './wasm/shooter_wasm.js';
import { ShooterGame, ScriptRecorder, quant } from './engine.js';

const $ = (id) => document.getElementById(id);
const MODES = {
  pinline: [['olympic', 'Olympic target'], ['animalsOnly', '3D animals']],
  ridgeshot: [['olympic', 'Olympic target'], ['animalsOnly', '3D animals'], ['steelOnly', 'Steel plates'], ['bottleBlast', 'Bottle blast']],
};
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };

let ws = null, G = null, code = null, DT = 1 / 60;
let live = null, rec = null, ctl = null, shotShow = null, lastShotKey = '', frameN = 0;
let aimWant = { x: 0, y: 0 }, pointerDown = false, last = { x: 0, y: 0 }, accum = 0, prev = 0, stepN = 0, sample = { x: 0, y: 0 };
let station = null, marks = null, ctxKey = '';

const THEME = {
  pinline: { word: 'PINLINE', tag: 'TAP · HOLD · RELEASE', icon: 'assets/pinline-icon.png', swim: 'Drawing', how: 'Tap and hold to draw, drag to settle the pin on the target (the bow sways and tires), release to loose. Your opponent\'s browser re-simulates every arrow from your input recording, so scores can\'t be forged.' },
  ridgeshot: { word: 'RIDGESHOT', tag: 'TAP · HOLD · BREAK', icon: 'assets/ridgeshot-icon.png', swim: 'Settling', how: 'Press and hold to settle the reticle, drag to hold on the target (the rifle drifts and tires), lift to break the shot. Your opponent\'s browser re-simulates every round from your input recording, so scores can\'t be forged.' },
};
function applyTheme(g) {
  const t = THEME[g] || THEME.pinline; document.body.dataset.game = g;
  $('word').textContent = t.word; $('tagtxt').textContent = t.tag; $('icon').src = t.icon; $('howto').textContent = t.how;
  document.title = `${g === 'pinline' ? 'Pinline' : 'Ridgeshot'} · Play`;
}
// Mirror a hidden <select> as accessible radio buttons.
function seg(sel, host) {
  host.innerHTML = [...sel.options].map((o) => { const [a, b] = o.textContent.split(' · '); const on = o.value === sel.value;
    return `<button type="button" role="radio" aria-checked="${on}" data-v="${o.value}"><b>${a}</b>${b && host.id !== 'modeseg' ? `<small>${b}</small>` : ''}</button>`; }).join('');
  host.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; sel.value = b.dataset.v; sel.dispatchEvent(new Event('change')); };
}
function fillModes() {
  const g = $('game').value; $('mode').innerHTML = MODES[g].map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
  seg($('mode'), $('modeseg'));
}
$('game').onchange = () => { applyTheme($('game').value); fillModes(); seg($('game'), $('gameseg')); };
$('mode').onchange = () => seg($('mode'), $('modeseg'));
$('format').onchange = () => seg($('format'), $('fmtseg'));
fillModes(); seg($('game'), $('gameseg')); seg($('format'), $('fmtseg'));
{ const pg = new URL(location.href).searchParams.get('g'); if (pg && THEME[pg]) { $('game').value = pg; $('game').onchange(); } else applyTheme('pinline'); }
$('name').value = store.get('shooter.name') || '';
const myName = () => { const n = ($('name').value || 'Player').trim().slice(0, 16); store.set('shooter.name', n); return n; };
const show = (id) => { document.body.classList.toggle('playing', id === 'play'); for (const s of ['home', 'lobby', 'play']) $(s).classList.toggle('hidden', s !== id); if (id === 'play') resize(); };
const btns = ['host', 'solo', 'join'].map($); btns.forEach((b) => (b.disabled = true));

function mkGame(isHost, send) {
  G = new ShooterGame(w, { isHost, name: myName(), send, onChange: onChange });
  return G;
}

// ---------- networking ----------
async function connect(c, isHost) {
  code = c; show('lobby'); $('lcode').textContent = c;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws/${c}`);
  mkGame(isHost, (o) => ws.readyState === 1 && ws.send(JSON.stringify({ t: 'msg', data: o })));
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.t === 'welcome') {
      G.isHost = m.id === m.host; G.mySlot = G.isHost ? 'one' : 'two'; names = new Map(m.peers.map((p) => [p.id, p.name])); meId = m.id;
      ws.send(JSON.stringify({ t: 'name', name: myName() }));
      roster(m.peers?.length ?? 1, G.isHost); if (!G.isHost) G.sayHello();
      mountRename($('roster'), renameSelf, myName());
    }
    else if (m.t === 'join') { names.set(m.peer.id, m.peer.name); roster(2, G.isHost); }
    else if (m.t === 'rename') { names.set(m.id, m.name); roster(names.size, G.isHost); }
    else if (m.t === 'leave') { G.isHost = m.host === undefined ? G.isHost : G.isHost; $('roster').textContent = 'Opponent left.'; }
    else if (m.t === 'msg') G.receive(m.data);
  };
  ws.onclose = () => { if (!$('lobby').classList.contains('hidden')) $('roster').textContent = 'Disconnected.'; };
}
let names = new Map(), meId = -1;
function renameSelf(n) {
  $('name').value = n; store.set('shooter.name', n); G.name = n;
  ws.send(JSON.stringify({ t: 'name', name: n }));
  names.set(meId, n);
  if (!G.isHost) G.sayHello();
  roster(names.size, G.isHost);
}
function roster(n, host) {
  const opp = [...names.entries()].filter(([id]) => id !== meId).map(([, nm]) => nm)[0];
  $('roster').textContent = n >= 2 ? `${opp || 'Opponent'} connected.` : 'Waiting for an opponent…';
  $('start').classList.toggle('hidden', !(host && n >= 2));
}
$('host').onclick = async () => { try { const r = await (await fetch('/api/new')).json(); connect(r.code, true); } catch { $('offline').classList.remove('hidden'); } };
$('join').onclick = () => { const c = $('code').value.trim().toUpperCase(); if (c) connect(c, false); };
$('share').onclick = () => { navigator.clipboard?.writeText(`${location.origin}${location.pathname}?c=${code}&g=${G?.game || $('game').value}`); $('share').textContent = 'Copied'; };
$('start').onclick = () => G.hostStart({ game: $('game').value, format: $('format').value, mode: $('mode').value });
$('solo').onclick = () => { mkGame(true, () => {}); G.hostStart({ game: $('game').value, format: $('format').value, mode: $('mode').value, solo: true }); };
$('again').onclick = () => { const o = G.opts || { game: G.game, format: G.view.format, mode: G.view.targetMode }; G.hostStart({ ...o, solo: G.solo }); };
$('home2').onclick = () => { try { ws?.close(); } catch {} ws = null; G = null; live = null; $('final').classList.add('hidden'); applyTheme($('game').value); show('home'); };
const q = new URL(location.href).searchParams.get('c');
if (q) $('code').value = q.toUpperCase();

// ---------- match state -> UI ----------
function onChange(g) {
  const v = g.view; if (!v) return;
  show('play'); if (document.body.dataset.game !== g.game) applyTheme(g.game);
  $('n1').textContent = v.player1.displayName; $('n2').textContent = v.player2.displayName;
  $('s1').textContent = v.scoreOne; $('s2').textContent = v.scoreTwo;
  $('p1').classList.toggle('turn', g.inProgress && v.currentShooter === 'one');
  $('p2').classList.toggle('turn', g.inProgress && v.currentShooter === 'two');
  $('mid').innerHTML = `END ${Math.min(v.endIndex + 1, v.format ? endsOf(v.format) : 1)}/${v.format ? endsOf(v.format) : 1}<br>${g.game === 'pinline' ? 'Arrow' : 'Shot'} ${v.arrowIndex + 1}/${v.shotsPerEnd}`;
  dots(v);
  const key = v.shotsOne.length + ':' + v.shotsTwo.length + ':' + v.rangeSeed + v.id;
  if (key !== ctxKey) { ctxKey = key; newTurn(); }
  if (g.lastShot && g.lastShot !== shotShow?.shot) shotShow = { shot: g.lastShot, until: performance.now() + 2600, station: g.lastShot.station };
  if (g.error) setStatus(`<b style="color:var(--bad)">${esc(g.error)}</b>`);
  const done = !g.inProgress;
  $('again').classList.toggle('hidden', !(done && g.isHost)); $('home2').classList.toggle('hidden', !done);
  for (const id of ['stage', 'status', 'dots']) $(id).classList.toggle('hidden', done);
  if (done) { renderFinal(v); $('mid').textContent = 'FINAL'; } else $('final').classList.add('hidden');
}
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function renderFinal(v) {
  const pin = G.game === 'pinline', tie = v.outcome === 'tiedAwaitingShootOff';
  const solo = G.solo;
  const win = solo ? (pin ? 'Quiver empty' : 'Round complete') : tie ? (pin ? 'Dead heat' : 'Dead even') : esc(v.outcome === 'player1Won' ? v.player1.displayName : v.player2.displayName) + (pin ? ' takes it' : ' wins');
  const per = v.shotsPerEnd, ends = endsOf(v.format);
  let rows = '';
  for (let e = 0; e < ends; e++) {
    const sum = (a) => a.slice(e * per, e * per + per); const t = (a) => sum(a).reduce((x, y) => x + y.score, 0);
    if (!sum(v.shotsOne).length && !sum(v.shotsTwo).length) break;
    rows += `<tr><td>End ${e + 1}</td><td>${sum(v.shotsOne).map((x) => x.score).join(' ')}</td><td>${t(v.shotsOne)}</td>${solo ? '' : `<td>${sum(v.shotsTwo).map((x) => x.score).join(' ')}</td><td>${t(v.shotsTwo)}</td>`}</tr>`;
  }
  const w1 = v.outcome === 'player1Won', w2 = v.outcome === 'player2Won';
  const big = solo ? `<div class="big"><span><b class="win">${v.scoreOne}</b> points</span></div>` : `<div class="big"><span>${esc(v.player1.displayName)} <b class="${w1 ? 'win' : ''}">${v.scoreOne}</b></span><span aria-hidden="true">–</span><span><b class="${w2 ? 'win' : ''}">${v.scoreTwo}</b> ${esc(v.player2.displayName)}</span></div>`;
  $('final').innerHTML = `<h2>${win}</h2>${big}` + `<table><thead><tr><th scope="col">${pin ? 'Arrows' : 'Rounds'}</th><th scope="col" colspan="2">${esc(v.player1.displayName)}</th>${solo ? '' : `<th scope="col" colspan="2">${esc(v.player2.displayName)}</th>`}</tr></thead><tbody>${rows}<tr class="tot"><td>Total</td><td></td><td>${v.scoreOne}</td>${solo ? '' : `<td></td><td>${v.scoreTwo}</td>`}</tr></tbody></table>`;
  $('final').classList.remove('hidden');
}
const endsOf = (f) => ({ quickfire: 3, classic: 6, tournament: 10 })[f];
function dots(v) {
  const per = v.shotsPerEnd, e = Math.min(v.endIndex, endsOf(v.format) - 1), from = e * per;
  const row = (shots) => Array.from({ length: per }, (_, i) => shots[from + i] ? `<i class="s">${shots[from + i].score}</i>` : '<i>·</i>').join('');
  $('dots').innerHTML = `<div class="dots" role="img" aria-label="This end. ${esc(v.player1.displayName)} ${v.scoreOne}, ${esc(v.player2.displayName)} ${v.scoreTwo}">${row(v.shotsOne)}</div><div class="dots">${row(v.shotsTwo)}</div>`;
}
function setStatus(h) { $('status').innerHTML = h; }
function newTurn() {
  live = null; rec = null; pointerDown = false;
  if (!G.inProgress) {
    const v = G.view; const win = v.outcome === 'tiedAwaitingShootOff' ? 'Tie game' : (v.outcome === 'player1Won' ? v.player1.displayName : v.player2.displayName) + ' wins';
    setStatus(`<b>${esc(win)}</b>`); station = null; return;
  }
  station = G.station(); marks = G.marks();
  ctl = null; aimWant = { x: 0, y: 0 }; sample = { x: 0, y: 0 };
  setStatus(G.myTurn ? (G.game === 'pinline' ? `<b>Your arrow</b><br><span class="dim">Hold to draw, drag the target onto your pin, release to loose.</span>` : `<b>Your shot</b><br><span class="dim">Hold to settle, drag the target onto the crosshair, lift to break.</span>`)
                     : `<b>${G.turnSlot === 'one' ? G.view.player1.displayName : G.view.player2.displayName} is shooting…</b>`);
}

// ---------- input ----------
const cv = $('cv'), g2 = cv.getContext('2d');
function geometry(st = station) {
  const R = Math.min(cv.width, cv.height) / 2 - 6, cx = cv.width / 2, cy = cv.height / 2;
  const d = st?.distanceMeters ?? 30;
  const half = G?.game === 'ridgeshot' ? 0.04 * d : 0.9;
  return { R, cx, cy, ppm: R / half, half };
}
cv.addEventListener('pointerdown', (e) => {
  if (!G || !G.myTurn || !station || live || shotShow && performance.now() < shotShow.until) return;
  try { cv.setPointerCapture(e.pointerId); } catch {} pointerDown = true; last = { x: e.clientX, y: e.clientY };
  live = new w.Shooter(G.game, JSON.stringify(station), G.view.endIndex, G.view.arrowIndex, G.shotSeed());
  rec = new ScriptRecorder(); aimWant = { x: 0, y: 0 }; sample = { x: 0, y: 0 }; stepN = 0; accum = 0; prev = performance.now();
  ctl = { begin: true, release: false };
});
cv.addEventListener('pointermove', (e) => {
  if (!pointerDown) return;
  const sc = cv.width / cv.getBoundingClientRect().width, { ppm } = geometry();
  aimWant.x += (e.clientX - last.x) * sc / ppm; aimWant.y -= (e.clientY - last.y) * sc / ppm; last = { x: e.clientX, y: e.clientY };
});
const up = () => { if (pointerDown && ctl) ctl.release = true; pointerDown = false; };
cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
addEventListener('keydown', (e) => { if (e.code === 'Space' && !e.repeat && G?.myTurn && !live && station) { e.preventDefault(); cv.dispatchEvent(new PointerEvent('pointerdown', { clientX: 0, clientY: 0, pointerId: 1 })); } });
addEventListener('keyup', (e) => { if (e.code === 'Space') up(); });

function stepLive() {
  // 20 Hz aim sampling keeps recorded scripts small (<10 KB for a full overheld shot).
  if (stepN % 3 === 0) sample = { x: quant(aimWant.x), y: quant(aimWant.y) };
  let action = 0;
  if (ctl?.begin) { action = 1; ctl.begin = false; }
  else if (ctl?.release && ['holding', 'overheld'].includes(JSON.parse(live.view_json()).stage)) { action = 2; ctl.release = false; }
  else if (ctl?.release) { action = 2; ctl.release = false; }
  rec.push(sample.x, sample.y, action, 0);
  const fired = live.step(sample.x, sample.y, action, 0);
  stepN++;
  const stage = JSON.parse(live.view_json()).stage;
  if (fired) {
    const script = rec.segs, shotJson = live.shot_json(), L0 = live;
    live = null; rec = null; L0.free();
    const shot = G.commitLocal(script, shotJson);
    if (shot) setStatus(`<b>${shot.score > 0 ? shot.score + ' points' : 'Miss'}</b>`);
  } else if (stage === 'idle') { live.free(); live = null; rec = null; ctl = null; } // lifted before the hold: no shot
}

// ---------- drawing ----------
const SKY = { sunrise: ['#f2a07b', '#fbd7b0'], noon: ['#5aa9e6', '#cfe8fb'], sunset: ['#c8587a', '#f1a074'], night: ['#0b1230', '#26325e'] };
const GROUND = { alpineMeadow: '#6f9a63', desertCanyon: '#b88a62', forestClearing: '#3f6b45', coastalBluff: '#6a8796' };
function resize() { const r = $('stage').getBoundingClientRect(); const dpr = Math.min(devicePixelRatio || 1, 2); cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr); }
addEventListener('resize', resize);

function ring(x, y, r, fill, stroke) { g2.beginPath(); g2.arc(x, y, Math.max(r, 0.5), 0, 6.2832); if (fill) { g2.fillStyle = fill; g2.fill(); } if (stroke) { g2.strokeStyle = stroke; g2.stroke(); } }
function drawTarget(x, y, ppm, kind) {
  const m = (v) => v * ppm;
  if (kind === 'olympic') {
    const cols = ['#f5f5f5', '#f5f5f5', '#222', '#222', '#2a7fd1', '#2a7fd1', '#d9304a', '#d9304a', '#34a853', '#34a853'];
    for (let i = 9; i >= 0; i--) ring(x, y, m(0.061 * (i + 1)), cols[i], 'rgba(0,0,0,.35)');
  } else if (kind === 'steelPlate') { ring(x, y, m(0.15), '#4b5058', '#222'); ring(x, y, m(0.10), null, 'rgba(255,255,255,.25)'); ring(x, y, m(0.05), null, 'rgba(255,255,255,.35)'); }
  else if (kind.startsWith('bottle')) { const r = { bottleSmall: 0.035, bottleMedium: 0.05, bottleLarge: 0.07 }[kind]; g2.fillStyle = '#2f8f5b'; g2.fillRect(x - m(r), y - m(r * 2.6), m(r * 2), m(r * 5.2)); ring(x, y, m(r), 'rgba(255,255,255,.25)', '#0a3'); }
  else { // 3D animal: body silhouette + vital zone rings
    const kz = { foamWhitetail: .275, foamElk: .4, foamTurkey: .16, foamBoar: .3 }[kind];
    g2.save(); g2.translate(x, y); g2.fillStyle = '#6b5a47'; g2.beginPath(); g2.ellipse(0, 0, m(kz * 2.4), m(kz * 1.5), 0, 0, 6.2832); g2.fill(); g2.restore();
    ring(x, y, m(kz), 'rgba(255,255,255,.18)', '#fff'); ring(x, y, m(kz * .55), null, 'rgba(255,255,255,.7)'); ring(x, y, m(kz * .22), null, '#fff'); ring(x, y, m(kz * .10), '#d9304a', null);
  }
}
function drawScene(L, tx, ty, ppm, st) {
  const sky = SKY[st.timeOfDay] || SKY.noon;
  const grd = g2.createLinearGradient(0, L.cy - L.R, 0, L.cy + L.R); grd.addColorStop(0, sky[0]); grd.addColorStop(0.55, sky[1]); grd.addColorStop(0.55, GROUND[st.sceneTheme] || '#555'); grd.addColorStop(1, '#222');
  g2.fillStyle = grd; g2.fillRect(L.cx - L.R, L.cy - L.R, L.R * 2, L.R * 2);
  if (st.weather !== 'clear') { g2.fillStyle = st.weather === 'snow' ? 'rgba(255,255,255,.8)' : 'rgba(180,200,255,.5)'; for (let i = 0; i < 70; i++) { const px = (i * 97 + frameN * (st.weather === 'snow' ? 1 : 3)) % (L.R * 2), py = (i * 53 + frameN * (st.weather === 'snow' ? 2 : 12)) % (L.R * 2); g2.fillRect(L.cx - L.R + px, L.cy - L.R + py, st.weather === 'snow' ? 3 : 1.5, st.weather === 'snow' ? 3 : 9); } }
  drawTarget(tx, ty, ppm, st.target);
}
const PIN = ['#5dff6a', '#3de0e6', '#ff7a45', '#ff4a4a', '#4d8bff']; // 20 green, 30 cyan, 40 coral, 50 red, 60 blue (the app's pin colours, minus its yellow)
const CREAM = '#f0ebdd', RED = '#ff3b4e';
const isPin = () => G?.game === 'pinline';
function nearestMark(st) {
  const here = st.distanceMeters / 0.9144; let best = null;
  for (const m of marks.marks) if (!best || Math.abs(m.yards - here) < Math.abs(best.yards - here)) best = m;
  return best;
}
function lblStroke(txt, x, y, fill = '#fff') { g2.lineWidth = 3; g2.strokeStyle = 'rgba(0,0,0,.75)'; g2.strokeText(txt, x, y); g2.fillStyle = fill; g2.fillText(txt, x, y); }
function drawReticle(L, st) {
  const best = nearestMark(st);
  if (isPin()) { // five-pin compound sight inside a peep: coloured fluorescent pins, active pin ringed
    g2.save(); const vg = g2.createRadialGradient(L.cx, L.cy, L.R * 0.62, L.cx, L.cy, L.R * 1.42); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,.6)');
    g2.fillStyle = vg; g2.fillRect(L.cx - L.R, L.cy - L.R, L.R * 2, L.R * 2); g2.restore();
    g2.strokeStyle = 'rgba(20,28,40,.8)'; g2.lineWidth = 2; g2.beginPath(); g2.moveTo(L.cx, L.cy - L.R); g2.lineTo(L.cx, L.cy + L.R); g2.stroke();
    g2.font = `700 ${Math.round(L.R / 15)}px system-ui`; g2.textBaseline = 'middle';
    const sorted = [...marks.marks].sort((a, b) => a.yards - b.yards);
    for (const m of marks.marks) { const y = L.cy - m.dy * L.ppm; if (Math.abs(y - L.cy) > L.R - 10) continue;
      const c = PIN[Math.min(sorted.indexOf(m), PIN.length - 1)], hot = m === best, r = L.R / (hot ? 38 : 52);
      if (hot) { g2.shadowColor = c; g2.shadowBlur = 16; }
      ring(L.cx, y, r, c, 'rgba(0,0,0,.6)'); g2.shadowBlur = 0;
      if (hot) ring(L.cx, y, r * 2, null, c);
      g2.textAlign = 'left'; lblStroke(String(m.yards), L.cx + r * 2.6, y, hot ? '#fff' : 'rgba(255,255,255,.8)'); }
    // tick scale along the horizontal axis (10 cm) in peep green
    const step = 0.1 * L.ppm; g2.fillStyle = 'rgba(139,230,107,.75)';
    for (let i = 1; i * step < L.R * 0.8; i++) for (const s of [-1, 1]) g2.fillRect(L.cx + s * i * step - 1, L.cy - (i % 5 ? 3 : 6), 2, i % 5 ? 6 : 12);
  } else { // second-focal-plane glass: heavy posts, mil-dots, illuminated centre, hashes labelled in yards
    const t = Math.max(4, L.R / 28), n = 1.5, inner = L.R * 0.34; g2.fillStyle = 'rgba(0,0,0,.9)';
    g2.fillRect(L.cx - L.R, L.cy - t / 2, L.R - inner, t); g2.fillRect(L.cx + inner, L.cy - t / 2, L.R - inner, t);
    g2.fillRect(L.cx - t / 2, L.cy - L.R, t, L.R - inner); g2.fillRect(L.cx - t / 2, L.cy + inner, t, L.R - inner);
    g2.fillRect(L.cx - inner, L.cy - n / 2, inner * 2, n); g2.fillRect(L.cx - n / 2, L.cy - inner, n, inner * 2);
    const step = (st.distanceMeters / 1000) * L.ppm; // 1 mil
    for (let i = 1; i * step < inner - 4; i++) for (const s of [-1, 1]) { ring(L.cx + s * i * step, L.cy, 2.4, '#000'); ring(L.cx, L.cy + s * i * step, 2.4, '#000'); }
    g2.font = `700 ${Math.round(L.R / 17)}px system-ui`; g2.textBaseline = 'middle'; g2.textAlign = 'left';
    let lastY = -1e9; const fh = L.R / 9;
    for (const m of [...marks.marks].sort((p, q) => q.dy - p.dy)) { const y = L.cy - m.dy * L.ppm, hot = m === best; if (Math.abs(y - L.cy) > L.R - 8) continue;
      g2.fillStyle = hot ? RED : '#000'; g2.fillRect(L.cx - (hot ? 20 : 12), y - 1.2, hot ? 40 : 24, 2.4);
      if (hot || y - lastY > fh) { lblStroke(String(m.yards), L.cx + 26, y, hot ? '#fff' : CREAM); lastY = y; } }
    g2.shadowColor = RED; g2.shadowBlur = 10; ring(L.cx, L.cy, 2.8, RED); g2.shadowBlur = 0;
  }
}
const tName = (k) => k === 'olympic' ? 'Olympic 10-ring' : k === 'steelPlate' ? 'Steel plate' : /^bottle/.test(k) ? 'Bottle' : String(k || 'Target').replace(/^foam/, '').replace(/([A-Z])/g, ' $1').trim() + ' (3D)';
function plate(x, y, w, h) { g2.fillStyle = isPin() ? 'rgba(10,16,40,.62)' : 'rgba(0,0,0,.62)'; g2.beginPath(); g2.roundRect(x, y, w, h, 12); g2.fill(); g2.strokeStyle = 'rgba(255,255,255,.2)'; g2.lineWidth = 1; g2.stroke(); }
function drawHud(L, v, st) {
  const fs = Math.round(L.R / 11), lat = st.wind.speedMetersPerSecond * Math.sin(st.wind.headingRadians), mph = Math.abs(lat) * 2.23694;
  const pad = L.R * 0.06, bw = L.R * 0.62, bh = L.R * 0.3, by = L.cy + L.R - bh - pad * (isPin() ? 2.4 : 3.6);
  const bx1 = L.cx - L.R + pad * (isPin() ? 1 : 5), bx2 = L.cx + L.R - bw - pad * (isPin() ? 1 : 5);
  // range plate
  plate(bx1, by, bw, bh); g2.textBaseline = 'alphabetic'; g2.textAlign = 'left';
  g2.fillStyle = '#fff'; g2.font = `800 ${fs * 1.5}px system-ui`; g2.fillText(`${Math.round(st.distanceMeters / 0.9144)} yd`, bx1 + 12, by + bh * 0.58);
  g2.fillStyle = '#d3d9ea'; g2.font = `600 ${Math.round(fs * 0.62)}px system-ui`;
  g2.fillText(tName(st.target), bx1 + 12, by + bh * 0.86);
  // wind plate: flag (Pinline) or arrow readout (Ridgeshot)
  plate(bx2, by, bw, bh); const wc = bx2 + bw * 0.28, wy = by + bh * 0.5, dir = lat >= 0 ? 1 : -1, ln = Math.min(bw * 0.26, 6 + mph * 2.2);
  g2.strokeStyle = '#e9edf8'; g2.fillStyle = isPin() ? '#ff8a6b' : '#e5a58c'; g2.lineWidth = 2;
  if (isPin()) { g2.beginPath(); g2.moveTo(wc, wy + bh * 0.32); g2.lineTo(wc, wy - bh * 0.32); g2.stroke();
    if (mph < 0.5) { g2.beginPath(); g2.moveTo(wc, wy - bh * 0.32); g2.lineTo(wc, wy - bh * 0.05); g2.lineTo(wc + 3, wy - bh * 0.05); g2.fill(); } // limp
    else { g2.beginPath(); g2.moveTo(wc, wy - bh * 0.32); g2.lineTo(wc + dir * ln, wy - bh * 0.2 + Math.sin(frameN / 6) * 2); g2.lineTo(wc, wy - bh * 0.06); g2.closePath(); g2.fill(); } }
  else { g2.strokeStyle = CREAM; g2.beginPath(); if (mph < 0.5) { g2.arc(wc, wy, 5, 0, 6.2832); } else { g2.moveTo(wc - dir * ln, wy); g2.lineTo(wc + dir * ln, wy); g2.moveTo(wc + dir * (ln - 7), wy - 6); g2.lineTo(wc + dir * ln, wy); g2.lineTo(wc + dir * (ln - 7), wy + 6); } g2.stroke(); }
  g2.fillStyle = '#fff'; g2.font = `800 ${fs * 1.3}px system-ui`; g2.fillText(mph < 0.5 ? '0.0' : mph.toFixed(1), bx2 + bw * 0.5, by + bh * 0.52);
  g2.fillStyle = '#d3d9ea'; g2.font = `700 ${Math.round(fs * 0.55)}px system-ui`; g2.fillText(mph < 0.5 ? 'CALM' : (lat > 0 ? 'WIND → MPH' : 'WIND ← MPH'), bx2 + bw * 0.5, by + bh * 0.84);
  if (v) { // hold meter: raise → hold → overheld (green → coral → red), like the app's bar
    const over = marks.holdToOver, f = v.stage === 'raising' ? v.power : Math.min(1, v.hold / over);
    const mw = L.R * 1.0, mh = Math.max(16, L.R / 10), mx = L.cx - mw / 2, my = by - mh - pad;
    g2.fillStyle = 'rgba(0,0,0,.65)'; g2.beginPath(); g2.roundRect(mx, my, mw, mh, mh / 2); g2.fill();
    const col = v.stage === 'overheld' ? '#ff4d6d' : f > 0.7 ? '#ff7a45' : '#3fd07c';
    g2.fillStyle = col; g2.beginPath(); g2.roundRect(mx + 2, my + 2, Math.max(mh - 4, (mw - 4) * f), mh - 4, (mh - 4) / 2); g2.fill();
    g2.fillStyle = '#fff'; g2.textAlign = 'center'; g2.textBaseline = 'middle'; g2.font = `800 ${Math.round(mh * 0.62)}px system-ui`;
    g2.strokeStyle = 'rgba(0,0,0,.6)'; g2.lineWidth = 3; const lab = v.stage === 'raising' ? (isPin() ? 'Drawing…' : 'Settling…') : v.stage === 'overheld' ? 'Tired — fire!' : `Holding · ${v.hold.toFixed(1)}s`;
    g2.strokeText(lab, L.cx, my + mh / 2 + 1); g2.fillText(lab, L.cx, my + mh / 2 + 1); g2.textAlign = 'left';
  }
}
const TONE = {
  pinline: (s) => s >= 10 ? 'Dead centre. Pin on.' : s >= 8 ? 'Clean release.' : s >= 5 ? 'Drifted on the loose.' : s > 0 ? 'Caught the edge.' : 'Missed. The wind took it.',
  ridgeshot: (s) => s >= 10 ? 'Center hold. Impact confirmed.' : s >= 8 ? 'Solid hit.' : s >= 5 ? 'Hit. Mind the drift.' : s > 0 ? 'Edge hit. Re-read the wind.' : 'Miss. Check holdover and wind.',
};
let cardKey = null;
function syncCard(showing) {
  const c = $('shotcard'); if (!showing) { c.classList.add('hidden'); cardKey = null; return; }
  if (cardKey === showing) return; cardKey = showing;
  $('shotscore').textContent = showing.score ? String(showing.score) : 'MISS'; $('shotline').textContent = Object.hasOwn(TONE, G.game) ? TONE[G.game](showing.score) : '';
  c.classList.toggle('miss', !showing.score); c.classList.remove('hidden');
}
function frame(now) {
  requestAnimationFrame(frame); frameN++;
  g2.setTransform(1, 0, 0, 1, 0, 0); g2.clearRect(0, 0, cv.width, cv.height); g2.fillStyle = '#05070a'; g2.fillRect(0, 0, cv.width, cv.height);
  const showing = shotShow && now < shotShow.until ? shotShow.shot : null;
  syncCard(showing);
  const st = showing ? shotShow.station : station;
  if (!G?.view || !st || !marks) return;
  if (!cv.width || cv.width < 20) { resize(); return; }
  const L = geometry(st);
  if (live) { accum += Math.min(0.1, (now - prev) / 1000); prev = now; let k = 0; while (live && accum >= DT && k++ < 6) { accum -= DT; stepLive(); } }
  const round = G.game === 'ridgeshot';
  g2.save(); g2.beginPath(); if (round) g2.arc(L.cx, L.cy, L.R, 0, 6.2832); else g2.rect(L.cx - L.R, L.cy - L.R, L.R * 2, L.R * 2); g2.clip();
  let tx = L.cx, ty = L.cy, v = null;
  if (live) { v = JSON.parse(live.view_json()); tx = L.cx - (v.aimX + v.sightX) * L.ppm; ty = L.cy + (v.aimY + v.sightY) * L.ppm; }
  drawScene(L, showing ? L.cx : tx, showing ? L.cy : ty, L.ppm, st);
  if (showing) { const hx = L.cx + showing.hitPoint.xMeters * L.ppm, hy = L.cy - showing.hitPoint.yMeters * L.ppm; ring(hx, hy, Math.max(4, L.ppm * 0.02), '#111', '#fff'); }
  else drawReticle(L, st);
  g2.restore();
  if (round) { g2.lineWidth = 5; g2.strokeStyle = '#000'; g2.beginPath(); g2.arc(L.cx, L.cy, L.R + 1, 0, 6.2832); g2.stroke(); g2.lineWidth = 1; ring(L.cx, L.cy, L.R - 3, null, 'rgba(255,255,255,.3)'); }
  drawHud(L, v, st);
  if (!live && !showing && G.myTurn && station) { g2.font = `700 ${Math.round(L.R / 14)}px system-ui`; g2.textAlign = 'center'; g2.textBaseline = 'middle';
    const msg = round ? 'Press & hold to settle' : 'Tap & hold to draw', w2 = g2.measureText(msg).width + 28, y = L.cy - L.R + L.R * 0.14;
    g2.fillStyle = 'rgba(0,0,0,.55)'; g2.beginPath(); g2.roundRect(L.cx - w2 / 2, y - L.R * 0.06, w2, L.R * 0.12, 99); g2.fill(); g2.fillStyle = '#fff'; g2.fillText(msg, L.cx, y); g2.textAlign = 'left'; }
}


(async () => {
  try { await init(); } catch { $('offline').classList.remove('hidden'); return; }
  btns.forEach((b) => (b.disabled = false));
  DT = w.dt(); resize(); requestAnimationFrame(frame);
  if (q) { $('home').querySelector('#join').scrollIntoView?.(); }
})();
