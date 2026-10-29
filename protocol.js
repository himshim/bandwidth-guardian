/**
 * Bandwidth Guardian — Protocol Definitions
 *
 * Single source of truth for all knowledge about the Bandwidth Hero
 * proxy wire protocol: header names, JSON key aliases, and parsing helpers.
 *
 * Usage in ES-module files (options.js):
 *   import { TELEMETRY, parseApiVersion, parseFeatures } from "./protocol.js";
 *
 * Usage in service worker (importScripts / CJS-style):
 *   importScripts("protocol.js");           // exposes BwProtocol on globalThis
 *   const { TELEMETRY } = BwProtocol;
 *
 * ─── Adding a new proxy API version ─────────────────────────────────────────
 * 1. Add new header names to the appropriate HEADERS object below.
 * 2. If the JSON key alias differs, add it to JSON_ALIASES.
 * 3. Update SUPPORTED_API_VERSIONS.
 * No other files need to change for protocol updates.
 */

"use strict";

// ── Identity headers ──────────────────────────────────────────────────────────

const IDENTITY_HEADERS = Object.freeze({
  /** Primary proxy identifier. Value: e.g. "bandwidth-proxy-2" */
  BACKEND:   "x-bh-backend",
  /** Semantic version string. Value: e.g. "2.0.0" */
  VERSION:   "x-bh-version",
  /** Integer API version as a string. Value: e.g. "1" */
  API:       "x-bh-api",
  /** Comma-separated capability tokens. Value: e.g. "webp,grayscale,maxwidth,stats" */
  FEATURES:  "x-bh-features",
});

// ── Telemetry headers ─────────────────────────────────────────────────────────

const TELEMETRY = Object.freeze({
  /**
   * Preferred (modern) header names emitted by Bandwidth Proxy 2 index.js.
   * These are set at the handler level and are always present on proxied responses.
   */
  ORIGINAL_SIZE:    "x-bh-original-size",
  COMPRESSED_SIZE:  "x-bh-compressed-size",
  BYTES_SAVED:      "x-bh-bytes-saved",

  /**
   * Legacy header names emitted by compress.js.
   * Still present for backward compatibility. Fall back to these when
   * the preferred names are absent (older proxy deployments).
   */
  LEGACY_ORIGINAL_SIZE: "x-original-size",
  LEGACY_BYTES_SAVED:   "x-bytes-saved",
});

// ── Health endpoint JSON key aliases ──────────────────────────────────────────

/**
 * All known key names for the API version field in /api/health JSON responses.
 * Checked in order; first non-null value wins.
 * Normalized internally to the single name "apiVersion".
 *
 * Known variants:
 *   api       — integer (Bandwidth Proxy 2 health.js)
 *   apiVersion — camelCase (possible future)
 *   api_version — snake_case (possible future)
 */
const API_VERSION_JSON_KEYS = Object.freeze(["api", "apiVersion", "api_version"]);

/** Sentinel strings that identify a recognised proxy body response. */
const BODY_SENTINELS = Object.freeze(["bandwidth-hero-proxy", "bandwidth-guardian-proxy"]);

/** Service name substrings used to identify bandwidth proxy JSON health responses. */
const SERVICE_SUBSTRINGS = Object.freeze(["bandwidth", "bh"]);

/** API versions the extension supports. Informational only — does not gate functionality. */
const SUPPORTED_API_VERSIONS = Object.freeze([1]);

// ── Parsing helpers ───────────────────────────────────────────────────────────

/**
 * Read an integer from a response header by name.
 * Works with both Fetch API `Headers` objects (options.js) and
 * the `[{name, value}]` array format used by chrome.webRequest (service-worker.js).
 *
 * @param {Headers|Array<{name:string,value:string}>} headers
 * @param {string} name  Header name (case-insensitive)
 * @returns {number|null}
 */
function readHeaderInt(headers, name) {
  const lower = name.toLowerCase();

  // chrome.webRequest format: array of {name, value}
  if (Array.isArray(headers)) {
    const h = headers.find(h => h.name.toLowerCase() === lower);
    if (!h) return null;
    const n = parseInt(h.value, 10);
    return isNaN(n) ? null : n;
  }

  // Fetch API Headers object
  if (headers && typeof headers.get === "function") {
    const val = headers.get(lower);
    if (val === null) return null;
    const n = parseInt(val, 10);
    return isNaN(n) ? null : n;
  }

  return null;
}

/**
 * Read a string from a response header by name.
 * @param {Headers|Array<{name:string,value:string}>} headers
 * @param {string} name
 * @returns {string|null}
 */
function readHeaderStr(headers, name) {
  const lower = name.toLowerCase();

  if (Array.isArray(headers)) {
    const h = headers.find(h => h.name.toLowerCase() === lower);
    return h ? (h.value || null) : null;
  }

  if (headers && typeof headers.get === "function") {
    return headers.get(lower) || null;
  }

  return null;
}

/**
 * Read the original image size from response headers.
 * Prefers x-bh-original-size; falls back to x-original-size.
 *
 * @param {Headers|Array<{name:string,value:string}>} headers
 * @returns {number|null}
 */
function readOriginalSize(headers) {
  return readHeaderInt(headers, TELEMETRY.ORIGINAL_SIZE)
      ?? readHeaderInt(headers, TELEMETRY.LEGACY_ORIGINAL_SIZE);
}

/**
 * Read the bytes saved from response headers.
 * Prefers x-bh-bytes-saved; falls back to x-bytes-saved.
 *
 * @param {Headers|Array<{name:string,value:string}>} headers
 * @returns {number|null}
 */
function readBytesSaved(headers) {
  return readHeaderInt(headers, TELEMETRY.BYTES_SAVED)
      ?? readHeaderInt(headers, TELEMETRY.LEGACY_BYTES_SAVED);
}

/**
 * Read the compressed image size from response headers.
 * Modern only (x-bh-compressed-size). No legacy equivalent.
 *
 * @param {Headers|Array<{name:string,value:string}>} headers
 * @returns {number|null}
 */
function readCompressedSize(headers) {
  return readHeaderInt(headers, TELEMETRY.COMPRESSED_SIZE);
}

/**
 * Parse the API version from a health JSON body.
 * Checks all known key aliases and returns a normalized string, or null.
 *
 * @param {object} json  Parsed JSON object from /api/health
 * @returns {string|null}
 */
function parseApiVersion(json) {
  for (const key of API_VERSION_JSON_KEYS) {
    const val = json[key];
    if (val != null) return String(val);
  }
  return null;
}

/**
 * Parse capability tokens from a comma-separated feature header value.
 * Returns a lowercase, whitespace-trimmed array.
 *
 * @param {string|null} headerValue
 * @returns {string[]}
 */
function parseFeatures(headerValue) {
  if (!headerValue) return [];
  return headerValue.split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
}

/**
 * Check whether a body string contains a recognised proxy sentinel.
 *
 * @param {string} body
 * @returns {boolean}
 */
function isKnownProxyBody(body) {
  return BODY_SENTINELS.some(s => body.includes(s));
}

/**
 * Check whether a service name string identifies a bandwidth proxy.
 *
 * @param {string} serviceName
 * @returns {boolean}
 */
function isKnownProxyService(serviceName) {
  const lower = serviceName.toLowerCase();
  return SERVICE_SUBSTRINGS.some(s => lower.includes(s));
}

// ── Module export ─────────────────────────────────────────────────────────────
// Dual-export: ES module named exports + globalThis.BwProtocol for importScripts()

const BwProtocol = Object.freeze({
  IDENTITY_HEADERS,
  TELEMETRY,
  API_VERSION_JSON_KEYS,
  BODY_SENTINELS,
  SERVICE_SUBSTRINGS,
  SUPPORTED_API_VERSIONS,
  readHeaderInt,
  readHeaderStr,
  readOriginalSize,
  readBytesSaved,
  readCompressedSize,
  parseApiVersion,
  parseFeatures,
  isKnownProxyBody,
  isKnownProxyService,
});

// globalThis for service-worker importScripts() compatibility
if (typeof globalThis !== "undefined") {
  globalThis.BwProtocol = BwProtocol;
}

// ES module named exports for options.js and other ES-module consumers
export {
  IDENTITY_HEADERS,
  TELEMETRY,
  API_VERSION_JSON_KEYS,
  BODY_SENTINELS,
  SERVICE_SUBSTRINGS,
  SUPPORTED_API_VERSIONS,
  readHeaderInt,
  readHeaderStr,
  readOriginalSize,
  readBytesSaved,
  readCompressedSize,
  parseApiVersion,
  parseFeatures,
  isKnownProxyBody,
  isKnownProxyService,
};
