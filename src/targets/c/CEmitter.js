/**
 * Horizon lowspec C99 emitter.
 *
 * emitC(program, { manifest, profile }) -> string (freestanding C99, SDCC-friendly).
 *
 *  - unit            -> `typedef struct` + `<Unit>_<method>(<Unit>* self, ...)` functions
 *  - float32/float64 -> `hz_f32` (16.16 fixed point, see runtime/hz_lowspec_rt.h)
 *  - fixed arrays    -> `T name[N]` (declared as `x: [T; N]`); `[T; N]` params are `T*`
 *  - `ctx.<member>.<method>(..)` -> `Serpent_<Type>_<method>(..)` (types from the manifest)
 *  - unit `run`      -> `<Unit>_init(self)` / `<Unit>_run_tick(self)`: a resumable state machine
 *                       (switch/case re-entry); locals live in `self->`.
 *
 * No platform/console knowledge lives here: everything target specific comes from the
 * manifest and from the console runtime's `serpent_lowspec_api.h`.
 */

const INT_TYPES = {
    int8: { c: 'int8_t', bits: 8, signed: true },
    int16: { c: 'int16_t', bits: 16, signed: true },
    int32: { c: 'int32_t', bits: 32, signed: true },
    uint8: { c: 'uint8_t', bits: 8, signed: false },
    uint16: { c: 'uint16_t', bits: 16, signed: false },
    uint32: { c: 'uint32_t', bits: 32, signed: false },
};
const TYPE_ALIASES = { int: 'int32', uint: 'uint32', byte: 'uint8', float: 'float32', double: 'float32', float64: 'float32', fixed32: 'float32', SerpentEntity: 'Entity' };
const F32_MAX_RAW = 0x7FFFFFFF;
const Q8_MAX_RAW = 32767;
const Q8_MIN_RAW = -32768;

export class CEmitError extends Error {
    constructor(message, node) {
        super(node && node.line ? `${message} (line ${node.line}:${node.column ?? 0})` : message);
        this.name = 'CEmitError';
        this.node = node || null;
    }
}

function normType(t) {
    if (typeof t !== 'string') return t;
    const s = t.trim();
    if (s.startsWith('[') && s.endsWith(']')) return `[${normType(s.slice(1, -1))}]`;
    return TYPE_ALIASES[s] || s;
}
const isFloat = (t) => t === 'float32';
const isFixed16 = (t) => t === 'fixed16';
const isInt = (t) => Object.prototype.hasOwnProperty.call(INT_TYPES, t);
const isArr = (t) => typeof t === 'string' && t.startsWith('[') && t.endsWith(']');
const elemOf = (t) => t.slice(1, -1);
const baseElemOf = (t) => { let r = t; while (isArr(r)) r = elemOf(r); return r; };
const isNumeric = (t) => isInt(t) || isFloat(t) || isFixed16(t);

function strLit(s) {
    let o = '"';
    for (const ch of String(s)) {
        const c = ch.codePointAt(0);
        if (ch === '"') o += '\\"';
        else if (ch === '\\') o += '\\\\';
        else if (ch === '\n') o += '\\n';
        else if (ch === '\t') o += '\\t';
        else if (ch === '\r') o += '\\r';
        else if (c < 32 || c > 126) o += '\\' + (c & 0xFF).toString(8).padStart(3, '0');
        else o += ch;
    }
    return o + '"';
}

function stripOuterParens(code) {
    if (!code.startsWith('(') || !code.endsWith(')')) return code;
    let depth = 0;
    for (let i = 0; i < code.length; i++) {
        if (code[i] === '(') depth++;
        else if (code[i] === ')') {
            depth--;
            if (depth === 0 && i < code.length - 1) return code;
        }
    }
    return code.slice(1, -1);
}

const argVal = (a) => (a && a.value !== undefined && a.type === undefined ? a.value : a);

class Emitter {
    constructor(program, manifest) {
        this.program = program;
        this.manifest = manifest || {};
        this.symbols = this.manifest.symbols || {};
        this.manifestTypes = new Set([
            ...Object.keys(this.manifest.types || {}),
            ...Object.keys((this.manifest.cpp && this.manifest.cpp.types) || {}),
        ]);
        this.contextTypes = new Set();
        this.ns = this.manifest.namespace || 'Serpent';
        this.units = new Map();
        this.funcs = new Map();
        this.globals = new Map();
        this.out = [];
        this.warnings = [];
    }

    // ── type helpers ────────────────────────────────────────────────
    isExtern(t) {
        const s = this.symbols[t];
        return !!s && s.type === 'Struct';
    }
    isManifestType(t) {
        return this.isExtern(t) || this.manifestTypes.has(t);
    }
    isContextExtern(t) {
        if (this.contextTypes.has(t)) return true;
        const sym = this.symbols[t];
        if (!sym || sym.type !== 'Struct') return false;
        if (t === `${this.ns}Context`) return true;
        if (sym.methods && (sym.methods.waitForNextFrame || sym.methods.waitSeconds)) return true;
        if (sym.properties && Object.values(sym.properties).some((p) => p && this.isExtern(p.type))) return true;
        return false;
    }
    externCName(t) {
        const base = t.startsWith(this.ns) && t.length > this.ns.length ? t.slice(this.ns.length) : t;
        return `${this.ns}_${base}`;
    }
    cType(t, node) {
        t = normType(t);
        if (t === 'void') return 'void';
        if (t === 'bool') return 'uint8_t';
        if (t === 'string') return 'const char*';
        if (isFloat(t)) return 'hz_f32';
        if (isFixed16(t)) return 'hz_q8';
        if (isInt(t)) return INT_TYPES[t].c;
        if (isArr(t)) return `${this.cType(elemOf(t), node)}*`;
        if (this.units.has(t)) return t;
        if (this.isManifestType(t)) return 'int16_t';
        throw new CEmitError(`unsupported type '${t}' for the lowspec C target`, node);
    }
    checkType(t, node) {
        t = normType(t);
        if (t === 'void' || t === 'bool' || t === 'string' || isNumeric(t)) return t;
        if (isArr(t)) {
            this.checkType(elemOf(t), node);
            return t;
        }
        if (this.isManifestType(t) || this.units.has(t)) return t;
        throw new CEmitError(`unsupported type '${t}' for the lowspec C target`, node);
    }

    // ── top level ───────────────────────────────────────────────────
    emit(headerOut = null) {
        const stmts = this.program.statements || [];
        // Pre-register unit names so unit-typed fields can reference other units in any order.
        for (const s of stmts) {
            if (s.type === 'UnitDeclaration') this.units.set(s.name, { name: s.name, node: s, fields: new Map(), methods: new Map(), run: null });
        }
        for (const s of stmts) {
            if (s.type === 'UnitDeclaration') this.collectUnit(s);
            else if (s.type === 'FunctionDeclaration') this.collectFunc(s);
            else if (s.type === 'VariableDeclaration') this.collectGlobal(s);
        }

        const headerLines = [];
        const declOut = headerOut ? headerLines : this.out;
        const origOut = this.out;

        if (headerOut) {
            const base = String(headerOut).replace(/^.*[\\/]/, '');
            const guard = 'HZ_LOWSPEC_' + base.replace(/[^A-Za-z0-9]/g, '_').toUpperCase();
            headerLines.push('/* Generated by Horizon (emit-c, lowspec profile). Do not edit. */');
            headerLines.push(`#ifndef ${guard}`, `#define ${guard}`, '');
            headerLines.push('#include "serpent_lowspec_api.h"', '');
            this.out = headerLines;
            for (const u of this.units.values()) this.out.push(`typedef struct ${u.name} ${u.name};`);
            if (this.units.size) this.out.push('');
            for (const u of this.units.values()) this.emitUnitStruct(u);
            for (const f of this.funcs.values()) this.out.push(`${this.signature(f, null)};`);
            for (const u of this.units.values()) this.emitUnitProtos(u);
            this.out.push('', `#endif /* ${guard} */`);
            this.out = origOut;

            this.out.push('/* Generated by Horizon (emit-c, lowspec profile). Do not edit. */');
            this.out.push('#include "serpent_lowspec_api.h"');
            this.out.push(`#include "${base}"`, '');
            for (const g of this.globals.values()) this.out.push(g.decl);
            if (this.globals.size) this.out.push('');
            for (const f of this.funcs.values()) this.emitFunction(f, null);
            for (const u of this.units.values()) this.emitUnitBodies(u);
            return {
                source: this.out.join('\n') + '\n',
                header: headerLines.join('\n') + '\n',
            };
        }

        const o = declOut;
        o.push('/* Generated by Horizon (emit-c, lowspec profile). Do not edit. */');
        o.push('#include "serpent_lowspec_api.h"', '');
        for (const g of this.globals.values()) o.push(g.decl);
        if (this.globals.size) o.push('');
        for (const u of this.units.values()) o.push(`typedef struct ${u.name} ${u.name};`);
        if (this.units.size) o.push('');
        for (const u of this.units.values()) this.emitUnitStruct(u);
        for (const f of this.funcs.values()) o.push(`${this.signature(f, null)};`);
        for (const u of this.units.values()) this.emitUnitProtos(u);
        o.push('');
        for (const f of this.funcs.values()) this.emitFunction(f, null);
        for (const u of this.units.values()) this.emitUnitBodies(u);
        return o.join('\n') + '\n';
    }

    constEval(node) {
        node = argVal(node);
        if (!node) return null;
        if (node.type === 'IntegerLiteral') return Number(node.value);
        if (node.type === 'UnaryExpression' && node.operator === '-') {
            const v = this.constEval(node.operand);
            return v === null ? null : -v;
        }
        if (node.type === 'BinaryExpression') {
            const l = this.constEval(node.left), r = this.constEval(node.right);
            if (l === null || r === null) return null;
            switch (node.operator) {
                case '+': return l + r;
                case '-': return l - r;
                case '*': return l * r;
                case '/': return r ? Math.trunc(l / r) : null;
                default: return null;
            }
        }
        if (node.type === 'Identifier' && this.globals.has(node.name) && this.globals.get(node.name).constValue !== undefined) {
            return this.globals.get(node.name).constValue;
        }
        return null;
    }

    arrayLen(decl) {
        if (decl.varTypeFixedDims && decl.varTypeFixedDims.length > 0) {
            for (const d of decl.varTypeFixedDims) {
                if (!(d > 0)) throw new CEmitError(`array '${decl.name}' needs a constant positive size`, decl);
            }
            return { n: decl.varTypeFixedDims[0], dims: decl.varTypeFixedDims, init: null };
        }
        const v = decl.value;
        if (v && v.type === 'ListAllocExpression') {
            const n = this.constEval(v.dims ? v.dims[0] : v.size);
            if (n === null || n <= 0) throw new CEmitError(`array '${decl.name}' needs a constant positive size`, decl);
            return { n, dims: [n], init: v.initValue ? argVal(v.initValue) : null };
        }
        if (v && v.type === 'BufferAllocExpression') {
            const n = this.constEval(v.dims[0]);
            if (n === null || n <= 0) throw new CEmitError(`array '${decl.name}' needs a constant positive size`, decl);
            return { n, dims: [n], init: null };
        }
        return null;
    }

    collectGlobal(d) {
        const type = this.checkType(d.varType === 'auto' ? this.inferLiteralType(d.value) : d.varType, d);
        const cv = this.constEval(d.value);
        let code = '0';
        if (d.value) {
            const env = new Env();
            const r = this.conv(this.expr(d.value, env), type, d);
            code = r.code;
        }
        this.globals.set(d.name, {
            name: d.name, type, constValue: cv === null ? undefined : cv,
            decl: `static ${d.constant ? 'const ' : ''}${this.cType(type, d)} ${d.name} = ${code};`,
        });
    }

    inferLiteralType(v) {
        if (!v) throw new CEmitError('cannot infer type without initializer');
        switch (v.type) {
            case 'IntegerLiteral': return 'int32';
            case 'FloatLiteral': return 'float32';
            case 'BooleanLiteral': return 'bool';
            case 'StringLiteral': return 'string';
            default: throw new CEmitError('lowspec C target needs an explicit type annotation', v);
        }
    }

    collectFunc(f) {
        const params = (f.parameters || []).map((p) => ({ name: p.name, type: this.checkType(p.varType, f), dims: p.varTypeFixedDims || null }));
        this.funcs.set(f.name, {
            name: f.name, cname: f.name, params, ret: this.checkType(f.returnType || 'void', f),
            body: f.body, node: f, isPrivate: false,
        });
    }

    collectUnit(u) {
        if (u.genericParams && u.genericParams.length) throw new CEmitError('generic units are not supported', u);
        if (u.baseTypes && u.baseTypes.length) throw new CEmitError('unit inheritance is not supported', u);
        const info = this.units.get(u.name) || { name: u.name, node: u, fields: new Map(), methods: new Map(), run: null };
        for (const m of u.body) {
            if (!m || Array.isArray(m)) continue;
            if (m.type === 'VariableDeclaration') {
                const arr = this.arrayLen(m);
                const type = this.checkType(m.varType === 'auto' ? this.inferLiteralType(m.value) : m.varType, m);
                if (arr && !isArr(type)) throw new CEmitError(`array initializer on non-array field '${m.name}'`, m);
                info.fields.set(m.name, { name: m.name, type, len: arr ? arr.n : 0, dims: arr ? arr.dims : null, init: arr ? arr.init : m.value, node: m, isArray: !!arr });
            } else if (m.type === 'MethodDeclaration') {
                const params = m.parameters.map((p) => ({ name: p.name, type: this.checkType(p.varType, m), dims: p.varTypeFixedDims || null }));
                const mi = {
                    name: m.name, cname: `${u.name}_${m.name}`, params, ret: this.checkType(m.returnType || 'void', m),
                    body: m.body, node: m, isPrivate: m.visibility === 'private', unit: info,
                };
                info.methods.set(m.name, mi);
                if (m.name === 'run') {
                    info.run = mi;
                    for (const p of params) {
                        if (this.isExtern(p.type)) this.contextTypes.add(p.type);
                    }
                }
            } else if (m.type === 'ExpressionStatement' || m.type === 'VoidLiteral') {
                continue;
            } else {
                throw new CEmitError(`unsupported unit member '${m.type}' for the lowspec C target`, m);
            }
        }
        this.units.set(u.name, info);
    }

    // ── signatures ──────────────────────────────────────────────────
    cParamDecl(p, node) {
        if (isArr(p.type) && p.dims && p.dims.length > 1) {
            const tail = p.dims.slice(1).map((d) => `[${d}]`).join('');
            return `${this.cType(baseElemOf(p.type), node)} (*${p.name})${tail}`;
        }
        if (this.units.has(p.type)) return `${p.type}* ${p.name}`;
        return `${this.cType(p.type, node)} ${p.name}`;
    }
    cParams(fn, unit) {
        const ps = [];
        if (unit) ps.push(`${unit.name}* self`);
        for (const p of fn.params) {
            if (this.isContextExtern(p.type)) continue;
            ps.push(this.cParamDecl(p, fn.node));
        }
        return ps.length ? ps.join(', ') : 'void';
    }
    signature(fn, unit) {
        return `${this.cType(fn.ret, fn.node)} ${fn.cname}(${this.cParams(fn, unit)})`;
    }

    // ── unit structs / protos ───────────────────────────────────────
    emitUnitStruct(u) {
        const o = this.out;
        // Pre-scan run to hoist its locals into the struct.
        if (u.run) {
            u.runLocals = [];
            const sc = new RunScan(this, u);
            sc.scanBlock(u.run.body, new Env(), true, u.run);
            u.runLocals = sc.locals;
        }
        o.push(`struct ${u.name} {`);
        for (const f of u.fields.values()) {
            if (f.isArray) {
                const dimsStr = (f.dims || [f.len]).map((d) => `[${d}]`).join('');
                o.push(`    ${this.cType(baseElemOf(f.type), f.node)} ${f.name}${dimsStr};`);
            } else {
                o.push(`    ${this.cType(f.type, f.node)} ${f.name};`);
            }
        }
        if (u.run) {
            o.push('    int16_t hz_pc;');
            o.push('    int32_t hz_wait;');
            for (const l of u.runLocals) {
                if (l.len) {
                    const dimsStr = (l.dims || [l.len]).map((d) => `[${d}]`).join('');
                    o.push(`    ${this.cType(baseElemOf(l.type), u.run.node)} ${l.cname}${dimsStr};`);
                } else {
                    o.push(`    ${this.cType(l.type, u.run.node)} ${l.cname};`);
                }
            }
        }
        if (!u.fields.size && !u.run) o.push('    uint8_t hz_unused;');
        o.push('};', '');
    }
    emitUnitProtos(u) {
        const o = this.out;
        o.push(`void ${u.name}_init(${u.name}* self);`);
        for (const m of u.methods.values()) {
            if (m === u.run) continue;
            o.push(`${this.signature(m, u)};`);
        }
        if (u.run) o.push(`void ${u.name}_run_tick(${u.name}* self);`);
    }

    // ── bodies ──────────────────────────────────────────────────────
    emitUnitBodies(u) {
        this.emitInit(u);
        for (const m of u.methods.values()) {
            if (m === u.run) continue;
            this.emitFunction(m, u);
        }
        if (u.run) this.emitRunTick(u);
    }

    emitInit(u) {
        const o = this.out;
        o.push(`void ${u.name}_init(${u.name}* self)`, '{');
        o.push('    uint8_t* hz_p = (uint8_t*)self;', '    uint16_t hz_n = (uint16_t)sizeof(*self);', '    while (hz_n) { *hz_p++ = 0; --hz_n; }');
        const env = new Env();
        env.unit = u;
        env.self = true;
        for (const f of u.fields.values()) {
            if (f.isArray) {
                if (f.init) this.emitFill(`self->${f.name}`, f, f.len, f.init, env, '    ');
            } else if (this.units.has(f.type)) {
                o.push(`    ${f.type}_init(&self->${f.name});`);
            } else if (f.init) {
                const r = this.conv(this.expr(f.init, env), f.type, f.node);
                o.push(`    self->${f.name} = ${stripOuterParens(r.code)};`);
            }
        }
        o.push('}', '');
    }

    emitZeroFill(target, ind) {
        this.out.push(
            `${ind}{`,
            `${ind}    uint8_t* hz_p = (uint8_t*)(${target});`,
            `${ind}    uint16_t hz_n = (uint16_t)sizeof(${target});`,
            `${ind}    while (hz_n) { *hz_p++ = 0; --hz_n; }`,
            `${ind}}`
        );
    }

    emitFill(target, f, len, initNode, env, ind) {
        const et = elemOf(f.type);
        const r = this.conv(this.expr(initNode, env), et, f.node);
        this.out.push(`${ind}{`, `${ind}    uint16_t hz_i;`, `${ind}    for (hz_i = 0; hz_i < ${len}; ++hz_i) ${target}[hz_i] = ${stripOuterParens(r.code)};`, `${ind}}`);
    }

    emitFunction(fn, unit) {
        const o = this.out;
        o.push(`${this.signature(fn, unit)}`, '{');
        const env = new Env();
        env.unit = unit;
        env.fn = fn;
        env.ret = fn.ret;
        env.push();
        for (const p of fn.params) {
            if (this.isContextExtern(p.type)) env.declare(p.name, { kind: 'extern', type: p.type, cname: p.name });
            else env.declare(p.name, { kind: 'local', type: p.type, cname: p.name, isPtr: this.units.has(p.type) });
        }
        const st = new StmtEmitter(this, env, null);
        st.block(fn.body, 1);
        o.push('}', '');
    }

    emitRunTick(u) {
        const o = this.out;
        const fn = u.run;
        o.push(`void ${u.name}_run_tick(${u.name}* self)`, '{');
        const env = new Env();
        env.unit = u;
        env.fn = fn;
        env.ret = 'void';
        env.push();
        for (const p of fn.params) {
            if (this.isContextExtern(p.type)) env.declare(p.name, { kind: 'extern', type: p.type, cname: p.name });
            else throw new CEmitError(`run parameter '${p.name}' must be a Serpent context`, fn.node);
        }
        const run = { counter: 0, u };
        const st = new StmtEmitter(this, env, run);
        o.push('    switch (self->hz_pc) {', '    case 0:;');
        st.block(fn.body, 2);
        o.push('        self->hz_pc = -1;', '        return;', '    default:', '        return;', '    }', '}', '');
    }

    // ── expression typing & emission ────────────────────────────────
    conv(r, target, node) {
        target = normType(target);
        const src = r.type;
        if (target === src) return r;
        if (isFixed16(target)) {
            if (r.constFloat !== undefined) return this.fixed16Const(r.constFloat, node);
            if (r.constInt !== undefined) return this.fixed16Const(r.constInt, node);
            if (isFloat(src)) return { code: `hz_q8_from_f32(${stripOuterParens(r.code)})`, type: 'fixed16' };
            if (isInt(src) || src === 'bool') return { code: `hz_q8_from_int(${stripOuterParens(r.code)})`, type: 'fixed16' };
            throw new CEmitError(`cannot convert '${src}' to fixed16`, node);
        }
        if (isFloat(target)) {
            if (isFixed16(src)) {
                if (r.constFixed16 !== undefined) return this.floatConst(r.constFixed16, node);
                return { code: `hz_q8_to_f32(${stripOuterParens(r.code)})`, type: 'float32' };
            }
            if (isInt(src) || src === 'bool') {
                if (r.constInt !== undefined) return this.floatConst(r.constInt, node);
                return { code: `hz_f32_from_int(${stripOuterParens(r.code)})`, type: 'float32' };
            }
            throw new CEmitError(`cannot convert '${src}' to float32`, node);
        }
        if (isInt(target)) {
            if (isFixed16(src)) return { code: `((${INT_TYPES[target].c})hz_q8_to_int(${stripOuterParens(r.code)}))`, type: target };
            if (isFloat(src)) return { code: `((${INT_TYPES[target].c})hz_f32_to_int(${stripOuterParens(r.code)}))`, type: target };
            if (isInt(src) || src === 'bool') return { code: r.code, type: target, constInt: r.constInt };
            throw new CEmitError(`cannot convert '${src}' to ${target}`, node);
        }
        if (target === 'bool') {
            if (isFloat(src) || isFixed16(src)) return { code: `(${r.code} != 0)`, type: 'bool' };
            if (isInt(src) || src === 'bool') return { code: r.code, type: 'bool' };
        }
        if (target === 'string' && src === 'string') return r;
        if (isArr(target) && isArr(src) && normType(elemOf(target)) === normType(elemOf(src))) return r;
        throw new CEmitError(`cannot convert '${src}' to '${target}'`, node);
    }

    floatConst(v, node) {
        let raw = Math.round(v * 65536);
        if (raw > F32_MAX_RAW || raw < -F32_MAX_RAW - 1) {
            this.warnings.push(`float constant ${v} out of hz_f32 range (+-32768); saturated` + (node && node.line ? ` (line ${node.line})` : ''));
            raw = raw > 0 ? F32_MAX_RAW : -F32_MAX_RAW - 1;
        }
        return { code: `((hz_f32)${raw < 0 ? `(${raw}L)` : `${raw}L`})`, type: 'float32', constFloat: v };
    }

    fixed16Const(v, node) {
        let raw = Math.round(v * 256);
        if (raw > Q8_MAX_RAW || raw < Q8_MIN_RAW) {
            this.warnings.push(`fixed16 constant ${v} out of Q8.8 range (-128..127.996); saturated` + (node && node.line ? ` (line ${node.line})` : ''));
            raw = raw > 0 ? Q8_MAX_RAW : Q8_MIN_RAW;
        }
        return { code: `((hz_q8)${raw < 0 ? `(${raw})` : `${raw}`})`, type: 'fixed16', constFixed16: v };
    }

    intLit(n) {
        if (n > 2147483647 && n <= 4294967295) return `((int32_t)0x${n.toString(16).toUpperCase()}UL)`;
        if (n > 4294967295) throw new CEmitError(`integer literal ${n} exceeds 32 bits`);
        if (n < 0) return `(${n}${n < -32768 ? 'L' : ''})`;
        return n > 32767 ? `${n}L` : `${n}`;
    }

    lookup(env, name, node) {
        const v = env.get(name);
        if (v) return v;
        if (env.unit && env.unit.fields.has(name)) {
            const f = env.unit.fields.get(name);
            return { kind: 'field', type: f.type, cname: `self->${f.name}`, len: f.len };
        }
        if (this.globals.has(name)) {
            const g = this.globals.get(name);
            return { kind: 'global', type: g.type, cname: name };
        }
        throw new CEmitError(`unknown identifier '${name}'`, node);
    }

    // Returns { code, type, constInt? }
    expr(node, env) {
        node = argVal(node);
        switch (node.type) {
            case 'IntegerLiteral': {
                const n = Number(node.value);
                return { code: this.intLit(n), type: 'int32', constInt: n };
            }
            case 'FloatLiteral': return this.floatConst(Number(node.value), node);
            case 'BooleanLiteral': return { code: node.value ? '1' : '0', type: 'bool' };
            case 'StringLiteral': return { code: strLit(node.value), type: 'string' };
            case 'CharacterLiteral': {
                const n = typeof node.value === 'string' ? node.value.codePointAt(0) : Number(node.value);
                return { code: String(n), type: 'uint8', constInt: n };
            }
            case 'Identifier': {
                const v = this.lookup(env, node.name, node);
                return { code: v.cname, type: v.type, lval: true, ext: v.kind === 'extern' };
            }
            case 'MemberAccess': return this.memberAccess(node, env);
            case 'IndexAccess': {
                if (node.wrap) throw new CEmitError('wrapping index access is not supported', node);
                const o = this.expr(node.object, env);
                const idxs = (node.indices && node.indices.length > 0) ? node.indices : [node.index];
                let code = o.code;
                let curType = o.type;
                for (const rawIdx of idxs) {
                    if (!isArr(curType)) throw new CEmitError('indexing a non-array value', node);
                    const idx = this.conv(this.expr(rawIdx, env), 'int32', node);
                    code = `${code}[${stripOuterParens(idx.code)}]`;
                    curType = elemOf(curType);
                }
                return { code, type: curType, lval: true };
            }
            case 'UnaryExpression': return this.unary(node, env);
            case 'CastExpression': {
                const target = this.checkType(node.targetType, node);
                return this.conv(this.expr(node.expression, env), target, node);
            }
            case 'BinaryExpression': return this.binary(node, env);
            case 'TernaryExpression': {
                const c = this.expr(node.test, env);
                let a = this.expr(node.consequent, env), b = this.expr(node.alternate, env);
                if (isFixed16(a.type) && (isFixed16(b.type) || b.constFloat !== undefined || b.constInt !== undefined)) {
                    a = this.conv(a, 'fixed16', node); b = this.conv(b, 'fixed16', node);
                } else if (isFixed16(b.type) && (a.constFloat !== undefined || a.constInt !== undefined)) {
                    a = this.conv(a, 'fixed16', node); b = this.conv(b, 'fixed16', node);
                } else if (isFloat(a.type) || isFloat(b.type) || isFixed16(a.type) || isFixed16(b.type)) {
                    a = this.conv(a, 'float32', node); b = this.conv(b, 'float32', node);
                }
                const t = a.type === b.type ? a.type : (isNumeric(a.type) && isNumeric(b.type) ? 'int32' : a.type);
                return { code: `(${stripOuterParens(this.truth(c))} ? ${a.code} : ${b.code})`, type: t };
            }
            case 'FunctionCall': return this.call(node, env);
            case 'UpdateExpression': {
                const t = this.expr(node.argument, env);
                if (!isInt(t.type)) throw new CEmitError(`'${node.operator}' is only supported on integers`, node);
                return { code: `(${t.code}${node.operator})`, type: t.type };
            }
            case 'ListLiteral':
            case 'DictLiteral':
                throw new CEmitError('dynamic list/dict literals are not supported by the lowspec C target', node);
            case 'InterpolatedStringLiteral':
                throw new CEmitError('string interpolation is not supported by the lowspec C target', node);
            default:
                throw new CEmitError(`unsupported expression '${node.type}' for the lowspec C target`, node);
        }
    }

    truth(r) {
        if (isFloat(r.type) || isFixed16(r.type)) return `(${r.code} != 0)`;
        return r.code;
    }

    memberAccess(node, env) {
        const obj = argVal(node.object);
        if (obj.type === 'Identifier' && obj.name === 'this') {
            if (!env.unit || !env.unit.fields.has(node.member)) throw new CEmitError(`unknown field 'this.${node.member}'`, node);
            const f = env.unit.fields.get(node.member);
            return { code: `self->${f.name}`, type: f.type, lval: true };
        }
        const o = this.expr(obj, env);
        if (this.isExtern(o.type)) {
            const prop = ((this.symbols[o.type] || {}).properties || {})[node.member];
            if (prop) {
                const pt = normType(prop.type);
                if (this.isExtern(pt)) return { code: `/*ext*/`, type: pt, ext: true };
                const getter = `${this.ns}_${o.type}_get_${node.member}()`;
                const setter = `${this.ns}_${o.type}_set_${node.member}`;
                return { code: getter, type: pt, lval: true, extPropSetter: setter };
            }
        }
        throw new CEmitError(`unsupported member access '.${node.member}'`, node);
    }

    unary(node, env) {
        const v = this.expr(node.operand, env);
        const op = node.operator === 'not' ? '!' : node.operator;
        if (op === '!') return { code: `(!${this.truth(v)})`, type: 'bool' };
        if (op === '-') {
            if (isFixed16(v.type)) {
                if (v.constFixed16 !== undefined) return this.fixed16Const(-v.constFixed16, node);
                return { code: `hz_q8_neg(${stripOuterParens(v.code)})`, type: 'fixed16' };
            }
            if (isFloat(v.type)) {
                if (v.constFloat !== undefined) return this.floatConst(-v.constFloat, node);
                return { code: `hz_f32_neg(${stripOuterParens(v.code)})`, type: 'float32' };
            }
            const ci = v.constInt !== undefined ? -v.constInt : undefined;
            return { code: ci !== undefined ? this.intLit(ci) : `(-${v.code})`, type: isInt(v.type) ? v.type : 'int32', constInt: ci };
        }
        if (op === '+') return v;
        if (op === '~') {
            if (!isInt(v.type)) throw new CEmitError("'~' needs an integer", node);
            return { code: `(~${v.code})`, type: v.type };
        }
        throw new CEmitError(`unsupported unary operator '${node.operator}'`, node);
    }

    promote(a, b) {
        if (a === 'uint32' || b === 'uint32') return 'uint32';
        return 'int32';
    }

    binary(node, env) {
        let op = node.operator;
        if (op === 'and') op = '&&';
        if (op === 'or') op = '||';
        const l = this.expr(node.left, env), r = this.expr(node.right, env);
        if (op === '&&' || op === '||') return { code: `(${this.truth(l)} ${op} ${this.truth(r)})`, type: 'bool' };
        if (['==', '!=', '<', '>', '<=', '>='].includes(op)) {
            if (l.type === 'string' || r.type === 'string') {
                if (op === '==') return { code: `(hz_streq(${l.code}, ${r.code}))`, type: 'bool' };
                if (op === '!=') return { code: `(!hz_streq(${l.code}, ${r.code}))`, type: 'bool' };
                throw new CEmitError(`operator '${op}' is not supported on strings in lowspec C`, node);
            }
            if ((isFixed16(l.type) && (isFixed16(r.type) || isInt(r.type) || r.constFloat !== undefined)) ||
                (isFixed16(r.type) && (isInt(l.type) || l.constFloat !== undefined))) {
                const a = this.conv(l, 'fixed16', node), b = this.conv(r, 'fixed16', node);
                return { code: `(${a.code} ${op} ${b.code})`, type: 'bool' };
            }
            if (isFloat(l.type) || isFloat(r.type) || isFixed16(l.type) || isFixed16(r.type)) {
                const a = this.conv(l, 'float32', node), b = this.conv(r, 'float32', node);
                return { code: `(${a.code} ${op} ${b.code})`, type: 'bool' };
            }
            return { code: `(${l.code} ${op} ${r.code})`, type: 'bool' };
        }
        if (['+', '-', '*', '/', '%'].includes(op)) {
            if ((isFixed16(l.type) && (isFixed16(r.type) || isInt(r.type) || r.constFloat !== undefined)) ||
                (isFixed16(r.type) && (isInt(l.type) || l.constFloat !== undefined))) {
                return this.fixed16Arith(op, l, r, node);
            }
            if (isFloat(l.type) || isFloat(r.type) || isFixed16(l.type) || isFixed16(r.type)) return this.floatArith(op, l, r, node);
            if (!(isNumeric(l.type) || l.type === 'bool') || !(isNumeric(r.type) || r.type === 'bool')) {
                throw new CEmitError(`operator '${op}' is not supported on '${l.type}' and '${r.type}'`, node);
            }
            let ci;
            if (l.constInt !== undefined && r.constInt !== undefined) {
                if (op === '+') ci = l.constInt + r.constInt;
                else if (op === '-') ci = l.constInt - r.constInt;
                else if (op === '*') ci = l.constInt * r.constInt;
            }
            return { code: `(${l.code} ${op} ${r.code})`, type: this.promote(l.type, r.type), constInt: ci };
        }
        if (['&', '|', '^', '<<', '>>'].includes(op)) {
            if (!isInt(l.type) || !isInt(r.type)) throw new CEmitError(`operator '${op}' needs integers`, node);
            return { code: `(${l.code} ${op} ${r.code})`, type: this.promote(l.type, r.type) };
        }
        throw new CEmitError(`unsupported binary operator '${node.operator}'`, node);
    }

    fixed16Arith(op, l, r, node) {
        if (op === '%') throw new CEmitError("'%' is not supported on fixed16 in the lowspec C target", node);
        const a = this.conv(l, 'fixed16', node), b = this.conv(r, 'fixed16', node);
        const fn = { '+': 'add', '-': 'sub', '*': 'mul', '/': 'div' }[op];
        return { code: `hz_q8_${fn}(${stripOuterParens(a.code)}, ${stripOuterParens(b.code)})`, type: 'fixed16' };
    }

    floatArith(op, l, r, node) {
        if (op === '%') throw new CEmitError("'%' is not supported on floats in the lowspec C target", node);
        const lf = isFloat(l.type), rf = isFloat(r.type);
        // float * int / int * float: exact plain integer multiply on the raw value.
        if (op === '*' && lf !== rf) {
            const f = lf ? l : r, i = lf ? r : l;
            return { code: `((hz_f32)(${f.code} * ${i.code}))`, type: 'float32' };
        }
        const a = this.conv(l, 'float32', node), b = this.conv(r, 'float32', node);
        const fn = { '+': 'add', '-': 'sub', '*': 'mul', '/': 'div' }[op];
        return { code: `hz_f32_${fn}(${stripOuterParens(a.code)}, ${stripOuterParens(b.code)})`, type: 'float32' };
    }

    // Classifies a call: returns { kind: 'frame' } | { kind: 'seconds', arg } | null
    waitKind(node, env) {
        node = argVal(node);
        if (node && node.type === 'AwaitExpression') node = argVal(node.expression);
        if (!node || node.type !== 'FunctionCall') return null;
        let c = node.callee;
        if (c.type === 'MemberAccess' && this.isCtxMember(c, env, 'waitForNextFrame')) return { kind: 'frame' };
        if (c.type === 'MemberAccess' && c.member === 'get' && (node.args || []).length === 0) {
            const inner = argVal(c.object);
            if (inner.type === 'FunctionCall' && inner.callee.type === 'MemberAccess' && this.isCtxMember(inner.callee, env, 'waitSeconds')) {
                return { kind: 'seconds', arg: argVal(inner.args[0]) };
            }
        }
        if (c.type === 'MemberAccess' && this.isCtxMember(c, env, 'waitSeconds')) return { kind: 'seconds', arg: argVal(node.args[0]) };
        return null;
    }
    isCtxMember(c, env, name) {
        if (c.member !== name) return false;
        const obj = argVal(c.object);
        if (obj.type !== 'Identifier') return false;
        const v = env.get(obj.name);
        return !!v && v.kind === 'extern' && !!((this.symbols[v.type] || {}).methods || {})[name];
    }

    reorderCallArgs(rawArgs, paramSpecs, calleeName, node) {
        if (!rawArgs || rawArgs.length === 0) return [];
        const hasNamed = rawArgs.some((a) => a && a.name);
        if (!hasNamed) return rawArgs.map(argVal);
        if (!paramSpecs || paramSpecs.length === 0) return rawArgs.map(argVal);
        const paramNames = paramSpecs.map((p) => (typeof p === 'string' ? null : (p && p.name) || null));
        if (!paramNames.some(Boolean)) return rawArgs.map(argVal);
        const slots = new Array(paramSpecs.length).fill(undefined);
        let posIdx = 0;
        let seenNamed = false;
        for (const a of rawArgs) {
            if (a && a.name) {
                seenNamed = true;
                const idx = paramNames.indexOf(a.name);
                if (idx === -1) {
                    throw new CEmitError(`unknown named argument '${a.name}' calling '${calleeName}'`, node);
                }
                if (slots[idx] !== undefined) {
                    throw new CEmitError(`duplicate argument '${a.name}' calling '${calleeName}'`, node);
                }
                slots[idx] = argVal(a);
            } else {
                if (seenNamed) {
                    throw new CEmitError(`positional argument cannot follow named argument calling '${calleeName}'`, node);
                }
                if (posIdx >= slots.length) {
                    throw new CEmitError(`too many arguments calling '${calleeName}'`, node);
                }
                slots[posIdx++] = argVal(a);
            }
        }
        while (slots.length > 0 && slots[slots.length - 1] === undefined) {
            slots.pop();
        }
        for (let i = 0; i < slots.length; i++) {
            if (slots[i] === undefined) {
                throw new CEmitError(`missing argument for parameter '${paramNames[i] || i}' calling '${calleeName}'`, node);
            }
        }
        return slots;
    }

    call(node, env) {
        const callee = node.callee;
        const rawArgs = node.args || [];
        if (callee.type === 'MemberAccess') {
            if (callee.member === 'as' && node.typeArgs && node.typeArgs.length === 1) {
                const target = this.checkType(node.typeArgs[0], node);
                return this.conv(this.expr(callee.object, env), target, node);
            }
            if (this.waitKind(node, env)) throw new CEmitError('waitForNextFrame/waitSeconds must be used as a statement or a direct initializer inside `run`', node);
            const obj = argVal(callee.object);
            if (obj.type === 'Identifier' && obj.name === 'this') {
                const m = env.unit && env.unit.methods.get(callee.member);
                if (!m) throw new CEmitError(`unknown method 'this.${callee.member}'`, node);
                if (m === env.unit.run) throw new CEmitError("'run' cannot be called directly", node);
                return this.unitCall(m, rawArgs, env, node);
            }
            if (obj.type === 'Identifier' && obj.name === 'Math') {
                const args = rawArgs.map(argVal);
                if ((callee.member === 'sin' || callee.member === 'cos' || callee.member === 'abs') && args.length === 1) {
                    const a = this.conv(this.expr(args[0], env), 'float32', node);
                    return { code: `hz_f32_${callee.member}(${stripOuterParens(a.code)})`, type: 'float32' };
                }
                throw new CEmitError(`'Math.${callee.member}' is not supported by the lowspec C target`, node);
            }
            // extern: ctx.method(..) / ctx.member.method(..), or handle.method(..)
            let owner = null;
            let handleArg = null;
            if (obj.type === 'Identifier') {
                const v = this.lookup(env, obj.name, node);
                if (v.kind === 'extern') owner = v.type;
                else if (this.isManifestType(v.type)) {
                    owner = v.type;
                    handleArg = v.cname;
                }
            } else if (obj.type === 'MemberAccess') {
                const base = argVal(obj.object);
                let matchedCtxMember = false;
                if (base.type === 'Identifier') {
                    const v = env.get(base.name);
                    if (v && v.kind === 'extern') {
                        const prop = ((this.symbols[v.type] || {}).properties || {})[obj.member];
                        if (prop) {
                            owner = prop.type;
                            matchedCtxMember = true;
                        }
                    }
                }
                if (!matchedCtxMember) {
                    const r = this.expr(obj, env);
                    if (this.isManifestType(r.type) && !r.ext) {
                        owner = r.type;
                        handleArg = stripOuterParens(r.code);
                    }
                }
            } else {
                const r = this.expr(obj, env);
                if (this.isManifestType(r.type) && !r.ext) {
                    owner = r.type;
                    handleArg = stripOuterParens(r.code);
                }
            }
            if (owner) {
                const sym = this.symbols[owner] || {};
                const md = (sym.methods || {})[callee.member];
                if (!md && this.isExtern(owner)) {
                    throw new CEmitError(`'${owner}' has no method '${callee.member}' in the plugin manifest`, node);
                }
                const effMd = md || { returnType: 'void' };
                const ptypes = effMd.params || effMd.parameters || null;
                const orderedArgs = this.reorderCallArgs(rawArgs, ptypes, callee.member, node);
                const cargs = orderedArgs.map((a, i) => {
                    const r = this.expr(a, env);
                    const pt = ptypes && ptypes[i] ? normType(typeof ptypes[i] === 'string' ? ptypes[i] : ptypes[i].type) : null;
                    return stripOuterParens((pt ? this.conv(r, pt, node) : r).code);
                });
                if (handleArg !== null) cargs.unshift(handleArg);
                const rawRt = effMd.returnType || 'void';
                let fnSuffix = callee.member;
                let rt = normType(rawRt);
                if ((rawRt === 'T' || rawRt === '<T>') && node.typeArgs && node.typeArgs.length === 1) {
                    const ta = normType(node.typeArgs[0]);
                    this.checkType(ta, node);
                    fnSuffix = `${callee.member}_${ta}`;
                    rt = ta;
                }
                return {
                    code: `${this.externCName(owner)}_${fnSuffix}(${cargs.join(', ')})`,
                    type: rt === 'void' ? 'void' : this.checkType(rt, node),
                };
            }
            // unit-typed field or local: sub.method(...)
            if (obj.type === 'Identifier') {
                const v = this.lookup(env, obj.name, node);
                if (this.units.has(v.type)) {
                    const targetUnit = this.units.get(v.type);
                    const m = targetUnit.methods.get(callee.member);
                    if (!m) throw new CEmitError(`unknown method '${v.type}.${callee.member}'`, node);
                    if (m === targetUnit.run) throw new CEmitError("'run' cannot be called directly", node);
                    const selfArg = v.kind === 'local' && v.isPtr ? v.cname : `&(${v.cname})`;
                    return this.unitCall(m, rawArgs, env, node, false, selfArg);
                }
            }
            throw new CEmitError(`unsupported call target '${callee.member}'`, node);
        }
        if (callee.type === 'Identifier' && env.unit && env.unit.methods.has(callee.name)) {
            const m = env.unit.methods.get(callee.name);
            if (m === env.unit.run) throw new CEmitError("'run' cannot be called directly", node);
            return this.unitCall(m, rawArgs, env, node);
        }
        if (callee.type === 'Identifier' && this.funcs.has(callee.name)) {
            return this.unitCall(this.funcs.get(callee.name), rawArgs, env, node, true);
        }
        throw new CEmitError(`unsupported call${callee.name ? ` to '${callee.name}'` : ''}`, node);
    }

    unitCall(m, rawArgs, env, node, isFree = false, selfExpr = 'self') {
        const args = this.reorderCallArgs(rawArgs, m.params, m.name, node);
        const cargs = [];
        let ai = 0;
        for (const p of m.params) {
            if (this.isContextExtern(p.type)) { ai++; continue; }
            if (ai >= args.length) throw new CEmitError(`too few arguments calling '${m.name}'`, node);
            const r = this.expr(args[ai++], env);
            if (this.units.has(p.type)) {
                cargs.push(`&(${stripOuterParens(r.code)})`);
            } else {
                cargs.push(stripOuterParens(this.conv(r, p.type, node).code));
            }
        }
        if (ai < args.length) throw new CEmitError(`too many arguments calling '${m.name}'`, node);
        if (!isFree) cargs.unshift(selfExpr);
        return { code: `${m.cname}(${cargs.join(', ')})`, type: m.ret };
    }
}

class Env {
    constructor() {
        this.scopes = [];
        this.unit = null;
    }
    push() { this.scopes.push(new Map()); }
    pop() { this.scopes.pop(); }
    declare(name, info) { this.scopes[this.scopes.length - 1].set(name, info); }
    get(name) {
        for (let i = this.scopes.length - 1; i >= 0; i--) if (this.scopes[i].has(name)) return this.scopes[i].get(name);
        return null;
    }
}

/** Pre-pass: collects every declaration in `run` as a struct field with a unique name. */
class RunScan {
    constructor(em, unit) {
        this.em = em;
        this.unit = unit;
        this.locals = [];
        this.used = new Set();
    }
    unique(name) {
        let c = `r_${name}`, i = 2;
        while (this.used.has(c) || this.unit.fields.has(c)) c = `r_${name}_${i++}`;
        this.used.add(c);
        return c;
    }
    declare(d) {
        const arr = this.em.arrayLen(d);
        const type = this.em.checkType(d.varType === 'auto' ? this.em.inferLiteralType(d.value) : d.varType, d);
        if (isArr(type) && !arr) throw new CEmitError(`array '${d.name}' must be declared as a fixed-size array '[T; N]' in lowspec`, d);
        this.locals.push({ name: d.name, type, len: arr ? arr.n : 0, dims: arr ? arr.dims : null, cname: this.unique(d.name), node: d });
        return this.locals[this.locals.length - 1];
    }
    scanBlock(stmts) {
        for (const s of stmts || []) this.scan(s);
    }
    scan(s) {
        if (!s) return;
        switch (s.type) {
            case 'VariableDeclaration': {
                const l = this.declare(s);
                s._runLocal = l;
                break;
            }
            case 'IfStatement': this.scanBlock(s.consequent); this.scanBlock(s.alternate); break;
            case 'WhileStatement': case 'LoopStatement': this.scanBlock(s.body); break;
            case 'ForStatement':
                if (s.init && s.init.type === 'VariableDeclaration') { s.init._runLocal = this.declare(s.init); }
                this.scanBlock(s.body);
                break;
            case 'ForRangeStatement': {
                const l = this.declare({ name: s.id, varType: s.varType || 'int32', value: null, line: s.line, column: s.column });
                s._runLocal = l;
                this.scanBlock(s.body);
                break;
            }
            default: break;
        }
    }
}

class StmtEmitter {
    constructor(em, env, run) {
        this.em = em;
        this.env = env;
        this.run = run; // null for plain functions
        this.o = em.out;
    }
    line(ind, text) { this.o.push('    '.repeat(ind) + text); }

    block(stmts, ind) {
        this.env.push();
        if (!this.run && stmts && stmts.length > 0) {
            // Hoist all block-local variable declarations to the top of the block (strict C89 for cc65 / 816-tcc)
            for (const s of stmts) {
                if (!s || Array.isArray(s) || s.type !== 'VariableDeclaration') continue;
                const { arr, type } = this.declareLocal(s);
                if (arr) {
                    const dimsStr = (arr.dims || [arr.n]).map((n) => `[${n}]`).join('');
                    this.line(ind, `${this.em.cType(baseElemOf(type), s)} ${s.name}${dimsStr};`);
                } else if (this.em.units.has(type)) {
                    this.line(ind, `${type} ${s.name};`);
                } else {
                    this.line(ind, `${this.em.cType(type, s)} ${s.name};`);
                }
                s._hoisted = true;
            }
        }
        for (const s of stmts || []) this.stmt(s, ind);
        this.env.pop();
    }

    declareLocal(d) {
        const em = this.em;
        const arr = em.arrayLen(d);
        const type = em.checkType(d.varType === 'auto' ? em.inferLiteralType(d.value) : d.varType, d);
        return { arr, type };
    }

    stmt(s, ind) {
        const em = this.em, env = this.env;
        if (Array.isArray(s)) return;
        switch (s.type) {
            case 'VariableDeclaration': return this.varDecl(s, ind);
            case 'Assignment': return this.assign(s, ind);
            case 'UpdateExpression':
            case 'FunctionCall': {
                const w = this.run && em.waitKind(s, env);
                if (w) return this.emitWait(w, null, ind, s);
                const r = em.expr(s, env);
                this.line(ind, `${stripOuterParens(r.code)};`);
                return;
            }
            case 'IfStatement': return this.ifStmt(s, ind);
            case 'WhileStatement': {
                if (s.isConcurrent) throw new CEmitError('concurrent loops are not supported', s);
                this.line(ind, `while (${stripOuterParens(em.truth(em.expr(s.test, env)))}) {`);
                this.block(s.body, ind + 1);
                this.line(ind, '}');
                return;
            }
            case 'LoopStatement':
                this.line(ind, 'for (;;) {');
                this.block(s.body, ind + 1);
                this.line(ind, '}');
                return;
            case 'ForStatement': return this.forStmt(s, ind);
            case 'ForRangeStatement': return this.forRange(s, ind);
            case 'ReturnStatement': {
                if (this.run) {
                    this.line(ind, 'self->hz_pc = -1;');
                    this.line(ind, 'return;');
                    return;
                }
                if (s.argument && s.argument.type !== 'VoidLiteral') {
                    const r = em.conv(em.expr(s.argument, env), env.ret, s);
                    this.line(ind, `return ${stripOuterParens(r.code)};`);
                } else this.line(ind, 'return;');
                return;
            }
            case 'BreakStatement': this.line(ind, 'break;'); return;
            case 'ContinueStatement': this.line(ind, 'continue;'); return;
            case 'VoidLiteral': return;
            default:
                throw new CEmitError(`unsupported statement '${s.type}' for the lowspec C target`, s);
        }
    }

    emitWait(w, assignTo, ind, node) {
        const em = this.em;
        const n = ++this.run.counter;
        if (w.kind === 'frame') {
            this.line(ind, `self->hz_pc = ${n};`);
            this.line(ind, 'return;');
            this.line(ind, `case ${n}:;`);
            if (assignTo) {
                let dtExpr = 'hz_f32_to_int(Serpent_Time_frameDtFixed())';
                if (assignTo.float) dtExpr = 'Serpent_Time_frameDtFixed()';
                else if (assignTo.fixed === 'fixed16') dtExpr = 'hz_q8_from_f32(Serpent_Time_frameDtFixed())';
                else if (assignTo.fixed === 'fixed32') dtExpr = 'Serpent_Time_frameDtFixed()';
                this.line(ind, `${assignTo.code} = ${dtExpr};`);
            }
            return;
        }
        const secs = em.conv(em.expr(w.arg, this.env), 'float32', node);
        this.line(ind, `self->hz_wait = hz_f32_frames(${stripOuterParens(secs.code)}, Serpent_Time_frameDtFixed());`);
        this.line(ind, `case ${n}:;`);
        this.line(ind, 'if (self->hz_wait > 0) {');
        this.line(ind + 1, '--self->hz_wait;');
        this.line(ind + 1, `self->hz_pc = ${n};`);
        this.line(ind + 1, 'return;');
        this.line(ind, '}');
    }

    varDecl(d, ind) {
        const em = this.em, env = this.env;
        const { arr, type } = this.declareLocal(d);
        if (this.run) {
            const l = d._runLocal;
            if (!l) throw new CEmitError(`internal: undeclared run local '${d.name}'`, d);
            env.declare(d.name, { kind: 'field', type: l.type, cname: `self->${l.cname}`, len: l.len });
            const target = `self->${l.cname}`;
            if (arr) {
                if (arr.init) em.emitFill(target, { type, node: d }, arr.n, arr.init, env, '    '.repeat(ind));
                else em.emitZeroFill(target, '    '.repeat(ind));
                return;
            }
            if (em.units.has(type)) {
                this.line(ind, `${type}_init(&${target});`);
                return;
            }
            if (!d.value) return;
            const w = em.waitKind(d.value, env);
            if (w) {
                if (w.kind === 'frame') {
                    this.emitWait(w, { code: target, float: isFloat(type), fixed: type }, ind, d);
                    return;
                }
                throw new CEmitError('waitSeconds yields no value', d);
            }
            const r = em.conv(em.expr(d.value, env), type, d);
            this.line(ind, `${target} = ${stripOuterParens(r.code)};`);
            return;
        }
        // plain function local
        if (arr) {
            const dimsStr = (arr.dims || [arr.n]).map((n) => `[${n}]`).join('');
            env.declare(d.name, { kind: 'local', type, cname: d.name, len: arr.n, dims: arr.dims });
            if (!d._hoisted) this.line(ind, `${em.cType(baseElemOf(type), d)} ${d.name}${dimsStr};`);
            if (arr.init) em.emitFill(d.name, { type, node: d }, arr.n, arr.init, env, '    '.repeat(ind));
            else em.emitZeroFill(d.name, '    '.repeat(ind));
            return;
        }
        if (em.units.has(type)) {
            env.declare(d.name, { kind: 'local', type, cname: d.name });
            if (!d._hoisted) this.line(ind, `${type} ${d.name};`);
            this.line(ind, `${type}_init(&${d.name});`);
            return;
        }
        if (!d.value) {
            env.declare(d.name, { kind: 'local', type, cname: d.name });
            if (!d._hoisted) this.line(ind, `${em.cType(type, d)} ${d.name};`);
            return;
        }
        if (em.waitKind(d.value, env)) throw new CEmitError('waits are only allowed inside the unit `run` method', d);
        const r = em.conv(em.expr(d.value, env), type, d);
        env.declare(d.name, { kind: 'local', type, cname: d.name });
        if (d._hoisted) {
            this.line(ind, `${d.name} = ${stripOuterParens(r.code)};`);
        } else {
            this.line(ind, `${em.cType(type, d)} ${d.name} = ${stripOuterParens(r.code)};`);
        }
    }

    assign(s, ind) {
        const em = this.em, env = this.env;
        const t = em.expr(s.target, env);
        if (!t.lval) throw new CEmitError('invalid assignment target', s);
        if (this.run && s.operator === '=') {
            const w = em.waitKind(s.value, env);
            if (w) {
                if (w.kind !== 'frame') throw new CEmitError('waitSeconds yields no value', s);
                this.emitWait(w, { code: t.code, float: isFloat(t.type), fixed: t.type }, ind, s);
                return;
            }
        }
        const op = s.operator;
        if (t.extPropSetter) {
            if (op === '=') {
                const r = em.conv(em.expr(s.value, env), t.type, s);
                this.line(ind, `${t.extPropSetter}(${stripOuterParens(r.code)});`);
                return;
            }
            const bop = op.slice(0, -1);
            if (isFloat(t.type)) {
                const r = em.floatArith(bop, t, em.expr(s.value, env), s);
                this.line(ind, `${t.extPropSetter}(${stripOuterParens(r.code)});`);
                return;
            }
            const v = em.conv(em.expr(s.value, env), t.type, s);
            this.line(ind, `${t.extPropSetter}(${t.code} ${bop} ${v.code});`);
            return;
        }
        if (op === '=') {
            const r = em.conv(em.expr(s.value, env), t.type, s);
            this.line(ind, `${t.code} = ${stripOuterParens(r.code)};`);
            return;
        }
        const bop = op.slice(0, -1);
        if (isFloat(t.type)) {
            const r = em.floatArith(bop, t, em.expr(s.value, env), s);
            this.line(ind, `${t.code} = ${stripOuterParens(r.code)};`);
            return;
        }
        const v = em.expr(s.value, env);
        if (isFloat(v.type)) throw new CEmitError(`'${op}' of a float into integer '${t.code}' needs an explicit conversion`, s);
        this.line(ind, `${t.code} ${op} ${stripOuterParens(v.code)};`);
    }

    ifStmt(s, ind) {
        const em = this.em, env = this.env;
        this.line(ind, `if (${stripOuterParens(em.truth(em.expr(s.test, env)))}) {`);
        this.block(s.consequent, ind + 1);
        let alt = s.alternate;
        while (alt && alt.length === 1 && alt[0] && alt[0].type === 'IfStatement') {
            const n = alt[0];
            this.line(ind, `} else if (${stripOuterParens(em.truth(em.expr(n.test, env)))}) {`);
            this.block(n.consequent, ind + 1);
            alt = n.alternate;
        }
        if (alt && alt.length) {
            this.line(ind, '} else {');
            this.block(alt, ind + 1);
        }
        this.line(ind, '}');
    }

    forHeaderStmt(n) {
        // Renders an init/update clause (assignment or expression) without trailing ';'
        const em = this.em, env = this.env;
        if (!n) return '';
        if (n.type === 'Assignment') {
            const t = em.expr(n.target, env);
            const op = n.operator;
            if (op === '=') return `${t.code} = ${stripOuterParens(em.conv(em.expr(n.value, env), t.type, n).code)}`;
            if (isFloat(t.type)) return `${t.code} = ${stripOuterParens(em.floatArith(op.slice(0, -1), t, em.expr(n.value, env), n).code)}`;
            return `${t.code} ${op} ${stripOuterParens(em.expr(n.value, env).code)}`;
        }
        return stripOuterParens(em.expr(n, env).code);
    }

    forStmt(s, ind) {
        const em = this.em, env = this.env;
        env.push();
        let init = '';
        if (s.init && s.init.type === 'VariableDeclaration') {
            const d = s.init;
            const { type } = this.declareLocal(d);
            if (isArr(type)) throw new CEmitError('arrays cannot be declared in a for header', d);
            const r = em.conv(em.expr(d.value, env), type, d);
            if (this.run) {
                const l = d._runLocal;
                env.declare(d.name, { kind: 'field', type, cname: `self->${l.cname}` });
                init = `self->${l.cname} = ${stripOuterParens(r.code)}`;
            } else {
                env.declare(d.name, { kind: 'local', type, cname: d.name });
                init = `${em.cType(type, d)} ${d.name} = ${stripOuterParens(r.code)}`;
            }
        } else init = this.forHeaderStmt(s.init);
        const test = s.test ? stripOuterParens(em.truth(em.expr(s.test, env))) : '';
        const upd = this.forHeaderStmt(s.update);
        this.line(ind, `for (${init}; ${test}; ${upd}) {`);
        this.block(s.body, ind + 1);
        this.line(ind, '}');
        env.pop();
    }

    forRange(s, ind) {
        const em = this.em, env = this.env;
        env.push();
        const type = em.checkType(s.varType || 'int32', s);
        const st = em.conv(em.expr(s.start, env), type, s), en = em.conv(em.expr(s.end, env), type, s);
        let name;
        let decl = '';
        if (this.run) {
            const l = s._runLocal;
            name = `self->${l.cname}`;
            env.declare(s.id, { kind: 'field', type, cname: name });
        } else {
            name = s.id;
            decl = `${em.cType(type, s)} `;
            env.declare(s.id, { kind: 'local', type, cname: name });
        }
        this.line(ind, `for (${decl}${name} = ${stripOuterParens(st.code)}; ${name} ${s.inclusive ? '<=' : '<'} ${en.code}; ++${name}) {`);
        this.block(s.body, ind + 1);
        this.line(ind, '}');
        env.pop();
    }
}

/**
 * @param {object} program  Horizon AST (Program)
 * @param {{manifest?: object, profile?: string, headerOut?: string|null}} [opts]
 * @returns {string | {source: string, header: string}} C99 source (or {source, header} when headerOut is given)
 */
export function emitC(program, { manifest = {}, profile = 'lowspec', headerOut = null } = {}) {
    if (profile !== 'lowspec') throw new CEmitError(`unsupported C profile '${profile}'`);
    const em = new Emitter(program, manifest);
    const out = em.emit(headerOut);
    emitC.lastWarnings = em.warnings;
    return out;
}

export default emitC;
