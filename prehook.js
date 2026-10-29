// Bandwidth Guardian — prehook (runs in MAIN world at document_start)
// Intercepts <img src>, srcset, and new Image() assignments in the webpage's
// execution context to prevent original full-resolution images from downloading.

(() => {
  const defaults = {
    enabled:         true,
    proxyBase:       "",
    quality:         40,
    grayscale:       true,
    maxWidth:        1920,
    excludeDomains:  "google.com gstatic.com",
    isWebpSupported: false
  };

  let opts = null;
  let ready = false;
  let excludedSet = null;
  const pending = new Set(); // <img> elements waiting for opts to be ready

  const safeURL = u => { try { return new URL(u); } catch { return null; } };

  function toDomainSet(text) {
    return new Set(
      String(text || "")
        .split(/[, \n\r\t]+/)
        .map(s => s.trim().toLowerCase())
        .filter(Boolean)
        .map(s => s.replace(/^https?:\/\//, "").split("/")[0])
    );
  }

  function updateExcludedSet() {
    excludedSet = toDomainSet(opts?.excludeDomains);
  }

  const isHttp = u => /^https?:\/\//i.test(u);

  function buildProxyUrl(orig) {
    if (!opts || !opts.enabled || !opts.proxyBase || !isHttp(orig)) return orig;
    const base = opts.proxyBase.trim();
    if (!base) return orig;
    const sep = base.includes("?") ? "&" : "?";
    const jpeg = opts.isWebpSupported ? "0" : "1";
    const bw   = opts.grayscale ? "1" : "0";
    const parts = [
      "url="     + encodeURIComponent(orig),
      "jpeg="    + jpeg,
      "bw="      + bw,
      "quality=" + encodeURIComponent(String(opts.quality ?? 40)),
    ];
    if (opts.maxWidth) parts.push("max_width=" + encodeURIComponent(String(opts.maxWidth)));
    return base + sep + parts.join("&");
  }

  function excludedHost(host) {
    if (!excludedSet || !host) return false;
    const h = host.toLowerCase();
    for (const d of excludedSet) {
      if (h === d || h.endsWith("." + d)) return true;
    }
    return false;
  }

  function flushPending() {
    for (const img of Array.from(pending)) {
      pending.delete(img);
      try {
        const orig = img.dataset.bhPendingSrc;
        if (orig) {
          delete img.dataset.bhPendingSrc;
          const u = safeURL(orig);
          if (opts?.enabled && opts?.proxyBase && u && !excludedHost(u.hostname)) {
            nativeSetSrc(img, buildProxyUrl(orig));
          } else {
            nativeSetSrc(img, orig);
          }
        }
        const pendingSrcset = img.dataset.bhPendingSrcset;
        if (pendingSrcset) {
          delete img.dataset.bhPendingSrcset;
          if (opts?.enabled && opts?.proxyBase) {
            nativeSetSrcset(img, rewriteSrcset(pendingSrcset));
          } else {
            nativeSetSrcset(img, pendingSrcset);
          }
        }
      } catch {}
    }
  }

  function applyConfig(cfg) {
    if (!cfg) return;
    opts = { ...defaults, ...cfg };
    ready = true;
    updateExcludedSet();
    flushPending();
  }

  // Fallback safety: if config bridge doesn't arrive within 350ms, flush original URLs
  setTimeout(() => {
    if (!ready) {
      opts = { ...defaults, enabled: false };
      ready = true;
      flushPending();
    }
  }, 350);

  // Read config stamped on documentElement by content.js (Isolated World)
  try {
    const raw = document.documentElement?.dataset?.bwgConfig;
    if (raw) applyConfig(JSON.parse(raw));
  } catch {}

  // Listen for config events from content.js
  window.addEventListener("__bwg_config_ready__", e => {
    if (e.detail) applyConfig(e.detail);
  }, { once: true });

  window.addEventListener("__bwg_config_update__", e => {
    if (e.detail) applyConfig(e.detail);
  });

  // Capture native property descriptors BEFORE patching
  const imgProto = HTMLImageElement.prototype;
  const srcDesc = Object.getOwnPropertyDescriptor(imgProto, "src");
  const srcsetDesc = Object.getOwnPropertyDescriptor(imgProto, "srcset");
  const setAttr = Element.prototype.setAttribute;
  const sourceProto = typeof HTMLSourceElement !== "undefined" ? HTMLSourceElement.prototype : null;
  const sourceSrcsetDesc = sourceProto ? Object.getOwnPropertyDescriptor(sourceProto, "srcset") : null;

  function nativeSetSrc(el, v) { srcDesc.set.call(el, v); }
  function nativeSetSrcset(el, v) { srcsetDesc?.set?.call(el, v); }
  function nativeSourceSetSrcset(el, v) { sourceSrcsetDesc?.set?.call(el, v); }

  function rewriteSrcset(ss) {
    if (!ss || !opts || !opts.enabled || !opts.proxyBase) return ss;
    return ss.split(",").map(part => {
      const m = part.trim().match(/^(\S+)(\s+.+)?$/);
      if (!m) return part;
      const url = m[1];
      const desc = m[2] || "";
      if (!isHttp(url)) return part;
      const u = safeURL(url);
      if (!u || excludedHost(u.hostname)) return part;
      return buildProxyUrl(url) + desc;
    }).join(", ");
  }

  function decideSrc(original) {
    if (!isHttp(original)) return original;
    const u = safeURL(original);
    if (!u) return original;
    if (!ready) {
      return null; // queue until config arrives
    }
    if (!opts || !opts.enabled || !opts.proxyBase || excludedHost(u.hostname)) {
      return original;
    }
    return buildProxyUrl(original);
  }

  // ── Patch <img>.src ────────────────────────────────────────────────────────
  Object.defineProperty(imgProto, "src", {
    configurable: true,
    enumerable: srcDesc.enumerable,
    get() {
      // Transparent getter: return assigned URL rather than "about:blank" when pending
      return this.dataset.bhPendingSrc || srcDesc.get.call(this);
    },
    set(value) {
      try {
        const decided = decideSrc(String(value));
        if (decided === null) {
          this.dataset.bhPendingSrc = String(value);
          pending.add(this);
          nativeSetSrc(this, "about:blank");
        } else {
          delete this.dataset.bhPendingSrc;
          nativeSetSrc(this, decided);
        }
      } catch {
        nativeSetSrc(this, value);
      }
    }
  });

  // ── Patch <img>.srcset ─────────────────────────────────────────────────────
  if (srcsetDesc && srcsetDesc.set) {
    Object.defineProperty(imgProto, "srcset", {
      configurable: true,
      enumerable: srcsetDesc.enumerable,
      get() {
        return this.dataset.bhPendingSrcset || srcsetDesc.get?.call(this) || "";
      },
      set(value) {
        try {
          const v = String(value || "");
          if (!ready) {
            this.dataset.bhPendingSrcset = v;
            pending.add(this);
            nativeSetSrcset(this, "");
          } else {
            delete this.dataset.bhPendingSrcset;
            nativeSetSrcset(this, rewriteSrcset(v));
          }
        } catch {
          nativeSetSrcset(this, value);
        }
      }
    });
  }

  // ── Patch <source>.srcset inside <picture> ────────────────────────────────
  if (sourceProto && sourceSrcsetDesc && sourceSrcsetDesc.set) {
    Object.defineProperty(sourceProto, "srcset", {
      configurable: true,
      enumerable: sourceSrcsetDesc.enumerable,
      get() {
        return this.dataset.bhPendingSrcset || sourceSrcsetDesc.get?.call(this) || "";
      },
      set(value) {
        try {
          const v = String(value || "");
          if (!ready) {
            this.dataset.bhPendingSrcset = v;
          } else {
            delete this.dataset.bhPendingSrcset;
            nativeSourceSetSrcset(this, rewriteSrcset(v));
          }
        } catch {
          nativeSourceSetSrcset(this, value);
        }
      }
    });
  }

  // ── Patch Element.prototype.setAttribute ───────────────────────────────────
  Element.prototype.setAttribute = function(name, value) {
    try {
      const n = String(name).toLowerCase();
      if (this instanceof HTMLImageElement && (n === "src" || n === "srcset")) {
        if (n === "src") {
          const decided = decideSrc(String(value));
          if (decided === null) {
            this.dataset.bhPendingSrc = String(value);
            pending.add(this);
            return setAttr.call(this, "src", "about:blank");
          }
          delete this.dataset.bhPendingSrc;
          return setAttr.call(this, "src", decided);
        } else if (n === "srcset") {
          const v = String(value || "");
          if (!ready) {
            this.dataset.bhPendingSrcset = v;
            pending.add(this);
            return setAttr.call(this, "srcset", "");
          }
          delete this.dataset.bhPendingSrcset;
          return setAttr.call(this, "srcset", rewriteSrcset(v));
        }
      }
      if (typeof HTMLSourceElement !== "undefined" && this instanceof HTMLSourceElement && n === "srcset") {
        const v = String(value || "");
        if (!ready) {
          this.dataset.bhPendingSrcset = v;
          return setAttr.call(this, "srcset", v);
        }
        delete this.dataset.bhPendingSrcset;
        return setAttr.call(this, "srcset", rewriteSrcset(v));
      }
    } catch {}
    return setAttr.call(this, name, value);
  };

  // ── Patch Image() constructor ──────────────────────────────────────────────
  const NativeImage = window.Image;
  function PatchedImage(width, height) {
    return new NativeImage(width, height);
  }
  PatchedImage.prototype = NativeImage.prototype;
  Object.defineProperty(window, "Image", { configurable: true, writable: true, value: PatchedImage });
})();
