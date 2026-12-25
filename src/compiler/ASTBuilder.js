import antlr4 from 'antlr4';
import HorizonLexer from '../parser/HorizonLexer.js';
import HorizonParser from '../parser/HorizonParser.js';
import HorizonParserVisitor from '../parser/HorizonParserVisitor.js';
import * as AST from './ast.js';

class ASTBuilder extends HorizonParserVisitor {

    _attachLoc(node, ctxOrToken) {
        if (!node || !ctxOrToken) return node;
        if (typeof node !== 'object' || Array.isArray(node)) return node;

        let line, column;
        if (ctxOrToken.start && typeof ctxOrToken.start.line === 'number') {
            line = ctxOrToken.start.line;
            column = ctxOrToken.start.column;
        } else if (ctxOrToken.symbol) {
            line = ctxOrToken.symbol.line;
            column = ctxOrToken.symbol.column;
        } else if (ctxOrToken.line != null) {
            line = ctxOrToken.line;
            column = ctxOrToken.column;
        }

        if (line != null) {
            node.line = line;
            node.column = column;
        }
        return node;
    }

    visit(ctx) {
        if (!ctx) return null;
        const node = super.visit(ctx);
        return this._attachLoc(node, ctx);
    }

    visitProgram(ctx) {
        const metadata = ctx.metaBlock() ? this.visit(ctx.metaBlock()) : null;
        const rawStmts = ctx.statement() ? ctx.statement().map(stmt => this.visit(stmt)).filter(Boolean) : [];
        const { body, catchClauses } = this._foldCatchClauses(rawStmts, true);
        this._desugarInlineSignals(body);
        this._normalizeFixedArrayTypes(body);
        return AST.Program(body, metadata, catchClauses);
    }

    /**
     * Fixed-size array types are written `[T; N]` (nested: `[[T; 4]; 8]`).
     * To stay compatible with every list-aware consumer, the type string is
     * rewritten to the plain list form (`[T]`, `[[T]]`) and the declared sizes are
     * recorded outermost-first on the owning node as `<key>FixedDims`
     * (e.g. `node.varTypeFixedDims = [8, 4]`). Absent => ordinary dynamic list.
     */
    _normalizeFixedArrayTypes(node) {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) {
            for (const n of node) this._normalizeFixedArrayTypes(n);
            return;
        }
        for (const key of Object.keys(node)) {
            const v = node[key];
            if ((key === 'varType' || key === 'returnType') && typeof v === 'string' && v.includes(';')) {
                const { type, dims } = ASTBuilder._peelFixedArray(v);
                if (dims.length > 0) {
                    node[key] = type;
                    node[`${key}FixedDims`] = dims;
                }
            } else if (v && typeof v === 'object') {
                this._normalizeFixedArrayTypes(v);
            }
        }
    }

    static _peelFixedArray(t) {
        const m = /^\[(.*);\s*(\d+)\]$/.exec(t);
        if (!m) return { type: t, dims: [] };
        const inner = ASTBuilder._peelFixedArray(m[1].trim());
        return { type: `[${inner.type}]`, dims: [parseInt(m[2], 10), ...inner.dims] };
    }

    _desugarInlineSignals(stmts) {
        const SIGNAL_UNITS = new Set(['RisingEdge', 'FallingEdge', 'DoOnce', 'Debounce']);
        let sigCounter = 0;

        const transformNode = (node, ownerBody, useThis, stateResets) => {
            if (!node || typeof node !== 'object') return node;
            if (Array.isArray(node)) {
                for (let i = 0; i < node.length; i++) {
                    node[i] = transformNode(node[i], ownerBody, useThis, stateResets);
                }
                return node;
            }

            if (node.type === 'UnitDeclaration' || node.type === 'ClassDeclaration') {
                const injectedFields = [];
                if (Array.isArray(node.body)) {
                    for (let i = 0; i < node.body.length; i++) {
                        node.body[i] = transformNode(node.body[i], injectedFields, true, null);
                    }
                    if (injectedFields.length > 0) {
                        node.body.unshift(...injectedFields);
                    }
                }
                return node;
            }

            if (node.type === 'StateDeclaration') {
                const localResets = [];
                if (Array.isArray(node.body)) {
                    for (let i = 0; i < node.body.length; i++) {
                        node.body[i] = transformNode(node.body[i], ownerBody, useThis, localResets);
                    }
                    if (localResets.length > 0) {
                        node.body.unshift(...localResets);
                    }
                }
                return node;
            }

            // Explicit declaration: `onSkip: RisingEdge = RisingEdge()` -> `new RisingEdge()`
            if (node.type === 'VariableDeclaration' && SIGNAL_UNITS.has(node.varType) &&
                node.value && node.value.type === 'FunctionCall' &&
                node.value.callee?.type === 'Identifier' && node.value.callee.name === node.varType) {
                node.value = AST.NewExpression(node.varType, node.value.args || []);
                return node;
            }

            // Inline call-site signal: `RisingEdge(btn)`, `FallingEdge(btn)`, `DoOnce(cond)`, `DoOnce()`, `Debounce(btn, dt, sec?)`
            if (node.type === 'FunctionCall' && node.callee?.type === 'Identifier' && SIGNAL_UNITS.has(node.callee.name)) {
                const sigType = node.callee.name;
                const rawArgs = (node.args || []).map(a => transformNode(a, ownerBody, useThis, stateResets));
                const fieldName = `__sig_${++sigCounter}`;

                let ctorArgs = [];
                let testArgs = rawArgs;
                if (sigType === 'DoOnce' && rawArgs.length === 0) {
                    testArgs = [AST.BooleanLiteral(true)];
                } else if (sigType === 'Debounce' && rawArgs.length >= 3) {
                    ctorArgs = [rawArgs[2]];
                    testArgs = [rawArgs[0], rawArgs[1]];
                }

                const fieldDecl = AST.VariableDeclaration(
                    fieldName,
                    sigType,
                    AST.NewExpression(sigType, ctorArgs),
                    true,
                    false,
                    'private'
                );
                if (ownerBody) ownerBody.push(fieldDecl);

                const targetObj = useThis
                    ? AST.MemberAccess(AST.Identifier('this'), fieldName)
                    : AST.Identifier(fieldName);

                if (stateResets) {
                    stateResets.push(
                        AST.FunctionCall(AST.MemberAccess(targetObj, 'reset'), [])
                    );
                }

                const replacement = AST.FunctionCall(AST.MemberAccess(targetObj, 'test'), testArgs);
                replacement.line = node.line;
                replacement.column = node.column;
                return replacement;
            }

            // Recurse into child AST properties
            for (const key of Object.keys(node)) {
                if (key === 'type' || key === 'line' || key === 'column' || key === 'name' || key === 'varType' || key === 'operator') continue;
                const val = node[key];
                if (val && typeof val === 'object') {
                    node[key] = transformNode(val, ownerBody, useThis, stateResets);
                }
            }
            return node;
        };

        const topInjected = [];
        for (let i = 0; i < stmts.length; i++) {
            stmts[i] = transformNode(stmts[i], topInjected, false, null);
        }
        if (topInjected.length > 0) {
            // Insert right after any leading ImportDeclaration statements
            let insertIdx = 0;
            while (insertIdx < stmts.length && (stmts[insertIdx].type === 'ImportDeclaration' || stmts[insertIdx].type === 'ModuleDeclaration')) {
                insertIdx++;
            }
            stmts.splice(insertIdx, 0, ...topInjected);
        }
    }

    visitMetaBlock(ctx) {
        const entries = {};
        for (const item of ctx.metaItem()) {
            const { key, value } = this.visit(item);
            entries[key] = value;
        }
        return AST.MetaDeclaration(entries);
    }

    visitMetaItem(ctx) {
        const key = ctx.IDENT().getText();
        const value = this.visit(ctx.expression());
        return { key, value };
    }

    visitDecorator(ctx) {
        const name = ctx.decoratorName ? ctx.decoratorName().getText() : ctx.IDENT().getText();
        const affinity = ctx.affinitySpec?.() ? this.visit(ctx.affinitySpec()) : null;
        return {
            name,
            affinity,
            args: ctx.argumentList() ? this.visit(ctx.argumentList()) : []
        };
    }

    // ─── Statements ─────────────────────────────────────────────────────

    visitStmtDeclaration(ctx) { return this.visit(ctx.declaration()); }
    visitStmtAssignment(ctx) { return this.visit(ctx.assignment()); }
    visitStmtModuleDecl(ctx) { return this.visit(ctx.moduleDecl()); }
    visitStmtImport(ctx) { return this.visit(ctx.importStmt()); }
    visitStmtFnDecl(ctx) { return this.visit(ctx.fnDecl()); }
    visitStmtStructDecl(ctx) { return this.visit(ctx.structDecl()); }
    visitStmtClassDecl(ctx) { return this.visit(ctx.classDecl()); }
    visitStmtUnitDecl(ctx) { return this.visit(ctx.unitDecl()); }
    visitStmtInterfaceDecl(ctx) { return this.visit(ctx.interfaceDecl()); }
    visitStmtDo(ctx) { return this.visit(ctx.doStmt()); }
    visitStmtDecoratedBlock(ctx) {
        const decorators = ctx.decorator().map(d => this.visit(d));
        const body = ctx.statement() ? ctx.statement().map(s => this.visit(s)).filter(Boolean) : [];
        return this._attachLoc({ type: 'DecoratedBlockStatement', decorators, body }, ctx);
    }
    visitStmtDefer(ctx) { return this.visit(ctx.deferStmt()); }
    visitStmtThrow(ctx) { return this.visit(ctx.throwStmt()); }
    visitStmtCatch(ctx) { return this.visit(ctx.catchClause()); }
    visitStmtSuper(ctx) { return this.visit(ctx.superCallStmt()); }
    visitStmtReturn(ctx) { return this.visit(ctx.returnStmt()); }
    visitStmtGoto(ctx) { return AST.GotoStatement(ctx.qualifiedName().getText()); }
    visitStmtGuard(ctx) {
        const cond = this.visit(ctx.cond);
        const thenStmt = this.visit(ctx.thenStmt);
        const elseStmt = ctx.elseStmt ? this.visit(ctx.elseStmt) : null;
        if (!elseStmt && thenStmt && thenStmt.type === 'GotoStatement') {
            return AST.GuardGotoStatement(cond, thenStmt.target);
        }
        return AST.IfStatement(cond, [thenStmt], elseStmt ? [elseStmt] : []);
    }
    visitStmtLoop(ctx) { return this.visit(ctx.loopStmt()); }
    visitStmtWhile(ctx) { return this.visit(ctx.whileStmt()); }
    visitStmtFor(ctx) { return this.visit(ctx.forStmt()); }
    visitStmtIf(ctx) { return this.visit(ctx.ifStmt()); }
    visitStmtMatch(ctx) {
        const node = this.visit(ctx.matchExpr());
        node.isStatement = true;
        return node;
    }
    visitMatchExprNode(ctx) {
        const node = this.visit(ctx.matchExpr());
        node.isStatement = false;
        return node;
    }
    visitMatchExpr(ctx) {
        const scrutinee = this.visit(ctx.expression());
        const arms = (ctx.matchArm() || []).map(a => this.visit(a));
        return this._attachLoc({
            type: 'MatchExpression',
            isStatement: false,
            scrutinee,
            arms
        }, ctx);
    }
    visitMatchArm(ctx) {
        const patterns = this.visit(ctx.matchPattern());
        const guard = ctx.guard ? this.visit(ctx.guard) : null;
        let body = [];
        let isBlock = false;
        if (ctx.armStmt) {
            const s = this.visit(ctx.armStmt);
            if (s) body = [s];
        } else {
            isBlock = true;
            body = (ctx.statement() || []).map(s => this.visit(s)).filter(Boolean);
        }
        return this._attachLoc({
            type: 'MatchArm',
            patterns,
            guard,
            body,
            isBlock
        }, ctx);
    }
    visitMatchPattern(ctx) {
        return (ctx.matchAtom() || []).map(a => this.visit(a));
    }
    visitMatchTypePattern(ctx) {
        return this._attachLoc({
            kind: 'type',
            name: ctx.IDENT().getText(),
            targetType: this.visit(ctx.type())
        }, ctx);
    }
    visitMatchRangePattern(ctx) {
        return this._attachLoc({
            kind: 'range',
            start: this.visit(ctx.start),
            end: this.visit(ctx.end),
            inclusive: ctx.RANGE_INCL() != null
        }, ctx);
    }
    visitMatchLiteralPattern(ctx) {
        return this._attachLoc({
            kind: 'literal',
            value: this.visit(ctx.matchLit())
        }, ctx);
    }
    visitMatchIdentPattern(ctx) {
        const name = ctx.IDENT().getText();
        if (name === '_') {
            return this._attachLoc({ kind: 'wildcard' }, ctx);
        }
        return this._attachLoc({ kind: 'binding', name }, ctx);
    }
    visitMatchLit(ctx) {
        const neg = ctx.MINUS() != null;
        if (ctx.INTEGER_LIT()) {
            const v = parseInt(ctx.INTEGER_LIT().getText(), 10);
            return this._attachLoc(AST.IntegerLiteral(neg ? -v : v), ctx);
        }
        if (ctx.FLOAT_LIT()) {
            const v = parseFloat(ctx.FLOAT_LIT().getText());
            return this._attachLoc(AST.FloatLiteral(neg ? -v : v), ctx);
        }
        if (ctx.HEX_LIT()) {
            return this._attachLoc(AST.IntegerLiteral(parseInt(ctx.HEX_LIT().getText(), 16)), ctx);
        }
        if (ctx.STRING_LIT()) {
            const raw = ctx.STRING_LIT().getText();
            return this._attachLoc(AST.StringLiteral(this._unescapeString(raw.slice(1, -1))), ctx);
        }
        if (ctx.CHAR_LIT()) {
            const raw = ctx.CHAR_LIT().getText();
            return this._attachLoc(AST.StringLiteral(raw.slice(1, -1)), ctx);
        }
        if (ctx.TRUE()) return this._attachLoc(AST.BooleanLiteral(true), ctx);
        if (ctx.FALSE()) return this._attachLoc(AST.BooleanLiteral(false), ctx);
        if (ctx.NULL_LIT()) return this._attachLoc(AST.NullLiteral(), ctx);
        return this._attachLoc(AST.IntegerLiteral(0), ctx);
    }
    visitStmtBreak() { return AST.BreakStatement(); }
    visitStmtContinue() { return AST.ContinueStatement(); }

    visitPipePort(ctx) {
        return {
            name: ctx.IDENT().getText(),
            index: ctx.expression() ? this.visit(ctx.expression()) : null
        };
    }

    visitPipeNode(ctx) {
        return {
            expr: this.visit(ctx.expression()),
            exitPort: ctx.pipePort() ? this.visit(ctx.pipePort()) : null,
            ctx
        };
    }

    visitStmtConnection(ctx) {
        const nodes = ctx.pipeNode().map(p => this.visit(p));
        const ops = [];
        for (const child of (ctx.children || [])) {
            const sym = child.symbol;
            if (sym && (sym.type === HorizonLexer.ARROW_LEFT || sym.type === HorizonLexer.ARROW_RIGHT)) {
                ops.push(sym.type === HorizonLexer.ARROW_LEFT ? '<-' : '->');
            }
        }
        const buildConn = (i) => {
            const op = ops[i];
            const leftNode = nodes[i];
            const rightNode = nodes[i + 1];
            const conn = AST.ConnectionStatement(leftNode.expr, op, rightNode.expr);
            if (leftNode.exitPort) conn.leftExitPort = leftNode.exitPort;
            if (rightNode.exitPort && op === '<-') conn.rightExitPort = rightNode.exitPort;
            if (i > 0) conn.fromChain = true;
            return this._attachLoc(conn, leftNode.ctx);
        };
        if (ops.length === 1) {
            return buildConn(0);
        }
        return {
            type: 'ConnectionChain',
            connections: ops.map((_, i) => buildConn(i))
        };
    }

    visitStmtNotify(ctx) {
        const obj = this.visit(ctx.expression());
        const method = ctx.IDENT().getText();
        const args = ctx.argumentList() ? this.visit(ctx.argumentList()) : [];
        return AST.NotifyStatement(obj, method, args);
    }

    visitStmtBroadcast(ctx) {
        const unitName = ctx.IDENT(0).getText();
        const method = ctx.IDENT(1).getText();
        const args = ctx.argumentList() ? this.visit(ctx.argumentList()) : [];
        return AST.BroadcastStatement(unitName, method, args);
    }

    visitStmtExpression(ctx) {
        const expr = this.visit(ctx.expression());
        if (expr && expr.type === 'BinaryExpression' && (expr.operator === '&&' || expr.operator === '||')) {
            const lifted = this._liftFutureComposition(expr);
            if (lifted !== expr) {
                return AST.AwaitExpression(lifted);
            }
        }
        return expr;
    }

    // ─── Blocks, Catch, Defer, Throw, Super ─────────────────────────────

    _foldCatchClauses(stmts, isProgram = false) {
        if (!stmts || stmts.length === 0) {
            return { body: stmts || [], catchClauses: [] };
        }
        if (!stmts.some(s => s && s.type === 'CatchClause')) {
            return { body: stmts, catchClauses: [] };
        }

        const TOP_LEVEL_DECL_TYPES = new Set([
            'ImportDeclaration',
            'ModuleDeclaration',
            'FunctionDeclaration',
            'StructDeclaration',
            'ClassDeclaration',
            'UnitDeclaration',
            'InterfaceDeclaration'
        ]);
        const BEHAVIOR_DECL_TYPES = new Set([
            'EntryDeclaration',
            'ExitDeclaration',
            'StateHookDeclaration',
            'NamedBlockDeclaration'
        ]);

        const out = [];
        let execBuf = [];
        let foldedAnyMidBlock = false;
        let i = 0;

        while (i < stmts.length) {
            const s = stmts[i];
            if (!s) {
                i++;
                continue;
            }
            if ((isProgram && TOP_LEVEL_DECL_TYPES.has(s.type)) || (!isProgram && BEHAVIOR_DECL_TYPES.has(s.type))) {
                out.push(s);
                i++;
                continue;
            }
            if (s.type === 'CatchClause') {
                const catchStartIdx = i;
                const catchGroup = [];
                while (i < stmts.length && stmts[i] && stmts[i].type === 'CatchClause') {
                    catchGroup.push(stmts[i]);
                    i++;
                }
                if (i >= stmts.length && !foldedAnyMidBlock) {
                    return {
                        body: stmts.slice(0, catchStartIdx).filter(Boolean),
                        catchClauses: catchGroup
                    };
                }
                const d = AST.DoStatement(execBuf, catchGroup);
                d._fromMidBlockCatch = true;
                this._attachLoc(d, catchGroup[0] || execBuf[0]);
                out.push(d);
                execBuf = [];
                foldedAnyMidBlock = true;
                continue;
            }
            execBuf.push(s);
            i++;
        }

        if (execBuf.length > 0) {
            out.push(...execBuf);
        }
        return { body: out, catchClauses: [] };
    }

    visitCatchClause(ctx) {
        const ident = ctx.IDENT();
        const paramName = ident ? ident.getText() : null;
        const errorType = this.visit(ctx.type());
        const body = ctx.statement() ? ctx.statement().map(s => this.visit(s)).filter(Boolean) : [];
        return AST.CatchClause(paramName, errorType, body);
    }

    visitBlockWithCatch(ctx) {
        const rawStmts = ctx.statement() ? ctx.statement().map(s => this.visit(s)).filter(Boolean) : [];
        const { body, catchClauses } = this._foldCatchClauses(rawStmts, false);
        return { statements: body, catchClauses };
    }

    visitDoStmt(ctx) {
        const { statements, catchClauses } = this.visit(ctx.blockWithCatch());
        const trailing = (ctx.catchClause() || []).map(c => this.visit(c));
        return AST.DoStatement(statements, [...catchClauses, ...trailing]);
    }

    visitDeferStmt(ctx) {
        const stmts = ctx.statement();
        if (Array.isArray(stmts)) {
            return AST.DeferStatement(stmts.map(s => this.visit(s)).filter(Boolean));
        }
        return AST.DeferStatement([this.visit(stmts)].filter(Boolean));
    }

    visitThrowStmt(ctx) {
        return AST.ThrowStatement(this.visit(ctx.expression()));
    }

    visitSuperCallStmt(ctx) {
        const args = ctx.argumentList() ? this.visit(ctx.argumentList()) : [];
        return AST.SuperCallStatement(args);
    }

    // ─── Declarations & Await Wrapping ──────────────────────────────────

    _wrapAwaitValue(expr) {
        if (!expr) return expr;
        if (expr.type === 'CatchFallbackExpression') {
            return this._attachLoc(
                AST.CatchFallbackExpression(
                    AST.AwaitExpression(this._liftFutureComposition(expr.tryExpr)),
                    expr.fallbackExpr
                ),
                expr
            );
        }
        return AST.AwaitExpression(this._liftFutureComposition(expr));
    }

    visitLetDeclaration(ctx) {
        const name = ctx.IDENT().getText();
        const typeCtx = ctx.type();
        const varType = typeCtx ? this.visit(typeCtx) : 'auto';
        const isAwait = ctx.AWAIT_ASSIGN() != null;
        let value = this.visit(ctx.expression());
        if (isAwait) value = this._wrapAwaitValue(value);
        const mutable = ctx.MUT() != null;
        return AST.VariableDeclaration(name, varType, value, mutable, false);
    }

    visitConstDeclaration(ctx) {
        const name = ctx.IDENT().getText();
        const typeCtx = ctx.type();
        const varType = typeCtx ? this.visit(typeCtx) : 'auto';
        const value = this.visit(ctx.expression());
        return AST.VariableDeclaration(name, varType, value, false, true);
    }

    visitDestructuringDecl(ctx) {
        const params = ctx.destructParam().map(p => ({
            name: p.IDENT().getText(),
            varType: p.type() ? this.visit(p.type()) : 'auto'
        }));
        const names = params.map(p => p.name);
        const types = params.map(p => p.varType);
        const mutable = ctx.LET() ? (ctx.MUT() != null) : true;
        const isAwait = ctx.AWAIT_ASSIGN() != null;
        let value = this.visit(ctx.expression());
        if (isAwait) {
            value = this._wrapAwaitValue(value);
        } else {
            const lifted = this._liftFutureComposition(value);
            if (lifted !== value) value = AST.AwaitExpression(lifted);
        }
        return AST.DestructuringDeclaration(names, value, mutable, types);
    }

    visitTypedDeclaration(ctx) {
        const name = ctx.IDENT().getText();
        let varType = this.visit(ctx.type());
        if (ctx.INLET()) varType = `inlet ${varType}`;
        else if (ctx.OUTLET()) varType = `outlet ${varType}`;

        const decorators = (ctx.decorator ? ctx.decorator() : []).map(d => this.visit(d));
        const isGpu = decorators.some(d => d && d.name === 'gpu');

        const isAwait = ctx.AWAIT_ASSIGN() != null;
        let value = this.visit(ctx.expression());
        if (isAwait) value = this._wrapAwaitValue(value);
        if (isGpu && value && value.type === 'BufferAllocExpression') {
            value.isGpu = true;
        }
        const visibility = ctx.visibility() ? this.visit(ctx.visibility()) : 'public';
        const isInherit = Boolean(ctx.INHERIT());
        const node = AST.VariableDeclaration(name, varType, value, true, false, visibility);
        node.isInherit = isInherit;
        node.decorators = decorators;
        node.isGpu = isGpu;
        return node;
    }

    visitUninitializedDeclaration(ctx) {
        const name = ctx.IDENT().getText();
        let type = this.visit(ctx.type());
        if (ctx.INLET()) type = `inlet ${type}`;
        else if (ctx.OUTLET()) type = `outlet ${type}`;
        const decorators = (ctx.decorator ? ctx.decorator() : []).map(d => this.visit(d));
        const isGpu = decorators.some(d => d && d.name === 'gpu');
        const visibility = ctx.visibility() ? this.visit(ctx.visibility()) : 'public';
        const isInherit = Boolean(ctx.INHERIT());
        const node = AST.VariableDeclaration(name, type, null, true, false, visibility);
        node.isInherit = isInherit;
        node.decorators = decorators;
        node.isGpu = isGpu;
        return node;
    }

    visitReturnStmt(ctx) {
        const expr = ctx.expression();
        return AST.ReturnStatement(expr ? this.visit(expr) : null);
    }

    // ─── Functions, Structs, Classes, Units, Interfaces ─────────────────

    visitGenericParams(ctx) {
        const names = [];
        const bounds = {};
        for (const gp of (ctx.genericParam() || [])) {
            const name = gp.IDENT().getText();
            names.push(name);
            if (gp.type()) {
                bounds[name] = this.visit(gp.type());
            }
        }
        names.bounds = bounds;
        return names;
    }

    visitBaseTypeList(ctx) {
        return ctx.type().map(t => this.visit(t));
    }

    visitFnDecl(ctx) {
        const decorators = ctx.decorator() ? ctx.decorator().map(d => this.visit(d)) : [];
        const name = ctx.IDENT().getText();
        const genericParams = ctx.genericParams() ? this.visit(ctx.genericParams()) : [];
        const parameters = ctx.parameterList() ? this.visit(ctx.parameterList()) : [];
        const returnType = ctx.type() ? this.visit(ctx.type()) : 'void';
        const guard = ctx.guard ? this.visit(ctx.guard) : null;
        const { statements, catchClauses } = this.visit(ctx.blockWithCatch());
        const node = AST.FunctionDeclaration(name, parameters, returnType, statements, catchClauses, decorators, genericParams);
        if (genericParams.bounds && Object.keys(genericParams.bounds).length > 0) node.genericBounds = genericParams.bounds;
        node.guard = guard;
        if (ctx.guard) node.guardText = ctx.guard.getText();
        return node;
    }

    visitStructDecl(ctx) {
        const name = ctx.IDENT().getText();
        const genericParams = ctx.genericParams() ? this.visit(ctx.genericParams()) : [];
        const members = ctx.structMember() ? ctx.structMember().map(m => this.visit(m)) : [];
        const node = AST.StructDeclaration(name, members, genericParams);
        if (genericParams.bounds && Object.keys(genericParams.bounds).length > 0) node.genericBounds = genericParams.bounds;
        return node;
    }

    visitStructMember(ctx) {
        const name = ctx.IDENT().getText();
        const varType = this.visit(ctx.type());
        const defaultVal = ctx.expression() ? this.visit(ctx.expression()) : null;
        return AST.VariableDeclaration(name, varType, defaultVal, true, false, 'public');
    }

    visitClassDecl(ctx) {
        const name = ctx.IDENT().getText();
        const genericParams = ctx.genericParams() ? this.visit(ctx.genericParams()) : [];
        const baseTypes = ctx.baseTypeList() ? this.visit(ctx.baseTypeList()) : [];
        const bodyElements = ctx.classBodyElement() ? ctx.classBodyElement().map(e => this.visit(e)).filter(Boolean) : [];
        const node = AST.ClassDeclaration(name, bodyElements, baseTypes, genericParams);
        if (genericParams.bounds && Object.keys(genericParams.bounds).length > 0) node.genericBounds = genericParams.bounds;
        return node;
    }

    visitClassBodyElement(ctx) {
        if (ctx.methodDecl()) return this.visit(ctx.methodDecl());
        if (ctx.statement()) return this.visit(ctx.statement());
        return null;
    }

    visitUnitDecl(ctx) {
        const isSingleton = ctx.SINGLETON() != null;
        const name = ctx.IDENT().getText();
        const genericParams = ctx.genericParams() ? this.visit(ctx.genericParams()) : [];
        const baseTypes = ctx.baseTypeList() ? this.visit(ctx.baseTypeList()) : [];
        const bodyElements = ctx.unitBodyElement() ? ctx.unitBodyElement().map(e => this.visit(e)).filter(Boolean) : [];
        const node = AST.UnitDeclaration(name, bodyElements, baseTypes, genericParams, isSingleton);
        if (genericParams.bounds && Object.keys(genericParams.bounds).length > 0) node.genericBounds = genericParams.bounds;
        return node;
    }

    visitInterfaceDecl(ctx) {
        const name = ctx.IDENT().getText();
        const methods = ctx.interfaceMethodDecl().map(m => this.visit(m));
        return AST.InterfaceDeclaration(name, methods);
    }

    visitInterfaceMethodDecl(ctx) {
        const visibility = ctx.visibility() ? this.visit(ctx.visibility()) : 'public';
        const name = ctx.IDENT().getText();
        const parameters = ctx.parameterList() ? this.visit(ctx.parameterList()) : [];
        const returnType = ctx.type() ? this.visit(ctx.type()) : 'void';
        return AST.MethodDeclaration(name, parameters, returnType, [], visibility, false);
    }

    visitUnitBodyElement(ctx) {
        if (ctx.behaviorDecl()) return this.visit(ctx.behaviorDecl());
        if (ctx.methodDecl()) return this.visit(ctx.methodDecl());
        if (ctx.statement()) return this.visit(ctx.statement());
        return null;
    }

    visitStateTransitions(ctx) {
        return ctx.stateTransition() ? ctx.stateTransition().map(t => this.visit(t)) : [];
    }

    visitStateTransition(ctx) {
        return {
            type: 'StateTransition',
            condition: this.visit(ctx.condition),
            target: ctx.target.getText(),
            line: ctx.start?.line,
            col: ctx.start?.column
        };
    }

    visitStateHookDecl(ctx) {
        const parts = ctx.hookPath.getText().split('.');
        const hookName = parts.pop();
        const statePath = parts.join('.');
        const paramName = ctx.paramName ? ctx.paramName.text : null;
        const paramType = ctx.paramType ? this.visit(ctx.paramType) : 'State';
        const body = ctx.statement() ? ctx.statement().map(s => this.visit(s)).filter(Boolean) : [];
        return {
            type: 'StateHookDeclaration',
            statePath,
            hookName,
            paramName,
            paramType,
            body,
            line: ctx.start?.line,
            col: ctx.start?.column
        };
    }

    visitBehaviorDecl(ctx) {
        const type = ctx.PARALLEL() ? 'parallel' : 'exclusive';
        const rawStmts = ctx.behaviorStmt() ? ctx.behaviorStmt().map(s => this.visit(s)).filter(Boolean) : [];
        const existingCatches = ctx.catchClause() ? ctx.catchClause().map(c => this.visit(c)).filter(Boolean) : [];
        const { body, catchClauses } = this._foldCatchClauses(rawStmts, false);
        const node = AST.BehaviorDeclaration(type, body, [...catchClauses, ...existingCatches]);
        node.transitions = ctx.stateTransitions() ? this.visit(ctx.stateTransitions()) : [];
        return node;
    }

    visitBehaviorStmt(ctx) {
        if (ctx.entryDecl()) return this.visit(ctx.entryDecl());
        if (ctx.exitDecl()) return this.visit(ctx.exitDecl());
        if (ctx.stateHookDecl()) return this.visit(ctx.stateHookDecl());
        if (ctx.namedBlockDecl()) return this.visit(ctx.namedBlockDecl());
        if (ctx.statement()) return this.visit(ctx.statement());
        return null;
    }

    visitEntryDecl(ctx) {
        const stmts = ctx.statement() ? ctx.statement().map(s => this.visit(s)).filter(Boolean) : [];
        return AST.EntryDeclaration(stmts);
    }

    visitExitDecl(ctx) {
        const stmts = ctx.statement() ? ctx.statement().map(s => this.visit(s)).filter(Boolean) : [];
        return AST.ExitDeclaration(stmts);
    }

    visitNamedBlockDecl(ctx) {
        const name = ctx.IDENT().getText();
        const regionKind = ctx.PARALLEL() ? 'parallel' : (ctx.EXCLUSIVE() ? 'exclusive' : 'leaf');
        const isExclusive = ctx.EXCLUSIVE() != null;
        const rawStmts = ctx.behaviorStmt() ? ctx.behaviorStmt().map(s => this.visit(s)).filter(Boolean) : [];
        const existingCatches = ctx.catchClause() ? ctx.catchClause().map(c => this.visit(c)).filter(Boolean) : [];
        const { body, catchClauses } = this._foldCatchClauses(rawStmts, false);
        const node = AST.NamedBlockDeclaration(name, isExclusive, body, regionKind, [...catchClauses, ...existingCatches]);
        node.transitions = ctx.stateTransitions() ? this.visit(ctx.stateTransitions()) : [];
        return node;
    }

    visitMethodDecl(ctx) {
        const visibility = ctx.visibility() ? this.visit(ctx.visibility()) : 'public';
        const hasInherit = Array.isArray(ctx.INHERIT()) ? ctx.INHERIT().length > 0 : Boolean(ctx.INHERIT());
        const hasOverride = Array.isArray(ctx.OVERRIDE()) ? ctx.OVERRIDE().length > 0 : Boolean(ctx.OVERRIDE());

        const guard = ctx.guard ? this.visit(ctx.guard) : null;
        const guardText = ctx.guard ? ctx.guard.getText() : null;

        if (ctx.CONSTRUCTOR()) {
            const parameters = ctx.parameterList() ? this.visit(ctx.parameterList()) : [];
            const { statements, catchClauses } = this.visit(ctx.blockWithCatch());
            const node = AST.ConstructorDeclaration(parameters, statements, catchClauses);
            node.guard = guard;
            if (guardText) node.guardText = guardText;
            return node;
        } else {
            const name = ctx.IDENT().getText();
            const parameters = ctx.parameterList() ? this.visit(ctx.parameterList()) : [];
            const returnType = ctx.type() ? this.visit(ctx.type()) : 'void';
            let body = [];
            let catchClauses = [];
            if (ctx.ASSIGN()) {
                const expr = this.visit(ctx.bodyExpr);
                if (expr && expr.type === 'LambdaExpression') {
                    body = expr.body;
                } else {
                    body = [AST.ReturnStatement(expr)];
                }
            } else {
                const res = this.visit(ctx.blockWithCatch());
                body = res.statements;
                catchClauses = res.catchClauses;
            }
            const node = AST.MethodDeclaration(name, parameters, returnType, body, visibility, hasOverride, catchClauses);
            node.isInherit = hasInherit;
            node.guard = guard;
            if (guardText) node.guardText = guardText;
            return node;
        }
    }

    visitVisibility(ctx) {
        if (ctx.PLUS()) return 'remote';
        if (ctx.MINUS()) return 'private';
        return 'public';
    }

    // ─── Loops & Conditionals ───────────────────────────────────────────

    visitLoopStmt(ctx) {
        const stmts = ctx.statement().map(s => this.visit(s)).filter(Boolean);
        return AST.LoopStatement(stmts);
    }

    visitIfStmt(ctx) {
        const test = this.visit(ctx.expression(0));
        const consequent = [];
        const alternate = [];
        let inElse = false;
        let foundFirstRBrace = false;

        for (let i = 0; i < ctx.getChildCount(); i++) {
            const child = ctx.getChild(i);
            if (child.getText() === '}') {
                if (!foundFirstRBrace) {
                    foundFirstRBrace = true;
                    continue;
                }
            }
            if (!foundFirstRBrace) {
                if (child.ruleIndex === HorizonParser.RULE_statement) {
                    consequent.push(this.visit(child));
                }
            } else {
                if (child.getText() === 'else') {
                    inElse = true;
                    continue;
                }
                if (inElse) {
                    if (child.ruleIndex === HorizonParser.RULE_ifStmt) {
                        return AST.IfStatement(test, consequent, [this.visit(child)]);
                    } else if (child.ruleIndex === HorizonParser.RULE_statement) {
                        alternate.push(this.visit(child));
                    }
                }
            }
        }
        return AST.IfStatement(test, consequent, alternate.length > 0 ? alternate : null);
    }

    visitWhileStmt(ctx) {
        const isConcurrent = Boolean(ctx.CONCURRENT?.() || ctx.CWHILE?.());
        const test = this.visit(ctx.expression());
        const body = ctx.statement().map(s => this.visit(s)).filter(Boolean);
        return AST.WhileStatement(test, body, isConcurrent);
    }

    visitAffinitySlice(ctx) {
        return {
            kind: 'slice',
            start: ctx.sliceStart ? this.visit(ctx.sliceStart) : null,
            stop: ctx.sliceStop ? this.visit(ctx.sliceStop) : null,
            step: ctx.sliceStep ? this.visit(ctx.sliceStep) : null,
        };
    }

    visitAffinityList(ctx) {
        const elements = ctx.expression().map(e => this.visit(e));
        return { kind: 'list', elements };
    }

    _extractLoopDecoratorFlags(decorators) {
        const isDistributed = decorators.some(d => d.name === 'distributed');
        const hasGpu = decorators.some(d => d.name === 'gpu' || d.name === 'GPU');
        const hasParallel = decorators.some(d => d.name === 'parallel');
        const isParallel = hasParallel || hasGpu || isDistributed;
        let affinity = null;
        for (const d of decorators) {
            if (d.affinity) {
                affinity = d.affinity;
                break;
            }
        }
        return { isParallel, isDistributed, affinity };
    }

    visitStmtForC(ctx) {
        const decorators = ctx.decorator() ? ctx.decorator().map(d => this.visit(d)) : [];
        const { isParallel, isDistributed, affinity } = this._extractLoopDecoratorFlags(decorators);
        const isConcurrent = Boolean(ctx.CONCURRENT?.() || ctx.CFOR?.());
        let init = null, test = null, update = null;

        let semiCount = 0;
        let startIdx = 0;
        for (let i = 0; i < ctx.getChildCount(); i++) {
            if (ctx.getChild(i).getText() === '(') {
                startIdx = i + 1;
                break;
            }
        }

        for (let i = startIdx; i < ctx.getChildCount(); i++) {
            const child = ctx.getChild(i);
            const text = child.getText();
            if (text === ';') {
                semiCount++;
                continue;
            }
            if (text === ')') break;

            if (semiCount === 0) init = this.visit(child);
            else if (semiCount === 1) test = this.visit(child);
            else if (semiCount === 2) update = this.visit(child);
        }

        const body = ctx.statement().map(s => this.visit(s)).filter(Boolean);
        const node = AST.ForStatement(init, test, update, body, isParallel, decorators, isConcurrent, affinity);
        if (isDistributed) node.isDistributed = true;
        return node;
    }

    visitStmtForRange(ctx) {
        const decorators = ctx.decorator() ? ctx.decorator().map(d => this.visit(d)) : [];
        const { isParallel, isDistributed, affinity } = this._extractLoopDecoratorFlags(decorators);
        const isConcurrent = Boolean(ctx.CONCURRENT?.() || ctx.CFOR?.());
        const id = ctx.IDENT().getText();
        const varType = ctx.type() ? this.visit(ctx.type()) : 'int32';
        const start = this.visit(ctx.rangeStart);
        const end = this.visit(ctx.rangeEnd);
        const inclusive = ctx.RANGE_INCL() != null;
        const body = ctx.statement().map(s => this.visit(s)).filter(Boolean);
        const node = AST.ForRangeStatement(id, varType, start, end, inclusive, body, isParallel, decorators, isConcurrent, affinity);
        if (isDistributed) node.isDistributed = true;
        return node;
    }

    visitStmtForIn(ctx) {
        const decorators = ctx.decorator() ? ctx.decorator().map(d => this.visit(d)) : [];
        const { isParallel, isDistributed, affinity } = this._extractLoopDecoratorFlags(decorators);
        const isConcurrent = Boolean(ctx.CONCURRENT?.() || ctx.CFOR?.());
        const id = ctx.IDENT().getText();
        const varType = ctx.type() ? this.visit(ctx.type()) : null;
        const iterable = this.visit(ctx.expression());
        const body = ctx.statement().map(s => this.visit(s)).filter(Boolean);
        const node = AST.ForInStatement(id, iterable, body, isParallel, varType, decorators, isConcurrent, affinity);
        if (isDistributed) node.isDistributed = true;
        return node;
    }

    // ─── Parameters & Assignments ───────────────────────────────────────

    visitParameterList(ctx) {
        return ctx.parameter().map(p => this.visit(p));
    }

    visitParameter(ctx) {
        const decorators = (ctx.decorator ? ctx.decorator() : []).map(d => this.visit(d));
        return {
            name: ctx.IDENT().getText(),
            varType: this.visit(ctx.type()),
            defaultValue: ctx.expression() ? this.visit(ctx.expression()) : null,
            decorators,
            isGpu: decorators.some(d => d && d.name === 'gpu')
        };
    }

    visitAssignExpr(ctx) {
        const target = this.visit(ctx.expression(0));
        const operator = this.visit(ctx.assignOp());
        const value = this.visit(ctx.expression(1));
        if (operator === '.=') {
            return AST.Assignment(target, '=', this._wrapAwaitValue(value));
        }
        return AST.Assignment(target, operator, value);
    }

    visitAssignOp(ctx) {
        return ctx.getText();
    }

    // ─── Modules & Imports ──────────────────────────────────────────────

    visitModuleDeclRule(ctx) {
        return AST.ModuleDeclaration(ctx.qualifiedName().getText());
    }

    visitSimpleImport(ctx) {
        return AST.ImportDeclaration(ctx.IDENT().getText(), null);
    }

    visitDestructuredImport(ctx) {
        const moduleName = ctx.IDENT().getText();
        const imports = this.visit(ctx.importList());
        return AST.ImportDeclaration(moduleName, imports);
    }

    visitFromImport(ctx) {
        const moduleName = ctx.qualifiedName().IDENT().map(id => id.getText()).join('.');
        const imports = this.visit(ctx.importList());
        return AST.ImportDeclaration(moduleName, imports);
    }

    visitFromSimpleImport(ctx) {
        const moduleName = ctx.qualifiedName().IDENT().map(id => id.getText()).join('.');
        const imports = [{ name: ctx.IDENT().getText(), alias: null }];
        return AST.ImportDeclaration(moduleName, imports);
    }

    visitImportList(ctx) {
        return ctx.importItem().map(item => this.visit(item));
    }

    visitImportItem(ctx) {
        const idents = ctx.IDENT();
        return {
            name: idents[0].getText(),
            alias: idents.length > 1 ? idents[1].getText() : null
        };
    }

    // ─── Literals & Expressions ─────────────────────────────────────────

    visitHexLitExpr(ctx) {
        return AST.IntegerLiteral(parseInt(ctx.getText(), 16));
    }

    visitIntLitExpr(ctx) {
        return AST.IntegerLiteral(parseInt(ctx.getText(), 10));
    }

    visitFloatLitExpr(ctx) { return AST.FloatLiteral(parseFloat(ctx.getText())); }
    visitStringLitExpr(ctx) { return AST.StringLiteral(ctx.getText().slice(1, -1)); }
    visitVoidLitExpr() { return AST.VoidLiteral(); }
    visitTrueLitExpr() { return AST.BooleanLiteral(true); }
    visitFalseLitExpr() { return AST.BooleanLiteral(false); }
    visitNullLitExpr() { return AST.NullLiteral(); }
    visitCharLitExpr(ctx) {
        return AST.CharacterLiteral(ctx.getText().slice(1, -1));
    }

    visitInterpStringLitExpr(ctx) {
        const raw = ctx.getText().slice(2, -1);
        const parts = [];
        let currentText = '';

        let i = 0;
        while (i < raw.length) {
            if (raw[i] === '{' && (i === 0 || raw[i - 1] !== '\\')) {
                if (currentText) {
                    parts.push({ type: 'text', value: currentText });
                    currentText = '';
                }
                i++;
                let exprStr = '';
                let depth = 1;
                while (i < raw.length && depth > 0) {
                    if (raw[i] === '{') depth++;
                    else if (raw[i] === '}') depth--;
                    if (depth > 0) exprStr += raw[i];
                    i++;
                }

                const chars = new antlr4.InputStream(exprStr);
                const lexer = new HorizonLexer(chars);
                const tokens = new antlr4.CommonTokenStream(lexer);
                const parser = new HorizonParser(tokens);
                parser.removeErrorListeners();
                const exprTree = parser.expression();
                const exprAst = this.visit(exprTree);
                parts.push({ type: 'expression', value: exprAst });
            } else {
                currentText += raw[i];
                i++;
            }
        }
        if (currentText) {
            parts.push({ type: 'text', value: currentText });
        }

        return AST.InterpolatedStringLiteral(parts);
    }

    visitQualifiedNameExpr(ctx) { return this.visit(ctx.qualifiedName()); }

    visitQualifiedName(ctx) {
        const idents = ctx.IDENT();
        let expr = this._attachLoc(AST.Identifier(idents[0].getText()), idents[0]);
        for (let i = 1; i < idents.length; i++) {
            expr = this._attachLoc(AST.MemberAccess(expr, idents[i].getText()), idents[i]);
        }
        return expr;
    }

    visitParenExpr(ctx) { return this.visit(ctx.expression()); }

    visitListTypeMethodExpr(ctx) {
        const elemType = this.visit(ctx.type());
        const method = ctx.IDENT().getText();
        const rawArgs = ctx.argumentList() ? this.visit(ctx.argumentList()) : [];
        const args = rawArgs.map(a => a?.value ?? a);
        if (method === 'alloc') {
            // Determine nesting depth: [int32] -> 1, [[int32]] -> 2, [[[int32]]] -> 3
            let depth = 1;
            let cur = elemType;
            while (typeof cur === 'string' && cur.startsWith('[') && cur.endsWith(']')) {
                depth++;
                cur = cur.slice(1, -1);
            }
            const dims = args.slice(0, depth);
            if (dims.length === 0) dims.push(AST.IntegerLiteral(0));
            const initValue = args.length > depth ? args[depth] : null;
            return AST.ListAllocExpression(elemType, dims[0], dims, initValue);
        }
        return AST.NewExpression(`[${elemType}]`, rawArgs);
    }

    visitGenericTypeMethodExpr(ctx) {
        const typeName = ctx.IDENT(0).getText();
        const typeArgs = ctx.type().map(t => this.visit(t));
        const method = ctx.IDENT(1).getText();
        const rawArgs = ctx.argumentList() ? this.visit(ctx.argumentList()) : [];
        const args = rawArgs.map(a => a?.value ?? a);
        if (typeName === 'Buffer' && method === 'alloc') {
            const elemType = typeArgs[0] === 'byte' ? 'uint8' : (typeArgs[0] || 'uint8');
            const dims = args.length > 0 ? args : [AST.IntegerLiteral(0)];
            return AST.BufferAllocExpression(elemType, dims, null, false);
        }
        const fullType = `${typeName}<${typeArgs.join(', ')}>`;
        return AST.FunctionCall(AST.MemberAccess(AST.Identifier(fullType), method), rawArgs);
    }

    visitMemberAccessExpr(ctx) {
        const name = ctx.IDENT() ? ctx.IDENT().getText() : ctx.AS().getText();
        return AST.MemberAccess(this.visit(ctx.expression()), name);
    }

    visitRequestExpr(ctx) {
        const obj = this.visit(ctx.expression());
        const method = ctx.IDENT().getText();
        const args = ctx.argumentList() ? this.visit(ctx.argumentList()) : [];
        return AST.RequestExpression(obj, method, args);
    }

    visitUpdateExpr(ctx) {
        const target = this.visit(ctx.qualifiedName());
        const operator = ctx.INCREMENT() ? '++' : '--';
        return AST.UpdateExpression(target, operator);
    }

    visitFunctionCallExpr(ctx) {
        const callee = this.visit(ctx.expression());
        const argsCtx = ctx.argumentList();
        const args = argsCtx ? this.visit(argsCtx) : [];
        if (callee?.type === 'MemberAccess' && callee.object?.type === 'Identifier' && callee.object.name === 'Bytes' && callee.member === 'alloc') {
            const dims = args.map(a => a?.value ?? a);
            return AST.BufferAllocExpression('uint8', dims.length > 0 ? dims : [AST.IntegerLiteral(0)], null, false);
        }
        return AST.FunctionCall(callee, args);
    }

    visitGenericCallExpr(ctx) {
        const callee = this.visit(ctx.expression());
        const typeArgs = ctx.type().map(t => this.visit(t));
        const args = ctx.argumentList() ? this.visit(ctx.argumentList()) : [];
        const node = AST.FunctionCall(callee, args);
        node.typeArgs = typeArgs;
        return this._attachLoc(node, ctx);
    }

    visitSliceExpr(ctx) {
        const obj = this.visit(ctx.expression(0));
        const start = ctx.sliceStart ? this.visit(ctx.sliceStart) : null;
        const stop = ctx.sliceStop ? this.visit(ctx.sliceStop) : null;
        const step = ctx.sliceStep ? this.visit(ctx.sliceStep) : null;
        return AST.SliceExpression(obj, start, stop, step);
    }

    visitIndexArg(ctx) {
        return {
            expr: this.visit(ctx.expression()),
            wrap: Boolean(ctx.PERCENT())
        };
    }

    visitIndexAccessExpr(ctx) {
        const object = this.visit(ctx.expression());
        const args = ctx.indexArg().map(a => this.visit(a));
        return args.reduce(
            (acc, a) => this._attachLoc(AST.IndexAccess(acc, a.expr, a.wrap, null), ctx),
            object
        );
    }

    visitLambdaExpression(ctx) {
        const params = ctx.parameterList() ? this.visit(ctx.parameterList()) : [];
        const returnType = ctx.type() ? this.visit(ctx.type()) : null;
        const body = ctx.bodyExpr
            ? [AST.ReturnStatement(this.visit(ctx.bodyExpr))]
            : ctx.statement().map(s => this.visit(s)).filter(Boolean);
        return AST.LambdaExpression(params, body, returnType);
    }

    visitUntypedLambdaExpression(ctx) {
        const params = ctx.IDENT().map(id => ({ name: id.getText(), varType: 'auto', defaultValue: null }));
        const body = ctx.bodyExpr
            ? [AST.ReturnStatement(this.visit(ctx.bodyExpr))]
            : ctx.statement().map(s => this.visit(s)).filter(Boolean);
        return AST.LambdaExpression(params, body);
    }

    visitSingleParamArrowLambda(ctx) {
        const params = [{ name: ctx.IDENT().getText(), varType: 'auto', defaultValue: null }];
        const body = [AST.ReturnStatement(this.visit(ctx.bodyExpr))];
        return AST.LambdaExpression(params, body);
    }

    visitNewExpr(ctx) {
        const type = this.visit(ctx.type());
        const argsCtx = ctx.argumentList();
        const args = argsCtx ? this.visit(argsCtx) : [];
        return AST.NewExpression(type, args);
    }

    visitMoveExpr(ctx) {
        return AST.MoveExpression(this.visit(ctx.expression()));
    }

    visitArgumentList(ctx) {
        return ctx.argument().map(arg => this.visit(arg));
    }

    visitArgument(ctx) {
        const argNameCtx = ctx.argumentName();
        const expr = this.visit(ctx.expression());
        if (argNameCtx) {
            return { name: argNameCtx.getText(), value: expr };
        }
        return { name: null, value: expr };
    }

    _liftFutureComposition(expr) {
        if (!expr) return expr;

        if (expr.type === 'BinaryExpression' && expr.operator === '&&') {
            const operands = this._flattenBinary('&&', expr).map(o => this._unwrapAwait(o));
            return AST.AsyncJoinExpression(operands.map(o => this._liftFutureComposition(o)));
        }

        if (expr.type === 'BinaryExpression' && expr.operator === '||') {
            const operands = this._flattenBinary('||', expr).map(o => this._unwrapAwait(o));
            return AST.AsyncRaceExpression(operands.map(o => this._liftFutureComposition(o)));
        }

        return expr;
    }

    _unwrapAwait(node) {
        if (node && node.type === 'AwaitExpression') return node.expression;
        return node;
    }

    _flattenBinary(op, expr) {
        if (expr.type === 'BinaryExpression' && expr.operator === op) {
            return [...this._flattenBinary(op, expr.left), expr.right];
        }
        return [expr];
    }

    visitAwaitExpr(ctx) {
        const inner = this.visit(ctx.expression());
        return this._wrapAwaitValue(inner);
    }

    visitAwaitAssignExpr(ctx) {
        const inner = this.visit(ctx.expression());
        return this._wrapAwaitValue(inner);
    }

    visitAwaitParallelExpr(ctx) {
        const expressions = ctx.expression().map(e => this.visit(e));
        return AST.AwaitParallelExpression(expressions);
    }

    visitAsyncBlockExpr(ctx) {
        const stmts = (ctx.statement() || []).map(s => this.visit(s)).filter(Boolean);
        return this._attachLoc(AST.AsyncBlockExpression(stmts), ctx);
    }

    visitListLiteral(ctx) {
        const elements = ctx.expression().map(e => this.visit(e));
        return AST.ListLiteral(elements);
    }

    visitBraceNamedAssignItem(ctx) {
        return { kind: 'named', name: ctx.IDENT().getText(), value: this.visit(ctx.expression()) };
    }

    visitBraceColonItem(ctx) {
        return { kind: 'colon', key: this.visit(ctx.expression(0)), value: this.visit(ctx.expression(1)) };
    }

    visitBracePositionalItem(ctx) {
        return { kind: 'positional', value: this.visit(ctx.expression()) };
    }

    visitBraceLiteral(ctx) {
        const rawItems = (ctx.braceItem() || []).map(it => this.visit(it));
        if (rawItems.length === 0) {
            return AST.DictLiteral([]);
        }
        if (rawItems.every(it => it.kind === 'colon')) {
            return AST.DictLiteral(rawItems.map(it => ({ key: it.key, value: it.value })));
        }
        const items = rawItems.map(it => {
            if (it.kind === 'named') {
                return { kind: 'named', name: it.name, value: it.value };
            }
            if (it.kind === 'colon' && it.key && it.key.type === 'Identifier') {
                return { kind: 'named', name: it.key.name, value: it.value };
            }
            if (it.kind === 'colon') {
                return { kind: 'colon', key: it.key, value: it.value };
            }
            return { kind: 'positional', value: it.value };
        });
        return AST.AggregateLiteral(items);
    }

    visitUnaryExpr(ctx) {
        const operator = ctx.MINUS() ? '-' : '!';
        return AST.UnaryExpression(operator, this.visit(ctx.expression()));
    }

    visitMulDivExpr(ctx) {
        let operator;
        if (ctx.STAR()) operator = '*';
        else if (ctx.SLASH()) operator = '/';
        else operator = '%';
        return AST.BinaryExpression(operator, this.visit(ctx.expression(0)), this.visit(ctx.expression(1)));
    }

    visitAddSubExpr(ctx) {
        const operator = ctx.PLUS() ? '+' : '-';
        return AST.BinaryExpression(operator, this.visit(ctx.expression(0)), this.visit(ctx.expression(1)));
    }

    visitComparisonExpr(ctx) {
        let operator;
        if (ctx.LT()) operator = '<';
        else if (ctx.LTE()) operator = '<=';
        else if (ctx.GT()) operator = '>';
        else operator = '>=';
        const left = this.visit(ctx.expression(0));
        const right = this.visit(ctx.expression(1));
        // Disambiguate `callee<TypeName>(arg)` parsed as `(callee < TypeName) > (arg)` when single arg is parenthesized
        if (operator === '>' &&
            left && left.type === 'BinaryExpression' && left.operator === '<' &&
            left.right && left.right.type === 'Identifier' &&
            /^[A-Z]/.test(left.right.name) &&
            (left.left?.type === 'MemberAccess' || left.left?.type === 'Identifier') &&
            ctx.expression(1).getText().startsWith('(') && ctx.expression(1).getText().endsWith(')')) {
            const call = AST.FunctionCall(left.left, [{ name: null, value: right }]);
            call.typeArgs = [left.right.name];
            return this._attachLoc(call, ctx);
        }
        return AST.BinaryExpression(operator, left, right);
    }

    visitEqualityExpr(ctx) {
        const operator = ctx.EQ() ? '==' : '!=';
        return AST.BinaryExpression(operator, this.visit(ctx.expression(0)), this.visit(ctx.expression(1)));
    }

    visitLogicalAndExpr(ctx) {
        return AST.BinaryExpression('&&', this.visit(ctx.expression(0)), this.visit(ctx.expression(1)));
    }

    visitLogicalOrExpr(ctx) {
        return AST.BinaryExpression('||', this.visit(ctx.expression(0)), this.visit(ctx.expression(1)));
    }

    visitTernaryExpr(ctx) {
        return AST.TernaryExpression(
            this.visit(ctx.expression(0)),
            this.visit(ctx.expression(1)),
            this.visit(ctx.expression(2))
        );
    }

    visitCatchFallbackExpr(ctx) {
        return AST.CatchFallbackExpression(
            this.visit(ctx.expression(0)),
            this.visit(ctx.expression(1))
        );
    }

    visitCastExpr(ctx) {
        return AST.CastExpression(
            this.visit(ctx.expression()),
            this.visit(ctx.type())
        );
    }

    // ─── Types ──────────────────────────────────────────────────────────

    visitInt8Type() { return 'int8'; }
    visitInt16Type() { return 'int16'; }
    visitInt32Type() { return 'int32'; }
    visitInt64Type() { return 'int64'; }
    visitUint8Type() { return 'uint8'; }
    visitUint16Type() { return 'uint16'; }
    visitUint32Type() { return 'uint32'; }
    visitUint64Type() { return 'uint64'; }
    visitFloat32Type() { return 'float32'; }
    visitFloat64Type() { return 'float64'; }
    visitFixed16Type() { return 'fixed16'; }
    visitFixed32Type() { return 'fixed32'; }
    visitFixed64Type() { return 'fixed64'; }
    visitComplex32Type() { return 'complex32'; }
    visitComplex64Type() { return 'complex64'; }
    visitQuat32Type() { return 'quat32'; }
    visitQuat64Type() { return 'quat64'; }
    visitStringType() { return 'string'; }
    visitBoolType() { return 'bool'; }
    visitCharType() { return 'char'; }
    visitVoidType() { return 'void'; }
    visitAutoType() { return 'auto'; }

    visitFutureType(ctx) {
        return `Future<${this.visit(ctx.type())}>`;
    }

    visitListType(ctx) {
        return `[${this.visit(ctx.type())}]`;
    }

    visitFixedArrayType(ctx) {
        return `[${this.visit(ctx.type())}; ${ctx.INTEGER_LIT().getText()}]`;
    }

    visitDictType(ctx) {
        return `{${this.visit(ctx.type(0))}: ${this.visit(ctx.type(1))}}`;
    }

    visitInletType(ctx) {
        return `inlet ${this.visit(ctx.type())}`;
    }

    visitOutletType(ctx) {
        return `outlet ${this.visit(ctx.type())}`;
    }

    visitNamedType(ctx) {
        const base = ctx.IDENT().getText();
        const types = ctx.type();
        if (types && types.length > 0) {
            const typeParams = types.map(t => this.visit(t)).join(', ');
            return `${base}<${typeParams}>`;
        }
        if (base === 'byte') return 'uint8';
        if (base === 'Bytes') return 'Buffer<uint8>';
        return base;
    }

    visitTypeFunction(ctx) {
        const types = ctx.type().map(t => this.visit(t));
        const hasReturnType = ctx.ARROW_RIGHT() !== null;
        const paramTypes = hasReturnType ? types.slice(0, -1) : types;
        const returnType = hasReturnType ? types[types.length - 1] : 'void';
        return AST.FunctionType(paramTypes, returnType);
    }
}

export { ASTBuilder };
