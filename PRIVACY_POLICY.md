# Privacy Policy — Bandwidth Guardian

Bandwidth Guardian is committed to protecting your privacy. This policy outlines how the extension processes your information.

## 1. No Data Collection or Transmission
Bandwidth Guardian does **not** collect, store, or transmit any personal data, browsing history, or telemetry to the extension developer or any third party. 

## 2. Local-Only Processing
All data and settings are stored locally on your device:
- **Settings**: Your preferences (compression level, grayscale mode, exclusion list, proxy URL) are stored in your browser's local profile storage (`chrome.storage.local`).
- **Usage Statistics**: The file count, processed data volume, and byte savings statistics are aggregated and stored locally on your device. These statistics are never shared or transmitted.

## 3. Image Proxy Redirection
When enabled, Bandwidth Guardian redirects image URLs to a user-configured proxy server:
- By default, no proxy server is configured. You must specify your own proxy server URL.
- The proxy server will receive image URLs to fetch and compress them.
- We recommend using a self-hosted instance of [bandwidth-hero-proxy2](https://github.com/himshim/bandwidth-hero-proxy2) so you maintain complete control over the server that processes your image requests.

## 4. Permissions Usage Justification
To perform its function, the extension requires the following permissions:
- **`storage`**: Used to save settings and statistics locally in your browser.
- **`alarms`**: Used to periodically flush accumulated compression statistics to local storage without thrashing disk I/O.
- **`contextMenus`**: Allows users to quickly toggle proxy compression and domain exclusion for the active website directly from the browser context menu.
- **`declarativeNetRequestWithHostAccess`**: Used to modify Content-Security-Policy (CSP) headers on web pages so that compressed images served from your proxy domain are allowed to load. Active only when a proxy URL is configured.
- **`webRequest`**: Non-blocking observer used to read `x-bytes-saved` and `x-original-size` HTTP response headers on completed image downloads to update data usage statistics. Never inspects request payloads or personal information.
- **Host Permission (`<all_urls>`)**: Required to intercept and rewrite image elements across websites and modify headers for proxy connectivity.

## 5. Changes to This Policy
We may update this policy from time to time. Any changes will be reflected in the source code repository.

*Last updated: October 29, 2026*
