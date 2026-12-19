/**
 * Horizon WASM Emitter
 * 
 * Compiles Horizon AST to WebAssembly bytecode using Binaryen.js.
 * Implicit modules are declared as WASM imports, not compiled in.
 * 
 * This is the WASM equivalent of CppEmitter.js.
 */

import binaryen from 'binaryen';
import { WasmMemory } from './WasmMemory.js';
import { getAllImports, wasmTypeFromString, getImportSignature } from '../../runtime/wasm/imports.js';
import fs from 'fs';
import { pluginRegistry } from '../../plugins/registry.js';
import * as ModuleRegistry from '../../modules/registry.js';
import { WgslEmitter } from './WgslEmitter.js';

export class WasmEmitter {
    constructor(options = {}) {
        this.fastMode = Boolean(options.fastMode);
        this.module = new binaryen.Module();
        this.memory = new WasmMemory();
        this.unitNames = new Set();
        this.structNames = new Set();
        this.topLevelFunctions = new Map();
        this.topLevelGlobals = new Map(); // name -> { globalName, wasmType, horizonType }
        this._topLevelVarDecls = new Set(); // AST nodes for top-level VariableDeclarations
        this.functionIndex = 0;
        this.localVars = [];        // stack of Maps for scoped locals
        this.currentLocals = null;  // current function's local var map
        this.localCounter = 0;
        this.globalStrings = new Map();
        this._tempCounter = 0;
        this._functionBodies = [];
        this._exportedFunctions = [];
        this.varTypeMap = new Map(); // tracks type of each scoped variable
        this.unitParents = new Map(); // tracks single-inheritance parents: unitName -> baseTypeName
        this.unitMethods = new Set(); // tracks defined methods: "unitName.methodName"
        this.ast = null;             // reference to AST
        this.loopStack = [];         // stack of active loop break/continue labels

        // Pre-register core Vector2 struct layout
        this.structNames.add('Vector2');
        this.memory.defineUnitLayout('Vector2', [
            { name: 'x', wasmType: 'f32', horizonType: 'float32' },
            { name: 'y', wasmType: 'f32', horizonType: 'float32' }
        ]);
    }

    _isDictType(t) {
        return !!(t && typeof t === 'string' && t.startsWith('{') && t.endsWith('}'));
    }

    _bufferElemType(t) {
        if (!t || typeof t !== 'string') return null;
        if (t === 'Bytes') return 'uint8';
        if (t.startsWith('Buffer<') && t.endsWith('>')) {
            const inner = t.slice(7, -1).trim();
            return inner === 'byte' ? 'uint8' : inner;
        }
        return null;
    }

    _bufferElemKind(elemType) {
        switch (elemType) {
            case 'uint8':
            case 'byte':
                return 0;
            case 'int32':
            case 'int':
                return 1;
            case 'uint32':
                return 2;
            case 'float32':
            case 'float':
                return 3;
            case 'float64':
            case 'double':
                return 4;
            default:
                return 1;
        }
    }

    _sharedInnerType(t) {
        if (!t || typeof t !== 'string') return null;
        if (t === 'Shared') return 'int32';
        if (t.startsWith('Shared<') && t.endsWith('>')) {
            return t.slice(7, -1).trim();
        }
        return null;
    }

    _unwrapBufferIndexChain(indexNode) {
        const indices = [];
        let cur = indexNode;
        while (cur && cur.type === 'IndexAccess') {
            indices.unshift(cur.index);
            cur = cur.object;
        }
        if (!cur || indices.length === 0) return null;
        const rootType = this._inferType(cur);
        const elemType = this._bufferElemType(rootType);
        if (!elemType) return null;
        return { rootObj: cur, indices, elemType };
    }

    _compileBufferFlatIndex(bufLocalIdx, indices) {
        const m = this.module;
        const idx0 = this._autoCast(this._compileExpression(indices[0]), binaryen.i32);
        if (indices.length === 1) {
            return idx0;
        }
        const idx1 = this._autoCast(this._compileExpression(indices[1]), binaryen.i32);
        const dim1 = m.call('horizon_buffer.buf_dim', [m.local.get(bufLocalIdx, binaryen.i32), m.i32.const(1)], binaryen.i32);
        const flat2d = m.i32.add(m.i32.mul(idx0, dim1), idx1);
        if (indices.length === 2) {
            return flat2d;
        }
        const idx2 = this._autoCast(this._compileExpression(indices[2]), binaryen.i32);
        const dim2 = m.call('horizon_buffer.buf_dim', [m.local.get(bufLocalIdx, binaryen.i32), m.i32.const(2)], binaryen.i32);
        return m.i32.add(m.i32.mul(flat2d, dim2), idx2);
    }

    _compileBufferFill(bufExpr, elemType, valExpr) {
        const m = this.module;
        if (elemType === 'float32' || elemType === 'float') {
            return m.call('horizon_buffer.buf_fill_f32', [bufExpr, this._autoCast(valExpr, binaryen.f32)], binaryen.none);
        }
        if (elemType === 'float64' || elemType === 'double') {
            return m.call('horizon_buffer.buf_fill_f64', [bufExpr, this._autoCast(valExpr, binaryen.f64)], binaryen.none);
        }
        return m.call('horizon_buffer.buf_fill_i32', [bufExpr, this._autoCast(valExpr, binaryen.i32)], binaryen.none);
    }

    // ─── Public API ──────────────────────────────────────────────

    /**
     * Compile an AST Program node to WASM binary.
     * Returns a Uint8Array of the .wasm bytecode.
     */
    emit(ast) {
        ast = this._monomorphizeAst(ast);
        this.ast = ast;
        this.wgslEmitter = new WgslEmitter(ast);
        this._gpuKernelCounter = 0;

        // First pass: collect declarations (unit/class/struct/fn names) and recursively collect string constants
        this._collectDeclarations(ast);
        this._collectStringConstants(ast);

        // Pre-register behavior function name strings and onUpdate callback names so they are included in setMemory data segments
        const units = ast.statements.filter(s => s.type === 'UnitDeclaration');
        for (const u of units) {
            const leafBehaviors = this._getUnitBehaviors(u);
            for (const leafName of leafBehaviors) {
                const behaviorFuncName = `${u.name}.behavior_${leafName}`;
                this.memory.addStringConstant(behaviorFuncName);
            }

            // Scan unit body, constructors, and behaviors for onUpdate callback registrations
            const scanOnUpdate = (stmts) => {
                for (const stmt of (stmts || [])) {
                    if (!stmt || typeof stmt !== 'object') continue;
                    if (stmt.type === 'Assignment' &&
                        stmt.target && stmt.target.type === 'MemberAccess' &&
                        stmt.target.member === 'onUpdate') {
                        const inletName = stmt.target.object.type === 'Identifier'
                            ? stmt.target.object.name
                            : this._flattenMemberAccess(stmt.target.object);
                        const callbackFuncName = `${u.name}.${inletName}.onUpdate_callback`;
                        this.memory.addStringConstant(callbackFuncName);
                    }
                    if (Array.isArray(stmt.body)) scanOnUpdate(stmt.body);
                }
            };
            scanOnUpdate(u.body);
        }

        // Pre-compile all @gpu ForRangeStatement kernels to WGSL so their shader strings are included in setMemory!
        this._precompiledGpuKernels = new Map();
        const precollectGpu = (node, localTypes) => {
            if (!node || typeof node !== 'object') return;
            if (Array.isArray(node)) {
                for (const item of node) precollectGpu(item, localTypes);
                return;
            }
            if (node.type === 'VariableDeclaration' && node.name && node.varType) {
                localTypes.set(node.name, node.varType);
            }
            if (node.type === 'ForRangeStatement' && (node.isGpu || (node.decorators || []).some(d => d.name === 'gpu'))) {
                const kernel = this.wgslEmitter.emitKernel(node, (n) => localTypes.get(n) || null);
                if (kernel) {
                    const kernelId = ++this._gpuKernelCounter;
                    const { offset: wgslPtr, length: wgslLen } = this.memory.addStringConstant(kernel.wgsl);
                    this._precompiledGpuKernels.set(node, { kernelId, kernel, wgslPtr, wgslLen });
                }
                return;
            }
            if (node.type === 'UnitDeclaration' || node.type === 'ClassDeclaration') {
                const unitTypes = new Map(localTypes);
                for (const m of (node.body || [])) {
                    if (m.type === 'VariableDeclaration' && m.name && m.varType) unitTypes.set(m.name, m.varType);
                }
                precollectGpu(node.body, unitTypes);
                return;
            }
            for (const k of Object.keys(node)) {
                if (k === '_sourceFile') continue;
                const v = node[k];
                if (v && typeof v === 'object') precollectGpu(v, localTypes);
            }
        };
        precollectGpu(ast.statements, new Map());

        // Define memory with all string segments (including WGSL shaders!) before compiling any functions
        const memCfg = this.memory.getMemoryConfig();
        const segments = this.memory.getDataSegments().map(seg => ({
            offset: this.module.i32.const(seg.offset),
            data: seg.bytes,
            passive: false,
        }));
        this.module.setMemory(memCfg.initial, memCfg.maximum, 'memory', segments, false, false, '');

        // Add globals: stack pointer, heap pointer
        this.module.addGlobal(
            '__sp', binaryen.i32, true,
            this.module.i32.const(this.memory.getInitialStackPointer())
        );
        this.module.addGlobal(
            '__hp', binaryen.i32, true,
            this.module.i32.const(this.memory.getHeapBase())
        );

        // Register all host imports
        this._registerImports();

        // Second pass: compile program (generates functions, constructor, top-level, WGSL kernels, etc.)
        this._compileProgram(ast);

        // Add helper functions
        this._addStringLengthHelper();

        // Validate
        if (!this.module.validate()) {
            console.error('[WasmEmitter] Module validation failed');
            console.error(this.module.emitText());
        }

        // Optimize (in web playground fastMode, tree-shake unused imports in ~5ms instead of full -O2)
        if (this.fastMode) {
            this.module.runPasses(['remove-unused-module-elements']);
        } else {
            this.module.optimize();
        }

        return this.module.emitBinary();
    }

    /**
     * Emit WAT text format (for debugging).
     */
    emitText(ast) {
        this.emit(ast);
        return this.module.emitText();
    }

    // ─── Import Registration ─────────────────────────────────────

    _registerImports() {
        const imports = getAllImports();
        for (const imp of imports) {
            const paramTypes = imp.params.map(p => wasmTypeFromString(binaryen, p));
            const resultType = imp.result && imp.result.length > 0
                ? wasmTypeFromString(binaryen, imp.result[0])
                : binaryen.none;
            const params = binaryen.createType(paramTypes);

            this.module.addFunctionImport(
                `${imp.namespace}.${imp.name}`,  // internal name
                imp.namespace,                     // module name
                imp.name,                          // function name
                params,
                resultType
            );
        }
    }

    // ─── Generics Monomorphization Pass ──────────────────────────

    _monomorphizeAst(ast) {
        if (!ast || !Array.isArray(ast.statements)) return ast;

        const genericDecls = new Map(); // baseName -> AST decl node
        for (const stmt of ast.statements) {
            if ((stmt.type === 'UnitDeclaration' || stmt.type === 'ClassDeclaration' ||
                 stmt.type === 'StructDeclaration' || stmt.type === 'FunctionDeclaration') &&
                stmt.genericParams && stmt.genericParams.length > 0) {
                genericDecls.set(stmt.name, stmt);
            }
        }
        if (genericDecls.size === 0) return ast;

        const splitArgs = (inner) => {
            const out = [];
            let depth = 0, cur = '';
            for (const ch of inner) {
                if (ch === '<' || ch === '[' || ch === '{') depth++;
                else if (ch === '>' || ch === ']' || ch === '}') depth--;
                if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; }
                else cur += ch;
            }
            if (cur.trim()) out.push(cur.trim());
            return out;
        };

        const parseGenericType = (t) => {
            if (!t || typeof t !== 'string') return null;
            const s = t.trim();
            const lt = s.indexOf('<');
            if (lt < 0 || !s.endsWith('>')) return null;
            const base = s.slice(0, lt).trim();
            const args = splitArgs(s.slice(lt + 1, -1));
            return { base, args };
        };

        const mangle = (base, args) =>
            `${base}__${args.map(a => a.trim().replace(/[^a-zA-Z0-9_]/g, '_')).join('__')}`;

        const subTypeStr = (t, gParams, gArgs) => {
            if (!t || typeof t !== 'string') return t;
            let res = t;
            for (let i = 0; i < Math.min(gParams.length, gArgs.length); i++) {
                const re = new RegExp(`\\b${gParams[i]}\\b`, 'g');
                res = res.replace(re, gArgs[i]);
            }
            return res;
        };

        const rewriteTypeStr = (t, queueInst) => {
            if (!t || typeof t !== 'string') return t;
            const s = t.trim();
            if (s.startsWith('inlet ')) return `inlet ${rewriteTypeStr(s.slice(6), queueInst)}`;
            if (s.startsWith('outlet ')) return `outlet ${rewriteTypeStr(s.slice(7), queueInst)}`;
            if (s.startsWith('[') && s.endsWith(']')) return `[${rewriteTypeStr(s.slice(1, -1), queueInst)}]`;
            const parsed = parseGenericType(s);
            if (parsed && genericDecls.has(parsed.base)) {
                const resolvedArgs = parsed.args.map(a => rewriteTypeStr(a, queueInst));
                const mangled = mangle(parsed.base, resolvedArgs);
                queueInst(parsed.base, resolvedArgs, mangled);
                return mangled;
            }
            return t;
        };

        const instantiated = new Map(); // mangledName -> cloned specialized AST node
        const workQueue = [];

        const queueInst = (base, args, mangled) => {
            if (instantiated.has(mangled)) return;
            const tpl = genericDecls.get(base);
            if (!tpl) return;
            // Skip if any arg is still an unresolved generic param
            if (args.some(a => tpl.genericParams.includes(a))) return;
            const clone = structuredClone(tpl);
            clone.name = mangled;
            clone.genericParams = [];
            delete clone.genericBounds;
            // Substitute type params throughout the cloned AST
            const subNode = (n) => {
                if (!n || typeof n !== 'object') return;
                if (Array.isArray(n)) { for (const item of n) subNode(item); return; }
                for (const key of ['varType', 'returnType', 'type', 'targetType', 'elementType', '_resolvedType', '_scrutineeType', '_resolvedReturnType']) {
                    if (typeof n[key] === 'string' && key !== 'type') {
                        n[key] = subTypeStr(n[key], tpl.genericParams, args);
                    }
                }
                if (n.type === 'Parameter' && typeof n.type === 'string') {
                    // Parameter AST node uses varType or paramType
                }
                if (n.type === 'NewExpression' && typeof n.callee === 'string') {
                    n.callee = subTypeStr(n.callee, tpl.genericParams, args);
                }
                if (n.type === 'NewExpression' && n.callee && typeof n.callee.name === 'string') {
                    n.callee.name = subTypeStr(n.callee.name, tpl.genericParams, args);
                }
                if (Array.isArray(n.typeArgs)) {
                    n.typeArgs = n.typeArgs.map(a => subTypeStr(a, tpl.genericParams, args));
                }
                if (Array.isArray(n._inferredTypeArgs)) {
                    n._inferredTypeArgs = n._inferredTypeArgs.map(a => subTypeStr(a, tpl.genericParams, args));
                }
                for (const k of Object.keys(n)) {
                    if (k === '_sourceFile') continue;
                    const v = n[k];
                    if (v && typeof v === 'object') subNode(v);
                }
            };
            subNode(clone);
            instantiated.set(mangled, clone);
            workQueue.push(clone);
        };

        const rewriteNode = (n) => {
            if (!n || typeof n !== 'object') return;
            if (Array.isArray(n)) { for (const item of n) rewriteNode(item); return; }

            for (const key of ['varType', 'returnType', 'targetType', 'elementType', '_resolvedType', '_scrutineeType', '_resolvedReturnType']) {
                if (typeof n[key] === 'string') {
                    n[key] = rewriteTypeStr(n[key], queueInst);
                }
            }
            if (n.type === 'NewExpression') {
                if (typeof n.callee === 'string') {
                    n.callee = rewriteTypeStr(n.callee, queueInst);
                } else if (n.callee && typeof n.callee.name === 'string') {
                    n.callee.name = rewriteTypeStr(n.callee.name, queueInst);
                }
            }
            if (n.type === 'FunctionCall' && n.callee && n.callee.type === 'Identifier') {
                const raw = n.callee.name;
                const parsed = parseGenericType(raw);
                const base = parsed ? parsed.base : raw;
                const rawArgs = (n.typeArgs && n.typeArgs.length > 0)
                    ? n.typeArgs
                    : (parsed ? parsed.args : (n._inferredTypeArgs || null));
                if (genericDecls.has(base) && rawArgs && rawArgs.length > 0) {
                    const resolvedArgs = rawArgs.map(a => rewriteTypeStr(a, queueInst));
                    const mangled = mangle(base, resolvedArgs);
                    queueInst(base, resolvedArgs, mangled);
                    n.callee.name = mangled;
                    delete n.typeArgs;
                }
            }
            for (const k of Object.keys(n)) {
                if (k === '_sourceFile') continue;
                const v = n[k];
                if (v && typeof v === 'object') rewriteNode(v);
            }
        };

        const nonGenericStmts = ast.statements.filter(s => !genericDecls.has(s.name) || !(s.genericParams && s.genericParams.length > 0));
        for (const stmt of nonGenericStmts) {
            rewriteNode(stmt);
        }
        while (workQueue.length > 0) {
            const spec = workQueue.shift();
            rewriteNode(spec);
        }

        return {
            ...ast,
            statements: [...instantiated.values(), ...nonGenericStmts]
        };
    }

    // ─── Declaration Collection ──────────────────────────────────

    _collectDeclarations(ast) {
        if (!ast || !ast.statements) return;
        for (const stmt of ast.statements) {
            if (stmt.type === 'UnitDeclaration' || stmt.type === 'ClassDeclaration') {
                this.unitNames.add(stmt.name);
                if (stmt.baseTypes && stmt.baseTypes.length > 0) {
                    this.unitParents.set(stmt.name, stmt.baseTypes[0]);
                }
            }
            if (stmt.type === 'StructDeclaration') this.structNames.add(stmt.name);
            if (stmt.type === 'FunctionDeclaration') this.topLevelFunctions.set(stmt.name, stmt);
        }
    }

    _collectStringConstants(node, ownerName = null) {
        if (!node) return;
        if (node.type === 'UnitDeclaration' || node.type === 'ClassDeclaration') {
            ownerName = node.name;
        }
        if (node.guard) {
            const label = node.type === 'ConstructorDeclaration'
                ? `${ownerName}.constructor`
                : (ownerName && node.type === 'MethodDeclaration' ? `${ownerName}.${node.name}` : node.name);
            this.memory.addStringConstant(`ValidationError: Precondition failed in '${label}': expected (${node.guardText || 'precondition'})`);
        }
        if (node.type === 'StringLiteral') {
            this.memory.addStringConstant(node.value);
        } else if (node.type === 'InterpolatedStringLiteral') {
            for (const part of node.parts) {
                if (part.type === 'text') {
                    this.memory.addStringConstant(part.value);
                } else if (part.type === 'expression') {
                    this._collectStringConstants(part.value, ownerName);
                }
            }
        } else {
            // Recurse on all children properties of this AST node
            for (const key of Object.keys(node)) {
                if (key === '_sourceFile') continue;
                const child = node[key];
                if (child && typeof child === 'object') {
                    if (Array.isArray(child)) {
                        for (const item of child) {
                            this._collectStringConstants(item, ownerName);
                        }
                    } else {
                        this._collectStringConstants(child, ownerName);
                    }
                }
            }
        }
    }

    // ─── Program Compilation ─────────────────────────────────────

    _compileProgram(ast) {
        const units = ast.statements.filter(s => s.type === 'UnitDeclaration' || s.type === 'ClassDeclaration');
        const structs = ast.statements.filter(s => s.type === 'StructDeclaration');
        const fns = ast.statements.filter(s => s.type === 'FunctionDeclaration');
        const topLevel = ast.statements.filter(s =>
            s.type !== 'UnitDeclaration' &&
            s.type !== 'ClassDeclaration' &&
            s.type !== 'StructDeclaration' &&
            s.type !== 'FunctionDeclaration' &&
            s.type !== 'ImportDeclaration' &&
            s.type !== 'InterfaceDeclaration' &&
            s.type !== 'ModuleDeclaration'
        );

        // Compile structs (define layouts)
        for (const s of structs) this._compileStruct(s);

        // Register top-level variables/constants as WASM globals so units & functions can read/write them
        this._registerTopLevelGlobals(topLevel);

        // Compile top-level functions
        for (const fn of fns) this._compileTopLevelFunction(fn);

        // Compile units & classes (methods become functions)
        for (const u of units) this._compileUnit(u);

        // Compile top-level as _start function
        this._compileTopLevel(topLevel);
    }

    _compileGuardCheck(node, label) {
        if (!node || !node.guard) return null;
        const condExpr = this._compileExpression(node.guard);
        const msg = `ValidationError: Precondition failed in '${label}': expected (${node.guardText || 'precondition'})`;
        const { offset, length } = this.memory.addStringConstant(msg);
        return this.module.if(
            this.module.i32.eqz(condExpr),
            this.module.call('horizon_rt.throw_error', [
                this.module.i32.const(offset),
                this.module.i32.const(length)
            ], binaryen.none)
        );
    }

    _compileTopLevelFunction(fn) {
        const funcName = `fn.${fn.name}`;
        this.currentLocals = new Map();
        this.localCounter = 0;
        this.localsList = [];
        this.currentMethodName = fn.name;

        const paramTypes = [];
        for (const p of (fn.parameters || [])) {
            const wt = this._horizonTypeToBinaryen(p.varType || p.type);
            paramTypes.push(wt);
            this._addLocal(p.name, wt);
            this.varTypeMap.set(p.name, p.varType || p.type);
        }

        const returnType = this._horizonTypeToBinaryen(fn.returnType);
        this.currentReturnWasmType = returnType;
        const bodyExprs = [];
        const guardExpr = this._compileGuardCheck(fn, fn.name);
        if (guardExpr) bodyExprs.push(guardExpr);
        for (const stmt of (fn.body || [])) {
            const expr = this._compileStatement(stmt);
            if (expr !== null) bodyExprs.push(expr);
        }
        if (returnType === binaryen.none && bodyExprs.length === 0) {
            bodyExprs.push(this.module.nop());
        } else if (returnType !== binaryen.none) {
            const last = bodyExprs[bodyExprs.length - 1];
            const lastT = last ? binaryen.getExpressionType(last) : binaryen.none;
            if (lastT !== returnType && lastT !== binaryen.unreachable) {
                bodyExprs.push(this._defaultValueForType(returnType));
            }
        }

        const body = this.module.block(null, bodyExprs, returnType);
        const additionalLocals = this.localsList.slice(paramTypes.length);
        this.module.addFunction(
            funcName,
            binaryen.createType(paramTypes),
            returnType,
            additionalLocals,
            body
        );

        this.currentLocals = null;
        this.currentMethodName = null;
        this.currentReturnWasmType = null;
    }

    // ─── Struct Compilation ──────────────────────────────────────

    _compileStruct(node) {
        const fields = (node.members || []).map(m => ({
            name: m.name,
            wasmType: this._horizonTypeToWasm(m.varType),
            horizonType: m.varType,
        }));
        this.memory.defineUnitLayout(node.name, fields);
    }

    _compileUnit(node) {
        this.currentUnitName = node.name;

        // Define memory layout for the unit's fields
        const props = node.body.filter(e => 
            e.type === 'VariableDeclaration' || 
            e.type === 'InletDeclaration' || 
            e.type === 'OutletDeclaration'
        );
        const fields = props.map(p => ({
            name: p.name,
            wasmType: this._horizonTypeToWasm(p.varType),
            horizonType: p.varType,
        }));
        this.memory.defineUnitLayout(node.name, fields, node.baseTypes || []);

        // Also register property types in varTypeMap
        for (const p of props) {
            this.varTypeMap.set(`${node.name}.${p.name}`, p.varType);
        }

        // Compile constructors
        const constructors = node.body.filter(e => e.type === 'ConstructorDeclaration');
        for (const c of constructors) {
            this._compileConstructor(node.name, c);
        }

        // Compile methods as standalone functions with `this` (ptr) as first param
        const methods = node.body.filter(e => e.type === 'MethodDeclaration');
        for (const m of methods) {
            this.unitMethods.add(`${node.name}.${m.name}`);
            this._compileMethod(node.name, m);
        }

        // Compile behaviors
        const behaviors = node.body.filter(e => e.type === 'BehaviorDeclaration');
        for (const b of behaviors) {
            if (b.behaviorType === 'parallel') {
                for (const child of b.body) {
                    if (child.type === 'NamedBlockDeclaration') {
                        this._compileBehavior(node.name, child, child.name);
                    }
                }
            } else {
                this._compileBehavior(node.name, b, 'main');
            }
        }

        // Compile start behaviors helper
        this._compileStartBehaviors(node);

        this.currentUnitName = null;
    }

    _compileConstructor(unitName, constructor) {
        const funcName = `${unitName}.constructor`;

        this.currentLocals = new Map();
        this.localCounter = 0;
        this.localsList = [];
        this.currentMethodName = 'constructor';

        // `this` pointer type
        this.varTypeMap.set(`${unitName}.constructor.this`, unitName);

        const thisIdx = this._addLocal('this', binaryen.i32);

        const paramTypes = [binaryen.i32];
        for (const p of (constructor.parameters || [])) {
            const wt = this._horizonTypeToBinaryen(p.varType || p.type);
            paramTypes.push(wt);
            this._addLocal(p.name, wt);
            this.varTypeMap.set(`${unitName}.constructor.${p.name}`, p.varType || p.type);
        }

        const bodyExprs = [];
        const guardExpr = this._compileGuardCheck(constructor, `${unitName}.constructor`);
        if (guardExpr) bodyExprs.push(guardExpr);
        for (const stmt of (constructor.body || [])) {
            const expr = this._compileStatement(stmt);
            if (expr !== null) bodyExprs.push(expr);
        }

        if (bodyExprs.length === 0) {
            bodyExprs.push(this.module.nop());
        }

        const body = this.module.block(null, bodyExprs);

        const numParams = paramTypes.length;
        const additionalLocals = this.localsList.slice(numParams);

        this.module.addFunction(
            funcName,
            binaryen.createType(paramTypes),
            binaryen.none,
            additionalLocals,
            body
        );

        this.currentLocals = null;
        this.currentMethodName = null;
    }

    _compileMethod(unitName, method) {
        const funcName = `${unitName}.${method.name}`;

        // Setup locals: first param is always `this` (i32 ptr)
        this.currentLocals = new Map();
        this.localCounter = 0;
        this.localsList = [];
        this.currentMethodName = method.name;

        // `this` pointer type
        this.varTypeMap.set(`${unitName}.${method.name}.this`, unitName);

        // `this` pointer
        const thisIdx = this._addLocal('this', binaryen.i32);

        // Method parameters
        const paramTypes = [binaryen.i32]; // this
        for (const p of (method.parameters || [])) {
            const wt = this._horizonTypeToBinaryen(p.varType || p.type);
            paramTypes.push(wt);
            this._addLocal(p.name, wt);
            this.varTypeMap.set(`${unitName}.${method.name}.${p.name}`, p.varType || p.type);
        }

        const returnType = this._horizonTypeToBinaryen(method.returnType);
        this.currentReturnWasmType = returnType;

        // Compile body
        const bodyExprs = [];
        const guardExpr = this._compileGuardCheck(method, `${unitName}.${method.name}`);
        if (guardExpr) bodyExprs.push(guardExpr);
        for (const stmt of (method.body || [])) {
            const expr = this._compileStatement(stmt);
            if (expr !== null) bodyExprs.push(expr);
        }

        // Cascade `inherit` methods down to owned child units and [ChildUnit] lists
        if (method.isInherit || method.isInherited) {
            const parentLayout = this.memory.getUnitLayout(unitName);
            if (parentLayout && parentLayout.fields) {
                const forwardedArgs = (method.parameters || []).map((p, idx) =>
                    this.module.local.get(idx + 1, this._horizonTypeToBinaryen(p.varType || p.type))
                );
                for (const field of Object.values(parentLayout.fields)) {
                    const ft = field.horizonType || '';
                    if (this.unitNames.has(ft)) {
                        const childMethod = this._getUnitMethodNode(ft, method.name);
                        if (childMethod && (childMethod.isInherit || childMethod.isInherited)) {
                            const childPtrTmp = this._addLocal(`$inh_c_${this._tempCounter++}`, binaryen.i32);
                            bodyExprs.push(
                                this.module.local.set(childPtrTmp, this.module.i32.load(field.offset, 4, this.module.local.get(thisIdx, binaryen.i32)))
                            );
                            bodyExprs.push(
                                this.module.if(
                                    this.module.i32.ne(this.module.local.get(childPtrTmp, binaryen.i32), this.module.i32.const(0)),
                                    this.module.call(
                                        this._resolveUnitMethod(ft, method.name),
                                        [this.module.local.get(childPtrTmp, binaryen.i32), ...forwardedArgs],
                                        binaryen.none
                                    )
                                )
                            );
                        }
                    } else if (ft.startsWith('[') && ft.endsWith(']')) {
                        const elemType = ft.slice(1, -1);
                        if (this.unitNames.has(elemType)) {
                            const childMethod = this._getUnitMethodNode(elemType, method.name);
                            if (childMethod && (childMethod.isInherit || childMethod.isInherited)) {
                                const listTmp = this._addLocal(`$inh_l_${this._tempCounter++}`, binaryen.i32);
                                const lenTmp = this._addLocal(`$inh_n_${this._tempCounter++}`, binaryen.i32);
                                const idxTmp = this._addLocal(`$inh_i_${this._tempCounter++}`, binaryen.i32);
                                const elemTmp = this._addLocal(`$inh_e_${this._tempCounter++}`, binaryen.i32);
                                const brkLbl = `inh_brk_${this._tempCounter}`;
                                const cntLbl = `inh_cnt_${this._tempCounter++}`;
                                bodyExprs.push(
                                    this.module.local.set(listTmp, this.module.i32.load(field.offset, 4, this.module.local.get(thisIdx, binaryen.i32)))
                                );
                                bodyExprs.push(
                                    this.module.if(
                                        this.module.i32.ne(this.module.local.get(listTmp, binaryen.i32), this.module.i32.const(0)),
                                        this.module.block(null, [
                                            this.module.local.set(lenTmp, this.module.call('horizon_collections.list_len', [this.module.local.get(listTmp, binaryen.i32)], binaryen.i32)),
                                            this.module.local.set(idxTmp, this.module.i32.const(0)),
                                            this.module.block(brkLbl, [
                                                this.module.loop(cntLbl, this.module.block(null, [
                                                    this.module.br(brkLbl, this.module.i32.ge_s(this.module.local.get(idxTmp, binaryen.i32), this.module.local.get(lenTmp, binaryen.i32))),
                                                    this.module.local.set(elemTmp, this.module.call('horizon_collections.list_get', [this.module.local.get(listTmp, binaryen.i32), this.module.local.get(idxTmp, binaryen.i32)], binaryen.i32)),
                                                    this.module.if(
                                                        this.module.i32.ne(this.module.local.get(elemTmp, binaryen.i32), this.module.i32.const(0)),
                                                        this.module.call(this._resolveUnitMethod(elemType, method.name), [this.module.local.get(elemTmp, binaryen.i32), ...forwardedArgs], binaryen.none)
                                                    ),
                                                    this.module.local.set(idxTmp, this.module.i32.add(this.module.local.get(idxTmp, binaryen.i32), this.module.i32.const(1))),
                                                    this.module.br(cntLbl),
                                                ]))
                                            ])
                                        ])
                                    )
                                );
                            }
                        }
                    }
                }
            }
        }

        // Add default return if needed
        if (returnType === binaryen.none && bodyExprs.length === 0) {
            bodyExprs.push(this.module.nop());
        } else if (returnType !== binaryen.none) {
            const last = bodyExprs[bodyExprs.length - 1];
            const lastT = last ? binaryen.getExpressionType(last) : binaryen.none;
            if (lastT !== returnType && lastT !== binaryen.unreachable) {
                bodyExprs.push(this._defaultValueForType(returnType));
            }
        }

        const body = this.module.block(null, bodyExprs, returnType);

        // Collect additional locals (beyond params)
        const numParams = paramTypes.length;
        const additionalLocals = this.localsList.slice(numParams);

        this.module.addFunction(
            funcName,
            binaryen.createType(paramTypes),
            returnType,
            additionalLocals,
            body
        );

        this.currentLocals = null;
        this.currentMethodName = null;
        this.currentReturnWasmType = null;
    }

    _findUnitNode(unitName) {
        if (!this.ast || !this.ast.statements) return null;
        return this.ast.statements.find(s => (s.type === 'UnitDeclaration' || s.type === 'ClassDeclaration') && s.name === unitName);
    }

    _findConstructorNode(unitName) {
        const unitNode = this._findUnitNode(unitName);
        if (unitNode) {
            return unitNode.body.find(e => e.type === 'ConstructorDeclaration');
        }
        return null;
    }

    _getUnitMethodNode(unitName, methodName) {
        const resolved = this._resolveUnitMethod(unitName, methodName);
        const dotIdx = resolved.indexOf('.');
        const parentUnit = resolved.substring(0, dotIdx);
        const unitNode = this._findUnitNode(parentUnit);
        if (unitNode) {
            return unitNode.body.find(e => e.type === 'MethodDeclaration' && e.name === methodName) || null;
        }
        return null;
    }

    _getUnitMethodReturnType(unitName, methodName) {
        const methodNode = this._getUnitMethodNode(unitName, methodName);
        if (methodNode) {
            return this._horizonTypeToBinaryen(methodNode.returnType);
        }
        return binaryen.i32;
    }

    _resolveUnitMethod(unitName, methodName) {
        let current = unitName;
        while (current) {
            if (this.unitMethods.has(`${current}.${methodName}`)) {
                return `${current}.${methodName}`;
            }
            current = this.unitParents.get(current);
        }
        // Fallback
        return `${unitName}.${methodName}`;
    }

    // ─── Top-Level Compilation ───────────────────────────────────

    _tryConstGlobalInit(node, wt) {
        if (!node) return null;
        let num = null;
        if (node.type === 'IntegerLiteral' || node.type === 'FloatLiteral') {
            num = node.value;
        } else if (node.type === 'BooleanLiteral') {
            num = node.value ? 1 : 0;
        } else if (node.type === 'NullLiteral') {
            num = 0;
        } else if (node.type === 'UnaryExpression' && node.operator === '-' &&
            (node.operand?.type === 'IntegerLiteral' || node.operand?.type === 'FloatLiteral')) {
            num = -node.operand.value;
        }
        if (num === null) return null;
        if (wt === binaryen.f32) return this.module.f32.const(num);
        if (wt === binaryen.f64) return this.module.f64.const(num);
        if (wt === binaryen.i64) return this.module.i64.const(num, 0);
        return this.module.i32.const(num | 0);
    }

    _registerTopLevelGlobals(statements) {
        for (const stmt of statements) {
            if (stmt.type !== 'VariableDeclaration') continue;
            if (this.topLevelGlobals.has(stmt.name)) continue;

            let declaredType = stmt.varType;
            if ((!declaredType || declaredType === 'auto') && stmt.value) {
                const inferred = this._inferType(stmt.value);
                if (inferred) declaredType = inferred;
            }
            const wt = this._horizonTypeToBinaryen(declaredType);
            const globalName = `g.${stmt.name}`;

            let initExpr = stmt.value ? this._tryConstGlobalInit(stmt.value, wt) : null;
            if (!initExpr) {
                if (wt === binaryen.f32) initExpr = this.module.f32.const(0);
                else if (wt === binaryen.f64) initExpr = this.module.f64.const(0);
                else if (wt === binaryen.i64) initExpr = this.module.i64.const(0, 0);
                else initExpr = this.module.i32.const(0);
            }

            this.module.addGlobal(globalName, wt, true, initExpr);
            this.topLevelGlobals.set(stmt.name, {
                globalName,
                wasmType: wt,
                horizonType: declaredType || 'int32'
            });
            this._topLevelVarDecls.add(stmt);
            this.varTypeMap.set(stmt.name, declaredType || 'int32');
        }
    }

    _compileTopLevel(statements) {
        this.currentLocals = new Map();
        this.localCounter = 0;
        this.localsList = [];

        const bodyExprs = [];
        for (const stmt of statements) {
            const expr = this._compileStatement(stmt);
            if (expr !== null) bodyExprs.push(expr);
        }

        if (bodyExprs.length === 0) {
            bodyExprs.push(this.module.nop());
        }

        const body = this.module.block(null, bodyExprs);

        // Collect locals
        const locals = this.localsList;

        this.module.addFunction('_start', binaryen.none, binaryen.none, locals, body);
        this.module.addFunctionExport('_start', '_start');

        this.currentLocals = null;
    }

    // ─── Statement Compilation ───────────────────────────────────

    _asVoidStmt(expr) {
        if (!expr) return null;
        const t = binaryen.getExpressionType(expr);
        return (t !== binaryen.none && t !== binaryen.unreachable) ? this.module.drop(expr) : expr;
    }

    _compileStatement(node) {
        if (!node) return null;

        switch (node.type) {
            case 'ConnectionStatement':
                return this._asVoidStmt(this._compileConnection(node));
            case 'ConnectionChain': {
                const exprs = (node.connections || []).map(c => this._asVoidStmt(this._compileConnection(c))).filter(Boolean);
                return exprs.length > 0 ? this.module.block(null, exprs) : this.module.nop();
            }
            case 'NotifyStatement':
                return this._compileNotifyStatement(node);
            case 'BroadcastStatement':
                return this._compileBroadcastStatement(node);
            case 'VariableDeclaration':
                return this._asVoidStmt(this._compileVarDecl(node));
            case 'Assignment':
                return this._asVoidStmt(this._compileAssignment(node));
            case 'FunctionCall':
                return this._asVoidStmt(this._compileFunctionCall(node));
            case 'IfStatement':
                return this._compileIf(node);
            case 'MatchExpression':
                return this._compileMatchExpression(node, true);
            case 'WhileStatement':
                return this._compileWhile(node);
            case 'ForStatement':
                return this._compileFor(node);
            case 'ForRangeStatement':
                return this._compileForRange(node);
            case 'ForInStatement':
                return this._compileForIn(node);
            case 'DoStatement': {
                const exprs = [];
                for (const s of (node.body || [])) {
                    const e = this._compileStatement(s);
                    if (e) exprs.push(e);
                }
                return exprs.length > 0 ? this.module.block(null, exprs) : this.module.nop();
            }
            case 'DeferStatement': {
                const exprs = [];
                for (const s of (node.body || [])) {
                    const e = this._compileStatement(s);
                    if (e) exprs.push(e);
                }
                return exprs.length > 0 ? this.module.block(null, exprs) : this.module.nop();
            }
            case 'SuperCallStatement':
                return null;
            case 'ExpressionStatement': {
                const expr = this._compileExpression(node.expression);
                if (!expr) return null;
                const t = binaryen.getExpressionType(expr);
                return (t !== binaryen.none && t !== binaryen.unreachable) ? this.module.drop(expr) : expr;
            }
            case 'ReturnStatement':
                return this._compileReturn(node);
            case 'LoopStatement':
                return this._compileLoop(node);
            case 'BreakStatement': {
                const activeLoop = this.loopStack && this.loopStack.length > 0
                    ? this.loopStack[this.loopStack.length - 1]
                    : null;
                if (!activeLoop && this.currentReturnWasmType === binaryen.i32) {
                    return this.module.return(this.module.i32.const(-1));
                }
                return this.module.br(activeLoop ? activeLoop.breakLabel : 'loop_break');
            }
            case 'ContinueStatement': {
                const activeLoop = this.loopStack && this.loopStack.length > 0
                    ? this.loopStack[this.loopStack.length - 1]
                    : null;
                return this.module.br(activeLoop ? activeLoop.continueLabel : 'loop_continue');
            }
            case 'ImportDeclaration':
                return null; // handled at top level
            case 'MetaDeclaration':
            case 'ModuleDeclaration':
                return null;
            default: {
                // Try as expression statement
                const expr = this._compileExpression(node);
                if (!expr) return null;
                const t = binaryen.getExpressionType(expr);
                return (t !== binaryen.none && t !== binaryen.unreachable) ? this.module.drop(expr) : expr;
            }
        }
    }

    _compileConnection(node) {
        const isLeftSource = (node.operator === '->');
        const srcNode = isLeftSource ? node.left : node.right;
        const destNode = isLeftSource ? node.right : node.left;
        const srcInfo = this._getUnitPtrAndOffset(srcNode, 'src');
        const destInfo = this._getUnitPtrAndOffset(destNode, 'dst');
        if (srcInfo && destInfo) {
            return this.module.call('horizon_dataflow.connect', [
                srcInfo.ptr,
                this.module.i32.const(srcInfo.offset),
                destInfo.ptr,
                this.module.i32.const(destInfo.offset)
            ], binaryen.none);
        }
        return this.module.nop();
    }

    _compileNotifyStatement(node) {
        const objType = this._inferType(node.object);
        if (!objType || !this.unitNames.has(objType)) {
            return this.module.nop();
        }
        const methodName = node.method;
        const resolvedFunc = this._resolveUnitMethod(objType, methodName);
        if (!this.unitMethods.has(resolvedFunc)) {
            return this.module.nop();
        }
        const methodNode = this._getUnitMethodNode(objType, methodName);
        const retType = this._getUnitMethodReturnType(objType, methodName);
        const objTmp = this._addLocal(`$ntf_obj_${this._tempCounter++}`, binaryen.i32);
        const objExpr = this._compileExpression(node.object);

        const exprs = [this.module.local.set(objTmp, this._autoCast(objExpr, binaryen.i32))];
        const callArgs = [this.module.local.get(objTmp, binaryen.i32)];
        const params = methodNode ? (methodNode.parameters || []) : [];
        const rawArgs = node.args || [];
        for (let i = 0; i < params.length; i++) {
            const pType = this._horizonTypeToBinaryen(params[i].varType || params[i].type);
            if (i < rawArgs.length) {
                const aExpr = this._compileExpression(rawArgs[i].value ?? rawArgs[i]);
                callArgs.push(this._autoCast(aExpr, pType));
            } else if (params[i].defaultValue) {
                const dExpr = this._compileExpression(params[i].defaultValue);
                callArgs.push(this._autoCast(dExpr, pType));
            } else {
                callArgs.push(this._defaultValueForType(pType));
            }
        }
        let callExpr = this.module.call(resolvedFunc, callArgs, retType);
        if (retType !== binaryen.none) callExpr = this.module.drop(callExpr);
        exprs.push(
            this.module.if(
                this.module.i32.ne(this.module.local.get(objTmp, binaryen.i32), this.module.i32.const(0)),
                callExpr
            )
        );
        return this.module.block(null, exprs, binaryen.none);
    }

    _compileBroadcastStatement(node) {
        const unitTypeName = node.unitName || node.unitType || node.object?.name;
        const methodName = node.method;
        if (!unitTypeName || !this.unitNames.has(unitTypeName)) {
            return this.module.nop();
        }
        const resolvedFunc = this._resolveUnitMethod(unitTypeName, methodName);
        if (!this.unitMethods.has(resolvedFunc)) {
            return this.module.nop();
        }
        const methodNode = this._getUnitMethodNode(unitTypeName, methodName);
        const retType = this._getUnitMethodReturnType(unitTypeName, methodName);
        const params = methodNode ? (methodNode.parameters || []) : [];
        const rawArgs = node.args || [];

        const exprs = [];
        // Evaluate broadcast arguments once into typed locals
        const argLocals = [];
        for (let i = 0; i < params.length; i++) {
            const pType = this._horizonTypeToBinaryen(params[i].varType || params[i].type);
            const argLocal = this._addLocal(`$bc_arg_${this._tempCounter++}`, pType);
            let valExpr;
            if (i < rawArgs.length) {
                valExpr = this._autoCast(this._compileExpression(rawArgs[i].value ?? rawArgs[i]), pType);
            } else if (params[i].defaultValue) {
                valExpr = this._autoCast(this._compileExpression(params[i].defaultValue), pType);
            } else {
                valExpr = this._defaultValueForType(pType);
            }
            exprs.push(this.module.local.set(argLocal, valExpr));
            argLocals.push({ idx: argLocal, type: pType });
        }

        const { offset, length } = this.memory.addStringConstant(unitTypeName);
        const countTmp = this._addLocal(`$bc_n_${this._tempCounter++}`, binaryen.i32);
        const idxTmp   = this._addLocal(`$bc_i_${this._tempCounter++}`, binaryen.i32);
        const ptrTmp   = this._addLocal(`$bc_p_${this._tempCounter++}`, binaryen.i32);
        const brkLbl   = `bc_brk_${this._tempCounter}`;
        const cntLbl   = `bc_cnt_${this._tempCounter++}`;

        exprs.push(
            this.module.local.set(countTmp, this.module.call('horizon_rt.bus_get_count', [
                this.module.i32.const(offset),
                this.module.i32.const(length)
            ], binaryen.i32))
        );
        exprs.push(this.module.local.set(idxTmp, this.module.i32.const(0)));

        const callArgs = [
            this.module.local.get(ptrTmp, binaryen.i32),
            ...argLocals.map(a => this.module.local.get(a.idx, a.type))
        ];
        let callExpr = this.module.call(resolvedFunc, callArgs, retType);
        if (retType !== binaryen.none) callExpr = this.module.drop(callExpr);

        exprs.push(
            this.module.block(brkLbl, [
                this.module.loop(cntLbl, this.module.block(null, [
                    this.module.br_if(brkLbl, this.module.i32.ge_s(
                        this.module.local.get(idxTmp, binaryen.i32),
                        this.module.local.get(countTmp, binaryen.i32)
                    )),
                    this.module.local.set(ptrTmp, this.module.call('horizon_rt.bus_get_instance', [
                        this.module.i32.const(offset),
                        this.module.i32.const(length),
                        this.module.local.get(idxTmp, binaryen.i32)
                    ], binaryen.i32)),
                    this.module.if(
                        this.module.i32.ne(this.module.local.get(ptrTmp, binaryen.i32), this.module.i32.const(0)),
                        callExpr
                    ),
                    this.module.local.set(idxTmp, this.module.i32.add(
                        this.module.local.get(idxTmp, binaryen.i32),
                        this.module.i32.const(1)
                    )),
                    this.module.br(cntLbl)
                ]))
            ])
        );

        return this.module.block(null, exprs, binaryen.none);
    }

    _getUnitPtrAndOffset(node, role = 'src') {
        const nodeType = this._inferType(node);
        // Built-in AudioOut sink: sentinel offset -9999 routes dataflow pushes directly to horizon_sound.audio_out_write
        if (nodeType === 'AudioOut' || nodeType === 'VirtualAudioOut' || nodeType === 'Horizon.Sound.AudioOut.AudioOut') {
            return { ptr: this._compileExpression(node), offset: -9999 };
        }
        // Unit-to-unit shorthand (`unitA -> unitB`): resolve default outlet (for src) or default inlet (for dst)
        if (nodeType && !nodeType.startsWith('inlet ') && !nodeType.startsWith('outlet ') &&
            !nodeType.startsWith('[inlet ') && !nodeType.startsWith('[outlet ') && this.memory.getUnitLayout(nodeType)) {
            const targetLayout = this.memory.getUnitLayout(nodeType);
            const prefix = role === 'src' ? 'outlet ' : 'inlet ';
            const listPrefix = role === 'src' ? '[outlet ' : '[inlet ';
            const preferred = role === 'src' ? 'output' : 'input';
            let portField = null;
            if (targetLayout.fields[preferred] && ((targetLayout.fields[preferred].horizonType || '').startsWith(prefix) || (targetLayout.fields[preferred].horizonType || '').startsWith(listPrefix))) {
                portField = targetLayout.fields[preferred];
            } else {
                for (const fname of Object.keys(targetLayout.fields)) {
                    const f = targetLayout.fields[fname];
                    const ht = (f && f.horizonType) ? f.horizonType : '';
                    if (ht.startsWith(prefix) || ht.startsWith(listPrefix)) {
                        portField = f;
                        break;
                    }
                }
            }
            if (portField) {
                return { ptr: this._compileExpression(node), offset: portField.offset };
            }
        }
        if (node.type === 'MemberAccess') {
            const objExpr = this._compileExpression(node.object);
            const objType = this._inferType(node.object);
            const layout = this.memory.getUnitLayout(objType);
            const field = layout ? layout.fields[node.member] : null;
            const offset = field ? field.offset : 0;
            return { ptr: objExpr, offset };
        } else if (node.type === 'Identifier') {
            // Must be a field on 'this'
            const layout = this.memory.getUnitLayout(this.currentUnitName);
            const field = layout ? layout.fields[node.name] : null;
            const offset = field ? field.offset : 0;
            const thisIdx = this._getLocal('this');
            const ptr = thisIdx !== undefined ? this.module.local.get(thisIdx, binaryen.i32) : this.module.i32.const(0);
            return { ptr, offset };
        }
        return null;
    }

    _compileLambdaAsFunction(funcName, lambdaNode) {
        const oldLocals = this.currentLocals;
        const oldLocalCounter = this.localCounter;
        const oldLocalsList = this.localsList;
        const oldMethodName = this.currentMethodName;

        this.currentLocals = new Map();
        this.localCounter = 0;
        this.localsList = [];
        this.currentMethodName = funcName;

        // 1. Add standard parameter: this (pointer to unit)
        const thisIdx = this._addLocal('this', binaryen.i32);

        const savedVarTypeMap = new Map(this.varTypeMap);

        // 2. Add lambda parameters
        const paramTypes = [binaryen.i32]; // First is always 'this'
        if (lambdaNode.parameters) {
            for (const p of lambdaNode.parameters) {
                const wt = this._horizonTypeToBinaryen(p.varType || p.type);
                this._addLocal(p.name, wt);
                paramTypes.push(wt);
                const declaredType = p.varType || p.type || 'auto';
                this.varTypeMap.set(`${this.currentUnitName}.${funcName}.${p.name}`, declaredType);
                this.varTypeMap.set(p.name, declaredType);
            }
        } else if (lambdaNode.params) {
            for (const p of lambdaNode.params) {
                const wt = this._horizonTypeToBinaryen(p.varType || p.type);
                this._addLocal(p.name, wt);
                paramTypes.push(wt);
                const declaredType = p.varType || p.type || 'auto';
                this.varTypeMap.set(`${this.currentUnitName}.${funcName}.${p.name}`, declaredType);
                this.varTypeMap.set(p.name, declaredType);
            }
        }

        // 3. Compile the lambda body
        const exprs = [];
        if (Array.isArray(lambdaNode.body)) {
            for (const stmt of lambdaNode.body) {
                const expr = this._compileStatement(stmt);
                if (expr !== null) exprs.push(expr);
            }
        } else if (lambdaNode.body && lambdaNode.body.type === 'Block') {
            for (const stmt of lambdaNode.body.statements) {
                const expr = this._compileStatement(stmt);
                if (expr !== null) exprs.push(expr);
            }
        } else {
            const expr = this._compileStatement(lambdaNode.body);
            if (expr !== null) exprs.push(expr);
        }

        if (exprs.length === 0) {
            exprs.push(this.module.nop());
        }

        this.module.addFunction(
            funcName,
            binaryen.createType(paramTypes),
            binaryen.none,
            this.localsList.slice(paramTypes.length),
            this.module.block(null, exprs)
        );

        this.module.addFunctionExport(funcName, funcName);

        // Restore compiler state
        this.varTypeMap = savedVarTypeMap;
        this.currentLocals = oldLocals;
        this.localCounter = oldLocalCounter;
        this.localsList = oldLocalsList;
        this.currentMethodName = oldMethodName;
    }

    // ─── Variable Declaration ────────────────────────────────────

    _compileVarDecl(node) {
        if (node.name === '_') {
            if (!node.value) return this.module.nop();
            const val = this._compileExpression(node.value);
            if (!val) return this.module.nop();
            const vt = binaryen.getExpressionType(val);
            return (vt !== binaryen.none && vt !== binaryen.unreachable) ? this.module.drop(val) : val;
        }
        if (node.isGpu && node.value && node.value.type === 'BufferAllocExpression') {
            node.value.isGpu = true;
        }
        if (node.value && node.value.type === 'LambdaExpression') {
            if (!this.lambdaBindings) this.lambdaBindings = new Map();
            this.lambdaBindings.set(node.name, node.value);
            return this.module.nop();
        }
        // Top-level variable/const declaration: initialize its WASM global in _start
        if (this._topLevelVarDecls.has(node) && this.topLevelGlobals.has(node.name)) {
            const g = this.topLevelGlobals.get(node.name);
            if (node.value) {
                let val = this._compileExpression(node.value);
                if (val !== null) {
                    if (binaryen.Expression.getType(val) === binaryen.none) {
                        if (g.wasmType === binaryen.f32) val = this.module.f32.const(0);
                        else if (g.wasmType === binaryen.f64) val = this.module.f64.const(0);
                        else if (g.wasmType === binaryen.i64) val = this.module.i64.const(0, 0);
                        else val = this.module.i32.const(0);
                    }
                    val = this._autoCast(val, g.wasmType);
                    return this.module.global.set(g.globalName, val);
                }
            }
            return null;
        }

        let declaredType = node.varType;
        if ((!declaredType || declaredType === 'auto') && node.value) {
            const inferred = this._inferType(node.value);
            if (inferred) {
                declaredType = inferred;
            }
        }

        const wt = this._horizonTypeToBinaryen(declaredType);
        const idx = this._addLocal(node.name, wt);

        // Register type in varTypeMap
        if (this.currentUnitName && this.currentMethodName) {
            this.varTypeMap.set(`${this.currentUnitName}.${this.currentMethodName}.${node.name}`, declaredType);
        } else if (this.currentUnitName) {
            this.varTypeMap.set(`${this.currentUnitName}.${node.name}`, declaredType);
        } else {
            this.varTypeMap.set(node.name, declaredType);
        }

        if (node.value) {
            let val = this._compileExpression(node.value);
            if (val !== null) {
                if (binaryen.Expression.getType(val) === binaryen.none) {
                    if (wt === binaryen.f32) val = this.module.f32.const(0);
                    else if (wt === binaryen.f64) val = this.module.f64.const(0);
                    else if (wt === binaryen.i64) val = this.module.i64.const(0);
                    else val = this.module.i32.const(0);
                }
                val = this._autoCast(val, wt);
                return this.module.local.set(idx, val);
            }
        }
        return null;
    }

    // ─── Assignment ──────────────────────────────────────────────

    _compileAssignment(node) {
        if (node.target.type === 'Identifier') {
            const name = node.target.name;
            if (name === '_') {
                const val = this._compileExpression(node.value);
                if (!val) return this.module.nop();
                const vt = binaryen.getExpressionType(val);
                return (vt !== binaryen.none && vt !== binaryen.unreachable) ? this.module.drop(val) : val;
            }
            let idx = this._getLocal(name);

            // Handle implicit member access on `this`
            if (idx === undefined && this.currentUnitName) {
                const layout = this.memory.getUnitLayout(this.currentUnitName);
                const field = layout ? layout.fields[name] : null;
                if (field) {
                    const thisIdx = this._getLocal('this');
                    if (thisIdx !== undefined) {
                        let val = this._compileExpression(node.value);
                        if (val !== null) {
                            const fieldType = this._horizonTypeToBinaryen(field.wasmType);
                            val = this._autoCast(val, fieldType);

                            // Check if the field is an outlet!
                            if (field.horizonType && field.horizonType.startsWith('outlet ')) {
                                const isFloat = field.wasmType === 'f32';
                                const hostFunc = isFloat ? 'horizon_dataflow.set_outlet_value_f32' : 'horizon_dataflow.set_outlet_value_i32';
                                const targetType = isFloat ? binaryen.f32 : binaryen.i32;
                                return this.module.call(hostFunc, [
                                    this.module.local.get(thisIdx, binaryen.i32),
                                    this.module.i32.const(field.offset),
                                    this._autoCast(val, targetType)
                                ], binaryen.none);
                            }

                            if (field.horizonType === 'string' || field.horizonType === 'String') {
                                return this._compileStringStore(
                                    field.offset,
                                    this.module.local.get(thisIdx, binaryen.i32),
                                    val,
                                    node.value
                                );
                            }

                            return this._storeField(
                                field.offset,
                                4,
                                this.module.local.get(thisIdx, binaryen.i32),
                                val
                            );
                        }
                    }
                }
            }

            // Handle top-level global variable assignment
            if (idx === undefined && this.topLevelGlobals.has(name)) {
                const g = this.topLevelGlobals.get(name);
                let val = this._compileExpression(node.value);
                if (val === null) return null;
                val = this._autoCast(val, g.wasmType);
                return this.module.global.set(g.globalName, val);
            }

            // Implicit declaration
            if (idx === undefined) {
                idx = this._addLocal(name, binaryen.i32);
                if (this.currentUnitName && this.currentMethodName) {
                    this.varTypeMap.set(`${this.currentUnitName}.${this.currentMethodName}.${name}`, 'int32');
                } else {
                    this.varTypeMap.set(name, 'int32');
                }
            }

            const varInfo = Array.from(this.currentLocals.values()).find(l => l.idx === idx);
            const varType = varInfo ? varInfo.type : binaryen.i32;

            let val = this._compileExpression(node.value);
            if (val === null) return null;

            val = this._autoCast(val, varType);

            if (node.operator === '+=') {
                if (varType === binaryen.f32) {
                    return this.module.local.set(idx,
                        this.module.f32.add(this.module.local.get(idx, binaryen.f32), val)
                    );
                }
                if (varType === binaryen.f64) {
                    return this.module.local.set(idx,
                        this.module.f64.add(this.module.local.get(idx, binaryen.f64), val)
                    );
                }
                if (varType === binaryen.i64) {
                    return this.module.local.set(idx,
                        this.module.i64.add(this.module.local.get(idx, binaryen.i64), val)
                    );
                }
                return this.module.local.set(idx,
                    this.module.i32.add(this.module.local.get(idx, binaryen.i32), val)
                );
            }
            if (node.operator === '-=') {
                if (varType === binaryen.f32) {
                    return this.module.local.set(idx,
                        this.module.f32.sub(this.module.local.get(idx, binaryen.f32), val)
                    );
                }
                if (varType === binaryen.f64) {
                    return this.module.local.set(idx,
                        this.module.f64.sub(this.module.local.get(idx, binaryen.f64), val)
                    );
                }
                if (varType === binaryen.i64) {
                    return this.module.local.set(idx,
                        this.module.i64.sub(this.module.local.get(idx, binaryen.i64), val)
                    );
                }
                return this.module.local.set(idx,
                    this.module.i32.sub(this.module.local.get(idx, binaryen.i32), val)
                );
            }

            return this.module.local.set(idx, val);
        }

        // Struct field / member access assignments: obj.field = value
        if (node.target.type === 'MemberAccess') {
            // Slice broadcast property assignment: units[:].hp = 100
            if (node.target._sliceBroadcast && node.target.object?.type === 'SliceExpression') {
                return this._compileSlicePropertyAssign(node.target, node.value);
            }
            // Handle onUpdate callback registration!
            if (node.target.member === 'onUpdate') {
                let unitExpr = null;
                let field = null;
                let callbackFuncName = '';

                if (node.target.object.type === 'Identifier') {
                    const inletName = node.target.object.name;
                    const layout = this.memory.getUnitLayout(this.currentUnitName);
                    field = layout ? layout.fields[inletName] : null;
                    if (field) {
                        const thisIdx = this._getLocal('this');
                        unitExpr = thisIdx !== undefined ? this.module.local.get(thisIdx, binaryen.i32) : this.module.i32.const(0);
                        callbackFuncName = `${this.currentUnitName}.${inletName}.onUpdate_callback`;
                    }
                } else if (node.target.object.type === 'MemberAccess') {
                    const objExpr = this._compileExpression(node.target.object.object);
                    const objType = this._inferType(node.target.object.object);
                    const fieldName = node.target.object.member;
                    const layout = this.memory.getUnitLayout(objType);
                    field = layout ? layout.fields[fieldName] : null;
                    if (field && objExpr) {
                        unitExpr = objExpr;
                        const objName = node.target.object.object.member || node.target.object.object.name || 'obj';
                        callbackFuncName = `${this.currentUnitName}.${objName}.${fieldName}.onUpdate_callback`;
                    }
                }

                if (field && unitExpr) {
                    this._compileLambdaAsFunction(callbackFuncName, node.value);
                    const { offset, length } = this.memory.addStringConstant(callbackFuncName);
                    return this.module.call('horizon_dataflow.register_on_update', [
                        unitExpr,
                        this.module.i32.const(field.offset),
                        this.module.i32.const(offset),
                        this.module.i32.const(length)
                    ], binaryen.none);
                }
            }

            const objExpr = this._compileExpression(node.target.object);
            const objType = this._inferType(node.target.object);
            const valExpr = this._compileExpression(node.value);
            
            if (objType && valExpr && objExpr) {
                if (objType === 'Window' || objType === 'UI.Window' || objType === 'Horizon.UI.Window') {
                    if (node.target.member === 'root') {
                        return this.module.call('horizon_ui.window_set_root', [objExpr, valExpr], binaryen.none);
                    }
                }
                const layout = this.memory.getUnitLayout(objType);
                const field = layout ? layout.fields[node.target.member] : null;
                if (field) {
                    const fieldType = this._horizonTypeToBinaryen(field.wasmType);
                    const castVal = this._autoCast(valExpr, fieldType);

                    // Check if field is an outlet!
                    if (field.horizonType && field.horizonType.startsWith('outlet ')) {
                        const isFloat = field.wasmType === 'f32';
                        const hostFunc = isFloat ? 'horizon_dataflow.set_outlet_value_f32' : 'horizon_dataflow.set_outlet_value_i32';
                        const targetType = isFloat ? binaryen.f32 : binaryen.i32;
                        return this.module.call(hostFunc, [
                            objExpr,
                            this.module.i32.const(field.offset),
                            this._autoCast(castVal, targetType)
                        ], binaryen.none);
                    }

                    if (field.horizonType === 'string' || field.horizonType === 'String') {
                        return this._compileStringStore(
                            field.offset,
                            objExpr,
                            castVal,
                            node.value
                        );
                    }

                    return this._storeField(
                        field.offset,
                        4,
                        objExpr,
                        castVal
                    );
                }
            }
        }

        // Slice broadcast assignment: myArray[:] = 0, myArray[1:3] = 99, myArray[1:3] = otherList
        if (node.target.type === 'SliceExpression') {
            return this._compileSliceAssignment(node.target, node.value);
        }

        // Index access assignments: obj[idx] = value (and Buffer<T> 1D/2D/3D buf[y, x] = value)
        if (node.target.type === 'IndexAccess') {
            const bufChain = this._unwrapBufferIndexChain(node.target);
            if (bufChain) {
                const m = this.module;
                const rootExpr = this._compileExpression(bufChain.rootObj);
                const valExpr = this._compileExpression(node.value);
                if (rootExpr && valExpr) {
                    const bufIdx = this._addLocal(`$buf_set_${this._tempCounter++}`, binaryen.i32);
                    const flatIdx = this._compileBufferFlatIndex(bufIdx, bufChain.indices);
                    let setCall;
                    if (bufChain.elemType === 'float32' || bufChain.elemType === 'float') {
                        setCall = m.call('horizon_buffer.buf_set_f32', [
                            m.local.get(bufIdx, binaryen.i32),
                            flatIdx,
                            this._autoCast(valExpr, binaryen.f32)
                        ], binaryen.none);
                    } else if (bufChain.elemType === 'float64' || bufChain.elemType === 'double') {
                        setCall = m.call('horizon_buffer.buf_set_f64', [
                            m.local.get(bufIdx, binaryen.i32),
                            flatIdx,
                            this._autoCast(valExpr, binaryen.f64)
                        ], binaryen.none);
                    } else {
                        setCall = m.call('horizon_buffer.buf_set_i32', [
                            m.local.get(bufIdx, binaryen.i32),
                            flatIdx,
                            this._autoCast(valExpr, binaryen.i32)
                        ], binaryen.none);
                    }
                    return m.block(null, [m.local.set(bufIdx, rootExpr), setCall], binaryen.none);
                }
            }

            const objType = this._inferType(node.target.object);
            const objExpr = this._compileExpression(node.target.object);
            const idxExpr = this._compileExpression(node.target.index);
            const valExpr = this._compileExpression(node.value);

            if (objExpr && idxExpr && valExpr) {
                if (this._isDictType(objType)) {
                    // Dictionary index write: dict_set(id, keyPtr, keyLen=-1, val)
                    return this.module.call('horizon_collections.dict_set', [
                        objExpr,
                        idxExpr,
                        this.module.i32.const(-1),
                        valExpr
                    ], binaryen.none);
                } else {
                    // List index write: list_set(id, index, val)
                    let finalValExpr = valExpr;
                    const vt = binaryen.getExpressionType(finalValExpr);
                    if (vt === binaryen.f32) {
                        finalValExpr = this.module.i32.reinterpret(finalValExpr);
                    } else if (vt === binaryen.f64) {
                        finalValExpr = this.module.i32.reinterpret(this.module.f32.demote(finalValExpr));
                    } else if (vt === binaryen.i64) {
                        finalValExpr = this.module.i32.wrap(finalValExpr);
                    }
                    return this.module.call('horizon_collections.list_set', [
                        objExpr,
                        this._autoCast(idxExpr, binaryen.i32),
                        finalValExpr
                    ], binaryen.none);
                }
            }
        }

        return this.module.nop();
    }

    // ─── Slice Broadcasting (Assignment, Property Read/Write, Method Calls) ──

    _packListValue(valExpr) {
        const vt = binaryen.getExpressionType(valExpr);
        if (vt === binaryen.f32) return this.module.i32.reinterpret(valExpr);
        if (vt === binaryen.f64) return this.module.i32.reinterpret(this.module.f32.demote(valExpr));
        if (vt === binaryen.i64) return this.module.i32.wrap(valExpr);
        return valExpr;
    }

    _compileSliceForEach(sliceNode, buildBodyFn, returnExprFn = null, preStmts = []) {
        const m = this.module;
        const uid = this._tempCounter++;
        const arrIdx   = this._addLocal(`$sl_arr_${uid}`, binaryen.i32);
        const lenIdx   = this._addLocal(`$sl_len_${uid}`, binaryen.i32);
        const stepIdx  = this._addLocal(`$sl_step_${uid}`, binaryen.i32);
        const startIdx = this._addLocal(`$sl_start_${uid}`, binaryen.i32);
        const stopIdx  = this._addLocal(`$sl_stop_${uid}`, binaryen.i32);
        const iIdx     = this._addLocal(`$sl_i_${uid}`, binaryen.i32);
        const kIdx     = this._addLocal(`$sl_k_${uid}`, binaryen.i32);

        const arrExpr = this._compileExpression(sliceNode.object);
        if (!arrExpr) return returnExprFn ? returnExprFn() : m.nop();

        const stepExpr = sliceNode.step ? this._autoCast(this._compileExpression(sliceNode.step), binaryen.i32) : m.i32.const(1);
        const hasStart = Boolean(sliceNode.start);
        const hasStop = Boolean(sliceNode.stop);
        const startValExpr = hasStart ? this._autoCast(this._compileExpression(sliceNode.start), binaryen.i32) : null;
        const stopValExpr = hasStop ? this._autoCast(this._compileExpression(sliceNode.stop), binaryen.i32) : null;

        const stmts = [...preStmts];
        stmts.push(m.local.set(arrIdx, arrExpr));
        stmts.push(m.local.set(lenIdx, m.call('horizon_collections.list_len', [m.local.get(arrIdx, binaryen.i32)], binaryen.i32)));
        stmts.push(m.local.set(stepIdx, stepExpr));
        stmts.push(m.if(m.i32.eqz(m.local.get(stepIdx, binaryen.i32)), m.local.set(stepIdx, m.i32.const(1))));

        if (hasStart) {
            stmts.push(m.local.set(startIdx, startValExpr));
            stmts.push(m.if(
                m.i32.lt_s(m.local.get(startIdx, binaryen.i32), m.i32.const(0)),
                m.local.set(startIdx, m.i32.add(m.local.get(startIdx, binaryen.i32), m.local.get(lenIdx, binaryen.i32)))
            ));
        } else {
            stmts.push(m.local.set(startIdx, m.select(
                m.i32.gt_s(m.local.get(stepIdx, binaryen.i32), m.i32.const(0)),
                m.i32.const(0),
                m.i32.sub(m.local.get(lenIdx, binaryen.i32), m.i32.const(1))
            )));
        }
        stmts.push(m.if(
            m.i32.and(m.i32.gt_s(m.local.get(stepIdx, binaryen.i32), m.i32.const(0)), m.i32.lt_s(m.local.get(startIdx, binaryen.i32), m.i32.const(0))),
            m.local.set(startIdx, m.i32.const(0))
        ));
        stmts.push(m.if(
            m.i32.and(m.i32.lt_s(m.local.get(stepIdx, binaryen.i32), m.i32.const(0)), m.i32.ge_s(m.local.get(startIdx, binaryen.i32), m.local.get(lenIdx, binaryen.i32))),
            m.local.set(startIdx, m.i32.sub(m.local.get(lenIdx, binaryen.i32), m.i32.const(1)))
        ));

        if (hasStop) {
            stmts.push(m.local.set(stopIdx, stopValExpr));
            stmts.push(m.if(
                m.i32.lt_s(m.local.get(stopIdx, binaryen.i32), m.i32.const(0)),
                m.local.set(stopIdx, m.i32.add(m.local.get(stopIdx, binaryen.i32), m.local.get(lenIdx, binaryen.i32)))
            ));
        } else {
            stmts.push(m.local.set(stopIdx, m.select(
                m.i32.gt_s(m.local.get(stepIdx, binaryen.i32), m.i32.const(0)),
                m.local.get(lenIdx, binaryen.i32),
                m.i32.const(-1)
            )));
        }

        stmts.push(m.local.set(iIdx, m.local.get(startIdx, binaryen.i32)));
        stmts.push(m.local.set(kIdx, m.i32.const(0)));

        const breakLbl = `sl_brk_${uid}`;
        const loopLbl = `sl_loop_${uid}`;
        const condExpr = m.select(
            m.i32.gt_s(m.local.get(stepIdx, binaryen.i32), m.i32.const(0)),
            m.i32.lt_s(m.local.get(iIdx, binaryen.i32), m.local.get(stopIdx, binaryen.i32)),
            m.i32.gt_s(m.local.get(iIdx, binaryen.i32), m.local.get(stopIdx, binaryen.i32))
        );
        const inBoundsExpr = m.i32.and(
            m.i32.ge_s(m.local.get(iIdx, binaryen.i32), m.i32.const(0)),
            m.i32.lt_s(m.local.get(iIdx, binaryen.i32), m.local.get(lenIdx, binaryen.i32))
        );
        const iterBody = buildBodyFn(arrIdx, iIdx, kIdx);

        stmts.push(m.block(breakLbl, [
            m.loop(loopLbl, m.block(null, [
                m.br_if(breakLbl, m.i32.eqz(condExpr)),
                m.if(inBoundsExpr, iterBody),
                m.local.set(iIdx, m.i32.add(m.local.get(iIdx, binaryen.i32), m.local.get(stepIdx, binaryen.i32))),
                m.local.set(kIdx, m.i32.add(m.local.get(kIdx, binaryen.i32), m.i32.const(1))),
                m.br(loopLbl),
            ]))
        ]));

        if (returnExprFn) {
            stmts.push(returnExprFn());
            return m.block(null, stmts, binaryen.auto);
        }
        return m.block(null, stmts, binaryen.none);
    }

    _compileSliceAssignment(sliceNode, valueNode) {
        const m = this.module;
        const valExpr = this._compileExpression(valueNode);
        if (!valExpr) return m.nop();

        // Fast path: Buffer<T> full slice fill `buf[:] = val`
        const sliceObjType = this._inferType(sliceNode.object);
        const bufElemType = this._bufferElemType(sliceObjType);
        if (bufElemType && !sliceNode.start && !sliceNode.stop && !sliceNode.step) {
            const bufExpr = this._compileExpression(sliceNode.object);
            if (bufExpr) {
                return this._compileBufferFill(bufExpr, bufElemType, valExpr);
            }
        }

        const valType = this._inferType(valueNode);
        const isListRhs = Boolean(valType && typeof valType === 'string' && valType.startsWith('[') && valType.endsWith(']'));
        const uid = this._tempCounter++;
        const rhsIdx = this._addLocal(`$sl_rhs_${uid}`, binaryen.i32);

        if (isListRhs) {
            const rhsLenIdx = this._addLocal(`$sl_rhslen_${uid}`, binaryen.i32);
            const pre = [
                m.local.set(rhsIdx, valExpr),
                m.local.set(rhsLenIdx, m.call('horizon_collections.list_len', [m.local.get(rhsIdx, binaryen.i32)], binaryen.i32)),
            ];
            return this._compileSliceForEach(sliceNode, (arrIdx, iIdx, kIdx) => {
                return m.if(
                    m.i32.lt_s(m.local.get(kIdx, binaryen.i32), m.local.get(rhsLenIdx, binaryen.i32)),
                    m.call('horizon_collections.list_set', [
                        m.local.get(arrIdx, binaryen.i32),
                        m.local.get(iIdx, binaryen.i32),
                        m.call('horizon_collections.list_get', [
                            m.local.get(rhsIdx, binaryen.i32),
                            m.local.get(kIdx, binaryen.i32),
                        ], binaryen.i32)
                    ], binaryen.none)
                );
            }, null, pre);
        }

        const packedVal = this._packListValue(valExpr);
        const pre = [m.local.set(rhsIdx, packedVal)];
        return this._compileSliceForEach(sliceNode, (arrIdx, iIdx) => {
            return m.call('horizon_collections.list_set', [
                m.local.get(arrIdx, binaryen.i32),
                m.local.get(iIdx, binaryen.i32),
                m.local.get(rhsIdx, binaryen.i32),
            ], binaryen.none);
        }, null, pre);
    }

    _resolveSliceElemType(sliceNode, hintType = null) {
        if (hintType) return hintType;
        const listType = this._inferType(sliceNode.object);
        if (listType && listType.startsWith('[') && listType.endsWith(']')) {
            return listType.slice(1, -1).trim();
        }
        return null;
    }

    _compileSlicePropertyAssign(memberNode, valueNode) {
        const m = this.module;
        const sliceNode = memberNode.object;
        const elemType = this._resolveSliceElemType(sliceNode, memberNode._sliceElemType || memberNode._sliceMemberInfo?.elemType);
        const layout = elemType ? this.memory.getUnitLayout(elemType) : null;
        const field = layout ? layout.fields[memberNode.member] : null;
        if (!field) return m.nop();

        const rawVal = this._compileExpression(valueNode);
        if (!rawVal) return m.nop();
        const fieldBinType = this._horizonTypeToBinaryen(field.wasmType);
        const castVal = this._autoCast(rawVal, fieldBinType);

        const uid = this._tempCounter++;
        const valIdx = this._addLocal(`$sl_pval_${uid}`, fieldBinType);
        const elIdx = this._addLocal(`$sl_el_${uid}`, binaryen.i32);
        const pre = [m.local.set(valIdx, castVal)];

        return this._compileSliceForEach(sliceNode, (arrIdx, iIdx) => {
            const getEl = m.local.set(elIdx, m.call('horizon_collections.list_get', [
                m.local.get(arrIdx, binaryen.i32),
                m.local.get(iIdx, binaryen.i32),
            ], binaryen.i32));
            const storeStmt = this._storeField(field.offset, 4, m.local.get(elIdx, binaryen.i32), m.local.get(valIdx, fieldBinType));
            return m.block(null, [
                getEl,
                m.if(m.i32.ne(m.local.get(elIdx, binaryen.i32), m.i32.const(0)), storeStmt)
            ]);
        }, null, pre);
    }

    _compileSlicePropertyRead(memberNode) {
        const m = this.module;
        const sliceNode = memberNode.object;
        const elemType = this._resolveSliceElemType(sliceNode, memberNode._sliceElemType || memberNode._sliceMemberInfo?.elemType);
        const layout = elemType ? this.memory.getUnitLayout(elemType) : null;
        const field = layout ? layout.fields[memberNode.member] : null;
        if (!field) return m.call('horizon_collections.list_create', [m.i32.const(0)], binaryen.i32);

        const uid = this._tempCounter++;
        const resIdx = this._addLocal(`$sl_res_${uid}`, binaryen.i32);
        const elIdx = this._addLocal(`$sl_el_${uid}`, binaryen.i32);
        const pre = [m.local.set(resIdx, m.call('horizon_collections.list_create', [m.i32.const(0)], binaryen.i32))];

        return this._compileSliceForEach(sliceNode, (arrIdx, iIdx) => {
            const getEl = m.local.set(elIdx, m.call('horizon_collections.list_get', [
                m.local.get(arrIdx, binaryen.i32),
                m.local.get(iIdx, binaryen.i32),
            ], binaryen.i32));
            const loaded = this._loadField(field.offset, 4, m.local.get(elIdx, binaryen.i32), this._horizonTypeToBinaryen(field.wasmType));
            const packed = this._packListValue(loaded);
            return m.block(null, [
                getEl,
                m.if(
                    m.i32.ne(m.local.get(elIdx, binaryen.i32), m.i32.const(0)),
                    m.call('horizon_collections.list_append', [m.local.get(resIdx, binaryen.i32), packed], binaryen.none)
                )
            ]);
        }, () => m.local.get(resIdx, binaryen.i32), pre);
    }

    _compileSliceMethodCall(callNode) {
        const m = this.module;
        const sliceNode = callNode.callee.object;
        const methodName = callNode.callee.member;
        const elemType = this._resolveSliceElemType(sliceNode, callNode._sliceElemType || callNode.callee._sliceElemType);
        if (!elemType) {
            return m.nop();
        }

        // Fallback for builtin / stdlib / runtime object types (Sprite, Label, Matrix, Vector, string, etc.)
        if (!this.unitNames.has(elemType) && !this.structNames.has(elemType)) {
            const uid = this._tempCounter++;
            const elName = `$sl_el_${uid}`;
            const elBinType = this._horizonTypeToBinaryen(elemType);
            const elIdx = this._addLocal(elName, elBinType);
            this.varTypeMap.set(elName, elemType);

            const syntheticCall = {
                ...callNode,
                _sliceBroadcast: false,
                callee: {
                    type: 'MemberAccess',
                    object: { type: 'Identifier', name: elName },
                    member: methodName,
                },
            };
            const invokeExpr = this._compileFunctionCall(syntheticCall);
            const invokeType = invokeExpr ? binaryen.getExpressionType(invokeExpr) : binaryen.none;
            const isNonVoid = invokeType !== binaryen.none && callNode._sliceReturnType !== 'void';

            const pre = [];
            let resIdx = null;
            if (isNonVoid) {
                resIdx = this._addLocal(`$sl_res_${uid}`, binaryen.i32);
                pre.push(m.local.set(resIdx, m.call('horizon_collections.list_create', [m.i32.const(0)], binaryen.i32)));
            }

            return this._compileSliceForEach(sliceNode, (arrIdx, iIdx) => {
                const rawEl = m.call('horizon_collections.list_get', [
                    m.local.get(arrIdx, binaryen.i32),
                    m.local.get(iIdx, binaryen.i32),
                ], binaryen.i32);
                const unpackedEl = elBinType === binaryen.f32
                    ? m.f32.reinterpret(rawEl)
                    : (elBinType === binaryen.f64 ? m.f64.promote(m.f32.reinterpret(rawEl)) : rawEl);
                const getEl = m.local.set(elIdx, unpackedEl);
                const onEl = isNonVoid
                    ? m.call('horizon_collections.list_append', [m.local.get(resIdx, binaryen.i32), this._packListValue(invokeExpr)], binaryen.none)
                    : (invokeExpr || m.nop());
                return m.block(null, [getEl, onEl]);
            }, isNonVoid ? () => m.local.get(resIdx, binaryen.i32) : null, pre);
        }

        const resolvedMethod = this._resolveUnitMethod(elemType, methodName);
        const methodNode = this._getUnitMethodNode(elemType, methodName);
        const retBinType = this._getUnitMethodReturnType(elemType, methodName);
        const isNonVoid = retBinType !== binaryen.none && callNode._sliceReturnType !== 'void';

        const uid = this._tempCounter++;
        const elIdx = this._addLocal(`$sl_el_${uid}`, binaryen.i32);
        const pre = [];

        const rawArgs = callNode.args || [];
        const params = methodNode ? (methodNode.parameters || []) : [];
        const argLocals = [];
        const totalArgs = Math.max(rawArgs.length, params.length);
        for (let i = 0; i < totalArgs; i++) {
            const pType = params[i] ? this._horizonTypeToBinaryen(params[i].varType || params[i].type) : binaryen.i32;
            let aExpr;
            if (i < rawArgs.length) {
                aExpr = this._compileExpression(rawArgs[i].value || rawArgs[i]);
            } else if (params[i]?.defaultValue) {
                aExpr = this._compileExpression(params[i].defaultValue);
            } else {
                continue;
            }
            if (!aExpr) continue;
            const castArg = this._autoCast(aExpr, pType);
            const aIdx = this._addLocal(`$sl_arg_${uid}_${i}`, pType);
            pre.push(m.local.set(aIdx, castArg));
            argLocals.push({ idx: aIdx, type: pType });
        }

        let resIdx = null;
        if (isNonVoid) {
            resIdx = this._addLocal(`$sl_res_${uid}`, binaryen.i32);
            pre.push(m.local.set(resIdx, m.call('horizon_collections.list_create', [m.i32.const(0)], binaryen.i32)));
        }

        return this._compileSliceForEach(sliceNode, (arrIdx, iIdx) => {
            const getEl = m.local.set(elIdx, m.call('horizon_collections.list_get', [
                m.local.get(arrIdx, binaryen.i32),
                m.local.get(iIdx, binaryen.i32),
            ], binaryen.i32));
            const callArgs = [m.local.get(elIdx, binaryen.i32), ...argLocals.map(a => m.local.get(a.idx, a.type))];
            const invoke = m.call(resolvedMethod, callArgs, retBinType);
            const onValidEl = isNonVoid
                ? m.call('horizon_collections.list_append', [m.local.get(resIdx, binaryen.i32), this._packListValue(invoke)], binaryen.none)
                : invoke;
            return m.block(null, [
                getEl,
                m.if(m.i32.ne(m.local.get(elIdx, binaryen.i32), m.i32.const(0)), onValidEl)
            ]);
        }, isNonVoid ? () => m.local.get(resIdx, binaryen.i32) : null, pre);
    }

    _unpackListValue(rawI32Expr, horizonType) {
        const m = this.module;
        if (horizonType === 'float32' || horizonType === 'float') {
            return m.f32.reinterpret(rawI32Expr);
        }
        if (horizonType === 'float64' || horizonType === 'double') {
            return m.f64.promote(m.f32.reinterpret(rawI32Expr));
        }
        if (horizonType === 'int64') {
            return m.i64.extend_s(rawI32Expr);
        }
        return rawI32Expr;
    }

    /**
     * Compiles a LambdaExpression (or local lambda binding or top-level function identifier)
     * inline with the given bound arguments: [{ expr, horizonType, binType }].
     */
    _compileLambdaInline(fnNode, boundArgs) {
        const m = this.module;
        if (!fnNode) return this._defaultValueForType(binaryen.i32);

        // Resolve local lambda variable: double(5) or xs.map(double)
        if (fnNode.type === 'Identifier' && this.lambdaBindings && this.lambdaBindings.has(fnNode.name)) {
            fnNode = this.lambdaBindings.get(fnNode.name);
        }

        // Top-level named function reference: xs.map(square)
        if (fnNode.type === 'Identifier' && this.topLevelFunctions && this.topLevelFunctions.has(fnNode.name)) {
            const fnDecl = this.topLevelFunctions.get(fnNode.name);
            const retBin = this._horizonTypeToBinaryen(fnDecl.returnType);
            const params = fnDecl.parameters || [];
            const callArgs = boundArgs.map((ba, idx) => {
                const pBin = params[idx] ? this._horizonTypeToBinaryen(params[idx].varType || params[idx].type) : ba.binType;
                return this._autoCast(ba.expr, pBin);
            });
            return m.call(fnNode.name, callArgs, retBin);
        }

        if (fnNode.type !== 'LambdaExpression') {
            return this._defaultValueForType(binaryen.i32);
        }

        const uid = this._tempCounter++;
        const params = fnNode.parameters || [];
        const savedLocals = [];
        const savedVarTypes = [];
        const initStmts = [];

        for (let i = 0; i < params.length; i++) {
            const p = params[i];
            const ba = boundArgs[i];
            if (!ba) continue;
            const rawPType = p.varType || p.type;
            const pHorizonType = (rawPType && rawPType !== 'auto') ? rawPType : (ba.horizonType || 'int32');
            const pBinType = this._horizonTypeToBinaryen(pHorizonType);
            const pIdx = this._addLocal(`$lam_p_${uid}_${i}`, pBinType);

            savedLocals.push([p.name, this.currentLocals.has(p.name) ? this.currentLocals.get(p.name) : undefined]);
            savedVarTypes.push([p.name, this.varTypeMap.has(p.name) ? this.varTypeMap.get(p.name) : undefined]);

            this.currentLocals.set(p.name, { idx: pIdx, type: pBinType });
            this.varTypeMap.set(p.name, pHorizonType);
            initStmts.push(m.local.set(pIdx, this._autoCast(ba.expr, pBinType)));
        }

        const body = fnNode.body || [];
        let resultExpr;
        if (body.length === 1 && body[0].type === 'ReturnStatement' && body[0].argument) {
            const valExpr = this._compileExpression(body[0].argument);
            const valType = valExpr ? binaryen.getExpressionType(valExpr) : binaryen.none;
            const targetBin = fnNode.returnType ? this._horizonTypeToBinaryen(fnNode.returnType) : valType;
            const finalVal = (targetBin !== binaryen.none && valExpr) ? this._autoCast(valExpr, targetBin) : (valExpr || m.nop());
            resultExpr = initStmts.length > 0
                ? m.block(null, [...initStmts, finalVal], targetBin)
                : finalVal;
        } else {
            const blkLabel = `lam_ret_${uid}`;
            const oldBreakLabel = this._lambdaBreakLabel;
            const oldRetType = this.currentReturnWasmType;
            const expectedBin = fnNode.returnType ? this._horizonTypeToBinaryen(fnNode.returnType) : null;
            this._lambdaBreakLabel = blkLabel;
            if (expectedBin) this.currentReturnWasmType = expectedBin;

            const stmts = [...initStmts];
            for (const st of body) {
                const compiled = this._compileStatement(st);
                if (compiled !== null) stmts.push(compiled);
            }

            this._lambdaBreakLabel = oldBreakLabel;
            this.currentReturnWasmType = oldRetType;

            // Infer block result type from return statements if not explicitly declared
            let resBin = expectedBin || binaryen.none;
            if (!expectedBin) {
                const retStmt = body.find(s => s.type === 'ReturnStatement' && s.argument);
                if (retStmt) {
                    const tH = this._inferType(retStmt.argument);
                    resBin = tH ? this._horizonTypeToBinaryen(tH) : binaryen.i32;
                }
            }
            if (resBin !== binaryen.none) {
                stmts.push(this._defaultValueForType(resBin));
            }
            resultExpr = m.block(blkLabel, stmts, resBin);
        }

        // Restore outer scope bindings
        for (const [name, prev] of savedLocals) {
            if (prev === undefined) this.currentLocals.delete(name);
            else this.currentLocals.set(name, prev);
        }
        for (const [name, prev] of savedVarTypes) {
            if (prev === undefined) this.varTypeMap.delete(name);
            else this.varTypeMap.set(name, prev);
        }

        return resultExpr;
    }

    /**
     * Compiles functional list combinators in WASM via zero-overhead inline loops:
     *   - list.filter(pred)
     *   - list.map(fn)
     *   - list.fold(init, fn)
     *   - list.reduce(fn) / list.reduce(init, fn)
     */
    _compileListFunctionalMethod(callNode, listHorizonType) {
        const m = this.module;
        const methodName = callNode.callee.member;
        const elemType = (listHorizonType && listHorizonType.startsWith('[') && listHorizonType.endsWith(']'))
            ? listHorizonType.slice(1, -1)
            : 'int32';
        const elemBin = this._horizonTypeToBinaryen(elemType);
        const rawArgs = (callNode.args || []).map(a => a.value || a);

        const uid = this._tempCounter++;
        const arrIdx = this._addLocal(`$fn_arr_${uid}`, binaryen.i32);
        const lenIdx = this._addLocal(`$fn_len_${uid}`, binaryen.i32);
        const iIdx = this._addLocal(`$fn_i_${uid}`, binaryen.i32);
        const brkLbl = `fn_brk_${uid}`;
        const cntLbl = `fn_cnt_${uid}`;

        const arrExpr = this._compileExpression(callNode.callee.object);

        if (methodName === 'filter') {
            const predNode = rawArgs[0];
            const resIdx = this._addLocal(`$fn_res_${uid}`, binaryen.i32);
            const rawElIdx = this._addLocal(`$fn_raw_${uid}`, binaryen.i32);
            const elExpr = this._unpackListValue(m.local.get(rawElIdx, binaryen.i32), elemType);
            const predExpr = this._autoCast(
                this._compileLambdaInline(predNode, [{ expr: elExpr, horizonType: elemType, binType: elemBin }]),
                binaryen.i32
            );
            return m.block(null, [
                m.local.set(arrIdx, arrExpr),
                m.local.set(lenIdx, m.call('horizon_collections.list_len', [m.local.get(arrIdx, binaryen.i32)], binaryen.i32)),
                m.local.set(resIdx, m.call('horizon_collections.list_create', [m.i32.const(0)], binaryen.i32)),
                m.local.set(iIdx, m.i32.const(0)),
                m.block(brkLbl, [
                    m.loop(cntLbl, m.block(null, [
                        m.br_if(brkLbl, m.i32.ge_s(m.local.get(iIdx, binaryen.i32), m.local.get(lenIdx, binaryen.i32))),
                        m.local.set(rawElIdx, m.call('horizon_collections.list_get', [
                            m.local.get(arrIdx, binaryen.i32),
                            m.local.get(iIdx, binaryen.i32)
                        ], binaryen.i32)),
                        m.if(predExpr, m.call('horizon_collections.list_append', [
                            m.local.get(resIdx, binaryen.i32),
                            m.local.get(rawElIdx, binaryen.i32)
                        ], binaryen.none)),
                        m.local.set(iIdx, m.i32.add(m.local.get(iIdx, binaryen.i32), m.i32.const(1))),
                        m.br(cntLbl),
                    ]))
                ]),
                m.local.get(resIdx, binaryen.i32)
            ], binaryen.i32);
        }

        if (methodName === 'map') {
            const fnNode = rawArgs[0];
            const resIdx = this._addLocal(`$fn_res_${uid}`, binaryen.i32);
            const rawElIdx = this._addLocal(`$fn_raw_${uid}`, binaryen.i32);
            const elExpr = this._unpackListValue(m.local.get(rawElIdx, binaryen.i32), elemType);
            const mappedExpr = this._compileLambdaInline(fnNode, [{ expr: elExpr, horizonType: elemType, binType: elemBin }]);
            return m.block(null, [
                m.local.set(arrIdx, arrExpr),
                m.local.set(lenIdx, m.call('horizon_collections.list_len', [m.local.get(arrIdx, binaryen.i32)], binaryen.i32)),
                m.local.set(resIdx, m.call('horizon_collections.list_create', [m.i32.const(0)], binaryen.i32)),
                m.local.set(iIdx, m.i32.const(0)),
                m.block(brkLbl, [
                    m.loop(cntLbl, m.block(null, [
                        m.br_if(brkLbl, m.i32.ge_s(m.local.get(iIdx, binaryen.i32), m.local.get(lenIdx, binaryen.i32))),
                        m.local.set(rawElIdx, m.call('horizon_collections.list_get', [
                            m.local.get(arrIdx, binaryen.i32),
                            m.local.get(iIdx, binaryen.i32)
                        ], binaryen.i32)),
                        m.call('horizon_collections.list_append', [
                            m.local.get(resIdx, binaryen.i32),
                            this._packListValue(mappedExpr)
                        ], binaryen.none),
                        m.local.set(iIdx, m.i32.add(m.local.get(iIdx, binaryen.i32), m.i32.const(1))),
                        m.br(cntLbl),
                    ]))
                ]),
                m.local.get(resIdx, binaryen.i32)
            ], binaryen.i32);
        }

        // fold(init, fn) or reduce(init, fn) or reduce(fn)
        const hasInit = methodName === 'fold' || rawArgs.length >= 2;
        const initNode = hasInit ? rawArgs[0] : null;
        const fnNode = hasInit ? rawArgs[1] : rawArgs[0];
        const initExpr = hasInit ? this._compileExpression(initNode) : null;
        const accHorizonType = hasInit ? (this._inferType(initNode) || elemType) : elemType;
        const accBin = hasInit
            ? (initExpr ? binaryen.getExpressionType(initExpr) : this._horizonTypeToBinaryen(accHorizonType))
            : elemBin;
        const accIdx = this._addLocal(`$fn_acc_${uid}`, accBin);
        const rawElIdx = this._addLocal(`$fn_raw_${uid}`, binaryen.i32);

        const elExpr = this._unpackListValue(m.local.get(rawElIdx, binaryen.i32), elemType);
        const nextAccExpr = this._autoCast(
            this._compileLambdaInline(fnNode, [
                { expr: m.local.get(accIdx, accBin), horizonType: accHorizonType, binType: accBin },
                { expr: elExpr, horizonType: elemType, binType: elemBin },
            ]),
            accBin
        );

        const initBlock = hasInit
            ? [
                m.local.set(accIdx, this._autoCast(initExpr, accBin)),
                m.local.set(iIdx, m.i32.const(0)),
            ]
            : [
                m.if(
                    m.i32.gt_s(m.local.get(lenIdx, binaryen.i32), m.i32.const(0)),
                    m.block(null, [
                        m.local.set(accIdx, this._autoCast(
                            this._unpackListValue(
                                m.call('horizon_collections.list_get', [m.local.get(arrIdx, binaryen.i32), m.i32.const(0)], binaryen.i32),
                                elemType
                            ),
                            accBin
                        )),
                        m.local.set(iIdx, m.i32.const(1)),
                    ]),
                    m.block(null, [
                        m.local.set(accIdx, this._defaultValueForType(accBin)),
                        m.local.set(iIdx, m.i32.const(0)),
                    ])
                )
            ];

        return m.block(null, [
            m.local.set(arrIdx, arrExpr),
            m.local.set(lenIdx, m.call('horizon_collections.list_len', [m.local.get(arrIdx, binaryen.i32)], binaryen.i32)),
            ...initBlock,
            m.block(brkLbl, [
                m.loop(cntLbl, m.block(null, [
                    m.br_if(brkLbl, m.i32.ge_s(m.local.get(iIdx, binaryen.i32), m.local.get(lenIdx, binaryen.i32))),
                    m.local.set(rawElIdx, m.call('horizon_collections.list_get', [
                        m.local.get(arrIdx, binaryen.i32),
                        m.local.get(iIdx, binaryen.i32)
                    ], binaryen.i32)),
                    m.local.set(accIdx, nextAccExpr),
                    m.local.set(iIdx, m.i32.add(m.local.get(iIdx, binaryen.i32), m.i32.const(1))),
                    m.br(cntLbl),
                ]))
            ]),
            m.local.get(accIdx, accBin)
        ], accBin);
    }

    // ─── Expression Compilation ──────────────────────────────────

    _compileExpression(node) {
        if (!node) return null;

        switch (node.type) {
            case 'IntegerLiteral':
                return this.module.i32.const(node.value);

            case 'FloatLiteral':
                return this.module.f32.const(node.value);

            case 'BooleanLiteral':
                return this.module.i32.const(node.value ? 1 : 0);

            case 'NullLiteral':
                return this.module.i32.const(0);

            case 'StringLiteral':
                return this._compileStringLiteral(node.value);

            case 'ListLiteral': {
                const elements = node.elements || [];
                const tempIdx = this._addLocal(`$list_lit_${this._tempCounter++}`, binaryen.i32);
                const exprs = [
                    this.module.local.set(tempIdx,
                        this.module.call('horizon_collections.list_create', [this.module.i32.const(elements.length)], binaryen.i32)
                    )
                ];
                for (let i = 0; i < elements.length; i++) {
                    const elemExpr = this._compileExpression(elements[i]);
                    let finalElemExpr = elemExpr;
                    const et = binaryen.getExpressionType(finalElemExpr);
                    if (et === binaryen.f32) {
                        finalElemExpr = this.module.i32.reinterpret(finalElemExpr);
                    } else if (et === binaryen.f64) {
                        finalElemExpr = this.module.i32.reinterpret(this.module.f32.demote(finalElemExpr));
                    } else if (et === binaryen.i64) {
                        finalElemExpr = this.module.i32.wrap(finalElemExpr);
                    }
                    exprs.push(
                        this.module.call('horizon_collections.list_set', [
                            this.module.local.get(tempIdx, binaryen.i32),
                            this.module.i32.const(i),
                            finalElemExpr
                        ], binaryen.none)
                    );
                }
                exprs.push(this.module.local.get(tempIdx, binaryen.i32));
                return this.module.block(null, exprs, binaryen.i32);
            }

            case 'DictLiteral': {
                const pairs = node.pairs || [];
                const tempIdx = this._addLocal(`$dict_lit_${this._tempCounter++}`, binaryen.i32);
                const exprs = [
                    this.module.local.set(tempIdx,
                        this.module.call('horizon_collections.dict_create', [], binaryen.i32)
                    )
                ];
                for (const pair of pairs) {
                    exprs.push(
                        this.module.call('horizon_collections.dict_set', [
                            this.module.local.get(tempIdx, binaryen.i32),
                            this._compileExpression(pair.key),
                            this.module.i32.const(-1),
                            this._compileExpression(pair.value)
                        ], binaryen.none)
                    );
                }
                exprs.push(this.module.local.get(tempIdx, binaryen.i32));
                return this.module.block(null, exprs, binaryen.i32);
            }

            case 'InterpolatedStringLiteral': {
                if (!node.parts || node.parts.length === 0) {
                    return this._compileStringLiteral('');
                }
                let acc = null;
                for (const part of node.parts) {
                    let partPtr = null;
                    if (part.type === 'text') {
                        partPtr = this._compileStringLiteral(part.value);
                    } else if (part.type === 'expression') {
                        const valExpr = this._compileExpression(part.value);
                        const hType = this._inferType(part.value);
                        const bType = binaryen.getExpressionType(valExpr);
                        if (hType === 'string' || hType === 'String') {
                            partPtr = this._autoCast(valExpr, binaryen.i32);
                        } else if (hType === 'bool') {
                            partPtr = this.module.call('horizon_rt.bool_to_str', [this._autoCast(valExpr, binaryen.i32)], binaryen.i32);
                        } else if (bType === binaryen.f32 || bType === binaryen.f64 || hType === 'float32' || hType === 'float64' || hType === 'float') {
                            partPtr = this.module.call('horizon_rt.float_to_str', [this._autoCast(valExpr, binaryen.f32)], binaryen.i32);
                        } else {
                            partPtr = this.module.call('horizon_rt.int_to_str', [this._autoCast(valExpr, binaryen.i32)], binaryen.i32);
                        }
                    }
                    if (partPtr !== null) {
                        acc = acc === null
                            ? partPtr
                            : this.module.call('horizon_rt.str_concat', [acc, partPtr], binaryen.i32);
                    }
                }
                return acc !== null ? acc : this._compileStringLiteral('');
            }

            case 'Identifier':
                return this._compileIdentifier(node);

            case 'MatchExpression':
                return this._compileMatchExpression(node, false);

            case 'BinaryExpression':
                return this._compileBinaryExpr(node);

            case 'UnaryExpression':
                return this._compileUnaryExpr(node);

            case 'FunctionCall':
                return this._compileFunctionCall(node);

            case 'UpdateExpression':
                return this._compileUpdateExpr(node);

            case 'MemberAccess':
                return this._compileMemberAccess(node);

            case 'IndexAccess': {
                const bufChain = this._unwrapBufferIndexChain(node);
                if (bufChain) {
                    const m = this.module;
                    const rootExpr = this._compileExpression(bufChain.rootObj);
                    if (rootExpr) {
                        const bufIdx = this._addLocal(`$buf_get_${this._tempCounter++}`, binaryen.i32);
                        const flatIdx = this._compileBufferFlatIndex(bufIdx, bufChain.indices);
                        let getCall;
                        let retBinType = binaryen.i32;
                        if (bufChain.elemType === 'float32' || bufChain.elemType === 'float') {
                            retBinType = binaryen.f32;
                            getCall = m.call('horizon_buffer.buf_get_f32', [m.local.get(bufIdx, binaryen.i32), flatIdx], binaryen.f32);
                        } else if (bufChain.elemType === 'float64' || bufChain.elemType === 'double') {
                            retBinType = binaryen.f64;
                            getCall = m.call('horizon_buffer.buf_get_f64', [m.local.get(bufIdx, binaryen.i32), flatIdx], binaryen.f64);
                        } else {
                            getCall = m.call('horizon_buffer.buf_get_i32', [m.local.get(bufIdx, binaryen.i32), flatIdx], binaryen.i32);
                        }
                        return m.block(null, [m.local.set(bufIdx, rootExpr), getCall], retBinType);
                    }
                }
                const objType = this._inferType(node.object);
                const objExpr = this._compileExpression(node.object);
                const idxExpr = this._compileExpression(node.index);
                if (objType && this.unitNames.has(objType) && this._getUnitMethodNode(objType, 'get')) {
                    const getFunc = this._resolveUnitMethod(objType, 'get');
                    const retType = this._getUnitMethodReturnType(objType, 'get');
                    return this.module.call(getFunc, [objExpr, this._autoCast(idxExpr, binaryen.i32)], retType);
                }
                if (this._isDictType(objType)) {
                    // Dictionary index read: dict_get(id, keyPtr, keyLen=-1)
                    return this.module.call('horizon_collections.dict_get', [
                        objExpr,
                        idxExpr,
                        this.module.i32.const(-1)
                    ], binaryen.i32);
                } else {
                    // List index read: list_get(id, index)
                    let callExpr = this.module.call('horizon_collections.list_get', [
                        objExpr,
                        this._autoCast(idxExpr, binaryen.i32)
                    ], binaryen.i32);
                    if (objType && objType.startsWith('[') && objType.endsWith(']')) {
                        const elemType = objType.slice(1, -1);
                        if (elemType === 'float32' || elemType === 'float') {
                            callExpr = this.module.f32.reinterpret(callExpr);
                        } else if (elemType === 'float64' || elemType === 'double') {
                            callExpr = this.module.f64.promote(this.module.f32.reinterpret(callExpr));
                        } else if (elemType === 'int64' || elemType === 'uint64') {
                            callExpr = this.module.i64.extend_s(callExpr);
                        }
                    }
                    return callExpr;
                }
            }

            case 'SliceExpression': {
                const objExpr = this._compileExpression(node.object);
                const startVal = node.start ? this._autoCast(this._compileExpression(node.start), binaryen.i32) : this.module.i32.const(-1000000);
                const stopVal = node.stop ? this._autoCast(this._compileExpression(node.stop), binaryen.i32) : this.module.i32.const(-1000000);
                const stepVal = node.step ? this._autoCast(this._compileExpression(node.step), binaryen.i32) : this.module.i32.const(1);
                return this.module.call('horizon_collections.list_slice', [
                    objExpr,
                    startVal,
                    stopVal,
                    stepVal
                ], binaryen.i32);
            }

            case 'ListAllocExpression': {
                const m = this.module;
                const dims = (node.dims && node.dims.length > 0) ? node.dims : [node.size];
                const d0Expr = dims[0] ? this._autoCast(this._compileExpression(dims[0]), binaryen.i32) : m.i32.const(0);

                if (dims.length === 1) {
                    if (!node.initValue) {
                        return m.call('horizon_collections.list_create', [d0Expr], binaryen.i32);
                    }
                    const uid = this._tempCounter++;
                    const idIdx = this._addLocal(`$lalloc_${uid}`, binaryen.i32);
                    const initPacked = this._packListValue(this._compileExpression(node.initValue));
                    return m.block(null, [
                        m.local.set(idIdx, m.call('horizon_collections.list_create', [d0Expr], binaryen.i32)),
                        m.call('horizon_collections.list_fill', [m.local.get(idIdx, binaryen.i32), initPacked], binaryen.none),
                        m.local.get(idIdx, binaryen.i32),
                    ], binaryen.i32);
                }

                if (dims.length === 2) {
                    const uid = this._tempCounter++;
                    const d0Idx = this._addLocal(`$la_d0_${uid}`, binaryen.i32);
                    const d1Idx = this._addLocal(`$la_d1_${uid}`, binaryen.i32);
                    const outerIdx = this._addLocal(`$la_out_${uid}`, binaryen.i32);
                    const innerIdx = this._addLocal(`$la_in_${uid}`, binaryen.i32);
                    const iIdx = this._addLocal(`$la_i_${uid}`, binaryen.i32);
                    const d1Expr = this._autoCast(this._compileExpression(dims[1]), binaryen.i32);

                    const stmts = [
                        m.local.set(d0Idx, d0Expr),
                        m.local.set(d1Idx, d1Expr),
                        m.local.set(outerIdx, m.call('horizon_collections.list_create', [m.local.get(d0Idx, binaryen.i32)], binaryen.i32)),
                        m.local.set(iIdx, m.i32.const(0)),
                    ];
                    let initIdx = -1;
                    if (node.initValue) {
                        initIdx = this._addLocal(`$la_init_${uid}`, binaryen.i32);
                        stmts.push(m.local.set(initIdx, this._packListValue(this._compileExpression(node.initValue))));
                    }
                    const loopBody = [
                        m.br_if(`$la_exit_${uid}`, m.i32.ge_s(m.local.get(iIdx, binaryen.i32), m.local.get(d0Idx, binaryen.i32))),
                        m.local.set(innerIdx, m.call('horizon_collections.list_create', [m.local.get(d1Idx, binaryen.i32)], binaryen.i32)),
                    ];
                    if (initIdx !== -1) {
                        loopBody.push(m.call('horizon_collections.list_fill', [m.local.get(innerIdx, binaryen.i32), m.local.get(initIdx, binaryen.i32)], binaryen.none));
                    }
                    loopBody.push(
                        m.call('horizon_collections.list_set', [m.local.get(outerIdx, binaryen.i32), m.local.get(iIdx, binaryen.i32), m.local.get(innerIdx, binaryen.i32)], binaryen.none),
                        m.local.set(iIdx, m.i32.add(m.local.get(iIdx, binaryen.i32), m.i32.const(1))),
                        m.br(`$la_loop_${uid}`)
                    );
                    stmts.push(m.block(`$la_exit_${uid}`, [m.loop(`$la_loop_${uid}`, m.block(null, loopBody))]));
                    stmts.push(m.local.get(outerIdx, binaryen.i32));
                    return m.block(null, stmts, binaryen.i32);
                }

                // 3D list allocation: [[[T]]].alloc(d0, d1, d2, init?)
                {
                    const uid = this._tempCounter++;
                    const d0Idx = this._addLocal(`$la3_d0_${uid}`, binaryen.i32);
                    const d1Idx = this._addLocal(`$la3_d1_${uid}`, binaryen.i32);
                    const d2Idx = this._addLocal(`$la3_d2_${uid}`, binaryen.i32);
                    const outerIdx = this._addLocal(`$la3_out_${uid}`, binaryen.i32);
                    const midIdx = this._addLocal(`$la3_mid_${uid}`, binaryen.i32);
                    const innerIdx = this._addLocal(`$la3_in_${uid}`, binaryen.i32);
                    const iIdx = this._addLocal(`$la3_i_${uid}`, binaryen.i32);
                    const jIdx = this._addLocal(`$la3_j_${uid}`, binaryen.i32);
                    const d1Expr = this._autoCast(this._compileExpression(dims[1]), binaryen.i32);
                    const d2Expr = this._autoCast(this._compileExpression(dims[2]), binaryen.i32);

                    const stmts = [
                        m.local.set(d0Idx, d0Expr),
                        m.local.set(d1Idx, d1Expr),
                        m.local.set(d2Idx, d2Expr),
                        m.local.set(outerIdx, m.call('horizon_collections.list_create', [m.local.get(d0Idx, binaryen.i32)], binaryen.i32)),
                        m.local.set(iIdx, m.i32.const(0)),
                    ];
                    let initIdx = -1;
                    if (node.initValue) {
                        initIdx = this._addLocal(`$la3_init_${uid}`, binaryen.i32);
                        stmts.push(m.local.set(initIdx, this._packListValue(this._compileExpression(node.initValue))));
                    }
                    const innerLoopBody = [
                        m.br_if(`$la3_jexit_${uid}`, m.i32.ge_s(m.local.get(jIdx, binaryen.i32), m.local.get(d1Idx, binaryen.i32))),
                        m.local.set(innerIdx, m.call('horizon_collections.list_create', [m.local.get(d2Idx, binaryen.i32)], binaryen.i32)),
                    ];
                    if (initIdx !== -1) {
                        innerLoopBody.push(m.call('horizon_collections.list_fill', [m.local.get(innerIdx, binaryen.i32), m.local.get(initIdx, binaryen.i32)], binaryen.none));
                    }
                    innerLoopBody.push(
                        m.call('horizon_collections.list_set', [m.local.get(midIdx, binaryen.i32), m.local.get(jIdx, binaryen.i32), m.local.get(innerIdx, binaryen.i32)], binaryen.none),
                        m.local.set(jIdx, m.i32.add(m.local.get(jIdx, binaryen.i32), m.i32.const(1))),
                        m.br(`$la3_jloop_${uid}`)
                    );
                    const outerLoopBody = [
                        m.br_if(`$la3_iexit_${uid}`, m.i32.ge_s(m.local.get(iIdx, binaryen.i32), m.local.get(d0Idx, binaryen.i32))),
                        m.local.set(midIdx, m.call('horizon_collections.list_create', [m.local.get(d1Idx, binaryen.i32)], binaryen.i32)),
                        m.local.set(jIdx, m.i32.const(0)),
                        m.block(`$la3_jexit_${uid}`, [m.loop(`$la3_jloop_${uid}`, m.block(null, innerLoopBody))]),
                        m.call('horizon_collections.list_set', [m.local.get(outerIdx, binaryen.i32), m.local.get(iIdx, binaryen.i32), m.local.get(midIdx, binaryen.i32)], binaryen.none),
                        m.local.set(iIdx, m.i32.add(m.local.get(iIdx, binaryen.i32), m.i32.const(1))),
                        m.br(`$la3_iloop_${uid}`)
                    ];
                    stmts.push(m.block(`$la3_iexit_${uid}`, [m.loop(`$la3_iloop_${uid}`, m.block(null, outerLoopBody))]));
                    stmts.push(m.local.get(outerIdx, binaryen.i32));
                    return m.block(null, stmts, binaryen.i32);
                }
            }

            case 'BufferAllocExpression': {
                const m = this.module;
                const elemKind = this._bufferElemKind(node.elementType);
                const dims = node.dims || [];
                const ndims = Math.max(1, Math.min(3, dims.length));
                const d0 = dims[0] ? this._autoCast(this._compileExpression(dims[0]), binaryen.i32) : m.i32.const(0);
                const d1 = dims[1] ? this._autoCast(this._compileExpression(dims[1]), binaryen.i32) : m.i32.const(1);
                const d2 = dims[2] ? this._autoCast(this._compileExpression(dims[2]), binaryen.i32) : m.i32.const(1);
                const isGpu = node.isGpu ? 1 : 0;
                const allocCall = m.call('horizon_buffer.buf_alloc', [
                    m.i32.const(elemKind),
                    d0,
                    d1,
                    d2,
                    m.i32.const(ndims),
                    m.i32.const(isGpu)
                ], binaryen.i32);
                if (!node.initValue) {
                    return allocCall;
                }
                const uid = this._tempCounter++;
                const bufIdx = this._addLocal(`$balloc_${uid}`, binaryen.i32);
                const initExpr = this._compileExpression(node.initValue);
                return m.block(null, [
                    m.local.set(bufIdx, allocCall),
                    this._compileBufferFill(m.local.get(bufIdx, binaryen.i32), node.elementType, initExpr),
                    m.local.get(bufIdx, binaryen.i32),
                ], binaryen.i32);
            }

            case 'MoveExpression': {
                const m = this.module;
                if (node.expression && node.expression.type === 'Identifier') {
                    const idx = this._getLocal(node.expression.name);
                    if (idx !== undefined) {
                        const entry = this.currentLocals.get(node.expression.name);
                        const varType = entry ? entry.type : binaryen.i32;
                        const tmpIdx = this._addLocal(`$move_${this._tempCounter++}`, varType);
                        const zeroVal = varType === binaryen.f32 ? m.f32.const(0)
                            : varType === binaryen.f64 ? m.f64.const(0)
                            : varType === binaryen.i64 ? m.i64.const(0, 0)
                            : m.i32.const(0);
                        return m.block(null, [
                            m.local.set(tmpIdx, m.local.get(idx, varType)),
                            m.local.set(idx, zeroVal),
                            m.local.get(tmpIdx, varType),
                        ], varType);
                    }
                }
                return this._compileExpression(node.expression);
            }

            case 'CatchFallbackExpression':
                return this._compileExpression(node.tryExpr);

            case 'TernaryExpression': {
                const cond = this._autoCast(this._compileExpression(node.test), binaryen.i32);
                const thenE = this._compileExpression(node.consequent);
                const elseE = this._compileExpression(node.alternate);
                const tThen = binaryen.getExpressionType(thenE);
                const tElse = binaryen.getExpressionType(elseE);
                const resType = (tThen === binaryen.f64 || tElse === binaryen.f64) ? binaryen.f64
                    : (tThen === binaryen.f32 || tElse === binaryen.f32) ? binaryen.f32
                    : (tThen === binaryen.i64 || tElse === binaryen.i64) ? binaryen.i64
                    : tThen;
                return this.module.if(cond, this._autoCast(thenE, resType), this._autoCast(elseE, resType));
            }

            case 'ReturnStatement':
                return this._compileReturn(node);

            case 'NewExpression':
                return this._compileNewExpression(node);

            case 'AsyncBlockExpression': {
                // WASM single-threaded fallback: execute body synchronously.
                // Handle trailing ReturnStatement without returning from the enclosing function.
                const stmts = node.body || [];
                const compiled = [];
                let resultExpr = null;
                for (let i = 0; i < stmts.length; i++) {
                    const s = stmts[i];
                    if (s.type === 'ReturnStatement') {
                        if (s.argument) {
                            resultExpr = this._compileExpression(s.argument);
                        }
                        break;
                    }
                    const c = this._compileStatement(s);
                    if (c) compiled.push(c);
                }
                if (resultExpr) {
                    compiled.push(resultExpr);
                    return compiled.length === 1 ? compiled[0] : this.module.block(null, compiled, binaryen.auto);
                }
                compiled.push(this.module.i32.const(0));
                return compiled.length === 1 ? compiled[0] : this.module.block(null, compiled, binaryen.i32);
            }

            case 'AwaitExpression':
                return this._compileExpression(node.expression);

            case 'VoidLiteral':
                return this.module.nop();

            default:
                // Unsupported expression — emit nop
                return this.module.nop();
        }
    }

    // ─── String Literals ─────────────────────────────────────────

    _compileStringLiteral(value) {
        const { offset } = this.memory.addStringConstant(value);
        // Return pointer to string in linear memory
        return this.module.i32.const(offset);
    }

    // ─── Identifiers ─────────────────────────────────────────────

    _compileIdentifier(node) {
        const idx = this._getLocal(node.name);
        if (idx !== undefined) {
            const entry = this.currentLocals.get(node.name);
            const varType = entry ? entry.type : binaryen.i32;
            return this.module.local.get(idx, varType);
        }

        // Handle implicit member access on `this` inside unit methods
        if (this.currentUnitName) {
            const layout = this.memory.getUnitLayout(this.currentUnitName);
            const field = layout ? layout.fields[node.name] : null;
            if (field) {
                const thisIdx = this._getLocal('this');
                if (thisIdx !== undefined) {
                    return this._loadField(
                        field.offset,
                        4,
                        this.module.local.get(thisIdx, binaryen.i32),
                        field.wasmType
                    );
                }
            }
        }

        // Handle top-level module globals / constants
        if (this.topLevelGlobals.has(node.name)) {
            const g = this.topLevelGlobals.get(node.name);
            return this.module.global.get(g.globalName, g.wasmType);
        }

        // Unknown identifier — return 0
        return this.module.i32.const(0);
    }

    // ─── Binary Expressions ──────────────────────────────────────

    _compileBinaryExpr(node) {
        const left = this._compileExpression(node.left);
        const right = this._compileExpression(node.right);
        if (!left || !right) return this.module.i32.const(0);

        // Logical operations: compile to logical i32 and/or
        if (node.operator === '&&') {
            return this.module.i32.and(this._autoCast(left, binaryen.i32), this._autoCast(right, binaryen.i32));
        }
        if (node.operator === '||') {
            return this.module.i32.or(this._autoCast(left, binaryen.i32), this._autoCast(right, binaryen.i32));
        }

        // Determine left and right expression types
        const leftType = binaryen.getExpressionType(left);
        const rightType = binaryen.getExpressionType(right);

        // Unify child types to the widest type
        let type = binaryen.i32;
        if (leftType === binaryen.f64 || rightType === binaryen.f64) {
            type = binaryen.f64;
        } else if (leftType === binaryen.f32 || rightType === binaryen.f32) {
            type = binaryen.f32;
        } else if (leftType === binaryen.i64 || rightType === binaryen.i64) {
            type = binaryen.i64;
        }

        const l = this._autoCast(left, type);
        const r = this._autoCast(right, type);

        if (type === binaryen.f32) {
            switch (node.operator) {
                case '+':  return this.module.f32.add(l, r);
                case '-':  return this.module.f32.sub(l, r);
                case '*':  return this.module.f32.mul(l, r);
                case '/':  return this.module.f32.div(l, r);
                case '==': return this.module.f32.eq(l, r);
                case '!=': return this.module.f32.ne(l, r);
                case '<':  return this.module.f32.lt(l, r);
                case '<=': return this.module.f32.le(l, r);
                case '>':  return this.module.f32.gt(l, r);
                case '>=': return this.module.f32.ge(l, r);
                default:   return this.module.f32.const(0);
            }
        }
        if (type === binaryen.f64) {
            switch (node.operator) {
                case '+':  return this.module.f64.add(l, r);
                case '-':  return this.module.f64.sub(l, r);
                case '*':  return this.module.f64.mul(l, r);
                case '/':  return this.module.f64.div(l, r);
                case '==': return this.module.f64.eq(l, r);
                case '!=': return this.module.f64.ne(l, r);
                case '<':  return this.module.f64.lt(l, r);
                case '<=': return this.module.f64.le(l, r);
                case '>':  return this.module.f64.gt(l, r);
                case '>=': return this.module.f64.ge(l, r);
                default:   return this.module.f64.const(0);
            }
        }
        if (type === binaryen.i64) {
            switch (node.operator) {
                case '+':  return this.module.i64.add(l, r);
                case '-':  return this.module.i64.sub(l, r);
                case '*':  return this.module.i64.mul(l, r);
                case '/':  return this.module.i64.div_s(l, r);
                case '==': return this.module.i64.eq(l, r);
                case '!=': return this.module.i64.ne(l, r);
                case '<':  return this.module.i64.lt_s(l, r);
                case '<=': return this.module.i64.le_s(l, r);
                case '>':  return this.module.i64.gt_s(l, r);
                case '>=': return this.module.i64.ge_s(l, r);
                default:   return this.module.i64.const(0);
            }
        }

        // Default: i32
        switch (node.operator) {
            case '+':  return this.module.i32.add(l, r);
            case '-':  return this.module.i32.sub(l, r);
            case '*':  return this.module.i32.mul(l, r);
            case '/':  return this.module.i32.div_s(l, r);
            case '%':  return this.module.i32.rem_s(l, r);
            case '==': return this.module.i32.eq(l, r);
            case '!=': return this.module.i32.ne(l, r);
            case '<':  return this.module.i32.lt_s(l, r);
            case '<=': return this.module.i32.le_s(l, r);
            case '>':  return this.module.i32.gt_s(l, r);
            case '>=': return this.module.i32.ge_s(l, r);
            default:   return this.module.i32.const(0);
        }
    }

    // ─── Unary Expressions ───────────────────────────────────────

    _compileUnaryExpr(node) {
        const operand = this._compileExpression(node.operand);
        if (!operand) return this.module.i32.const(0);

        const opType = binaryen.getExpressionType(operand);

        switch (node.operator) {
            case '-':
                if (opType === binaryen.f32) return this.module.f32.neg(operand);
                if (opType === binaryen.f64) return this.module.f64.neg(operand);
                if (opType === binaryen.i64) return this.module.i64.sub(this.module.i64.const(0), operand);
                return this.module.i32.sub(this.module.i32.const(0), operand);
            case '!':
                if (opType === binaryen.f32) return this.module.i32.eqz(this.module.i32.trunc_s.f32(operand));
                if (opType === binaryen.f64) return this.module.i32.eqz(this.module.i32.trunc_s.f64(operand));
                return this.module.i32.eqz(this._autoCast(operand, binaryen.i32));
            default:
                return operand;
        }
    }

    // ─── Update Expressions (++, --) ─────────────────────────────

    _compileUpdateExpr(node) {
        if (node.argument.type !== 'Identifier') return this.module.nop();
        const idx = this._getLocal(node.argument.name);
        if (idx === undefined) return this.module.nop();

        const varInfo = Array.from(this.currentLocals.values()).find(l => l.idx === idx);
        const varType = varInfo ? varInfo.type : binaryen.i32;

        if (node.operator === '++') {
            if (varType === binaryen.f32) {
                return this.module.local.set(idx,
                    this.module.f32.add(this.module.local.get(idx, binaryen.f32), this.module.f32.const(1))
                );
            }
            if (varType === binaryen.f64) {
                return this.module.local.set(idx,
                    this.module.f64.add(this.module.local.get(idx, binaryen.f64), this.module.f64.const(1))
                );
            }
            if (varType === binaryen.i64) {
                return this.module.local.set(idx,
                    this.module.i64.add(this.module.local.get(idx, binaryen.i64), this.module.i64.const(1))
                );
            }
            return this.module.local.set(idx,
                this.module.i32.add(this.module.local.get(idx, binaryen.i32), this.module.i32.const(1))
            );
        }
        if (node.operator === '--') {
            if (varType === binaryen.f32) {
                return this.module.local.set(idx,
                    this.module.f32.sub(this.module.local.get(idx, binaryen.f32), this.module.f32.const(1))
                );
            }
            if (varType === binaryen.f64) {
                return this.module.local.set(idx,
                    this.module.f64.sub(this.module.local.get(idx, binaryen.f64), this.module.f64.const(1))
                );
            }
            if (varType === binaryen.i64) {
                return this.module.local.set(idx,
                    this.module.i64.sub(this.module.local.get(idx, binaryen.i64), this.module.i64.const(1))
                );
            }
            return this.module.local.set(idx,
                this.module.i32.sub(this.module.local.get(idx, binaryen.i32), this.module.i32.const(1))
            );
        }
        return this.module.nop();
    }

    // ─── Member Access ───────────────────────────────────────────

    _compileMemberAccess(node) {
        // Slice broadcast property read: xs = points[:].x -> returns [T]
        if (node._sliceBroadcast && !node._sliceMemberInfo?.isMethod && node.object?.type === 'SliceExpression') {
            return this._compileSlicePropertyRead(node);
        }

        // Namespace-style access like IO.Console.Log is handled under FunctionCall
        const chain = this._flattenMemberAccess(node);

        // Instance field access
        const objType = this._inferType(node.object);
        if (objType === 'EigsResult') {
            const objExpr = this._compileExpression(node.object);
            if (objExpr) {
                if (node.member === 'values') {
                    return this.module.call('horizon_linalg.eigs_res_get_values', [objExpr], binaryen.i32);
                }
                if (node.member === 'vectors') {
                    return this.module.call('horizon_linalg.eigs_res_get_vectors', [objExpr], binaryen.i32);
                }
            }
        }
        if (this._bufferElemType(objType)) {
            if (node.member === 'length' || node.member === 'size') {
                const objExpr = this._compileExpression(node.object);
                if (objExpr) return this.module.call('horizon_buffer.buf_len', [objExpr], binaryen.i32);
            }
            if (node.member === 'byteLength') {
                const objExpr = this._compileExpression(node.object);
                if (objExpr) return this.module.call('horizon_buffer.buf_byte_len', [objExpr], binaryen.i32);
            }
        }
        if (objType && ((objType.startsWith('[') && objType.endsWith(']')) || (objType.startsWith('{') && objType.endsWith('}')))) {
            if (node.member === 'length') {
                const objExpr = this._compileExpression(node.object);
                if (objExpr) {
                    return this.module.call('horizon_collections.list_len', [objExpr], binaryen.i32);
                }
            }
        }
        if (objType && (this.unitNames.has(objType) || this.structNames.has(objType))) {
            const layout = this.memory.getUnitLayout(objType);
            const field = layout ? layout.fields[node.member] : null;
            if (field) {
                const objExpr = this._compileExpression(node.object);
                if (objExpr) {
                    return this._loadField(
                        field.offset,
                        4,
                        objExpr,
                        field.wasmType
                    );
                }
            }
        }

        return this.module.i32.const(0);
    }

    _flattenMemberAccess(node) {
        const parts = [];
        let curr = node;
        while (curr && curr.type === 'MemberAccess') {
            parts.unshift(curr.member);
            curr = curr.object;
        }
        if (curr && curr.type === 'Identifier') parts.unshift(curr.name);
        return parts.join('.');
    }

    // ─── Unit / Struct Heap Instantiation ──────────────────────────

    _compileNewExpression(node) {
        const unitName = typeof node.callee === 'string' ? node.callee : node.callee.name;

        if (this.unitNames.has(unitName) || this.structNames.has(unitName)) {
            const layout = this.memory.getUnitLayout(unitName);
            const size = layout ? layout.size : 4;

            // Define a temporary local for the allocated pointer
            const tempIdx = this._addLocal(`$new_${unitName}_${this._tempCounter++}`, binaryen.i32);

            const instExprs = [];

            // 1. Allocate: temp = __hp; __hp = __hp + size;
            instExprs.push(
                this.module.local.set(tempIdx, this.module.global.get('__hp', binaryen.i32))
            );
            instExprs.push(
                this.module.global.set('__hp',
                    this.module.i32.add(
                        this.module.global.get('__hp', binaryen.i32),
                        this.module.i32.const(size)
                    )
                )
            );

            // 2. Initialize fields to defaults or declared initial values
            if (layout && layout.fields) {
                for (const [fieldName, field] of Object.entries(layout.fields)) {
                    const unitNode = this._findUnitNode(unitName);
                    const propDecl = unitNode?.body.find(e => 
                        (e.type === 'VariableDeclaration' || e.type === 'InletDeclaration' || e.type === 'OutletDeclaration') && 
                        e.name === fieldName
                    );

                    const fieldType = this._horizonTypeToBinaryen(field.wasmType);
                    let initVal = null;
                    if (fieldType === binaryen.f32) initVal = this.module.f32.const(0);
                    else if (fieldType === binaryen.f64) initVal = this.module.f64.const(0);
                    else if (fieldType === binaryen.i64) initVal = this.module.i64.const(0);
                    else initVal = this.module.i32.const(0);

                    if (propDecl && propDecl.value) {
                        const valExpr = this._compileExpression(propDecl.value);
                        if (valExpr && binaryen.Expression.getType(valExpr) !== binaryen.none) {
                            initVal = this._autoCast(valExpr, fieldType);
                        }
                    }

                    if (field.horizonType === 'string' || field.horizonType === 'String') {
                        instExprs.push(
                            this._compileStringStore(
                                field.offset,
                                this.module.local.get(tempIdx, binaryen.i32),
                                initVal,
                                propDecl ? propDecl.value : null
                            )
                        );
                    } else {
                        instExprs.push(
                            this._storeField(
                                field.offset,
                                4,
                                this.module.local.get(tempIdx, binaryen.i32),
                                initVal
                            )
                        );
                    }
                }
            }

            // 3. Call constructor if it exists
            const constructorNode = this._findConstructorNode(unitName);
        // 2.5. Inject `inherit` fields from enclosing parent unit before running child constructor
        const childUnitNode = this._findUnitNode(unitName);
        if (childUnitNode && this.currentUnitName && this._getLocal('this') !== undefined) {
            const parentLayout = this.memory.getUnitLayout(this.currentUnitName);
            const childLayout = this.memory.getUnitLayout(unitName);
            if (parentLayout && parentLayout.fields && childLayout && childLayout.fields) {
                const thisLocal = this._getLocal('this');
                for (const prop of (childUnitNode.body || [])) {
                    if ((prop.type === 'PropertyDeclaration' || prop.type === 'VariableDeclaration') && (prop.isInherit || prop.isInherited)) {
                        const childField = childLayout.fields[prop.name];
                        if (!childField) continue;
                        let parentField = parentLayout.fields[prop.name];
                        if (!parentField) {
                            parentField = Object.values(parentLayout.fields).find(
                                f => f.horizonType === childField.horizonType
                            );
                        }
                        if (parentField) {
                            const valExpr = this._loadField(
                                parentField.offset, 4,
                                this.module.local.get(thisLocal, binaryen.i32),
                                parentField.wasmType
                            );
                            instExprs.push(
                                this._storeField(
                                    childField.offset, 4,
                                    this.module.local.get(tempIdx, binaryen.i32),
                                    valExpr
                                )
                            );
                        }
                    }
                }
            }
        }

        if (constructorNode) {
                const callArgs = [this.module.local.get(tempIdx, binaryen.i32)];
                for (const arg of (node.args || [])) {
                    const val = arg.value || arg;
                    callArgs.push(this._compileExpression(val));
                }
                instExprs.push(
                    this.module.call(`${unitName}.constructor`, callArgs, binaryen.none)
                );
            }

            // 3.4. Register live active unit instance in the global bus registry (supports `broadcast Unit.method(...)`)
            const unitNode = this._findUnitNode(unitName);
            if (unitNode && unitNode.type === 'UnitDeclaration') {
                let regName = unitName;
                while (regName) {
                    const { offset, length } = this.memory.addStringConstant(regName);
                    instExprs.push(
                        this.module.call('horizon_rt.register_unit', [
                            this.module.local.get(tempIdx, binaryen.i32),
                            this.module.i32.const(offset),
                            this.module.i32.const(length)
                        ], binaryen.none)
                    );
                    regName = this.unitParents.get(regName);
                }
            }

            // 3.5. Call _start_behaviors helper if this unit has behaviors or init statements
            if (unitNode) {
                const hasBehaviors = this._getUnitBehaviors(unitNode).length > 0;
                const hasOtherStmts = unitNode.body.some(e => 
                    e.type !== 'PropertyDeclaration' &&
                    e.type !== 'ConstructorDeclaration' &&
                    e.type !== 'MethodDeclaration' &&
                    e.type !== 'BehaviorDeclaration' &&
                    e.type !== 'VariableDeclaration' &&
                    e.type !== 'InletDeclaration' &&
                    e.type !== 'OutletDeclaration'
                );
                if (hasBehaviors || hasOtherStmts) {
                    instExprs.push(
                        this.module.call(`${unitName}._start_behaviors`, [
                            this.module.local.get(tempIdx, binaryen.i32)
                        ], binaryen.none)
                    );
                }
            }

            // 4. Return the pointer
            instExprs.push(this.module.local.get(tempIdx, binaryen.i32));

            return this.module.block(null, instExprs, binaryen.i32);
        }

        const importMapping = pluginRegistry.getCallMapping(unitName);
        if (importMapping) {
            const parts = importMapping.split('.');
            const namespace = parts[0];
            const name = parts[1];
            const sig = getImportSignature(namespace, name);
            let returnType = binaryen.i32;

            const callArgs = [];
            for (const arg of (node.args || [])) {
                const val = arg.value || arg;
                if (val.type === 'StringLiteral') {
                    const { offset } = this.memory.addStringConstant(val.value);
                    callArgs.push(this.module.i32.const(offset));
                } else {
                    callArgs.push(this._compileExpression(val));
                }
            }

            if (sig && sig.params) {
                for (let i = 0; i < callArgs.length; i++) {
                    if (i < sig.params.length) {
                        const targetType = wasmTypeFromString(binaryen, sig.params[i]);
                        callArgs[i] = this._autoCast(callArgs[i], targetType);
                    }
                }
            }

            return this.module.call(importMapping, callArgs, returnType);
        }

        if ((unitName.startsWith('[') && unitName.endsWith(']')) || (unitName.startsWith('{') && unitName.endsWith('}'))) {
            if (this._isDictType(unitName)) {
                // Dictionary creation
                return this.module.call('horizon_collections.dict_create', [], binaryen.i32);
            } else {
                // List creation
                let sizeExpr = this.module.i32.const(0);
                if (node.args && node.args.length > 0) {
                    const val = node.args[0].value || node.args[0];
                    sizeExpr = this._compileExpression(val);
                }
                return this.module.call('horizon_collections.list_create', [sizeExpr], binaryen.i32);
            }
        }
        if (unitName === 'Window' || unitName === 'UI.Window' || unitName === 'Horizon.UI.Window') {
            let titlePtr = this.module.i32.const(0);
            let titleLen = this.module.i32.const(0);
            if (node.args && node.args.length > 0) {
                const argNode = node.args[0].value || node.args[0];
                if (argNode.type === 'StringLiteral') {
                    const { offset, length } = this.memory.addStringConstant(argNode.value);
                    titlePtr = this.module.i32.const(offset);
                    titleLen = this.module.i32.const(length);
                }
            }
            return this.module.call('horizon_ui.create_window', [titlePtr, titleLen], binaryen.i32);
        }
        if (unitName === 'Slider' || unitName === 'UI.Slider' || unitName === 'Horizon.UI.Slider') {
            let minVal = this.module.f32.const(0.0);
            let maxVal = this.module.f32.const(100.0);
            if (node.args && node.args.length >= 2) {
                const minArg = node.args[0].value || node.args[0];
                const maxArg = node.args[1].value || node.args[1];
                minVal = this._autoCast(this._compileExpression(minArg), binaryen.f32);
                maxVal = this._autoCast(this._compileExpression(maxArg), binaryen.f32);
            }
            return this.module.call('horizon_ui.create_slider', [minVal, maxVal], binaryen.i32);
        }
        if (unitName === 'Text' || unitName === 'UI.Text' || unitName === 'Horizon.UI.Text') {
            let contentPtr = this.module.i32.const(0);
            let contentLen = this.module.i32.const(0);
            let xVal = this.module.f32.const(0.05);
            let yVal = this.module.f32.const(0.05);
            if (node.args && node.args.length >= 1) {
                const contentArg = node.args[0].value || node.args[0];
                if (contentArg.type === 'StringLiteral') {
                    const { offset, length } = this.memory.addStringConstant(contentArg.value);
                    contentPtr = this.module.i32.const(offset);
                    contentLen = this.module.i32.const(length);
                }
            }
            if (node.args && node.args.length >= 3) {
                const xArg = node.args[1].value || node.args[1];
                const yArg = node.args[2].value || node.args[2];
                xVal = this._autoCast(this._compileExpression(xArg), binaryen.f32);
                yVal = this._autoCast(this._compileExpression(yArg), binaryen.f32);
            }
            return this.module.call('horizon_ui.create_text', [contentPtr, contentLen, xVal, yVal], binaryen.i32);
        }
        if (unitName === 'BoundingBox' || unitName === 'UI.BoundingBox' || unitName === 'Horizon.UI.BoundingBox') {
            let labelPtr = this.module.i32.const(0);
            let labelLen = this.module.i32.const(0);
            if (node.args && node.args.length > 0) {
                const argNode = node.args[0].value || node.args[0];
                if (argNode.type === 'StringLiteral') {
                    const { offset, length } = this.memory.addStringConstant(argNode.value);
                    labelPtr = this.module.i32.const(offset);
                    labelLen = this.module.i32.const(length);
                }
            }
            return this.module.call('horizon_ui.create_bbox', [labelPtr, labelLen], binaryen.i32);
        }
        if (unitName === 'FillLayout' || unitName === 'UI.FillLayout' || unitName === 'Horizon.UI.FillLayout' ||
            unitName === 'StackLayout' || unitName === 'UI.StackLayout' || unitName === 'Horizon.UI.StackLayout') {
            return this.module.call('horizon_ui.layout_create', [this.module.i32.const(0)], binaryen.i32);
        }
        if (unitName === 'HorizontalLayout' || unitName === 'UI.HorizontalLayout' || unitName === 'Horizon.UI.HorizontalLayout') {
            return this.module.call('horizon_ui.layout_create', [this.module.i32.const(1)], binaryen.i32);
        }
        if (unitName === 'VerticalLayout' || unitName === 'UI.VerticalLayout' || unitName === 'Horizon.UI.VerticalLayout') {
            return this.module.call('horizon_ui.layout_create', [this.module.i32.const(2)], binaryen.i32);
        }
        if (unitName === 'FrameBufferCanvas' || unitName === 'UI2D.FrameBufferCanvas' || unitName === 'Horizon.UI2D.FrameBufferCanvas') {
            let wExpr = this.module.i32.const(800);
            let hExpr = this.module.i32.const(600);
            if (node.args && node.args.length >= 2) {
                const wArg = node.args[0].value || node.args[0];
                const hArg = node.args[1].value || node.args[1];
                wExpr = this._autoCast(this._compileExpression(wArg), binaryen.i32);
                hExpr = this._autoCast(this._compileExpression(hArg), binaryen.i32);
            }
            return this.module.call('horizon_ui2d.fbc_create', [wExpr, hExpr], binaryen.i32);
        }
        if (unitName === 'Sprite' || unitName === 'UI2D.Sprite' || unitName === 'Horizon.UI2D.Sprite') {
            return this.module.call('horizon_ui2d.create_sprite', [], binaryen.i32);
        }
        if (unitName === 'Label' || unitName === 'UI.Label' || unitName === 'Horizon.UI.Label') {
            let ptr = this.module.i32.const(0);
            let len = this.module.i32.const(0);
            if (node.args && node.args.length > 0) {
                const a0 = node.args[0].value || node.args[0];
                if (a0.type === 'StringLiteral') {
                    const { offset, length } = this.memory.addStringConstant(a0.value);
                    ptr = this.module.i32.const(offset);
                    len = this.module.i32.const(length);
                } else {
                    ptr = this._compileExpression(a0);
                    len = this.module.i32.const(-1);
                }
            }
            return this.module.call('horizon_ui.create_label', [ptr, len], binaryen.i32);
        }
        if (unitName === 'VirtualWindow' || unitName === 'UI.VirtualWindow' || unitName === 'Horizon.UI.VirtualWindow') {
            let wExpr = this.module.i32.const(800);
            let hExpr = this.module.i32.const(600);
            if (node.args && node.args.length >= 2) {
                wExpr = this._autoCast(this._compileExpression(node.args[0].value || node.args[0]), binaryen.i32);
                hExpr = this._autoCast(this._compileExpression(node.args[1].value || node.args[1]), binaryen.i32);
            }
            return this.module.call('horizon_ui.create_virtual_window', [wExpr, hExpr], binaryen.i32);
        }
        if (unitName === 'Gamepad' || unitName === 'Horizon.System.Devices.Gamepad.Gamepad') {
            let idxExpr = this.module.i32.const(0);
            if (node.args && node.args.length > 0) {
                idxExpr = this._autoCast(this._compileExpression(node.args[0].value || node.args[0]), binaryen.i32);
            }
            return this.module.call('horizon_gamepad.create', [idxExpr], binaryen.i32);
        }
        if (unitName === 'VirtualGamepad' || unitName === 'Horizon.System.Devices.Gamepad.VirtualGamepad') {
            let ptr = this.module.i32.const(0);
            let len = this.module.i32.const(0);
            if (node.args && node.args.length > 0) {
                const a0 = node.args[0].value || node.args[0];
                if (a0.type === 'StringLiteral') {
                    const { offset, length } = this.memory.addStringConstant(a0.value);
                    ptr = this.module.i32.const(offset);
                    len = this.module.i32.const(length);
                }
            }
            return this.module.call('horizon_gamepad.create_virtual', [ptr, len], binaryen.i32);
        }
        if (unitName === 'AudioOut' || unitName === 'Horizon.Sound.AudioOut.AudioOut') {
            const rate = node.args && node.args[0] ? this._autoCast(this._compileExpression(node.args[0].value || node.args[0]), binaryen.i32) : this.module.i32.const(44100);
            const ch = node.args && node.args[1] ? this._autoCast(this._compileExpression(node.args[1].value || node.args[1]), binaryen.i32) : this.module.i32.const(1);
            const buf = node.args && node.args[2] ? this._autoCast(this._compileExpression(node.args[2].value || node.args[2]), binaryen.i32) : this.module.i32.const(512);
            return this.module.call('horizon_sound.audio_out_create', [rate, ch, buf], binaryen.i32);
        }
        if (unitName === 'VirtualAudioOut') {
            const a0 = node.args && node.args[0] ? this._autoCast(this._compileExpression(node.args[0].value || node.args[0]), binaryen.f32) : this.module.f32.const(0.0);
            const a1 = node.args && node.args[1] ? this._autoCast(this._compileExpression(node.args[1].value || node.args[1]), binaryen.f32) : this.module.f32.const(0.0);
            const a2 = node.args && node.args[2] ? this._autoCast(this._compileExpression(node.args[2].value || node.args[2]), binaryen.f32) : this.module.f32.const(0.0);
            return this.module.call('horizon_sound.node_create', [this.module.i32.const(10), a0, a1, a2], binaryen.i32);
        }
        if (unitName === 'ExternalModule' || unitName === 'Horizon.System.External.ExternalModule') {
            let ptr = this.module.i32.const(0);
            let len = this.module.i32.const(0);
            if (node.args && node.args.length > 0) {
                const a0 = node.args[0].value || node.args[0];
                if (a0.type === 'StringLiteral') {
                    const { offset, length } = this.memory.addStringConstant(a0.value);
                    ptr = this.module.i32.const(offset);
                    len = this.module.i32.const(length);
                } else {
                    ptr = this._compileExpression(a0);
                    len = this.module.i32.const(-1);
                }
            }
            return this.module.call('horizon_sys.ext_mount', [ptr, len], binaryen.i32);
        }
        return this.module.i32.const(0);
    }

    _inferType(expr) {
        if (!expr) return null;
        if (expr.type === 'MatchExpression') {
            return expr._resolvedType || 'int32';
        }
        if (expr.type === 'Identifier') {
            const name = expr.name;
            if (name === 'this' && this.currentUnitName) {
                return this.currentUnitName;
            }
            if (this.currentUnitName && this.currentMethodName) {
                const key = `${this.currentUnitName}.${this.currentMethodName}.${name}`;
                if (this.varTypeMap.has(key)) return this.varTypeMap.get(key);
            }
            if (this.currentUnitName) {
                const key = `${this.currentUnitName}.${name}`;
                if (this.varTypeMap.has(key)) return this.varTypeMap.get(key);
            }
            if (this.varTypeMap.has(name)) return this.varTypeMap.get(name);
            if (this.unitNames && this.unitNames.has(name)) return name;
            if (this.structNames && this.structNames.has(name)) return name;
            return null;
        }
        if (expr.type === 'MemberAccess') {
            const objType = this._inferType(expr.object);
            if (objType) {
                if (objType === 'EigsResult') {
                    if (expr.member === 'values') return 'Vector';
                    if (expr.member === 'vectors') return 'Matrix';
                }
                if (objType === 'Vector2') {
                    if (expr.member === 'x' || expr.member === 'y') return 'float32';
                }
                if (objType === 'Matrix') {
                    if (expr.member === 'rows' || expr.member === 'cols') return 'int32';
                }
                if (this._bufferElemType(objType)) {
                    if (expr.member === 'length' || expr.member === 'size' || expr.member === 'byteLength') return 'int32';
                }
                if ((objType.startsWith('[') && objType.endsWith(']')) || (objType.startsWith('{') && objType.endsWith('}'))) {
                    if (expr.member === 'length') return 'int32';
                }
                const layout = this.memory.getUnitLayout(objType);
                if (layout && layout.fields[expr.member]) {
                    return layout.fields[expr.member].horizonType || layout.fields[expr.member].type;
                }
            }
            return null;
        }
        if (expr.type === 'FunctionCall') {
            if (expr.callee.type === 'Identifier') {
                if (expr.callee.name === 'Shared') {
                    if (expr.typeArgs && expr.typeArgs[0]) return `Shared<${expr.typeArgs[0]}>`;
                    const rawArg = (expr.args || [])[0];
                    const inner = this._inferType(rawArg?.value || rawArg) || 'int32';
                    return `Shared<${inner}>`;
                }
                const fn = this.topLevelFunctions.get(expr.callee.name);
                if (fn) return fn.returnType;
                if (this.structNames.has(expr.callee.name)) return expr.callee.name;
            }
            if (expr.callee.type === 'MemberAccess') {
                const objType = this._inferType(expr.callee.object);
                const methodName = expr.callee.member;
                if (objType === 'Label' || objType === 'UI.Label' || objType === 'Horizon.UI.Label') {
                    if (methodName === 'setText' || methodName === 'setPosition' || methodName === 'setColor' || methodName === 'setBackground') {
                        return 'Label';
                    }
                }
                if (objType && this.unitNames && this.unitNames.has(objType)) {
                    if (methodName === 'isAlive') return 'bool';
                    const mNode = this._getUnitMethodNode(objType, methodName);
                    if (mNode && mNode.returnType) return mNode.returnType;
                }
                if (this._bufferElemType(objType)) {
                    if (methodName === 'length' || methodName === 'size' || methodName === 'byteLength' || methodName === 'dim') {
                        return 'int32';
                    }
                    if (methodName === 'isAlive' || methodName === 'isGpu') {
                        return 'bool';
                    }
                    if (methodName === 'free' || methodName === 'fill') {
                        return 'void';
                    }
                    if (methodName === 'toDevice' || methodName === 'fromDevice') {
                        return objType;
                    }
                }
                const sharedInner = this._sharedInnerType(objType);
                if (sharedInner) {
                    if (methodName === 'get') return sharedInner;
                    if (methodName === 'refCount') return 'int32';
                    if (methodName === 'isAlive') return 'bool';
                    if (methodName === 'free') return 'void';
                }
                if (objType && ((objType.startsWith('[') && objType.endsWith(']')) || (objType.startsWith('{') && objType.endsWith('}')))) {
                    if (methodName === 'length' || methodName === 'size' || methodName === 'indexOf') {
                        return 'int32';
                    }
                    if (methodName === 'contains' || methodName === 'isAlive') {
                        return 'bool';
                    }
                    if (methodName === 'free' || methodName === 'fill') {
                        return 'void';
                    }
                    if (methodName === 'slice' || methodName === 'filter') {
                        return objType;
                    }
                    if (methodName === 'map') {
                        const rawArg = (expr.args || [])[0];
                        const arg = rawArg?.value || rawArg;
                        if (arg?.type === 'LambdaExpression' && arg.returnType) return `[${arg.returnType}]`;
                        if (arg?.type === 'Identifier' && this.topLevelFunctions?.has(arg.name)) {
                            const fn = this.topLevelFunctions.get(arg.name);
                            if (fn?.returnType) return `[${fn.returnType}]`;
                        }
                        return objType;
                    }
                    if (methodName === 'fold') {
                        const initNode = (expr.args || [])[0]?.value || (expr.args || [])[0];
                        return (initNode && this._inferType(initNode)) || objType.slice(1, -1);
                    }
                    if (methodName === 'reduce') {
                        const args = expr.args || [];
                        if (args.length >= 2) {
                            const initNode = args[0]?.value || args[0];
                            return (initNode && this._inferType(initNode)) || objType.slice(1, -1);
                        }
                        return objType.slice(1, -1);
                    }
                    if (methodName === 'contains') {
                        return 'bool';
                    }
                    if (methodName === 'toString') {
                        return 'string';
                    }
                }
            }
            return null;
        }
        if (expr.type === 'SliceExpression') {
            return this._inferType(expr.object);
        }
        if (expr._sliceBroadcast) {
            if (expr.type === 'FunctionCall') {
                const rt = expr._sliceReturnType || 'void';
                return rt === 'void' ? 'void' : `[${rt}]`;
            }
            if (expr.type === 'MemberAccess' && !expr._sliceMemberInfo?.isMethod) {
                const pt = expr._sliceMemberInfo?.returnType || expr._sliceReturnType || 'int32';
                return `[${pt}]`;
            }
        }
        if (expr.type === 'ListAllocExpression') {
            return `[${expr.elementType}]`;
        }
        if (expr.type === 'BufferAllocExpression') {
            const et = expr.elementType === 'byte' ? 'uint8' : (expr.elementType || 'uint8');
            return `Buffer<${et}>`;
        }
        if (expr.type === 'MoveExpression') {
            return this._inferType(expr.expression);
        }
        if (expr.type === 'CatchFallbackExpression') {
            return this._inferType(expr.tryExpr) || this._inferType(expr.fallbackExpr);
        }
        if (expr.type === 'TernaryExpression') {
            return this._inferType(expr.consequent) || this._inferType(expr.alternate);
        }
        if (expr.type === 'IndexAccess') {
            const bufChain = this._unwrapBufferIndexChain(expr);
            if (bufChain) return bufChain.elemType;
            const objType = this._inferType(expr.object);
            if (objType && ((objType.startsWith('[') && objType.endsWith(']')) || (objType.startsWith('{') && objType.endsWith('}')))) {
                if (this._isDictType(objType)) {
                    const sep = objType.includes(':') ? ':' : ',';
                    const parts = objType.slice(1, -1).split(sep).map(s => s.trim());
                    return parts[1];
                } else {
                    return objType.slice(1, -1);
                }
            }
            return null;
        }
        if (expr.type === 'ListLiteral') {
            const firstElem = expr.elements && expr.elements[0];
            const elemType = firstElem ? this._inferType(firstElem) : 'int32';
            return `[${elemType}]`;
        }
        if (expr.type === 'DictLiteral') {
            const firstPair = expr.pairs && expr.pairs[0];
            const keyType = firstPair ? this._inferType(firstPair.key) : 'string';
            const valType = firstPair ? this._inferType(firstPair.value) : 'int32';
            return `{${keyType}: ${valType}}`;
        }
        if (expr.type === 'NewExpression') {
            return typeof expr.callee === 'string' ? expr.callee : expr.callee.name;
        }
        if (expr.type === 'IntegerLiteral') return 'int32';
        if (expr.type === 'FloatLiteral') return 'float32';
        if (expr.type === 'BooleanLiteral') return 'bool';
        if (expr.type === 'StringLiteral') return 'string';
        return null;
    }

    // ─── Function Calls ──────────────────────────────────────────

    _compileFunctionCall(node) {
        // Direct call to a local lambda binding: double(5) or immediately-invoked ((x) => x + 1)(5)
        if (node.callee?.type === 'Identifier' && this.lambdaBindings && this.lambdaBindings.has(node.callee.name)) {
            const boundArgs = (node.args || []).map(a => {
                const valNode = a.value || a;
                const expr = this._compileExpression(valNode);
                return {
                    expr,
                    horizonType: this._inferType(valNode) || 'int32',
                    binType: expr ? binaryen.getExpressionType(expr) : binaryen.i32,
                };
            });
            return this._compileLambdaInline(this.lambdaBindings.get(node.callee.name), boundArgs);
        }
        if (node.callee?.type === 'LambdaExpression') {
            const boundArgs = (node.args || []).map(a => {
                const valNode = a.value || a;
                const expr = this._compileExpression(valNode);
                return {
                    expr,
                    horizonType: this._inferType(valNode) || 'int32',
                    binType: expr ? binaryen.getExpressionType(expr) : binaryen.i32,
                };
            });
            return this._compileLambdaInline(node.callee, boundArgs);
        }

        // Slice broadcast method call: units[:].damage(10) or hps = units[:].getHp()
        if (node._sliceBroadcast && node.callee?.type === 'MemberAccess' && node.callee.object?.type === 'SliceExpression') {
            return this._compileSliceMethodCall(node);
        }

        // Resolve method call on a Unit instance: u.foo(1, 2)
        if (node.callee.type === 'MemberAccess') {
            let objType = this._inferType(node.callee.object);
            if (node.callee.object.type === 'Identifier' && node.callee.object.name === 'this') {
                objType = this.currentUnitName;
            }
            if (objType && (objType === 'Future' || objType.startsWith('Future<'))) {
                const methodName = node.callee.member;
                if (methodName === 'cancel') return this.module.nop();
                if (methodName === 'isDone') return this.module.i32.const(1);
                if (methodName === 'isCancelled') return this.module.i32.const(0);
            }
            if (objType === 'Matrix') {
                const methodName = node.callee.member;
                const objExpr = this._compileExpression(node.callee.object);
                const callArgs = [objExpr];

                for (const arg of (node.args || [])) {
                    const val = arg.value || arg;
                    callArgs.push(this._compileExpression(val));
                }

                if (methodName === 'set') {
                    const castArgs = [
                        callArgs[0],
                        this._autoCast(callArgs[1], binaryen.i32),
                        this._autoCast(callArgs[2], binaryen.i32),
                        this._autoCast(callArgs[3], binaryen.f64),
                    ];
                    return this.module.call('horizon_linalg.matrix_set', castArgs, binaryen.none);
                }
                if (methodName === 'get') {
                    const castArgs = [
                        callArgs[0],
                        this._autoCast(callArgs[1], binaryen.i32),
                        this._autoCast(callArgs[2], binaryen.i32),
                    ];
                    return this.module.call('horizon_linalg.matrix_get', castArgs, binaryen.f64);
                }
            }

            if (objType === 'Vector') {
                const methodName = node.callee.member;
                const objExpr = this._compileExpression(node.callee.object);
                const callArgs = [objExpr];

                for (const arg of (node.args || [])) {
                    const val = arg.value || arg;
                    callArgs.push(this._compileExpression(val));
                }

                if (methodName === 'set') {
                    const castArgs = [
                        callArgs[0],
                        this._autoCast(callArgs[1], binaryen.i32),
                        this._autoCast(callArgs[2], binaryen.f64),
                    ];
                    return this.module.call('horizon_linalg.vector_set', castArgs, binaryen.none);
                }
                if (methodName === 'get') {
                    const castArgs = [
                        callArgs[0],
                        this._autoCast(callArgs[1], binaryen.i32),
                    ];
                    return this.module.call('horizon_linalg.vector_get', castArgs, binaryen.f64);
                }
                if (methodName === 'sort') {
                    return this.module.call('horizon_linalg.vector_sort', [callArgs[0]], binaryen.none);
                }
                if (methodName === 'size') {
                    return this.module.call('horizon_linalg.vector_size', [callArgs[0]], binaryen.i32);
                }
            }
            if (objType && (this.unitNames.has(objType) || objType === 'Model' || objType === 'Horizon.System.ML.Model' || objType === 'ML.Model')) {
                const methodName = node.callee.member;
                const objExpr = this._compileExpression(node.callee.object);

                if (methodName === 'kill') {
                    return this.module.call('horizon_rt.kill_unit', [objExpr], binaryen.none);
                }
                if (methodName === 'isAlive') {
                    return this.module.call('horizon_rt.unit_is_alive', [objExpr], binaryen.i32);
                }
                if (methodName === 'waitUntilKilled') {
                    return this.module.nop();
                }
                if (methodName === 'getChildren') {
                    return this.module.call('horizon_collections.list_create', [this.module.i32.const(0)], binaryen.i32);
                }

                // Check Model.mapInput / Model.mapOutput special case
                if ((objType === 'Model' || objType === 'Horizon.System.ML.Model' || objType === 'ML.Model') && 
                    (methodName === 'mapInput' || methodName === 'mapOutput')) {
                    const nameArg = node.args[0].value || node.args[0];
                    let namePtr = this._compileExpression(nameArg);
                    let nameLen = this.module.i32.const(0);
                    if (nameArg.type === 'StringLiteral') {
                        const { offset, length } = this.memory.addStringConstant(nameArg.value);
                        namePtr = this.module.i32.const(offset);
                        nameLen = this.module.i32.const(length);
                    }
                    const portArg = node.args[1].value || node.args[1];
                    const portInfo = this._getUnitPtrAndOffset(portArg);
                    if (portInfo) {
                        const callName = methodName === 'mapInput' 
                            ? 'horizon_ml.model_map_input' 
                            : 'horizon_ml.model_map_output';
                        return this.module.call(callName, [
                            objExpr,
                            namePtr,
                            nameLen,
                            portInfo.ptr,
                            this.module.i32.const(portInfo.offset)
                        ], binaryen.none);
                    }
                }

                // Check if this method is mapped to a plugin import
                const mappingKey = `${objType}.${methodName}`;
                const importMapping = pluginRegistry.getCallMapping(mappingKey) || pluginRegistry.getCallMapping(`Model.${methodName}`);
                if (importMapping) {
                    const parts = importMapping.split('.');
                    const namespace = parts[0];
                    const name = parts[1];
                    const sig = getImportSignature(namespace, name);
                    let returnType = binaryen.none;
                    if (sig && sig.result && sig.result.length > 0) {
                        returnType = wasmTypeFromString(binaryen, sig.result[0]);
                    }

                    const callArgs = [objExpr];
                    for (const arg of (node.args || [])) {
                        const val = arg.value || arg;
                        callArgs.push(this._compileExpression(val));
                    }

                    if (sig && sig.params) {
                        for (let i = 0; i < callArgs.length; i++) {
                            if (i < sig.params.length) {
                                const targetType = wasmTypeFromString(binaryen, sig.params[i]);
                                callArgs[i] = this._autoCast(callArgs[i], targetType);
                            }
                        }
                    }

                    return this.module.call(importMapping, callArgs, returnType);
                }

                const funcName = this._resolveUnitMethod(objType, methodName);
                const methodNode = this._getUnitMethodNode(objType, methodName);
                const params = (methodNode && methodNode.parameters) ? methodNode.parameters : [];
                const callArgs = [objExpr];

                for (let i = 0; i < (node.args || []).length; i++) {
                    const val = node.args[i].value || node.args[i];
                    let compiled = this._compileExpression(val);
                    if (compiled && i < params.length) {
                        compiled = this._autoCast(compiled, this._horizonTypeToBinaryen(params[i].varType || params[i].type));
                    }
                    callArgs.push(compiled);
                }
                for (let i = (node.args || []).length; i < params.length; i++) {
                    const p = params[i];
                    const pType = this._horizonTypeToBinaryen(p.varType || p.type);
                    let defExpr = p.defaultValue ? this._compileExpression(p.defaultValue) : this._defaultValueForType(pType);
                    if (defExpr) defExpr = this._autoCast(defExpr, pType);
                    callArgs.push(defExpr);
                }

                const returnType = this._getUnitMethodReturnType(objType, methodName);
                return this.module.call(funcName, callArgs, returnType);
            }
            if (objType === 'Sprite' || objType === 'UI2D.Sprite' || objType === 'Horizon.UI2D.Sprite') {
                const methodName = node.callee.member;
                const objExpr = this._compileExpression(node.callee.object);
                const callArgs = [objExpr];

                for (const arg of (node.args || [])) {
                    const val = arg.value || arg;
                    callArgs.push(this._compileExpression(val));
                }

                 if (methodName === 'set_image' || methodName === 'setImage') {
                    return this.module.call('horizon_ui2d.sprite_set_image', callArgs, binaryen.none);
                }
                if (methodName === 'set_scale' || methodName === 'setScale') {
                    const castArgs = [
                        callArgs[0],
                        this._autoCast(callArgs[1], binaryen.f32),
                        this._autoCast(callArgs[2], binaryen.f32),
                    ];
                    return this.module.call('horizon_ui2d.sprite_set_scale', castArgs, binaryen.none);
                }
                if (methodName === 'set_position' || methodName === 'setPosition') {
                    const castArgs = [
                        callArgs[0],
                        this._autoCast(callArgs[1], binaryen.f32),
                        this._autoCast(callArgs[2], binaryen.f32),
                    ];
                    return this.module.call('horizon_ui2d.sprite_set_position', castArgs, binaryen.none);
                }
                if (methodName === 'set_rotation' || methodName === 'setRotation') {
                    const castArgs = [
                        callArgs[0],
                        this._autoCast(callArgs[1], binaryen.f32),
                    ];
                    return this.module.call('horizon_ui2d.sprite_set_rotation', castArgs, binaryen.none);
                }
                if (methodName === 'set_visible' || methodName === 'setVisible') {
                    const castArgs = [
                        callArgs[0],
                        this._autoCast(callArgs[1], binaryen.i32),
                    ];
                    return this.module.call('horizon_ui2d.sprite_set_visible', castArgs, binaryen.none);
                }
            }
            if (objType === 'Slider' || objType === 'UI.Slider' || objType === 'Horizon.UI.Slider') {
                const methodName = node.callee.member;
                const objExpr = this._compileExpression(node.callee.object);
                if (methodName === 'getValue' || methodName === 'getValue') {
                    return this.module.call('horizon_ui.slider_get_value', [objExpr], binaryen.f32);
                }
                if (methodName === 'setValue' || methodName === 'setValue') {
                    const valArg = node.args[0].value || node.args[0];
                    const valExpr = this._autoCast(this._compileExpression(valArg), binaryen.f32);
                    return this.module.call('horizon_ui.slider_set_value', [objExpr, valExpr], binaryen.none);
                }
            }
            if (objType === 'Text' || objType === 'UI.Text' || objType === 'Horizon.UI.Text') {
                const methodName = node.callee.member;
                const objExpr = this._compileExpression(node.callee.object);
                if (methodName === 'setContent' || methodName === 'setContent' || methodName === 'update') {
                    const contentArg = node.args[0].value || node.args[0];
                    let contentPtr = this.module.i32.const(0);
                    let contentLen = this.module.i32.const(-1);
                    if (contentArg.type === 'StringLiteral') {
                        const { offset, length } = this.memory.addStringConstant(contentArg.value);
                        contentPtr = this.module.i32.const(offset);
                        contentLen = this.module.i32.const(length);
                    } else {
                        contentPtr = this._compileExpression(contentArg);
                    }
                    return this.module.call('horizon_ui.text_set_content', [objExpr, contentPtr, contentLen], binaryen.none);
                }
                if (methodName === 'setValue' || methodName === 'setValue' || methodName === 'updateValue') {
                    const valArg = node.args[0].value || node.args[0];
                    const valExpr = this._autoCast(this._compileExpression(valArg), binaryen.f32);
                    return this.module.call('horizon_ui.text_set_value', [objExpr, valExpr], binaryen.none);
                }
            }
            if (objType === 'BoundingBox' || objType === 'UI.BoundingBox' || objType === 'Horizon.UI.BoundingBox') {
                const methodName = node.callee.member;
                const objExpr = this._compileExpression(node.callee.object);
                if (methodName === 'update') {
                    const xArg = node.args[0].value || node.args[0];
                    const yArg = node.args[1].value || node.args[1];
                    const wArg = node.args[2].value || node.args[2];
                    const hArg = node.args[3].value || node.args[3];
                    const xExpr = this._autoCast(this._compileExpression(xArg), binaryen.f32);
                    const yExpr = this._autoCast(this._compileExpression(yArg), binaryen.f32);
                    const wExpr = this._autoCast(this._compileExpression(wArg), binaryen.f32);
                    const hExpr = this._autoCast(this._compileExpression(hArg), binaryen.f32);
                    return this.module.call('horizon_ui.bbox_update', [objExpr, xExpr, yExpr, wExpr, hExpr], binaryen.none);
                }
                if (methodName === 'set_label' || methodName === 'setLabel') {
                    const labelArg = node.args[0].value || node.args[0];
                    let labelPtr = this.module.i32.const(0);
                    let labelLen = this.module.i32.const(0);
                    if (labelArg.type === 'StringLiteral') {
                        const { offset, length } = this.memory.addStringConstant(labelArg.value);
                        labelPtr = this.module.i32.const(offset);
                        labelLen = this.module.i32.const(length);
                    }
                    return this.module.call('horizon_ui.bbox_set_label', [objExpr, labelPtr, labelLen], binaryen.none);
                }
                if (methodName === 'show') {
                    return this.module.call('horizon_ui.bbox_show', [objExpr], binaryen.none);
                }
                if (methodName === 'hide') {
                    return this.module.call('horizon_ui.bbox_hide', [objExpr], binaryen.none);
                }
            }
            if (objType === 'FillLayout' || objType === 'UI.FillLayout' || objType === 'Horizon.UI.FillLayout' ||
                objType === 'StackLayout' || objType === 'UI.StackLayout' || objType === 'Horizon.UI.StackLayout' ||
                objType === 'HorizontalLayout' || objType === 'UI.HorizontalLayout' || objType === 'Horizon.UI.HorizontalLayout' ||
                objType === 'VerticalLayout' || objType === 'UI.VerticalLayout' || objType === 'Horizon.UI.VerticalLayout') {
                const methodName = node.callee.member;
                const objExpr = this._compileExpression(node.callee.object);
                if (methodName === 'add') {
                    const childArg = node.args[0].value || node.args[0];
                    const childExpr = this._compileExpression(childArg);
                    return this.module.call('horizon_ui.layout_add', [objExpr, childExpr], binaryen.none);
                }
                if (methodName === 'set_child' || methodName === 'setChild') {
                    const childArg = node.args[0].value || node.args[0];
                    const childExpr = this._compileExpression(childArg);
                    return this.module.call('horizon_ui.layout_set_child', [objExpr, childExpr], binaryen.none);
                }
            }
            if (objType === 'FrameBufferCanvas' || objType === 'UI2D.FrameBufferCanvas' || objType === 'Horizon.UI2D.FrameBufferCanvas') {
                const methodName = node.callee.member;
                const objExpr = this._compileExpression(node.callee.object);
                
                if (methodName === 'add') {
                    const spriteArg = node.args[0].value || node.args[0];
                    const spriteExpr = this._compileExpression(spriteArg);
                    return this.module.call('horizon_ui2d.fbc_add', [objExpr, spriteExpr], binaryen.none);
                }
                if (methodName === 'clear') {
                    let colorPtr = this.module.i32.const(0);
                    let colorLen = this.module.i32.const(-1);
                    if (node.args && node.args.length > 0) {
                        const colorArg = node.args[0].value || node.args[0];
                        if (colorArg.type === 'StringLiteral') {
                            const { offset, length } = this.memory.addStringConstant(colorArg.value);
                            colorPtr = this.module.i32.const(offset);
                            colorLen = this.module.i32.const(length);
                        } else {
                            colorPtr = this._compileExpression(colorArg);
                        }
                    } else {
                        const { offset, length } = this.memory.addStringConstant('#0f141c');
                        colorPtr = this.module.i32.const(offset);
                        colorLen = this.module.i32.const(length);
                    }
                    return this.module.call('horizon_ui2d.fbc_clear', [objExpr, colorPtr, colorLen], binaryen.none);
                }
                if (methodName === 'draw_line' || methodName === 'drawLine') {
                    const x1Expr = this._autoCast(this._compileExpression(node.args[0].value || node.args[0]), binaryen.f32);
                    const y1Expr = this._autoCast(this._compileExpression(node.args[1].value || node.args[1]), binaryen.f32);
                    const x2Expr = this._autoCast(this._compileExpression(node.args[2].value || node.args[2]), binaryen.f32);
                    const y2Expr = this._autoCast(this._compileExpression(node.args[3].value || node.args[3]), binaryen.f32);
                    
                    const colorArg = node.args[4].value || node.args[4];
                    let colorPtr = this.module.i32.const(0);
                    let colorLen = this.module.i32.const(-1);
                    if (colorArg.type === 'StringLiteral') {
                        const { offset, length } = this.memory.addStringConstant(colorArg.value);
                        colorPtr = this.module.i32.const(offset);
                        colorLen = this.module.i32.const(length);
                    } else {
                        colorPtr = this._compileExpression(colorArg);
                    }
                    
                    let thicknessExpr = this.module.f32.const(1.0);
                    if (node.args.length >= 6) {
                        thicknessExpr = this._autoCast(this._compileExpression(node.args[5].value || node.args[5]), binaryen.f32);
                    }
                    return this.module.call('horizon_ui2d.fbc_draw_line', [
                        objExpr, x1Expr, y1Expr, x2Expr, y2Expr, colorPtr, colorLen, thicknessExpr
                    ], binaryen.none);
                }
                if (methodName === 'draw_circle' || methodName === 'drawCircle') {
                    const cxExpr = this._autoCast(this._compileExpression(node.args[0].value || node.args[0]), binaryen.f32);
                    const cyExpr = this._autoCast(this._compileExpression(node.args[1].value || node.args[1]), binaryen.f32);
                    const rExpr = this._autoCast(this._compileExpression(node.args[2].value || node.args[2]), binaryen.f32);
                    
                    const colorArg = node.args[3].value || node.args[3];
                    let colorPtr = this.module.i32.const(0);
                    let colorLen = this.module.i32.const(-1);
                    if (colorArg.type === 'StringLiteral') {
                        const { offset, length } = this.memory.addStringConstant(colorArg.value);
                        colorPtr = this.module.i32.const(offset);
                        colorLen = this.module.i32.const(length);
                    } else {
                        colorPtr = this._compileExpression(colorArg);
                    }
                    
                    let fillExpr = this.module.i32.const(0); // false by default
                    if (node.args.length >= 5) {
                        fillExpr = this._autoCast(this._compileExpression(node.args[4].value || node.args[4]), binaryen.i32);
                    }
                    return this.module.call('horizon_ui2d.fbc_draw_circle', [
                        objExpr, cxExpr, cyExpr, rExpr, colorPtr, colorLen, fillExpr
                    ], binaryen.none);
                }
                if (methodName === 'draw_pixel' || methodName === 'drawPixel') {
                    const xExpr = this._autoCast(this._compileExpression(node.args[0].value || node.args[0]), binaryen.f32);
                    const yExpr = this._autoCast(this._compileExpression(node.args[1].value || node.args[1]), binaryen.f32);
                    
                    const colorArg = node.args[2].value || node.args[2];
                    let colorPtr = this.module.i32.const(0);
                    let colorLen = this.module.i32.const(-1);
                    if (colorArg.type === 'StringLiteral') {
                        const { offset, length } = this.memory.addStringConstant(colorArg.value);
                        colorPtr = this.module.i32.const(offset);
                        colorLen = this.module.i32.const(length);
                    } else {
                        colorPtr = this._compileExpression(colorArg);
                    }
                    return this.module.call('horizon_ui2d.fbc_draw_pixel', [
                        objExpr, xExpr, yExpr, colorPtr, colorLen
                    ], binaryen.none);
                }
                if (methodName === 'beginFrame' || methodName === 'begin_frame') {
                    return this.module.call('horizon_ui2d.fbc_begin_frame', [objExpr], binaryen.none);
                }
                if (methodName === 'present') {
                    return this.module.call('horizon_ui2d.fbc_present', [objExpr], binaryen.none);
                }
                if (methodName === 'setPixel' || methodName === 'set_pixel' || methodName === 'setPixelColor') {
                    const xExpr = this._autoCast(this._compileExpression(node.args[0].value || node.args[0]), binaryen.i32);
                    const yExpr = this._autoCast(this._compileExpression(node.args[1].value || node.args[1]), binaryen.i32);
                    if (node.args.length >= 5) {
                        const rExpr = this._autoCast(this._compileExpression(node.args[2].value || node.args[2]), binaryen.i32);
                        const gExpr = this._autoCast(this._compileExpression(node.args[3].value || node.args[3]), binaryen.i32);
                        const bExpr = this._autoCast(this._compileExpression(node.args[4].value || node.args[4]), binaryen.i32);
                        return this.module.call('horizon_ui2d.fbc_set_pixel', [objExpr, xExpr, yExpr, rExpr, gExpr, bExpr], binaryen.none);
                    }
                    if (node.args.length === 3) {
                        // setPixel(x, y, ColorRGB) — unpack r, g, b fields from ColorRGB struct/class ptr
                        const colArg = node.args[2].value || node.args[2];
                        const colPtrExpr = this._compileExpression(colArg);
                        const colTmp = this._addLocal(`$colrgb_${this._tempCounter++}`, binaryen.i32);
                        const layout = this.memory.getUnitLayout('ColorRGB');
                        const rOff = layout?.fields?.r?.offset ?? 0;
                        const gOff = layout?.fields?.g?.offset ?? 4;
                        const bOff = layout?.fields?.b?.offset ?? 8;
                        return this.module.block(null, [
                            this.module.local.set(colTmp, colPtrExpr),
                            this.module.call('horizon_ui2d.fbc_set_pixel', [
                                objExpr,
                                xExpr,
                                yExpr,
                                this.module.i32.load(rOff, 4, this.module.local.get(colTmp, binaryen.i32)),
                                this.module.i32.load(gOff, 4, this.module.local.get(colTmp, binaryen.i32)),
                                this.module.i32.load(bOff, 4, this.module.local.get(colTmp, binaryen.i32)),
                            ], binaryen.none)
                        ]);
                    }
                    return this.module.call('horizon_ui2d.fbc_set_pixel', [
                        objExpr, xExpr, yExpr,
                        this.module.i32.const(255), this.module.i32.const(255), this.module.i32.const(255)
                    ], binaryen.none);
                }
                if (methodName === 'blitArgb' || methodName === 'blit_argb') {
                    const listExpr = this._autoCast(this._compileExpression(node.args[0].value || node.args[0]), binaryen.i32);
                    const wExpr = this._autoCast(this._compileExpression(node.args[1].value || node.args[1]), binaryen.i32);
                    const hExpr = this._autoCast(this._compileExpression(node.args[2].value || node.args[2]), binaryen.i32);
                    return this.module.call('horizon_ui2d.fbc_blit_argb', [objExpr, listExpr, wExpr, hExpr], binaryen.none);
                }
                if (methodName === 'drawRect' || methodName === 'draw_rect') {
                    const rx = this._autoCast(this._compileExpression(node.args[0].value || node.args[0]), binaryen.f32);
                    const ry = this._autoCast(this._compileExpression(node.args[1].value || node.args[1]), binaryen.f32);
                    const rw = this._autoCast(this._compileExpression(node.args[2].value || node.args[2]), binaryen.f32);
                    const rh = this._autoCast(this._compileExpression(node.args[3].value || node.args[3]), binaryen.f32);
                    const colorArg = node.args[4].value || node.args[4];
                    let colorPtr = this.module.i32.const(0);
                    let colorLen = this.module.i32.const(-1);
                    if (colorArg.type === 'StringLiteral') {
                        const { offset, length } = this.memory.addStringConstant(colorArg.value);
                        colorPtr = this.module.i32.const(offset);
                        colorLen = this.module.i32.const(length);
                    } else {
                        colorPtr = this._compileExpression(colorArg);
                    }
                    const fillExpr = node.args.length >= 6
                        ? this._autoCast(this._compileExpression(node.args[5].value || node.args[5]), binaryen.i32)
                        : this.module.i32.const(1);
                    return this.module.call('horizon_ui2d.fbc_draw_rect', [objExpr, rx, ry, rw, rh, colorPtr, colorLen, fillExpr], binaryen.none);
                }
            }
            if (objType === 'Window' || objType === 'UI.Window' || objType === 'Horizon.UI.Window') {
                const methodName = node.callee.member;
                const objExpr = this._compileExpression(node.callee.object);
                const emitStrPair = (argNode) => {
                    if (argNode && argNode.type === 'StringLiteral') {
                        const { offset, length } = this.memory.addStringConstant(argNode.value);
                        return [this.module.i32.const(offset), this.module.i32.const(length)];
                    }
                    return [argNode ? this._compileExpression(argNode) : this.module.i32.const(0), this.module.i32.const(-1)];
                };
                if (methodName === 'isKeyDown') {
                    const [p, l] = emitStrPair(node.args[0]?.value || node.args[0]);
                    return this.module.call('horizon_ui.window_is_key_down', [objExpr, p, l], binaryen.i32);
                }
                if (methodName === 'setBackground') {
                    const r = this._autoCast(this._compileExpression(node.args[0].value || node.args[0]), binaryen.i32);
                    const g = this._autoCast(this._compileExpression(node.args[1].value || node.args[1]), binaryen.i32);
                    const b = this._autoCast(this._compileExpression(node.args[2].value || node.args[2]), binaryen.i32);
                    return this.module.call('horizon_ui.window_set_background', [objExpr, r, g, b], binaryen.none);
                }
                if (methodName === 'setTitle') {
                    const [p, l] = emitStrPair(node.args[0]?.value || node.args[0]);
                    return this.module.call('horizon_ui.window_set_title', [objExpr, p, l], binaryen.none);
                }
                if (methodName === 'mouseX') return this.module.call('horizon_ui.window_mouse_x', [objExpr], binaryen.i32);
                if (methodName === 'mouseY') return this.module.call('horizon_ui.window_mouse_y', [objExpr], binaryen.i32);
                if (methodName === 'isMouseDown') return this.module.call('horizon_ui.window_is_mouse_down', [objExpr], binaryen.i32);
                if (methodName === 'consumeWheelDelta') return this.module.call('horizon_ui.window_consume_wheel', [objExpr], binaryen.i32);
                if (methodName === 'kill') return this.module.nop();
            }
            if (objType === 'FrameManager' || objType === 'UI.FrameManager' || objType === 'Horizon.UI.FrameManager') {
                const methodName = node.callee.member;
                const objExpr = this._compileExpression(node.callee.object);
                if (methodName === 'waitNextFrame') return this.module.call('horizon_ui.window_wait_next_frame', [objExpr], binaryen.f32);
                if (methodName === 'getDeltaTime') return this.module.f32.const(0.016);
                if (methodName === 'getFrameCount') return this.module.i64.const(0, 0);
            }
            if (objType === 'Label' || objType === 'UI.Label' || objType === 'Horizon.UI.Label') {
                const methodName = node.callee.member;
                const objExpr = this._compileExpression(node.callee.object);
                if (methodName === 'setText') {
                    const a0 = node.args[0]?.value || node.args[0];
                    let p = this.module.i32.const(0), l = this.module.i32.const(-1);
                    if (a0 && a0.type === 'StringLiteral') {
                        const { offset, length } = this.memory.addStringConstant(a0.value);
                        p = this.module.i32.const(offset); l = this.module.i32.const(length);
                    } else if (a0) {
                        p = this._compileExpression(a0);
                    }
                    return this.module.call('horizon_ui.label_set_text', [objExpr, p, l], binaryen.i32);
                }
                if (methodName === 'setPosition') {
                    const x = this._autoCast(this._compileExpression(node.args[0].value || node.args[0]), binaryen.i32);
                    const y = this._autoCast(this._compileExpression(node.args[1].value || node.args[1]), binaryen.i32);
                    return this.module.call('horizon_ui.label_set_position', [objExpr, x, y], binaryen.i32);
                }
                if (methodName === 'setColor') {
                    const r = this._autoCast(this._compileExpression(node.args[0].value || node.args[0]), binaryen.i32);
                    const g = this._autoCast(this._compileExpression(node.args[1].value || node.args[1]), binaryen.i32);
                    const b = this._autoCast(this._compileExpression(node.args[2].value || node.args[2]), binaryen.i32);
                    return this.module.call('horizon_ui.label_set_color', [objExpr, r, g, b], binaryen.i32);
                }
                if (methodName === 'setBackground') {
                    const r = this._autoCast(this._compileExpression(node.args[0].value || node.args[0]), binaryen.i32);
                    const g = this._autoCast(this._compileExpression(node.args[1].value || node.args[1]), binaryen.i32);
                    const b = this._autoCast(this._compileExpression(node.args[2].value || node.args[2]), binaryen.i32);
                    return this.module.call('horizon_ui.label_set_background', [objExpr, r, g, b], binaryen.i32);
                }
            }
            if (objType === 'VirtualWindow' || objType === 'UI.VirtualWindow' || objType === 'Horizon.UI.VirtualWindow') {
                const methodName = node.callee.member;
                const objExpr = this._compileExpression(node.callee.object);
                if (methodName === 'setViewport') {
                    const x = this._autoCast(this._compileExpression(node.args[0].value || node.args[0]), binaryen.i32);
                    const y = this._autoCast(this._compileExpression(node.args[1].value || node.args[1]), binaryen.i32);
                    const w = this._autoCast(this._compileExpression(node.args[2].value || node.args[2]), binaryen.i32);
                    const h = this._autoCast(this._compileExpression(node.args[3].value || node.args[3]), binaryen.i32);
                    return this.module.call('horizon_ui.vwin_set_viewport', [objExpr, x, y, w, h], binaryen.i32);
                }
                if (methodName === 'setBorder') {
                    const r = this._autoCast(this._compileExpression(node.args[0].value || node.args[0]), binaryen.i32);
                    const g = this._autoCast(this._compileExpression(node.args[1].value || node.args[1]), binaryen.i32);
                    const b = this._autoCast(this._compileExpression(node.args[2].value || node.args[2]), binaryen.i32);
                    const w = node.args[3] ? this._autoCast(this._compileExpression(node.args[3].value || node.args[3]), binaryen.i32) : this.module.i32.const(2);
                    return this.module.call('horizon_ui.vwin_set_border', [objExpr, r, g, b, w], binaryen.i32);
                }
                if (methodName === 'kill' || methodName === 'setKey' || methodName === 'resetKeys') return this.module.nop();
            }
            if (objType === 'Gamepad' || objType === 'VirtualGamepad' || objType === 'Horizon.System.Devices.Gamepad.Gamepad') {
                const methodName = node.callee.member;
                const objExpr = this._compileExpression(node.callee.object);
                if (methodName === 'isConnected') return this.module.call('horizon_gamepad.is_connected', [objExpr], binaryen.i32);
                if (methodName === 'getName') return this.module.call('horizon_gamepad.get_name', [objExpr], binaryen.i32);
                if (methodName === 'getProfileName') return this.module.call('horizon_gamepad.get_profile_name', [objExpr], binaryen.i32);
                if (methodName === 'axisCount') return this.module.call('horizon_gamepad.axis_count', [objExpr], binaryen.i32);
                if (methodName === 'buttonCount') return this.module.call('horizon_gamepad.button_count', [objExpr], binaryen.i32);
                if (methodName === 'setDeadzone') {
                    const dz = this._autoCast(this._compileExpression(node.args[0].value || node.args[0]), binaryen.f32);
                    return this.module.call('horizon_gamepad.set_deadzone', [objExpr, dz], binaryen.i32);
                }
                if (methodName === 'setProfile') {
                    const a0 = node.args[0]?.value || node.args[0];
                    let p = this.module.i32.const(0), l = this.module.i32.const(-1);
                    if (a0 && a0.type === 'StringLiteral') {
                        const { offset, length } = this.memory.addStringConstant(a0.value);
                        p = this.module.i32.const(offset); l = this.module.i32.const(length);
                    } else if (a0) { p = this._compileExpression(a0); }
                    return this.module.call('horizon_gamepad.set_profile', [objExpr, p, l], binaryen.i32);
                }
                if (methodName === 'getAxis') {
                    const idx = this._autoCast(this._compileExpression(node.args[0].value || node.args[0]), binaryen.i32);
                    return this.module.call('horizon_gamepad.get_axis', [objExpr, idx], binaryen.f32);
                }
                if (methodName === 'isButtonDown') {
                    const idx = this._autoCast(this._compileExpression(node.args[0].value || node.args[0]), binaryen.i32);
                    return this.module.call('horizon_gamepad.is_button_down', [objExpr, idx], binaryen.i32);
                }
                const axisRoles = { leftX: 0, leftY: 1, rightX: 2, rightY: 3, leftTrigger: 4, rightTrigger: 5, dpadX: 6, dpadY: 7 };
                if (axisRoles[methodName] !== undefined) {
                    return this.module.call('horizon_gamepad.get_role_axis', [objExpr, this.module.i32.const(axisRoles[methodName])], binaryen.f32);
                }
                const btnRoles = {
                    buttonSouth: 0, buttonEast: 1, buttonWest: 2, buttonNorth: 3,
                    l1: 4, r1: 5, l2: 6, r2: 7, l3: 8, r3: 9,
                    select: 10, start: 11, home: 12, capture: 13,
                    dpadUp: 14, dpadDown: 15, dpadLeft: 16, dpadRight: 17,
                };
                if (btnRoles[methodName] !== undefined) {
                    return this.module.call('horizon_gamepad.get_role_button', [objExpr, this.module.i32.const(btnRoles[methodName])], binaryen.i32);
                }
                if (methodName === 'kill') return this.module.call('horizon_gamepad.kill', [objExpr], binaryen.none);
            }
            if (objType === 'AudioOut' || objType === 'VirtualAudioOut' || objType === 'Horizon.Sound.AudioOut.AudioOut') {
                const methodName = node.callee.member;
                const objExpr = this._compileExpression(node.callee.object);
                if (methodName === 'isOpen') return this.module.call('horizon_sound.audio_out_is_open', [objExpr], binaryen.i32);
                if (methodName === 'write') {
                    const listH = this._compileExpression(node.args[0].value || node.args[0]);
                    return this.module.call('horizon_sound.audio_out_write', [objExpr, listH], binaryen.i32);
                }
                if (methodName === 'close' || methodName === 'kill') return this.module.call('horizon_sound.audio_out_close', [objExpr], binaryen.none);
            }
            if (objType === 'ExternalModule' || objType === 'Horizon.System.External.ExternalModule') {
                const methodName = node.callee.member;
                const objExpr = this._compileExpression(node.callee.object);
                if (methodName === 'unmount' || methodName === 'kill') {
                    return this.module.call('horizon_sys.ext_unmount', [objExpr], binaryen.none);
                }
                if (methodName === 'spawn') {
                    const a0 = node.args[0]?.value || node.args[0];
                    let p = this.module.i32.const(0), l = this.module.i32.const(-1);
                    if (a0 && a0.type === 'StringLiteral') {
                        const { offset, length } = this.memory.addStringConstant(a0.value);
                        p = this.module.i32.const(offset); l = this.module.i32.const(length);
                    } else if (a0) { p = this._compileExpression(a0); }
                    const hc = node.args[1] ? this._compileExpression(node.args[1].value || node.args[1]) : this.module.i32.const(0);
                    return this.module.call('horizon_sys.ext_spawn', [objExpr, p, l, hc], binaryen.i32);
                }
                if (methodName === 'getName' || methodName === 'getMountPoint' || methodName === 'getType') {
                    const { offset } = this.memory.addStringConstant('external');
                    return this.module.i32.const(offset);
                }
                if (methodName === 'resourceCount') {
                    return this.module.i32.const(0);
                }
            }
            if (objType === 'ExternalUnit' || objType === 'Horizon.System.External.ExternalUnit') {
                if (node.callee.member === 'getType') {
                    const { offset } = this.memory.addStringConstant('ExternalUnit');
                    return this.module.i32.const(offset);
                }
                return this.module.nop();
            }
            if (node.callee.object.type === 'Identifier' && node.callee.object.name === 'External' && node.callee.member === 'mount') {
                const a0 = node.args[0]?.value || node.args[0];
                let p = this.module.i32.const(0), l = this.module.i32.const(-1);
                if (a0 && a0.type === 'StringLiteral') {
                    const { offset, length } = this.memory.addStringConstant(a0.value);
                    p = this.module.i32.const(offset); l = this.module.i32.const(length);
                } else if (a0) { p = this._compileExpression(a0); }
                return this.module.call('horizon_sys.ext_mount', [p, l], binaryen.i32);
            }
            if (node.callee.member === 'getChildren') {
                return this.module.call('horizon_collections.list_create', [this.module.i32.const(0)], binaryen.i32);
            }
            const bufElemType = this._bufferElemType(objType);
            if (bufElemType) {
                const methodName = node.callee.member;
                const objExpr = this._compileExpression(node.callee.object);
                const rawArgs = (node.args || []).map(a => this._compileExpression(a.value || a));
                if (methodName === 'length' || methodName === 'size') {
                    return this.module.call('horizon_buffer.buf_len', [objExpr], binaryen.i32);
                }
                if (methodName === 'byteLength') {
                    return this.module.call('horizon_buffer.buf_byte_len', [objExpr], binaryen.i32);
                }
                if (methodName === 'dim') {
                    const axisExpr = rawArgs[0] ? this._autoCast(rawArgs[0], binaryen.i32) : this.module.i32.const(0);
                    return this.module.call('horizon_buffer.buf_dim', [objExpr, axisExpr], binaryen.i32);
                }
                if (methodName === 'free') {
                    return this.module.call('horizon_buffer.buf_free', [objExpr], binaryen.none);
                }
                if (methodName === 'isAlive') {
                    return this.module.call('horizon_buffer.buf_is_alive', [objExpr], binaryen.i32);
                }
                if (methodName === 'isGpu') {
                    return this.module.call('horizon_buffer.buf_is_gpu', [objExpr], binaryen.i32);
                }
                if (methodName === 'fill') {
                    const valExpr = rawArgs[0] || this.module.i32.const(0);
                    return this._compileBufferFill(objExpr, bufElemType, valExpr);
                }
                if (methodName === 'toDevice') {
                    const dstExpr = rawArgs[0] ? this._autoCast(rawArgs[0], binaryen.i32) : this.module.i32.const(0);
                    return this.module.call('horizon_buffer.buf_to_device', [objExpr, dstExpr], binaryen.i32);
                }
                if (methodName === 'fromDevice') {
                    const dstExpr = rawArgs[0] ? this._autoCast(rawArgs[0], binaryen.i32) : this.module.i32.const(0);
                    return this.module.call('horizon_buffer.buf_from_device', [objExpr, dstExpr], binaryen.i32);
                }
            }
            const sharedInner = this._sharedInnerType(objType);
            if (sharedInner) {
                const methodName = node.callee.member;
                const objExpr = this._compileExpression(node.callee.object);
                if (methodName === 'get') {
                    const raw = this.module.call('horizon_rt.shared_get', [objExpr], binaryen.i32);
                    return this._unpackListValue(raw, sharedInner);
                }
                if (methodName === 'refCount') {
                    return this.module.call('horizon_rt.shared_refcount', [objExpr], binaryen.i32);
                }
                if (methodName === 'free') {
                    return this.module.call('horizon_rt.shared_free', [objExpr], binaryen.none);
                }
                if (methodName === 'isAlive') {
                    return this.module.call('horizon_rt.shared_is_alive', [objExpr], binaryen.i32);
                }
            }
            if (objType && ((objType.startsWith('[') && objType.endsWith(']')) || (objType.startsWith('{') && objType.endsWith('}')))) {
                // Method call on a collection!
                const methodName = node.callee.member;
                if (objType.startsWith('[') && (methodName === 'filter' || methodName === 'map' || methodName === 'fold' || methodName === 'reduce')) {
                    return this._compileListFunctionalMethod(node, objType);
                }
                const objExpr = this._compileExpression(node.callee.object);
                const callArgs = [objExpr];

                for (const arg of (node.args || [])) {
                    const val = arg.value || arg;
                    callArgs.push(this._compileExpression(val));
                }

                if (methodName === 'length' || methodName === 'size') {
                    return this.module.call('horizon_collections.list_len', [objExpr], binaryen.i32);
                }

                if (methodName === 'free') {
                    return this.module.call('horizon_collections.list_free', [objExpr], binaryen.none);
                }

                if (methodName === 'isAlive') {
                    return this.module.call('horizon_collections.list_is_alive', [objExpr], binaryen.i32);
                }

                if (methodName === 'fill') {
                    const valExpr = callArgs[1] !== undefined ? this._packListValue(callArgs[1]) : this.module.i32.const(0);
                    return this.module.call('horizon_collections.list_fill', [objExpr, valExpr], binaryen.none);
                }

                if (methodName === 'slice') {
                    const startVal = callArgs[1] !== undefined ? callArgs[1] : this.module.i32.const(-1000000);
                    const stopVal = callArgs[2] !== undefined ? callArgs[2] : this.module.i32.const(-1000000);
                    const stepVal = callArgs[3] !== undefined ? callArgs[3] : this.module.i32.const(1);
                    
                    return this.module.call('horizon_collections.list_slice', [
                        objExpr,
                        startVal,
                        stopVal,
                        stepVal
                    ], binaryen.i32);
                }
                
                if (methodName === 'append') {
                    let finalVal = callArgs[1];
                    const ft = binaryen.getExpressionType(finalVal);
                    if (ft === binaryen.f32) {
                        finalVal = this.module.i32.reinterpret(finalVal);
                    } else if (ft === binaryen.f64) {
                        finalVal = this.module.i32.reinterpret(this.module.f32.demote(finalVal));
                    } else if (ft === binaryen.i64) {
                        finalVal = this.module.i32.wrap(finalVal);
                    }
                    return this.module.call('horizon_collections.list_append', [objExpr, finalVal], binaryen.none);
                }

                if (methodName === 'remove') {
                    if (this._isDictType(objType)) {
                        return this.module.call('horizon_collections.dict_remove', [
                            objExpr,
                            callArgs[1],
                            this.module.i32.const(-1)
                        ], binaryen.none);
                    } else {
                        return this.module.call('horizon_collections.list_remove', [objExpr, callArgs[1]], binaryen.none);
                    }
                }

                if (methodName === 'removeAt') {
                    return this.module.call('horizon_collections.list_remove_at', [objExpr, callArgs[1]], binaryen.none);
                }

                if (methodName === 'contains') {
                    return this.module.call('horizon_collections.list_contains', [objExpr, this._packListValue(callArgs[1])], binaryen.i32);
                }

                if (methodName === 'indexOf') {
                    return this.module.call('horizon_collections.list_index_of', [objExpr, this._packListValue(callArgs[1])], binaryen.i32);
                }

                if (methodName === 'toString') {
                    if (this._isDictType(objType)) {
                        return this.module.call('horizon_collections.dict_to_string', [objExpr], binaryen.i32);
                    } else {
                        return this.module.call('horizon_collections.list_to_string', [objExpr], binaryen.i32);
                    }
                }

                if (methodName === 'get') {
                    if (this._isDictType(objType)) {
                        const keyVal = callArgs[1];
                        const defaultVal = callArgs[2] !== undefined ? callArgs[2] : this.module.i32.const(0);
                        return this.module.call('horizon_collections.dict_get_default', [
                            objExpr,
                            keyVal,
                            this.module.i32.const(-1),
                            defaultVal
                        ], binaryen.i32);
                    }
                }
            }
        }

        // Resolve the callee to a known import, top-level function, or struct value constructor
        let calleeName = '';
        if (node.callee.type === 'Identifier') {
            calleeName = node.callee.name;
            if (calleeName === 'Shared') {
                const rawArg = (node.args || [])[0];
                const argExpr = rawArg ? this._compileExpression(rawArg.value || rawArg) : this.module.i32.const(0);
                return this.module.call('horizon_rt.shared_create', [this._packListValue(argExpr)], binaryen.i32);
            }
            if (this.topLevelFunctions.has(calleeName)) {
                const fnDecl = this.topLevelFunctions.get(calleeName);
                const params = fnDecl.parameters || [];
                const callArgs = (node.args || []).map((a, idx) => {
                    const val = a.value || a;
                    let compiled = this._compileExpression(val);
                    if (compiled && idx < params.length) {
                        compiled = this._autoCast(compiled, this._horizonTypeToBinaryen(params[idx].varType || params[idx].type));
                    }
                    return compiled;
                });
                const retType = this._horizonTypeToBinaryen(fnDecl.returnType);
                return this.module.call(`fn.${calleeName}`, callArgs, retType);
            }
            if (this.structNames.has(calleeName) && calleeName !== 'Matrix' && calleeName !== 'Vector') {
                const layout = this.memory.getUnitLayout(calleeName);
                const size = layout ? layout.size : 4;
                const tempIdx = this._addLocal(`$struct_${calleeName}_${this._tempCounter++}`, binaryen.i32);
                const instExprs = [
                    this.module.local.set(tempIdx, this.module.global.get('__hp', binaryen.i32)),
                    this.module.global.set('__hp',
                        this.module.i32.add(this.module.global.get('__hp', binaryen.i32), this.module.i32.const(size))
                    )
                ];
                const fieldEntries = layout && layout.fields ? Object.values(layout.fields) : [];
                for (let i = 0; i < fieldEntries.length; i++) {
                    const field = fieldEntries[i];
                    const fieldType = this._horizonTypeToBinaryen(field.wasmType);
                    let initVal = fieldType === binaryen.f32 ? this.module.f32.const(0)
                        : fieldType === binaryen.f64 ? this.module.f64.const(0)
                        : fieldType === binaryen.i64 ? this.module.i64.const(0)
                        : this.module.i32.const(0);
                    if (node.args && i < node.args.length) {
                        const argNode = node.args[i].value || node.args[i];
                        const compiled = this._compileExpression(argNode);
                        if (compiled) initVal = this._autoCast(compiled, fieldType);
                    }
                    if (field.horizonType === 'string' || field.horizonType === 'String') {
                        const argNode = (node.args && i < node.args.length) ? (node.args[i].value || node.args[i]) : null;
                        instExprs.push(this._compileStringStore(field.offset, this.module.local.get(tempIdx, binaryen.i32), initVal, argNode));
                    } else {
                        instExprs.push(this._storeField(field.offset, 4, this.module.local.get(tempIdx, binaryen.i32), initVal));
                    }
                }
                instExprs.push(this.module.local.get(tempIdx, binaryen.i32));
                return this.module.block(null, instExprs, binaryen.i32);
            }
        } else if (node.callee.type === 'MemberAccess') {
            calleeName = this._flattenMemberAccess(node.callee);
        }

        // Map Horizon calls to WASM imports
        const importMapping = this._resolveCallToImport(calleeName, node);
        if (importMapping) {
            // Special: console_log_str needs ptr + len
            if (importMapping === 'horizon_io.console_log_str') {
                return this._compileConsoleLog(node);
            }

            if (importMapping === 'horizon_image.load') {
                const arg = node.args[0];
                const argNode = arg.value || arg;
                if (argNode.type === 'StringLiteral') {
                    const str = argNode.value;
                    const { offset, length } = this.memory.addStringConstant(str);
                    return this.module.call('horizon_image.load', [
                        this.module.i32.const(offset),
                        this.module.i32.const(length),
                    ], binaryen.i32);
                }
            }

            const parts = importMapping.split('.');
            const namespace = parts[0];
            const name = parts[1];
            const sig = getImportSignature(namespace, name);
            let returnType = binaryen.none;
            if (sig && sig.result && sig.result.length > 0) {
                returnType = wasmTypeFromString(binaryen, sig.result[0]);
            }

            const args = (node.args || []).map((a, i) => {
                const val = a.value || a;
                let compiled = this._compileExpression(val);
                if (compiled && sig && sig.params && i < sig.params.length) {
                    const targetTypeStr = sig.params[i];
                    const targetType = wasmTypeFromString(binaryen, targetTypeStr);
                    compiled = this._autoCast(compiled, targetType);
                }
                return compiled;
            }).filter(a => a !== null);

            return this.module.call(importMapping, args, returnType);
        }

        if (node.callee.type === 'MemberAccess' && this.topLevelFunctions.has(node.callee.member)) {
            const fnDecl = this.topLevelFunctions.get(node.callee.member);
            const params = fnDecl.parameters || [];
            const callArgs = (node.args || []).map((a, idx) => {
                const val = a.value || a;
                let compiled = this._compileExpression(val);
                if (compiled && idx < params.length) {
                    compiled = this._autoCast(compiled, this._horizonTypeToBinaryen(params[idx].varType || params[idx].type));
                }
                return compiled;
            });
            for (let i = (node.args || []).length; i < params.length; i++) {
                const p = params[i];
                const pType = this._horizonTypeToBinaryen(p.varType || p.type);
                let defExpr = p.defaultValue ? this._compileExpression(p.defaultValue) : this._defaultValueForType(pType);
                if (defExpr) defExpr = this._autoCast(defExpr, pType);
                callArgs.push(defExpr);
            }
            const retType = this._horizonTypeToBinaryen(fnDecl.returnType);
            return this.module.call(`fn.${node.callee.member}`, callArgs, retType);
        }

        return this.module.nop();
    }

    /**
     * Compile IO.Console.Log / console.log calls.
     * Dispatches based on argument type.
     */
    _compileConsoleLog(node) {
        if (!node.args || node.args.length === 0) return this.module.nop();

        const arg = node.args[0];
        const argNode = arg.value || arg;

        // String literal — use ptr + len
        if (argNode.type === 'StringLiteral') {
            const str = argNode.value;
            const { offset, length } = this.memory.addStringConstant(str);
            return this.module.call('horizon_io.console_log_str', [
                this.module.i32.const(offset),
                this.module.i32.const(length),
            ], binaryen.none);
        }

        // Integer — use console_log_int
        if (argNode.type === 'IntegerLiteral') {
            return this.module.call('horizon_io.console_log_int', [
                this.module.i32.const(argNode.value),
            ], binaryen.none);
        }

        // Interpolated string — log each part without newline, then log a final newline
        if (argNode.type === 'InterpolatedStringLiteral') {
            const parts = [];
            for (const part of argNode.parts) {
                if (part.type === 'text') {
                    const { offset, length } = this.memory.addStringConstant(part.value);
                    parts.push(this.module.call('horizon_io.print_str', [
                        this.module.i32.const(offset),
                        this.module.i32.const(length),
                    ], binaryen.none));
                } else if (part.type === 'expression') {
                    const expr = this._compileExpression(part.value);
                    if (expr) {
                        parts.push(this._compilePrintExpression(expr, part.value));
                    }
                }
            }
            // Add a final newline (by logging an empty string)
            const emptyConst = this.memory.addStringConstant("");
            parts.push(this.module.call('horizon_io.console_log_str', [
                this.module.i32.const(emptyConst.offset),
                this.module.i32.const(0),
            ], binaryen.none));

            if (parts.length === 0) return this.module.nop();
            return this.module.block(null, parts);
        }

        // Default: compile expression and log dynamically
        const expr = this._compileExpression(argNode);
        return this._compileConsoleLogExpression(expr, argNode);
    }

    _compilePrintExpression(expr, originalNode = null) {
        if (!expr) return this.module.nop();

        if (originalNode) {
            const inferredType = this._inferType(originalNode);
            if (inferredType === 'string') {
                return this.module.call('horizon_collections.print_str_null_terminated', [expr], binaryen.none);
            }
            if (inferredType && ((inferredType.startsWith('[') && inferredType.endsWith(']')) || (inferredType.startsWith('{') && inferredType.endsWith('}')))) {
                let strPtrExpr;
                if (this._isDictType(inferredType)) {
                    strPtrExpr = this.module.call('horizon_collections.dict_to_string', [expr], binaryen.i32);
                } else {
                    strPtrExpr = this.module.call('horizon_collections.list_to_string', [expr], binaryen.i32);
                }
                return this.module.call('horizon_collections.print_str_null_terminated', [strPtrExpr], binaryen.none);
            }
        }

        const type = binaryen.getExpressionType(expr);
        if (type === binaryen.f32) {
            return this.module.call('horizon_io.print_float', [
                this.module.f64.promote(expr)
            ], binaryen.none);
        }
        if (type === binaryen.f64) {
            return this.module.call('horizon_io.print_float', [
                expr
            ], binaryen.none);
        }
        if (type === binaryen.i64) {
            return this.module.call('horizon_io.print_int', [
                this.module.i32.wrap(expr)
            ], binaryen.none);
        }
        return this.module.call('horizon_io.print_int', [expr], binaryen.none);
    }

    _compileConsoleLogExpression(expr, originalNode = null) {
        if (!expr) return this.module.nop();

        if (originalNode) {
            const inferredType = this._inferType(originalNode);
            if (inferredType === 'string') {
                return this.module.call('horizon_collections.print_str_null_terminated', [expr], binaryen.none);
            }
            if (inferredType && ((inferredType.startsWith('[') && inferredType.endsWith(']')) || (inferredType.startsWith('{') && inferredType.endsWith('}')))) {
                let strPtrExpr;
                if (this._isDictType(inferredType)) {
                    strPtrExpr = this.module.call('horizon_collections.dict_to_string', [expr], binaryen.i32);
                } else {
                    strPtrExpr = this.module.call('horizon_collections.list_to_string', [expr], binaryen.i32);
                }
                return this.module.call('horizon_collections.print_str_null_terminated', [strPtrExpr], binaryen.none);
            }
        }

        const type = binaryen.getExpressionType(expr);
        if (type === binaryen.f32) {
            return this.module.call('horizon_io.console_log_float', [
                this.module.f64.promote(expr)
            ], binaryen.none);
        }
        if (type === binaryen.f64) {
            return this.module.call('horizon_io.console_log_float', [
                expr
            ], binaryen.none);
        }
        if (type === binaryen.i64) {
            return this.module.call('horizon_io.console_log_int', [
                this.module.i32.wrap(expr)
            ], binaryen.none);
        }
        return this.module.call('horizon_io.console_log_int', [expr], binaryen.none);
    }

    _resolveCallToImport(calleeName, node) {
        if ((calleeName === 'Random.Uniform' || calleeName === 'Random.uniform') && node && node.args) {
            const hasFloat = node.args.some(a => {
                const val = a.value || a;
                const type = this._inferType(val);
                return type === 'float32' || type === 'float64' || val.type === 'FloatLiteral';
            });
            return hasFloat ? 'horizon_random.uniform_float' : 'horizon_random.uniform_int';
        }

        const mapping = {
            'IO.Console.Log':               'horizon_io.console_log_str',
            'IO.Console.log':               'horizon_io.console_log_str',
            'Console.Log':                  'horizon_io.console_log_str',
            'Console.log':                  'horizon_io.console_log_str',
            'Horizon.System.IO.Console.log':'horizon_io.console_log_str',
            'console.log':                  'horizon_io.console_log_str',
            'Log':                'horizon_io.console_log_str',
            'log':                'horizon_io.console_log_str',
            'IO.ReadKey':         'horizon_io.read_key',
            'IO.readKey':         'horizon_io.read_key',
            'Async.delay':        'horizon_rt.schedule_delay',
            'delay':              'horizon_rt.schedule_delay',
            'Time.GetTimestamp':   'horizon_time.get_timestamp',
            'Time.getTimestamp':   'horizon_time.get_timestamp',
            'getTimestamp':        'horizon_time.get_timestamp',
            'Math.exp':           'horizon_math.exp',
            'Math.sqrt':          'horizon_math.sqrt',
            'Math.sin':           'horizon_math.sin',
            'Math.cos':           'horizon_math.cos',
            'Math.abs':           'horizon_math.abs',
            'Math.floor':         'horizon_math.floor',
            'Math.ceil':          'horizon_math.ceil',
            'Math.pow':           'horizon_math.pow',
            'exp':                'horizon_math.exp',
            'sqrt':               'horizon_math.sqrt',
            'sin':                'horizon_math.sin',
            'cos':                'horizon_math.cos',
            'abs':                'horizon_math.abs',
            'floor':              'horizon_math.floor',
            'ceil':               'horizon_math.ceil',
            'pow':                'horizon_math.pow',

            'Info.cores':                    'horizon_sys.info_cores',
            'Info.parallelWorkers':          'horizon_sys.info_parallel_workers',
            'Info.summary':                  'horizon_sys.info_summary',
            'GPU.isAvailable':               'horizon_sys.gpu_is_available',
            'GPU.backend':                   'horizon_sys.gpu_backend',
            'GPU.deviceName':                'horizon_sys.gpu_device_name',
            'GPU.attachWindow':              'horizon_sys.gpu_attach_window',
            'GPU.isZeroCopyActive':          'horizon_sys.gpu_is_zero_copy_active',
            'GPU.setZeroCopy':               'horizon_sys.gpu_set_zero_copy',
            'GPU.setZeroCopyEnabled':        'horizon_sys.gpu_set_zero_copy',
            'Cluster.discover':              'horizon_sys.cluster_discover',
            'Cluster.setDistributedEnabled': 'horizon_sys.cluster_set_enabled',
            'Cluster.setChunkSize':          'horizon_sys.cluster_set_chunk_size',
            'Cluster.bindRowOwners':         'horizon_sys.cluster_bind_owners',
            'Cluster.nodeCount':             'horizon_sys.cluster_node_count',
            'Cluster.totalCores':            'horizon_sys.cluster_total_cores',
            'Cluster.totalGpus':             'horizon_sys.cluster_total_gpus',
            'Cluster.summary':               'horizon_sys.cluster_summary',
            'Cluster.lastStats':             'horizon_sys.cluster_last_stats',
            'Load':               'horizon_image.load',
            'load':               'horizon_image.load',
            'Image.Load':         'horizon_image.load',
            'Image.load':         'horizon_image.load',

            'FindDevices':                 'horizon_devices.find_devices',
            'findDevices':                 'horizon_devices.find_devices',
            'Devices.FindDevices':         'horizon_devices.find_devices',
            'Devices.findDevices':         'horizon_devices.find_devices',
            'GetCamera':                   'horizon_devices.get_camera',
            'getCamera':                   'horizon_devices.get_camera',
            'Devices.GetCamera':           'horizon_devices.get_camera',
            'Devices.getCamera':           'horizon_devices.get_camera',

            'Matrix':                      'horizon_linalg.matrix_create',
            'Linalg.Matrix':               'horizon_linalg.matrix_create',
            'Math.Linalg.Matrix':          'horizon_linalg.matrix_create',
            'Horizon.Math.Linalg.Matrix':  'horizon_linalg.matrix_create',

            'Vector':                      'horizon_linalg.vector_create',
            'Linalg.Vector':               'horizon_linalg.vector_create',
            'Math.Linalg.Vector':          'horizon_linalg.vector_create',
            'Horizon.Math.Linalg.Vector':  'horizon_linalg.vector_create',

            'Eigs':                        'horizon_linalg.eigs',
            'eigs':                        'horizon_linalg.eigs',
            'Linalg.Eigs':                 'horizon_linalg.eigs',
            'Linalg.eigs':                 'horizon_linalg.eigs',
            'Math.Linalg.Eigs':            'horizon_linalg.eigs',
            'Horizon.Math.Linalg.Eigs':    'horizon_linalg.eigs',
        };
        let resolved = mapping[calleeName] || pluginRegistry.getCallMapping(calleeName);
        if (!resolved) {
            for (const mod of ModuleRegistry.allModules()) {
                if (mod.symbols && mod.symbols[calleeName]) {
                    const mappedKey = `${mod.name}.${calleeName}`;
                    resolved = pluginRegistry.getCallMapping(mappedKey);
                    if (resolved) break;
                }
                if (mod.aliases) {
                    for (const alias of mod.aliases) {
                        const mappedKey = `${alias}.${calleeName}`;
                        resolved = pluginRegistry.getCallMapping(mappedKey);
                        if (resolved) break;
                    }
                    if (resolved) break;
                }
            }
        }
        return resolved || null;
    }

    // ─── Control Flow ────────────────────────────────────────────

    _compileMatchExpression(node, asStatement = false) {
        const isStmt = asStatement || node.isStatement;
        const scrutExpr = this._compileExpression(node.scrutinee);
        if (!scrutExpr) return isStmt ? this.module.nop() : this.module.i32.const(0);

        const scrutWasmType = binaryen.getExpressionType(scrutExpr) || binaryen.i32;
        const scrutHorizonType = node._scrutineeType || this._inferType(node.scrutinee) || 'int32';
        const matchId = this._tempCounter++;
        const scrutIdx = this._addLocal(`$match_scrut_${matchId}`, scrutWasmType);
        const doneLabel = `match_done_${matchId}`;

        const resHorizonType = (!isStmt && node._resolvedType && node._resolvedType !== 'void' && node._resolvedType !== 'auto')
            ? node._resolvedType
            : 'int32';
        const resWasmType = isStmt ? binaryen.none : this._horizonTypeToBinaryen(resHorizonType);
        const resIdx = isStmt ? -1 : this._addLocal(`$match_res_${matchId}`, resWasmType);

        const isFloat = (scrutWasmType === binaryen.f32 || scrutWasmType === binaryen.f64);
        const getScrut = () => this.module.local.get(scrutIdx, scrutWasmType);

        const makeEq = (rhsExpr) => {
            const rhs = this._autoCast(rhsExpr, scrutWasmType);
            if (scrutWasmType === binaryen.f32) return this.module.f32.eq(getScrut(), rhs);
            if (scrutWasmType === binaryen.f64) return this.module.f64.eq(getScrut(), rhs);
            if (scrutWasmType === binaryen.i64) return this.module.i64.eq(getScrut(), rhs);
            return this.module.i32.eq(getScrut(), rhs);
        };

        const makeRange = (startExpr, endExpr, inclusive) => {
            const s = this._autoCast(startExpr, scrutWasmType);
            const e = this._autoCast(endExpr, scrutWasmType);
            let lo, hi;
            if (scrutWasmType === binaryen.f32) {
                lo = this.module.f32.ge(getScrut(), s);
                hi = inclusive ? this.module.f32.le(getScrut(), e) : this.module.f32.lt(getScrut(), e);
            } else if (scrutWasmType === binaryen.f64) {
                lo = this.module.f64.ge(getScrut(), s);
                hi = inclusive ? this.module.f64.le(getScrut(), e) : this.module.f64.lt(getScrut(), e);
            } else {
                lo = this.module.i32.ge_s(getScrut(), s);
                hi = inclusive ? this.module.i32.le_s(getScrut(), e) : this.module.i32.lt_s(getScrut(), e);
            }
            return this.module.i32.and(lo, hi);
        };

        const typesMatch = (actual, target) => {
            if (!actual || !target) return false;
            if (actual === target) return true;
            // Walk single-inheritance chain
            let cur = actual;
            const seen = new Set();
            while (cur && !seen.has(cur)) {
                seen.add(cur);
                if (cur === target) return true;
                cur = this.unitParents.get(cur);
            }
            return false;
        };

        const armExprs = [this.module.local.set(scrutIdx, scrutExpr)];

        for (const arm of node.arms || []) {
            const pats = arm.patterns || [];
            const typePat = pats.length === 1 && pats[0].kind === 'type' ? pats[0] : null;
            const bindPat = pats.length === 1 && pats[0].kind === 'binding' && !pats[0].isConstRef ? pats[0] : null;
            const wildPat = pats.length === 1 && pats[0].kind === 'wildcard';

            let condExpr = null;
            let bindSetup = null;
            const prevLocal = new Map();
            const prevVarType = new Map();

            const registerBinding = (name, hType, wType) => {
                if (this.currentLocals.has(name)) prevLocal.set(name, this.currentLocals.get(name));
                const bIdx = this._addLocal(name, wType);
                const key = this.currentUnitName && this.currentMethodName
                    ? `${this.currentUnitName}.${this.currentMethodName}.${name}`
                    : (this.currentUnitName ? `${this.currentUnitName}.${name}` : name);
                if (this.varTypeMap.has(key)) prevVarType.set(key, this.varTypeMap.get(key));
                this.varTypeMap.set(key, hType);
                bindSetup = this.module.local.set(bIdx, this._autoCast(getScrut(), wType));
            };

            const restoreBindings = () => {
                for (const [name, oldEntry] of prevLocal.entries()) {
                    this.currentLocals.set(name, oldEntry);
                }
                for (const [key, oldType] of prevVarType.entries()) {
                    this.varTypeMap.set(key, oldType);
                }
            };

            if (typePat) {
                const matched = typesMatch(scrutHorizonType, typePat.targetType);
                if (!matched) continue; // Statically non-matching type arm
                const targetWasm = this._horizonTypeToBinaryen(typePat.targetType);
                registerBinding(typePat.name, typePat.targetType, targetWasm);
                condExpr = this.module.i32.const(1);
            } else if (wildPat) {
                condExpr = this.module.i32.const(1);
            } else if (bindPat) {
                registerBinding(bindPat.name, scrutHorizonType, scrutWasmType);
                condExpr = this.module.i32.const(1);
            } else {
                for (const p of pats) {
                    let c = null;
                    if (p.kind === 'wildcard') {
                        c = this.module.i32.const(1);
                    } else if (p.kind === 'literal') {
                        const litExpr = this._compileExpression(p.value);
                        if (litExpr) c = makeEq(litExpr);
                    } else if (p.kind === 'binding') {
                        const idExpr = this._compileIdentifier({ type: 'Identifier', name: p.name });
                        if (idExpr) c = makeEq(idExpr);
                    } else if (p.kind === 'range') {
                        const sExpr = this._compileExpression(p.start);
                        const eExpr = this._compileExpression(p.end);
                        if (sExpr && eExpr) c = makeRange(sExpr, eExpr, p.inclusive);
                    }
                    if (c) condExpr = condExpr ? this.module.i32.or(condExpr, c) : c;
                }
            }

            if (!condExpr) {
                restoreBindings();
                continue;
            }

            const bodyParts = [];
            const stmts = arm.body || [];
            for (let i = 0; i < stmts.length; i++) {
                const st = stmts[i];
                const isLast = (i === stmts.length - 1);
                if (!isStmt && isLast && st.type === 'ExpressionStatement') {
                    const valExpr = this._compileExpression(st.expression);
                    if (valExpr) bodyParts.push(this.module.local.set(resIdx, this._autoCast(valExpr, resWasmType)));
                } else {
                    const sExpr = this._compileStatement(st);
                    if (sExpr) bodyParts.push(sExpr);
                }
            }
            bodyParts.push(this.module.br(doneLabel));

            let execBlock = this.module.block(null, bodyParts, binaryen.none);
            if (arm.guard) {
                const gExpr = this._compileExpression(arm.guard);
                if (gExpr) {
                    execBlock = this.module.if(this._autoCast(gExpr, binaryen.i32), execBlock);
                }
            }
            if (bindSetup) {
                execBlock = this.module.block(null, [bindSetup, execBlock], binaryen.none);
            }

            armExprs.push(this.module.if(this._autoCast(condExpr, binaryen.i32), execBlock));
            restoreBindings();
        }

        if (isStmt) {
            return this.module.block(doneLabel, armExprs, binaryen.none);
        }

        const block = this.module.block(doneLabel, armExprs, binaryen.none);
        return this.module.block(null, [block, this.module.local.get(resIdx, resWasmType)], resWasmType);
    }

    _compileIf(node) {
        const condition = this._compileExpression(node.test);
        if (!condition) return this.module.nop();

        const thenBody = [];
        for (const s of (node.consequent || [])) {
            const e = this._compileStatement(s);
            if (e) thenBody.push(e);
        }

        const elseBody = [];
        if (node.alternate) {
            for (const s of node.alternate) {
                const e = this._compileStatement(s);
                if (e) elseBody.push(e);
            }
        }

        const thenBlock = thenBody.length > 0 ? this.module.block(null, thenBody) : this.module.nop();
        const elseBlock = elseBody.length > 0 ? this.module.block(null, elseBody) : null;

        if (elseBlock) {
            return this.module.if(condition, thenBlock, elseBlock);
        }
        return this.module.if(condition, thenBlock);
    }

    _compileWhile(node) {
        const loopId = this._tempCounter++;
        const breakLabel = `while_break_${loopId}`;
        const continueLabel = `while_continue_${loopId}`;

        const condition = this._compileExpression(node.test);
        if (!condition) return this.module.nop();

        this.loopStack.push({ breakLabel, continueLabel });
        const bodyExprs = [];
        for (const s of (node.body || [])) {
            const e = this._compileStatement(s);
            if (e) bodyExprs.push(e);
        }
        this.loopStack.pop();

        return this.module.block(breakLabel, [
            this.module.loop(continueLabel,
                this.module.block(null, [
                    this.module.br(breakLabel, this.module.i32.eqz(condition)),
                    ...bodyExprs,
                    this.module.br(continueLabel),
                ])
            )
        ]);
    }

    _compileForRange(node) {
        if (node.isParallelRequested || node.isParallel) {
            return this._compileFor({
                isParallel: true,
                init: { name: node.id, value: node.start },
                test: { operator: node.inclusive ? '<=' : '<', right: node.end },
                body: node.body
            });
        }

        const loopId = this._tempCounter++;
        const breakLabel = `for_range_break_${loopId}`;
        const continueLabel = `for_range_continue_${loopId}`;
        const stepLabel = `for_range_step_${loopId}`;

        const startExpr = this._autoCast(this._compileExpression(node.start), binaryen.i32);
        const endExpr = this._autoCast(this._compileExpression(node.end), binaryen.i32);
        const endLocal = this._addLocal(`$range_end_${loopId}`, binaryen.i32);

        const savedLocalEntry = this.currentLocals ? this.currentLocals.get(node.id) : null;
        const idxLocal = this._addLocal(node.id, binaryen.i32);

        const varTypeKey = this.currentUnitName && this.currentMethodName
            ? `${this.currentUnitName}.${this.currentMethodName}.${node.id}`
            : (this.currentUnitName ? `${this.currentUnitName}.${node.id}` : node.id);
        const savedVarType = this.varTypeMap.get(varTypeKey);
        this.varTypeMap.set(varTypeKey, node.varType || 'int32');

        this.loopStack.push({ breakLabel, continueLabel: stepLabel });
        const loopBody = [];
        for (const s of (node.body || [])) {
            const e = this._compileStatement(s);
            if (e) loopBody.push(e);
        }
        this.loopStack.pop();

        if (this.currentLocals) {
            if (savedLocalEntry) this.currentLocals.set(node.id, savedLocalEntry);
            else this.currentLocals.delete(node.id);
        }
        if (savedVarType !== undefined) this.varTypeMap.set(varTypeKey, savedVarType);
        else this.varTypeMap.delete(varTypeKey);

        const cond = node.inclusive
            ? this.module.i32.le_s(this.module.local.get(idxLocal, binaryen.i32), this.module.local.get(endLocal, binaryen.i32))
            : this.module.i32.lt_s(this.module.local.get(idxLocal, binaryen.i32), this.module.local.get(endLocal, binaryen.i32));

        return this.module.block(null, [
            this.module.local.set(idxLocal, startExpr),
            this.module.local.set(endLocal, endExpr),
            this.module.block(breakLabel, [
                this.module.loop(continueLabel,
                    this.module.block(null, [
                        this.module.br(breakLabel, this.module.i32.eqz(cond)),
                        this.module.block(stepLabel, loopBody),
                        this.module.local.set(idxLocal,
                            this.module.i32.add(this.module.local.get(idxLocal, binaryen.i32), this.module.i32.const(1))
                        ),
                        this.module.br(continueLabel)
                    ])
                )
            ])
        ]);
    }

    _emitParallelForSetup(node) {
        const parallelLoopId = this._tempCounter++;
        const captures = [];
        let currentOffset = 0;

        const loopVarName = node.init?.name || node.init?.target?.name || 'k';

        if (this.currentLocals) {
            for (const [name, info] of this.currentLocals.entries()) {
                if (name === loopVarName) continue;

                let size = 4;
                if (info.type === binaryen.i64 || info.type === binaryen.f64) {
                    size = 8;
                }
                captures.push({
                    name,
                    type: info.type,
                    offset: currentOffset,
                    size
                });
                currentOffset += size;
            }
        }

        const contextSize = currentOffset;
        const allocSize = Math.max(4, (contextSize + 7) & ~7);
        const contextIdx = this._addLocal(`$parallel_ctx_${parallelLoopId}`, binaryen.i32);
        const ctxGlobalName = `__pfor_ctx_${parallelLoopId}`;
        this.module.addGlobal(ctxGlobalName, binaryen.i32, true, this.module.i32.const(0));

        const instExprs = [];

        // Lazily allocate capture context once per @parallel loop and reuse on every frame (0 heap leak)
        instExprs.push(
            this.module.if(
                this.module.i32.eqz(this.module.global.get(ctxGlobalName, binaryen.i32)),
                this.module.block(null, [
                    this.module.global.set(ctxGlobalName, this.module.global.get('__hp', binaryen.i32)),
                    this.module.global.set('__hp',
                        this.module.i32.add(
                            this.module.global.get('__hp', binaryen.i32),
                            this.module.i32.const(allocSize)
                        )
                    )
                ])
            )
        );
        instExprs.push(
            this.module.local.set(contextIdx, this.module.global.get(ctxGlobalName, binaryen.i32))
        );

        for (const c of captures) {
            const parentLocalIdx = this._getLocal(c.name);
            if (parentLocalIdx !== undefined) {
                instExprs.push(
                    this._storeField(
                        c.offset,
                        c.size,
                        this.module.local.get(contextIdx, binaryen.i32),
                        this.module.local.get(parentLocalIdx, c.type)
                    )
                );
            }
        }

        const savedLocals = this.currentLocals;
        const savedLocalsList = this.localsList;
        const savedLocalCounter = this.localCounter;

        this.currentLocals = new Map();
        this.localsList = [binaryen.i32, binaryen.i32];
        this.localCounter = 2;

        const captureLocals = new Map();
        for (const c of captures) {
            const helperLocalIdx = this._addLocal(c.name, c.type);
            captureLocals.set(c.name, helperLocalIdx);
        }

        const loadExprs = [];
        for (const c of captures) {
            const helperLocalIdx = captureLocals.get(c.name);
            let typeStr = 'i32';
            if (c.type === binaryen.f32) typeStr = 'f32';
            else if (c.type === binaryen.f64) typeStr = 'f64';
            else if (c.type === binaryen.i64) typeStr = 'i64';

            loadExprs.push(
                this.module.local.set(helperLocalIdx,
                    this._loadField(
                        c.offset,
                        c.size,
                        this.module.local.get(0, binaryen.i32),
                        typeStr
                    )
                )
            );
        }

        this.currentLocals.set(loopVarName, { idx: 1, type: binaryen.i32 });
        const varTypeKey = this.currentUnitName && this.currentMethodName
            ? `${this.currentUnitName}.${this.currentMethodName}.${loopVarName}`
            : (this.currentUnitName ? `${this.currentUnitName}.${loopVarName}` : loopVarName);
        const savedVarType = this.varTypeMap.get(varTypeKey);
        this.varTypeMap.set(varTypeKey, 'int32');

        const loopBodyExprs = [];
        for (const s of (node.body || [])) {
            const e = this._compileStatement(s);
            if (e) loopBodyExprs.push(e);
        }

        if (savedVarType !== undefined) this.varTypeMap.set(varTypeKey, savedVarType);
        else this.varTypeMap.delete(varTypeKey);

        const helperBody = this.module.block(null, [
            ...loadExprs,
            ...loopBodyExprs
        ]);

        const funcName = `_parallel_loop_${parallelLoopId}`;
        this.module.addFunction(
            funcName,
            binaryen.createType([binaryen.i32, binaryen.i32]),
            binaryen.none,
            this.localsList.slice(2),
            helperBody
        );
        this.module.addFunctionExport(funcName, funcName);

        this.currentLocals = savedLocals;
        this.localsList = savedLocalsList;
        this.localCounter = savedLocalCounter;

        const startExpr = node.init
            ? this._autoCast(this._compileExpression(node.init.value || node.init.target?.value || node.init), binaryen.i32)
            : this.module.i32.const(0);

        let endExpr = node.test
            ? this._autoCast(this._compileExpression(node.test.right || node.test), binaryen.i32)
            : this.module.i32.const(1);
        if (node.test && node.test.operator === '<=') {
            endExpr = this.module.i32.add(endExpr, this.module.i32.const(1));
        }

        return { parallelLoopId, contextIdx, startExpr, endExpr, instExprs };
    }

    _compileFor(node) {
        if (node.isParallelRequested || node.isParallel) {
            const { parallelLoopId, contextIdx, startExpr, endExpr, instExprs } = this._emitParallelForSetup(node);
            instExprs.push(
                this.module.call('horizon_rt.parallel_for', [
                    startExpr,
                    endExpr,
                    this.module.i32.const(parallelLoopId),
                    this.module.local.get(contextIdx, binaryen.i32)
                ], binaryen.none)
            );
            return this.module.block(null, instExprs);
        }

        const loopId = this._tempCounter++;
        const breakLabel = `for_break_${loopId}`;
        const continueLabel = `for_continue_${loopId}`;

        const bodyExprs = [];

        if (node.init) {
            const initExpr = this._compileStatement(node.init);
            if (initExpr) bodyExprs.push(initExpr);
        }

        this.loopStack.push({ breakLabel, continueLabel });
        const loopBody = [];
        for (const s of (node.body || [])) {
            const e = this._compileStatement(s);
            if (e) loopBody.push(e);
        }

        if (node.update) {
            const updateExpr = this._compileStatement(node.update);
            if (updateExpr) loopBody.push(updateExpr);
        }
        this.loopStack.pop();

        const condition = node.test ? this._compileExpression(node.test) : null;
        const breakCheck = condition
            ? this.module.br(breakLabel, this.module.i32.eqz(condition))
            : this.module.nop();

        bodyExprs.push(
            this.module.block(breakLabel, [
                this.module.loop(continueLabel,
                    this.module.block(null, [
                        breakCheck,
                        ...loopBody,
                        this.module.br(continueLabel),
                    ])
                )
            ])
        );

        return this.module.block(null, bodyExprs);
    }

    _compileForIn(node) {
        const loopId = this._tempCounter++;
        const breakLabel = `for_break_${loopId}`;
        const continueLabel = `for_continue_${loopId}`;

        const bodyExprs = [];

        // 1. Evaluate iterable and store list handle in a local
        const iterExpr = this._compileExpression(node.iterable);
        const iterLocal = this._addLocal(`$for_in_iter_${loopId}`, binaryen.i32);
        bodyExprs.push(this.module.local.set(iterLocal, iterExpr || this.module.i32.const(0)));

        // 2. Initialize index variable to 0
        const idxLocal = this._addLocal(`$for_in_idx_${loopId}`, binaryen.i32);
        bodyExprs.push(this.module.local.set(idxLocal, this.module.i32.const(0)));

        // 3. Get the list length and store in a local
        const lenLocal = this._addLocal(`$for_in_len_${loopId}`, binaryen.i32);
        bodyExprs.push(
            this.module.local.set(
                lenLocal,
                this.module.call(
                    'horizon_collections.list_len',
                    [this.module.local.get(iterLocal, binaryen.i32)],
                    binaryen.i32
                )
            )
        );

        // 4. Declare the loop variable (element) with shadowing support
        const savedLocalEntry = this.currentLocals ? this.currentLocals.get(node.id) : null;
        const varIdx = this._addLocal(node.id, binaryen.i32);

        // Track in varTypeMap
        let elemType = 'auto';
        const iterType = this._inferType(node.iterable);
        if (iterType && iterType.startsWith('[') && iterType.endsWith(']')) {
            elemType = iterType.slice(1, -1);
        }
        const varTypeKey = this.currentUnitName && this.currentMethodName
            ? `${this.currentUnitName}.${this.currentMethodName}.${node.id}`
            : (this.currentUnitName ? `${this.currentUnitName}.${node.id}` : node.id);
        const savedVarType = this.varTypeMap.get(varTypeKey);
        this.varTypeMap.set(varTypeKey, elemType);

        // 5. Build loop body
        const loopBody = [];

        // Fetch element at current index: elem = list_get(iter, idx)
        const elemExpr = this.module.call(
            'horizon_collections.list_get',
            [
                this.module.local.get(iterLocal, binaryen.i32),
                this.module.local.get(idxLocal, binaryen.i32)
            ],
            binaryen.i32
        );
        loopBody.push(this.module.local.set(varIdx, elemExpr));

        // Compile all statements in the body
        this.loopStack.push({ breakLabel, continueLabel });
        for (const s of (node.body || [])) {
            const e = this._compileStatement(s);
            if (e) loopBody.push(e);
        }
        this.loopStack.pop();

        // Increment loop index: idx = idx + 1
        loopBody.push(
            this.module.local.set(
                idxLocal,
                this.module.i32.add(
                    this.module.local.get(idxLocal, binaryen.i32),
                    this.module.i32.const(1)
                )
            )
        );

        // Restore outer variable scope
        if (this.currentLocals) {
            if (savedLocalEntry) {
                this.currentLocals.set(node.id, savedLocalEntry);
            } else {
                this.currentLocals.delete(node.id);
            }
        }
        if (savedVarType !== undefined) {
            this.varTypeMap.set(varTypeKey, savedVarType);
        } else {
            this.varTypeMap.delete(varTypeKey);
        }

        // 6. Build loop condition: idx < len
        const condition = this.module.i32.lt_s(
            this.module.local.get(idxLocal, binaryen.i32),
            this.module.local.get(lenLocal, binaryen.i32)
        );
        const breakCheck = this.module.br(breakLabel, this.module.i32.eqz(condition));

        // Assemble into Binaryen loop
        bodyExprs.push(
            this.module.block(breakLabel, [
                this.module.loop(continueLabel,
                    this.module.block(null, [
                        breakCheck,
                        ...loopBody,
                        this.module.br(continueLabel),
                    ])
                )
            ])
        );

        return this.module.block(null, bodyExprs);
    }

    _compileLoop(node) {
        this.loopStack.push({ breakLabel: 'loop_break', continueLabel: 'loop_continue' });
        const bodyExprs = [];
        for (const s of (node.body || [])) {
            const e = this._compileStatement(s);
            if (e) bodyExprs.push(e);
        }
        this.loopStack.pop();

        return this.module.block('loop_break', [
            this.module.loop('loop_continue',
                this.module.block(null, [
                    ...bodyExprs,
                    this.module.br('loop_continue'),
                ])
            )
        ]);
    }

    _defaultValueForType(t) {
        if (t === binaryen.i64) return this.module.i64.const(0, 0);
        if (t === binaryen.f32) return this.module.f32.const(0.0);
        if (t === binaryen.f64) return this.module.f64.const(0.0);
        return this.module.i32.const(0);
    }

    _compileReturn(node) {
        if (this._lambdaBreakLabel) {
            if (node.argument) {
                let val = this._compileExpression(node.argument);
                if (this.currentReturnWasmType && this.currentReturnWasmType !== binaryen.none) {
                    val = this._autoCast(val, this.currentReturnWasmType);
                }
                return this.module.br(this._lambdaBreakLabel, null, val);
            }
            return this.module.br(this._lambdaBreakLabel);
        }
        if (node.argument) {
            let val = this._compileExpression(node.argument);
            if (this.currentReturnWasmType && this.currentReturnWasmType !== binaryen.none) {
                val = this._autoCast(val, this.currentReturnWasmType);
            }
            return this.module.return(val);
        }
        if (this.currentReturnWasmType && this.currentReturnWasmType !== binaryen.none) {
            return this.module.return(this._defaultValueForType(this.currentReturnWasmType));
        }
        return this.module.return();
    }

    // ─── Type Mapping ────────────────────────────────────────────

    _horizonTypeToWasm(t) {
        if (!t) return 'void';
        let name = typeof t === 'string' ? t : (t.name || t.type || '');
        if (name.startsWith('inlet ')) {
            name = name.slice(6);
        } else if (name.startsWith('outlet ')) {
            name = name.slice(7);
        }
        switch (name) {
            case 'i32': return 'i32';
            case 'i64': return 'i64';
            case 'f32': return 'f32';
            case 'f64': return 'f64';
            case 'int32': case 'int': case 'Int32': case 'uint32': case 'Uint32': return 'i32';
            case 'int64': case 'Int64': case 'uint64': case 'Uint64': return 'i64';
            case 'float32': case 'float': case 'Float32': return 'f32';
            case 'float64': case 'double': return 'f64';
            case 'bool': case 'Bool': return 'i32';
            case 'string': case 'String': return 'string';
            case 'void': case 'Void': return 'void';
            case 'Future': return 'i32'; // Future<T> holds a task id (i32 handle)
            default:
                // Handle generic types like Future<void> by checking the base name
                if (name.startsWith('Future')) return 'i32';
                return 'i32'; // pointers for units/structs
        }
    }

    _horizonTypeToBinaryen(t) {
        const wt = this._horizonTypeToWasm(t);
        switch (wt) {
            case 'i32': case 'string': case 'ptr': return binaryen.i32;
            case 'i64': return binaryen.i64;
            case 'f32': return binaryen.f32;
            case 'f64': return binaryen.f64;
            case 'void': return binaryen.none;
            default: return binaryen.i32;
        }
    }

    // ─── Local Variable Management ───────────────────────────────

    _addLocal(name, type) {
        const idx = this.localCounter++;
        if (this.currentLocals) {
            this.currentLocals.set(name, { idx, type });
        }
        if (this.localsList) {
            this.localsList[idx] = type;
        }
        return idx;
    }

    _getLocal(name) {
        if (!this.currentLocals) return undefined;
        const entry = this.currentLocals.get(name);
        return entry ? entry.idx : undefined;
    }

    // ─── Behavior / Coroutine Codegen ─────────────────────────────

    _compileBehavior(unitName, behaviorNode, leafName) {
        const funcName = `${unitName}.behavior_${leafName}`;

        this.currentLocals = new Map();
        this.localCounter = 0;
        this.localsList = [];
        this.currentMethodName = `behavior_${leafName}`;
        this.currentUnitName = unitName;
        this.currentReturnWasmType = binaryen.i32;

        // Add standard parameters: this, pc_param
        const thisIdx = this._addLocal('this', binaryen.i32);
        const pcParamIdx = this._addLocal('pc_param', binaryen.i32);

        // Add local mutable pc variable
        const pcIdx = this._addLocal('pc', binaryen.i32);

        // We'll collect all compiled state/segment blocks here
        this.pcCounter = 0;
        this.statePcs = new Map();
        this.segments = []; // Array of { startPc, exprs }

        // Recursively collect all NamedBlockDeclarations with inherited transitions
        const allStateEntries = [];
        const collectStates = (stmts, parentPath, inheritedTransitions) => {
            for (const s of (stmts || [])) {
                if (s.type !== 'NamedBlockDeclaration') continue;
                const dotPath = parentPath ? `${parentPath}.${s.name}` : s.name;
                const combinedTransitions = [...inheritedTransitions, ...(s.transitions || [])];
                const entry = { node: s, dotPath, transitions: combinedTransitions };
                allStateEntries.push(entry);
                collectStates(s.body, dotPath, combinedTransitions);
            }
        };
        collectStates(behaviorNode.body, '', behaviorNode.transitions || []);

        allStateEntries.forEach((entry, index) => {
            const pcVal = 10 * (index + 1);
            const b = entry.node;
            this.statePcs.set(b.name, pcVal);
            this.statePcs.set('parent.' + b.name, pcVal);
            this.statePcs.set(entry.dotPath, pcVal);
            if (b.fullStateName) this.statePcs.set(b.fullStateName, pcVal);
        });
        // Start internal segment PCs strictly above all state PCs so they never collide!
        this.pcCounter = (allStateEntries.length + 1) * 100;

        // Initialize pc mutable local: pc = pc_param
        const preambleExprs = [
            this.module.local.set(pcIdx, this.module.local.get(pcParamIdx, binaryen.i32))
        ];

        // Group the body statements by states/segments
        const nonBlockStatements = behaviorNode.body.filter(s =>
            s.type !== 'NamedBlockDeclaration' && s.type !== 'StateHookDeclaration' && s.type !== 'EntryDeclaration' && s.type !== 'ExitDeclaration'
        );
        
        // Compile non-block statements starting at PC = 0
        this.activeSegmentExprs = [];
        this.activeSegmentStartPc = 0;
        
        this._compileBehaviorStatementsList(nonBlockStatements, pcIdx, funcName);

        // If PC=0 falls through without explicit goto and there are states, enter first state
        if (allStateEntries.length > 0 && nonBlockStatements.length === 0) {
            const firstPc = this.statePcs.get(allStateEntries[0].dotPath);
            this.activeSegmentExprs.push(this.module.local.set(pcIdx, this.module.i32.const(firstPc)));
            this.activeSegmentExprs.push(this.module.br('machine_loop'));
        }
        
        // If we still have an active segment, close it
        if (this.activeSegmentExprs.length > 0 || this.activeSegmentStartPc === 0) {
            this.segments.push({
                startPc: this.activeSegmentStartPc,
                exprs: [...this.activeSegmentExprs]
            });
        }

        const emitWasmTransitionChecks = (entry, targetPcIdx) => {
            for (const tr of entry.transitions) {
                const targetPc = this.statePcs.get(tr.resolvedStateName) ?? this.statePcs.get(tr.target);
                if (targetPc === undefined) continue;
                const condExpr = this._compileExpression(tr.condition);
                const jumpExprs = [];
                for (const h of (entry.node.onExitHooks || [])) {
                    for (const hs of (h.body || [])) {
                        const he = this._compileStatement(hs);
                        if (he !== null) jumpExprs.push(he);
                    }
                }
                jumpExprs.push(this.module.local.set(targetPcIdx, this.module.i32.const(targetPc)));
                jumpExprs.push(this.module.br('machine_loop'));
                this.activeSegmentExprs.push(this.module.if(condExpr, this.module.block(null, jumpExprs, binaryen.none)));
            }
        };

        // Now compile each NamedBlockDeclaration (state)
        for (const entry of allStateEntries) {
            const b = entry.node;
            const statePc = this.statePcs.get(entry.dotPath);
            const hasOnEnter = (b.onEnterHooks && b.onEnterHooks.length > 0);
            const stateTickPc = hasOnEnter ? (++this.pcCounter) : statePc;

            this.activeSegmentExprs = [];
            this.activeSegmentStartPc = statePc;

            // Run onEnter hooks ONCE on state entry, then jump to stateTickPc for per-frame ticks!
            if (hasOnEnter) {
                for (const h of b.onEnterHooks) {
                    if (h.paramName && !this.currentLocals.has(h.paramName)) {
                        const pIdx = this._addLocal(h.paramName, binaryen.i32);
                        const { offset } = this.memory.addStringConstant(entry.dotPath);
                        this.activeSegmentExprs.push(this.module.local.set(pIdx, this.module.i32.const(offset)));
                    }
                    for (const hs of (h.body || [])) {
                        const he = this._compileStatement(hs);
                        if (he !== null) this.activeSegmentExprs.push(he);
                    }
                }
                this.activeSegmentExprs.push(this.module.local.set(pcIdx, this.module.i32.const(stateTickPc)));
                this.activeSegmentExprs.push(this.module.br('machine_loop'));
                this.segments.push({
                    startPc: statePc,
                    exprs: [...this.activeSegmentExprs]
                });
                this.activeSegmentExprs = [];
                this.activeSegmentStartPc = stateTickPc;
            }

            const subStates = (b.body || []).filter(s => s.type === 'NamedBlockDeclaration');
            const regularBody = (b.body || []).filter(s =>
                s.type !== 'NamedBlockDeclaration' && s.type !== 'StateHookDeclaration' && s.type !== 'EntryDeclaration' && s.type !== 'ExitDeclaration'
            );

            emitWasmTransitionChecks(entry, pcIdx);
            this.currentStateAfterUpdateHooks = b.afterUpdateHooks || [];
            this._compileBehaviorStatementsList(regularBody, pcIdx, funcName);
            this.currentStateAfterUpdateHooks = [];

            if (subStates.length > 0) {
                const firstChildPc = this.statePcs.get(`${entry.dotPath}.${subStates[0].name}`);
                if (firstChildPc !== undefined) {
                    this.activeSegmentExprs.push(this.module.local.set(pcIdx, this.module.i32.const(firstChildPc)));
                    this.activeSegmentExprs.push(this.module.br('machine_loop'));
                }
            } else if (entry.transitions.length > 0) {
                emitWasmTransitionChecks(entry, pcIdx);
                // Cooperative yield and re-check transitions (resume at stateTickPc so onEnter is NOT re-run!)
                this.activeSegmentExprs.push(
                    this.module.call('horizon_rt.schedule_delay', [this.module.f32.const(0.016)], binaryen.i32)
                );
                this.activeSegmentExprs.push(this.module.drop(this.activeSegmentExprs.pop()));
                this.activeSegmentExprs.push(this.module.return(this.module.i32.const(stateTickPc)));
            }

            // Close the state segment
            this.segments.push({
                startPc: this.activeSegmentStartPc,
                exprs: [...this.activeSegmentExprs]
            });
        }

        // Now build the main loop that executes the state machine
        const loopExprs = [];

        // Build the switch-case (if-else chain) inside the loop
        for (const seg of this.segments) {
            const cond = this.module.i32.eq(
                this.module.local.get(pcIdx, binaryen.i32),
                this.module.i32.const(seg.startPc)
            );
            
            // Build the block for this segment
            const segBlock = this.module.block(null, seg.exprs, binaryen.none);
            
            loopExprs.push(
                this.module.if(cond, segBlock)
            );
        }

        // If no segment matches, default to returning -1 (completed)
        loopExprs.push(this.module.return(this.module.i32.const(-1)));

        // Wrap the loop expressions inside a loop
        const loopBody = this.module.loop('machine_loop', this.module.block(null, loopExprs));

        // Preamble + Loop
        const fullBodyExprs = [...preambleExprs, loopBody];
        const bodyBlock = this.module.block(null, fullBodyExprs);

        // Register the function
        const additionalLocals = this.localsList.slice(2);

        this.module.addFunction(
            funcName,
            binaryen.createType([binaryen.i32, binaryen.i32]),
            binaryen.i32,
            additionalLocals,
            bodyBlock
        );

        // Export the behavior function so the host scheduler can find and run it
        this.module.addFunctionExport(funcName, funcName);

        this.currentLocals = null;
        this.currentMethodName = null;
        this.currentUnitName = null;
        this.currentReturnWasmType = null;
    }

    _compileBehaviorStatementsList(statements, pcIdx, funcName) {
        for (const stmt of statements) {
            if (stmt.type === 'AwaitExpression') {
                const delayExpr = stmt.expression; // e.g. Async.delay(time) or Beep(time, freq)
                
                let isDelay = false;
                let isFrameWait = false;
                if (delayExpr.type === 'FunctionCall') {
                    let calleeName = '';
                    if (delayExpr.callee.type === 'Identifier') {
                        calleeName = delayExpr.callee.name;
                    } else if (delayExpr.callee.type === 'MemberAccess') {
                        calleeName = this._flattenMemberAccess(delayExpr.callee);
                    }
                    if (calleeName === 'delay' || calleeName.endsWith('.delay')) {
                        isDelay = true;
                    } else if (calleeName === 'waitNextFrame' || calleeName.endsWith('.waitNextFrame')) {
                        isFrameWait = true;
                    }
                }

                if (isDelay || isFrameWait) {
                    // Yield Point: schedule_delay(...) parks this coroutine and returns resumePc
                    const delayCall = isFrameWait
                        ? this.module.call('horizon_rt.schedule_delay', [this.module.f32.const(0.016)], binaryen.i32)
                        : this._compileExpression(delayExpr);

                    // Allocate next resume PC
                    const resumePc = ++this.pcCounter;

                    // Emit: schedule_delay(...); return resumePc
                    if (delayCall) {
                        this.activeSegmentExprs.push(this.module.drop(delayCall));
                    }
                    this.activeSegmentExprs.push(
                        this.module.return(this.module.i32.const(resumePc))
                    );

                    // Close current segment and start a new one at resumePc
                    this.segments.push({
                        startPc: this.activeSegmentStartPc,
                        exprs: [...this.activeSegmentExprs]
                    });

                    this.activeSegmentExprs = [];
                    this.activeSegmentStartPc = resumePc;
                } else if (delayExpr.type === 'Identifier' || (delayExpr.type === 'MemberAccess')) {
                    // Awaiting a stored Future variable: .= f
                    // The variable holds a task id (i32) returned from a previous schedule_delay.
                    // Emit: await_task(f) so the scheduler parks us until that task id completes.
                    const taskIdExpr = this._compileExpression(delayExpr);
                    if (taskIdExpr) {
                        const awaitCall = this.module.call('horizon_rt.await_task', [taskIdExpr], binaryen.none);
                        const resumePc = ++this.pcCounter;

                        this.activeSegmentExprs.push(awaitCall);
                        this.activeSegmentExprs.push(
                            this.module.return(this.module.i32.const(resumePc))
                        );

                        this.segments.push({
                            startPc: this.activeSegmentStartPc,
                            exprs: [...this.activeSegmentExprs]
                        });
                        this.activeSegmentExprs = [];
                        this.activeSegmentStartPc = resumePc;
                    }
                } else {
                    // Custom non-delay await (e.g. await SomeFFICall(...)): compile the
                    // underlying expression synchronously. No yield point needed.
                    const expr = this._compileExpression(delayExpr);
                    if (expr) {
                        const exprType = binaryen.getExpressionType(expr);
                        if (exprType !== binaryen.none) {
                            this.activeSegmentExprs.push(this.module.drop(expr));
                        } else {
                            this.activeSegmentExprs.push(expr);
                        }
                    }
                }
                
            } else if (stmt.type === 'GotoStatement') {
                const targetPc = this.statePcs.get(stmt.target);
                if (targetPc !== undefined) {
                    // Update PC and branch to top of loop
                    this.activeSegmentExprs.push(
                        this.module.local.set(pcIdx, this.module.i32.const(targetPc))
                    );
                    this.activeSegmentExprs.push(
                        this.module.br('machine_loop')
                    );
                } else {
                    console.warn(`[WasmEmitter] Unknown goto target: ${stmt.target}`);
                }
                // Stop processing further statements in this block as they are unreachable
                break;
                
            } else if (stmt.type === 'LoopStatement') {
                const loopStartPc = ++this.pcCounter;
                
                // Close current segment by jumping into the loop
                this.activeSegmentExprs.push(
                    this.module.local.set(pcIdx, this.module.i32.const(loopStartPc))
                );
                this.activeSegmentExprs.push(
                    this.module.br('machine_loop')
                );
                this.segments.push({
                    startPc: this.activeSegmentStartPc,
                    exprs: [...this.activeSegmentExprs]
                });
                
                // Compile loop body starting at loopStartPc
                this.activeSegmentExprs = [];
                this.activeSegmentStartPc = loopStartPc;
                
                this._compileBehaviorStatementsList(stmt.body, pcIdx, funcName);

                // Emit state afterUpdate hooks (e.g. running.afterUpdate() { .= win.frameManager.waitNextFrame() })
                if (this.currentStateAfterUpdateHooks && this.currentStateAfterUpdateHooks.length > 0) {
                    for (const hook of this.currentStateAfterUpdateHooks) {
                        this._compileBehaviorStatementsList(hook.body || [], pcIdx, funcName);
                    }
                }

                // If the loop body did not yield at all, yield cooperatively for 1 frame so
                // single-threaded hosts (like browser WASM) never freeze the main event loop.
                if (this.activeSegmentStartPc === loopStartPc) {
                    this.activeSegmentExprs.push(
                        this.module.drop(
                            this.module.call('horizon_rt.schedule_delay', [this.module.f32.const(0.016)], binaryen.i32)
                        )
                    );
                    this.activeSegmentExprs.push(
                        this.module.return(this.module.i32.const(loopStartPc))
                    );
                } else {
                    // Close loop body segment by looping back to loopStartPc
                    this.activeSegmentExprs.push(
                        this.module.local.set(pcIdx, this.module.i32.const(loopStartPc))
                    );
                    this.activeSegmentExprs.push(
                        this.module.br('machine_loop')
                    );
                }
                this.segments.push({
                    startPc: this.activeSegmentStartPc,
                    exprs: [...this.activeSegmentExprs]
                });
                
                // Set up the segment for any statements after the loop
                const loopEndPc = ++this.pcCounter;
                this.activeSegmentExprs = [];
                this.activeSegmentStartPc = loopEndPc;

            } else if (stmt.type === 'IfStatement') {
                const thenPc = ++this.pcCounter;
                const elsePc = stmt.alternate ? ++this.pcCounter : null;
                const endPc = ++this.pcCounter;

                // 1. Compile condition
                const condition = this._compileExpression(stmt.test);
                
                // 2. Branch: if condition is true, jump to thenPc, else jump to elsePc/endPc
                const targetPc = elsePc !== null ? elsePc : endPc;
                
                this.activeSegmentExprs.push(
                    this.module.if(
                        condition,
                        this.module.block(null, [
                            this.module.local.set(pcIdx, this.module.i32.const(thenPc)),
                            this.module.br('machine_loop')
                        ]),
                        this.module.block(null, [
                            this.module.local.set(pcIdx, this.module.i32.const(targetPc)),
                            this.module.br('machine_loop')
                        ])
                    )
                );

                // Close current segment and push it
                this.segments.push({
                    startPc: this.activeSegmentStartPc,
                    exprs: [...this.activeSegmentExprs]
                });

                // 3. Compile consequent (then branch) starting at thenPc
                this.activeSegmentExprs = [];
                this.activeSegmentStartPc = thenPc;
                
                const thenStmts = Array.isArray(stmt.consequent) ? stmt.consequent : [stmt.consequent];
                this._compileBehaviorStatementsList(thenStmts, pcIdx, funcName);
                
                // End of then branch: jump to endPc
                this.activeSegmentExprs.push(
                    this.module.local.set(pcIdx, this.module.i32.const(endPc))
                );
                this.activeSegmentExprs.push(
                    this.module.br('machine_loop')
                );
                this.segments.push({
                    startPc: this.activeSegmentStartPc,
                    exprs: [...this.activeSegmentExprs]
                });

                // 4. Compile alternate (else branch) if it exists, starting at elsePc
                if (elsePc !== null) {
                    this.activeSegmentExprs = [];
                    this.activeSegmentStartPc = elsePc;
                    
                    const elseStmts = Array.isArray(stmt.alternate) ? stmt.alternate : [stmt.alternate];
                    this._compileBehaviorStatementsList(elseStmts, pcIdx, funcName);
                    
                    // End of else branch: jump to endPc
                    this.activeSegmentExprs.push(
                        this.module.local.set(pcIdx, this.module.i32.const(endPc))
                    );
                    this.activeSegmentExprs.push(
                        this.module.br('machine_loop')
                    );
                    this.segments.push({
                        startPc: this.activeSegmentStartPc,
                        exprs: [...this.activeSegmentExprs]
                    });
                }

                // 5. Continue compiling any statements after the IfStatement at endPc
                this.activeSegmentExprs = [];
                this.activeSegmentStartPc = endPc;

            } else if (stmt.type === 'WhileStatement') {
                const condPc = ++this.pcCounter;
                const bodyPc = ++this.pcCounter;
                const endPc = ++this.pcCounter;

                // 1. In current segment, jump to condPc
                this.activeSegmentExprs.push(
                    this.module.local.set(pcIdx, this.module.i32.const(condPc))
                );
                this.activeSegmentExprs.push(
                    this.module.br('machine_loop')
                );
                this.segments.push({
                    startPc: this.activeSegmentStartPc,
                    exprs: [...this.activeSegmentExprs]
                });

                // 2. Compile condition segment at condPc
                this.activeSegmentExprs = [];
                this.activeSegmentStartPc = condPc;

                const condition = this._compileExpression(stmt.test);
                this.activeSegmentExprs.push(
                    this.module.if(
                        condition,
                        this.module.block(null, [
                            this.module.local.set(pcIdx, this.module.i32.const(bodyPc)),
                            this.module.br('machine_loop')
                        ]),
                        this.module.block(null, [
                            this.module.local.set(pcIdx, this.module.i32.const(endPc)),
                            this.module.br('machine_loop')
                        ])
                    )
                );
                this.segments.push({
                    startPc: this.activeSegmentStartPc,
                    exprs: [...this.activeSegmentExprs]
                });

                // 3. Compile body segment at bodyPc
                this.activeSegmentExprs = [];
                this.activeSegmentStartPc = bodyPc;

                const bodyStmts = Array.isArray(stmt.body) ? stmt.body : [stmt.body];
                this._compileBehaviorStatementsList(bodyStmts, pcIdx, funcName);

                // At the end of the body, jump back to condPc
                this.activeSegmentExprs.push(
                    this.module.local.set(pcIdx, this.module.i32.const(condPc))
                );
                this.activeSegmentExprs.push(
                    this.module.br('machine_loop')
                );
                this.segments.push({
                    startPc: this.activeSegmentStartPc,
                    exprs: [...this.activeSegmentExprs]
                });

                // 4. Continue after the loop at endPc
                this.activeSegmentExprs = [];
                this.activeSegmentStartPc = endPc;

            } else if (stmt.type === 'ForRangeStatement' && (stmt.isGpu || (stmt.decorators || []).some(d => d.name === 'gpu'))) {
                const pre = this._precompiledGpuKernels ? this._precompiledGpuKernels.get(stmt) : null;
                if (pre) {
                    const { kernelId, kernel, wgslPtr, wgslLen } = pre;
                    const uListLocal = this._addLocal(`$gpu_u_${kernelId}`, binaryen.i32);
                    const taskLocal = this._addLocal(`$gpu_task_${kernelId}`, binaryen.i32);
                    const nextPc = ++this.pcCounter;

                    this.activeSegmentExprs.push(
                        this.module.local.set(uListLocal, this.module.call('horizon_collections.list_create', [this.module.i32.const(0)], binaryen.i32))
                    );
                    for (const u of kernel.uniforms) {
                        const valExpr = this._compileIdentifier({ type: 'Identifier', name: u.name });
                        const packed = u.wgslType === 'f32'
                            ? this.module.i32.reinterpret(this._autoCast(valExpr, binaryen.f32))
                            : this._autoCast(valExpr, binaryen.i32);
                        this.activeSegmentExprs.push(
                            this.module.call('horizon_collections.list_append', [
                                this.module.local.get(uListLocal, binaryen.i32),
                                packed
                            ], binaryen.none)
                        );
                    }

                    const dimXExpr = this._autoCast(this._compileExpression(kernel.dimXExpr), binaryen.i32);
                    const dimYExpr = kernel.is2D
                        ? this._autoCast(this._compileExpression(kernel.dimYExpr), binaryen.i32)
                        : this.module.i32.const(0);
                    const outListExpr = this._autoCast(this._compileIdentifier({ type: 'Identifier', name: kernel.outBufferName }), binaryen.i32);

                    this.activeSegmentExprs.push(
                        this.module.local.set(taskLocal, this.module.call('horizon_gpu.dispatch', [
                            this.module.i32.const(kernelId),
                            this.module.i32.const(wgslPtr),
                            this.module.i32.const(wgslLen),
                            dimXExpr,
                            dimYExpr,
                            this.module.local.get(uListLocal, binaryen.i32),
                            outListExpr
                        ], binaryen.i32))
                    );

                    // If WebGPU accepted dispatch (taskId != 0), suspend coroutine until GPU finishes!
                    // Otherwise fall back to synchronous CPU WASM loop.
                    const cpuFallback = this._compileForRange(stmt) || this.module.nop();
                    this.activeSegmentExprs.push(
                        this.module.if(
                            this.module.i32.ne(this.module.local.get(taskLocal, binaryen.i32), this.module.i32.const(0)),
                            this.module.return(this.module.i32.const(nextPc)),
                            this.module.block(null, [
                                cpuFallback,
                                this.module.local.set(pcIdx, this.module.i32.const(nextPc)),
                                this.module.br('machine_loop')
                            ], binaryen.none)
                        )
                    );

                    this.segments.push({
                        startPc: this.activeSegmentStartPc,
                        exprs: [...this.activeSegmentExprs]
                    });
                    this.activeSegmentExprs = [];
                    this.activeSegmentStartPc = nextPc;
                } else {
                    const expr = this._compileForRange(stmt);
                    if (expr !== null) this.activeSegmentExprs.push(expr);
                }

            } else if (stmt.type === 'ForRangeStatement' && (stmt.isParallelRequested || stmt.isParallel)) {
                const { parallelLoopId, contextIdx, startExpr, endExpr, instExprs } = this._emitParallelForSetup({
                    isParallel: true,
                    init: { name: stmt.id, value: stmt.start },
                    test: { operator: stmt.inclusive ? '<=' : '<', right: stmt.end },
                    body: stmt.body
                });
                const startLocal = this._addLocal(`$pfor_s_${parallelLoopId}`, binaryen.i32);
                const endLocal = this._addLocal(`$pfor_e_${parallelLoopId}`, binaryen.i32);
                const taskLocal = this._addLocal(`$pfor_t_${parallelLoopId}`, binaryen.i32);
                const nextPc = ++this.pcCounter;

                for (const e of instExprs) this.activeSegmentExprs.push(e);
                this.activeSegmentExprs.push(this.module.local.set(startLocal, startExpr));
                this.activeSegmentExprs.push(this.module.local.set(endLocal, endExpr));
                this.activeSegmentExprs.push(
                    this.module.local.set(taskLocal, this.module.call('horizon_rt.parallel_for_async', [
                        this.module.local.get(startLocal, binaryen.i32),
                        this.module.local.get(endLocal, binaryen.i32),
                        this.module.i32.const(parallelLoopId),
                        this.module.local.get(contextIdx, binaryen.i32)
                    ], binaryen.i32))
                );
                this.activeSegmentExprs.push(
                    this.module.if(
                        this.module.i32.ne(this.module.local.get(taskLocal, binaryen.i32), this.module.i32.const(0)),
                        this.module.return(this.module.i32.const(nextPc)),
                        this.module.block(null, [
                            this.module.call('horizon_rt.parallel_for', [
                                this.module.local.get(startLocal, binaryen.i32),
                                this.module.local.get(endLocal, binaryen.i32),
                                this.module.i32.const(parallelLoopId),
                                this.module.local.get(contextIdx, binaryen.i32)
                            ], binaryen.none),
                            this.module.local.set(pcIdx, this.module.i32.const(nextPc)),
                            this.module.br('machine_loop')
                        ], binaryen.none)
                    )
                );

                this.segments.push({
                    startPc: this.activeSegmentStartPc,
                    exprs: [...this.activeSegmentExprs]
                });
                this.activeSegmentExprs = [];
                this.activeSegmentStartPc = nextPc;

            } else if (stmt.type === 'NamedBlockDeclaration') {
                console.warn(`[WasmEmitter] Nested NamedBlockDeclaration inside behavior: ${stmt.name}`);
                
            } else {
                // Regular statement
                const expr = this._compileStatement(stmt);
                if (expr !== null) {
                    this.activeSegmentExprs.push(expr);
                }
            }
        }
    }

    _getUnitBehaviors(unitNode) {
        const leafBehaviors = [];
        const behaviors = unitNode.body.filter(e => e.type === 'BehaviorDeclaration');
        for (const b of behaviors) {
            if (b.behaviorType === 'parallel') {
                for (const child of b.body) {
                    if (child.type === 'NamedBlockDeclaration') {
                        leafBehaviors.push(child.name);
                    }
                }
            } else {
                leafBehaviors.push('main');
            }
        }
        const otherStmts = unitNode.body.filter(e =>
            e.type !== 'PropertyDeclaration' &&
            e.type !== 'ConstructorDeclaration' &&
            e.type !== 'MethodDeclaration' &&
            e.type !== 'BehaviorDeclaration' &&
            e.type !== 'VariableDeclaration' &&
            e.type !== 'InletDeclaration' &&
            e.type !== 'OutletDeclaration'
        );
        if (otherStmts.length > 0 && this._hasAsyncOrLoop(otherStmts)) {
            leafBehaviors.push('_body');
        }
        return leafBehaviors;
    }

    _hasAsyncOrLoop(stmts) {
        for (const s of (stmts || [])) {
            if (!s || typeof s !== 'object') continue;
            if (s.type === 'LoopStatement' || s.type === 'AwaitExpression') return true;
            if (Array.isArray(s.body) && this._hasAsyncOrLoop(s.body)) return true;
            if (Array.isArray(s.consequent) && this._hasAsyncOrLoop(s.consequent)) return true;
            if (Array.isArray(s.alternate) && this._hasAsyncOrLoop(s.alternate)) return true;
        }
        return false;
    }

    _compileStartBehaviors(unitNode) {
        const unitName = unitNode.name;
        const leafBehaviors = [...this._getUnitBehaviors(unitNode)];
        const otherStmts = unitNode.body.filter(e =>
            e.type !== 'PropertyDeclaration' &&
            e.type !== 'ConstructorDeclaration' &&
            e.type !== 'MethodDeclaration' &&
            e.type !== 'BehaviorDeclaration' &&
            e.type !== 'VariableDeclaration' &&
            e.type !== 'InletDeclaration' &&
            e.type !== 'OutletDeclaration'
        );

        if (leafBehaviors.length === 0 && otherStmts.length === 0) return;

        // If unit-level statements contain a loop or async (.=) outside any explicit `behavior {}`,
        // compile them as a cooperative coroutine (already pre-registered in _getUnitBehaviors).
        let syncInitStmts = otherStmts;
        if (otherStmts.length > 0 && this._hasAsyncOrLoop(otherStmts)) {
            this._compileBehavior(unitName, { body: otherStmts }, '_body');
            syncInitStmts = [];
        }

        const funcName = `${unitName}._start_behaviors`;

        this.currentLocals = new Map();
        this.localCounter = 0;
        this.localsList = [];
        this.currentMethodName = '_start_behaviors';
        this.currentUnitName = unitName;

        const thisIdx = this._addLocal('this', binaryen.i32);

        const exprs = [];

        // 1. Compile synchronous unit-level initialization statements (if any)
        for (const stmt of syncInitStmts) {
            const expr = this._compileStatement(stmt);
            if (expr !== null) exprs.push(expr);
        }

        // 2. Register behaviors
        for (const leafName of leafBehaviors) {
            const behaviorFuncName = `${unitName}.behavior_${leafName}`;
            // Add string constant for the behavior function name so we can pass its pointer
            const { offset, length } = this.memory.addStringConstant(behaviorFuncName);

            exprs.push(
                this.module.call('horizon_rt.register_behavior', [
                    this.module.local.get(thisIdx, binaryen.i32),
                    this.module.i32.const(offset),
                    this.module.i32.const(length)
                ], binaryen.none)
            );
        }

        this.module.addFunction(
            funcName,
            binaryen.createType([binaryen.i32]),
            binaryen.none,
            this.localsList.slice(1),
            this.module.block(null, exprs)
        );

        this.currentLocals = null;
        this.localsList = [];
        this.currentMethodName = null;
        this.currentUnitName = null;
    }

    _compileStringStore(offset, objExpr, strPtrExpr, strValNode) {
        let lengthExpr = null;
        if (strValNode && strValNode.type === 'StringLiteral') {
            const { length } = this.memory.addStringConstant(strValNode.value);
            lengthExpr = this.module.i32.const(length);
        } else {
            const tempLocalIdx = this._addLocal(`$str_store_ptr_${this._tempCounter++}`, binaryen.i32);
            const objLocalIdx = this._addLocal(`$str_obj_ptr_${this._tempCounter++}`, binaryen.i32);
            return this.module.block(null, [
                this.module.local.set(tempLocalIdx, strPtrExpr),
                this.module.local.set(objLocalIdx, objExpr),
                this.module.i32.store(offset, 4, this.module.local.get(objLocalIdx, binaryen.i32), this.module.local.get(tempLocalIdx, binaryen.i32)),
                this.module.i32.store(offset + 4, 4, this.module.local.get(objLocalIdx, binaryen.i32),
                    this.module.call('__horizon_str_len', [this.module.local.get(tempLocalIdx, binaryen.i32)], binaryen.i32)
                )
            ]);
        }

        const objLocalIdx = this._addLocal(`$str_obj_ptr_${this._tempCounter++}`, binaryen.i32);
        return this.module.block(null, [
            this.module.local.set(objLocalIdx, objExpr),
            this.module.i32.store(offset, 4, this.module.local.get(objLocalIdx, binaryen.i32), strPtrExpr),
            this.module.i32.store(offset + 4, 4, this.module.local.get(objLocalIdx, binaryen.i32), lengthExpr)
        ]);
    }

    _addStringLengthHelper() {
        const ptr = 0; // parameter index 0
        const count = 1; // local variable index 1

        const bodyBlock = this.module.block(null, [
            this.module.if(
                this.module.i32.eqz(this.module.local.get(ptr, binaryen.i32)),
                this.module.return(this.module.i32.const(0))
            ),
            this.module.loop('len_loop',
                this.module.block(null, [
                    this.module.if(
                        this.module.i32.eq(
                            this.module.i32.load8_u(0, 1,
                                this.module.i32.add(
                                    this.module.local.get(ptr, binaryen.i32),
                                    this.module.local.get(count, binaryen.i32)
                                )
                            ),
                            this.module.i32.const(0)
                        ),
                        this.module.return(this.module.local.get(count, binaryen.i32))
                    ),
                    this.module.local.set(count,
                        this.module.i32.add(
                            this.module.local.get(count, binaryen.i32),
                            this.module.i32.const(1)
                        )
                    ),
                    this.module.br('len_loop')
                ])
            )
        ]);

        this.module.addFunction(
            '__horizon_str_len',
            binaryen.createType([binaryen.i32]), // param: ptr
            binaryen.i32,                       // result: length (i32)
            [binaryen.i32],                      // local: count
            bodyBlock
        );
    }

    _storeField(offset, alignment, ptr, val) {
        const valType = binaryen.getExpressionType(val);
        if (valType === binaryen.f32) {
            return this.module.f32.store(offset, alignment, ptr, val);
        }
        if (valType === binaryen.f64) {
            return this.module.f64.store(offset, alignment, ptr, val);
        }
        if (valType === binaryen.i64) {
            return this.module.i64.store(offset, alignment, ptr, val);
        }
        return this.module.i32.store(offset, alignment, ptr, val);
    }

    _loadField(offset, alignment, ptr, fieldWasmType) {
        const wt = this._horizonTypeToBinaryen(fieldWasmType);
        if (wt === binaryen.f32) {
            return this.module.f32.load(offset, alignment, ptr);
        }
        if (wt === binaryen.f64) {
            return this.module.f64.load(offset, alignment, ptr);
        }
        if (wt === binaryen.i64) {
            return this.module.i64.load(offset, alignment, ptr);
        }
        return this.module.i32.load(offset, alignment, ptr);
    }

    _autoCast(val, targetType) {
        if (!val) return null;
        const currentType = binaryen.getExpressionType(val);
        if (currentType === targetType) return val;

        // If target is f32 and current is i32
        if (targetType === binaryen.f32 && currentType === binaryen.i32) {
            return this.module.f32.convert_s.i32(val);
        }
        // If target is f64 and current is i32
        if (targetType === binaryen.f64 && currentType === binaryen.i32) {
            return this.module.f64.convert_s.i32(val);
        }
        // If target is f32 and current is i64
        if (targetType === binaryen.f32 && currentType === binaryen.i64) {
            return this.module.f32.convert_s.i64(val);
        }
        // If target is f64 and current is i64
        if (targetType === binaryen.f64 && currentType === binaryen.i64) {
            return this.module.f64.convert_s.i64(val);
        }
        // If target is i32 and current is f32 (truncation)
        if (targetType === binaryen.i32 && currentType === binaryen.f32) {
            return this.module.i32.trunc_s.f32(val);
        }
        // If target is i32 and current is f64 (truncation)
        if (targetType === binaryen.i32 && currentType === binaryen.f64) {
            return this.module.i32.trunc_s.f64(val);
        }
        // If target is i64 and current is f32 (truncation)
        if (targetType === binaryen.i64 && currentType === binaryen.f32) {
            return this.module.i64.trunc_s.f32(val);
        }
        // If target is i64 and current is f64 (truncation)
        if (targetType === binaryen.i64 && currentType === binaryen.f64) {
            return this.module.i64.trunc_s.f64(val);
        }
        // If target is f64 and current is f32
        if (targetType === binaryen.f64 && currentType === binaryen.f32) {
            return this.module.f64.promote(val);
        }
        // If target is f32 and current is f64
        if (targetType === binaryen.f32 && currentType === binaryen.f64) {
            return this.module.f32.demote(val);
        }
        // If target is i64 and current is i32 (extend)
        if (targetType === binaryen.i64 && currentType === binaryen.i32) {
            return this.module.i64.extend_s(val);
        }
        // If target is i32 and current is i64 (wrap)
        if (targetType === binaryen.i32 && currentType === binaryen.i64) {
            return this.module.i32.wrap(val);
        }

        return val;
    }
}
