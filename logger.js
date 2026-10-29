// Bandwidth Guardian — Logger
// Exposes a global BwLogger object.
// Shared across service worker, content scripts, and options/popup.

const Levels = {
  DEBUG: 0,
  INFO:  1,
  WARN:  2,
  ERROR: 3,
  OFF:   4
};

// Build configuration default log level. Set to Levels.WARN for production.
const DEFAULT_LEVEL = Levels.WARN;
let currentLevel = DEFAULT_LEVEL;

const BwLogger = {
  Levels: Levels,

  setLevel(level) {
    if (typeof level === "string") {
      const upper = level.toUpperCase();
      if (upper in Levels) {
        currentLevel = Levels[upper];
        return;
      }
    }
    if (typeof level === "number" && level >= 0 && level <= 4) {
      currentLevel = level;
    }
  },

  getLevel() {
    return currentLevel;
  },

  debug(...args) {
    if (currentLevel <= Levels.DEBUG) {
      console.debug("[BWG DEBUG]", ...args);
    }
  },

  info(...args) {
    if (currentLevel <= Levels.INFO) {
      console.log("[BWG INFO]", ...args);
    }
  },

  warn(...args) {
    if (currentLevel <= Levels.WARN) {
      console.warn("[BWG WARN]", ...args);
    }
  },

  error(...args) {
    if (currentLevel <= Levels.ERROR) {
      console.error("[BWG ERROR]", ...args);
    }
  }
};

// Expose globally
globalThis.BwLogger = BwLogger;
if (typeof self !== "undefined") self.BwLogger = BwLogger;
if (typeof window !== "undefined") window.BwLogger = BwLogger;
