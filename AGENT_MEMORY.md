# Horizon — Agent Handoff & Engineering Memory

> **Last updated:** 2026-12-20  
> **Branch:** `main` (public repo `https://github.com/emiliopomares/horizon-lang.git`, synced at `3233c18+`)  
> **Live Production Site:** **https://horizon-lang.org** (`root@134.209.18.222`, `/opt/horizon-lang`, systemd `horizon-web.service` on `127.0.0.1:4200` behind Nginx + Let's Encrypt HTTPS)  
> **Companion docs:** [AGENT.md](AGENT.md) · [SPEC.md](SPEC.md) · [ROADMAP.md](ROADMAP.md) · [CHANGELOG.md](CHANGELOG.md) · [docs/SIGNAL.md](docs/SIGNAL.md) · [.agents/skills/horizon-lang/SKILL.md](.agents/skills/horizon-lang/SKILL.md)

This document captures the current state of the **Horizon** compiler (`hzc`), C++20 and WebAssembly runtimes, live production website & browser-side compiler, showcase demos, user directives, and a **postmortem catalog of solved bugs** so any agent on any machine can continue work immediately without re-hitting solved pitfalls.

---

## 0. Working Directives & Agreements

1. **Always `git push origin main` by default** whenever a feature or fix builds cleanly and passes tests (unless the user explicitly says not to).
2. **Compiler verification discipline:**
   - Run `npm run test:errors` after any compiler/grammar change (must stay **`76 / 76 PASS`**).
   - Run `node --check` on edited JS files.
   - Whenever editing the compiler (`src/compiler/`, `src/targets/wasm/`, `src/parser/`) or `lib/`, rebuild the browser Web Worker bundle with **`npm run build:web-compiler`** (and bump `?v=N` in `website/playground.js` if needed).
   - Whenever editing curated web demos (`website/demos/*.hz`) or `WasmEmitter.js`, regenerate **`node scripts/prebuild-web-demos.mjs`**.
   - Keep `src/runtime/wasm/imports.js`, `src/runtime/wasm/node_runtime.js`, and `website/playground.js` 100% ABI-synced.
3. **Clean git staging:** Never stage untracked temporary files (`debug.wat`, `scratch/`, `experiments/`, `tests/fixtures/*.hzc`, `.github/workflows/bump-version.yml`, etc.) — always `git add` explicit paths.
4. **Parsimonious idiomatic Horizon:** Prefer slice broadcasting (`arr[:] = 0`, `sprites[:].setVisible(false)`), guarded/ternary statements (`i < 0 ? return`), `.indexOf()`, `[[T]].alloc(r, c, init?)`, functional pipelines (`.filter()`, `.map()`, `.fold()`, `.reduce()`), and `Horizon.System.Signal` / `Horizon.Math.Easing` over verbose manual loops.

---

## 1. Strategic Status (Dec 20, 2026)

1. **Production Website & Browser-Side Compiler (`LIVE at https://horizon-lang.org`):**
   - Editorial landing page (`website/index.html`, `website/landing.css`, `website/i18n.js`) in **7 languages** (`EN, ES, IT, FR, DE, NL, JA`) with 5 narrative feature blocks, Game Boy LCD marquee, prominent logo backdrop, 6-card closing grid, and automatic `v0.1 alpha · #<build>` version badge (`/api/version`).
   - **Browser Web Worker Compiler (`esbuild`):** `website/compiler-worker.entry.js` bundles ANTLR4 + `ASTBuilder` + `SemanticAnalyzer` + `WasmEmitter` + Binaryen + all **36 `lib/**/*.hz` stdlib files** into `website/compiler-worker.bundle.js.gz` (**2.74 MB gzip**, cached 24h). User edits compile **100% in the browser** with real-time progress bar & ANSI-colored compiler diagnostics (**0% CPU / 0 MB extra RAM on Droplet**). Untouched curated demos load in `< 5 ms` from `GET /api/prebuilt/<sha256>` (`Cache-Control: no-cache`).
   - **Web Playground (`website/playground.html`, `website/playground.js`):**
     - **7 Interactive Web Demos** (`Invaders Hurdle!`, `Path Tracer 3D (WebGPU @gpu WGSL + DoF Bokeh)`, `Easing & Signal Piping`, `YOI! Dubstep Synth`, `Mandelbrot Fractal` (no C64 branding), `Gamepad Tester`, `Piping Circuit`) with full mouse + touch + pinch-to-zoom + double-tap→`Space` controls and iOS/macOS Safari audio fixes.
     - **Core Language Examples** including **`Functional Pipelines (Lambdas, Filter, Map, Fold)`** and **`Memory Lifecycle (Buffer<T>, move, Shared<T>, @gpu)`**.
2. **Major Language & Compiler Capabilities Landed (C++20 + WASM Parity):**
   - **WebGPU/WGSL `@gpu` in WASM** (`WgslEmitter.js`) + progressive non-blocking PathTracer (`website/demos/pathtracer_web.hz`).
   - **ANTLR4 Two-Stage Parsing (`SLL → LL`)** + `stateHookDecl` SLL conflict removal (`6d96d77`, warm `invaders_hurdle.hz` parse dropped from `8.4s` → `~108ms`).
   - **Slice Broadcasting (C++20 & WASM):** `arr[:] = 0`, `arr[1:3] = otherList`, `units[:].hp = 50`, `raw = units[:].hp`, `units[:].damage(15)` (including builtin/stdlib types like `[Sprite]`), `hps = units[:].getHp()`.
   - **Guarded & Ternary Syntax (C++20 & WASM):** `cond ? stmt`, `cond ? stmt1 : stmt2`, and ternary expressions `cond ? a : b`.
   - **Arrow/Block Lambdas & Functional Combinators (C++20 & WASM):** `x => x * 2`, `(acc, x) => acc + x`, `(x) { ... }` with local capture, `.filter()`, `.map()`, `.fold(init, fn)`, `.reduce(fn)`, `.indexOf(val)`, `.contains(val)` (zero-overhead inline WASM loops).
   - **Full Memory Lifecycle (C++20 & WASM):**
     - `byte` → `uint8`, `Bytes` → `Buffer<uint8>`.
     - Multi-dimensional `[T].alloc(n, init?)`, `[[T]].alloc(r, c, init?)`, `[[[T]]].alloc(...)`, plus `.free()` & `.isAlive()`.
     - Contiguous N-D **`Buffer<T>`** (`HorizonBuffer<T>` in C++20; `horizon_buffer` TypedArray + WebGPU `GPUBuffer` in WASM) with `buf[i]` / `buf[y, x]` / `buf[z, y, x]`, `buf[:] = val`, `.length()`, `.byteLength()`, `.dim(axis)`, `.free()`, `.isAlive()`, `.isGpu()`.
     - **`@gpu Buffer<T>`** with compile-time guard forbidding scalar CPU indexing (`dev[i]`) and symmetric async DMA transfers (`.= host.toDevice()`, `.= dev.fromDevice()`, plus in-place `.= host.toDevice(dev)` / `.= dev.fromDevice(host)`).
     - **`move x`** (O(1) ownership transfer + compile-time *use-after-move* error + null-out), **`Shared<T>`** (`Shared(val)` opt-in refcounting), **`unit.isAlive()`**, and compile-time error on discarded `.alloc(...)` (silenceable via `_ = ...`).
   - **Standard Library Additions:**
     - `lib/Horizon/System/Signal.hz` (`RisingEdge`, `FallingEdge`, `DoOnce`, `Debounce` — 3 flavors: inline call-site desugaring in `ASTBuilder.js` with HSM state auto-reset, explicit `.test()`/`.reset()`, and reactive `inlet -> outlet` piping) + `docs/SIGNAL.md`.
     - `lib/Horizon/Math/Easing.hz` (`LinearRamp`, `SmoothDamp`, `EaseIn`, `EaseOut`, `EaseInOut`, `EaseBack` with configurable speed/power/overshoot).
   - **Tooling & Editor Integration:**
     - `hzc emit-cpp <file.hz> -o <out.cpp>` CLI subcommand (`a05d94e`) and generic method calls `expr.method<T>(args)` (`3233c18`) for Serpent Engine / native DLL integration.
     - VS Code extension in `editors/vscode/` (`6bc5486`).

---

## 2. Recent Problems & Their Exact Solutions (Postmortems)

### A. WASM Compiler (`src/targets/wasm/WasmEmitter.js`)

| # | Symptom | Root Cause | Fix & Commit |
|---|---|---|---|
| 1 | **Duplicate enemy swarms spawning every time you press `Space` to shoot, followed by freeze** | In `_compileBehavior`, `stateTickPc = hasOnEnter ? (this.pcCounter++) : statePc` used **post-increment**, colliding with the last `endPc` allocated by `_compileIf` (`505`) at the end of `title`. Jumping from `playing.onEnter` to `505` landed inside `title`'s closing segment, which returned `500` (`title`), causing every fire press to re-run `title.onExit()` (`new GameSession()`). | Changed to pre-increment `++this.pcCounter` and audited all `pcCounter` allocations in `WasmEmitter.js` (lines 3798–4140). Verified `18` coroutines (was `63`). (`2721920`) |
| 2 | **Wave transition stuck forever while score climbed `+500` every frame** | State loops returned `statePc` (which contained `onEnterHooks`), so `stage_warp_out.onEnter()` re-ran at 60 Hz—adding `+500` every frame and resetting `stagePhase = 1` before `stagePhase == 2` could transition to `stage_transition`. | Split each state with `onEnterHooks` into `statePc` (runs `onEnter` once → jumps to `stateTickPc`) and `stateTickPc` (per-frame body + yield). (`e42d69c`) |
| 3 | **No player ship or enemies rendered in Web (only starfield + music), followed by OOB trap** | `ASTBuilder.js` marks `inherit` fields and methods with `node.isInherit`, but `WasmEmitter.js` checked `isInherited` (always `undefined`). Neither `inherit` field injection (`canvas`, `ctx`, `input`, `fx`, `audio`) nor `inherit` method cascade (`pause()`, `resume()`, `setTimeScale()`, `teardown()`) was emitted in WASM! All sprites added to `FBC_ADD 0`. | Checked `(prop.isInherit \|\| prop.isInherited)` and `(method.isInherit \|\| method.isInherited)` in `WasmEmitter.js`. (`8002372`) |
| 4 | **Top HUD counters missing (`"SCORE: "` only) across all WASM demos** | `case 'InterpolatedStringLiteral'` in `WasmEmitter.js` was an MVP stub that returned only `node.parts[0]` and discarded all `{expr}` parts. | Implemented full `InterpolatedStringLiteral` emission via `horizon_rt.str_concat`, `int_to_str`, `float_to_str`, `bool_to_str` in `imports.js`, `WasmEmitter.js`, `playground.js`, and `node_runtime.js`. (`be1f436`) |
| 5 | **Zero sound in `YOI!` and `Invaders Hurdle!` in WASM** | Three stacked bugs: (a) `WasmEmitter.js` did not handle `case 'ConnectionChain'` (`a -> b -> c -> d` was silently dropped); (b) fake stubs intercepted `PolyFMNode`, `LowPassNode`, `AudioMixer`, etc. instead of running the real pure-Horizon units in `lib/Horizon/Sound/Nodes.hz`; (c) `_getUnitPtrAndOffset()` didn't resolve default `output`/`input` ports on `unitA -> unitB` or the `AudioOut` sink. | Added `ConnectionChain`, removed fake DSP node stubs (leaving only `AudioOut`/`VirtualAudioOut`), resolved default `outlet`/`inlet` ports, and introduced sentinel offset `-9999` routing `-> audioOut` to `horizon_sound.audio_out_write`. (`0412e1f`) |
| 6 | **No keyboard or gamepad input in `yoi_web.hz` (while `gamepad_web.hz` worked)** | `yoi_web.hz` chained fluent calls: `this.input.setDeadzone(0.08).bindAction(...).bindAxis(...)`. `_inferType()` in `WasmEmitter.js` did not look up method return types on user classes/units, inferring `null` after `setDeadzone()` and dropping the entire binding chain. | Added user class/unit method return-type lookup (`_getUnitMethodNode(objType, methodName).returnType`) in `_inferType()`. (`74cfa9a`) |
| 7 | **WASM coroutine loops with `.= Async.delay(...)` hanging (`stage_transition` / `gameover`)** | WASM coroutine suspension returns from the function and re-enters at `nextPc`, resetting all WASM `local` variables (`f`, `f2`, `centering`, `rem`) to `0`. `while (f <= 10)` looped forever. | Promoted loop variables that survive across `.= Async.delay(...)` to unit fields (`this.fadeStep`, `this.centering`, `this.gameoverRem`) so they persist on the unit heap in both WASM and C++20. (`be1f436`) |
| 7b | **Slow-Time Clock lasted 0 frames in WASM regardless of `SLOW_DURATION`** | Top-level `const`/`VariableDeclaration` (`const SLOW_DURATION: float32 = 6.0`) was compiled as a local inside `_start`, so `_compileIdentifier` inside `EnemySquadron` returned `0.0f` and `slowed` exited immediately on tick 1. | Added `_registerTopLevelGlobals` + `_tryConstGlobalInit` in `WasmEmitter.js` emitting top-level `const`/vars as real WASM globals (`global.get`/`global.set`). |
| 7c | **Global Event Bus (`Unit.*^method(...)` & `obj^method(...)`) missing in WASM** | `WasmEmitter.js` did not handle `BroadcastStatement` or `NotifyStatement` and had no live-unit registry. | Added `horizon_rt.register_unit`, `bus_get_count`, `bus_get_instance` (with auto-unregister on `kill_unit` and snapshot iteration) + typed zero-serialization WASM dispatch in `WasmEmitter.js`, `node_runtime.js`, and `playground.js`. |

---

### B. Web Playground, Audio & Gamepad (`website/playground.js`, `website/server.js`)

| # | Symptom | Root Cause | Fix & Commit |
|---|---|---|---|
| 8 | **Browser tab OOM / hang within 1–2s on `Invaders Hurdle!`** | (a) `AudioEngine.loop` had `if (!this.audioOut.isOpen()) { .= Async.delay(0.016) }`; because `hasAsync` was true, `WasmEmitter` didn't inject `waitNextFrame()`, and in browsers `isOpen()` is `1`, creating a synchronous infinite loop! (b) `i32BitsToFloat` allocated `new DataView(new ArrayBuffer(4))` on every sample (44,100 allocs/s). (c) `self.collections` never evicted transient audio block lists. | Removed the `if (!isOpen)` branch in web `AudioEngine.loop` (auto-yields 1/frame), replaced `DataView` with a shared 4-byte `Float32Array`/`Int32Array`, added transient audio list eviction in `self.collections`, and wrapped `allocStr` scratch memory safely above `196608`. (`26dce03`) |
| 9 | **Choppy Web Audio ("a bocados") → then "loose-belt vinyl" wow & flutter** | Four layers: (a) `yoi_web.hz` generated `512` samples (`11.6 ms`) per `16.67 ms` frame; (b) `WasmRunner.tick()` used `setTimeout(..., 16)` *after* frame work (~43 Hz instead of 60 Hz); (c) `schedule_delay(0.016)` aliased with the 60 Hz tick, skipping audio frames whenever jitter was >0.2 ms; (d) a `±3.5%` PLL nudge caused audible ±60-cent pitch wobble. | Replaced discrete `AudioBufferSourceNode`s with a continuous `ScriptProcessorNode` ring buffer at **quartz-constant** `step = 44100 / ac.sampleRate`, exact `735`-sample blocks (`16.6667 ms` @ 44.1 kHz), drift-compensated 60.0 Hz `tick()`, and `6 ms` wake time for single-frame (`<= 0.018s`) `schedule_delay`. (`0779c9c`, `be1f436`, `e42d69c`, `313711a`) |
| 10 | **Nintendo Switch (NSW) D-Pad dead on Linux; Gamepad dead on Windows** | (a) `playground.js` passed Horizon logical `roleId`s straight to `pad.buttons[roleId]`, misaligning Start/Select/D-Pad/Triggers vs W3C. (b) On Linux, raw `hid-nintendo` exposes D-Pad on `axes[4..5]`/`axes[6..7]`/`axes[9]` and swaps X/Y & Home/L3/R3. (c) On Windows Chrome/Edge, controllers often mount at `list[1]` with `list[0] === null`. | Added W3C + `NSW-Linux` role mapping tables, unified `getDpad()` reading W3C buttons + Linux dual-axis hats + HID single-axis hat, and auto-fallback to the first connected gamepad when slot `0` is empty. (`74cfa9a`, `0412e1f`, `8002372`) |
| 11 | **Web Playground compile taking ~25–30s on every Run click** | ANTLR4 JS re-parsed `invaders_hurdle.hz` (~18s) + all `lib/Horizon/Sound/*` modules from scratch on every `POST /api/compile`. | Added mtime-checked `stdlibAstCache` and SHA-256 `wasmCompileCache` in `website/server.js` (repeat compiles `< 1 ms`). (`26dce03`) |
| 11b | **Web Playground aborting interactive games after 3 minutes (`[watchdog] WARNING`)** | `WasmRunner.start()` in `website/playground.js` applied a hardcoded 180s watchdog to all programs, killing long play sessions (e.g. right after Boss 1). | Scoped the 3-minute safety watchdog to headless scripts only (`!isInteractive` when no `Window`/`FrameBufferCanvas`/`AudioOut`). |

---

### C. Native C++20 Runtime & Game Logic

| # | Symptom | Root Cause | Fix & Commit |
|---|---|---|---|
| 12 | **C++20 coredump on `GameSession.kill()` (Game Over)** | Dangling `Sprite*` pointers remained in `FrameBufferCanvas::sprites` after destroying child units, plus cross-thread `XFreeGC` in `~Sprite()`. | Added RAII `Sprite <-> FrameBufferCanvas` auto-detach (`BaseUnit::_attachCanvas`, `Sprite::~Sprite()` removing itself under `mtx`) in `src/runtime/cpp/horizon_runtime.hpp`. |
| 13 | **Drops stopping / erratic RNG in `Invaders Hurdle!`** | `(rng * 1103515245 + 12345) % 2147483647` overflowed signed `int32` (C++ `-O3` UB), 10 `AlienInvader` threads raced on `this.rng`, and seed was hardcoded `1337`. | Replaced with UBSan-clean **Park-Miller MINSTD (Schrage's method)**, dedicated `dropRng` mixed with kill-frame `tick`, and `MasterController.seedClock`. Tuned arcade drop rates to `2.5%` life / `8.5%` slow-clock / `14%` double-shot. (`99f5b07`, `146dfe5`) |
| 14 | **Music slowdown too extreme at `0.1x` and affecting SFX** | `timeScaleOut` was routed to both `MusicNode` and `EnemySfxNode`, and `0.1x` tempo/pitch was too slow musically. | Disconnected `EnemySfxNode` from `timeScaleOut` (all SFX 1:1), mapped enemy `[0.1, 1.0]` → musical `[0.5, 1.0]` (exact 1/2 tempo & 1 octave down) + `LowPassNode` sweep (`1800–7200 Hz`), extracted `const SLOW_DURATION: float32 = 6.0`. (`3001d23`, `6d96ad0`) |
| 15 | **Windows native: invisible sprites, no Xbox gamepad, ~32 FPS sluggishness, hang + `terminate called recursively` on window close** | (a) Win32 `FrameBufferCanvas` skipped `sprites` and `Sprite::drawLayout` was a no-op outside X11; (b) `horizon_gamepad.hpp` was `#ifdef __linux__`-only; (c) Windows default 15.625ms OS timer rounded 16ms sleeps to 31.25ms; (d) Win32 `WM_CLOSE` didn't set `g_sigint_received`, and C++ `behavior` threads didn't catch `KilledException`. | Added Win32 GDI masked sprite blitting (`SRCAND`+`SRCPAINT`), dynamic-loaded Win32 XInput (`xinput1_4.dll`), dynamic `winmm.dll` `timeBeginPeriod(1)` for true 60 FPS, `WM_CLOSE` → `g_sigint_received` + `frameManager->close()`, and `catch (const KilledException&) { return; }` in `CppEmitter.js`. |
| 16 | **Heavy demos (`pathtracer_dfor.hz`, `mandelbrot_c64.hz`) blocked UI/mode switching until slow render finished** | No first-class syntax to spawn a cancelable background task from sync code or abort `@parallel`/`@distributed` chunk dispatch. | Added `.{ ... }` (`AsyncBlockExpression` → `Future<T>`), `TaskFuture<T>` with `.cancel()`/`.isDone()`/`.isCancelled()`, chunk-boundary `current_abort_flag` propagation in `horizon_runtime.hpp` and `horizon_dfor.hpp` (including guarding the post-join drain loop with `if (!isAborted())`), and refactored both demos to cancel in-flight renders immediately. |
| 17 | **Droplet OOM (`502` / non-JSON error) compiling `invaders_hurdle.hz` on 458 MiB VPS** | ANTLR4 JS parsing 2,300+ lines on cold DFA exceeded default heap + Nginx 100 KB body / 60s timeout. | Added SHA-256 prebuilt demo cache (`scripts/prebuild-web-demos.mjs` + `website/prebuilt-cache/*.json`), raised Droplet `--max-old-space-size=512`, Nginx `client_max_body_size 300k` / `proxy_read_timeout 120s`, enabled SLL→LL two-stage parsing + fixed `stateHookDecl` SLL conflict (`6d96d77`), and moved compilation into a browser Web Worker (`8e22a64`). |
| 18 | **macOS/iOS Safari Web Audio choppy or silent** | (a) iOS requires `AudioContext` creation/resume synchronously inside a click/touch gesture; (b) macOS Safari throttled `setTimeout(16)` ticks and starved a small 1024-sample ring buffer. | Added synchronous `unlockAudio()` + `sharedAudioCtx` (`ae4b417`), raised ring buffer to `32768`, `ScriptProcessorNode` to `2048`, `95ms` pre-buffer, and switched `WasmRunner` to `requestAnimationFrame` fixed-timestep 60.000 Hz accumulator (`f6b5464`, `d57d7c9`). |
| 19 | **Mandelbrot `@parallel` crashed with `memory access out of bounds` (4× faster on 16 cores than 4 cores)** | `_emitParallelForSetup` bumped WASM global `__hp` by ~180 bytes on every frame with zero reclamation, overflowing 256 KB initial memory after ~1,200 frames; `/api/prebuilt/<hash>` also had `max-age=3600` serving stale `.hzc`. | Lazily allocate each `@parallel` capture context **once** in a per-loop WASM global `__pfor_ctx_<id>` (0 bytes leaked/frame), raised `WasmMemory` `INITIAL_PAGES` from 4 → 16 (1 MB), moved `allocStr` scratch to top of linear memory, and set `/api/prebuilt/` to `Cache-Control: no-cache` + added build hash `#xxxx` to `/api/version` (`67a6069`, `0a808e2`). |
| 20 | **C++ slice assignment (`arr[:] = 0`) failed to compile; WASM slice broadcast on `[Sprite]` was a no-op** | `CppEmitter.js` emitted `.slice(...) = 0` on a temporary copy; `WasmEmitter.js` `_compileSliceMethodCall` returned `nop` for non-user/builtin element types (`Sprite`). | Added `_emitSliceAssignment` in `CppEmitter.js` (with generic-lambda `if constexpr` for scalar vs list RHS) and builtin/stdlib fallback delegation in `WasmEmitter.js` (`3814a90`). |
| 21 | **WASM functional lambdas returned `0` for all parameters** | `_compileLambdaInline` stored `{ index: pIdx, type }` in `this.currentLocals`, while `_getLocal()` reads `entry.idx`. | Fixed to `{ idx: pIdx, type: pBinType }` (`8755180`). |

---

## 3. Critical Gotchas & Rules for Future Sessions

- **Horizon Syntax Gotchas:**
  - `state` and `move` are reserved keywords — never name a variable/field `state` or `move`.
  - Never separate statements with `;` on one line — use newlines inside `{ ... }`.
  - In WASM coroutines, **local variables do NOT survive `.= Async.delay(...)`**; promote any counter/flag needed across an `Async.delay` to a field on the `unit`.
  - Avoid `.= Async.delay(...)` inside `ForRangeStatement` in WASM (use `while` with a unit field counter).
  - Never use `this.pcCounter++` in `WasmEmitter.js` — always use pre-increment `++this.pcCounter`.
  - In `WasmEmitter.js`, `this.currentLocals` entries MUST use `{ idx, type }` (never `{ index, type }`).
- **Production Deployment (`root@134.209.18.222` — Ubuntu 24.04, Node `/opt/node/bin/node`, `458 MiB` RAM + `2 GiB` swap):**
  ```bash
  # Rebuild web artifacts first if compiler/lib/demos changed:
  npm run build:web-compiler
  node scripts/prebuild-web-demos.mjs

  # Deploy changed files and restart service:
  tar -czf - <files...> | ssh -o BatchMode=yes root@134.209.18.222 \
    "tar -xzf - -C /opt/horizon-lang && systemctl restart horizon-web.service && sleep 2 && systemctl is-active horizon-web.service"
  curl -s https://horizon-lang.org/api/version
  ```

---

## 4. Quick-Start Commands on a New Machine

```bash
# 1. Verify compiler error suite (must stay 76/76)
npm run test:errors

# 2. Rebuild browser Web Worker compiler + prebuilt demo cache
npm run build:web-compiler
node scripts/prebuild-web-demos.mjs

# 3. Run native C++20 showcase demos (Esc or Select quits cleanly)
node src/index.js run examples/invaders_hurdle.hz
node src/index.js run examples/easing_piping_demo.hz

# 4. Compile & validate WASM directly
node src/index.js compile-wasm website/demos/invaders_hurdle.hz -o /tmp/invaders.hzc
node src/index.js run /tmp/invaders.hzc --headless

# 5. Launch local Web Playground (http://localhost:8080/playground.html)
node website/server.js
```

---

## 5. Pending / Next Up

1. **Real WebGPU/OpenCL/CUDA backing for `@gpu Buffer<T>` inside `@gpu for` kernels:** `Buffer<T>` + `.toDevice()` / `.fromDevice()` + compile-time CPU-index guard are live in both C++20 and WASM; next step is zero-copy binding of persistent `@gpu Buffer<T>` handles directly into `WgslEmitter` / OpenCL / CUDA kernel dispatches (and updating `pathtracer_web.hz` to hold its accumulation buffer in a persistent `@gpu Buffer<uint32>`).
2. **Automatic WASM loop-temporary reclamation & coroutine local spilling:** Automatically reclaim transient lists/strings allocated inside `loop { ... }` iterations and spill locals surviving `.= Async.delay(...)` onto the unit frame.
3. **Serpent Engine integration:** Validate `emit-cpp`, `expr.method<T>(...)`, and `Horizon.System.Signal` (`RisingEdge`, `FallingEdge`, `DoOnce`, `Debounce`) inside Serpent Engine's native DLL workflow.
4. **Line 3 (`ROADMAP.md`):** Native LLVM backend planning and retiring Node.js runtime dependency.
