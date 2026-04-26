# 🌅 Horizon Language

**A modern, parallel-first programming language with active objects and event-native design.**

Horizon combines the familiarity of C-family syntax with built-in support for state machines, event channels, and automatic parallelism — making distributed and concurrent programming a natural part of the language, not a library afterthought.

## Quick Start

```bash
# Install dependencies
npm install

# Run a Horizon program (interpreter)
npx hzc run examples/hello.hz

# Transpile to C++
npx hzc build examples/hello.hz -o hello.cpp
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
