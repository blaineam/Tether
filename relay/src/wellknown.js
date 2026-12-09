// Native-app link association files, built from ../app-links.json so adding an app or a
// certificate fingerprint never touches routing code. Served by the Worker itself (not the
// static assets) so the content type is exact and nothing can redirect them.
import config from "../app-links.json" with { type: "json" };

const FP_RE = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;
const HEADERS = {
  "content-type": "application/json",
  "cache-control": "public, max-age=300",
  "x-content-type-options": "nosniff",
};

export function assetLinks(cfg = config) {
  const out = [];
  for (const a of cfg.android || []) {
    const fps = (a.sha256_cert_fingerprints || []).map((f) => String(f).toUpperCase());
    if (!a.package || fps.length === 0 || !fps.every((f) => FP_RE.test(f))) continue; // never publish a half-filled entry
    out.push({
      relation: ["delegate_permission/common.handle_all_urls"],
      target: { namespace: "android_app", package_name: a.package, sha256_cert_fingerprints: fps },
    });
  }
  return out;
}

export function appleAssociation(cfg = config) {
  const details = (cfg.apple || []).map((a) => ({
    appIDs: a.appIDs,
    // `components` is read by iOS 13+/macOS 10.15+/tvOS; `paths` is the legacy form.
    components: a.paths.map((p) => ({ "/": p })),
    paths: a.paths,
  }));
  return { applinks: { details } };
}

// Returns a Response for a well-known path, or null when the path is not one of ours.
export function wellKnown(url, cfg = config) {
  if (url.pathname === "/.well-known/assetlinks.json") {
    const body = assetLinks(cfg);
    // No fingerprints configured yet: 404 beats publishing a file Android would reject.
    if (body.length === 0) return new Response("not configured", { status: 404, headers: { "cache-control": "no-store" } });
    return new Response(JSON.stringify(body), { headers: HEADERS });
  }
  if (url.pathname === "/.well-known/apple-app-site-association") {
    return new Response(JSON.stringify(appleAssociation(cfg)), { headers: HEADERS });
  }
  return null;
}
