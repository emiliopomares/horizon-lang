/**
 * Lowspec profile validator.
 *
 * Checks that a parsed (and semantically analysed) Horizon program stays inside
 * the freestanding "lowspec" subset that can be lowered to portable C99:
 *
 *   - `unit`s with fields and methods (no inheritance, no generics)
 *   - int8/uint8/int16/uint16/int32/uint32/bool, fixed-size arrays `[T; N]`
 *   - if / else / while / loop / for / for-range / return / break / continue
 *   - arithmetic, comparison and logical operators, ternary
 *   - string *literals* (only as call arguments)
 *   - calls to extern members declared by the plugin manifest, unit methods
 *   - float32/float64: allowed but emulated in fixed point (warning)
 *
 * The validator knows nothing about any target machine: the set of callable
 * externs comes exclusively from the plugin manifest.
 *
 *   validateLowspec(program, { manifest }) -> { errors: Diag[], warnings: Diag[] }
 *   Diag = { line, col, code, message, file? }       (line/col are 1-based)
 */

export const LOWSPEC_CODES = Object.freeze({
    E_DYNAMIC_LIST: 'LOWSPEC_E_DYNAMIC_LIST',
    E_DYNAMIC_DICT: 'LOWSPEC_E_DYNAMIC_DICT',
    E_HEAP: 'LOWSPEC_E_HEAP',
    E_DYNAMIC_STRING: 'LOWSPEC_E_DYNAMIC_STRING',
    E_GENERIC: 'LOWSPEC_E_GENERIC',
    E_CONCURRENCY: 'LOWSPEC_E_CONCURRENCY',
    E_EXCEPTION: 'LOWSPEC_E_EXCEPTION',
    E_RECURSION: 'LOWSPEC_E_RECURSION',
    E_CLOSURE: 'LOWSPEC_E_CLOSURE',
    E_INHERITANCE: 'LOWSPEC_E_INHERITANCE',
    E_TYPE: 'LOWSPEC_E_TYPE',
    E_ARRAY_SIZE: 'LOWSPEC_E_ARRAY_SIZE',
    E_UNKNOWN_EXTERN: 'LOWSPEC_E_UNKNOWN_EXTERN',
    E_UNKNOWN_CALL: 'LOWSPEC_E_UNKNOWN_CALL',
    E_WAIT: 'LOWSPEC_E_WAIT',
    E_UNSUPPORTED: 'LOWSPEC_E_UNSUPPORTED',
    W_FLOAT_EMULATED: 'LOWSPEC_W_FLOAT_EMULATED',
});

const C = LOWSPEC_CODES;

const INT_TYPES = new Set(['int8', 'int16', 'int32', 'uint8', 'uint16', 'uint32']);
const FIXED_TYPES = new Set(['fixed16', 'fixed32']);
const FLOAT_TYPES = new Set(['float32', 'float64']);
const SCALAR_TYPES = new Set([...INT_TYPES, ...FIXED_TYPES, 'bool', 'void']);

const FLOAT_WARNING_TEXT =
    'float32/float64 are emulated as 16.16 fixed-point (hz_f32): range is about -32768.0..32767.99998, ' +
    'resolution 1/65536; overflow saturates and division/multiplication of large operands loses precision';

/** Node types that are rejected with a specific explanation. */
const REJECTED_NODES = {
    NewExpression: [C.E_HEAP, '`new` / heap allocation is not available in the lowspec profile'],
    MoveExpression: [C.E_HEAP, '`move` of heap objects is not available in the lowspec profile'],
    ListAllocExpression: [C.E_DYNAMIC_LIST, 'dynamic list allocation is not available; declare a fixed-size array `[T; N]` instead'],
    BufferAllocExpression: [C.E_DYNAMIC_LIST, 'dynamic buffer allocation is not available; declare a fixed-size array `[T; N]` instead'],
    ListLiteral: [C.E_DYNAMIC_LIST, 'list literals are dynamic lists; declare a fixed-size array `[T; N]` and assign elements'],
    SliceExpression: [C.E_DYNAMIC_LIST, 'slices are not available in the lowspec profile'],
    DictLiteral: [C.E_DYNAMIC_DICT, 'dictionary literals are not available in the lowspec profile'],
    AggregateLiteral: [C.E_DYNAMIC_DICT, 'aggregate/brace literals are not available in the lowspec profile'],
    InterpolatedStringLiteral: [C.E_DYNAMIC_STRING, 'string interpolation builds dynamic strings and is not available'],
    AwaitExpression: [C.E_CONCURRENCY, '`await` is not available (only ctx.waitForNextFrame()/ctx.waitSeconds(x).get() inside run)'],
    AwaitParallelExpression: [C.E_CONCURRENCY, 'parallel await is not available in the lowspec profile'],
    AsyncBlockExpression: [C.E_CONCURRENCY, 'async blocks are not available in the lowspec profile'],
    AsyncJoinExpression: [C.E_CONCURRENCY, 'async composition is not available in the lowspec profile'],
    AsyncRaceExpression: [C.E_CONCURRENCY, 'async composition is not available in the lowspec profile'],
    RequestExpression: [C.E_CONCURRENCY, 'active-object requests are not available in the lowspec profile'],
    RequestStatement: [C.E_CONCURRENCY, 'active-object requests are not available in the lowspec profile'],
    NotifyStatement: [C.E_CONCURRENCY, 'notify is not available in the lowspec profile'],
    BroadcastStatement: [C.E_CONCURRENCY, 'broadcast is not available in the lowspec profile'],
    ConnectionStatement: [C.E_CONCURRENCY, 'dataflow connections are not available in the lowspec profile'],
    OnUpdateStatement: [C.E_CONCURRENCY, 'reactive update handlers are not available in the lowspec profile'],
    BehaviorDeclaration: [C.E_CONCURRENCY, 'behavior blocks are not available in the lowspec profile'],
    NamedBlockDeclaration: [C.E_CONCURRENCY, 'state/behavior regions are not available in the lowspec profile'],
    EntryDeclaration: [C.E_CONCURRENCY, 'state hooks are not available in the lowspec profile'],
    ExitDeclaration: [C.E_CONCURRENCY, 'state hooks are not available in the lowspec profile'],
    GotoStatement: [C.E_UNSUPPORTED, 'state transitions are not available in the lowspec profile'],
    GuardGotoStatement: [C.E_UNSUPPORTED, 'state transitions are not available in the lowspec profile'],
    StateAccessExpression: [C.E_UNSUPPORTED, 'state access is not available in the lowspec profile'],
    ThrowStatement: [C.E_EXCEPTION, '`throw` is not available (no exceptions in the lowspec profile)'],
    DoStatement: [C.E_EXCEPTION, 'do/catch blocks are not available (no exceptions in the lowspec profile)'],
    CatchFallbackExpression: [C.E_EXCEPTION, '`expr catch fallback` is not available (no exceptions in the lowspec profile)'],
    CatchClause: [C.E_EXCEPTION, 'catch clauses are not available (no exceptions in the lowspec profile)'],
    DeferStatement: [C.E_EXCEPTION, '`defer` is not available in the lowspec profile'],
    LambdaExpression: [C.E_CLOSURE, 'lambdas/closures are not available in the lowspec profile'],
    FunctionType: [C.E_CLOSURE, 'function-typed values are not available in the lowspec profile'],
    SuperCallStatement: [C.E_INHERITANCE, 'super calls are not available (no inheritance in the lowspec profile)'],
    ClassDeclaration: [C.E_INHERITANCE, 'classes are not available; use a `unit`'],
    InterfaceDeclaration: [C.E_INHERITANCE, 'interfaces/virtual dispatch are not available in the lowspec profile'],
    StructDeclaration: [C.E_UNSUPPORTED, 'struct declarations are not available; use a `unit` with fields'],
    ForInStatement: [C.E_UNSUPPORTED, 'for-in iteration is not available; use `for i in 0..N` or a C-style for loop'],
    TupleLiteral: [C.E_UNSUPPORTED, 'tuples are not available in the lowspec profile'],
    TupleType: [C.E_UNSUPPORTED, 'tuples are not available in the lowspec profile'],
    DestructuringDeclaration: [C.E_UNSUPPORTED, 'destructuring is not available in the lowspec profile'],
    CharacterLiteral: [C.E_UNSUPPORTED, 'character literals are not available; use an integer constant'],
    NullLiteral: [C.E_UNSUPPORTED, '`null` is not available in the lowspec profile'],
    VoidLiteral: [C.E_UNSUPPORTED, '`void` literal is not available in the lowspec profile'],
};

/** Node types that are accepted and walked generically. */
const ACCEPTED_NODES = new Set([
    'Program', 'ImportDeclaration', 'ModuleDeclaration', 'UnitDeclaration', 'MethodDeclaration',
    'VariableDeclaration', 'Assignment', 'BinaryExpression', 'UnaryExpression', 'UpdateExpression',
    'IntegerLiteral', 'FloatLiteral', 'BooleanLiteral', 'StringLiteral', 'Identifier', 'MemberAccess',
    'FunctionCall', 'IndexAccess', 'TernaryExpression', 'ReturnStatement', 'IfStatement',
    'WhileStatement', 'ForStatement', 'ForRangeStatement', 'LoopStatement', 'BreakStatement',
    'ContinueStatement',
]);

function diag(node, code, message, file) {
    const d = {
        line: node && typeof node.line === 'number' ? node.line : 0,
        col: node && typeof node.column === 'number' ? node.column + 1 : 0,
        code,
        message,
    };
    const f = file || (node && node._sourceFile);
    if (f) d.file = f;
    return d;
}

/** Strips list/array wrappers: `[[int8]]` -> `int8`. */
function elementBase(typeStr) {
    let t = typeStr;
    while (typeof t === 'string' && t.startsWith('[') && t.endsWith(']')) t = t.slice(1, -1).trim();
    return t;
}

/** Builds extern lookup tables from the plugin manifest (symbols and types tables). */
function buildExternTables(manifest) {
    const symbols = (manifest && manifest.symbols) || {};
    const structs = new Map();
    const types = new Set([
        ...Object.keys((manifest && manifest.types) || {}),
        ...Object.keys((manifest && manifest.cpp && manifest.cpp.types) || {}),
    ]);
    for (const [name, sym] of Object.entries(symbols)) {
        if (sym && typeof sym === 'object') {
            structs.set(name, sym);
            if (sym.type === 'Struct') types.add(name);
        }
    }
    return { structs, types };
}

class LowspecChecker {
    constructor(program, manifest) {
        this.program = program;
        this.errors = [];
        this.warnings = [];
        this.externs = buildExternTables(manifest);
        this.unitNames = new Set();
        this.unitMethods = new Map(); // unit -> Map(method -> decl)
        this.file = null;
        this.unit = null;
        this.method = null;
        this.scope = null;
        this.floatWarnedIn = new Set();
        this.callGraph = new Map(); // "Unit.method" -> Set("Unit.method")
        this.callSites = new Map();
    }

    error(node, code, message) { this.errors.push(diag(node, code, message, this.file)); }

    warnFloat(node, what) {
        const key = this.method ? `${this.unit}.${this.method.name}` : `${this.unit || '<top>'}#field:${what}`;
        if (this.floatWarnedIn.has(key)) return;
        this.floatWarnedIn.add(key);
        this.warnings.push(diag(node, C.W_FLOAT_EMULATED, `${FLOAT_WARNING_TEXT} (in ${this.method ? `'${this.unit}.${this.method.name}'` : `'${what}'`})`, this.file));
    }

    run() {
        const stmts = (this.program && this.program.statements) || [];
        for (const s of stmts) {
            if (s.type === 'UnitDeclaration') {
                this.unitNames.add(s.name);
                const methods = new Map();
                for (const el of s.body || []) {
                    if (el && el.type === 'MethodDeclaration') methods.set(el.name, el);
                }
                this.unitMethods.set(s.name, methods);
            }
        }
        for (const s of stmts) {
            this.file = s._sourceFile || this.program._sourceFile || null;
            if (s.type === 'ImportDeclaration' || s.type === 'ModuleDeclaration') continue;
            if (s.type === 'UnitDeclaration') this.checkUnit(s);
            else if (REJECTED_NODES[s.type]) this.reject(s);
            else this.error(s, C.E_UNSUPPORTED, `top-level '${s.type}' is not available; only \`unit\` declarations are allowed`);
        }
        this.detectRecursion();
        return { errors: this.errors, warnings: this.warnings };
    }

    reject(node) {
        const [code, msg] = REJECTED_NODES[node.type];
        this.error(node, code, msg);
    }

    // ── Types ───────────────────────────────────────────────────────────

    checkType(typeStr, node, fixedDims, role) {
        if (typeof typeStr !== 'string' || typeStr === '' || typeStr === 'auto') return;
        if (typeStr.startsWith('{')) {
            this.error(node, C.E_DYNAMIC_DICT, `dictionary type '${typeStr}' is not available in the lowspec profile`);
            return;
        }
        if (typeStr.startsWith('[')) {
            const depth = (typeStr.match(/^\[+/) || [''])[0].length;
            if (!fixedDims || fixedDims.length < depth) {
                this.error(node, C.E_DYNAMIC_LIST,
                    `dynamic list type '${typeStr}' is not available; use a fixed-size array such as '[${elementBase(typeStr)}; N]'`);
            }
            if (fixedDims) {
                for (const n of fixedDims) {
                    if (!(n > 0)) this.error(node, C.E_ARRAY_SIZE, `fixed array size must be a positive integer (got ${n})`);
                }
            }
            this.checkType(elementBase(typeStr), node, null, role);
            return;
        }
        if (typeStr.includes('<')) {
            this.error(node, C.E_GENERIC, `generic type '${typeStr}' is not available in the lowspec profile`);
            return;
        }
        if (typeStr.startsWith('inlet ') || typeStr.startsWith('outlet ') || typeStr.startsWith('Future<') || typeStr.startsWith('future<')) {
            this.error(node, C.E_CONCURRENCY, `dataflow/future type '${typeStr}' is not available in the lowspec profile`);
            return;
        }
        if (typeStr === 'string') {
            return;
        }
        if (typeStr === 'fixed64') {
            this.error(node, C.E_TYPE, `type 'fixed64' (Q32.32) is not available in the lowspec profile (8/16-bit targets lack native 64-bit arithmetic); use 'fixed32' or 'fixed16'`);
            return;
        }
        if (FLOAT_TYPES.has(typeStr)) {
            this.warnFloat(node, typeStr);
            return;
        }
        if (SCALAR_TYPES.has(typeStr)) return;
        if (this.unitNames.has(typeStr)) return;
        if (this.isManifestType(typeStr)) return;
        this.error(node, C.E_TYPE, `type '${typeStr}' is not available in the lowspec profile (allowed: int8, uint8, int16, uint16, int32, uint32, fixed16, fixed32, bool, float32/float64 (emulated), fixed arrays and units)`);
    }

    isManifestType(typeStr) {
        return this.externs.structs.has(typeStr) || this.externs.types.has(typeStr);
    }

    // ── Declarations ────────────────────────────────────────────────────

    checkUnit(unit) {
        this.unit = unit.name;
        this.method = null;
        if (unit.genericParams && unit.genericParams.length > 0) {
            this.error(unit, C.E_GENERIC, `generic unit '${unit.name}' is not available in the lowspec profile`);
        }
        if (unit.baseTypes && unit.baseTypes.length > 0) {
            this.error(unit, C.E_INHERITANCE, `unit '${unit.name}' inherits from '${unit.baseTypes.join(', ')}'; inheritance is not available in the lowspec profile`);
        }
        const fields = new Map();
        for (const el of unit.body || []) {
            if (el.type === 'VariableDeclaration') {
                fields.set(el.name, el);
                this.checkDeclaration(el, null);
            }
        }
        this.fields = fields;
        for (const el of unit.body || []) {
            if (el.type === 'VariableDeclaration') continue;
            if (el.type === 'MethodDeclaration') this.checkMethod(unit, el);
            else if (REJECTED_NODES[el.type]) this.reject(el);
            else this.error(el, C.E_UNSUPPORTED, `'${el.type}' is not available inside a unit in the lowspec profile`);
        }
        this.unit = null;
    }

    checkDeclaration(decl, scope) {
        this.checkType(decl.varType, decl, decl.varTypeFixedDims, 'var');
        if (decl.isGpu) this.error(decl, C.E_UNSUPPORTED, 'GPU declarations are not available in the lowspec profile');
        if (decl.value) {
            if (decl.varTypeFixedDims) {
                this.error(decl.value, C.E_UNSUPPORTED, 'fixed-size arrays are zero-initialised and cannot have an initialiser');
            } else {
                const prev = this.inFixedContext;
                if (FIXED_TYPES.has(decl.varType)) this.inFixedContext = true;
                this.expr(decl.value, false);
                this.inFixedContext = prev;
            }
        }
        if (scope) scope.set(decl.name, decl.varType);
    }

    checkMethod(unit, m) {
        this.method = m;
        this.scope = new Map();
        if (m.isOverride) this.error(m, C.E_INHERITANCE, `method '${m.name}' is marked override; virtual dispatch is not available`);
        if (m.genericParams && m.genericParams.length > 0) this.error(m, C.E_GENERIC, `generic method '${m.name}' is not available in the lowspec profile`);
        if (m.catchClauses && m.catchClauses.length > 0) this.error(m, C.E_EXCEPTION, `catch clauses on '${m.name}' are not available (no exceptions in the lowspec profile)`);
        if (m.guard) this.error(m, C.E_UNSUPPORTED, 'method guards are not available in the lowspec profile');
        this.ctxParams = new Set();
        for (const p of m.parameters || []) {
            this.checkType(p.varType, p, p.varTypeFixedDims, 'param');
            if (p.defaultValue) this.error(p, C.E_UNSUPPORTED, 'default parameter values are not available in the lowspec profile');
            if (typeof p.varType === 'string' && this.externs.structs.has(p.varType)) this.ctxParams.add(p.name);
            this.scope.set(p.name, p.varType);
        }
        this.checkType(m.returnType, m, m.returnTypeFixedDims, 'return');
        if (m.returnTypeFixedDims) this.error(m, C.E_TYPE, 'functions cannot return arrays in the lowspec profile');
        this.block(m.body);
        this.method = null;
        this.scope = null;
    }

    // ── Statements ──────────────────────────────────────────────────────

    block(stmts) {
        if (!stmts) return;
        if (!Array.isArray(stmts)) { this.stmt(stmts); return; }
        for (const s of stmts) this.stmt(s);
    }

    stmt(node) {
        if (!node || typeof node !== 'object') return;
        switch (node.type) {
            case 'VariableDeclaration':
                this.checkDeclaration(node, this.scope);
                return;
            case 'Assignment': {
                this.expr(node.target, false);
                let targetType = null;
                if (node.target && node.target.type === 'Identifier') {
                    targetType = (this.scope && this.scope.get(node.target.name)) ||
                                 (this.fields && this.fields.get(node.target.name)?.varType) || null;
                }
                const prev = this.inFixedContext;
                if (FIXED_TYPES.has(targetType)) this.inFixedContext = true;
                this.expr(node.value, false);
                this.inFixedContext = prev;
                return;
            }
            case 'ReturnStatement': {
                if (node.argument) {
                    const prev = this.inFixedContext;
                    if (this.method && FIXED_TYPES.has(this.method.returnType)) this.inFixedContext = true;
                    this.expr(node.argument, false);
                    this.inFixedContext = prev;
                }
                return;
            }
            case 'IfStatement':
                this.expr(node.test, false);
                this.block(node.consequent);
                this.block(node.alternate);
                return;
            case 'WhileStatement':
            case 'ForStatement':
            case 'ForRangeStatement':
                if (node.isConcurrent || node.isParallel || node.isParallelRequested) {
                    this.error(node, C.E_CONCURRENCY, 'concurrent/parallel loops are not available in the lowspec profile');
                }
                if (node.type === 'WhileStatement') {
                    this.expr(node.test, false);
                } else if (node.type === 'ForStatement') {
                    this.stmt(node.init);
                    if (node.test) this.expr(node.test, false);
                    this.stmt(node.update);
                } else {
                    this.checkType(node.varType, node, null, 'var');
                    this.expr(node.start, false);
                    this.expr(node.end, false);
                    if (this.scope) this.scope.set(node.id, node.varType);
                }
                this.block(node.body);
                return;
            case 'LoopStatement':
                this.block(node.body);
                return;
            case 'BreakStatement':
            case 'ContinueStatement':
                return;
            default:
                if (REJECTED_NODES[node.type]) { this.reject(node); return; }
                this.expr(node, false);
        }
    }

    // ── Expressions ─────────────────────────────────────────────────────

    /** `asArg` is true when the expression is a direct argument of a call. */
    expr(node, asArg) {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) { for (const n of node) this.expr(n, asArg); return; }
        switch (node.type) {
            case 'IntegerLiteral':
            case 'BooleanLiteral':
            case 'Identifier':
                return;
            case 'FloatLiteral':
                if (!this.inFixedContext) this.warnFloat(node, 'float literal');
                return;
            case 'StringLiteral':
                return;
            case 'BinaryExpression':
                this.expr(node.left, false);
                this.expr(node.right, false);
                return;
            case 'UnaryExpression':
                this.expr(node.operand, false);
                return;
            case 'CastExpression': {
                this.checkType(node.targetType, node, null, 'cast');
                const prev = this.inFixedContext;
                if (FIXED_TYPES.has(node.targetType)) this.inFixedContext = true;
                this.expr(node.expression, false);
                this.inFixedContext = prev;
                return;
            }
            case 'UpdateExpression':
                this.expr(node.argument, false);
                return;
            case 'TernaryExpression':
                this.expr(node.test, false);
                this.expr(node.consequent, false);
                this.expr(node.alternate, false);
                return;
            case 'IndexAccess':
                this.expr(node.object, false);
                if (node.indices && node.indices.length > 0) this.expr(node.indices, false);
                else this.expr(node.index, false);
                return;
            case 'MemberAccess':
                this.expr(node.object, false);
                return;
            case 'FunctionCall':
                this.call(node);
                return;
            default:
                if (REJECTED_NODES[node.type]) { this.reject(node); return; }
                if (!ACCEPTED_NODES.has(node.type)) {
                    this.error(node, C.E_UNSUPPORTED, `'${node.type}' is not available in the lowspec profile`);
                    return;
                }
                this.stmt(node);
        }
    }

    callArgs(node) {
        for (const a of node.args || []) {
            const v = a && a.value !== undefined && a.type === undefined ? a.value : a;
            this.expr(v, true);
        }
    }

    call(node) {
        const callee = node.callee;
        // ctx.waitSeconds(x).get()
        if (callee && callee.type === 'MemberAccess' && callee.member === 'get' &&
            callee.object && callee.object.type === 'FunctionCall' &&
            this.isCtxMember(callee.object.callee, 'waitSeconds')) {
            this.checkWaitContext(node);
            this.callArgs(callee.object);
            return;
        }
        if (this.isCtxMember(callee, 'waitSeconds')) {
            this.error(node, C.E_WAIT, '`ctx.waitSeconds(x)` must be consumed as `ctx.waitSeconds(x).get()`');
            this.callArgs(node);
            return;
        }
        if (this.isCtxMember(callee, 'waitForNextFrame')) {
            this.checkWaitContext(node);
            this.callArgs(node);
            return;
        }
        if (callee && callee.type === 'Identifier') {
            this.checkUnitCall(node, this.unit, callee.name);
        } else if (callee && callee.type === 'MemberAccess') {
            this.memberCall(node, callee);
        } else {
            this.error(node, C.E_UNSUPPORTED, 'indirect calls are not available in the lowspec profile');
        }
        this.callArgs(node);
    }

    isCtxMember(callee, member) {
        return !!callee && callee.type === 'MemberAccess' && callee.member === member &&
            callee.object && callee.object.type === 'Identifier' &&
            !!this.ctxParams && this.ctxParams.has(callee.object.name);
    }

    checkWaitContext(node) {
        if (!this.method || this.method.name !== 'run') {
            this.error(node, C.E_WAIT, 'ctx.waitForNextFrame()/ctx.waitSeconds(x).get() are only available directly inside the unit `run` method');
        }
    }

    /** Looks up `Type.methods[name]` in the manifest; returns the method descriptor or null. */
    externMethod(typeName, name) {
        const sym = this.externs.structs.get(typeName);
        return sym && sym.methods && sym.methods[name] ? sym.methods[name] : null;
    }

    /** Validates a manifest extern method call, including generic `<T>` return instantiation. */
    checkExternCall(node, ownerType, methodName, missingPrefix) {
        const hasStruct = this.externs.structs.has(ownerType);
        const m = this.externMethod(ownerType, methodName);
        if (!m) {
            if (hasStruct) {
                this.error(node, C.E_UNKNOWN_EXTERN, `'${missingPrefix}.${methodName}' is not declared by the plugin manifest (type '${ownerType}')`);
            }
            return;
        }
        if (node.typeArgs && node.typeArgs.length > 0) {
            if ((m.returnType === 'T' || m.returnType === '<T>') && node.typeArgs.length === 1) {
                this.checkType(node.typeArgs[0], node, null, 'return');
                if (FLOAT_TYPES.has(node.typeArgs[0])) this.warnFloat(node, 'extern float return');
            } else {
                this.error(node, C.E_GENERIC, `generic call '${missingPrefix}.${methodName}' is not available in the lowspec profile`);
            }
            return;
        }
        this.noteExternFloat(node, m);
    }

    memberCall(node, callee) {
        const obj = callee.object;
        // Standard Math module (Math.sin, Math.cos, Math.abs -> fixed-point Q16.16 LUT)
        if (obj.type === 'Identifier' && obj.name === 'Math') {
            if (callee.member === 'sin' || callee.member === 'cos' || callee.member === 'abs') {
                return;
            }
            this.error(node, C.E_UNSUPPORTED, `'Math.${callee.member}' is not available in the lowspec profile (supported: Math.sin, Math.cos, Math.abs)`);
            return;
        }
        // ctx.<method>(...)
        if (obj.type === 'Identifier' && this.ctxParams && this.ctxParams.has(obj.name)) {
            const ctxType = this.scope.get(obj.name);
            if (!this.externMethod(ctxType, callee.member)) {
                this.error(node, C.E_UNKNOWN_EXTERN, `'${obj.name}.${callee.member}' is not declared by the plugin manifest`);
            } else {
                this.checkExternCall(node, ctxType, callee.member, obj.name);
            }
            return;
        }
        // ctx.<member>.<method>(...)
        if (obj.type === 'MemberAccess' && obj.object.type === 'Identifier' &&
            this.ctxParams && this.ctxParams.has(obj.object.name)) {
            const ctxType = this.scope.get(obj.object.name);
            const ctxSym = this.externs.structs.get(ctxType);
            const prop = ctxSym && ctxSym.properties && ctxSym.properties[obj.member];
            if (!prop) {
                this.error(node, C.E_UNKNOWN_EXTERN, `'${obj.object.name}.${obj.member}' is not declared by the plugin manifest`);
            } else {
                this.checkExternCall(node, prop.type, callee.member, `${obj.object.name}.${obj.member}`);
            }
            return;
        }
        // this.method(...)
        if (obj.type === 'Identifier' && obj.name === 'this') {
            this.checkUnitCall(node, this.unit, callee.member);
            return;
        }
        // field/local.method(...) where the target is a unit or manifest handle type
        if (obj.type === 'Identifier') {
            const t = (this.scope && this.scope.get(obj.name)) || (this.fields && this.fields.get(obj.name) && this.fields.get(obj.name).varType);
            if (typeof t === 'string' && this.unitNames.has(t)) {
                this.checkUnitCall(node, t, callee.member);
                return;
            }
            if (typeof t === 'string' && this.isManifestType(t)) {
                this.checkExternCall(node, t, callee.member, obj.name);
                return;
            }
        }
        // chained call: e.g. ctx.self().emit("jump") where obj is a FunctionCall returning a manifest type
        if (obj.type === 'FunctionCall' && obj.callee && obj.callee.type === 'MemberAccess') {
            const innerObj = obj.callee.object;
            let innerType = null;
            if (innerObj && innerObj.type === 'Identifier') {
                innerType = (this.scope && this.scope.get(innerObj.name)) || (this.fields && this.fields.get(innerObj.name) && this.fields.get(innerObj.name).varType);
            }
            if (typeof innerType === 'string' && this.isManifestType(innerType)) {
                const sym = this.externs.structs.get(innerType);
                const mdesc = sym && sym.methods && sym.methods[obj.callee.member];
                if (mdesc && typeof mdesc.returnType === 'string' && this.isManifestType(mdesc.returnType)) {
                    this.checkExternCall(node, mdesc.returnType, callee.member, `${obj.callee.member}()`);
                    return;
                }
            }
        }
        this.error(node, C.E_UNKNOWN_CALL, `call to '${callee.member}' does not resolve to a unit method or a manifest-declared extern`);
    }

    noteExternFloat(node, methodDesc) {
        if (methodDesc && methodDesc.returnType && FLOAT_TYPES.has(methodDesc.returnType)) {
            this.warnFloat(node, 'extern float return');
        }
    }

    checkUnitCall(node, unit, name) {
        const methods = this.unitMethods.get(unit);
        if (!methods || !methods.has(name)) {
            this.error(node, C.E_UNKNOWN_CALL, `call to '${name}' does not resolve to a method of unit '${unit}'`);
            return;
        }
        if (this.method && this.unit) {
            const from = `${this.unit}.${this.method.name}`;
            if (!this.callGraph.has(from)) this.callGraph.set(from, new Set());
            this.callGraph.get(from).add(`${unit}.${name}`);
            if (!this.callSites.has(from)) this.callSites.set(from, node);
        }
    }

    // ── Recursion ───────────────────────────────────────────────────────

    detectRecursion() {
        const state = new Map(); // 0/undefined = unvisited, 1 = visiting, 2 = done
        const reported = new Set();
        const declOf = (key) => {
            const [u, m] = key.split('.');
            const methods = this.unitMethods.get(u);
            return methods ? methods.get(m) : null;
        };
        const visit = (key, stack) => {
            state.set(key, 1);
            stack.push(key);
            for (const next of this.callGraph.get(key) || []) {
                if (state.get(next) === 1) {
                    const cycle = stack.slice(stack.indexOf(next)).concat(next);
                    const id = [...new Set(cycle)].sort().join('|');
                    if (!reported.has(id)) {
                        reported.add(id);
                        const decl = declOf(next) || this.callSites.get(key);
                        this.errors.push(diag(decl, C.E_RECURSION,
                            `recursion is not available in the lowspec profile (call cycle: ${cycle.join(' -> ')})`,
                            decl && decl._sourceFile));
                    }
                } else if (!state.get(next)) {
                    visit(next, stack);
                }
            }
            stack.pop();
            state.set(key, 2);
        };
        for (const key of this.callGraph.keys()) {
            if (!state.get(key)) visit(key, []);
        }
    }
}

/**
 * Validates `program` against the lowspec profile.
 * @param {object} program  Parsed + analysed Horizon program (`type: 'Program'`).
 * @param {{manifest?: object}} [opts]  Plugin manifest (parsed JSON or loaded plugin descriptor).
 * @returns {{errors: Array, warnings: Array}}
 */
export function validateLowspec(program, { manifest } = {}) {
    const checker = new LowspecChecker(program, manifest);
    const result = checker.run();
    const order = (a, b) => (a.line - b.line) || (a.col - b.col);
    result.errors.sort(order);
    result.warnings.sort(order);
    return result;
}

/** Formats a diagnostic as `file:line:col code message`. */
export function formatDiagnostic(d, defaultFile = '<input>') {
    return `${d.file || defaultFile}:${d.line}:${d.col} ${d.code} ${d.message}`;
}
