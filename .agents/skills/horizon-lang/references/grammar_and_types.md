# Horizon Grammar, Types, Functions & Error Model Reference

## 1. Formal Grammar Summary (EBNF — Horizon v0.2)

```ebnf
program         ::= metaBlock? (moduleDecl | importStmt | topStmt)* EOF

metaBlock       ::= '#' 'meta' '=' '{' metaEntry (',' metaEntry)* '}'
metaEntry       ::= IDENT '=' literalOrList
moduleDecl      ::= 'module' qualifiedName
importStmt      ::= 'from' qualifiedName 'import' importItem (',' importItem)*
importItem      ::= IDENT ('as' IDENT)?

topStmt         ::= fnDecl | structDecl | classDecl | interfaceDecl | unitDecl | statement

declaration     ::= 'const'? IDENT ':' type (('=' | '.=') expression)?
                  | '(' param (',' param)+ ')' ('=' | '.=') expression

fnDecl          ::= 'fn' IDENT '(' paramList? ')' (':' type)? ('[' expression ']')? blockWithCatch
paramList       ::= param (',' param)*
param           ::= IDENT ':' type ('=' expression)?

structDecl      ::= 'struct' IDENT genericParams? '{' fieldDecl* '}'
classDecl       ::= 'class' IDENT genericParams? (':' typeList)? '{' classElement* '}'
classElement    ::= fieldDecl | constructorDecl | methodDecl
interfaceDecl   ::= 'interface' IDENT '{' ('+'? IDENT '(' paramList? ')' (':' type)?)* '}'
unitDecl        ::= 'singleton'? 'unit' IDENT genericParams? (':' typeList)? '{' unitElement* '}'
unitElement     ::= fieldDecl | onUpdateBinding | constructorDecl | methodDecl | behaviorDecl

methodDecl      ::= ('+' | '-')? 'override'? IDENT '(' paramList? ')' (':' type)? ('[' expression ']')? blockWithCatch
constructorDecl ::= 'constructor' '(' paramList? ')' ('[' expression ']')? blockWithCatch

behaviorDecl    ::= 'behavior' (':' ('exclusive' | 'parallel'))? '{' behaviorItem* catchClause* '}'
behaviorItem    ::= stateBlock | entryBlock | exitBlock | statement
stateBlock      ::= IDENT ':' ('exclusive' | 'parallel')? '{' behaviorItem* catchClause* '}'
entryBlock      ::= 'entry' block
exitBlock       ::= 'exit' block

statement       ::= declaration
                  | assignment
                  | '.=' expression
                  | 'defer' (statement | block)
                  | 'throw' expression
                  | 'do' blockWithCatch
                  | 'return' expression?
                  | 'goto' qualifiedName
                  | expression '?' 'goto' qualifiedName
                  | 'if' '(' expression ')' block ('else' (ifStmt | block))?
                  | 'while' '(' expression ')' block
                  | 'loop' block
                  | decorator* 'parallel'? 'for' forHeader block
                  | 'break' | 'continue'
                  | expression '->' expression
                  | expression '^' IDENT '(' argList? ')'
                  | IDENT '.' '*' '^' IDENT '(' argList? ')'
                  | expression

decorator       ::= '@' IDENT ('(' argList? ')')?
forHeader       ::= IDENT ':' type 'in' expression ('..' | '..=') expression
                  | IDENT ':' type 'in' expression
                  | '(' (declaration | assignment)? ';' expression? ';' (assignment | expression)? ')'

blockWithCatch  ::= '{' statement* catchClause* '}'
catchClause     ::= 'catch' '(' IDENT ':' type ')' block

type            ::= primitiveType
                  | '[' type ']'
                  | '{' type ':' type '}'
                  | 'inlet' type
                  | 'outlet' type
                  | 'Future' '<' type '>'
                  | 'function' '<' typeList? '>' ('->' type)?
                  | qualifiedName ('<' typeList '>')?
```

---

## 2. Operator Precedence (Highest to Lowest)

| Prec | Operators | Associativity | Notes |
|---|---|---|---|
| 1 | `()` `[]` `[a:b:c]` `.` | Left | Calls, indexing, Python slices, member access |
| 2 | `.^` | Left | Remote/actor RPC request (`target.^method(args)`) |
| 3 | `++` `--` | Postfix | Integer increment/decrement |
| 4 | `-` `!` | Right (Unary) | Arithmetic negation, boolean NOT |
| 5 | `*` `/` `%` | Left | Multiplicative |
| 6 | `+` `-` | Left | Additive & string concatenation |
| 7 | `..` `..=` | Non-assoc | Exclusive and inclusive integer ranges |
| 8 | `<` `<=` `>` `>=` | Left | Relational comparisons |
| 9 | `==` `!=` | Left | Value equality |
| 10 | `&&` | Left | Boolean AND — **or Future Join-All** when operands are `Future<T>` |
| 11 | `\|\|` | Left | Boolean OR — **or Future Race-Any** when operands are `Future<T>` |
| 12 | `catch` | Left | Inline expression fallback (`expr catch fallbackExpr`) |
| 13 | `=` `+=` `-=` `*=` `/=` `.=` | Right | Assignment & deduced async await-assign (`.=`) |

---

## 3. Type System Rules

1. **No Implicit Narrowing or Untyped Variables:**
   - Every local variable, parameter, struct field, and unit field declares an explicit type (`x: int32 = 0`).
   - Numeric widening (`int32` $\rightarrow$ `int64`, `float32` $\rightarrow$ `float64`) is safe; narrowing requires explicit conversion.
2. **Composable Port Types (`inlet T` / `outlet T`):**
   - `inlet` and `outlet` are unary type constructors:
     - `inlet [float32]` = single port carrying a `[float32]` list.
     - `[inlet float32]` = dynamic/preallocated list of `float32` ports (`new inlet float32()`).
3. **Value `struct` vs Reference `unit`:**
   - `struct`: Copied by value (or passed by const-ref/pointer transparently in C++/WASM without actor overhead). Constructed via `StructName(args)`. Allowed in `@gpu` and `@distributed` kernels (when containing only numeric/nested-struct fields).
   - `unit`: Heap-allocated actor handle managed on a per-core event loop. Constructed via `new UnitName(args)`. Nullable (`u: MyUnit = null`).

---

## 4. Named & Default Arguments Resolution

In `SemanticAnalyzer`:
1. Positional arguments must precede named arguments (`argName=expr`) at any call site.
2. Every named argument is matched against the target `fn`, method, `constructor`, or `struct` parameter list; unknown or duplicate parameter names produce a `SemanticError`.
3. Omitted trailing parameters with default expressions have their default AST expressions injected at compile time so both `CppEmitter` and `WasmEmitter` receive a canonical positional argument vector.

---

## 5. Compiler-Deduced Floating Error Model

1. **Call-Graph `canThrow` Deduction:**
   - Any function/method/state containing `throw Expr`, integer division/modulo (unless proven non-zero), `.^` RPC, or calling another `canThrow` function without catching all errors is marked `canThrow = true` via fixed-point call-graph propagation.
2. **Zero-Cost Lowering (C++ & WASM):**
   - Rather than relying on C++ RTTI `dynamic_cast` or requiring WASM Exception Handling extensions, coroutine/function frames check the active fiber/thread error slot after `canThrow` calls:
     - Runs active `defer` statements in LIFO order.
     - Matches against scope-tail `catch (e: ErrorType)` clauses in declaration order (supporting `Exception` base hierarchy matching).
     - If uncaught at the root of a `unit`'s `behavior`, logs the fault and invokes `this.kill()` (unit fault isolation).
