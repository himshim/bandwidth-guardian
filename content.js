// Bandwidth Guardian — content script (runs in ISOLATED world at document_start)
//
// ══ ARCHITECTURE ══════════════════════════════════════════════════════════════
//
//  Image interception is split across two cooperative layers:
//
//  Layer 1 — prehook.js (MAIN world, document_start)
//    Patches HTMLImageElement.prototype.src, srcset, and window.Image in the
//    page's main JS context. Intercepts images created or modified by page scripts.
//
//  Layer 2 — THIS FILE (ISOLATED world, document_start)
//    A) Reads chrome.storage.local and bridges configuration to prehook.js
//       via dataset and custom DOM events.
//    B) Rewrites HTML-parsed <img> tags whose src was set natively by the browser.
//    C) Rewrites lazy-load data attributes (data-src, data-lazy-src…).
//    D) Rewrites inline background-image styles with batched RAF scheduling.
//    E) Attaches error fallbacks so failed/slow proxies automatically revert
//       to the original unproxied image without breaking page layout.
//
// ══════════════════════════════════════════════════════════════════════════════

(function () {
  const DEFAULTS = {
    enabled:         true,
    proxyBase:       "",
    quality:         40,
    grayscale:       true,
    maxWidth:        1920,
    excludeDomains:  "google.com gstatic.com",
    isWebpSupported: false
  };

  const LAZY_ATTRS = [
    "data-src", "data-iurl", "data-lazy-src", "data-original",
    "data-url", "data-hi-res", "data-lazy", "data-echo"
  ];

  const TRACKING_PATTERNS = [
    /pagead/i,
    /(pixel|cleardot)\.*\.(gif|jpg|jpeg)/i,
    /google\.([a-z.]+)\/(ads|generate_204|.*\/log204)+/i,
    /google-analytics\.([a-z.]+)\/(r|collect)+/i,
    /youtube\.([a-z.]+)\/(api|ptracking|player_204|live_204)+/i,
    /doubleclick\.([a-z.]+)\/(pcs|pixel|r)+/i,
    /googlesyndication\.([a-z.]+)\/ddm/i,
    /pixel\.facebook\.([a-z.]+)/i,
    /facebook\.([a-z.]+)\/(impression\.php|tr)+/i,
    /ad\.bitmedia\.io/i,
    /yahoo\.([a-z.]+)\/pixel/i,
    /criteo\.net\/img/i,
    /ad\.doubleclick\.net/i
  ];

  let opts = null;
  let excludedSet = null;
  const done = new WeakSet();

  const safeURL = u => { try { return new URL(u); } catch { return null; } };
  const isHttp  = u => /^https?:\/\//i.test(u);

  function domainSet(text) {
    return new Set(
      String(text || "").split(/[,\s]+/)
        .map(s => s.trim().toLowerCase()).filter(Boolean)
        .map(s => s.replace(/^https?:\/\//, "").split("/")[0])
    );
  }

  function updateExcludedSet() {
    excludedSet = domainSet(opts?.excludeDomains);
  }

  function isDomainExcluded(hostname) {
    if (!excludedSet || !hostname) return false;
    const h = hostname.toLowerCase();
    for (const d of excludedSet) {
      if (h === d || h.endsWith("." + d)) return true;
    }
    return false;
  }

  function shouldSkip(url) {
    if (!opts?.enabled || !opts?.proxyBase) return true;
    if (!isHttp(url)) return true;
    const u = safeURL(url);
    if (!u) return true;
    const proxyHost = safeURL(opts.proxyBase)?.hostname?.toLowerCase();
    if (proxyHost && u.hostname.toLowerCase() === proxyHost) return true;
    if (isDomainExcluded(u.hostname) || isDomainExcluded(location.hostname)) return true;
    const path = u.pathname.toLowerCase();
    if (path.endsWith(".ico") || path.endsWith(".svg")) return true;
    if (url.toLowerCase().includes("favicon")) return true;
    if (TRACKING_PATTERNS.some(p => p.test(url))) return true;
    return false;
  }

  function buildProxyUrl(orig) {
    const base = (opts.proxyBase || "").trim();
    const sep  = base.includes("?") ? "&" : "?";
    const jpeg = opts.isWebpSupported ? "0" : "1";
    const bw   = opts.grayscale ? "1" : "0";
    const parts = [
      "url="       + encodeURIComponent(orig),
      "jpeg="      + jpeg,
      "bw="        + bw,
      "quality="   + (opts.quality ?? 40),
    ];
    if (opts.maxWidth) parts.push("max_width=" + opts.maxWidth);
    return base + sep + parts.join("&");
  }

  // ── Automatic Error Fallback ───────────────────────────────────────────────
  // Reverts to the original uncompressed image if proxy fails, times out, or has CORS errors.
  function attachErrorFallback(img, originalUrl) {
    if (!img || img.dataset.bhFallbackAttached) return;
    img.dataset.bhFallbackAttached = "true";
    img.dataset.bhOriginalSrc = originalUrl;

    img.addEventListener("error", function onError() {
      img.removeEventListener("error", onError);
      const orig = img.dataset.bhOriginalSrc;
      if (orig && !img.dataset.bhReverted) {
        img.dataset.bhReverted = "true";
        Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")
          ?.set?.call(img, orig);
      }
    }, { once: true });
  }

  // ── Batch DOM Processing (Rule 6: non-blocking main thread) ────────────────
  async function batchProcess(elements, fn, batchSize = 30) {
    if (!elements || elements.length === 0) return;
    for (let i = 0; i < elements.length; i += batchSize) {
      const chunk = elements.slice(i, i + batchSize);
      await new Promise(resolve => {
        requestAnimationFrame(() => {
          chunk.forEach(fn);
          resolve();
        });
      });
      if (globalThis.scheduler?.yield) await scheduler.yield();
    }
  }

  // ── A) <img src> and <source srcset> rewriting ────────────────────────────
  function rewriteImg(el) {
    if (!el || done.has(el)) return;
    if (!opts?.proxyBase || !opts?.enabled) return;

    let rewrote = false;

    if (el.tagName === "IMG" || el.tagName === "SOURCE") {
      const src = el.getAttribute("src");
      if (src && isHttp(src) && !shouldSkip(src)) {
        attachErrorFallback(el, src);
        Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")
          ?.set?.call(el, buildProxyUrl(src));
        rewrote = true;
      }

      const ss = el.getAttribute("srcset");
      if (ss) {
        let touched = false;
        const rewritten = ss.split(",").map(part => {
          const m = part.trim().match(/^(\S+)(\s.*)?$/);
          if (!m) return part;
          const [, url, desc = ""] = m;
          if (!isHttp(url) || shouldSkip(url)) return part;
          touched = true;
          return buildProxyUrl(url) + desc;
        }).join(", ");
        if (touched) { el.setAttribute("srcset", rewritten); rewrote = true; }
      }
    }

    if (rewrote) done.add(el);
  }

  // ── B) Lazy-attr rewriting ─────────────────────────────────────────────────
  function rewriteLazy(el) {
    if (!el || done.has(el)) return;
    if (!opts?.proxyBase || !opts?.enabled) return;

    let rewrote = false;

    for (const attr of LAZY_ATTRS) {
      const val = el.getAttribute(attr);
      if (!val || !isHttp(val) || shouldSkip(val)) continue;
      el.setAttribute(attr, buildProxyUrl(val));
      rewrote = true;
    }

    const dss = el.getAttribute("data-srcset");
    if (dss) {
      let touched = false;
      const rewritten = dss.split(",").map(part => {
        const m = part.trim().match(/^(\S+)(\s.*)?$/);
        if (!m) return part;
        const [, url, desc = ""] = m;
        if (!isHttp(url) || shouldSkip(url)) return part;
        touched = true;
        return buildProxyUrl(url) + desc;
      }).join(", ");
      if (touched) { el.setAttribute("data-srcset", rewritten); rewrote = true; }
    }

    if (rewrote) done.add(el);
  }

  // ── C) Inline background-image rewriting ──────────────────────────────────
  function rewriteBg(el) {
    if (!el || done.has(el)) return;
    if (!opts?.proxyBase || !opts?.enabled) return;
    const bg = el.style?.backgroundImage;
    if (!bg || !bg.startsWith("url(")) return;
    const raw = bg.slice(4, -1).replace(/['"]/g, "").trim();
    if (!raw || !isHttp(raw) || shouldSkip(raw)) return;
    el.style.backgroundImage = `url("${buildProxyUrl(raw)}")`;
    done.add(el);
  }

  // ── Full-page scan with batching ──────────────────────────────────────────
  async function rewriteAll() {
    if (!opts?.enabled || !opts?.proxyBase) return;

    const imgs = Array.from(document.querySelectorAll("img, picture source"));
    await batchProcess(imgs, rewriteImg);

    const lazySel = LAZY_ATTRS.concat(["data-srcset"]).map(a => `[${a}]`).join(",");
    const lazyElements = Array.from(document.querySelectorAll(lazySel));
    await batchProcess(lazyElements, rewriteLazy);

    // Target elements with inline background style rather than traversing entire DOM
    const bgElements = Array.from(document.querySelectorAll("[style*='background']"));
    await batchProcess(bgElements, rewriteBg);
  }

  // ── MutationObserver ───────────────────────────────────────────────────────
  const mo = new MutationObserver(mutations => {
    for (const m of mutations) {
      if (m.type === "childList") {
        m.addedNodes.forEach(n => {
          if (n.nodeType !== 1) return;
          rewriteImg(n);
          rewriteLazy(n);
          rewriteBg(n);
          n.querySelectorAll?.("img, source").forEach(rewriteImg);
          const lazySel = LAZY_ATTRS.concat(["data-srcset"]).map(a => `[${a}]`).join(",");
          n.querySelectorAll?.(lazySel).forEach(rewriteLazy);
          n.querySelectorAll?.("[style*='background']").forEach(rewriteBg);
        });
      } else if (m.type === "attributes") {
        const t = m.target;
        if (!t) continue;
        if (m.attributeName === "src" || m.attributeName === "srcset") {
          if (t.tagName === "IMG" || t.tagName === "SOURCE") {
            const currentSrc = t.getAttribute("src");
            if (currentSrc && !shouldSkip(currentSrc)) {
              done.delete(t);
              rewriteImg(t);
            }
          }
        } else if (m.attributeName === "style") {
          const bg = t.style?.backgroundImage;
          if (bg && bg.startsWith("url(") && !shouldSkip(bg)) {
            done.delete(t);
            rewriteBg(t);
          }
        } else if (LAZY_ATTRS.includes(m.attributeName) || m.attributeName === "data-srcset") {
          done.delete(t);
          rewriteLazy(t);
        }
      }
    }
  });

  mo.observe(document.documentElement, {
    childList:       true,
    subtree:         true,
    attributes:      true,
    attributeFilter: ["src", "srcset", "style", ...LAZY_ATTRS, "data-srcset"]
  });

  // ── Preconnect to proxy ───────────────────────────────────────────────────
  function injectPreconnect(proxyBase) {
    try {
      const origin = new URL(proxyBase).origin;
      if (document.querySelector(`link[href="${origin}"]`)) return;
      const root = document.head || document.documentElement;
      if (!root) return;
      const pc = document.createElement("link");
      pc.rel  = "preconnect";
      pc.href = origin;
      pc.crossOrigin = "anonymous";
      root.prepend(pc);
      const dns = document.createElement("link");
      dns.rel  = "dns-prefetch";
      dns.href = origin;
      root.prepend(dns);
    } catch {}
  }

  // ── Bridge Config to MAIN World prehook.js ────────────────────────────────
  function bridgeToMainWorld(config) {
    try {
      const root = document.documentElement;
      if (root) root.dataset.bwgConfig = JSON.stringify(config);
      window.dispatchEvent(new CustomEvent("__bwg_config_ready__", { detail: config }));
      window.dispatchEvent(new CustomEvent("__bwg_config_update__", { detail: config }));
    } catch {}
  }

  // ── Load settings then process page ───────────────────────────────────────
  chrome.storage.local.get(DEFAULTS, loaded => {
    opts = loaded;
    updateExcludedSet();
    bridgeToMainWorld(opts);

    if (opts.enabled && opts.proxyBase) {
      injectPreconnect(opts.proxyBase);
      rewriteAll();
    }
  });

  // Stay current when settings change in storage.local
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local") {
      chrome.storage.local.get(DEFAULTS, loaded => {
        opts = loaded;
        updateExcludedSet();
        bridgeToMainWorld(opts);
        if (opts.enabled && opts.proxyBase) {
          rewriteAll();
        }
      });
    }
  });
})();
