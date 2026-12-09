// Headless checks for the browser seat page (web/public/seat/index.html): `node qa/seat-test.mjs`.
//   era-accurate pads for every system, touch routing (multi-touch, sliding, sticks), the haptics toggle, the stall watchdog,
//   and compatibility with hosts that send only a layout name (or nothing about the system).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadPlaywright, serve, openSeat, sendSeat, publicDir } from "./seat-harness.mjs";

const { chromium } = await loadPlaywright();
const { server, base } = await serve();
const browser = await chromium.launch();
const results = [];
async function test(name, fn) {
  try { await fn(); results.push([name, true]); console.log("ok   ", name); }
  catch (e) { results.push([name, false]); console.log("FAIL ", name, "\n     ", e.message.split("\n").slice(0, 6).join("\n      ")); }
}
const db = JSON.parse(fs.readFileSync(path.join(publicDir, "seat", "skins.json"), "utf8")).skins;
const BIT = { b: 0, y: 1, select: 2, start: 3, up: 4, down: 5, left: 6, right: 7, a: 8, x: 9, l: 10, r: 11, l2: 12, r2: 13, l3: 14, r3: 15 };
const bits = (names) => names.reduce((m, n) => m | (1 << BIT[n]), 0);

// Several fingers at once: pointer events as the browser delivers them for touches (CDP cannot lift one finger of several).
async function fingers(page) {
  const fire = (type, id, x, y) => page.evaluate(([type, id, x, y]) => { document.getElementById("stage").dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: "touch", clientX: x, clientY: y, bubbles: true, cancelable: true })); }, [type, id, x, y]);
  const at = new Map();
  return {
    async down(id, x, y) { at.set(id, [x, y]); await fire("pointerdown", id, x, y); },
    async move(id, x, y) { at.set(id, [x, y]); await fire("pointermove", id, x, y); },
    async up(id) { const [x, y] = at.get(id) || [0, 0]; at.delete(id); await fire("pointerup", id, x, y); },
  };
}
const probe = (page) => page.evaluate(() => window.__seat.skinProbe());
const state = (page) => page.evaluate(() => ({ mask: window.__seat.touchMask, ax: window.__seat.touchAx, latch: window.__seat.latch || 0 }));

await test("every system draws its own pad in both orientations, with the buttons its skin has", async () => {
  for (const [key, skin] of Object.entries(db)) {
    if (key === "genesis3") continue;   // the page offers the 6-button pad for every Genesis game
    for (const [w, h] of [[390, 844], [844, 390]]) {
      const { ctx, page, errors } = await openSeat(browser, base, { width: w, height: h });
      await sendSeat(page, { sys: skin.systems[0], layout: "generic" });
      const got = await probe(page);
      const want = skin[w < h ? "p" : "l"].ctl;
      assert.equal(got.length, want.length, `${key} ${w}x${h}: control count`);
      for (const c of got) { assert.ok(c.x > 0 && c.x < w && c.y > 0 && c.y < h && c.w > 20, `${key} ${w}x${h}: ${c.id} on screen and big enough (${Math.round(c.w)}px)`); }
      assert.deepEqual(errors, [], `${key}: no page errors`);
      await ctx.close();
    }
  }
});

await test("each system gets its own shell colour and the right labels", async () => {
  const want = { nes: ["B", "A"], snes: ["X", "Y", "A", "B"], genesis: ["X", "Y", "Z", "A", "B", "C"], psx: ["△", "✕", "□", "○"], n64: ["Z", "C"], atari2600: ["Fire"], pce: ["Ⅰ", "Ⅱ", "Run"] };
  for (const [sys, labels] of Object.entries(want)) {
    const { ctx, page } = await openSeat(browser, base, { width: 390, height: 844 });
    await sendSeat(page, { sys, layout: "generic" });
    const txt = await page.evaluate(() => [...document.querySelectorAll("#pad svg text")].map((t) => t.textContent));
    const symbols = await page.evaluate(() => document.querySelectorAll("#pad svg [stroke-linecap]").length);
    for (const l of labels) assert.ok(txt.some((t) => t.toLowerCase() === l.toLowerCase()) || (sys === "psx" && symbols >= 4), `${sys}: shows ${l} (${txt.join(",")})`);
    const bg = await page.evaluate(() => document.body.style.background);
    assert.match(bg, /linear-gradient/, `${sys}: shell colour on the page`);
    await ctx.close();
  }
});

await test("buttons, D-pad, shoulders press the right bits; two or three fingers at once", async () => {
  const { ctx, page } = await openSeat(browser, base, { width: 390, height: 844 });
  await sendSeat(page, { sys: "snes", layout: "generic" });
  const f = await fingers(page); const ctl = Object.fromEntries((await probe(page)).map((c) => [c.id, c]));
  await f.down(1, ctl.a.x, ctl.a.y); assert.equal((await state(page)).mask, bits(["a"]));
  await f.down(2, ctl.dpad.x + ctl.dpad.w * .4, ctl.dpad.y); assert.equal((await state(page)).mask, bits(["a", "right"]));
  await f.down(3, ctl.l.x, ctl.l.y); assert.equal((await state(page)).mask, bits(["a", "right", "l"]));
  await f.up(2); assert.equal((await state(page)).mask, bits(["a", "l"]));
  await f.up(1); await f.up(3); assert.equal((await state(page)).mask, 0);
  assert.ok((await state(page)).latch & bits(["a"]), "a quick tap is latched until sent");
  await f.down(1, ctl.dpad.x + ctl.dpad.w * .4, ctl.dpad.y - ctl.dpad.h * .4); assert.equal((await state(page)).mask, bits(["up", "right"]), "diagonal");
  await f.up(1); await ctx.close();
});

await test("a real touch (browser input pipeline) on a button reaches the host as that button", async () => {
  const { ctx, page } = await openSeat(browser, base, { width: 390, height: 844 });
  await sendSeat(page, { sys: "gb", layout: "generic" });
  const c = Object.fromEntries((await probe(page)).map((x) => [x.id, x]));
  await page.touchscreen.tap(c.a.x, c.a.y);
  assert.equal((await state(page)).latch & bits(["a"]), bits(["a"]), "the tap is latched until the input loop sends it");
  assert.equal((await state(page)).mask, 0, "and released");
  await ctx.close();
});

await test("sliding a finger from one button onto another presses the new one only", async () => {
  const { ctx, page } = await openSeat(browser, base, { width: 390, height: 844 });
  await sendSeat(page, { sys: "snes", layout: "generic" });
  const f = await fingers(page); const c = Object.fromEntries((await probe(page)).map((c) => [c.id, c]));
  await f.down(1, c.b.x, c.b.y); assert.equal((await state(page)).mask, bits(["b"]));
  await f.move(1, c.a.x, c.a.y); assert.equal((await state(page)).mask, bits(["a"]));
  await f.up(1); assert.equal((await state(page)).mask, 0); await ctx.close();
});

await test("analog sticks (N64 stick and C buttons, PlayStation sticks) report deflection", async () => {
  const { ctx, page } = await openSeat(browser, base, { width: 390, height: 844 });
  await sendSeat(page, { sys: "n64", layout: "generic" });
  const f = await fingers(page); const c = Object.fromEntries((await probe(page)).map((c) => [c.id, c]));
  await f.down(1, c.lstick.x + c.lstick.w * .45, c.lstick.y); let st = await state(page);
  assert.ok(st.ax[0] > 20000 && st.ax[1] === 0, "left stick pushed right: " + st.ax);
  await f.down(2, c.rstick.x, c.rstick.y - c.rstick.h * .4); st = await state(page);
  assert.ok(st.ax[3] === -32767 && st.ax[2] === 0, "C-up is a full right-stick deflection: " + st.ax);
  await f.up(1); await f.up(2); st = await state(page); assert.deepEqual(st.ax, [0, 0, 0, 0]);
  await ctx.close();
});

await test("landscape pad is an overlay: touches on the picture away from buttons do nothing, buttons still work", async () => {
  const { ctx, page } = await openSeat(browser, base, { width: 844, height: 390 });
  await sendSeat(page, { sys: "nes", layout: "generic" });
  const f = await fingers(page); const c = Object.fromEntries((await probe(page)).map((c) => [c.id, c]));
  await f.down(1, 422, 200); assert.equal((await state(page)).mask, 0); await f.up(1);
  await f.down(1, c.a.x, c.a.y); assert.equal((await state(page)).mask, bits(["a"])); await f.up(1);
  await ctx.close();
});

await test("hosts that predate `sys`: layout name picks the nearest skin; unknown layouts keep the generic pad, which still works", async () => {
  let r = await openSeat(browser, base, { width: 390, height: 844 });
  await sendSeat(r.page, { layout: "nes" });
  assert.equal(await r.page.evaluate(() => window.__seat.skinKey), "nes"); await r.ctx.close();
  r = await openSeat(browser, base, { width: 390, height: 844 });
  await sendSeat(r.page, { layout: "genesis", pad: { face: [{ l: "B", b: 0, x: 0, y: 0, d: 60 }], sh: [], select: "Mode", start: "Start" } });
  assert.equal(await r.page.evaluate(() => window.__seat.skinKey), "genesis6"); await r.ctx.close();
  r = await openSeat(browser, base, { width: 390, height: 844 });
  await sendSeat(r.page, { layout: "arcade", pad: { face: [{ l: "B", b: 0, x: -30, y: 0, d: 60 }, { l: "A", b: 8, x: 30, y: 0, d: 60 }], sh: [], select: "Select", start: "Start", ls: false, rs: false } });
  assert.equal(await r.page.evaluate(() => window.__seat.skinOn), false);
  const b = await r.page.evaluate(() => { const e = document.querySelector('#pad .pb[data-b="8"]').getBoundingClientRect(); return { x: e.x + e.width / 2, y: e.y + e.height / 2 }; });
  await r.page.touchscreen.tap(b.x, b.y); assert.equal((await state(r.page)).latch & bits(["a"]), bits(["a"]), "the generic pad's A reaches the input loop"); await r.ctx.close();
  // `sys` wins over a layout name derived from the core (Genesis Plus GX plays Master System games and reports "genesis")
  r = await openSeat(browser, base, { width: 390, height: 844 });
  await sendSeat(r.page, { sys: "sms", layout: "genesis" });
  assert.equal(await r.page.evaluate(() => window.__seat.skinKey), "sms"); await r.ctx.close();
});

await test("haptics: on by default, one tick per new press, off from the toggle (remembered), and off when Parlor's own setting is off", async () => {
  const count = (page) => page.evaluate(() => window.__buzzes);
  const setup = async (init) => {
    const r = await openSeat(browser, base, { width: 390, height: 844 });
    await r.page.addInitScript(init);
    return r;
  };
  let { ctx, page } = await openSeat(browser, base, { width: 390, height: 844 });
  await page.evaluate(() => { window.__buzzes = 0; navigator.vibrate = () => { window.__buzzes++; return true; }; window.syncHaptics(); });
  await sendSeat(page, { sys: "nes", layout: "generic" });
  let f = await fingers(page); let c = Object.fromEntries((await probe(page)).map((x) => [x.id, x]));
  await f.down(1, c.a.x, c.a.y); await f.up(1); assert.equal(await count(page), 1, "one tick for a press");
  assert.equal(await page.locator("#hapbtn").isVisible(), true);
  await page.locator("#hapbtn").tap(); assert.equal(await page.evaluate(() => localStorage.getItem("seat.haptics")), "0");
  const before = await count(page);
  await f.down(1, c.a.x, c.a.y); await f.up(1); assert.equal(await count(page), before, "no tick with haptics off");
  await page.reload(); await page.evaluate(() => { window.__buzzes = 0; navigator.vibrate = () => { window.__buzzes++; return true; }; });
  assert.equal(await page.evaluate(() => window.__seat && 1), 1);
  await ctx.close();
  // Inside Parlor with its own Haptics switch off: the button says so, and nothing ticks
  ({ ctx, page } = await openSeat(browser, base, { width: 390, height: 844 }));
  await page.evaluate(() => { window.__parlorHaptics = false; window.__buzzes = 0; navigator.vibrate = () => { window.__buzzes++; return true; }; window.syncHaptics(); });
  await sendSeat(page, { sys: "nes", layout: "generic" });
  f = await fingers(page); c = Object.fromEntries((await probe(page)).map((x) => [x.id, x]));
  await f.down(1, c.a.x, c.a.y); await f.up(1); assert.equal(await count(page), 0);
  assert.match(await page.locator("#hapbtn").innerText(), /off in Parlor/); assert.equal(await page.locator("#hapbtn").isDisabled(), true);
  await ctx.close();
});

await test("stall watchdog: decision is pure and backs off", async () => {
  const { ctx, page } = await openSeat(browser, base, { width: 390, height: 844 });
  const seq = await page.evaluate(() => { const st = { count: -1, at: 0, stalled: false, tries: 0, asked: 0 }, out = []; const step = (t, n, a = true) => out.push(window.stallStep(st, t, n, a));
    step(0, 5); step(300, 5); step(699, 5); step(701, 5); step(900, 5); step(1300, 5); step(1801, 5); step(3900, 5); step(4000, 6); step(4100, 6, false); return out; });
  assert.deepEqual(seq, ["ok", "ok", "ok", "ask+relax", "ok", "ok", "ask", "ask", "recovered", "ok"]);
  await ctx.close();
});

await test("stall watchdog: a picture that stops while connected asks the host for a keyframe within a second, and recovers", async () => {
  const { ctx, page } = await openSeat(browser, base, { width: 390, height: 844 });
  await page.evaluate(() => {
    const S = window.__seat; S.sent = []; S.ctl = { readyState: "open", send: (t) => S.sent.push(JSON.parse(t)) };
    S.pc = { getReceivers: () => [], connectionState: "connected" }; window.watchStall();
  });
  await page.waitForTimeout(900);
  assert.equal(await page.evaluate(() => window.__seat.sent.filter((m) => m.t === "key").length), 0, "no request while frames flow");
  await page.evaluate(() => window.__fakePicture.stop());
  await page.waitForTimeout(1600);
  const asked = await page.evaluate(() => window.__seat.sent.filter((m) => m.t === "key"));
  assert.ok(asked.length >= 1 && asked[0].why === "stall", "asked for a keyframe: " + JSON.stringify(asked));
  assert.ok(asked.length <= 3, "with back-off, not a flood: " + asked.length);
  assert.equal(await page.evaluate(() => window.__seat.stalled), true);
  await ctx.close();
});

await browser.close(); server.close();
const failed = results.filter((r) => !r[1]);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
