import * as ModuleRegistry from '../../modules/registry.js';

class CppEmitter {
    constructor(metaOverrides = {}) {
        this.output = '';
        this.indentLevel = 0;
        this.declaredVars = new Set();
        this.currentUnitName = '';
        this.behaviorNodes = [];
        this.metaOverrides = metaOverrides;
        this.metadata = {};
        this.systemSymbolMap = new Map();
    }

    emit(ast) {
        this.output = '#include "src/runtime/cpp/horizon_runtime.hpp"\n';
        this.output += '#include <iostream>\n';
        this.output += '#include <string>\n';
        this.output += '#include <vector>\n';
        this.output += '#include <thread>\n';
        this.output += '#include <atomic>\n\n';

        // Prepare metadata
        if (ast.metadata) {
            this.metadata = { ...ast.metadata.entries };
        }
        Object.assign(this.metadata, this.metaOverrides);

        this.visit(ast);
        return this.output;
    }

    indent() {
        return '    '.repeat(this.indentLevel);
    }

    mapType(t) {
        if (!t) return 'void';
        if (typeof t === 'string') {
            if (t.startsWith('[') && t.endsWith(']')) {
                const inner = t.substring(1, t.length - 1);
                return `std::vector<${this.mapType(inner)}>`;
            }
            if (t.startsWith('{') && t.endsWith('}')) {
                const inner = t.substring(1, t.length - 1);
                const parts = inner.split(',');
                const k = parts[0].trim();
                const v = parts[1] ? parts[1].trim() : 'auto';
                return `std::unordered_map<${this.mapType(k)}, ${this.mapType(v)}>`;
            }
            if (t.startsWith('inlet ')) {
                const inner = t.substring(6).trim();
                return `Horizon::System::Dataflow::Inlet<${this.mapType(inner)}>`;
            }
            if (t.startsWith('outlet ')) {
                const inner = t.substring(7).trim();
                return `Horizon::System::Dataflow::Outlet<${this.mapType(inner)}>`;
            }
        }
        if (this.currentGenericParams && this.currentGenericParams.has(t)) return t;
        if (t === 'int32') return 'int32_t';
        if (t === 'float32') return 'float';
        if (t === 'string') return 'std::string';
        if (t === 'char') return 'char';
        if (t === 'bool') return 'bool';
        if (t === 'void') return 'Horizon::System::Signal';
        if (t === 'auto') return 'auto';
        if (t.type === 'FunctionType') {
            const params = t.paramTypes.map(pt => this.mapType(pt)).join(', ');
            return `std::function<${this.mapType(t.returnType)}(${params})>`;
        }
        if (t.type === 'ListType') return `std::vector<${this.mapType(t.inner)}>`;
        if (t.type === 'DictType') return `std::unordered_map<${this.mapType(t.key)}, ${this.mapType(t.value)}>`;
        if (t.type === 'VoidType') return 'Horizon::System::Signal';
        if (t.type === 'Int32Type') return 'int32_t';
        if (t.type === 'Float32Type') return 'float';
        if (t.type === 'StringType') return 'std::string';
        if (t.type === 'BoolType') return 'bool';
        if (t.type === 'CharType') return 'char';
        if (t.type === 'AutoType') return 'auto';
        if (t.type === 'NamedType') {
            const base = t.name;
            if (t.genericArgs && t.genericArgs.length > 0) {
                const args = t.genericArgs.map(a => this.mapType(a)).join(', ');
                return `${base}<${args}>`;
            }
            return base;
        }

        if (t && typeof t === 'string' && t.includes('<')) {
            const base = t.substring(0, t.indexOf('<'));
            const inner = t.substring(t.indexOf('<') + 1, t.lastIndexOf('>'));
            const mappedInner = inner.split(',').map(s => this.mapType(s.trim())).join(', ');
            if (base === 'Future') return `auto`; // In C++ emitter we use auto for futures usually
            return `${base}<${mappedInner}>*`;
        }
        if (t === 'Sleeper') return 'Sleeper*';
        return t + '*'; 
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
                const topLevelDecls = node.statements.filter(s => s.type === 'UnitDeclaration' || s.type === 'ImportDeclaration' || s.type === 'InterfaceDeclaration');
                const mainStmts = node.statements.filter(s => s.type !== 'UnitDeclaration' && s.type !== 'ImportDeclaration' && s.type !== 'InterfaceDeclaration');
                // Collect known unit class names for detecting heap allocations and singletons
                this.unitNames = new Set(node.statements.filter(s => s.type === 'UnitDeclaration').map(s => s.name));
                this.interfaceNames = new Set(node.statements.filter(s => s.type === 'InterfaceDeclaration').map(s => s.name));
                const unitNames = this.unitNames;
                
                for (const decl of topLevelDecls) {
                    this.visit(decl);
                }
                
                this.output += 'int main() {\n';
                this.indentLevel++;
                
                // Start distributed node if identity is present
                let appIdStr = null;
                if (this.metadata.appid) {
                    let id = this.metadata.appid;
                    appIdStr = (typeof id === 'string') ? `"${id}"` : this.visit(id);
                } else {
                    const mod = node.statements.find(s => s.type === 'ModuleDeclaration');
                    if (mod) appIdStr = `"${mod.name}"`;
                }

                if (appIdStr) {
                    this.output += this.indent() + `Horizon::System::Distributed::Node::get().start(${appIdStr});\n`;
                }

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
                if (appIdStr) {
                    this.output += '    Horizon::System::Distributed::Node::get().stop();\n';
                }
                this.output += '    return 0;\n';
                this.output += '}\n';
                break;
            }
            case 'ImportDeclaration': {
                const moduleName = node.resolvedModuleName || "";
                if (moduleName.startsWith('Horizon.System')) {
                    const mod = ModuleRegistry.getModule(moduleName);
                    if (mod) {
                        if (node.imports) {
                            for (const imp of node.imports) {
                                const symbolName = typeof imp === 'string' ? imp : imp.name;
                                const alias = typeof imp === 'string' ? imp : (imp.alias || imp.name);
                                const symbol = mod.symbols[symbolName];
                                if (symbol) {
                                    this.systemSymbolMap.set(alias, `${mod.cppRoot}::${symbol.cppName || symbolName}`);
                                }
                            }
                        } else {
                            // import Horizon.System.IO
                            const parts = node.resolvedModuleName.split('.');
                            const shortName = parts[parts.length - 1];
                            this.systemSymbolMap.set(shortName, mod.cppRoot);
                        }
                    }
                }
                return '';
            }
            case 'ModuleDeclaration': {
                return '';
            }
            case 'InterfaceDeclaration': {
                this.output += `class ${node.name} {\n`;
                this.output += `public:\n`;
                this.indentLevel++;
                for (const m of node.methods) {
                    const params = m.parameters.map(p => `${this.mapType(p.varType)} ${p.name}`).join(', ');
                    const retType = this.mapType(m.returnType);
                    this.output += this.indent() + `virtual ${retType} ${m.name}(${params}) = 0;\n`;
                }
                this.output += this.indent() + `virtual ~${node.name}() = default;\n`;
                this.indentLevel--;
                this.output += `};\n\n`;
                return '';
            }
            case 'UnitDeclaration': {
                this.currentUnitName = node.name;
                this.currentGenericParams = new Set(node.genericParams || []);
                if (node.genericParams && node.genericParams.length > 0) {
                    this.output += `template <${node.genericParams.map(p => `typename ${p}`).join(', ')}>\n`;
                }
                // Build inheritance list
                let bases = [];
                let hasParentUnit = false;
                for (const baseName of (node.baseTypes || [])) {
                    if (this.interfaceNames && this.interfaceNames.has(baseName)) {
                        bases.push(`public ${baseName}`);
                    } else {
                        // Parent unit — inherit from it instead of BaseUnit
                        bases.push(`public ${baseName}`);
                        hasParentUnit = true;
                    }
                }
                if (!hasParentUnit) {
                    bases.unshift('public Horizon::System::Distributed::BaseUnit');
                }
                this.output += `class ${node.name} : ${bases.join(', ')} {\n`;
                this.output += `public:\n`;
                this.indentLevel++;

                if (!hasParentUnit) {
                    this.output += this.indent() + `std::atomic<bool> _is_killed{false};\n`;
                    this.output += this.indent() + `bool _is_singleton = false;\n`;
                    this.output += this.indent() + `Horizon::System::InterruptContext _interrupt_ctx;\n`;
                    this.output += this.indent() + `std::vector<std::thread> _threads;\n`;
                }
                
                this.output += this.indent() + `static ${node.name}* instance() {\n`;
                this.indentLevel++;
                this.output += this.indent() + `static ${node.name}* inst = []() {\n`;
                this.indentLevel++;
                this.output += this.indent() + `auto u = new ${node.name}();\n`;
                this.output += this.indent() + `u->_is_singleton = true;\n`;
                this.output += this.indent() + `return u;\n`;
                this.indentLevel--;
                this.output += this.indent() + `}();\n`;
                this.output += this.indent() + `return inst;\n`;
                this.indentLevel--;
                this.output += this.indent() + `}\n`;
                
                if (!hasParentUnit) {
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
                    this.output += this.indent() + `Horizon::System::Distributed::Registry::get().unregisterInstance(this);\n`;
                    this.output += this.indent() + `auto self_id = std::this_thread::get_id();\n`;
                    this.output += this.indent() + `for (auto& t : _threads) {\n`;
                    this.indentLevel++;
                    this.output += this.indent() + `if (t.joinable() && t.get_id() != self_id) t.join();\n`;
                    this.output += this.indent() + `else if (t.joinable()) t.detach();\n`;
                    this.indentLevel--;
                    this.output += this.indent() + `}\n`;
                    this.indentLevel--;
                    this.output += this.indent() + `}\n`;
                }
                
                this.output += this.indent() + `void dispatchNotify(const std::string& method, const std::string& payload) override {\n`;
                this.indentLevel++;
                this.output += this.indent() + `auto args = Horizon::horizon_split(payload, ',');\n`;
                const remoteMethods = node.body.filter(e => e.type === 'MethodDeclaration' && e.visibility === 'remote');
                for (const m of remoteMethods) {
                    this.output += this.indent() + `if (method == "${m.name}") {\n`;
                    this.indentLevel++;
                    this.output += this.indent() + `if (args.size() != ${m.parameters.length}) return; // Argument count mismatch\n`;
                    
                    this.output += this.indent() + `try {\n`;
                    this.indentLevel++;
                    let callArgs = [];
                    for (let i = 0; i < m.parameters.length; i++) {
                        let param = m.parameters[i];
                        if (param.varType === 'int32') {
                            callArgs.push(`std::stoi(args[${i}])`);
                        } else if (param.varType === 'float32') {
                            callArgs.push(`std::stof(args[${i}])`);
                        } else if (param.varType === 'char') {
                            callArgs.push(`(!args[${i}].empty() ? args[${i}][0] : '\\0')`);
                        } else if (param.varType === 'bool') {
                            callArgs.push(`(args[${i}] == "true")`);
                        } else {
                            callArgs.push(`args[${i}]`);
                        }
                    }
                    
                    this.output += this.indent() + `this->${m.name}(${callArgs.join(', ')});\n`;
                    this.output += this.indent() + `return;\n`;
                    this.indentLevel--;
                    this.output += this.indent() + `} catch (...) { return; } // Conversion failure\n`;
                    this.indentLevel--;
                    this.output += this.indent() + `}\n`;
                }
                const remoteInlets = node.body.filter(e => e.type === 'VariableDeclaration' && e.visibility === 'remote' && typeof e.varType === 'string' && e.varType.startsWith('inlet '));
                for (const inlet of remoteInlets) {
                    this.output += this.indent() + `if (method == "${inlet.name}") {\n`;
                    this.indentLevel++;
                    this.output += this.indent() + `try {\n`;
                    this.indentLevel++;
                    let type = this.mapType(inlet.varType); // mapType will strip 'inlet '
                    let conversion = type === 'int32_t' ? `std::stoi(payload)` : (type === 'float' ? `std::stof(payload)` : `payload`);
                    this.output += this.indent() + `this->${inlet.name}.setValue(${conversion});\n`;
                    this.output += this.indent() + `return;\n`;
                    this.indentLevel--;
                    this.output += this.indent() + `} catch (...) { return; }\n`;
                    this.indentLevel--;
                    this.output += this.indent() + `}\n`;
                }
                this.output += this.indent() + `}\n`;
                this.indentLevel--;
                if (!hasParentUnit) {
                    this.output += this.indent() + `~${node.name}() { kill(); }\n`;
                }
                
                const props = node.body.filter(e => e.type === 'VariableDeclaration');
                // Track unit member variable names for this-> prefixing in lambdas
                this._memberVars = new Set(props.map(p => p.name));
                for (const prop of props) {
                    this.output += this.indent() + this.visit(prop) + ';\n';
                }
                this.declaredVars.clear(); // Unit members should not be in declaredVars to allow this-> prefixing in threads
                
                const standaloneStmts = node.body.filter(e => 
                    e.type !== 'VariableDeclaration' && 
                    e.type !== 'BehaviorDeclaration' && 
                    e.type !== 'MethodDeclaration' && 
                    e.type !== 'ConstructorDeclaration'
                );

                const initStmts = standaloneStmts.filter(s => s.type === 'OnUpdateStatement' || s.type === 'ConnectionStatement');
                const mainBehaviorStmts = standaloneStmts.filter(s => s.type !== 'OnUpdateStatement' && s.type !== 'ConnectionStatement');

                this.behaviorNodes = node.body.filter(e => e.type === 'BehaviorDeclaration');
                if (mainBehaviorStmts.length > 0) {
                    this.behaviorNodes.push({
                        type: 'BehaviorDeclaration',
                        behaviorType: 'exclusive',
                        body: mainBehaviorStmts
                    });
                }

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
                this._currentInitStmts = initStmts;
                // Determine the parent constructor target
                const parentUnit = (node.baseTypes || []).find(b => !this.interfaceNames || !this.interfaceNames.has(b));
                this._currentParentUnit = parentUnit || null;
                const parentCtor = parentUnit || 'BaseUnit';

                if (constructor) {
                    this.output += this.indent() + this.visit(constructor) + '\n';
                } else {
                    this.output += this.indent() + `${node.name}() : ${parentCtor}("${node.name}") {\n`;
                    this.indentLevel++;
                    this.output += this.indent() + `Horizon::System::Distributed::Registry::get().registerInstance(this);\n`;
                    for (const stmt of initStmts) {
                        let s = this.visit(stmt);
                        if (s) this.output += this.indent() + s + ';\n';
                    }
                    // Behaviors moved to _start_behavior()
                    this.indentLevel--;
                    this.output += this.indent() + `}\n`;
                }

                const publicMethods = node.body.filter(e => e.type === 'MethodDeclaration' && e.visibility !== 'private');
                const privateMethods = node.body.filter(e => e.type === 'MethodDeclaration' && e.visibility === 'private');

                if (publicMethods.length > 0) {
                    this.output += this.indent() + `// Public & Remote Methods\n`;
                    for (const method of publicMethods) {
                        this.output += this.indent() + this.visit(method) + '\n';
                    }
                }

                if (privateMethods.length > 0) {
                    this.output += `private:\n`;
                    this.output += this.indent() + `// Private Methods\n`;
                    for (const method of privateMethods) {
                        this.output += this.indent() + this.visit(method) + '\n';
                    }
                }

                this.output += `public:\n`;
                this.output += this.indent() + `${node.name}* _start_behavior() {\n`;
                this.indentLevel++;
                this.output += this.indent() + `if (_is_singleton) return this;\n`;
                this.output += this.emitBehaviors();
                this.output += this.indent() + `return this;\n`;
                this.indentLevel--;
                this.output += this.indent() + `}\n`;

                this.indentLevel--;
                this.output += `};\n\n`;
                this.currentUnitName = '';
                this.currentGenericParams = new Set();
                this._memberVars = new Set();
                return '';
            }
            case 'ConstructorDeclaration': {
                const params = node.parameters.map(p => {
                    return `${this.mapType(p.varType)} ${p.name} = {}`;
                }).join(', ');
                // Add parameters to declaredVars so they shadow member vars
                const savedDeclaredVars = new Set(this.declaredVars);
                for (const p of node.parameters) {
                    this.declaredVars.add(p.name);
                }
                const parentCtor = this._currentParentUnit || 'BaseUnit';
                let code = `${this.currentUnitName}(${params}) : ${parentCtor}("${this.currentUnitName}") {\n`;
                this.indentLevel++;
                code += this.indent() + `Horizon::System::Distributed::Registry::get().registerInstance(this);\n`;
                // Emit standalone unit statements (connections, onUpdate)
                for (const stmt of this._currentInitStmts || []) {
                    let s = this.visit(stmt);
                    if (s) code += this.indent() + s + ';\n';
                }
                for (const stmt of node.body) {
                    code += this.indent() + this.visit(stmt) + ';\n';
                }
                // Behaviors moved to _start_behavior()
                this.indentLevel--;
                code += this.indent() + "}";
                // Restore declaredVars (remove constructor params)
                this.declaredVars = savedDeclaredVars;
                return code;
            }
            case 'MethodDeclaration': {
                const params = node.parameters.map(p => {
                    return `${this.mapType(p.varType)} ${p.name}`;
                }).join(', ');
                // Add parameters to declaredVars so they shadow member vars
                const savedMethodVars = new Set(this.declaredVars);
                for (const p of node.parameters) {
                    this.declaredVars.add(p.name);
                }
                const overrideStr = node.isOverride ? ' override' : '';
                const virtualStr = this.currentUnitName ? 'virtual ' : '';
                const retTypeStr = this.mapType(node.returnType || 'void');
                const paramTypesStr = node.parameters.map(p => this.mapType(p.varType)).join(", ");

                let code = "";
                if (this.currentUnitName) {
                    if (node.isOverride) {
                        code = `${retTypeStr} ${node.name}(${params})${overrideStr} {\n`;
                    } else {
                        code = `std::function<${retTypeStr}(${paramTypesStr})> ${node.name} = [=, this](${params}) {\n`;
                    }
                } else {
                    code = `${virtualStr}${retTypeStr} ${node.name}(${params})${overrideStr} {\n`;
                }
                this.indentLevel++;
                for (const stmt of node.body) {
                    let s = this.visit(stmt);
                    if (s) code += this.indent() + s + ';\n';
                }
                if (this.mapType(node.returnType) === 'Horizon::System::Signal') {
                    code += this.indent() + 'return Horizon::System::Signal{};\n';
                }
                this.indentLevel--;
                code += this.indent() + (this.currentUnitName && !node.isOverride ? "};" : "}");
                this.declaredVars = savedMethodVars;
                return code;
            }
            case 'ReturnStatement': {
                if (node.argument) {
                    return `return ${this.visit(node.argument)}`;
                }
                return `return`;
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
                code += this.indent() + "}";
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
                    code += this.indent() + "}";
                }
                return code;
            }
            case 'GotoStatement': {
                if (node.resolvedThreadName && node.resolvedStateName) {
                    let obj = 'this->';
                    // SemanticAnalyzer only supports current unit cross-thread goto
                    let code = `${obj}_${node.resolvedThreadName}_state = ${node.resolvedThreadName}_State::${node.resolvedStateName};\n`;
                    code += this.indent() + `${obj}_interrupt_ctx.interrupt_all()`;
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

                let init = '';
                if (node.visibility === 'remote' && typeStr.includes('::Outlet<')) {
                    typeStr = typeStr.replace('::Outlet<', '::RemoteOutlet<');
                    init = `{"${this.currentUnitName}", "${node.name}"}`;
                } else if (node.value) {
                    let valStr = this.visit(node.value);
                    if (valStr) {
                        if (valStr.startsWith('{')) { init = valStr; } else
                        if (typeStr.includes('::Outlet<') || typeStr.includes('::Inlet<')) {
                            init = `{${valStr}}`;
                        } else {
                            init = ` = ${valStr}`;
                        }
                    }
                }

                this.declaredVars.add(node.name);
                return `${typeStr} ${node.name}${init}`;
            }
            case 'Assignment': {
                if (node.target.type === "MemberAccess" && node.target.member === "onUpdate") {
                    const obj = this.visit(node.target.object);
                    const value = this.visit(node.value);
                    return `${obj}.onUpdate(${value})`;
                }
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
                        if (this.behaviorContext === 'exclusive' && !this.currentThreadName) action = 'return'; // Simple thread, no loop
                        if (!this.currentUnitName) action = 'return 0';
                        return `${prefix}${this.visit(node.target)} ${node.operator} ${valStr};\n${this.indent()}if (true) ${action}`;
                    }
                }
                return `${prefix}${this.visit(node.target)} ${node.operator} ${this.visit(node.value)}`;
            }
            case 'ConnectionStatement': {
                let left = this.visit(node.left);
                let right = this.visit(node.right);
                if (node.operator === '<-') {
                    return `${right}.connect(&${left})`;
                } else {
                    return `${left}.connect(&${right})`;
                }
            }
            case 'OnUpdateStatement': {
                let obj = this.visit(node.object);
                let param = '';
                let savedVars = null;
                if (node.parameter) {
                    param = `${this.mapType(node.parameter.varType)} ${node.parameter.name}`;
                    savedVars = new Set(this.declaredVars);
                    this.declaredVars.add(node.parameter.name);
                } else {
                    param = `const Horizon::System::Signal& _`;
                }
                this.indentLevel++;
                let body = node.body.map(s => this.visit(s)).filter(Boolean).map(s => this.indent() + s + ';').join('\n');
                this.indentLevel--;
                if (savedVars) this.declaredVars = savedVars;
                const capture = this.currentUnitName ? '=, this' : '=';
                return `${obj}.onUpdate([${capture}](${param}) {\n${body}\n${this.indent()}})`;
            }
            case 'NotifyStatement': {
                let obj = this.visit(node.object);
                let argsStr = node.args.length > 0 
                    ? node.args.map(arg => `Horizon::horizon_to_string(${this.visit(arg.value)})`).join(' + "," + ')
                    : `""`;
                return `Horizon::System::Distributed::Node::get().sendSignal(${obj}, "${node.method}", ${argsStr})`;
            }
            case 'BroadcastStatement': {
                let unitName = node.unitName;
                const fqn = (this.metadata.appid ? this.metadata.appid + "." : "") + unitName;
                let argsStr = node.args.length > 0 
                    ? node.args.map(arg => `Horizon::horizon_to_string(${this.visit(arg.value)})`).join(' + "," + ')
                    : `""`;
                return `Horizon::System::Distributed::Node::get().sendSignal(Horizon::System::Distributed::TargetLocator::Broadcast("${fqn}"), "${node.method}", ${argsStr})`;
            }
            case 'AwaitExpression': {
                const expr = this.visit(node.expression);
                if (expr && expr.startsWith('Horizon::System::Async::delay')) {
                    let action = (this.currentThreadName || this.behaviorContext === 'exclusive') ? 'continue' : 'return';
                    if (this.behaviorContext === 'exclusive' && !this.currentThreadName) action = 'return'; // Simple thread, no loop
                    if (!this.currentUnitName) action = 'return 0'; // Return from main
                    return `if (${expr}) ${action}`;
                }
                return expr;
            }
            case 'NewExpression': {
                let typeStr = this.mapType(node.callee);
                if (typeStr.endsWith('*')) typeStr = typeStr.slice(0, -1);
                let argsStr = node.args.map(arg => this.visit(arg.value)).join(', ');
                
                // Get the base type name (e.g. Switch from Switch<T>)
                let baseType = typeStr;
                if (baseType.includes('<')) baseType = baseType.substring(0, baseType.indexOf('<')).trim();
                
                // If it's a Unit (has _start_behavior() and is on heap), use the special pattern
                if (this.unitNames && this.unitNames.has(baseType)) {
                    return `((new ${typeStr}(${argsStr}))->_start_behavior())`;
                }
                return `${typeStr}(${argsStr})`;
            }
            case 'FunctionCall': {
                // Check for collection methods
                if (node.callee.type === 'MemberAccess') {
                    const objStr = this.visit(node.callee.object);
                    const method = node.callee.member;
                    if (method === 'contains') {
                        return `Horizon::horizon_list_contains(${objStr}, ${this.visit(node.args[0].value)})`;
                    }
                    if (method === 'append' || method === 'add') {
                        return `Horizon::horizon_list_append(${objStr}, ${this.visit(node.args[0].value)})`;
                    }
                    if (method === 'remove') {
                        return `Horizon::horizon_remove(${objStr}, ${this.visit(node.args[0].value)})`;
                    }
                    if (method === 'removeAt') {
                        return `Horizon::horizon_remove_at(${objStr}, ${this.visit(node.args[0].value)})`;
                    }
                    if (method === 'toString') {
                        return `Horizon::horizon_to_string(${objStr})`;
                    }
                    if (method === 'get') {
                        const key = this.visit(node.args[0].value);
                        const defaultValue = node.args.length > 1 ? this.visit(node.args[1].value) : `/* missing default */`;
                        return `Horizon::horizon_dict_get(${objStr}, ${key}, ${defaultValue})`;
                    }
                }

                let calleeStr = this.visit(node.callee);
                if (calleeStr === 'Find') {
                    let unit = '""';
                    let filter = 'nullptr';
                    if (node.args.length > 0) {
                        unit = this.visit(node.args[0].value);
                        if (!unit.startsWith('"')) {
                            unit = `"${this.metadata.appid ? this.metadata.appid + "." : ""}${unit}"`;
                        }
                        if (node.args.length > 1) {
                            filter = this.visit(node.args[1].value);
                        }
                    }
                    return `Horizon::System::Distributed::Node::get().findInstances(${unit}, ${filter})`;
                }

                let argsStr = node.args.map(arg => this.visit(arg.value)).join(', ');
                if (calleeStr === 'Horizon::System::Async::delay') {
                    if (argsStr) argsStr += ', ';
                    if (this.currentUnitName) {
                        argsStr += '&this->_interrupt_ctx';
                    } else {
                        argsStr += 'nullptr';
                    }
                }
                // Bare method call inside a unit: prefix with this->
                if (this.currentUnitName && node.callee.type === 'Identifier' && !this.declaredVars.has(node.callee.name) && !this.systemSymbolMap.has(node.callee.name)) {
                    calleeStr = `this->${calleeStr}`;
                }
                return `${calleeStr}(${argsStr})`;
            }
            case 'Identifier': {
                // Local/parameter vars take priority over member vars (shadowing)
                if (this.declaredVars.has(node.name)) return node.name;
                
                // Check system imports
                if (this.systemSymbolMap.has(node.name)) {
                    return this.systemSymbolMap.get(node.name);
                }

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
                // Check if the object is a short alias (e.g. "Id")
                const resolved = ModuleRegistry.resolveCppNamespace(objStr);
                if (resolved) {
                    return `${resolved}::${node.member}`;
                }
                // Check if the object is an implicit unit singleton
                if (node.object.type === 'Identifier' && this.unitNames && this.unitNames.has(node.object.name) && !this.declaredVars.has(node.object.name)) {
                    return `${node.object.name}::instance()->${node.member}`;
                }

                if (node.member === 'length') {
                    return `${objStr}.size()`;
                }

                // If the object is a list (vector), member access should use . not ->
                // But we don't know the type.
                // However, System.Id returns .ports as a vector.
                if (node.member === 'ports') {
                     // ports is a member of AppDescriptor (shared_ptr)
                     return `${objStr}->ports`;
                }

                return `${objStr}->${node.member}`;
            }
            case 'CharacterLiteral': {
                return `'${node.value}'`;
            }
            case 'ListLiteral': {
                const elements = node.elements.map(e => this.visit(e)).join(', ');
                return `{${elements}}`;
            }
            case 'DictLiteral': {
                const pairs = node.pairs.map(p => `{${this.visit(p.key)}, ${this.visit(p.value)}}`).join(', ');
                return `{${pairs}}`;
            }
            case 'IndexAccess': {
                return `${this.visit(node.object)}[${this.visit(node.index)}]`;
            }
            case 'InterpolatedStringLiteral': {
                let cppExpr = '';
                for (const part of node.parts) {
                    if (part.type === 'text') {
                        if (part.value.length > 0) cppExpr += (cppExpr ? ' + ' : '') + `std::string("${part.value}")`;
                    } else if (part.type === 'expression') {
                        const valStr = this.visit(part.value);
                        cppExpr += (cppExpr ? ' + ' : '') + `Horizon::horizon_to_string(${valStr})`;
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
            case 'VoidLiteral': return 'Horizon::System::Signal{}';
            case 'UnaryExpression': return `${node.operator}${this.visit(node.operand)}`;
            case 'BinaryExpression': return `(${this.visit(node.left)} ${node.operator} ${this.visit(node.right)})`;
            case 'LambdaExpression': {
                const params = node.parameters.map(p => `${this.mapType(p.varType)} ${p.name}`).join(', ');
                const retType = this.mapType(node.returnType || 'void');
                const retTypeStr = ` -> ${retType}`;
                this.indentLevel++;
                let body = node.body.map(s => this.visit(s)).filter(Boolean).map(s => this.indent() + s + ';').join('\n');
                if (retType === 'Horizon::System::Signal' && !body.includes('return ')) {
                    body += `\n${this.indent()}return {};`;
                }
                this.indentLevel--;
                const capture = this.currentUnitName ? '=, this' : '=';
                return `([${capture}](${params})${retTypeStr} {\n${body}\n${this.indent()}})`;
            }
            case 'IfStatement': {
                let testStr = this.visit(node.test);
                let code = `if (${testStr}) {\n`;
                this.indentLevel++;
                for (const stmt of node.consequent) {
                    let s = this.visit(stmt);
                    if (s) code += this.indent() + s + ';\n';
                }
                this.indentLevel--;
                code += this.indent() + "}";
                if (node.alternate) {
                    // Check if alternate is an IfStatement (for else if)
                    if (node.alternate.length === 1 && node.alternate[0].type === 'IfStatement') {
                        code += ` else ${this.visit(node.alternate[0])}`;
                    } else {
                        code += ` else {\n`;
                        this.indentLevel++;
                        for (const stmt of node.alternate) {
                            let s = this.visit(stmt);
                            if (s) code += this.indent() + s + ';\n';
                        }
                        this.indentLevel--;
                        code += this.indent() + "}";
                    }
                }
                return code;
            }
            case 'ForInStatement': {
                const iterable = this.visit(node.iterable);
                const id = node.id;
                const oldVars = new Set(this.declaredVars);
                this.declaredVars.add(id);
                this.indentLevel++;
                const body = node.body.map(s => this.visit(s)).filter(Boolean).map(s => this.indent() + s + ';').join('\n');
                this.indentLevel--;
                this.declaredVars = oldVars;
                return `for (auto& ${id} : ${iterable}) {\n${body}\n${this.indent()}}`;
            }
            case 'WhileStatement': {
                let code = `while (${this.visit(node.test)}) {\n`;
                this.indentLevel++;
                for (const stmt of node.body) {
                    let s = this.visit(stmt);
                    if (s) code += this.indent() + s + ';\n';
                }
                this.indentLevel--;
                code += this.indent() + "}";
                return code;
            }
            case 'ForStatement': {
                let init = node.init ? this.visit(node.init) : '';
                let test = node.test ? this.visit(node.test) : '';
                let update = node.update ? this.visit(node.update) : '';
                let code = '';
                if (node.isParallelRequested) {
                    code += this.indent() + `// Requested PARALLEL (Independent: ${node.isDataIndependent})\n`;
                }
                code += this.indent() + `for (${init}; ${test}; ${update}) {\n`;
                this.indentLevel++;
                for (const stmt of node.body) {
                    let s = this.visit(stmt);
                    if (s) code += this.indent() + s + ';\n';
                }
                this.indentLevel--;
                code += this.indent() + "}";
                return code;
            }
            case 'UpdateExpression':
                return `${this.visit(node.argument)}${node.operator}`;
            case 'BreakStatement':
                return 'break';
            case 'ContinueStatement':
                return 'continue';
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
