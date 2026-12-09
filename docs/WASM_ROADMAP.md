# Horizon WASM Target — Messaging & Bus Parity Roadmap

Status of cross-unit / global-bus communication mechanisms in `WasmEmitter.js` + `src/runtime/wasm/node_runtime.js` compared to `CppEmitter.js` (as of v0.2):

## Implemented & Working in WASM
- **Reactive Dataflow (`inlet` / `outlet` / `->` / `.onUpdate`)**:
  - Supported via `horizon_dataflow.connect`, `set_outlet_value_i32`, `set_outlet_value_f32`, `register_on_update`, and `outletListeners` fan-out (1-to-N) in `node_runtime.js`.
  - Workaround today for a shared bus in WASM: declare a `unit GameBus` with `outlet`s and inject it via `inherit bus: GameBus`.
- **Context Injection (`inherit`)**:
  - Supported for parent-to-child field injection and `inherit` method cascading.

## Pending in WASM (`WasmEmitter.js` + `src/runtime/wasm/`)
1. **`singleton unit` (`isSingleton`)**:
   - Emit a lazily-initialized process-wide singleton pointer (`static instance()` equivalent in WASM linear memory) so global buses (`singleton unit GameBus`) can be addressed directly by type name without `new` or `inherit`.
2. **Global Type Broadcast (`UnitType.*^method(...)` / `BroadcastStatement`)**:
   - Maintain a live-instance registry per unit type in the WASM runtime (`register_instance(typeId, unitPtr)` / `unregister_instance`) and dispatch `BroadcastStatement` to all live instances of `UnitType` (in-process first; optional WebSocket/BroadcastChannel bridge for multi-tab/multi-node).
3. **Async Signal (`^`) & RPC (`.^`)**:
   - Lower `target^method(...)` (fire-and-forget enqueue on target unit inbox) and `res .= target.^method(...)` (async promise/continuation resolution) in `WasmEmitter.js`.
