import init, { KernEngine, score, points_for_length } from './wasm/kern_wasm.js';

const $ = (id) => document.getElementById(id);
const MODES = ['wheel', 'search', 'chain'];
// The player's calendar day, like the iOS app (explicit y/m/d, no time zone maths).
const now = new Date();
const Y = now.getFullYear(), M = now.getMonth() + 1, D = now.getDate();
const dayKey = `${Y}-${String(M).padStart(2, '0')}-${String(D).padStart(2, '0')}`;
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

let eng, mode = 'wheel', board, st;

async function start() {
  await init();
  const [dawg, common, worlds] = await Promise.all([
    fetch('data/kern.dawg').then(r => r.arrayBuffer()),
    fetch('data/common.txt').then(r => r.text()),
    fetch('data/worlds.json').then(r => r.text()),
  ]);
  eng = new KernEngine(new Uint8Array(dawg), common, worlds);
  $('tabs').innerHTML = MODES.map(m => `<button data-m="${m}">${m[0].toUpperCase() + m.slice(1)}</button>`).join('');
  $('tabs').onclick = (e) => { const m = e.target.dataset?.m; if (m) select(m); };
  $('go').onclick = submit;
  $('word').onkeydown = (e) => { if (e.key === 'Enter') submit(); };
  $('finish').onclick = finish;
  setInterval(tick, 250);
  document.addEventListener('visibilitychange', () => {
    if (st && !st.done) { document.hidden ? pause() : resume(); }
  });
  select('wheel');
}

function select(m) {
  mode = m;
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.m === m));
  board = JSON.parse(eng.daily_json(m, Y, M, D));
  const key = `kern.${dayKey}.${m}`;
  const saved = store.get(key);
  st = saved ?? { found: [], played: 0, done: false, final: null };
  st.since = (st.done || document.hidden) ? null : performance.now();
  st.key = key;
  $('sub').textContent = `${dayKey} · everyone gets this exact board`;
  $('world').textContent = `World: ${board.world}`;
  $('par').textContent = board.parPoints;
  $('pw').textContent = board.parWords;
  render();
}

const elapsed = () => st.played + (st.since != null ? (performance.now() - st.since) / 1000 : 0);
function pause() { st.played = elapsed(); st.since = null; persist(); }
function resume() { if (!st.done) st.since = performance.now(); }
function persist() { store.set(st.key, { found: st.found, played: st.played, done: st.done, final: st.final }); }
function tick() { if (!st) return; const s = Math.floor(elapsed()); $('clock').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }

// Which words count in this mode, and for how many points.
function valid(word) {
  if (mode === 'wheel') {
    const w = board.wheel;
    return w.placements.some(p => p.word === word) || w.bonusWords.includes(word);
  }
  if (mode === 'search') return board.search.placements.some(p => p.word === word);
  return board.chain.allWords.includes(word);
}
const earned = () => st.found.reduce((a, w) => a + points_for_length(w.length), 0);

function submit() {
  if (st.done) return;
  const word = $('word').value.trim().toLowerCase();
  $('word').value = '';
  if (!word) return;
  if (st.found.includes(word)) { $('msg').textContent = `Already found “${word}”.`; return; }
  if (!valid(word)) {
    $('msg').textContent = eng.contains(word) ? `“${word}” is a word, but not on this board.` : `“${word}” isn't in the dictionary.`;
    return;
  }
  st.found.push(word);
  $('msg').textContent = `+${points_for_length(word.length)}  ${word}`;
  if (allPlacedFound()) finish(); else { persist(); render(); }
}
function allPlacedFound() {
  const ps = mode === 'wheel' ? board.wheel.placements : mode === 'search' ? board.search.placements : null;
  return ps ? ps.every(p => st.found.includes(p.word)) : false;
}

function finish() {
  if (st.done) return;
  pause();
  st.done = true;
  st.final = score(earned(), board.parPoints, board.parWords, st.played);
  persist();
  render();
}

function render() {
  const pts = earned();
  const live = st.done ? st.final : score(pts, board.parPoints, board.parWords, elapsed());
  $('pts').textContent = pts;
  $('score').textContent = live.toLocaleString();
  $('q').textContent = `${Math.round(Math.min(1, pts / Math.max(1, board.parPoints)) * 100)}%`;
  $('word').disabled = $('go').disabled = $('finish').disabled = st.done;
  if (st.done) $('msg').textContent = `Final score locked: ${st.final.toLocaleString()}. Come back tomorrow.`;
  $('board').innerHTML = boardHTML();
  $('found').innerHTML = foundHTML();
}

function boardHTML() {
  if (mode === 'wheel') {
    const w = board.wheel;
    const shown = new Map();
    for (const s of w.starters) shown.set(`${s.row},${s.col}`, { ch: s.letter, start: true });
    const cells = new Map();
    for (const p of w.placements) {
      const f = st.found.includes(p.word);
      [...p.word].forEach((ch, i) => {
        const k = p.across ? `${p.row},${p.col + i}` : `${p.row + i},${p.col}`;
        const cur = cells.get(k) ?? { ch, found: false };
        cur.found ||= f;
        cells.set(k, cur);
      });
    }
    let g = '';
    for (let r = 0; r < w.rows; r++) for (let c = 0; c < w.cols; c++) {
      const cell = cells.get(`${r},${c}`);
      if (!cell) { g += '<div class="t empty"></div>'; continue; }
      const s = shown.get(`${r},${c}`);
      const show = cell.found || s;
      g += `<div class="t ${cell.found ? 'show' : ''} ${s && !cell.found ? 'start' : ''}">${show ? cell.ch : ''}</div>`;
    }
    const wheel = [...w.wheelLetters].map(ch => `<div class="t">${ch}</div>`).join('');
    return `<div class="wheel">${wheel}</div><div class="grid" style="grid-template-columns:repeat(${w.cols},minmax(0,34px))">${g}</div>`;
  }
  if (mode === 'search') {
    const s = board.search, hit = new Set();
    for (const p of s.placements) if (st.found.includes(p.word))
      for (let i = 0; i < p.word.length; i++) hit.add((p.row + p.dr * i) * s.size + p.col + p.dc * i);
    const g = [...s.letters].map((ch, i) => `<div class="t ${hit.has(i) ? 'hit' : ''}">${ch}</div>`).join('');
    return `<div class="grid" style="grid-template-columns:repeat(${s.size},minmax(0,40px))">${g}</div>`;
  }
  const c = board.chain;
  const g = [...c.letters].map(ch => `<div class="t" style="font-size:24px">${ch}</div>`).join('');
  return `<div class="grid" style="grid-template-columns:repeat(${c.size},minmax(0,64px))">${g}</div><p class="dim" style="text-align:center;margin:0">Any path through touching tiles, 3+ letters.</p>`;
}

function foundHTML() {
  if (mode === 'search') {
    return board.search.placements.map(p => `<span class="${st.found.includes(p.word) ? 'f' : ''}">${p.word}</span>`).join('');
  }
  return st.found.map(w => `<span class="f">${w}</span>`).join('');
}

start().catch(e => { $('sub').textContent = 'Failed to load: ' + e; });
