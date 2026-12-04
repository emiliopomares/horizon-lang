# Horizon Units, Per-Core Event Loops, HSMs, Dataflow & Distributed Compute

## 1. Per-Core Event Loop & Actor Architecture

### Scheduler Design (`1..K` Shards)
- At startup, Thread 0 initializes Event Loop 0 (which also owns windowing/UI rendering affinity for `Horizon.UI` / `Horizon.UI2D`).
- Additional worker threads `1 .. K-1` (`K = hardware_concurrency()`, overridable via `--threads=N` or `#meta = { threads = N }`) spawn **lazily** as additional active `unit` instances are created or when `parallel for` executes.
- Idle event loops block on condition variables / OS timers at **0% CPU**.
- **Unit Affinity:** Each `new MyUnit(...)` is assigned to one home event loop `shardId` for its entire lifetime:
  - All `this.` field accesses, internal methods, `inlet.onUpdate` callbacks, and `behavior` (including `behavior: parallel` sub-regions) run exclusively on `shardId`.
  - **Consequence:** Zero locks are needed inside a unit, and cross-unit direct field access (`otherUnit.x`) is forbidden by `SemanticAnalyzer`.

---

## 2. Hierarchical State Machines (HSMs) Lowering

```horizon
behavior: parallel {
    combat: exclusive {
        entry { this.weaponReady = true }
        exit  { this.weaponReady = false }

        searching: {
            .= Async.delay(0.1)
            this.targetVisible ? goto parent.attacking
            goto parent.searching
        }

        attacking: {
            .= this.fireBurst()
            !this.targetVisible ? goto parent.searching
            goto parent.attacking
        }
    }

    shieldRegen: {
        loop {
            .= Async.delay(1.0)
            if (this.shield < 100) { this.shield += 5 }
        }
    }
}
```

### HSM Transition & Lifecycle Rules
1. **Shared Middle-End Lowering:** Nested `exclusive` and `parallel` blocks inside `behavior` lower into a flat state-id table + continuation PC (`step(unitPtr, regionId)`) shared by **both `CppEmitter` and `WasmEmitter`**.
2. **`entry` / `exit` Ordering:** Transitioning from `A.sub1` to `B.sub2` executes `A.sub1.exit` $\rightarrow$ `A.exit` $\rightarrow$ `B.entry` $\rightarrow$ `B.sub2.entry`. Calling `unit.kill()` runs `exit` blocks from innermost active leaf state outward.
3. **Parking:** If a leaf state finishes its statements without executing `goto`, that region parks cleanly (0% CPU) until woken by an `inlet.onUpdate`, `+signal`, or `kill()`.
4. **No External `goto`:** `SemanticAnalyzer` rejects `goto` outside `behavior` or across orthogonal `parallel` regions.

---

## 3. Deduced Async (`.=`) & Combinators (`&&`, `||`)

- **Call-Graph `isAsync` Propagation:** Any `fn` or method containing `.=` (or returning/combining `Future<T>`) is marked `isAsync = true` in `SemanticAnalyzer` via fixed-point traversal over the call graph.
- **Join (`&&`):** Evaluates all operand futures concurrently on the event loop; resumes when **all** complete. Supports tuple destructuring: `(a: int32, b: string) .= taskA() && taskB()`.
- **Race (`||`):** Evaluates all operand futures concurrently with a shared cancellation token; resumes as soon as the **first** completes and cooperatively cancels remaining branches at their next suspension point (never spawning detached OS threads with stack references).

---

## 4. Dataflow Ports (`inlet` / `outlet`)

- **Memory & Delivery:**
  - `outlet T` stores the latest emitted `T` and a subscriber list of `(targetShardId, targetUnitPtr, targetInletOffset)` tuples.
  - Assigning `this.out = val` updates the outlet value and enqueues `val` onto each connected consumer unit's home event loop inbox, which updates the `inlet` cache and runs `inlet.onUpdate(val)` on the consumer's own shard.
- **Standard Piping Units (`Horizon.System.Piping`):**
  - `Conduit<T>`, `FanOut<T>(n)`, `SwitchIn<T>(n)`, `SwitchOut<T>(n)`.

---

## 5. Broker & Multi-Node Messaging (`^`, `.*^`, `.^`)

- **Visibility:**
  - `+method(...)`: Actor/network endpoint. Registered in unit dispatch table for local cross-shard queues and `horizon_broker` serialization.
  - Unprefixed / `-method(...)`: Unit-internal helper (callable only on `this`).
- **Transport (`horizon_broker`):**
  - Local IPC over Unix Domain Socket (`/tmp/horizon_broker.sock` or `$XDG_RUNTIME_DIR/horizon_broker.sock`) with length-prefixed binary/JSON multi-argument frames (replacing fragile `\v`/`\n` single-arg framing).
  - LAN Discovery via UDP multicast (`239.0.0.1:8888`) + reliable TCP peer channels for >4KB payloads and `.^` RPC requests (with configurable RPC timeouts).
  - Group isolation enforced via `#meta` `broadcastGroups` (`exact`, `prefix.*`, or `*`).

---

## 6. `parallel for`, `@gpu` & `@distributed` Constraints

All three parallel loop tiers require `SemanticAnalyzer` loop-independence verification (compile-time `HorizonSemanticError` on outer scalar mutation, outer collection `.append()`/`.remove()`/`.sort()`, loop-invariant array writes, conflicting write indices, or loop-carried read/write index mismatches like `a[i] = a[i - 1]`):

| Tier | Syntax | Allowed Body Operations | Backend Lowering |
|---|---|---|---|
| **SMP** | `parallel for i: int32 in 0..n` | Read outer vars/slices; write `outSlice[i]` and loop-local vars | Static/dynamic chunking across `K` worker threads (shared `WebAssembly.Memory` in WASM) |
| **GPU** | `@gpu parallel for i: int32 in 0..n` | Pure arithmetic/math on numeric primitives & flat value `struct` slices (`[float32]`, `[Vec2]`). **No** strings, heap allocs, `.=`, `throw`, or unit calls | Vulkan/OpenCL compute in C++; WebGPU WGSL compute shader in WASM |
| **Cluster** | `@distributed parallel for i: int32 in 0..n` | Pure read-only serializable captures + slice output `out[i] = pureFn(captured, i)` | Broadcasts captured state snapshot via `horizon_broker` TCP, partitions `[0..n)` by peer core count, gathers output chunks |
