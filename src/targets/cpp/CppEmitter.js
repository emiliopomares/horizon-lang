import * as ModuleRegistry from '../../modules/registry.js';
import { pluginRegistry } from '../../plugins/registry.js';

export class CppEmitter {
    constructor(metaOverrides = {}) {
        this.output = '';
        this.indentLevel = 0;
        this.declaredVars = new Set();
        this.currentUnitName = '';
        this.metaOverrides = metaOverrides;
        this.metadata = {};
        this.systemSymbolMap = new Map([
            ['__horizon_exception_engine', 'Horizon::System::__horizon_exception_engine']
        ]);
        this.structNames = new Set();
        this.unitNames = new Set();
        this._memberVars = new Set();
        this.varTypeMap = new Map(); // varName -> mapped C++ type string
        this.currentPath = [];
        this._inBehavior = false;
    }

    _collectLabels(node, labels = []) {
        if (!node) return labels;
        if (node.type === 'NamedBlockDeclaration') {
            labels.push(node.fullStateName || node.name);
            for (const s of node.body) this._collectLabels(s, labels);
        } else if (Array.isArray(node)) {
            for (const s of node) this._collectLabels(s, labels);
        } else if (node.body && Array.isArray(node.body)) {
            for (const s of node.body) this._collectLabels(s, labels);
        }
        return labels;
    }

    _endsInJump(body) {
        if (!body || body.length === 0) return false;
        const last = body[body.length - 1];
        if (last.type === 'GotoStatement' || last.type === 'ReturnStatement' || last.type === 'GuardGotoStatement') return true;
        if (last.type === 'BlockStatement') return this._endsInJump(last.body);
        return false;
    }

    _isUnitType(t) {
        if (!t) return false;
        const uiTypes = new Set(['UI.Window', 'UI.Video', 'UI.Text', 'UI.BoundingBox', 'UI.StackLayout', 'UI.FillLayout', 'UI.Slider', 'UI.HorizontalLayout', 'UI.VerticalLayout', 'Window', 'Video', 'Text', 'BoundingBox', 'StackLayout', 'FillLayout', 'Slider', 'HorizontalLayout', 'VerticalLayout']);
        if (this.unitNames.has(t) || t === 'Camera' || t === 'Window' || t === 'Model' || t === 'Resize' || t === 'Saturation' || uiTypes.has(t)) {
            return true;
        }
        for (const plugin of pluginRegistry.plugins) {
            if (plugin.cpp && plugin.cpp.types && plugin.cpp.types[t]) {
                if (plugin.cpp.types[t].endsWith('*')) return true;
            }
        }
        return false;
    }

    emit(ast) {
        this.output = '#include "src/runtime/cpp/horizon_runtime.hpp"\n#include <iostream>\n#include <string>\n#include <vector>\n#include <thread>\n#include <atomic>\n\n';
        for (const plugin of pluginRegistry.plugins) {
            if (plugin.cpp && plugin.cpp.header) {
                this.output += `#include "${plugin.cpp.header}"\n`;
            }
        }
        if (ast.metadata) this.metadata = { ...ast.metadata.entries };
        Object.assign(this.metadata, this.metaOverrides);
        this.visit(ast);
        return this.output;
    }

    getExpressionType(expr) {
        if (!expr) return null;
        if (expr.type === 'Identifier') {
            if (expr.name === 'this') return `${this.currentUnitName}*`;
            return this.varTypeMap.get(expr.name) || this.varTypeMap.get(`${this.currentUnitName}.${expr.name}`);
        }
        if (expr.type === 'MemberAccess') {
            const objType = this.getExpressionType(expr.object);
            if (objType) {
                const className = objType.endsWith('*') ? objType.slice(0, -1) : objType;
                const lastDoubleColon = className.lastIndexOf('::');
                const baseClassName = lastDoubleColon !== -1 ? className.slice(lastDoubleColon + 2) : className;
                return this.varTypeMap.get(`${baseClassName}.${expr.member}`) || 
                       this.varTypeMap.get(`${className}.${expr.member}`);
            }
        }
        if (expr.type === 'IndexAccess') {
            const objType = this.getExpressionType(expr.object);
            if (objType && (objType.startsWith('HorizonList<') || objType.startsWith('Horizon::HorizonList<'))) {
                return objType.slice(objType.indexOf('<') + 1, objType.lastIndexOf('>'));
            }
        }
        return null;
    }

    indent() { return '    '.repeat(this.indentLevel); }

    mapType(t) {
        if (!t) return 'void';
        if (typeof t === 'string') {
            t = t.trim();
            for (const plugin of pluginRegistry.plugins) {
                if (plugin.cpp && plugin.cpp.types && plugin.cpp.types[t]) {
                    return plugin.cpp.types[t];
                }
            }
            if (this.systemSymbolMap.has(t)) t = this.systemSymbolMap.get(t);
            
            if (t.startsWith('Future<') && t.endsWith('>')) {
                const inner = t.slice(7, -1);
                const mappedInner = (inner === 'void') ? 'void' : this.mapType(inner);
                return `std::future<${mappedInner}>`;
            }

            if (t.includes('<') && t.endsWith('>')) {
                const openIdx = t.indexOf('<');
                const base = t.substring(0, openIdx);
                const inner = t.substring(openIdx + 1, t.length - 1);
                const mappedBase = this.mapType(base).replace('*', '');
                const mappedInner = inner.split(',').map(s => this.mapType(s.trim())).join(', ');
                let res = `${mappedBase}<${mappedInner}>`;
                if (this._isUnitType(base) || this._isUnitType(mappedBase) || (base === 'SwitchOut' || base === 'FanOut' || base === 'Conduit' || base === 'SwitchIn')) res += '*';
                return res;
            }

            if (t.startsWith('[') && t.endsWith(']')) return `Horizon::HorizonList<${this.mapType(t.slice(1, -1))}>`;
            if (t.startsWith('Future<') && t.endsWith('>')) {
                const inner = t.slice(7, -1);
                const mappedInner = (inner === 'void') ? 'void' : this.mapType(inner);
                return `std::future<${mappedInner}>`;
            }
            if (t.startsWith('{') && t.endsWith('}')) {
                const parts = t.slice(1, -1).split(',').map(s => s.trim());
                if (parts.length === 2) {
                    return `Horizon::HorizonMap<${this.mapType(parts[0])}, ${this.mapType(parts[1])}>`;
                }
            }
            if (t.startsWith('outlet ')) return `Horizon::System::Dataflow::Outlet<${this.mapType(t.slice(7).trim())}>`;
            if (t.startsWith('inlet ')) return `Horizon::System::Dataflow::Inlet<${this.mapType(t.slice(6).trim())}>`;
            if (t === 'int8') return 'int8_t';
            if (t === 'int16') return 'int16_t';
            if (t === 'int32' || t === 'Int32' || t === 'int') return 'int32_t';
            if (t === 'int64') return 'int64_t';
            if (t === 'uint8') return 'uint8_t';
            if (t === 'uint16') return 'uint16_t';
            if (t === 'uint32') return 'uint32_t';
            if (t === 'uint64') return 'uint64_t';
            if (t === 'float32' || t === 'Float32' || t === 'float') return 'float';
            if (t === 'float64' || t === 'double') return 'double';
            if (t === 'complex32') return 'std::complex<float>';
            if (t === 'complex64') return 'std::complex<double>';
            if (t === 'quat32') return 'Horizon::System::Math::Quaternion<float>';
            if (t === 'quat64') return 'Horizon::System::Math::Quaternion<double>';
            if (t === 'string' || t === 'String') return 'std::string';
            if (t === 'bool' || t === 'Bool') return 'bool';
            if (t === 'void') return 'Horizon::System::Signal';
            if (t === 'Exception') return 'Horizon::System::Exception';
            if (t === 'ValueError' || t === 'RuntimeException' || t === 'ArithmeticException' || t === 'NullReferenceException') return 'Horizon::System::Exception';
            if (this.structNames.has(t)) return t;
            if (this.unitNames.has(t)) return t + '*';
            if (t === 'BaseUnit') return 'Horizon::System::Distributed::BaseUnit*';
            if (t === 'Type') return 'Horizon::System::Type';
            if (t === 'Camera') return 'Horizon::System::Devices::Camera*';
            if (t === 'Window') return 'Horizon::UI::AppWindow*';
            if (t === 'Model') return 'Horizon::System::ML::Model*';
            if (t === 'Resize') return 'Horizon::Image::Resize*';
            if (t === 'Saturation') return 'Horizon::Image::Saturation*';
            if (t === 'Crop') return 'Horizon::Image::Crop*';
            if (t === 'Transform') return 'Horizon::Image::Transform*';
            if (t === 'UI.Window' || t === 'Window') return 'Horizon::UI::AppWindow*';
            if (t === 'UI.Video' || t === 'Video') return 'Horizon::UI::Video*';
            if (t === 'UI.Text' || t === 'Text') return 'Horizon::UI::Text*';
            if (t === 'UI.BoundingBox' || t === 'BoundingBox') return 'Horizon::UI::BoundingBox*';
            if (t === 'UI.StackLayout' || t === 'StackLayout') return 'Horizon::UI::StackLayout*';
            if (t === 'UI.FillLayout' || t === 'FillLayout') return 'Horizon::UI::FillLayout*';
            if (t === 'UI.Slider' || t === 'Slider') return 'Horizon::UI::Slider*';
            if (t === 'UI.HorizontalLayout' || t === 'HorizontalLayout') return 'Horizon::UI::HorizontalLayout*';
            if (t === 'UI.VerticalLayout' || t === 'VerticalLayout') return 'Horizon::UI::VerticalLayout*';
            if (t === 'UI2D.FrameBufferCanvas' || t === 'FrameBufferCanvas') return 'Horizon::UI::FrameBufferCanvas*';
            if (t === 'UI2D.Sprite' || t === 'Sprite') return 'Horizon::UI::Sprite*';
            if (t === 'Tensor') return 'Horizon::System::ML::Tensor';
            if (t === 'VisionDetection') return 'Horizon::System::ML::VisionDetection';
            if (t.includes('::') && !t.endsWith('*') && !this.structNames.has(t)) return t + '*';
            return t;
        }
        if (t.type === 'ListType') return `Horizon::HorizonList<${this.mapType(t.inner)}>`;
        if (t.type === 'DictType') return `Horizon::HorizonMap<${this.mapType(t.key)}, ${this.mapType(t.value)}>`;
        if (t.type === 'OutletType') return `Horizon::System::Dataflow::Outlet<${this.mapType(t.inner)}>`;
        if (t.type === 'InletType') return `Horizon::System::Dataflow::Inlet<${this.mapType(t.inner)}>`;
        if (t.type === 'VoidType') return 'Horizon::System::Signal';
        if (t.type === 'Int32Type') return 'int32_t';
        if (t.type === 'Float32Type') return 'float';
        if (t.type === 'StringType') return 'std::string';
        if (t.type === 'BoolType') return 'bool';
        if (t.type === 'CharType') return 'char';
        if (t.type === 'AutoType') return 'auto';
        if (t.type === 'FutureType') {
            const inner = t.inner;
            const innerStr = (inner === 'void' || (inner && inner.type === 'VoidType')) ? 'void' : this.mapType(inner);
            return `std::future<${innerStr}>`;
        }
        if (t.type === 'TupleType') {
            const elements = t.elements.map(e => this.mapType(e)).join(', ');
            return `std::tuple<${elements}>`;
        }
        if (t.type === 'FunctionType') {
            const paramTypes = t.paramTypes.map(p => this.mapType(p)).join(', ');
            const retType = (t.returnType === 'void' || (t.returnType && t.returnType.type === 'VoidType')) ? 'void' : this.mapType(t.returnType);
            return `std::function<${retType}(${paramTypes})>`;
        }
        if (t.type === 'NamedType') {
            const base = t.name;
            if (base === 'function') {
                const args = (t.genericArgs || []).map(a => this.mapType(a));
                return `std::function<void(${args.join(', ')})>`;
            }
            let mappedBase = base;
            if (base === 'Exception') mappedBase = 'Horizon::System::Exception';
            else if (this.systemSymbolMap.has(base)) mappedBase = this.systemSymbolMap.get(base);
            if (t.genericArgs && t.genericArgs.length > 0) {
                const args = t.genericArgs.map(a => this.mapType(a)).join(', ');
                if (this.unitNames.has(base) || this.unitNames.has(mappedBase)) return `${mappedBase}<${args}>*`;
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

    /**
     * Emit an operand for await_join/await_race.
     * If the operand is itself a join/race expression (nested grouping), wrap it in
     * std::async so it becomes a proper future before being passed to the outer operator.
     */
    _emitAsyncOperand(op) {
        if (op.type === 'AsyncJoinExpression') {
            // Wrap the inner join in a std::async lambda → produces Future<tuple<...>>
            const threadName = this._currentThreadName;
            const prefix = (this._inBehavior === true) ? '_self_ptr' : 'this';
            const reqState = threadName ? `${prefix}->_requested_state_${threadName}` : `std::string("")`;
            const innerParts = op.operands.map(o => this._emitAsyncOperand(o));
            return `std::async(std::launch::async, [&](){ return Horizon::System::await_join(${prefix}, ${reqState}, ${innerParts.join(', ')}); })`;
        }
        if (op.type === 'AsyncRaceExpression') {
            const threadName = this._currentThreadName;
            const prefix = (this._inBehavior === true) ? '_self_ptr' : 'this';
            const reqState = threadName ? `${prefix}->_requested_state_${threadName}` : `std::string("")`;
            const innerParts = op.operands.map(o => this._emitAsyncOperand(o));
            return `std::async(std::launch::async, [&](){ return Horizon::System::await_race(${prefix}, ${reqState}, ${innerParts.join(', ')}); })`;
        }
        if (op.type === 'FunctionCall') {
            return `[&](){ return ${this.visit(op)}; }`;
        }
        return this.visit(op);
    }

    visit(node) {
        if (!node) return '';
        if (Array.isArray(node)) return node.map(n => {
            const c = this.visit(n);
            if (!c) return '';
            const t = c.trim();
            const needsSemicolon = !t.endsWith(';') && !t.endsWith('}') || t.includes(' = ');
            return this.indent() + t + (needsSemicolon ? ';' : '');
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
                    const entryUnitName = "__HorizonEntry";
                    this.unitNames.add(entryUnitName);
                    const unitVars = mainStmts
                        .filter(s => (s.type === 'VariableDeclaration' && s.value) || (s.type === 'Assignment' && s.target.type === 'Identifier'))
                        .filter(s => {
                            if (s.type === 'VariableDeclaration') {
                                const t = s.varType?.name || s.varType;
                                return this._isUnitType(t);
                            } else {
                                if (s.value && s.value.type === 'NewExpression') {
                                    const t = s.value.callee.name || s.value.callee;
                                    return this._isUnitType(t);
                                }
                                return false;
                            }
                        });
                    const unitVarNames = unitVars.map(s => s.type === 'VariableDeclaration' ? s.name : s.target.name);
                    const synthesizedMembers = unitVars
                        .filter(s => s.type === 'Assignment')
                        .map(s => {
                            const typeStr = s.value.callee.name || s.value.callee;
                            return { type: 'VariableDeclaration', name: s.target.name, varType: typeStr };
                        });
                    const mainUnit = { type: 'UnitDeclaration', name: entryUnitName, body: [...synthesizedMembers, ...mainStmts], _waitVars: unitVarNames };
                    this.visit(mainUnit);
                    
                    const metadata = node.metadata?.entries || {};
                    const _getVal = (val) => {
                        if (!val) return val;
                        if (val.type === 'StringLiteral') return val.value;
                        if (val.type === 'ListLiteral') return val.elements.map(e => _getVal(e));
                        return val;
                    };
                    const appId = _getVal(metadata.appid) || "local";
                    const groups = _getVal(metadata.broadcastGroups);
                    
                    let defaultGroupsStr = "";
                    if (groups) {
                        if (Array.isArray(groups)) {
                            defaultGroupsStr = groups.map(g => `"${g}"`).join(', ');
                        } else {
                            defaultGroupsStr = `"${groups}"`;
                        }
                    } else {
                        defaultGroupsStr = `"*"`
                    }

                    this.output += `\nint main(int argc, char** argv) {\n`;
                    this.output += `    auto& dm = Horizon::System::Distributed::DiscoveryManager::get();\n`;
                    this.output += `    std::string finalAppId = "${appId}";\n`;
                    this.output += `    std::vector<std::string> defaultGroups = { ${defaultGroupsStr} };\n`;
                    this.output += `    bool groupsOverridden = false;\n`;
                    this.output += `    std::vector<std::string> cmdGroups;\n`;
                    this.output += `\n`;
                    this.output += `    auto parseGroups = [&](std::string val) {\n`;
                    this.output += `        groupsOverridden = true;\n`;
                    this.output += `        std::string clean = "";\n`;
                    this.output += `        for (char c : val) {\n`;
                    this.output += `            if (c != '[' && c != ']' && c != '"' && c != '\\'' && c != ' ') clean += c;\n`;
                    this.output += `        }\n`;
                    this.output += `        std::stringstream ss(clean);\n`;
                    this.output += `        std::string segment;\n`;
                    this.output += `        while (std::getline(ss, segment, ',')) {\n`;
                    this.output += `            if (!segment.empty()) cmdGroups.push_back(segment);\n`;
                    this.output += `        }\n`;
                    this.output += `    };\n`;
                    this.output += `\n`;
                    this.output += `    for (int i = 1; i < argc; ++i) {\n`;
                    this.output += `        std::string arg = argv[i];\n`;
                    this.output += `        if ((arg == "-a" || arg == "--appid") && i + 1 < argc) {\n`;
                    this.output += `            finalAppId = argv[++i];\n`;
                    this.output += `        } else if (arg.rfind("--appid=", 0) == 0) {\n`;
                    this.output += `            finalAppId = arg.substr(8);\n`;
                    this.output += `        } else if ((arg == "-b" || arg == "--broadcastGroups") && i + 1 < argc) {\n`;
                    this.output += `            parseGroups(argv[++i]);\n`;
                    this.output += `        } else if (arg.rfind("--broadcastGroups=", 0) == 0) {\n`;
                    this.output += `            parseGroups(arg.substr(18));\n`;
                    this.output += `        } else {\n`;
                    this.output += `            if (arg.rfind("-", 0) != 0) {\n`;
                    this.output += `                cmdGroups.push_back(arg);\n`;
                    this.output += `                groupsOverridden = true;\n`;
                    this.output += `            }\n`;
                    this.output += `        }\n`;
                    this.output += `    }\n`;
                    this.output += `\n`;
                    this.output += `    dm.localAppId = finalAppId;\n`;
                    this.output += `    if (groupsOverridden) {\n`;
                    this.output += `        for (const auto& g : cmdGroups) dm.attachGroup(g);\n`;
                    this.output += `    } else {\n`;
                    this.output += `        for (const auto& g : defaultGroups) dm.attachGroup(g);\n`;
                    this.output += `    }\n`;
                    this.output += `    ${entryUnitName}* app = ((new ${entryUnitName}())->_start_behavior()); app->wait(); app->kill(); delete app; return 0;\n}\n`;
                } else {
                    this.output += '\nint main() { return 0; }\n';
                }
                break;
            }
            case 'ImportDeclaration': {
                const moduleName = node.moduleName || node.resolvedModuleName || "";
                if (moduleName.startsWith('Horizon.') || ModuleRegistry.getModule(moduleName)) {
                    for (const imp of (node.imports || [])) {
                        const symbolName = typeof imp === 'string' ? imp : imp.name;
                        const alias = typeof imp === 'string' ? imp : (imp.alias || imp.name);

                        const subMod = ModuleRegistry.getModule(`${moduleName}.${symbolName}`) ||
                                       ModuleRegistry.getModule(symbolName);
                        if (subMod && subMod.cppRoot) {
                            this.systemSymbolMap.set(alias, subMod.cppRoot);
                            continue;
                        }

                        const mod = ModuleRegistry.getModule(moduleName);
                        if (mod && mod.symbols) {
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
            case 'InterfaceDeclaration': {
                this.output += `class ${node.name} {\npublic:\n`;
                this.output += `    virtual ~${node.name}() {}\n`;
                for (const member of node.methods) {
                    if (member.type === 'MethodDeclaration') {
                        const params = (member.parameters || []).map(p => `${this.mapType(p.varType || p.type)} ${p.name}`).join(', ');
                        const retType = this.mapType(member.returnType);
                        this.output += `    virtual ${retType} ${member.name}(${params}) = 0;\n`;
                    }
                }
                this.output += '};\n\n';
                break;
            }
            case 'UnitDeclaration': {
                this.currentUnitName = node.name;
                const genericParams = node.genericParams || [];
                if (genericParams.length > 0) {
                    this.output += `template<${genericParams.map(p => `typename ${p}`).join(', ')}> `;
                }
                
                let baseClasses = node.baseTypes || [];
                let inheritanceCode = 'public Horizon::System::Distributed::BaseUnit';
                if (baseClasses.length > 0) {
                    inheritanceCode = baseClasses.map(b => `public ${b}`).join(', ');
                }
                
                this.output += `struct ${node.name} : ${inheritanceCode} {\n`;
                this.indentLevel++;
                
                const props = node.body.filter(e => e.type === 'VariableDeclaration');
                const methods = node.body.filter(e => e.type === 'MethodDeclaration');
                const oldMemberVars = this._memberVars;
                this._memberVars = new Set([...props.map(p => p.name), ...methods.map(m => m.name)]);
                for (const prop of props) {
                    let typeStr = this.mapType(prop.varType || prop.type);
                    this.varTypeMap.set(`${node.name}.${prop.name}`, typeStr);
                    const typeAlias = `_Type_${prop.name}`;
                    this.output += this.indent() + `using ${typeAlias} = ${typeStr};\n`;
                    this.output += this.indent() + `${typeAlias} ${prop.name};\n`;
                }

                // Emit _requested_state variables for each thread
                const behaviors = node.body.filter(e => e.type === 'BehaviorDeclaration');
                for (const b of behaviors) {
                    if (b.behaviorType === 'parallel') {
                        for (const thread of b.body.filter(s => s.type === 'NamedBlockDeclaration')) {
                            this.output += this.indent() + `std::string _requested_state_${thread.name};\n`;
                        }
                    } else if (b.body.some(s => s.type === 'NamedBlockDeclaration')) {
                        this.output += this.indent() + `std::string _requested_state_${node.name};\n`;
                    }
                }

                let ctorDecl = node.body.find(e => e.type === 'ConstructorDeclaration');
                if (!ctorDecl) {
                    this.output += `    static ${node.name}* instance() { static ${node.name}* inst = []() { auto u = new ${node.name}(); u->_is_singleton = true; return u; }(); return inst; }\n`;
                }
                this.output += '    void dispatchNotify(const std::string& method, const std::string& payload) override {\n';
                this.output += '        try {\n';
                for (const m of methods) {
                    if (m.visibility !== 'remote') continue;
                    const arg = (m.parameters && m.parameters.length > 0) ? `Horizon::horizon_from_string<${this.mapType(m.parameters[0].varType || m.parameters[0].type)}>(payload)` : "";
                    this.output += `            if (method == "${m.name}") { this->${m.name}(${arg}); return; }\n`;
                }
                this.output += '        } catch (...) {}\n';
                this.output += '    }\n';
                this.output += '    std::string dispatchRequest(const std::string& method, const std::string& payload) override {\n';
                this.output += '        try {\n';
                for (const m of methods) {
                    if (m.visibility !== 'remote') continue;
                    const retType = this.mapType(m.returnType);
                    if (retType === 'void' || retType === 'Horizon::System::Signal') continue;
                    const arg = (m.parameters && m.parameters.length > 0) ? `Horizon::horizon_from_string<${this.mapType(m.parameters[0].varType || m.parameters[0].type)}>(payload)` : "";
                    this.output += `            if (method == "${m.name}") { return Horizon::horizon_to_string(this->${m.name}(${arg})); }\n`;
                }
                this.output += '        } catch (...) {}\n';
                this.output += '        return "";\n';
                this.output += '    }\n';
                this.output += `    virtual ~${node.name}() {} \n`;
                
                for (const m of methods) {
                    const params = (m.parameters || []).map(p => `${this.mapType(p.varType || p.type)} ${p.name}`).join(', ');
                    let retType = this.mapType(m.returnType);
                    const isAsync = m.isAsync || (m.returnType && (m.returnType === 'Future' || (typeof m.returnType === 'string' && m.returnType.startsWith('Future<'))));
                    
                    if (isAsync && !retType.startsWith('std::future<')) {
                        const inner = (m.returnType === 'void' || (m.returnType && m.returnType.type === 'VoidType')) ? 'void' : retType;
                        retType = `std::future<${inner}>`;
                    }

                    this.currentReturnType = retType;
                    const overrideKeyword = m.override ? ' override' : '';
                    this.output += `    ${retType} ${m.name}(${params})${overrideKeyword} {\n`;
                    this.indentLevel++;
                    
                    const bodyCode = this.visit(m.body);
                    if (isAsync) {
                        this.output += this.indent() + `return std::async(std::launch::async, [=, this]() mutable {\n`;
                        this.indentLevel++;
                        if (bodyCode) this.output += bodyCode;
                        if (m.returnType === 'void' || (m.returnType && m.returnType.type === 'VoidType') || !m.returnType) {
                            this.output += this.indent() + 'return;\n';
                        }
                        this.indentLevel--;
                        this.output += this.indent() + '});\n';
                    } else {
                        if (bodyCode) this.output += bodyCode;
                        if (retType === 'Horizon::System::Signal') {
                            this.output += this.indent() + 'return {};\n';
                        }
                    }
                    
                    this.indentLevel--;
                    this.output += '    }\n';
                    this.currentReturnType = null;
                }

                if (ctorDecl) {
                    const params = (ctorDecl.parameters || []).map(p => `${this.mapType(p.varType || p.type)} _${p.name}`).join(', ');
                    let initList = (baseClasses.length > 0) ? `: ${baseClasses[0]}(_n)` : ': BaseUnit("' + node.name + '")';
                    
                    this.output += `    ${node.name}(${params}) ${initList} {\n`;
                    this.currentCtorParams = new Set((ctorDecl.parameters || []).map(p => p.name));
                    for (const p of props.filter(p => p.value)) {
                        const valCode = this.visit(p.value);
                        this.output += `        this->${p.name} = ${valCode}${valCode.endsWith(';') ? '' : ';'}\n`;
                    }
                    this.indentLevel++;
                    for (const stmt of ctorDecl.body) {
                        const code = this.visit(stmt);
                        if (code) {
                            const trimmed = code.trim();
                            this.output += this.indent() + trimmed + (trimmed.endsWith(';') || this._isBlockEnd(trimmed) ? '' : ';') + '\n';
                        }
                    }
                    this.output += this.indent() + 'Horizon::System::Distributed::Registry::get().registerInstance(this);\n';
                    this.indentLevel--;
                    this.output += '    }\n';
                    this.currentCtorParams = null;
                }
                
                if (!ctorDecl) {
                    const defaultInit = (baseClasses.length > 0) ? `: ${baseClasses[0]}(_n)` : ': BaseUnit(_n)';
                    this.output += `    ${node.name}(const std::string& _n = "${node.name}") ${defaultInit} {\n`;
                    for (const p of props.filter(p => p.value)) {
                        const valCode = this.visit(p.value);
                        let typeStr = this.mapType(p.varType || p.type);
                        if ((typeStr.includes('Outlet') || typeStr.includes('Inlet')) && valCode === '{}') continue;
                        this.output += `        this->${p.name} = ${valCode}${valCode.endsWith(';') ? '' : ';'}\n`;
                    }
                    this.output += '        Horizon::System::Distributed::Registry::get().registerInstance(this);\n';
                    this.output += '    }\n';
                }
                this._currentUnitHasConstructor = !!ctorDecl;
                const unitMemberVars = [];
                for (const prop of props) {
                    let typeStr = this.varTypeMap.get(`${node.name}.${prop.name}`) || this.mapType(prop.varType || prop.type);
                    if (typeStr && typeStr.endsWith('*')) {
                        unitMemberVars.push(prop.name);
                    }
                }
                const combinedWaitVars = [...(node._waitVars || []), ...unitMemberVars];
                this.output += `    ${node.name}* _start_behavior() override { if (_is_singleton) return this; { std::lock_guard<std::mutex> lock(_threads_mtx); _threads.emplace_back([_self_ptr = static_cast<${node.name}*>(this), this]() mutable {\n`;
                this.output += '        Horizon::System::Distributed::current_unit = _self_ptr;\n';
                this.emitBehaviors(node.body, combinedWaitVars);
                this.output += '        }); } return this; }\n';
                
                this.indentLevel--;
                this.output += '};\n\n';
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
                const isMemberVar = this._memberVars?.has(node.name);
                if (!isMemberVar) this.declaredVars.add(node.name);
                let typeStr = this.mapType(node.varType);
                if (typeStr === 'auto' && node.value) {
                    if (node.value.type === 'NewExpression') {
                        typeStr = this.mapType(node.value.callee);
                    } else if (node.value.type === 'IndexAccess') {
                        let objName = null;
                        if (node.value.object.type === 'Identifier') {
                            objName = node.value.object.name;
                        } else if (node.value.object.type === 'MemberAccess') {
                            objName = node.value.object.member;
                        }
                        if (objName) {
                            let objType = this.varTypeMap.get(objName) || this.varTypeMap.get(`${this.currentUnitName}.${objName}`);
                            if (objType && (objType.startsWith('HorizonList<') || objType.startsWith('Horizon::HorizonList<'))) {
                                typeStr = objType.slice(objType.indexOf('<') + 1, objType.lastIndexOf('>'));
                            }
                        }
                    }
                }
                this.varTypeMap.set(node.name, typeStr);
                if (node.varType && this.structNames.has(typeof node.varType === 'string' ? node.varType : node.varType?.name)) {
                    this.varTypeMap.set(node.name, '__struct__' + typeStr);
                }
                let init = '';
                if (node.value) {
                    let valStr = this.visit(node.value);
                    if (valStr) init = ` = ${valStr}`;
                }
                const target = isMemberVar ? `this->${node.name}` : `${typeStr} ${node.name}`;
                return `${target}${init}`;
            }
            case 'Assignment': {
                const targetNode = node.target;
                const target = this.visit(targetNode);
                const value = this.visit(node.value);
                
                if (node.value.type === 'FunctionCall') {
                    const callee = node.value.callee.name || (node.value.callee.member);
                    if (callee === 'getLocalApp') this.varTypeMap.set(targetNode.name, 'AppDescriptor');
                    else if (callee === 'getNetworkApps') this.varTypeMap.set(targetNode.name, 'HorizonList<AppDescriptor>');
                    else if (callee === 'GetCamera') this.varTypeMap.set(targetNode.name, 'Camera*');
                } else if (node.value.type === 'NewExpression') {
                    const typeStr = this.mapType(node.value.callee);
                    if (typeStr.endsWith('*')) {
                        this.varTypeMap.set(targetNode.name, typeStr);
                    }
                } else if (node.value.type === 'IndexAccess') {
                    let objName = null;
                    if (node.value.object.type === 'Identifier') {
                        objName = node.value.object.name;
                    } else if (node.value.object.type === 'MemberAccess') {
                        objName = node.value.object.member;
                    }
                    if (objName) {
                        let objType = this.varTypeMap.get(objName) || this.varTypeMap.get(`${this.currentUnitName}.${objName}`);
                        if (objType && (objType.startsWith('HorizonList<') || objType.startsWith('Horizon::HorizonList<'))) {
                            const elementType = objType.slice(objType.indexOf('<') + 1, objType.lastIndexOf('>'));
                            this.varTypeMap.set(targetNode.name, elementType);
                        }
                    }
                }

                if (target.endsWith('.onUpdate') || target.endsWith('->onUpdate')) return `${target}(${value})`;
                if (node.operator === '->' || node.isDataflow) return `${target}.connect(${value})`;
                if (node.operator === '.=') return `(${value}).get()`;
                if (targetNode?.type === 'Identifier' && !this.declaredVars.has(targetNode.name) && !this._memberVars?.has(targetNode.name)) {
                    return `auto ${target} = ${value}`;
                }
                if (targetNode?.type === 'MemberAccess') {
                    const obj = this.visit(targetNode.object);
                    const objName = targetNode.object.name;
                    const objType = this.varTypeMap.get(objName) || this.varTypeMap.get(`${this.currentUnitName}.${objName}`);
                    
                    if (targetNode.member === 'onUpdate') {
                        return `${obj}${target.includes('->') ? '->' : '.'}onUpdate(${value})`;
                    }
                    
                    if (objType && (objType.startsWith('Horizon::System::Dataflow::Outlet') || objType.startsWith('Horizon::System::Dataflow::Inlet'))) {
                        return `${obj}${target.includes('->') ? '->' : '.'}${targetNode.member} ${node.operator || '='} ${value}`;
                    }
                }
                return `${target} ${node.operator || '='} ${value}`;
            }
            case 'ConnectionStatement': {
                const left = this.visit(node.left);
                const right = this.visit(node.right);
                if (node.operator === '<-') {
                    return `${right}.connect(${left})`;
                }
                let op = '.';
                if (left.includes('->') || left.includes('.')) {
                    // This is a member access. We need to decide if the connection target (the outlet) is accessed via . or ->
                    // But in Horizon runtime, Outlets are almost always objects, so .connect() is correct.
                    // The '->' in 'left' refers to the object containing the outlet.
                    op = '.'; 
                }
                return `${left}${op}connect(${right})`;
            }
            case 'ExpressionStatement': return this.visit(node.expression);
            case 'FunctionCall': {
                let calleeStr = this.visit(node.callee);
                if (calleeStr === '__horizon_request') {
                    const targetExpr = this.visit(node.args[0].value || node.args[0]);
                    const methodNameStr = this.visit(node.args[1].value || node.args[1]).replace(/^"|"$/g, '');
                    const rawArg = node.args[2];
                    const payloadStr = rawArg ? this._serializeAsString(rawArg.value ?? rawArg) : '""';
                    const retType = this._getRemoteMethodReturnType(methodNameStr);
                    return `Horizon::System::Distributed::makeRpcRequest<${retType}>(${targetExpr}, "${methodNameStr}", ${payloadStr})`;
                }
                if (calleeStr === 'IO.Console.Log') calleeStr = 'Horizon::System::IO::Console::Log';
                if (calleeStr === 'Log') calleeStr = 'Horizon::System::IO::Console::Log';
                if (calleeStr === 'IO.ReadKey') calleeStr = 'Horizon::System::IO::ReadKey';
                if (calleeStr === 'Time.GetTimestamp') calleeStr = 'Horizon::System::Time::GetTimestamp';
                if (calleeStr === 'Image.Crop') calleeStr = 'Horizon::Image::Crop';
                if (calleeStr === 'Image.Rotate') calleeStr = 'Horizon::Image::Rotate';
                
                let argsStr = (node.args || []).map(arg => {
                    const v = this.visit(arg.value || arg);
                    if (arg.name === 'color') return `Horizon::System::IO::Console::Level::Info, ${v}`;
                    return v;
                }).join(', ');

                // Handle getType() specially to avoid double parens
                if (calleeStr.startsWith('Horizon::horizon_get_type(')) {
                    return calleeStr; // Already contains the call
                }

                return `${calleeStr}(${argsStr})`;
            }
            case 'NewExpression': {
                let typeStr = this.mapType(node.callee);
                
                let argsStr = (node.args || []).map(arg => this.visit(arg.value || arg)).join(', ');
                if (typeStr.endsWith('*')) {
                    const baseType = typeStr.slice(0, -1);
                    return `static_cast<${this.mapType(node.callee)}>((new ${baseType}(${argsStr}))->_start_behavior())`;
                }
                return `${typeStr}(${argsStr})`;
            }
            case 'MemberAccess': {
                let objStr = this.visit(node.object);
                if (this.unitNames.has(objStr)) objStr += '::instance()';
                if (node.member === 'length') return `${objStr}.size()`;
                if (node.member === 'getType') return `Horizon::horizon_get_type(${objStr})`;
                if (node.member === 'append') return `${objStr}.push_back`;
                const objName = node.object.name || (node.object.type === 'IndexAccess' ? node.object.object.name : null);
                let objType = this.getExpressionType(node.object) || this.varTypeMap.get(objName) || this.varTypeMap.get(`${this.currentUnitName}.${objName}`);
                
                if (node.object.type === 'IndexAccess' && objType && objType.startsWith('HorizonList<')) {
                    objType = objType.slice(12, -1);
                }

                let op = '.';
                if (objType) {
                    const isSystemValue = objType.startsWith('Horizon::System') && 
                                       !objType.includes('Dataflow::Inlet') && 
                                       !objType.includes('Dataflow::Outlet');
                    if (objType.startsWith('HorizonList<') || objType.startsWith('Horizon::HorizonList<')) op = '.';
                    else if (objType.endsWith('*') || this.unitNames.has(objType.replace('*', '')) || isSystemValue) {
                        if (objType === 'Horizon::System::ML::Tensor' || objType === 'Horizon::System::ML::VisionDetection' || this.structNames.has(objType) || this.structNames.has(objType.replace('*', ''))) op = '.';
                        else op = '->';
                    }
                    else op = '.';
                } else {
                    if (objStr === 'this' || objStr === '_self_ptr' || objStr.startsWith('this->') || objStr.startsWith('_self_ptr->') || this.unitNames.has(objStr) || objStr.endsWith('instance()')) {
                         // Double check if it's an indexed member access or a known struct member access
                         if (objStr.includes('[') && !objStr.includes('GetCamera')) op = '.';
                         else if (objStr.endsWith('.input') || objStr.endsWith('->input') || 
                                  objStr.endsWith('.output') || objStr.endsWith('->output') || 
                                  objStr.endsWith('.outputs') || objStr.endsWith('->outputs') ||
                                  objStr.endsWith('.detections') || objStr.endsWith('->detections') ||
                                  objStr.endsWith('.stream') || objStr.endsWith('->stream')) op = '.';
                         else if (objStr.endsWith('.root') || objStr.endsWith('->root')) {
                             if (this._memberVars.has('root')) {
                                 const type = this.varTypeMap.get(`${this.currentUnitName}.root`);
                                 if (type && type.endsWith('*')) op = '->';
                                 else op = '.';
                             } else op = '.';
                         }
                         else op = '->';
                    }
                    else op = '.';
                }

                if (ModuleRegistry.isCppNamespace(objStr)) return `${objStr}::${node.member}`;
                return `${objStr}${op}${node.member}`;
            }
            case 'IndexAccess': return `${this.visit(node.object)}[${this.visit(node.index)}]`;
            case 'Identifier': {
                if (node.name === 'this') {
                    return (this._inBehavior === true) ? '_self_ptr' : 'this';
                }
                if (node.name === 'IO') return 'Horizon::System::IO';
                if (node.name === 'Async') return 'Horizon::System::Async';
                if (node.name === 'Math') return 'Horizon::System::Math';
                if (node.name === 'Time') return 'Horizon::System::Time';
                if (node.name === 'Image') return 'Horizon::Image';
                if (this.currentCtorParams?.has(node.name)) return `_${node.name}`;
                if (this.systemSymbolMap.has(node.name)) return this.systemSymbolMap.get(node.name);
                if (this.currentUnitName && this._memberVars.has(node.name) && !this.declaredVars.has(node.name)) {
                    const prefix = (this._inBehavior === true) ? '_self_ptr' : 'this';
                    return `${prefix}->${node.name}`;
                }
                return node.name;
            }
            case 'StringLiteral': return `"${node.value}"`;
            case 'InterpolatedStringLiteral': {
                return node.parts.map(p => {
                    if (p.type === 'text') return `std::string("${p.value}")`;
                    const expr = p.value;
                    const val = this.visit(expr);
                    return `Horizon::horizon_to_string(${val})`;
                }).join(' + ');
            }
            case 'IntegerLiteral': return node.value.toString();
            case 'FloatLiteral': {
                let s = node.value.toString();
                if (!s.includes('.')) s += '.0';
                return s + 'f';
            }
            case 'BooleanLiteral': return node.value ? 'true' : 'false';
            case 'ListLiteral': return `{${node.elements.map(e => this.visit(e)).join(', ')}}`;
            case 'DictLiteral': {
                const pairs = (node.pairs || []).map(p => `{${this.visit(p.key)}, ${this.visit(p.value)}}`).join(', ');
                return `{${pairs}}`;
            }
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
                let iterType = null;
                if (node.iterable.type === 'Identifier') {
                    iterType = this.varTypeMap.get(node.iterable.name) || this.varTypeMap.get(`${this.currentUnitName}.${node.iterable.name}`);
                } else if (node.iterable.type === 'FunctionCall') {
                    const callee = node.iterable.callee.name || (node.iterable.callee.member);
                    if (callee === 'getNetworkApps') iterType = 'HorizonList<AppDescriptor>';
                }

                if (iterType && iterType.startsWith('HorizonList<')) {
                    const elementType = iterType.slice(12, -1);
                    this.varTypeMap.set(node.id, elementType);
                }

                if (node.isParallel) {
                    this.indentLevel++;
                    const bodyCode = this.visit(node.body);
                    this.indentLevel--;
                    this.declaredVars = oldDeclared;
                    return `{\n` +
                           `${this.indent()}    std::vector<std::thread> _threads;\n` +
                           `${this.indent()}    for (auto& ${node.id} : ${this.visit(node.iterable)}) {\n` +
                           `${this.indent()}        _threads.emplace_back([&, &${node.id}_ref = ${node.id}]() {\n` +
                           `${this.indent()}            auto& ${node.id} = ${node.id}_ref;\n` +
                           `${bodyCode}` +
                           `${this.indent()}        });\n` +
                           `${this.indent()}    }\n` +
                           `${this.indent()}    for (auto& _t : _threads) {\n` +
                           `${this.indent()}        if (_t.joinable()) _t.join();\n` +
                           `${this.indent()}    }\n` +
                           `${this.indent()}}\n`;
                }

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
                const returnType = node.returnType ? this.mapType(node.returnType) : null;
                const returnTypeStr = returnType ? ` -> ${returnType}` : "";
                let code = `([=, this](${params})${returnTypeStr} {\n`;
                this.indentLevel++; code += this.visit(node.body); 
                if (returnType && returnType !== 'void') code += this.indent() + 'return {};\n';
                this.indentLevel--;
                code += this.indent() + '})';
                this.declaredVars = oldDeclared;
                return code;
            }
            case 'AwaitExpression': {
                const threadName = this._currentThreadName;
                const prefix = (this._inBehavior === true) ? '_self_ptr' : 'this';
                const inner = node.expression;

                // If inner is already a composition node, delegate to it directly
                if (inner.type === 'AsyncJoinExpression' || inner.type === 'AsyncRaceExpression') {
                    return this.visit(inner);
                }

                const expr = this.visit(inner);
                if (threadName || this._inBehavior) {
                    const reqState = threadName ? `${prefix}->_requested_state_${threadName}` : `std::string("")`;
                    return `Horizon::System::await_future(${expr}, ${prefix}, ${reqState})`;
                }
                return `(${expr}).get()`;
            }
            case 'AsyncJoinExpression': {
                const threadName = this._currentThreadName;
                const prefix = (this._inBehavior === true) ? '_self_ptr' : 'this';
                const reqState = threadName ? `${prefix}->_requested_state_${threadName}` : `std::string("")`;
                const parts = node.operands.map(op => this._emitAsyncOperand(op));
                return `Horizon::System::await_join(${prefix}, ${reqState}, ${parts.join(', ')})`;
            }
            case 'AsyncRaceExpression': {
                const threadName = this._currentThreadName;
                const prefix = (this._inBehavior === true) ? '_self_ptr' : 'this';
                const reqState = threadName ? `${prefix}->_requested_state_${threadName}` : `std::string("")`;
                const parts = node.operands.map(op => this._emitAsyncOperand(op));
                return `Horizon::System::await_race(${prefix}, ${reqState}, ${parts.join(', ')})`;
            }
            case 'TupleLiteral': {
                const elems = node.elements.map(e => this.visit(e)).join(', ');
                return `std::make_tuple(${elems})`;
            }
            case 'DestructuringDeclaration': {
                // Emit C++17 structured bindings: auto [a, b] = expr;
                const valueCode = this.visit(node.value);
                const names = node.names.join(', ');
                const qualifier = node.mutable ? 'auto' : 'const auto';
                // Register names as declared
                for (const n of node.names) this.declaredVars.add(n);
                return `${qualifier} [${names}] = ${valueCode};`;
            }
            case 'NotifyStatement': {
                const notifyTarget = this.visit(node.object);
                const rawNotifyArg = (node.args || [])[0];
                const notifyArg = rawNotifyArg ? this._serializeAsString(rawNotifyArg.value ?? rawNotifyArg) : '""';
                const thisStr = notifyTarget.startsWith('this->') ? 'this' : '';
                const captureList = thisStr ? `[=, ${thisStr}]` : '[=, this]';
                return `{ auto _nt = ${notifyTarget}; if (_nt) std::thread(${captureList}() mutable { _nt->dispatchNotify("${node.method}", ${notifyArg}); }).detach(); }`;
            }
            case 'ReturnStatement': {
                if (!node.argument) {
                    return "return;";
                }
                const arg = this.visit(node.argument);
                return `return ${arg}${arg.endsWith(';') ? '' : ';'}`;
            }
            case 'VoidLiteral': return 'Horizon::System::Signal{}';
            case 'NullLiteral': return 'nullptr';
            case 'CharacterLiteral': return `'${node.value}'`;
            case 'UnaryExpression': return `${node.operator}${this.visit(node.operand)}`;
            case 'UpdateExpression': return `${this.visit(node.argument)}${node.operator}`;
            case 'ForStatement': {
                const oldDeclared = new Set(this.declaredVars);
                const initCode = node.init ? this.visit(node.init) : '';
                const condCode = node.test ? this.visit(node.test) : '';
                const updateCode = node.update ? this.visit(node.update).replace(/;$/, '') : '';
                this.indentLevel++;
                const bodyCode = this.visit(node.body);
                this.indentLevel--;
                this.declaredVars = oldDeclared;

                if (node.isParallelRequested) {
                    let loopVar = '';
                    if (node.init) {
                        if (node.init.type === 'VariableDeclaration') {
                            loopVar = node.init.name;
                        } else if (node.init.type === 'Assignment' && node.init.target.type === 'Identifier') {
                            loopVar = node.init.target.name;
                        }
                    }
                    const captureStr = loopVar ? `&, ${loopVar}` : '&';
                    return `{\n` +
                           `${this.indent()}    std::vector<std::thread> _threads;\n` +
                           `${this.indent()}    for (${initCode}; ${condCode}; ${updateCode}) {\n` +
                           `${this.indent()}        _threads.emplace_back([${captureStr}]() {\n` +
                           `${bodyCode}` +
                           `${this.indent()}        });\n` +
                           `${this.indent()}    }\n` +
                           `${this.indent()}    for (auto& _t : _threads) {\n` +
                           `${this.indent()}        if (_t.joinable()) _t.join();\n` +
                           `${this.indent()}    }\n` +
                           `${this.indent()}}`;
                }

                return `for (${initCode}; ${condCode}; ${updateCode}) {\n${bodyCode}${this.indent()}}`;
            }
            case 'LoopStatement': {
                const oldDeclared = new Set(this.declaredVars);
                const prefix = (this._inBehavior === true) ? '_self_ptr' : 'this';
                let code = `while (!${prefix}->_is_killed) {\n`;
                this.indentLevel++; code += this.visit(node.body); this.indentLevel--;
                code += this.indent() + '}';
                this.declaredVars = oldDeclared;
                return code;
            }
            case 'BreakStatement': return 'break';
            case 'ContinueStatement': return 'continue';
            case 'WhileStatement': {
                const oldDeclared = new Set(this.declaredVars);
                const prefix = (this._inBehavior === true) ? '_self_ptr' : 'this';
                let code = `while (!${prefix}->_is_killed && (${this.visit(node.test)})) {\n`;
                this.indentLevel++; code += this.visit(node.body); this.indentLevel--;
                code += this.indent() + '}';
                this.declaredVars = oldDeclared;
                return code;
            }
            case 'BroadcastStatement': {
                const unitTypeName = node.unitName || node.unitType || (node.object?.name);
                const methodName = node.method;
                const rawArg = (node.args || [])[0];
                const broadcastArg = rawArg ? this._serializeAsString(rawArg.value ?? rawArg) : '""';
                return `{ Horizon::System::Distributed::DiscoveryManager::get().broadcast("${unitTypeName}", "${methodName}", ${broadcastArg}); }`;
            }
            case 'GotoStatement': {
                const label = node.resolvedStateName;
                if (!label) return `/* unresolved goto ${node.target} */`;
                if (node.resolvedThreadName && node.resolvedThreadName !== this._currentThreadName) {
                    const prefix = (this._inBehavior === true) ? '_self_ptr' : 'this';
                    let ret = 'return;';
                    if (this._inBehavior !== true && this.currentReturnType !== 'void') {
                        ret = 'return {};';
                    }
                    return `${prefix}->_requested_state_${node.resolvedThreadName} = "${label}"; ${prefix}->_interrupt_ctx.interrupt_all(); ${ret}`;
                }
                return `goto _state_${label};`;
            }
            case 'GuardGotoStatement': {
                const label = node.resolvedStateName;
                if (!label) return `/* unresolved guard-goto ${node.target} */`;
                return `if (${this.visit(node.condition)}) { goto _state_${label}; }`;
            }
            case 'NamedBlockDeclaration': {
                const prefix = (this._inBehavior === true) ? '_self_ptr' : 'this';
                const flatName = node.fullStateName || node.name;
                let code = this.indent() + `_state_${flatName}: ;\n`;
                code += this.indent() + `if (${prefix}->_is_killed) return;\n`;
                
                if (node.isExclusive) {
                    const subStates = node.body.filter(s => s.type === 'NamedBlockDeclaration');
                    const preamble = node.body.filter(s => s.type !== 'NamedBlockDeclaration');
                    for (const stmt of preamble) {
                        const sc = this.visit(stmt);
                        if (sc) code += this.indent() + sc.trim() + (sc.trim().endsWith(';') ? '' : ';') + '\n';
                    }
                    for (const state of subStates) {
                        code += this.visit(state);
                    }
                } else {
                    const bodyCode = this.visit(node.body);
                    if (bodyCode) {
                        code += this.indent() + '{\n';
                        this.indentLevel++;
                        code += bodyCode;
                        this.indentLevel--;
                        code += this.indent() + '}\n';
                    }
                }

                // If this is a state in a behavior, and it doesn't end in a jump,
                // we must "park" the thread here so it doesn't fall through to the next state.
                if (this._inBehavior && this._currentThreadName && !this._endsInJump(node.body)) {
                    const threadName = this._currentThreadName;
                    code += this.indent() + `while (!${prefix}->_is_killed && ${prefix}->_requested_state_${threadName}.empty()) {\n`;
                    code += this.indent() + `    std::unique_lock<std::mutex> lock(${prefix}->_interrupt_ctx.mtx);\n`;
                    code += this.indent() + `    ${prefix}->_interrupt_ctx.cv.wait(lock, [&](){ return ${prefix}->_is_killed || !${prefix}->_requested_state_${threadName}.empty(); });\n`;
                    code += this.indent() + `}\n`;
                    code += this.indent() + `if (!${prefix}->_is_killed) { throw Horizon::System::StateChangeException(); }\n`;
                }
                
                return code;
            }
            case 'MethodDeclaration': return '';
            case 'ConstructorDeclaration': return '';
            default: return `/* Unknown node type: ${node.type} */`;
        }
    }

    _isBlockEnd(trimmed) {
        if (!trimmed.endsWith('}')) return false;
        if (/=\s*\S*\{/.test(trimmed)) return false;
        return true;
    }

    _serializeAsString(node) {
        if (!node) return '""';
        if (node.type === 'StringLiteral') return `"${node.value}"`;
        if (node.type === 'InterpolatedStringLiteral') return this.visit(node);
        const code = this.visit(node);
        if (node.type === 'IntegerLiteral' || node.type === 'FloatLiteral' || node.type === 'BooleanLiteral') {
            return `std::to_string(${code})`;
        }
        return `Horizon::horizon_to_string(${code})`;
    }

    emitBehaviors(statements, waitVars = []) {
        const oldInBehavior = this._inBehavior;
        this._inBehavior = true;
        for (const stmt of statements) {
            if (stmt.type === 'MethodDeclaration') continue;
            if (stmt.type === 'ConstructorDeclaration') continue;
            if (stmt.type === 'VariableDeclaration') continue;
            if (stmt.type === 'BehaviorDeclaration') {
                if (stmt.behaviorType === 'parallel') {
                    for (const namedBlock of stmt.body) {
                        if (namedBlock.type !== 'NamedBlockDeclaration') {
                            const code = this.visit(namedBlock);
                            if (code) {
                                const trimmed = code.trim();
                                this.output += this.indent() + trimmed + (trimmed.endsWith(';') || this._isBlockEnd(trimmed) ? '' : ';') + '\n';
                            }
                            continue;
                        }
                        const capture = (this._inBehavior) ? '_self_ptr, this' : 'this';
                        const prefix = (this._inBehavior) ? '_self_ptr' : 'this';
                        this.output += this.indent() + `{ std::lock_guard<std::mutex> lock(${prefix}->_threads_mtx); ${prefix}->_threads.emplace_back([${capture}]() {\n`;
                        this.indentLevel++;
                        this.output += this.indent() + `Horizon::System::Distributed::current_unit = ${prefix};\n`;
                        
                        const oldThreadName = this._currentThreadName;
                        this._currentThreadName = namedBlock.name;
                        
                        this.output += this.indent() + `_dispatch_${namedBlock.name}:\n`;
                        this.output += this.indent() + `if (!${prefix}->_is_killed) ${prefix}->_interrupt_ctx.reset();\n`;
                        this.output += this.indent() + `try {\n`;
                        this.indentLevel++;
                        this.output += this.indent() + `if (!${prefix}->_requested_state_${namedBlock.name}.empty()) {\n`;
                        this.output += this.indent() + `    std::string _rs = ${prefix}->_requested_state_${namedBlock.name};\n`;
                        this.output += this.indent() + `    ${prefix}->_requested_state_${namedBlock.name} = "";\n`;
                        const labels = this._collectLabels(namedBlock);
                        for (const l of labels) {
                            this.output += this.indent() + `    if (_rs == "${l}") goto _state_${l};\n`;
                        }
                        this.output += this.indent() + `}\n`;

                        const blockCode = this.visit(namedBlock);
                        if (blockCode) this.output += blockCode;
                        this.indentLevel--;
                        this.output += this.indent() + `} catch (const Horizon::System::StateChangeException& e) { goto _dispatch_${namedBlock.name}; }\n`;
                        this.indentLevel--;
                        this.output += this.indent() + '}); }\n';
                        this._currentThreadName = oldThreadName;
                    }
                } else {
                    const hasStates = stmt.body.some(s => s.type === 'NamedBlockDeclaration');
                    if (hasStates) {
                        const preamble = stmt.body.filter(s => s.type !== 'NamedBlockDeclaration');
                        for (const ps of preamble) {
                            const code = this.visit(ps);
                            if (code) {
                                const trimmed = code.trim();
                                this.output += this.indent() + trimmed + (trimmed.endsWith(';') ? '' : ';') + '\n';
                            }
                        }
                        for (const state of stmt.body.filter(s => s.type === 'NamedBlockDeclaration')) {
                            const code = this.visit(state);
                            if (code) this.output += code;
                        }
                    } else {
                        const prefix = (this._inBehavior) ? '_self_ptr' : 'this';
                        this.output += this.indent() + `try {\n`;
                        this.indentLevel++;
                        for (const bodyStmt of stmt.body) {
                            const code = this.visit(bodyStmt);
                            if (code) {
                                const trimmed = code.trim();
                                this.output += (trimmed.startsWith('    ') ? '' : this.indent()) + trimmed + (trimmed.endsWith(';') || this._isBlockEnd(trimmed) ? '' : ';') + '\n';
                            }
                        }
                        this.indentLevel--;
                        this.output += this.indent() + `} catch (const Horizon::System::StateChangeException& e) { }\n`;
                    }
                }
            } else if (stmt.type !== 'VariableDeclaration' && stmt.type !== 'UnitDeclaration' && stmt.type !== 'ImportDeclaration' && stmt.type !== 'MethodDeclaration' && stmt.type !== 'ConstructorDeclaration') {
                const code = this.visit(stmt);
                if (code) {
                    const trimmed = code.trim();
                    this.output += (trimmed.startsWith('    ') ? '' : this.indent()) + trimmed + (trimmed.endsWith(';') || this._isBlockEnd(trimmed) ? '' : ';') + '\n';
                }
            } else if (stmt.type === 'VariableDeclaration' && stmt.value) {
                const code = this.visit(stmt);
                if (code) {
                    const trimmed = code.trim();
                    this.output += (trimmed.startsWith('    ') ? '' : this.indent()) + trimmed + (trimmed.endsWith(';') || this._isBlockEnd(trimmed) ? '' : ';') + '\n';
                }
            }
        }
        
        if (waitVars.length > 0) {
            const prefix = (this._inBehavior) ? '_self_ptr' : 'this';
            this.output += this.indent() + "// Wait for top-level instantiated units to finish\n";
            for (const v of waitVars) {
                this.output += this.indent() + `if (${prefix}->${v}) ${prefix}->${v}->wait();\n`;
            }
        }

        this._inBehavior = oldInBehavior;
    }

    _getRemoteMethodReturnType(methodName) {
        if (this.ast && this.ast.statements) {
            for (const stmt of this.ast.statements) {
                if (stmt.type === 'UnitDeclaration') {
                    for (const member of stmt.body) {
                        if (member.type === 'MethodDeclaration' && member.name === methodName) {
                            return this.mapType(member.returnType);
                        }
                    }
                }
            }
        }
        return 'std::string';
    }
}
