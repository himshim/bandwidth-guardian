# Chrome Web Store (CWS) Submission Guide — Bandwidth Guardian

This document provides a step-by-step checklist and metadata templates for submitting **Bandwidth Guardian** to the Chrome Web Store.

---

## 📦 1. Preparing the Package
Run the deterministic build script to compile the packages:
```powershell
python build.py
```
This produces two files in the project root:
1. **`bandwidth-guardian-<version>.zip`**: Upload this file as the primary package in the Chrome Developer Dashboard.
2. **`bandwidth-guardian-source.zip`**: Keep this archive ready. CWS reviewers sometimes request the source files for extensions (even if they don't use transpilers/bundlers) to audit the code.

---

## 📝 2. Dashboard Metadata

### Listing Metadata
- **Store Name**: `Bandwidth Guardian`
- **Short Name**: `BW Guardian`
- **Description**:
  ```text
  Save mobile data by compressing images through a self-hosted proxy before they load. 
  
  Bandwidth Guardian routes web images through a compression proxy of your choice, reducing image sizes on the fly.

  Features:
  - WebP / JPEG compression output.
  - Grayscale mode (saves up to 80% data on image-heavy pages).
  - Configurable compression quality and downscaling (max-width controls).
  - Custom per-site exclusion list to bypass proxies on specific domains.
  - Dynamic local statistics tracking (images processed and bytes saved).
  - Right-click context menu to quickly toggle domain exclusions.
  ```
- **Category**: `Productivity` or `Accessibility`
- **Primary Language**: `English`
- **Screenshots**: Provide at least 1 screenshot of the Options page and the Extension Popup in action. (Minimum 1280x800 or 640x400).

---

## 🔒 3. Privacy & Permission Justifications
In the **Privacy Practices** tab of the Chrome Developer Dashboard, you must justify the requested permissions. Use the following templates:

### Permissions Justification
- **`storage`**:
  - *Justification*: Required to save user settings (proxy URL, quality level, max image width, domain exclusions) and data-saving metrics locally in the browser profile.
- **`alarms`**:
  - *Justification*: Periodically flushes accumulated in-memory data-saving statistics to local storage without causing disk I/O thrashing during concurrent image loads.
- **`contextMenus`**:
  - *Justification*: Enables users to quickly toggle proxy compression and domain exclusions for the active site directly from the right-click menu.
- **`declarativeNetRequestWithHostAccess`**:
  - *Justification*: Modifies Content-Security-Policy (CSP) headers on web pages when the proxy is active so that compressed images served from the proxy domain are permitted to load without cross-origin CSP blockades.
- **`webRequest`**:
  - *Justification*: Non-blocking observer used to read `x-bytes-saved` and `x-original-size` response headers on completed image requests to calculate data savings. Never intercepts request bodies or personal data.

### Host Permissions Justification
- **`<all_urls>`**:
  - *Justification*: Necessary because this is a general-purpose utility designed to compress images on any website the user visits. It runs content scripts on pages to intercept image assignments and DOM-level image tags.

### Single Purpose Description
- **Description**: `Bandwidth Guardian intercepts web image requests and routes them through a user-configured proxy server to compress images before they load, saving mobile data.`

---

## 🛠️ 4. Reviewer Instructions
In the **Reviewer Instructions** box, explain how the reviewer can test the extension:

```text
Bandwidth Guardian compresses webpage images by routing them through a data compression proxy.

To test the extension:
1. Open the extension settings page.
2. In the 'Proxy URL' field, enter a public test proxy or a mockup proxy.
   (For testing purposes, you can use: https://your-mockup-proxy.example.com - or verify using the 'Test' button).
3. Browse any image-heavy webpage. The extension will intercept image loads and rewrite the src attributes to pass through the proxy.
```
