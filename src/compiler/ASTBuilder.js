import antlr4 from 'antlr4';
import HorizonLexer from '../parser/HorizonLexer.js';
import HorizonParser from '../parser/HorizonParser.js';
import HorizonParserVisitor from '../parser/HorizonParserVisitor.js';
import * as AST from './ast.js';

class ASTBuilder extends HorizonParserVisitor {
    
    visitProgram(ctx) {
        const statements = ctx.statement() ? ctx.statement().map(stmt => this.visit(stmt)) : [];
        return AST.Program(statements);
    }

    visitStmtDeclaration(ctx) { return this.visit(ctx.declaration()); }
    visitStmtAssignment(ctx) { return this.visit(ctx.assignment()); }
    visitStmtModuleDecl(ctx) { return this.visit(ctx.moduleDecl()); }
    visitStmtImport(ctx) { return this.visit(ctx.importStmt()); }
    visitStmtUnitDecl(ctx) { return this.visit(ctx.unitDecl()); }
    visitStmtReturn(ctx) { return this.visit(ctx.returnStmt()); }
    visitStmtGoto(ctx) { return AST.GotoStatement(ctx.qualifiedName().getText()); }
    visitStmtLoop(ctx) { return this.visit(ctx.loopStmt()); }
    visitStmtIf(ctx) { return this.visit(ctx.ifStmt()); }
    visitStmtExpression(ctx) { return this.visit(ctx.expression()); }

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

    visitTypedDeclaration(ctx) {
        const name = ctx.IDENT().getText();
        const varType = this.visit(ctx.type());
        const isAwait = ctx.AWAIT_ASSIGN() != null;
        let value = this.visit(ctx.expression());
        if (isAwait) {
            value = AST.AwaitExpression(value);
        }
        return AST.VariableDeclaration(name, varType, value, true, false);
    }

    visitUninitializedDeclaration(ctx) {
        const name = ctx.IDENT().getText();
        const type = this.visit(ctx.type());
        return AST.VariableDeclaration(name, type, null);
    }

    visitUninitializedDeclaration(ctx) {
        const name = ctx.IDENT().getText();
        const type = this.visit(ctx.type());
        return AST.VariableDeclaration(name, type, null, true, false);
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
        const name = ctx.IDENT().getText();
        const bodyElements = ctx.unitBodyElement().map(e => this.visit(e));
        return AST.UnitDeclaration(name, bodyElements);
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
        const isExclusive = ctx.EXCLUSIVE() != null;
        const stmts = ctx.behaviorStmt().map(s => this.visit(s)).filter(Boolean);
        return AST.NamedBlockDeclaration(name, isExclusive, stmts);
    }

    visitMethodDecl(ctx) {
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
            const returnType = returnTypeCtx ? this.visit(returnTypeCtx) : 'void';
            const body = ctx.statement().map(stmt => this.visit(stmt));
            return AST.MethodDeclaration(name, parameters, returnType, body);
        }
    }

    visitLoopStmt(ctx) {
        const stmts = ctx.statement().map(s => this.visit(s)).filter(Boolean);
        return AST.LoopStatement(stmts);
    }

    visitIfStmt(ctx) {
        const test = this.visit(ctx.expression());
        const consequentCtx = ctx.statement();
        // Since there could be alternate statements, we need to split them based on LBRACE blocks.
        // Actually, in the grammar: IF LPAREN expression RPAREN LBRACE (statement)* RBRACE (ELSE LBRACE (statement)* RBRACE)?
        // ANTLR returns all statement() as a single array. 
        // We can just visit them all, but wait, how do we distinguish consequent vs alternate?
        // We should just use a safer parser rule for ifStmt, but for MVP let's assume they are mixed or better yet:
        // Wait, I can get the statements by looking at the children of ctx.
        const consequent = [];
        const alternate = [];
        let inElse = false;
        for (let i = 0; i < ctx.getChildCount(); i++) {
            const c = ctx.getChild(i);
            if (c.getText() === 'else') {
                inElse = true;
            } else if (c.ruleIndex !== undefined) {
                if (c.ruleIndex === HorizonParser.RULE_statement) {
                    if (inElse) alternate.push(this.visit(c));
                    else consequent.push(this.visit(c));
                } else if (c.ruleIndex === HorizonParser.RULE_expression) {
                    // test expression, skip
                }
            }
        }
        return AST.IfStatement(test, consequent, alternate.length > 0 ? alternate : null);
    }

    visitParameterList(ctx) {
        return ctx.parameter().map(p => this.visit(p));
    }

    visitParameter(ctx) {
        return {
            name: ctx.IDENT().getText(),
            type: this.visit(ctx.type())
        };
    }

    visitAssignExpr(ctx) {
        const target = this.visit(ctx.qualifiedName());
        const operator = this.visit(ctx.assignOp());
        const value = this.visit(ctx.expression());
        return AST.Assignment(target, operator, value);
    }

    visitAssignOp(ctx) {
        return ctx.getText();
    }

    visitModuleDeclRule(ctx) {
        return AST.ModuleDeclaration(ctx.IDENT().getText());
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
        const moduleName = this.visit(ctx.qualifiedName());
        const imports = this.visit(ctx.importList());
        return AST.ImportDeclaration(moduleName, imports);
    }

    visitFromSimpleImport(ctx) {
        const moduleName = this.visit(ctx.qualifiedName());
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

    visitIntLitExpr(ctx) { return AST.IntegerLiteral(parseInt(ctx.getText(), 10)); }
    visitFloatLitExpr(ctx) { return AST.FloatLiteral(parseFloat(ctx.getText())); }
    visitStringLitExpr(ctx) { return AST.StringLiteral(ctx.getText().slice(1, -1)); }
    visitTrueLitExpr() { return AST.BooleanLiteral(true); }
    visitFalseLitExpr() { return AST.BooleanLiteral(false); }
    visitNullLitExpr() { return AST.NullLiteral(); }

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
        let expr = AST.Identifier(idents[0].getText());
        for (let i = 1; i < idents.length; i++) {
            expr = AST.MemberAccess(expr, idents[i].getText());
        }
        return expr;
    }

    visitParenExpr(ctx) { return this.visit(ctx.expression()); }

    visitMemberAccessExpr(ctx) {
        return AST.MemberAccess(this.visit(ctx.expression()), ctx.IDENT().getText());
    }

    visitUpdateExpr(ctx) {
        const target = this.visit(ctx.qualifiedName());
        const operator = ctx.PLUS().length > 0 ? '++' : '--';
        return AST.UpdateExpression(target, operator);
    }

    visitFunctionCallExpr(ctx) {
        const callee = this.visit(ctx.expression());
        const argsCtx = ctx.argumentList();
        const args = argsCtx ? this.visit(argsCtx) : [];
        return AST.FunctionCall(callee, args);
    }

    visitNewExpr(ctx) {
        const callee = this.visit(ctx.qualifiedName());
        const argsCtx = ctx.argumentList();
        const args = argsCtx ? this.visit(argsCtx) : [];
        return AST.NewExpression(callee, args);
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

    visitAwaitExpr(ctx) {
        return AST.AwaitExpression(this.visit(ctx.expression()));
    }

    visitAwaitAssignExpr(ctx) {
        return AST.AwaitExpression(this.visit(ctx.expression()));
    }

    visitAwaitParallelExpr(ctx) {
        const expressions = ctx.expression().map(e => this.visit(e));
        return AST.AwaitParallelExpression(expressions);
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

    visitInt32Type() { return 'int32'; }
    visitFloat32Type() { return 'float32'; }
    visitStringType() { return 'string'; }
    visitBoolType() { return 'bool'; }
    visitCharType() { return 'char'; }
    visitVoidType() { return 'void'; }
    visitAutoType() { return 'auto'; }
    
    visitFutureType(ctx) {
        return `Future<${this.visit(ctx.type())}>`;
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
}

export { ASTBuilder };
