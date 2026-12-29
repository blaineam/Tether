// What the guest's phone has to do for every video frame: `node qa/seat-layers.mjs` (needs a browser: see seat-harness.mjs; CHROME_PATH picks one).
// A pad drawn over the picture, or an opacity around several layers, makes the browser draw each frame twice: into a side buffer, then onto the
// screen. A computer hides that, a phone drops to half the frame rate. So, for every system and the generic pad, upright and sideways, idle and
// with a button held: one drawing pass per frame, and no piece of the pad over the picture.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadPlaywright, serve, openSeat, sendSeat, publicDir } from "./seat-harness.mjs";

const { chromium } = await loadPlaywright();
const { server, base } = await serve();
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const db = JSON.parse(fs.readFileSync(path.join(publicDir, "seat", "skins.json"), "utf8")).skins;

// Frames shown and drawing passes made during `ms`, read from the browser's own trace of its display compositor.
async function passes(cdp, ms) {
  const n = { frames: 0, passes: 0 };
  const take = (d) => { for (const e of d.value) if (e.ph === "X") { if (e.name === "DirectRenderer::DrawFrame") n.frames++; else if (e.name === "DirectRenderer::DrawRenderPass") n.passes++; } };
  cdp.on("Tracing.dataCollected", take);
  await cdp.send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { includedCategories: ["viz"] } });
  await new Promise((r) => setTimeout(r, ms));
  const done = new Promise((r) => cdp.once("Tracing.tracingComplete", r)); await cdp.send("Tracing.end"); await done;
  cdp.off("Tracing.dataCollected", take); return n;
}
const fire = (page, type, x, y) => page.evaluate(([type, x, y]) => { (document.elementFromPoint(x, y) || document.getElementById("stage")).dispatchEvent(new PointerEvent(type, { pointerId: 1, pointerType: "touch", clientX: x, clientY: y, bubbles: true, cancelable: true })); }, [type, x, y]);

const cases = Object.entries(db).filter(([k]) => k !== "genesis3").map(([k, s]) => [k, { sys: s.systems[0], layout: "generic" }]);
cases.push(["generic pad", { layout: "arcade", pad: { face: [{ l: "B", b: 0, x: -30, y: 0, d: 60 }, { l: "A", b: 8, x: 30, y: 0, d: 60 }], sh: [{ l: "L", b: 10 }, { l: "R", b: 11, right: true }], select: "Select", start: "Start", ls: false, rs: false } }]);
const problems = []; let checked = 0;
async function check([key, msg], w, h) {
  const tag = `${key} ${w > h ? "sideways" : "upright"}`, { ctx, page, errors } = await openSeat(browser, base, { width: w, height: h });
  await sendSeat(page, msg);
  const cdp = await ctx.newCDPSession(page), idle = await passes(cdp, 350);
  const spot = await page.evaluate(() => {
    const S = window.__seat; if (S.skinOn) { const b = S.skinProbe().find((c) => c.k === "button"); return [b.x, b.y]; }
    const r = document.querySelector("#pad .face .pb").getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2];
  });
  await fire(page, "pointerdown", ...spot); await page.waitForTimeout(60);
  assert.notEqual(await page.evaluate(() => window.__seat.touchMask), 0, `${tag}: the button is held`);
  const held = await passes(cdp, 350);
  for (const [when, n] of [["idle", idle], ["button held", held]]) {
    if (n.frames < 5) problems.push(`${tag}, ${when}: only ${n.frames} frames seen, nothing measured`);
    else if (n.passes > n.frames * 1.1) problems.push(`${tag}, ${when}: ${(n.passes / n.frames).toFixed(1)} drawing passes per frame`);
  }
  const over = await page.evaluate(() => {
    const v = document.getElementById("v"), b = v.getBoundingClientRect(), k = Math.min(b.width / v.videoWidth, b.height / v.videoHeight), pw = v.videoWidth * k, ph = v.videoHeight * k;
    const x0 = b.left + (b.width - pw) / 2, y0 = b.top + (b.height - ph) / 2, pad = document.getElementById("pad"), side = pad.querySelectorAll(".hand, .col");
    return [...(innerWidth > innerHeight ? side : [pad])].filter((e) => { const r = e.getBoundingClientRect(); return r.left < x0 + pw - .5 && r.right > x0 + .5 && r.top < y0 + ph - .5 && r.bottom > y0 + .5; }).map((e) => e.className);
  });
  if (over.length) problems.push(`${tag}: over the picture: ${over.join(", ")}`);
  const bad = errors.filter((e) => !/404/.test(e)); if (bad.length) problems.push(`${tag}: ${bad.join("; ")}`);   // 404: the stand-in server has no favicon
  checked++; await ctx.close();
}
const only = process.argv[2];   // "sideways" or "upright": half of it
for (const [turn, w, h] of [["sideways", 851, 393], ["upright", 393, 851]]) if (!only || only === turn) for (const c of cases) await check(c, w, h);
await browser.close(); server.close();
console.log(problems.length ? problems.join("\n") : `ok    one drawing pass per frame, nothing over the picture: ${checked} pads`);
process.exit(problems.length ? 1 : 0);
