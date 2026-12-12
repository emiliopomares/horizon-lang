# Changelog

All notable changes to the **Horizon** language compiler (`hzc`), C++/WASM runtimes, standard library, and example demos are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

---

## [Unreleased]

### Added
- **Cancelable Async Task Blocks (`.{ ... }`) & Chunk-Boundary Cancellation for `@parallel` / `@distributed`**:
  - Added `.{ ... }` expression syntax (`AsyncBlockExpression` in `grammar/HorizonParser.g4`, regenerated ANTLR 4.13.1 parser, `src/compiler/ast.js`, `ASTBuilder.js`, `SemanticAnalyzer.js`) — spawns a background task returning `Future<T>` with automatic inner return-type inference, composable with `.= job` and inline `.= .{ ... }`.
  - Added `Future<T>` task control methods: `.cancel()`, `.isDone()`, `.isCancelled()` (and `.valid()`), backed by `Horizon::System::TaskFuture<T>` and `Horizon::System::spawn_task(...)` in `src/runtime/cpp/horizon_runtime.hpp` (and synchronous single-threaded fallback in `src/targets/wasm/WasmEmitter.js`).
  - Propagated `thread_local std::atomic<bool>* current_abort_flag` into all `parallel_for_range` / `parallel_for_range_cores` workers (`horizon_runtime.hpp`) and `DforRunner::dispatch` remote/local chunk-stealing loops (`horizon_dfor.hpp`) — zero inner-loop overhead, stopping chunk dispatch immediately at chunk/row boundaries while letting in-flight chunks finish cleanly.
  - Upgraded `examples/pathtracer_dfor.hz` and `examples/mandelbrot_c64.hz` to launch heavy renders via `this.renderJob = .{ ... }` with per-job output buffers and `this.renderJob.cancel()` on mode/parameter/camera changes, keeping UI input responsive at 60 Hz without waiting for slow renders to finish.
- **Global Event Bus (`BroadcastStatement` `Unit.*^method(...)` & `NotifyStatement` `obj^method(...)`) in WebAssembly (`WasmEmitter`, `node_runtime.js`, `playground.js`)**:
  - Added `horizon_rt.register_unit`, `bus_get_count`, and `bus_get_instance` host imports (`src/runtime/wasm/imports.js`), automatically registering live active `unit` instances (including `extends` base unit chains) and unregistering them on `kill()`.
  - Implemented typed, zero-serialization WASM dispatch for `BroadcastStatement` (`Unit.*^method(...)`) with re-entrant snapshot iteration and `NotifyStatement` (`obj^method(...)`) in `src/targets/wasm/WasmEmitter.js`, `src/runtime/wasm/node_runtime.js`, and `website/playground.js`.
  - Also fixed `readString`/`allocString` helper wiring for WASM string interpolation in `src/runtime/wasm/node_runtime.js`.
- **Reactive Signal Piping & Easing Curves (`->`) Showcase Demo (`website/demos/easing_piping_web.hz`, `examples/easing_piping_demo.hz`)**:
  - Demonstrates Horizon's reactive `inlet`/`outlet` `->` piping operator visually in both Web Playground (WASM) and Native C++20: a binary 0/1 button (`Space`/`Enter`/Gamepad `A`) drives a configurable `LinearRamp` (speed adjustable with `Up`/`Down`/Stick Y), which fans out via `->` to `EaseInNode` (cubic), `EaseOutNode` (cubic), and `EaseBounceNode` (overshoot `<0` / `>1`), feeding 5 `ReactiveSprite`s on the right whose scale `[minScale, maxScale]` responds in real time (Row 1 direct 0/1 step, Row 2 linear, Row 3 ease-in, Row 4 ease-out, Row 5 bounce/overshoot) with live signal meters and wiring diagram.
  - Registered in `website/server.js` (`web:easing_piping`) alongside `web:gamepad`.
- **"Invaders Hurdle!" v3 — Common `EnemySquadron` Parent, Power-Up Drops, Double-Shot & Time-Dilation Ramp HSM (`website/demos/invaders_hurdle.hz`, `examples/invaders_hurdle.hz`)**:
  - Wrapped all 10 `AlienInvader` actors in a common parent unit `EnemySquadron` propagating `inherit pause()`, `inherit resume()`, `inherit teardown()`, and `inherit setTimeScale(ts)`.
  - Implemented `EnemySquadron`'s Time-Dilation Ramp HSM (`normal` → `ramp_down` to `0.1` → `slowed` for 6.0s real time → `ramp_up` back to `1.0`).
  - Added **3-Bus FM Audio Graph & Selective `timeScale` Routing (`AudioEngine`)** using `Horizon.Sound.Synth.FM`, `KickDrum`, `SnareDrum`, `LowPassNode`, `AudioMixer`, and `AudioOut`:
    - Control routing (`timeScaleOut -> musicNode.timeScaleIn`) smoothly pitch-bends note frequencies down 1 octave and slows musical rhythm to `1/2` speed (`0.5x`) with a `LowPassNode` sweep during Slow-Time Clock ramp-down/ramp-up.
    - Audio routing (`musicNode -> musicFilter -> mixer.in0`, `shipSfx -> mixer.in1`, `enemySfx -> mixer.in2`, `mixer -> audioOut`) keeps all SFX (`ShipSfxNode` & `EnemySfxNode`) 100% immune to `timeScale` and the music filter.
  - Added `PowerUpDrop` HSM and 3 transparent RGBA drop sprites (`website/assets/invaders/drop_life.png`, `drop_clock.png`, `drop_double.png`): enemies roll drops on death (`1/1000` Extra Life, `1/200` Slow-Time Clock triggering `EnemySquadron`'s time ramp, `1/20` Double Shot twin wing lasers lost on losing a life), backed by an overflow-free Park-Miller (Schrage) PRNG with dedicated `dropRng` and real-time frame-clock seeding.
  - Refactored `PlayerShip` to orthogonal `behavior: parallel` (`flight` || `shield`), declarative `[ cond -> Target ]` transitions, `onEnter`/`onExit` hooks, 5-pose banking, cinematic wave warp-out/fade/warp-in, and RAII `Sprite <-> FrameBufferCanvas` auto-detach in `src/runtime/cpp/horizon_runtime.hpp`.
- **"Invaders Hurdle!" HSM Arcade Showcase & Web-Tailored Playground Demos (`website/demos/`)**:
  - Built `website/demos/invaders_hurdle.hz`: full HSM + `inherit` + `InputMapper` arcade game with 3-layer twinkling parallax starfield, banking starfighter (`ship_left.png` / `ship_center.png` / `ship_right.png`), 10 autonomous HSM enemy actors (`formation` → `evading` laser dodge / `diving` sinusoidal attack → `exploding` → `dead`), title screen, lives/score/wave HUD, game over, and hierarchical `inherit pause()` / `inherit resume()` cascade across all 13 actors.
  - Generated 8 transparent RGBA sprites in `website/assets/invaders/` with automatic `/assets/*` loading in `website/playground.js` and `src/runtime/wasm/browser_host.js`.
  - Added web-specific editions `website/demos/yoi_web.hz` (full 8-voice FM YOI Dubstep Graph Synth with **real Web Audio API synthesis** + live oscilloscope in `website/playground.js`), `website/demos/mandelbrot_web.hz` (320×240 C64 explorer), and `website/demos/piping_web.hz` (reactive `->` logic circuit) — all adapted for browser play without desktop `Esc` quit boilerplate.
  - Added native WASM `inherit` field injection, `inherit` method cascade (`pause()`/`resume()`), fluent `Label` return-type inference, and HSM internal `pcCounter` collision fix in `src/targets/wasm/WasmEmitter.js`.
- **Official Horizon Vector Logo & White/Clear Editorial Landing Page (`website/`)**:
  - Created `website/logo.svg`: symbolic 180°-symmetric horizon mark (blue horizontal taper from the left forming the upper sun outline; symmetric red-magenta lower sun outline tapering out to the right), wired as favicon and brand mark in `index.html` and `playground.html`.
  - Redesigned `website/index.html` with a dedicated light editorial stylesheet (`website/landing.css`) and subtle live architectural canvas diagram, showcasing Horizon's 4 core pillars: Event/Stream dataflow (`inlet`/`outlet`, `->`, network events), Native RPC (`+`), Composable Parallel/Distributed compute (`@parallel`, `@gpu`, `@distributed`), and HSM + `inherit` hierarchy patterns (explaining how `inherit` eliminates prop-drilling, avoids hidden singletons, and enables subtree virtualization).
- **Portable Auto-Launching Browser Canvas Host for GUI `.hzc` Binaries (`src/runtime/wasm/browser_host.js`)**:
  - `hzc run <file.hzc>` now inspects `WebAssembly.Module.imports(mod)`: non-GUI `.hzc` binaries (`hello.hzc`, `modules.hzc`, compute benchmarks) execute directly in the terminal with zero GUI overhead, while GUI `.hzc` binaries importing `horizon_ui` or `horizon_ui2d` automatically start an ephemeral local host (`127.0.0.1:<port>`) and open the OS browser (`xdg-open` / `open` / `start`) with live canvas, keyboard, mouse, wheel, Gamepad API, and terminal log forwarding (use `--headless` to force terminal mode).
- **Modernized Web Playground & Browser WASM Sandbox (`website/`)**:
  - Upgraded `website/server.js` with full stdlib (`lib/Horizon/**`) & package module resolution, `GET /api/examples` endpoints to load curated demos directly from `examples/`, and WASM size + import introspection metadata in `POST /api/compile`.
  - Upgraded `website/playground.js` & `website/playground.html` to true **pay-for-what-you-use lazy WASM instantiation** (`WebAssembly.Module.imports(mod)`), live keyboard/mouse/wheel input bindings on the `<canvas>`, real **Browser Gamepad API** (`navigator.getGamepads()`) for `horizon_gamepad`, `FrameBufferCanvas` pixel-buffer rendering (`beginFrame`/`setPixel`/`drawRect`/`present`), `Label` HUD rendering, `StackLayout`, `horizon_sound`, and `horizon_sys`.
  - Replaced legacy playground templates and landing page showcase (`website/index.html`) with modern Horizon syntax (`.=`, `Console.log`, `inlet`/`outlet` + `onUpdate`, `@distributed @gpu`, `Label`, `FrameBufferCanvas`), verified 7/7 via `/api/compile`.
  - Archived obsolete root prototype `playground/` to `archive/playground-v0/`.
- **Full WASM Compatibility & Pay-For-What-You-Use Lazy Host Loading**:
  - **21 / 21 example programs** (`examples/*.hz` + `examples/multigame/*.hz`, including `pathtracer_dfor.hz`, `ea_spin_glass_pt.hz`, `mandelbrot_c64.hz`, `yoi_dubstep_synth.hz`, `math_gpu_benchmark.hz`, and `super_arcade.hz`) now compile cleanly to validated `.hzc` WebAssembly bytecode via `hzc compile-wasm`.
  - **Lazy Capability Loading in `NodeWasmRuntime`** (`src/runtime/wasm/node_runtime.js`): introspects `WebAssembly.Module.imports(mod)` before instantiation and only constructs host namespaces (and plugins) that the compiled `.hzc` actually imports (`Binaryen` tree-shakes unused imports automatically).
  - **Expanded WASM Emitter & Host Imports** (`WasmEmitter.js`, `imports.js`, `node_runtime.js`): added full support for `horizon_ui` (`Window` keyboard/mouse/wheel/title/background, `Label`, `VirtualWindow`, `FrameManager`), `horizon_ui2d` (`beginFrame`, `present`, `setPixel`, `drawRect`), `horizon_gamepad`, `horizon_sound`, `horizon_sys` (`Info`, `GPU`, `Cluster`, `External`), `Console.log`, unit lifecycle methods (`waitUntilKilled`, `getChildren`), coroutine `behavior` return/break handling, unit method argument auto-casting & defaults, module-qualified top-level function calls, and `float64`/`int64` collection packing/unpacking (`list_append`, `list_set`, `list_get`, `list_len`).
  - Migrated legacy Phase-1 examples (`hello.hz`, `modules.hz`, `async_mixed_race.hz`) and fixed `@parallel[...]` syntax typos in `mandelbrot_c64.hz`, `math_gpu_benchmark.hz`, `Dense.hz`, `Sparse.hz`, and `pfor_affinity_test.hz`.
- **Composable Execution Decorators (`@parallel`, `@gpu`, `@distributed`)** (`5f8d8dc`):
  - Unified loop parallelism under composable decorators on standard `for` (stackable or single-line, e.g. `@distributed @gpu for ...`):
    - `@parallel`, `@parallel(cores = 0.5)` (fraction in `(0.0, 1.0]`), `@parallel(cores = 4)` / `@parallel(cores = -1)` (exact/reserved thread count without OS pinning), and explicit core affinity `@parallel[0:4]` / `@parallel[::2]`.
    - `@gpu`, `@gpu(cores = 0.5)` / `@gpu(cores = 4)` (portable OpenCL / CUDA / Metal grid-stride CU occupancy control with automatic CPU fallback).
    - `@distributed`, `@distributed(chunk = N)`, and `@distributed @gpu` (heterogeneous multi-GPU LAN execution).
  - **Automatic 2D GPU Loop Collapse**: nested `@gpu for y { @gpu for x { ... } }` and `@distributed @gpu for y { @gpu for x { ... } }` automatically collapse into a single 2D GPU dispatch.
  - **Strict Compile-Time Diagnostics**: explicit core affinity `[...]` in `@gpu` scope (`@gpu[0:4]` or `@gpu @parallel[0:4]`) emits a `HorizonSemanticError`, guiding users to `@gpu(cores = ...)`.
- **Standard Library — `Horizon.Input.Mapper`** (`2b6c167`, `47e632a`):
  - Pure Horizon module (`lib/Horizon/Input/Mapper.hz`) decoupling logical actions & analog axes from physical Keyboard and Gamepad inputs, with built-in edge detection (`justPressed`, `justReleased`), analog deadzone, and auto-generated help bars (`describeAction()`, `summary()`).
  - Migrated `examples/pathtracer_dfor.hz`, `examples/ea_spin_glass_pt.hz`, and `examples/yoi_dubstep_synth.hz` to dual Keyboard + Gamepad input via `InputMapper`.
- **Window Mouse & Scroll API** (`eec6cad`):
  - Added `win.mouseX()`, `win.mouseY()`, `win.isMouseDown()`, and `win.consumeWheelDelta()` to `Horizon.UI.Window` (`AppWindow` in `horizon_runtime.hpp`).
- **3D Edwards-Anderson ($\pm J$) Spin Glass Parallel Tempering Testbench** (`0316f00`, `eec6cad`, `7ab58a4`, `f047d0a`):
  - `examples/ea_spin_glass_pt.hz`: $8 \times 8 \times 8$ ($N = 512$ spins), $R = 20$ geometric temperatures $T \in [0.45, 2.35]$ crossing $T_c \approx 1.102$, running on `@distributed @gpu`.
  - Live Monte Carlo thermalization evolution plot $E(t)/N$ vs sweeps (`0..600`) with background temperature fan, equilibrium reference line, and Y-axis labels.
  - Interactive translucent 3D voxel volume raymarcher (3D DDA in `@parallel`) controlled by mouse drag, scroll wheel zoom, gamepad right stick, and `WASD`.
  - Non-blocking `SimWorker` actor architecture keeping the UI responsive at 60 FPS during heavy GPU/cluster runs.
- **4-Mode 3D Monte Carlo Path Tracer** (`5a028ea`, `c082772`, `84f60d8`, `5f8d8dc`, `6e05942`):
  - `examples/pathtracer_dfor.hz`: cycles through **Local CPU (`@parallel`)**, **Local GPU (`@gpu` 2D)**, **Distributed CPU (`@distributed`)**, and **Distributed GPU (`@distributed @gpu` 2D)** in native FP32 up to **65,536 spp**, with Orbit Camera Rig, thin-lens Depth of Field (circular bokeh), and continuous Orbit Mode.
- **Heterogeneous Multi-Arch Distributed LAN Cluster** (`20d4634`..`e4229f1`):
  - Parallel non-blocking TCP `/24` LAN scan fallback + `~/.cache/hzd/known_peers.txt` persistence + `EINTR`-safe deadline polling.
  - Cross-architecture remote compilation (`CMD_PUT_SRC`) across `linux-x86_64`, `linux-aarch64`, `darwin-arm64` (Metal with `-lobjc`), and `win32-x86_64` (MinGW-w64 `-lws2_32`).
  - Remote GPU model and Linux OpenCL ICD detection reported in `CMD_PING`, daemon startup banner, and `Cluster.summary()`.
- **Native Cross-Platform Audio (`AudioOut`)** (`horizon_audio.hpp`):
  - Added zero-link-dependency native audio playback backends for **macOS** (`AudioToolbox.framework` `AudioQueue` via `dlopen`) and **Windows** (`winmm.dll` `waveOut` via `LoadLibraryA`), alongside existing Linux PulseAudio (`libpulse-simple.so.0`).
- **Native Windows GUI Backend (Win32 GDI, Zero X11)** (`c7b6e35`, `horizon_runtime.hpp`, `src/index.js`):
  - Implemented native Win32 windowing (`RegisterClassA`, `CreateWindowExA`, double-buffered `BitBlt`), `FrameBufferCanvas` (`StretchDIBits` + GDI lines/circles/rects), `Label` (`TextOutA`), keyboard, mouse drag, and scroll wheel support using built-in `-lgdi32 -luser32` (no X11 or WSL2 needed on Windows).
- **Cross-OS Setup Scripts & Dependencies Documentation** (`5b5d53b`, `c3bf8d7`, `e6472e5`, `scripts/`):
  - Added automated setup scripts for every OS: `scripts/setup-linux.sh` (auto-detects `apt`/`dnf`/`pacman`/`zypper` + GPU vendor OpenCL ICD + `--headless`), `scripts/setup-macos.sh` (Xcode CLT, Node.js, XQuartz, `--headless`), and `scripts/setup-windows.ps1` (Node.js, MSYS2/MinGW-w64 `g++`, ExecutionPolicy, `npm link`, firewall rules).
  - Documented full system dependency installation across Linux, macOS, and Windows in `README.md`.

### Changed
- **Breaking — Retired `pfor`, `dfor`, and `parallel for` keywords** (`5f8d8dc`):
  - Removed `PFOR` and `DFOR` from `HorizonLexer.g4` and `parallel for` from `forStmt` in `HorizonParser.g4`; migrated all stdlib modules, examples, test fixtures, and error tests (68/68 passing) to `@parallel` / `@gpu` / `@distributed`.

### Fixed
- **Distributed GPU Local Writeback Race** (`d23f2a2`):
  - Staged local GPU write buffers in `@distributed @gpu` loops and merged only dirty byte ranges `[firstDirty, lastDirty)` via `DforRunner::mergeDirtyList` under `dispatchMergeMtx`, preventing full-buffer GPU readbacks from clobbering concurrent remote worker chunks with stale frames.
- **Linux/macOS/WiFi LAN Discovery Reliability** (`6e7be1a`, `9b76b57`, `3d4b0a8`, `0440eb2`):
  - Fixed premature `poll()` exit on fast TCP `RST`s, `EINTR` handling from X11/Gamepad threads, and WiFi ARP burst saturation (`batchSz = 32`).
