// Renders the seat page for every system in both orientations (and a tablet) and saves PNGs: `node qa/seat-shots.mjs [outDir] [system...]`.
import fs from "node:fs";
import path from "node:path";
import { loadPlaywright, serve, openSeat, sendSeat, publicDir } from "./seat-harness.mjs";

const out = path.resolve(process.argv[2] || "qa/out/seat");
const only = process.argv.slice(3);
fs.mkdirSync(out, { recursive: true });
const db = JSON.parse(fs.readFileSync(path.join(publicDir, "seat", "skins.json"), "utf8")).skins;
const systems = Object.values(db).flatMap((s) => s.systems).filter((s, i, a) => a.indexOf(s) === i);
const wanted = (only.length ? only : [...systems, "generic"]);
const { chromium } = await loadPlaywright();
const { server, base } = await serve();
const browser = await chromium.launch();
const sizes = { portrait: [390, 844], landscape: [844, 390], tablet: [820, 1180] };
let n = 0;
try {
  for (const sys of wanted) {
    for (const [name, [width, height]] of Object.entries(sizes)) {
      const { ctx, page, errors } = await openSeat(browser, base, { width, height });
      await sendSeat(page, sys === "generic" ? { layout: "generic" } : { sys, layout: "generic" });
      await page.screenshot({ path: path.join(out, `${sys}-${name}.png`) });
      if (errors.length) console.log(sys, name, "errors:", errors.join(" | "));
      await ctx.close(); n++;
    }
  }
} finally { await browser.close(); server.close(); }
console.log("wrote", n, "screenshots to", out);
