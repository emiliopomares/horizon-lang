import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import antlr4 from 'antlr4';
import HorizonLexer from '../src/parser/HorizonLexer.js';
import HorizonParser from '../src/parser/HorizonParser.js';
import { HorizonErrorListener } from '../src/compiler/errors.js';
import { ASTBuilder } from '../src/compiler/ASTBuilder.js';
import { SemanticAnalyzer } from '../src/compiler/SemanticAnalyzer.js';
import { preprocess } from '../src/compiler/preprocessor.js';

/**
 * Runs the Horizon compiler front-end (preprocess -> lex -> parse -> AST -> semantic analysis).
 * Returns `{ ok: true, ast }` on success or `{ ok: false, errors }` on syntax/semantic errors.
 */
function compileFrontEnd(source, filename = '<test>.hz') {
    const input = preprocess(source);
    const chars = new antlr4.InputStream(input);
    const lexer = new HorizonLexer(chars);
    const tokens = new antlr4.CommonTokenStream(lexer);
    const parser = new HorizonParser(tokens);

    const errorListener = new HorizonErrorListener(filename, input);
    lexer.removeErrorListeners();
    lexer.addErrorListener(errorListener);
    parser.removeErrorListeners();
    parser.addErrorListener(errorListener);

    const tree = parser.program();
    if (errorListener.hasErrors()) {
        return { ok: false, errors: errorListener.getErrors() };
    }

    const ast = new ASTBuilder().visit(tree);
    ast._sourceFile = filename;
    for (const stmt of ast.statements || []) {
        stmt._sourceFile = filename;
    }
    for (const clause of ast.catchClauses || []) {
        clause._sourceFile = filename;
    }

    const sources = new Map([[filename, input]]);
    try {
        new SemanticAnalyzer().analyze(ast, sources);
        return { ok: true, ast };
    } catch (err) {
        return { ok: false, errors: [err] };
    }
}

const negativeCategories = [
    {
        category: 'Category 1 — Syntax Errors',
        cases: [
            {
                name: 'Unclosed brace',
                expectedKind: 'HorizonSyntaxError',
                expectedPattern: /expecting|missing|mismatched|extraneous|<EOF>/i,
                source: `broken() {\n    x: int32 = 1\n`
            },
            {
                name: 'Missing operand in expression',
                expectedKind: 'HorizonSyntaxError',
                expectedPattern: /expecting|missing|mismatched|extraneous|no viable alternative/i,
                source: `x: int32 = 1 +\n`
            },
            {
                name: 'Invalid declaration syntax',
                expectedKind: 'HorizonSyntaxError',
                expectedPattern: /expecting|missing|mismatched|extraneous|no viable alternative/i,
                source: `x:: int32 = 1\n`
            }
        ]
    },
    {
        category: 'Category 2 — Declarations, Scope, Const & Types',
        cases: [
            {
                name: 'Undefined variable read',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Symbol 'ghost' is not defined/,
                source: `IO.Console.log(ghost)\n`
            },
            {
                name: 'Undefined variable assignment',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Symbol 'ghost' is not defined/,
                source: `ghost = 10\n`
            },
            {
                name: 'Undefined type in variable declaration',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Type 'GhostType' is not defined/,
                source: `x: GhostType = 1\n`
            },
            {
                name: 'Undefined type in function parameter',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Type 'GhostType' is not defined/,
                source: `f(a: GhostType) {\n    return\n}\n`
            },
            {
                name: 'Undefined return type',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Type 'GhostType' is not defined/,
                source: `f(): GhostType {\n    return 1\n}\n`
            },
            {
                name: 'Variable redeclaration in same scope',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Redeclaration of symbol 'x'/,
                source: `x: int32 = 1\nx: int32 = 2\n`
            },
            {
                name: 'Type mismatch on variable declaration',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Type mismatch: cannot assign 'string' to 'int32'/,
                source: `x: int32 = "hello"\n`
            },
            {
                name: 'Type mismatch on assignment',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Type mismatch: cannot assign 'string' to 'int32'/,
                source: `x: int32 = 1\nx = "hello"\n`
            },
            {
                name: 'Reassigning a const',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Cannot reassign constant 'X'/,
                source: `const X: int32 = 5\nX = 6\n`
            },
            {
                name: 'Return type mismatch',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Return type mismatch: cannot return 'string' from function returning 'int32'/,
                source: `f(): int32 {\n    return "oops"\n}\n`
            },
            {
                name: 'Numeric list method called on non-numeric list',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Numeric method 'sum' requires a numeric list/,
                source: `s: [string] = ["a", "b"]\nx: int32 = s.sum()\n`
            }
        ]
    },
    {
        category: 'Category 3 — Functions & Named Arguments',
        cases: [
            {
                name: 'Unknown named argument',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Unknown named argument 'nope'/,
                source: `f(a: int32, b: int32) {\n    return\n}\nf(nope=1)\n`
            },
            {
                name: 'Duplicate named/positional argument',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Duplicate argument for parameter 'a'/,
                source: `f(a: int32, b: int32) {\n    return\n}\nf(1, a=2)\n`
            },
            {
                name: 'Positional argument after named argument',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Positional arguments cannot follow named arguments/,
                source: `f(a: int32, b: int32) {\n    return\n}\nf(a=1, 2)\n`
            },
            {
                name: 'Too many arguments',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Too many arguments: expected at most 2, got 4/,
                source: `f(a: int32, b: int32) {\n    return\n}\nf(1, 2, 3, a=1)\n`
            },
            {
                name: 'Missing required argument',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Missing required argument for parameter 'a'/,
                source: `f(a: int32, b: int32 = 10) {\n    return\n}\nf()\n`
            }
        ]
    },
    {
        category: 'Category 4 — Classes, Units, Structs, Members & Modules',
        cases: [
            {
                name: 'Non-existent member on class',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Member 'missingField' does not exist on type 'Box'/,
                source: `class Box {\n    value: int32 = 1\n}\nobj: Box = new Box()\nx: int32 = obj.missingField\n`
            },
            {
                name: 'Non-existent member on unit',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Member 'missingField' does not exist on type 'Worker'/,
                source: `unit Worker {\n    value: int32 = 1\n}\nw: Worker = new Worker()\nx: int32 = w.missingField\n`
            },
            {
                name: 'Passive class with behavior block',
                expectedKind: 'HorizonSyntaxError',
                expectedPattern: /expecting|mismatched|extraneous|no viable alternative/i,
                source: `class BadClass {\n    behavior {\n        x: int32 = 1\n    }\n}\n`
            },
            {
                name: 'Passive class with + remote method',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Passive class 'BadRemote' cannot expose '\+' remote methods/,
                source: `class BadRemote {\n    +ping() {\n        return\n    }\n}\n`
            },
            {
                name: 'Instantiating singleton unit with new',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Cannot instantiate singleton unit 'Clock' with 'new'/,
                source: `singleton unit Clock {\n    ticks: int32 = 0\n}\nc: Clock = new Clock()\n`
            },
            {
                name: 'Duplicate field in struct',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Duplicate field 'x' in struct 'Point'/,
                source: `struct Point {\n    x: int32\n    x: int32\n}\n`
            },
            {
                name: 'Missing/unknown module import',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Module 'DoesNotExist' not found/,
                source: `from DoesNotExist import Foo\n`
            },
            {
                name: 'Non-void inherit method',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /'inherit' method 'compute' must return void/,
                source: `unit Child {\n    inherit compute(): int32 {\n        return 1\n    }\n}\n`
            },
            {
                name: 'Inherit field with non-class/unit type',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /'inherit' field 'x' requires a class or unit type/,
                source: `unit Child {\n    inherit x: int32\n}\n`
            }
        ]
    },
    {
        category: 'Category 5 — Composite Literal Coercion',
        cases: [
            {
                name: 'Unknown field in composite literal',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Unknown field 'z' in 'Vector2D'/,
                source: `struct Vector2D {\n    x: float32\n    y: float32\n}\nv: Vector2D = { x = 1, z = 2 }\n`
            },
            {
                name: 'Duplicate field in composite literal',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Duplicate field 'x' in 'Vector2D'/,
                source: `struct Vector2D {\n    x: float32\n    y: float32\n}\nv: Vector2D = { x = 1, x = 2 }\n`
            },
            {
                name: 'Too many positional initializers',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Too many initializers for 'Vector2D'/,
                source: `struct Vector2D {\n    x: float32\n    y: float32\n}\nv: Vector2D = { 1, 2, 3 }\n`
            },
            {
                name: 'Field type mismatch in composite literal',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Type mismatch for field 'x' in 'Vector2D': cannot assign 'string' to 'float32'/,
                source: `struct Vector2D {\n    x: float32\n    y: float32\n}\nv: Vector2D = { x = "bad", y = 2 }\n`
            },
            {
                name: 'Uncoerced composite literal without target type',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Cannot infer target type for composite literal/,
                source: `let v = { 1, 2 }\n`
            }
        ]
    },
    {
        category: 'Category 6 — Parallel Loop (@parallel / @gpu / @distributed) Diagnostics',
        cases: [
            {
                name: '@parallel cross-iteration array dependency',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Loop-carried data dependency on outer array 'arr'/,
                source: `arr: [int32] = [int32].alloc(10)\n@parallel for i in 1..10 {\n    arr[i] = arr[i - 1] + 1\n}\n`
            },
            {
                name: '@parallel(cores=0.5) cross-iteration array dependency',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Loop-carried data dependency on outer array 'arr'/,
                source: `arr: [int32] = [int32].alloc(10)\n@parallel(cores = 0.5) for i in 1..10 {\n    arr[i] = arr[i - 1] + 1\n}\n`
            },
            {
                name: '@parallel shared scalar mutation / reduction race',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Cannot mutate outer variable 'total' inside 'parallel for'/,
                source: `total: int32 = 0\n@parallel for i in 0..10 {\n    total = total + i\n}\n`
            },
            {
                name: '@parallel shared list .append() mutation',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Cannot call mutating method '\.append\(\)' on outer collection 'res'/,
                source: `res: [int32] = []\n@parallel for i in 0..10 {\n    res.append(i)\n}\n`
            },
            {
                name: '@parallel loop-invariant array index write',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Loop-invariant write to outer array 'arr\[0\]' inside 'parallel for'/,
                source: `arr: [int32] = [int32].alloc(10)\n@parallel for i in 0..10 {\n    arr[0] = i\n}\n`
            },
            {
                name: '@gpu with explicit core affinity [0:4] forbidden',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Explicit core affinity '\[\.\.\.\]' is not supported on '@gpu'/,
                source: `arr: [int32] = [int32].alloc(10)\n@gpu[0:4] for i in 0..10 {\n    arr[i] = i\n}\n`
            },
            {
                name: '@gpu combined with @parallel[0:4] affinity forbidden',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Explicit core affinity '\[\.\.\.\]' is not supported on '@gpu'/,
                source: `arr: [int32] = [int32].alloc(10)\n@gpu @parallel[0:4] for i in 0..10 {\n    arr[i] = i\n}\n`
            },
            {
                name: '@parallel float core fraction out of (0.0, 1.0]',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /float core fraction must be in \(0\.0, 1\.0\]/,
                source: `arr: [int32] = [int32].alloc(10)\n@parallel(cores = 1.5) for i in 0..10 {\n    arr[i] = i\n}\n`
            },
            {
                name: '@gpu float core fraction 0.0 rejected',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /float core fraction must be in \(0\.0, 1\.0\]/,
                source: `arr: [int32] = [int32].alloc(10)\n@gpu(cores = 0.0) for i in 0..10 {\n    arr[i] = i\n}\n`
            },
            {
                name: '@gpu for calling IO.Console.log',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /'@gpu' kernel does not allow/,
                source: `arr: [int32] = [int32].alloc(10)\n@gpu for i in 0..10 {\n    IO.Console.log(i)\n    arr[i] = i\n}\n`
            },
            {
                name: '@gpu function with non-numeric parameter type',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /'@gpu' function 'bad'/,
                source: `@gpu bad(s: string): int32 {\n    return 1\n}\n`
            },
            {
                name: '@distributed capturing non-serializable class instance',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /'dfor' loop cannot capture non-serializable variable/,
                source: `class Box {\n    val: int32 = 5\n}\nb: Box = new Box()\narr: [int32] = [int32].alloc(10)\n@distributed for i in 0..10 {\n    arr[i] = b.val + i\n}\n`
            }
        ]
    },
    {
        category: 'Category 7 — HSM States, Transitions, Hooks & Preconditions',
        cases: [
            {
                name: 'Invalid goto target state',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Goto target 'nonExistent' invalid/,
                source: `unit Bot {\n    behavior {\n        idle: {\n            goto nonExistent\n        }\n    }\n}\n`
            },
            {
                name: 'goto parent at root of behavior',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Goto target 'parent' invalid: Cannot use 'parent' at the root/,
                source: `unit Bot {\n    behavior {\n        idle: {\n        }\n        goto parent\n    }\n}\n`
            },
            {
                name: 'Invalid declarative transition target',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Transition target 'ghost' not found/,
                source: `unit Bot {\n    x: int32 = 0\n    behavior {\n        active: [x > 0 -> ghost] {\n            x = 1\n        }\n    }\n}\n`
            },
            {
                name: 'Unknown state hook',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Unknown state hook '\.onBogus\(\)'/,
                source: `unit Bot {\n    behavior {\n        active: {\n            x: int32 = 1\n        }\n        active.onBogus() {\n            y: int32 = 2\n        }\n    }\n}\n`
            },
            {
                name: 'Hook on non-existent state',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /State 'ghost' not found for '\.onEnter\(\)' hook/,
                source: `unit Bot {\n    behavior {\n        active: {\n            x: int32 = 1\n        }\n        ghost.onEnter() {\n            y: int32 = 2\n        }\n    }\n}\n`
            },
            {
                name: 'Precondition guard not evaluating to bool',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Precondition guard '\[\.\.\.\]' must be a boolean expression/,
                source: `f(x: int32) [x + 1] {\n    return\n}\n`
            },
            {
                name: 'Precondition guard containing async .=',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Precondition guard '\[\.\.\.\]' cannot contain async '\.=' expressions/,
                source: `helper(): Future<bool> {\n    return true\n}\nf() [.= helper()] {\n    return\n}\n`
            }
        ]
    },
    {
        category: 'Category 8 — Async & Exceptions',
        cases: [
            {
                name: 'Direct .get() on a Future',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Cannot call '\.get\(\)' on a Future/,
                source: `work(): Future<int32> {\n    return 42\n}\nf: Future<int32> = work()\nx: int32 = f.get()\n`
            },
            {
                name: 'Catching undefined exception type',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Exception type 'GhostError' is not defined/,
                source: `do {\n    x: int32 = 1\n} catch (e: GhostError) {\n    y: int32 = 2\n}\n`
            },
            {
                name: 'Non-integer core affinity slice bound',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Core affinity slice start must be an integer type/,
                source: `arr: [int32] = [int32].alloc(10)\n@parallel["a":2] for i: int32 in 0..10 {\n    arr[i] = i\n}\n`
            },
            {
                name: 'Ambiguous pipe connection on multi-inlet unit',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Ambiguous connection target.*multiple inlets/,
                source: `unit Src {\n    output: outlet int32\n}\nunit DualGate {\n    inA: inlet int32\n    inB: inlet int32\n    output: outlet int32\n}\ns: Src = new Src()\ng: DualGate = new DualGate()\ns -> g\n`
            },
            {
                name: 'Match guard not evaluating to bool',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Match guard must evaluate to 'bool'/,
                source: `x: int32 = 5\nmatch (x) {\n    n if n + 1 => x = 0\n    _ => x = 1\n}\n`
            },
            {
                name: 'Match type pattern with undefined type',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /Type 'GhostType' is not defined/,
                source: `x: int32 = 5\nmatch (x) {\n    g: GhostType => x = 0\n    _ => x = 1\n}\n`
            },
            {
                name: 'Generic bound violation on class/unit instantiation',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /does not satisfy generic bound 'T: Entity'/,
                source: `class Entity {\n    id: int32 = 0\n}\nclass Repo<T: Entity> {\n    count: int32 = 0\n}\nr: Repo<int32> = new Repo<int32>()\n`
            },
            {
                name: 'Generic bound violation on inferred function call',
                expectedKind: 'HorizonSemanticError',
                expectedPattern: /does not satisfy generic bound 'T: Numeric'/,
                source: `doubleVal<T: Numeric>(x: T): T {\n    return x\n}\ns: string = doubleVal("oops")\n`
            }
        ]
    }
];

const positiveCases = [
    {
        name: 'Safe @parallel writing disjoint arr[i] = i * 2 + cores options',
        source: `arr: [int32] = [int32].alloc(10)\n@parallel for i in 0..10 {\n    arr[i] = i * 2\n}\n@parallel(cores = 0.5) for i in 0..10 {\n    arr[i] = i * 3\n}\n@parallel(cores = 2) for i in 0..10 {\n    arr[i] = i * 4\n}\n@gpu(cores = 0.5) for i in 0..10 {\n    arr[i] = i * 5\n}\n`
    },
    {
        name: 'Valid @parallel with slice and list core affinity',
        source: `arr: [int32] = [int32].alloc(10)\n@parallel[:] for i: int32 in 0..10 {\n    arr[i] = i\n}\n@parallel[0:2] for i: int32 in 0..10 {\n    arr[i] = i * 2\n}\n@parallel[0, 1] for i: int32 in 0..10 {\n    arr[i] = i * 3\n}\n`
    },
    {
        name: 'Valid cfor + afterUpdate + nested aggregate coercion + valid bool precondition',
        source: `struct Vec2 {\n    x: float32\n    y: float32\n}\nstruct Box {\n    pos: Vec2\n    size: Vec2\n}\nclampPositive(x: int32): int32 [x >= 0] {\n    return x\n}\nunit Worker {\n    box: Box = { pos = { x = 1.0, y = 2.0 }, size = { 3.0, 4.0 } }\n    behavior {\n        idle: {\n            v: int32 = clampPositive(5)\n        }\n        idle.afterUpdate(s: State) {\n            cfor i in 0..3 {\n                stepVal: int32 = i + 1\n            }\n        }\n    }\n}\n`
    },
    {
        name: 'Valid chained piping (B.inA -> C, B.inA : outB -> C, [inlet T] auto-append)',
        source: `unit Src {\n    output: outlet float32\n}\nunit DualNode {\n    inA: inlet float32\n    inB: inlet float32\n    outA: outlet float32\n    outB: outlet float32\n}\nunit SingleOutGate {\n    inA: inlet float32\n    inB: inlet float32\n    output: outlet float32\n}\nunit Mixer {\n    inputs: [inlet float32] = []\n    output: outlet float32\n}\nunit Sink {\n    input: inlet float32\n}\na: Src = new Src()\nb: DualNode = new DualNode()\ng: SingleOutGate = new SingleOutGate()\nm: Mixer = new Mixer()\ns: Sink = new Sink()\na -> b.inA : outB -> g.inA -> m -> s\na -> b.inB\na -> g.inB\na -> m\n`
    },
    {
        name: 'Valid Scala-style match (statement, expression, OR, ranges, guards, bindings & type patterns)',
        source: `class Shape {\n    id: int32 = 0\n}\nclass Circle : Shape {\n    r: float32 = 5.0\n}\nclassify(x: int32): string {\n    return match (x) {\n        0 => "zero"\n        1 | 2 | 3 => "small"\n        4..10 => "mid"\n        10..=20 => "high"\n        n if n > 100 => "huge"\n        _ => "other"\n    }\n}\ncheckShape(s: Shape): int32 {\n    return match (s) {\n        c: Circle if c.r > 0.0 => 1\n        _ => 0\n    }\n}\n`
    },
    {
        name: 'Valid Generics <T: Bound>, type-argument inference & generic unit',
        source: `class Entity {\n    id: int32 = 0\n}\nclass Player : Entity {\n    hp: int32 = 100\n}\nclass Repo<T: Entity> {\n    count: int32 = 0\n}\nidentity<T>(x: T): T {\n    return x\n}\nunit FanOut2<T> {\n    input: inlet T\n    out0: outlet T\n    out1: outlet T\n}\nr: Repo<Player> = new Repo<Player>()\na: int32 = identity(42)\nb: string = identity("horizon")\nf: FanOut2<bool> = new FanOut2<bool>()\n`
    }
];

/**
 * Validates that a negative compilation result matches the expected error kind,
 * message pattern, source line, and pretty-printed caret diagnostic.
 */
function assertNegativeResult(res, { expectedKind, expectedPattern }) {
    if (res.ok !== false) {
        return 'Expected compilation to fail, but it succeeded';
    }
    if (!Array.isArray(res.errors) || res.errors.length === 0) {
        return 'Expected at least one error object';
    }
    const err = res.errors[0];
    if (!err || err.name !== expectedKind) {
        return `Expected error.name === '${expectedKind}', got '${err?.name}' (${err?.message})`;
    }
    if (expectedPattern && !expectedPattern.test(err.message)) {
        return `Error message '${err.message}' did not match ${expectedPattern}`;
    }
    if (err.line == null || err.line < 1) {
        return `Expected error.line >= 1, got ${err.line}`;
    }
    if (typeof err.prettyPrint !== 'function') {
        return 'Expected error.prettyPrint() method';
    }
    const pretty = err.prettyPrint();
    if (!pretty.includes('^')) {
        return `Expected prettyPrint() to include '^', got:\n${pretty}`;
    }
    return null;
}

/**
 * Validates that a fixture file fails with either HorizonSyntaxError or HorizonSemanticError
 * and produces a valid line number and caret diagnostic.
 */
function assertFixtureFailure(res) {
    if (res.ok !== false) {
        return 'Expected fixture to fail compilation, but it succeeded';
    }
    const err = res.errors?.[0];
    if (!err || (err.name !== 'HorizonSyntaxError' && err.name !== 'HorizonSemanticError')) {
        return `Expected HorizonSyntaxError or HorizonSemanticError, got '${err?.name}' (${err?.message})`;
    }
    if (err.line == null || err.line < 1) {
        return `Expected error.line >= 1, got ${err.line}`;
    }
    const pretty = typeof err.prettyPrint === 'function' ? err.prettyPrint() : '';
    if (!pretty.includes('^')) {
        return `Expected prettyPrint() to include '^', got:\n${pretty}`;
    }
    return null;
}

function runSuite() {
    let passed = 0;
    let total = 0;

    const record = (name, failureMsg) => {
        total++;
        if (failureMsg) {
            console.log(`  [FAIL] ${name}`);
            console.log(`         ${failureMsg}`);
        } else {
            passed++;
            console.log(`  [PASS] ${name}`);
        }
    };

    for (const group of negativeCategories) {
        console.log(`\n=== ${group.category} ===`);
        for (const tc of group.cases) {
            const res = compileFrontEnd(tc.source);
            const failure = assertNegativeResult(res, tc);
            record(tc.name, failure);
        }
    }

    console.log('\n=== Positive Sanity Checks ===');
    for (const tc of positiveCases) {
        const res = compileFrontEnd(tc.source);
        const failure = res.ok
            ? null
            : `Expected compilation to succeed, got ${res.errors?.[0]?.name}: ${res.errors?.[0]?.message}`;
        record(tc.name, failure);
    }

    console.log('\n=== Existing Error Fixtures (tests/fixtures/errors/) ===');
    const __filename = fileURLToPath(import.meta.url);
    const __dirname = path.dirname(__filename);
    const fixturesDir = path.join(__dirname, 'fixtures', 'errors');

    if (!fs.existsSync(fixturesDir)) {
        record('Fixtures directory exists', `Missing directory: ${fixturesDir}`);
    } else {
        const fixtureFiles = fs.readdirSync(fixturesDir)
            .filter(f => f.endsWith('.hz'))
            .sort();

        if (fixtureFiles.length === 0) {
            record('Error fixtures present', `No .hz files found in ${fixturesDir}`);
        } else {
            for (const file of fixtureFiles) {
                const fullPath = path.join(fixturesDir, file);
                const source = fs.readFileSync(fullPath, 'utf8');
                const res = compileFrontEnd(source, fullPath);
                record(`fixture: ${file}`, assertFixtureFailure(res));
            }
        }
    }

    console.log(`\nPassed: ${passed} / ${total}`);
    if (passed !== total) {
        process.exit(1);
    }
}

runSuite();
