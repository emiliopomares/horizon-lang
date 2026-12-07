# Horizon Roadmap

This document tracks active engineering lines, near-term architecture goals, and future language-core proposals to discuss in detail before designing or implementing.

---

## Completed / Recently Shipped

- **Line 1 — WASM Compatibility & Pay-For-What-You-Use (`13d61ba`, `b252020`)**
  - 21/21 examples (`examples/*.hz` + `examples/multigame/*.hz`) compile to validated `.hzc` WebAssembly bytecode.
  - Lazy host namespace instantiation via `WebAssembly.Module.imports(mod)`.
  - Portable auto-launching browser canvas host (`src/runtime/wasm/browser_host.js`) for GUI `.hzc` binaries across Linux, macOS, and Windows.
- **Line 2 — Website & Browser Playground (`c9ca3b4`..`b9af52d`)**
  - Full stdlib module resolution (`lib/Horizon/**`) in `website/server.js` + `/api/examples`.
  - Browser WASM runtime with lazy loading, live keyboard/mouse/wheel, Browser Gamepad API (`navigator.getGamepads()`), and fast `ImageData` pixel buffer.
  - White/Clear editorial landing page (`website/index.html`, `website/landing.css`), matching playground (`website/playground.css`), and official Horizon brush SVG logo (`website/logo.svg`).

---

## Next Immediate Line (Line 3)

- **Retire Unnecessary Node.js Dependency**
  - Audit where Node.js is currently required (`hzc` CLI, `node_daemon.js`, `NodeWasmRuntime`, `website/server.js`) and identify what can become standalone native binaries (e.g., native WASM host via Wasmtime/WAMR linked against `horizon_runtime.hpp`, native cluster daemon, self-hosted or compiled compiler CLI).
- **Native LLVM Backend Plan**
  - Evaluate emitting LLVM IR directly (or MLIR → LLVM) alongside/replacing C++20 transpilation for faster compile times, better diagnostics, and zero external `g++`/`clang++` toolchain dependency at runtime.
- **Portable `@gpu` in WASM via WebGPU / WGSL**
  - Emit WGSL compute shaders for `@gpu` loops/functions behind an optional `horizon_gpu` import namespace (`navigator.gpu` in browser, Dawn/wgpu natively), keeping CPU fallback automatic when no GPU is present.

---

## Language Core Evolution (To Discuss in Detail Later)

Features identified as **belonging to the language core** (cannot be cleanly solved by external libraries alone) to unlock serious robotics, game-engine, DSP, and middleware libraries (e.g., Zenoh, `TF`, Bag record/replay, ROS 2 bridge, physics engines):

1. **User-Defined Generics (`class RingBuffer<T>`, `Topic<T>`, `Result<T, E>`)**
   - *Why:* Today only built-in `[T]` and `{K: V}` are generic. Library authors need type-safe generic containers, channels, pools, and subscribers without duplicating code per type.
   - *Implications:* Monomorphization (like C++/Rust) vs type erasure in both C++ and WASM/LLVM backends; syntax for type parameters and optional constraints.

2. **First-Class C / C++ FFI (`extern`)**
   - *Why:* Allows wrapping real-world C/C++ libraries (Zenoh-C, Jolt/Bullet, OpenCV, ONNX, CAN/EtherCAT, ROS 2 `rcl`) directly from `.hz` files without modifying the compiler or writing custom JS compiler plugins.
   - *Implications:* Calling conventions, pointer/buffer safety boundaries, header/linker flags (`@link("zenohc")`), and clear behavior when targeting WASM.

3. **Compile-Time Reflection / Auto-Serialization (`@serialize`)**
   - *Why:* Network middlewares, automatic stream recording/replay (*Horizon Bag*), and game-engine inspectors need to inspect and serialize arbitrary `struct` / `unit` fields without hand-written boilerplate.
   - *Implications:* Compiler-generated field descriptors / codecs at compile time (zero runtime reflection overhead unless used — pay-for-what-you-use).

4. **Fixed-Size Stack Arrays (`[float32; 16]`) & `@realtime` / `@noalloc` Verification**
   - *Why:* 500–1000 Hz robotics control loops and 48 kHz audio DSP require deterministic, zero-heap-allocation execution.
   - *Implications:* Value-type fixed arrays on the stack; compile-time static analysis (extending the existing `@parallel` / `@gpu` checker) that rejects heap allocations, locks, or blocking calls inside `@realtime` scopes.

5. **Multi-Event `select` / `race` & Port Metadata (`@qos`)**
   - *Why:* Reactive systems frequently wait on "whichever arrives first" across multiple `inlet`s, RPC replies, and timeouts; transport libraries need declarative per-port QoS hints (e.g., `@qos(reliable = false, depth = 5) scan: outlet LaserScan`).
   - *Implications:* Coroutine scheduler support for multi-waiter cancellation and typed decorator metadata attached to `inlet`/`outlet` declarations.

6. **Tagged `enum` (Sum Types) & Exhaustive `match`**
   - *Why:* Clean, bug-free modeling of network protocols, error results, and state-machine payloads with compiler-checked exhaustiveness.
   - *Implications:* Tagged union layout in C++/WASM/LLVM and pattern-matching compilation.

---

## Future Ecosystem Libraries (Built on Top of the Core)

- **Robotics & Distributed Middleware:** Zenoh transport backend with QoS, native `inlet`/`outlet` Bag recorder & deterministic replay, `Horizon.Robotics.TF` (3D transform tree + simulated clock), and a `Horizon <-> ROS 2` bridge.
- **Game Engine Integration:** `.hzp` behavior plugins loadable directly from a C++ host engine with a stable C ABI.
