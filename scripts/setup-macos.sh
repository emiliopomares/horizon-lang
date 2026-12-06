#!/usr/bin/env bash
# Horizon Language — macOS Dependency & CLI Setup Script
# Installs Xcode CLT (clang++ & Metal), Node.js, optional XQuartz (for X11 GUI), and links `hzc`.
# Usage:
#   ./scripts/setup-macos.sh             # Full setup (Compiler + Metal + XQuartz GUI + hzc)
#   ./scripts/setup-macos.sh --headless  # Worker-only setup (skips XQuartz)

set -euo pipefail

HEADLESS=0
for arg in "$@"; do
    case "$arg" in
        --headless) HEADLESS=1 ;;
        -h|--help)
            echo "Usage: $0 [--headless]"
            exit 0
            ;;
    esac
done

echo "==> Horizon macOS Setup (headless=${HEADLESS})"

# 1) Xcode Command Line Tools (provides clang++ and Apple Metal ObjC runtime)
if ! xcode-select -p >/dev/null 2>&1; then
    echo "==> Installing Xcode Command Line Tools..."
    xcode-select --install || true
    echo "Please complete the Xcode Command Line Tools prompt and re-run this script."
    exit 0
fi

# 2) Homebrew check
if ! command -v brew >/dev/null 2>&1; then
    echo "ERROR: Homebrew is not installed. Install it from https://brew.sh and re-run."
    exit 1
fi

# 3) Node.js
if ! command -v node >/dev/null 2>&1; then
    echo "==> Installing Node.js via Homebrew..."
    brew install node
fi

# 4) XQuartz (only for GUI apps; headless `hzc node` workers do not need it)
XQUARTZ_INSTALLED_NOW=0
if [ "$HEADLESS" -eq 0 ]; then
    if [ ! -d "/opt/X11" ]; then
        echo "==> Installing XQuartz for X11 GUI support..."
        brew install --cask xquartz
        XQUARTZ_INSTALLED_NOW=1
    else
        echo "    XQuartz already present at /opt/X11"
    fi
fi

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

echo "==> Installing Node dependencies & linking hzc CLI..."
npm install
npm link || echo "Note: could not run global 'npm link'; use 'node src/index.js ...' directly."

echo ""
echo "==> Verification:"
echo "    clang++: $(clang++ --version | head -n 1)"
echo "    node:    $(node --version)"
echo "    GPU:     Apple Metal (native)"
if [ "$XQUARTZ_INSTALLED_NOW" -eq 1 ]; then
    echo ""
    echo "IMPORTANT: XQuartz was just installed. Log out and log back in before running GUI apps."
fi
echo ""
echo "Done! Start a LAN worker with: hzc node --port 43001"
