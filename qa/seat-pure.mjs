// Node-only checks for the browser seat page (no browser, no DOM): `node qa/seat-pure.mjs`.
//   * geometry: for every system's skin, at phone and tablet sizes, no control overlaps another, no control sits over the picture,
//     the picture keeps a sane share of the screen, and the picture's box depends on the viewport alone (never on any text);
//   * the touch router and the send-rate decision are allocation-free, coalesced and capped;
//   * the stall watchdog never asks for a keyframe because of an input burst or a blocked page;
//   * the input path (marked in the page) calls nothing that forces layout.
// The page's pure code is the text between its `<pure>` markers: this file evaluates exactly that, so what is tested is what ships.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const pick = (list) => list.find((p) => fs.existsSync(p));
const htmlPath = process.env.SEAT_HTML || pick([path.join(here, "..", "web", "public", "seat", "index.html"), path.join(here, "index.html")]);
const skinsPath = process.env.SEAT_SKINS || pick([path.join(here, "..", "web", "public", "seat", "skins.json"), path.join(here, "..", "..", "..", "data", "seat-skins.json")]);
const html = fs.readFileSync(htmlPath, "utf8");
const db = JSON.parse(fs.readFileSync(skinsPath, "utf8")).skins;

const between = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b, i); assert.ok(i >= 0 && j > i, `markers ${a} .. ${b} in the page`); return html.slice(i + a.length, j); };
const P = new Function(between("// <pure>", "// </pure>") + `
  return { BUTTON_BITS, DIRS, BAR_H, S_MIN, skinPlan, skinHands, skinRects, routeNew, routeTouches, routeSame, routeCopy, skinControlAt, sendDecide, inputMsg, coalesce, buzzOk, stallStep, stallLate, stallFlow, stallWhy, STALL_BROKEN_MS, STALL_FLOW_PKTS, resolveDebug, fullscreenApi, genMask, fsStep, FS_FAIL_MS, fitBox, STALL_MS, STALL_BUSY_MS, WATCH_MS, videoCodecs, bufferMs, linkRtt, lossStep, LOSS_HOLD_MS };`)();

const results = [];
function test(name, fn) { try { fn(); results.push(true); console.log("ok   ", name); } catch (e) { results.push(false); console.log("FAIL ", name, "\n     ", e.message.split("\n").slice(0, 8).join("\n      ")); } }

// ---------- geometry ----------
const VIEWPORTS = [
  { name: "360x640 portrait", w: 360, h: 640, mode: "p" }, { name: "412x915 portrait", w: 412, h: 915, mode: "p" },
  { name: "915x412 landscape", w: 915, h: 412, mode: "l" }, { name: "768x1024 portrait", w: 768, h: 1024, mode: "p" },
  { name: "640x360 landscape", w: 640, h: 360, mode: "l" },
];
const ASPECTS = [["4:3", 4 / 3], ["16:9", 16 / 9], ["10:9", 10 / 9], ["3:2", 3 / 2]];
const poly = (r, a) => { const cx = r.x + r.w / 2, cy = r.y + r.h / 2, t = (a || 0) * Math.PI / 180, co = Math.cos(t), si = Math.sin(t); return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => { const dx = u * r.w / 2, dy = v * r.h / 2; return [cx + dx * co - dy * si, cy + dx * si + dy * co]; }); };
const ngon = (r, n = 24) => Array.from({ length: n }, (_, i) => [r.x + r.w / 2 + Math.cos(i * 2 * Math.PI / n) * r.w / 2, r.y + r.h / 2 + Math.sin(i * 2 * Math.PI / n) * r.h / 2]);
function sat(A, B, tol = 1) {   // separating-axis test; touching or overlapping by under `tol` px counts as apart
  for (const Pn of [A, B]) for (let i = 0; i < Pn.length; i++) {
    const a = Pn[i], b = Pn[(i + 1) % Pn.length], nx = b[1] - a[1], ny = a[0] - b[0], len = Math.hypot(nx, ny) || 1;
    const pr = (Q) => Q.map((q) => (q[0] * nx + q[1] * ny) / len), pa = pr(A), pb = pr(B);
    if (Math.min(Math.max(...pa), Math.max(...pb)) - Math.max(Math.min(...pa), Math.min(...pb)) <= tol) return false;
  }
  return true;
}
const shapePoly = (R) => R.shape === "circle" ? ngon(R.f) : poly(R.f, R.c.a);
function overlap(a, b) {
  if (a.shape === "circle" && b.shape === "circle" && !a.c.a && !b.c.a) return Math.hypot(a.cx - b.cx, a.cy - b.cy) < (a.f.w + b.f.w) / 2 - 1;
  return sat(shapePoly(a), shapePoly(b));
}
const rectsOverlap = (a, b) => a.x < b.x + b.w - .5 && b.x < a.x + a.w - .5 && a.y < b.y + b.h - .5 && b.y < a.y + a.h - .5;
const shown = (rects) => rects.filter((R) => !R.c.hidden);
const mine = (R) => `${R.c.id}`;

let worst = { hit: 1e9, vis: 1e9, hitAt: "", visAt: "" };
for (const vp of VIEWPORTS) {
  test(`${vp.name}: no control overlaps another, none over the picture, all on screen, every skin`, () => {
    const W = vp.w, H = vp.h - P.BAR_H, problems = [];
    for (const [key, skin] of Object.entries(db)) {
      for (const [an, aspect] of vp.mode === "l" ? ASPECTS : [ASPECTS[0]]) {
        const plan = P.skinPlan(skin, vp.mode, W, H, aspect), rects = P.skinRects(plan), tag = `${key} ${an}`;
        // each control in stage coordinates (the portrait svg is placed at the bottom of the box)
        const R = shown(rects).map((r) => ({ ...r, f: { ...r.f, y: r.f.y + plan.top }, cy: r.cy + plan.top }));
        for (let i = 0; i < R.length; i++) for (let j = i + 1; j < R.length; j++) if (overlap(R[i], R[j])) problems.push(`${tag}: ${mine(R[i])} overlaps ${mine(R[j])}`);
        for (const r of R) {
          if (r.f.x < -1 || r.f.y < -1 || r.f.x + r.f.w > W + 1 || r.f.y + r.f.h > H + 1) problems.push(`${tag}: ${mine(r)} off screen`);
          worst.vis = Math.min(worst.vis, Math.min(r.f.w, r.f.h)); if (Math.min(r.f.w, r.f.h) === worst.vis) worst.visAt = `${vp.name} ${key} ${mine(r)}`;
          const hm = Math.min(r.hit.w, r.hit.h); if (hm < worst.hit) { worst.hit = hm; worst.hitAt = `${vp.name} ${key} ${mine(r)}`; }
        }
        if (vp.mode === "p") {
          const pic = { x: plan.pic.x, y: plan.pic.y, w: plan.pic.w, h: plan.pic.h };
          for (const r of R) if (rectsOverlap(r.f, pic)) problems.push(`${tag}: ${mine(r)} over the picture`);
          if (plan.pic.h < H * .3) problems.push(`${tag}: the picture is only ${Math.round(plan.pic.h)}px of ${H}`);
          if (plan.top + plan.H > H + 1) problems.push(`${tag}: pad runs past the bottom`);
        } else {
          const box = P.fitBox(plan.pic.w, plan.pic.h, aspect), lb = { x: plan.pic.x + (plan.pic.w - box.w) / 2, y: (plan.pic.h - box.h) / 2, w: box.w, h: box.h };
          for (const r of R) { if (rectsOverlap(r.f, lb)) problems.push(`${tag}: ${mine(r)} over the picture`); if (r.f.x + r.f.w > plan.pic.x + .5 && r.f.x < plan.pic.x + plan.pic.w - .5) problems.push(`${tag}: ${mine(r)} inside the picture box`); }
          if (plan.pic.w < W * .35) problems.push(`${tag}: the picture is squeezed to ${Math.round(plan.pic.w)} of ${W}px`);
        }
      }
    }
    assert.deepEqual(problems, []);
  });
}
test("touch targets stay usable: the smallest control and hit area across every size", () => {
  console.log(`      smallest drawn control ${Math.round(worst.vis)}px (${worst.visAt}); smallest hit area ${Math.round(worst.hit)}px (${worst.hitAt})`);
  assert.ok(worst.hit >= 22, `a hit area of ${worst.hit}px is too small to press (${worst.hitAt})`);
});
test("the picture's box is the same for any text: it is a function of the viewport and skin alone", () => {
  // The plan takes no text and no element size from the page; asking twice, or after the pad is redrawn, gives the same boxes.
  for (const vp of VIEWPORTS) for (const key of ["nes", "snes", "psx", "nds"]) {
    const a = P.skinPlan(db[key], vp.mode, vp.w, vp.h - P.BAR_H, 4 / 3), b = P.skinPlan(db[key], vp.mode, vp.w, vp.h - P.BAR_H, 4 / 3);
    assert.deepEqual([a.pic, a.s, a.top, a.H], [b.pic, b.s, b.top, b.H]);
  }
  // and the page keeps the chrome out of the flow: the bar has a fixed height, the HUD is an absolute overlay, nothing wraps
  assert.match(html, /--bar:\s*30px/); assert.equal(P.BAR_H, 30);
  assert.match(html, /#hud\s*\{[^}]*position:absolute/); assert.match(html, /#hud\s*\{[^}]*white-space:nowrap/);
  assert.match(html, /#top\s*\{[^}]*height:var\(--bar\)/);
  const css = between("<style>", "</style>");
  assert.ok(!/flex-wrap:\s*wrap/.test(css.replace(/#systems[^}]*\}/g, "")), "no wrapping row of badges or buttons left in the page's chrome");
  assert.ok(!/#hud[^{]*\{[^}]*display:flex[^}]*\}(?![^]*body\.debug)/.test(css) || /body\.debug #hud/.test(css), "the HUD shows only under the debug switch");
});

// ---------- touch routing ----------
const BIT = P.BUTTON_BITS;
const rectsFor = (key, w = 390, h = 814, mode = "p") => P.skinRects(P.skinPlan(db[key], mode, w, h, 4 / 3));
const center = (R) => ({ x: R.cx, y: R.cy });
test("routing: buttons, multi-touch, sliding, d-pad diagonals, sticks, all in one pass", () => {
  const rects = rectsFor("snes"), out = P.routeNew(rects.length), by = Object.fromEntries(rects.map((r) => [r.c.id, r]));
  const t = (R, dx = 0, dy = 0) => ({ ...center(R), x: R.cx + dx, y: R.cy + dy, cap: -1 });
  P.routeTouches(rects, [t(by.a), t(by.l)], out);
  assert.equal(out.mask, (1 << BIT.A) | (1 << BIT.L));
  P.routeTouches(rects, [t(by.dpad, by.dpad.f.w * .4, -by.dpad.f.h * .4)], out);
  assert.equal(out.mask, (1 << BIT.UP) | (1 << BIT.RIGHT), "diagonal");
  P.routeTouches(rects, [t(by.dpad, 0, 0)], out); assert.equal(out.mask, 0, "dead zone");
  const n64 = rectsFor("n64"), o2 = P.routeNew(n64.length), st = n64.find((r) => r.c.id === "lstick");
  P.routeTouches(n64, [{ x: st.cx + st.f.w * .45, y: st.cy, cap: n64.indexOf(st) }], o2);
  assert.ok(o2.ax[0] > 20000 && o2.ax[1] === 0, "stick pushed right: " + o2.ax);
  // a captured finger keeps the stick even when it wanders off it
  P.routeTouches(n64, [{ x: st.cx + st.f.w * 3, y: st.cy, cap: n64.indexOf(st) }], o2); assert.equal(o2.ax[0], 32767);
});
test("routing: allocation-free (one output object, reused typed arrays) and fast with ten fingers", () => {
  const rects = rectsFor("psx"), out = P.routeNew(rects.length), a = out.dirs, b = out.ox, ax = out.ax;
  const fingers = rects.slice(0, 10).map((R) => ({ x: R.cx, y: R.cy, cap: -1 }));
  const t0 = process.hrtime.bigint(); let last;
  for (let i = 0; i < 20000; i++) last = P.routeTouches(rects, fingers, out);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.equal(last, out); assert.equal(out.dirs, a); assert.equal(out.ox, b); assert.equal(out.ax, ax);
  assert.ok(ms < 1500, `20000 routes of ten fingers took ${ms}ms`);
  console.log(`      ${(ms / 20000 * 1000).toFixed(1)} us per route with ten fingers (cost is per finger, not per rebuild)`);
});
test("routing: an unchanged hold is recognised as unchanged, so nothing is redrawn or resent", () => {
  const rects = rectsFor("nes"), A = P.routeNew(rects.length), B = P.routeNew(rects.length), by = Object.fromEntries(rects.map((r) => [r.c.id, r]));
  const f = [{ x: by.a.cx, y: by.a.cy, cap: -1 }];
  P.routeTouches(rects, f, A); P.routeCopy(A, B);
  f[0].x += 3; f[0].y -= 2; P.routeTouches(rects, f, A);
  assert.ok(P.routeSame(A, B), "a few pixels of jitter on the same button is not a change");
  f[0].x = by.b.cx; f[0].y = by.b.cy; P.routeTouches(rects, f, A); assert.ok(!P.routeSame(A, B), "sliding onto B is");
});
test("every skin: each button's own centre presses exactly that button", () => {
  for (const [key, skin] of Object.entries(db)) for (const [mode, w, h] of [["p", 390, 814], ["l", 844, 360]]) {
    const rects = P.skinRects(P.skinPlan(skin, mode, w, h, 4 / 3)), out = P.routeNew(rects.length);
    for (const R of rects) {
      if (R.k !== 0 || R.skip || !R.inMask) continue;
      const f = rects.filter((o) => o !== R && o.k === 0 && !o.skip && Math.hypot(o.cx - R.cx, o.cy - R.cy) < 2);
      if (f.length) continue;   // two controls drawn on one spot (a skin's alias): nothing to assert
      P.routeTouches(rects, [{ x: R.cx, y: R.cy, cap: -1 }], out);
      assert.equal(out.mask & R.inMask, R.inMask, `${key} ${mode}: ${R.c.id} is pressable at its centre`);
    }
  }
});

// ---------- send rate ----------
test("send decision: edges at once, sticks at most 30/s, held input every 50 ms, idle beat every 100 ms, repeats dropped on a backed-up uplink", () => {
  const run = (frame) => { const st = { m: 0, a0: 0, a1: 0, a2: 0, a3: 0, at: -1e9 }; let sent = 0; for (let t = 0; t < 1000; t += 1000 / 60) if (frame(st, t)) sent++; return sent; };
  const idle = run((st, t) => P.sendDecide(st, 0, 0, 0, 0, 0, t, 0)), held = run((st, t) => P.sendDecide(st, 1 << 8, 0, 0, 0, 0, t, 0));
  const sweep = run((st, t) => P.sendDecide(st, 0, Math.round(Math.sin(t / 50) * 20000), 0, 0, 0, t, 0));
  assert.ok(idle >= 8 && idle <= 11, "idle beats ~10/s: " + idle); assert.ok(held >= 17 && held <= 22, "held repeats ~20/s: " + held); assert.ok(sweep <= 31, "a stick sweep is capped near 30/s: " + sweep);
  const st = { m: 0, a0: 0, a1: 0, a2: 0, a3: 0, at: 0 };
  assert.equal(P.sendDecide(st, 1, 0, 0, 0, 0, 1, 99999), true, "a press goes even when the uplink is backed up");
  assert.equal(P.sendDecide(st, 1, 0, 0, 0, 0, 80, 99999), false, "a repeat does not");
  assert.equal(P.sendDecide(st, 0, 0, 0, 0, 0, 81, 99999), true, "a release does");
  assert.equal(P.inputMsg(7, 256, 0, 0, 0, 0), '{"t":"in","q":7,"m":256}');
  assert.deepEqual(JSON.parse(P.inputMsg(8, 4, 32767, 0, -5, 0)), { t: "in", q: 8, m: 4, a: [32767, 0, -5, 0] });
});
test("an edge is echoed twice within 40 ms, so one lost packet does not delay a press or a release", () => {
  const fresh = () => ({ m: 0, a0: 0, a1: 0, a2: 0, a3: 0, at: -1e9 });
  const times = (mask) => { const st = fresh(), out = []; P.sendDecide(st, 0, 0, 0, 0, 0, 0, 0); for (let t = 100; t < 400; t += 1000 / 120) if (P.sendDecide(st, mask(t), 0, 0, 0, 0, t, 0)) out.push(Math.round(t - 100)); return out; };
  const press = times(() => 1);
  assert.equal(press[0], 0, "the press itself goes at once");
  assert.ok(press[1] >= 12 && press[2] <= 40 && press[2] - press[1] >= 12, "two echoes, a frame apart: " + press.slice(0, 4));
  assert.ok(press[3] - press[2] > 45, "then the usual 50 ms repeat: " + press.slice(0, 5));
  const tap = times((t) => (t < 100 + 20 ? 1 : 0));   // down for 20 ms: the release takes the echoes over
  assert.ok(tap[0] === 0 && tap[1] >= 12 && tap[2] >= 20 && tap[4] <= tap[2] + 40 && tap[5] - tap[4] > 90, "release, its two echoes, then the idle beat: " + tap.slice(0, 6));
  const st = fresh(); P.sendDecide(st, 1, 0, 0, 0, 0, 0, 99999);
  assert.equal(P.sendDecide(st, 1, 0, 0, 0, 0, 20, 99999), false, "no echo into a backed-up uplink");
  assert.equal(P.sendDecide(st, 1, 0, 0, 0, 0, 40, 0), false, "and a skipped echo is not sent late");
});
// ---------- the offer and the buffer ----------
test("the offer asks for H.264 and its retransmission format, and nothing else", () => {
  const caps = [{ mimeType: "video/VP8" }, { mimeType: "video/rtx" }, { mimeType: "video/H264", sdpFmtpLine: "a" }, { mimeType: "video/H264", sdpFmtpLine: "b" }, { mimeType: "video/red" }, { mimeType: "video/ulpfec" }];
  assert.deepEqual(P.videoCodecs(caps).map((c) => c.mimeType), ["video/H264", "video/H264", "video/rtx"], "without video/rtx the host cannot resend a lost packet: every loss freezes the picture until a keyframe");
  assert.deepEqual(P.videoCodecs([{ mimeType: "video/VP8" }, { mimeType: "video/rtx" }]), [], "no H.264: leave the browser's own list alone");
});
test("the picture is held back by a round trip only while packets are being lost", () => {
  assert.equal(P.bufferMs(30, false), 0); assert.equal(P.bufferMs(90, false), 0, "a clean link keeps no buffer");
  assert.equal(P.bufferMs(160, false), 80); assert.equal(P.bufferMs(400, false), 120);
  assert.equal(P.bufferMs(90, true), 140, "a resend takes a round trip: hold the picture that long and the repair is invisible");
  assert.equal(P.bufferMs(5, true), 60); assert.equal(P.bufferMs(400, true), 200, "never more than a fifth of a second");
  assert.equal(P.bufferMs(91, true), P.bufferMs(99, true), "a wobble of a few ms does not move the target");
  const st = { nacks: -1, at: -1e9 };
  assert.equal(P.lossStep(st, 0, 0), false, "the first reading only sets the baseline"); assert.equal(P.lossStep(st, 2000, 0), false);
  assert.equal(P.lossStep(st, 4000, 3), true, "resends were asked for"); assert.equal(P.lossStep(st, 6000, 3), true);
  assert.equal(P.lossStep(st, 4000 + P.LOSS_HOLD_MS - 1, 3), true); assert.equal(P.lossStep(st, 4000 + P.LOSS_HOLD_MS, 3), false, "calm again after the hold");
  assert.equal(P.lossStep(st, 30000, undefined), false, "a browser without the counter never reads as lossy");
});
test("tapping does not hold the picture back: the round trip is the connection's own, not the page's ping", () => {
  // Real numbers from a 60 ms link in Chrome: the ping reads 66 ms at rest and 131 ms while tapping, the connection 60 to 62 ms throughout.
  const calm = [66, 66, 66, 67, 66], tapping = [132, 131, 131, 131, 131], own = [61, 60, 62, 60, 61];
  assert.equal(P.linkRtt(own, tapping), 61); assert.equal(P.bufferMs(P.linkRtt(own, tapping), false), 0, "a clean near link keeps no buffer while tapping");
  assert.equal(P.bufferMs(P.linkRtt(own, tapping), true), P.bufferMs(P.linkRtt(own, calm), true), "and a lossy one keeps the same buffer as at rest");
  assert.equal(P.linkRtt([61, 60, 400, 62, 60], calm), 61, "one odd reading is ignored");
  assert.equal(P.linkRtt([], calm), 66, "the ping stands in until the connection has measured"); assert.equal(P.linkRtt([], []), -1);
  const src = between("// ---------- control channel ----------", "// ---------- connection details (debug) ----------");
  assert.ok(!/bufferMs\(pct\(S\.lat/.test(src) && /bufferMs\(linkRtt\(S\.link, S\.lat\)/.test(src), "the page's buffer goes by linkRtt");
});
test("coalescing: any number of events in a frame cost one pass", () => {
  const queue = []; let runs = 0; const go = P.coalesce((f) => queue.push(f), () => runs++);
  for (let i = 0; i < 1000; i++) go();
  assert.equal(queue.length, 1); queue.shift()(); assert.equal(runs, 1);
  go(); go(); assert.equal(queue.length, 1, "scheduled again after it ran"); queue.shift()(); assert.equal(runs, 2);
  const h = { at: -1e9 }; assert.equal([0, 5, 20, 36, 40, 80].filter((t) => P.buzzOk(h, t)).length, 3, "haptic ticks are spaced");
});

// ---------- stall watchdog ----------
const fresh = () => ({ count: -1, at: 0, stalled: false, tries: 0, asked: 0 });
test("stall watchdog: the original decision sequence is unchanged", () => {
  const st = fresh(), out = []; const step = (t, n, a = true) => out.push(P.stallStep(st, t, n, a));
  step(0, 5); step(300, 5); step(699, 5); step(701, 5); step(900, 5); step(1300, 5); step(1801, 5); step(3900, 5); step(4000, 6); step(4100, 6, false);
  assert.deepEqual(out, ["ok", "ok", "ok", "ask+relax", "ok", "ok", "ask", "ask", "recovered", "ok"]);
});
test("stall watchdog: a burst of input never asks for a keyframe, a frozen picture still does after a while", () => {
  const st = fresh(); P.stallStep(st, 0, 5, true, true); const asks = [];
  for (let t = 250; t < P.STALL_BUSY_MS; t += 250) { const a = P.stallStep(st, t, 5, true, true); if (a.includes("ask") || a.includes("relax")) asks.push(t); }
  assert.deepEqual(asks, [], "no ask or buffer change while thumbs are busy");
  assert.ok(P.stallStep(st, P.STALL_BUSY_MS + 250, 5, true, true).includes("ask"), "a picture frozen for seconds is asked about even mid-play");
});
test("stall watchdog: video that keeps arriving while none is shown is asked about at once, thumbs busy or not", () => {
  // The freeze of 2026-12-29: 0 fps with 0.6 Mbps coming in and no "stalled" tag, because the player was pressing buttons.
  const st = fresh(); P.stallStep(st, 0, 5, true, true, false); let first = -1;
  for (let t = 250; t <= 3000 && first < 0; t += 250) if (P.stallStep(st, t, 5, true, true, t >= 500).includes("ask")) first = t;
  assert.equal(first, 500); assert.ok(P.STALL_BROKEN_MS <= 500 && P.STALL_BROKEN_MS > 2 * P.WATCH_MS - 100, "two looks fit, a resend over a normal link fits");
  const look = (recv, dec, lost = 0) => ({ recv, dec, lost });
  assert.equal(P.stallFlow(look(100, 30), look(140, 30)), true, "packets in, nothing decoded");
  assert.equal(P.stallFlow(look(100, 30), look(140, 33)), false, "the resends arrived: it is moving again");
  assert.equal(P.stallFlow(look(100, 30), look(102, 30)), false, "the connection paused: a keyframe could not get through either");
  assert.equal(P.stallFlow(null, look(9, 9)), false);
});
test("stall watchdog: a freeze is named by what the receiver saw", () => {
  const look = (recv, dec, lost = 0) => ({ recv, dec, lost }), calm = look(90, 28, 3);
  assert.equal(P.stallWhy(calm, look(100, 30, 5), look(190, 30, 5), true), "lost data");
  assert.equal(P.stallWhy(calm, look(100, 30, 3), look(190, 30, 3), true), "decoder");
  assert.equal(P.stallWhy(calm, look(100, 30, 3), look(101, 30, 3), false), "no data");
  assert.equal(P.stallWhy(calm, look(100, 30, 3), look(190, 45, 3), false), "not drawn");
  assert.equal(P.stallWhy(calm, null, null, false), "");
});
test("stall watchdog: a blocked page (the check ran late) is not a stalled picture", () => {
  const st = fresh(); P.stallStep(st, 0, 5, true); P.stallStep(st, 250, 5, true);
  assert.equal(P.stallLate(st, 250, 2000), true, "1.75 s late: the page was blocked"); assert.equal(st.at, 2000);
  assert.equal(P.stallStep(st, 2250, 5, true), "ok"); assert.equal(P.stallLate(st, 2250, 2500), false);
});

// ---------- small decisions ----------
test("debug switch: off by default, remembered, ?debug=1 forces it on, ?debug=0 off", () => {
  assert.equal(P.resolveDebug("", null), false); assert.equal(P.resolveDebug("", "1"), true); assert.equal(P.resolveDebug("?c=AB&debug=1", null), true); assert.equal(P.resolveDebug("?debug=0", "1"), false);
});
test("full screen: standard API, prefixed API, and none (the button hides)", () => {
  const mk = (extra) => ({ documentElement: { ...extra }, ...(extra.doc || {}) });
  let called = 0; const std = { documentElement: { requestFullscreen() { called++; return Promise.resolve(); } }, fullscreenElement: null, exitFullscreen() { called += 10; } };
  const a = P.fullscreenApi(std); assert.equal(a.can, true); a.toggle(); assert.equal(called, 1); std.fullscreenElement = {}; assert.equal(a.active(), true); a.toggle(); assert.equal(called, 11);
  const pre = { documentElement: { webkitRequestFullscreen() { called = 100; } }, webkitFullscreenElement: null, webkitExitFullscreen() {} };
  const b = P.fullscreenApi(pre); assert.equal(b.can, true); b.toggle(); assert.equal(called, 100);
  assert.equal(P.fullscreenApi({ documentElement: {} }).can, false);
});

test("generic pad: the mask comes from the live pointer map, so a release after a re-measure is never lost", () => {
  const a = {}, b = {}, c = {}, btns = [{ el: a, bit: 0 }, { el: b, bit: 3 }, { el: c, bit: 5 }];
  const down = new Map([[1, a], [2, c]]);
  assert.equal(P.genMask(btns, down), (1 << 0) | (1 << 5));
  down.delete(2); assert.equal(P.genMask(btns, down), 1);
  down.delete(1); assert.equal(P.genMask(btns, down), 0);
  assert.equal(P.genMask([], new Map([[1, a]])), 0);
  down.set(7, b); down.set(8, b); assert.equal(P.genMask(btns, down), 1 << 3);
});
test("generic pad: the page re-measures lazily on press, move and release, and lets go of everything on rebuild, blur and hide", () => {
  const g = between("function genRefresh()", "function genStick");
  assert.ok(/if \(!gen\.btns\) genMeasure\(\)/.test(g), "genRefresh measures when the rectangles were dropped");
  assert.ok(/function genMove[^]*?if \(!gen\.btns\) genMeasure\(\)/.test(html), "genMove measures when the rectangles were dropped");
  assert.ok(!/if \(gen\.btns\) genRefresh\(\)/.test(html), "release never skips the refresh");
  assert.ok(/function release\(\)[^\n]*genReleaseAll\(\)/.test(html), "release() reaches the generic pad");
  assert.ok(/function buildGenericPad\(\) \{\s*genReleaseAll\(\)/.test(html), "a rebuild releases first");
  assert.ok(/pad\.onpointercancel = up/.test(html) && /addEventListener\("blur", release\)/.test(html) && /visibilitychange[^\n]*release\(\)/.test(html));
});
test("full screen: hidden when the document says it is disabled; enter then exit within 500 ms is a failure", () => {
  const dis = { documentElement: { requestFullscreen() {} }, fullscreenEnabled: false };
  assert.equal(P.fullscreenApi(dis).can, false);
  assert.equal(P.fullscreenApi({ documentElement: { requestFullscreen() {} }, fullscreenEnabled: true }).can, true);
  assert.equal(P.fullscreenApi({ documentElement: { requestFullscreen() {} } }).can, true);
  const st = { at: 0 };
  assert.equal(P.fsStep(st, true, 1000), false); assert.equal(P.fsStep(st, false, 1004), true, "exit 4 ms after enter");
  assert.equal(P.fsStep(st, false, 1010), false, "no pending enter");
  P.fsStep(st, true, 5000); assert.equal(P.fsStep(st, false, 5000 + P.FS_FAIL_MS), true);
  P.fsStep(st, true, 9000); assert.equal(P.fsStep(st, false, 9000 + P.FS_FAIL_MS + 1), false, "a real session is not a failure");
  assert.equal(P.fsStep(st, false, 20000), false);
});

// ---------- the input path calls nothing that forces layout or allocates objects of its own ----------
test("input path: no layout reads, no DOM queries, no stringify, no array building", () => {
  const path = [...html.matchAll(/\/\/ <input-path>([^]*?)\/\/ <\/input-path>/g)].map((m) => m[1]).join("\n");
  const banned = [/getBoundingClientRect/, /elementFromPoint/, /querySelector/, /innerHTML/, /offsetWidth|offsetHeight|clientWidth|clientHeight|scrollWidth/, /getComputedStyle/, /JSON\./, /\.map\(|\.filter\(|\.slice\(|\[\.\.\./, /setAttribute\(\s*"d"/, /createElement/];
  for (const b of banned) assert.ok(!b.test(path), `the input path uses ${b}`);
  assert.ok(path.length > 500, "the input path block exists");
  assert.ok(/requestAnimationFrame|coalesce/.test(path), "moves are coalesced to the frame");
});

// ---------- sideways, the pad is taken out of the grid: it must also drop its portrait grid placement ----------
// Portrait puts the pad in grid row 3, centred. The sideways grid has two rows, and an absolutely positioned grid child is laid out in its
// grid area: left there, the pad was a 0 x 0 box below the screen and no control was drawn (found by the browser suite, which CI does not run).
test("landscape: the pad's rule leaves the grid (no row 3, stretched), so its box is the whole room under the bar", () => {
  const css = between("<style>", "</style>"), at = css.indexOf("@media (orientation:landscape) and (pointer:coarse) and (max-height:520px)");
  assert.ok(at >= 0, "the sideways media block exists");
  const rule = (css.slice(at).match(/#pad, #pad\.on, #pad\.skin, #pad\.skin\.on \{([^}]*)\}/) || [])[1];
  assert.ok(rule, "the sideways #pad rule exists");
  for (const need of ["position:absolute", "grid-row:auto", "grid-column:auto", "justify-self:stretch", "align-self:stretch"]) assert.ok(rule.includes(need), `the sideways #pad rule has ${need}`);
  const base = (css.match(/\n\s*#pad \{([^}]*)\}/) || [])[1] || "";
  assert.ok(/grid-row:3/.test(base) && /justify-self:center/.test(base), "portrait still places the pad in row 3, centred (if this changes, revisit the sideways rule)");
});

// ---------- the pad must not cost the picture a second drawing pass (measured for real, in a browser, by qa/seat-layers.mjs in the Tether repo) ----------
test("sideways: the pad is two pieces, each ending before the picture starts, every skin", () => {
  const problems = [];
  for (const vp of [...VIEWPORTS.filter((v) => v.mode === "l"), { w: 851, h: 393 }, { w: 844, h: 390 }]) for (const [key, skin] of Object.entries(db)) for (const [an, aspect] of ASPECTS) {
    const W = vp.w, H = vp.h - P.BAR_H, plan = P.skinPlan(skin, "l", W, H, aspect), hands = P.skinHands(plan), box = P.fitBox(plan.pic.w, plan.pic.h, aspect), x = plan.pic.x + (plan.pic.w - box.w) / 2;
    if (hands.l > x + .5 || W - hands.r < x + box.w - .5) problems.push(`${key} ${an} ${W}x${vp.h}: a hand reaches over the picture`);
    for (const R of shown(P.skinRects(plan))) if (hands.right[R.i] ? R.f.x < W - hands.r : R.f.x + R.f.w > hands.l) problems.push(`${key} ${an} ${W}x${vp.h}: ${mine(R)} is cut off by its piece`);
  }
  assert.deepEqual(problems, []);
});
test("no layer or opacity around the whole pad sideways, and no opacity around it upright", () => {
  const css = between("<style>", "</style>"), side = css.slice(css.indexOf("@media (orientation:landscape) and (pointer:coarse) and (max-height:520px)"));
  assert.match(side, /#pad\.skin \{ transform:none; contain:layout style; \}/, "sideways #pad itself is no layer");
  for (const m of css.matchAll(/(?:^|[},])\s*#pad(?:\.[a-z]+)*\s*\{([^}]*)\}/g)) assert.ok(!/opacity|filter|will-change/.test(m[1]), "nothing on #pad that groups its layers: " + m[0]);
  const draw = between("function drawSkin(", "function drawPadCtl(");
  assert.match(draw, /const root = sv\("g", \{\}, svgs\[0\]\)/, "the group every control sits in has no opacity of its own");
});

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
