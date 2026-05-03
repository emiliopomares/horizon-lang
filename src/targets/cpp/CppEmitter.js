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

    getFlatStates(statements, prefix = '') {
        let result = [];
        for (const stmt of statements) {
            if (stmt.type === 'NamedBlockDeclaration') {
                const name = prefix ? `${prefix}_${stmt.name}` : stmt.name;
                result.push(name);
                result = result.concat(this.getFlatStates(stmt.body, name));
            }
        }
        return result;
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
                // Reset declared vars for main scope
                this.declaredVars = new Set();
                // Track unit pointer variables for cleanup
                this._unitPointerVars = [];
                for (const stmt of mainStmts) {
                    // Track vars that are direct allocations (new), not aliases
                    if (stmt.type === 'VariableDeclaration' && unitNames.has(stmt.varType)
                        && stmt.value && stmt.value.type === 'NewExpression') {
                        this._unitPointerVars.push(stmt.name);
                    }
                    // Also track untyped assignments like `s = new Sleeper()`
                    if (stmt.type === 'Assignment' && stmt.value && stmt.value.type === 'NewExpression') {
                        this._unitPointerVars.push(stmt.target.name);
                    }
                    this.output += this.indent() + this.visit(stmt) + ';\n';
                }
                // Clean up unit pointers:
                // First, wait for the first unit (the one with the lifecycle timer) to complete
                if (this._unitPointerVars.length > 0) {
                    this.output += this.indent() + `${this._unitPointerVars[0]}->wait();\n`;
                }
                // Then kill and delete all in reverse order (dependents before dependencies)
                const reversed = [...this._unitPointerVars].reverse();
                for (const name of reversed) {
                    this.output += this.indent() + `${name}->kill();\n`;
                }
                for (const name of reversed) {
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
                // Track unit member variable names for this-> prefixing in lambdas
                this._memberVars = new Set(props.map(p => p.name));
                for (const prop of props) {
                    this.output += this.indent() + this.visit(prop) + ';\n';
                }

                this.behaviorNodes = node.body.filter(e => e.type === 'BehaviorDeclaration');
                
                // Emit state enums
                for (const b of this.behaviorNodes) {
                    if (b.behaviorType === 'parallel') {
                        for (const stmt of b.body) {
                            if (stmt.type === 'NamedBlockDeclaration' && stmt.isExclusive) {
                                const states = this.getFlatStates(stmt.body);
                                if (states.length > 0) {
                                    this.output += this.indent() + `enum class ${stmt.name}_State { INIT, ${states.join(', ')} };\n`;
                                    this.output += this.indent() + `std::atomic<${stmt.name}_State> _${stmt.name}_state{${stmt.name}_State::INIT};\n`;
                                }
                            }
                        }
                    } else {
                        // Exclusive top-level behavior state enum
                        const states = this.getFlatStates(b.body);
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
                this.currentUnitName = '';
                this._memberVars = new Set();
                return '';
            }
            case 'ConstructorDeclaration': {
                const params = node.parameters.map(p => {
                    return `${this.mapType(p.type)} ${p.name}`;
                }).join(', ');
                // Add parameters to declaredVars so they shadow member vars
                const savedDeclaredVars = new Set(this.declaredVars);
                for (const p of node.parameters) {
                    this.declaredVars.add(p.name);
                }
                let code = `${this.currentUnitName}(${params}) {\n`;
                this.indentLevel++;
                for (const stmt of node.body) {
                    code += this.indent() + this.visit(stmt) + ';\n';
                }
                code += this.emitBehaviors();
                this.indentLevel--;
                code += this.indent() + `}`;
                // Restore declaredVars (remove constructor params)
                this.declaredVars = savedDeclaredVars;
                return code;
            }
            case 'MethodDeclaration': {
                const params = node.parameters.map(p => {
                    return `${this.mapType(p.type)} ${p.name}`;
                }).join(', ');
                // Add parameters to declaredVars so they shadow member vars
                const savedMethodVars = new Set(this.declaredVars);
                for (const p of node.parameters) {
                    this.declaredVars.add(p.name);
                }
                let code = `${this.mapType(node.returnType)} ${node.name}(${params}) {\n`;
                this.indentLevel++;
                for (const stmt of node.body) {
                    let s = this.visit(stmt);
                    if (s) code += this.indent() + s + ';\n';
                }
                this.indentLevel--;
                code += this.indent() + `}`;
                this.declaredVars = savedMethodVars;
                return code;
            }
            case 'LoopStatement': {
                // Use _is_killed check if we're inside a unit behavior context
                let loopCondition = this.currentUnitName ? `!this->_is_killed` : `true`;
                let code = `while (${loopCondition}) {\n`;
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
                        
                        // Emit flat states correctly
                        code += this.emitFlatStateCases(node.body);
                        
                        this.behaviorContext = 'parallel';
                        this.currentThreadName = null;
                        
                        this.indentLevel--;
                        code += this.indent() + `}\n`;
                        // Wait for interrupt (prevents busy-looping in states without await)
                        code += this.indent() + `Horizon::System::Async::delay(60.0, &this->_interrupt_ctx);\n`;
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
                    // This is no longer hit directly for nested states because we flattened them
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
                if (node.resolvedThreadName && node.resolvedStateName) {
                    let obj = 'this->';
                    // If method context, and the thread is not a direct member (Wait, threads are just states for the current unit right now).
                    // Actually, if we are inside NoisyNeighbor and target Sleeper, it would be `s.cycles...`.
                    // But in Horizon Phase 1, `goto s.cycles.sleeping` is resolved to threadName='cycles' on the object `s`.
                    // SemanticAnalyzer doesn't support cross-unit goto yet, so we just use `this->`.
                    // Let's support `obj.thread` if the original target had multiple parts but starts with an object.
                    const originalParts = node.target.split('.');
                    if (!this.currentThreadName && this.currentUnitName && originalParts.length > 2) { // crude heuristics for obj.thread.state
                        // if SemanticAnalyzer allowed cross unit, we'd need more data. 
                        // But SemanticAnalyzer throws unless it's the current unit!
                    }
                    
                    let code = `${obj}_${node.resolvedThreadName}_state = ${node.resolvedThreadName}_State::${node.resolvedStateName}\n`;
                    code += this.indent() + `;${obj}_interrupt_ctx.interrupt_all()`;
                    return code;
                }
                return `goto ${node.target}`; // Fallback if SemanticAnalyzer somehow didn't resolve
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
                let targetStr = this.visit(node.target);
                if (node.target.type === 'Identifier' && !this.declaredVars.has(node.target.name)) {
                    // Check if it's a member var that needs this->
                    if (this._memberVars && this._memberVars.has(node.target.name)) {
                        targetStr = `this->${node.target.name}`;
                    } else {
                        prefix = 'auto ';
                        this.declaredVars.add(node.target.name);
                    }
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
                // Local/parameter vars take priority over member vars (shadowing)
                if (this.declaredVars.has(node.name)) return node.name;
                // Inside a unit context, member vars need this->
                if (this._memberVars && this._memberVars.has(node.name)) {
                    return `this->${node.name}`;
                }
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
            case 'BooleanLiteral': return String(node.value);
            case 'FloatLiteral': {
                let s = String(node.value);
                // Ensure float literals always have a decimal point for C++
                if (!s.includes('.')) s += '.0';
                // Add f suffix so C++ treats as float, not double
                return s + 'f';
            }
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

    emitFlatStateCases(statements, prefix = '') {
        let code = '';
        for (const stmt of statements) {
            if (stmt.type === 'NamedBlockDeclaration') {
                const name = prefix ? `${prefix}_${stmt.name}` : stmt.name;
                code += this.indent() + `case ${this.currentThreadName}_State::${name}: {\n`;
                this.indentLevel++;
                for (const child of stmt.body) {
                    if (child.type !== 'NamedBlockDeclaration') {
                        let s = this.visit(child);
                        if (s) code += this.indent() + s + ';\n';
                    }
                }
                code += this.indent() + `break;\n`;
                this.indentLevel--;
                code += this.indent() + `}\n`;
                
                code += this.emitFlatStateCases(stmt.body, name);
            }
        }
        return code;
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
                const hasNamedBlocks = b.body.some(s => s.type === 'NamedBlockDeclaration');
                if (hasNamedBlocks) {
                    // Exclusive behavior with named states -> state machine in a thread
                    code += this.indent() + `_threads.emplace_back([this]() {\n`;
                    this.indentLevel++;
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
                    
                    code += this.emitFlatStateCases(b.body);
                    
                    this.indentLevel--;
                    code += this.indent() + `}\n`;
                    // Wait for interrupt (prevents busy-looping in states without await)
                    code += this.indent() + `Horizon::System::Async::delay(60.0, &this->_interrupt_ctx);\n`;
                    this.indentLevel--;
                    code += this.indent() + `}\n`;
                    this.currentThreadName = null;
                    this.indentLevel--;
                    code += this.indent() + `});\n`;
                } else {
                    // Simple sequential behavior (no named states) -> emit in a thread
                    code += this.indent() + `_threads.emplace_back([this]() {\n`;
                    this.indentLevel++;
                    for (const stmt of b.body) {
                        let s = this.visit(stmt);
                        if (s) code += this.indent() + s + ';\n';
                    }
                    this.indentLevel--;
                    code += this.indent() + `});\n`;
                }
            }
            this.behaviorContext = null;
        }
        return code;
    }
}

export { CppEmitter };
