// Bandwidth Guardian — service worker
//
// ══ WHY DNR RULE 1 (image redirect) WAS REMOVED ══════════════════════════════
//
//  Chrome's DNR regexSubstitution inserts the captured URL RAW — there is no
//  way to call encodeURIComponent on it. So for any image URL that contains
//  query parameters the substitution produces a malformed proxy URL:
//
//    Original URL:  https://tvguide.com/img/photo.jpg?auto=webp&width=1092
//    DNR produces:  https://proxy.com?url=https://tvguide.com/img/photo.jpg?auto=webp&width=1092&jpeg=1
//                                                                            ^^^^ starts a NEW query param
//
//  The proxy receives url= truncated at the first unencoded &, so it fetches
//  the wrong URL. This causes silent failures on sites like tvguide.com where
//  every image URL has query params.
//
//  Fix: image src rewriting is done cooperatively in content scripts (content.js
//  and prehook.js) which CAN call encodeURIComponent.
//
//  DNR Rule 2 (CSP header stripping) is kept and scoped strictly to active proxy
//  sessions (never stripped globally when proxy is unconfigured or domain excluded).
//
// ══════════════════════════════════════════════════════════════════════════════

// Kiwi/Cromite do not support ES module service workers ("type": "module"),
// so DEFAULTS is inlined here rather than imported from defaults.js.
const DEFAULTS = {
  enabled:         true,
  proxyBase:       "",
  quality:         40,
  grayscale:       true,
  maxWidth:        1920,
  excludeDomains:  "google.com gstatic.com",
  isWebpSupported: false,
};

const RULE_ID_REDIRECT = 1;  // legacy — removed, never re-added
const RULE_ID_CSP      = 2;  // strips CSP headers so proxy images can load
const ALL_RULE_IDS     = [RULE_ID_REDIRECT, RULE_ID_CSP];

// ── In-Memory Metrics Accumulator & Debounced Storage Flushing ───────────────
// Eliminates read-modify-write race conditions across concurrent image downloads
let pendingStats = { filesProcessed: 0, bytesProcessed: 0, bytesSaved: 0 };
let flushTimeout = null;

async function flushStats() {
  if (pendingStats.filesProcessed === 0) return;
  const toFlush = { ...pendingStats };
  pendingStats = { filesProcessed: 0, bytesProcessed: 0, bytesSaved: 0 };

  try {
    const { stats = { filesProcessed: 0, bytesProcessed: 0, bytesSaved: 0 } } =
      await chrome.storage.local.get("stats");

    stats.filesProcessed += toFlush.filesProcessed;
    stats.bytesProcessed += toFlush.bytesProcessed;
    stats.bytesSaved     += toFlush.bytesSaved;

    await chrome.storage.local.set({ stats });
  } catch (err) {
    // If write fails, restore unwritten amounts
    pendingStats.filesProcessed += toFlush.filesProcessed;
    pendingStats.bytesProcessed += toFlush.bytesProcessed;
    pendingStats.bytesSaved     += toFlush.bytesSaved;
  }
}

function recordProxyMetric(bytesOriginal, bytesSaved) {
  pendingStats.filesProcessed += 1;
  pendingStats.bytesProcessed += bytesOriginal;
  pendingStats.bytesSaved     += bytesSaved;

  if (!flushTimeout) {
    flushTimeout = setTimeout(() => {
      flushTimeout = null;
      flushStats();
    }, 1200);
  }
}

// ── WebP detection ────────────────────────────────────────────────────────────
async function checkWebpSupport() {
  if (!self.createImageBitmap) return false;
  try {
    const webpData = "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";
    const r = await fetch(webpData);
    const blob = await r.blob();
    await self.createImageBitmap(blob);
    return true;
  } catch {
    return false;
  }
}

// ── Async DNR Concurrency Queue ───────────────────────────────────────────────
let refreshChain = Promise.resolve();

function refreshRules() {
  refreshChain = refreshChain
    .then(doRefreshRules)
    .catch(err => console.error("DNR rule refresh error:", err));
}

async function doRefreshRules() {
  const opts = await chrome.storage.local.get(DEFAULTS);
  const removeRuleIds = ALL_RULE_IDS;

  // Only strip CSP if extension is enabled AND proxyBase is actually configured
  if (!opts.enabled || !opts.proxyBase?.trim()) {
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds });
    return;
  }

  const excluded = parseDomains(opts.excludeDomains);

  // Rule 2: Strip CSP headers so proxy-domain images aren't blocked by the page
  const addRules = [{
    id: RULE_ID_CSP,
    priority: 1,
    action: {
      type: "modifyHeaders",
      responseHeaders: [
        { header: "content-security-policy",             operation: "remove" },
        { header: "content-security-policy-report-only", operation: "remove" }
      ]
    },
    condition: {
      resourceTypes: ["main_frame", "sub_frame"],
      ...(excluded.length > 0 ? { excludedRequestDomains: excluded } : {})
    }
  }];

  await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules });
}

// ── Extension icon ────────────────────────────────────────────────────────────
async function updateIcon() {
  const { enabled = DEFAULTS.enabled } = await chrome.storage.local.get("enabled");
  const path = enabled
    ? { 16: "icons/icon-16.png", 32: "icons/icon-32.png", 48: "icons/icon-48.png", 128: "icons/icon-128.png" }
    : { 16: "icons/icon-16-disabled.png", 32: "icons/icon-32-disabled.png", 48: "icons/icon-48-disabled.png", 128: "icons/icon-128-disabled.png" };
  await chrome.action.setIcon({ path }).catch(() => {});
}

// ── Context Menu (Created strictly onInstalled) ───────────────────────────────
function setupContextMenu() {
  if (!chrome.contextMenus) return;
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "toggle-domain-exclude",
      title: "Toggle proxy exclusion for this site",
      contexts: ["page", "action"]
    }, () => {
      if (chrome.runtime.lastError) {}
    });
  });
}

// ── Lifecycle ─────────────────────────────────────────────────────────────────
chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get(null);
  const toInit = {};
  for (const [k, v] of Object.entries(DEFAULTS)) {
    if (!(k in existing)) toInit[k] = v;
  }
  if (!("stats" in existing)) {
    toInit.stats = { filesProcessed: 0, bytesProcessed: 0, bytesSaved: 0 };
  }
  toInit.isWebpSupported = await checkWebpSupport();
  if (Object.keys(toInit).length > 0) {
    await chrome.storage.local.set(toInit);
  }

  setupContextMenu();
  refreshRules();
  await updateIcon();
});

chrome.runtime.onStartup.addListener(async () => {
  refreshRules();
  await updateIcon();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if ("enabled" in changes || "proxyBase" in changes || "excludeDomains" in changes) {
    refreshRules();
    updateIcon();
  }
});

// Alarm for flushing stats and keepalive hygiene
chrome.alarms?.create("flush-stats", { periodInMinutes: 1 });
chrome.alarms?.onAlarm.addListener(alarm => {
  if (alarm.name === "flush-stats") flushStats();
});

// Top-level listener registrations
refreshRules();
updateIcon();

// ── Context Menu Click Handler with User Confirmation (Rule 9) ────────────────
chrome.contextMenus?.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== "toggle-domain-exclude") return;
  const targetUrl = info.pageUrl || tab?.url;
  if (!targetUrl) return;
  let parsed;
  try { parsed = new URL(targetUrl); } catch { return; }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return;
  const host = parsed.hostname.toLowerCase();

  const d = await chrome.storage.local.get(DEFAULTS);
  const list = new Set(parseDomains(d.excludeDomains));
  const nowExcluded = !list.has(host);

  if (nowExcluded) list.add(host);
  else list.delete(host);

  await chrome.storage.local.set({ excludeDomains: Array.from(list).join(" ") });

  // Visual Confirmation Feedback: Badge Flash
  if (tab?.id) {
    await chrome.action.setBadgeText({ tabId: tab.id, text: nowExcluded ? "OFF" : "ON" }).catch(() => {});
    await chrome.action.setBadgeBackgroundColor({
      tabId: tab.id,
      color: nowExcluded ? "#E53E3E" : "#16A34A"
    }).catch(() => {});
    setTimeout(() => {
      chrome.action.setBadgeText({ tabId: tab.id, text: "" }).catch(() => {});
    }, 2000);
  }
});

// ── Stats via webRequest response headers ─────────────────────────────────────
function getHeaderInt(headers, name) {
  if (!Array.isArray(headers)) return false;
  const h = headers.find(h => h.name.toLowerCase() === name.toLowerCase());
  if (!h) return false;
  const n = parseInt(h.value, 10);
  return isNaN(n) ? false : n;
}

if (chrome.webRequest && !chrome.webRequest.onCompleted.hasListener(onProxyCompleted)) {
  chrome.webRequest.onCompleted.addListener(
    onProxyCompleted,
    { urls: ["<all_urls>"], types: ["image"] },
    ["responseHeaders"]
  );
}

function onProxyCompleted({ responseHeaders, fromCache }) {
  if (fromCache) return;
  const bytesSaved    = getHeaderInt(responseHeaders, "x-bytes-saved");
  const bytesOriginal = getHeaderInt(responseHeaders, "x-original-size");
  if (bytesSaved === false || bytesOriginal === false) return;

  recordProxyMetric(bytesOriginal, bytesSaved);
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function parseDomains(text) {
  return String(text || "")
    .split(/[,\s]+/)
    .map(s => s.trim().toLowerCase()).filter(Boolean)
    .map(s => s.replace(/^https?:\/\//, "").split("/")[0]);
}
