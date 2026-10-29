// Bandwidth Guardian — Health Check Unit Tests
// Tests deriveHealthUrl(), parseProxyIdentity(), and protocol.js helpers.
// Run with: node test-health-check.js
// Zero external dependencies beyond protocol.js (which is also zero-dependency).

"use strict";

const assert  = require("assert");
const path    = require("path");

// ── Load protocol.js ──────────────────────────────────────────────────────────
// protocol.js exposes BwProtocol on globalThis when loaded via require().
// We use a minimal module wrapper so require() works without the ES module shim.
const protocolSrc = require("fs").readFileSync(
  path.join(__dirname, "protocol.js"), "utf8"
);
// Strip ES module export keywords (not valid in CJS/Node script context),
// then eval into globalThis so BwProtocol is available.
const cjsSrc = protocolSrc
  .replace(/^export\s+\{[^}]*\};?\s*$/gm, "")
  .replace(/^export\s+(function|const|class)\s+/gm, "$1 ");
// eslint-disable-next-line no-new-func
new Function(cjsSrc)();

const {
  parseFeatures,
  parseApiVersion,
  isKnownProxyBody,
  isKnownProxyService,
  readOriginalSize,
  readBytesSaved,
  readCompressedSize,
  IDENTITY_HEADERS,
  TELEMETRY,
} = globalThis.BwProtocol;

// ── Inline deriveHealthUrl (from options.js — zero deps) ──────────────────────

function deriveHealthUrl(proxyBase) {
  try {
    const u = new URL(proxyBase);
    const parts = u.pathname.replace(/\/+$/, "").split("/");
    parts[parts.length - 1] = "health";
    u.pathname = parts.join("/");
    u.search   = "";
    return u.toString();
  } catch {
    return null;
  }
}

// ── Minimal shims ─────────────────────────────────────────────────────────────

// Fetch API Headers shim (for parseProxyIdentity using res.headers.get())
class MockHeaders {
  constructor(map = {}) {
    this._map = {};
    Object.entries(map).forEach(([k, v]) => { this._map[k.toLowerCase()] = v; });
  }
  get(name) { return this._map[name.toLowerCase()] ?? null; }
}

function makeRes(headers = {}) {
  return { headers: new MockHeaders(headers) };
}

// webRequest-style header array shim (for readOriginalSize / readBytesSaved)
function makeWebRequestHeaders(map = {}) {
  return Object.entries(map).map(([name, value]) => ({ name, value: String(value) }));
}

// ── parseProxyIdentity (mirrors options.js exactly) ───────────────────────────

function parseProxyIdentity(res, body, isHealthEndpoint = false) {
  const hBackend  = res.headers.get(IDENTITY_HEADERS.BACKEND)  || null;
  const hVersion  = res.headers.get(IDENTITY_HEADERS.VERSION)  || null;
  const hApiVer   = res.headers.get(IDENTITY_HEADERS.API)      || null;
  const hFeatures = parseFeatures(res.headers.get(IDENTITY_HEADERS.FEATURES));

  if (hBackend) {
    return { backend: hBackend, version: hVersion, apiVersion: hApiVer,
             features: hFeatures, identityConfirmed: true, source: "headers" };
  }

  if (isHealthEndpoint) {
    try {
      const json = JSON.parse(body);
      const svc  = json.service || json.name || null;
      if (svc && isKnownProxyService(svc)) {
        return {
          backend:           svc,
          version:           json.version || null,
          apiVersion:        parseApiVersion(json),
          features:          Array.isArray(json.features) ? json.features : [],
          identityConfirmed: true,
          source:            "health-json",
        };
      }
    } catch { /* not JSON */ }
  }

  if (isKnownProxyBody(body)) {
    return { backend: "Bandwidth Proxy 2", version: null, apiVersion: null,
             features: [], identityConfirmed: false, source: "body-text" };
  }

  return null;
}

// ─────────────────────────────────────────────────────────────────────────────

console.log("=== Running Health Check Unit Tests ===");
let passed = 0;
let failed = 0;

function test(label, fn) {
  try {
    fn();
    console.log(`  ✔ ${label}`);
    passed++;
  } catch (e) {
    console.error(`  ✖ ${label}`);
    console.error(`    ${e.message}`);
    failed++;
  }
}

// ── deriveHealthUrl ───────────────────────────────────────────────────────────

console.log("\nderiveHealthUrl()");

test("standard Netlify /api/index → /api/health", () => {
  assert.strictEqual(
    deriveHealthUrl("https://proxy.example.com/api/index"),
    "https://proxy.example.com/api/health"
  );
});

test("trailing slash is stripped before substitution", () => {
  assert.strictEqual(
    deriveHealthUrl("https://proxy.example.com/api/index/"),
    "https://proxy.example.com/api/health"
  );
});

test("query string is stripped from health URL", () => {
  assert.strictEqual(
    deriveHealthUrl("https://proxy.example.com/api/index?url=foo&q=40"),
    "https://proxy.example.com/api/health"
  );
});

test("root-level proxy path", () => {
  assert.strictEqual(
    deriveHealthUrl("https://proxy.example.com/proxy"),
    "https://proxy.example.com/health"
  );
});

test("preserves scheme and host", () => {
  const result = deriveHealthUrl("http://localhost:8080/api/compress");
  assert.strictEqual(result, "http://localhost:8080/api/health");
});

test("invalid URL returns null", () => {
  assert.strictEqual(deriveHealthUrl("not-a-url"), null);
});

test("blank string returns null", () => {
  assert.strictEqual(deriveHealthUrl(""), null);
});

// ── parseProxyIdentity — x-bh-* headers (modern proxy) ───────────────────────

console.log("\nparseProxyIdentity() — x-bh-* headers");

test("returns verified identity from x-bh-* headers", () => {
  const res = makeRes({
    "x-bh-backend":  "Bandwidth Proxy 2",
    "x-bh-version":  "2.1.0",
    "x-bh-api":      "2",
    "x-bh-features": "webp,grayscale,maxwidth,stats",
  });
  const id = parseProxyIdentity(res, "", false);
  assert.ok(id, "should return identity");
  assert.strictEqual(id.backend, "Bandwidth Proxy 2");
  assert.strictEqual(id.version, "2.1.0");
  assert.strictEqual(id.apiVersion, "2");
  assert.deepStrictEqual(id.features, ["webp", "grayscale", "maxwidth", "stats"]);
  assert.strictEqual(id.identityConfirmed, true);
  assert.strictEqual(id.source, "headers");
});

test("trims whitespace from x-bh-features", () => {
  const res = makeRes({ "x-bh-backend": "BP2", "x-bh-features": " webp , grayscale , stats " });
  const id = parseProxyIdentity(res, "", false);
  assert.deepStrictEqual(id.features, ["webp", "grayscale", "stats"]);
});

test("empty x-bh-features gives empty array", () => {
  const res = makeRes({ "x-bh-backend": "BP2", "x-bh-features": "" });
  const id = parseProxyIdentity(res, "", false);
  assert.deepStrictEqual(id.features, []);
});

test("missing optional headers are null", () => {
  const res = makeRes({ "x-bh-backend": "BP2" });
  const id = parseProxyIdentity(res, "", false);
  assert.strictEqual(id.version, null);
  assert.strictEqual(id.apiVersion, null);
});

// ── parseProxyIdentity — /api/health JSON endpoint ────────────────────────────

console.log("\nparseProxyIdentity() — /api/health JSON");

test("parses standard health JSON (bandwidth-hero-proxy format)", () => {
  const res  = makeRes({});
  const body = JSON.stringify({ status: "ok", service: "bandwidth-hero-proxy", version: "2.0.0" });
  const id   = parseProxyIdentity(res, body, true);
  assert.ok(id, "should return identity");
  assert.strictEqual(id.backend, "bandwidth-hero-proxy");
  assert.strictEqual(id.version, "2.0.0");
  assert.strictEqual(id.identityConfirmed, true);
  assert.strictEqual(id.source, "health-json");
});

test("parses health JSON with apiVersion field", () => {
  const res  = makeRes({});
  const body = JSON.stringify({ service: "bandwidth-hero-proxy", version: "2.1.0", apiVersion: "2" });
  const id   = parseProxyIdentity(res, body, true);
  assert.strictEqual(id.apiVersion, "2");
});

test("parses health JSON with api_version snake_case field", () => {
  const res  = makeRes({});
  const body = JSON.stringify({ service: "bandwidth-hero-proxy", version: "2.1.0", api_version: "2" });
  const id   = parseProxyIdentity(res, body, true);
  assert.strictEqual(id.apiVersion, "2");
});

test("parses health JSON with features array", () => {
  const res  = makeRes({});
  const body = JSON.stringify({ service: "bh-proxy", version: "3.0.0", features: ["webp", "grayscale"] });
  const id   = parseProxyIdentity(res, body, true);
  assert.deepStrictEqual(id.features, ["webp", "grayscale"]);
});

test("health JSON with unrecognised service name returns null", () => {
  const res  = makeRes({});
  const body = JSON.stringify({ service: "nginx", version: "1.0" });
  const id   = parseProxyIdentity(res, body, true);
  assert.strictEqual(id, null);
});

test("malformed JSON body when isHealthEndpoint=true falls through to body-text check", () => {
  // Body is not valid JSON but does NOT contain the sentinel — should return null
  const res  = makeRes({});
  const body = "not json and not the sentinel";
  const id   = parseProxyIdentity(res, body, true);
  assert.strictEqual(id, null);
});

test("health JSON body is ALSO checked for body-text sentinel when isHealthEndpoint=false", () => {
  // The sentinel string "bandwidth-hero-proxy" appears inside the JSON — body-text
  // fallback correctly detects it and returns a Reachable identity.
  const res  = makeRes({});
  const body = JSON.stringify({ service: "bandwidth-hero-proxy", version: "2.0.0" });
  const id   = parseProxyIdentity(res, body, false);
  // The sentinel IS present in the JSON string, so body-text detection fires.
  // This is correct — the proxy is Reachable. Stage 2 will upgrade to Verified.
  assert.ok(id, "should detect sentinel in JSON body text");
  assert.strictEqual(id.source, "body-text");
  assert.strictEqual(id.identityConfirmed, false);
});

// ── parseProxyIdentity — Legacy body-text fallback ───────────────────────────

console.log("\nparseProxyIdentity() — legacy body-text");

test("legacy proxy: body === 'bandwidth-hero-proxy' (exact)", () => {
  const res  = makeRes({});
  const body = "bandwidth-hero-proxy";
  const id   = parseProxyIdentity(res, body, false);
  assert.ok(id, "should return identity");
  assert.strictEqual(id.backend, "Bandwidth Proxy 2");
  assert.strictEqual(id.identityConfirmed, false, "body-text match is Reachable, not Verified");
  assert.strictEqual(id.source, "body-text");
});

test("legacy proxy: sentinel in longer body", () => {
  const res  = makeRes({});
  const body = "OK bandwidth-hero-proxy running";
  const id   = parseProxyIdentity(res, body, false);
  assert.ok(id);
  assert.strictEqual(id.source, "body-text");
});

test("legacy proxy: version and features are null/empty", () => {
  const res  = makeRes({});
  const id   = parseProxyIdentity(res, "bandwidth-hero-proxy", false);
  assert.strictEqual(id.version, null);
  assert.strictEqual(id.apiVersion, null);
  assert.deepStrictEqual(id.features, []);
});

// ── parseProxyIdentity — Unrecognised server ──────────────────────────────────

console.log("\nparseProxyIdentity() — unrecognised server");

test("unknown server body returns null", () => {
  const res = makeRes({});
  assert.strictEqual(parseProxyIdentity(res, "Welcome to nginx!", false), null);
});

test("empty body returns null", () => {
  const res = makeRes({});
  assert.strictEqual(parseProxyIdentity(res, "", false), null);
});

// ── Priority: x-bh-* headers win over health JSON ────────────────────────────

console.log("\nparseProxyIdentity() — header priority over JSON");

test("x-bh-backend header takes priority over health JSON body", () => {
  const res  = makeRes({ "x-bh-backend": "Custom Proxy", "x-bh-version": "9.0.0" });
  const body = JSON.stringify({ service: "bandwidth-hero-proxy", version: "2.0.0" });
  const id   = parseProxyIdentity(res, body, true);
  assert.strictEqual(id.backend, "Custom Proxy");
  assert.strictEqual(id.version, "9.0.0");
  assert.strictEqual(id.source, "headers");
});

// ── Backward compatibility: proxy without /api/health ─────────────────────────

console.log("\nBackward compatibility");

test("proxy without /api/health: Stage 1 body-text match is sufficient (Reachable)", () => {
  // Simulates: Stage 1 returns body-text, Stage 2 would 404 or fail
  const stage1Res   = makeRes({});
  const stage1Body  = "bandwidth-hero-proxy";
  const stage1Id    = parseProxyIdentity(stage1Res, stage1Body, false);
  assert.ok(stage1Id, "should detect proxy");
  assert.strictEqual(stage1Id.identityConfirmed, false); // → Reachable chip
});

test("proxy with /api/health: Stage 2 upgrades to Verified", () => {
  const stage1Res  = makeRes({});
  const stage1Id   = parseProxyIdentity(stage1Res, "bandwidth-hero-proxy", false);

  // Simulate Stage 2 /api/health response
  const hRes   = makeRes({});
  const hBody  = JSON.stringify({ service: "bandwidth-hero-proxy", version: "2.0.0" });
  const healthId = parseProxyIdentity(hRes, hBody, true);

  // Merge (as done in runHealthCheck)
  const finalId = { ...stage1Id, ...healthId };
  assert.strictEqual(finalId.identityConfirmed, true);  // → Verified chip
  assert.strictEqual(finalId.version, "2.0.0");
});

test("modern proxy with x-bh-* headers: immediately Verified without Stage 2", () => {
  const res = makeRes({
    "x-bh-backend":  "Future Proxy",
    "x-bh-version":  "3.0.0",
    "x-bh-features": "webp,grayscale",
  });
  const id = parseProxyIdentity(res, "", false);
  assert.strictEqual(id.identityConfirmed, true);
  assert.strictEqual(id.source, "headers");
});

// ─────────────────────────────────────────────────────────────────────────────

// ── parseApiVersion — all key aliases ────────────────────────────────────────

console.log("\nparseApiVersion() — JSON key aliases");

test("reads api (integer) — Bandwidth Proxy 2 health.js format", () => {
  assert.strictEqual(parseApiVersion({ api: 1 }), "1");
});

test("reads apiVersion (camelCase) — future format", () => {
  assert.strictEqual(parseApiVersion({ apiVersion: "2" }), "2");
});

test("reads api_version (snake_case) — future format", () => {
  assert.strictEqual(parseApiVersion({ api_version: "3" }), "3");
});

test("api takes priority over apiVersion when both present", () => {
  // First key in API_VERSION_JSON_KEYS wins
  assert.strictEqual(parseApiVersion({ api: 1, apiVersion: "2" }), "1");
});

test("returns null when no known key is present", () => {
  assert.strictEqual(parseApiVersion({ version: "2.0.0" }), null);
});

test("returns null for empty object", () => {
  assert.strictEqual(parseApiVersion({}), null);
});

test("health JSON with api integer: full parse via parseProxyIdentity", () => {
  // Simulates the /api/health response from Bandwidth Proxy 2 health.js
  const res  = makeRes({});
  const body = JSON.stringify({
    status: "ok", service: "Bandwidth Proxy 2",
    version: "2.0.0", api: 1,
    features: ["webp", "grayscale", "maxwidth", "stats"],
  });
  const id = parseProxyIdentity(res, body, true);
  assert.ok(id, "should parse");
  assert.strictEqual(id.apiVersion, "1");
  assert.strictEqual(id.version, "2.0.0");
  assert.strictEqual(id.identityConfirmed, true);
  assert.deepStrictEqual(id.features, ["webp", "grayscale", "maxwidth", "stats"]);
});

// ── isKnownProxyBody / isKnownProxyService ────────────────────────────────────

console.log("\nprotocol.js helpers — body & service detection");

test("isKnownProxyBody: matches bandwidth-hero-proxy sentinel", () => {
  assert.strictEqual(isKnownProxyBody("bandwidth-hero-proxy"), true);
});

test("isKnownProxyBody: matches sentinel embedded in JSON string", () => {
  assert.strictEqual(isKnownProxyBody('{"service":"bandwidth-hero-proxy"}'), true);
});

test("isKnownProxyBody: rejects random server response", () => {
  assert.strictEqual(isKnownProxyBody("Welcome to nginx!"), false);
});

test("isKnownProxyService: matches 'Bandwidth Proxy 2'", () => {
  assert.strictEqual(isKnownProxyService("Bandwidth Proxy 2"), true);
});

test("isKnownProxyService: matches 'bandwidth-hero-proxy'", () => {
  assert.strictEqual(isKnownProxyService("bandwidth-hero-proxy"), true);
});

test("isKnownProxyService: rejects unrelated service name", () => {
  assert.strictEqual(isKnownProxyService("nginx"), false);
});

// ── parseFeatures ─────────────────────────────────────────────────────────────

console.log("\nparseFeatures() — edge cases");

test("parses comma-separated feature string", () => {
  assert.deepStrictEqual(parseFeatures("webp,grayscale,maxwidth,stats"),
    ["webp", "grayscale", "maxwidth", "stats"]);
});

test("trims whitespace around feature tokens", () => {
  assert.deepStrictEqual(parseFeatures(" webp , grayscale "), ["webp", "grayscale"]);
});

test("lowercases feature tokens", () => {
  assert.deepStrictEqual(parseFeatures("WebP,Grayscale"), ["webp", "grayscale"]);
});

test("returns empty array for null input", () => {
  assert.deepStrictEqual(parseFeatures(null), []);
});

test("returns empty array for empty string", () => {
  assert.deepStrictEqual(parseFeatures(""), []);
});

// ── readOriginalSize / readBytesSaved — telemetry header fallback ─────────────

console.log("\nreadOriginalSize() / readBytesSaved() — fallback chain");

test("prefers x-bh-original-size over x-original-size when both present", () => {
  const headers = makeWebRequestHeaders({
    "x-bh-original-size": 5000,
    "x-original-size":    4000,   // legacy — should be ignored
  });
  assert.strictEqual(readOriginalSize(headers), 5000);
});

test("falls back to x-original-size when x-bh-original-size absent", () => {
  const headers = makeWebRequestHeaders({ "x-original-size": 3500 });
  assert.strictEqual(readOriginalSize(headers), 3500);
});

test("prefers x-bh-bytes-saved over x-bytes-saved when both present", () => {
  const headers = makeWebRequestHeaders({
    "x-bh-bytes-saved": 2000,
    "x-bytes-saved":    1500,   // legacy — should be ignored
  });
  assert.strictEqual(readBytesSaved(headers), 2000);
});

test("falls back to x-bytes-saved when x-bh-bytes-saved absent", () => {
  const headers = makeWebRequestHeaders({ "x-bytes-saved": 1200 });
  assert.strictEqual(readBytesSaved(headers), 1200);
});

test("modern headers only — both helpers return correct values", () => {
  const headers = makeWebRequestHeaders({
    "x-bh-original-size": 8000,
    "x-bh-bytes-saved":   3000,
  });
  assert.strictEqual(readOriginalSize(headers), 8000);
  assert.strictEqual(readBytesSaved(headers), 3000);
});

test("legacy headers only — both helpers return correct values", () => {
  const headers = makeWebRequestHeaders({
    "x-original-size": 7000,
    "x-bytes-saved":   2800,
  });
  assert.strictEqual(readOriginalSize(headers), 7000);
  assert.strictEqual(readBytesSaved(headers), 2800);
});

test("missing headers — both helpers return null", () => {
  const headers = makeWebRequestHeaders({ "content-type": "image/webp" });
  assert.strictEqual(readOriginalSize(headers), null);
  assert.strictEqual(readBytesSaved(headers), null);
});

test("readCompressedSize reads x-bh-compressed-size", () => {
  const headers = makeWebRequestHeaders({ "x-bh-compressed-size": 1500 });
  assert.strictEqual(readCompressedSize(headers), 1500);
});

test("readCompressedSize returns null when header absent", () => {
  const headers = makeWebRequestHeaders({ "content-type": "image/webp" });
  assert.strictEqual(readCompressedSize(headers), null);
});

// ─────────────────────────────────────────────────────────────────────────────

console.log(`\n${"─".repeat(50)}`);
if (failed === 0) {
  console.log(`[SUCCESS] All ${passed} health check tests passed.`);
} else {
  console.log(`[FAIL] ${failed} test(s) failed, ${passed} passed.`);
  process.exit(1);
}
