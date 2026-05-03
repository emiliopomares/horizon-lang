# Agent Instructions — Horizon Language Project

## Project Overview

This is the **horizon-lang** project: a new programming language built with ANTLR4.
The toolchain runs on **Node.js** and targets:
1. **C++ transpiler** — generates C++17 source code
2. **Node.js interpreter** — tree-walking interpreter

## Architecture

```
horizon-lang-claude/
├── grammar/                    # ANTLR4 grammar files
│   ├── HorizonLexer.g4         # Lexer grammar (tokens)
│   └── HorizonParser.g4        # Parser grammar (rules)
├── src/
│   ├── index.js                # CLI entry point (hzc command)
│   ├── compiler/
│   │   ├── ast.js              # AST node type definitions
│   │   ├── ASTBuilder.js       # ANTLR visitor → AST conversion
│   │   └── errors.js           # Compilation error types
│   ├── targets/
│   │   ├── cpp/
│   │   │   └── CppEmitter.js   # AST → C++ source code
│   │   └── node/
│   │       └── NodeInterpreter.js  # AST → direct execution
│   └── runtime/
│       ├── cpp/                # C++ runtime headers/sources
│       │   └── horizon_rt.h
│       └── node/               # Node.js runtime support
│           └── prelude.js      # Built-in modules (console, etc.)
├── tests/
│   ├── fixtures/               # .hz test source files
│   ├── grammar/                # Grammar-level parse tests
│   ├── ast/                    # AST construction tests
│   ├── cpp/                    # C++ transpiler output tests
│   └── node/                   # Interpreter behavior tests
├── examples/                   # Example .hz programs
├── SPEC.md                     # Language specification
├── AGENT.md                    # This file
└── package.json
```

## Key Conventions

### Grammar
- Lexer and parser grammars are **separate files** (`HorizonLexer.g4`, `HorizonParser.g4`).
- The parser uses `tokenVocab = HorizonLexer` to reference lexer tokens.
- **Label all parser rule alternatives** with `# LabelName` for clean visitor generation.
- Use `fragment` rules in the lexer for reusable character classes.
- Newlines are significant (statement terminators) — the lexer emits `NEWLINE` tokens.
- The lexer handles `NEWLINE`, `WS` (skip), and line continuation (`\` before newline).

### AST
- The ANTLR parse tree is **not** used directly by backends.
- `ASTBuilder.js` (an ANTLR visitor) converts the parse tree into a clean, backend-agnostic AST.
- AST nodes are plain JavaScript objects with a `type` field (discriminated union pattern).
- Example: `{ type: 'VariableDeclaration', name: 'x', varType: 'int', value: {...}, mutable: false }`

### Targets
- Each target (C++, Node.js) receives the same AST and produces output independently.
- **CppEmitter**: walks the AST and produces a `.cpp` string.
- **NodeInterpreter**: walks the AST and executes directly in Node.js.

### Testing
- Use **Jest** for testing.
- Fixture-based: `.hz` files in `tests/fixtures/` are parsed and checked.
- Test naming: `<feature>.test.js` (e.g., `variables.test.js`, `imports.test.js`).
- Each feature must have tests for: parsing, AST shape, C++ output, and interpreter behavior.

### Implicit Modules
- The `console` module is always available without import.
- `console.log(...)` maps to `printf(...)` in C++ and `console.log(...)` in Node.js.
- Implicit modules are registered in `src/runtime/node/prelude.js` and handled specially by `CppEmitter`.

### Error Handling
- Syntax errors should report **line number**, **column**, and a human-readable message.
- Use ANTLR's error listener mechanism, overriding the default to collect errors.

## Handling User-Provided Example Files

> **Critical Requirement**: Never blindly accept user-provided `.hz` example files as ground truth.

When the user provides a new example file that should compile and run:

1. **Review it against the current spec and grammar** — check every statement for consistency with existing language semantics.
2. **Flag anything that contradicts the established framework** — for example:
   - A declaration like `s = new Sleeper()` when the language requires typed declarations (`s:Sleeper = new Sleeper()`). Accepting the former would unintentionally imply auto-typed variables (like `auto` in C++).
   - Missing keywords, wrong operator usage, or syntax that doesn't match `SPEC.md` / the ANTLR grammar.
3. **Ask the user for clarification** before implementing anything that looks like it could be an unintended omission or typo rather than a deliberate language change.
4. **Do not assume a new language feature** from example code alone — if the example seems to introduce new syntax or semantics, confirm with the user whether this is intentional before updating the grammar, AST, or emitters.

The goal is to catch mistakes early rather than encoding them into the language spec and toolchain.

## Development Workflow

1. **Grammar changes** → run the internal Java runtime to regenerate the parser.
   ```bash
   ./.tools/java/bin/java -jar node_modules/antlr4ng-cli/antlr4-4.13.2-SNAPSHOT-complete.jar -Dlanguage=JavaScript -o src/parser grammar/HorizonLexer.g4
   ./.tools/java/bin/java -jar node_modules/antlr4ng-cli/antlr4-4.13.2-SNAPSHOT-complete.jar -Dlanguage=JavaScript -visitor -no-listener -lib src/parser -o src/parser grammar/HorizonParser.g4
   mv src/parser/grammar/*.js src/parser/
   ```
2. **Test** → run `npm test` to validate all features.
3. **Try a .hz file** → run `node src/index.js build examples/hello.hz` (C++ transpiler).

## Tooling
- **Java Runtime**: A portable Java 21 JRE is installed in `./.tools/java/` for ANTLR generation.
- **ANTLR**: Uses `antlr4ng-cli` JAR for generating JavaScript parser/lexer.

## Phase 1 Focus

The implementation covers:
1. **Variable declarations** — `let`, `let mut`, `const` with type annotations.
2. **Assignments** — `=`, `+=`, `-=`, etc.
3. **Expressions** — arithmetic, string concatenation, comparisons, boolean logic.
4. **Modules & imports** — `module`, `import`, `import { x } from y`.
5. **Units (Active Objects)** — `unit Name { ... }` with `behavior` and `constructor`.
6. **Concurrency** — `exclusive` and `parallel` behaviors running in background threads.
7. **Templates (Generics)** — `unit MySwitch<T> { ... }` mapping to native C++ templates.
8. **Flow Control** — `if/else if/else`, `while`, `for`, `loop`, `break`, `continue`.
9. **Collections** — Lists `[T]` and Dictionaries `{K, V}` with Python-style syntax.
10. **Inlets & Outlets** — Node-based reactive dataflow (`inlet`, `outlet`, `<-`, `->`, `.onUpdate`). Supports both Push and Lazy Pull models.
11. **Top-level statements** — code outside functions executes directly.

## Adding a New Feature (Checklist)

1. Update `SPEC.md` with the feature's syntax and semantics.
2. Add/modify lexer tokens in `HorizonLexer.g4`.
3. Add/modify parser rules in `HorizonParser.g4`.
4. Regenerate parser: `npm run antlr`.
5. Define new AST node types in `src/compiler/ast.js`.
6. Update `ASTBuilder.js` to produce the new nodes.
7. Update `CppEmitter.js` to emit C++ for the new nodes.
8. Update `NodeInterpreter.js` to execute the new nodes.
9. Write `.hz` fixture files in `tests/fixtures/`.
10. Write tests covering grammar, AST, C++ output, and interpreter.
11. Get human approval.

## Typed Variable Declarations

The language now **requires** explicit type annotations for variable bindings. The syntax is:

```horizon
identifier:Type = new Type()
```

* `identifier` – the variable name.
* `Type` – the unit or primitive type.
* `new` – mandatory keyword to construct a unit instance.

**Old form (no longer supported)**
```
r1 = Runner()
```

**New supported form**
```
r1:Runner = new Runner()
```

All existing fixtures and examples should be updated accordingly.

### Event Broadcasting Enhancements

* The `.*^` operator sends an event to **all** instances of a unit across the network.
* Future extensions may include an optional `EventInfo` parameter to capture the origin of the event.

---
