# Horizon Language Specification

**Version:** 0.1.0-draft
**Status:** Work in Progress
**File Extension:** `.hz`

---

## 1. Overview

Horizon is a modern, compiled/interpreted programming language designed for **parallelism, distribution, and event-driven programming** out of the box. It draws syntactic familiarity from C/C++/Java while introducing compact, idiomatic constructs for active objects, state machines, and inter-instance communication.

### 1.1 Design Principles

1. **Familiar syntax** — Minimal divergence from C-family languages to encourage adoption.
2. **Compact idioms** — Differential features should feel natural and concise, not bolted-on.
3. **Active by default** — Units (active classes) are driven by built-in state machines.
4. **Intrinsic parallelism** — The runtime distributes work across cores (SMP) and network replicas automatically.
5. **Event-native** — Publish/subscribe channels and event routing are first-class language constructs.
6. **Future-proof** — Annotation/decorator hooks reserved for GPU execution, custom backends, etc.
7. **Scripting-friendly** — Top-level statements execute directly, like Python.

---

## 2. Lexical Structure

### 2.1 Encoding
- Source files are UTF-8.

### 2.2 Line Termination
- Horizon is a **semicolon-less** language.
- Newlines act as statement terminators.
- Statements can span multiple lines using a trailing `\` or when inside grouping tokens (`()`, `[]`, `{}`).

### 2.3 Comments
```
// Single-line comment

/* 
   Multi-line comment 
*/
```

### 2.4 Identifiers
- Standard C-family rules: `[a-zA-Z_][a-zA-Z0-9_]*`

### 2.5 Keywords (initial set)
```
let, const, mut, fn, return, if, else, for, while, break, continue,
unit, state, on, emit, channel, subscribe, publish,
import, from, as, module,
class, struct, enum, match,
true, false, null,
int, float, string, bool, void, auto
```

---

## 3. Type System

### 3.1 Type Annotation Syntax
Types follow the identifier, separated by a colon (Pascal/TypeScript style):

```horizon
x: int
name: string
items: List<int>
```

### 3.2 Primitive Types
| Type     | Description                  |
|----------|------------------------------|
| `int32`  | 32-bit signed integer        |
| `float32`| 32-bit floating point        |
| `string` | UTF-8 string                 |
| `bool`   | Boolean (`true` / `false`)   |
| `void`   | No value                     |
| `Future<T>`| Asynchronous handle        |
| `auto`   | Inferred type                |

### 3.3 Variable Declaration
```horizon
// Explicit type
a:int32 = 42
delay:float32 = 2.0

// Type inferred
name = "horizon"
w = WatchDog()

// Constant (compile-time)
const MAX_SIZE: int32 = 1024
```

### 3.4 Assignment
```horizon
counter = counter + 1
counter += 1
```

---

### 3.5 String Interpolation
Horizon supports string interpolation using the `$"..."` syntax. Expressions can be embedded inside `{}`.

```horizon
a:int32 = 42
console.log($"My random integer is {a}")
```

---

## 4. Functions & Methods

```horizon
fn add(a: int32, b: int32): int32 {
    return a + b
}

// Inside a unit, fn keyword is not needed
unit TestUnit {
    willGiveANumber():int32 {
        await Async.delay(5.0)
        return Random.Uniform(from=0, to=10)
    }
}

// Named arguments are supported in calls
let r:float32 = Random.Uniform(from=10.0, to=20.0)
```

---

## 5. Top-Level Statements (Script Mode)

Like Python, code can exist outside any function or class:

```horizon
x: int32 = 10
y: int32 = 20
console.log($"Sum: {x + y}")
```

This executes directly when the file is run.

---

## 6. Modules and Imports

### 6.1 Explicit Modules
```horizon
module math

fn square(x: int32): int32 {
    return x * x
}
```

### 6.2 Imports
```horizon
from math import square
from Horizon.System import IO
from Horizon.System import Async
```

### 6.3 Implicit Modules
Certain modules are available without explicit import. These are part of the **standard prelude**:

| Module    | Provides                       | C++ maps to        |
|-----------|--------------------------------|---------------------|
| `console` | `console.log()`, `console.err()` | `printf` / `fprintf` |
| `system`  | `system.exit()`, env access    | `exit()`, `getenv`  |

```horizon
// No import needed
console.log("Hello, World!")
```

---

## 7. Asynchronous Programming

Horizon provides built-in support for asynchronous operations using Futures and `await`.

### 7.1 Awaiting Futures
```horizon
delay:float32 = 2.0
// Standard await
await Async.delay(delay)

// Await multiple futures in parallel
a:Future<void> = Async.delay(delay)
b:Future<void> = Async.delay(delay*2)
await {a
       b}
```

### 7.2 Await Shorthand
The `.=` operator provides a shorthand for declaring a variable, calling an async function, and awaiting its result.

```horizon
e:int32 .= willGiveNumber() // equivalent to e:int32 = await willGiveNumber()
```

---

## 8. Units (Active Classes)

> **Planned — not in Phase 1**

A `unit` is a class with a built-in state machine. Instantiation immediately activates the unit.

```horizon
unit TrafficLight {
    state green {
        on timer(30) -> yellow
    }
    state yellow {
        on timer(5) -> red
    }
    state red {
        on timer(30) -> green
    }
}

let light = TrafficLight()  // starts in first declared state
```

---

## 8. Events and Channels

> **Planned — not in Phase 1**

```horizon
channel TemperatureReading: float

unit Sensor {
    state running {
        on tick(1000) {
            let temp = readSensor()
            emit TemperatureReading(temp)
        }
    }
}

unit Display {
    subscribe TemperatureReading

    on TemperatureReading(value: float) {
        console.log("Temp: " + value)
    }
}
```

---

## 9. Parallelism

> **Planned — not in Phase 1**

```horizon
// Automatic SMP parallelization for eligible loops
@parallel
for i in 0..1000000 {
    results[i] = compute(data[i])
}

// Future: GPU annotation
@gpu
for i in 0..1000000 {
    results[i] = compute(data[i])
}
```

---

## 10. Targets

### 10.1 C++ Transpiler
- Generates standalone C++17 code.
- Links against the Horizon C++ runtime library.
- Compiles with any standard C++ compiler (g++, clang++, MSVC).

### 10.2 Node.js Interpreter
- Tree-walking interpreter running on Node.js.
- Uses the Horizon Node.js runtime for parallelism (worker threads) and events.

---

## 11. File Structure

```
program.hz          — Single-file program
project/
  main.hz           — Entry point
  math.hz           — Module "math"
  utils/
    strings.hz      — Module "utils.strings"
```

---

## Appendix A: Operator Precedence

| Precedence | Operator                | Associativity |
|------------|-------------------------|---------------|
| 1 (highest)| `()` `[]` `.`           | Left          |
| 2          | `!` `-` (unary)         | Right         |
| 3          | `*` `/` `%`             | Left          |
| 4          | `+` `-`                 | Left          |
| 5          | `<` `<=` `>` `>=`       | Left          |
| 6          | `==` `!=`               | Left          |
| 7          | `&&`                    | Left          |
| 8          | `\|\|`                  | Left          |
| 9 (lowest) | `=` `+=` `-=` `*=` `/=`| Right         |

---

## Appendix B: Grammar Railroad Notation (Summary)

```
program        → (statement NEWLINE)* EOF
statement      → declaration | assignment | expression | importStmt | moduleDecl
declaration    → 'let' 'mut'? IDENT (':' type)? '=' expression
                | 'const' IDENT (':' type)? '=' expression
assignment     → qualifiedName assignOp expression
expression     → ... (standard C-like expression grammar)
importStmt     → 'import' IDENT
                | 'import' '{' IDENT (',' IDENT)* '}' 'from' IDENT
moduleDecl     → 'module' IDENT
type           → 'int' | 'float' | 'string' | 'bool' | 'void' | 'auto' | IDENT ('<' type (',' type)* '>')?
qualifiedName  → IDENT ('.' IDENT)*
```

---

## 12. Distributed Local Development & Testing Environment

To support multi-node testing and distributed relay/signaling verification, the development environment consists of two reachable computers in the local network:

1. **Primary Host (carla-pineapple)**:
   * **Host IP**: `192.168.1.140`
   * **Default User**: `carla-pineapple`
   * **Workspace Directory**: `/home/carla-pineapple/code/`

2. **Secondary Host (Catherina)**:
   * **Host IP**: `192.168.1.144`
   * **Default User**: `catherina`
   * **Workspace Directory**: `/home/catherina/code/`
   * **Network Access**: Accessible via SSH: `ssh catherina@192.168.1.144` (configured with passwordless access)

### Multi-Host Guidelines for Agents & Developers
* **Code Synchronization**: Both hosts contain the same set of `iris` repositories. Ensure that any code changes, configuration updates, or spec modifications are mirrored to the secondary host when validating distributed features.
* **Testing Scenarios**:
  * Run the backend (e.g., in `iris-infra`) on one host, and the client application or mock runtime on the other.
  * Validate WebRTC signaling and media transmission between the two hosts using their respective local IP addresses rather than loopback (`localhost`).

