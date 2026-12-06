# 🌅 Horizon Language

**A modern, parallel-first programming language with active objects and event-native design.**

Horizon combines the familiarity of C-family syntax with built-in support for state machines, event channels, and automatic parallelism — making distributed and concurrent programming a natural part of the language, not a library afterthought.

## Quick Start & System Dependencies

Horizon compiles `.hz` programs to native C++20 binaries (`g++` / `clang++`) and loads optional GPU (`CUDA` / `Metal` / `OpenCL`) and audio (`PulseAudio`) backends dynamically at runtime.

### ⚡ One-Command Setup Scripts

| OS | Full Setup (Compiler + GUI + GPU + `hzc`) | Headless Worker Only (`hzc node`) |
|----|-------------------------------------------|-----------------------------------|
| **Linux** | `./scripts/setup-linux.sh` | `./scripts/setup-linux.sh --headless` |
| **macOS** | `./scripts/setup-macos.sh` | `./scripts/setup-macos.sh --headless` |
| **Windows (PowerShell)** | `powershell -ExecutionPolicy Bypass -File .\scripts\setup-windows.ps1` | *(same script)* |

### 🐧 Linux Setup

1. **Install System Dependencies** (C++20 compiler, **X11 headers/libs** for GUI apps, optional **OpenCL** for `@gpu`, optional **PulseAudio** for audio):

   **Debian / Ubuntu / Mint / Pop!_OS:**
   ```bash
   # Core compiler + X11 GUI (fixes missing X11/Xlib.h or -lX11)
   sudo apt update && sudo apt install -y build-essential g++ libx11-dev nodejs npm

   # Optional: GPU compute (@gpu / @distributed @gpu via OpenCL)
   sudo apt install -y ocl-icd-libopencl1 clinfo
   # Plus your GPU vendor OpenCL ICD (pick the one matching your GPU):
   #   NVIDIA: sudo apt install -y nvidia-opencl-icd   (usually included with NVIDIA proprietary driver)
   #   Intel:  sudo apt install -y intel-opencl-icd
   #   AMD:    sudo apt install -y mesa-opencl-icd

   # Optional: Audio playback (AudioOut / synth demos)
   sudo apt install -y libpulse0
   ```

   **Fedora / RHEL / Nobara:**
   ```bash
   sudo dnf install -y gcc-c++ libX11-devel nodejs npm ocl-icd clinfo pulseaudio-libs
   ```

   **Arch / Manjaro / EndeavourOS:**
   ```bash
   sudo pacman -S --needed base-devel libx11 nodejs npm ocl-icd clinfo libpulse
   ```

   > **Headless LAN Workers (`hzc node`):** X11 (`libx11-dev`) is **not** required on worker-only machines — remote `@distributed` kernels are compiled automatically with `-DHORIZON_NO_X11`.
   > **Firewall:** If `ufw` or `firewalld` is enabled, allow inbound **TCP `43001`** and **UDP `42990`** for `@distributed` LAN clusters.

2. **Install Horizon CLI & Build:**
   ```bash
   npm install
   npm link
   make setup

   # Transpile and compile a Horizon program to a native binary
   hzc build tests/fixtures/sprite_test.hz -o build/sprite_test
   ./build/sprite_test
   ```

### 🍎 macOS Setup

1. **Install Prerequisites:**
   - **Xcode Command Line Tools** (`clang++` C++20 compiler & Apple **Metal** GPU support):
     ```bash
     xcode-select --install
     ```
   - **Node.js** (v18+):
     ```bash
     brew install node
     ```
   - **XQuartz** (required for X11 GUI windows/sprites; not needed for headless `hzc node` workers):
     ```bash
     brew install --cask xquartz
     ```
     *(Log out of your macOS session and log back in after installing XQuartz so `/opt/X11` and `$DISPLAY` are registered.)*
   - **GPU (`@gpu` / `@distributed @gpu`)**: Apple Silicon / macOS **Metal** works out of the box with zero extra packages.

2. **Bootstrap the Project:**
   ```bash
   npm install
   npm link
   make setup
   ```
   *This automatically configures Python, downloads the macOS Universal2 ONNX Runtime C++ SDK, and fetches the required ML models.*

3. **Compile & Run:**
   Ensure XQuartz is running, then build and execute:
   ```bash
   hzc build tests/fixtures/sprite_test.hz -o build/sprite_test
   ./build/sprite_test
   ```

### 🪟 Windows Setup

1. **Install Prerequisites:**
   - **Node.js** (v18+): [nodejs.org](https://nodejs.org/)
   - **C++20 compiler (`g++`)**: install [MSYS2](https://www.msys2.org/), open the **MSYS2 UCRT64** terminal, and run:
     ```bash
     pacman -S --needed mingw-w64-ucrt-x86_64-gcc
     ```
     Add `C:\msys64\ucrt64\bin` to your Windows System `PATH` and verify with `g++ --version`.
   - **GPU (`@gpu` / `@distributed @gpu`)**: standard NVIDIA, AMD, and Intel Windows GPU drivers include `OpenCL.dll` (and `nvcuda.dll` on NVIDIA) automatically.
   - **GUI Apps (X11)**: native Windows supports CLI apps and `@distributed` / `@distributed @gpu` worker nodes (`hzc node`). To build and display X11 GUI demos on Windows, run them inside **WSL2 (WSLg)** following the Linux Setup instructions above.

2. **Install & Register the `hzc` CLI:**
   ```powershell
   npm install
   npm link
   ```
   > **Note (PowerShell):** `npm install` alone does not add `hzc` to your `PATH` — you must run `npm link` once from the repo root. If PowerShell blocks `hzc.ps1` with an execution policy error, run:
   > ```powershell
   > Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
   > ```
   > Alternatively, you can always invoke Horizon directly without `npm link`:
   > ```powershell
   > node src/index.js node --name WinPC
   > ```

3. **Firewall (for `@distributed` LAN worker):**
   - Allow inbound **TCP port `43001`** (and **UDP `42990`**) on Private networks when Windows Defender Firewall prompts for `node.exe`.

## Hello, World

```horizon
console.log("Hello, Horizon!")
```

## Variables

```horizon
let name: string = "Horizon"
let mut counter: int = 0
const PI: float = 3.14159

counter += 1
console.log(name + " " + counter)
```

## Features

| Feature | Status |
|---------|--------|
| Variable declarations (`let`, `const`) | 🔧 Phase 1 |
| Type annotations (`name: type`) | 🔧 Phase 1 |
| Modules & imports | 🔧 Phase 1 |
| Implicit modules (`console`) | 🔧 Phase 1 |
| Top-level statements | 🔧 Phase 1 |
| Functions | 📋 Planned |
| Units (active classes) | 📋 Planned |
| State machines | 📋 Planned |
| Event channels | 📋 Planned |
| Automatic parallelism | 📋 Planned |
| Distributed replicas | 📋 Planned |
| GPU annotations | 📋 Future |

## Targets

- **C++ Transpiler** — Generates C++17 code, compilable with g++/clang++/MSVC.
- **Node.js Interpreter** — Tree-walking interpreter for rapid development and scripting.

## Project Structure

```
grammar/          ANTLR4 lexer & parser grammars
src/              Compiler & runtime source code
  compiler/       AST builder, error handling
  targets/        C++ emitter, Node.js interpreter
  runtime/        Runtime libraries for each target
tests/            Test suites
examples/         Example .hz programs
```

## Development

```bash
# Regenerate parser from grammar
npm run antlr

# Run tests
npm test

# Run a specific test
npx jest tests/grammar/variables.test.js
```

## Distributed Compute Node (`@distributed` LAN Service)

Horizon programs using `@distributed` (and `@distributed @gpu` for heterogeneous Multi-GPU) can automatically distribute parallel loops across other machines on your local network — including **heterogeneous clusters** (`linux-x86_64`, `linux-aarch64`, `darwin-arm64`, `darwin-x86_64`, `win32-x86_64`).

### 1. Start the Node Daemon on Worker Machines

On each worker machine in your LAN, run:

```bash
node src/index.js node --port 43001 --name Worker1
```

- `--port` (optional, default `43001`): TCP port for binary/source sync and chunk execution.
- `--name` (optional, default machine hostname): Human-readable node label shown in `Cluster.summary()`.
- **Auto-discovery**: The daemon announces itself over UDP multicast (`239.255.42.99:42990`).
- **Heterogeneous architectures**: Same-arch nodes receive the compiled binary directly; different-arch nodes automatically compile the embedded headless C++ worker (`-DHORIZON_NO_X11`) on first run and cache it by SHA-256 in `~/.cache/hzd/`.

### 2. Build & Run the 4-Mode Path Tracer Demo on the Master Machine

```bash
node src/index.js build examples/pathtracer_dfor.hz -o build/pathtracer_dfor
./build/pathtracer_dfor
```

Press **`Select`** (gamepad) or **`Space`** / **`Enter`** (keyboard) to cycle through all 4 modes: **Local CPU (`@parallel`)**, **Local GPU (`@gpu` 2D)**, **Distributed CPU (`@distributed`)**, and **Distributed GPU (`@distributed @gpu` 2D)**.

### 3. Useful Environment Variables

| Variable | Purpose |
|----------|---------|
| `HZ_DFOR_NODES=ip1:43001,ip2:43001` | Specify worker nodes explicitly if your router/firewall blocks UDP multicast |
| `HZ_DFOR_LOCAL=0` | Disable local execution and run all `@distributed` chunks strictly on remote workers |
| `HZ_DFOR_FORCE_SRC=1` | Force remote source compilation (`CMD_PUT_SRC`) even between same-arch nodes |
| `HZ_GPU_BACKEND=cpu\|opencl\|cuda\|metal` | Override automatic GPU backend selection |

## License

MIT
