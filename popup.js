import { DEFAULTS } from "./defaults.js";

const $ = id => document.getElementById(id);

const enabledEl      = $("enabled");
const grayscaleEl    = $("grayscale");
const ctrlCard       = $("ctrlCard");
const headerSub      = $("headerSub");
const nudge          = $("nudge");
const reloadBtn      = $("reloadBtn");
const siteNameEl     = $("siteName");
const sitePillEl     = $("sitePill");
const excludeBtn     = $("excludeBtn");
const settingsBtn    = $("settingsBtn");
const presetBtns     = Array.from(document.querySelectorAll("#qualityPresets .preset"));

// Telemetry DOM elements
const statOptimizedEl = $("statOptimized");
const statSavedEl     = $("statSaved");
const statReductionEl = $("statReduction");
const statTodayEl     = $("statToday");
const statSessionEl   = $("statSession");
const resetStatsBtn   = $("resetStatsBtn");

const PRESETS = [20, 40, 80];

let currentHost  = "";
let currentIsWeb = false;

// ── Helpers ───────────────────────────────────────────────────────────────────

function parseDomains(text) {
  return String(text || "")
    .split(/[,\s]+/)
    .map(s => s.trim().toLowerCase()).filter(Boolean)
    .map(s => s.replace(/^https?:\/\//, "").split("/")[0]);
}

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return "0 KB";
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + " KB";
  if (bytes < 1073741824) return (bytes / 1048576).toFixed(1) + " MB";
  return (bytes / 1073741824).toFixed(2) + " GB";
}

function nearestPreset(q) {
  return PRESETS.reduce((best, v) =>
    Math.abs(v - q) < Math.abs(best - q) ? v : best, PRESETS[0]);
}

function setActivePreset(q) {
  const match = nearestPreset(q);
  presetBtns.forEach(b => {
    const active = Number(b.dataset.q) === match;
    b.classList.toggle("active", active);
    b.setAttribute("aria-pressed", active ? "true" : "false");
  });
}

function showNudge() {
  nudge.classList.add("show");
}

// ── UI state ──────────────────────────────────────────────────────────────────

function applyUI(d) {
  const enabled = !!d.enabled;
  const grayscale = !!d.grayscale;
  enabledEl.checked = enabled;
  enabledEl.setAttribute("aria-checked", enabled ? "true" : "false");
  grayscaleEl.checked = grayscale;
  grayscaleEl.setAttribute("aria-checked", grayscale ? "true" : "false");
  setActivePreset(d.quality ?? DEFAULTS.quality);
  updateEnabledUI(enabled);
}

function updateEnabledUI(enabled) {
  ctrlCard.classList.toggle("card-dim", !enabled);
  headerSub.textContent = enabled ? "Active" : "Disabled";
}

// ── Telemetry / Stats ─────────────────────────────────────────────────────────

async function loadStats() {
  const s = await chrome.storage.local.get({ stats: { filesProcessed: 0, bytesProcessed: 0, bytesSaved: 0 } });
  const st = s.stats || {};
  const processed = st.filesProcessed || 0;
  const saved = st.bytesSaved || 0;
  const total = st.bytesProcessed || 0;
  const pct = total > 0 ? Math.round((saved / total) * 100) : 0;

  if (statOptimizedEl) statOptimizedEl.textContent = processed.toLocaleString();
  if (statSavedEl)     statSavedEl.textContent     = formatBytes(saved);
  if (statReductionEl) statReductionEl.textContent = pct + "%";
  if (statTodayEl)     statTodayEl.textContent     = formatBytes(saved);
  if (statSessionEl)   statSessionEl.textContent   = formatBytes(saved);
}

if (resetStatsBtn) {
  resetStatsBtn.addEventListener("click", async () => {
    await chrome.storage.local.set({ stats: { filesProcessed: 0, bytesProcessed: 0, bytesSaved: 0 } });
    await loadStats();
  });
}

// ── Load ──────────────────────────────────────────────────────────────────────

async function load() {
  const d = await chrome.storage.local.get(DEFAULTS);
  applyUI(d);
  loadSiteUI(d);
  await loadStats();
}
load();

// ── Enable toggle ─────────────────────────────────────────────────────────────

enabledEl.addEventListener("change", async () => {
  const enabled = enabledEl.checked;
  enabledEl.setAttribute("aria-checked", enabled ? "true" : "false");
  await chrome.storage.local.set({ enabled });
  updateEnabledUI(enabled);
  loadSiteUI(await chrome.storage.local.get(DEFAULTS));
});

// ── Grayscale ─────────────────────────────────────────────────────────────────

grayscaleEl.addEventListener("change", async () => {
  const grayscale = grayscaleEl.checked;
  grayscaleEl.setAttribute("aria-checked", grayscale ? "true" : "false");
  await chrome.storage.local.set({ grayscale });
  showNudge();
});

// ── Quality presets ───────────────────────────────────────────────────────────

presetBtns.forEach(btn => {
  btn.addEventListener("click", async () => {
    presetBtns.forEach(b => {
      const isTarget = b === btn;
      b.classList.toggle("active", isTarget);
      b.setAttribute("aria-pressed", isTarget ? "true" : "false");
    });
    await chrome.storage.local.set({ quality: Number(btn.dataset.q) });
    showNudge();
  });
});

// ── Reload current tab ────────────────────────────────────────────────────────

reloadBtn.addEventListener("click", async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id) chrome.tabs.reload(tab.id);
  } catch {}
  window.close();
});

// ── Site card ─────────────────────────────────────────────────────────────────

async function loadSiteUI(d) {
  let tab;
  try { [tab] = await chrome.tabs.query({ active: true, currentWindow: true }); }
  catch { return; }

  if (!tab?.url) {
    siteNameEl.textContent = "No active tab";
    excludeBtn.disabled = true;
    excludeBtn.setAttribute("aria-label", "No active web tab");
    return;
  }

  let parsed;
  try { parsed = new URL(tab.url); }
  catch {
    siteNameEl.textContent = "Unknown";
    excludeBtn.disabled = true;
    excludeBtn.setAttribute("aria-label", "Unknown page");
    return;
  }

  currentIsWeb = parsed.protocol === "http:" || parsed.protocol === "https:";
  currentHost  = parsed.hostname.toLowerCase();

  if (!currentIsWeb) {
    siteNameEl.textContent = parsed.protocol.replace(":", "") + " page";
    sitePillEl.style.display = "none";
    excludeBtn.textContent = "Not a web page";
    excludeBtn.disabled = true;
    excludeBtn.setAttribute("aria-label", "Cannot exclude non-web page");
    return;
  }

  siteNameEl.textContent = currentHost;
  excludeBtn.disabled = false;

  const excluded = parseDomains(d.excludeDomains);
  if (excluded.includes(currentHost)) {
    sitePillEl.textContent = "Excluded";
    sitePillEl.className   = "site-pill excluded";
    sitePillEl.style.display = "";
    excludeBtn.textContent = "✕ Remove exclusion";
    excludeBtn.setAttribute("aria-label", `Remove exclusion for active site: ${currentHost}`);
  } else {
    sitePillEl.style.display = "none";
    excludeBtn.textContent = "Exclude this site";
    excludeBtn.setAttribute("aria-label", `Exclude active site: ${currentHost}`);
  }
}

// ── Exclude / re-include current site ────────────────────────────────────────

excludeBtn.addEventListener("click", async () => {
  if (!currentIsWeb || !currentHost) return;
  const d    = await chrome.storage.local.get(DEFAULTS);
  const list = new Set(parseDomains(d.excludeDomains));
  if (list.has(currentHost)) list.delete(currentHost);
  else list.add(currentHost);
  await chrome.storage.local.set({ excludeDomains: Array.from(list).join(" ") });
  loadSiteUI(await chrome.storage.local.get(DEFAULTS));
});

// ── Open settings page ────────────────────────────────────────────────────────

settingsBtn.addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("options.html") })
    .catch(() => chrome.runtime.openOptionsPage?.());
});

// ── Sync with changes made on settings page or background ────────────────────

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  chrome.storage.local.get(DEFAULTS, applyUI);
  if ("stats" in changes) {
    loadStats();
  }
});
