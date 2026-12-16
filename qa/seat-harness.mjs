// Shared by the seat page's headless checks: serves web/public, loads the seat page in Chromium (touch emulation) and puts it in the
// state a connected guest would see (a stand-in picture, a seat message), without a host. Needs playwright(-core) and a Chromium:
// `npm i` in this folder, or point PLAYWRIGHT_MODULE at an installed copy (CI installs it; locally ~/.cache/haven-qa has one).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const here = path.dirname(fileURLToPath(import.meta.url));
export const publicDir = process.env.SEAT_PUBLIC || path.join(here, "..", "web", "public");

export async function loadPlaywright() {
  const req = createRequire(path.join(here, "x.js"));
  const tries = [process.env.PLAYWRIGHT_MODULE, "playwright", "playwright-core", path.join(process.env.HOME || "", ".cache/haven-qa/node_modules/playwright-core")].filter(Boolean);
  for (const t of tries) {
    try { const m = req(t); if (m.chromium) return m; } catch {}
    try { const m = await import(t.startsWith("/") ? pathToFileURL(req.resolve(t)).href : t); const c = m.chromium ? m : m.default; if (c && c.chromium) return c; } catch {}
  }
  throw new Error("playwright not found: run `npm i` in qa/ or set PLAYWRIGHT_MODULE");
}

export function serve() {
  const types = { ".html": "text/html", ".json": "application/json", ".js": "text/javascript", ".css": "text/css" };
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (p.endsWith("/")) p += "index.html";
    const f = path.join(publicDir, p);
    if (!f.startsWith(publicDir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404).end("no"); return; }
    res.writeHead(200, { "content-type": types[path.extname(f)] || "application/octet-stream", "cache-control": "no-cache" }).end(fs.readFileSync(f));
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({ server, base: "http://127.0.0.1:" + server.address().port })));
}

// A stand-in game picture: a small pixel scene on a canvas, fed to the page's <video>.
export const FAKE_PICTURE = `(() => {
  const c = document.createElement("canvas"); c.width = 256; c.height = 224; const g = c.getContext("2d");
  const draw = (t) => {
    g.fillStyle = "#5c94fc"; g.fillRect(0, 0, 256, 224);
    g.fillStyle = "#fff"; for (const [x, y] of [[30, 30], [140, 50], [200, 24]]) { g.fillRect(x, y, 36, 10); g.fillRect(x + 6, y - 6, 22, 8); }
    g.fillStyle = "#c84c0c"; for (let x = 0; x < 256; x += 16) for (let y = 192; y < 224; y += 16) { g.fillRect(x, y, 15, 15); }
    g.fillStyle = "#00a800"; g.fillRect(0, 184, 256, 8);
    g.fillStyle = "#fcbc00"; g.fillRect(60 + (t % 80), 160, 16, 24); g.fillStyle = "#e40058"; g.fillRect(60 + (t % 80), 152, 16, 10);
    g.fillStyle = "#000"; g.font = "8px monospace"; g.fillText("PARLOR DEMO  1-1", 8, 12);
  };
  let t = 0; draw(0); const iv = setInterval(() => draw(t += 2), 33);
  window.__fakePicture = { stop() { clearInterval(iv); } };
  return c.captureStream(30);
})()`;

export async function openSeat(browser, base, { width, height, system, layout = "generic", pad, title = "Demo game", lib = true, seat = 0 }) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36" });
  const page = await ctx.newPage();
  const errors = []; page.on("pageerror", (e) => errors.push(String(e))); page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(base + "/seat/index.html?c=ABCD#s=demo");
  await page.evaluate(async (fake) => {
    document.getElementById("join").style.display = "none"; document.getElementById("stage").style.display = "grid"; document.body.classList.add("live", "joined");
    document.getElementById("fs")?.remove();
    const S = window.__seat; S.live = true; S.stage = "live"; S.hud = true;
    const v = document.getElementById("v"); v.srcObject = eval(fake); v.muted = true; await v.play().catch(() => {});
    document.getElementById("veil").style.display = "none";
    S.fps = 60; S.kbps = 2300; S.lat = [28, 30, 31];
  }, FAKE_PICTURE);
  return { ctx, page, errors };
}

export async function sendSeat(page, msg) {
  await page.evaluate((m) => { window.onCtl(JSON.stringify(m)); }, { t: "seat", seat: 0, title: "Demo game", lib: true, ...msg });
  await page.waitForFunction(() => window.__seat.skinOn || !window.__seat.skinWanted, null, { timeout: 5000 });
  await page.waitForTimeout(150);
}
