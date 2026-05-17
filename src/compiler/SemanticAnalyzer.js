import { SemanticError } from './errors.js';

class SemanticAnalyzer {
    constructor() {
        this.units = new Map();
        this.interfaces = new Map();
        this.structs = new Map();
        this.fileScopes = new Map();
        this.sources = new Map();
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
                const rootLexicalScope = { symbols: this.fileScopes.get(stmt._sourceFile) || new Set(), parent: null };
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
        // Add `this` ONLY to the unit scope, not the file scope!
        unitSymbolSet.add('this');

        if (unit.genericParams) {
            for (const p of unit.genericParams) {
                unitSymbolSet.add(p);
            }
        }

        for (const node of unit.body) {
            if (node.type === 'VariableDeclaration' || node.type === 'InletDeclaration' || node.type === 'OutletDeclaration' || node.type === 'MethodDeclaration') {
                if (unitSymbolSet.has(node.name)) {
                    this.error(`Redeclaration of symbol '${node.name}' in unit '${unit.name}'`, node, { sourceFile: unit._sourceFile });
                }
                unitSymbolSet.add(node.name);
            }
        }

        const rootLexicalScope = { symbols: fileSymbolSet, parent: null };
        const unitLexicalScope = { symbols: unitSymbolSet, parent: rootLexicalScope };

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
                        const threadLexicalScope = { symbols: new Set(), parent: ctx.lexicalScope };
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
            const stateLexicalScope = { symbols: new Set(), parent: ctx.lexicalScope };
            const nextCtx = { ...ctx, currentScope: ctx.currentScope.children.get(node.name), lexicalScope: stateLexicalScope };
            this.checkNodeBlock(node.body, nextCtx);
        } else if (node.type === 'GotoStatement') {
            this.resolveGoto(node, ctx);
        } else if (node.type === 'MethodDeclaration' || node.type === 'ConstructorDeclaration') {
            const methodLexicalScope = { symbols: new Set(), parent: ctx.lexicalScope };
            for (const p of node.parameters || []) {
                methodLexicalScope.symbols.add(p.name);
            }
            const nextCtx = { ...ctx, lexicalScope: methodLexicalScope, currentMethod: node };
            this.checkNodeBlock(node.body, nextCtx);
        } else if (node.type === 'LoopStatement') {
            const loopLexicalScope = { symbols: new Set(), parent: ctx.lexicalScope };
            const nextCtx = { ...ctx, lexicalScope: loopLexicalScope };
            this.checkNodeBlock(node.body, nextCtx);
        } else if (node.type === 'WhileStatement') {
            this.checkNode(node.test, ctx);
            const blockLexicalScope = { symbols: new Set(), parent: ctx.lexicalScope };
            this.checkNodeBlock(node.body, { ...ctx, lexicalScope: blockLexicalScope });
        } else if (node.type === 'ForInStatement') {
            this.checkNode(node.iterable, ctx);
            const forInLexicalScope = { symbols: new Set([node.id]), parent: ctx.lexicalScope };
            this.checkNodeBlock(node.body, { ...ctx, lexicalScope: forInLexicalScope });
        } else if (node.type === 'InletDeclaration' || node.type === 'OutletDeclaration') {
            // Symbols already added and checked in analyzeUnit
            if (node.value) this.checkNode(node.value, ctx);
        } else if (node.type === 'ConnectionStatement') {
            this.checkNode(node.left, ctx);
            this.checkNode(node.right, ctx);
        } else if (node.type === 'OnUpdateStatement') {
            this.checkNode(node.object, ctx);
            const symbols = new Set(ctx.lexicalScope.symbols);
            if (node.parameter) {
                symbols.add(node.parameter.name);
            }
            const blockLexicalScope = { symbols: symbols, parent: ctx.lexicalScope };
            this.checkNodeBlock(node.body, { ...ctx, lexicalScope: blockLexicalScope });
        } else if (node.type === 'IfStatement') {
            this.checkNode(node.test, ctx);
            const blockLexicalScope = { symbols: new Set(), parent: ctx.lexicalScope };
            this.checkNodeBlock(node.consequent, { ...ctx, lexicalScope: blockLexicalScope });
            if (node.alternate) {
                const altLexicalScope = { symbols: new Set(), parent: ctx.lexicalScope };
                this.checkNodeBlock(node.alternate, { ...ctx, lexicalScope: altLexicalScope });
            }
        } else if (node.type === 'VariableDeclaration') {
            // Only check for redeclaration if we are NOT at the unit level (already checked in analyzeUnit)
            if (ctx.unitName && ctx.lexicalScope.parent && ctx.lexicalScope.parent.parent === null) {
                // We are in a method/behavior block (parent is rootLexicalScope which contains file symbols)
                // Actually, the chain is: block -> method -> unit -> root
                // ctx.lexicalScope.symbols should NOT have the name yet if it's a new block variable.
            }

            // If we are in a block (not directly in the unit body pass), check for redeclaration in the SAME scope
            if (ctx.lexicalScope.symbols.has(node.name)) {
                // If it's a unit-level declaration being checked again, ignore it
                // We can know if it's unit level by checking if ctx.lexicalScope is the unit scope
                // But better: only throw if it's NOT a unit-level pass? 
                // Actually, analyzeUnit already checked for unit-level duplicates.
                
                // If it's the SAME scope, it's a redeclaration.
                // UNLESS it's the unit scope itself (where we pre-collected).
                const isUnitScope = ctx.unitName && ctx.lexicalScope.parent && ctx.lexicalScope.parent.parent === null;
                if (!isUnitScope) {
                    this.error(`Redeclaration of symbol '${node.name}'`, node, ctx);
                }
            }
            let valueType = null;
            if (node.value) valueType = this.checkNode(node.value, ctx);
            
            // Basic type check if not auto
            if (node.varType !== 'auto' && valueType && node.varType !== valueType) {
                // Handle basic types for now
                const basicTypes = ['int32', 'float32', 'string', 'bool'];
                if (basicTypes.includes(node.varType) && basicTypes.includes(valueType)) {
                     this.error(`Type mismatch: cannot assign '${valueType}' to '${node.varType}'`, node, ctx);
                }
            }
            
            ctx.lexicalScope.symbols.add(node.name);
        } else if (node.type === 'DestructuringDeclaration') {
            if (node.value) this.checkNode(node.value, ctx);
            for (const name of node.names) {
                ctx.lexicalScope.symbols.add(name);
            }
        } else if (node.type === 'Assignment') {
            if (node.value) this.checkNode(node.value, ctx);
            if (node.target.type === 'Identifier') {
                // If assigning to undeclared, it becomes declared in current scope
                if (!this.isSymbolDefined(node.target.name, ctx.lexicalScope)) {
                    ctx.lexicalScope.symbols.add(node.target.name);
                }
            } else {
                this.checkNode(node.target, ctx);
            }
        } else if (node.type === 'Identifier') {
            if (!this.isSymbolDefined(node.name, ctx.lexicalScope)) {
                this.error(`Symbol '${node.name}' is not defined`, node, ctx);
            }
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
            return null;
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
            
            return calleeType;
        } else if (node.type === 'NewExpression') {
            this.checkNode(node.callee, ctx);
            for (const arg of node.args) {
                this.checkNode(arg.value, ctx);
            }
        } else if (node.type === 'AwaitExpression') {
            this.checkNode(node.expression, ctx);
            if (ctx.currentMethod) ctx.currentMethod.isAsync = true;
        } else if (node.type === 'BreakStatement' || node.type === 'ContinueStatement') {
            // Nothing to check for now
        } else if (node.type === 'UnaryExpression') {
            this.checkNode(node.argument, ctx);
        } else if (node.type === 'BinaryExpression') {
            this.checkNode(node.left, ctx);
            this.checkNode(node.right, ctx);
        } else if (node.type === 'LambdaExpression') {
            const symbols = new Set(ctx.lexicalScope.symbols);
            for (const p of node.parameters) {
                symbols.add(p.name);
            }
            const blockLexicalScope = { symbols: symbols, parent: ctx.lexicalScope };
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
