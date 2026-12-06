# Horizon Language — Windows Dependency & CLI Setup Script (PowerShell)
# Installs Node.js (if missing), MSYS2 + MinGW-w64 g++ (C++20), links `hzc`, and prints firewall setup.
# Usage (from repo root in PowerShell):
#   powershell -ExecutionPolicy Bypass -File .\scripts\setup-windows.ps1

$ErrorActionPreference = "Stop"

Write-Host "==> Horizon Windows Setup" -ForegroundColor Cyan

# 1) Allow local npm scripts (hzc.ps1) in CurrentUser scope
try {
    $policy = Get-ExecutionPolicy -Scope CurrentUser
    if ($policy -eq "Restricted" -or $policy -eq "Undefined") {
        Write-Host "==> Setting PowerShell ExecutionPolicy (CurrentUser -> RemoteSigned)..."
        Set-ExecutionPolicy -Scope CurrentUser RemoteSigned -Force
    }
} catch {
    Write-Warning "Could not update ExecutionPolicy automatically: $_"
}

# 2) Node.js
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    if (Get-Command winget -ErrorAction SilentlyContinue) {
        Write-Host "==> Installing Node.js LTS via winget..."
        winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
        $env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User")
    } else {
        Write-Error "Node.js is not installed and winget is unavailable. Install Node.js v18+ from https://nodejs.org/"
    }
}

# 3) MinGW-w64 g++ (C++20) via MSYS2
$ucrtBin = "C:\msys64\ucrt64\bin"
if (-not (Get-Command g++ -ErrorAction SilentlyContinue)) {
    if (-not (Test-Path "C:\msys64\usr\bin\bash.exe")) {
        if (Get-Command winget -ErrorAction SilentlyContinue) {
            Write-Host "==> Installing MSYS2 via winget..."
            winget install -e --id MSYS2.MSYS2 --accept-package-agreements --accept-source-agreements
        } else {
            Write-Error "g++ not found. Install MSYS2 from https://www.msys2.org/ and run: pacman -S mingw-w64-ucrt-x86_64-gcc"
        }
    }

    if (Test-Path "C:\msys64\usr\bin\bash.exe") {
        Write-Host "==> Installing MinGW-w64 UCRT64 g++ via MSYS2 pacman..."
        & "C:\msys64\usr\bin\bash.exe" -lc "pacman -Sy --noconfirm --needed mingw-w64-ucrt-x86_64-gcc"
    }

    if (Test-Path $ucrtBin) {
        $userPath = [System.Environment]::GetEnvironmentVariable("Path", "User")
        if ($userPath -notlike "*$ucrtBin*") {
            Write-Host "==> Adding $ucrtBin to User PATH..."
            [System.Environment]::SetEnvironmentVariable("Path", "$userPath;$ucrtBin", "User")
        }
        $env:Path = "$env:Path;$ucrtBin"
    }
}

# 4) Install npm dependencies and register `hzc` globally
$repoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $repoRoot
try {
    Write-Host "==> Running npm install & npm link..."
    npm install
    npm link
} finally {
    Pop-Location
}

# 5) Optional Firewall rules for @distributed LAN worker (TCP 43001 & UDP 42990)
$isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if ($isAdmin) {
    Write-Host "==> Adding Windows Firewall rules for Horizon LAN worker (TCP 43001, UDP 42990)..."
    New-NetFirewallRule -DisplayName "Horizon Node TCP 43001" -Direction Inbound -Protocol TCP -LocalPort 43001 -Action Allow -Profile Private -ErrorAction SilentlyContinue | Out-Null
    New-NetFirewallRule -DisplayName "Horizon Node UDP 42990" -Direction Inbound -Protocol UDP -LocalPort 42990 -Action Allow -Profile Private -ErrorAction SilentlyContinue | Out-Null
} else {
    Write-Host "Note: Run as Administrator (or allow node.exe when prompted) to open Private Firewall TCP 43001 / UDP 42990." -ForegroundColor Yellow
}

Write-Host ""
Write-Host "==> Verification:" -ForegroundColor Green
Write-Host "    node: $(node --version)"
if (Get-Command g++ -ErrorAction SilentlyContinue) {
    Write-Host "    g++:  $((g++ --version | Select-Object -First 1))"
}
Write-Host ""
Write-Host "Done! Open a new terminal and run:" -ForegroundColor Cyan
Write-Host "  hzc build examples/pathtracer_dfor.hz -o build/pathtracer_dfor.exe && .\build\pathtracer_dfor.exe"
Write-Host "  hzc node --port 43001 --name WinPC"
