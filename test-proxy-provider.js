// Bandwidth Guardian — Proxy Provider Regression Tests
// Run with: node test-proxy-provider.js
// Executed in pure Node.js context with zero external dependencies.

const assert = require("assert");

// Load the Proxy Provider module
require("./proxy-provider.js");
const provider = globalThis.BwProxyProvider;

if (!provider) {
  console.error("[FAIL] BwProxyProvider is not defined on globalThis.");
  process.exit(1);
}

const settings = {
  enabled:         true,
  proxyBase:       "https://proxy.example.com/api",
  quality:         60,
  grayscale:       true,
  maxWidth:        1200,
  excludeDomains:  "google.com facebook.com",
  isWebpSupported: true
};

console.log("=== Running Proxy Provider Regression Tests ===");

try {
  // ── 1. normalizeUrl Tests ──────────────────────────────────────────────────
  console.log("Testing normalizeUrl()...");
  
  // Absolute URLs
  assert.strictEqual(provider.normalizeUrl("https://example.com/img.png"), "https://example.com/img.png");
  assert.strictEqual(provider.normalizeUrl("http://example.com/img.png"), "http://example.com/img.png");
  
  // Protocol-relative URLs
  assert.strictEqual(provider.normalizeUrl(" //example.com/img.png  "), "https://example.com/img.png");
  
  // Mock global window object to test relative browser URL resolution
  globalThis.window = {
    location: {
      href: "https://test.com/path/index.html",
      protocol: "https:"
    }
  };
  
  // Relative paths
  assert.strictEqual(provider.normalizeUrl("/img.png"), "https://test.com/img.png");
  assert.strictEqual(provider.normalizeUrl("../avatar.jpg"), "https://test.com/avatar.jpg");
  assert.strictEqual(provider.normalizeUrl("sub/pic.png"), "https://test.com/path/sub/pic.png");
  assert.strictEqual(provider.normalizeUrl("//cdn.org/pic.png"), "https://cdn.org/pic.png");
  
  // Malformed URLs (should degrade gracefully and return input or throw safe fallback)
  assert.strictEqual(provider.normalizeUrl("not-a-valid-url"), "https://test.com/path/not-a-valid-url");
  
  // Clean up global mock
  delete globalThis.window;

  // ── 2. shouldCompress Tests ────────────────────────────────────────────────
  console.log("Testing shouldCompress()...");
  assert.strictEqual(provider.shouldCompress("https://example.com/pic.jpg", settings), true);
  
  // data: and blob: URLs
  assert.strictEqual(provider.shouldCompress("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUA", settings), false);
  assert.strictEqual(provider.shouldCompress("blob:https://example.com/d3b07384-d113-4c4f-a2e6", settings), false);

  // Tracking pixels
  assert.strictEqual(provider.shouldCompress("https://google-analytics.com/collect", settings), false);
  assert.strictEqual(provider.shouldCompress("https://example.com/cleardot.gif", settings), false);
  
  // Excluded domains
  assert.strictEqual(provider.shouldCompress("https://google.com/logo.png", settings), false);
  assert.strictEqual(provider.shouldCompress("https://sub.facebook.com/avatar.png", settings), false);
  
  // SVGs/ICOs/Favicons
  assert.strictEqual(provider.shouldCompress("https://example.com/icon.ico", settings), false);
  assert.strictEqual(provider.shouldCompress("https://example.com/vector.svg", settings), false);
  assert.strictEqual(provider.shouldCompress("https://example.com/favicon.png", settings), false);
  assert.strictEqual(provider.shouldCompress("https://example.com/logo.svg?size=small", settings), false);
  
  // Non-image resources (like .js, .css, .html)
  assert.strictEqual(provider.shouldCompress("https://example.com/script.js", settings), false);
  assert.strictEqual(provider.shouldCompress("https://example.com/styles.css", settings), false);
  assert.strictEqual(provider.shouldCompress("https://example.com/index.html", settings), false);
  
  // Loop prevention
  assert.strictEqual(provider.shouldCompress("https://proxy.example.com/api?url=...", settings), false);
  
  // Disabled state
  assert.strictEqual(provider.shouldCompress("https://example.com/pic.jpg", { ...settings, enabled: false }), false);
  assert.strictEqual(provider.shouldCompress("https://example.com/pic.jpg", { ...settings, proxyBase: "" }), false);

  // ── 3. buildImageUrl Tests ─────────────────────────────────────────────────
  console.log("Testing buildImageUrl()...");
  const url1 = provider.buildImageUrl("https://example.com/pic.jpg?q=1&name=test", settings);
  assert.ok(url1.startsWith("https://proxy.example.com/api?"));
  // Parameter encoding verification
  assert.ok(url1.includes("url=" + encodeURIComponent("https://example.com/pic.jpg?q=1&name=test")));
  assert.ok(url1.includes("jpeg=0"));      // WebP supported
  assert.ok(url1.includes("bw=1"));        // Grayscale true
  assert.ok(url1.includes("quality=60"));
  assert.ok(url1.includes("max_width=1200"));

  const url2 = provider.buildImageUrl("https://example.com/pic.jpg", {
    ...settings,
    grayscale:       false,
    isWebpSupported: false,
    maxWidth:        0
  });
  assert.ok(url2.includes("jpeg=1"));       // WebP unsupported (JPEG fallback)
  assert.ok(url2.includes("bw=0"));        // Grayscale false
  assert.ok(!url2.includes("max_width"));  // max_width 0 is correctly omitted

  // ── 4. isExcluded Tests ────────────────────────────────────────────────────
  console.log("Testing isExcluded()...");
  
  // Exact match
  assert.strictEqual(provider.isExcluded("https://google.com/logo.png", settings), true);
  
  // Subdomain match
  assert.strictEqual(provider.isExcluded("https://sub.facebook.com/avatar.png", settings), true);
  assert.strictEqual(provider.isExcluded("https://nested.sub.facebook.com/avatar.png", settings), true);
  
  // Unrelated suffix (evilfacebook.com should NOT match facebook.com)
  assert.strictEqual(provider.isExcluded("https://evilfacebook.com/avatar.png", settings), false);
  assert.strictEqual(provider.isExcluded("https://facebook.com.co/avatar.png", settings), false);
  
  // Uppercase hostnames
  assert.strictEqual(provider.isExcluded("https://FACEBOOK.COM/avatar.png", settings), true);
  assert.strictEqual(provider.isExcluded("https://SUB.GOOGLE.COM/avatar.png", settings), true);
  
  // Trailing dots
  assert.strictEqual(provider.isExcluded("https://facebook.com./avatar.png", settings), true);
  assert.strictEqual(provider.isExcluded("https://sub.facebook.com./avatar.png", settings), true);
  assert.strictEqual(provider.isExcluded("https://google.com./logo.png", { ...settings, excludeDomains: "google.com." }), true);

  // ── 5. getProxyOrigin Tests ────────────────────────────────────────────────
  console.log("Testing getProxyOrigin()...");
  assert.strictEqual(provider.getProxyOrigin(settings), "https://proxy.example.com");
  assert.strictEqual(provider.getProxyOrigin({ ...settings, proxyBase: "invalid-url" }), "");

  console.log("[SUCCESS] All proxy provider regression tests passed successfully.");
} catch (err) {
  console.error("[FAIL] Regression test failed:", err.message);
  process.exit(1);
}
