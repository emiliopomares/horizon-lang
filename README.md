# 🌅 Horizon Language

**A modern, parallel-first programming language with active objects and event-native design.**

Horizon combines the familiarity of C-family syntax with built-in support for state machines, event channels, and automatic parallelism — making distributed and concurrent programming a natural part of the language, not a library afterthought.

## Quick Start

### 🐧 Linux Setup

```bash
# Install dependencies and bootstrap SDKs/models
npm install
make setup

# Transpile and compile a Horizon program to a native binary
hc -c tests/fixtures/sprite_test.hz
./out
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
   make setup
   ```
   *This automatically configures Python, downloads the macOS Universal2 ONNX Runtime C++ SDK, and fetches the required ML models!*

3. **Compile & Run**:
   Ensure XQuartz is launched, then compile and run your Horizon scripts:
   ```bash
   hc -c tests/fixtures/sprite_test.hz
   ./out
   ```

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

## License

MIT
