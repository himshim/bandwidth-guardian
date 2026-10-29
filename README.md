# 🛡️ Bandwidth Guardian

> A Manifest V3 replacement for **Bandwidth Hero** — save mobile data by compressing images through a self-hosted proxy before they load.

[![Version](https://img.shields.io/badge/version-0.9.4-0891b2?style=flat-square)](https://github.com/himshim/bandwidth-guardian/releases)
[![MV3](https://img.shields.io/badge/Manifest-V3-22c55e?style=flat-square)](https://developer.chrome.com/docs/extensions/mv3/intro/)
[![License](https://img.shields.io/badge/license-MIT-1a3e99?style=flat-square)](LICENSE)

Bandwidth Guardian is a modern Manifest V3 browser extension inspired by the original **Bandwidth Hero** extension, porting its image compression workflow to Manifest V3 to keep the project spirit alive in modern browsers. It routes every image through a compression proxy before the browser downloads it, supporting WebP output, grayscale mode, per-site exclusions, and custom quality controls.

---

## ⚠️ You need your own proxy server

This extension does nothing on its own. It requires a **self-hosted compression proxy** to route images through.

The easiest option is **[bandwidth-hero-proxy2](https://github.com/himshim/bandwidth-hero-proxy2)** — deploy it free in one click on Netlify. Once deployed, paste the URL into the extension's settings and you're done.

If you don't want to run your own proxy, this extension is not for you.

---

## What it does

When enabled, Bandwidth Guardian intercepts every image request in your browser and rewrites the URL to pass through your proxy. The proxy fetches and compresses the image, then sends back a smaller version. The original image is never downloaded.

It works on **Chrome**, **Kiwi Browser**, **Cromite**, and any Chromium-based browser that supports Manifest V3.

---

## Features

- **WebP output** — uses WebP automatically when the browser supports it
- **Grayscale mode** — strips colour from images; cuts bandwidth by up to 80% on image-heavy pages
- **Quality presets** — Small / Normal / Sharp, or enter a custom value (1–100)
- **Max width** — downscale oversized images before compressing (HD / Full HD / No limit)
- **Per-site exclusions** — bypass the proxy on domains where you don't want it
- **Context menu toggle** — right-click anywhere to quickly pause or resume compression with visual badge feedback
- **Live connection status** — the settings page shows whether your proxy is reachable and verifies its identity
- **Telemetry bento matrix** — tracks images optimized, total data saved, today's savings, and session savings
- **Accessible light & dark mode** — automatic OS color scheme detection with WCAG AA compliant contrast (> 4.5:1)
- **Fast non-blocking execution** — main world script interception and `requestAnimationFrame` DOM batching for ultra-fast rendering

---

## Installation

> **Note:** This extension is not on the Chrome Web Store. You install it manually by loading an unpacked extension. Chrome will show a "Developer mode extensions" banner on each browser launch — this is normal. Click **Keep** or dismiss it.

### Option A — Download the release ZIP (easiest)

1. Go to the [Releases page](https://github.com/himshim/bandwidth-guardian/releases)
2. Download `bandwidth-guardian-0.9.4.zip`
3. Unzip it to a **permanent folder** on your machine (do not delete it after installing)
4. Open `chrome://extensions` in Chrome (or `kiwi://extensions` on Kiwi Browser)
5. Enable **Developer mode** using the toggle in the top-right corner
6. Click **Load unpacked** and select the folder you unzipped

### Option B — Load from source

```bash
git clone https://github.com/himshim/bandwidth-guardian.git
```

Then follow steps 4–6 above, selecting the cloned folder instead.

### After installing

1. Click the Bandwidth Guardian icon in your toolbar
2. Open **Settings**
3. Paste your proxy URL into the **Proxy URL** field — the extension validates it automatically
4. The status indicator will show 🟢 **Verified** when the proxy is reachable and recognised

---

## Proxy setup

### Recommended proxy

**[bandwidth-hero-proxy2](https://github.com/himshim/bandwidth-hero-proxy2)** — a serverless function compatible with Netlify, Vercel, and similar platforms.

[![Deploy to Netlify](https://www.netlify.com/img/deploy/button.svg)](https://app.netlify.com/start/deploy?repository=https://github.com/himshim/bandwidth-hero-proxy2)

### Compatibility

| Extension version | Proxy 2 version | Status |
|---|---|---|
| 0.9.x | latest | ✅ Tested |
| 1.0.x (planned) | latest | Supported |

### Protocol

The extension speaks to the proxy using the standard Bandwidth Hero URL scheme:

```
GET <proxy-url>?url=<encoded-image-url>&quality=<n>&bw=0|1&jpeg=0|1&max_width=<n>
```

The extension reads telemetry from `x-bh-bytes-saved` and `x-bh-original-size` response headers (with fallback to the legacy `x-bytes-saved` / `x-original-size` headers for older proxy deployments).

---

## Building from source

The build script produces a **deterministic ZIP** — identical output on any machine, byte-for-byte.

```bash
python build.py
# outputs: bandwidth-guardian-0.9.4.zip    (release)
#          bandwidth-guardian-source.zip  (full source archive)
```

SHA-256 hashes are printed at the end. You can verify a downloaded release ZIP against the hash published in the release notes.

**Run tests:**

```bash
node test-health-check.js     # 54 tests — proxy health check & protocol parsing
node test-proxy-provider.js   # proxy URL / compression logic
```

### GitHub Actions Release Automation

Releases can be generated and published automatically using GitHub Actions:
- **Manual Trigger**: Navigate to **Actions** → **Publish Release** → click **Run workflow**. It runs the tests, executes `build.py`, generates SHA-256 hashes, and publishes the tagged GitHub release with the attached release and source archives.
- **Tag Trigger**: Pushing any tag matching `v*` (e.g. `git tag v0.9.4 && git push origin v0.9.4`) automatically triggers a verified release build.

---

## How it works (brief)

Image interception uses two content scripts:

| Script | Role |
|---|---|
| `prehook.js` | Injected at `document_start` in the **MAIN world** before the HTML parser runs. Transparently proxies `HTMLImageElement.prototype.src`, `srcset`, `setAttribute`, and `new Image()` while preserving DOM getters. |
| `content.js` | Injected at `document_idle` in the isolated world. Batches HTML-parsed `<img src>`, srcset, lazy attributes, and CSS `background-image` using `requestAnimationFrame`, bridges settings, and attaches network error fallbacks. |

`declarativeNetRequest` dynamically strips `Content-Security-Policy` headers only for the active proxy origin to ensure compressed images load seamlessly.

---

## Contributing

Pull requests are welcome. Open an issue first for anything beyond a small bug fix.

```bash
git clone https://github.com/himshim/bandwidth-guardian.git
cd bandwidth-guardian

# Run tests
node test-health-check.js
node test-proxy-provider.js

# Load in Chrome: chrome://extensions → Developer mode → Load unpacked → select this folder
```

---

## Background & Credits

Bandwidth Guardian is inspired by **[Bandwidth Hero](https://github.com/ayastreb/bandwidth-hero)** (created by **Anatoliy Yastreb**, MIT License) and ports its image-compression workflow to Manifest V3 to keep the project spirit alive after Chrome deprecated MV2 extensions.

### Why Bandwidth Guardian?
* **Keeping the Spirit Alive in MV3**: The original Bandwidth Hero extension was built on Manifest V2, which Google Chrome has officially deprecated and disabled. Bandwidth Guardian ports the functionality so users can continue saving data on modern browsers.
* **Full Wire-Protocol Compatibility**: Built from the ground up for Manifest V3 while preserving complete wire-protocol compatibility with Bandwidth Hero proxy servers — such as the updated serverless port **[bandwidth-hero-proxy2](https://github.com/himshim/bandwidth-hero-proxy2)**.
* **Performance & Modern UX**: Built with non-blocking async health checks, debounced URL validation, automated CSP stripping via Declarative Net Request, and low-latency local storage state mirroring.

---

## License

MIT — see [LICENSE](LICENSE)
