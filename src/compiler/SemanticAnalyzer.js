import { SemanticError } from './errors.js';
import * as ModuleRegistry from '../modules/registry.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const BUILTIN_EXCEPTION_TYPES = [
    'Exception', 'RuntimeException', 'ValueError', 'ValidationError', 'ParseError',
    'NetworkException', 'PermissionException', 'RpcTimeoutException',
    'BrokerUnavailableException', 'TargetOfflineException',
    'NullReferenceException', 'ArithmeticException', 'KilledException'
];

const NUMERIC_TYPES = new Set([
    'int8', 'int16', 'int32', 'int64',
    'uint8', 'uint16', 'uint32', 'uint64',
    'float32', 'float64', 'int', 'float',
    'fixed16', 'fixed32', 'fixed64'
]);

const NUMERIC_LIST_METHODS = new Set([
    'sum', 'product', 'min', 'max', 'argmin', 'argmax',
    'mean', 'median', 'quantile', 'variance', 'std',
    'cumsum', 'dot', 'norm', 'normalized',
    'scale', 'addScalar', 'clamp', 'abs'
]);

const FUNCTIONAL_LIST_METHODS = new Set(['filter', 'map', 'fold', 'reduce']);

const LIST_BUILTIN_METHODS = new Set([
    'length', 'size', 'append', 'push', 'pop', 'clear', 'empty',
    'push_back', 'reserve', 'resize', 'clone', 'contains', 'indexOf',
    'free', 'isAlive',
    ...NUMERIC_LIST_METHODS,
    ...FUNCTIONAL_LIST_METHODS
]);

const BUFFER_BUILTIN_METHODS = new Set([
    'length', 'size', 'byteLength', 'dim',
    'free', 'isAlive', 'isGpu', 'fill',
    'toDevice', 'fromDevice'
]);

const SHARED_BUILTIN_METHODS = new Set([
    'get', 'refCount', 'free', 'isAlive'
]);

const STRING_BUILTIN_METHODS = new Map([
    ['parseInt8', 'int8'], ['parseInt16', 'int16'], ['parseInt32', 'int32'], ['parseInt64', 'int64'],
    ['parseUint8', 'uint8'], ['parseUint16', 'uint16'], ['parseUint32', 'uint32'], ['parseUint64', 'uint64'],
    ['parseFloat32', 'float32'], ['parseFloat64', 'float64'],
    ['parseBool', 'bool'],
    ['trim', 'string'], ['toLower', 'string'], ['toUpper', 'string'],
]);

const GPU_SCALAR_TYPES = new Set(['int32', 'uint32', 'int64', 'float32', 'float64', 'bool', 'int', 'float']);
const GPU_MATH_FUNCS = new Set(['sin', 'cos', 'sqrt', 'abs', 'pow', 'exp', 'floor', 'ceil', 'min', 'max']);
const GPU_MATH_CONSTS = new Set(['PI', 'pi', 'E', 'e']);

class SemanticAnalyzer {
    constructor() {
        this.functions = new Map();
        this.gpuFunctions = new Map();
        this.units = new Map();
        this.classes = new Map();
        this.interfaces = new Map();
        this.structs = new Map();
        this.fileScopes = new Map();
        this.sources = new Map();
        this.currentReturnType = null;
        this.hzFileNamespaces = new Map();
        this.hzFileNamespacesByFile = new Map();
    }

    _splitTopLevel(str, sepChar = ',') {
        const parts = [];
        let cur = '';
        let depth = 0;
        for (let i = 0; i < str.length; i++) {
            const ch = str[i];
            if (ch === '<' || ch === '[' || ch === '{' || ch === '(') depth++;
            else if (ch === '>' || ch === ']' || ch === '}' || ch === ')') depth--;
            if (ch === sepChar && depth === 0) {
                parts.push(cur.trim());
                cur = '';
            } else {
                cur += ch;
            }
        }
        if (cur.trim().length > 0) parts.push(cur.trim());
        return parts;
    }

    _stripGenericArgs(typeStr) {
        if (!typeStr || typeof typeStr !== 'string') return typeStr;
        const idx = typeStr.indexOf('<');
        if (idx === -1) return typeStr.trim();
        return typeStr.slice(0, idx).trim();
    }

    _extractGenericArgs(typeStr) {
        if (!typeStr || typeof typeStr !== 'string') return [];
        const open = typeStr.indexOf('<');
        const close = typeStr.lastIndexOf('>');
        if (open === -1 || close === -1 || close <= open) return [];
        return this._splitTopLevel(typeStr.slice(open + 1, close), ',');
    }

    _satisfiesGenericBound(actualType, boundType) {
        if (!actualType || !boundType || actualType === 'auto' || boundType === 'auto') return true;
        const actual = this._stripGenericArgs(actualType);
        const bound = this._stripGenericArgs(boundType);
        if (actual === bound) return true;
        if (bound === 'Numeric') {
            return ['int8', 'int16', 'int32', 'int64', 'uint8', 'uint16', 'uint32', 'uint64', 'float32', 'float64', 'fixed16', 'fixed32', 'fixed64', 'int', 'float'].includes(actual);
        }
        // Walk class/unit inheritance & interface baseTypes transitively
        const visited = new Set();
        const queue = [actual];
        while (queue.length > 0) {
            const cur = queue.shift();
            if (!cur || visited.has(cur)) continue;
            visited.add(cur);
            if (cur === bound) return true;
            const entry = this.classes.get(cur) || this.units.get(cur);
            const decl = entry?.node || entry;
            for (const b of decl?.baseTypes || []) {
                queue.push(this._stripGenericArgs(b));
            }
        }
        return false;
    }

    _checkGenericBounds(decl, typeArgs, node, ctx) {
        if (!decl || !decl.genericBounds || !decl.genericParams) return;
        const gParams = decl.genericParams;
        for (let i = 0; i < gParams.length; i++) {
            const pName = gParams[i];
            const bound = decl.genericBounds[pName];
            const actual = typeArgs?.[i];
            if (bound && actual && !ctx?.genericParams?.includes(actual) && !this._satisfiesGenericBound(actual, bound)) {
                this.error(`Type argument '${actual}' does not satisfy generic bound '${pName}: ${bound}' on '${decl.name}'`, node, ctx);
            }
        }
    }

    _inferGenericTypeArgs(gParams, params, argTypes) {
        const inferred = new Map();
        const unify = (pType, aType) => {
            if (!pType || !aType || typeof pType !== 'string' || typeof aType !== 'string') return;
            const pt = pType.trim();
            const at = aType.trim();
            if (gParams.includes(pt)) {
                if (!inferred.has(pt)) inferred.set(pt, at);
                return;
            }
            if (pt.startsWith('[') && pt.endsWith(']') && at.startsWith('[') && at.endsWith(']')) {
                unify(pt.slice(1, -1), at.slice(1, -1));
            } else if (pt.startsWith('Buffer<') && pt.endsWith('>') && at.startsWith('Buffer<') && at.endsWith('>')) {
                unify(pt.slice(7, -1), at.slice(7, -1));
            } else if (pt.startsWith('Shared<') && pt.endsWith('>') && at.startsWith('Shared<') && at.endsWith('>')) {
                unify(pt.slice(7, -1), at.slice(7, -1));
            } else if (pt.startsWith('inlet ') && at.startsWith('inlet ')) {
                unify(pt.slice(6), at.slice(6));
            } else if (pt.startsWith('outlet ') && at.startsWith('outlet ')) {
                unify(pt.slice(7), at.slice(7));
            }
        };
        for (let i = 0; i < Math.min(params.length, argTypes.length); i++) {
            unify(params[i]?.varType || params[i]?.type, argTypes[i]);
        }
        return gParams.map(p => inferred.get(p) || null);
    }

    _substituteGenerics(typeStr, genericParams = [], genericArgs = []) {
        if (!typeStr || typeof typeStr !== 'string' || genericParams.length === 0 || genericArgs.length === 0) {
            return typeStr;
        }
        let result = typeStr;
        for (let i = 0; i < Math.min(genericParams.length, genericArgs.length); i++) {
            const param = genericParams[i];
            const arg = genericArgs[i];
            const re = new RegExp(`\\b${param}\\b`, 'g');
            result = result.replace(re, arg);
        }
        return result;
    }

    getSymbolType(name, lexicalScope) {
        let curr = lexicalScope;
        while (curr) {
            if (curr.types && curr.types.has(name)) return curr.types.get(name);
            if (curr.symbols && curr.symbols.has(name)) return 'auto';
            curr = curr.parent;
        }
        return null;
    }

    findUnitOrClassMember(typeName, memberName) {
        const baseName = this._stripGenericArgs(typeName);
        const genericArgs = this._extractGenericArgs(typeName);
        const entry = this.units.get(baseName) || this.classes.get(baseName);
        if (!entry) return null;
        const decl = entry.node || entry;
        const prop = decl.body.find(e => e.name === memberName);
        if (prop) {
            const subType = this._substituteGenerics(prop.varType || prop.returnType, decl.genericParams || [], genericArgs);
            return { ...prop, resolvedType: subType };
        }
        if (decl.baseTypes) {
            for (const base of decl.baseTypes) {
                const baseProp = this.findUnitOrClassMember(base, memberName);
                if (baseProp) return baseProp;
            }
        }
        return null;
    }

    _findDefaultPortInfo(unitType, kind) {
        if (!unitType || typeof unitType !== 'string') return { port: null, ambiguous: false, ports: [] };
        if (unitType.startsWith('inlet ') || unitType.startsWith('outlet ') ||
            unitType.startsWith('[inlet ') || unitType.startsWith('[outlet ')) {
            return { port: null, ambiguous: false, ports: [] };
        }
        const base = this._stripGenericArgs(unitType);
        const preferredName = kind === 'outlet' ? 'output' : 'input';
        const prefix = kind === 'outlet' ? 'outlet ' : 'inlet ';
        const listPrefix = kind === 'outlet' ? '[outlet ' : '[inlet ';
        const declKind = kind === 'outlet' ? 'OutletDeclaration' : 'InletDeclaration';

        if (this.units.has(base)) {
            const ports = [];
            const collectPorts = (uName, visited = new Set()) => {
                if (visited.has(uName)) return;
                visited.add(uName);
                const entry = this.units.get(uName);
                const decl = entry?.node || entry;
                if (!decl) return;
                for (const m of decl.body || []) {
                    const vt = typeof m.varType === 'string' ? m.varType.trim() : '';
                    const isMatch = m.type === declKind ||
                        (m.type === 'VariableDeclaration' && (vt.startsWith(prefix) || vt.startsWith(listPrefix)));
                    if (isMatch && m.name && !ports.includes(m.name)) {
                        ports.push(m.name);
                    }
                }
                for (const b of decl.baseTypes || []) {
                    const bName = this._stripGenericArgs(b);
                    if (this.units.has(bName)) collectPorts(bName, visited);
                }
            };
            collectPorts(base);
            if (ports.includes(preferredName)) return { port: preferredName, ambiguous: false, ports };
            if (ports.length === 1) return { port: ports[0], ambiguous: false, ports };
            if (ports.length > 1) return { port: null, ambiguous: true, ports };
            return { port: null, ambiguous: false, ports: [] };
        }

        const lookupName = base.includes('.') ? base.split('.').pop() : base;
        let targetMod = null;
        if (base.includes('.')) {
            const modName = base.split('.').slice(0, -1).join('.');
            targetMod = ModuleRegistry.getModule(modName);
        }
        const modsToCheck = targetMod ? [targetMod] : ModuleRegistry.allModules();
        for (const systemMod of modsToCheck) {
            const sym = systemMod.symbols?.[base] || systemMod.symbols?.[lookupName];
            if (!sym || sym.type !== 'Unit') continue;
            const portMap = kind === 'outlet' ? sym.outlets : sym.inlets;
            if (!portMap) continue;
            const keys = Object.keys(portMap);
            if (keys.includes(preferredName)) return { port: preferredName, ambiguous: false, ports: keys };
            if (keys.length === 1) return { port: keys[0], ambiguous: false, ports: keys };
            if (keys.length > 1) return { port: null, ambiguous: true, ports: keys };
        }
        return { port: null, ambiguous: false, ports: [] };
    }

    _findDefaultPort(unitType, kind) {
        return this._findDefaultPortInfo(unitType, kind).port;
    }

    _getHzNamespaceFile(alias, ctx) {
        if (!alias) return null;
        if (ctx?.lexicalScope) {
            const symType = this.getSymbolType(alias, ctx.lexicalScope);
            if (symType && symType !== 'auto' && symType !== 'HzModuleNamespace') {
                return null;
            }
        }
        const byFile = ctx?.sourceFile ? this.hzFileNamespacesByFile.get(ctx.sourceFile) : null;
        if (byFile && byFile.has(alias)) {
            return byFile.get(alias);
        }
        const fileScope = ctx?.sourceFile ? this.fileScopes.get(ctx.sourceFile) : null;
        if ((!fileScope || fileScope.has(alias)) && this.hzFileNamespaces.has(alias)) {
            return this.hzFileNamespaces.get(alias);
        }
        return null;
    }

    _findHzNamespaceSymbol(filePath, memberName) {
        if (!memberName) return null;
        const baseMember = this._stripGenericArgs(memberName);
        const matchesFile = (decl) => !filePath || !decl?._sourceFile || decl._sourceFile === filePath;
        const fn = this.functions.get(baseMember);
        if (fn && matchesFile(fn)) return { kind: 'function', decl: fn };
        const cls = this.classes.get(baseMember);
        if (cls && matchesFile(cls)) return { kind: 'class', decl: cls };
        const unitEntry = this.units.get(baseMember);
        if (unitEntry && matchesFile(unitEntry.node || unitEntry)) {
            return { kind: 'unit', decl: unitEntry.node || unitEntry };
        }
        const st = this.structs.get(baseMember);
        if (st && matchesFile(st)) return { kind: 'struct', decl: st };
        return null;
    }

    _resolveElementMember(elemType, memberName, ctx) {
        if (!elemType || typeof elemType !== 'string') return null;
        if (elemType.startsWith('Future<') && elemType.endsWith('>')) {
            if (memberName === 'cancel') return { exists: true, isMethod: true, returnType: 'void', params: [] };
            if (memberName === 'isDone' || memberName === 'isCancelled') return { exists: true, isMethod: true, returnType: 'bool', params: [] };
            return null;
        }
        const base = this._stripGenericArgs(elemType);
        const genericArgs = this._extractGenericArgs(elemType);

        if (this.structs.has(base)) {
            const structDecl = this.structs.get(base);
            const props = structDecl.members || structDecl.properties || [];
            const prop = props.find(m => m.name === memberName);
            if (prop) {
                const returnType = this._substituteGenerics(
                    prop.varType || prop.type || 'auto',
                    structDecl.genericParams || [],
                    genericArgs
                );
                return { exists: true, isMethod: false, returnType };
            }
            return null;
        }

        if (this.units.has(base) || this.classes.has(base)) {
            const m = this.findUnitOrClassMember(elemType, memberName);
            if (m) {
                if (m.type === 'MethodDeclaration') {
                    const entry = this.units.get(base) || this.classes.get(base);
                    const decl = entry?.node || entry;
                    const gParams = decl?.genericParams || [];
                    const params = (m.parameters || []).map(p => ({
                        ...p,
                        varType: this._substituteGenerics(p.varType, gParams, genericArgs)
                    }));
                    const rt = m.resolvedType || m.returnType || 'void';
                    const returnType = m.isAsync && !rt.startsWith('Future<') ? `Future<${rt}>` : rt;
                    return { exists: true, isMethod: true, returnType, params };
                }
                return {
                    exists: true,
                    isMethod: false,
                    returnType: m.resolvedType || m.varType || 'auto'
                };
            }
            if (this.units.has(base)) {
                if (memberName === 'uuid') return { exists: true, isMethod: false, returnType: 'string' };
                if (memberName === 'kill' || memberName === 'waitUntilKilled') {
                    return { exists: true, isMethod: true, returnType: 'void', params: [] };
                }
                if (memberName === 'getType') {
                    return { exists: true, isMethod: true, returnType: 'string', params: [] };
                }
                if (memberName === 'isAlive') {
                    return { exists: true, isMethod: true, returnType: 'bool', params: [] };
                }
            } else if (memberName === 'getType') {
                return { exists: true, isMethod: true, returnType: 'string', params: [] };
            } else if (memberName === 'isAlive') {
                return { exists: true, isMethod: true, returnType: 'bool', params: [] };
            }
            return null;
        }

        const lookupName = base.includes('.') ? base.split('.').pop() : base;
        let targetMod = null;
        if (base.includes('.')) {
            const modName = base.split('.').slice(0, -1).join('.');
            targetMod = ModuleRegistry.getModule(modName);
        }
        const modsToCheck = targetMod ? [targetMod] : ModuleRegistry.allModules();
        const snake = memberName.replace(/([A-Z])/g, '_$1').toLowerCase();
        const camel = memberName.replace(/_([a-z])/g, g => g[1].toUpperCase());

        for (const systemMod of modsToCheck) {
            const sym = systemMod.symbols?.[base] || systemMod.symbols?.[lookupName];
            if (!sym || (sym.type !== 'Struct' && sym.type !== 'Unit' && sym.type !== 'Class')) continue;

            const prop = sym.properties?.[memberName] || sym.properties?.[snake] || sym.properties?.[camel];
            if (prop) {
                return { exists: true, isMethod: false, returnType: prop.type || 'auto' };
            }

            const outlet = sym.outlets?.[memberName] || sym.outlets?.[snake] || sym.outlets?.[camel];
            if (outlet) {
                return { exists: true, isMethod: false, returnType: outlet.type || 'auto' };
            }

            const inlet = sym.inlets?.[memberName] || sym.inlets?.[snake] || sym.inlets?.[camel];
            if (inlet) {
                return { exists: true, isMethod: false, returnType: inlet.type || 'auto' };
            }

            const method = sym.methods?.[memberName] || sym.methods?.[snake] || sym.methods?.[camel];
            if (method) {
                let returnType = 'void';
                if (method.returnType) {
                    returnType = method.returnType;
                } else if (method.signature && method.signature.includes('->')) {
                    const idx = method.signature.lastIndexOf('->');
                    returnType = method.signature.slice(idx + 2).trim();
                }
                return {
                    exists: true,
                    isMethod: true,
                    returnType,
                    params: method.parameters
                };
            }
        }

        return null;
    }

    _trySliceBroadcastMember(memberNode, ctx) {
        if (!memberNode || memberNode.type !== 'MemberAccess') return null;
        if (LIST_BUILTIN_METHODS.has(memberNode.member)) return null;

        const isSliceObj = memberNode.object?.type === 'SliceExpression' ||
            (memberNode.object?.type === 'FunctionCall' && memberNode.object._sliceBroadcast === true);
        if (!isSliceObj) return null;

        const objType = this.resolveType(memberNode.object, ctx);
        let elemType = null;
        if (objType && typeof objType === 'string') {
            if (objType.startsWith('[') && objType.endsWith(']')) {
                elemType = objType.slice(1, -1).trim();
            } else {
                elemType = this._getBufferElemType(objType);
            }
        }
        if (!elemType) return null;

        const info = this._resolveElementMember(elemType, memberNode.member, ctx);
        if (!info) return null;

        memberNode._sliceBroadcast = true;
        memberNode._sliceElemType = elemType;
        memberNode._sliceMemberInfo = info;
        return { elemType, info };
    }

    _getBufferElemType(typeStr) {
        if (!typeStr || typeof typeStr !== 'string') return null;
        const t = typeStr.trim();
        if (t === 'Bytes') return 'uint8';
        if (t === 'Buffer') return 'auto';
        if (t.startsWith('Buffer<') && t.endsWith('>')) {
            const inner = t.slice(7, -1).trim();
            return inner === 'byte' ? 'uint8' : inner;
        }
        return null;
    }

    _resolveBufferMethodReturnType(elemType, methodName, callNode) {
        if (methodName === 'length' || methodName === 'size' || methodName === 'byteLength' || methodName === 'dim') {
            return 'int32';
        }
        if (methodName === 'free' || methodName === 'fill') {
            return 'void';
        }
        if (methodName === 'isAlive' || methodName === 'isGpu') {
            return 'bool';
        }
        if (methodName === 'toDevice' || methodName === 'fromDevice') {
            const args = callNode?.args || callNode?.arguments || [];
            return args.length >= 1 ? 'Future<void>' : `Future<Buffer<${elemType}>>`;
        }
        return null;
    }

    _getSharedInnerType(typeStr) {
        if (!typeStr || typeof typeStr !== 'string') return null;
        const t = typeStr.trim();
        if (t === 'Shared') return 'auto';
        if (t.startsWith('Shared<') && t.endsWith('>')) {
            return t.slice(7, -1).trim();
        }
        return null;
    }

    _resolveSharedMethodReturnType(innerType, methodName) {
        if (methodName === 'get') return innerType;
        if (methodName === 'refCount') return 'int32';
        if (methodName === 'free') return 'void';
        if (methodName === 'isAlive') return 'bool';
        return null;
    }

    _resolveListMethodReturnType(elemType, methodName, callNode, ctx) {
        if (methodName === 'free') {
            return 'void';
        }
        if (methodName === 'isAlive') {
            return 'bool';
        }
        if (methodName === 'filter') {
            return `[${elemType}]`;
        }
        if (methodName === 'map') {
            const rawArg = (callNode?.args || callNode?.arguments)?.[0];
            const arg = rawArg?.value ?? rawArg;
            if (arg?.type === 'LambdaExpression' && arg.returnType) {
                return `[${arg.returnType}]`;
            }
            if (arg?.type === 'Identifier') {
                const fn = this.functions.get(arg.name);
                if (fn) {
                    return `[${fn.returnType || 'auto'}]`;
                }
            }
            return elemType ? `[${elemType}]` : 'auto';
        }
        if (methodName === 'fold') {
            const rawInit = (callNode?.args || callNode?.arguments)?.[0];
            const initExpr = rawInit?.value ?? rawInit;
            return (initExpr && this.resolveType(initExpr, ctx)) || elemType || 'auto';
        }
        if (methodName === 'reduce') {
            const args = callNode?.args || callNode?.arguments || [];
            if (args.length >= 2) {
                const initExpr = args[0]?.value ?? args[0];
                return (initExpr && this.resolveType(initExpr, ctx)) || elemType || 'auto';
            }
            return elemType || 'auto';
        }
        if (methodName === 'indexOf') {
            return 'int32';
        }
        if (methodName === 'contains') {
            return 'bool';
        }
        if (methodName === 'sum' || methodName === 'product' || methodName === 'min' || methodName === 'max') {
            return elemType;
        }
        if (methodName === 'argmin' || methodName === 'argmax') {
            return 'int32';
        }
        if (
            methodName === 'mean' || methodName === 'median' || methodName === 'quantile' ||
            methodName === 'variance' || methodName === 'std' || methodName === 'dot' || methodName === 'norm'
        ) {
            return 'float64';
        }
        if (methodName === 'normalized') {
            return '[float64]';
        }
        if (
            methodName === 'cumsum' || methodName === 'scale' || methodName === 'addScalar' ||
            methodName === 'clamp' || methodName === 'abs'
        ) {
            return `[${elemType}]`;
        }
        return null;
    }

    isValidType(typeStr, ctx) {
        if (!typeStr) return false;
        if (typeof typeStr !== 'string') return true;

        const str = typeStr.trim();
        if (str === 'auto' || str === 'void') return true;

        const primitives = [
            'int8', 'int16', 'int32', 'int64', 'int',
            'uint8', 'uint16', 'uint32', 'uint64', 'byte',
            'float32', 'float64', 'float', 'fixed16', 'fixed32', 'fixed64', 'complex32', 'complex64',
            'quat32', 'quat64', 'string', 'String', 'bool', 'Bool', 'char',
            'BaseUnit', 'Type', 'State', 'Buffer', 'Bytes', 'Shared'
        ];
        if (primitives.includes(str) || BUILTIN_EXCEPTION_TYPES.includes(str)) return true;

        if (str.startsWith('Future<') && str.endsWith('>')) {
            return this.isValidType(str.slice(7, -1), ctx);
        }
        if (str.startsWith('Buffer<') && str.endsWith('>')) {
            return this.isValidType(str.slice(7, -1), ctx);
        }
        if (str.startsWith('Shared<') && str.endsWith('>')) {
            return this.isValidType(str.slice(7, -1), ctx);
        }

        if (str.startsWith('[') && str.endsWith(']')) {
            return this.isValidType(str.slice(1, -1), ctx);
        }

        if (str.startsWith('{') && str.endsWith('}')) {
            const inner = str.slice(1, -1);
            let parts = this._splitTopLevel(inner, ':');
            if (parts.length !== 2) parts = this._splitTopLevel(inner, ',');
            if (parts.length === 2) {
                return this.isValidType(parts[0], ctx) && this.isValidType(parts[1], ctx);
            }
            return false;
        }

        if (str.startsWith('inlet ')) return this.isValidType(str.slice(6), ctx);
        if (str.startsWith('outlet ')) return this.isValidType(str.slice(7), ctx);
        if (str.startsWith('function')) return true;

        if (str.includes('<') && str.endsWith('>')) {
            const base = this._stripGenericArgs(str);
            if (!this.isValidType(base, ctx)) return false;
            const params = this._extractGenericArgs(str);
            return params.every(p => this.isValidType(p, ctx));
        }

        if (this.units.has(str)) return true;
        if (this.classes.has(str)) return true;
        if (this.structs.has(str)) return true;
        if (this.interfaces.has(str)) return true;

        const fileScope = ctx?.sourceFile ? this.fileScopes.get(ctx.sourceFile) : null;
        for (const mod of ModuleRegistry.allModules()) {
            const sym = mod.symbols[str];
            if (sym && (sym.type === 'Struct' || sym.type === 'Unit' || sym.type === 'Class')) {
                if (!fileScope || fileScope.has(str) || fileScope.has(mod.name) || (mod.aliases && mod.aliases.some(a => fileScope.has(a)))) {
                    return true;
                }
            }
            if (mod.name === str || (mod.aliases && mod.aliases.includes(str))) {
                if (!fileScope || fileScope.has(str) || fileScope.has(mod.name)) {
                    return true;
                }
            }
        }

        if (str.includes('.')) {
            const parts = str.split('.');
            const modName = parts.slice(0, -1).join('.');
            const memberName = parts[parts.length - 1];
            const nsFile = this._getHzNamespaceFile(modName, ctx);
            if (nsFile) {
                const sym = this._findHzNamespaceSymbol(nsFile, memberName);
                if (sym && (sym.kind === 'Struct' || sym.kind === 'struct' || sym.kind === 'class' || sym.kind === 'unit')) {
                    return true;
                }
            }
            const mod = ModuleRegistry.getModule(modName);
            if (mod && mod.symbols[memberName]) {
                const symType = mod.symbols[memberName].type;
                if (symType === 'Struct' || symType === 'Unit' || symType === 'Class') {
                    if (!fileScope || fileScope.has(modName) || fileScope.has(mod.name) || fileScope.has(memberName)) {
                        return true;
                    }
                }
            }
        }

        if (ctx?.genericParams && ctx.genericParams.includes(str)) {
            return true;
        }
        if (ctx?.unitName) {
            const entry = this.units.get(ctx.unitName) || this.classes.get(ctx.unitName);
            const decl = entry?.node || entry;
            if (decl && decl.genericParams && decl.genericParams.includes(str)) {
                return true;
            }
        }

        return false;
    }

    _isClassOrUnitType(typeStr, objNode, ctx) {
        if (objNode?.type === 'ThisExpression') return true;
        if (!typeStr || typeof typeStr !== 'string') return false;
        const base = this._stripGenericArgs(typeStr);
        if (base === 'BaseUnit' || this.classes.has(base) || this.units.has(base)) {
            return true;
        }
        if (base.includes('.')) {
            const parts = base.split('.');
            const modName = parts.slice(0, -1).join('.');
            const memberName = parts[parts.length - 1];
            const nsFile = this._getHzNamespaceFile(modName, ctx);
            if (nsFile) {
                const sym = this._findHzNamespaceSymbol(nsFile, memberName);
                if (sym && (sym.kind === 'class' || sym.kind === 'unit')) return true;
            }
            const mod = ModuleRegistry.getModule(modName);
            const modSym = mod?.symbols?.[memberName];
            if (modSym && (modSym.type === 'Unit' || modSym.type === 'Class')) return true;
        }
        for (const systemMod of ModuleRegistry.allModules()) {
            const sym = systemMod.symbols?.[base];
            if (sym && (sym.type === 'Unit' || sym.type === 'Class')) return true;
        }
        return false;
    }

    _suggestImportHint(name) {
        if (!name || typeof name !== 'string') return '';
        const clean = this._stripGenericArgs(name.replace(/^\[|\]$/g, ''));
        for (const mod of ModuleRegistry.allModules()) {
            if (mod.symbols && mod.symbols[clean]) {
                return `. Did you forget 'from ${mod.name} import ${clean}'?`;
            }
            if (mod.aliases && mod.aliases.includes(clean)) {
                const parent = mod.name.includes('.') ? mod.name.slice(0, mod.name.lastIndexOf('.')) : null;
                return parent
                    ? `. Did you forget 'from ${parent} import ${clean}'?`
                    : `. Did you forget 'import ${clean}'?`;
            }
        }
        return '';
    }

    resolveType(node, ctx) {
        if (!node) return null;
        if (node.type === 'IntegerLiteral') return 'int32';
        if (node.type === 'FloatLiteral') return 'float32';
        if (node.type === 'StringLiteral' || node.type === 'InterpolatedStringLiteral') return 'string';
        if (node.type === 'CharacterLiteral') return 'char';
        if (node.type === 'BooleanLiteral') return 'bool';
        if (node.type === 'VoidLiteral') return 'void';
        if (node.type === 'NullLiteral') return 'null';
        if (node.type === 'AggregateLiteral') return node._coercedType || 'auto';
        if (node.type === 'DictLiteral' && node._coercedType) return node._coercedType;
        if (node.type === 'ListAllocExpression') return `[${node.elementType}]`;
        if (node.type === 'BufferAllocExpression') return `Buffer<${node.elementType}>`;
        if (node.type === 'MoveExpression') return this.resolveType(node.expression, ctx);
        if (node.type === 'CastExpression') return node.targetType;
        if (node.type === 'ListLiteral' && node.elements?.length > 0) {
            const elemT = this.resolveType(node.elements[0], ctx);
            if (elemT) return `[${elemT}]`;
        }
        if (node.type === 'SliceExpression') return this.resolveType(node.object, ctx);
        if (node.type === 'CatchFallbackExpression') {
            return this.resolveType(node.fallbackExpr, ctx) || this.resolveType(node.tryExpr, ctx);
        }
        if (node.type === 'TernaryExpression') {
            return this.resolveType(node.consequent, ctx) || this.resolveType(node.alternate, ctx);
        }
        if (node.type === 'MatchExpression') {
            return node._resolvedType || 'void';
        }
        if (node.type === 'FunctionCall' && node._resolvedReturnType) {
            return node._resolvedReturnType;
        }
        if (node.type === 'IndexAccess') {
            const objType = this.resolveType(node.object, ctx);
            const bufElem = this._getBufferElemType(objType);
            if (bufElem !== null) {
                return bufElem;
            }
            if (objType && objType.startsWith('[') && objType.endsWith(']')) {
                return objType.slice(1, -1);
            }
            if (objType && objType.startsWith('{') && objType.endsWith('}')) {
                const inner = objType.slice(1, -1);
                let parts = this._splitTopLevel(inner, ':');
                if (parts.length !== 2) parts = this._splitTopLevel(inner, ',');
                if (parts.length === 2) return parts[1];
            }
            // Handle multi-dimensional nested IndexAccess on Buffer<T>: buf[y, x] -> IndexAccess(IndexAccess(buf, y), x)
            if (node.object?.type === 'IndexAccess') {
                let cur = node.object;
                while (cur && cur.type === 'IndexAccess') {
                    const curBufElem = this._getBufferElemType(this.resolveType(cur, ctx));
                    if (curBufElem !== null) return curBufElem;
                    cur = cur.object;
                }
                if (cur) {
                    const rootBufElem = this._getBufferElemType(this.resolveType(cur, ctx));
                    if (rootBufElem !== null) return rootBufElem;
                }
            }
            if (objType && objType !== 'string' && objType !== 'String' && objType !== 'Matrix') {
                let lookupType = objType;
                let base = this._stripGenericArgs(lookupType);
                if (base.includes('.')) {
                    const nsPrefix = base.split('.')[0];
                    if (this._getHzNamespaceFile(nsPrefix, ctx)) {
                        lookupType = lookupType.slice(nsPrefix.length + 1);
                        base = this._stripGenericArgs(lookupType);
                    }
                }
                if (this.classes.has(base) || this.units.has(base)) {
                    const getMember = this.findUnitOrClassMember(lookupType, 'get');
                    if (getMember && getMember.type === 'MethodDeclaration') {
                        node._customIndexMethod = 'get';
                        const sizeMember = this.findUnitOrClassMember(lookupType, 'size');
                        if (sizeMember && sizeMember.type === 'MethodDeclaration') {
                            node._customSizeMethod = 'size';
                        } else {
                            const lenMember = this.findUnitOrClassMember(lookupType, 'length');
                            if (lenMember && lenMember.type === 'MethodDeclaration') {
                                node._customSizeMethod = 'length';
                            }
                        }
                        const rt = getMember.resolvedType || getMember.returnType || 'auto';
                        const retType = getMember.isAsync && !rt.startsWith('Future<') ? `Future<${rt}>` : rt;
                        node._customIndexReturnType = retType;
                        return retType;
                    }
                }
            }
            return null;
        }
        if (node.type === 'Identifier') {
            if (node.name === 'this') return ctx.unitName;
            const t = this.getSymbolType(node.name, ctx.lexicalScope);
            if (t && t !== 'auto') return t;
            if (this.units.has(node.name)) return node.name;
            if (this.classes.has(node.name)) return node.name;
            if (this.structs.has(node.name)) return node.name;
            if (this.functions.has(node.name)) return 'function';
            if (ModuleRegistry.getModule(node.name)) {
                return ModuleRegistry.getModule(node.name).name;
            }
            if (t === 'auto') return 'auto';
            return null;
        }
        if (node.type === 'MemberAccess') {
            if (node._sliceBroadcast) {
                return node._sliceMemberInfo?.isMethod ? 'function' : `[${node._sliceMemberInfo?.returnType || 'auto'}]`;
            }
            if (node.object?.type === 'Identifier') {
                const nsFile = this._getHzNamespaceFile(node.object.name, ctx);
                if (nsFile) {
                    node._isHzNamespaceAccess = true;
                    const sym = this._findHzNamespaceSymbol(nsFile, node.member);
                    if (sym) {
                        return sym.kind === 'function' ? 'function' : node.member;
                    }
                    return null;
                }
            }
            const objType = this.resolveType(node.object, ctx);
            if ((node.member === 'getChildren' || node.member === 'getOffspring') &&
                this._isClassOrUnitType(objType, node.object, ctx)) {
                return 'function';
            }
            if (!objType) return null;

            if ((objType === 'string' || objType === 'String') && STRING_BUILTIN_METHODS.has(node.member)) {
                return 'function';
            }

            if (objType.startsWith('[') && objType.endsWith(']')) {
                if (node.member === 'length') return 'int32';
                if (LIST_BUILTIN_METHODS.has(node.member)) return 'function';
            }

            const bufElemType = this._getBufferElemType(objType);
            if (bufElemType !== null) {
                if (node.member === 'length') return 'int32';
                if (BUFFER_BUILTIN_METHODS.has(node.member)) return 'function';
            }

            const sharedInnerType = this._getSharedInnerType(objType);
            if (sharedInnerType !== null && SHARED_BUILTIN_METHODS.has(node.member)) {
                return 'function';
            }

            if (objType.startsWith('inlet ')) {
                if (
                    node.member === 'next' ||
                    node.member === 'pending' ||
                    node.member === 'close' ||
                    node.member === 'isOpen' ||
                    node.member === 'onUpdate'
                ) {
                    return 'function';
                }
            }
            if (objType.startsWith('outlet ') && node.member === 'onUpdate') {
                return 'function';
            }

            const mod = ModuleRegistry.getModule(objType);
            if (mod) {
                const sym = mod.symbols[node.member];
                if (sym) {
                    if (sym.type === 'Namespace') return node.member;
                    if (sym.type && sym.type !== 'function') return sym.type;
                    if (sym.kind === 'function' || sym.type === 'function') return 'function';
                    return 'auto';
                }
                const nestedPath = `${mod.name}.${node.member}`;
                if (ModuleRegistry.getModule(nestedPath)) return nestedPath;
            }

            const baseObjType = this._stripGenericArgs(objType);
            const genericArgs = this._extractGenericArgs(objType);

            if (this.structs.has(baseObjType)) {
                const structDecl = this.structs.get(baseObjType);
                const props = structDecl.members || structDecl.properties || [];
                const prop = props.find(m => m.name === node.member);
                if (prop) {
                    return this._substituteGenerics(prop.varType || prop.type, structDecl.genericParams || [], genericArgs);
                }
            }

            if (this.units.has(baseObjType) || this.classes.has(baseObjType)) {
                const prop = this.findUnitOrClassMember(objType, node.member);
                if (prop) {
                    if (prop.type === 'VariableDeclaration' || prop.type === 'InletDeclaration' || prop.type === 'OutletDeclaration') {
                        return prop.resolvedType || prop.varType || prop.type;
                    }
                    if (prop.type === 'MethodDeclaration') return 'function';
                }
                if (this.units.has(baseObjType) && node.member === 'uuid') return 'string';
                if (node.member === 'isAlive') return 'function';
            }

            if (baseObjType === 'State') {
                if (node.member === 'name' || node.member === 'path') return 'string';
                if (node.member === 'parent') return 'State';
                if (node.member === 'children' || node.member === 'siblings') return '[State]';
                if (node.member === 'isEmpty') return 'function';
            }

            if (BUILTIN_EXCEPTION_TYPES.includes(baseObjType)) {
                if (node.member === 'message') return 'string';
                if (node.member === 'get_message' || node.member === 'getMessage' || node.member === 'toString') return 'function';
            }

            const lookupName = baseObjType.includes('.') ? baseObjType.split('.').pop() : baseObjType;
            for (const systemMod of ModuleRegistry.allModules()) {
                const sym = systemMod.symbols?.[baseObjType] || systemMod.symbols?.[lookupName];
                if (sym && (sym.type === 'Struct' || sym.type === 'Unit' || sym.type === 'Class' || sym.type === 'Namespace')) {
                    if (sym.properties && sym.properties[node.member]) {
                        return sym.properties[node.member].type;
                    }
                    if (sym.outlets && sym.outlets[node.member]) {
                        return sym.outlets[node.member].type;
                    }
                    if (sym.inlets && sym.inlets[node.member]) {
                        return `inlet ${sym.inlets[node.member].type}`;
                    }
                    if (sym.methods && sym.methods[node.member]) {
                        const m = sym.methods[node.member];
                        if (m.returnType) return m.returnType;
                        if (m.signature && m.signature.includes('->')) {
                            const idx = m.signature.lastIndexOf('->');
                            return m.signature.slice(idx + 2).trim();
                        }
                        return 'void';
                    }
                }
            }
        }
        if (node.type === 'RequestExpression') {
            const objType = this.resolveType(node.object, ctx);
            if (objType) {
                const base = this._stripGenericArgs(objType);
                if (this.units.has(base)) {
                    const m = this.findUnitOrClassMember(objType, node.method);
                    if (m && m.type === 'MethodDeclaration') {
                        const rt = m.resolvedType || m.returnType || 'void';
                        return rt.startsWith('Future<') ? rt : `Future<${rt}>`;
                    }
                }
            }
            for (const [, unitEntry] of this.units) {
                const m = unitEntry.node.body.find(e => e.type === 'MethodDeclaration' && e.name === node.method);
                if (m) {
                    const rt = m.returnType || 'void';
                    return rt.startsWith('Future<') ? rt : `Future<${rt}>`;
                }
            }
            return 'Future<auto>';
        }
        if (node.type === 'FunctionCall') {
            if (node._sliceBroadcast) {
                return node._sliceReturnType === 'void' ? 'void' : `[${node._sliceReturnType}]`;
            }
            if (node._isHierarchyQuery && node._hierarchyTypeArg) {
                return `[${node._hierarchyTypeArg}]`;
            }
            if (node.callee?.type === 'MemberAccess' && node.callee.member === 'as' &&
                node.typeArgs && node.typeArgs.length === 1) {
                const targetType = node.typeArgs[0];
                if (node._isAsFilterCast) return `[${targetType}]`;
                const srcType = this.resolveType(node.callee.object, ctx);
                const isSeq = node.callee.object?.type === 'SliceExpression' ||
                    (typeof srcType === 'string' && srcType.startsWith('[') && srcType.endsWith(']'));
                return (isSeq && !targetType.startsWith('[')) ? `[${targetType}]` : targetType;
            }
            if (node.callee?.type === 'MemberAccess' &&
                (node.callee.member === 'getChildren' || node.callee.member === 'getOffspring') &&
                node.typeArgs && node.typeArgs.length === 1) {
                return `[${node.typeArgs[0]}]`;
            }
            if (node.callee?.type === 'MemberAccess' && node.typeArgs && node.typeArgs.length === 1) {
                const rawRet = this.resolveType(node.callee, ctx);
                if (rawRet === 'T' || rawRet === '<T>') {
                    return node.typeArgs[0];
                }
                if (rawRet === '[T]' || rawRet === '[<T>]' || rawRet === '[Entity]' || rawRet === '[SerpentEntity]') {
                    return `[${node.typeArgs[0]}]`;
                }
            }
            const calleeStr = this.getCalleeString(node.callee);
            if (calleeStr === 'IO.ReadKey' || calleeStr === 'IO.readKey') return 'Future<char>';
            if (calleeStr === 'Async.delay') return 'Future<void>';
            if (calleeStr === 'Time.GetTimestamp' || calleeStr === 'Time.getTimestamp') return 'uint64';
            if (calleeStr === 'Log' || calleeStr === 'IO.Console.Log' || calleeStr === 'IO.Console.log') return 'void';
            if (calleeStr === 'Eigs' || calleeStr === 'eigs') return 'EigsResult';
            if (calleeStr === 'Find' || calleeStr === 'Runtime.Find' || calleeStr === 'Runtime.find') return 'BaseUnit';
            if (calleeStr === 'Random.Uniform' || calleeStr === 'Random.uniform') {
                const hasFloat = (node.args || []).some(a => {
                    const t = this.resolveType(a.value ?? a, ctx);
                    return t === 'float32' || t === 'float64' || t === 'float';
                });
                return hasFloat ? 'float32' : 'int32';
            }
            if (calleeStr === 'Random.uniformInt') return 'int32';

            if (node.callee.type === 'Identifier') {
                const fnName = node.callee.name;
                const baseFn = this._stripGenericArgs(fnName);
                if (baseFn === 'Shared') {
                    const explicitArg = (node.typeArgs && node.typeArgs[0]) || this._extractGenericArgs(fnName)[0];
                    if (explicitArg) return `Shared<${explicitArg}>`;
                    const firstArg = (node.args || [])[0];
                    const argExpr = firstArg?.value ?? firstArg;
                    const argType = argExpr ? this.resolveType(argExpr, ctx) : null;
                    return `Shared<${argType || 'auto'}>`;
                }
                if (this.structs.has(baseFn)) return fnName;
                if (this.functions.has(baseFn)) {
                    const fnDecl = this.functions.get(baseFn);
                    const rt = fnDecl.returnType || 'void';
                    return fnDecl.isAsync && !rt.startsWith('Future<') ? `Future<${rt}>` : rt;
                }
                if (ctx?.unitName) {
                    const m = this.findUnitOrClassMember(ctx.unitName, fnName);
                    if (m && m.type === 'MethodDeclaration') {
                        const rt = m.resolvedType || m.returnType || 'void';
                        return m.isAsync && !rt.startsWith('Future<') ? `Future<${rt}>` : rt;
                    }
                }
                for (const systemMod of ModuleRegistry.allModules()) {
                    const sym = systemMod.symbols[fnName];
                    if (sym) {
                        if (sym.type === 'Struct') return fnName;
                        if (sym.kind === 'function' || sym.type === 'function') {
                            if (sym.signature && sym.signature.includes('->')) {
                                const idx = sym.signature.lastIndexOf('->');
                                return sym.signature.slice(idx + 2).trim();
                            }
                            return 'auto';
                        }
                    }
                }
            }
            if (node.callee.type === 'MemberAccess') {
                if (node.callee.object?.type === 'Identifier') {
                    const nsFile = this._getHzNamespaceFile(node.callee.object.name, ctx);
                    if (nsFile) {
                        node.callee._isHzNamespaceAccess = true;
                        const sym = this._findHzNamespaceSymbol(nsFile, node.callee.member);
                        if (sym?.kind === 'function') {
                            const rt = sym.decl.returnType || 'void';
                            return sym.decl.isAsync && !rt.startsWith('Future<') ? `Future<${rt}>` : rt;
                        }
                        if (sym) return node.callee.member;
                        return null;
                    }
                }
                const objType = this.resolveType(node.callee.object, ctx);
                if (objType) {
                    if ((objType === 'string' || objType === 'String') && STRING_BUILTIN_METHODS.has(node.callee.member)) {
                        node._isStringMethod = true;
                        return STRING_BUILTIN_METHODS.get(node.callee.member);
                    }
                    if (objType.startsWith('[') && objType.endsWith(']')) {
                        const elemType = objType.slice(1, -1).trim();
                        const listRet = this._resolveListMethodReturnType(elemType, node.callee.member, node, ctx);
                        if (listRet) return listRet;
                    }
                    const bufElemType = this._getBufferElemType(objType);
                    if (bufElemType !== null) {
                        const bufRet = this._resolveBufferMethodReturnType(bufElemType, node.callee.member, node);
                        if (bufRet) return bufRet;
                    }
                    const sharedInnerType = this._getSharedInnerType(objType);
                    if (sharedInnerType !== null) {
                        const sharedRet = this._resolveSharedMethodReturnType(sharedInnerType, node.callee.member);
                        if (sharedRet) return sharedRet;
                    }
                    if (objType.startsWith('inlet ')) {
                        const innerType = objType.slice(6).trim();
                        if (node.callee.member === 'next') return `Future<${innerType}>`;
                        if (node.callee.member === 'pending') return 'int32';
                        if (node.callee.member === 'close') return 'void';
                        if (node.callee.member === 'isOpen') return 'bool';
                    }
                    const base = this._stripGenericArgs(objType);
                    if (objType.startsWith('Future<') && objType.endsWith('>')) {
                        if (node.callee.member === 'cancel') return 'void';
                        if (node.callee.member === 'isDone' || node.callee.member === 'isCancelled') return 'bool';
                    }
                    if (BUILTIN_EXCEPTION_TYPES.includes(base)) {
                        if (node.callee.member === 'toString' || node.callee.member === 'get_message' || node.callee.member === 'getMessage') {
                            return 'string';
                        }
                    }
                    if (this.units.has(base) || this.classes.has(base)) {
                        const m = this.findUnitOrClassMember(objType, node.callee.member);
                        if (m && m.type === 'MethodDeclaration') {
                            const rt = m.resolvedType || m.returnType || 'void';
                            return m.isAsync && !rt.startsWith('Future<') ? `Future<${rt}>` : rt;
                        }
                        if (node.callee.member === 'isAlive') return 'bool';
                    }
                    if (base === 'BaseUnit' && node.callee.member === 'isAlive') return 'bool';
                    const mod = ModuleRegistry.getModule(objType);
                    if (mod) {
                        const sym = mod.symbols[node.callee.member];
                        if (sym && (sym.kind === 'function' || sym.type === 'function')) {
                            if (sym.signature && sym.signature.includes('->')) {
                                const idx = sym.signature.lastIndexOf('->');
                                return sym.signature.slice(idx + 2).trim();
                            }
                        }
                    }
                    const baseName = base.includes('.') ? base.split('.').pop() : base;
                    for (const systemMod of ModuleRegistry.allModules()) {
                        const sym = systemMod.symbols?.[base] || systemMod.symbols?.[baseName];
                        if (sym && (sym.type === 'Unit' || sym.type === 'Class') && node.callee.member === 'isAlive') {
                            return 'bool';
                        }
                        const m = sym?.methods?.[node.callee.member];
                        if (m) {
                            if (m.returnType) return m.returnType;
                            if (m.signature && m.signature.includes('->')) {
                                const idx = m.signature.lastIndexOf('->');
                                return m.signature.slice(idx + 2).trim();
                            }
                        }
                    }
                }
            }
            const calleeType = this.resolveType(node.callee, ctx);
            if (calleeType && calleeType !== 'function') return calleeType;
            return null;
        }
        if (node.type === 'NewExpression') {
            return typeof node.callee === 'string' ? node.callee : (node.callee.name || node.callee);
        }
        if (node.type === 'AsyncBlockExpression') {
            return `Future<${node.inferredInnerType || 'void'}>`;
        }
        if (node.type === 'AwaitExpression') {
            const inner = this.resolveType(node.expression, ctx);
            if (inner && inner.startsWith('Future<') && inner.endsWith('>')) {
                return inner.slice(7, -1);
            }
            return inner;
        }
        return null;
    }

    _reorderNamedArgs(args, parameters, node, ctx) {
        if (!args || !parameters) return args;
        const hasNamed = args.some(a => a && a.name != null);
        const needsDefaults = args.length < parameters.length && parameters.some(p => p.defaultValue != null);
        if (!hasNamed && !needsDefaults) return args;

        const ordered = new Array(parameters.length).fill(undefined);
        let seenNamed = false;
        for (let i = 0; i < args.length; i++) {
            const arg = args[i];
            if (arg && arg.name != null) {
                seenNamed = true;
                const pIdx = parameters.findIndex(p => p.name === arg.name);
                if (pIdx === -1) {
                    this.error(`Unknown named argument '${arg.name}'`, node, ctx);
                }
                if (ordered[pIdx] !== undefined) {
                    this.error(`Duplicate argument for parameter '${arg.name}'`, node, ctx);
                }
                ordered[pIdx] = { name: null, value: arg.value };
            } else {
                if (seenNamed) {
                    this.error(`Positional arguments cannot follow named arguments`, node, ctx);
                }
                if (i >= parameters.length) {
                    this.error(`Too many arguments: expected at most ${parameters.length}, got ${args.length}`, node, ctx);
                }
                ordered[i] = arg;
            }
        }

        for (let i = 0; i < parameters.length; i++) {
            if (ordered[i] === undefined) {
                if (parameters[i].defaultValue != null) {
                    ordered[i] = { name: null, value: parameters[i].defaultValue };
                } else {
                    this.error(`Missing required argument for parameter '${parameters[i].name}'`, node, ctx);
                }
            }
        }
        return ordered;
    }

    isTypeCompatible(expectedType, actualType) {
        if (!expectedType || !actualType || expectedType === 'auto' || actualType === 'auto') {
            return true;
        }
        const stripHzNs = (t) => {
            const base = this._stripGenericArgs(t);
            if (base.includes('.')) {
                const prefix = base.split('.')[0];
                if (this.hzFileNamespaces.has(prefix)) {
                    return t.slice(prefix.length + 1);
                }
            }
            return t;
        };
        const exp = stripHzNs(expectedType.trim());
        const act = stripHzNs(actualType.trim());
        if (exp === act || act === 'null') return true;

        const norm = (t) => {
            if (t === 'String') return 'string';
            if (t === 'Bool') return 'bool';
            if (t === 'int') return 'int32';
            if (t === 'float') return 'float32';
            if (t === 'byte') return 'uint8';
            if (t === 'Bytes') return 'Buffer<uint8>';
            return t;
        };
        const nExp = norm(exp);
        const nAct = norm(act);
        if (nExp === nAct) return true;

        const intTypes = new Set(['int8', 'int16', 'int32', 'int64', 'uint8', 'uint16', 'uint32', 'uint64']);
        const floatTypes = new Set(['float32', 'float64']);
        const fixedTypes = new Set(['fixed16', 'fixed32', 'fixed64']);

        if (intTypes.has(nAct) && (intTypes.has(nExp) || floatTypes.has(nExp) || fixedTypes.has(nExp))) {
            return true;
        }
        if (floatTypes.has(nAct) && (floatTypes.has(nExp) || fixedTypes.has(nExp))) {
            return true;
        }
        if (fixedTypes.has(nAct) && (fixedTypes.has(nExp) || floatTypes.has(nExp))) {
            return true;
        }

        if (exp.startsWith('[') && exp.endsWith(']') && act.startsWith('[') && act.endsWith(']')) {
            return this.isTypeCompatible(exp.slice(1, -1), act.slice(1, -1));
        }

        if (exp.startsWith('{') && exp.endsWith('}') && act.startsWith('{') && act.endsWith('}')) {
            let expParts = this._splitTopLevel(exp.slice(1, -1), ':');
            if (expParts.length !== 2) expParts = this._splitTopLevel(exp.slice(1, -1), ',');
            let actParts = this._splitTopLevel(act.slice(1, -1), ':');
            if (actParts.length !== 2) actParts = this._splitTopLevel(act.slice(1, -1), ',');
            if (expParts.length === 2 && actParts.length === 2) {
                return this.isTypeCompatible(expParts[0], actParts[0]) && this.isTypeCompatible(expParts[1], actParts[1]);
            }
        }

        const expBase = this._stripGenericArgs(nExp);
        const actBase = this._stripGenericArgs(nAct);
        if (expBase === actBase) return true;

        const isSubtype = (subName, targetName, visited = new Set()) => {
            if (visited.has(subName)) return false;
            visited.add(subName);
            const entry = this.classes.get(subName) || this.units.get(subName);
            const decl = entry?.node || entry;
            if (!decl || !decl.baseTypes) return false;
            for (const base of decl.baseTypes) {
                const baseName = this._stripGenericArgs(base);
                if (baseName === targetName) return true;
                if (isSubtype(baseName, targetName, visited)) return true;
            }
            return false;
        };
        if (isSubtype(actBase, expBase)) return true;
        if (expBase === 'BaseUnit' && this.units.has(actBase)) return true;

        return false;
    }

    /**
     * Resolve fields of a composite target type (struct, class, or stdlib Struct) in declaration order.
     */
    _getCompositeFields(typeName) {
        if (!typeName || typeof typeName !== 'string') return null;
        const baseName = this._stripGenericArgs(typeName);
        const genericArgs = this._extractGenericArgs(typeName);

        if (this.structs.has(baseName)) {
            const structDecl = this.structs.get(baseName);
            const gParams = structDecl.genericParams || [];
            const members = structDecl.members || structDecl.properties || [];
            const fields = members.map(m => ({
                name: m.name,
                type: this._substituteGenerics(m.varType || m.type || 'auto', gParams, genericArgs),
                hasDefault: (m.value !== null && m.value !== undefined) || (m.defaultValue !== null && m.defaultValue !== undefined)
            }));
            return { kind: 'struct', fields };
        }

        if (this.classes.has(baseName)) {
            const fields = [];
            const collectClassFields = (clsName, gArgs) => {
                const entry = this.classes.get(clsName);
                const decl = entry?.node || entry;
                if (!decl) return;
                const gParams = decl.genericParams || [];
                for (const base of decl.baseTypes || []) {
                    const baseClsName = this._stripGenericArgs(base);
                    const subBase = this._substituteGenerics(base, gParams, gArgs);
                    if (this.classes.has(baseClsName)) {
                        collectClassFields(baseClsName, this._extractGenericArgs(subBase));
                    }
                }
                for (const el of decl.body || []) {
                    if (el.type === 'VariableDeclaration') {
                        fields.push({
                            name: el.name,
                            type: this._substituteGenerics(el.varType || 'auto', gParams, gArgs),
                            hasDefault: el.value !== null && el.value !== undefined
                        });
                    }
                }
            };
            collectClassFields(baseName, genericArgs);
            return { kind: 'class', fields };
        }

        const lookupName = baseName.includes('.') ? baseName.split('.').pop() : baseName;
        for (const systemMod of ModuleRegistry.allModules()) {
            const sym = systemMod.symbols?.[baseName] || systemMod.symbols?.[lookupName];
            if (sym && sym.type === 'Struct' && sym.properties) {
                const fields = Object.entries(sym.properties).map(([name, prop]) => ({
                    name,
                    type: prop.type || 'auto',
                    hasDefault: prop.defaultValue !== null && prop.defaultValue !== undefined
                }));
                return { kind: 'struct', fields };
            }
        }

        return null;
    }

    /**
     * Target-typed recursive coercion for AggregateLiteral and DictLiteral into a struct or class.
     */
    _coerceAggregate(expr, targetType, scope) {
        if (!expr || (expr.type !== 'AggregateLiteral' && expr.type !== 'DictLiteral')) {
            return false;
        }
        const comp = this._getCompositeFields(targetType);
        if (!comp) return false;
        if (expr._coercedType === targetType) return true;

        let items;
        if (expr.type === 'AggregateLiteral') {
            items = expr.items || [];
        } else {
            const pairs = expr.pairs || [];
            if (pairs.length === 0) {
                items = [];
            } else {
                items = pairs.map(entry => {
                    if (!entry.key || entry.key.type !== 'Identifier') {
                        this.error(`Composite literal field name for '${targetType}' must be an identifier`, entry.key || expr, scope);
                    }
                    return { kind: 'named', name: entry.key.name, value: entry.value };
                });
            }
        }

        const fieldByName = new Map(comp.fields.map(f => [f.name, f]));
        let posIdx = 0;
        const assigned = new Map();

        for (const item of items) {
            if (item.kind === 'positional') {
                while (posIdx < comp.fields.length && assigned.has(comp.fields[posIdx].name)) {
                    posIdx++;
                }
                if (posIdx >= comp.fields.length) {
                    this.error(`Too many initializers for '${targetType}'`, item.value || expr, scope);
                }
                const field = comp.fields[posIdx++];
                assigned.set(field.name, item.value);
            } else if (item.kind === 'named') {
                if (!fieldByName.has(item.name)) {
                    this.error(`Unknown field '${item.name}' in '${targetType}'`, item.value || expr, scope);
                }
                if (assigned.has(item.name)) {
                    this.error(`Duplicate field '${item.name}' in '${targetType}'`, item.value || expr, scope);
                }
                assigned.set(item.name, item.value);
            } else if (item.kind === 'colon') {
                this.error(`Composite literal field name for '${targetType}' must be an identifier`, item.key || expr, scope);
            }
        }

        for (const field of comp.fields) {
            if (!assigned.has(field.name)) continue;
            const valExpr = assigned.get(field.name);
            if ((valExpr.type === 'AggregateLiteral' || valExpr.type === 'DictLiteral') && this._getCompositeFields(field.type)) {
                this._coerceAggregate(valExpr, field.type, scope);
            } else {
                const valType = this.checkNode(valExpr, scope) || this.resolveType(valExpr, scope);
                if (valType && !this.isTypeCompatible(field.type, valType)) {
                    this.error(
                        `Type mismatch for field '${field.name}' in '${targetType}': cannot assign '${valType}' to '${field.type}'`,
                        valExpr,
                        scope
                    );
                }
            }
        }

        expr._coercedType = targetType;
        expr._coercedKind = comp.kind;
        expr._coercedFields = comp.fields
            .filter(f => assigned.has(f.name))
            .map(f => ({ name: f.name, type: f.type, value: assigned.get(f.name) }));
        return true;
    }

    error(msg, node, ctx) {
        const file = ctx?.sourceFile || node?._sourceFile;
        throw new SemanticError(msg, node?.line, node?.column, file, this.sources.get(file));
    }

    analyze(ast, sources = new Map()) {
        if (ast.type !== 'Program') return;
        this.sources = sources;
        this.gpuFunctions = new Map();

        // Pass 0: Build Global File Scopes
        this.buildFileScopes(ast.statements);

        // Pass 0.5: Register functions, interfaces, structs, classes, and units (names first for forward refs)
        for (const stmt of ast.statements) {
            if (stmt.type === 'FunctionDeclaration') {
                this.functions.set(stmt.name, stmt);
                if (this._hasGpuDecorator(stmt)) {
                    this.gpuFunctions.set(stmt.name, stmt);
                }
            } else if (stmt.type === 'InterfaceDeclaration') {
                this.interfaces.set(stmt.name, stmt);
            } else if (stmt.type === 'StructDeclaration') {
                this.structs.set(stmt.name, stmt);
            } else if (stmt.type === 'ClassDeclaration') {
                this.classes.set(stmt.name, stmt);
            } else if (stmt.type === 'UnitDeclaration') {
                this.units.set(stmt.name, { threads: new Map(), node: stmt });
            }
        }

        // Pass 1a: Check structs, functions, classes, and units
        for (const stmt of ast.statements) {
            if (stmt.type === 'StructDeclaration') {
                this.analyzeStruct(stmt);
            } else if (stmt.type === 'FunctionDeclaration') {
                this.analyzeFunction(stmt);
            } else if (stmt.type === 'ClassDeclaration') {
                this.analyzeClass(stmt);
                this.checkInheritance(stmt);
            } else if (stmt.type === 'UnitDeclaration') {
                this.analyzeUnit(stmt);
                this.checkInheritance(stmt);
            }
        }

        // Pass 1b: Fixed-point transitive async deduction over functions & methods
        this._propagateAsync(ast.statements);

        // Pass 2: Check top-level statements outside declarations
        const rootTypes = new Map();
        const checkedFiles = new Map();
        const checkedFileMovedVars = new Map();
        const checkedFileGpuVars = new Map();
        for (const stmt of ast.statements) {
            if (
                stmt.type !== 'UnitDeclaration' &&
                stmt.type !== 'ClassDeclaration' &&
                stmt.type !== 'StructDeclaration' &&
                stmt.type !== 'FunctionDeclaration' &&
                stmt.type !== 'ImportDeclaration' &&
                stmt.type !== 'InterfaceDeclaration' &&
                stmt.type !== 'ModuleDeclaration'
            ) {
                let rootLexicalScope = checkedFiles.get(stmt._sourceFile);
                if (!rootLexicalScope) {
                    rootLexicalScope = {
                        symbols: new Set(this.fileScopes.get(stmt._sourceFile) || []),
                        types: rootTypes,
                        parent: null
                    };
                    checkedFiles.set(stmt._sourceFile, rootLexicalScope);
                    checkedFileMovedVars.set(stmt._sourceFile, new Set());
                    checkedFileGpuVars.set(stmt._sourceFile, new Set());
                }
                const topCtx = {
                    unitName: null,
                    threads: null,
                    currentThread: null,
                    currentScope: null,
                    lexicalScope: rootLexicalScope,
                    sourceFile: stmt._sourceFile,
                    movedVars: checkedFileMovedVars.get(stmt._sourceFile),
                    gpuVars: checkedFileGpuVars.get(stmt._sourceFile),
                    inGpuContext: false
                };
                if (stmt.type === 'BufferAllocExpression' || stmt.type === 'ListAllocExpression') {
                    this.error(`Allocated buffer/list result is discarded; assign it to a variable (or '_ = ...')`, stmt, topCtx);
                }
                this.checkNode(stmt, topCtx);
            }
        }

        if (ast.catchClauses && ast.catchClauses.length > 0) {
            const defaultFile = ast._sourceFile ??
                (checkedFiles.size > 0 ? Array.from(checkedFiles.keys())[checkedFiles.size - 1] : this.fileScopes.keys().next().value);
            for (const c of ast.catchClauses) {
                const catchSourceFile = c._sourceFile ?? defaultFile;
                let rootLexicalScope = checkedFiles.get(catchSourceFile);
                if (!rootLexicalScope) {
                    rootLexicalScope = {
                        symbols: new Set(this.fileScopes.get(catchSourceFile) || []),
                        types: rootTypes,
                        parent: null
                    };
                    checkedFiles.set(catchSourceFile, rootLexicalScope);
                }
                this.checkCatchClauses([c], {
                    unitName: null,
                    threads: null,
                    currentThread: null,
                    currentScope: null,
                    lexicalScope: rootLexicalScope,
                    sourceFile: catchSourceFile
                });
            }
        }
    }

    _propagateAsync(statements) {
        let changed = true;
        while (changed) {
            changed = false;
            const checkCallsAsync = (node, ownerName) => {
                if (!node || typeof node !== 'object') return false;
                if (node.type === 'AwaitExpression' || node.type === 'AwaitParallelExpression') return true;
                if (node.type === 'ReturnStatement' && node.argument && node.argument.type === 'FunctionCall') {
                    const callee = node.argument.callee;
                    if (callee.type === 'Identifier' && this.functions.get(callee.name)?.isAsync) return true;
                    if (callee.type === 'Identifier' && ownerName) {
                        const m = this.findUnitOrClassMember(ownerName, callee.name);
                        if (m && m.isAsync) return true;
                    }
                    if (callee.type === 'MemberAccess' && callee.object.type === 'Identifier' && callee.object.name === 'this' && ownerName) {
                        const m = this.findUnitOrClassMember(ownerName, callee.member);
                        if (m && m.isAsync) return true;
                    }
                }
                for (const key of Object.keys(node)) {
                    if (key === '_sourceFile') continue;
                    const val = node[key];
                    if (Array.isArray(val)) {
                        if (val.some(item => checkCallsAsync(item, ownerName))) return true;
                    } else if (val && typeof val === 'object' && val.type && val.type !== 'LambdaExpression') {
                        if (checkCallsAsync(val, ownerName)) return true;
                    }
                }
                return false;
            };

            for (const stmt of statements) {
                if (stmt.type === 'FunctionDeclaration' && !stmt.isAsync) {
                    if (checkCallsAsync(stmt.body, null)) {
                        stmt.isAsync = true;
                        changed = true;
                    }
                } else if (stmt.type === 'UnitDeclaration' || stmt.type === 'ClassDeclaration') {
                    for (const el of stmt.body) {
                        if (el.type === 'MethodDeclaration' && !el.isAsync) {
                            if (checkCallsAsync(el.body, stmt.name)) {
                                el.isAsync = true;
                                changed = true;
                            }
                        }
                    }
                }
            }
        }
    }

    analyzeStruct(structDecl) {
        const ctx = {
            unitName: null,
            genericParams: structDecl.genericParams || [],
            lexicalScope: {
                symbols: new Set(this.fileScopes.get(structDecl._sourceFile) || []),
                types: new Map(),
                parent: null
            },
            sourceFile: structDecl._sourceFile
        };
        const seen = new Set();
        for (const m of structDecl.members || []) {
            if (seen.has(m.name)) {
                this.error(`Duplicate field '${m.name}' in struct '${structDecl.name}'`, m, ctx);
            }
            seen.add(m.name);
            if (m.varType && !this.isValidType(m.varType, ctx)) {
                this.error(`Type '${m.varType}' is not defined`, m, ctx);
            }
            if (m.value) {
                if (!(m.varType && m.varType !== 'auto' && this._coerceAggregate(m.value, m.varType, ctx))) {
                    this.checkNode(m.value, ctx);
                }
            }
        }
    }

    analyzeFunction(fnDecl) {
        const fileSymbolSet = this.fileScopes.get(fnDecl._sourceFile) || new Set();
        const rootScope = { symbols: fileSymbolSet, types: new Map(), parent: null };
        const fnScope = { symbols: new Set(), types: new Map(), parent: rootScope };
        const isGpuFn = this._hasGpuDecorator(fnDecl);
        const gpuVars = new Set();
        const ctx = {
            unitName: null,
            genericParams: fnDecl.genericParams || [],
            lexicalScope: fnScope,
            currentMethod: fnDecl,
            sourceFile: fnDecl._sourceFile,
            movedVars: new Set(),
            gpuVars,
            inGpuContext: isGpuFn
        };

        for (const p of fnDecl.parameters || []) {
            if (p.varType && p.varType !== 'auto' && !this.isValidType(p.varType, ctx)) {
                this.error(`Type '${p.varType}' is not defined`, p, ctx);
            }
            if (p.defaultValue) {
                if (!(p.varType && p.varType !== 'auto' && this._coerceAggregate(p.defaultValue, p.varType, ctx))) {
                    this.checkNode(p.defaultValue, ctx);
                }
            }
            fnScope.symbols.add(p.name);
            fnScope.types.set(p.name, p.varType || 'auto');
            if (p.isGpu) {
                gpuVars.add(p.name);
            }
        }
        if (fnDecl.returnType && fnDecl.returnType !== 'void' && fnDecl.returnType !== 'auto') {
            if (!this.isValidType(fnDecl.returnType, ctx)) {
                this.error(`Type '${fnDecl.returnType}' is not defined`, fnDecl, ctx);
            }
        }
        if (isGpuFn) {
            for (const p of fnDecl.parameters || []) {
                const t = p.varType || 'auto';
                if (!GPU_SCALAR_TYPES.has(t)) {
                    this.error(`'@gpu' function '${fnDecl.name}' parameter '${p.name}' must be a numeric/bool type, got '${t}'`, fnDecl, ctx);
                }
            }
            if (fnDecl.returnType && fnDecl.returnType !== 'void' && !GPU_SCALAR_TYPES.has(fnDecl.returnType)) {
                this.error(`'@gpu' function '${fnDecl.name}' return type must be numeric/bool/void, got '${fnDecl.returnType}'`, fnDecl, ctx);
            }
            if (fnDecl.catchClauses && fnDecl.catchClauses.length > 0) {
                this.error(`'@gpu' function '${fnDecl.name}' does not allow 'do/catch' statements`, fnDecl, ctx);
            }
        }
        this._checkPreconditionGuard(fnDecl, ctx);
        const prevReturnType = this.currentReturnType;
        this.currentReturnType = fnDecl.returnType || 'void';
        try {
            this.checkNodeBlock(fnDecl.body, ctx);
            this.checkCatchClauses(fnDecl.catchClauses, ctx);
        } finally {
            this.currentReturnType = prevReturnType;
        }
        if (isGpuFn) {
            const paramSet = new Set((fnDecl.parameters || []).map(p => p.name));
            const { directGpuCalls } = this._validateGpuBody(fnDecl.body, paramSet, ctx, {
                allowReturn: true,
                allowCapture: false,
                contextLabel: `'@gpu' function '${fnDecl.name}'`
            });
            fnDecl._directGpuCalls = Array.from(directGpuCalls);
        }
    }

    analyzeClass(classDecl) {
        const fileSymbolSet = this.fileScopes.get(classDecl._sourceFile) || new Set();
        const classSymbols = new Set(['this', 'super']);
        const classTypes = new Map([['this', classDecl.name]]);

        for (const p of classDecl.genericParams || []) {
            classSymbols.add(p);
            classTypes.set(p, 'auto');
        }

        // Include inherited fields/methods in lexical scope
        this._populateInheritedScope(classDecl, classSymbols, classTypes);

        const ownSeen = new Set();
        const classGpuVars = new Set();
        for (const node of classDecl.body) {
            if (node.type === 'BehaviorDeclaration') {
                this.error(`Passive class '${classDecl.name}' cannot contain a 'behavior' block; use 'unit' instead.`, node, { sourceFile: classDecl._sourceFile });
            }
            if (node.type === 'MethodDeclaration' && node.visibility === 'remote') {
                this.error(`Passive class '${classDecl.name}' cannot expose '+' remote methods; use 'unit' instead.`, node, { sourceFile: classDecl._sourceFile });
            }
            if (node.type === 'VariableDeclaration' || node.type === 'MethodDeclaration') {
                if (ownSeen.has(node.name)) {
                    this.error(`Redeclaration of symbol '${node.name}' in class '${classDecl.name}'`, node, { sourceFile: classDecl._sourceFile });
                }
                ownSeen.add(node.name);
                classSymbols.add(node.name);
                classTypes.set(node.name, node.type === 'MethodDeclaration' ? 'function' : (node.varType || 'auto'));
                if (node.type === 'VariableDeclaration' && node.isGpu) {
                    classGpuVars.add(node.name);
                }
            }
        }

        const rootScope = { symbols: fileSymbolSet, types: new Map(), parent: null };
        const classScope = { symbols: classSymbols, types: classTypes, parent: rootScope };
        const checkCtx = {
            unitName: classDecl.name,
            isClass: true,
            genericParams: classDecl.genericParams || [],
            threads: null,
            currentThread: null,
            currentScope: null,
            lexicalScope: classScope,
            sourceFile: classDecl._sourceFile,
            movedVars: new Set(),
            gpuVars: classGpuVars,
            inGpuContext: false
        };

        for (const node of classDecl.body) {
            this.checkNode(node, checkCtx);
        }
    }

    _populateInheritedScope(decl, symbolSet, typesMap) {
        for (const base of decl.baseTypes || []) {
            const baseName = this._stripGenericArgs(base);
            const parentEntry = this.units.get(baseName) || this.classes.get(baseName);
            const parentDecl = parentEntry?.node || parentEntry;
            if (parentDecl) {
                this._populateInheritedScope(parentDecl, symbolSet, typesMap);
                for (const m of parentDecl.body || []) {
                    if (m.type === 'VariableDeclaration' || m.type === 'InletDeclaration' || m.type === 'OutletDeclaration') {
                        symbolSet.add(m.name);
                        typesMap.set(m.name, m.varType || 'auto');
                    } else if (m.type === 'MethodDeclaration') {
                        symbolSet.add(m.name);
                        typesMap.set(m.name, 'function');
                    }
                }
            }
        }
    }

    checkInheritance(decl) {
        if (!decl.baseTypes || decl.baseTypes.length === 0) return;

        const inheritedMethods = new Map();
        let parentCount = 0;

        for (const baseNameRaw of decl.baseTypes) {
            const baseName = this._stripGenericArgs(baseNameRaw);
            if (this.interfaces.has(baseName)) {
                const iface = this.interfaces.get(baseName);
                for (const m of iface.methods) {
                    inheritedMethods.set(m.name, { from: baseName, params: m.parameters, returnType: m.returnType, isInterface: true });
                }
            } else {
                parentCount++;
                if (parentCount > 1) {
                    console.warn(`[horizon] Warning: '${decl.name}' inherits from multiple base units/classes. Only single inheritance is supported.`);
                }
                const parentEntry = this.units.get(baseName) || this.classes.get(baseName);
                const parentDecl = parentEntry?.node || parentEntry;
                if (parentDecl) {
                    for (const m of parentDecl.body.filter(e => e.type === 'MethodDeclaration')) {
                        inheritedMethods.set(m.name, { from: baseName, params: m.parameters, returnType: m.returnType, isInterface: false });
                    }
                }
            }
        }

        const ownMethods = new Map(decl.body.filter(e => e.type === 'MethodDeclaration').map(m => [m.name, m]));
        for (const [mName, m] of ownMethods) {
            if (inheritedMethods.has(mName) && !m.isOverride) {
                m.isOverride = true; // Auto-promote so C++ override is consistent while keeping compatibility
            }
        }
    }

    buildFileScopes(statements) {
        for (const stmt of statements) {
            if (!this.fileScopes.has(stmt._sourceFile)) {
                this.fileScopes.set(stmt._sourceFile, new Set());
            }
            const fileScope = this.fileScopes.get(stmt._sourceFile);
            fileScope.add('__horizon_exception_engine');
            fileScope.add('IO');
            fileScope.add('Async');
            fileScope.add('Math');
            fileScope.add('Time');
            fileScope.add('Random');
            fileScope.add('Runtime');
            fileScope.add('Log');
            fileScope.add('__horizon_request');
            fileScope.add('State');
            fileScope.add('Buffer');
            fileScope.add('Bytes');
            fileScope.add('Shared');
            for (const exc of BUILTIN_EXCEPTION_TYPES) {
                fileScope.add(exc);
            }

            if (
                stmt.type === 'UnitDeclaration' ||
                stmt.type === 'ClassDeclaration' ||
                stmt.type === 'InterfaceDeclaration' ||
                stmt.type === 'StructDeclaration' ||
                stmt.type === 'FunctionDeclaration' ||
                (stmt.type === 'VariableDeclaration' && stmt.constant)
            ) {
                fileScope.add(stmt.name);
            }
        }

        for (const stmt of statements) {
            if (stmt.type === 'ImportDeclaration') {
                const fileScope = this.fileScopes.get(stmt._sourceFile);
                const moduleName = stmt.resolvedModuleName || stmt.moduleName || '';

                const isRegistered = ModuleRegistry.getModule(moduleName);
                const isHorizonSystem = moduleName.startsWith('Horizon.');

                let isLocalFile = Boolean(stmt._hzLoadedFile || (stmt._hzNamespaceImports && stmt._hzNamespaceImports.length > 0));
                if (!isLocalFile && stmt._sourceFile) {
                    const baseDir = path.dirname(stmt._sourceFile);
                    const importPath = path.join(baseDir, moduleName.replace(/\./g, '/'));
                    if (fs.existsSync(importPath) || fs.existsSync(importPath + '.hz') || fs.existsSync(path.join(importPath, 'mod.hz'))) {
                        isLocalFile = true;
                    }
                }
                if (!isLocalFile) {
                    const __filename = fileURLToPath(import.meta.url);
                    const projectRoot = path.resolve(path.dirname(__filename), '..', '..');
                    const libRelativePath = moduleName.replace(/\./g, '/');
                    const libPath = path.join(projectRoot, 'lib', libRelativePath);
                    if (fs.existsSync(libPath) || fs.existsSync(libPath + '.hz') || fs.existsSync(path.join(libPath, 'mod.hz'))) {
                        isLocalFile = true;
                    }
                }

                if (!isRegistered && !isHorizonSystem && !isLocalFile) {
                    this.error(`Module '${moduleName}' not found. Ensure the plugin is loaded or the file exists.`, stmt);
                }

                if (stmt._hzNamespaceImports && stmt._hzNamespaceImports.length > 0) {
                    if (!this.hzFileNamespacesByFile.has(stmt._sourceFile)) {
                        this.hzFileNamespacesByFile.set(stmt._sourceFile, new Map());
                    }
                    const fileNsMap = this.hzFileNamespacesByFile.get(stmt._sourceFile);
                    for (const nsImp of stmt._hzNamespaceImports) {
                        const alias = nsImp.alias || nsImp.name;
                        this.hzFileNamespaces.set(alias, nsImp.filePath);
                        fileNsMap.set(alias, nsImp.filePath);
                        fileScope.add(alias);
                    }
                }

                if (stmt.imports) {
                    for (const imp of stmt.imports) {
                        fileScope.add(imp.alias || imp.name);
                    }
                } else if (stmt.resolvedModuleName) {
                    const alias = stmt.resolvedModuleName.includes('.')
                        ? stmt.resolvedModuleName.split('.').pop()
                        : stmt.resolvedModuleName;
                    fileScope.add(alias);
                    if (stmt._hzLoadedFile) {
                        if (!this.hzFileNamespacesByFile.has(stmt._sourceFile)) {
                            this.hzFileNamespacesByFile.set(stmt._sourceFile, new Map());
                        }
                        this.hzFileNamespaces.set(alias, stmt._hzLoadedFile);
                        this.hzFileNamespacesByFile.get(stmt._sourceFile).set(alias, stmt._hzLoadedFile);
                    }
                }
            }
        }
    }

    analyzeUnit(unit) {
        const threads = new Map();
        const behaviorNodes = unit.body.filter(e => e.type === 'BehaviorDeclaration');
        for (const b of behaviorNodes) {
            if (b.behaviorType === 'parallel') {
                for (const stmt of b.body) {
                    if (stmt.type === 'NamedBlockDeclaration') {
                        const rootScope = {
                            name: stmt.name,
                            node: stmt,
                            parent: null,
                            children: new Map()
                        };
                        threads.set(stmt.name, rootScope);
                        if (stmt.isExclusive || stmt.body.some(s => s.type === 'NamedBlockDeclaration')) {
                            this.buildScopeTree(stmt.body, rootScope);
                        }
                    }
                }
            } else {
                const hasNamedBlocks = b.body.some(s => s.type === 'NamedBlockDeclaration');
                if (hasNamedBlocks) {
                    const threadName = unit.name;
                    const rootScope = {
                        name: threadName,
                        node: b,
                        parent: null,
                        children: new Map()
                    };
                    threads.set(threadName, rootScope);
                    this.buildScopeTree(b.body, rootScope);
                }
            }
        }

        this.units.set(unit.name, { threads, node: unit });
        const fileSymbolSet = this.fileScopes.get(unit._sourceFile) || new Set();

        const unitSymbolSet = new Set(['this', 'super', 'uuid', 'kill']);
        const unitTypesMap = new Map([
            ['this', unit.name],
            ['uuid', 'string'],
            ['kill', 'function']
        ]);

        if (unit.genericParams) {
            for (const p of unit.genericParams) {
                unitSymbolSet.add(p);
                unitTypesMap.set(p, 'auto');
            }
        }

        this._populateInheritedScope(unit, unitSymbolSet, unitTypesMap);

        const ownSeen = new Set();
        const unitGpuVars = new Set();
        for (const node of unit.body) {
            if (node.type === 'VariableDeclaration' || node.type === 'InletDeclaration' || node.type === 'OutletDeclaration' || node.type === 'MethodDeclaration') {
                if (ownSeen.has(node.name)) {
                    this.error(`Redeclaration of symbol '${node.name}' in unit '${unit.name}'`, node, { sourceFile: unit._sourceFile });
                }
                ownSeen.add(node.name);
                unitSymbolSet.add(node.name);
                if (node.type === 'MethodDeclaration') {
                    unitTypesMap.set(node.name, 'function');
                } else {
                    unitTypesMap.set(node.name, node.varType || 'auto');
                }
                if (node.type === 'VariableDeclaration' && node.isGpu) {
                    unitGpuVars.add(node.name);
                }
            }
        }

        const rootLexicalScope = { symbols: fileSymbolSet, types: new Map(), parent: null };
        const unitLexicalScope = { symbols: unitSymbolSet, types: unitTypesMap, parent: rootLexicalScope };

        const checkCtx = {
            unitName: unit.name,
            genericParams: unit.genericParams || [],
            threads,
            currentThread: null,
            currentScope: null,
            lexicalScope: unitLexicalScope,
            sourceFile: unit._sourceFile,
            movedVars: new Set(),
            gpuVars: unitGpuVars,
            inGpuContext: false
        };

        for (const node of unit.body) {
            this.checkNode(node, checkCtx);
        }
    }

    buildScopeTree(statements, parentScope) {
        for (const stmt of statements) {
            if (stmt.type === 'NamedBlockDeclaration') {
                const scope = {
                    name: stmt.name,
                    node: stmt,
                    parent: parentScope,
                    children: new Map()
                };
                stmt.fullStateName = this.getFlatStateName(scope);
                parentScope.children.set(stmt.name, scope);
                this.buildScopeTree(stmt.body, scope);
            }
        }
    }

    checkCatchClauses(catchClauses, ctx) {
        if (!catchClauses || catchClauses.length === 0) return;
        for (const c of catchClauses) {
            if (c.errorType && !this.isValidType(c.errorType, ctx)) {
                this.error(`Exception type '${c.errorType}' is not defined`, c, ctx);
            }
            const varName = c.paramName || c.varName;
            const catchScope = {
                symbols: new Set(varName ? [varName] : []),
                types: new Map(varName ? [[varName, c.errorType || 'Exception']] : []),
                parent: ctx.lexicalScope
            };
            this.checkNodeBlock(c.body, { ...ctx, lexicalScope: catchScope });
        }
    }

    checkNode(node, ctx) {
        if (!node) return null;

        if (node.type === 'BehaviorDeclaration') {
            if (node.behaviorType === 'parallel') {
                for (const stmt of node.body) {
                    if (stmt.type === 'NamedBlockDeclaration') {
                        const threadLexicalScope = { symbols: new Set(), types: new Map(), parent: ctx.lexicalScope };
                        const threadScope = ctx.threads.get(stmt.name);
                        const nextCtx = { ...ctx, currentThread: stmt.name, currentScope: threadScope, lexicalScope: threadLexicalScope, movedVars: new Set(), gpuVars: new Set(ctx.gpuVars || []) };
                        this._checkStateTransitions(stmt.transitions, threadScope, threadScope, nextCtx);
                        this.checkNodeBlock(stmt.body, nextCtx);
                        this.checkCatchClauses(stmt.catchClauses, nextCtx);
                    } else {
                        this.checkNode(stmt, ctx);
                    }
                }
            } else {
                const hasNamedBlocks = node.body.some(s => s.type === 'NamedBlockDeclaration');
                if (hasNamedBlocks) {
                    const rootScope = ctx.threads.get(ctx.unitName);
                    const nextCtx = { ...ctx, currentThread: ctx.unitName, currentScope: rootScope, movedVars: new Set(), gpuVars: new Set(ctx.gpuVars || []) };
                    this._checkStateTransitions(node.transitions, rootScope, rootScope, nextCtx);
                    this.checkNodeBlock(node.body, nextCtx);
                } else {
                    const behScope = { symbols: new Set(), types: new Map(), parent: ctx.lexicalScope };
                    this.checkNodeBlock(node.body, { ...ctx, lexicalScope: behScope, movedVars: new Set(), gpuVars: new Set(ctx.gpuVars || []) });
                }
            }
            this.checkCatchClauses(node.catchClauses, ctx);
        } else if (node.type === 'NamedBlockDeclaration') {
            const stateLexicalScope = { symbols: new Set(), types: new Map(), parent: ctx.lexicalScope };
            const childScope = ctx.currentScope ? ctx.currentScope.children.get(node.name) : null;
            const nextCtx = { ...ctx, currentScope: childScope, lexicalScope: stateLexicalScope, movedVars: new Set(), gpuVars: new Set(ctx.gpuVars || []) };
            this._checkStateTransitions(node.transitions, childScope, ctx.currentScope, nextCtx);
            this.checkNodeBlock(node.body, nextCtx);
            this.checkCatchClauses(node.catchClauses, nextCtx);
        } else if (node.type === 'StateHookDeclaration') {
            this._checkStateHook(node, ctx);
        } else if (node.type === 'EntryDeclaration' || node.type === 'ExitDeclaration') {
            const hookScope = { symbols: new Set(), types: new Map(), parent: ctx.lexicalScope };
            this.checkNodeBlock(node.body, { ...ctx, lexicalScope: hookScope, movedVars: new Set(), gpuVars: new Set(ctx.gpuVars || []) });
        } else if (node.type === 'GotoStatement') {
            this.resolveGoto(node, ctx);
        } else if (node.type === 'GuardGotoStatement') {
            this.checkNode(node.condition, ctx);
            this.resolveGoto(node, ctx);
        } else if (node.type === 'DoStatement') {
            if (node._fromMidBlockCatch) {
                this.checkNodeBlock(node.body, ctx);
            } else {
                const doScope = { symbols: new Set(), types: new Map(), parent: ctx.lexicalScope };
                this.checkNodeBlock(node.body, { ...ctx, lexicalScope: doScope });
            }
            this.checkCatchClauses(node.catchClauses, ctx);
        } else if (node.type === 'DecoratedBlockStatement') {
            const isGpu = this._hasGpuDecorator(node);
            const blockLexicalScope = { symbols: new Set(), types: new Map(), parent: ctx.lexicalScope };
            const blockCtx = { ...ctx, lexicalScope: blockLexicalScope, inGpuBlock: isGpu || ctx.inGpuBlock, inGpuContext: isGpu || ctx.inGpuContext };
            this.checkNodeBlock(node.body, blockCtx);
            node._isGpuBlock = isGpu;
        } else if (node.type === 'DeferStatement') {
            const deferScope = { symbols: new Set(), types: new Map(), parent: ctx.lexicalScope };
            this.checkNodeBlock(node.body, { ...ctx, lexicalScope: deferScope });
        } else if (node.type === 'ThrowStatement') {
            this.checkNode(node.argument, ctx);
        } else if (node.type === 'SuperCallStatement') {
            for (const arg of node.args || []) {
                this.checkNode(arg.value ?? arg, ctx);
            }
        } else if (node.type === 'MethodDeclaration' || node.type === 'ConstructorDeclaration') {
            if (node.type === 'MethodDeclaration' && node.isInherit) {
                if (node.name === 'destructor') {
                    this.error("'inherit' cannot be applied to destructor", node, ctx);
                }
                if (node.returnType && node.returnType !== 'void') {
                    this.error(`'inherit' method '${node.name}' must return void, got '${node.returnType}'`, node, ctx);
                }
            }
            const methodLexicalScope = { symbols: new Set(), types: new Map(), parent: ctx.lexicalScope };
            const methodGpuVars = new Set(ctx.gpuVars || []);
            for (const p of node.parameters || []) {
                if (p.varType && p.varType !== 'auto' && !this.isValidType(p.varType, ctx)) {
                    this.error(`Type '${p.varType}' is not defined`, p, ctx);
                }
                if (p.defaultValue) {
                    if (!(p.varType && p.varType !== 'auto' && this._coerceAggregate(p.defaultValue, p.varType, ctx))) {
                        this.checkNode(p.defaultValue, ctx);
                    }
                }
                methodLexicalScope.symbols.add(p.name);
                methodLexicalScope.types.set(p.name, p.varType || 'auto');
                if (p.isGpu) {
                    methodGpuVars.add(p.name);
                }
            }
            if (node.returnType && node.returnType !== 'void' && node.returnType !== 'auto') {
                if (!this.isValidType(node.returnType, ctx)) {
                    this.error(`Type '${node.returnType}' is not defined`, node, ctx);
                }
            }
            const nextCtx = {
                ...ctx,
                lexicalScope: methodLexicalScope,
                currentMethod: node,
                movedVars: new Set(),
                gpuVars: methodGpuVars,
                inGpuContext: Boolean(ctx.inGpuContext || this._hasGpuDecorator(node))
            };
            this._checkPreconditionGuard(node, nextCtx);
            const prevReturnType = this.currentReturnType;
            this.currentReturnType = node.returnType || 'void';
            try {
                this.checkNodeBlock(node.body, nextCtx);
                this.checkCatchClauses(node.catchClauses, nextCtx);
            } finally {
                this.currentReturnType = prevReturnType;
            }
        } else if (node.type === 'ReturnStatement') {
            if (node.argument) {
                if (this.currentReturnType && this.currentReturnType !== 'void' && this.currentReturnType !== 'auto' &&
                    this._coerceAggregate(node.argument, this.currentReturnType, ctx)) {
                    return this.currentReturnType;
                }
                const valType = this.checkNode(node.argument, ctx);
                if (this.currentReturnType && this.currentReturnType !== 'void' && this.currentReturnType !== 'auto' &&
                    valType && valType !== 'auto' && valType !== 'null' && valType !== this.currentReturnType) {
                    const basicTypes = ['int32', 'float32', 'string', 'bool'];
                    if (basicTypes.includes(this.currentReturnType) && basicTypes.includes(valType) &&
                        !this.isTypeCompatible(this.currentReturnType, valType)) {
                        this.error(`Return type mismatch: cannot return '${valType}' from function returning '${this.currentReturnType}'`, node, ctx);
                    }
                }
                return valType;
            }
            return 'void';
        } else if (node.type === 'LoopStatement') {
            const loopLexicalScope = { symbols: new Set(), types: new Map(), parent: ctx.lexicalScope };
            this.checkNodeBlock(node.body, { ...ctx, lexicalScope: loopLexicalScope });
        } else if (node.type === 'WhileStatement') {
            this.checkNode(node.test, ctx);
            const blockLexicalScope = { symbols: new Set(), types: new Map(), parent: ctx.lexicalScope };
            this.checkNodeBlock(node.body, { ...ctx, lexicalScope: blockLexicalScope });
        } else if (node.type === 'ForStatement') {
            this._checkParallelAffinity(node, node.isParallelRequested, ctx);
            const forScope = { symbols: new Set(), types: new Map(), parent: ctx.lexicalScope };
            const forCtx = { ...ctx, lexicalScope: forScope, inGpuContext: Boolean(ctx.inGpuContext || this._hasGpuDecorator(node)) };
            if (node.init) this.checkNode(node.init, forCtx);
            if (node.test) this.checkNode(node.test, forCtx);
            if (node.update) this.checkNode(node.update, forCtx);
            this.checkNodeBlock(node.body, forCtx);
            if (node.isParallelRequested) {
                const loopVar = node.init?.name || node.init?.target?.name || null;
                node.isDataIndependent = this.analyzeForIndependence(node, forCtx, loopVar);
            }
        } else if (node.type === 'ForRangeStatement') {
            this._checkParallelAffinity(node, node.isParallel, ctx);
            this.checkNode(node.start, ctx);
            this.checkNode(node.end, ctx);
            if (node.varType && !this.isValidType(node.varType, ctx)) {
                this.error(`Type '${node.varType}' is not defined`, node, ctx);
            }
            const isGpuOuter = !node._isCollapsedGpuInner && (this._hasGpuDecorator(node) || (ctx.inGpuBlock && node.isParallel));
            if (isGpuOuter && Array.isArray(node.body) && node.body.length === 1 &&
                node.body[0].type === 'ForRangeStatement' && this._hasGpuDecorator(node.body[0])) {
                node._gpuCollapsedInner = node.body[0];
                node.body[0]._isCollapsedGpuInner = true;
            }
            const forScope = {
                symbols: new Set([node.id]),
                types: new Map([[node.id, node.varType || 'int32']]),
                parent: ctx.lexicalScope
            };
            const forCtx = { ...ctx, lexicalScope: forScope, inGpuContext: Boolean(ctx.inGpuContext || isGpuOuter || this._hasGpuDecorator(node)) };
            this.checkNodeBlock(node.body, forCtx);
            if (node.isParallel && !node._isCollapsedGpuInner) {
                node.isDataIndependent = this.analyzeForIndependence(node, forCtx, node.id);
            }
            if (node.isDistributed && !node._isCollapsedGpuInner) {
                this._analyzeDforLoop(node, forCtx);
            }
            if (isGpuOuter) {
                this._analyzeGpuLoop(node, forCtx);
            }
        } else if (node.type === 'ForInStatement') {
            this._checkParallelAffinity(node, node.isParallel, ctx);
            const iterType = this.checkNode(node.iterable, ctx) || this.resolveType(node.iterable, ctx);
            let elemType = node.varType || 'auto';
            if ((!node.varType || node.varType === 'auto') && iterType && iterType.startsWith('[') && iterType.endsWith(']')) {
                elemType = iterType.slice(1, -1);
            }
            if (node.varType && node.varType !== 'auto' && !this.isValidType(node.varType, ctx)) {
                this.error(`Type '${node.varType}' is not defined`, node, ctx);
            }
            const forInLexicalScope = { symbols: new Set([node.id]), types: new Map([[node.id, elemType]]), parent: ctx.lexicalScope };
            const forCtx = { ...ctx, lexicalScope: forInLexicalScope, inGpuContext: Boolean(ctx.inGpuContext || this._hasGpuDecorator(node)) };
            this.checkNodeBlock(node.body, forCtx);
            if (node.isParallel) {
                node.isDataIndependent = this.analyzeForIndependence(node, forCtx, node.id);
            }
        } else if (node.type === 'InletDeclaration' || node.type === 'OutletDeclaration') {
            if (node.varType && node.varType !== 'auto' && !this.isValidType(node.varType, ctx)) {
                this.error(`Type '${node.varType}' is not defined`, node, ctx);
            }
            if (node.value) {
                if (!(node.varType && node.varType !== 'auto' && this._coerceAggregate(node.value, node.varType, ctx))) {
                    this.checkNode(node.value, ctx);
                }
            }
        } else if (node.type === 'ConnectionChain') {
            for (const c of node.connections) this.checkNode(c, ctx);
        } else if (node.type === 'ConnectionStatement') {
            const extractPortOwner = (expr, exprType) => {
                if (!expr || !exprType || typeof exprType !== 'string') return expr;
                if (exprType.startsWith('inlet ') || exprType.startsWith('[inlet ')) {
                    if (expr.type === 'MemberAccess') return expr.object;
                    if (expr.type === 'IndexAccess' && expr.object?.type === 'MemberAccess') return expr.object.object;
                }
                return expr;
            };
            const applyExitPort = (baseExpr, baseType, exitPort) => {
                const owner = extractPortOwner(baseExpr, baseType);
                let outExpr = {
                    type: 'MemberAccess',
                    object: owner,
                    member: exitPort.name,
                    line: node.line,
                    column: node.column
                };
                if (exitPort.index) {
                    outExpr = {
                        type: 'IndexAccess',
                        object: outExpr,
                        index: exitPort.index,
                        line: node.line,
                        column: node.column
                    };
                }
                return outExpr;
            };

            let leftType = this.checkNode(node.left, ctx) || this.resolveType(node.left, ctx);
            if (node.operator !== '<-') {
                if (node.leftExitPort) {
                    node.left = applyExitPort(node.left, leftType, node.leftExitPort);
                    leftType = this.checkNode(node.left, ctx) || this.resolveType(node.left, ctx);
                } else if (node.fromChain && typeof leftType === 'string' && (leftType.startsWith('inlet ') || leftType.startsWith('[inlet '))) {
                    // Chain continuation `A -> B.inA -> C`: climb from inlet `B.inA` to owning unit `B`
                    node.left = extractPortOwner(node.left, leftType);
                    leftType = this.checkNode(node.left, ctx) || this.resolveType(node.left, ctx);
                }
            }
            let rightType = this.checkNode(node.right, ctx) || this.resolveType(node.right, ctx);
            if (node.operator === '<-' && node.rightExitPort) {
                node.right = applyExitPort(node.right, rightType, node.rightExitPort);
                rightType = this.checkNode(node.right, ctx) || this.resolveType(node.right, ctx);
            }

            if (node.operator === '<-') {
                const leftInfo = this._findDefaultPortInfo(leftType, 'inlet');
                if (leftInfo.ambiguous) {
                    this.error(`Ambiguous connection target '${leftType}': unit has multiple inlets (${leftInfo.ports.map(p => `'${p}'`).join(', ')}). Specify one explicitly (e.g. '.${leftInfo.ports[0]}')`, node, ctx);
                } else if (leftInfo.port) {
                    node._resolvedLeftPort = leftInfo.port;
                }
                const rightInfo = this._findDefaultPortInfo(rightType, 'outlet');
                if (rightInfo.ambiguous) {
                    this.error(`Ambiguous connection source '${rightType}': unit has multiple outlets (${rightInfo.ports.map(p => `'${p}'`).join(', ')}). Specify one explicitly (e.g. '.${rightInfo.ports[0]}')`, node, ctx);
                } else if (rightInfo.port) {
                    node._resolvedRightPort = rightInfo.port;
                }
            } else {
                const leftInfo = this._findDefaultPortInfo(leftType, 'outlet');
                if (leftInfo.ambiguous) {
                    this.error(`Ambiguous connection source '${leftType}': unit has multiple outlets (${leftInfo.ports.map(p => `'${p}'`).join(', ')}). Specify one explicitly (e.g. ':${leftInfo.ports[0]}' or '.${leftInfo.ports[0]}')`, node, ctx);
                } else if (leftInfo.port) {
                    node._resolvedLeftPort = leftInfo.port;
                }
                const rightInfo = this._findDefaultPortInfo(rightType, 'inlet');
                if (rightInfo.ambiguous) {
                    this.error(`Ambiguous connection target '${rightType}': unit has multiple inlets (${rightInfo.ports.map(p => `'${p}'`).join(', ')}). Specify one explicitly (e.g. '.${rightInfo.ports[0]}')`, node, ctx);
                } else if (rightInfo.port) {
                    node._resolvedRightPort = rightInfo.port;
                }
            }
        } else if (node.type === 'NotifyStatement') {
            this.checkNode(node.object, ctx);
            for (const arg of node.args || []) this.checkNode(arg.value ?? arg, ctx);
        } else if (node.type === 'BroadcastStatement') {
            for (const arg of node.args || []) this.checkNode(arg.value ?? arg, ctx);
        } else if (node.type === 'RequestExpression' || node.type === 'RequestStatement') {
            this.checkNode(node.object, ctx);
            for (const arg of node.args || []) this.checkNode(arg.value ?? arg, ctx);
            return this.resolveType(node, ctx);
        } else if (node.type === 'OnUpdateStatement') {
            this.checkNode(node.object, ctx);
            const symbols = new Set(ctx.lexicalScope.symbols);
            const types = new Map();
            if (node.parameter) {
                symbols.add(node.parameter.name);
                types.set(node.parameter.name, node.parameter.varType || 'auto');
            }
            const blockLexicalScope = { symbols, types, parent: ctx.lexicalScope };
            this.checkNodeBlock(node.body, { ...ctx, lexicalScope: blockLexicalScope });
        } else if (node.type === 'IfStatement') {
            this.checkNode(node.test, ctx);
            const blockLexicalScope = { symbols: new Set(), types: new Map(), parent: ctx.lexicalScope };
            this.checkNodeBlock(node.consequent, { ...ctx, lexicalScope: blockLexicalScope });
            if (node.alternate) {
                const altLexicalScope = { symbols: new Set(), types: new Map(), parent: ctx.lexicalScope };
                this.checkNodeBlock(node.alternate, { ...ctx, lexicalScope: altLexicalScope });
            }
        } else if (node.type === 'MatchExpression') {
            const scrutType = this.checkNode(node.scrutinee, ctx) || this.resolveType(node.scrutinee, ctx);
            node._scrutineeType = scrutType;
            let inferredArmType = null;

            const isConstInScope = (name) => {
                let sc = ctx.lexicalScope;
                while (sc) {
                    if (sc.constants && sc.constants.has(name)) return true;
                    sc = sc.parent;
                }
                return this.globalConstants?.has?.(name) || false;
            };

            for (const arm of node.arms || []) {
                const armScope = { symbols: new Set(), types: new Map(), parent: ctx.lexicalScope };
                const armCtx = { ...ctx, lexicalScope: armScope };

                for (const pat of arm.patterns || []) {
                    if (pat.kind === 'type') {
                        if (!this.isValidType(pat.targetType, ctx)) {
                            this.error(`Type '${pat.targetType}' is not defined${this._suggestImportHint(pat.targetType)}`, pat, ctx);
                        }
                        armScope.symbols.add(pat.name);
                        armScope.types.set(pat.name, pat.targetType);
                    } else if (pat.kind === 'binding') {
                        if (isConstInScope(pat.name)) {
                            pat.isConstRef = true;
                        } else {
                            armScope.symbols.add(pat.name);
                            armScope.types.set(pat.name, scrutType || 'auto');
                        }
                    } else if (pat.kind === 'literal') {
                        this.checkNode(pat.value, armCtx);
                    } else if (pat.kind === 'range') {
                        this.checkNode(pat.start, armCtx);
                        this.checkNode(pat.end, armCtx);
                    }
                }

                if (arm.guard) {
                    const gType = this.checkNode(arm.guard, armCtx) || this.resolveType(arm.guard, armCtx);
                    const boolOps = new Set(['==', '!=', '<', '<=', '>', '>=', '&&', '||']);
                    if (arm.guard.type === 'BinaryExpression' && !boolOps.has(arm.guard.operator)) {
                        this.error(`Match guard must evaluate to 'bool', got operator '${arm.guard.operator}'`, arm.guard, armCtx);
                    } else if (gType && gType !== 'auto' && gType !== 'unknown' && gType !== 'bool' && gType !== 'Bool') {
                        this.error(`Match guard must evaluate to 'bool', got '${gType}'`, arm.guard, armCtx);
                    }
                }

                const stmts = arm.body || [];
                for (let i = 0; i < stmts.length; i++) {
                    const st = stmts[i];
                    const isLast = (i === stmts.length - 1);
                    if (!node.isStatement && isLast && st.type === 'ExpressionStatement') {
                        const t = this.checkNode(st.expression, armCtx) || this.resolveType(st.expression, armCtx);
                        if (t && t !== 'void' && !inferredArmType) inferredArmType = t;
                    } else {
                        const t = this.checkNode(st, armCtx);
                        if (!node.isStatement && isLast && t && t !== 'void' && !inferredArmType) inferredArmType = t;
                    }
                }
            }

            node._resolvedType = node.isStatement ? 'void' : (inferredArmType || 'auto');
            return node._resolvedType;
        } else if (node.type === 'VariableDeclaration') {
            if (node.isInherit) {
                const isClassOrUnitField = Boolean(
                    ctx.unitName &&
                    !ctx.currentMethod &&
                    !ctx.currentThread &&
                    !ctx.currentScope &&
                    ctx.lexicalScope?.parent &&
                    ctx.lexicalScope.parent.parent === null
                );
                if (!isClassOrUnitField) {
                    this.error(`'inherit' field '${node.name}' can only be declared inside a class or unit`, node, ctx);
                }
            }
            if (node.varType && node.varType !== 'auto') {
                if (!this.isValidType(node.varType, ctx)) {
                    this.error(`Type '${node.varType}' is not defined${this._suggestImportHint(node.varType)}`, node, ctx);
                }
            }
            if (node.isInherit && !this._isClassOrUnitType(node.varType, null, ctx)) {
                this.error(`'inherit' field '${node.name}' requires a class or unit type, got '${node.varType}'`, node, ctx);
            }

            if (ctx.lexicalScope.symbols.has(node.name)) {
                const isUnitOrClassScope = ctx.unitName && ctx.lexicalScope.parent && ctx.lexicalScope.parent.parent === null;
                const isTopLevelConst = !ctx.unitName && ctx.lexicalScope.parent === null && node.constant;
                if (!isUnitOrClassScope && !isTopLevelConst) {
                    this.error(`Redeclaration of symbol '${node.name}'`, node, ctx);
                }
            }
            let valueType = null;
            if (node.value) {
                if (node.varType && node.varType !== 'auto' && this._coerceAggregate(node.value, node.varType, ctx)) {
                    valueType = node.varType;
                } else {
                    valueType = this.checkNode(node.value, ctx);
                }
            }

            if (node.varType !== 'auto' && valueType && node.varType !== valueType && valueType !== 'null') {
                const isIntToFloatWidening =
                    valueType === 'int32' && (node.varType === 'float32' || node.varType === 'float64' || node.varType === 'float' || node.varType === 'int64' || node.varType === 'uint32' || node.varType === 'uint64');
                const isFloatAlias =
                    (valueType === 'float32' && (node.varType === 'float' || node.varType === 'float64')) ||
                    (valueType === 'int32' && node.varType === 'int');
                const basicTypes = ['int32', 'float32', 'string', 'bool'];
                if (!isIntToFloatWidening && !isFloatAlias && basicTypes.includes(node.varType) && basicTypes.includes(valueType)) {
                    this.error(`Type mismatch: cannot assign '${valueType}' to '${node.varType}'`, node, ctx);
                }
            }

            ctx.lexicalScope.symbols.add(node.name);
            if (!ctx.lexicalScope.types) ctx.lexicalScope.types = new Map();
            ctx.lexicalScope.types.set(node.name, node.varType === 'auto' ? (valueType || 'auto') : node.varType);
            if (node.constant) {
                if (!ctx.lexicalScope.consts) ctx.lexicalScope.consts = new Set();
                ctx.lexicalScope.consts.add(node.name);
            }
            if ((node.isGpu === true || (node.value?.type === 'BufferAllocExpression' && node.value.isGpu === true)) && ctx.gpuVars) {
                ctx.gpuVars.add(node.name);
            }
            if (ctx.movedVars) {
                ctx.movedVars.delete(node.name);
            }
        } else if (node.type === 'DestructuringDeclaration') {
            if (node.value) this.checkNode(node.value, ctx);
            for (let i = 0; i < node.names.length; i++) {
                const name = node.names[i];
                const t = (node.types && node.types[i]) || 'auto';
                if (t !== 'auto' && !this.isValidType(t, ctx)) {
                    this.error(`Type '${t}' is not defined`, node, ctx);
                }
                ctx.lexicalScope.symbols.add(name);
                if (!ctx.lexicalScope.types) ctx.lexicalScope.types = new Map();
                ctx.lexicalScope.types.set(name, t);
            }
        } else if (node.type === 'Assignment') {
            let targetType = null;
            if (node.target.type === 'Identifier') {
                if (node.target.name !== '_') {
                    if (!this.isSymbolDefined(node.target.name, ctx.lexicalScope)) {
                        this.error(`Symbol '${node.target.name}' is not defined`, node, ctx);
                    }
                    let sc = ctx.lexicalScope;
                    while (sc) {
                        if (sc.symbols && sc.symbols.has(node.target.name)) {
                            if (sc.consts && sc.consts.has(node.target.name)) {
                                this.error(`Cannot reassign constant '${node.target.name}'`, node, ctx);
                            }
                            break;
                        }
                        sc = sc.parent;
                    }
                    if (node.operator && node.operator !== '=' && node.operator !== '.=' &&
                        ctx.movedVars && ctx.movedVars.has(node.target.name)) {
                        this.error(`Use of moved variable '${node.target.name}'`, node.target, ctx);
                    }
                    targetType = this.resolveType(node.target, ctx);
                }
            } else {
                targetType = this.checkNode(node.target, ctx) || this.resolveType(node.target, ctx);
            }
            if (node.value) {
                if (!(targetType && targetType !== 'auto' && this._coerceAggregate(node.value, targetType, ctx))) {
                    const valueType = this.checkNode(node.value, ctx);
                    if (targetType && targetType !== 'auto' && valueType && valueType !== 'auto' && valueType !== 'null' && targetType !== valueType) {
                        const basicTypes = ['int32', 'float32', 'string', 'bool'];
                        if (basicTypes.includes(targetType) && basicTypes.includes(valueType) &&
                            !this.isTypeCompatible(targetType, valueType)) {
                            this.error(`Type mismatch: cannot assign '${valueType}' to '${targetType}'`, node, ctx);
                        }
                    }
                }
            }
            if (node.target.type === 'Identifier' && node.target.name !== '_' && ctx.movedVars) {
                ctx.movedVars.delete(node.target.name);
            }
        } else if (node.type === 'Identifier') {
            if (!this.isSymbolDefined(node.name, ctx.lexicalScope)) {
                this.error(`Symbol '${node.name}' is not defined${this._suggestImportHint(node.name)}`, node, ctx);
            }
            if (ctx.movedVars && ctx.movedVars.has(node.name)) {
                this.error(`Use of moved variable '${node.name}'`, node, ctx);
            }
            return this.resolveType(node, ctx);
        } else if (node.type === 'IndexAccess') {
            if (!ctx.inGpuContext && ctx.gpuVars && ctx.gpuVars.size > 0) {
                const rootName = this._rootIdentName(node.object);
                if (rootName && ctx.gpuVars.has(rootName)) {
                    this.error(
                        `Cannot index @gpu Buffer '${rootName}' directly from CPU code; use inside @gpu or call .fromDevice()`,
                        node,
                        ctx
                    );
                }
            }
            this.checkNode(node.object, ctx);
            this.checkNode(node.index, ctx);
            return this.resolveType(node, ctx);
        } else if (node.type === 'SliceExpression') {
            this.checkNode(node.object, ctx);
            if (node.start) this.checkNode(node.start, ctx);
            if (node.stop) this.checkNode(node.stop, ctx);
            if (node.step) this.checkNode(node.step, ctx);
            return this.resolveType(node, ctx);
        } else if (node.type === 'ListAllocExpression') {
            if (!this.isValidType(node.elementType, ctx)) {
                this.error(`Type '${node.elementType}' is not defined`, node, ctx);
            }
            if (Array.isArray(node.dims) && node.dims.length > 0) {
                for (const dim of node.dims) {
                    this.checkNode(dim, ctx);
                }
            } else if (node.size) {
                this.checkNode(node.size, ctx);
            }
            if (node.initValue) {
                this.checkNode(node.initValue, ctx);
            }
            return `[${node.elementType}]`;
        } else if (node.type === 'BufferAllocExpression') {
            if (!this.isValidType(node.elementType, ctx)) {
                this.error(`Type '${node.elementType}' is not defined`, node, ctx);
            }
            for (const dim of node.dims || []) {
                this.checkNode(dim, ctx);
            }
            if (node.initValue) {
                this.checkNode(node.initValue, ctx);
            }
            return `Buffer<${node.elementType}>`;
        } else if (node.type === 'MoveExpression') {
            const exprType = this.checkNode(node.expression, ctx) || this.resolveType(node.expression, ctx);
            if (node.expression?.type === 'Identifier' && ctx.movedVars) {
                ctx.movedVars.add(node.expression.name);
            }
            return exprType;
        } else if (node.type === 'ExpressionStatement') {
            if (node.expression && (node.expression.type === 'BufferAllocExpression' || node.expression.type === 'ListAllocExpression')) {
                this.error(`Allocated buffer/list result is discarded; assign it to a variable (or '_ = ...')`, node, ctx);
            }
            return this.checkNode(node.expression, ctx);
        } else if (node.type === 'ListLiteral') {
            let elemT = 'auto';
            for (const el of node.elements || []) {
                const t = this.checkNode(el, ctx);
                if (elemT === 'auto' && t) elemT = t;
            }
            return `[${elemT}]`;
        } else if (node.type === 'DictLiteral') {
            if (node._coercedType) return node._coercedType;
            let kT = 'auto', vT = 'auto';
            for (const pair of node.pairs || []) {
                const kt = this.checkNode(pair.key, ctx);
                const vt = this.checkNode(pair.value, ctx);
                if (kT === 'auto' && kt) kT = kt;
                if (vT === 'auto' && vt) vT = vt;
            }
            return `{${kT}: ${vT}}`;
        } else if (node.type === 'AggregateLiteral') {
            if (node._coercedType) return node._coercedType;
            this.error(`Cannot infer target type for composite literal '{ ... }'; add a type annotation`, node, ctx);
        } else if (node.type === 'UpdateExpression') {
            this.checkNode(node.argument, ctx);
        } else if (node.type === 'MemberAccess') {
            const objType = this.checkNode(node.object, ctx);
            if (node.object?.type === 'Identifier') {
                const nsFile = this._getHzNamespaceFile(node.object.name, ctx);
                if (nsFile) {
                    node._isHzNamespaceAccess = true;
                    const sym = this._findHzNamespaceSymbol(nsFile, node.member);
                    if (!sym) {
                        this.error(`Symbol '${node.member}' does not exist in module '${node.object.name}'`, node, ctx);
                    }
                    return sym.kind === 'function' ? 'function' : node.member;
                }
            }
            if (objType && typeof objType === 'string' && objType.startsWith('Future<')) {
                if (node.member === 'get') {
                    this.error(`Cannot call '.get()' on a Future. Use the '.=' operator instead.`, node, ctx);
                }
            }

            const resolvedObjType = this.resolveType(node.object, ctx);
            if (node.member === 'as') {
                return 'function';
            }
            if ((node.member === 'getChildren' || node.member === 'getOffspring') &&
                this._isClassOrUnitType(resolvedObjType, node.object, ctx)) {
                return 'function';
            }
            if (resolvedObjType) {
                if ((resolvedObjType === 'string' || resolvedObjType === 'String') && STRING_BUILTIN_METHODS.has(node.member)) {
                    node._isStringMethod = true;
                    return 'function';
                }
                if (resolvedObjType.startsWith('[') && resolvedObjType.endsWith(']')) {
                    const elemType = resolvedObjType.slice(1, -1).trim();
                    if (NUMERIC_LIST_METHODS.has(node.member)) {
                        if (elemType !== 'auto' && !NUMERIC_TYPES.has(elemType)) {
                            this.error(`Numeric method '${node.member}' requires a numeric list, got '${resolvedObjType}'`, node, ctx);
                        }
                        return 'function';
                    }
                    if (FUNCTIONAL_LIST_METHODS.has(node.member)) {
                        return 'function';
                    }
                    if (LIST_BUILTIN_METHODS.has(node.member)) {
                        return node.member === 'length' ? 'int32' : 'function';
                    }
                }
                const bufElemType = this._getBufferElemType(resolvedObjType);
                if (bufElemType !== null && BUFFER_BUILTIN_METHODS.has(node.member)) {
                    return node.member === 'length' ? 'int32' : 'function';
                }
                const sharedInnerType = this._getSharedInnerType(resolvedObjType);
                if (sharedInnerType !== null && SHARED_BUILTIN_METHODS.has(node.member)) {
                    return 'function';
                }
                let memberExists = false;
                const baseObjType = this._stripGenericArgs(resolvedObjType);

                const mod = ModuleRegistry.getModule(resolvedObjType);
                if (mod) {
                    if (
                        mod.symbols[node.member] !== undefined ||
                        (mod.namespacePrefixes && mod.namespacePrefixes.includes(`${mod.name}.${node.member}`)) ||
                        Object.keys(mod.symbols).some(k => k.startsWith(`${node.member}.`))
                    ) {
                        memberExists = true;
                    }
                } else if (this.structs.has(baseObjType)) {
                    const structDecl = this.structs.get(baseObjType);
                    const props = structDecl.members || structDecl.properties || [];
                    if (props.some(m => m.name === node.member)) memberExists = true;
                } else if (this.units.has(baseObjType)) {
                    if (this.findUnitOrClassMember(resolvedObjType, node.member) || node.member === 'kill' || node.member === 'waitUntilKilled' || node.member === 'uuid' || node.member === 'getType' || node.member === 'isAlive') {
                        memberExists = true;
                    }
                } else if (this.classes.has(baseObjType)) {
                    if (this.findUnitOrClassMember(resolvedObjType, node.member) || node.member === 'getType' || node.member === 'isAlive') {
                        memberExists = true;
                    }
                } else if (baseObjType === 'State') {
                    if (['name', 'path', 'parent', 'children', 'siblings', 'isEmpty'].includes(node.member)) {
                        memberExists = true;
                    }
                } else if (BUILTIN_EXCEPTION_TYPES.includes(baseObjType)) {
                    if (node.member === 'message' || node.member === 'get_message' || node.member === 'getMessage' || node.member === 'toString') {
                        memberExists = true;
                    }
                } else {
                    let typeName = baseObjType;
                    let targetMod = null;
                    if (typeName.includes('.')) {
                        const parts = typeName.split('.');
                        const modName = parts.slice(0, -1).join('.');
                        typeName = parts[parts.length - 1];
                        targetMod = ModuleRegistry.getModule(modName);
                    }

                    const modsToCheck = targetMod ? [targetMod] : ModuleRegistry.allModules();
                    for (const systemMod of modsToCheck) {
                        const sym = systemMod.symbols[typeName];
                        if (sym && (sym.type === 'Struct' || sym.type === 'Unit' || sym.type === 'Class' || sym.type === 'Namespace')) {
                            const snake = node.member.replace(/([A-Z])/g, '_$1').toLowerCase();
                            const camel = node.member.replace(/_([a-z])/g, g => g[1].toUpperCase());

                            const hasProp = sym.properties && (sym.properties[node.member] !== undefined || sym.properties[snake] !== undefined || sym.properties[camel] !== undefined);
                            const hasMethod = sym.methods && (sym.methods[node.member] !== undefined || sym.methods[snake] !== undefined || sym.methods[camel] !== undefined);
                            const hasInlet = sym.inlets && (sym.inlets[node.member] !== undefined || sym.inlets[snake] !== undefined || sym.inlets[camel] !== undefined);
                            const hasOutlet = sym.outlets && (sym.outlets[node.member] !== undefined || sym.outlets[snake] !== undefined || sym.outlets[camel] !== undefined);

                            if (hasProp || hasMethod || hasInlet || hasOutlet || ((sym.type === 'Unit' || sym.type === 'Class') && node.member === 'isAlive')) {
                                memberExists = true;
                            }
                            break;
                        }
                    }
                }

                if (!memberExists && resolvedObjType !== 'auto' && resolvedObjType !== 'BaseUnit') {
                    const sliceBroadcast = this._trySliceBroadcastMember(node, ctx);
                    if (sliceBroadcast) {
                        return sliceBroadcast.info.isMethod ? 'function' : `[${sliceBroadcast.info.returnType}]`;
                    }
                    const builtins = ['length', 'append', 'remove', 'removeAt', 'contains', 'toString', 'getType', 'slice', 'sort', 'get', 'size'];
                    if (resolvedObjType.startsWith('inlet ')) {
                        builtins.push('onUpdate', 'next', 'pending', 'close', 'isOpen');
                    } else if (resolvedObjType.startsWith('outlet ')) {
                        builtins.push('onUpdate');
                    } else if (resolvedObjType === 'Future' || resolvedObjType.startsWith('Future<')) {
                        builtins.push('cancel', 'isDone', 'isCancelled', 'valid');
                    }
                    if (!builtins.includes(node.member)) {
                        this.error(`Member '${node.member}' does not exist on type '${resolvedObjType}'`, node, ctx);
                    }
                }
            }
            return this.resolveType(node, ctx);
        } else if (node.type === 'IntegerLiteral') {
            return 'int32';
        } else if (node.type === 'FloatLiteral') {
            return 'float32';
        } else if (node.type === 'StringLiteral') {
            return 'string';
        } else if (node.type === 'CharacterLiteral') {
            return 'char';
        } else if (node.type === 'BooleanLiteral') {
            return 'bool';
        } else if (node.type === 'NullLiteral') {
            return 'null';
        } else if (node.type === 'VoidLiteral') {
            return 'void';
        } else if (node.type === 'FunctionCall') {
            this.checkNode(node.callee, ctx);

            if (node.callee.type === 'MemberAccess' && node.callee.member === 'as') {
                if (!node.typeArgs || node.typeArgs.length !== 1) {
                    this.error(`'.as<T>()' requires exactly 1 type argument, e.g. expr.as<float32>()`, node, ctx);
                }
                if ((node.args || node.arguments || []).length !== 0) {
                    this.error(`'.as<T>()' takes no arguments`, node, ctx);
                }
                const targetType = node.typeArgs[0];
                if (!this.isValidType(targetType, ctx)) {
                    this.error(`Type '${targetType}' is not defined${this._suggestImportHint(targetType)}`, node, ctx);
                }
                const srcType = this.resolveType(node.callee.object, ctx);
                const isSeq = node.callee.object?.type === 'SliceExpression' ||
                    (typeof srcType === 'string' && srcType.startsWith('[') && srcType.endsWith(']'));
                node._isAsCast = true;
                if (isSeq && !targetType.startsWith('[')) {
                    node._isAsFilterCast = true;
                    node._resolvedReturnType = `[${targetType}]`;
                    return `[${targetType}]`;
                }
                node._resolvedReturnType = targetType;
                return targetType;
            }

            if (node.callee.type === 'MemberAccess' &&
                (node.callee.member === 'getChildren' || node.callee.member === 'getOffspring') &&
                this._isClassOrUnitType(this.resolveType(node.callee.object, ctx), node.callee.object, ctx)) {
                if (!node.typeArgs || node.typeArgs.length !== 1) {
                    this.error(`'${node.callee.member}' requires exactly 1 type argument, e.g. ${node.callee.member}<T>()`, node, ctx);
                }
                if ((node.args || node.arguments || []).length !== 0) {
                    this.error(`'${node.callee.member}' takes no arguments`, node, ctx);
                }
                const targetType = node.typeArgs[0];
                if (!this.isValidType(targetType, ctx)) {
                    this.error(`Type '${targetType}' is not defined${this._suggestImportHint(targetType)}`, node, ctx);
                }
                node._isHierarchyQuery = node.callee.member;
                node._hierarchyTypeArg = targetType;
                return `[${targetType}]`;
            }

            if (node.callee.type === 'MemberAccess' && node.callee._isStringMethod) {
                node._isStringMethod = true;
            }

            if (node.callee.type === 'MemberAccess' && node.callee._sliceBroadcast) {
                node._sliceBroadcast = true;
                node._sliceElemType = node.callee._sliceElemType;
                node._sliceReturnType = node.callee._sliceMemberInfo?.returnType || 'void';
            }

            // Reorder named arguments / inject defaults for user functions, structs, classes & units
            let targetParams = null;
            const calleeStr = this.getCalleeString(node.callee);
            if (node._sliceBroadcast) {
                targetParams = node.callee._sliceMemberInfo?.params || null;
            } else if (calleeStr === 'Random.Uniform' || calleeStr === 'Random.uniform' || calleeStr === 'Random.uniformInt') {
                targetParams = [
                    { name: 'from', varType: 'float32', defaultValue: null },
                    { name: 'to', varType: 'float32', defaultValue: null }
                ];
            } else if (node.callee.type === 'Identifier') {
                const base = this._stripGenericArgs(node.callee.name);
                if (this.functions.has(base)) {
                    targetParams = this.functions.get(base).parameters;
                } else if (this.structs.has(base)) {
                    const structDecl = this.structs.get(base);
                    const gParams = structDecl.genericParams || [];
                    const gArgs = this._extractGenericArgs(node.callee.name);
                    targetParams = (structDecl.members || []).map(m => ({
                        name: m.name,
                        varType: this._substituteGenerics(m.varType, gParams, gArgs),
                        defaultValue: m.value
                    }));
                } else if (ctx?.unitName) {
                    const m = this.findUnitOrClassMember(ctx.unitName, base);
                    if (m && m.type === 'MethodDeclaration') targetParams = m.parameters;
                }
            } else if (node.callee.type === 'MemberAccess') {
                if (node.callee._isHzNamespaceAccess) {
                    const nsFile = this._getHzNamespaceFile(node.callee.object.name, ctx);
                    const sym = this._findHzNamespaceSymbol(nsFile, node.callee.member);
                    if (sym?.kind === 'function') {
                        targetParams = sym.decl.parameters;
                    } else if (sym?.kind === 'struct') {
                        const structDecl = sym.decl;
                        const gParams = structDecl.genericParams || [];
                        const gArgs = this._extractGenericArgs(node.callee.member);
                        targetParams = (structDecl.members || []).map(m => ({
                            name: m.name,
                            varType: this._substituteGenerics(m.varType, gParams, gArgs),
                            defaultValue: m.value
                        }));
                    } else if (sym && (sym.kind === 'class' || sym.kind === 'unit')) {
                        const ctor = (sym.decl.body || []).find(e => e.type === 'ConstructorDeclaration');
                        if (ctor) targetParams = ctor.parameters;
                    }
                } else {
                    const objType = this.resolveType(node.callee.object, ctx);
                    if (objType) {
                        const base = this._stripGenericArgs(objType);
                        if (this.units.has(base) || this.classes.has(base)) {
                            const m = this.findUnitOrClassMember(objType, node.callee.member);
                            if (m && m.type === 'MethodDeclaration') {
                                const entry = this.units.get(base) || this.classes.get(base);
                                const decl = entry?.node || entry;
                                const gParams = decl?.genericParams || [];
                                const gArgs = this._extractGenericArgs(objType);
                                targetParams = (m.parameters || []).map(p => ({
                                    ...p,
                                    varType: this._substituteGenerics(p.varType, gParams, gArgs)
                                }));
                            }
                        } else {
                            for (const mod of ModuleRegistry.allModules()) {
                                const sym = mod.symbols?.[base];
                                if (sym?.methods?.[node.callee.member]?.parameters) {
                                    targetParams = sym.methods[node.callee.member].parameters;
                                    break;
                                }
                            }
                        }
                    }
                }
            }

            if (targetParams) {
                node.args = this._reorderNamedArgs(node.args || [], targetParams, node, ctx);
            }

            const checkedArgTypes = [];
            for (let i = 0; i < (node.args || []).length; i++) {
                const arg = node.args[i];
                const argExpr = arg.value ?? arg;
                const paramType = targetParams?.[i]?.varType;
                if (paramType && paramType !== 'auto' && this._coerceAggregate(argExpr, paramType, ctx)) {
                    checkedArgTypes.push(paramType);
                    continue;
                }
                const argType = this.checkNode(argExpr, ctx);
                checkedArgTypes.push(argType);
                if (node.callee?._isHzNamespaceAccess && paramType && paramType !== 'auto' && argType && !this.isTypeCompatible(paramType, argType)) {
                    this.error(
                        `Type mismatch for argument '${targetParams[i].name}' in '${node.callee.object.name}.${node.callee.member}': expected '${paramType}', got '${argType}'`,
                        argExpr,
                        ctx
                    );
                }
            }

            // Generic function type-argument inference, bound checking & return type substitution
            if (node.callee.type === 'Identifier') {
                const fnBase = this._stripGenericArgs(node.callee.name);
                if (fnBase === 'Shared') {
                    const explicitArg = (node.typeArgs && node.typeArgs[0]) || this._extractGenericArgs(node.callee.name)[0];
                    const inner = explicitArg || checkedArgTypes[0] || 'auto';
                    node._resolvedReturnType = `Shared<${inner}>`;
                    return node._resolvedReturnType;
                }
                const fnDecl = this.functions.get(fnBase);
                if (fnDecl && fnDecl.genericParams && fnDecl.genericParams.length > 0) {
                    let gArgs = (node.typeArgs && node.typeArgs.length > 0)
                        ? node.typeArgs
                        : this._extractGenericArgs(node.callee.name);
                    if (!gArgs || gArgs.length === 0) {
                        gArgs = this._inferGenericTypeArgs(fnDecl.genericParams, fnDecl.parameters || [], checkedArgTypes);
                    }
                    if (gArgs && gArgs.every(Boolean)) {
                        node._inferredTypeArgs = gArgs;
                        this._checkGenericBounds(fnDecl, gArgs, node, ctx);
                        if (fnDecl.returnType) {
                            node._resolvedReturnType = this._substituteGenerics(fnDecl.returnType, fnDecl.genericParams, gArgs);
                        }
                    }
                } else if (this.structs.has(fnBase)) {
                    const stDecl = this.structs.get(fnBase);
                    const gArgs = (node.typeArgs && node.typeArgs.length > 0)
                        ? node.typeArgs
                        : this._extractGenericArgs(node.callee.name);
                    if (stDecl.genericParams?.length > 0 && gArgs?.length > 0) {
                        this._checkGenericBounds(stDecl, gArgs, node, ctx);
                    }
                }
            }

            return this.resolveType(node, ctx);
        } else if (node.type === 'NewExpression') {
            const rawName = typeof node.callee === 'string' ? node.callee : (node.callee.name || '');
            const base = this._stripGenericArgs(rawName);

            if (this.units.has(base) && this.units.get(base).node.isSingleton) {
                this.error(`Cannot instantiate singleton unit '${base}' with 'new'; access '${base}' directly.`, node, ctx);
            }

            let targetParams = null;
            const entry = this.units.get(base) || this.classes.get(base);
            const decl = entry?.node || entry;
            if (decl) {
                const gParams = decl.genericParams || [];
                const gArgs = this._extractGenericArgs(rawName);
                if (gParams.length > 0 && gArgs.length > 0) {
                    this._checkGenericBounds(decl, gArgs, node, ctx);
                }
                const ctor = decl.body.find(e => e.type === 'ConstructorDeclaration');
                if (ctor) {
                    targetParams = (ctor.parameters || []).map(p => ({
                        ...p,
                        varType: this._substituteGenerics(p.varType, gParams, gArgs)
                    }));
                }
            } else {
                for (const mod of ModuleRegistry.allModules()) {
                    const sym = mod.symbols?.[base];
                    if (sym?.constructorParams) {
                        targetParams = sym.constructorParams;
                        break;
                    }
                }
            }

            if (targetParams) {
                node.args = this._reorderNamedArgs(node.args || [], targetParams, node, ctx);
            }

            for (let i = 0; i < (node.args || []).length; i++) {
                const arg = node.args[i];
                const argExpr = arg.value ?? arg;
                const paramType = targetParams?.[i]?.varType;
                if (paramType && paramType !== 'auto' && this._coerceAggregate(argExpr, paramType, ctx)) {
                    continue;
                }
                this.checkNode(argExpr, ctx);
            }

            return this.resolveType(node, ctx);
        } else if (node.type === 'AwaitExpression') {
            this.checkNode(node.expression, ctx);
            if (ctx.currentMethod) ctx.currentMethod.isAsync = true;
            return this.resolveType(node, ctx);
        } else if (node.type === 'AsyncBlockExpression') {
            const innerScope = { symbols: new Set(), types: new Map(), parent: ctx.lexicalScope || null };
            const innerCtx = { ...ctx, lexicalScope: innerScope, expectedReturnType: null, currentMethod: null, movedVars: new Set(ctx.movedVars || []), gpuVars: new Set(ctx.gpuVars || []) };
            this.checkNodeBlock(node.body || [], innerCtx);
            let inferredRet = 'void';
            const scanReturns = (stmts) => {
                for (const s of stmts || []) {
                    if (!s || typeof s !== 'object') continue;
                    if (s.type === 'ReturnStatement' && s.argument) {
                        const t = this.resolveType(s.argument, innerCtx);
                        if (t && t !== 'void' && t !== 'auto') inferredRet = t;
                    }
                    if (Array.isArray(s.body)) scanReturns(s.body);
                    if (Array.isArray(s.consequent)) scanReturns(s.consequent);
                    if (Array.isArray(s.alternate)) scanReturns(s.alternate);
                    else if (s.alternate) scanReturns([s.alternate]);
                }
            };
            scanReturns(node.body || []);
            node.inferredInnerType = inferredRet;
            return `Future<${inferredRet}>`;
        } else if (node.type === 'AwaitParallelExpression') {
            for (const e of node.expressions || []) this.checkNode(e, ctx);
            if (ctx.currentMethod) ctx.currentMethod.isAsync = true;
            return 'void';
        } else if (node.type === 'AsyncJoinExpression' || node.type === 'AsyncRaceExpression') {
            for (const op of node.operands || []) this.checkNode(op, ctx);
            if (ctx.currentMethod) ctx.currentMethod.isAsync = true;
            return null;
        } else if (node.type === 'CatchFallbackExpression') {
            const tryT = this.checkNode(node.tryExpr, ctx);
            const fbT = this.checkNode(node.fallbackExpr, ctx);
            return fbT || tryT;
        } else if (node.type === 'TernaryExpression') {
            this.checkNode(node.test, ctx);
            const thenT = this.checkNode(node.consequent, ctx);
            const elseT = this.checkNode(node.alternate, ctx);
            return thenT || elseT;
        } else if (node.type === 'BreakStatement' || node.type === 'ContinueStatement') {
            return null;
        } else if (node.type === 'UnaryExpression') {
            return this.checkNode(node.operand, ctx);
        } else if (node.type === 'CastExpression') {
            this.checkNode(node.expression, ctx);
            if (!this.isValidType(node.targetType, ctx)) {
                this.error(`Type '${node.targetType}' is not defined${this._suggestImportHint(node.targetType)}`, node, ctx);
            }
            return node.targetType;
        } else if (node.type === 'BinaryExpression') {
            const lt = this.checkNode(node.left, ctx);
            const rt = this.checkNode(node.right, ctx);
            if (['==', '!=', '<', '<=', '>', '>=', '&&', '||'].includes(node.operator)) return 'bool';
            if (lt === 'fixed64' || rt === 'fixed64') return 'fixed64';
            if (lt === 'fixed32' || rt === 'fixed32') return 'fixed32';
            if (lt === 'fixed16' || rt === 'fixed16') return 'fixed16';
            return lt || rt || null;
        } else if (node.type === 'LambdaExpression') {
            const symbols = new Set(ctx.lexicalScope.symbols);
            const types = new Map();
            for (const p of node.parameters || []) {
                symbols.add(p.name);
                types.set(p.name, p.varType || 'auto');
            }
            const blockLexicalScope = { symbols, types, parent: ctx.lexicalScope };
            const prevReturnType = this.currentReturnType;
            this.currentReturnType = node.returnType || null;
            try {
                this.checkNodeBlock(node.body, { ...ctx, currentMethod: null, lexicalScope: blockLexicalScope, movedVars: new Set(ctx.movedVars || []), gpuVars: new Set(ctx.gpuVars || []) });
            } finally {
                this.currentReturnType = prevReturnType;
            }
        } else if (node.type === 'InterpolatedStringLiteral') {
            for (const part of node.parts) {
                if (part.type === 'expression') this.checkNode(part.value, ctx);
            }
            return 'string';
        }
        return null;
    }

    checkNodeBlock(body, ctx) {
        for (const stmt of body || []) {
            if (stmt && (stmt.type === 'BufferAllocExpression' || stmt.type === 'ListAllocExpression')) {
                this.error(`Allocated buffer/list result is discarded; assign it to a variable (or '_ = ...')`, stmt, ctx);
            }
            this.checkNode(stmt, ctx);
        }
    }

    isSymbolDefined(name, lexicalScope) {
        let curr = lexicalScope;
        while (curr) {
            if (curr.symbols.has(name)) return true;
            curr = curr.parent;
        }
        return false;
    }

    resolveGoto(node, ctx) {
        const parts = node.target.split('.');

        if (!ctx.currentThread) {
            const threadName = parts[0];
            const threadScope = ctx.threads?.get(threadName);
            if (!threadScope) {
                this.error(`Goto target '${node.target}' invalid: Thread '${threadName}' not found in unit '${ctx.unitName}'`, node, ctx);
            }
            let scope = threadScope;
            for (let i = 1; i < parts.length; i++) {
                const part = parts[i];
                if (scope.children.has(part)) {
                    scope = scope.children.get(part);
                } else {
                    this.error(`Goto target '${node.target}' invalid: State '${part}' not found in '${scope.name}'`, node, ctx);
                }
            }
            if (scope === threadScope) {
                this.error(`Goto target '${node.target}' invalid: Cannot goto a thread, must specify a state.`, node, ctx);
            }

            node.resolvedThreadName = threadName;
            node.resolvedStateName = this.getFlatStateName(scope);
            return;
        }

        let current = ctx.currentScope;
        for (const part of parts) {
            if (part === 'parent') {
                if (!current.parent) {
                    this.error(`Goto target '${node.target}' invalid: Cannot use 'parent' at the root of thread '${ctx.currentThread}'`, node, ctx);
                }
                current = current.parent;
            } else {
                if (current.children.has(part)) {
                    current = current.children.get(part);
                } else {
                    this.error(`Goto target '${node.target}' invalid: State '${part}' not found in scope '${current.name}'`, node, ctx);
                }
            }
        }

        if (!current.parent) {
            this.error(`Goto target '${node.target}' invalid: Cannot goto the root of thread '${ctx.currentThread}', must specify a state.`, node, ctx);
        }

        node.resolvedThreadName = ctx.currentThread;
        node.resolvedStateName = this.getFlatStateName(current);
    }

    getFlatStateName(scope) {
        const pathParts = [];
        let curr = scope;
        while (curr) {
            pathParts.push(curr.name);
            curr = curr.parent;
        }
        return pathParts.reverse().join('_');
    }

    _exprUsesIdent(node, identName) {
        if (!node || typeof node !== 'object' || !identName) return false;
        if (node.type === 'Identifier') return node.name === identName;
        for (const key of Object.keys(node)) {
            if (key === '_sourceFile') continue;
            const val = node[key];
            if (Array.isArray(val)) {
                if (val.some(v => this._exprUsesIdent(v, identName))) return true;
            } else if (val && typeof val === 'object' && val.type) {
                if (this._exprUsesIdent(val, identName)) return true;
            }
        }
        return false;
    }

    _exprKey(node) {
        if (!node) return '';
        switch (node.type) {
            case 'Identifier': return node.name;
            case 'IntegerLiteral':
            case 'FloatLiteral': return String(node.value);
            case 'BinaryExpression': return `(${this._exprKey(node.left)} ${node.operator} ${this._exprKey(node.right)})`;
            case 'UnaryExpression': return `(${node.operator}${this._exprKey(node.operand)})`;
            case 'MemberAccess': return `${this._exprKey(node.object)}.${node.member}`;
            case 'IndexAccess': return `${this._exprKey(node.object)}[${this._exprKey(node.index)}]`;
            default: return `<${node.type}>`;
        }
    }

    _rootIdentName(node) {
        if (!node) return null;
        if (node.type === 'Identifier') return node.name;
        if (node.type === 'MemberAccess') return this._rootIdentName(node.object);
        if (node.type === 'IndexAccess') return this._rootIdentName(node.object);
        return null;
    }

    _checkParallelAffinity(node, isParallel, ctx) {
        const intTypes = new Set(['int8', 'int16', 'int32', 'int64', 'uint8', 'uint16', 'uint32', 'uint64', 'int', 'size_t']);
        const floatTypes = new Set(['float32', 'float64', 'float', 'double']);
        const isGpuLoop = this._hasGpuDecorator(node) || Boolean(ctx.inGpuBlock && isParallel);

        if (node.affinity) {
            if (isGpuLoop) {
                this.error("Explicit core affinity '[...]' is not supported on '@gpu'; use '@gpu(cores = 0.5)' or '@gpu(cores = 4)' to limit GPU compute units", node, ctx);
                return;
            }
            if (!isParallel) {
                this.error("Core affinity '[...]' is only allowed on '@parallel' loops", node, ctx);
            }
            const checkIntExpr = (expr, label) => {
                if (!expr) return;
                const t = this.checkNode(expr, ctx) || this.resolveType(expr, ctx);
                if (t && t !== 'any' && t !== 'auto' && !intTypes.has(t)) {
                    this.error(`Core affinity ${label} must be an integer type, got '${t}'`, expr, ctx);
                }
            };
            if (node.affinity.kind === 'slice') {
                checkIntExpr(node.affinity.start, 'slice start');
                checkIntExpr(node.affinity.stop, 'slice stop');
                checkIntExpr(node.affinity.step, 'slice step');
            } else if (node.affinity.kind === 'list') {
                for (const el of (node.affinity.elements || [])) {
                    checkIntExpr(el, 'core index');
                }
            }
        }

        const parseCoresOption = (dec, decLabel) => {
            for (const arg of (dec.args || [])) {
                const argName = arg.name;
                const expr = arg.value ?? arg;
                if (argName !== null && argName !== undefined && argName !== 'cores') {
                    this.error(`Unknown option '${argName}' on '@${decLabel}'; expected 'cores'`, expr, ctx);
                    continue;
                }
                const t = this.checkNode(expr, ctx) || this.resolveType(expr, ctx);
                const isFloat = floatTypes.has(t) || expr.type === 'FloatLiteral';
                const isInt = intTypes.has(t) || expr.type === 'IntegerLiteral' ||
                    (expr.type === 'UnaryExpression' && expr.operator === '-' && expr.argument?.type === 'IntegerLiteral');
                if (!isFloat && !isInt && t !== 'any' && t !== 'auto') {
                    this.error(`'@${decLabel}' cores option must be an integer or float fraction, got '${t}'`, expr, ctx);
                    continue;
                }
                if (expr.type === 'FloatLiteral') {
                    const val = Number(expr.value);
                    if (!(val > 0.0 && val <= 1.0)) {
                        this.error(`'@${decLabel}' float core fraction must be in (0.0, 1.0], got ${val}`, expr, ctx);
                    }
                }
                return { expr, isFloat };
            }
            return null;
        };

        for (const dec of (node.decorators || [])) {
            if (dec.name === 'parallel') {
                const coresOpt = parseCoresOption(dec, 'parallel');
                if (coresOpt) node._cpuCores = coresOpt;
            } else if (dec.name === 'gpu' || dec.name === 'GPU') {
                const coresOpt = parseCoresOption(dec, 'gpu');
                if (coresOpt) node._gpuCores = coresOpt;
            } else if (dec.name === 'distributed') {
                for (const arg of (dec.args || [])) {
                    const argName = arg.name;
                    const expr = arg.value ?? arg;
                    if (argName !== null && argName !== undefined && argName !== 'chunk') {
                        this.error(`Unknown option '${argName}' on '@distributed'; expected 'chunk'`, expr, ctx);
                        continue;
                    }
                    const t = this.checkNode(expr, ctx) || this.resolveType(expr, ctx);
                    if (t && t !== 'any' && t !== 'auto' && !intTypes.has(t)) {
                        this.error(`'@distributed' chunk size must be an integer type, got '${t}'`, expr, ctx);
                        continue;
                    }
                    node._dforChunkExpr = expr;
                }
            }
        }
    }

    analyzeForIndependence(forNode, forCtx, loopVarName = null) {
        const loopLocalVars = new Set(forCtx.lexicalScope.symbols);
        if (loopVarName) loopLocalVars.add(loopVarName);

        // Collect variables declared anywhere inside the parallel for body (including nested loops)
        const collectLocals = (node) => {
            if (!node || typeof node !== 'object') return;
            if (node.type === 'VariableDeclaration' && node.name) {
                loopLocalVars.add(node.name);
            } else if ((node.type === 'ForRangeStatement' || node.type === 'ForInStatement') && node.id) {
                loopLocalVars.add(node.id);
            } else if (node.type === 'DestructuringDeclaration' && Array.isArray(node.names)) {
                for (const n of node.names) loopLocalVars.add(n);
            }
            if (node.type === 'LambdaExpression') return;
            for (const key of Object.keys(node)) {
                if (key === '_sourceFile') continue;
                const val = node[key];
                if (Array.isArray(val)) val.forEach(collectLocals);
                else if (val && typeof val === 'object' && val.type) collectLocals(val);
            }
        };
        (forNode.body || []).forEach(collectLocals);

        const arrayWrites = new Map(); // arrName -> [{ key, indexExpr, node }]
        const arrayReads = new Map();  // arrName -> [{ key, indexExpr, node }]
        const mutatingMethods = new Set(['append', 'remove', 'removeAt', 'sort']);

        const recordWrite = (arrName, indexExpr, node) => {
            if (!arrayWrites.has(arrName)) arrayWrites.set(arrName, []);
            arrayWrites.get(arrName).push({ key: this._exprKey(indexExpr), indexExpr, node });
        };

        const recordRead = (arrName, indexExpr, node) => {
            if (!arrayReads.has(arrName)) arrayReads.set(arrName, []);
            arrayReads.get(arrName).push({ key: this._exprKey(indexExpr), indexExpr, node });
        };

        const walk = (node, isWriteTarget = false) => {
            if (!node || typeof node !== 'object') return;
            if (node.type === 'LambdaExpression') return;

            if (node.type === 'Assignment') {
                if (node.target.type === 'Identifier') {
                    if (!loopLocalVars.has(node.target.name)) {
                        this.error(
                            `Cannot mutate outer variable '${node.target.name}' inside 'parallel for' (data race). Use a pre-allocated list indexed by '${loopVarName || 'i'}' or a sequential 'for' loop.`,
                            node,
                            forCtx
                        );
                    }
                } else if (node.target.type === 'IndexAccess') {
                    const arrName = this._rootIdentName(node.target.object);
                    if (arrName && !loopLocalVars.has(arrName)) {
                        if (loopVarName && !this._exprUsesIdent(node.target.index, loopVarName)) {
                            this.error(
                                `Loop-invariant write to outer array '${arrName}[${this._exprKey(node.target.index)}]' inside 'parallel for': index does not depend on loop variable '${loopVarName}' (data race).`,
                                node,
                                forCtx
                            );
                        }
                        recordWrite(arrName, node.target.index, node);
                        if (node.operator && node.operator !== '=' && node.operator !== '.=') {
                            recordRead(arrName, node.target.index, node);
                        }
                    }
                    walk(node.target.index, false);
                } else {
                    walk(node.target, true);
                }
                walk(node.value, false);
                return;
            }

            if (node.type === 'UpdateExpression') {
                if (node.argument.type === 'Identifier') {
                    if (!loopLocalVars.has(node.argument.name)) {
                        this.error(
                            `Cannot mutate outer variable '${node.argument.name}' inside 'parallel for' (data race). Use a sequential 'for' loop instead.`,
                            node,
                            forCtx
                        );
                    }
                } else if (node.argument.type === 'IndexAccess') {
                    const arrName = this._rootIdentName(node.argument.object);
                    if (arrName && !loopLocalVars.has(arrName)) {
                        if (loopVarName && !this._exprUsesIdent(node.argument.index, loopVarName)) {
                            this.error(
                                `Loop-invariant update to outer array '${arrName}[${this._exprKey(node.argument.index)}]' inside 'parallel for': index does not depend on loop variable '${loopVarName}' (data race).`,
                                node,
                                forCtx
                            );
                        }
                        recordWrite(arrName, node.argument.index, node);
                        recordRead(arrName, node.argument.index, node);
                    }
                    walk(node.argument.index, false);
                }
                return;
            }

            if (node.type === 'FunctionCall' && node.callee?.type === 'MemberAccess') {
                if (mutatingMethods.has(node.callee.member)) {
                    const rootName = this._rootIdentName(node.callee.object);
                    if (rootName && !loopLocalVars.has(rootName)) {
                        this.error(
                            `Cannot call mutating method '.${node.callee.member}()' on outer collection '${rootName}' inside 'parallel for' (data race). Pre-allocate with [T].alloc(n) and assign by index instead.`,
                            node,
                            forCtx
                        );
                    }
                }
            }

            if (node.type === 'IndexAccess' && !isWriteTarget) {
                const arrName = this._rootIdentName(node.object);
                if (arrName && !loopLocalVars.has(arrName)) {
                    recordRead(arrName, node.index, node);
                }
                walk(node.object, false);
                walk(node.index, false);
                return;
            }

            for (const key of Object.keys(node)) {
                if (key === '_sourceFile') continue;
                const val = node[key];
                if (Array.isArray(val)) val.forEach(item => walk(item, false));
                else if (val && typeof val === 'object' && val.type) walk(val, false);
            }
        };

        (forNode.body || []).forEach(stmt => walk(stmt, false));

        // Helper: extract shared per-iteration strided partition prefix e.g. "(s * strideS)"
        const extractStridePartition = (key) => {
            if (!loopVarName) return null;
            const escaped = loopVarName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const m = key.match(new RegExp(`^\\(+(${escaped} \\* [a-zA-Z0-9_]+)\\)`));
            return m ? m[1] : null;
        };

        // Check loop-carried dependencies on every written outer array
        for (const [arrName, writes] of arrayWrites.entries()) {
            const firstKey = writes[0].key;
            const firstPartition = extractStridePartition(firstKey);
            for (let k = 1; k < writes.length; k++) {
                const samePartition = firstPartition && extractStridePartition(writes[k].key) === firstPartition;
                if (writes[k].key !== firstKey && !samePartition) {
                    this.error(
                        `Loop-carried write conflict on outer array '${arrName}' inside 'parallel for': written at conflicting indices '${firstKey}' and '${writes[k].key}'. Use a sequential 'for' loop instead.`,
                        writes[k].node,
                        forCtx
                    );
                }
            }
            const reads = arrayReads.get(arrName) || [];
            for (const r of reads) {
                const samePartition = firstPartition && extractStridePartition(r.key) === firstPartition;
                if (r.key !== firstKey && !samePartition) {
                    this.error(
                        `Loop-carried data dependency on outer array '${arrName}' inside 'parallel for': written at index '${firstKey}' and read at different index '${r.key}'. Use a sequential 'for' loop instead.`,
                        r.node,
                        forCtx
                    );
                }
            }
        }

        return true;
    }

    _hasGpuDecorator(node) {
        return (node?.decorators || []).some(d => d.name === 'gpu' || d.name === 'GPU');
    }

    _collectDirectGpuCalls(node, found = new Set()) {
        if (!node || typeof node !== 'object') return found;
        if (Array.isArray(node)) {
            for (const item of node) this._collectDirectGpuCalls(item, found);
            return found;
        }
        if (node.type === 'FunctionCall' && node.callee?.type === 'Identifier' && this.gpuFunctions.has(node.callee.name)) {
            found.add(node.callee.name);
        }
        for (const key of Object.keys(node)) {
            if (key === '_sourceFile') continue;
            const val = node[key];
            if (Array.isArray(val)) {
                for (const item of val) this._collectDirectGpuCalls(item, found);
            } else if (val && typeof val === 'object' && val.type) {
                this._collectDirectGpuCalls(val, found);
            }
        }
        return found;
    }

    _validateGpuBody(body, initialLocals, ctx, { allowReturn = false, allowCapture = true, contextLabel = "'@gpu' kernel" } = {}) {
        const buffers = new Map();
        const scalars = new Map();
        const directGpuCalls = new Set();

        const unwrapIndexRoot = (idxNode) => {
            const indices = [];
            let cur = idxNode;
            while (cur && cur.type === 'IndexAccess') {
                indices.unshift(cur.index);
                cur = cur.object;
            }
            return { root: cur, indices };
        };

        const recordBuffer = (arrNode, isRead, isWrite, errNode) => {
            const t = this.resolveType(arrNode, ctx);
            let elemType = null;
            if (typeof t === 'string' && t.startsWith('[') && t.endsWith(']')) {
                elemType = t.slice(1, -1).trim();
            } else {
                elemType = this._getBufferElemType(t);
            }
            if (!elemType || !GPU_SCALAR_TYPES.has(elemType)) {
                this.error(`${contextLabel} buffer '${arrNode.name}' must be a numeric list, got '${t}'`, errNode, ctx);
            }
            let entry = buffers.get(arrNode.name);
            if (!entry) {
                entry = { name: arrNode.name, elemType, read: false, write: false };
                buffers.set(arrNode.name, entry);
            }
            if (isRead) entry.read = true;
            if (isWrite) entry.write = true;
        };

        const walkBlock = (stmts, localVars) => {
            const blockLocals = new Set(localVars);
            for (const stmt of stmts || []) {
                walk(stmt, blockLocals);
            }
        };

        const walk = (n, localVars) => {
            if (!n || typeof n !== 'object') return;

            switch (n.type) {
                case 'NewExpression':
                    this.error(`${contextLabel} does not allow 'new' expressions`, n, ctx);
                    return;
                case 'AwaitExpression':
                case 'AwaitParallelExpression':
                case 'AsyncJoinExpression':
                case 'AsyncRaceExpression':
                    this.error(`${contextLabel} does not allow 'await' expressions`, n, ctx);
                    return;
                case 'ThrowStatement':
                    this.error(`${contextLabel} does not allow 'throw' statements`, n, ctx);
                    return;
                case 'DoStatement':
                    if (n.catchClauses && n.catchClauses.length > 0) {
                        this.error(`${contextLabel} does not allow 'do/catch' statements`, n, ctx);
                        return;
                    }
                    walkBlock(n.body, localVars);
                    return;
                case 'StringLiteral':
                    this.error(`${contextLabel} does not allow string literals`, n, ctx);
                    return;
                case 'InterpolatedStringLiteral':
                    this.error(`${contextLabel} does not allow string interpolation`, n, ctx);
                    return;
                case 'LambdaExpression':
                    this.error(`${contextLabel} does not allow lambda expressions`, n, ctx);
                    return;
                case 'ReturnStatement':
                    if (!allowReturn) {
                        this.error(`${contextLabel} does not allow 'return' statements`, n, ctx);
                        return;
                    }
                    if (n.argument) walk(n.argument, localVars);
                    return;
                case 'DeferStatement':
                    this.error(`${contextLabel} does not allow 'defer' statements`, n, ctx);
                    return;
                case 'ListLiteral':
                case 'ListAllocExpression':
                case 'DictLiteral':
                case 'AggregateLiteral':
                case 'SliceExpression':
                    this.error(`${contextLabel} does not allow ${n.type}`, n, ctx);
                    return;
                case 'FunctionCall': {
                    let allowed = false;
                    let callName = '';
                    if (n.callee?.type === 'Identifier') {
                        callName = n.callee.name;
                        if (GPU_MATH_FUNCS.has(callName)) {
                            allowed = true;
                        } else if (this.gpuFunctions.has(callName)) {
                            allowed = true;
                            directGpuCalls.add(callName);
                        }
                    } else if (n.callee?.type === 'MemberAccess') {
                        callName = this.getCalleeString(n.callee) || n.callee.member;
                        if (n.callee.object?.type === 'Identifier' && n.callee.object.name === 'Math' && GPU_MATH_FUNCS.has(n.callee.member)) {
                            allowed = true;
                        }
                    } else {
                        callName = n.callee?.type || 'expression';
                    }
                    if (!allowed) {
                        this.error(`${contextLabel} does not allow calling '${callName}'`, n, ctx);
                    }
                    for (const arg of (n.args || n.arguments || [])) {
                        walk(arg.value ?? arg, localVars);
                    }
                    return;
                }
                case 'VariableDeclaration': {
                    if (n.varType && n.varType !== 'auto' && !GPU_SCALAR_TYPES.has(n.varType)) {
                        this.error(`${contextLabel} local variable '${n.name}' must have a numeric or bool type, got '${n.varType}'`, n, ctx);
                    }
                    if (n.value) walk(n.value, localVars);
                    localVars.add(n.name);
                    return;
                }
                case 'Assignment':
                case 'AssignmentExpression': {
                    const target = n.target || n.left;
                    const rhs = n.value || n.right;
                    if (target?.type === 'IndexAccess') {
                        const { root, indices } = unwrapIndexRoot(target);
                        if (root?.type === 'Identifier' && !localVars.has(root.name)) {
                            if (!allowCapture) {
                                this.error(`${contextLabel} cannot mutate outer variable '${root.name}'`, n, ctx);
                            }
                            const isCompound = Boolean(n.operator && n.operator !== '=' && n.operator !== '.=');
                            recordBuffer(root, isCompound, true, target);
                            for (const idx of indices) walk(idx, localVars);
                        } else {
                            walk(target, localVars);
                        }
                    } else if (target?.type === 'Identifier') {
                        if (!localVars.has(target.name)) {
                            this.error(`${contextLabel} cannot mutate outer variable '${target.name}'`, n, ctx);
                        }
                    } else {
                        walk(target, localVars);
                    }
                    walk(rhs, localVars);
                    return;
                }
                case 'UpdateExpression': {
                    if (n.argument?.type === 'IndexAccess') {
                        const { root, indices } = unwrapIndexRoot(n.argument);
                        if (root?.type === 'Identifier' && !localVars.has(root.name)) {
                            if (!allowCapture) {
                                this.error(`${contextLabel} cannot mutate outer variable '${root.name}'`, n, ctx);
                            }
                            recordBuffer(root, true, true, n.argument);
                            for (const idx of indices) walk(idx, localVars);
                        } else {
                            walk(n.argument, localVars);
                        }
                    } else if (n.argument?.type === 'Identifier' && !localVars.has(n.argument.name)) {
                        this.error(`${contextLabel} cannot mutate outer variable '${n.argument.name}'`, n, ctx);
                    } else {
                        walk(n.argument, localVars);
                    }
                    return;
                }
                case 'IndexAccess': {
                    const { root, indices } = unwrapIndexRoot(n);
                    if (root?.type === 'Identifier' && !localVars.has(root.name)) {
                        if (!allowCapture) {
                            this.error(`${contextLabel} cannot capture outer variable '${root.name}'`, n, ctx);
                        }
                        recordBuffer(root, true, false, n);
                        for (const idx of indices) walk(idx, localVars);
                        return;
                    }
                    walk(n.object, localVars);
                    walk(n.index, localVars);
                    return;
                }
                case 'MemberAccess': {
                    if (n.object?.type === 'Identifier' && n.object.name === 'Math' && GPU_MATH_CONSTS.has(n.member)) {
                        return;
                    }
                    this.error(`${contextLabel} does not allow member access '${this.getCalleeString(n) || n.member}'`, n, ctx);
                    return;
                }
                case 'Identifier': {
                    if (localVars.has(n.name) || GPU_MATH_CONSTS.has(n.name) || GPU_MATH_FUNCS.has(n.name)) {
                        return;
                    }
                    if (!allowCapture) {
                        this.error(`${contextLabel} cannot capture outer variable '${n.name}'`, n, ctx);
                    }
                    const t = this.resolveType(n, ctx);
                    if (t && GPU_SCALAR_TYPES.has(t)) {
                        if (!scalars.has(n.name)) {
                            scalars.set(n.name, { name: n.name, type: t });
                        }
                    } else {
                        this.error(`${contextLabel} cannot capture non-numeric variable '${n.name}' of type '${t}'`, n, ctx);
                    }
                    return;
                }
                case 'IfStatement': {
                    walk(n.test, localVars);
                    walkBlock(n.consequent, localVars);
                    if (n.alternate) walkBlock(n.alternate, localVars);
                    return;
                }
                case 'WhileStatement': {
                    walk(n.test, localVars);
                    walkBlock(n.body, localVars);
                    return;
                }
                case 'ForRangeStatement': {
                    if (n.isParallel || this._hasGpuDecorator(n)) {
                        this.error(`${contextLabel} does not allow nested parallel loops`, n, ctx);
                    }
                    if (n.varType && n.varType !== 'auto' && !GPU_SCALAR_TYPES.has(n.varType)) {
                        this.error(`${contextLabel} local variable '${n.id}' must have a numeric or bool type, got '${n.varType}'`, n, ctx);
                    }
                    walk(n.start, localVars);
                    walk(n.end, localVars);
                    const innerLocals = new Set(localVars);
                    innerLocals.add(n.id || n.iterator);
                    walkBlock(n.body, innerLocals);
                    return;
                }
                case 'BlockStatement': {
                    walkBlock(n.body, localVars);
                    return;
                }
                case 'ExpressionStatement': {
                    walk(n.expression, localVars);
                    return;
                }
                case 'BinaryExpression': {
                    walk(n.left, localVars);
                    walk(n.right, localVars);
                    return;
                }
                case 'UnaryExpression': {
                    walk(n.operand, localVars);
                    return;
                }
                case 'IntegerLiteral':
                case 'FloatLiteral':
                case 'BooleanLiteral':
                case 'BreakStatement':
                case 'ContinueStatement':
                    return;
                default: {
                    for (const key of Object.keys(n)) {
                        if (key === '_sourceFile') continue;
                        const val = n[key];
                        if (Array.isArray(val)) {
                            for (const item of val) walk(item, localVars);
                        } else if (val && typeof val === 'object' && val.type) {
                            walk(val, localVars);
                        }
                    }
                }
            }
        };

        walkBlock(body, initialLocals);
        return { buffers, scalars, directGpuCalls };
    }

    _analyzeGpuLoop(node, ctx) {
        const iterVar = node.id || node.iterator;
        const inner = node._gpuCollapsedInner || null;
        const gpuBody = inner ? inner.body : node.body;
        const initLocals = inner ? new Set([iterVar, inner.id || inner.iterator]) : new Set([iterVar]);
        const { buffers, scalars, directGpuCalls } = this._validateGpuBody(
            gpuBody,
            initLocals,
            ctx,
            { allowReturn: false, allowCapture: true, contextLabel: "'@gpu' kernel" }
        );

        const calledGpuFns = [];
        const visitedFns = new Set();
        const visitingFns = new Set();
        const visitGpuFn = (fnName) => {
            if (visitedFns.has(fnName)) return;
            if (visitingFns.has(fnName)) {
                this.error(`'@gpu' function '${fnName}' cannot be recursive`, this.gpuFunctions.get(fnName) || node, ctx);
            }
            visitingFns.add(fnName);
            const fnDecl = this.gpuFunctions.get(fnName);
            if (fnDecl) {
                const subCalls = fnDecl._directGpuCalls || this._collectDirectGpuCalls(fnDecl.body);
                for (const sub of subCalls) {
                    visitGpuFn(sub);
                }
            }
            visitingFns.delete(fnName);
            visitedFns.add(fnName);
            calledGpuFns.push(fnName);
        };
        for (const fnName of directGpuCalls) {
            visitGpuFn(fnName);
        }

        node._gpuMeta = {
            iterVar,
            collapsedInner: inner ? {
                iterVar: inner.id || inner.iterator,
                start: inner.start,
                end: inner.end,
                inclusive: Boolean(inner.inclusive)
            } : null,
            buffers: Array.from(buffers.values()),
            scalars: Array.from(scalars.values()),
            calledGpuFns
        };
    }

    _analyzeDforLoop(node, ctx) {
        const DFOR_SCALAR_TYPES = new Set([
            'int8', 'int16', 'int32', 'int64',
            'uint8', 'uint16', 'uint32', 'uint64',
            'float32', 'float64', 'bool', 'int', 'float', 'string'
        ]);
        const DFOR_BUF_ELEM_TYPES = new Set([
            'int8', 'int16', 'int32', 'int64',
            'uint8', 'uint16', 'uint32', 'uint64',
            'float32', 'float64', 'bool', 'int', 'float'
        ]);
        const DFOR_CONSTS = new Set(['PI', 'pi', 'E', 'e']);

        const iterVar = node.id || node.iterator;
        const buffers = new Map();
        const scalars = new Map();

        const recordBuffer = (arrNode, isRead, isWrite, errNode) => {
            const t = this.resolveType(arrNode, ctx);
            let elemType = null;
            if (typeof t === 'string' && t.startsWith('[') && t.endsWith(']')) {
                elemType = t.slice(1, -1).trim();
            }
            if (!elemType || !DFOR_BUF_ELEM_TYPES.has(elemType)) {
                this.error(`'dfor' buffer '${arrNode.name}' must be a flat numeric/bool list, got '${t}'`, errNode, ctx);
                return;
            }
            let entry = buffers.get(arrNode.name);
            if (!entry) {
                entry = { name: arrNode.name, elemType, read: false, write: false };
                buffers.set(arrNode.name, entry);
            }
            if (isRead) entry.read = true;
            if (isWrite) entry.write = true;
        };

        const isNonVariableIdent = (name) => {
            if (!name) return true;
            if (DFOR_CONSTS.has(name)) return true;
            if (this.functions.has(name) || this.classes.has(name) || this.units.has(name) ||
                this.structs.has(name) || this.interfaces.has(name)) {
                return true;
            }
            if (this.importedModules?.has?.(name) || this.moduleNamespaces?.has?.(name)) {
                return true;
            }
            if (this._getHzNamespaceFile(name, ctx)) {
                return true;
            }
            if (ModuleRegistry.getModule(name)) {
                return true;
            }
            return false;
        };

        const walkBlock = (stmts, localVars) => {
            const blockLocals = new Set(localVars);
            for (const stmt of stmts || []) {
                walk(stmt, blockLocals);
            }
        };

        const walk = (n, localVars) => {
            if (!n || typeof n !== 'object') return;
            switch (n.type) {
                case 'ThisExpression': {
                    this.error("'dfor' loop cannot capture 'this'; copy needed fields into local variables first", n, ctx);
                    return;
                }
                case 'VariableDeclaration': {
                    if (n.value) walk(n.value, localVars);
                    if (n.name) localVars.add(n.name);
                    return;
                }
                case 'DestructuringDeclaration': {
                    if (n.value) walk(n.value, localVars);
                    for (const name of n.names || []) localVars.add(name);
                    return;
                }
                case 'ForRangeStatement': {
                    walk(n.start, localVars);
                    walk(n.end, localVars);
                    const innerLocals = new Set(localVars);
                    innerLocals.add(n.id || n.iterator);
                    walkBlock(n.body, innerLocals);
                    return;
                }
                case 'ForInStatement': {
                    walk(n.iterable, localVars);
                    const innerLocals = new Set(localVars);
                    innerLocals.add(n.id || n.iterator);
                    walkBlock(n.body, innerLocals);
                    return;
                }
                case 'ForStatement': {
                    const innerLocals = new Set(localVars);
                    if (n.init) walk(n.init, innerLocals);
                    if (n.test) walk(n.test, innerLocals);
                    if (n.update) walk(n.update, innerLocals);
                    walkBlock(n.body, innerLocals);
                    return;
                }
                case 'IfStatement': {
                    walk(n.test, localVars);
                    walkBlock(n.consequent, localVars);
                    if (n.alternate) walkBlock(n.alternate, localVars);
                    return;
                }
                case 'WhileStatement': {
                    walk(n.test, localVars);
                    walkBlock(n.body, localVars);
                    return;
                }
                case 'BlockStatement':
                case 'DoStatement': {
                    walkBlock(n.body, localVars);
                    return;
                }
                case 'Assignment':
                case 'AssignmentExpression': {
                    const target = n.target || n.left;
                    const rhs = n.value || n.right;
                    if (target?.type === 'IndexAccess' && target.object?.type === 'Identifier' && !localVars.has(target.object.name)) {
                        const isCompound = Boolean(n.operator && n.operator !== '=' && n.operator !== '.=');
                        recordBuffer(target.object, isCompound, true, target);
                        walk(target.index, localVars);
                    } else {
                        walk(target, localVars);
                    }
                    walk(rhs, localVars);
                    return;
                }
                case 'UpdateExpression': {
                    if (n.argument?.type === 'IndexAccess' && n.argument.object?.type === 'Identifier' && !localVars.has(n.argument.object.name)) {
                        recordBuffer(n.argument.object, true, true, n.argument);
                        walk(n.argument.index, localVars);
                    } else {
                        walk(n.argument, localVars);
                    }
                    return;
                }
                case 'IndexAccess': {
                    if (n.object?.type === 'Identifier' && !localVars.has(n.object.name)) {
                        recordBuffer(n.object, true, false, n);
                        walk(n.index, localVars);
                        return;
                    }
                    walk(n.object, localVars);
                    walk(n.index, localVars);
                    return;
                }
                case 'FunctionCall': {
                    if (n.callee?.type === 'MemberAccess') {
                        walk(n.callee.object, localVars);
                    }
                    for (const arg of (n.args || n.arguments || [])) {
                        walk(arg.value ?? arg, localVars);
                    }
                    return;
                }
                case 'MemberAccess': {
                    walk(n.object, localVars);
                    return;
                }
                case 'Identifier': {
                    if (n.name === 'this') {
                        this.error("'dfor' loop cannot capture 'this'; copy needed fields into local variables first", n, ctx);
                        return;
                    }
                    if (localVars.has(n.name) || buffers.has(n.name) || isNonVariableIdent(n.name)) {
                        return;
                    }
                    const t = this.resolveType(n, ctx);
                    if (!t || t === 'function' || t === 'HzModuleNamespace') {
                        return;
                    }
                    if (DFOR_SCALAR_TYPES.has(t)) {
                        if (!scalars.has(n.name)) {
                            scalars.set(n.name, { name: n.name, type: t });
                        }
                    } else if (typeof t === 'string' && t.startsWith('[') && t.endsWith(']')) {
                        const elemType = t.slice(1, -1).trim();
                        if (DFOR_BUF_ELEM_TYPES.has(elemType)) {
                            recordBuffer(n, true, false, n);
                        } else {
                            this.error(`'dfor' buffer '${n.name}' must be a flat numeric/bool list, got '${t}'`, n, ctx);
                        }
                    } else {
                        this.error(`'dfor' loop cannot capture non-serializable variable '${n.name}' of type '${t}'`, n, ctx);
                    }
                    return;
                }
                case 'IntegerLiteral':
                case 'FloatLiteral':
                case 'BooleanLiteral':
                case 'StringLiteral':
                case 'CharacterLiteral':
                case 'NullLiteral':
                case 'VoidLiteral':
                case 'BreakStatement':
                case 'ContinueStatement':
                    return;
                default: {
                    for (const key of Object.keys(n)) {
                        if (key === '_sourceFile') continue;
                        const val = n[key];
                        if (Array.isArray(val)) {
                            for (const item of val) walk(item, localVars);
                        } else if (val && typeof val === 'object' && val.type) {
                            walk(val, localVars);
                        }
                    }
                }
            }
        };

        walkBlock(node.body, new Set([iterVar]));
        node._dforMeta = {
            iterVar,
            buffers: Array.from(buffers.values()),
            scalars: Array.from(scalars.values())
        };
    }

    _checkPreconditionGuard(node, ctx) {
        if (!node.guard) return;
        const containsAwait = (n) => {
            if (!n || typeof n !== 'object') return false;
            if (n.type === 'AwaitExpression' || n.type === 'AwaitParallelExpression' ||
                n.type === 'AsyncJoinExpression' || n.type === 'AsyncRaceExpression') return true;
            for (const key of Object.keys(n)) {
                if (key === '_sourceFile') continue;
                const val = n[key];
                if (Array.isArray(val) && val.some(containsAwait)) return true;
                if (val && typeof val === 'object' && val.type && containsAwait(val)) return true;
            }
            return false;
        };
        if (containsAwait(node.guard)) {
            this.error(`Precondition guard '[...]' cannot contain async '.=' expressions`, node.guard, ctx);
        }
        const guardType = this.checkNode(node.guard, ctx) || this.resolveType(node.guard, ctx);
        const boolOps = new Set(['==', '!=', '<', '<=', '>', '>=', '&&', '||']);
        if (node.guard.type === 'BinaryExpression' && !boolOps.has(node.guard.operator)) {
            this.error(`Precondition guard '[...]' must be a boolean expression, got operator '${node.guard.operator}'`, node.guard, ctx);
        } else if (guardType && guardType !== 'auto' && guardType !== 'unknown' && guardType !== 'bool' && guardType !== 'Bool') {
            this.error(`Precondition guard '[...]' must evaluate to 'bool', got '${guardType}'`, node.guard, ctx);
        }
        node.canThrow = true;
    }

    _resolveStateScope(targetPath, ownScope, parentScope) {
        if (!ownScope && !parentScope) return null;
        const parts = targetPath.split('.');
        const walkFrom = (startScope) => {
            let cur = startScope;
            for (const p of parts) {
                if (!cur) return null;
                if (p === 'parent') {
                    cur = cur.parent;
                } else if (cur.children && cur.children.has(p)) {
                    cur = cur.children.get(p);
                } else {
                    return null;
                }
            }
            return cur;
        };
        if (parts[0] === 'parent') {
            return walkFrom(ownScope || parentScope);
        }
        // Try child of ownScope, then sibling in parentScope, then walk up ancestors
        let found = ownScope ? walkFrom(ownScope) : null;
        if (found) return found;
        let anc = parentScope;
        while (anc) {
            found = walkFrom(anc);
            if (found) return found;
            anc = anc.parent;
        }
        return null;
    }

    _checkStateTransitions(transitions, ownScope, parentScope, ctx) {
        if (!transitions || transitions.length === 0) return;
        for (const tr of transitions) {
            this.checkNode(tr.condition, ctx);
            const targetScope = this._resolveStateScope(tr.target, ownScope, parentScope);
            if (!targetScope || !targetScope.node) {
                this.error(`Transition target '${tr.target}' not found in behavior scope`, tr, ctx);
                continue;
            }
            tr.resolvedStateName = this.getFlatStateName(targetScope);
        }
    }

    _checkStateHook(node, ctx) {
        if (node.hookName !== 'onEnter' && node.hookName !== 'onExit' && node.hookName !== 'afterUpdate') {
            this.error(`Unknown state hook '.${node.hookName}()'; expected '.onEnter()', '.onExit()', or '.afterUpdate()'`, node, ctx);
            return;
        }
        if (node.paramType && node.paramType !== 'State' && !this.isValidType(node.paramType, ctx)) {
            this.error(`Type '${node.paramType}' is not defined`, node, ctx);
        }
        const targetScope = this._resolveStateScope(node.statePath, ctx.currentScope, ctx.currentScope?.parent);
        if (!targetScope || !targetScope.node) {
            this.error(`State '${node.statePath}' not found for '.${node.hookName}()' hook`, node, ctx);
            return;
        }
        node.resolvedStateName = this.getFlatStateName(targetScope);
        if (!targetScope.node.onEnterHooks) targetScope.node.onEnterHooks = [];
        if (!targetScope.node.onExitHooks) targetScope.node.onExitHooks = [];
        if (!targetScope.node.afterUpdateHooks) targetScope.node.afterUpdateHooks = [];
        if (node.hookName === 'onEnter') {
            targetScope.node.onEnterHooks.push(node);
        } else if (node.hookName === 'onExit') {
            targetScope.node.onExitHooks.push(node);
        } else {
            targetScope.node.afterUpdateHooks.push(node);
        }
        const hookSymbols = new Set();
        const hookTypes = new Map();
        if (node.paramName) {
            hookSymbols.add(node.paramName);
            hookTypes.set(node.paramName, node.paramType || 'State');
        }
        const hookScope = { symbols: hookSymbols, types: hookTypes, parent: ctx.lexicalScope };
        this.checkNodeBlock(node.body, { ...ctx, lexicalScope: hookScope, movedVars: new Set(), gpuVars: new Set(ctx.gpuVars || []) });
    }

    getCalleeString(node) {
        if (!node) return null;
        if (node.type === 'Identifier') return node.name;
        if (node.type === 'MemberAccess') {
            const obj = this.getCalleeString(node.object);
            if (obj) return obj + '.' + node.member;
        }
        return null;
    }
}

export { SemanticAnalyzer };
