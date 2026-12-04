# The Horizon Programming Language Guide (v0.2)

**Horizon** (`.hz`) is a compiled, parallel-first, actor- and event-native programming language designed for **edge/MVP hardware applications, robotics, computer vision, distributed local-network computing, and high-entity-count interactive apps & games**.

---

## 1. Core Philosophy & Runtime Model

1. **Controlled Dual-Target Execution:** Horizon compiles from a single `.hz` source to both **native C++20 binaries** (maximum edge/game performance) and **sandboxed WebAssembly bytecode (`.hzc`)** (portable capability-controlled apps and web playground), sharing a unified compiler frontend and coroutine/state-machine lowering pass.
2. **Active Units on Per-Core Event Loops:** A `unit` combines encapsulated state, reactive dataflow ports, actor endpoints, and a **Hierarchical State Machine (HSM)** that starts automatically upon instantiation. Under the hood, the runtime lazily scales from `1` up to `K` OS worker threads (`K = CPU hardware threads`), running one cooperative event loop per core so **tens of thousands of active units** execute across all cores at ~100 bytes per unit with zero intra-unit locks.
3. **Zero-Coloring Async & Errors:** Developers never annotate functions with `async`, `throws`, or `Result<T>`. The compiler analyzes the whole-program call graph to deduct asynchronous suspension (`.=`) and floating error propagation automatically.
4. **"The Horizon" — Unified Core-to-LAN Messaging:** Communicating with a `unit` on another CPU core, in another local app, or on another computer across the LAN uses the exact same language primitives (`^`, `.*^`, `.^`) over `horizon_broker` — no REST servers or manual socket glue.
5. **Data-Oriented SMP, GPU & Distributed Loops:** Heavy numerical/simulation sweeps over value `struct`s and slices leverage `parallel for` across CPU cores, with `@gpu` and `@distributed` decorators extending data-parallel loops to GPUs and LAN compute peers.

---

## 2. Lexical Rules, File Headers & Imports

- **Encoding:** UTF-8 `.hz` files.
- **Statement Termination:** Newlines terminate statements (no semicolons needed, except inside C-style `for (..;..;..)` headers). Statements continue across lines naturally inside `()`, `[]`, `{}` or after a trailing `\`.
- **Comments:** `// single-line` and `/* multi-line */`.
- **Naming Conventions:**
  - `PascalCase` — Modules, `unit`s, `struct`s, `interface`s, and error types (`Horizon.System.IO`, `FrameBufferCanvas`, `NetworkError`).
  - `camelCase` — Functions, methods, fields, ports, and local variables (`IO.Console.log`, `Time.getTimestamp`, `setPosition`).
  - `UPPER_SNAKE_CASE` — Compile-time `const` values (`MAX_ENTITIES`).

### Application Metadata (`#meta`) & Modules
Entry-point applications declare identity, permission/broadcast groups, and optional scheduler settings in a top-of-file `#meta` block (overridable via `--meta.<key>=<val>` on the CLI):

```horizon
#meta = {
    appid = "com.iris.smartcam",
    version = "0.2.0",
    broadcastGroups = ["home.sensors", "home.vision.*"],
    threads = 4
}
```

Reusable library files declare their namespace with `module`:
```horizon
module MyGame.Physics
```

### Imports
All imports use the canonical `from ... import ...` form:
```horizon
from Horizon.System import IO, Async, Time, Random
from Horizon.Math.Linalg import Matrix, Vector, eigs
from MyGame.Physics import Vec2 as Point2D
```

### Script Mode (Top-Level Execution)
Statements at the top level of an entry file execute sequentially inside an implicit entry unit on Thread 0's event loop:
```horizon
from Horizon.System import IO

IO.Console.log("Hello, Horizon!", color=IO.Console.Colors.Cyan)
```

---

## 3. Declarations, Types & String Interpolation

Horizon requires **explicit type annotations** (`name: Type`) on all bindings — there are no `let` or `mut` keywords.

```horizon
// Mutable variable
counter: int32 = 0
counter += 1

// Uninitialized variable (zero/default-initialized or assigned before read)
statusMsg: string

// Immutable constant
const MAX_SPEED: float32 = 120.0
```

### Primitive Types
| Category | Types |
|---|---|
| Signed Integers | `int8`, `int16`, `int32`, `int64` |
| Unsigned Integers | `uint8`, `uint16`, `uint32`, `uint64` |
| Floating Point | `float32`, `float64` |
| Other Primitives | `bool` (`true`, `false`), `char` (`'a'`), `string`, `void` |

### String Interpolation (`$"..."`)
Any expression can be formatted inline inside `$"..."`:
```horizon
a: int32 = 6
b: int32 = 36
IO.Console.log($"{a} + {b} = {a + b}")
```

---

## 4. Collections, Slices & Value Structs

### Lists (`[T]`) & Python-Style Slicing
```horizon
// List literal
scores: [int32] = [10, 20, 30]
scores.append(40)
scores[0] = 15

// Preallocated contiguous list
buffer: [float32] = [float32].alloc(1024)

// Slicing: list[start:stop:step]
firstThree: [int32] = scores[:3]
reversed: [int32] = scores[::-1]
```

Built-in list members: `.length`, `.append(val)`, `.remove(val)`, `.removeAt(idx)`, `.contains(val)`, `.sort()`, `.toString()`.

### Dictionaries (`{K: V}`)
```horizon
ages: {string: int32} = {"alice": 30, "bob": 25}
ages["charlie"] = 28

if (ages.contains("alice")) {
    a: int32 = ages.get("alice", 0)
}
```

### Value `struct`s (Passive Stack/Contiguous Data)
`struct` defines a lightweight copyable value type with public fields. Unlike `class`es and active `unit`s, `struct`s are copied by value and constructed **without** `new`:

```horizon
struct Vec2 {
    x: float32 = 0.0
    y: float32 = 0.0
}

pos: Vec2 = Vec2(x=10.0, y=25.0)
pos.x += 5.0
```

### Passive `class`es (Heap OOP Objects Without Actor Overhead)
`class` defines a traditional reference-semantics object with fields, `constructor`, methods, inheritance, and `interface` implementation — constructed **with** `new`, **without** any event-loop, `behavior`, port, or broker registration overhead:

```horizon
class InventoryItem {
    id: string
    weight: float32

    constructor(id: string, weight: float32 = 1.0) {
        this.id = id
        this.weight = weight
    }

    describe(): string {
        return $"{this.id} ({this.weight} kg)"
    }
}

sword: InventoryItem = new InventoryItem("iron-sword", weight=3.5)
```

> **Choosing Between `struct`, `class`, and `unit`:**
> - **`struct`** (`Vec2(1.0, 2.0)`): Copy-by-value plain data for math, message payloads, ECS arrays, `parallel for`, and `@gpu`.
> - **`class`** (`new InventoryItem(...)`): Passive heap objects, data structures (trees/graphs), and stateful helpers with methods/inheritance and zero concurrency overhead.
> - **`unit`** (`new Enemy(...)`): Active actors with HSM `behavior`, reactive `inlet`/`outlet` ports, and `+remote` actor/network endpoints.

---

## 5. Control Flow, Ranges, Functions & Lambdas

### Conditionals & Loops
```horizon
if (score >= 90) {
    IO.Console.log("Rank S")
} else if (score >= 70) {
    IO.Console.log("Rank A")
} else {
    IO.Console.log("Retry")
}

// Exclusive range: 0, 1, ..., 9
for i: int32 in 0..10 {
    IO.Console.log($"Tick {i}")
}

// Inclusive range: 0, 1, ..., 10
for i: int32 in 0..=10 { }

// Collection iteration
for item: int32 in scores {
    if (item < 0) { continue }
}

// C-style loop & while loop
for (i: int32 = 0; i < 10; i++) { }
while (running) { break }

// Cooperative infinite loop (auto-exits if enclosing unit is killed)
loop {
    .= Async.delay(0.016)
}
```

### Top-Level Helper Functions (`fn`), Named & Default Arguments
Pure/helper functions outside units use `fn`. Functions, methods, and constructors all support **named arguments** and **default parameter values** (validated and reordered at compile time):

```horizon
fn lerp(a: float32, b: float32, t: float32 = 0.5): float32 {
    return a + (b - a) * t
}

mid: float32 = lerp(0.0, 100.0)
custom: float32 = lerp(a=10.0, b=20.0, t=0.25)
```

Functions, methods, and constructors also support optional **precondition guards** (`[cond]`), which throw `ValidationError` (a subclass of `ValueError`) if `cond` evaluates to `false`:

```horizon
fn setPercent(p: int32): int32 [p >= 0 && p <= 100] {
    return p
}
```

### First-Class Functions & Lambdas
```horizon
op: function<int32, int32>->int32 = (x: int32, y: int32) -> int32 {
    return x * y
}
res: int32 = op(6, 7)
```

---

## 6. Units, `singleton unit` & Actor Isolation

A `unit` is an **active actor** pinned to one of the runtime's per-core event loops.

### Anatomy of a `unit`
A `unit` body may **only** contain:
1. Field declarations (`hp: int32 = 100`) — **always private to `this`**
2. Dataflow port declarations (`inPort: inlet T`, `outPort: outlet T`) & own-inlet `.onUpdate` handlers
3. `constructor(...)`
4. Internal methods (`helper()` or `-helper()`) and actor/remote endpoints (`+endpoint()`)
5. An optional active `behavior` block (passive service units omit `behavior`, spawn 0 threads, and can be awaited with `.= server.waitUntilKilled()`)

> For strictly local OOP with no distributed messaging, `behavior`, or `+` remote methods, use `class` instead of `unit`.

```horizon
interface Damageable {
    +applyDamage(amount: int32)
}

unit Enemy : Damageable {
    name: string
    hp: int32 = 100

    constructor(name: string, initialHp: int32 = 100) {
        this.name = name
        this.hp = initialHp
    }

    // `+` exposes a thread-safe / network-safe actor endpoint
    override +applyDamage(amount: int32) {
        this.hp -= amount
        if (this.hp <= 0) {
            this.kill()
        }
    }

    behavior {
        loop {
            .= Async.delay(0.5)
            IO.Console.log($"[{this.name} #{this.uuid}] HP={this.hp}")
        }
    }
}

goblin: Enemy = new Enemy("Goblin", initialHp=80)
goblin^applyDamage(25)   // Safe async signal across cores
.= Async.delay(2.0)
goblin.kill()            // Cooperatively cancels behavior & unregisters unit
```

### Explicit Singletons (`singleton unit`)
Process-wide services or local event buses declare `singleton unit` (auto-initialized once; `new` is forbidden):

```horizon
singleton unit AudioBus {
    masterVolume: outlet float32 = 0.8

    +mute() {
        this.masterVolume = 0.0
    }
}

// Accessed directly by type name:
AudioBus.masterVolume -> playerSpeaker.volumeIn
AudioBus^mute()
```

---

## 7. Hierarchical State Machines (HSMs)

Inside `behavior`, named blocks define states with `exclusive` (one active state at a time; default) and `parallel` (orthogonal regions running concurrently on the unit's home event loop):

- **Transitions:** `goto targetState` or conditional guard `condition ? goto targetState`. Sibling/ancestor states are addressed via `parent.stateName`.
- **Lifecycle Hooks:** Optional `entry { ... }` and `exit { ... }` blocks inside any state run automatically on state entry and state exit (including when transitioning out of a parent composite state or on `kill()`).
- **Encapsulation:** `goto` is strictly internal to `behavior` (methods outside `behavior` never execute `goto` directly; they update unit fields or trigger signals).

```horizon
unit Drone {
    battery: float32 = 100.0
    emergencyLand: bool = false

    +triggerEmergency() {
        this.emergencyLand = true
    }

    behavior: parallel {
        flightFsm: exclusive {
            idle: {
                entry { IO.Console.log("Motors disarmed") }
                .= Async.delay(1.0)
                goto parent.flying
            }

            flying: exclusive {
                entry { IO.Console.log("Airborne") }
                exit  { IO.Console.log("Leaving airborne mode") }

                cruising: {
                    .= Async.delay(0.2)
                    this.emergencyLand ? goto parent.parent.landing
                    this.battery < 20.0 ? goto parent.returningHome
                    goto parent.cruising
                }

                returningHome: {
                    .= Async.delay(2.0)
                    goto parent.parent.landing
                }
            }

            landing: {
                IO.Console.log("Touchdown!")
                this.kill()
            }
        }

        telemetry: {
            loop {
                .= Async.delay(0.5)
                this.battery -= 5.0
            }
        }
    }
}
```

---

## 8. Deduced Async (`.=`) & Future Combinators (`&&`, `||`)

Horizon has **no `async` keyword** and **no `await` keyword**. If a function or method uses `.=`, the compiler automatically deducts that it suspends and returns a `Future<T>` across the entire call graph.

```horizon
fn fetchCalibration(): float32 {
    .= Async.delay(0.25)   // Compiler deducts `fetchCalibration` is async!
    return 1.04
}

unit Calibrator {
    behavior {
        // 1. Discard void future
        .= Async.delay(1.0)

        // 2. Declare & await into typed variable
        factor: float32 .= fetchCalibration()

        // 3. Reassign existing variable from future
        factor .= fetchCalibration()

        // 4. Start future eagerly, await later
        pending: Future<float32> = fetchCalibration()
        laterVal: float32 .= pending

        // 5. Parallel JOIN (`&&`) — waits for ALL futures
        (calA: float32, calB: float32) .= fetchCalibration() && fetchCalibration()

        // 6. Parallel RACE (`||`) — finishes when FIRST completes, cancels losers
        .= Async.delay(5.0) || IO.readKey()
    }
}
```

---

## 9. Reactive Dataflow (`inlet`, `outlet`, `->`)

`inlet T` and `outlet T` are **first-class composable port types**:
- `frameIn: inlet [float32]` — **one** inlet carrying a list of `float32`
- `muxInputs: [inlet float32]` — a **list** of inlets, each carrying one `float32`

### Rules for Dataflow
1. **Forward Pipe Only (`->`):** `sourceUnit.outPort -> destUnit.inPort`.
2. **Producer writes `outlet`:** `this.outPort = newValue` (or `this.trigOut = void` for `outlet void`).
3. **Consumer owns `inlet`:** `.onUpdate` may **only** be attached to a unit's own `inlet` (ensuring the callback always executes safely on the consumer unit's home event loop!). Reading `this.inPort` directly reads the latest cached value.

```horizon
unit Sensor {
    celsius: outlet float32 = 21.0
    behavior {
        loop {
            .= Async.delay(1.0)
            this.celsius += 0.2
        }
    }
}

unit Thermostat {
    tempIn: inlet float32

    tempIn.onUpdate = (t: float32) {
        IO.Console.log($"Thermostat received {t} C")
    }
}

s: Sensor = new Sensor()
t: Thermostat = new Thermostat()
s.celsius -> t.tempIn
```

Generic routing units in `Horizon.System.Piping`: `Conduit<T>`, `FanOut<T>(n)`, `SwitchIn<T>(n)`, `SwitchOut<T>(n)`.

---

## 10. Multi-Node & Inter-App Messaging ("The Horizon")

Horizon instances running on the same device or across different machines on a LAN communicate through `horizon_broker`, scoped by `#meta` `appid` and `broadcastGroups`.

| Operator | Syntax | Semantics |
|---|---|---|
| **Signal (`^`)** | `target^method(a, b)` | Non-blocking fire-and-forget message to a `+method` on a local or discovered remote unit. |
| **Broadcast (`.*^`)** | `UnitType.*^method(a, b)` | Publishes to **all** live `UnitType` instances across local & LAN apps sharing a `broadcastGroups` match. |
| **Request / RPC (`.^`)** | `res: T .= target.^method(a, b)` | Sends a request to `+method` and suspends via `.=` until the return value (or remote error) arrives. |

```horizon
// Discover a peer app/unit on the local machine or LAN:
from Horizon.System.Runtime import find

peer: BaseUnit = find("com.iris.kitchen.DisplayUnit")
peer^showBanner("Dinner is ready", durationSec=10)
ack: bool .= peer.^confirmDisplayed()

// Broadcast to all AlarmListener units across matching apps on the network:
AlarmListener.*^onSmokeDetected(zone="kitchen", severity=3)
```

---

## 11. Streamlined Floating Errors (`throw`, `catch`, `defer`)

Errors in Horizon **float up the call stack automatically** (compiler-deduced across functions and `.=` suspension points) with **no `try { }` wrapper indentation** and **no `Result<T>` signature clutter**:

1. **Throw an error:** `throw ValueError("Out of range")`
2. **Cleanup with `defer`:** Runs in LIFO order whenever the enclosing scope exits (via `return`, `goto`, `break`, or floating error).
3. **Inline 1-liner fallback (`expr catch fallback`):** Recovers immediately from a single expression.
4. **Scope-tail `catch`:** Any `fn`, method, `behavior`, HSM state block, or `do { ... }` sub-block can handle errors at the bottom of its block.
5. **Unit Fault Isolation:** An uncaught error inside a `unit`'s `behavior` logs the fault and terminates **only that unit**, leaving all other units running.

```horizon
fn parsePort(raw: string): int32 {
    if (raw.length == 0) {
        throw ValueError("Empty port string")
    }
    return 8080
}

unit NetClient {
    behavior {
        // 1. One-line inline fallback:
        ip: string .= PublicIP.whatIsMyIp() catch "127.0.0.1"

        // 2. Narrow `do` block with catch:
        port: int32 = 80
        do {
            port = parsePort("")
        } catch (e: ValueError) {
            IO.Console.log($"Using default port: {e.message}")
        }

        // 3. `defer` + scope-tail `catch` directly on the behavior/state block:
        connId: int32 = openSocket(ip, port)
        defer closeSocket(connId)

        reply: string .= sendPing(connId)
        IO.Console.log($"Reply: {reply}")

        catch (e: NetworkError) {
            IO.Console.log($"Connection failed: {e.message}")
        }
    }
}
```

> **Distributed RPC Errors:** `NetworkException` includes `BrokerUnavailableException` (message broker not running/reachable) and `TargetOfflineException` (including `NullTargetRPC`, when the broker is up but the target unit is offline or unreachable).

---

## 12. Data Parallelism: `parallel for`, `@gpu` & `@distributed`

### SMP Multi-Core Loops (`parallel for`)
`parallel for` partitions independent loop iterations across the runtime's `K` worker threads. The semantic analyzer enforces data independence at compile time (emitting a `HorizonSemanticError` on outer scalar mutations, mutating collection calls like `.append()`, loop-invariant array writes, conflicting write indices, or loop-carried array read/write dependencies such as `a[i] = a[i - 1] + 1`):

```horizon
positions: [Vec2] = [Vec2].alloc(10000)
velocities: [Vec2] = [Vec2].alloc(10000)

parallel for i: int32 in 0..10000 {
    positions[i] = Vec2(
        positions[i].x + velocities[i].x * 0.016,
        positions[i].y + velocities[i].y * 0.016
    )
}
```

### Phase 2 Compute Decorators (`@gpu` & `@distributed`)
Data-parallel loops over contiguous numeric slices and value `struct`s (with read-only captures and no heap/string/actor calls inside the body) can be decorated for hardware/cluster offload:

```horizon
// Offload to GPU compute shader (Vulkan/OpenCL in C++; WebGPU WGSL in WASM)
@gpu
parallel for i: int32 in 0..1000000 {
    c[i] = a[i] * b[i] + bias
}

// Partition across LAN `horizon_broker` nodes & gather output slices
@distributed
parallel for k: int32 in 0..256 {
    spectra[k] = heavySimulationStep(initialState, k)
}
```
