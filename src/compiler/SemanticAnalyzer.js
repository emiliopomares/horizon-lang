import { SemanticError } from './errors.js';
import * as ModuleRegistry from '../modules/registry.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

class SemanticAnalyzer {
    constructor() {
        this.units = new Map();
        this.interfaces = new Map();
        this.structs = new Map();
        this.fileScopes = new Map();
        this.sources = new Map();
    }

    getSymbolType(name, lexicalScope) {
        let curr = lexicalScope;
        while (curr) {
            if (curr.types && curr.types.has(name)) return curr.types.get(name);
            if (curr.symbols && curr.symbols.has(name)) {
                return 'auto';
            }
            curr = curr.parent;
        }
        return null;
    }

    findUnitMember(unitName, memberName) {
        const unitEntry = this.units.get(unitName);
        if (!unitEntry) return null;
        const unitDecl = unitEntry.node;
        const prop = unitDecl.body.find(e => e.name === memberName);
        if (prop) return prop;
        if (unitDecl.baseTypes) {
            for (const base of unitDecl.baseTypes) {
                const baseProp = this.findUnitMember(base, memberName);
                if (baseProp) return baseProp;
            }
        }
        return null;
    }


    isValidType(typeStr, ctx) {
        if (!typeStr) return false;
        if (typeof typeStr !== 'string') return true;
        
        const str = typeStr.trim();
        if (str === 'auto' || str === 'void') return true;
        
        // 1. Primitive and system mapped types
        const primitives = [
            'int8', 'int16', 'int32', 'int64', 'int',
            'uint8', 'uint16', 'uint32', 'uint64',
            'float32', 'float64', 'float', 'complex32', 'complex64',
            'quat32', 'quat64', 'string', 'String', 'bool', 'Bool', 'char',
            'Exception', 'ValueError', 'RuntimeException', 'ArithmeticException', 'NullReferenceException',
            'BaseUnit', 'Type', 'Camera', 'Window', 'Model', 'Resize', 'Saturation', 'Crop', 'Transform',
            'UI.Window'
        ];
        if (primitives.includes(str)) return true;
        
        // 2. Future types
        if (str.startsWith('Future<') && str.endsWith('>')) {
            const inner = str.slice(7, -1);
            return this.isValidType(inner, ctx);
        }
        
        // 3. List types: [T]
        if (str.startsWith('[') && str.endsWith(']')) {
            const inner = str.slice(1, -1);
            return this.isValidType(inner, ctx);
        }
        
        // 4. Dict types: {K, V}
        if (str.startsWith('{') && str.endsWith('}')) {
            const inner = str.slice(1, -1);
            const parts = inner.split(',');
            if (parts.length === 2) {
                return this.isValidType(parts[0], ctx) && this.isValidType(parts[1], ctx);
            }
            return false;
        }

        // 5. Remote / Dataflow types
        if (str.startsWith('inlet ')) {
            return this.isValidType(str.slice(6), ctx);
        }
        if (str.startsWith('outlet ')) {
            return this.isValidType(str.slice(7), ctx);
        }
        
        // 6. Function types
        if (str.startsWith('function')) {
            return true;
        }
        
        // 7. Generic types: Name<T>
        if (str.includes('<') && str.endsWith('>')) {
            const base = str.substring(0, str.indexOf('<')).trim();
            if (!this.isValidType(base, ctx)) return false;
            const paramsStr = str.substring(str.indexOf('<') + 1, str.length - 1);
            const params = paramsStr.split(',').map(p => p.trim());
            return params.every(p => this.isValidType(p, ctx));
        }

        // 8. Custom types
        if (this.units.has(str)) return true;
        if (this.structs.has(str)) return true;
        if (this.interfaces.has(str)) return true;
        
        // 9. System types
        for (const mod of ModuleRegistry.allModules()) {
            if (mod.symbols[str] && (mod.symbols[str].type === 'Struct' || mod.symbols[str].type === 'Unit')) return true;
            if (mod.name === str || (mod.aliases && mod.aliases.includes(str))) return true;
        }

        if (str.includes('.')) {
            const parts = str.split('.');
            const modName = parts.slice(0, -1).join('.');
            const memberName = parts[parts.length - 1];
            const mod = ModuleRegistry.getModule(modName);
            if (mod && mod.symbols[memberName]) {
                const symType = mod.symbols[memberName].type;
                if (symType === 'Struct' || symType === 'Unit') return true;
            }
        }
        
        // 10. Generic type parameters
        if (ctx?.unitName) {
            const unit = this.units.get(ctx.unitName);
            if (unit && unit.node.genericParams && unit.node.genericParams.includes(str)) {
                return true;
            }
        }
        
        return false;
    }

    resolveType(node, ctx) {
        if (!node) return null;
        if (node.type === 'IntegerLiteral') return 'int32';
        if (node.type === 'FloatLiteral') return 'float32';
        if (node.type === 'StringLiteral') return 'string';
        if (node.type === 'BooleanLiteral') return 'bool';
        if (node.type === 'Identifier') {
            if (node.name === 'this') return ctx.unitName;
            const t = this.getSymbolType(node.name, ctx.lexicalScope);
            if (t && t !== 'auto') return t;
            if (this.units.has(node.name)) return node.name;
            if (this.structs.has(node.name)) return node.name;
            if (ModuleRegistry.getModule(node.name)) {
                return ModuleRegistry.getModule(node.name).name;
            }
            if (t === 'auto') return 'auto';
            return null;
        }
        if (node.type === 'MemberAccess') {
            const objType = this.resolveType(node.object, ctx);
            if (!objType) return null;

            const mod = ModuleRegistry.getModule(objType);
            if (mod) {
                const sym = mod.symbols[node.member];
                if (sym) {
                    if (sym.type) return sym.type;
                    if (sym.kind === 'function') return 'function';
                    return 'auto';
                }
                const nestedPath = `${mod.name}.${node.member}`;
                if (ModuleRegistry.getModule(nestedPath)) {
                    return nestedPath;
                }
            }

            if (this.structs.has(objType)) {
                const structDecl = this.structs.get(objType);
                const props = structDecl.members || structDecl.properties || [];
                const prop = props.find(m => m.name === node.member);
                if (prop) return prop.varType || prop.type;
            }

            if (this.units.has(objType)) {
                const prop = this.findUnitMember(objType, node.member);
                if (prop) {
                    if (prop.type === 'VariableDeclaration' || prop.type === 'InletDeclaration' || prop.type === 'OutletDeclaration') {
                        return prop.varType || prop.type;
                    }
                    if (prop.type === 'MethodDeclaration') return 'function';
                }
            }

            for (const systemMod of ModuleRegistry.allModules()) {
                const sym = systemMod.symbols[objType];
                if (sym && sym.type === 'Struct') {
                    if (sym.properties && sym.properties[node.member]) {
                        return sym.properties[node.member].type;
                    }
                    if (sym.methods && sym.methods[node.member]) {
                        return sym.methods[node.member].returnType || 'void';
                    }
                }
            }
        }
        if (node.type === 'FunctionCall') {
            const calleeStr = this.getCalleeString(node.callee);
            if (calleeStr === 'IO.ReadKey') return 'Future<char>';
            if (calleeStr === 'Async.delay') return 'Future<void>';
            if (calleeStr === 'Time.GetTimestamp') return 'uint64';
            if (calleeStr === 'Log') return 'void';
            if (calleeStr === 'Eigs') return 'EigsResult';

            const calleeType = this.resolveType(node.callee, ctx);
            if (calleeType && calleeType !== 'function') return calleeType;

            if (node.callee.type === 'Identifier') {
                if (this.structs.has(node.callee.name)) return node.callee.name;
                for (const systemMod of ModuleRegistry.allModules()) {
                    const sym = systemMod.symbols[node.callee.name];
                    if (sym) {
                        if (sym.type === 'Struct') return node.callee.name;
                        if (sym.kind === 'function') {
                            if (sym.signature && sym.signature.includes('->')) {
                                return sym.signature.split('->')[1].trim();
                            }
                            return 'auto';
                        }
                    }
                }
            }
            if (node.callee.type === 'MemberAccess') {
                const objType = this.resolveType(node.callee.object, ctx);
                if (objType) {
                    const mod = ModuleRegistry.getModule(objType);
                    if (mod) {
                        const sym = mod.symbols[node.callee.member];
                        if (sym && sym.kind === 'function') {
                            if (sym.signature && sym.signature.includes('->')) {
                                return sym.signature.split('->')[1].trim();
                            }
                        }
                    }
                }
            }
            return null;
        }
        if (node.type === 'NewExpression') {
            return typeof node.callee === 'string' ? node.callee : (node.callee.name || node.callee);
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

    error(msg, node, ctx) {
        const file = ctx?.sourceFile || node?._sourceFile;
        throw new SemanticError(msg, node?.line, node?.column, file, this.sources.get(file));
    }

    analyze(ast, sources = new Map()) {
        if (ast.type !== 'Program') return;
        this.sources = sources;

        // Pass 0: Build Global File Scopes
        this.buildFileScopes(ast.statements);

        // Pass 0.5: Collect interfaces and structs
        for (const stmt of ast.statements) {
            if (stmt.type === 'InterfaceDeclaration') {
                this.interfaces.set(stmt.name, stmt);
            } else if (stmt.type === 'StructDeclaration') {
                this.structs.set(stmt.name, stmt);
            }
        }

        // Pass 1: Build State Trees & Check Units
        for (const stmt of ast.statements) {
            if (stmt.type === 'UnitDeclaration') {
                this.analyzeUnit(stmt);
                this.checkInheritance(stmt);
            }
        }

        // Pass 2: Check global statements outside units (e.g. `r:RunMe = new RunMe()`)
        for (const stmt of ast.statements) {
            if (stmt.type !== 'UnitDeclaration' && stmt.type !== 'ImportDeclaration' && stmt.type !== 'InterfaceDeclaration') {
                const rootLexicalScope = { symbols: this.fileScopes.get(stmt._sourceFile) || new Set(), types: new Map(), parent: null };
                this.checkNode(stmt, {
                    unitName: null,
                    threads: null,
                    currentThread: null,
                    currentScope: null,
                    lexicalScope: rootLexicalScope,
                    sourceFile: stmt._sourceFile
                });
            }
        }
    }

    checkInheritance(unit) {
        if (!unit.baseTypes || unit.baseTypes.length === 0) return;

        // Collect method signatures from all base types (parent unit + interfaces)
        const inheritedMethods = new Map(); // methodName -> { from, params, returnType }
        let parentUnitCount = 0;

        for (const baseName of unit.baseTypes) {
            if (this.interfaces.has(baseName)) {
                const iface = this.interfaces.get(baseName);
                for (const m of iface.methods) {
                    inheritedMethods.set(m.name, { from: baseName, params: m.parameters, returnType: m.returnType });
                }
            } else {
                // It's a parent unit
                parentUnitCount++;
                if (parentUnitCount > 1) {
                    console.warn(`[horizon] Warning: Unit '${unit.name}' inherits from multiple units. Only single-parent inheritance is supported.`);
                }
                // Collect parent unit methods for override checking
                const parentUnit = this.findUnit(baseName);
                if (parentUnit) {
                    const parentMethods = parentUnit.body.filter(e => e.type === 'MethodDeclaration');
                    for (const m of parentMethods) {
                        inheritedMethods.set(m.name, { from: baseName, params: m.parameters, returnType: m.returnType });
                    }
                }
            }
        }

        // Check unit's methods against inherited signatures
        const unitMethods = unit.body.filter(e => e.type === 'MethodDeclaration');
        for (const m of unitMethods) {
            if (inheritedMethods.has(m.name)) {
                if (!m.isOverride) {
                    console.warn(`[horizon] Warning: Method '${m.name}' in unit '${unit.name}' overrides '${inheritedMethods.get(m.name).from}.${m.name}' but is missing the 'override' keyword.`);
                }
            }
        }
    }

    findUnit(name) {
        // Search for unit declaration in registered units
        return this.units.get(name)?.node || null;
    }

    buildFileScopes(statements) {
        // Collect all declared units per file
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
            fileScope.add('Log');
            fileScope.add('__horizon_request');
            
            if (stmt.type === 'UnitDeclaration') {
                fileScope.add(stmt.name);
            }
            if (stmt.type === 'InterfaceDeclaration') {
                fileScope.add(stmt.name);
            }
            if (stmt.type === 'StructDeclaration') {
                fileScope.add(stmt.name);
            }
        }

        // Collect all imports
        for (const stmt of statements) {
            if (stmt.type === 'ImportDeclaration') {
                const fileScope = this.fileScopes.get(stmt._sourceFile);
                const moduleName = stmt.resolvedModuleName || stmt.moduleName || "";

                // Validate that the module exists
                const isRegistered = ModuleRegistry.getModule(moduleName);
                const isHorizonSystem = moduleName.startsWith('Horizon.');

                let isLocalFile = false;
                if (stmt._sourceFile) {
                    const baseDir = path.dirname(stmt._sourceFile);
                    const importPath = path.join(baseDir, moduleName);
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

                if (stmt.imports) {
                    // from XYZ import A, B
                    for (const imp of stmt.imports) {
                        fileScope.add(imp.alias || imp.name);
                    }
                } else if (stmt.resolvedModuleName) {
                    if (stmt.imports) {
                        for (const imp of stmt.imports) {
                            fileScope.add(imp.alias || imp.name);
                        }
                    } else if (stmt.resolvedModuleName.includes('.')) {
                        const parts = stmt.resolvedModuleName.split('.');
                        fileScope.add(parts[parts.length - 1]);
                    } else {
                        fileScope.add(stmt.resolvedModuleName);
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
                        if (stmt.isExclusive) {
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
        // Build lexical scope for Unit
        const fileSymbolSet = this.fileScopes.get(unit._sourceFile) || new Set();
        
        const unitSymbolSet = new Set();
        const unitTypesMap = new Map();
        // Add `this` ONLY to the unit scope, not the file scope!
        unitSymbolSet.add('this');
        unitTypesMap.set('this', unit.name);

        if (unit.genericParams) {
            for (const p of unit.genericParams) {
                unitSymbolSet.add(p);
                unitTypesMap.set(p, 'auto');
            }
        }

        for (const node of unit.body) {
            if (node.type === 'VariableDeclaration' || node.type === 'InletDeclaration' || node.type === 'OutletDeclaration' || node.type === 'MethodDeclaration') {
                if (unitSymbolSet.has(node.name)) {
                    this.error(`Redeclaration of symbol '${node.name}' in unit '${unit.name}'`, node, { sourceFile: unit._sourceFile });
                }
                unitSymbolSet.add(node.name);
                if (node.type === 'MethodDeclaration') {
                    unitTypesMap.set(node.name, 'function');
                } else {
                    unitTypesMap.set(node.name, node.varType || 'auto');
                }
            }
        }

        const rootLexicalScope = { symbols: fileSymbolSet, types: new Map(), parent: null };
        const unitLexicalScope = { symbols: unitSymbolSet, types: unitTypesMap, parent: rootLexicalScope };

        const checkCtx = {
            unitName: unit.name,
            threads: threads,
            currentThread: null,
            currentScope: null,
            lexicalScope: unitLexicalScope,
            sourceFile: unit._sourceFile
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

    checkNode(node, ctx) {
        if (!node) return;

        if (node.type === 'BehaviorDeclaration') {
            if (node.behaviorType === 'parallel') {
                for (const stmt of node.body) {
                    if (stmt.type === 'NamedBlockDeclaration') {
                        // Thread scope
                        const threadLexicalScope = { symbols: new Set(), types: new Map(), parent: ctx.lexicalScope };
                        const nextCtx = { ...ctx, currentThread: stmt.name, currentScope: ctx.threads.get(stmt.name), lexicalScope: threadLexicalScope };
                        this.checkNodeBlock(stmt.body, nextCtx);
                    } else {
                        this.checkNode(stmt, ctx);
                    }
                }
            } else {
                const hasNamedBlocks = node.body.some(s => s.type === 'NamedBlockDeclaration');
                if (hasNamedBlocks) {
                    const nextCtx = { ...ctx, currentThread: ctx.unitName, currentScope: ctx.threads.get(ctx.unitName) };
                    this.checkNodeBlock(node.body, nextCtx);
                } else {
                    this.checkNodeBlock(node.body, ctx);
                }
            }
        } else if (node.type === 'NamedBlockDeclaration') {
            const stateLexicalScope = { symbols: new Set(), types: new Map(), parent: ctx.lexicalScope };
            const nextCtx = { ...ctx, currentScope: ctx.currentScope.children.get(node.name), lexicalScope: stateLexicalScope };
            this.checkNodeBlock(node.body, nextCtx);
        } else if (node.type === 'GotoStatement') {
            this.resolveGoto(node, ctx);
        } else if (node.type === 'MethodDeclaration' || node.type === 'ConstructorDeclaration') {
            const methodLexicalScope = { symbols: new Set(), types: new Map(), parent: ctx.lexicalScope };
            for (const p of node.parameters || []) {
                if (p.varType && p.varType !== 'auto') {
                    if (!this.isValidType(p.varType, ctx)) {
                        this.error(`Type '${p.varType}' is not defined`, p, ctx);
                    }
                }
                methodLexicalScope.symbols.add(p.name);
                methodLexicalScope.types.set(p.name, p.varType || 'auto');
            }
            if (node.returnType && node.returnType !== 'void' && node.returnType !== 'auto') {
                if (!this.isValidType(node.returnType, ctx)) {
                    this.error(`Type '${node.returnType}' is not defined`, node, ctx);
                }
            }
            const nextCtx = { ...ctx, lexicalScope: methodLexicalScope, currentMethod: node };
            this.checkNodeBlock(node.body, nextCtx);
        } else if (node.type === 'LoopStatement') {
            const loopLexicalScope = { symbols: new Set(), types: new Map(), parent: ctx.lexicalScope };
            const nextCtx = { ...ctx, lexicalScope: loopLexicalScope };
            this.checkNodeBlock(node.body, nextCtx);
        } else if (node.type === 'WhileStatement') {
            this.checkNode(node.test, ctx);
            const blockLexicalScope = { symbols: new Set(), types: new Map(), parent: ctx.lexicalScope };
            this.checkNodeBlock(node.body, { ...ctx, lexicalScope: blockLexicalScope });
        } else if (node.type === 'ForInStatement') {
            this.checkNode(node.iterable, ctx);
            const forInLexicalScope = { symbols: new Set([node.id]), types: new Map([[node.id, 'auto']]), parent: ctx.lexicalScope };
            this.checkNodeBlock(node.body, { ...ctx, lexicalScope: forInLexicalScope });
        } else if (node.type === 'InletDeclaration' || node.type === 'OutletDeclaration') {
            if (node.varType && node.varType !== 'auto') {
                if (!this.isValidType(node.varType, ctx)) {
                    this.error(`Type '${node.varType}' is not defined`, node, ctx);
                }
            }
            if (node.value) this.checkNode(node.value, ctx);
        } else if (node.type === 'ConnectionStatement') {
            this.checkNode(node.left, ctx);
            this.checkNode(node.right, ctx);
        } else if (node.type === 'OnUpdateStatement') {
            this.checkNode(node.object, ctx);
            const symbols = new Set(ctx.lexicalScope.symbols);
            const types = new Map();
            if (node.parameter) {
                symbols.add(node.parameter.name);
                types.set(node.parameter.name, node.parameter.varType || 'auto');
            }
            const blockLexicalScope = { symbols: symbols, types: types, parent: ctx.lexicalScope };
            this.checkNodeBlock(node.body, { ...ctx, lexicalScope: blockLexicalScope });
        } else if (node.type === 'IfStatement') {
            this.checkNode(node.test, ctx);
            const blockLexicalScope = { symbols: new Set(), types: new Map(), parent: ctx.lexicalScope };
            this.checkNodeBlock(node.consequent, { ...ctx, lexicalScope: blockLexicalScope });
            if (node.alternate) {
                const altLexicalScope = { symbols: new Set(), types: new Map(), parent: ctx.lexicalScope };
                this.checkNodeBlock(node.alternate, { ...ctx, lexicalScope: altLexicalScope });
            }
        } else if (node.type === 'VariableDeclaration') {
            if (node.varType && node.varType !== 'auto') {
                if (!this.isValidType(node.varType, ctx)) {
                    this.error(`Type '${node.varType}' is not defined`, node, ctx);
                }
            }

            // Only check for redeclaration if we are NOT at the unit level (already checked in analyzeUnit)
            if (ctx.unitName && ctx.lexicalScope.parent && ctx.lexicalScope.parent.parent === null) {
                // We are in a method/behavior block
            }

            // If we are in a block (not directly in the unit body pass), check for redeclaration in the SAME scope
            if (ctx.lexicalScope.symbols.has(node.name)) {
                const isUnitScope = ctx.unitName && ctx.lexicalScope.parent && ctx.lexicalScope.parent.parent === null;
                if (!isUnitScope) {
                    this.error(`Redeclaration of symbol '${node.name}'`, node, ctx);
                }
            }
            let valueType = null;
            if (node.value) valueType = this.checkNode(node.value, ctx);
            
            // Basic type check if not auto
            if (node.varType !== 'auto' && valueType && node.varType !== valueType) {
                const basicTypes = ['int32', 'float32', 'string', 'bool'];
                if (basicTypes.includes(node.varType) && basicTypes.includes(valueType)) {
                     this.error(`Type mismatch: cannot assign '${valueType}' to '${node.varType}'`, node, ctx);
                }
            }
            
            ctx.lexicalScope.symbols.add(node.name);
            if (!ctx.lexicalScope.types) ctx.lexicalScope.types = new Map();
            ctx.lexicalScope.types.set(node.name, node.varType === 'auto' ? (valueType || 'auto') : node.varType);
        } else if (node.type === 'DestructuringDeclaration') {
            if (node.value) this.checkNode(node.value, ctx);
            for (const name of node.names) {
                ctx.lexicalScope.symbols.add(name);
                if (!ctx.lexicalScope.types) ctx.lexicalScope.types = new Map();
                ctx.lexicalScope.types.set(name, 'auto');
            }
        } else if (node.type === 'Assignment') {
            if (node.value) this.checkNode(node.value, ctx);
            if (node.target.type === 'Identifier') {
                if (!this.isSymbolDefined(node.target.name, ctx.lexicalScope)) {
                    this.error(`Symbol '${node.target.name}' is not defined`, node, ctx);
                }
            } else {
                this.checkNode(node.target, ctx);
            }
        } else if (node.type === 'Identifier') {
            if (!this.isSymbolDefined(node.name, ctx.lexicalScope)) {
                this.error(`Symbol '${node.name}' is not defined`, node, ctx);
            }
            return this.resolveType(node, ctx);
        } else if (node.type === "IndexAccess") {
            this.checkNode(node.object, ctx);
            this.checkNode(node.index, ctx);
        } else if (node.type === "UpdateExpression") {
            this.checkNode(node.argument, ctx);
        } else if (node.type === 'MemberAccess') {
            const objType = this.checkNode(node.object, ctx);
            if (objType && typeof objType === 'string' && objType.startsWith('Future<')) {
                if (node.member === 'get') {
                    this.error(`Cannot call '.get()' on a Future. Use the '.=' operator for synchronous wait or 'await' for asynchronous wait.`, node, ctx);
                }
            }

            const resolvedObjType = this.resolveType(node.object, ctx);
            if (resolvedObjType) {
                let memberExists = false;
                
                // 1. Is it a system module?
                const mod = ModuleRegistry.getModule(resolvedObjType);
                if (mod) {
                    if (mod.symbols[node.member] !== undefined || (mod.namespacePrefixes && mod.namespacePrefixes.includes(`${mod.name}.${node.member}`))) {
                        memberExists = true;
                    }
                }
                
                // 2. Is it a user struct?
                else if (this.structs.has(resolvedObjType)) {
                    const structDecl = this.structs.get(resolvedObjType);
                    const props = structDecl.members || structDecl.properties || [];
                    if (props.some(m => m.name === node.member)) {
                        memberExists = true;
                    }
                }
                
                // 3. Is it a user unit?
                else if (this.units.has(resolvedObjType)) {
                    if (this.findUnitMember(resolvedObjType, node.member) || node.member === 'kill') {
                        memberExists = true;
                    }
                }
                
                // 4. Is it a system struct or unit?
                else {
                    let typeName = resolvedObjType;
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
                        if (sym && (sym.type === 'Struct' || sym.type === 'Unit')) {
                            const snake = node.member.replace(/([A-Z])/g, "_$1").toLowerCase();
                            const camel = node.member.replace(/_([a-z])/g, (g) => g[1].toUpperCase());
                            
                            const hasProp = (sym.properties && (sym.properties[node.member] !== undefined || sym.properties[snake] !== undefined || sym.properties[camel] !== undefined));
                            const hasMethod = (sym.methods && (sym.methods[node.member] !== undefined || sym.methods[snake] !== undefined || sym.methods[camel] !== undefined));
                            const hasInlet = (sym.inlets && (sym.inlets[node.member] !== undefined || sym.inlets[snake] !== undefined || sym.inlets[camel] !== undefined));
                            const hasOutlet = (sym.outlets && (sym.outlets[node.member] !== undefined || sym.outlets[snake] !== undefined || sym.outlets[camel] !== undefined));
                            
                            if (hasProp || hasMethod || hasInlet || hasOutlet) {
                                memberExists = true;
                            }
                            break;
                        }
                    }
                }
                
                if (!memberExists && resolvedObjType !== 'auto') {
                    const builtins = ['length', 'append', 'remove', 'removeAt', 'contains', 'toString', 'getType'];
                    if (resolvedObjType.startsWith('inlet ') || resolvedObjType.startsWith('outlet ')) {
                        builtins.push('onUpdate');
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
        } else if (node.type === 'BooleanLiteral') {
            return 'bool';
        } else if (node.type === 'FunctionCall') {
            const calleeType = this.checkNode(node.callee, ctx);
            for (const arg of node.args) {
                this.checkNode(arg.value, ctx);
            }
            
            // Special cases for system calls
            const calleeStr = this.getCalleeString(node.callee);
            if (calleeStr === 'IO.ReadKey') return 'Future<char>';
            if (calleeStr === 'Async.delay') return 'Future<void>';
            if (calleeStr === 'Time.GetTimestamp') return 'uint64';
            if (calleeStr === 'Log') return 'void';
            
            return this.resolveType(node, ctx);
        } else if (node.type === 'NewExpression') {
            this.checkNode(node.callee, ctx);
            for (const arg of node.args) {
                this.checkNode(arg.value, ctx);
            }
            return this.resolveType(node, ctx);
        } else if (node.type === 'AwaitExpression') {
            this.checkNode(node.expression, ctx);
            if (ctx.currentMethod) ctx.currentMethod.isAsync = true;
            return this.resolveType(node, ctx);
        } else if (node.type === 'BreakStatement' || node.type === 'ContinueStatement') {
            // Nothing to check for now
        } else if (node.type === 'UnaryExpression') {
            this.checkNode(node.argument, ctx);
        } else if (node.type === 'BinaryExpression') {
            this.checkNode(node.left, ctx);
            this.checkNode(node.right, ctx);
        } else if (node.type === 'LambdaExpression') {
            const symbols = new Set(ctx.lexicalScope.symbols);
            const types = new Map();
            for (const p of node.parameters) {
                symbols.add(p.name);
                types.set(p.name, p.varType || 'auto');
            }
            const blockLexicalScope = { symbols: symbols, types: types, parent: ctx.lexicalScope };
            this.checkNodeBlock(node.body, { ...ctx, lexicalScope: blockLexicalScope });
        } else if (node.type === 'InterpolatedStringLiteral') {
            for (const part of node.parts) {
                if (part.type === 'expression') this.checkNode(part.value, ctx);
            }
        }
    }

    checkNodeBlock(body, ctx) {
        for (const stmt of body) {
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
            const threadScope = ctx.threads.get(threadName);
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
        const path = [];
        let curr = scope;
        while (curr) {
            path.push(curr.name);
            curr = curr.parent;
        }
        return path.reverse().join('_');
    }

    analyzeForIndependence(forNode, forCtx) {
        const mutatedSymbols = new Set();
        
        const collectMutations = (node) => {
            if (!node) return;
            if (node.type === 'Assignment') {
                if (node.target.type === 'Identifier') {
                    mutatedSymbols.add(node.target.name);
                }
            } else if (node.type === 'UpdateExpression') {
                if (node.argument.type === 'Identifier') {
                    mutatedSymbols.add(node.argument.name);
                }
            }
            
            // Recurse
            for (const key in node) {
                const val = node[key];
                if (Array.isArray(val)) {
                    val.forEach(collectMutations);
                } else if (val && typeof val === 'object' && val.type) {
                    collectMutations(val);
                }
            }
        };

        forNode.body.forEach(collectMutations);
        
        // The loop iterator variable (if any) is typically in the forCtx.lexicalScope.
        for (const sym of mutatedSymbols) {
            if (!forCtx.lexicalScope.symbols.has(sym)) {
                return false; 
            }
        }
        
        return true;
    }

    getCalleeString(node) {
        if (node.type === 'Identifier') return node.name;
        if (node.type === 'MemberAccess') {
            const obj = this.getCalleeString(node.object);
            if (obj) return obj + '.' + node.member;
        }
        return null;
    }
}

export { SemanticAnalyzer };
