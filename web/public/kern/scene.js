// Kern web: the living worlds, ported from the iOS app's WorldCatalog (palettes) and a
// light canvas version of its scenery. Presentation only: nothing here touches scoring.
// Accents differ from the app in a few worlds (no yellow/gold/amber on the web); the
// desert/autumn/harvest/sunset backdrops are also pushed toward terracotta for the same reason.
const H = (n) => '#' + n.toString(16).padStart(6, '0');
// [top, mid, bottom, tileFace, tileInk, accent, name, ambient kind, ground, rays, onAccent?]
const W = {
  ocean:        [0x052A3E, 0x0A4A63, 0x0E6B7E, 0xF2F7F5, 0x143642, 0x35C4B5, 'Ocean', 'bubble', 'weed', 1],
  sunset:       [0x2B1B44, 0x7A2E52, 0xB84B52, 0xFFF3E4, 0x4A2338, 0xFF7F6E, 'Sunset', 'mote', 'dunes', 0],
  forest:       [0x12261E, 0x1E4032, 0x2E5C43, 0xF1F5EC, 0x1F3D2B, 0x7FB069, 'Forest', 'leaf', 'hills', 1],
  desert:       [0x3A2430, 0x7A4545, 0xA8584A, 0xFBF3E4, 0x4C2A2A, 0xE07A5F, 'Desert', 'dust', 'dunes', 0],
  library:      [0x241D16, 0x3E3226, 0x59452F, 0xF5EDDE, 0x33281A, 0xD08B7A, 'Library', 'mote', 'shelves', 1],
  park:         [0x1C3A2A, 0x3E7C4F, 0x7FB86B, 0xF4FAEF, 0x24422C, 0x8FD694, 'Park', 'mote', 'hills', 0],
  river:        [0x14303B, 0x1F5F6B, 0x3E8989, 0xEFF7F6, 0x173D42, 0x63C7B2, 'River', 'bubble', 'weed', 1],
  printshop:    [0x16161A, 0x232328, 0x2E2E35, 0xF5F1E8, 0x1C1C21, 0xC8442A, 'Print Shop', 'mote', 'none', 0, 0xF5F1E8],
  autumn:       [0x3A1F2A, 0x6E3A32, 0x944A38, 0xFBF1E3, 0x4A2B2A, 0xE0674A, 'Autumn', 'leaf', 'hills', 0],
  halloween:    [0x14101E, 0x2A1B3D, 0x43265E, 0xF7E8D0, 0x241430, 0xF0714F, 'Halloween', 'ember', 'hills', 0],
  harvest:      [0x33231A, 0x5C3A2B, 0x7A4A38, 0xFAF0DC, 0x40301E, 0xD8694F, 'Harvest', 'leaf', 'hills', 0],
  snowfall:     [0x0E1B2E, 0x1C3A5F, 0x2E5E8C, 0xF7FAFF, 0x1A2B44, 0xFF7A7A, 'Snowfall', 'snow', 'hills', 0],
  midnight:     [0x08080F, 0x141428, 0x232345, 0xF2F0FA, 0x16162B, 0xA8A4FF, 'Midnight', 'star', 'none', 0],
  winter:       [0x1B2735, 0x2E4257, 0x46617A, 0xF4F8FB, 0x1C2B3A, 0x7FC4E8, 'Winter', 'snow', 'hills', 0],
  spring:       [0x2B4A3E, 0x4E7D5B, 0x7FAF6F, 0xF7FBF0, 0x29472F, 0xF6A7C1, 'Spring', 'petal', 'hills', 0],
  easter:       [0x4F3A6B, 0x7B5E9E, 0xA98FCB, 0xFDF7EC, 0x43305C, 0xF4A6D7, 'Easter', 'petal', 'hills', 0],
  summer:       [0x14424F, 0x1F6E73, 0x37A08B, 0xFFFBEA, 0x123F45, 0xFF7F6B, 'Summer', 'mote', 'dunes', 0],
  fourthofjuly: [0x10182E, 0x1B2A52, 0x2E3F73, 0xF8F8FC, 0x131C36, 0xFF7A85, 'Fourth of July', 'star', 'none', 0],
};
export const WORLD_IDS = Object.keys(W);
export const worldName = (id) => (W[id] || W.ocean)[6];

const root = document.documentElement;
let cur = 'ocean', cfg = W.ocean;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

const GROUND = {
  dunes: '<path d="M0 62 C60 40 120 40 200 56 S330 70 400 44 L400 100 L0 100Z"/><path d="M0 78 C80 62 150 74 230 70 S350 58 400 70 L400 100 L0 100Z" opacity=".7"/>',
  hills: '<path d="M0 60 C50 38 110 44 170 58 S300 74 400 42 L400 100 L0 100Z"/><path d="M0 80 C90 66 160 82 250 74 S360 64 400 76 L400 100 L0 100Z" opacity=".7"/>',
  weed: '<path d="M0 78 C100 66 200 84 300 72 S380 70 400 74 L400 100 L0 100Z" opacity=".8"/>' +
    [30, 70, 255, 330, 372].map((x, i) => `<path d="M${x} 90 C${x - 6} 60 ${x + 6} 40 ${x - 2} ${20 + (i % 3) * 8}" stroke="currentColor" stroke-width="3" stroke-linecap="round" fill="none"/>`).join(''),
  shelves: [0, 1].map((s) => `<g transform="translate(${s ? 306 : 0} 0)">` + [0, 1, 2].map((r) =>
    Array.from({ length: 6 }, (_, i) => `<rect x="${4 + i * 14}" y="${34 + r * 22 - ((i * 7 + r * 3) % 4) * 3}" width="9" height="${16 + ((i * 7 + r * 3) % 4) * 3}" rx="1.5"/>`).join('') +
    `<rect x="0" y="${50 + r * 22}" width="94" height="3" rx="1"/>`).join('') + '</g>').join('') + '<rect x="0" y="92" width="400" height="8" opacity=".6"/>',
  none: '',
};

export function applyWorld(id) {
  if (!W[id]) id = 'ocean';
  if (id === cur && root.dataset.world === id) return;
  cur = id; cfg = W[id];
  const [t, m, b, f, k, a, , , , , oa] = cfg;
  const s = root.style;
  s.setProperty('--top', H(t)); s.setProperty('--mid', H(m)); s.setProperty('--bot', H(b));
  s.setProperty('--face', H(f)); s.setProperty('--ink', H(k)); s.setProperty('--acc', H(a));
  s.setProperty('--onacc', H(oa ?? k));
  root.dataset.world = id;
  root.dataset.rays = cfg[9] ? '1' : '0';
  const g = document.getElementById('ground');
  if (g) g.innerHTML = `<svg viewBox="0 0 400 100" preserveAspectRatio="none" aria-hidden="true">${GROUND[cfg[8]] || ''}</svg>`;
  const mt = document.querySelector('meta[name=theme-color]');
  if (mt) mt.content = H(t);
  seed();
}

// ---------- particles ----------
let cv, cx, w = 0, h = 0, dpr = 1, ps = [], raf = 0, last = 0;
const rnd = (a, b) => a + Math.random() * (b - a);
function make(kind, burst, ox, oy) {
  const p = { kind, x: rnd(0, w), y: rnd(0, h), r: rnd(1.5, 4), vx: 0, vy: 0, a: rnd(.25, .7), ph: rnd(0, 6.28), life: -1 };
  switch (kind) {
    case 'bubble': p.r = rnd(2, 6); p.vy = -rnd(10, 30); p.vx = rnd(-4, 4); break;
    case 'mote': p.vy = -rnd(2, 8); p.vx = rnd(-4, 4); p.r = rnd(1, 3); break;
    case 'dust': p.vx = rnd(8, 22); p.vy = rnd(-2, 3); p.r = rnd(1, 2.5); break;
    case 'leaf': p.r = rnd(4, 7); p.vy = rnd(14, 34); p.vx = rnd(-6, 10); break;
    case 'petal': p.r = rnd(3, 5); p.vy = rnd(12, 26); p.vx = rnd(-8, 8); break;
    case 'snow': p.r = rnd(1.5, 3.5); p.vy = rnd(14, 32); p.vx = rnd(-6, 6); break;
    case 'ember': p.r = rnd(1.5, 3); p.vy = -rnd(14, 34); p.vx = rnd(-8, 8); break;
    case 'star': p.vx = p.vy = 0; p.r = rnd(.8, 2); break;
  }
  if (burst) {
    const up = ['bubble', 'ember', 'mote'].includes(kind);
    const ang = rnd(0, 6.28), sp = rnd(30, 130);
    p.x = ox; p.y = oy; p.vx = Math.cos(ang) * sp; p.vy = Math.sin(ang) * sp - (up ? 60 : 0);
    p.life = rnd(.7, 1.5); p.max = p.life; p.r *= 1.2; p.a = .9; p.burst = 1;
  } else if (kind === 'bubble' || kind === 'ember') p.y = rnd(0, h);
  return p;
}
function seed() {
  if (!cv) return;
  const kind = cfg[7];
  const n = Math.round(Math.min(46, Math.max(14, w * h / 22000)));
  ps = Array.from({ length: n }, () => make(kind));
  if (reduced.matches) draw(0); else loop();
}
function accCol() { return cur === 'printshop' ? '#F5F1E8' : H(cfg[5]); }
function draw(dt) {
  cx.clearRect(0, 0, w, h);
  const t = performance.now() / 1000, ac = accCol();
  for (const p of ps) {
    if (dt) {
      p.ph += dt;
      p.x += (p.vx + (p.kind === 'leaf' || p.kind === 'petal' || p.kind === 'snow' ? Math.sin(p.ph * 1.4) * 14 : 0)) * dt;
      p.y += p.vy * dt;
      if (p.burst) { p.life -= dt; p.vx *= .985; p.vy += (['bubble', 'ember', 'mote'].includes(p.kind) ? -10 : 40) * dt; if (p.life <= 0) { p.dead = true; continue; } }
      else {
        if (p.y < -10) p.y = h + 10; if (p.y > h + 10) p.y = -10;
        if (p.x < -10) p.x = w + 10; if (p.x > w + 10) p.x = -10;
      }
    }
    let a = p.a * (p.burst ? Math.max(0, p.life / p.max) : 1);
    cx.globalAlpha = a;
    if (p.kind === 'bubble') { cx.strokeStyle = '#fff'; cx.lineWidth = 1.2; cx.beginPath(); cx.arc(p.x, p.y, p.r, 0, 6.28); cx.stroke(); }
    else if (p.kind === 'leaf' || p.kind === 'petal') {
      cx.fillStyle = p.kind === 'petal' ? ac : (p.burst ? ac : 'rgba(255,255,255,.55)');
      cx.save(); cx.translate(p.x, p.y); cx.rotate(p.ph); cx.beginPath(); cx.ellipse(0, 0, p.r, p.r * .5, 0, 0, 6.28); cx.fill(); cx.restore();
    } else {
      if (p.kind === 'star') cx.globalAlpha = a * (.4 + .6 * Math.abs(Math.sin(t * .8 + p.ph)));
      cx.fillStyle = p.burst ? ac : (p.kind === 'ember' ? ac : '#fff');
      cx.beginPath(); cx.arc(p.x, p.y, p.r, 0, 6.28); cx.fill();
    }
  }
  cx.globalAlpha = 1;
  if (dt) ps = ps.filter((p) => !p.dead);
}
function loop() {
  cancelAnimationFrame(raf);
  last = performance.now();
  const f = (now) => {
    const dt = Math.min(.05, (now - last) / 1000); last = now;
    draw(dt); raf = requestAnimationFrame(f);
  };
  raf = requestAnimationFrame(f);
}
// A found word makes the world answer. Resonant words (the world's own vocabulary) answer more.
export function react(big, x, y) {
  if (reduced.matches || !cx) return;
  const n = big ? 34 : 12;
  const kind = cfg[7] === 'star' || cfg[7] === 'dust' ? 'mote' : cfg[7];
  for (let i = 0; i < n; i++) ps.push(make(kind, true, x ?? w / 2, y ?? h * .45));
}
export function initScene() {
  cv = document.getElementById('fx'); cx = cv.getContext('2d');
  const size = () => {
    dpr = Math.min(2, devicePixelRatio || 1);
    w = innerWidth; h = innerHeight;
    cv.width = w * dpr; cv.height = h * dpr; cx.setTransform(dpr, 0, 0, dpr, 0, 0);
    seed();
  };
  addEventListener('resize', size);
  reduced.addEventListener?.('change', size);
  size();
}
