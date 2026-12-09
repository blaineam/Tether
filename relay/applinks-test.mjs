// Native-app link association: well-known files, headers, and the shipped config. Run: node applinks-test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import w from "./src/index.js";
import { assetLinks, appleAssociation } from "./src/wellknown.js";

const env = {}; // no ASSETS binding: anything not handled falls to 404
const get = (p) => w.fetch(new Request("https://r.example" + p), env);
const FP = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, "0").toUpperCase()).join(":");

// Apple association: exact content type, no redirect, correct ids and path.
let r = await get("/.well-known/apple-app-site-association");
assert.equal(r.status, 200);
assert.equal(r.headers.get("content-type"), "application/json");
assert.equal(r.redirected, false);
const aasa = await r.json();
assert.deepEqual(aasa.applinks.details[0].appIDs, ["8ZVSPZYSVF.com.blainemiller.parlor"]);
assert.deepEqual(aasa.applinks.details[0].components, [{ "/": "/parlor/*" }]);
assert.deepEqual(aasa.applinks.details[0].paths, ["/parlor/*"]);

// assetlinks: entry published only when fingerprints are valid; lowercase is normalised.
const cfg = { android: [{ package: "com.blainemiller.parlor", sha256_cert_fingerprints: [FP.toLowerCase()] }] };
assert.deepEqual(assetLinks(cfg), [{
  relation: ["delegate_permission/common.handle_all_urls"],
  target: { namespace: "android_app", package_name: "com.blainemiller.parlor", sha256_cert_fingerprints: [FP] },
}]);
assert.deepEqual(assetLinks({ android: [{ package: "x.y", sha256_cert_fingerprints: [] }] }), []);
assert.deepEqual(assetLinks({ android: [{ package: "x.y", sha256_cert_fingerprints: ["nope"] }] }), []);
assert.equal(appleAssociation({ apple: [] }).applinks.details.length, 0);

// Shipped config: valid shape, and /assetlinks.json is 404 (not a broken file) until fingerprints are filled in.
const shipped = JSON.parse(readFileSync(new URL("./app-links.json", import.meta.url)));
assert.equal(shipped.android[0].package, "com.blainemiller.parlor");
r = await get("/.well-known/assetlinks.json");
if (shipped.android[0].sha256_cert_fingerprints.length === 0) assert.equal(r.status, 404);
else { assert.equal(r.status, 200); assert.equal(r.headers.get("content-type"), "application/json"); assert.ok((await r.json()).length > 0); }

// Other routes unaffected.
assert.equal((await get("/api/new")).status, 200);
assert.equal((await get("/.well-known/other")).status, 404);
console.log("app-links checks ok");
