import * as ModuleRegistry from '../../modules/registry.js';

class CppEmitter {
    constructor() {
        this.output = '';
        this.indentLevel = 0;
        this.declaredVars = new Set();
        this.currentUnitName = '';
        this.behaviorNodes = [];
    }

    emit(ast) {
        this.output = '#include "src/runtime/cpp/horizon_runtime.hpp"\n';
        this.output += '#include <iostream>\n';
        this.output += '#include <string>\n';
        this.output += '#include <vector>\n';
        this.output += '#include <thread>\n';
        this.output += '#include <atomic>\n\n';
        this.visit(ast);
        return this.output;
    }

    indent() {
        return '    '.repeat(this.indentLevel);
    }

    mapType(t) {
        if (t === 'int32') return 'int32_t';
        if (t === 'float32') return 'float';
        if (t === 'string') return 'std::string';
        if (t === 'char') return 'char';
        if (t === 'bool') return 'bool';
        if (t === 'void') return 'void';
        if (t === 'auto') return 'auto';
        if (t === 'Sleeper') return 'Sleeper*'; // simplistic object ref mapping for MVP
        if (t && t.startsWith('Future')) return 'auto';
        return t + '*'; // pointers for objects by default
    }

    visit(node) {
        if (!node) return '';
        switch (node.type) {
            case 'Program': {
                const topLevelDecls = node.statements.filter(s => s.type === 'UnitDeclaration' || s.type === 'ImportDeclaration');
                const mainStmts = node.statements.filter(s => s.type !== 'UnitDeclaration' && s.type !== 'ImportDeclaration');
                // Collect known unit class names for detecting heap allocations
                const unitNames = new Set(node.statements.filter(s => s.type === 'UnitDeclaration').map(s => s.name));
                
                for (const decl of topLevelDecls) {
                    this.visit(decl);
                }
                
                this.output += 'int main() {\n';
                this.indentLevel++;
                // Track unit pointer variables for cleanup
                this._unitPointerVars = [];
                for (const stmt of mainStmts) {
                    // Only track vars that are direct allocations (new), not aliases
                    if (stmt.type === 'VariableDeclaration' && unitNames.has(stmt.varType)
                        && stmt.value && stmt.value.type === 'NewExpression') {
                        this._unitPointerVars.push(stmt.name);
                    }
                    this.output += this.indent() + this.visit(stmt) + ';\n';
                }
                // Clean up unit pointers: wait for natural completion, then delete
                for (const name of this._unitPointerVars) {
                    this.output += this.indent() + `${name}->wait();\n`;
                    this.output += this.indent() + `delete ${name};\n`;
                }
                this.indentLevel--;
                this.output += '    return 0;\n';
                this.output += '}\n';
                break;
            }
            case 'ImportDeclaration': return '';
            case 'UnitDeclaration': {
                this.currentUnitName = node.name;
                this.output += `class ${node.name} {\n`;
                this.output += `public:\n`;
                this.indentLevel++;
                this.output += this.indent() + `std::atomic<bool> _is_killed{false};\n`;
                this.output += this.indent() + `Horizon::System::InterruptContext _interrupt_ctx;\n`;
                this.output += this.indent() + `std::vector<std::thread> _threads;\n`;
                this.output += this.indent() + `void wait() {\n`;
                this.indentLevel++;
                this.output += this.indent() + `for (auto& t : _threads) { if (t.joinable()) t.join(); }\n`;
                this.indentLevel--;
                this.output += this.indent() + `}\n`;
                this.output += this.indent() + `void kill() {\n`;
                this.indentLevel++;
                this.output += this.indent() + `if (_is_killed) return;\n`;
                this.output += this.indent() + `_is_killed = true;\n`;
                this.output += this.indent() + `_interrupt_ctx.interrupt_all();\n`;
                this.output += this.indent() + `auto self_id = std::this_thread::get_id();\n`;
                this.output += this.indent() + `for (auto& t : _threads) {\n`;
                this.indentLevel++;
                this.output += this.indent() + `if (t.joinable() && t.get_id() != self_id) t.join();\n`;
                this.output += this.indent() + `else if (t.joinable()) t.detach();\n`;
                this.indentLevel--;
                this.output += this.indent() + `}\n`;
                this.indentLevel--;
                this.output += this.indent() + `}\n`;
                this.output += this.indent() + `~${node.name}() { kill(); }\n`;
                
                const props = node.body.filter(e => e.type === 'VariableDeclaration');
                for (const prop of props) {
                    this.output += this.indent() + this.visit(prop) + ';\n';
                }

                this.behaviorNodes = node.body.filter(e => e.type === 'BehaviorDeclaration');
                
                // Emit state enums
                for (const b of this.behaviorNodes) {
                    if (b.behaviorType === 'parallel') {
                        for (const stmt of b.body) {
                            if (stmt.type === 'NamedBlockDeclaration' && stmt.isExclusive) {
                                const states = stmt.body.filter(s => s.type === 'NamedBlockDeclaration').map(s => s.name);
                                if (states.length > 0) {
                                    this.output += this.indent() + `enum class ${stmt.name}_State { INIT, ${states.join(', ')} };\n`;
                                    this.output += this.indent() + `std::atomic<${stmt.name}_State> _${stmt.name}_state{${stmt.name}_State::INIT};\n`;
                                }
                            }
                        }
                    } else {
                        // Exclusive top-level behavior state enum
                        const states = b.body.filter(s => s.type === 'NamedBlockDeclaration').map(s => s.name);
                        if (states.length > 0) {
                            this.output += this.indent() + `enum class ${node.name}_State { INIT, ${states.join(', ')} };\n`;
                            this.output += this.indent() + `std::atomic<${node.name}_State> _${node.name}_state{${node.name}_State::INIT};\n`;
                        }
                    }
                }

                const constructor = node.body.find(e => e.type === 'ConstructorDeclaration');
                const standaloneStmts = node.body.filter(e => 
                    e.type !== 'VariableDeclaration' && 
                    e.type !== 'BehaviorDeclaration' && 
                    e.type !== 'MethodDeclaration' && 
                    e.type !== 'ConstructorDeclaration'
                );

                if (constructor) {
                    // We need to inject standaloneStmts into the constructor body? 
                    // Wait, if there's an explicit constructor, the user should put init logic there.
                    // But if there are standalone statements, we should probably add them.
                    // For now, let's just append them or ignore if explicit constructor.
                    // Actually, fourth.hz has an explicit constructor but no standalone stmts.
                    this.output += this.indent() + this.visit(constructor) + '\n';
                } else {
                    this.output += this.indent() + `${node.name}() {\n`;
                    this.indentLevel++;
                    for (const stmt of standaloneStmts) {
                        let s = this.visit(stmt);
                        if (s) this.output += this.indent() + s + ';\n';
                    }
                    this.output += this.emitBehaviors();
                    this.indentLevel--;
                    this.output += this.indent() + `}\n`;
                }

                const methods = node.body.filter(e => e.type === 'MethodDeclaration');
                for (const method of methods) {
                    this.output += this.indent() + this.visit(method) + '\n';
                }

                this.indentLevel--;
                this.output += `};\n\n`;
                return '';
            }
            case 'ConstructorDeclaration': {
                const params = node.parameters.map(p => {
                    return `${this.mapType(p.type)} ${p.name}`;
                }).join(', ');
                let code = `${this.currentUnitName}(${params}) {\n`;
                this.indentLevel++;
                for (const stmt of node.body) {
                    code += this.indent() + this.visit(stmt) + ';\n';
                }
                code += this.emitBehaviors();
                this.indentLevel--;
                code += this.indent() + `}`;
                return code;
            }
            case 'MethodDeclaration': {
                const params = node.parameters.map(p => {
                    return `${this.mapType(p.type)} ${p.name}`;
                }).join(', ');
                let code = `${this.mapType(node.returnType)} ${node.name}(${params}) {\n`;
                this.indentLevel++;
                for (const stmt of node.body) {
                    let s = this.visit(stmt);
                    if (s) code += this.indent() + s + ';\n';
                }
                this.indentLevel--;
                code += this.indent() + `}`;
                return code;
            }
            case 'LoopStatement': {
                let code = `while (true) {\n`;
                this.indentLevel++;
                for (const stmt of node.body) {
                    let s = this.visit(stmt);
                    if (s) code += this.indent() + s + ';\n';
                }
                this.indentLevel--;
                code += this.indent() + `}`;
                return code;
            }
            case 'NamedBlockDeclaration': {
                let code = '';
                const isParallel = this.behaviorContext === 'parallel';
                if (isParallel) {
                    code += this.indent() + `_threads.emplace_back([this]() {\n`;
                    this.indentLevel++;
                    if (node.isExclusive) {
                        code += this.indent() + `while (!this->_is_killed) {\n`;
                        this.indentLevel++;
                        code += this.indent() + `this->_interrupt_ctx.is_interrupted = false;\n`;
                        code += this.indent() + `switch (this->_${node.name}_state.load()) {\n`;
                        this.indentLevel++;
                        code += this.indent() + `case ${node.name}_State::INIT:\n`;
                        this.indentLevel++;
                        
                        this.behaviorContext = 'exclusive';
                        this.currentThreadName = node.name;
                        for (const stmt of node.body) {
                            if (stmt.type !== 'NamedBlockDeclaration') {
                                let s = this.visit(stmt);
                                if (s) code += this.indent() + s + ';\n';
                            }
                        }
                        code += this.indent() + `break;\n`;
                        this.indentLevel--;
                        
                        for (const stmt of node.body) {
                            if (stmt.type === 'NamedBlockDeclaration') {
                                code += this.visit(stmt) + '\n';
                            }
                        }
                        this.behaviorContext = 'parallel';
                        this.currentThreadName = null;
                        
                        this.indentLevel--;
                        code += this.indent() + `}\n`;
                        this.indentLevel--;
                        code += this.indent() + `}\n`;
                    } else {
                        for (const stmt of node.body) {
                            let s = this.visit(stmt);
                            if (s) code += this.indent() + s + ';\n';
                        }
                    }
                    this.indentLevel--;
                    code += this.indent() + `});\n`;
                } else if (this.behaviorContext === 'exclusive') {
                    code += this.indent() + `case ${this.currentThreadName}_State::${node.name}: {\n`;
                    this.indentLevel++;
                    for (const stmt of node.body) {
                        let s = this.visit(stmt);
                        if (s) code += this.indent() + s + ';\n';
                    }
                    code += this.indent() + `break;\n`;
                    this.indentLevel--;
                    code += this.indent() + `}`;
                } else {
                    code += this.indent() + `${node.name}: {\n`;
                    this.indentLevel++;
                    for (const stmt of node.body) {
                        let s = this.visit(stmt);
                        if (s) code += this.indent() + s + ';\n';
                    }
                    this.indentLevel--;
                    code += this.indent() + `}`;
                }
                return code;
            }
            case 'GotoStatement': {
                if (node.target.includes('.')) {
                    const parts = node.target.split('.');
                    let obj = parts.length > 2 ? parts[0] + '->' : 'this->';
                    let threadName = parts.length > 2 ? parts[1] : parts[0];
                    let stateName = parts.length > 2 ? parts[2] : parts[1];
                    let code = `${obj}_${threadName}_state = ${threadName}_State::${stateName}\n`;
                    code += this.indent() + `;${obj}_interrupt_ctx.interrupt_all()`;
                    return code;
                } else if (this.behaviorContext === 'exclusive') {
                    let code = `this->_${this.currentThreadName}_state = ${this.currentThreadName}_State::${node.target}\n`;
                    code += this.indent() + `;this->_interrupt_ctx.interrupt_all()`;
                    return code;
                }
                return `goto ${node.target}`;
            }
            case 'VariableDeclaration': {
                let typeStr = this.mapType(node.varType);
                if (node.isAwait) {
                    let valStr = this.visit(node.value.argument);
                    if (valStr.startsWith('Horizon::System::Async::delay')) {
                        return `if (${valStr}) continue`; 
                    }
                }
                this.declaredVars.add(node.name);
                if (node.value) {
                    let valStr = this.visit(node.value);
                    if (valStr) {
                        return `${typeStr} ${node.name} = ${valStr}`;
                    }
                }
                return `${typeStr} ${node.name}`;
            }
            case 'Assignment': {
                let prefix = '';
                if (node.target.type === 'Identifier' && !this.declaredVars.has(node.target.name)) {
                    prefix = 'auto ';
                    this.declaredVars.add(node.target.name);
                }
                if (node.value && node.value.type === 'AwaitExpression') {
                    let valStr = this.visit(node.value.expression);
                    if (valStr && valStr.startsWith('Horizon::System::Async::delay')) {
                        let action = (this.currentThreadName || this.behaviorContext === 'exclusive') ? 'continue' : 'return';
                        return `${prefix}${this.visit(node.target)} ${node.operator} ${valStr};\n${this.indent()}if (true) ${action}`;
                    }
                }
                return `${prefix}${this.visit(node.target)} ${node.operator} ${this.visit(node.value)}`;
            }
            case 'AwaitExpression': {
                const expr = this.visit(node.expression);
                if (expr && expr.startsWith('Horizon::System::Async::delay')) {
                    let action = (this.currentThreadName || this.behaviorContext === 'exclusive') ? 'continue' : 'return';
                    return `if (${expr}) ${action}`;
                }
                return expr;
            }
            case 'NewExpression': {
                let calleeStr = this.visit(node.callee);
                let argsStr = node.args.map(arg => this.visit(arg.value)).join(', ');
                return `new ${calleeStr}(${argsStr})`;
            }
            case 'FunctionCall': {
                let calleeStr = this.visit(node.callee);
                let argsStr = node.args.map(arg => this.visit(arg.value)).join(', ');
                if (calleeStr === 'Horizon::System::Async::delay') {
                    if (argsStr) argsStr += ', ';
                    argsStr += '&this->_interrupt_ctx';
                }
                // Bare method call inside a unit: prefix with this->
                if (this.currentUnitName && node.callee.type === 'Identifier' && !this.declaredVars.has(node.callee.name)) {
                    calleeStr = `this->${calleeStr}`;
                }
                return `${calleeStr}(${argsStr})`;
            }
            case 'Identifier': {
                if (this.declaredVars.has(node.name)) return node.name;
                return node.name;
            }
            case 'MemberAccess': {
                let objStr = this.visit(node.object);
                if (objStr === 'this') {
                    return `this->${node.member}`;
                }
                // Check if the object is a known C++ system namespace
                if (ModuleRegistry.isCppNamespace(objStr)) {
                    return `${objStr}::${node.member}`;
                }
                // Check if the object is a short alias (e.g. "IO", "Async")
                const resolved = ModuleRegistry.resolveCppNamespace(objStr);
                if (resolved) {
                    return `${resolved}::${node.member}`;
                }
                return `${objStr}->${node.member}`;
            }
            case 'InterpolatedStringLiteral': {
                let cppExpr = '';
                for (const part of node.parts) {
                    if (part.type === 'text') {
                        if (part.value.length > 0) cppExpr += (cppExpr ? ' + ' : '') + `std::string("${part.value}")`;
                    } else if (part.type === 'expression') {
                        const valStr = this.visit(part.value);
                        cppExpr += (cppExpr ? ' + ' : '') + `std::to_string(${valStr})`;
                    }
                }
                return cppExpr || '""';
            }
            case 'StringLiteral': return `"${node.value}"`;
            case 'IntegerLiteral':
            case 'FloatLiteral':
            case 'BooleanLiteral': return String(node.value);
            case 'NullLiteral': return 'nullptr';
            case 'UnaryExpression': return `${node.operator}${this.visit(node.argument)}`;
            case 'BinaryExpression': return `${this.visit(node.left)} ${node.operator} ${this.visit(node.right)}`;
            case 'IfStatement': {
                let code = `if (${this.visit(node.test)}) {\n`;
                this.indentLevel++;
                for (const stmt of node.consequent) {
                    let s = this.visit(stmt);
                    if (s) code += this.indent() + s + ';\n';
                }
                this.indentLevel--;
                code += this.indent() + `}`;
                if (node.alternate) {
                    code += ` else {\n`;
                    this.indentLevel++;
                    for (const stmt of node.alternate) {
                        let s = this.visit(stmt);
                        if (s) code += this.indent() + s + ';\n';
                    }
                    this.indentLevel--;
                    code += this.indent() + `}`;
                }
                return code;
            }
            case 'UpdateExpression':
                return `${this.visit(node.argument)}${node.operator}`;
            default:
                return '';
        }
    }

    emitBehaviors() {
        let code = '';
        for (const b of this.behaviorNodes) {
            this.behaviorContext = b.behaviorType;
            if (b.behaviorType === 'parallel') {
                for (const stmt of b.body) {
                    if (stmt.type === 'NamedBlockDeclaration') {
                        code += this.visit(stmt);
                    } else {
                        let s = this.visit(stmt);
                        if (s) code += this.indent() + s + ';\n';
                    }
                }
            } else {
                this.currentThreadName = this.currentUnitName;
                code += this.indent() + `while (!this->_is_killed) {\n`;
                this.indentLevel++;
                code += this.indent() + `this->_interrupt_ctx.is_interrupted = false;\n`;
                code += this.indent() + `switch (this->_${this.currentUnitName}_state.load()) {\n`;
                this.indentLevel++;
                code += this.indent() + `case ${this.currentUnitName}_State::INIT:\n`;
                this.indentLevel++;
                
                for (const stmt of b.body) {
                    if (stmt.type !== 'NamedBlockDeclaration') {
                        let s = this.visit(stmt);
                        if (s) code += this.indent() + s + ';\n';
                    }
                }
                code += this.indent() + `break;\n`;
                this.indentLevel--;
                
                for (const stmt of b.body) {
                    if (stmt.type === 'NamedBlockDeclaration') {
                        code += this.visit(stmt) + '\n';
                    }
                }
                
                this.indentLevel--;
                code += this.indent() + `}\n`;
                this.indentLevel--;
                code += this.indent() + `}\n`;
                this.currentThreadName = null;
            }
            this.behaviorContext = null;
        }
        return code;
    }
}

export { CppEmitter };
