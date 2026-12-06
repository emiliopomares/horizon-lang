#!/usr/bin/env bash
# Horizon Language — Linux Dependency & CLI Setup Script
# Supports Debian/Ubuntu/Mint/Pop!_OS (apt), Fedora/RHEL (dnf), Arch/Manjaro (pacman), openSUSE (zypper).
# Usage:
#   ./scripts/setup-linux.sh             # Full setup (Compiler + X11 GUI + OpenCL GPU + PulseAudio + hzc)
#   ./scripts/setup-linux.sh --headless  # Worker-only setup (no X11 / no PulseAudio)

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

SUDO=""
if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then
    SUDO="sudo"
fi

echo "==> Horizon Linux Setup (headless=${HEADLESS})"

GPU_VENDOR=""
if command -v lspci >/dev/null 2>&1; then
    VGA_LINE="$(lspci 2>/dev/null | grep -iE 'vga|3d|display' | head -n 1 || true)"
    echo "    Detected GPU: ${VGA_LINE:-none}"
    if echo "$VGA_LINE" | grep -qi "nvidia"; then
        GPU_VENDOR="nvidia"
    elif echo "$VGA_LINE" | grep -qi "intel"; then
        GPU_VENDOR="intel"
    elif echo "$VGA_LINE" | grep -qiE "amd|ati|radeon"; then
        GPU_VENDOR="amd"
    fi
fi

if command -v apt-get >/dev/null 2>&1; then
    echo "==> Detected apt (Debian/Ubuntu)"
    PKGS=(build-essential g++ nodejs npm ocl-icd-libopencl1 clinfo)
    if [ "$HEADLESS" -eq 0 ]; then
        PKGS+=(libx11-dev libpulse0)
    fi
    $SUDO apt-get update
    $SUDO apt-get install -y "${PKGS[@]}"

    # Install matching OpenCL ICD if available in repos
    if [ "$GPU_VENDOR" = "intel" ]; then
        $SUDO apt-get install -y intel-opencl-icd || true
    elif [ "$GPU_VENDOR" = "amd" ]; then
        $SUDO apt-get install -y mesa-opencl-icd || true
    elif [ "$GPU_VENDOR" = "nvidia" ]; then
        if [ ! -e /etc/OpenCL/vendors/nvidia.icd ]; then
            $SUDO apt-get install -y nvidia-opencl-icd || true
        fi
    fi

elif command -v dnf >/dev/null 2>&1; then
    echo "==> Detected dnf (Fedora/RHEL)"
    PKGS=(gcc-c++ nodejs npm ocl-icd clinfo)
    if [ "$HEADLESS" -eq 0 ]; then
        PKGS+=(libX11-devel pulseaudio-libs)
    fi
    $SUDO dnf install -y "${PKGS[@]}"
    if [ "$GPU_VENDOR" = "intel" ]; then
        $SUDO dnf install -y intel-compute-runtime || true
    elif [ "$GPU_VENDOR" = "amd" ]; then
        $SUDO dnf install -y mesa-libOpenCL || true
    fi

elif command -v pacman >/dev/null 2>&1; then
    echo "==> Detected pacman (Arch/Manjaro)"
    PKGS=(base-devel nodejs npm ocl-icd clinfo)
    if [ "$HEADLESS" -eq 0 ]; then
        PKGS+=(libx11 libpulse)
    fi
    $SUDO pacman -S --needed --noconfirm "${PKGS[@]}"
    if [ "$GPU_VENDOR" = "intel" ]; then
        $SUDO pacman -S --needed --noconfirm intel-compute-runtime || true
    elif [ "$GPU_VENDOR" = "amd" ]; then
        $SUDO pacman -S --needed --noconfirm opencl-mesa || true
    elif [ "$GPU_VENDOR" = "nvidia" ]; then
        $SUDO pacman -S --needed --noconfirm opencl-nvidia || true
    fi

elif command -v zypper >/dev/null 2>&1; then
    echo "==> Detected zypper (openSUSE)"
    PKGS=(gcc-c++ nodejs npm libOpenCL1 clinfo)
    if [ "$HEADLESS" -eq 0 ]; then
        PKGS+=(libX11-devel libpulse0)
    fi
    $SUDO zypper --non-interactive install "${PKGS[@]}"
else
    echo "ERROR: Unsupported package manager. Please install g++, libx11-dev, nodejs, npm, and OpenCL ICD manually."
    exit 1
fi

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

echo "==> Installing Node dependencies & linking hzc CLI..."
npm install
npm link || $SUDO npm link || echo "Note: could not run global 'npm link'; use 'node src/index.js ...' directly."

echo ""
echo "==> Verification:"
echo "    g++:    $(g++ --version | head -n 1)"
echo "    node:   $(node --version)"
if command -v clinfo >/dev/null 2>&1; then
    echo "    OpenCL: $(clinfo -l 2>/dev/null | tr '\n' ' ' || echo 'none detected')"
fi
echo ""
echo "Done! Try: hzc build examples/pathtracer_dfor.hz -o build/pathtracer_dfor"
echo "Or start a LAN worker: hzc node --port 43001"
