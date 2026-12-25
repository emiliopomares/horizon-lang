import * as ModuleRegistry from '../../modules/registry.js';
import { pluginRegistry } from '../../plugins/registry.js';

const STRING_BUILTIN_METHODS = new Map([
    ['parseInt8', 'int8'], ['parseInt16', 'int16'], ['parseInt32', 'int32'], ['parseInt64', 'int64'],
    ['parseUint8', 'uint8'], ['parseUint16', 'uint16'], ['parseUint32', 'uint32'], ['parseUint64', 'uint64'],
    ['parseFloat32', 'float32'], ['parseFloat64', 'float64'],
    ['parseBool', 'bool'],
    ['trim', 'string'], ['toLower', 'string'], ['toUpper', 'string'],
]);

export class CppEmitter {
    constructor(metaOverrides = {}, options = {}) {
        this.output = '';
        this.indentLevel = 0;
        this.declaredVars = new Set();
        this.currentUnitName = '';
        this.currentOwnerKind = null; // 'unit' | 'class' | null
        this.metaOverrides = metaOverrides;
        this.isPlugin = Boolean(options.isPlugin);
        this.metadata = {};
        this.ast = null;
        this.systemSymbolMap = new Map([
            ['__horizon_exception_engine', 'Horizon::System::__horizon_exception_engine']
        ]);
        this.structNames = new Set();
        this.classNames = new Set();
        this.unitNames = new Set();
        this.singletonUnits = new Set();
        this.functionDecls = new Map();
        this.userMethodReturnTypes = new Map();
        this._memberVars = new Set();
        this.varTypeMap = new Map();
        this.currentPath = [];
        this._inBehavior = false;
        this._deferCounter = 0;
        this.hzNamespaceAliases = new Set();
        this.usedPlugins = new Set();
        this._gpuKernelCounter = 0;
        this._dforKernels = [];
        this._dforHelperDecls = [];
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

    _stripGenerics(t) {
        if (!t || typeof t !== 'string') return t;
        const idx = t.indexOf('<');
        return idx === -1 ? t.trim() : t.slice(0, idx).trim();
    }

    _canonicalInheritSig(methodName, params) {
        return `${methodName}(${(params || []).map(p => this._stripGenerics(String(p.varType || p.type || ''))).join(',')})`;
    }

    _emitInheritDispatcher(methods) {
        const inheritMethods = methods.filter(m => m.isInherit);
        if (inheritMethods.length === 0) return;
        this.output += this.indent() + `void _dispatchInherit(const std::string& _sig, const std::vector<std::any>& _args) override {\n`;
        for (const m of inheritMethods) {
            const mParams = m.parameters || [];
            const sig = this._canonicalInheritSig(m.name, mParams);
            const unpacked = mParams.map((p, i) => `std::any_cast<${this.mapType(p.varType || p.type)}>(_args[${i}])`).join(', ');
            this.output += this.indent() + `    if (_sig == "${sig}" && _args.size() == ${mParams.length}) { this->${m.name}(${unpacked}); return; }\n`;
        }
        this.output += this.indent() + `}\n`;
    }

    _collectLabels(node, labels = []) {
        if (!node) return labels;
        if (node.type === 'NamedBlockDeclaration') {
            labels.push(node.fullStateName || node.name);
            for (const s of node.body) this._collectLabels(s, labels);
        } else if (Array.isArray(node)) {
            for (const s of node) this._collectLabels(s, labels);
        } else if (node.body && Array.isArray(node.body)) {
            for (const s of node.body) this._collectLabels(s, labels);
        }
        return labels;
    }

    _endsInJump(body) {
        if (!body || body.length === 0) return false;
        const nonHooks = body.filter(s => s.type !== 'EntryDeclaration' && s.type !== 'ExitDeclaration');
        if (nonHooks.length === 0) return false;
        const last = nonHooks[nonHooks.length - 1];
        if (last.type === 'GotoStatement' || last.type === 'ReturnStatement') return true;
        if (last.type === 'BlockStatement') return this._endsInJump(last.body);
        return false;
    }

    _isHeapRefType(t) {
        if (!t || typeof t !== 'string') return false;
        const base = this._stripGenerics(t);
        const uiTypes = new Set([
            'UI.Window', 'UI.Video', 'UI.Text', 'UI.BoundingBox', 'UI.StackLayout',
            'UI.FillLayout', 'UI.Slider', 'UI.HorizontalLayout', 'UI.VerticalLayout',
            'Window', 'Video', 'Text', 'BoundingBox', 'StackLayout', 'FillLayout',
            'Slider', 'HorizontalLayout', 'VerticalLayout', 'Marker',
            'FrameBufferCanvas', 'Sprite', 'UI2D.FrameBufferCanvas', 'UI2D.Sprite',
            'Camera', 'Model', 'Resize', 'Saturation', 'Crop', 'Transform',
            'BaseUnit', 'SwitchOut', 'FanOut', 'Conduit', 'SwitchIn'
        ]);
        if (this.unitNames.has(base) || this.classNames.has(base) || uiTypes.has(base)) {
            return true;
        }
        for (const plugin of pluginRegistry.plugins) {
            if (plugin.cpp && plugin.cpp.types && plugin.cpp.types[base]) {
                if (plugin.cpp.types[base].endsWith('*')) return true;
            }
        }
        return false;
    }

    _isUnitType(t) {
        if (!t || typeof t !== 'string') return false;
        const base = this._stripGenerics(t);
        if (this.classNames.has(base)) return false;
        return this._isHeapRefType(t);
    }

    _extractImportModuleName(stmt) {
        if (!stmt) return '';
        if (typeof stmt.resolvedModuleName === 'string' && stmt.resolvedModuleName) {
            return stmt.resolvedModuleName;
        }
        const mod = stmt.moduleName;
        if (typeof mod === 'string') return mod;
        if (mod && mod.type === 'Identifier') return mod.name || '';
        if (mod && mod.type === 'MemberAccess') {
            const parts = [];
            let curr = mod;
            while (curr && curr.type === 'MemberAccess') {
                parts.push(curr.member);
                curr = curr.object;
            }
            if (curr && curr.type === 'Identifier') parts.push(curr.name);
            return parts.reverse().join('.');
        }
        return stmt.source || stmt.module || '';
    }

    _getImportedPluginSet(programNode) {
        const importedNames = new Set();
        for (const stmt of (programNode?.statements || [])) {
            if (stmt.type !== 'ImportDeclaration') continue;
            const modName = this._extractImportModuleName(stmt);
            if (modName) importedNames.add(modName);
            if (Array.isArray(stmt.imports)) {
                for (const imp of stmt.imports) {
                    const symbolName = typeof imp === 'string' ? imp : imp?.name;
                    if (!symbolName) continue;
                    importedNames.add(symbolName);
                    if (modName) importedNames.add(`${modName}.${symbolName}`);
                }
            }
        }

        const usedPlugins = new Set();
        for (const plugin of pluginRegistry.plugins) {
            const identifiers = [
                plugin.namespace,
                plugin.name,
                plugin.horizonModule,
                ...(Array.isArray(plugin.aliases) ? plugin.aliases : []),
            ].filter(Boolean);

            const isUsed = identifiers.some((id) => {
                if (importedNames.has(id)) return true;
                for (const impName of importedNames) {
                    if (impName.startsWith(`${id}.`)) return true;
                }
                return false;
            });

            if (isUsed) {
                usedPlugins.add(plugin);
            }
        }
        return usedPlugins;
    }

    emit(ast) {
        this.ast = ast;
        this._gpuKernelCounter = 0;
        this._dforKernels = [];
        this._dforHelperDecls = [];
        this._dforUsesGpu = false;
        this.output = '#include "src/runtime/cpp/horizon_runtime.hpp"\n';
        const hasGpuLoop = this._hasGpuLoop(ast);
        if (hasGpuLoop) {
            this.output += '#include "horizon_gpu.hpp"\n';
        }
        const hasDforLoop = this._hasDforLoop(ast);
        if (hasDforLoop) {
            this.output += '#include "horizon_dfor.hpp"\n';
        }
        const optionalHeaders = new Set();
        for (const stmt of (ast?.statements || [])) {
            if (stmt.type === 'ImportDeclaration') {
                const modName = stmt.resolvedModuleName || stmt.moduleName || stmt.source || stmt.module || '';
                const mod = ModuleRegistry.getModule(modName);
                if (mod && mod.cppHeader) {
                    optionalHeaders.add(mod.cppHeader);
                }
                if (Array.isArray(stmt.imports)) {
                    for (const imp of stmt.imports) {
                        const symbolName = typeof imp === 'string' ? imp : imp.name;
                        const subMod = ModuleRegistry.getModule(`${modName}.${symbolName}`);
                        if (subMod && subMod.cppHeader) {
                            optionalHeaders.add(subMod.cppHeader);
                        }
                    }
                }
            }
        }
        for (const hdr of optionalHeaders) {
            if (hasGpuLoop && (hdr === 'horizon_gpu.hpp' || hdr.endsWith('/horizon_gpu.hpp'))) {
                continue;
            }
            if (hasDforLoop && (hdr === 'horizon_dfor.hpp' || hdr.endsWith('/horizon_dfor.hpp'))) {
                continue;
            }
            this.output += `#include "${hdr}"\n`;
        }
        this.output += '#include <iostream>\n#include <string>\n#include <vector>\n#include <thread>\n#include <atomic>\n\n';
        const usedPlugins = this._getImportedPluginSet(ast);
        this.usedPlugins = usedPlugins;
        for (const plugin of usedPlugins) {
            if (plugin.cpp && plugin.cpp.header) {
                this.output += `#include "${plugin.cpp.header}"\n`;
            }
        }
        if (ast.metadata) this.metadata = { ...ast.metadata.entries };
        Object.assign(this.metadata, this.metaOverrides);
        this.visit(ast);
        return this.output;
    }

    _buildDforWorkerSource() {
        const lines = [
            '#define HORIZON_NO_X11',
            '#include "horizon_runtime.hpp"',
            '#include "horizon_dfor.hpp"',
        ];
        if (this._dforUsesGpu) {
            lines.push('#include "horizon_gpu.hpp"');
        }
        lines.push(
            '#include <iostream>',
            '#include <string>',
            '#include <vector>',
            '#include <thread>',
            '#include <atomic>',
            'using namespace Horizon;',
            ''
        );
        if (this._dforHelperDecls && this._dforHelperDecls.length > 0) {
            lines.push(this._dforHelperDecls.join(''));
        }
        for (const k of this._dforKernels) {
            lines.push(k.code);
        }
        lines.push('int main(int argc, char** argv) {');
        for (const k of this._dforKernels) {
            lines.push(`    Horizon::Distributed::registerKernel("${k.id}", ${k.fnName});`);
        }
        lines.push('    return Horizon::Distributed::runWorkerLoop(argc, argv);');
        lines.push('}');
        let src = lines.join('\n') + '\n';
        if (src.includes('HZDFORSRC')) {
            src = src.replace(/HZDFORSRC/g, 'HZDFOR_SRC');
        }
        return src;
    }

    _extractBaseClassName(objType) {
        const className = objType.endsWith('*') ? objType.slice(0, -1) : objType;
        const baseNoGen = this._stripGenerics(className);
        const lastDoubleColon = baseNoGen.lastIndexOf('::');
        return {
            className,
            baseClassName: lastDoubleColon !== -1 ? baseNoGen.slice(lastDoubleColon + 2) : baseNoGen,
        };
    }

    _findModuleSymbol(name) {
        for (const mod of ModuleRegistry.allModules()) {
            if (!mod.symbols) continue;
            if (mod.symbols[name]) return { mod, sym: mod.symbols[name], symKey: name };
            for (const [key, sym] of Object.entries(mod.symbols)) {
                if (sym && sym.cppName === name) return { mod, sym, symKey: key };
            }
        }
        return null;
    }

    /**
     * Resolve the mapped C++ return type from a module symbol or method descriptor.
     */
    _resolveSymbolReturnType(sym) {
        if (!sym) return null;
        let retType = sym.returnType || null;
        if (!retType && sym.signature && sym.signature.includes('->')) {
            const idx = sym.signature.lastIndexOf('->');
            retType = sym.signature.slice(idx + 2).trim();
        }
        return retType ? this.mapType(retType) : null;
    }

    getExpressionType(expr) {
        if (!expr) return null;
        if ((expr.type === 'AggregateLiteral' || expr.type === 'DictLiteral') && expr._coercedType) {
            return this.mapType(expr._coercedType);
        }
        if (expr.type === 'MatchExpression' && expr._resolvedType && expr._resolvedType !== 'void' && expr._resolvedType !== 'auto') {
            return this.mapType(expr._resolvedType);
        }
        if (expr.type === 'NewExpression') {
            const raw = typeof expr.callee === 'string' ? expr.callee : (expr.callee?.name || '');
            return raw ? this.mapType(raw) : null;
        }
        if (expr.type === 'StringLiteral' || expr.type === 'InterpolatedStringLiteral') {
            return 'std::string';
        }
        if (expr.type === 'Identifier') {
            if (expr.name === 'this') return `${this.currentUnitName}*`;
            return this.varTypeMap.get(expr.name) ||
                   this.varTypeMap.get(`${this.currentUnitName}.${expr.name}`) ||
                   this.systemSymbolMap.get(expr.name) ||
                   ModuleRegistry.resolveCppNamespace(expr.name);
        }
        if (expr.type === 'MemberAccess') {
            if (expr._sliceBroadcast) {
                return `Horizon::HorizonList<${this.mapType(expr._sliceMemberInfo?.returnType || 'auto')}>`;
            }
            if (expr._isHzNamespaceAccess) {
                if (this.classNames.has(expr.member) || this.unitNames.has(expr.member) || this.structNames.has(expr.member)) {
                    return this.mapType(expr.member);
                }
            }
            const objType = this.getExpressionType(expr.object);
            if (objType === 'Horizon::System::State') {
                if (expr.member === 'parent') return 'Horizon::System::State';
                if (expr.member === 'children' || expr.member === 'siblings') return 'Horizon::HorizonList<Horizon::System::State>';
                if (expr.member === 'name' || expr.member === 'path') return 'std::string';
            }
            if (objType) {
                const { className, baseClassName } = this._extractBaseClassName(objType);
                const mappedVar = this.varTypeMap.get(`${baseClassName}.${expr.member}`) ||
                                  this.varTypeMap.get(`${className}.${expr.member}`);
                if (mappedVar) return mappedVar;

                const found = this._findModuleSymbol(baseClassName);
                if (found) {
                    const propType = found.sym.properties?.[expr.member]?.type ||
                                     found.sym.outlets?.[expr.member]?.type;
                    if (propType) return this.mapType(propType);
                }

                for (const mod of ModuleRegistry.allModules()) {
                    const cppRoot = mod.cppRoot || mod.cppNamespace;
                    if (cppRoot === objType && mod.symbols?.[expr.member]) {
                        const sym = mod.symbols[expr.member];
                        if (sym.type === 'Namespace') return `${cppRoot}::${sym.cppName || expr.member}`;
                    }
                }
            }
        }
        if (expr.type === 'SliceExpression') {
            return this.getExpressionType(expr.object);
        }
        if (expr.type === 'AsyncBlockExpression') {
            const inner = expr.inferredInnerType || 'void';
            const mapped = (inner === 'void') ? 'void' : this.mapType(inner);
            return `Horizon::System::TaskFuture<${mapped}>`;
        }
        if (expr.type === 'AwaitExpression') {
            const innerType = this.getExpressionType(expr.expression);
            if (innerType && innerType.startsWith('Horizon::System::TaskFuture<') && innerType.endsWith('>')) {
                return innerType.slice(28, -1);
            }
            if (innerType && innerType.startsWith('std::future<') && innerType.endsWith('>')) {
                return innerType.slice(12, -1);
            }
        }
        if (expr.type === 'ListAllocExpression') {
            return `Horizon::HorizonList<${this.mapType(expr.elementType)}>`;
        }
        if (expr.type === 'BufferAllocExpression') {
            return `Horizon::HorizonBuffer<${this.mapType(expr.elementType)}>`;
        }
        if (expr.type === 'MoveExpression') {
            return this.getExpressionType(expr.expression);
        }
        if (expr.type === 'FunctionCall') {
            if (expr._sliceBroadcast) {
                return (!expr._sliceReturnType || expr._sliceReturnType === 'void')
                    ? 'void'
                    : `Horizon::HorizonList<${this.mapType(expr._sliceReturnType)}>`;
            }
            if (expr.callee?.type === 'MemberAccess' && expr.callee.member === 'as' &&
                expr.typeArgs && expr.typeArgs.length === 1) {
                const targetCpp = this.mapType(expr.typeArgs[0]);
                const objCpp = this.getExpressionType(expr.callee.object) || '';
                const isSeq = expr._isAsFilterCast || expr.callee.object?.type === 'SliceExpression' ||
                    objCpp.startsWith('Horizon::HorizonList<') || objCpp.startsWith('std::vector<');
                if (isSeq && !expr.typeArgs[0].startsWith('[')) {
                    return `Horizon::HorizonList<${targetCpp}>`;
                }
                return targetCpp;
            }
            if (expr._isHierarchyQuery && expr._hierarchyTypeArg) {
                return `Horizon::HorizonList<${this.mapType(expr._hierarchyTypeArg)}>`;
            }
            if (expr.callee?.type === 'MemberAccess' &&
                (expr.callee.member === 'getChildren' || expr.callee.member === 'getOffspring') &&
                expr.typeArgs && expr.typeArgs.length === 1) {
                return `Horizon::HorizonList<${this.mapType(expr.typeArgs[0])}>`;
            }
            const _resolveUserFnCppType = (name) => {
                const fnDecl = this.functionDecls.get(name);
                if (fnDecl) {
                    const isVoid = !fnDecl.returnType || fnDecl.returnType === 'void' || fnDecl.returnType?.type === 'VoidType';
                    const innerRet = isVoid ? 'void' : this.mapType(fnDecl.returnType);
                    const isAsync = fnDecl.isAsync || (typeof fnDecl.returnType === 'string' && fnDecl.returnType.startsWith('Future<'));
                    if (isAsync && !innerRet.startsWith('Horizon::System::TaskFuture<') && !innerRet.startsWith('std::future<')) {
                        return `Horizon::System::TaskFuture<${innerRet}>`;
                    }
                    return innerRet;
                }
                if (this.classNames.has(name) || this.unitNames.has(name) || this.structNames.has(name)) {
                    return this.mapType(name);
                }
                return null;
            };
            if (expr.callee?.type === 'MemberAccess') {
                if (expr.callee._isHzNamespaceAccess) {
                    const hzRet = _resolveUserFnCppType(expr.callee.member);
                    if (hzRet) return hzRet;
                }
                if (
                    expr._isStringMethod ||
                    expr.callee._isStringMethod ||
                    (STRING_BUILTIN_METHODS.has(expr.callee.member) &&
                     (this.getExpressionType(expr.callee.object) === 'std::string' ||
                      expr.callee.object.type === 'StringLiteral' ||
                      expr.callee.object.type === 'InterpolatedStringLiteral'))
                ) {
                    return this.mapType(STRING_BUILTIN_METHODS.get(expr.callee.member));
                }
                const objType = this.getExpressionType(expr.callee.object);
                if (objType) {
                    if (objType.startsWith('HorizonList<') || objType.startsWith('Horizon::HorizonList<')) {
                        const elemCpp = objType.slice(objType.indexOf('<') + 1, objType.lastIndexOf('>'));
                        const mName = expr.callee.member;
                        if (
                            mName === 'filter' || mName === 'cumsum' || mName === 'scale' ||
                            mName === 'addScalar' || mName === 'clamp' || mName === 'abs'
                        ) {
                            return `Horizon::HorizonList<${elemCpp}>`;
                        }
                        if (mName === 'map') {
                            const rawArg = (expr.args || expr.arguments)?.[0];
                            const arg = rawArg?.value ?? rawArg;
                            if (arg?.type === 'LambdaExpression' && arg.returnType) {
                                return `Horizon::HorizonList<${this.mapType(arg.returnType)}>`;
                            }
                            if (arg?.type === 'Identifier') {
                                const fnDecl = this.functionDecls.get(arg.name);
                                if (fnDecl) {
                                    return `Horizon::HorizonList<${this.mapType(fnDecl.returnType || 'auto')}>`;
                                }
                            }
                            return `Horizon::HorizonList<${elemCpp}>`;
                        }
                        if (mName === 'fold') {
                            const rawInit = (expr.args || expr.arguments)?.[0];
                            const initNode = rawInit?.value ?? rawInit;
                            return (initNode && this.getExpressionType(initNode)) || elemCpp;
                        }
                        if (mName === 'reduce') {
                            const args = expr.args || expr.arguments || [];
                            if (args.length >= 2) {
                                const initNode = args[0]?.value ?? args[0];
                                return (initNode && this.getExpressionType(initNode)) || elemCpp;
                            }
                            return elemCpp;
                        }
                        if (mName === 'normalized') {
                            return 'Horizon::HorizonList<double>';
                        }
                        if (
                            mName === 'mean' || mName === 'median' || mName === 'quantile' ||
                            mName === 'variance' || mName === 'std' || mName === 'dot' || mName === 'norm'
                        ) {
                            return 'double';
                        }
                        if (mName === 'sum' || mName === 'product' || mName === 'min' || mName === 'max') {
                            return elemCpp;
                        }
                        if (mName === 'argmin' || mName === 'argmax') {
                            return 'int32_t';
                        }
                    }
                    if (objType.startsWith('HorizonBuffer<') || objType.startsWith('Horizon::HorizonBuffer<')) {
                        const mName = expr.callee.member;
                        const callArgs = expr.args || expr.arguments || [];
                        if (mName === 'toDevice' || mName === 'fromDevice') {
                            return callArgs.length === 0
                                ? `Horizon::System::TaskFuture<${objType}>`
                                : 'Horizon::System::TaskFuture<void>';
                        }
                        if (mName === 'length' || mName === 'size' || mName === 'byteLength' || mName === 'dim') {
                            return 'size_t';
                        }
                        if (mName === 'isAlive' || mName === 'isGpu') {
                            return 'bool';
                        }
                    }
                    if (objType.startsWith('HorizonShared<') || objType.startsWith('Horizon::HorizonShared<')) {
                        const elemCpp = objType.slice(objType.indexOf('<') + 1, objType.lastIndexOf('>'));
                        const mName = expr.callee.member;
                        if (mName === 'get') return elemCpp;
                        if (mName === 'refCount') return 'int';
                        if (mName === 'isAlive') return 'bool';
                    }
                    const { baseClassName } = this._extractBaseClassName(objType);
                    const userRet = this.userMethodReturnTypes.get(`${baseClassName}.${expr.callee.member}`);
                    if (userRet) return this.mapType(userRet);
                    const found = this._findModuleSymbol(baseClassName);
                    const mSym = found?.sym?.methods?.[expr.callee.member];
                    if (mSym && expr.typeArgs && expr.typeArgs.length === 1) {
                        const rawRet = mSym.returnType;
                        if (rawRet === 'T' || rawRet === '<T>') {
                            return this.mapType(expr.typeArgs[0]);
                        }
                        if (rawRet === '[T]' || rawRet === '[<T>]' || rawRet === '[Entity]' || rawRet === '[SerpentEntity]') {
                            return `Horizon::HorizonList<${this.mapType(expr.typeArgs[0])}>`;
                        }
                    }
                    const mRet = this._resolveSymbolReturnType(mSym);
                    if (mRet) return mRet;
                    for (const mod of ModuleRegistry.allModules()) {
                        const cppRoot = mod.cppRoot || mod.cppNamespace;
                        if (cppRoot === objType && mod.symbols?.[expr.callee.member]) {
                            const sRet = this._resolveSymbolReturnType(mod.symbols[expr.callee.member]);
                            if (sRet) return sRet;
                        }
                    }
                }
            } else if (expr.callee?.type === 'Identifier') {
                if (expr.callee.name === 'Shared') {
                    const rawArg = (expr.args || expr.arguments)?.[0];
                    const arg = rawArg?.value ?? rawArg;
                    const innerT = arg ? this.getExpressionType(arg) : null;
                    return innerT ? `Horizon::HorizonShared<${innerT}>` : 'Horizon::HorizonShared<auto>';
                }
                const fnRet = _resolveUserFnCppType(expr.callee.name);
                if (fnRet) return fnRet;
                const found = this._findModuleSymbol(expr.callee.name);
                if (found && (found.sym.kind === 'function' || found.sym.type === 'function')) {
                    const sRet = this._resolveSymbolReturnType(found.sym);
                    if (sRet) return sRet;
                }
            }
        }
        if (expr.type === 'IndexAccess') {
            if (expr._customIndexReturnType) {
                return this.mapType(expr._customIndexReturnType);
            }
            const objType = this.getExpressionType(expr.object);
            if (objType && (objType.startsWith('HorizonList<') || objType.startsWith('Horizon::HorizonList<'))) {
                return objType.slice(objType.indexOf('<') + 1, objType.lastIndexOf('>'));
            }
            let root = expr.object;
            while (root && root.type === 'IndexAccess') root = root.object;
            const rootType = this.getExpressionType(root);
            if (rootType && (rootType.startsWith('HorizonBuffer<') || rootType.startsWith('Horizon::HorizonBuffer<'))) {
                return rootType.slice(rootType.indexOf('<') + 1, rootType.lastIndexOf('>'));
            }
        }
        return null;
    }

    indent() { return '    '.repeat(this.indentLevel); }

    _mapExceptionCppClass(name) {
        const map = {
            Exception: 'Horizon::System::Exception',
            RuntimeException: 'Horizon::System::RuntimeException',
            ValueError: 'Horizon::System::ValueError',
            ValidationError: 'Horizon::System::ValidationError',
            ParseError: 'Horizon::System::ParseError',
            NetworkException: 'Horizon::System::NetworkException',
            PermissionException: 'Horizon::System::PermissionException',
            RpcTimeoutException: 'Horizon::System::RpcTimeoutException',
            BrokerUnavailableException: 'Horizon::System::BrokerUnavailableException',
            TargetOfflineException: 'Horizon::System::TargetOfflineException',
            NullReferenceException: 'Horizon::System::NullReferenceException',
            ArithmeticException: 'Horizon::System::ArithmeticException',
            KilledException: 'Horizon::System::KilledException'
        };
        return map[name] || null;
    }

    _buildFixedListInit(typeStr, dims) {
        if (!dims || dims.length === 0) return `${typeStr}{}`;
        const n = dims[0];
        if (dims.length === 1) {
            return `${typeStr}(${n})`;
        }
        const prefix = 'Horizon::HorizonList<';
        if (typeStr.startsWith(prefix) && typeStr.endsWith('>')) {
            const innerType = typeStr.slice(prefix.length, -1);
            return `${typeStr}(${n}, ${this._buildFixedListInit(innerType, dims.slice(1))})`;
        }
        return `${typeStr}(${n})`;
    }

    mapType(t) {
        if (!t) return 'void';
        if (typeof t === 'string') {
            t = t.trim();
            for (const plugin of pluginRegistry.plugins) {
                if (plugin.cpp && plugin.cpp.types && plugin.cpp.types[t]) {
                    return plugin.cpp.types[t];
                }
            }
            if (this.systemSymbolMap.has(t)) t = this.systemSymbolMap.get(t);

            if (t.startsWith('Future<') && t.endsWith('>')) {
                const inner = t.slice(7, -1);
                const mappedInner = (inner === 'void') ? 'void' : this.mapType(inner);
                return `Horizon::System::TaskFuture<${mappedInner}>`;
            }

            if (t === 'Bytes') return 'Horizon::HorizonBuffer<uint8_t>';
            if (t.startsWith('Buffer<') && t.endsWith('>')) {
                const inner = t.slice(7, -1).trim();
                return `Horizon::HorizonBuffer<${this.mapType(inner)}>`;
            }
            if (t.startsWith('Shared<') && t.endsWith('>')) {
                const inner = t.slice(7, -1).trim();
                return `Horizon::HorizonShared<${this.mapType(inner)}>`;
            }

            if (t.startsWith('[') && t.endsWith(']')) {
                return `Horizon::HorizonList<${this.mapType(t.slice(1, -1))}>`;
            }

            if (t.startsWith('{') && t.endsWith('}')) {
                const inner = t.slice(1, -1);
                let parts = this._splitTopLevel(inner, ':');
                if (parts.length !== 2) parts = this._splitTopLevel(inner, ',');
                if (parts.length === 2) {
                    return `Horizon::HorizonMap<${this.mapType(parts[0])}, ${this.mapType(parts[1])}>`;
                }
            }

            if (t.startsWith('outlet ')) return `Horizon::System::Dataflow::Outlet<${this.mapType(t.slice(7).trim())}>`;
            if (t.startsWith('inlet ')) return `Horizon::System::Dataflow::Inlet<${this.mapType(t.slice(6).trim())}>`;

            if (t.includes('<') && t.endsWith('>')) {
                const openIdx = t.indexOf('<');
                const base = t.substring(0, openIdx).trim();
                const inner = t.substring(openIdx + 1, t.length - 1);
                const mappedBase = this.mapType(base).replace(/\*$/, '');
                const mappedInner = this._splitTopLevel(inner, ',').map(s => this.mapType(s)).join(', ');
                let res = `${mappedBase}<${mappedInner}>`;
                if (this._isHeapRefType(base) || this._isHeapRefType(mappedBase)) res += '*';
                return res;
            }

            if (t === 'int8') return 'int8_t';
            if (t === 'int16') return 'int16_t';
            if (t === 'int32' || t === 'Int32' || t === 'int') return 'int32_t';
            if (t === 'int64') return 'int64_t';
            if (t === 'uint8' || t === 'byte') return 'uint8_t';
            if (t === 'uint16') return 'uint16_t';
            if (t === 'uint32') return 'uint32_t';
            if (t === 'uint64') return 'uint64_t';
            if (t === 'float32' || t === 'Float32' || t === 'float') return 'float';
            if (t === 'float64' || t === 'double') return 'double';
            if (t === 'fixed16') return 'Horizon::Fixed16';
            if (t === 'fixed32') return 'Horizon::Fixed32';
            if (t === 'fixed64') return 'Horizon::Fixed64';
            if (t === 'complex32') return 'std::complex<float>';
            if (t === 'complex64') return 'std::complex<double>';
            if (t === 'quat32') return 'Horizon::System::Math::Quaternion<float>';
            if (t === 'quat64') return 'Horizon::System::Math::Quaternion<double>';
            if (t === 'string' || t === 'String') return 'std::string';
            if (t === 'bool' || t === 'Bool') return 'bool';
            if (t === 'char') return 'char';
            if (t === 'void') return 'Horizon::System::Signal';
            if (t === 'auto') return 'auto';

            const excClass = this._mapExceptionCppClass(t);
            if (excClass) return excClass;

            if (t.includes('.')) {
                const prefix = t.split('.')[0];
                if (this.hzNamespaceAliases.has(prefix)) {
                    return this.mapType(t.slice(prefix.length + 1));
                }
            }
            if (this.structNames.has(t)) return t;
            if (this.classNames.has(t)) return t + '*';
            if (this.unitNames.has(t)) return t + '*';
            if (t === 'BaseUnit') return 'Horizon::System::Distributed::BaseUnit*';
            if (t === 'Type') return 'Horizon::System::Type';
            if (t === 'State') return 'Horizon::System::State';
            if (t === 'Camera') return 'Horizon::System::Devices::Camera*';
            if (t === 'Window' || t === 'UI.Window') return 'Horizon::UI::AppWindow*';
            if (t === 'Model') return 'Horizon::System::ML::Model*';
            if (t === 'Resize') return 'Horizon::Image::Resize*';
            if (t === 'Saturation') return 'Horizon::Image::Saturation*';
            if (t === 'Crop') return 'Horizon::Image::Crop*';
            if (t === 'Transform') return 'Horizon::Image::Transform*';
            if (t === 'UI.Video' || t === 'Video') return 'Horizon::UI::Video*';
            if (t === 'UI.Text' || t === 'Text') return 'Horizon::UI::Text*';
            if (t === 'UI.BoundingBox' || t === 'BoundingBox') return 'Horizon::UI::BoundingBox*';
            if (t === 'UI.StackLayout' || t === 'StackLayout') return 'Horizon::UI::StackLayout*';
            if (t === 'UI.FillLayout' || t === 'FillLayout') return 'Horizon::UI::FillLayout*';
            if (t === 'UI.Slider' || t === 'Slider') return 'Horizon::UI::Slider*';
            if (t === 'UI.HorizontalLayout' || t === 'HorizontalLayout') return 'Horizon::UI::HorizontalLayout*';
            if (t === 'UI.VerticalLayout' || t === 'VerticalLayout') return 'Horizon::UI::VerticalLayout*';
            if (t === 'UI.Marker' || t === 'Marker') return 'Horizon::UI::Marker*';
            if (t === 'UI2D.FrameBufferCanvas' || t === 'FrameBufferCanvas') return 'Horizon::UI::FrameBufferCanvas*';
            if (t === 'UI2D.Sprite' || t === 'Sprite') return 'Horizon::UI::Sprite*';
            if (t === 'Tensor') return 'Horizon::System::ML::Tensor';
            if (t === 'VisionDetection') return 'Horizon::System::ML::VisionDetection';
            if (!t.endsWith('*')) {
                let lookupName = t;
                if (t.includes('::')) {
                    lookupName = t.slice(t.lastIndexOf('::') + 2);
                } else if (t.includes('.')) {
                    lookupName = t.split('.').pop();
                }
                for (const mod of ModuleRegistry.allModules()) {
                    const cppRoot = mod.cppRoot || mod.cppNamespace;
                    if (!mod.symbols || !cppRoot) continue;
                    let sym = mod.symbols[t] || mod.symbols[lookupName];
                    let symKey = mod.symbols[t] ? t : lookupName;
                    if (!sym && t.startsWith(`${cppRoot}::`)) {
                        const tail = t.slice(cppRoot.length + 2);
                        const found = Object.entries(mod.symbols).find(([, s]) => (s.cppName || '') === tail);
                        if (found) [symKey, sym] = found;
                    }
                    if (sym && (sym.type === 'Unit' || sym.type === 'Class' || sym.type === 'Struct')) {
                        const cppQualified = `${cppRoot}::${sym.cppName || symKey}`;
                        return sym.type === 'Struct' ? cppQualified : `${cppQualified}*`;
                    }
                }
            }
            if (t.includes('::') && !t.endsWith('*') && !this.structNames.has(t)) return t + '*';
            return t;
        }
        if (t.type === 'FunctionType') {
            const paramTypes = (t.paramTypes || []).map(p => this.mapType(p)).join(', ');
            const isVoid = !t.returnType || t.returnType === 'void' || t.returnType?.type === 'VoidType';
            const retType = isVoid ? 'void' : this.mapType(t.returnType);
            return `std::function<${retType}(${paramTypes})>`;
        }
        if (t.type === 'VoidType') return 'Horizon::System::Signal';
        if (t.type === 'AutoType') return 'auto';
        return 'void';
    }

    _emitCatchClausesTail(catchClauses) {
        if (!catchClauses || catchClauses.length === 0) return '';
        if (catchClauses.length === 1 && !catchClauses[0].paramName && !catchClauses[0].varName) {
            const c = catchClauses[0];
            const cppExc = this._mapExceptionCppClass(c.errorType) || 'Horizon::System::Exception';
            let code = ` catch (const ${cppExc}&) {\n`;
            this.indentLevel++;
            const oldDeclared = new Set(this.declaredVars);
            code += this.visit(c.body);
            this.declaredVars = oldDeclared;
            this.indentLevel--;
            code += `${this.indent()}}`;
            return code;
        }
        let code = ` catch (const Horizon::System::Exception& _hz_exc) {\n`;
        this.indentLevel++;
        for (let i = 0; i < catchClauses.length; i++) {
            const c = catchClauses[i];
            const cppExc = this._mapExceptionCppClass(c.errorType) || 'Horizon::System::Exception';
            const varName = c.paramName || c.varName;
            const kw = i === 0 ? 'if' : 'else if';
            if (cppExc === 'Horizon::System::Exception') {
                code += `${this.indent()}${i === 0 ? '' : 'else '}{\n`;
                this.indentLevel++;
                const oldDeclared = new Set(this.declaredVars);
                if (varName) {
                    this.declaredVars.add(varName);
                    this.varTypeMap.set(varName, cppExc);
                    code += `${this.indent()}const ${cppExc}& ${varName} = _hz_exc;\n`;
                }
                code += this.visit(c.body);
                this.declaredVars = oldDeclared;
                this.indentLevel--;
                code += `${this.indent()}}\n`;
                break;
            } else {
                const oldDeclared = new Set(this.declaredVars);
                if (varName) {
                    code += `${this.indent()}${kw} (const auto* _hz_cast = dynamic_cast<const ${cppExc}*>(&_hz_exc)) {\n`;
                    this.indentLevel++;
                    this.declaredVars.add(varName);
                    this.varTypeMap.set(varName, cppExc);
                    code += `${this.indent()}const ${cppExc}& ${varName} = *_hz_cast;\n`;
                } else {
                    code += `${this.indent()}${kw} (dynamic_cast<const ${cppExc}*>(&_hz_exc) != nullptr) {\n`;
                    this.indentLevel++;
                }
                code += this.visit(c.body);
                this.declaredVars = oldDeclared;
                this.indentLevel--;
                code += `${this.indent()}}\n`;
                if (i === catchClauses.length - 1) {
                    code += `${this.indent()}else { throw; }\n`;
                }
            }
        }
        this.indentLevel--;
        code += `${this.indent()}}`;
        return code;
    }

    _emitCatchWrapper(bodyCode, catchClauses, defaultReturnIfHandled = '') {
        if (!catchClauses || catchClauses.length === 0) return bodyCode;
        let code = `${this.indent()}try {\n`;
        code += bodyCode;
        code += `${this.indent()}} catch (const Horizon::System::StateChangeException&) {\n`;
        code += `${this.indent()}    throw;\n`;
        code += `${this.indent()}}${this._emitCatchClausesTail(catchClauses)}\n`;
        if (defaultReturnIfHandled) code += defaultReturnIfHandled;
        return code;
    }

    _emitAsyncOperand(op) {
        if (op.type === 'AsyncJoinExpression') {
            const threadName = this._currentThreadName;
            const prefix = (this._inBehavior === true) ? '_self_ptr' : 'this';
            const reqState = threadName ? `${prefix}->_requested_state_${threadName}` : `std::string("")`;
            const innerParts = op.operands.map(o => this._emitAsyncOperand(o));
            return `std::async(std::launch::async, [=](){ return Horizon::System::await_join(${prefix}, ${reqState}, ${innerParts.join(', ')}); })`;
        }
        if (op.type === 'AsyncRaceExpression') {
            const threadName = this._currentThreadName;
            const prefix = (this._inBehavior === true) ? '_self_ptr' : 'this';
            const reqState = threadName ? `${prefix}->_requested_state_${threadName}` : `std::string("")`;
            const innerParts = op.operands.map(o => this._emitAsyncOperand(o));
            return `std::async(std::launch::async, [=](){ return Horizon::System::await_race(${prefix}, ${reqState}, ${innerParts.join(', ')}); })`;
        }
        if (op.type === 'FunctionCall' || op.type === 'RequestExpression') {
            return `[=, this](){ return ${this.visit(op)}; }`;
        }
        return this.visit(op);
    }

    _serializeArgs(args) {
        if (!args || args.length === 0) return 'std::string("")';
        const parts = args.map(a => this._serializeAsString(a.value ?? a));
        if (parts.length === 1) return parts[0];
        return parts.join(' + std::string("\\x1F") + ');
    }

    _emitCoercedAggregate(node) {
        const cppType = this.mapType(node._coercedType);
        const fields = node._coercedFields || [];
        if (node._coercedKind === 'class' && cppType.endsWith('*')) {
            const rawClass = cppType.slice(0, -1);
            const assigns = fields.map(f => `_agg->${f.name} = ${this.visit(f.value)};`).join(' ');
            const body = assigns ? `auto* _agg = new ${rawClass}(); ${assigns} return _agg;` : `auto* _agg = new ${rawClass}(); return _agg;`;
            return `([&]() { ${body} }())`;
        }
        const assigns = fields.map(f => `_agg.${f.name} = ${this.visit(f.value)};`).join(' ');
        const body = assigns ? `${cppType} _agg{}; ${assigns} return _agg;` : `${cppType} _agg{}; return _agg;`;
        return `([&]() { ${body} }())`;
    }

    /**
     * Emits a C++ IIFE for a slice broadcast method call chain (e.g. items[:].m1().m2()).
     */
    _emitSliceBroadcastCall(node) {
        return this._emitSliceBroadcast(node);
    }

    /**
     * Emits a C++ IIFE for a slice broadcast property projection (e.g. items[:].x).
     */
    _emitSliceBroadcastProperty(node) {
        return this._emitSliceBroadcast(node);
    }

    /**
     * Unwraps a slice broadcast chain of calls/property accesses down to the root
     * SliceExpression and emits an in-place void loop or a projected HorizonList.
     */
    _emitSliceBroadcast(node) {
        const chain = [];
        let cur = node;
        while (cur) {
            if (cur.type === 'FunctionCall' && cur._sliceBroadcast && cur.callee?.type === 'MemberAccess') {
                chain.unshift({
                    kind: 'call',
                    name: cur.callee.member,
                    args: cur.args || cur.arguments || [],
                    returnType: cur._sliceReturnType || 'void',
                    elemType: cur._sliceElemType
                });
                cur = cur.callee.object;
            } else if (cur.type === 'MemberAccess' && cur._sliceBroadcast && !cur._sliceMemberInfo?.isMethod) {
                chain.unshift({
                    kind: 'prop',
                    name: cur.member,
                    args: [],
                    returnType: cur._sliceMemberInfo?.returnType || cur._sliceReturnType || 'auto',
                    elemType: cur._sliceElemType || cur._sliceMemberInfo?.elemType
                });
                cur = cur.object;
            } else {
                break;
            }
        }

        if (chain.length === 0 || !cur || cur.type !== 'SliceExpression') {
            return '/* invalid slice broadcast */';
        }

        const arrExpr = this.visit(cur.object);
        const stepExpr = cur.step ? this.visit(cur.step) : '1';
        const startExpr = cur.start ? this.visit(cur.start) : null;
        const stopExpr = cur.stop ? this.visit(cur.stop) : null;

        let elemCpp = chain[0].elemType ? this.mapType(chain[0].elemType) : null;
        if (!elemCpp) {
            const listCpp = this.getExpressionType(cur.object);
            if (listCpp && (listCpp.startsWith('HorizonList<') || listCpp.startsWith('Horizon::HorizonList<'))) {
                elemCpp = listCpp.slice(listCpp.indexOf('<') + 1, listCpp.lastIndexOf('>'));
            }
        }
        const rootIsPtr = Boolean(elemCpp && elemCpp.endsWith('*'));

        let expr = '_sl_el';
        for (let i = 0; i < chain.length; i++) {
            const step = chain[i];
            const isPtr = i === 0
                ? rootIsPtr
                : Boolean(chain[i - 1].returnType && this.mapType(chain[i - 1].returnType).endsWith('*'));

            if (step.kind === 'call') {
                const argStr = step.args.map(arg => this.visit(arg.value ?? arg)).join(', ');
                if (isPtr) {
                    expr = `Horizon::System::check_null(${expr}, "${step.name}")->${step.name}(${argStr})`;
                } else {
                    expr = `${expr}.${step.name}(${argStr})`;
                }
            } else {
                if (step.name === 'length' && !isPtr) {
                    expr = `${expr}.size()`;
                } else if (isPtr) {
                    expr = `Horizon::System::check_null(${expr}, "${step.name}")->${step.name}`;
                } else {
                    expr = `${expr}.${step.name}`;
                }
            }
        }

        const startInit = startExpr !== null ? `static_cast<int64_t>(${startExpr})` : '(_sl_step > 0 ? int64_t{0} : _sl_len - 1)';
        const stopInit = stopExpr !== null ? `static_cast<int64_t>(${stopExpr})` : '(_sl_step > 0 ? _sl_len : int64_t{-1})';
        const negStop = stopExpr !== null ? ' if (_sl_stop < 0) _sl_stop += _sl_len;' : '';
        const loopSetup =
            `auto&& _sl_arr = ${arrExpr}; ` +
            `int64_t _sl_len = static_cast<int64_t>(_sl_arr.size()); ` +
            `int64_t _sl_step = static_cast<int64_t>(${stepExpr});`;
        const boundsSetup =
            `int64_t _sl_start = ${startInit}; ` +
            `int64_t _sl_stop = ${stopInit}; ` +
            `if (_sl_start < 0) _sl_start += _sl_len;${negStop} ` +
            `if (_sl_step > 0 && _sl_start < 0) _sl_start = 0; ` +
            `if (_sl_step < 0 && _sl_start >= _sl_len) _sl_start = _sl_len - 1;`;
        const loopHeader =
            `for (int64_t _sl_i = _sl_start; (_sl_step > 0 ? _sl_i < _sl_stop : _sl_i > _sl_stop); _sl_i += _sl_step) { ` +
            `if (_sl_i >= 0 && _sl_i < _sl_len) { ` +
            `auto&& _sl_el = _sl_arr[static_cast<size_t>(_sl_i)];`;

        const finalRet = chain[chain.length - 1].returnType;
        const isVoid = !finalRet || finalRet === 'void' || finalRet?.type === 'VoidType';
        if (isVoid) {
            return `([&]() { ${loopSetup} if (_sl_step == 0) return; ${boundsSetup} ${loopHeader} ${expr}; } } }())`;
        }

        const mappedRet = this.mapType(finalRet);
        const retCpp = mappedRet === 'auto'
            ? `std::decay_t<decltype(${expr.replace(/\b_sl_el\b/g, '_sl_arr[0]')})>`
            : mappedRet;
        return `([&]() { Horizon::HorizonList<${retCpp}> _sl_res; ${loopSetup} if (_sl_step == 0) return _sl_res; ${boundsSetup} ${loopHeader} _sl_res.push_back(${expr}); } } return _sl_res; }())`;
    }

    /**
     * Emits a C++ IIFE for in-place slice assignment:
     *   - arr[:] = 0
     *   - arr[1:3] = otherList
     *   - bots[:].hp = 50
     */
    _emitSliceAssignment(targetNode, valueNode, operator = '=') {
        const op = operator || '=';
        const valExpr = this.visit(valueNode);

        let sliceNode = targetNode;
        let memberName = null;
        let elemTypeHint = null;
        if (targetNode.type === 'MemberAccess' && targetNode._sliceBroadcast) {
            sliceNode = targetNode.object;
            memberName = targetNode.member;
            elemTypeHint = targetNode._sliceElemType || targetNode._sliceMemberInfo?.elemType || null;
        }
        if (!sliceNode || sliceNode.type !== 'SliceExpression') {
            return `${this.visit(targetNode)} ${op} ${valExpr}`;
        }

        const arrExpr = this.visit(sliceNode.object);
        const stepExpr = sliceNode.step ? this.visit(sliceNode.step) : '1';
        const startExpr = sliceNode.start ? this.visit(sliceNode.start) : null;
        const stopExpr = sliceNode.stop ? this.visit(sliceNode.stop) : null;

        const startInit = startExpr !== null ? `static_cast<int64_t>(${startExpr})` : '(_sl_step > 0 ? int64_t{0} : _sl_len - 1)';
        const stopInit = stopExpr !== null ? `static_cast<int64_t>(${stopExpr})` : '(_sl_step > 0 ? _sl_len : int64_t{-1})';
        const negStop = stopExpr !== null ? ' if (_sl_stop < 0) _sl_stop += _sl_len;' : '';

        const loopSetup =
            `auto&& _sl_arr = ${arrExpr}; ` +
            `int64_t _sl_len = static_cast<int64_t>(_sl_arr.size()); ` +
            `int64_t _sl_step = static_cast<int64_t>(${stepExpr}); ` +
            `if (_sl_step == 0) return; ` +
            `int64_t _sl_start = ${startInit}; ` +
            `int64_t _sl_stop = ${stopInit}; ` +
            `if (_sl_start < 0) _sl_start += _sl_len;${negStop} ` +
            `if (_sl_step > 0 && _sl_start < 0) _sl_start = 0; ` +
            `if (_sl_step < 0 && _sl_start >= _sl_len) _sl_start = _sl_len - 1; ` +
            `size_t _sl_k = 0;`;

        if (memberName) {
            let elemCpp = elemTypeHint ? this.mapType(elemTypeHint) : null;
            if (!elemCpp) {
                const listCpp = this.getExpressionType(sliceNode.object);
                if (listCpp && (listCpp.startsWith('HorizonList<') || listCpp.startsWith('Horizon::HorizonList<'))) {
                    elemCpp = listCpp.slice(listCpp.indexOf('<') + 1, listCpp.lastIndexOf('>'));
                }
            }
            const isPtr = Boolean(elemCpp && elemCpp.endsWith('*'));
            const lhs = isPtr
                ? `Horizon::System::check_null(_sl_el, "${memberName}")->${memberName}`
                : `_sl_el.${memberName}`;
            return `([&](auto&& _sl_rhs) { ${loopSetup} for (int64_t _sl_i = _sl_start; (_sl_step > 0 ? _sl_i < _sl_stop : _sl_i > _sl_stop); _sl_i += _sl_step) { if (_sl_i >= 0 && _sl_i < _sl_len) { auto&& _sl_el = _sl_arr[static_cast<size_t>(_sl_i)]; ${lhs} ${op} _sl_rhs; } } }(${valExpr}))`;
        }

        return `([&](auto&& _sl_rhs) { ${loopSetup} for (int64_t _sl_i = _sl_start; (_sl_step > 0 ? _sl_i < _sl_stop : _sl_i > _sl_stop); _sl_i += _sl_step) { if (_sl_i >= 0 && _sl_i < _sl_len) { if constexpr (std::is_assignable_v<decltype(_sl_arr[size_t{0}]), decltype(_sl_rhs)>) { _sl_arr[static_cast<size_t>(_sl_i)] ${op} _sl_rhs; } else { if (_sl_k < _sl_rhs.size()) _sl_arr[static_cast<size_t>(_sl_i)] ${op} _sl_rhs[_sl_k]; ++_sl_k; } } } }(${valExpr}))`;
    }

    visit(node) {
        if (!node) return '';
        if (Array.isArray(node)) {
            return node.map(n => {
                const c = this.visit(n);
                if (!c) return '';
                const t = c.trim();
                const needsSemicolon = (!t.endsWith(';') && !t.endsWith('}')) || (t.includes(' = ') && !this._isBlockEnd(t));
                return this.indent() + t + (needsSemicolon ? ';' : '');
            }).filter(Boolean).join('\n') + '\n';
        }

        switch (node.type) {
            case 'Program': {
                const imports = node.statements.filter(s => s.type === 'ImportDeclaration');
                for (const imp of imports) this.visit(imp);

                for (const s of node.statements) {
                    if (s.type === 'UnitDeclaration') {
                        this.unitNames.add(s.name);
                        if (s.isSingleton) this.singletonUnits.add(s.name);
                        for (const b of (s.body || [])) {
                            if (b.type === 'MethodDeclaration') {
                                this.userMethodReturnTypes.set(`${s.name}.${b.name}`, b.returnType || 'void');
                            }
                        }
                    } else if (s.type === 'ClassDeclaration') {
                        this.classNames.add(s.name);
                        for (const b of (s.body || [])) {
                            if (b.type === 'MethodDeclaration') {
                                this.userMethodReturnTypes.set(`${s.name}.${b.name}`, b.returnType || 'void');
                            }
                        }
                    } else if (s.type === 'StructDeclaration') {
                        this.structNames.add(s.name);
                    } else if (s.type === 'FunctionDeclaration') {
                        this.functionDecls.set(s.name, s);
                    }
                }

                // Emit forward declarations for structs, classes, and units
                for (const s of node.statements) {
                    if (s.type === 'StructDeclaration' || s.type === 'UnitDeclaration') {
                        const gp = s.genericParams?.length ? `template<${s.genericParams.map(p => `typename ${p}`).join(', ')}> ` : '';
                        const fwd = `${gp}struct ${s.name};\n`;
                        this.output += fwd;
                        if (s.type === 'StructDeclaration') {
                            this._dforHelperDecls.push(fwd);
                        }
                    } else if (s.type === 'ClassDeclaration') {
                        const gp = s.genericParams?.length ? `template<${s.genericParams.map(p => `typename ${p}`).join(', ')}> ` : '';
                        this.output += `${gp}class ${s.name};\n`;
                    }
                }
                this.output += '\n';

                const declTypes = new Set(['InterfaceDeclaration', 'StructDeclaration', 'ClassDeclaration', 'FunctionDeclaration', 'UnitDeclaration']);
                const topLevelConsts = node.statements.filter(s => s.type === 'VariableDeclaration' && s.constant);
                const topLevelDecls = node.statements.filter(s => declTypes.has(s.type));
                const mainStmts = node.statements.filter(s => !declTypes.has(s.type) && !(s.type === 'VariableDeclaration' && s.constant) && s.type !== 'ImportDeclaration' && s.type !== 'ModuleDeclaration');

                for (const c of topLevelConsts) {
                    const code = this.visit(c);
                    if (code) this.output += `${code};\n`;
                }
                if (topLevelConsts.length > 0) this.output += '\n';

                for (const decl of topLevelDecls) {
                    const startPos = this.output.length;
                    this.visit(decl);
                    if (decl.type === 'StructDeclaration' || decl.type === 'FunctionDeclaration') {
                        this._dforHelperDecls.push(this.output.slice(startPos));
                    }
                }

                if (this.isPlugin) {
                    this.output += `\nextern "C" Horizon::System::Distributed::BaseUnit* horizon_hzp_spawn(const char* unitName, void* hostCanvas, void* hostVfs) {\n`;
                    this.output += `    if (hostVfs) Horizon::System::VFS::setActiveInstance(static_cast<Horizon::System::VFS*>(hostVfs));\n`;
                    this.output += `    if (!unitName) return nullptr;\n`;
                    this.output += `    std::string _u(unitName);\n`;
                    for (const s of node.statements) {
                        if (s.type !== 'UnitDeclaration') continue;
                        if (s.genericParams && s.genericParams.length > 0) continue;
                        const ctor = (s.body || []).find(
                            e => e.type === 'ConstructorDeclaration' || (e.type === 'MethodDeclaration' && e.name === 'constructor')
                        );
                        const params = ctor ? (ctor.parameters || ctor.params || []) : [];
                        if (params.length === 1) {
                            this.output += `    if (_u == "${s.name}") return static_cast<Horizon::System::Distributed::BaseUnit*>((new ${s.name}(static_cast<Horizon::UI::FrameBufferCanvas*>(hostCanvas)))->_start_behavior());\n`;
                        } else if (params.length === 0) {
                            this.output += `    if (_u == "${s.name}") return static_cast<Horizon::System::Distributed::BaseUnit*>((new ${s.name}())->_start_behavior());\n`;
                        }
                    }
                    this.output += `    return nullptr;\n}\n`;
                    break;
                }

                const hasSingletons = this.singletonUnits.size > 0;
                if (mainStmts.length > 0 || hasSingletons) {
                    const entryUnitName = '__HorizonEntry';
                    this.unitNames.add(entryUnitName);
                    const unitVars = mainStmts
                        .filter(s => (s.type === 'VariableDeclaration' && s.value) || (s.type === 'Assignment' && s.target.type === 'Identifier'))
                        .filter(s => {
                            if (s.type === 'VariableDeclaration') {
                                const t = s.varType?.name || s.varType;
                                return this._isUnitType(t);
                            } else {
                                if (s.value && s.value.type === 'NewExpression') {
                                    const t = s.value.callee.name || s.value.callee;
                                    return this._isUnitType(t);
                                }
                                return false;
                            }
                        });
                    const unitVarNames = [...new Set(unitVars.map(s => s.type === 'VariableDeclaration' ? s.name : s.target.name))];
                    const mainUnit = {
                        type: 'UnitDeclaration',
                        name: entryUnitName,
                        body: [{
                            type: 'BehaviorDeclaration',
                            behaviorType: 'exclusive',
                            body: mainStmts,
                            catchClauses: node.catchClauses || [],
                            _entryWaitVars: unitVarNames
                        }],
                        _waitVars: [],
                        _isEntryUnit: true
                    };
                    this.visit(mainUnit);

                    const metadata = node.metadata?.entries || {};
                    const _getVal = (val) => {
                        if (!val) return val;
                        if (val.type === 'StringLiteral') return val.value;
                        if (val.type === 'IntegerLiteral' || val.type === 'FloatLiteral' || val.type === 'BooleanLiteral') return val.value;
                        if (val.type === 'ListLiteral') return val.elements.map(e => _getVal(e));
                        return val;
                    };
                    const appId = _getVal(metadata.appid) || 'local';
                    const groups = _getVal(metadata.broadcastGroups);

                    let defaultGroupsStr = '"__default__"';
                    if (groups !== undefined && groups !== null) {
                        if (Array.isArray(groups)) {
                            defaultGroupsStr = groups.map(g => `"${g}"`).join(', ');
                        } else {
                            defaultGroupsStr = `"${groups}"`;
                        }
                    }

                    if (this._dforKernels.length > 0) {
                        this.output += '\n';
                        for (const k of this._dforKernels) {
                            this.output += k.code + '\n';
                        }
                        const workerSrc = this._buildDforWorkerSource();
                        this.output += `static const char* _HZ_DFOR_WORKER_SRC = R"HZDFORSRC(${workerSrc})HZDFORSRC";\n`;
                    }

                    this.output += `\nint main(int argc, char** argv) {\n`;
                    if (this._dforKernels.length > 0) {
                        this.output += `    // Register dfor kernels and check worker mode\n`;
                        for (const k of this._dforKernels) {
                            this.output += `    Horizon::Distributed::registerKernel("${k.id}", ${k.fnName});\n`;
                        }
                        this.output += `    Horizon::Distributed::DforRunner::get().setWorkerSource(_HZ_DFOR_WORKER_SRC);\n`;
                        this.output += `    if (argc >= 2 && std::string(argv[1]) == "--hz-dfor-worker") {\n`;
                        this.output += `        return Horizon::Distributed::runWorkerLoop(argc, argv);\n`;
                        this.output += `    }\n`;
                    }
                    this.output += `    Horizon::System::install_signal_handlers();\n`;
                    this.output += `    auto& dm = Horizon::System::Distributed::DiscoveryManager::get();\n`;
                    this.output += `    std::string finalAppId = "${appId}";\n`;
                    this.output += `    std::vector<std::string> defaultGroups = { ${defaultGroupsStr} };\n`;
                    this.output += `    bool groupsOverridden = false;\n`;
                    this.output += `    std::vector<std::string> cmdGroups;\n\n`;
                    this.output += `    auto parseGroups = [&](std::string val) {\n`;
                    this.output += `        groupsOverridden = true;\n`;
                    this.output += `        std::string clean = "";\n`;
                    this.output += `        for (char c : val) {\n`;
                    this.output += `            if (c != '[' && c != ']' && c != '"' && c != '\\'' && c != ' ') clean += c;\n`;
                    this.output += `        }\n`;
                    this.output += `        std::stringstream ss(clean);\n`;
                    this.output += `        std::string segment;\n`;
                    this.output += `        while (std::getline(ss, segment, ',')) {\n`;
                    this.output += `            if (!segment.empty()) cmdGroups.push_back(segment);\n`;
                    this.output += `        }\n`;
                    this.output += `    };\n\n`;
                    this.output += `    for (int i = 1; i < argc; ++i) {\n`;
                    this.output += `        std::string arg = argv[i];\n`;
                    this.output += `        if ((arg == "-a" || arg == "--appid") && i + 1 < argc) {\n`;
                    this.output += `            finalAppId = argv[++i];\n`;
                    this.output += `        } else if (arg.rfind("--appid=", 0) == 0) {\n`;
                    this.output += `            finalAppId = arg.substr(8);\n`;
                    this.output += `        } else if ((arg == "-b" || arg == "--broadcastGroups") && i + 1 < argc) {\n`;
                    this.output += `            parseGroups(argv[++i]);\n`;
                    this.output += `        } else if (arg.rfind("--broadcastGroups=", 0) == 0) {\n`;
                    this.output += `            parseGroups(arg.substr(18));\n`;
                    this.output += `        } else if (arg.rfind("-", 0) != 0) {\n`;
                    this.output += `            cmdGroups.push_back(arg);\n`;
                    this.output += `            groupsOverridden = true;\n`;
                    this.output += `        }\n`;
                    this.output += `    }\n\n`;
                    this.output += `    dm.localAppId = finalAppId;\n`;
                    this.output += `    if (groupsOverridden) {\n`;
                    this.output += `        for (const auto& g : cmdGroups) dm.attachGroup(g);\n`;
                    this.output += `    } else {\n`;
                    this.output += `        for (const auto& g : defaultGroups) dm.attachGroup(g);\n`;
                    this.output += `    }\n`;
                    this.output += `    dm.attachGroup("");\n`;
                    for (const sName of this.singletonUnits) {
                        this.output += `    ${sName}::instance()->_start_behavior();\n`;
                    }
                    this.output += `    ${entryUnitName}* app = ((new ${entryUnitName}())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;\n}\n`;
                } else {
                    if (this._dforKernels.length > 0) {
                        this.output += '\n';
                        for (const k of this._dforKernels) {
                            this.output += k.code + '\n';
                        }
                        const workerSrc = this._buildDforWorkerSource();
                        this.output += `static const char* _HZ_DFOR_WORKER_SRC = R"HZDFORSRC(${workerSrc})HZDFORSRC";\n`;
                    }
                    let dforPreamble = '';
                    if (this._dforKernels.length > 0) {
                        dforPreamble += `    // Register dfor kernels and check worker mode\n`;
                        for (const k of this._dforKernels) {
                            dforPreamble += `    Horizon::Distributed::registerKernel("${k.id}", ${k.fnName});\n`;
                        }
                        dforPreamble += `    Horizon::Distributed::DforRunner::get().setWorkerSource(_HZ_DFOR_WORKER_SRC);\n`;
                        dforPreamble += `    if (argc >= 2 && std::string(argv[1]) == "--hz-dfor-worker") {\n`;
                        dforPreamble += `        return Horizon::Distributed::runWorkerLoop(argc, argv);\n`;
                        dforPreamble += `    }\n`;
                    }
                    const mainUnitDecl = node.statements.find(s => s.type === 'UnitDeclaration' && s.name === 'Main');
                    if (mainUnitDecl) {
                        const sig = this._dforKernels.length > 0 ? 'int main(int argc, char** argv)' : 'int main()';
                        this.output += `\n${sig} {\n${dforPreamble}    Horizon::System::install_signal_handlers();\n    Main* app = ((new Main())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;\n}\n`;
                    } else if (this._dforKernels.length > 0) {
                        this.output += `\nint main(int argc, char** argv) {\n${dforPreamble}    Horizon::System::install_signal_handlers();\n    return 0;\n}\n`;
                    } else {
                        this.output += '\nint main() { Horizon::System::install_signal_handlers(); return 0; }\n';
                    }
                }
                break;
            }

            case 'ImportDeclaration': {
                if (node._hzNamespaceImports) {
                    for (const nsImp of node._hzNamespaceImports) {
                        this.hzNamespaceAliases.add(nsImp.alias || nsImp.name);
                    }
                }
                const moduleName = node.moduleName || node.resolvedModuleName || node.source || node.module || '';
                if (moduleName.startsWith('Horizon.') || ModuleRegistry.getModule(moduleName)) {
                    const mod = ModuleRegistry.getModule(moduleName);
                    if ((!node.imports || node.imports.length === 0) && mod) {
                        const cppRoot = mod.cppRoot || mod.cppNamespace;
                        if (cppRoot) {
                            const shortName = moduleName.includes('.') ? moduleName.split('.').pop() : moduleName;
                            const nsSym = mod.symbols?.[shortName];
                            if (nsSym && nsSym.type === 'Namespace') {
                                this.systemSymbolMap.set(shortName, `${cppRoot}::${nsSym.cppName || shortName}`);
                            } else {
                                this.systemSymbolMap.set(shortName, cppRoot);
                            }
                        }
                    }
                    for (const imp of (node.imports || [])) {
                        const symbolName = typeof imp === 'string' ? imp : imp.name;
                        const alias = typeof imp === 'string' ? imp : (imp.alias || imp.name);

                        const subMod = ModuleRegistry.getModule(`${moduleName}.${symbolName}`) ||
                                       (mod?.symbols?.[symbolName] ? null : ModuleRegistry.getModule(symbolName));
                        if (subMod && (subMod.cppRoot || subMod.cppNamespace)) {
                            const subRoot = subMod.cppRoot || subMod.cppNamespace;
                            const nsSym = subMod.symbols?.[symbolName];
                            if (nsSym && nsSym.type === 'Namespace') {
                                this.systemSymbolMap.set(alias, `${subRoot}::${nsSym.cppName || symbolName}`);
                            } else {
                                this.systemSymbolMap.set(alias, subRoot);
                            }
                            continue;
                        }

                        if (mod && mod.symbols) {
                            const symbol = mod.symbols[symbolName];
                            const cppRoot = mod.cppRoot || mod.cppNamespace;
                            if (symbol && cppRoot) {
                                const mapped = `${cppRoot}::${symbol.cppName || symbolName}`;
                                this.systemSymbolMap.set(alias, mapped);
                                if (symbol.type === 'Unit') {
                                    this.unitNames.add(alias);
                                    this.unitNames.add(mapped);
                                } else if (symbol.type === 'Struct') {
                                    this.structNames.add(alias);
                                    this.structNames.add(mapped);
                                }
                            }
                        }
                    }
                }
                break;
            }

            case 'InterfaceDeclaration': {
                this.output += `class ${node.name} {\npublic:\n`;
                this.output += `    virtual ~${node.name}() {}\n`;
                for (const member of node.methods) {
                    if (member.type === 'MethodDeclaration') {
                        const params = (member.parameters || []).map(p => `${this.mapType(p.varType || p.type)} ${p.name}`).join(', ');
                        const isVoid = !member.returnType || member.returnType === 'void' || member.returnType?.type === 'VoidType';
                        const retType = isVoid ? 'Horizon::System::Signal' : this.mapType(member.returnType);
                        this.output += `    virtual ${retType} ${member.name}(${params}) = 0;\n`;
                    }
                }
                this.output += '};\n\n';
                break;
            }

            case 'StructDeclaration': {
                const genericParams = node.genericParams || [];
                if (genericParams.length > 0) {
                    this.output += `template<${genericParams.map(p => `typename ${p}`).join(', ')}>\n`;
                }
                this.output += `struct ${node.name} {\n`;
                this.indentLevel++;
                const props = node.members || node.properties || [];
                for (const prop of props) {
                    const cppT = this.mapType(prop.varType || prop.type);
                    this.varTypeMap.set(`${node.name}.${prop.name}`, cppT);
                    const defVal = prop.value ? ` = ${this.visit(prop.value)}` : '';
                    this.output += this.indent() + `${cppT} ${prop.name}${defVal};\n`;
                }
                if (props.length === 0 || props.some(p => !p.value)) {
                    this.output += '\n' + this.indent() + `${node.name}() = default;\n`;
                } else {
                    this.output += '\n';
                }
                if (props.length > 0) {
                    const params = props.map(p => {
                        const defVal = p.value ? ` = ${this.visit(p.value)}` : '';
                        return `${this.mapType(p.varType || p.type)} _${p.name}${defVal}`;
                    }).join(', ');
                    const inits = props.map(p => `${p.name}(_${p.name})`).join(', ');
                    this.output += this.indent() + `explicit ${node.name}(${params}) : ${inits} {}\n`;
                }
                this.output += this.indent() + `std::string toString() const {\n`;
                this.output += this.indent() + `    std::stringstream _ss; _ss << "${node.name}("; `;
                props.forEach((p, idx) => {
                    this.output += `_ss << "${p.name}=" << Horizon::horizon_to_string(${p.name})${idx + 1 < props.length ? ' << ", "' : ''}; `;
                });
                this.output += `_ss << ")"; return _ss.str();\n`;
                this.output += this.indent() + `}\n`;
                this.indentLevel--;
                this.output += '};\n';
                if (genericParams.length === 0) {
                    this.output += `namespace Horizon { inline std::string horizon_to_string(const ::${node.name}& v) { return v.toString(); } }\n\n`;
                } else {
                    this.output += '\n';
                }
                break;
            }

            case 'ClassDeclaration': {
                this.currentUnitName = node.name;
                this.currentOwnerKind = 'class';
                const genericParams = node.genericParams || [];
                if (genericParams.length > 0) {
                    this.output += `template<${genericParams.map(p => `typename ${p}`).join(', ')}>\n`;
                }
                const baseClasses = (node.baseTypes || []).map(b => this.mapType(b).replace(/\*$/, ''));
                const inheritanceCode = baseClasses.length > 0
                    ? ' : ' + baseClasses.map(b => `public ${b}`).join(', ')
                    : ' : public Horizon::System::HierarchyNode';

                this.output += `class ${node.name}${inheritanceCode} {\npublic:\n`;
                this.indentLevel++;

                const props = node.body.filter(e => e.type === 'VariableDeclaration');
                const methods = node.body.filter(e => e.type === 'MethodDeclaration');
                const oldMemberVars = this._memberVars;
                this._memberVars = new Set([...props.map(p => p.name), ...methods.map(m => m.name)]);

                for (const prop of props) {
                    const typeStr = this.mapType(prop.varType || prop.type);
                    this.varTypeMap.set(`${node.name}.${prop.name}`, typeStr);
                    let defVal = prop.isInherit ? ' = nullptr' : '';
                    if (!defVal && prop.varTypeFixedDims && prop.varTypeFixedDims.length > 0) {
                        defVal = ` = ${this._buildFixedListInit(typeStr, prop.varTypeFixedDims)}`;
                    }
                    this.output += this.indent() + `${typeStr} ${prop.name}${defVal};\n`;
                }

                this.output += this.indent() + `virtual ~${node.name}() = default;\n`;
                this.output += this.indent() + `virtual Horizon::System::Type getType() const { return Horizon::System::Type("${node.name}"); }\n`;

                const ctorDecl = node.body.find(e => e.type === 'ConstructorDeclaration');
                if (ctorDecl && (ctorDecl.parameters || []).length > 0) {
                    // Also emit a default constructor so subclasses that don't explicitly call super(...) can default-construct base
                    if (props.some(p => p.isInherit || p.value)) {
                        this.output += this.indent() + `${node.name}() {\n`;
                        this.output += this.indent() + `    Horizon::System::HierarchyNode::OwnerScope _owner_scope(this);\n`;
                        this._emitPropInitializers(props);
                        this.output += this.indent() + `}\n`;
                    } else {
                        this.output += this.indent() + `${node.name}() = default;\n`;
                    }
                }

                if (ctorDecl) {
                    this._emitConstructor(node.name, ctorDecl, props, baseClasses, false);
                } else if (props.some(p => p.isInherit || p.value)) {
                    this.output += this.indent() + `${node.name}() {\n`;
                    this.output += this.indent() + `    Horizon::System::HierarchyNode::OwnerScope _owner_scope(this);\n`;
                    this._emitPropInitializers(props);
                    this.output += this.indent() + `}\n`;
                } else {
                    this.output += this.indent() + `${node.name}() = default;\n`;
                }

                for (const m of methods) {
                    this._emitMethod(m, true);
                }

                this._emitInheritDispatcher(methods);

                this.indentLevel--;
                this.output += '};\n\n';
                this._memberVars = oldMemberVars;
                this.currentUnitName = '';
                this.currentOwnerKind = null;
                break;
            }

            case 'FunctionDeclaration': {
                const genericParams = node.genericParams || [];
                if (genericParams.length > 0) {
                    this.output += `template<${genericParams.map(p => `typename ${p}`).join(', ')}>\n`;
                }
                const oldDeclared = new Set(this.declaredVars);
                const params = (node.parameters || []).map(p => {
                    this.declaredVars.add(p.name);
                    this.varTypeMap.set(p.name, this.mapType(p.varType || p.type));
                    const def = p.defaultValue ? ` = ${this.visit(p.defaultValue)}` : '';
                    return `${this.mapType(p.varType || p.type)} ${p.name}${def}`;
                }).join(', ');

                const isVoid = !node.returnType || node.returnType === 'void' || node.returnType?.type === 'VoidType';
                let innerRet = isVoid ? 'void' : this.mapType(node.returnType);
                const isAsync = node.isAsync || (typeof node.returnType === 'string' && node.returnType.startsWith('Future<'));
                let sigRet = innerRet;
                if (isAsync && !sigRet.startsWith('Horizon::System::TaskFuture<') && !sigRet.startsWith('std::future<')) {
                    sigRet = `Horizon::System::TaskFuture<${innerRet}>`;
                }
                const lambdaRet = (sigRet.startsWith('Horizon::System::TaskFuture<') && sigRet.endsWith('>'))
                    ? sigRet.slice(28, -1)
                    : (sigRet.startsWith('std::future<') && sigRet.endsWith('>') ? sigRet.slice(12, -1) : innerRet);

                this.currentReturnType = isAsync ? lambdaRet : sigRet;
                this.output += `${sigRet} ${node.name}(${params}) {\n`;
                this.indentLevel++;

                if (isAsync) {
                    this.output += `${this.indent()}return Horizon::System::spawn_task([=]() mutable -> ${lambdaRet} {\n`;
                    this.indentLevel++;
                    const rawBody = this._emitGuardStmt(node, node.name) + this.visit(node.body);
                    this.output += this._emitCatchWrapper(rawBody, node.catchClauses);
                    this.indentLevel--;
                    this.output += `${this.indent()}});\n`;
                } else {
                    const rawBody = this._emitGuardStmt(node, node.name) + this.visit(node.body);
                    this.output += this._emitCatchWrapper(rawBody, node.catchClauses);
                }

                this.indentLevel--;
                this.output += '}\n\n';
                this.currentReturnType = null;
                this.declaredVars = oldDeclared;
                break;
            }

            case 'UnitDeclaration': {
                this.currentUnitName = node.name;
                this.currentOwnerKind = 'unit';
                const genericParams = node.genericParams || [];
                if (genericParams.length > 0) {
                    this.output += `template<${genericParams.map(p => `typename ${p}`).join(', ')}> `;
                }

                const baseClasses = (node.baseTypes || []).map(b => this.mapType(b).replace(/\*$/, ''));
                let inheritanceCode = 'public Horizon::System::Distributed::BaseUnit';
                if (baseClasses.length > 0) {
                    const hasUnitBase = (node.baseTypes || []).some(b => this.unitNames.has(this._stripGenerics(b)));
                    const list = hasUnitBase ? baseClasses : ['Horizon::System::Distributed::BaseUnit', ...baseClasses];
                    inheritanceCode = list.map(b => `public ${b}`).join(', ');
                }

                this.output += `struct ${node.name} : ${inheritanceCode} {\n`;
                this.indentLevel++;

                const props = node.body.filter(e => e.type === 'VariableDeclaration');
                const methods = node.body.filter(e => e.type === 'MethodDeclaration');
                const oldMemberVars = this._memberVars;
                this._memberVars = new Set([...props.map(p => p.name), ...methods.map(m => m.name)]);

                for (const prop of props) {
                    const typeStr = this.mapType(prop.varType || prop.type);
                    this.varTypeMap.set(`${node.name}.${prop.name}`, typeStr);
                    const typeAlias = `_Type_${prop.name}`;
                    this.output += this.indent() + `using ${typeAlias} = ${typeStr};\n`;
                    let initSuffix = prop.isInherit ? ' = nullptr' : '';
                    if (!initSuffix && prop.varTypeFixedDims && prop.varTypeFixedDims.length > 0) {
                        initSuffix = ` = ${this._buildFixedListInit(typeStr, prop.varTypeFixedDims)}`;
                    }
                    this.output += this.indent() + `${typeAlias} ${prop.name}${initSuffix};\n`;
                }

                if (node.isSingleton) {
                    this.output += this.indent() + `bool _singleton_started = false;\n`;
                }

                const behaviors = node.body.filter(e => e.type === 'BehaviorDeclaration');
                for (const b of behaviors) {
                    if (b.behaviorType === 'parallel') {
                        for (const thread of b.body.filter(s => s.type === 'NamedBlockDeclaration')) {
                            this.output += this.indent() + `std::string _requested_state_${thread.name};\n`;
                        }
                    } else if (b.body.some(s => s.type === 'NamedBlockDeclaration')) {
                        this.output += this.indent() + `std::string _requested_state_${node.name};\n`;
                    }
                }

                const ctorDecl = node.body.find(e => e.type === 'ConstructorDeclaration');
                if (!ctorDecl || node.isSingleton) {
                    if (node.isSingleton) {
                        this.output += `    static ${node.name}* instance() { static ${node.name}* inst = []() { auto u = new ${node.name}(); return u; }(); return inst; }\n`;
                    } else {
                        this.output += `    static ${node.name}* instance() { static ${node.name}* inst = []() { auto u = new ${node.name}(); u->_is_singleton = true; return u; }(); return inst; }\n`;
                    }
                }

                // Multi-argument dispatchNotify
                this.output += '    void dispatchNotify(const std::string& method, const std::string& payload) override {\n';
                this.output += '        try {\n';
                this.output += '            auto _args = Horizon::System::Distributed::unpackRpcArgs(payload);\n';
                for (const m of methods) {
                    if (m.visibility !== 'remote') continue;
                    const mParams = m.parameters || [];
                    const unpackList = mParams.map((p, idx) =>
                        `Horizon::horizon_from_string<${this.mapType(p.varType || p.type)}>(_args[${idx}])`
                    ).join(', ');
                    const arityCheck = mParams.length === 0 ? 'true' : `_args.size() >= ${mParams.length}`;
                    this.output += `            if (method == "${m.name}" && (${arityCheck})) { this->${m.name}(${unpackList}); return; }\n`;
                }
                this.output += '        } catch (...) {}\n';
                this.output += '    }\n';

                // Multi-argument dispatchRequest (with OK: / ERR: structured replies)
                this.output += '    std::string dispatchRequest(const std::string& method, const std::string& payload) override {\n';
                this.output += '        auto _args = Horizon::System::Distributed::unpackRpcArgs(payload);\n';
                for (const m of methods) {
                    if (m.visibility !== 'remote') continue;
                    const isVoid = !m.returnType || m.returnType === 'void' || m.returnType?.type === 'VoidType';
                    const isAsync = m.isAsync || (typeof m.returnType === 'string' && m.returnType.startsWith('Future<'));
                    const mParams = m.parameters || [];
                    const unpackList = mParams.map((p, idx) =>
                        `Horizon::horizon_from_string<${this.mapType(p.varType || p.type)}>(_args[${idx}])`
                    ).join(', ');
                    const arityCheck = mParams.length === 0 ? 'true' : `_args.size() >= ${mParams.length}`;
                    const callExpr = isAsync ? `this->${m.name}(${unpackList}).get()` : `this->${m.name}(${unpackList})`;
                    this.output += `        if (method == "${m.name}" && (${arityCheck})) {\n`;
                    this.output += `            try {\n`;
                    if (isVoid) {
                        this.output += `                ${callExpr};\n`;
                        this.output += `                return std::string("\\x01OK:");\n`;
                    } else {
                        this.output += `                return std::string("\\x01OK:") + Horizon::horizon_to_string(${callExpr});\n`;
                    }
                    this.output += `            } catch (const std::exception& _e) {\n`;
                    this.output += `                return std::string("\\x01ERR:") + _e.what();\n`;
                    this.output += `            }\n`;
                    this.output += `        }\n`;
                }
                this.output += '        return "";\n';
                this.output += '    }\n';
                if (!methods.some(m => m.name === 'destructor')) {
                    this.output += `    virtual ~${node.name}() {}\n`;
                }

                for (const m of methods) {
                    this._emitMethod(m, true);
                }

                this._emitInheritDispatcher(methods);

                const unitBase = (node.baseTypes || []).find(b => this.unitNames.has(this._stripGenerics(b)));
                const baseCppName = unitBase ? this.mapType(unitBase).replace(/\*$/, '') : null;

                if (ctorDecl) {
                    if ((ctorDecl.parameters || []).length > 0) {
                        // Emit a default constructor as well for derived units that initialize fields directly
                        const defInit = baseCppName ? `: ${baseCppName}()` : `: BaseUnit("${node.name}")`;
                        this.output += `    ${node.name}() ${defInit} {\n`;
                        this.output += `        Horizon::System::HierarchyNode::OwnerScope _owner_scope(this);\n`;
                        this._emitPropInitializers(props);
                        if (!node._isEntryUnit) {
                            this.output += `        this->appId = Horizon::System::Distributed::DiscoveryManager::get().localAppId;\n`;
                            this.output += `        Horizon::System::Distributed::Registry::get().registerInstance(this);\n`;
                        }
                        this.output += `    }\n`;
                    }
                    this._emitConstructor(node.name, ctorDecl, props, baseCppName ? [baseCppName] : [], true, !!node._isEntryUnit);
                } else {
                    const defaultInit = baseCppName ? `: ${baseCppName}()` : `: BaseUnit(_n)`;
                    this.output += `    ${node.name}(const std::string& _n = "${node.name}") ${defaultInit} {\n`;
                    this.output += `        Horizon::System::HierarchyNode::OwnerScope _owner_scope(this);\n`;
                    this._emitPropInitializers(props);
                    if (!node._isEntryUnit) {
                        this.output += `        this->appId = Horizon::System::Distributed::DiscoveryManager::get().localAppId;\n`;
                        this.output += `        Horizon::System::Distributed::Registry::get().registerInstance(this);\n`;
                    }
                    this.output += `    }\n`;
                }

                const unitMemberVars = [];
                for (const prop of props) {
                    if (prop.isInherit) continue;
                    const typeStr = this.varTypeMap.get(`${node.name}.${prop.name}`) || this.mapType(prop.varType || prop.type);
                    if (typeStr && typeStr.endsWith('*') && this._isUnitType(prop.varType || prop.type)) {
                        unitMemberVars.push(prop.name);
                    }
                }
                const combinedWaitVars = [...(node._waitVars || []), ...unitMemberVars];
                const singletonGuard = node.isSingleton
                    ? `if (_singleton_started) return this; _singleton_started = true;`
                    : `if (_is_singleton) return this;`;

                const hasExecutableBody = node.body.some(s =>
                    s.type === 'BehaviorDeclaration' ||
                    (s.type !== 'VariableDeclaration' &&
                     s.type !== 'MethodDeclaration' &&
                     s.type !== 'ConstructorDeclaration' &&
                     s.type !== 'UnitDeclaration' &&
                     s.type !== 'ClassDeclaration' &&
                     s.type !== 'StructDeclaration' &&
                     s.type !== 'FunctionDeclaration' &&
                     s.type !== 'ImportDeclaration')
                );

                if (hasExecutableBody || combinedWaitVars.length > 0) {
                    this.output += `    ${node.name}* _start_behavior() override { ${singletonGuard} Horizon::System::EventLoopPool::get().spawn(this, [_self_ptr = static_cast<${node.name}*>(this), this]() mutable {\n`;
                    this.output += '        Horizon::System::Distributed::current_unit = _self_ptr;\n';
                    this.output += '        Horizon::System::HierarchyNode::OwnerScope _owner_scope(_self_ptr);\n';
                    this.emitBehaviors(node.body, combinedWaitVars);
                    this.output += '        }); return this; }\n';
                } else {
                    this.output += `    ${node.name}* _start_behavior() override { return this; }\n`;
                }

                this.indentLevel--;
                this.output += '};\n\n';
                this._memberVars = oldMemberVars;
                this.currentUnitName = '';
                this.currentOwnerKind = null;
                break;
            }

            case 'VariableDeclaration': {
                if (node.name === '_') {
                    return node.value ? `(void)(${this.visit(node.value)})` : '';
                }
                if (node.isGpu && node.value && node.value.type === 'BufferAllocExpression') {
                    node.value.isGpu = true;
                }
                if (node._hoistedInState) {
                    this.declaredVars.add(node.name);
                    if (node.value) {
                        const valStr = this.visit(node.value);
                        if (valStr) return `${node.name} = ${valStr}`;
                    }
                    return '';
                }
                const isMemberVar = this._memberVars?.has(node.name) && this.declaredVars.size === 0 && this._inBehavior;
                if (!isMemberVar) this.declaredVars.add(node.name);
                let typeStr = this.mapType(node.varType);
                if (typeStr === 'auto' && node.value) {
                    if (node.value.type === 'NewExpression') {
                        typeStr = this.mapType(node.value.callee);
                    } else if (node.value.type === 'IndexAccess') {
                        let objName = null;
                        if (node.value.object.type === 'Identifier') objName = node.value.object.name;
                        else if (node.value.object.type === 'MemberAccess') objName = node.value.object.member;
                        if (objName) {
                            const objType = this.varTypeMap.get(objName) || this.varTypeMap.get(`${this.currentUnitName}.${objName}`);
                            if (objType && (objType.startsWith('HorizonList<') || objType.startsWith('Horizon::HorizonList<'))) {
                                typeStr = objType.slice(objType.indexOf('<') + 1, objType.lastIndexOf('>'));
                            }
                        }
                    }
                }
                this.varTypeMap.set(node.name, (typeStr === 'auto' && node.value) ? (this.getExpressionType(node.value) || 'auto') : typeStr);
                const constPrefix = node.constant ? 'const ' : '';
                let init = '';
                if (node.value) {
                    const valStr = this.visit(node.value);
                    if (valStr) init = ` = ${valStr}`;
                } else if (node.varTypeFixedDims && node.varTypeFixedDims.length > 0) {
                    init = ` = ${this._buildFixedListInit(typeStr, node.varTypeFixedDims)}`;
                }
                const target = isMemberVar ? `this->${node.name}` : `${constPrefix}${typeStr} ${node.name}`;
                return `${target}${init}`;
            }

            case 'Assignment': {
                const targetNode = node.target;
                if (targetNode?.type === 'Identifier' && targetNode.name === '_') {
                    const value = this.visit(node.value);
                    if (node.operator === '.=') return `(void)((${value}).get())`;
                    return `(void)(${value})`;
                }
                if (targetNode?.type === 'SliceExpression' || (targetNode?.type === 'MemberAccess' && targetNode._sliceBroadcast)) {
                    return this._emitSliceAssignment(targetNode, node.value, node.operator);
                }
                const target = this.visit(targetNode);
                const value = this.visit(node.value);

                if (node.value.type === 'FunctionCall') {
                    const callee = node.value.callee.name || node.value.callee.member;
                    if (callee === 'getLocalApp') this.varTypeMap.set(targetNode.name, 'Horizon::System::Distributed::AppDescriptor');
                    else if (callee === 'getNetworkApps') this.varTypeMap.set(targetNode.name, 'Horizon::HorizonList<Horizon::System::Distributed::AppDescriptor>');
                    else if (callee === 'GetCamera' || callee === 'getCamera') this.varTypeMap.set(targetNode.name, 'Horizon::System::Devices::Camera*');
                    else if (targetNode.name) {
                        const inferred = this.getExpressionType(node.value);
                        if (inferred) this.varTypeMap.set(targetNode.name, inferred);
                    }
                } else if (node.value.type === 'NewExpression') {
                    const typeStr = this.mapType(node.value.callee);
                    if (typeStr.endsWith('*') && targetNode.name) {
                        this.varTypeMap.set(targetNode.name, typeStr);
                    }
                } else if (node.value.type === 'IndexAccess' && targetNode.name) {
                    const inferred = this.getExpressionType(node.value);
                    if (inferred) {
                        this.varTypeMap.set(targetNode.name, inferred);
                    } else {
                        const objName = node.value.object.name || node.value.object.member;
                        if (objName) {
                            const objType = this.varTypeMap.get(objName) || this.varTypeMap.get(`${this.currentUnitName}.${objName}`);
                            if (objType && (objType.startsWith('HorizonList<') || objType.startsWith('Horizon::HorizonList<'))) {
                                const elementType = objType.slice(objType.indexOf('<') + 1, objType.lastIndexOf('>'));
                                this.varTypeMap.set(targetNode.name, elementType);
                            }
                        }
                    }
                } else if (targetNode.name) {
                    const inferred = this.getExpressionType(node.value);
                    if (inferred) this.varTypeMap.set(targetNode.name, inferred);
                }

                if (target.endsWith('.onUpdate') || target.endsWith('->onUpdate')) return `${target}(${value})`;
                if (node.operator === '->' || node.isDataflow) return `${target}.connect(${value})`;
                if (node.operator === '.=') return `${target} = (${value}).get()`;
                if (targetNode?.type === 'Identifier' && !this.declaredVars.has(targetNode.name) && !this._memberVars?.has(targetNode.name)) {
                    this.declaredVars.add(targetNode.name);
                    return `auto ${target} = ${value}`;
                }
                if (targetNode?.type === 'MemberAccess') {
                    const obj = this.visit(targetNode.object);
                    const objName = targetNode.object.name;
                    const objType = this.varTypeMap.get(objName) || this.varTypeMap.get(`${this.currentUnitName}.${objName}`);
                    if (targetNode.member === 'onUpdate') {
                        return `${obj}${target.includes('->') ? '->' : '.'}onUpdate(${value})`;
                    }
                    if (objType && (objType.startsWith('Horizon::System::Dataflow::Outlet') || objType.startsWith('Horizon::System::Dataflow::Inlet'))) {
                        return `${obj}${target.includes('->') ? '->' : '.'}${targetNode.member} ${node.operator || '='} ${value}`;
                    }
                }
                return `${target} ${node.operator || '='} ${value}`;
            }

            case 'ConnectionChain':
                return node.connections.map((c, idx) => `${idx === 0 ? '' : this.indent()}${this.visit(c)};`).join('\n');

            case 'ConnectionStatement': {
                let left = this.visit(node.left);
                let right = this.visit(node.right);
                if (node._resolvedLeftPort) {
                    if (this.unitNames.has(left)) left += '::instance()';
                    const leftType = this.getExpressionType(node.left);
                    const op = (leftType && !leftType.endsWith('*') && !this.unitNames.has(this._stripGenerics(leftType))) ? '.' : '->';
                    left = `${left}${op}${node._resolvedLeftPort}`;
                }
                if (node._resolvedRightPort) {
                    if (this.unitNames.has(right)) right += '::instance()';
                    const rightType = this.getExpressionType(node.right);
                    const op = (rightType && !rightType.endsWith('*') && !this.unitNames.has(this._stripGenerics(rightType))) ? '.' : '->';
                    right = `${right}${op}${node._resolvedRightPort}`;
                }
                if (node.operator === '<-') {
                    return `${right}.connect(${left})`;
                }
                return `${left}.connect(${right})`;
            }

            case 'ExpressionStatement':
                return this.visit(node.expression);

            case 'RequestExpression':
            case 'RequestStatement': {
                const targetExpr = this.visit(node.object);
                const payloadStr = this._serializeArgs(node.args || []);
                const retType = this._getRemoteMethodReturnType(node.method, node.object);
                return `Horizon::System::Distributed::makeRpcRequest<${retType}>(${targetExpr}, "${node.method}", ${payloadStr})`;
            }

            case 'CatchFallbackExpression': {
                const tryCode = this.visit(node.tryExpr);
                const fbCode = this.visit(node.fallbackExpr);
                return `([&]() -> std::decay_t<decltype(${tryCode})> { try { return ${tryCode}; } catch (const Horizon::System::StateChangeException&) { throw; } catch (const Horizon::System::Exception&) { return ${fbCode}; } catch (const std::exception&) { return ${fbCode}; } })()`;
            }

            case 'TernaryExpression':
                return `((${this.visit(node.test)}) ? (${this.visit(node.consequent)}) : (${this.visit(node.alternate)}))`;

            case 'MatchExpression':
                return this._emitMatchExpression(node);

            case 'DoStatement': {
                if (node.catchClauses && node.catchClauses.length > 0) {
                    const hoisted = this._emitHoistedCatchVars(node.body);
                    const oldDeclared = new Set(this.declaredVars);
                    this.indentLevel++;
                    const bodyCode = this.visit(node.body);
                    this.indentLevel--;
                    this.declaredVars = oldDeclared;
                    return (hoisted + this._emitCatchWrapper(bodyCode, node.catchClauses)).trim();
                }
                const oldDeclared = new Set(this.declaredVars);
                this.indentLevel++;
                const bodyCode = this.visit(node.body);
                this.indentLevel--;
                this.declaredVars = oldDeclared;
                return `{\n${bodyCode}${this.indent()}}`;
            }

            case 'DecoratedBlockStatement': {
                const isGpu = node._isGpuBlock || (node.decorators || []).some(d => d.name === 'gpu' || d.name === 'GPU');
                const oldDeclared = new Set(this.declaredVars);
                const outerInd = this.indent();
                this.indentLevel++;
                const ind = this.indent();
                const bodyCode = this.visit(node.body);
                this.indentLevel--;
                this.declaredVars = oldDeclared;
                if (isGpu) {
                    return `{\n${ind}Horizon::GPU::SessionScope _hz_gpu_session;\n${bodyCode}${outerInd}}`;
                }
                return `{\n${bodyCode}${outerInd}}`;
            }

            case 'DeferStatement': {
                const id = this._deferCounter++;
                const oldDeclared = new Set(this.declaredVars);
                this.indentLevel++;
                const bodyCode = this.visit(node.body);
                this.indentLevel--;
                this.declaredVars = oldDeclared;
                return `Horizon::System::ScopeGuard _hz_defer_${id}([&]() {\n${bodyCode}${this.indent()}})`;
            }

            case 'ThrowStatement': {
                const arg = node.argument;
                if (arg && (arg.type === 'NewExpression' || arg.type === 'FunctionCall')) {
                    const calleeName = typeof arg.callee === 'string'
                        ? arg.callee
                        : (arg.callee?.name || '');
                    const cppExc = this._mapExceptionCppClass(calleeName);
                    if (cppExc) {
                        const argsStr = (arg.args || []).map(a => this.visit(a.value ?? a)).join(', ');
                        return `${cppExc}(${argsStr}).raise()`;
                    }
                }
                return `Horizon::System::__horizon_exception_engine.raise(${this.visit(arg)})`;
            }

            case 'SuperCallStatement':
                return '';

            case 'SliceExpression': {
                const obj = this.visit(node.object);
                const start = node.start ? this.visit(node.start) : '-1000000';
                const stop = node.stop ? this.visit(node.stop) : '-1000000';
                const step = node.step ? this.visit(node.step) : '1';
                return `${obj}.slice(${start}, ${stop}, ${step})`;
            }

            case 'ListAllocExpression': {
                const elemT = this.mapType(node.elementType);
                const listCpp = `Horizon::HorizonList<${elemT}>`;
                const dims = (node.dims && node.dims.length > 0) ? node.dims : [node.size];
                const dimStrs = dims.map(d => this.visit(d));
                if (dims.length === 1) {
                    if (node.initValue != null) {
                        return `${listCpp}::alloc(${dimStrs[0]}, static_cast<${elemT}>(${this.visit(node.initValue)}))`;
                    }
                    return `${listCpp}::alloc(${dimStrs[0]})`;
                }
                if (node.initValue != null) {
                    return `Horizon::allocListNDInit<${listCpp}>(${dimStrs.join(', ')}, ${this.visit(node.initValue)})`;
                }
                return `Horizon::allocListND<${listCpp}>(${dimStrs.join(', ')})`;
            }

            case 'BufferAllocExpression': {
                const elemT = this.mapType(node.elementType);
                const dims = (node.dims && node.dims.length > 0) ? node.dims : [];
                const dimStrs = dims.length > 0
                    ? dims.map(d => `static_cast<size_t>(${this.visit(d)})`)
                    : ['static_cast<size_t>(0)'];
                const gpuFlag = node.isGpu ? 'true' : 'false';
                const allocExpr = `Horizon::HorizonBuffer<${elemT}>::alloc({${dimStrs.join(', ')}}, ${gpuFlag})`;
                if (node.initValue != null) {
                    return `([&]() { auto _buf = ${allocExpr}; _buf.fill(static_cast<${elemT}>(${this.visit(node.initValue)})); return _buf; }())`;
                }
                return allocExpr;
            }

            case 'MoveExpression': {
                return `std::move(${this.visit(node.expression)})`;
            }

            case 'FunctionCall': {
                if (node._sliceBroadcast) return this._emitSliceBroadcastCall(node);
                if (node.callee?.type === 'Identifier' && node.callee.name === 'Shared') {
                    const argsStr = (node.args || []).map(arg => this.visit(arg.value ?? arg)).join(', ');
                    return `Horizon::makeShared(${argsStr})`;
                }
                if (node._isHierarchyQuery ||
                    (node.callee?.type === 'MemberAccess' &&
                     (node.callee.member === 'getChildren' || node.callee.member === 'getOffspring') &&
                     node.typeArgs && node.typeArgs.length === 1)) {
                    const method = node._isHierarchyQuery || node.callee.member;
                    const targetT = node._hierarchyTypeArg || node.typeArgs[0];
                    const rawCpp = this.mapType(targetT).replace(/\*$/, '');
                    let objExpr = this.visit(node.callee.object);
                    if (this.unitNames.has(objExpr)) objExpr += '::instance()';
                    const objCpp = this.getExpressionType(node.callee.object);
                    const isPtr = node.callee.object.type === 'ThisExpression' ||
                                  (node.callee.object.type === 'Identifier' && node.callee.object.name === 'this') ||
                                  objExpr.endsWith('::instance()') ||
                                  Boolean(objCpp && objCpp.endsWith('*'));
                    return isPtr ? `${objExpr}->template ${method}<${rawCpp}>()` : `${objExpr}.template ${method}<${rawCpp}>()`;
                }
                if (node.callee?.type === 'MemberAccess' && node.callee.member === 'as' &&
                    node.typeArgs && node.typeArgs.length === 1) {
                    const targetCpp = this.mapType(node.typeArgs[0]);
                    const objExpr = this.visit(node.callee.object);
                    const objCpp = this.getExpressionType(node.callee.object) || '';
                    const isSeq = node._isAsFilterCast || node.callee.object?.type === 'SliceExpression' ||
                        objCpp.startsWith('Horizon::HorizonList<') || objCpp.startsWith('std::vector<');
                    if (isSeq && !node.typeArgs[0].startsWith('[')) {
                        if (targetCpp.endsWith('*')) {
                            return `([&](const auto& _hz_src) { Horizon::HorizonList<${targetCpp}> _hz_out; for (const auto& _hz_el : _hz_src) { if (auto _hz_c = dynamic_cast<${targetCpp}>(_hz_el)) { _hz_out.push_back(_hz_c); } } return _hz_out; }(${objExpr}))`;
                        }
                        return `([&](const auto& _hz_src) { Horizon::HorizonList<${targetCpp}> _hz_out; for (const auto& _hz_el : _hz_src) { auto _hz_c = static_cast<${targetCpp}>(_hz_el); if constexpr (requires(const ${targetCpp}& _v) { _v.valid(); }) { if (_hz_c.valid()) _hz_out.push_back(_hz_c); } else { _hz_out.push_back(_hz_c); } } return _hz_out; }(${objExpr}))`;
                    }
                    if (targetCpp.endsWith('*') && objCpp.endsWith('*')) {
                        return `dynamic_cast<${targetCpp}>(${objExpr})`;
                    }
                    return `static_cast<${targetCpp}>(${objExpr})`;
                }
                if (node.callee?.type === 'MemberAccess' && node.typeArgs && node.typeArgs.length > 0) {
                    const objExpr = this.visit(node.callee.object);
                    const objCpp = this.getExpressionType(node.callee.object);
                    const isPtr = Boolean(objCpp && objCpp.endsWith('*'));
                    const tArgs = node.typeArgs.map(t => this.mapType(t)).join(', ');
                    const argsStr = (node.args || []).map(arg => this.visit(arg.value ?? arg)).join(', ');
                    return isPtr
                        ? `${objExpr}->${node.callee.member}<${tArgs}>(${argsStr})`
                        : `${objExpr}.${node.callee.member}<${tArgs}>(${argsStr})`;
                }
                if (node.callee?.type === 'MemberAccess' && node.callee._isHzNamespaceAccess) {
                    const argsStr = (node.args || []).map(arg => this.visit(arg.value ?? arg)).join(', ');
                    return `${node.callee.member}(${argsStr})`;
                }
                if (
                    node.callee?.type === 'MemberAccess' &&
                    (node._isStringMethod ||
                     node.callee._isStringMethod ||
                     (STRING_BUILTIN_METHODS.has(node.callee.member) &&
                      (this.getExpressionType(node.callee.object) === 'std::string' ||
                       node.callee.object.type === 'StringLiteral' ||
                       node.callee.object.type === 'InterpolatedStringLiteral')))
                ) {
                    return `Horizon::System::String::${node.callee.member}(std::string(${this.visit(node.callee.object)}))`;
                }
                let calleeStr = this.visit(node.callee);
                if (calleeStr === '__horizon_request') {
                    const targetExpr = this.visit(node.args[0].value || node.args[0]);
                    const methodNameStr = this.visit(node.args[1].value || node.args[1]).replace(/^"|"$/g, '');
                    const restArgs = (node.args || []).slice(2);
                    const payloadStr = this._serializeArgs(restArgs);
                    const retType = this._getRemoteMethodReturnType(methodNameStr, node.args[0]);
                    return `Horizon::System::Distributed::makeRpcRequest<${retType}>(${targetExpr}, "${methodNameStr}", ${payloadStr})`;
                }
                if (calleeStr === 'IO.Console.Log' || calleeStr === 'IO.Console.log' || calleeStr === 'Log') {
                    calleeStr = 'Horizon::System::IO::Console::Log';
                }
                if (calleeStr === 'IO.ReadKey' || calleeStr === 'IO.readKey') calleeStr = 'Horizon::System::IO::ReadKey';
                if (calleeStr === 'Time.GetTimestamp' || calleeStr === 'Time.getTimestamp') calleeStr = 'Horizon::System::Time::GetTimestamp';
                if (calleeStr === 'Runtime.Find' || calleeStr === 'Runtime.find') calleeStr = 'Horizon::System::Distributed::Node::get().findInstances';
                if (calleeStr === 'Image.Crop') calleeStr = 'Horizon::Image::Crop';
                if (calleeStr === 'Image.Rotate') calleeStr = 'Horizon::Image::Rotate';

                const isConsoleLog = calleeStr.endsWith('::Console::Log') || calleeStr.endsWith('::Console::log');
                let argsStr = '';
                if (isConsoleLog) {
                    const msgArg = (node.args || [])[0];
                    const levelArg = (node.args || []).find(a => a.name === 'level');
                    const colorArg = (node.args || []).find(a => a.name === 'color');
                    const positionalExtra = (node.args || []).slice(1).filter(a => !a.name);
                    const parts = [];
                    if (msgArg) parts.push(this.visit(msgArg.value ?? msgArg));
                    if (levelArg) parts.push(this.visit(levelArg.value ?? levelArg));
                    else if (colorArg) parts.push('Horizon::System::IO::Console::Level::Info');
                    if (colorArg) parts.push(this.visit(colorArg.value ?? colorArg));
                    for (const pe of positionalExtra) parts.push(this.visit(pe.value ?? pe));
                    argsStr = parts.join(', ');
                } else {
                    argsStr = (node.args || []).map(arg => this.visit(arg.value ?? arg)).join(', ');
                }

                if (calleeStr.startsWith('Horizon::horizon_get_type(')) {
                    return calleeStr;
                }
                if (node.callee?.type === 'MemberAccess' && node.callee.member === 'length' && calleeStr.endsWith('.size()') && (!node.args || node.args.length === 0)) {
                    return calleeStr;
                }
                if (node.callee?.type === 'MemberAccess' && node.callee.member === 'byteLength' && calleeStr.endsWith('.byteLength()') && (!node.args || node.args.length === 0)) {
                    return calleeStr;
                }

                return `${calleeStr}(${argsStr})`;
            }

            case 'NewExpression': {
                const rawCallee = typeof node.callee === 'string' ? node.callee : (node.callee.name || '');
                const excCpp = this._mapExceptionCppClass(rawCallee);
                const argsStr = (node.args || []).map(arg => this.visit(arg.value ?? arg)).join(', ');
                if (excCpp) {
                    return `${excCpp}(${argsStr})`;
                }

                const typeStr = this.mapType(node.callee);
                if (typeStr.endsWith('*')) {
                    const baseType = typeStr.slice(0, -1);
                    const baseIdent = this._stripGenerics(rawCallee);
                    if (this.classNames.has(baseIdent)) {
                        return `new ${baseType}(${argsStr})`;
                    }
                    return `static_cast<${typeStr}>((new ${baseType}(${argsStr}))->_start_behavior())`;
                }
                return `${typeStr}(${argsStr})`;
            }

            case 'MemberAccess': {
                if (node._sliceBroadcast && !node._sliceMemberInfo?.isMethod) return this._emitSliceBroadcastProperty(node);
                if (node._isHzNamespaceAccess) return node.member;
                let objStr = this.visit(node.object);
                if (this.unitNames.has(objStr)) objStr += '::instance()';
                if (node.member === 'length') return `${objStr}.size()`;
                if (node.member === 'getType') return `Horizon::horizon_get_type(${objStr})`;
                if (node.member === 'append') return `${objStr}.push_back`;

                if (ModuleRegistry.isCppNamespace(objStr)) {
                    return `${objStr}::${node.member}`;
                }

                const objName = node.object.name || (node.object.type === 'IndexAccess' ? node.object.object.name : null);
                let objType = this.getExpressionType(node.object) || this.varTypeMap.get(objName) || this.varTypeMap.get(`${this.currentUnitName}.${objName}`);

                if (node.object.type === 'IndexAccess' && objType && (objType.startsWith('HorizonList<') || objType.startsWith('Horizon::HorizonList<'))) {
                    objType = objType.slice(objType.indexOf('<') + 1, objType.lastIndexOf('>'));
                }

                if (objType === 'Horizon::System::State' && (node.member === 'parent' || node.member === 'children' || node.member === 'siblings')) {
                    return `${objStr}.${node.member}()`;
                }
                if (objType && (objType.startsWith('HorizonBuffer<') || objType.startsWith('Horizon::HorizonBuffer<')) && node.member === 'byteLength') {
                    return `${objStr}.byteLength()`;
                }

                let op = '.';
                if (objType) {
                    const isSystemValue = objType.startsWith('Horizon::System') &&
                                          !objType.includes('Dataflow::Inlet') &&
                                          !objType.includes('Dataflow::Outlet') &&
                                          !objType.endsWith('*');
                    if (objType.startsWith('HorizonList<') || objType.startsWith('Horizon::HorizonList<') ||
                        objType.startsWith('Horizon::HorizonMap<') ||
                        objType.startsWith('HorizonBuffer<') || objType.startsWith('Horizon::HorizonBuffer<') ||
                        objType.startsWith('HorizonShared<') || objType.startsWith('Horizon::HorizonShared<')) {
                        op = '.';
                    } else if (this._mapExceptionCppClass(objType) || objType.startsWith('Horizon::System::') && objType.endsWith('Exception')) {
                        op = '.';
                    } else if (
                        objType.endsWith('*') ||
                        this.unitNames.has(this._stripGenerics(objType.replace('*', ''))) ||
                        this.classNames.has(this._stripGenerics(objType.replace('*', '')))
                    ) {
                        if (
                            objType === 'Horizon::System::ML::Tensor' ||
                            objType === 'Horizon::System::ML::VisionDetection' ||
                            this.structNames.has(objType) ||
                            this.structNames.has(objType.replace('*', ''))
                        ) {
                            op = '.';
                        } else {
                            op = '->';
                        }
                    } else if (isSystemValue) {
                        op = '.';
                    } else {
                        op = '.';
                    }
                } else {
                    if (
                        objStr === 'this' ||
                        objStr === '_self_ptr' ||
                        objStr.startsWith('this->') ||
                        objStr.startsWith('_self_ptr->') ||
                        this.unitNames.has(objStr) ||
                        objStr.endsWith('instance()') ||
                        objStr.startsWith('Horizon::System::Distributed::Node::get().findInstances')
                    ) {
                        if (objStr.includes('[') && !objStr.includes('GetCamera')) op = '.';
                        else if (
                            objStr.endsWith('.input') || objStr.endsWith('->input') ||
                            objStr.endsWith('.output') || objStr.endsWith('->output') ||
                            objStr.endsWith('.outputs') || objStr.endsWith('->outputs') ||
                            objStr.endsWith('.detections') || objStr.endsWith('->detections') ||
                            objStr.endsWith('.stream') || objStr.endsWith('->stream')
                        ) op = '.';
                        else if (objStr.endsWith('.root') || objStr.endsWith('->root')) {
                            if (this._memberVars.has('root')) {
                                const type = this.varTypeMap.get(`${this.currentUnitName}.root`);
                                op = (type && type.endsWith('*')) ? '->' : '.';
                            } else op = '.';
                        } else {
                            op = '->';
                        }
                    } else {
                        op = '.';
                    }
                }

                if (op === '->' && objStr !== 'this' && objStr !== '_self_ptr') {
                    return `Horizon::System::check_null(${objStr}, "${node.member}")->${node.member}`;
                }
                return `${objStr}${op}${node.member}`;
            }

            case 'IndexAccess': {
                if (node._customIndexMethod) {
                    let obj = this.visit(node.object);
                    if (this.unitNames.has(obj)) obj += '::instance()';
                    const idx = this.visit(node.index);
                    const objCpp = this.getExpressionType(node.object) || '';
                    const acc = (!objCpp || objCpp.endsWith('*')) ? '->' : '.';
                    if (!node.wrap || !node._customSizeMethod) {
                        return `(${obj})${acc}${node._customIndexMethod}(${idx})`;
                    }
                    return `([&]() { auto&& _wa = ${obj}; return _wa${acc}${node._customIndexMethod}(static_cast<int32_t>(Horizon::System::wrap_index(static_cast<int64_t>(${idx}), static_cast<size_t>(_wa${acc}${node._customSizeMethod}())))); }())`;
                }
                if (node.object?.type === 'IndexAccess') {
                    const indices = [];
                    let curr = node;
                    while (curr && curr.type === 'IndexAccess') {
                        indices.push({ index: curr.index, wrap: curr.wrap });
                        curr = curr.object;
                    }
                    indices.reverse();
                    const rootType = this.getExpressionType(curr);
                    if (rootType && (rootType.startsWith('HorizonBuffer<') || rootType.startsWith('Horizon::HorizonBuffer<'))) {
                        const rootStr = this.visit(curr);
                        const idxStrs = indices.map((item, axis) => {
                            const idxCode = this.visit(item.index);
                            if (item.wrap) {
                                return `Horizon::System::wrap_index(static_cast<int64_t>(${idxCode}), ${rootStr}.dim(${axis}))`;
                            }
                            return `static_cast<size_t>(${idxCode})`;
                        });
                        return `${rootStr}.at(${idxStrs.join(', ')})`;
                    }
                }
                if (!node.wrap) {
                    return `${this.visit(node.object)}[${this.visit(node.index)}]`;
                }
                return `([&]() -> decltype(auto) { auto&& _wa = ${this.visit(node.object)}; return _wa[Horizon::System::wrap_index(static_cast<int64_t>(${this.visit(node.index)}), _wa.size())]; }())`;
            }

            case 'Identifier': {
                if (node.name === 'this') {
                    return (this._inBehavior === true) ? '_self_ptr' : 'this';
                }
                if (node.name === 'IO') return 'Horizon::System::IO';
                if (node.name === 'Async') return 'Horizon::System::Async';
                if (node.name === 'Math') return 'Horizon::System::Math';
                if (node.name === 'Time') return 'Horizon::System::Time';
                if (node.name === 'Random') return 'Horizon::System::Random';
                if (node.name === 'Runtime') return 'Horizon::System::Distributed';
                if (node.name === 'Image') return 'Horizon::Image';
                if (this.currentCtorParams?.has(node.name)) return `_${node.name}`;
                if (this.systemSymbolMap.has(node.name)) return this.systemSymbolMap.get(node.name);
                if (this.currentUnitName && (this._memberVars.has(node.name) || (this.currentOwnerKind === 'unit' && (node.name === 'uuid' || node.name === 'kill'))) && !this.declaredVars.has(node.name)) {
                    const prefix = (this._inBehavior === true) ? '_self_ptr' : 'this';
                    return `${prefix}->${node.name}`;
                }
                return node.name;
            }

            case 'StringLiteral': return `"${node.value}"`;

            case 'InterpolatedStringLiteral': {
                if (!node.parts || node.parts.length === 0) return 'std::string("")';
                return node.parts.map(p => {
                    if (p.type === 'text') return `std::string("${p.value}")`;
                    const val = this.visit(p.value);
                    return `Horizon::horizon_to_string(${val})`;
                }).join(' + ');
            }

            case 'IntegerLiteral': return node.value.toString();

            case 'FloatLiteral': {
                let s = node.value.toString();
                if (s.includes('e') || s.includes('E')) return s;
                if (!s.includes('.')) s += '.0';
                return s + 'f';
            }

            case 'BooleanLiteral': return node.value ? 'true' : 'false';
            case 'ListLiteral': return `{${node.elements.map(e => this.visit(e)).join(', ')}}`;

            case 'AggregateLiteral':
                return this._emitCoercedAggregate(node);

            case 'DictLiteral': {
                if (node._coercedType) {
                    return this._emitCoercedAggregate(node);
                }
                const pairs = (node.pairs || []).map(p => `{${this.visit(p.key)}, ${this.visit(p.value)}}`).join(', ');
                return `{${pairs}}`;
            }

            case 'BinaryExpression': {
                if (node.operator === '/') {
                    return `Horizon::System::checked_div(${this.visit(node.left)}, ${this.visit(node.right)})`;
                }
                return `(${this.visit(node.left)} ${node.operator} ${this.visit(node.right)})`;
            }

            case 'IfStatement': {
                let code = `if (${this._emitCondition(node.test)}) {\n`;
                this.indentLevel++;
                code += this.visit(node.consequent);
                this.indentLevel--;
                code += this.indent() + '}';
                if (node.alternate && node.alternate.length > 0) {
                    code += ' else {\n';
                    this.indentLevel++;
                    code += this.visit(node.alternate);
                    this.indentLevel--;
                    code += this.indent() + '}\n';
                } else code += '\n';
                return code;
            }

            case 'ForRangeStatement': {
                const oldDeclared = new Set(this.declaredVars);
                this.declaredVars.add(node.id);
                const cppVarType = this.mapType(node.varType || 'int32');
                this.varTypeMap.set(node.id, cppVarType);
                const startCode = this.visit(node.start);
                const endCode = this.visit(node.end);
                const oldUnitName = this.currentUnitName;
                const oldOwnerKind = this.currentOwnerKind;
                if (node.isDistributed) {
                    this.currentUnitName = null;
                    this.currentOwnerKind = null;
                }
                this.indentLevel++;
                const bodyCode = this.visit(node.body);
                this.indentLevel--;
                this.currentUnitName = oldUnitName;
                this.currentOwnerKind = oldOwnerKind;
                this.declaredVars = oldDeclared;

                if (node.isDistributed && node._dforMeta) {
                    const meta = node._dforMeta;
                    const iterVar = meta.iterVar || node.id;
                    const kernelId = `_hz_dfor_${this._dforKernels.length}`;
                    const fnName = `${kernelId}_fn`;
                    const ind = this.indent();
                    const ind1 = ind + '    ';
                    const ind2 = ind1 + '    ';

                    const unpackLines = [];
                    const packBackLines = [];
                    const argLines = [];
                    let argIdx = 0;

                    for (const b of meta.buffers) {
                        const elemCpp = this.mapType(b.elemType);
                        unpackLines.push(`    auto ${b.name} = _hz_args[${argIdx}].toList<${elemCpp}>();`);
                        if (b.write) {
                            packBackLines.push(`    _hz_args[${argIdx}].fromList(${b.name});`);
                        }
                        argLines.push(`${ind1}_hz_dargs.push_back(Horizon::Distributed::DforArg::buffer(${b.name}, ${!b.write}, ${b.write}));`);
                        argIdx++;
                    }
                    for (const s of meta.scalars) {
                        if (s.type === 'string') {
                            unpackLines.push(`    std::string ${s.name} = _hz_args[${argIdx}].strVal;`);
                            argLines.push(`${ind1}_hz_dargs.push_back(Horizon::Distributed::DforArg::str(${s.name}));`);
                        } else {
                            const cppT = this.mapType(s.type);
                            unpackLines.push(`    ${cppT} ${s.name} = _hz_args[${argIdx}].asScalar<${cppT}>();`);
                            argLines.push(`${ind1}_hz_dargs.push_back(Horizon::Distributed::DforArg::scalar(${s.name}));`);
                        }
                        argIdx++;
                    }

                    const cpuExecCall = (sVar, eVar, pad) => {
                        if (node._cpuCores) {
                            const coreVal = this.visit(node._cpuCores.expr);
                            const coreRes = node._cpuCores.isFloat
                                ? `Horizon::System::resolveCoreCountFrac(static_cast<double>(${coreVal}))`
                                : `Horizon::System::resolveCoreCountInt(static_cast<int32_t>(${coreVal}))`;
                            return `${pad}Horizon::System::parallel_for_range_cores<int32_t>(${sVar}, ${eVar}, false, ${coreRes}, [&](int32_t ${iterVar}) {\n${bodyCode}${pad}});\n`;
                        }
                        const aff = this._emitAffinity(node.affinity);
                        if (aff) {
                            return `${pad}Horizon::System::parallel_for_range<int32_t>(${sVar}, ${eVar}, false, ${aff}, [&](int32_t ${iterVar}) {\n${bodyCode}${pad}});\n`;
                        }
                        return `${pad}Horizon::System::parallel_for_range<int32_t>(${sVar}, ${eVar}, false, [&](int32_t ${iterVar}) {\n${bodyCode}${pad}});\n`;
                    };

                    let workerExecBlock = cpuExecCall('_hz_s', '_hz_e', '    ');
                    let localExecBlock = cpuExecCall('_hz_ls', '_hz_le', ind2);

                    if (node._gpuMeta) {
                        this._dforUsesGpu = true;
                        const gpuId = `_hz_gpu_${this._gpuKernelCounter++}`;
                        const openclSrc = this._buildGpuKernelSource(node, 'opencl', gpuId);
                        const cudaSrc = this._buildGpuKernelSource(node, 'cuda', gpuId);
                        const metalSrc = this._buildGpuKernelSource(node, 'metal', gpuId);
                        const gmeta = node._gpuMeta;
                        const ci = gmeta.collapsedInner;
                        const ciStart = ci ? this.visit(ci.start) : null;
                        const ciEnd = ci ? `${this.visit(ci.end)}${ci.inclusive ? ' + 1' : ''}` : null;

                        const buildGpuArgLines = (prefix, sVar, eVar) => {
                            const out = [];
                            for (const b of gmeta.buffers) {
                                out.push(`${prefix}_hz_gargs.push_back(Horizon::GPU::KernelArg::buffer(${b.name}, ${!b.write}, ${b.write}));`);
                            }
                            for (const s of gmeta.scalars) {
                                out.push(`${prefix}_hz_gargs.push_back(Horizon::GPU::KernelArg::scalar(${s.name}));`);
                            }
                            out.push(`${prefix}_hz_gargs.push_back(Horizon::GPU::KernelArg::scalar(${sVar}));`);
                            out.push(`${prefix}_hz_gargs.push_back(Horizon::GPU::KernelArg::scalar(${eVar}));`);
                            if (ci) {
                                out.push(`${prefix}_hz_gargs.push_back(Horizon::GPU::KernelArg::scalar(_hz_in_s));`);
                                out.push(`${prefix}_hz_gargs.push_back(Horizon::GPU::KernelArg::scalar(_hz_in_e));`);
                            }
                            return out.join('\n');
                        };

                        const gpuGridExpr = (totalVar) => {
                            if (node._gpuCores) {
                                const cVal = this.visit(node._gpuCores.expr);
                                return node._gpuCores.isFloat
                                    ? `Horizon::GPU::Runner::get().resolveGridSizeFrac(static_cast<size_t>(${totalVar}), static_cast<double>(${cVal}))`
                                    : `Horizon::GPU::Runner::get().resolveGridSizeInt(static_cast<size_t>(${totalVar}), static_cast<int32_t>(${cVal}))`;
                            }
                            return `static_cast<size_t>(${totalVar})`;
                        };

                        const ciSetup = (pad, sVar, eVar) => ci
                            ? `${pad}int _hz_in_s = static_cast<int>(${ciStart});\n` +
                              `${pad}int _hz_in_e = static_cast<int>(${ciEnd});\n` +
                              `${pad}int _hz_gn = static_cast<int>(${eVar} - ${sVar}) * (_hz_in_e - _hz_in_s);\n`
                            : `${pad}int _hz_gn = static_cast<int>(${eVar} - ${sVar});\n`;

                        workerExecBlock =
                            ciSetup('    ', '_hz_s', '_hz_e') +
                            `    if (_hz_gn > 0) {\n` +
                            `        Horizon::GPU::KernelSources _hz_gsrc{"${gpuId}", R"HZGPU(${openclSrc})HZGPU", R"HZGPU(${cudaSrc})HZGPU", R"HZGPU(${metalSrc})HZGPU"};\n` +
                            `        std::vector<Horizon::GPU::KernelArg> _hz_gargs;\n` +
                            `${buildGpuArgLines('        ', '_hz_s', '_hz_e')}\n` +
                            `        if (!Horizon::GPU::Runner::get().launch(_hz_gsrc, ${gpuGridExpr('_hz_gn')}, _hz_gargs)) {\n` +
                            `            Horizon::System::parallel_for_range<int32_t>(_hz_s, _hz_e, false, [&](int32_t ${iterVar}) {\n` +
                            `${bodyCode}` +
                            `            });\n` +
                            `        }\n` +
                            `    }\n`;

                        const localStageDecls = [];
                        const localMergeCalls = [];
                        const localBufName = (b) => b.write ? `_hz_lbuf_${b.name}` : b.name;
                        for (const b of gmeta.buffers) {
                            if (b.write) {
                                const elemCpp = this.mapType(b.elemType);
                                if (b.read) {
                                    localStageDecls.push(`${ind2}    auto _hz_lbuf_${b.name} = ${b.name};`);
                                    localStageDecls.push(`${ind2}    std::vector<uint8_t> _hz_lbase_${b.name}(_hz_lbuf_${b.name}.size() * sizeof(${elemCpp}));`);
                                    localStageDecls.push(`${ind2}    if (!_hz_lbase_${b.name}.empty()) std::memcpy(_hz_lbase_${b.name}.data(), _hz_lbuf_${b.name}.data(), _hz_lbase_${b.name}.size());`);
                                } else {
                                    localStageDecls.push(`${ind2}    Horizon::HorizonList<${elemCpp}> _hz_lbuf_${b.name}(${b.name}.size(), ${elemCpp}{});`);
                                    localStageDecls.push(`${ind2}    std::vector<uint8_t> _hz_lbase_${b.name};`);
                                }
                                localMergeCalls.push(`${ind2}        Horizon::Distributed::DforRunner::get().mergeDirtyList(${b.name}, _hz_lbuf_${b.name}, _hz_lbase_${b.name});`);
                            }
                        }

                        const buildLocalGpuArgLines = (prefix, sVar, eVar) => {
                            const out = [];
                            for (const b of gmeta.buffers) {
                                out.push(`${prefix}_hz_gargs.push_back(Horizon::GPU::KernelArg::buffer(${localBufName(b)}, ${!b.write}, ${b.write}));`);
                            }
                            for (const s of gmeta.scalars) {
                                out.push(`${prefix}_hz_gargs.push_back(Horizon::GPU::KernelArg::scalar(${s.name}));`);
                            }
                            out.push(`${prefix}_hz_gargs.push_back(Horizon::GPU::KernelArg::scalar(${sVar}));`);
                            out.push(`${prefix}_hz_gargs.push_back(Horizon::GPU::KernelArg::scalar(${eVar}));`);
                            if (ci) {
                                out.push(`${prefix}_hz_gargs.push_back(Horizon::GPU::KernelArg::scalar(_hz_in_s));`);
                                out.push(`${prefix}_hz_gargs.push_back(Horizon::GPU::KernelArg::scalar(_hz_in_e));`);
                            }
                            return out.join('\n');
                        };

                        localExecBlock =
                            ciSetup(ind2, '_hz_ls', '_hz_le') +
                            `${ind2}if (_hz_gn > 0) {\n` +
                            (localStageDecls.length ? localStageDecls.join('\n') + '\n' : '') +
                            `${ind2}    Horizon::GPU::KernelSources _hz_gsrc{"${gpuId}", R"HZGPU(${openclSrc})HZGPU", R"HZGPU(${cudaSrc})HZGPU", R"HZGPU(${metalSrc})HZGPU"};\n` +
                            `${ind2}    std::vector<Horizon::GPU::KernelArg> _hz_gargs;\n` +
                            `${buildLocalGpuArgLines(ind2 + '    ', '_hz_ls', '_hz_le')}\n` +
                            `${ind2}    if (Horizon::GPU::Runner::get().launch(_hz_gsrc, ${gpuGridExpr('_hz_gn')}, _hz_gargs)) {\n` +
                            (localMergeCalls.length ? localMergeCalls.join('\n') + '\n' : '') +
                            `${ind2}    } else {\n` +
                            `${ind2}        Horizon::System::parallel_for_range<int32_t>(_hz_ls, _hz_le, false, [&](int32_t ${iterVar}) {\n` +
                            `${bodyCode}` +
                            `${ind2}        });\n` +
                            `${ind2}    }\n` +
                            `${ind2}}\n`;
                    }

                    const kernelFnCode =
                        `static void ${fnName}(int32_t _hz_s, int32_t _hz_e, std::vector<Horizon::Distributed::DforArg>& _hz_args) {\n` +
                        (unpackLines.length ? unpackLines.join('\n') + '\n' : '') +
                        workerExecBlock +
                        (packBackLines.length ? packBackLines.join('\n') + '\n' : '') +
                        `}\n`;

                    this._dforKernels.push({ id: kernelId, fnName, code: kernelFnCode });

                    const chunkArg = node._dforChunkExpr ? `, static_cast<int32_t>(${this.visit(node._dforChunkExpr)})` : '';

                    return `{\n` +
                        `${ind1}int32_t _hz_ds = static_cast<int32_t>(${startCode});\n` +
                        `${ind1}int32_t _hz_de = static_cast<int32_t>(${endCode})${node.inclusive ? ' + 1' : ''};\n` +
                        `${ind1}std::vector<Horizon::Distributed::DforArg> _hz_dargs;\n` +
                        (argLines.length ? argLines.join('\n') + '\n' : '') +
                        `${ind1}Horizon::Distributed::DforRunner::get().dispatch("${kernelId}", _hz_ds, _hz_de, std::move(_hz_dargs), [&](int32_t _hz_ls, int32_t _hz_le) {\n` +
                        localExecBlock +
                        `${ind1}}${chunkArg});\n` +
                        `${ind}}`;
                }

                if (node._gpuMeta) {
                    const kernelId = `_hz_gpu_${this._gpuKernelCounter++}`;
                    const openclSrc = this._buildGpuKernelSource(node, 'opencl', kernelId);
                    const cudaSrc = this._buildGpuKernelSource(node, 'cuda', kernelId);
                    const metalSrc = this._buildGpuKernelSource(node, 'metal', kernelId);
                    const meta = node._gpuMeta;
                    const ci = meta.collapsedInner;
                    const ind = this.indent();
                    const ind1 = ind + '    ';
                    const ind2 = ind1 + '    ';
                    const hostVar = (name) => {
                        if (this.currentCtorParams?.has(name)) return `_${name}`;
                        if (this.currentUnitName && this._memberVars.has(name) && !this.declaredVars.has(name)) {
                            const prefix = (this._inBehavior === true) ? '_self_ptr' : 'this';
                            return `${prefix}->${name}`;
                        }
                        return name;
                    };

                    const argLines = [];
                    for (const b of meta.buffers) {
                        argLines.push(`${ind2}_hz_args.push_back(Horizon::GPU::KernelArg::buffer(${hostVar(b.name)}, ${!b.write}, ${b.write}));`);
                    }
                    for (const s of meta.scalars) {
                        argLines.push(`${ind2}_hz_args.push_back(Horizon::GPU::KernelArg::scalar(${hostVar(s.name)}));`);
                    }
                    argLines.push(`${ind2}_hz_args.push_back(Horizon::GPU::KernelArg::scalar(_hz_s));`);
                    argLines.push(`${ind2}_hz_args.push_back(Horizon::GPU::KernelArg::scalar(_hz_e));`);
                    if (ci) {
                        argLines.push(`${ind2}_hz_args.push_back(Horizon::GPU::KernelArg::scalar(_hz_in_s));`);
                        argLines.push(`${ind2}_hz_args.push_back(Horizon::GPU::KernelArg::scalar(_hz_in_e));`);
                    }

                    const gpuGridExpr = node._gpuCores
                        ? (node._gpuCores.isFloat
                            ? `Horizon::GPU::Runner::get().resolveGridSizeFrac(static_cast<size_t>(_hz_n), static_cast<double>(${this.visit(node._gpuCores.expr)}))`
                            : `Horizon::GPU::Runner::get().resolveGridSizeInt(static_cast<size_t>(_hz_n), static_cast<int32_t>(${this.visit(node._gpuCores.expr)}))`)
                        : `static_cast<size_t>(_hz_n)`;

                    const cpuFallback = `Horizon::System::parallel_for_range<${cppVarType}>(${startCode}, ${endCode}, ${node.inclusive ? 'true' : 'false'}, [&](${cppVarType} ${node.id}) {\n${bodyCode}${ind2}    })`;
                    const ciSetup = ci
                        ? `${ind1}int _hz_in_s = static_cast<int>(${this.visit(ci.start)});\n` +
                          `${ind1}int _hz_in_e = static_cast<int>(${this.visit(ci.end)})${ci.inclusive ? ' + 1' : ''};\n` +
                          `${ind1}int _hz_n = (_hz_e - _hz_s) * (_hz_in_e - _hz_in_s);\n`
                        : `${ind1}int _hz_n = _hz_e - _hz_s;\n`;

                    return `{\n` +
                        `${ind1}int _hz_s = static_cast<int>(${startCode});\n` +
                        `${ind1}int _hz_e = static_cast<int>(${endCode})${node.inclusive ? ' + 1' : ''};\n` +
                        ciSetup +
                        `${ind1}if (_hz_n > 0) {\n` +
                        `${ind2}Horizon::GPU::KernelSources _hz_src{"${kernelId}", R"HZGPU(${openclSrc})HZGPU", R"HZGPU(${cudaSrc})HZGPU", R"HZGPU(${metalSrc})HZGPU"};\n` +
                        `${ind2}std::vector<Horizon::GPU::KernelArg> _hz_args;\n` +
                        `${argLines.join('\n')}\n` +
                        `${ind2}if (!Horizon::GPU::Runner::get().launch(_hz_src, ${gpuGridExpr}, _hz_args)) {\n` +
                        `${ind2}    ${cpuFallback};\n` +
                        `${ind2}}\n` +
                        `${ind1}}\n` +
                        `${ind}}`;
                }

                if (node.isParallel && !node._isCollapsedGpuInner) {
                    if (node._cpuCores) {
                        const coreVal = this.visit(node._cpuCores.expr);
                        const coreRes = node._cpuCores.isFloat
                            ? `Horizon::System::resolveCoreCountFrac(static_cast<double>(${coreVal}))`
                            : `Horizon::System::resolveCoreCountInt(static_cast<int32_t>(${coreVal}))`;
                        return `Horizon::System::parallel_for_range_cores<${cppVarType}>(${startCode}, ${endCode}, ${node.inclusive ? 'true' : 'false'}, ${coreRes}, [&](${cppVarType} ${node.id}) {\n${bodyCode}${this.indent()}})`;
                    }
                    const aff = this._emitAffinity(node.affinity);
                    if (aff) {
                        return `Horizon::System::parallel_for_range<${cppVarType}>(${startCode}, ${endCode}, ${node.inclusive ? 'true' : 'false'}, ${aff}, [&](${cppVarType} ${node.id}) {\n${bodyCode}${this.indent()}})`;
                    }
                    return `Horizon::System::parallel_for_range<${cppVarType}>(${startCode}, ${endCode}, ${node.inclusive ? 'true' : 'false'}, [&](${cppVarType} ${node.id}) {\n${bodyCode}${this.indent()}})`;
                }
                const cmp = node.inclusive ? '<=' : '<';
                const concurrentTail = node.isConcurrent ? (() => { this.indentLevel++; const t = this._emitConcurrentLoopTail(); this.indentLevel--; return t; })() : '';
                return `for (${cppVarType} ${node.id} = ${startCode}; ${node.id} ${cmp} ${endCode}; ++${node.id}) {\n${bodyCode}${concurrentTail}${this.indent()}}`;
            }

            case 'ForInStatement': {
                const oldDeclared = new Set(this.declaredVars);
                this.declaredVars.add(node.id);
                let iterType = null;
                if (node.iterable.type === 'Identifier') {
                    iterType = this.varTypeMap.get(node.iterable.name) || this.varTypeMap.get(`${this.currentUnitName}.${node.iterable.name}`);
                } else if (node.iterable.type === 'FunctionCall') {
                    const callee = node.iterable.callee.name || node.iterable.callee.member;
                    if (callee === 'getNetworkApps') iterType = 'Horizon::HorizonList<Horizon::System::Distributed::AppDescriptor>';
                }
                if (!iterType) {
                    iterType = this.getExpressionType(node.iterable);
                }

                if (node.varType && node.varType !== 'auto') {
                    this.varTypeMap.set(node.id, this.mapType(node.varType));
                } else if (iterType && (iterType.startsWith('HorizonList<') || iterType.startsWith('Horizon::HorizonList<'))) {
                    const elementType = iterType.slice(iterType.indexOf('<') + 1, iterType.lastIndexOf('>'));
                    this.varTypeMap.set(node.id, elementType);
                }

                const iterExpr = this.visit(node.iterable);
                if (node.isParallel) {
                    this.indentLevel++;
                    const bodyCode = this.visit(node.body);
                    this.indentLevel--;
                    this.declaredVars = oldDeclared;
                    const aff = this._emitAffinity(node.affinity);
                    const affArg = aff ? `${aff}, ` : '';
                    return `{\n` +
                           `${this.indent()}    auto&& _hz_items = ${iterExpr};\n` +
                           `${this.indent()}    Horizon::System::parallel_for_range<size_t>(0, _hz_items.size(), false, ${affArg}[&](size_t _hz_idx) {\n` +
                           `${this.indent()}        auto& ${node.id} = _hz_items[_hz_idx];\n` +
                           `${bodyCode}` +
                           `${this.indent()}    });\n` +
                           `${this.indent()}}\n`;
                }

                let code = `for (auto& ${node.id} : ${iterExpr}) {\n`;
                this.indentLevel++;
                code += this.visit(node.body);
                if (node.isConcurrent) {
                    code += this._emitConcurrentLoopTail();
                }
                this.indentLevel--;
                code += this.indent() + '}\n';
                this.declaredVars = oldDeclared;
                return code;
            }

            case 'BlockStatement':
                return this.visit(node.body);

            case 'LambdaExpression': {
                const oldDeclared = new Set(this.declaredVars);
                (node.parameters || []).forEach(p => {
                    this.declaredVars.add(p.name);
                    this.varTypeMap.set(p.name, this.mapType(p.varType || p.type));
                });
                const params = (node.parameters || []).map(p => `${this.mapType(p.varType || p.type)} ${p.name}`).join(', ');
                const returnType = node.returnType ? this.mapType(node.returnType) : null;
                const returnTypeStr = returnType ? ` -> ${returnType}` : '';
                const capture = this.currentUnitName ? '[=, this]' : '[=]';
                let code = `(${capture}(${params})${returnTypeStr} {\n`;
                this.indentLevel++;
                code += this.visit(node.body);
                if (returnType && returnType !== 'void' && !this._endsInJump(node.body)) {
                    code += this.indent() + 'return {};\n';
                }
                this.indentLevel--;
                code += this.indent() + '})';
                this.declaredVars = oldDeclared;
                return code;
            }

            case 'AsyncBlockExpression': {
                const capture = this.currentUnitName ? '[=, this]' : '[=]';
                const oldRetType = this.currentReturnType;
                const oldDeclared = new Set(this.declaredVars);
                const innerType = node.inferredInnerType && node.inferredInnerType !== 'void'
                    ? this.mapType(node.inferredInnerType)
                    : 'void';
                this.currentReturnType = innerType;
                let code = `Horizon::System::spawn_task(${capture}() mutable -> ${innerType} {\n`;
                this.indentLevel++;
                if (this.currentOwnerKind === 'unit' && this.currentUnitName) {
                    const prefix = (this._inBehavior === true) ? '_self_ptr' : 'this';
                    code += this.indent() + `Horizon::System::HierarchyNode::OwnerScope _owner_scope(${prefix});\n`;
                }
                code += this.visit(node.body);
                if (innerType !== 'void' && !this._endsInJump(node.body)) {
                    code += this.indent() + 'return {};\n';
                }
                this.indentLevel--;
                code += this.indent() + '})';
                this.currentReturnType = oldRetType;
                this.declaredVars = oldDeclared;
                return code;
            }

            case 'AwaitExpression': {
                const threadName = this._currentThreadName;
                const prefix = (this._inBehavior === true) ? '_self_ptr' : 'this';
                const inner = node.expression;

                if (inner.type === 'AsyncJoinExpression' || inner.type === 'AsyncRaceExpression') {
                    return this.visit(inner);
                }

                const expr = this.visit(inner);
                if ((threadName || this._inBehavior) && this.currentOwnerKind === 'unit') {
                    const reqState = threadName ? `${prefix}->_requested_state_${threadName}` : `std::string("")`;
                    return `Horizon::System::await_future(${expr}, ${prefix}, ${reqState})`;
                }
                return `(${expr}).get()`;
            }

            case 'AwaitParallelExpression': {
                const threadName = this._currentThreadName;
                const prefix = (this._inBehavior === true) ? '_self_ptr' : 'this';
                const reqState = threadName ? `${prefix}->_requested_state_${threadName}` : `std::string("")`;
                const parts = (node.expressions || []).map(op => this._emitAsyncOperand(op));
                return `Horizon::System::await_join(${prefix}, ${reqState}, ${parts.join(', ')})`;
            }

            case 'AsyncJoinExpression': {
                const threadName = this._currentThreadName;
                const prefix = (this._inBehavior === true) ? '_self_ptr' : 'this';
                const reqState = threadName ? `${prefix}->_requested_state_${threadName}` : `std::string("")`;
                const parts = node.operands.map(op => this._emitAsyncOperand(op));
                return `Horizon::System::await_join(${prefix}, ${reqState}, ${parts.join(', ')})`;
            }

            case 'AsyncRaceExpression': {
                const threadName = this._currentThreadName;
                const prefix = (this._inBehavior === true) ? '_self_ptr' : 'this';
                const reqState = threadName ? `${prefix}->_requested_state_${threadName}` : `std::string("")`;
                const parts = node.operands.map(op => this._emitAsyncOperand(op));
                return `Horizon::System::await_race(${prefix}, ${reqState}, ${parts.join(', ')})`;
            }

            case 'TupleLiteral': {
                const elems = node.elements.map(e => this.visit(e)).join(', ');
                return `std::make_tuple(${elems})`;
            }

            case 'DestructuringDeclaration': {
                const valueCode = this.visit(node.value);
                const names = node.names.join(', ');
                const qualifier = node.mutable ? 'auto' : 'const auto';
                for (let i = 0; i < node.names.length; i++) {
                    this.declaredVars.add(node.names[i]);
                    if (node.types && node.types[i] && node.types[i] !== 'auto') {
                        this.varTypeMap.set(node.names[i], this.mapType(node.types[i]));
                    }
                }
                return `${qualifier} [${names}] = ${valueCode};`;
            }

            case 'NotifyStatement': {
                const notifyTarget = this.visit(node.object);
                const notifyPayload = this._serializeArgs(node.args || []);
                const captureList = this.currentUnitName ? '[=, this]' : '[=]';
                return `{ auto _nt = ${notifyTarget}; if (_nt) std::thread(${captureList}() mutable { _nt->dispatchNotify("${node.method}", ${notifyPayload}); }).detach(); }`;
            }

            case 'BroadcastStatement': {
                const unitTypeName = node.unitName || node.unitType || node.object?.name;
                const methodName = node.method;
                const payload = this._serializeArgs(node.args || []);
                return `{ Horizon::System::Distributed::DiscoveryManager::get().broadcast("${unitTypeName}", "${methodName}", ${payload}); }`;
            }

            case 'ReturnStatement': {
                if (!node.argument) {
                    return this.currentReturnType === 'Horizon::System::Signal' ? 'return {};' : 'return;';
                }
                const arg = this.visit(node.argument);
                return `return ${arg}${arg.endsWith(';') ? '' : ';'}`;
            }

            case 'VoidLiteral': return 'Horizon::System::Signal{}';
            case 'NullLiteral': return 'nullptr';
            case 'CharacterLiteral': return `'${node.value}'`;
            case 'UnaryExpression': return `${node.operator}${this.visit(node.operand)}`;
            case 'CastExpression': return `static_cast<${this.mapType(node.targetType)}>(${this.visit(node.expression)})`;
            case 'UpdateExpression': return `${this.visit(node.argument)}${node.operator}`;

            case 'ForStatement': {
                const oldDeclared = new Set(this.declaredVars);
                const initCode = node.init ? this.visit(node.init) : '';
                const condCode = node.test ? this.visit(node.test) : '';
                const updateCode = node.update ? this.visit(node.update).replace(/;$/, '') : '';
                this.indentLevel++;
                const bodyCode = this.visit(node.body);
                this.indentLevel--;
                this.declaredVars = oldDeclared;

                if (node.isParallelRequested) {
                    let loopVar = '';
                    let loopVarType = 'int32_t';
                    if (node.init) {
                        if (node.init.type === 'VariableDeclaration') {
                            loopVar = node.init.name;
                            loopVarType = this.mapType(node.init.varType || 'int32');
                        } else if (node.init.type === 'Assignment' && node.init.target.type === 'Identifier') {
                            loopVar = node.init.target.name;
                        }
                    }
                    const captureStr = loopVar ? `&, ${loopVar}` : '&';
                    const aff = this._emitAffinity(node.affinity);
                    const affArg = aff ? `${aff}, ` : '';
                    return `{\n` +
                           `${this.indent()}    std::vector<std::function<void()>> _tasks;\n` +
                           `${this.indent()}    for (${initCode}; ${condCode}; ${updateCode}) {\n` +
                           `${this.indent()}        _tasks.emplace_back([${captureStr}]() {\n` +
                           `${bodyCode}` +
                           `${this.indent()}        });\n` +
                           `${this.indent()}    }\n` +
                           `${this.indent()}    Horizon::System::parallel_for_range<size_t>(0, _tasks.size(), false, ${affArg}[&](size_t _ti) { _tasks[_ti](); });\n` +
                           `${this.indent()}}`;
                }

                const concurrentTail = node.isConcurrent ? (() => { this.indentLevel++; const t = this._emitConcurrentLoopTail(); this.indentLevel--; return t; })() : '';
                return `for (${initCode}; ${condCode}; ${updateCode}) {\n${bodyCode}${concurrentTail}${this.indent()}}`;
            }

            case 'LoopStatement': {
                const oldDeclared = new Set(this.declaredVars);
                if (this.currentOwnerKind === 'unit') {
                    const prefix = (this._inBehavior === true) ? '_self_ptr' : 'this';
                    let code = `while (!${prefix}->_is_killed) {\n`;
                    this.indentLevel++;
                    code += this._emitTransitionChecks();
                    code += this.visit(node.body);
                    code += this._emitConcurrentLoopTail();
                    this.indentLevel--;
                    code += this.indent() + '}';
                    this.declaredVars = oldDeclared;
                    return code;
                } else {
                    let code = `while (true) {\n`;
                    this.indentLevel++;
                    code += this.visit(node.body);
                    code += this._emitConcurrentLoopTail();
                    this.indentLevel--;
                    code += this.indent() + '}';
                    this.declaredVars = oldDeclared;
                    return code;
                }
            }

            case 'BreakStatement': return 'break';
            case 'ContinueStatement': return 'continue';

            case 'WhileStatement': {
                const oldDeclared = new Set(this.declaredVars);
                if (this.currentOwnerKind === 'unit') {
                    const prefix = (this._inBehavior === true) ? '_self_ptr' : 'this';
                    let code = `while (!${prefix}->_is_killed && (${this.visit(node.test)})) {\n`;
                    this.indentLevel++;
                    code += this.visit(node.body);
                    if (node.isConcurrent) {
                        code += this._emitConcurrentLoopTail();
                    }
                    this.indentLevel--;
                    code += this.indent() + '}';
                    this.declaredVars = oldDeclared;
                    return code;
                } else {
                    let code = `while (${this._emitCondition(node.test)}) {\n`;
                    this.indentLevel++;
                    code += this.visit(node.body);
                    if (node.isConcurrent) {
                        code += this._emitConcurrentLoopTail();
                    }
                    this.indentLevel--;
                    code += this.indent() + '}';
                    this.declaredVars = oldDeclared;
                    return code;
                }
            }

            case 'GotoStatement': {
                const label = node.resolvedStateName;
                if (!label) return `/* unresolved goto ${node.target} */`;
                if (node.resolvedThreadName && node.resolvedThreadName !== this._currentThreadName) {
                    const prefix = (this._inBehavior === true) ? '_self_ptr' : 'this';
                    let ret = 'return;';
                    if (this._inBehavior !== true && this.currentReturnType && this.currentReturnType !== 'void') {
                        ret = 'return {};';
                    }
                    return `{ std::lock_guard<std::mutex> _slk(${prefix}->_interrupt_ctx.mtx); ${prefix}->_requested_state_${node.resolvedThreadName} = "${label}"; } ${prefix}->_interrupt_ctx.interrupt_all(); ${ret}`;
                }
                if (this._hasStateTree) {
                    return `{ _transition_to(_st.s_${label}); goto _state_${label}; }`;
                }
                return `goto _state_${label};`;
            }

            case 'GuardGotoStatement': {
                const label = node.resolvedStateName;
                if (!label) return `/* unresolved guard-goto ${node.target} */`;
                if (node.resolvedThreadName && node.resolvedThreadName !== this._currentThreadName) {
                    const prefix = (this._inBehavior === true) ? '_self_ptr' : 'this';
                    return `if (${this._emitCondition(node.condition)}) { { std::lock_guard<std::mutex> _slk(${prefix}->_interrupt_ctx.mtx); ${prefix}->_requested_state_${node.resolvedThreadName} = "${label}"; } ${prefix}->_interrupt_ctx.interrupt_all(); return; }`;
                }
                if (this._hasStateTree) {
                    return `if (${this._emitCondition(node.condition)}) { _transition_to(_st.s_${label}); goto _state_${label}; }`;
                }
                return `if (${this._emitCondition(node.condition)}) { goto _state_${label}; }`;
            }

            case 'EntryDeclaration':
            case 'ExitDeclaration':
            case 'StateHookDeclaration':
                return '';

            case 'NamedBlockDeclaration': {
                const prefix = (this._inBehavior === true) ? '_self_ptr' : 'this';
                const flatName = node.fullStateName || node.name;
                let code = this.indent() + `_state_${flatName}: ;\n`;
                code += this.indent() + `if (${prefix}->_is_killed) return;\n`;
                if (this._hasStateTree) {
                    code += this.indent() + `_transition_to(_st.s_${flatName});\n`;
                }

                const entryBlocks = node.body.filter(s => s.type === 'EntryDeclaration');
                const exitBlocks = node.body.filter(s => s.type === 'ExitDeclaration');
                const subStates = node.body.filter(s => s.type === 'NamedBlockDeclaration');
                const regularStmts = node.body.filter(s =>
                    s.type !== 'NamedBlockDeclaration' && s.type !== 'EntryDeclaration' && s.type !== 'ExitDeclaration' && s.type !== 'StateHookDeclaration'
                );

                const prevTransitions = this._activeTransitions || [];
                const ownTransitions = node.transitions || [];
                this._activeTransitions = [...prevTransitions, ...ownTransitions];

                if (node.isExclusive || subStates.length > 0) {
                    for (const eb of entryBlocks) {
                        code += this.visit(eb.body);
                    }
                    code += this._emitTransitionChecks();
                    for (const stmt of regularStmts) {
                        const sc = this.visit(stmt);
                        if (sc) code += this.indent() + sc.trim() + (sc.trim().endsWith(';') || this._isBlockEnd(sc.trim()) ? '' : ';') + '\n';
                    }
                    for (const state of subStates) {
                        code += this.visit(state);
                    }
                } else {
                    const oldDeclared = new Set(this.declaredVars);
                    code += this.indent() + '{\n';
                    this.indentLevel++;

                    for (const ex of exitBlocks) {
                        const exitId = this._deferCounter++;
                        this.indentLevel++;
                        const exCode = this.visit(ex.body);
                        this.indentLevel--;
                        code += `${this.indent()}Horizon::System::ScopeGuard _state_exit_${exitId}([&]() {\n${exCode}${this.indent()}});\n`;
                    }
                    for (const eb of entryBlocks) {
                        code += this.visit(eb.body);
                    }

                    const hasDeclTransitions = this._activeTransitions.length > 0;
                    if (hasDeclTransitions) {
                        code += this.indent() + `_tick_${flatName}: ;\n`;
                        code += this.indent() + `if (${prefix}->_is_killed) return;\n`;
                        code += this._emitTransitionChecks();
                    }

                    const innerStmtsCode = this.visit(regularStmts);
                    code += this._emitCatchWrapper(innerStmtsCode, node.catchClauses);

                    const hasConcLoop = this._hasConcurrentLoop(regularStmts);
                    if (this._hasStateTree && !this._inAfterUpdate && !hasConcLoop && !this._endsInJump(regularStmts)) {
                        code += this.indent() + `_run_after_update(_cur_state.path);\n`;
                    }

                    if (hasDeclTransitions && !this._endsInJump(regularStmts)) {
                        code += this._emitTransitionChecks();
                        if (!this._bodyHasAwait(regularStmts) && !hasConcLoop) {
                            const reqState = this._currentThreadName ? `${prefix}->_requested_state_${this._currentThreadName}` : `std::string("")`;
                            code += this.indent() + `Horizon::System::await_future(Horizon::System::Async::delay(0.016f), ${prefix}, ${reqState});\n`;
                        }
                        code += this.indent() + `goto _tick_${flatName};\n`;
                    }

                    this.indentLevel--;
                    code += this.indent() + '}\n';
                    this.declaredVars = oldDeclared;

                    if (this._inBehavior && this._currentThreadName && !this._endsInJump(regularStmts) && !hasDeclTransitions) {
                        const threadName = this._currentThreadName;
                        code += this.indent() + `{\n`;
                        code += this.indent() + `    std::unique_lock<std::mutex> lock(${prefix}->_interrupt_ctx.mtx);\n`;
                        code += this.indent() + `    ${prefix}->_interrupt_ctx.cv.wait(lock, [&](){ return ${prefix}->_is_killed || !${prefix}->_requested_state_${threadName}.empty(); });\n`;
                        code += this.indent() + `}\n`;
                        code += this.indent() + `if (!${prefix}->_is_killed) { throw Horizon::System::StateChangeException(); }\n`;
                    }
                }

                this._activeTransitions = prevTransitions;
                return code;
            }

            case 'MethodDeclaration':
            case 'ConstructorDeclaration':
                return '';

            default:
                return `/* Unknown node type: ${node.type} */`;
        }
    }

    _emitPropInitializers(props) {
        for (const p of props) {
            if (p.isInherit) {
                const rawCpp = this.mapType(p.varType || p.type).replace(/\*$/, '');
                const typeLabel = String(p.varType || p.type);
                const ownerLabel = this.currentUnitName || 'Unit';
                if (!p.value) {
                    this.output += `        this->${p.name} = this->template _resolveInherited<${rawCpp}>(true, "${typeLabel}", "${ownerLabel}");\n`;
                } else {
                    this.output += `        this->${p.name} = this->template _resolveInherited<${rawCpp}>(false, "${typeLabel}", "${ownerLabel}");\n`;
                    this.output += `        if (!this->${p.name}) { this->${p.name} = ${this.visit(p.value)}; }\n`;
                }
                continue;
            }
            if (!p.value) continue;
            const valCode = this.visit(p.value);
            const typeStr = this.mapType(p.varType || p.type);
            if ((typeStr.includes('Outlet') || typeStr.includes('Inlet')) && valCode === '{}') continue;
            this.output += `        this->${p.name} = ${valCode}${valCode.endsWith(';') ? '' : ';'}\n`;
        }
    }

    _emitConstructor(typeName, ctorDecl, props, baseClasses, isUnit, isEntryUnit = false) {
        const oldDeclared = new Set(this.declaredVars);
        const params = (ctorDecl.parameters || []).map(p => {
            const def = p.defaultValue ? ` = ${this.visit(p.defaultValue)}` : '';
            return `${this.mapType(p.varType || p.type)} _${p.name}${def}`;
        }).join(', ');

        this.currentCtorParams = new Set((ctorDecl.parameters || []).map(p => p.name));
        for (const p of ctorDecl.parameters || []) {
            this.varTypeMap.set(p.name, this.mapType(p.varType || p.type));
        }

        const superStmt = (ctorDecl.body || []).find(s => s.type === 'SuperCallStatement');
        let initList = '';
        if (baseClasses.length > 0) {
            const superArgs = superStmt
                ? (superStmt.args || []).map(a => this.visit(a.value ?? a)).join(', ')
                : '';
            initList = `: ${baseClasses[0]}(${superArgs})`;
        } else if (isUnit) {
            initList = `: BaseUnit("${typeName}")`;
        }

        this.output += `    ${typeName}(${params}) ${initList} {\n`;
        this.output += `        Horizon::System::HierarchyNode::OwnerScope _owner_scope(this);\n`;
        this._emitPropInitializers(props);
        this.indentLevel++;
        const nonSuperBody = (ctorDecl.body || []).filter(s => s.type !== 'SuperCallStatement');
        const bodyCode = this._emitGuardStmt(ctorDecl, `${typeName}.constructor`) + this.visit(nonSuperBody);
        this.output += this._emitCatchWrapper(bodyCode, ctorDecl.catchClauses);
        if (isUnit && !isEntryUnit) {
            this.output += this.indent() + 'this->appId = Horizon::System::Distributed::DiscoveryManager::get().localAppId;\n';
            this.output += this.indent() + 'Horizon::System::Distributed::Registry::get().registerInstance(this);\n';
        }
        this.indentLevel--;
        this.output += '    }\n';
        this.currentCtorParams = null;
        this.declaredVars = oldDeclared;
    }

    _emitGuardStmt(node, fnLabel) {
        if (!node.guard) return '';
        const condCode = this.visit(node.guard);
        const safeText = (node.guardText || 'precondition').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        return `${this.indent()}if (!(${condCode})) { throw Horizon::System::ValidationError("Precondition failed in '${fnLabel}': expected (${safeText})"); }\n`;
    }

    _emitMethod(m, allowVirtual = true) {
        if (m.name === 'destructor' && this.currentUnitName) {
            const oldDeclared = new Set(this.declaredVars);
            this.currentReturnType = 'void';
            const overrideKw = this.currentOwnerKind === 'unit' ? ' override' : '';
            const virtualKw = (allowVirtual && this.currentOwnerKind !== 'unit') ? 'virtual ' : '';
            this.output += `    ${virtualKw}~${this.currentUnitName}()${overrideKw} {\n`;
            this.indentLevel++;
            const rawBody = this._emitGuardStmt(m, 'destructor') + this.visit(m.body);
            this.output += this._emitCatchWrapper(rawBody, m.catchClauses);
            this.indentLevel--;
            this.output += '    }\n';
            this.currentReturnType = null;
            this.declaredVars = oldDeclared;
            return;
        }
        const oldDeclared = new Set(this.declaredVars);
        const params = (m.parameters || []).map(p => {
            this.declaredVars.add(p.name);
            this.varTypeMap.set(p.name, this.mapType(p.varType || p.type));
            const def = p.defaultValue ? ` = ${this.visit(p.defaultValue)}` : '';
            return `${this.mapType(p.varType || p.type)} ${p.name}${def}`;
        }).join(', ');

        let retType = this.mapType(m.returnType);
        const isVoid = !m.returnType || m.returnType === 'void' || m.returnType?.type === 'VoidType';
        const isAsync = m.isAsync || (m.returnType && (m.returnType === 'Future' || (typeof m.returnType === 'string' && m.returnType.startsWith('Future<'))));

        if (isAsync && !retType.startsWith('Horizon::System::TaskFuture<') && !retType.startsWith('std::future<')) {
            const inner = isVoid ? 'void' : retType;
            retType = `Horizon::System::TaskFuture<${inner}>`;
        }

        const asyncInner = isAsync
            ? (retType.startsWith('Horizon::System::TaskFuture<') && retType.endsWith('>')
                ? retType.slice(28, -1)
                : (retType.startsWith('std::future<') && retType.endsWith('>') ? retType.slice(12, -1) : (isVoid ? 'void' : retType)))
            : retType;

        this.currentReturnType = isAsync ? asyncInner : retType;
        const virtualKw = (allowVirtual && !isAsync && !m.isOverride) ? 'virtual ' : '';
        const overrideKeyword = (m.isOverride && !isAsync) ? ' override' : '';
        this.output += `    ${virtualKw}${retType} ${m.name}(${params})${overrideKeyword} {\n`;
        this.indentLevel++;

        if (isAsync) {
            this.output += this.indent() + `return Horizon::System::spawn_task([=, this]() mutable -> ${asyncInner} {\n`;
            this.indentLevel++;
            this.output += this.indent() + `Horizon::System::HierarchyNode::OwnerScope _owner_scope(this);\n`;
            const rawBody = this._emitGuardStmt(m, m.name) + this.visit(m.body);
            this.output += this._emitCatchWrapper(rawBody, m.catchClauses);
            if (isVoid || asyncInner === 'void') {
                this.output += this.indent() + 'return;\n';
            }
            this.indentLevel--;
            this.output += this.indent() + '});\n';
        } else {
            this.output += this.indent() + `Horizon::System::HierarchyNode::OwnerScope _owner_scope(this);\n`;
            const rawBody = this._emitGuardStmt(m, m.name) + this.visit(m.body);
            this.output += this._emitCatchWrapper(rawBody, m.catchClauses);
            if (isVoid && !isAsync && m.name !== 'destructor' && this.currentUnitName) {
                const sig = this._canonicalInheritSig(m.name, m.parameters);
                const argItems = (m.parameters || []).map(p => `std::any(static_cast<${this.mapType(p.varType || p.type)}>(${p.name}))`).join(', ');
                const argVec = argItems ? `{ ${argItems} }` : '{}';
                this.output += this.indent() + `if (this->_hasChildren()) { this->_propagateInherit("${sig}", ${argVec}); }\n`;
            }
            if (retType === 'Horizon::System::Signal') {
                this.output += this.indent() + 'return {};\n';
            }
        }

        this.indentLevel--;
        this.output += '    }\n';
        this.currentReturnType = null;
        this.declaredVars = oldDeclared;
    }

    _isBlockEnd(trimmed) {
        if (!trimmed.endsWith('}')) return false;
        if (/=\s*\S*\{/.test(trimmed)) return false;
        return true;
    }

    _serializeAsString(node) {
        if (!node) return 'std::string("")';
        if (node.type === 'StringLiteral') return `std::string("${node.value}")`;
        if (node.type === 'InterpolatedStringLiteral') return `(${this.visit(node)})`;
        const code = this.visit(node);
        return `Horizon::horizon_to_string(${code})`;
    }

    _collectHoistedStateVars(stmts, out = [], seen = new Set()) {
        if (!stmts || !Array.isArray(stmts)) return out;
        for (const s of stmts) {
            if (!s) continue;
            if (s.type === 'VariableDeclaration') {
                if (this._memberVars?.has(s.name) && this.declaredVars.size === 0) continue;
                s._hoistedInState = true;
                if (!seen.has(s.name)) {
                    seen.add(s.name);
                    out.push(s);
                }
            } else if (s.type === 'NamedBlockDeclaration') {
                const subStates = (s.body || []).filter(c => c.type === 'NamedBlockDeclaration');
                if (s.isExclusive || subStates.length > 0) {
                    this._collectHoistedStateVars(s.body, out, seen);
                }
            }
        }
        return out;
    }

    _emitHoistedStateVars(stmts) {
        const hoisted = this._collectHoistedStateVars(stmts);
        for (const vd of hoisted) {
            let typeStr = this.mapType(vd.varType);
            if (typeStr === 'auto' && vd.value) {
                if (vd.value.type === 'NewExpression') {
                    typeStr = this.mapType(vd.value.callee);
                } else {
                    typeStr = `std::decay_t<decltype(${this.visit(vd.value)})>`;
                }
            }
            this.declaredVars.add(vd.name);
            this.varTypeMap.set(vd.name, typeStr);
            this.output += `${this.indent()}${typeStr} ${vd.name}{};\n`;
        }
    }

    _emitHoistedCatchVars(stmts) {
        let code = '';
        for (const s of (stmts || [])) {
            if (s && s.type === 'VariableDeclaration' && !s.constant && s.varType && s.varType !== 'auto' && !this.declaredVars.has(s.name)) {
                const typeStr = this.mapType(s.varType);
                if (typeStr && typeStr !== 'auto') {
                    s._hoistedInState = true;
                    this.declaredVars.add(s.name);
                    this.varTypeMap.set(s.name, typeStr);
                    code += `${this.indent()}${typeStr} ${s.name}{};\n`;
                }
            }
        }
        return code;
    }

    _bodyHasAwait(stmts) {
        const check = (n) => {
            if (!n || typeof n !== 'object') return false;
            if (n.type === 'AwaitExpression' || n.type === 'AwaitParallelExpression' ||
                n.type === 'AsyncJoinExpression' || n.type === 'AsyncRaceExpression') return true;
            if (n.type === 'LambdaExpression') return false;
            for (const key of Object.keys(n)) {
                if (key === '_sourceFile') continue;
                const val = n[key];
                if (Array.isArray(val) && val.some(check)) return true;
                if (val && typeof val === 'object' && val.type && check(val)) return true;
            }
            return false;
        };
        return (stmts || []).some(check);
    }

    _emitAffinity(affinity) {
        if (!affinity) return null;
        if (affinity.kind === 'slice') {
            const s = affinity.start ? `std::optional<int64_t>(static_cast<int64_t>(${this.visit(affinity.start)}))` : 'std::nullopt';
            const e = affinity.stop  ? `std::optional<int64_t>(static_cast<int64_t>(${this.visit(affinity.stop)}))`  : 'std::nullopt';
            const st = affinity.step ? `std::optional<int64_t>(static_cast<int64_t>(${this.visit(affinity.step)}))` : 'std::nullopt';
            return `Horizon::System::resolve_affinity_slice(${s}, ${e}, ${st})`;
        }
        if (affinity.kind === 'list') {
            const els = (affinity.elements || []).map(el => `static_cast<int64_t>(${this.visit(el)})`).join(', ');
            return `Horizon::System::resolve_affinity_list({${els}})`;
        }
        return null;
    }

    _emitMatchExpression(node) {
        const scrutCode = this.visit(node.scrutinee);
        const isExpr = !node.isStatement;
        const retHorizonType = node._resolvedType;
        const retCppType = (isExpr && retHorizonType && retHorizonType !== 'void' && retHorizonType !== 'auto')
            ? this.mapType(retHorizonType)
            : null;
        const scrutVar = `__hm_${this._matchCounter = (this._matchCounter || 0) + 1}`;

        const emitArmBody = (arm) => {
            const stmts = arm.body || [];
            if (isExpr) {
                const lines = [];
                for (let i = 0; i < stmts.length; i++) {
                    const st = stmts[i];
                    const isLast = (i === stmts.length - 1);
                    if (isLast && st.type === 'ExpressionStatement') {
                        lines.push(`return ${this.visit(st.expression)};`);
                    } else if (isLast && st.type !== 'ReturnStatement' && st.type !== 'Assignment' && st.type !== 'VariableDeclaration' && st.type !== 'IfStatement') {
                        lines.push(`return ${this.visit(st)};`);
                    } else {
                        const sCode = this.visit(st);
                        if (sCode && sCode.trim()) {
                            const needsSemi = !sCode.trimEnd().endsWith(';') && !sCode.trimEnd().endsWith('}');
                            lines.push(`${sCode}${needsSemi ? ';' : ''}`);
                        }
                    }
                }
                if (lines.length === 0) lines.push(retCppType ? `return ${retCppType}{};` : 'return;');
                return lines.join(' ');
            } else {
                const lines = [];
                for (const st of stmts) {
                    const sCode = this.visit(st);
                    if (sCode && sCode.trim()) {
                        const needsSemi = !sCode.trimEnd().endsWith(';') && !sCode.trimEnd().endsWith('}');
                        lines.push(`${sCode}${needsSemi ? ';' : ''}`);
                    }
                }
                lines.push('break;');
                return lines.join(' ');
            }
        };

        const armBlocks = [];
        for (const arm of node.arms || []) {
            const pats = arm.patterns || [];
            const savedTypes = new Map();
            const bindVar = (name, hType) => {
                if (this.varTypeMap.has(name)) savedTypes.set(name, this.varTypeMap.get(name));
                else savedTypes.set(name, undefined);
                if (hType) this.varTypeMap.set(name, this.mapType(hType));
            };
            const restoreVars = () => {
                for (const [k, v] of savedTypes.entries()) {
                    if (v === undefined) this.varTypeMap.delete(k);
                    else this.varTypeMap.set(k, v);
                }
            };

            const typePat = pats.length === 1 && pats[0].kind === 'type' ? pats[0] : null;
            const bindPat = pats.length === 1 && pats[0].kind === 'binding' && !pats[0].isConstRef ? pats[0] : null;
            const wildPat = pats.length === 1 && pats[0].kind === 'wildcard';

            if (typePat) {
                const mappedTarget = this.mapType(typePat.targetType);
                const rawBase = mappedTarget.replace(/\*$/, '').trim();
                bindVar(typePat.name, typePat.targetType);
                const guardStr = arm.guard ? this._emitCondition(arm.guard) : null;
                const bodyStr = emitArmBody(arm);
                restoreVars();
                const guardedBody = guardStr ? `if (${guardStr}) { ${bodyStr} }` : bodyStr;
                if (mappedTarget.endsWith('*')) {
                    armBlocks.push(
                        `if constexpr (std::is_pointer_v<std::decay_t<decltype(${scrutVar})>>) { ` +
                        `if constexpr (std::is_polymorphic_v<std::remove_pointer_t<std::decay_t<decltype(${scrutVar})>>>) { ` +
                        `if (auto* ${typePat.name} = dynamic_cast<${rawBase}*>(${scrutVar})) { ${guardedBody} } ` +
                        `} else if constexpr (std::is_same_v<std::decay_t<decltype(${scrutVar})>, ${rawBase}*>) { ` +
                        `auto* ${typePat.name} = ${scrutVar}; { ${guardedBody} } } }`
                    );
                } else {
                    armBlocks.push(
                        `if constexpr (std::is_same_v<std::decay_t<decltype(${scrutVar})>, ${mappedTarget}>) { ` +
                        `auto ${typePat.name} = ${scrutVar}; { ${guardedBody} } }`
                    );
                }
            } else if (wildPat) {
                const guardStr = arm.guard ? this._emitCondition(arm.guard) : null;
                const bodyStr = emitArmBody(arm);
                armBlocks.push(guardStr ? `if (${guardStr}) { ${bodyStr} }` : `{ ${bodyStr} }`);
            } else if (bindPat) {
                bindVar(bindPat.name, node._scrutineeType || null);
                const guardStr = arm.guard ? this._emitCondition(arm.guard) : null;
                const bodyStr = emitArmBody(arm);
                restoreVars();
                armBlocks.push(`{ auto ${bindPat.name} = ${scrutVar}; ${guardStr ? `if (${guardStr}) { ${bodyStr} }` : bodyStr} }`);
            } else {
                const conds = pats.map(p => {
                    if (p.kind === 'wildcard') return 'true';
                    if (p.kind === 'literal') return `(${scrutVar} == ${this.visit(p.value)})`;
                    if (p.kind === 'binding') return `(${scrutVar} == ${p.name})`;
                    if (p.kind === 'range') {
                        const s = this.visit(p.start);
                        const e = this.visit(p.end);
                        const cmp = p.inclusive ? '<=' : '<';
                        return `(${scrutVar} >= ${s} && ${scrutVar} ${cmp} ${e})`;
                    }
                    return 'false';
                });
                const patCond = conds.length > 0 ? conds.join(' || ') : 'false';
                const guardStr = arm.guard ? this._emitCondition(arm.guard) : null;
                const fullCond = guardStr ? `((${patCond}) && (${guardStr}))` : `(${patCond})`;
                const bodyStr = emitArmBody(arm);
                armBlocks.push(`if (${fullCond}) { ${bodyStr} }`);
            }
        }

        if (isExpr) {
            const retSig = retCppType ? ` -> ${retCppType}` : '';
            const fallback = retCppType ? ` return ${retCppType}{};` : '';
            return `([&]()${retSig} { auto ${scrutVar} = (${scrutCode}); ${armBlocks.join(' ')}${fallback} })()`;
        } else {
            return `do { auto ${scrutVar} = (${scrutCode}); ${armBlocks.join(' ')} } while (false)`;
        }
    }

    _emitCondition(expr) {
        if (expr && expr.type === 'BinaryExpression' && expr.operator !== '/') {
            return `${this.visit(expr.left)} ${expr.operator} ${this.visit(expr.right)}`;
        }
        return this.visit(expr);
    }

    _emitTransitionChecks() {
        if (!this._activeTransitions || this._activeTransitions.length === 0) return '';
        let code = '';
        for (const tr of this._activeTransitions) {
            if (!tr.resolvedStateName) continue;
            const condCode = this._emitCondition(tr.condition);
            if (this._hasStateTree) {
                code += this.indent() + `if (${condCode}) { _transition_to(_st.s_${tr.resolvedStateName}); goto _state_${tr.resolvedStateName}; }\n`;
            } else {
                code += this.indent() + `if (${condCode}) { goto _state_${tr.resolvedStateName}; }\n`;
            }
        }
        return code;
    }

    _hasConcurrentLoop(stmts) {
        const check = (n) => {
            if (!n || typeof n !== 'object') return false;
            if (n.type === 'LoopStatement') return true;
            if ((n.type === 'ForStatement' || n.type === 'ForRangeStatement' || n.type === 'ForInStatement' || n.type === 'WhileStatement') && n.isConcurrent) return true;
            if (n.type === 'LambdaExpression' || n.type === 'NamedBlockDeclaration') return false;
            for (const key of Object.keys(n)) {
                if (key === '_sourceFile') continue;
                const val = n[key];
                if (Array.isArray(val) && val.some(check)) return true;
                if (val && typeof val === 'object' && val.type && check(val)) return true;
            }
            return false;
        };
        return (stmts || []).some(check);
    }

    _emitConcurrentLoopTail() {
        let code = '';
        if (this._inAfterUpdate) return code;
        code += this._emitTransitionChecks();
        if (this._hasStateTree) {
            code += this.indent() + `_run_after_update(_cur_state.path);\n`;
        }
        if (this.currentOwnerKind === 'unit') {
            const prefix = (this._inBehavior === true) ? '_self_ptr' : 'this';
            const reqPtr = this._currentThreadName ? `&${prefix}->_requested_state_${this._currentThreadName}` : 'nullptr';
            code += this.indent() + `Horizon::System::fiber_yield_once(&${prefix}->_is_killed, ${reqPtr});\n`;
        } else {
            code += this.indent() + `Horizon::System::fiber_yield_once();\n`;
        }
        return code;
    }

    _emitStateRuntime(rootNodes) {
        const allStates = [];
        const collect = (nodes, parentEntry) => {
            const levelEntries = [];
            for (const n of nodes) {
                if (!n || n.type !== 'NamedBlockDeclaration') continue;
                const flatName = n.fullStateName || n.name;
                const dotPath = parentEntry ? `${parentEntry.path}.${n.name}` : n.name;
                const entry = {
                    node: n,
                    flatName,
                    name: n.name,
                    path: dotPath,
                    parentFlatName: parentEntry ? parentEntry.flatName : null,
                    children: [],
                    siblings: []
                };
                allStates.push(entry);
                levelEntries.push(entry);
                if (parentEntry) parentEntry.children.push(entry);
            }
            for (const e of levelEntries) {
                e.siblings = levelEntries.filter(other => other !== e);
                collect(e.node.body || [], e);
            }
        };
        collect(Array.isArray(rootNodes) ? rootNodes : [rootNodes], null);
        if (allStates.length === 0) return false;

        this.output += this.indent() + `struct _StateTree {\n`;
        this.indentLevel++;
        for (const s of allStates) {
            this.output += this.indent() + `Horizon::System::State s_${s.flatName};\n`;
        }
        this.output += this.indent() + `_StateTree() {\n`;
        this.indentLevel++;
        for (const s of allStates) {
            const parPtr = s.parentFlatName ? `&s_${s.parentFlatName}` : 'nullptr';
            this.output += this.indent() + `s_${s.flatName} = Horizon::System::State("${s.name}", "${s.path}", ${parPtr});\n`;
        }
        for (const s of allStates) {
            if (s.children.length > 0) {
                const cList = s.children.map(c => `&s_${c.flatName}`).join(', ');
                this.output += this.indent() + `s_${s.flatName}.child_ptrs = { ${cList} };\n`;
            }
            if (s.siblings.length > 0) {
                const sibList = s.siblings.map(sb => `&s_${sb.flatName}`).join(', ');
                this.output += this.indent() + `s_${s.flatName}.sibling_ptrs = { ${sibList} };\n`;
            }
        }
        this.indentLevel--;
        this.output += this.indent() + `}\n`;
        this.indentLevel--;
        this.output += this.indent() + `};\n`;
        this.output += this.indent() + `static const _StateTree _st;\n`;

        this.output += this.indent() + `auto _find_state = [&](const std::string& _p) -> const Horizon::System::State* {\n`;
        this.indentLevel++;
        for (const s of allStates) {
            this.output += this.indent() + `if (_p == "${s.path}") return &_st.s_${s.flatName};\n`;
        }
        this.output += this.indent() + `return nullptr;\n`;
        this.indentLevel--;
        this.output += this.indent() + `};\n`;

        const emitHookDispatcher = (fnName, hookField, paramVar) => {
            this.output += this.indent() + `auto ${fnName} = [&](const std::string& _sp, const Horizon::System::State& ${paramVar}) {\n`;
            this.indentLevel++;
            for (const s of allStates) {
                const hooks = s.node[hookField] || [];
                if (hooks.length === 0) continue;
                this.output += this.indent() + `if (_sp == "${s.path}") {\n`;
                this.indentLevel++;
                for (const h of hooks) {
                    const oldDecl = new Set(this.declaredVars);
                    const oldParamType = h.paramName ? this.varTypeMap.get(h.paramName) : undefined;
                    this.output += this.indent() + `{\n`;
                    this.indentLevel++;
                    if (h.paramName) {
                        this.declaredVars.add(h.paramName);
                        this.varTypeMap.set(h.paramName, 'Horizon::System::State');
                        this.output += this.indent() + `const Horizon::System::State ${h.paramName} = ${paramVar};\n`;
                    }
                    this.output += this.visit(h.body);
                    this.indentLevel--;
                    this.output += this.indent() + `}\n`;
                    if (h.paramName) {
                        if (oldParamType === undefined) this.varTypeMap.delete(h.paramName);
                        else this.varTypeMap.set(h.paramName, oldParamType);
                    }
                    this.declaredVars = oldDecl;
                }
                this.indentLevel--;
                this.output += this.indent() + `}\n`;
            }
            this.indentLevel--;
            this.output += this.indent() + `};\n`;
        };

        emitHookDispatcher('_run_enter', 'onEnterHooks', '_prev_s');
        emitHookDispatcher('_run_exit', 'onExitHooks', '_next_s');

        this.output += this.indent() + `auto _run_after_update = [&](const std::string& _sp) {\n`;
        this.indentLevel++;
        this.output += this.indent() + `for (const Horizon::System::State* _p = _find_state(_sp); _p; _p = _p->parent_ptr) {\n`;
        this.indentLevel++;
        const prevInAfterUpdate = this._inAfterUpdate;
        this._inAfterUpdate = true;
        for (const s of allStates) {
            const hooks = s.node.afterUpdateHooks || [];
            if (hooks.length === 0) continue;
            this.output += this.indent() + `if (_p->path == "${s.path}") {\n`;
            this.indentLevel++;
            for (const h of hooks) {
                const oldDecl = new Set(this.declaredVars);
                this.output += this.indent() + `{\n`;
                this.indentLevel++;
                this.output += this.visit(h.body);
                this.indentLevel--;
                this.output += this.indent() + `}\n`;
                this.declaredVars = oldDecl;
            }
            this.indentLevel--;
            this.output += this.indent() + `}\n`;
        }
        this._inAfterUpdate = prevInAfterUpdate;
        this.indentLevel--;
        this.output += this.indent() + `}\n`;
        this.indentLevel--;
        this.output += this.indent() + `};\n`;

        this.output += this.indent() + `Horizon::System::State _cur_state;\n`;
        this.output += this.indent() + `auto _transition_to = [&](const Horizon::System::State& _target) {\n`;
        this.indentLevel++;
        this.output += this.indent() + `if (_cur_state.path == _target.path) return;\n`;
        this.output += this.indent() + `std::vector<const Horizon::System::State*> _fc, _tc;\n`;
        this.output += this.indent() + `for (const Horizon::System::State* _p = _find_state(_cur_state.path); _p; _p = _p->parent_ptr) _fc.push_back(_p);\n`;
        this.output += this.indent() + `for (const Horizon::System::State* _p = _find_state(_target.path); _p; _p = _p->parent_ptr) _tc.push_back(_p);\n`;
        this.output += this.indent() + `std::reverse(_fc.begin(), _fc.end());\n`;
        this.output += this.indent() + `std::reverse(_tc.begin(), _tc.end());\n`;
        this.output += this.indent() + `size_t _lca = 0;\n`;
        this.output += this.indent() + `while (_lca < _fc.size() && _lca < _tc.size() && _fc[_lca] == _tc[_lca]) _lca++;\n`;
        this.output += this.indent() + `for (size_t _k = _fc.size(); _k > _lca; --_k) _run_exit(_fc[_k - 1]->path, _target);\n`;
        this.output += this.indent() + `Horizon::System::State _prev = _cur_state;\n`;
        this.output += this.indent() + `_cur_state = _target;\n`;
        this.output += this.indent() + `for (size_t _k = _lca; _k < _tc.size(); ++_k) _run_enter(_tc[_k]->path, _prev);\n`;
        this.indentLevel--;
        this.output += this.indent() + `};\n`;
        this.output += this.indent() + `Horizon::System::ScopeGuard _hsm_final_exit([&]() { _transition_to(Horizon::System::State{}); });\n`;
        return true;
    }

    emitBehaviors(statements, waitVars = []) {
        const oldInBehavior = this._inBehavior;
        this._inBehavior = true;
        for (const stmt of statements) {
            if (stmt.type === 'MethodDeclaration' || stmt.type === 'ConstructorDeclaration') continue;
            if (stmt.type === 'VariableDeclaration') continue;
            if (stmt.type === 'BehaviorDeclaration') {
                if (stmt.behaviorType === 'parallel') {
                    for (const namedBlock of stmt.body) {
                        if (namedBlock.type !== 'NamedBlockDeclaration') {
                            const code = this.visit(namedBlock);
                            if (code) {
                                const trimmed = code.trim();
                                this.output += this.indent() + trimmed + (trimmed.endsWith(';') || this._isBlockEnd(trimmed) ? '' : ';') + '\n';
                            }
                            continue;
                        }
                        const capture = '_self_ptr, this';
                        const prefix = '_self_ptr';
                        this.output += this.indent() + `Horizon::System::EventLoopPool::get().spawn(${prefix}, [${capture}]() mutable {\n`;
                        this.indentLevel++;
                        this.output += this.indent() + `Horizon::System::Distributed::current_unit = ${prefix};\n`;

                        const oldThreadName = this._currentThreadName;
                        const oldDeclared = new Set(this.declaredVars);
                        const oldHasStateTree = this._hasStateTree;
                        const oldTransitions = this._activeTransitions;
                        this._currentThreadName = namedBlock.name;
                        this._activeTransitions = stmt.transitions || [];

                        const subStates = (namedBlock.body || []).filter(c => c.type === 'NamedBlockDeclaration');
                        if (namedBlock.isExclusive || subStates.length > 0) {
                            this._emitHoistedStateVars(namedBlock.body);
                        }
                        this._hasStateTree = this._emitStateRuntime([namedBlock]);

                        this.output += this.indent() + `_dispatch_${namedBlock.name}:\n`;
                        this.output += this.indent() + `if (!${prefix}->_is_killed) ${prefix}->_interrupt_ctx.reset();\n`;
                        this.output += this.indent() + `try {\n`;
                        this.indentLevel++;
                        this.output += this.indent() + `std::string _rs;\n`;
                        this.output += this.indent() + `{ std::lock_guard<std::mutex> _slk(${prefix}->_interrupt_ctx.mtx); _rs = ${prefix}->_requested_state_${namedBlock.name}; ${prefix}->_requested_state_${namedBlock.name}.clear(); }\n`;
                        this.output += this.indent() + `if (!_rs.empty()) {\n`;
                        const labels = this._collectLabels(namedBlock);
                        for (const l of labels) {
                            this.output += this.indent() + `    if (_rs == "${l}") goto _state_${l};\n`;
                        }
                        this.output += this.indent() + `}\n`;

                        const blockCode = this.visit(namedBlock);
                        if (blockCode) this.output += blockCode;
                        this.indentLevel--;
                        const hasKilledCatch = (namedBlock.catchClauses || []).some(c => c.exceptionType === 'KilledException');
                        this.output += this.indent() + `} catch (const Horizon::System::StateChangeException&) { goto _dispatch_${namedBlock.name}; }${this._emitCatchClausesTail(namedBlock.catchClauses)}${hasKilledCatch ? '' : ' catch (const Horizon::System::KilledException&) { return; }'}\n`;
                        this.indentLevel--;
                        this.output += this.indent() + '});\n';
                        this.declaredVars = oldDeclared;
                        this._currentThreadName = oldThreadName;
                        this._hasStateTree = oldHasStateTree;
                        this._activeTransitions = oldTransitions;
                    }
                } else {
                    const hasStates = stmt.body.some(s => s.type === 'NamedBlockDeclaration');
                    if (hasStates) {
                        const oldThreadName = this._currentThreadName;
                        const oldDeclared = new Set(this.declaredVars);
                        const oldHasStateTree = this._hasStateTree;
                        const oldTransitions = this._activeTransitions;
                        this._currentThreadName = this.currentUnitName;
                        this._activeTransitions = stmt.transitions || [];
                        const prefix = '_self_ptr';

                        this._emitHoistedStateVars(stmt.body);
                        this._hasStateTree = this._emitStateRuntime(stmt.body);

                        this.output += this.indent() + `_dispatch_${this.currentUnitName}:\n`;
                        this.output += this.indent() + `if (!${prefix}->_is_killed) ${prefix}->_interrupt_ctx.reset();\n`;
                        this.output += this.indent() + `try {\n`;
                        this.indentLevel++;
                        this.output += this.indent() + `std::string _rs;\n`;
                        this.output += this.indent() + `{ std::lock_guard<std::mutex> _slk(${prefix}->_interrupt_ctx.mtx); _rs = ${prefix}->_requested_state_${this.currentUnitName}; ${prefix}->_requested_state_${this.currentUnitName}.clear(); }\n`;
                        this.output += this.indent() + `if (!_rs.empty()) {\n`;
                        const labels = this._collectLabels(stmt.body);
                        for (const l of labels) {
                            this.output += this.indent() + `    if (_rs == "${l}") goto _state_${l};\n`;
                        }
                        this.output += this.indent() + `}\n`;

                        const preamble = stmt.body.filter(s => s.type !== 'NamedBlockDeclaration' && s.type !== 'EntryDeclaration' && s.type !== 'ExitDeclaration' && s.type !== 'StateHookDeclaration');
                        for (const ps of preamble) {
                            const code = this.visit(ps);
                            if (code) {
                                const trimmed = code.trim();
                                this.output += this.indent() + trimmed + (trimmed.endsWith(';') || this._isBlockEnd(trimmed) ? '' : ';') + '\n';
                            }
                        }
                        for (const state of stmt.body.filter(s => s.type === 'NamedBlockDeclaration')) {
                            const code = this.visit(state);
                            if (code) this.output += code;
                        }

                        this.indentLevel--;
                        const hasKilledCatch = (stmt.catchClauses || []).some(c => c.exceptionType === 'KilledException');
                        this.output += this.indent() + `} catch (const Horizon::System::StateChangeException&) { goto _dispatch_${this.currentUnitName}; }${this._emitCatchClausesTail(stmt.catchClauses)}${hasKilledCatch ? '' : ' catch (const Horizon::System::KilledException&) { return; }'}\n`;
                        this.declaredVars = oldDeclared;
                        this._currentThreadName = oldThreadName;
                        this._hasStateTree = oldHasStateTree;
                        this._activeTransitions = oldTransitions;
                    } else {
                        this.output += this.indent() + `try {\n`;
                        this.indentLevel++;
                        if (stmt.catchClauses && stmt.catchClauses.length > 0) {
                            this.output += this._emitHoistedCatchVars(stmt.body);
                        }
                        let rawBody = this.visit(stmt.body);
                        if (stmt._entryWaitVars && stmt._entryWaitVars.length > 0) {
                            rawBody += this.indent() + '// Wait for top-level instantiated units to finish\n';
                            for (const v of stmt._entryWaitVars) {
                                rawBody += this.indent() + `if (${v}) ${v}->wait();\n`;
                            }
                        }
                        this.output += this._emitCatchWrapper(rawBody, stmt.catchClauses);
                        this.indentLevel--;
                        this.output += this.indent() + `} catch (const Horizon::System::StateChangeException&) { } catch (const Horizon::System::KilledException&) { return; }\n`;
                    }
                }
            } else if (stmt.type !== 'UnitDeclaration' && stmt.type !== 'ClassDeclaration' && stmt.type !== 'StructDeclaration' && stmt.type !== 'FunctionDeclaration' && stmt.type !== 'ImportDeclaration') {
                const code = this.visit(stmt);
                if (code) {
                    const trimmed = code.trim();
                    this.output += (trimmed.startsWith('    ') ? '' : this.indent()) + trimmed + (trimmed.endsWith(';') || this._isBlockEnd(trimmed) ? '' : ';') + '\n';
                }
            }
        }

        if (waitVars.length > 0) {
            const prefix = (this._inBehavior) ? '_self_ptr' : 'this';
            this.output += this.indent() + '// Wait for top-level instantiated units to finish\n';
            for (const v of waitVars) {
                this.output += this.indent() + `if (!${prefix}->_is_killed && ${prefix}->${v}) ${prefix}->${v}->wait();\n`;
            }
        }

        this._inBehavior = oldInBehavior;
    }

    _getRemoteMethodReturnType(methodName) {
        if (this.ast && this.ast.statements) {
            for (const stmt of this.ast.statements) {
                if (stmt.type === 'UnitDeclaration') {
                    for (const member of stmt.body) {
                        if (member.type === 'MethodDeclaration' && member.name === methodName) {
                            const isVoid = !member.returnType || member.returnType === 'void' || member.returnType?.type === 'VoidType';
                            return isVoid ? 'Horizon::System::Signal' : this.mapType(member.returnType);
                        }
                    }
                }
            }
        }
        return 'std::string';
    }

    _hasGpuLoop(node) {
        if (!node || typeof node !== 'object') return false;
        if (node._gpuMeta) return true;
        if (node.type === 'ForRangeStatement' && (node.decorators || []).some(d => d.name === 'gpu' || d.name === 'GPU')) {
            return true;
        }
        if (node.type === 'DecoratedBlockStatement' && (node._isGpuBlock || (node.decorators || []).some(d => d.name === 'gpu' || d.name === 'GPU'))) {
            return true;
        }
        for (const key of Object.keys(node)) {
            if (key === '_sourceFile') continue;
            const val = node[key];
            if (Array.isArray(val)) {
                if (val.some(v => this._hasGpuLoop(v))) return true;
            } else if (val && typeof val === 'object' && val.type) {
                if (this._hasGpuLoop(val)) return true;
            }
        }
        return false;
    }

    _hasDforLoop(node) {
        if (!node || typeof node !== 'object') return false;
        if (node.isDistributed && node._dforMeta) return true;
        for (const key of Object.keys(node)) {
            if (key === '_sourceFile') continue;
            const val = node[key];
            if (Array.isArray(val)) {
                if (val.some(v => this._hasDforLoop(v))) return true;
            } else if (val && typeof val === 'object' && val.type) {
                if (this._hasDforLoop(val)) return true;
            }
        }
        return false;
    }

    _mapGpuType(t, lang) {
        if (t === 'int32' || t === 'int' || t === 'Int32') return 'int';
        if (t === 'uint32') return lang === 'metal' ? 'uint' : 'unsigned int';
        if (t === 'int64') return 'long';
        if (t === 'float32' || t === 'float' || t === 'Float32') return 'float';
        if (t === 'float64' || t === 'double') return lang === 'metal' ? 'float' : 'double';
        if (t === 'bool' || t === 'Bool') return 'bool';
        return t;
    }

    _cloneGpuTypes(localTypes) {
        const cloned = new Map(localTypes);
        cloned._hasFp64 = Boolean(localTypes?._hasFp64);
        cloned._returnType = localTypes?._returnType || null;
        return cloned;
    }

    _inferGpuExprType(node, localTypes) {
        if (!node) return null;
        switch (node.type) {
            case 'IntegerLiteral': return 'int32';
            case 'FloatLiteral': return localTypes?._hasFp64 ? 'float64' : 'float32';
            case 'BooleanLiteral': return 'bool';
            case 'Identifier': {
                if (node.name === 'PI' || node.name === 'pi' || node.name === 'E' || node.name === 'e') {
                    return 'float64';
                }
                return localTypes?.get(node.name) || null;
            }
            case 'MemberAccess': {
                if (node.object?.type === 'Identifier' && node.object.name === 'Math') {
                    if (node.member === 'PI' || node.member === 'pi' || node.member === 'E' || node.member === 'e') {
                        return 'float64';
                    }
                }
                return null;
            }
            case 'IndexAccess': {
                const objT = this._inferGpuExprType(node.object, localTypes);
                if (typeof objT === 'string' && objT.startsWith('[') && objT.endsWith(']')) {
                    return objT.slice(1, -1).trim();
                }
                return null;
            }
            case 'UnaryExpression':
                return node.operator === '!' ? 'bool' : this._inferGpuExprType(node.operand, localTypes);
            case 'BinaryExpression': {
                if (['==', '!=', '<', '<=', '>', '>=', '&&', '||'].includes(node.operator)) {
                    return 'bool';
                }
                const lt = this._inferGpuExprType(node.left, localTypes);
                const rt = this._inferGpuExprType(node.right, localTypes);
                if (lt === 'float64' || rt === 'float64' || lt === 'double' || rt === 'double') return 'float64';
                if (lt === 'float32' || rt === 'float32' || lt === 'float' || rt === 'float') return 'float32';
                if (lt === 'int64' || rt === 'int64') return 'int64';
                if (lt === 'uint32' || rt === 'uint32') return 'uint32';
                return lt || rt || 'int32';
            }
            case 'FunctionCall': {
                const fnName = node.callee?.type === 'Identifier' ? node.callee.name : node.callee?.member;
                if (node.callee?.type === 'Identifier' && this.functionDecls.has(fnName)) {
                    const fnDecl = this.functionDecls.get(fnName);
                    if (fnDecl.returnType && fnDecl.returnType !== 'void') {
                        return fnDecl.returnType;
                    }
                }
                const args = node.args || node.arguments || [];
                const firstArg = args[0] ? (args[0].value ?? args[0]) : null;
                const t0 = this._inferGpuExprType(firstArg, localTypes);
                if (fnName === 'abs') return t0 || 'float32';
                if (fnName === 'min' || fnName === 'max') {
                    const secondArg = args[1] ? (args[1].value ?? args[1]) : null;
                    const t1 = this._inferGpuExprType(secondArg, localTypes);
                    if (t0 === 'float64' || t1 === 'float64') return 'float64';
                    if (t0 === 'float32' || t1 === 'float32' || t0 === 'float' || t1 === 'float') return 'float32';
                    return t0 || t1 || 'int32';
                }
                if (t0 === 'float32' || t0 === 'float') return 'float32';
                return localTypes?._hasFp64 ? 'float64' : 'float32';
            }
            default:
                return null;
        }
    }

    _emitGpuExpr(node, lang, localTypes, expectedType = null) {
        if (!node) return '';
        switch (node.type) {
            case 'IntegerLiteral':
                return String(node.value);
            case 'FloatLiteral': {
                let s = node.value.toString();
                if (!s.includes('.') && !s.includes('e') && !s.includes('E')) s += '.0';
                if (lang === 'metal' || expectedType === 'float32' || expectedType === 'float' || !localTypes?._hasFp64) {
                    return s + 'f';
                }
                return s;
            }
            case 'BooleanLiteral':
                return node.value ? 'true' : 'false';
            case 'Identifier': {
                if (node.name === 'PI' || node.name === 'pi') return '3.14159265358979323846';
                if (node.name === 'E' || node.name === 'e') return '2.71828182845904523536';
                return node.name;
            }
            case 'MemberAccess': {
                if (node.object?.type === 'Identifier' && node.object.name === 'Math') {
                    if (node.member === 'PI' || node.member === 'pi') return '3.14159265358979323846';
                    if (node.member === 'E' || node.member === 'e') return '2.71828182845904523536';
                }
                return node.member || '';
            }
            case 'IndexAccess':
                return `${this._emitGpuExpr(node.object, lang, localTypes)}[${this._emitGpuExpr(node.index, lang, localTypes)}]`;
            case 'UnaryExpression':
                return `(${node.operator}${this._emitGpuExpr(node.operand, lang, localTypes, expectedType)})`;
            case 'UpdateExpression':
                return `${this._emitGpuExpr(node.argument, lang, localTypes)}${node.operator}`;
            case 'BinaryExpression': {
                const leftExpr = this._emitGpuExpr(node.left, lang, localTypes, expectedType);
                const rightExpr = this._emitGpuExpr(node.right, lang, localTypes, expectedType);
                return `(${leftExpr} ${node.operator} ${rightExpr})`;
            }
            case 'Assignment':
            case 'AssignmentExpression': {
                const target = node.target || node.left;
                const rhs = node.value || node.right;
                const targetType = this._inferGpuExprType(target, localTypes) || expectedType;
                return `${this._emitGpuExpr(target, lang, localTypes)} ${node.operator || '='} ${this._emitGpuExpr(rhs, lang, localTypes, targetType)}`;
            }
            case 'FunctionCall': {
                const fnName = node.callee?.type === 'Identifier' ? node.callee.name : node.callee?.member;
                const fnDecl = node.callee?.type === 'Identifier' ? this.functionDecls.get(fnName) : null;
                const rawArgs = (node.args || node.arguments || []).map(a => a.value ?? a);
                const args = rawArgs.map((a, idx) => {
                    const paramType = fnDecl?.parameters?.[idx]?.varType || expectedType;
                    return this._emitGpuExpr(a, lang, localTypes, paramType);
                });
                if (fnName === 'abs' && rawArgs.length >= 1) {
                    const argT = this._inferGpuExprType(rawArgs[0], localTypes);
                    const isInt = argT === 'int32' || argT === 'uint32' || argT === 'int64' || argT === 'int';
                    if (isInt) {
                        return `abs(${args[0]})`;
                    }
                    if (lang === 'metal' || argT === 'float32' || argT === 'float' || !localTypes?._hasFp64) {
                        return `fabs(${args[0]})`;
                    }
                    return `fabs((double)(${args[0]}))`;
                }
                if ((fnName === 'min' || fnName === 'max') && rawArgs.length >= 2) {
                    const t0 = this._inferGpuExprType(rawArgs[0], localTypes);
                    const t1 = this._inferGpuExprType(rawArgs[1], localTypes);
                    const isFloat = (t) => t === 'float32' || t === 'float64' || t === 'float' || t === 'double';
                    if ((lang === 'opencl' || lang === 'cuda') && (isFloat(t0) || isFloat(t1))) {
                        return `f${fnName}(${args.join(', ')})`;
                    }
                }
                return `${fnName}(${args.join(', ')})`;
            }
            default:
                return '';
        }
    }

    _emitGpuStmt(node, lang, localTypes, indentStr = '    ') {
        if (!node) return '';
        if (Array.isArray(node)) {
            return node.map(s => this._emitGpuStmt(s, lang, localTypes, indentStr)).join('');
        }
        switch (node.type) {
            case 'VariableDeclaration': {
                const hzType = (node.varType && node.varType !== 'auto')
                    ? node.varType
                    : (this._inferGpuExprType(node.value, localTypes) || 'int32');
                localTypes.set(node.name, hzType);
                const cType = this._mapGpuType(hzType, lang);
                const constKw = node.constant ? 'const ' : '';
                if (node.value) {
                    const valCode = this._emitGpuExpr(node.value, lang, localTypes, hzType);
                    return `${indentStr}${constKw}${cType} ${node.name} = ${valCode};\n`;
                }
                return `${indentStr}${constKw}${cType} ${node.name};\n`;
            }
            case 'Assignment':
            case 'AssignmentExpression':
            case 'UpdateExpression':
                return `${indentStr}${this._emitGpuExpr(node, lang, localTypes)};\n`;
            case 'ExpressionStatement':
                return `${indentStr}${this._emitGpuExpr(node.expression, lang, localTypes)};\n`;
            case 'ReturnStatement': {
                if (!node.argument) {
                    return `${indentStr}return;\n`;
                }
                const expectedRet = localTypes?._returnType || null;
                return `${indentStr}return ${this._emitGpuExpr(node.argument, lang, localTypes, expectedRet)};\n`;
            }
            case 'IfStatement': {
                let code = `${indentStr}if (${this._emitGpuExpr(node.test, lang, localTypes)}) {\n`;
                code += this._emitGpuStmt(node.consequent, lang, this._cloneGpuTypes(localTypes), indentStr + '    ');
                code += `${indentStr}}`;
                if (node.alternate && node.alternate.length > 0) {
                    code += ' else {\n';
                    code += this._emitGpuStmt(node.alternate, lang, this._cloneGpuTypes(localTypes), indentStr + '    ');
                    code += `${indentStr}}\n`;
                } else {
                    code += '\n';
                }
                return code;
            }
            case 'WhileStatement': {
                let code = `${indentStr}while (${this._emitGpuExpr(node.test, lang, localTypes)}) {\n`;
                code += this._emitGpuStmt(node.body, lang, this._cloneGpuTypes(localTypes), indentStr + '    ');
                code += `${indentStr}}\n`;
                return code;
            }
            case 'ForRangeStatement': {
                const iterName = node.id || node.iterator;
                const hzType = node.varType || 'int32';
                const cType = this._mapGpuType(hzType, lang);
                const cmp = node.inclusive ? '<=' : '<';
                const startExpr = this._emitGpuExpr(node.start, lang, localTypes, hzType);
                const endExpr = this._emitGpuExpr(node.end, lang, localTypes, hzType);
                const innerTypes = this._cloneGpuTypes(localTypes);
                innerTypes.set(iterName, hzType);
                let code = `${indentStr}for (${cType} ${iterName} = ${startExpr}; ${iterName} ${cmp} ${endExpr}; ++${iterName}) {\n`;
                code += this._emitGpuStmt(node.body, lang, innerTypes, indentStr + '    ');
                code += `${indentStr}}\n`;
                return code;
            }
            case 'BreakStatement':
                return `${indentStr}break;\n`;
            case 'ContinueStatement':
                return `${indentStr}continue;\n`;
            case 'BlockStatement':
            case 'DoStatement': {
                let code = `${indentStr}{\n`;
                code += this._emitGpuStmt(node.body, lang, this._cloneGpuTypes(localTypes), indentStr + '    ');
                code += `${indentStr}}\n`;
                return code;
            }
            default: {
                const exprCode = this._emitGpuExpr(node, lang, localTypes);
                return exprCode ? `${indentStr}${exprCode};\n` : '';
            }
        }
    }

    _emitGpuDeviceFunction(fnNode, lang, usesFp64 = false) {
        const isVoid = !fnNode.returnType || fnNode.returnType === 'void' || fnNode.returnType?.type === 'VoidType';
        const retT = isVoid ? 'void' : this._mapGpuType(fnNode.returnType, lang);
        const params = (fnNode.parameters || []).map(p => {
            const pType = p.varType || p.type || 'int32';
            return `${this._mapGpuType(pType, lang)} ${p.name}`;
        }).join(', ');

        const localTypes = new Map();
        localTypes._hasFp64 = usesFp64;
        localTypes._returnType = fnNode.returnType || 'void';
        for (const p of (fnNode.parameters || [])) {
            localTypes.set(p.name, p.varType || p.type || 'int32');
        }

        const bodyCode = this._emitGpuStmt(fnNode.body, lang, localTypes, '    ');
        const qualifier = lang === 'cuda' ? 'static __device__ inline' : 'static inline';
        return `${qualifier} ${retT} ${fnNode.name}(${params}) {\n${bodyCode}}\n\n`;
    }

    _buildGpuKernelSource(node, lang, kernelName) {
        const meta = node._gpuMeta;
        const iter = meta.iterVar;
        const ci = meta.collapsedInner || null;
        const useStride = Boolean(node._gpuCores);
        const kernelBodyStmts = ci ? node._gpuCollapsedInner.body : node.body;

        const isFp64Type = (t) => t === 'float64' || t === 'double';
        const hasFp64Var = (stmts) => {
            if (!Array.isArray(stmts)) return false;
            return stmts.some(s => {
                if (!s || typeof s !== 'object') return false;
                if (s.type === 'VariableDeclaration' && isFp64Type(s.varType)) return true;
                if (s.body && hasFp64Var(s.body)) return true;
                if (s.consequent && hasFp64Var(s.consequent)) return true;
                if (s.alternate && hasFp64Var(s.alternate)) return true;
                return false;
            });
        };
        const calledFnNodes = (meta.calledGpuFns || [])
            .map(name => this.functionDecls.get(name))
            .filter(Boolean);
        const fnUsesFp64 = (fnNode) =>
            isFp64Type(fnNode.returnType) ||
            (fnNode.parameters || []).some(p => isFp64Type(p.varType || p.type)) ||
            hasFp64Var(fnNode.body);

        const usesFp64 =
            meta.buffers.some(b => isFp64Type(b.elemType)) ||
            meta.scalars.some(s => isFp64Type(s.type)) ||
            hasFp64Var(kernelBodyStmts) ||
            calledFnNodes.some(fnUsesFp64);

        const localTypes = new Map();
        localTypes._hasFp64 = usesFp64;
        localTypes.set(iter, node.varType || 'int32');
        if (ci) localTypes.set(ci.iterVar, 'int32');
        for (const b of meta.buffers) {
            localTypes.set(b.name, `[${b.elemType}]`);
        }
        for (const s of meta.scalars) {
            localTypes.set(s.name, s.type);
        }

        const deviceFnsCode = calledFnNodes
            .map(fnNode => this._emitGpuDeviceFunction(fnNode, lang, usesFp64))
            .join('');
        const bodyIndent = useStride ? '        ' : '    ';
        const bodyCode = this._emitGpuStmt(kernelBodyStmts, lang, localTypes, bodyIndent);

        const emitDispatchBody = (gidExpr, gsizeExpr) => {
            if (ci) {
                if (useStride) {
                    return `    int _hz_in_n = _hz_in_end - _hz_in_start;\n` +
                        `    int _hz_total = (_hz_end - _hz_start) * _hz_in_n;\n` +
                        `    for (int _hz_gi = ${gidExpr}; _hz_gi < _hz_total; _hz_gi += ${gsizeExpr}) {\n` +
                        `        int ${iter} = _hz_start + (_hz_gi / _hz_in_n);\n` +
                        `        int ${ci.iterVar} = _hz_in_start + (_hz_gi % _hz_in_n);\n` +
                        `${bodyCode}` +
                        `    }\n`;
                }
                return `    int _hz_in_n = _hz_in_end - _hz_in_start;\n` +
                    `    int _hz_total = (_hz_end - _hz_start) * _hz_in_n;\n` +
                    `    int _hz_gi = ${gidExpr};\n` +
                    `    if (_hz_gi >= _hz_total) return;\n` +
                    `    int ${iter} = _hz_start + (_hz_gi / _hz_in_n);\n` +
                    `    int ${ci.iterVar} = _hz_in_start + (_hz_gi % _hz_in_n);\n` +
                    `${bodyCode}`;
            }
            if (useStride) {
                return `    for (int ${iter} = _hz_start + ${gidExpr}; ${iter} < _hz_end; ${iter} += ${gsizeExpr}) {\n` +
                    `${bodyCode}` +
                    `    }\n`;
            }
            return `    int ${iter} = _hz_start + ${gidExpr};\n` +
                `    if (${iter} >= _hz_end) return;\n` +
                `${bodyCode}`;
        };

        if (lang === 'opencl') {
            const params = [
                ...meta.buffers.map(b => `__global ${b.write ? '' : 'const '}${this._mapGpuType(b.elemType, 'opencl')}* ${b.name}`),
                ...meta.scalars.map(s => `${this._mapGpuType(s.type, 'opencl')} ${s.name}`),
                'int _hz_start',
                'int _hz_end',
                ...(ci ? ['int _hz_in_start', 'int _hz_in_end'] : [])
            ];
            const pragma = usesFp64 ? '#pragma OPENCL EXTENSION cl_khr_fp64 : enable\n' : '';
            return `${pragma}${deviceFnsCode}__kernel void ${kernelName}(${params.join(', ')}) {\n` +
                emitDispatchBody('(int)get_global_id(0)', '(int)get_global_size(0)') +
                `}\n`;
        }

        if (lang === 'cuda') {
            const params = [
                ...meta.buffers.map(b => `${b.write ? '' : 'const '}${this._mapGpuType(b.elemType, 'cuda')}* ${b.name}`),
                ...meta.scalars.map(s => `${this._mapGpuType(s.type, 'cuda')} ${s.name}`),
                'int _hz_start',
                'int _hz_end',
                ...(ci ? ['int _hz_in_start', 'int _hz_in_end'] : [])
            ];
            return `${deviceFnsCode}extern "C" __global__ void ${kernelName}(${params.join(', ')}) {\n` +
                emitDispatchBody('(int)(blockIdx.x * blockDim.x + threadIdx.x)', '(int)(gridDim.x * blockDim.x)') +
                `}\n`;
        }

        // metal
        let bufIdx = 0;
        const params = [
            ...meta.buffers.map(b => `device ${b.write ? '' : 'const '}${this._mapGpuType(b.elemType, 'metal')}* ${b.name} [[buffer(${bufIdx++})]]`),
            ...meta.scalars.map(s => `constant ${this._mapGpuType(s.type, 'metal')}& ${s.name} [[buffer(${bufIdx++})]]`),
            `constant int& _hz_start [[buffer(${bufIdx++})]]`,
            `constant int& _hz_end [[buffer(${bufIdx++})]]`,
            ...(ci ? [`constant int& _hz_in_start [[buffer(${bufIdx++})]]`, `constant int& _hz_in_end [[buffer(${bufIdx++})]]`] : []),
            'uint _hz_gid [[thread_position_in_grid]]',
            ...(useStride ? ['uint _hz_gsize [[threads_per_grid]]'] : [])
        ];
        return `#include <metal_stdlib>\nusing namespace metal;\n` +
            `${deviceFnsCode}` +
            `kernel void ${kernelName}(${params.join(', ')}) {\n` +
            emitDispatchBody('(int)_hz_gid', '(int)_hz_gsize') +
            `}\n`;
    }
}
