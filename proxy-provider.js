// Bandwidth Guardian — Proxy Provider
// Pure utility module exposing BwProxyProvider.
// Shared across service worker, content scripts, and options/popup.

// Tracking pixel URL patterns (ported from original shouldCompress.js)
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

const safeURL = u => {
  try {
    let urlStr = String(u).trim();
    if (urlStr.startsWith("//")) {
      const proto = (typeof window !== "undefined" && window.location) ? window.location.protocol : "https:";
      urlStr = proto + urlStr;
    }
    return new URL(urlStr);
  } catch {
    return null;
  }
};

const isHttp = u => /^(https?:)?\/\//i.test(u);

function parseDomains(text) {
  return new Set(
    String(text || "").split(/[,\s\n\r\t]+/)
      .map(s => s.trim().toLowerCase()).filter(Boolean)
      .map(s => s.replace(/^https?:\/\//, "").split("/")[0])
  );
}

const BwProxyProvider = {
  normalizeUrl(url) {
    if (!url) return "";
    let u = String(url).trim();
    if (typeof window !== "undefined" && window.location) {
      try {
        return new URL(u, window.location.href).href;
      } catch {
        // fallback
      }
    }
    if (u.startsWith("//")) {
      return "https:" + u;
    }
    return u;
  },

  isExcluded(url, settings) {
    if (!settings || !settings.excludeDomains) return false;
    const u = safeURL(url);
    if (!u) return false;
    const ex = parseDomains(settings.excludeDomains);
    const host = u.hostname.toLowerCase();
    
    const isMatched = h => {
      const cleanH = h.replace(/\.$/, "");
      for (const d of ex) {
        const cleanD = d.replace(/\.$/, "");
        if (cleanH === cleanD || cleanH.endsWith("." + cleanD)) return true;
      }
      return false;
    };

    if (isMatched(host)) return true;
    // Also check the page location host if running in window context
    if (typeof window !== "undefined" && window.location) {
      const pageHost = window.location.hostname.toLowerCase();
      if (isMatched(pageHost)) return true;
    }
    return false;
  },

  shouldCompress(url, settings) {
    if (!settings) return false;
    if (settings.enabled === false) return false;
    if (!settings.proxyBase) return false;
    
    const normalized = this.normalizeUrl(url);
    if (!isHttp(normalized)) return false;

    const u = safeURL(normalized);
    if (!u) return false;

    // Skip proxy itself to avoid loop
    const proxyHost = safeURL(settings.proxyBase)?.hostname?.toLowerCase();
    if (proxyHost && u.hostname.toLowerCase() === proxyHost) return false;

    // Skip local/excluded domains
    if (this.isExcluded(normalized, settings)) return false;

    // Skip specific image types and non-image resources
    const path = u.pathname.toLowerCase();
    if (path.endsWith(".ico") || path.endsWith(".svg")) return false;
    if (normalized.toLowerCase().includes("favicon")) return false;
    if (/\.(js|css|html|htm|json|xml|mp4|webm|mp3|ogg|wav|pdf|txt|woff2?|ttf)$/i.test(path)) return false;

    // Skip tracking pixels
    if (TRACKING_PATTERNS.some(p => p.test(normalized))) return false;

    return true;
  },

  buildImageUrl(url, settings) {
    if (!settings || !settings.proxyBase) return url;
    const normalized = this.normalizeUrl(url);
    if (!this.shouldCompress(normalized, settings)) return normalized;

    const base = settings.proxyBase.trim();
    const sep  = base.includes("?") ? "&" : "?";
    
    // bw parameter is 0 or 1. defaults to 1 (grayscale on)
    const bw = settings.grayscale === false ? "0" : "1";
    
    // jpeg parameter is 0 or 1. If webp is supported, return webp (jpeg=0). otherwise jpeg=1.
    const jpeg = settings.isWebpSupported ? "0" : "1";

    const parts = [
      "url="       + encodeURIComponent(normalized),
      "jpeg="      + jpeg,
      "bw="        + bw,
      "quality="   + encodeURIComponent(String(settings.quality ?? 40))
    ];

    // max_width parameter is optional
    if (settings.maxWidth) {
      parts.push("max_width=" + encodeURIComponent(String(settings.maxWidth)));
    }

    return base + sep + parts.join("&");
  },

  getProxyOrigin(settings) {
    if (!settings || !settings.proxyBase) return "";
    try {
      return new URL(settings.proxyBase).origin;
    } catch {
      return "";
    }
  }
};

// Expose globally
globalThis.BwProxyProvider = BwProxyProvider;
if (typeof self !== "undefined") self.BwProxyProvider = BwProxyProvider;
if (typeof window !== "undefined") window.BwProxyProvider = BwProxyProvider;

export { parseDomains, BwProxyProvider };

