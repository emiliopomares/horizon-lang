# 🌅 Horizon Language

**A modern, parallel-first programming language with active objects and event-native design.**

Horizon combines the familiarity of C-family syntax with built-in support for state machines, event channels, and automatic parallelism — making distributed and concurrent programming a natural part of the language, not a library afterthought.

## Quick Start

### 🐧 Linux Setup

```bash
# Install dependencies and register global `hzc` / `hc` commands
npm install
npm link
make setup

# Transpile and compile a Horizon program to a native binary
hzc build tests/fixtures/sprite_test.hz -o build/sprite_test
./build/sprite_test
```

### 🍎 macOS Setup

To compile and run graphics/UI features (such as sprites and viewports) on macOS, you need **XQuartz**:

1. **Install XQuartz** via Homebrew:
   ```bash
   brew install --cask xquartz
   ```
   *(Be sure to log out of your macOS user session and log back in to register environment variables!)*

2. **Bootstrap the project**:
   ```bash
   npm install
   npm link
   make setup
   ```
   *This automatically configures Python, downloads the macOS Universal2 ONNX Runtime C++ SDK, and fetches the required ML models!*

3. **Compile & Run**:
   Ensure XQuartz is launched, then compile and run your Horizon scripts:
   ```bash
   hzc build tests/fixtures/sprite_test.hz -o build/sprite_test
   ./build/sprite_test
   ```

### 🪟 Windows Setup

1. **Prerequisites**:
   - **Node.js** (v18+)
   - **C++20 compiler (`g++`)**: install **MSYS2 / MinGW-w64** (`pacman -S mingw-w64-ucrt-x86_64-gcc`) and add `C:\msys64\ucrt64\bin` to your system `PATH` (verify with `g++ --version`).

2. **Install & register the `hzc` CLI**:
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

3. **Firewall (for `dfor` distributed worker)**:
   - Allow inbound **TCP port `43001`** (and UDP `42990`) on Private networks when Windows Defender Firewall prompts for `node.exe`.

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
