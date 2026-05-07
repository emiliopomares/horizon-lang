import * as prelude from '../../runtime/node/prelude.js';
import { RuntimeError } from '../../compiler/errors.js';

class NodeInterpreter {
    constructor() {
        this.globalScope = new Map();
        for (const [k, v] of Object.entries(prelude)) {
            this.globalScope.set(k, { value: v, mutable: false });
        }
        this.units = new Map();
    }

    async run(ast) {
        if (ast.type === 'Program') {
            for (const stmt of ast.statements) {
                await this.evaluate(stmt, this.globalScope);
            }
        }
    }

    async evaluate(node, scope) {
        if (!node) return null;

        switch (node.type) {
            case 'VariableDeclaration': {
                const value = await this.evaluate(node.value, scope);
                scope.set(node.name, { value, mutable: node.mutable });
                return value;
            }
            case 'Assignment': {
                // target can be Identifier or MemberAccess
                if (node.target.type === 'Identifier') {
                    const name = node.target.name;
                    if (!scope.has(name)) {
                        // Implicit declaration
                        const value = await this.evaluate(node.value, scope);
                        scope.set(name, { value, mutable: true });
                        return value;
                    }
                    const variable = scope.get(name);
                    if (!variable.mutable) {
                        throw new RuntimeError(`Cannot assign to immutable variable: ${name}`);
                    }
                    const value = await this.evaluate(node.value, scope);
                    // Handle operators like +=, -=
                    if (node.operator === '=') {
                        variable.value = value;
                    } else if (node.operator === '+=') {
                        variable.value += value;
                    } else if (node.operator === '-=') {
                        variable.value -= value;
                    }
                    return variable.value;
                }
                throw new RuntimeError(`Unsupported assignment target type: ${node.target.type}`);
            }
            case 'IntegerLiteral':
            case 'FloatLiteral':
            case 'StringLiteral':
            case 'BooleanLiteral':
                return node.value;
            case 'NullLiteral':
                return null;
            case 'Identifier': {
                if (scope.has(node.name)) {
                    return scope.get(node.name).value;
                }
                if (this.units.has(node.name)) {
                    return this.units.get(node.name);
                }
                throw new RuntimeError(`Undefined variable: ${node.name}`);
            }
            case 'InterpolatedStringLiteral': {
                let result = '';
                for (const part of node.parts) {
                    if (part.type === 'text') {
                        result += part.value;
                    } else if (part.type === 'expression') {
                        const val = await this.evaluate(part.value, scope);
                        result += String(val);
                    }
                }
                return result;
            }
            case 'BinaryExpression': {
                const left = await this.evaluate(node.left, scope);
                const right = await this.evaluate(node.right, scope);
                switch (node.operator) {
                    case '+': return left + right;
                    case '-': return left - right;
                    case '*': return left * right;
                    case '/': return left / right;
                    case '%': return left % right;
                    case '==': return left === right;
                    case '!=': return left !== right;
                    case '<': return left < right;
                    case '<=': return left <= right;
                    case '>': return left > right;
                    case '>=': return left >= right;
                    case '&&': return left && right;
                    case '||': return left || right;
                }
                throw new RuntimeError(`Unknown operator: ${node.operator}`);
            }
            case 'MemberAccess': {
                const obj = await this.evaluate(node.object, scope);
                if (!obj) throw new RuntimeError(`Cannot access member ${node.member} of null`);
                return obj[node.member];
            }
            case 'FunctionCall': {
                const callee = await this.evaluate(node.callee, scope);
                if (callee && callee.type === 'UnitDeclaration') {
                    // MVP Unit Instantiation
                    const unitScope = new Map(scope);
                    // Add 'this' if needed later
                    for (const elem of callee.body) {
                        await this.evaluate(elem, unitScope);
                    }
                    return { type: 'UnitInstance', unit: callee.name, scope: unitScope };
                }
                if (typeof callee !== 'function') {
                    console.log('Callee was:', callee);
                    throw new RuntimeError(`Callee is not a function`);
                }
                const args = [];
                let kwargs = null;
                for (const arg of node.args) {
                    const val = await this.evaluate(arg.value, scope);
                    if (arg.name) {
                        if (!kwargs) kwargs = {};
                        kwargs[arg.name] = val;
                    } else {
                        args.push(val);
                    }
                }
                if (kwargs) args.push(kwargs);
                return await callee(...args);
            }
            case 'AwaitExpression': {
                return await this.evaluate(node.expression, scope);
            }
            case 'AwaitParallelExpression': {
                const promises = node.expressions.map(expr => this.evaluate(expr, scope));
                return await Promise.all(promises);
            }
            case 'UnitDeclaration': {
                // Register unit class
                this.units.set(node.name, node);
                return null;
            }
            case 'ImportDeclaration': {
                const mod = await this.evaluate(node.moduleName, scope);
                if (!mod) throw new RuntimeError(`Module not found`);
                if (node.imports) {
                    for (const imp of node.imports) {
                        scope.set(imp.alias || imp.name, { value: mod[imp.name], mutable: false });
                    }
                } else {
                    // if node.moduleName is a string we would need its basename, 
                    // but for now only Destructured and From are used in example
                }
                return null;
            }
            case 'ReturnStatement':
                return await this.evaluate(node.argument, scope);
            case 'MethodDeclaration': {
                const func = async (...args) => {
                    const localScope = new Map(scope);
                    node.parameters.forEach((param, i) => {
                        localScope.set(param.name, { value: args[i], mutable: false });
                    });
                    for (const stmt of node.body) {
                        const result = await this.evaluate(stmt, localScope);
                        if (stmt.type === 'ReturnStatement') return result;
                    }
                };
                scope.set(node.name, { value: func, mutable: false });
                return null;
            }
            case 'LambdaExpression': {
                return async (...args) => {
                    const localScope = new Map(scope);
                    node.parameters.forEach((param, i) => {
                        localScope.set(param.name, { value: args[i], mutable: false });
                    });
                    for (const stmt of node.body) {
                        const result = await this.evaluate(stmt, localScope);
                        if (stmt.type === 'ReturnStatement') return result;
                    }
                };
            }
            case "IfStatement": {
                const test = await this.evaluate(node.test, scope);
                if (test) {
                    for (const stmt of node.consequent) { await this.evaluate(stmt, scope); }
                } else if (node.alternate) {
                    for (const stmt of node.alternate) { await this.evaluate(stmt, scope); }
                }
                return null;
            }
            case "WhileStatement": {
                while (await this.evaluate(node.test, scope)) {
                    for (const stmt of node.body) { await this.evaluate(stmt, scope); }
                }
                return null;
            }
            case "ForStatement": {
                const localScope = new Map(scope);
                if (node.init) await this.evaluate(node.init, localScope);
                while (node.test ? await this.evaluate(node.test, localScope) : true) {
                    for (const stmt of node.body) { await this.evaluate(stmt, localScope); }
                    if (node.update) await this.evaluate(node.update, localScope);
                }
                return null;
            }
            case "IndexAccess": {
                const obj = await this.evaluate(node.object, scope);
                const idx = await this.evaluate(node.index, scope);
                return obj ? obj[idx] : null;
            }
            case "UpdateExpression": {
                const name = node.argument.name;
                const variable = scope.get(name);
                if (variable) {
                    if (node.operator === "++") return variable.value++;
                    if (node.operator === "--") return variable.value--;
                }
                return null;
            }
            case "NewExpression": return { type: "NewInstance", callee: node.callee, args: node.args };
            case "ConnectionStatement": return null;
            case "OnUpdateStatement": return null;
            default:
                console.warn(`[NodeInterpreter] Unhandled AST node type: ${node.type}`);
        }
    }
}

export { NodeInterpreter };
