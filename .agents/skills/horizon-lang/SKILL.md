---
name: horizon-lang
description: >-
  Authoritative specification, idioms, compiler architecture, and CLI runbook for the Horizon programming language (.hz / .hzc). Activate this skill whenever writing, reviewing, refactoring, compiling, or debugging Horizon (.hz) programs, stdlib modules, capability plugins, or the Horizon compiler and C++/WASM runtimes.
---

# Horizon Language (`horizon-lang`) Skill

Use this skill to write idiomatic, race-free **Horizon (`.hz`)** applications and to evolve the Horizon compiler/runtime cleanly toward the formalized **v0.2 specification** (`docs/HORIZON_LANGUAGE_GUIDE.md`).

---

## 1. Non-Negotiable Canonical Syntax Rules (v0.2)

Never emit legacy/vibe-coded syntax variants when writing or refactoring `.hz` code:

| Construct | ✅ Canonical Horizon Syntax | ❌ Forbidden Legacy Variants |
|---|---|---|
| **Mutable bindings** | `count: int32 = 0` (explicit `: Type` required) | `let count = 0`, `let mut count: int32 = 0`, bare `count = 0` |
| **Constants** | `const MAX_ITEMS: int32 = 100` | `let MAX_ITEMS = 100` |
| **Imports** | `from Horizon.System import IO, Async` | `import math`, `import { x } from y`, unimported `console.log` |
| **Functions** | Top-level and unit/class methods omit `fn`: `add(a: int32, b: int32 = 0): int32 { ... }` | `fn add(...)`, `async fn ...`, `throws` / `Result<T>` coloring |
| **Async & Await** | `.= Async.delay(1.0)`, `v: int32 .= fetch()`, `(a: T1, b: T2) .= f1() && f2()`, `.= f1() \|\| f2()` | `await expr`, `await { a \n b }`, `.get()` on `Future<T>` |
| **Structs, Classes, Units** | Value `struct Vec2` $\rightarrow$ `Vec2(1.0, 2.0)` (no `new`); Local OOP `class Node` $\rightarrow$ `new Node()` (no `behavior` or `+` RPC); Distributed/reactive `unit Server` $\rightarrow$ `new Server()` (`behavior` optional; passive server units spawn 0 threads and use `.= server.waitUntilKilled()`) | `new Vec2(...)`, `Node()` or `Server()` without `new`, putting `behavior` or `+method` in a `class`, fake `behavior { loop { delay } }` on passive servers |
| **Singletons** | `singleton unit AudioBus { ... }` | Implicit singleton via constructor-less `unit` |
| **Dataflow Ports** | `inPort: inlet [float32]`, `ins: [inlet float32]`, `outPort: outlet float32 = 0.0` | Prefix `inlet inPort: T`, typo `intlet` |
| **Dataflow Wiring** | `src.outPort -> dst.inPort`, `.onUpdate` **only** on own `inlet`s | Reverse pipe `<-`, attaching `.onUpdate` to an `outlet` |
| **Dictionaries** | Type `{string: int32}`, literal `{"a": 1}` | Comma-typed `{string, int32}` |
| **Loops & Ranges** | `for i: int32 in 0..n`, `@parallel` / `@parallel(cores=0.5)` / `@parallel[0:4]`, `@gpu` / `@gpu(cores=0.5)`, `@distributed` / `@distributed @gpu`, `loop { }`, `while` | Mutating shared outer state inside `@parallel` / `@gpu` / `@distributed`; using `[...]` affinity on `@gpu` |
| **Error Handling** | `throw ValueError("...")`, `defer cleanup()`, `x: T = expr() catch fallback`, scope-tail `catch (e: T) { ... }` (or `do { ... } catch ...`) | `try { ... } catch ...`, `{ ... }.onException(...)` |
| **Naming** | `PascalCase` types/modules (`FrameBufferCanvas`), `camelCase` methods/functions (`setPosition`, `IO.Console.log`) | Mixing `snake_case` (`set_position`, `set_text`) |

---

## 2. Actor & Concurrency Mental Model

1. **Lazy-to-`K` Per-Core Event Loops:**
   - Runtime starts with 1 event loop (Thread 0, which also owns `UI`/`Window` rendering) and lazily scales up to `K` OS worker threads (`K = CPU hardware threads`, overridable via `--threads=N` or `#meta = { threads = N }`).
   - Every `unit` instance is pinned to **one home event loop** (~100 bytes state). Inside a unit, `this.` fields, inlets, and `behavior` (including `behavior: parallel` sub-regions) execute cooperatively on that single core with **zero locks**.
2. **Strict Actor Isolation:**
   - Unit fields and non-`+` methods are **private to `this`**. Never directly read/write `otherUnit.field` across units.
   - Cross-unit communication (same core, cross-core, inter-app, or LAN peer) **must** go through:
     - `+method` async signal: `target^onHit(10)`
     - `+method` broadcast: `Enemy.*^onAlarm("sector-7")` (filtered by `#meta` `broadcastGroups`)
     - `+method` RPC request: `hp: int32 .= target.^getHp()`
     - Dataflow ports: `producer.out -> consumer.in`
3. **Encapsulated HSMs:**
   - `unit` bodies contain **only** fields, ports, own-inlet `.onUpdate`, `constructor`, methods, and `behavior`. Never write loose loops/statements directly in a `unit` body.
   - `goto statePath` and `cond ? goto statePath` (plus `entry { }` / `exit { }` hooks) live strictly inside `behavior`. External `+methods` set unit fields or enqueue state flags rather than calling `goto` across methods.

---

## 3. Toolchain & Verification Commands

- **Build & compile to native C++ binary:**
  ```bash
  node src/index.js -c path/to/app.hz -o out_bin
  ```
- **Compile to WASM bytecode (`.hzc`) & run in sandboxed host:**
  ```bash
  node src/index.js compile-wasm path/to/app.hz -o app.hzc
  node src/index.js run app.hzc
  ```
- **Regenerate ANTLR4 lexer & parser after editing `grammar/*.g4`:**
  ```bash
  ./.tools/java/bin/java -jar node_modules/antlr4ng-cli/antlr4-4.13.2-SNAPSHOT-complete.jar -Dlanguage=JavaScript -o src/parser grammar/HorizonLexer.g4
  ./.tools/java/bin/java -jar node_modules/antlr4ng-cli/antlr4-4.13.2-SNAPSHOT-complete.jar -Dlanguage=JavaScript -visitor -no-listener -lib src/parser -o src/parser grammar/HorizonParser.g4
  mv src/parser/grammar/*.js src/parser/
  ```
- **Run fixture suite:** `./run_tests.sh`

> **Transitional Codebase Note:** While migrating the v0.1 compiler (`src/compiler/`, `src/targets/cpp/`, `src/targets/wasm/`) to full v0.2 compliance, check whether a v0.2 syntax feature has already landed in `grammar/HorizonParser.g4` before using it in active `tests/fixtures/*.hz`.

---

## 4. Detailed References (Load On-Demand)

- **Grammar, Operator Precedence, Types, Structs, Functions & Errors:** [references/grammar_and_types.md](./references/grammar_and_types.md)
- **Units, Per-Core Scheduler, HSMs, `.=` Async, Piping, Messaging & `@gpu`/`@distributed`:** [references/units_hsm_and_concurrency.md](./references/units_hsm_and_concurrency.md)
- **Standard Library (`Horizon.*`, `Iris.*`) & Capability Plugin Manifests:** [references/stdlib_and_plugins.md](./references/stdlib_and_plugins.md)
