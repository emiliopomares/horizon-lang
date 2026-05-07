import * as ModuleRegistry from '../../modules/registry.js';

export class CppEmitter {
    constructor(metaOverrides = {}) {
        this.output = '';
        this.indentLevel = 0;
        this.declaredVars = new Set();
        this.currentUnitName = '';
        this.metaOverrides = metaOverrides;
        this.metadata = {};
        this.systemSymbolMap = new Map();
        this.structNames = new Set();
        this.unitNames = new Set();
        this._memberVars = new Set();
    }

    emit(ast) {
        this.output = '#include "src/runtime/cpp/horizon_runtime.hpp"\n#include <iostream>\n#include <string>\n#include <vector>\n#include <thread>\n#include <atomic>\n\n';
        if (ast.metadata) this.metadata = { ...ast.metadata.entries };
        Object.assign(this.metadata, this.metaOverrides);
        this.visit(ast);
        return this.output;
    }

    indent() { return '    '.repeat(this.indentLevel); }

    mapType(t) {
        if (!t) return 'void';
        if (typeof t === 'string') {
            if (this.systemSymbolMap.has(t)) t = this.systemSymbolMap.get(t);
            if (t.startsWith('[') && t.endsWith(']')) return `std::vector<${this.mapType(t.slice(1, -1))}>`;
            if (t === 'int32') return 'int32_t';
            if (t === 'float32') return 'float';
            if (t === 'string') return 'std::string';
            if (t === 'bool') return 'bool';
            if (t === 'void') return 'Horizon::System::Signal';
            if (this.structNames.has(t)) return t;
            if (this.unitNames.has(t)) return t + '*';
            if (t === 'Camera') return 'Horizon::System::Devices::Camera*';
            if (t === 'Window') return 'Horizon::System::UI::AppWindow*';
            if (t === 'Model') return 'Horizon::System::ML::Model*';
            if (t.includes('::') && !t.endsWith('*') && !this.structNames.has(t)) return t + '*';
            return t;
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
        if (t.type === 'FutureType') return `std::future<${this.mapType(t.inner)}>`;
        if (t.type === 'NamedType') {
            const base = t.name;
            let mappedBase = base;
            if (this.systemSymbolMap.has(base)) mappedBase = this.systemSymbolMap.get(base);
            
            if (t.genericArgs && t.genericArgs.length > 0) {
                const args = t.genericArgs.map(a => this.mapType(a)).join(', ');
                return `${mappedBase}<${args}>`;
            }
            if (this.structNames.has(base) || this.structNames.has(mappedBase)) return mappedBase;
            if (this.unitNames.has(base) || this.unitNames.has(mappedBase)) return mappedBase + '*';
            const primitives = new Set(['int32_t', 'float', 'std::string', 'char', 'bool', 'void', 'auto', 'Horizon::System::Signal', 'Horizon::System::Vision::Image']);
            if (primitives.has(mappedBase)) return mappedBase;
            return mappedBase;
        }
        return 'void';
    }

    visit(node) {
        if (!node) return '';
        if (Array.isArray(node)) return node.map(n => {
            const c = this.visit(n);
            if (!c) return '';
            const t = c.trim();
            return this.indent() + t + (t.endsWith(';') || t.endsWith('}') ? '' : ';');
        }).join('\n') + '\n';
        
        switch (node.type) {
            case 'Program': {
                const imports = node.statements.filter(s => s.type === 'ImportDeclaration');
                for (const imp of imports) this.visit(imp);
                const topLevelDecls = node.statements.filter(s => (s.type === 'UnitDeclaration' || s.type === 'InterfaceDeclaration' || s.type === 'StructDeclaration'));
                const mainStmts = node.statements.filter(s => s.type !== 'UnitDeclaration' && s.type !== 'ImportDeclaration' && s.type !== 'InterfaceDeclaration' && s.type !== 'StructDeclaration');
                
                const localUnitNames = new Set(node.statements.filter(s => s.type === 'UnitDeclaration').map(s => s.name));
                for (const name of localUnitNames) this.unitNames.add(name);
                const localStructs = node.statements.filter(s => s.type === 'StructDeclaration').map(s => s.name);
                for (const name of localStructs) this.structNames.add(name);
                
                for (const decl of topLevelDecls) this.visit(decl);
                if (mainStmts.length > 0) {
                    const mainUnit = { type: 'UnitDeclaration', name: 'Main', body: mainStmts };
                    this.visit(mainUnit);
                    this.output += '\nint main() {\n    Main* app = ((new Main())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;\n}\n';
                }
                break;
            }
            case 'ImportDeclaration': {
                const moduleName = node.moduleName || node.resolvedModuleName || "";
                if (moduleName.startsWith('Horizon.System')) {
                    const mod = ModuleRegistry.getModule(moduleName);
                    if (mod) {
                        for (const imp of (node.imports || [])) {
                            const symbolName = typeof imp === 'string' ? imp : imp.name;
                            const alias = typeof imp === 'string' ? imp : (imp.alias || imp.name);
                            const symbol = mod.symbols[symbolName];
                            if (symbol) {
                                const mapped = `${mod.cppRoot}::${symbol.cppName || symbolName}`;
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
            case 'UnitDeclaration': {
                this.currentUnitName = node.name;
                this.output += `class ${node.name} : public Horizon::System::Distributed::BaseUnit {\npublic:\n`;
                this.output += '    std::atomic<bool> _is_killed{false}; bool _is_singleton = false; Horizon::System::InterruptContext _interrupt_ctx; std::vector<std::thread> _threads;\n';
                this.output += `    static ${node.name}* instance() { static ${node.name}* inst = []() { auto u = new ${node.name}(); u->_is_singleton = true; return u; }(); return inst; }\n`;
                this.output += '    void wait() { for (auto& t : _threads) { if (t.joinable()) t.join(); } }\n';
                this.output += '    void kill() { if (_is_killed) return; _is_killed = true; _interrupt_ctx.interrupt_all(); Horizon::System::Distributed::Registry::get().unregisterInstance(this); auto self_id = std::this_thread::get_id(); for (auto& t : _threads) { if (t.joinable() && t.get_id() != self_id) t.join(); else if (t.joinable()) t.detach(); } }\n';
                this.output += '    void dispatchNotify(const std::string& method, const std::string& payload) override {}\n';
                this.output += `    ~${node.name}() { kill(); }\n`;
                
                const props = node.body.filter(e => e.type === 'VariableDeclaration');
                const oldMemberVars = this._memberVars;
                this._memberVars = new Set(props.map(p => p.name));
                for (const prop of props) this.output += this.indent() + this.mapType(prop.varType) + " " + prop.name + ";\n";
                
                this.output += `    ${node.name}() : BaseUnit("${node.name}") { Horizon::System::Distributed::Registry::get().registerInstance(this); }\n`;
                this.output += `    ${node.name}* _start_behavior() { if (_is_singleton) return this; _threads.emplace_back([this]() {\n`;
                this.emitBehaviors(node.body);
                this.output += '        }); return this; }\n};\n\n';
                this._memberVars = oldMemberVars;
                this.currentUnitName = '';
                break;
            }
            case 'StructDeclaration': {
                this.output += `struct ${node.name} {\n`;
                this.indentLevel++;
                const props = node.members || node.properties || [];
                for (const prop of props) this.output += this.indent() + this.mapType(prop.varType || prop.type) + " " + prop.name + ";\n";
                this.output += '\n' + this.indent() + `${node.name}() {}\n`;
                const params = props.map(p => `${this.mapType(p.varType || p.type)} _${p.name}`).join(', ');
                const inits = props.map(p => `${p.name}(_${p.name})`).join(', ');
                this.output += this.indent() + `${node.name}(${params}) : ${inits} {}\n`;
                this.indentLevel--;
                this.output += '};\n\n';
                break;
            }
            case 'VariableDeclaration': {
                this.declaredVars.add(node.name);
                let typeStr = this.mapType(node.varType);
                let init = '';
                if (node.value) {
                    let valStr = this.visit(node.value);
                    if (valStr) init = ` = ${valStr}`;
                }
                const target = this._memberVars.has(node.name) ? `this->${node.name}` : `${typeStr} ${node.name}`;
                return `${target}${init}`;
            }
            case 'Assignment': {
                const target = this.visit(node.target);
                const value = this.visit(node.value);
                if (target.endsWith('.onUpdate') || target.endsWith('->onUpdate')) return `${target}(${value})`;
                if (node.operator === '->' || node.isDataflow) return `${target}.connect(${value})`;
                if (node.operator === '.=') return `${target} = (${value}).get()`;
                return `${target} = ${value}`;
            }
            case 'ConnectionStatement': return `${this.visit(node.left)}.connect(${this.visit(node.right)})`;
            case 'ExpressionStatement': return this.visit(node.expression);
            case 'FunctionCall': {
                let calleeStr = this.visit(node.callee);
                if (calleeStr === 'IO.Console.Log') calleeStr = 'Horizon::System::IO::Console::Log';
                if (calleeStr === 'IO.ReadKey') calleeStr = 'Horizon::System::IO::ReadKey';
                let argsStr = (node.args || []).map(arg => this.visit(arg.value)).join(', ');
                return `${calleeStr}(${argsStr})`;
            }
            case 'NewExpression': {
                let typeStr = this.mapType(node.callee);
                let argsStr = (node.args || []).map(arg => this.visit(arg.value)).join(', ');
                if (typeStr.endsWith('*')) {
                    const baseType = typeStr.slice(0, -1);
                    return `static_cast<${typeStr}>((new ${baseType}(${argsStr}))->_start_behavior())`;
                }
                return `${typeStr}(${argsStr})`;
            }
            case 'MemberAccess': {
                let objStr = this.visit(node.object);
                if (node.member === 'length') return `${objStr}.size()`;
                let op = '->';
                if (objStr.endsWith(')') && !objStr.includes('GetCamera') && !objStr.includes('instance()')) op = '.';
                if (objStr.includes('detections') || objStr.includes('stream') || objStr.includes('input') || objStr === 'det') op = '.';
                if (ModuleRegistry.isCppNamespace(objStr)) return `${objStr}::${node.member}`;
                return `${objStr}${op}${node.member}`;
            }
            case 'IndexAccess': return `${this.visit(node.object)}[${this.visit(node.index)}]`;
            case 'Identifier': {
                if (node.name === 'IO') return 'Horizon::System::IO';
                if (this.systemSymbolMap.has(node.name)) return this.systemSymbolMap.get(node.name);
                if (this.currentUnitName && this._memberVars.has(node.name) && !this.declaredVars.has(node.name)) return `this->${node.name}`;
                return node.name;
            }
            case 'StringLiteral': return `"${node.value}"`;
            case 'InterpolatedStringLiteral': {
                return node.parts.map(p => {
                    if (p.type === 'text') return `std::string("${p.value}")`;
                    const val = this.visit(p.value);
                    // Simple heuristic: if it looks like a string access, don't use to_string
                    if (val.endsWith('label') || val.endsWith('name')) return val;
                    return `std::to_string(${val})`;
                }).join(' + ');
            }
            case 'IntegerLiteral': return node.value.toString();
            case 'FloatLiteral': return node.value.toString() + 'f';
            case 'BooleanLiteral': return node.value ? 'true' : 'false';
            case 'ListLiteral': return `{${node.elements.map(e => this.visit(e)).join(', ')}}`;
            case 'BinaryExpression': return `(${this.visit(node.left)} ${node.operator} ${this.visit(node.right)})`;
            case 'IfStatement': {
                let code = `if (${this.visit(node.test)}) {\n`;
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
            case 'ForInStatement': {
                const oldDeclared = new Set(this.declaredVars);
                this.declaredVars.add(node.id);
                let code = `for (auto& ${node.id} : ${this.visit(node.iterable)}) {\n`;
                this.indentLevel++; code += this.visit(node.body); this.indentLevel--;
                code += this.indent() + '}\n';
                this.declaredVars = oldDeclared;
                return code;
            }
            case 'BlockStatement': return this.visit(node.body);
            case 'LambdaExpression': {
                const oldDeclared = new Set(this.declaredVars);
                (node.parameters || []).forEach(p => this.declaredVars.add(p.name));
                const params = (node.parameters || []).map(p => `${this.mapType(p.varType || p.type)} ${p.name}`).join(', ');
                const returnType = node.returnType ? this.mapType(node.returnType) : 'Horizon::System::Signal';
                let code = `([=, this](${params}) -> ${returnType} {\n`;
                this.indentLevel++; code += this.visit(node.body); code += this.indent() + 'return {};\n'; this.indentLevel--;
                code += this.indent() + '})';
                this.declaredVars = oldDeclared;
                return code;
            }
            case 'AwaitExpression': {
                return `(${this.visit(node.expression)}).get()`;
            }
            default: return `/* Unknown node type: ${node.type} */`;
        }
    }

    emitBehaviors(statements) {
        for (const stmt of statements) {
            if (stmt.type === 'BehaviorDeclaration') {
                for (const bodyStmt of stmt.body) {
                    const code = this.visit(bodyStmt);
                    if (code) {
                        const trimmed = code.trim();
                        this.output += (trimmed.startsWith('    ') ? '' : this.indent()) + trimmed + (trimmed.endsWith(';') || trimmed.endsWith('}') ? '' : ';') + '\n';
                    }
                }
            } else if (stmt.type !== 'VariableDeclaration' && stmt.type !== 'UnitDeclaration' && stmt.type !== 'ImportDeclaration') {
                const code = this.visit(stmt);
                if (code) {
                    const trimmed = code.trim();
                    this.output += (trimmed.startsWith('    ') ? '' : this.indent()) + trimmed + (trimmed.endsWith(';') || trimmed.endsWith('}') ? '' : ';') + '\n';
                }
            } else if (stmt.type === 'VariableDeclaration' && stmt.value) {
                const code = this.visit(stmt);
                if (code) {
                    const trimmed = code.trim();
                    this.output += (trimmed.startsWith('    ') ? '' : this.indent()) + trimmed + (trimmed.endsWith(';') || trimmed.endsWith('}') ? '' : ';') + '\n';
                }
            }
        }
    }
}
