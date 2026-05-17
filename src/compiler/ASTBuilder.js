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
        if (ctxOrToken.start) {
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
        const statements = ctx.statement() ? ctx.statement().map(stmt => this.visit(stmt)) : [];
        return AST.Program(statements, metadata);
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

    visitStmtDeclaration(ctx) { return this.visit(ctx.declaration()); }
    visitStmtInlet(ctx) { return this.visit(ctx.inletDecl()); }
    visitStmtOutlet(ctx) { return this.visit(ctx.outletDecl()); }
    visitStmtAssignment(ctx) { return this.visit(ctx.assignment()); }
    visitStmtModuleDecl(ctx) { return this.visit(ctx.moduleDecl()); }
    visitStmtImport(ctx) { return this.visit(ctx.importStmt()); }
    visitStmtUnitDecl(ctx) { return this.visit(ctx.unitDecl()); }
    visitStmtReturn(ctx) { return this.visit(ctx.returnStmt()); }
    visitStmtGoto(ctx) { return AST.GotoStatement(ctx.qualifiedName().getText()); }
    visitStmtLoop(ctx) { return this.visit(ctx.loopStmt()); }
    visitStmtIf(ctx) { return this.visit(ctx.ifStmt()); }
    visitStmtConnection(ctx) {
        const left = this.visit(ctx.expression(0));
        const operator = ctx.ARROW_LEFT() ? '<-' : '->';
        const right = this.visit(ctx.expression(1));
        return AST.ConnectionStatement(left, operator, right);
    }

    visitStmtNotify(ctx) {
        const obj = this.visit(ctx.expression());
        const method = ctx.IDENT().getText();
        const args = ctx.argumentList() ? this.visit(ctx.argumentList()) : [];
        return AST.NotifyStatement(obj, method, args);
    }

    visitStmtBroadcast(ctx) {
        const unitName = ctx.IDENT(0).getText(); // First IDENT is the unit name
        const method = ctx.IDENT(1).getText();  // Second IDENT is the method
        const args = ctx.argumentList() ? this.visit(ctx.argumentList()) : [];
        return AST.BroadcastStatement(unitName, method, args);
    }

    visitStmtRequest(ctx) {
        const obj = this.visit(ctx.expression());
        const method = ctx.IDENT().getText();
        const args = ctx.argumentList() ? this.visit(ctx.argumentList()) : [];
        return AST.RequestStatement(obj, method, args);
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

    visitLetDeclaration(ctx) {
        const name = ctx.IDENT().getText();
        const typeCtx = ctx.type();
        const varType = typeCtx ? this.visit(typeCtx) : 'auto';
        const value = this.visit(ctx.expression());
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

    visitInletDeclaration(ctx) {
        const name = ctx.IDENT().getText();
        const type = this.visit(ctx.type());
        const visibility = ctx.visibility() ? this.visit(ctx.visibility()) : 'public';
        return AST.InletDeclaration(name, type, visibility);
    }

    visitOutletDeclaration(ctx) {
        const name = ctx.IDENT().getText();
        const type = this.visit(ctx.type());
        const value = ctx.expression() ? this.visit(ctx.expression()) : null;
        const visibility = ctx.visibility() ? this.visit(ctx.visibility()) : 'public';
        return AST.OutletDeclaration(name, type, value, visibility);
    }

    visitTypedDeclaration(ctx) {
        const name = ctx.IDENT().getText();
        let varType = this.visit(ctx.type());
        if (ctx.INLET()) varType = `inlet ${varType}`;
        else if (ctx.OUTLET()) varType = `outlet ${varType}`;
        
        const isAwait = ctx.AWAIT_ASSIGN() != null;
        let value = this.visit(ctx.expression());
        if (isAwait) {
            value = AST.AwaitExpression(value);
        }
        const visibility = ctx.visibility() ? this.visit(ctx.visibility()) : 'public';
        return AST.VariableDeclaration(name, varType, value, true, false, visibility);
    }

    visitUninitializedDeclaration(ctx) {
        const name = ctx.IDENT().getText();
        let type = this.visit(ctx.type());
        if (ctx.INLET()) type = `inlet ${type}`;
        else if (ctx.OUTLET()) type = `outlet ${type}`;
        
        const visibility = ctx.visibility() ? this.visit(ctx.visibility()) : 'public';
        return AST.VariableDeclaration(name, type, null, true, false, visibility);
    }

    visitUntypedAwaitDeclaration(ctx) {
        const name = ctx.IDENT().getText();
        const value = AST.AwaitExpression(this.visit(ctx.expression()));
        return AST.VariableDeclaration(name, 'auto', value, true, false);
    }

    visitReturnStmt(ctx) {
        const expr = ctx.expression();
        return AST.ReturnStatement(expr ? this.visit(expr) : null);
    }

    visitUnitDecl(ctx) {
        const idents = ctx.IDENT();
        let name = idents[0].getText();
        const isStruct = name.startsWith('__struct_');
        if (isStruct) name = name.substring(9);

        const genericParams = [];
        const baseTypes = [];

        // Determine how many IDENTs belong to generic params vs base types
        // Grammar: UNIT IDENT (LT IDENT (COMMA IDENT)* GT)? (COLON IDENT (COMMA IDENT)*)? LBRACE ...
        let nextIdentIdx = 1;

        if (ctx.LT()) {
            // Count IDENTs that appear between LT and GT by position
            const ltPos = ctx.LT().symbol.tokenIndex;
            const gtPos = ctx.GT().symbol.tokenIndex;
            for (let i = 1; i < idents.length; i++) {
                const pos = idents[i].symbol.tokenIndex;
                if (pos > ltPos && pos < gtPos) {
                    genericParams.push(idents[i].getText());
                    nextIdentIdx = i + 1;
                }
            }
        }

        // Remaining IDENTs after generic params are base types (from the COLON clause)
        // ANTLR returns null if no COLON, a token if one, or array if multiple
        const colons = ctx.COLON();
        const hasInheritanceColon = colons && (Array.isArray(colons) ? colons.length > 0 : true);
        if (hasInheritanceColon && nextIdentIdx < idents.length) {
            for (let i = nextIdentIdx; i < idents.length; i++) {
                baseTypes.push(idents[i].getText());
            }
        }

        const bodyElements = ctx.unitBodyElement().map(e => this.visit(e));
        
        if (isStruct) {
            // Struct members should only be VariableDeclarations
            // We'll ignore other things for now or let them be.
            const members = bodyElements.filter(e => e.type === 'VariableDeclaration');
            return AST.StructDeclaration(name, members);
        }

        return AST.UnitDeclaration(name, bodyElements, baseTypes, genericParams);
    }

    visitStmtInterfaceDecl(ctx) {
        return this.visit(ctx.interfaceDecl());
    }

    visitInterfaceDecl(ctx) {
        const name = ctx.IDENT().getText();
        const methods = ctx.interfaceMethodDecl().map(m => this.visit(m));
        return AST.InterfaceDeclaration(name, methods);
    }

    visitInterfaceMethodDecl(ctx) {
        let visibility = 'public';
        if (ctx.visibility()) {
            visibility = this.visit(ctx.visibility());
        }
        const name = ctx.IDENT().getText();
        const paramListCtx = ctx.parameterList();
        const parameters = paramListCtx ? this.visit(paramListCtx) : [];
        const returnTypeCtx = ctx.type();
        const returnType = returnTypeCtx ? this.visit(returnTypeCtx) : 'void';
        // Interface methods have no body
        return AST.MethodDeclaration(name, parameters, returnType, [], visibility, false);
    }

    visitUnitBodyElement(ctx) {
        if (ctx.behaviorDecl()) return this.visit(ctx.behaviorDecl());
        if (ctx.methodDecl()) return this.visit(ctx.methodDecl());
        if (ctx.statement()) return this.visit(ctx.statement());
        return null;
    }

    visitBehaviorDecl(ctx) {
        const type = ctx.PARALLEL() ? 'parallel' : 'exclusive';
        const stmts = ctx.behaviorStmt().map(s => this.visit(s)).filter(Boolean);
        return AST.BehaviorDeclaration(type, stmts);
    }

    visitBehaviorStmt(ctx) {
        if (ctx.namedBlockDecl()) return this.visit(ctx.namedBlockDecl());
        if (ctx.statement()) return this.visit(ctx.statement());
        return null;
    }

    visitNamedBlockDecl(ctx) {
        const name = ctx.IDENT().getText();
        const isExclusive = ctx.EXCLUSIVE() != null || ctx.PARALLEL() != null;
        const stmts = ctx.behaviorStmt().map(s => this.visit(s)).filter(Boolean);
        return AST.NamedBlockDeclaration(name, isExclusive, stmts);
    }

    visitMethodDecl(ctx) {
        let visibility = "public";
        if (ctx.visibility()) {
            visibility = this.visit(ctx.visibility());
        }
        const isOverride = ctx.OVERRIDE() != null;

        if (ctx.CONSTRUCTOR()) {
            const paramListCtx = ctx.parameterList();
            const parameters = paramListCtx ? this.visit(paramListCtx) : [];
            const body = ctx.statement().map(stmt => this.visit(stmt));
            return AST.ConstructorDeclaration(parameters, body);
        } else {
            const name = ctx.IDENT().getText();
            const paramListCtx = ctx.parameterList();
            const parameters = paramListCtx ? this.visit(paramListCtx) : [];
            const returnTypeCtx = ctx.type();
            const returnType = returnTypeCtx ? this.visit(returnTypeCtx) : "void";
            let body;
            if (ctx.ASSIGN()) {
                const expr = this.visit(ctx.expression());
                if (expr && expr.type === "LambdaExpression") {
                    body = expr.body;
                } else {
                    body = [AST.ReturnStatement(expr)];
                }
            } else {
                body = ctx.statement().map(stmt => this.visit(stmt));
            }
            return AST.MethodDeclaration(name, parameters, returnType, body, visibility, isOverride);
        }
    }

    visitVisibility(ctx) {
        if (ctx.PLUS()) return 'remote';
        if (ctx.MINUS()) return 'private';
        return 'public';
    }
    visitStmtIf(ctx) {
        return this.visit(ctx.ifStmt());
    }

    visitStmtLoop(ctx) {
        return this.visit(ctx.loopStmt());
    }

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

    visitStmtWhile(ctx) {
        return this.visit(ctx.whileStmt());
    }

    visitWhileStmt(ctx) {
        const test = this.visit(ctx.expression(0));
        const body = ctx.statement().map(s => this.visit(s)).filter(Boolean);
        return AST.WhileStatement(test, body);
    }

    visitStmtFor(ctx) { return this.visit(ctx.forStmt()); }
    visitStmtForC(ctx) {
        let isParallel = !!ctx.PARALLEL();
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
        return AST.ForStatement(init, test, update, body, isParallel);
    }
    visitStmtForIn(ctx) {
        const isParallel = !!ctx.PARALLEL();
        const id = ctx.IDENT().getText();
        const iterable = this.visit(ctx.expression());
        const body = ctx.statement().map(s => this.visit(s)).filter(Boolean);
        return AST.ForInStatement(id, iterable, body, isParallel);
    }

    visitStmtBreak(ctx) {
        return AST.BreakStatement();
    }

    visitStmtContinue(ctx) {
        return AST.ContinueStatement();
    }



    visitParameterList(ctx) {
        return ctx.parameter().map(p => this.visit(p));
    }

    visitParameter(ctx) {
        return {
            name: ctx.IDENT().getText(),
            varType: this.visit(ctx.type())
        };
    }

    visitAssignExpr(ctx) {
        const target = this.visit(ctx.expression(0));
        const operator = this.visit(ctx.assignOp());
        const value = this.visit(ctx.expression(1));
        return AST.Assignment(target, operator, value);
    }

    visitIndexAccess(ctx) {
        const object = this.visit(ctx.expression(0));
        const index = this.visit(ctx.expression(1));
        return AST.IndexAccess(object, index);
    }

    visitAssignOp(ctx) {
        return ctx.getText();
    }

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

    visitIntLitExpr(ctx) { 
        const text = ctx.getText();
        if (text.startsWith('0x') || text.startsWith('0X')) return AST.IntegerLiteral(parseInt(text, 16));
        return AST.IntegerLiteral(parseInt(text, 10)); 
    }
    visitFloatLitExpr(ctx) { return AST.FloatLiteral(parseFloat(ctx.getText())); }
    visitStringLitExpr(ctx) { return AST.StringLiteral(ctx.getText().slice(1, -1)); }
    visitVoidLitExpr(ctx) { return AST.VoidLiteral(); }
    visitTrueLitExpr() { return AST.BooleanLiteral(true); }
    visitFalseLitExpr() { return AST.BooleanLiteral(false); }
    visitNullLitExpr() { return AST.NullLiteral(); }
    visitVoidLitExpr() { return AST.VoidLiteral(); }
    visitCharLitExpr(ctx) { 
        let text = ctx.getText();
        // Remove single quotes
        return AST.CharacterLiteral(text.slice(1, -1)); 
    }

    visitInterpStringLitExpr(ctx) {
        const raw = ctx.getText().slice(2, -1);
        const parts = [];
        let currentText = '';
        
        let i = 0;
        while (i < raw.length) {
            if (raw[i] === '{' && (i === 0 || raw[i-1] !== '\\')) {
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
                
                // Parse exprStr using Horizon parser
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

    visitMemberAccessExpr(ctx) {
        return AST.MemberAccess(this.visit(ctx.expression()), ctx.IDENT().getText());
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

        // Detect destructuring from preprocessor: __horizon_destruct([a, b], expr)
        const calleeName = callee.name || (callee.type === 'Identifier' ? callee.name : null);
        if (calleeName === '__horizon_destruct' || calleeName === '__horizon_destruct_mut') {
            const mutable = calleeName === '__horizon_destruct_mut';
            // args[0] is the ListLiteral of names, args[1] is the value expression
            const namesArg = args[0]?.value ?? args[0];
            const valueArg = args[1]?.value ?? args[1];
            const names = (namesArg?.elements || []).map(e => e.name || e);
            // The value may be a BinaryExpression (&&/||) with AwaitExpression arms due to
            // grammar precedence. Lift it into AsyncJoinExpression/AsyncRaceExpression.
            const liftedValue = this._liftFutureComposition(valueArg);
            // Wrap in AwaitExpression so CppEmitter handles the state-change check
            const wrappedValue = (liftedValue !== valueArg) ? AST.AwaitExpression(liftedValue) : liftedValue;
            return AST.DestructuringDeclaration(names, wrappedValue, mutable);
        }

        return AST.FunctionCall(callee, args);
    }

    visitLambdaExpression(ctx) {
        const params = ctx.parameterList() ? this.visit(ctx.parameterList()) : [];
        const returnType = ctx.type() ? this.visit(ctx.type()) : null;
        const body = ctx.statement().map(s => this.visit(s)).filter(Boolean);
        return AST.LambdaExpression(params, body, returnType);
    }

    visitUntypedLambdaExpression(ctx) {
        const params = ctx.IDENT().map(id => ({ name: id.getText(), varType: { type: 'AutoType' } }));
        const body = ctx.statement().map(s => this.visit(s)).filter(Boolean);
        return AST.LambdaExpression(params, body);
    }

    visitNewExpr(ctx) {
        const type = this.visit(ctx.type());
        const argsCtx = ctx.argumentList();
        const args = argsCtx ? this.visit(argsCtx) : [];
        return AST.NewExpression(type, args);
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

    /**
     * Post-processes an expression that appears as the operand of `.=` or a
     * `let (a,b) = .=` destructuring.
     *
     * Due to grammar precedence, `.= f1 && f2` parses as:
     *   LogicalAndExpr( AwaitAssignExpr(f1), f2 )
     * not as:
     *   AwaitAssignExpr( LogicalAndExpr(f1, f2) )
     *
     * This function handles both cases:
     *   - When called from visitAwaitAssignExpr, inner is already built (f1 && f2 is the inner)
     *   - When called on the outer LogicalAndExpr, we unwrap AwaitExpression wrappers from each arm
     *
     * Returns AsyncJoinExpression, AsyncRaceExpression, or the original expr unchanged.
     */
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

    /**
     * If node is an AwaitExpression, unwrap it (the inner expression is the actual future).
     * This is needed because `.= f` has higher precedence than `&&`, so `.= f1 && f2`
     * parses with the `.= f1` becoming AwaitExpression(f1) before the && is processed.
     */
    _unwrapAwait(node) {
        if (node && node.type === 'AwaitExpression') return node.expression;
        return node;
    }

    /** Flatten a left-associative binary chain into an array of operands. */
    _flattenBinary(op, expr) {
        if (expr.type === 'BinaryExpression' && expr.operator === op) {
            return [...this._flattenBinary(op, expr.left), expr.right];
        }
        return [expr];
    }

    visitAwaitExpr(ctx) {
        const inner = this.visit(ctx.expression());
        return AST.AwaitExpression(this._liftFutureComposition(inner));
    }

    visitAwaitAssignExpr(ctx) {
        const inner = this.visit(ctx.expression());
        return AST.AwaitExpression(this._liftFutureComposition(inner));
    }

    visitAwaitParallelExpr(ctx) {
        const expressions = ctx.expression().map(e => this.visit(e));
        return AST.AwaitParallelExpression(expressions);
    }

    visitIndexAccessExpr(ctx) {
        const object = this.visit(ctx.expression(0));
        const index = this.visit(ctx.expression(1));
        return AST.IndexAccess(object, index);
    }

    visitListLiteral(ctx) {
        const elements = ctx.expression().map(e => this.visit(e));
        return AST.ListLiteral(elements);
    }

    visitDictLiteral(ctx) {
        const pairs = [];
        const exprs = ctx.expression();
        for (let i = 0; i < exprs.length; i += 2) {
            pairs.push({ key: this.visit(exprs[i]), value: this.visit(exprs[i+1]) });
        }
        return AST.DictLiteral(pairs);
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
        return AST.BinaryExpression(operator, this.visit(ctx.expression(0)), this.visit(ctx.expression(1)));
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

    visitDictType(ctx) {
        return `{${this.visit(ctx.type(0))}, ${this.visit(ctx.type(1))}}`;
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
        return base;
    }

    visitTypeFunction(ctx) {
        const types = ctx.type().map(t => this.visit(t));
        const hasReturnType = ctx.ARROW_RIGHT() !== null;
        const paramTypes = hasReturnType ? types.slice(0, -1) : types;
        const returnType = hasReturnType ? types[types.length - 1] : { type: 'VoidType' };
        return AST.FunctionType(paramTypes, returnType);
    }
}

export { ASTBuilder };
