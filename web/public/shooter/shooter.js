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

function fillModes() {
  const g = $('game').value; $('mode').innerHTML = MODES[g].map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
}
$('game').onchange = fillModes; fillModes();
$('name').value = store.get('shooter.name') || '';
const myName = () => { const n = ($('name').value || 'Player').trim().slice(0, 16); store.set('shooter.name', n); return n; };
const show = (id) => { for (const s of ['home', 'lobby', 'play']) $(s).classList.toggle('hidden', s !== id); if (id === 'play') resize(); };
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
$('host').onclick = async () => { const r = await (await fetch('/api/new')).json(); connect(r.code, true); };
$('join').onclick = () => { const c = $('code').value.trim().toUpperCase(); if (c) connect(c, false); };
$('share').onclick = () => { navigator.clipboard?.writeText(`${location.origin}${location.pathname}?c=${code}`); $('share').textContent = 'Copied'; };
$('start').onclick = () => G.hostStart({ game: $('game').value, format: $('format').value, mode: $('mode').value });
$('solo').onclick = () => { mkGame(true, () => {}); G.hostStart({ game: $('game').value, format: $('format').value, mode: $('mode').value, solo: true }); };
$('again').onclick = () => { const o = G.opts || { game: G.game, format: G.view.format, mode: G.view.targetMode }; G.hostStart({ ...o, solo: G.solo }); };
$('home2').onclick = () => { try { ws?.close(); } catch {} ws = null; G = null; live = null; show('home'); };
const q = new URL(location.href).searchParams.get('c');
if (q) $('code').value = q.toUpperCase();

// ---------- match state -> UI ----------
function onChange(g) {
  const v = g.view; if (!v) return;
  show('play');
  $('n1').textContent = v.player1.displayName; $('n2').textContent = v.player2.displayName;
  $('s1').textContent = v.scoreOne; $('s2').textContent = v.scoreTwo;
  $('p1').classList.toggle('turn', g.inProgress && v.currentShooter === 'one');
  $('p2').classList.toggle('turn', g.inProgress && v.currentShooter === 'two');
  $('mid').innerHTML = `${g.game === 'pinline' ? 'Pinline' : 'Ridgeshot'}<br>End ${Math.min(v.endIndex + 1, v.format ? endsOf(v.format) : 1)} · Shot ${v.arrowIndex + 1}`;
  dots(v);
  const key = v.shotsOne.length + ':' + v.shotsTwo.length + ':' + v.rangeSeed + v.id;
  if (key !== ctxKey) { ctxKey = key; newTurn(); }
  if (g.lastShot && g.lastShot !== shotShow?.shot) shotShow = { shot: g.lastShot, until: performance.now() + 2600, station: g.lastShot.station };
  if (g.error) setStatus(`<b style="color:var(--bad)">${g.error}</b>`);
  const done = !g.inProgress;
  $('again').classList.toggle('hidden', !(done && g.isHost)); $('home2').classList.toggle('hidden', !done);
}
const endsOf = (f) => ({ quickfire: 3, classic: 6, tournament: 10 })[f];
function dots(v) {
  const per = v.shotsPerEnd * endsOf(v.format);
  const row = (shots) => Array.from({ length: per }, (_, i) => shots[i] ? `<i class="s">${shots[i].score}</i>` : '<i class="z">·</i>').join('');
  $('dots').innerHTML = `<div>${row(v.shotsOne)}</div><div>${row(v.shotsTwo)}</div>`.replace(/<div>/g, '<div class="dots" style="margin:0">');
}
function setStatus(h) { $('status').innerHTML = h; }
function newTurn() {
  live = null; rec = null; pointerDown = false;
  if (!G.inProgress) {
    const v = G.view; const win = v.outcome === 'tiedAwaitingShootOff' ? 'Tie game' : (v.outcome === 'player1Won' ? v.player1.displayName : v.player2.displayName) + ' wins';
    setStatus(`<b>${win}</b><br><span class="dim">${v.scoreOne} – ${v.scoreTwo}</span>`); station = null; return;
  }
  station = G.station(); marks = G.marks();
  ctl = null; aimWant = { x: 0, y: 0 }; sample = { x: 0, y: 0 };
  setStatus(G.myTurn ? `<b>Your shot</b><br><span class="dim">Press and hold the scope, drag the target onto the crosshair, lift to fire.</span>`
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
function drawReticle(L) {
  g2.strokeStyle = 'rgba(0,0,0,.85)'; g2.lineWidth = 2;
  g2.beginPath(); g2.moveTo(L.cx - L.R, L.cy); g2.lineTo(L.cx - 14, L.cy); g2.moveTo(L.cx + 14, L.cy); g2.lineTo(L.cx + L.R, L.cy);
  g2.moveTo(L.cx, L.cy - L.R); g2.lineTo(L.cx, L.cy - 14); g2.moveTo(L.cx, L.cy + 14); g2.lineTo(L.cx, L.cy + L.R); g2.stroke();
  ring(L.cx, L.cy, 2.5, '#ff2d55', null);
  // wind-hold ticks (1 mil / 10 cm) along the horizontal wire
  const step = (G.game === 'ridgeshot' ? station.distanceMeters / 1000 : 0.1) * L.ppm;
  g2.fillStyle = 'rgba(0,0,0,.85)'; for (let i = 1; i * step < L.R; i++) for (const s of [-1, 1]) g2.fillRect(L.cx + s * i * step - 1, L.cy - (i % 5 ? 4 : 8), 2, i % 5 ? 8 : 16);
  // pins / holdover hashes: the mark for the station's distance lands the shot on whatever it covers
  const here = station.distanceMeters / 0.9144; let best = null;
  for (const m of marks.marks) if (!best || Math.abs(m.yards - here) < Math.abs(best.yards - here)) best = m;
  g2.font = `${Math.round(L.R / 16)}px system-ui`; g2.textBaseline = 'middle';
  for (const m of marks.marks) { const y = L.cy - m.dy * L.ppm, hot = m === best; if (Math.abs(y - L.cy) > L.R - 8) continue;
    g2.fillStyle = hot ? '#ff2d55' : 'rgba(0,0,0,.8)'; g2.fillRect(L.cx - (hot ? 22 : 14), y - 1.5, hot ? 44 : 28, 3); g2.fillText(m.yards, L.cx + 28, y); }
}
function drawHud(L, v, st) {
  const lat = st.wind.speedMetersPerSecond * Math.sin(st.wind.headingRadians);
  g2.fillStyle = 'rgba(0,0,0,.55)'; g2.fillRect(L.cx - L.R + 8, L.cy - L.R + 8, 150, 46);
  g2.fillStyle = '#fff'; g2.font = `${Math.round(L.R / 14)}px system-ui`; g2.textBaseline = 'top';
  g2.fillText(`${Math.round(st.distanceMeters / 0.9144)} yd`, L.cx - L.R + 16, L.cy - L.R + 12);
  g2.fillText(`wind ${lat >= 0 ? '→' : '←'} ${Math.abs(lat).toFixed(1)} m/s`, L.cx - L.R + 16, L.cy - L.R + 12 + L.R / 12);
  if (v) { // hold ring: ramp, then fatigue meter; red once overheld
    const over = marks.holdToOver, f = v.stage === 'raising' ? v.power : Math.min(1, v.hold / over);
    g2.lineWidth = 6; g2.strokeStyle = v.stage === 'overheld' ? '#ff4d6d' : f > 0.7 ? '#ff9f43' : '#33c27a';
    g2.beginPath(); g2.arc(L.cx, L.cy, L.R - 3, -1.5708, -1.5708 + 6.2832 * f); g2.stroke();
  }
}
function frame(now) {
  requestAnimationFrame(frame); frameN++;
  g2.setTransform(1, 0, 0, 1, 0, 0); g2.fillStyle = '#05070a'; g2.fillRect(0, 0, cv.width, cv.height);
  const showing = shotShow && now < shotShow.until ? shotShow.shot : null;
  const st = showing ? shotShow.station : station;
  if (!G?.view || !st || !marks) return;
  if (!cv.width || cv.width < 20) { resize(); return; }
  const L = geometry(st);
  if (live) { accum += Math.min(0.1, (now - prev) / 1000); prev = now; let k = 0; while (live && accum >= DT && k++ < 6) { accum -= DT; stepLive(); } }
  g2.save(); g2.beginPath(); g2.arc(L.cx, L.cy, L.R, 0, 6.2832); g2.clip();
  let tx = L.cx, ty = L.cy, v = null;
  if (live) { v = JSON.parse(live.view_json()); tx = L.cx - (v.aimX + v.sightX) * L.ppm; ty = L.cy + (v.aimY + v.sightY) * L.ppm; }
  drawScene(L, showing ? L.cx : tx, showing ? L.cy : ty, L.ppm, st);
  if (showing) { // impact: target centred, hole where the shot landed, miss vector from the aim point
    const hx = L.cx + showing.hitPoint.xMeters * L.ppm, hy = L.cy - showing.hitPoint.yMeters * L.ppm;
    ring(hx, hy, Math.max(4, L.ppm * 0.02), '#111', '#fff');
    g2.fillStyle = '#fff'; g2.font = `bold ${Math.round(L.R / 6)}px system-ui`; g2.textAlign = 'center'; g2.textBaseline = 'middle';
    g2.strokeStyle = '#000'; g2.lineWidth = 5; g2.strokeText(showing.score ? String(showing.score) : 'MISS', L.cx, L.cy - L.R * 0.62); g2.fillText(showing.score ? String(showing.score) : 'MISS', L.cx, L.cy - L.R * 0.62); g2.textAlign = 'left';
  } else drawReticle(L);
  g2.restore();
  ring(L.cx, L.cy, L.R, null, 'rgba(255,255,255,.35)'); g2.lineWidth = 4; g2.strokeStyle = '#000'; g2.beginPath(); g2.arc(L.cx, L.cy, L.R + 1, 0, 6.2832); g2.stroke();
  drawHud(L, v, st);
  if (!live && !showing && G.myTurn && station) { g2.fillStyle = 'rgba(0,0,0,.5)'; g2.font = `${Math.round(L.R / 10)}px system-ui`; g2.textAlign = 'center'; g2.fillStyle = '#fff'; g2.fillText('Press & hold to aim', L.cx, L.cy + L.R * 0.8); g2.textAlign = 'left'; }
}

(async () => {
  await init();
  btns.forEach((b) => (b.disabled = false));
  DT = w.dt(); resize(); requestAnimationFrame(frame);
  if (q) { $('home').querySelector('#join').scrollIntoView?.(); }
})();
