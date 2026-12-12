# Horizon — Agent Handoff & Engineering Memory

> **Last updated:** 2026-12-08  
> **Branch:** `main` (synced with `origin/main` at `2721920`)  
> **Companion docs:** [AGENT.md](AGENT.md) · [SPEC.md](SPEC.md) · [ROADMAP.md](ROADMAP.md) · [CHANGELOG.md](CHANGELOG.md)

This document captures the current state of the **Horizon** compiler (`hzc`), C++20 and WebAssembly runtimes, showcase demos, and—most importantly—a **postmortem catalog of recent bugs and their exact fixes** so work can resume seamlessly from another machine without re-hitting solved pitfalls.

---

## 1. Strategic Status (3-Line Roadmap)

1. **Line 1 — WASM Compatibility & Lazy Capability Loading (`DONE`):**
   - `21 / 21` repository examples compile to validated `.hzc` WebAssembly bytecode.
   - `NodeWasmRuntime` (`src/runtime/wasm/node_runtime.js`) and the Web Playground (`website/playground.js`) introspect `WebAssembly.Module.imports(mod)` to instantiate only the host namespaces a `.hzc` actually uses.
   - GUI `.hzc` binaries auto-launch the portable browser canvas host (`src/runtime/wasm/browser_host.js`) on `hzc run <file.hzc>`.
2. **Line 2 — Showcase Demos, Editorial Website & Web Playground (`ACTIVE / NEARLY COMPLETE`):**
   - White/Clear editorial landing page (`website/index.html`, `website/landing.css`), matching Playground (`website/playground.html`, `website/playground.css`), and official SVG horizon brush logo (`website/logo.svg`).
   - Curated demos in `website/demos/` (and native C++20 counterparts in `examples/`):
     - **Invaders Hurdle!** (`website/demos/invaders_hurdle.hz`, `examples/invaders_hurdle.hz`): flagship Harel Statecharts showcase (`MasterController` → ephemeral `GameSession` → `PlayerShip` with orthogonal `behavior: parallel` `flight || shield`, `EnemySquadron` common parent with Time-Dilation Ramp HSM, 10 `AlienInvader`s, `PowerUpDrop` HSM, 3-bus FM Audio Graph with selective `timeScale` routing via `->`).
     - **Easing & Signal Piping (`->`)** (`website/demos/easing_piping_web.hz`, `examples/easing_piping_demo.hz`): `BinaryButton -> LinearRamp -> {EaseIn, EaseOut, EaseBounce} -> 5 ReactiveSprites`.
     - **YOI! Dubstep Synth** (`website/demos/yoi_web.hz`): 8-voice FM synth + formant/lowpass/clipper + kick/snare running real Horizon DSP in WASM over Web Audio API.
     - **Mandelbrot C64** (`website/demos/mandelbrot_web.hz`), **Gamepad Tester** (`website/demos/gamepad_web.hz`), **Piping Circuit** (`website/demos/piping_web.hz`).
3. **Line 3 — Next Major Horizon Milestones (`NEXT`, see `ROADMAP.md`):**
   - Retire unnecessary Node.js runtime dependency, native LLVM backend plan, WebGPU/WGSL `@gpu` in WASM, and language core proposals (Generics, FFI, Compile-Time Reflection, Fixed Stack Arrays + `@realtime`, `select` + `@qos`, Tagged `enum`).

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

---

## 3. Critical Gotchas & Rules for Future Sessions

- **Horizon Syntax Gotchas:**
  - `state` is a reserved keyword — never name a variable/field `state`.
  - Never separate statements with `;` on one line — use newlines inside `{ ... }`.
  - In WASM coroutines, **local variables do NOT survive `.= Async.delay(...)`**; promote any counter/flag needed across an `Async.delay` to a field on the `unit`.
  - Avoid `.= Async.delay(...)` inside `ForRangeStatement` in WASM (use `while` with a unit field counter).
  - Never use `this.pcCounter++` in `WasmEmitter.js` — always use pre-increment `++this.pcCounter`.
- **Untracked local files:** Do not stage temporary files (`debug.wat`, `scratch/`, `experiments/`, `tests/fixtures/*.hzc`, etc.) — always `git add` explicit paths.
- **Verification Discipline:**
  - Whenever touching `src/compiler/` or `src/targets/`, run `npm run test:errors` (must stay `68 / 68`).
  - Whenever touching `website/playground.js` or `website/server.js`, run `node --check website/playground.js && node --check website/server.js`.
  - Remember to restart `node website/server.js` after editing `WasmEmitter.js` or `server.js` (and `Ctrl+Shift+R` in the browser for `playground.js`).

---

## 4. Quick-Start Commands on a New Machine

```bash
# 1. Verify compiler error suite (68/68)
npm run test:errors

# 2. Run native C++20 showcase demos (Esc or Select quits cleanly)
node src/index.js run examples/invaders_hurdle.hz
node src/index.js run examples/easing_piping_demo.hz

# 3. Compile & validate WASM directly
node src/index.js compile-wasm website/demos/invaders_hurdle.hz -o /tmp/invaders.hzc
node src/index.js compile-wasm website/demos/yoi_web.hz -o /tmp/yoi.hzc
node src/index.js compile-wasm website/demos/easing_piping_web.hz -o /tmp/easing.hzc

# 4. Launch Web Playground (http://localhost:8080/playground.html)
node website/server.js
```

---

## 5. Pending / Next Up

1. **User smoke-test of `2721920` in browser:** Confirm `Invaders Hurdle!` plays cleanly end-to-end in both Linux & Windows browsers (single swarm, full wave progression `warp_out → fade → WAVE 2 → warp_in`, clean Game Over teardown & restart, quartz-stable FM audio, NSW & Windows gamepad).
2. **Keep `examples/invaders_hurdle.hz` in sync** if any further gameplay tweaks are made to `website/demos/invaders_hurdle.hz` (note: `website/demos/invaders_hurdle.hz` has the unit-field coroutine counters `fadeStep`/`centering`/`gameoverRem` and `teardown()` `this.kill()` calls; `examples/invaders_hurdle.hz` has native `website/assets/...` paths, `Esc`/`Select` quit, `audio.shutdown()`, and `waitUntilKilled()`).
3. **Optional compiler improvement:** Automatically spill WASM coroutine locals that live across `.= Async.delay(...)` onto the unit frame (so users don't have to manually promote loop counters to unit fields).
4. **Move into Line 3 (`ROADMAP.md`):** Native LLVM backend planning, WebGPU/WGSL `@gpu` in WASM, and retiring Node.js runtime dependency.
