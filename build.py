#!/usr/bin/env python3
# Bandwidth Guardian — cross-platform deterministic build pipeline

import os
import json
import zipfile
import hashlib
import struct
import sys

# Fixed epoch makes the build byte-for-byte reproducible regardless of when it runs.
# 2024-03-08 00:00:00 UTC
SOURCE_DATE_EPOCH = 1709856000
FIXED_DATETIME = (2024, 3, 8, 0, 0, 0)

EXTENSION_FILES = [
    "manifest.json",
    "defaults.js",
    "logger.js",
    "proxy-provider.js",
    "protocol.js",
    "service-worker.js",
    "content.js",
    "prehook.js",
    "popup.html",
    "popup.js",
    "options.html",
    "options.js",
    "_locales/en/messages.json",
    "icons/icon-16.png",
    "icons/icon-32.png",
    "icons/icon-48.png",
    "icons/icon-128.png",
    "icons/icon-16-disabled.png",
    "icons/icon-32-disabled.png",
    "icons/icon-48-disabled.png",
    "icons/icon-128-disabled.png"
]

SOURCE_FILES = EXTENSION_FILES + [
    ".gitignore",
    "README.md",
    "LICENSE",
    "PRIVACY_POLICY.md",
    "CWS_SUBMISSION_GUIDE.md",
    "build.py",
    "build.sh",
    "test-proxy-provider.js",
    "test-health-check.js",
    ".github/workflows/build.yml",
    ".github/workflows/publish.yml"
]

def get_sha256(filepath):
    h = hashlib.sha256()
    with open(filepath, "rb") as f:
        while chunk := f.read(65536):
            h.update(chunk)
    return h.hexdigest()

def get_png_dimensions(filepath):
    try:
        with open(filepath, "rb") as f:
            sig = f.read(8)
            if sig == b"\x89PNG\r\n\x1a\n":
                f.read(8) # skip chunk length and type (IHDR)
                w, h = struct.unpack(">II", f.read(8))
                return w, h
    except Exception:
        pass
    return None

def validate_extension():
    print("=== Phase 1: Validation ===")
    errors = []
    warnings = []

    # 1. Manifest verification
    if not os.path.exists("manifest.json"):
        errors.append("manifest.json not found")
        return False, errors, warnings
    
    try:
        with open("manifest.json", "r", encoding="utf-8") as f:
            manifest = json.load(f)
    except Exception as e:
        errors.append(f"Failed to parse manifest.json: {e}")
        return False, errors, warnings

    if manifest.get("manifest_version") != 3:
        errors.append(f"Invalid manifest_version: {manifest.get('manifest_version')} (Must be 3)")

    # Check for forbidden/deprecated permissions
    permissions = manifest.get("permissions", [])
    if "tabs" in permissions:
        errors.append("Unused/unnecessary permission found: 'tabs'")
    
    # 2. File existence check
    for file in EXTENSION_FILES:
        if not os.path.exists(file):
            errors.append(f"Required file missing: {file}")

    # 3. Verify Icon Dimensions
    icon_dims = {
        "icons/icon-16.png": (16, 16),
        "icons/icon-32.png": (32, 32),
        "icons/icon-48.png": (48, 48),
        "icons/icon-128.png": (128, 128),
        "icons/icon-16-disabled.png": (16, 16),
        "icons/icon-32-disabled.png": (32, 32),
        "icons/icon-48-disabled.png": (48, 48),
        "icons/icon-128-disabled.png": (128, 128)
    }

    for icon_path, expected_dim in icon_dims.items():
        if os.path.exists(icon_path):
            actual_dim = get_png_dimensions(icon_path)
            if actual_dim != expected_dim:
                errors.append(f"Invalid icon dimensions for {icon_path}: expected {expected_dim}, got {actual_dim}")
        else:
            errors.append(f"Icon missing: {icon_path}")

    # 4. Security & Syntax Sanitization
    for file in EXTENSION_FILES:
        if file.endswith(".js") and os.path.exists(file):
            with open(file, "r", encoding="utf-8") as f:
                content = f.read()
                if "eval(" in content:
                    errors.append(f"Forbidden eval() call found in: {file}")
                import re
                if re.search(r"http://[a-zA-Z0-9-]+\.[a-zA-Z0-9-]", content) and not "http://localhost" in content:
                    warnings.append(f"Insecure http:// protocol reference found in: {file}")
                # check for manifest-declared script matches
                if "chrome.storage.sync" in content:
                    warnings.append(f"Deprecated chrome.storage.sync reference found in: {file}")

    # 5. Localization file check
    loc_path = "_locales/en/messages.json"
    if os.path.exists(loc_path):
        try:
            with open(loc_path, "r", encoding="utf-8") as f:
                loc = json.load(f)
            # check that manifest keys exist in locales
            if not loc.get("extensionName"):
                errors.append("Missing localized name 'extensionName' in messages.json")
            if not loc.get("extensionDescription"):
                errors.append("Missing localized description 'extensionDescription' in messages.json")
        except Exception as e:
            errors.append(f"Failed to parse messages.json: {e}")

    # 6. Orphaned files check (e.g., .DS_Store, .git)
    extension_files_norm = [os.path.normpath(f) for f in EXTENSION_FILES]
    source_files_norm = [os.path.normpath(f) for f in SOURCE_FILES]

    for root, dirs, files in os.walk("."):
        path_parts = root.split(os.sep)
        if ".git" in path_parts or "node_modules" in path_parts or ".agents" in path_parts or ".gemini" in path_parts:
            continue
        for file in files:
            # Get path relative to the current directory
            raw_path = os.path.join(root, file)
            rel_path = os.path.relpath(raw_path, ".")
            
            # Skip build outputs, ignored meta, and temporary files
            if rel_path.endswith(".zip") or rel_path == "build.py" or rel_path == "skills-lock.json":
                continue
            
            if rel_path not in extension_files_norm and rel_path not in source_files_norm:
                warnings.append(f"Orphaned/untracked file in workspace: {rel_path}")

    success = len(errors) == 0
    return success, errors, warnings

def build_zip(filename, file_list):
    # Sort file list for entry order determinism
    sorted_files = sorted(file_list)
    with zipfile.ZipFile(filename, "w", zipfile.ZIP_DEFLATED) as z:
        for file in sorted_files:
            # Set fixed timestamps for deterministic output
            z_info = zipfile.ZipInfo(file)
            z_info.date_time = FIXED_DATETIME
            z_info.external_attr = 0o644 << 16  # standard file permissions
            
            with open(file, "rb") as f:
                data = f.read()
            z.writestr(z_info, data)

def main():
    # Run validation
    success, errors, warnings = validate_extension()
    
    print("\nValidation Results:")
    for warn in warnings:
        print(f"[WARNING] {warn}")
    for err in errors:
        print(f"[ERROR] {err}")
    
    if not success:
        print("\n[ERROR] Build failed: Validation issues must be fixed.")
        sys.exit(1)
        
    print("\n[SUCCESS] Validation passed successfully.")

    # Read version
    with open("manifest.json", "r", encoding="utf-8") as f:
        manifest = json.load(f)
    version = manifest["version"]

    release_zip_name = f"bandwidth-guardian-{version}.zip"
    source_zip_name = f"bandwidth-guardian-source.zip"

    # Phase 2: Package & Deterministic Verification
    print("\n=== Phase 2: Deterministic Package ===")
    
    # Build release zip twice to verify hashes
    temp_zip_1 = "temp_release_1.zip"
    temp_zip_2 = "temp_release_2.zip"
    
    try:
        build_zip(temp_zip_1, EXTENSION_FILES)
        build_zip(temp_zip_2, EXTENSION_FILES)
        
        hash_1 = get_sha256(temp_zip_1)
        hash_2 = get_sha256(temp_zip_2)
        
        if hash_1 != hash_2:
            print("[ERROR] Deterministic packaging verification failed! Hashes do not match.")
            print(f"Hash 1: {hash_1}")
            print(f"Hash 2: {hash_2}")
            sys.exit(1)
            
        print("[SUCCESS] Deterministic verification passed (Identical build hashes match).")
        
        # Rename to final filename
        if os.path.exists(release_zip_name):
            os.remove(release_zip_name)
        os.rename(temp_zip_1, release_zip_name)
        os.remove(temp_zip_2)
        
    except Exception as e:
        # Cleanup
        for temp in [temp_zip_1, temp_zip_2]:
            if os.path.exists(temp):
                os.remove(temp)
        print(f"[ERROR] Packaging failed: {e}")
        sys.exit(1)

    # Build source zip
    try:
        if os.path.exists(source_zip_name):
            os.remove(source_zip_name)
        build_zip(source_zip_name, SOURCE_FILES)
        print("[SUCCESS] Source ZIP generated successfully.")
    except Exception as e:
        print(f"[ERROR] Source packaging failed: {e}")
        sys.exit(1)

    # Build report
    print("\n=== Phase 3: Build Report ===")
    print(f"Release ZIP:   {release_zip_name}")
    print(f"Size:          {os.path.getsize(release_zip_name)} bytes")
    print(f"SHA-256 Hash:  {get_sha256(release_zip_name)}")
    print(f"Source ZIP:    {source_zip_name}")
    print(f"Size:          {os.path.getsize(source_zip_name)} bytes")
    print(f"SHA-256 Hash:  {get_sha256(source_zip_name)}")
    print("\n[SUCCESS] Deterministic build completed successfully.")

if __name__ == "__main__":
    main()
