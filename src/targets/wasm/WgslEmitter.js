/**
 * WgslEmitter — Compiles Horizon `@gpu` helper functions and `@gpu for` (1D / 2D)
 * loops into WebGPU WGSL Compute Shaders for browser WASM execution.
 */
export class WgslEmitter {
    constructor(ast) {
        this.ast = ast;
        this.gpuFunctions = new Map();
        for (const stmt of (ast?.statements || [])) {
            if (stmt.type === 'FunctionDeclaration' &&
                (stmt.decorators || []).some(d => d.name === 'gpu')) {
                this.gpuFunctions.set(stmt.name, stmt);
            }
        }
    }

    _wgslType(hType) {
        switch (hType) {
            case 'float32': case 'float64': case 'float': return 'f32';
            case 'uint32': case 'uint64': case 'uint16': case 'uint8': return 'u32';
            case 'bool': case 'Bool': return 'bool';
            default: return 'i32';
        }
    }

    _elemTypeFromList(listType) {
        if (listType && typeof listType === 'string' && listType.startsWith('[') && listType.endsWith(']')) {
            return this._wgslType(listType.slice(1, -1).trim());
        }
        return 'u32';
    }

    _inferExprType(node, env) {
        if (!node) return 'i32';
        switch (node.type) {
            case 'FloatLiteral': return 'f32';
            case 'IntegerLiteral': return (node.value > 2147483647 || node.value < -2147483648) ? 'u32' : 'i32';
            case 'BooleanLiteral': return 'bool';
            case 'Identifier': return env.get(node.name) || 'i32';
            case 'UnaryExpression': return node.operator === '!' ? 'bool' : this._inferExprType(node.operand, env);
            case 'BinaryExpression': {
                if (['<', '<=', '>', '>=', '==', '!=', '&&', '||'].includes(node.operator)) return 'bool';
                const lt = this._inferExprType(node.left, env);
                const rt = this._inferExprType(node.right, env);
                if (lt === 'f32' || rt === 'f32') return 'f32';
                if (lt === 'u32' || rt === 'u32') return 'u32';
                return 'i32';
            }
            case 'FunctionCall': {
                const name = node.callee?.name || '';
                if (['sqrt', 'sin', 'cos', 'abs', 'floor', 'ceil', 'exp', 'pow', 'min', 'max'].includes(name)) return 'f32';
                const fn = this.gpuFunctions.get(name);
                if (fn) return this._wgslType(fn.returnType);
                return 'i32';
            }
            case 'IndexAccess': {
                const objName = node.object?.name;
                return env.get(`__elem_${objName}`) || 'u32';
            }
            default: return 'i32';
        }
    }

    _castWgsl(code, fromType, toType) {
        if (!toType || fromType === toType) return code;
        if (toType === 'f32') return `f32(${code})`;
        if (toType === 'u32') return `u32(${code})`;
        if (toType === 'i32') return `i32(${code})`;
        return code;
    }

    _emitExpr(node, env, expectedType = null) {
        if (!node) return '0';
        switch (node.type) {
            case 'FloatLiteral': {
                let s = String(node.value);
                if (!s.includes('.') && !s.includes('e') && !s.includes('E')) s += '.0';
                return this._castWgsl(s, 'f32', expectedType);
            }
            case 'IntegerLiteral': {
                const v = node.value;
                if (expectedType === 'f32') return `${v}.0`;
                if (expectedType === 'u32' || v > 2147483647) return `${v >>> 0}u`;
                return `${v}i`;
            }
            case 'BooleanLiteral':
                return node.value ? 'true' : 'false';
            case 'Identifier': {
                const actual = env.get(node.name) || 'i32';
                return this._castWgsl(node.name, actual, expectedType);
            }
            case 'UnaryExpression': {
                const op = node.operator;
                const innerT = op === '!' ? 'bool' : (expectedType || this._inferExprType(node.operand, env));
                return `(${op}${this._emitExpr(node.operand, env, innerT)})`;
            }
            case 'BinaryExpression': {
                const op = node.operator;
                const isCmp = ['<', '<=', '>', '>=', '==', '!=', '&&', '||'].includes(op);
                let opType;
                if (op === '&&' || op === '||') {
                    opType = 'bool';
                } else {
                    const lt = this._inferExprType(node.left, env);
                    const rt = this._inferExprType(node.right, env);
                    if (lt === 'f32' || rt === 'f32') opType = 'f32';
                    else if (lt === 'u32' || rt === 'u32') opType = 'u32';
                    else opType = 'i32';
                }
                const l = this._emitExpr(node.left, env, opType);
                const r = this._emitExpr(node.right, env, opType);
                const expr = `(${l} ${op} ${r})`;
                return isCmp ? expr : this._castWgsl(expr, opType, expectedType);
            }
            case 'FunctionCall': {
                const name = node.callee?.name || '';
                const args = node.args || [];
                const fn = this.gpuFunctions.get(name);
                if (fn) {
                    const params = fn.parameters || [];
                    const argStrs = args.map((a, idx) => {
                        const pType = params[idx] ? this._wgslType(params[idx].varType || params[idx].type) : null;
                        return this._emitExpr(a.value ?? a, env, pType);
                    });
                    const retT = this._wgslType(fn.returnType);
                    return this._castWgsl(`${name}(${argStrs.join(', ')})`, retT, expectedType);
                }
                if (['sqrt', 'sin', 'cos', 'abs', 'floor', 'ceil', 'exp', 'pow', 'min', 'max'].includes(name)) {
                    const argStrs = args.map(a => this._emitExpr(a.value ?? a, env, 'f32'));
                    return this._castWgsl(`${name}(${argStrs.join(', ')})`, 'f32', expectedType);
                }
                const argStrs = args.map(a => this._emitExpr(a.value ?? a, env));
                return `${name}(${argStrs.join(', ')})`;
            }
            case 'IndexAccess': {
                const obj = node.object?.name || 'buf';
                const idx = this._emitExpr(node.index, env, 'i32');
                const elemT = env.get(`__elem_${obj}`) || 'u32';
                return this._castWgsl(`${obj}[${idx}]`, elemT, expectedType);
            }
            default:
                return '0';
        }
    }

    _emitStmt(node, env, indent = '    ') {
        if (!node) return '';
        switch (node.type) {
            case 'VariableDeclaration': {
                const wt = this._wgslType(node.varType);
                env.set(node.name, wt);
                if (node.value) {
                    const val = this._emitExpr(node.value, env, wt);
                    return `${indent}var ${node.name}: ${wt} = ${val};\n`;
                }
                return `${indent}var ${node.name}: ${wt};\n`;
            }
            case 'Assignment': {
                if (node.target.type === 'IndexAccess') {
                    const obj = node.target.object?.name || 'buf';
                    const idx = this._emitExpr(node.target.index, env, 'i32');
                    const elemT = env.get(`__elem_${obj}`) || 'u32';
                    const val = this._emitExpr(node.value, env, elemT);
                    return `${indent}${obj}[${idx}] = ${val};\n`;
                }
                const name = node.target.name;
                const wt = env.get(name) || this._inferExprType(node.value, env);
                const val = this._emitExpr(node.value, env, wt);
                return `${indent}${name} = ${val};\n`;
            }
            case 'IfStatement': {
                const cond = this._emitExpr(node.test, env, 'bool');
                let out = `${indent}if (${cond}) {\n`;
                const innerEnv = new Map(env);
                for (const s of (node.consequent || [])) out += this._emitStmt(s, innerEnv, indent + '    ');
                out += `${indent}}`;
                if (node.alternate && node.alternate.length > 0) {
                    if (node.alternate.length === 1 && node.alternate[0].type === 'IfStatement') {
                        out += ` else ${this._emitStmt(node.alternate[0], new Map(env), indent).trimStart()}`;
                        return out;
                    }
                    out += ` else {\n`;
                    const altEnv = new Map(env);
                    for (const s of node.alternate) out += this._emitStmt(s, altEnv, indent + '    ');
                    out += `${indent}}`;
                }
                return out + '\n';
            }
            case 'ForRangeStatement': {
                const varName = node.id || node.iterator;
                const loopEnv = new Map(env);
                loopEnv.set(varName, 'i32');
                const start = this._emitExpr(node.start, env, 'i32');
                const end = this._emitExpr(node.end, env, 'i32');
                const cmp = node.inclusive ? '<=' : '<';
                let out = `${indent}for (var ${varName}: i32 = ${start}; ${varName} ${cmp} ${end}; ${varName} = ${varName} + 1i) {\n`;
                for (const s of (node.body || [])) out += this._emitStmt(s, loopEnv, indent + '    ');
                out += `${indent}}\n`;
                return out;
            }
            case 'WhileStatement': {
                const cond = this._emitExpr(node.test, env, 'bool');
                let out = `${indent}while (${cond}) {\n`;
                const innerEnv = new Map(env);
                for (const s of (node.body || [])) out += this._emitStmt(s, innerEnv, indent + '    ');
                out += `${indent}}\n`;
                return out;
            }
            case 'BreakStatement':
                return `${indent}break;\n`;
            case 'ContinueStatement':
                return `${indent}continue;\n`;
            case 'ReturnStatement': {
                const retT = env.get('__ret') || 'i32';
                const retExpr = node.value ?? node.expression ?? node.argument;
                if (!retExpr) return `${indent}return;\n`;
                return `${indent}return ${this._emitExpr(retExpr, env, retT)};\n`;
            }
            default:
                return '';
        }
    }

    _emitGpuFunction(fn) {
        const env = new Map();
        const retT = this._wgslType(fn.returnType);
        env.set('__ret', retT);
        const params = (fn.parameters || []).map(p => {
            const pt = this._wgslType(p.varType || p.type);
            env.set(p.name, pt);
            return `${p.name}: ${pt}`;
        });
        let out = `fn ${fn.name}(${params.join(', ')}) -> ${retT} {\n`;
        for (const s of (fn.body || [])) {
            out += this._emitStmt(s, env, '    ');
        }
        out += `}\n\n`;
        return out;
    }

    /**
     * Compile a 1D or 2D nested `@gpu for` into a complete WGSL compute shader.
     * Returns `{ wgsl, is2D, dimXExpr, dimYExpr, uniforms: [{name, wgslType}], outBufferName }` or null.
     */
    emitKernel(forNode, varTypeLookup) {
        // Detect 2D nested `@gpu for y in 0..h { @gpu for x in 0..w { body } }`
        let is2D = false;
        let outerVar = forNode.id || forNode.iterator;
        let innerVar = null;
        let dimXExpr = forNode.end;
        let dimYExpr = null;
        let kernelBody = forNode.body || [];

        if (kernelBody.length === 1 &&
            kernelBody[0].type === 'ForRangeStatement' &&
            (kernelBody[0].isGpu || (kernelBody[0].decorators || []).some(d => d.name === 'gpu'))) {
            is2D = true;
            const inner = kernelBody[0];
            innerVar = inner.id || inner.iterator;
            dimYExpr = forNode.end;
            dimXExpr = inner.end;
            kernelBody = inner.body || [];
        }

        // Collect all referenced identifiers in kernelBody (and bounds)
        const referencedIds = new Set();
        const writtenLists = new Set();
        const walk = (n) => {
            if (!n || typeof n !== 'object') return;
            if (Array.isArray(n)) { for (const x of n) walk(x); return; }
            if (n.type === 'Assignment' && n.target?.type === 'IndexAccess' && n.target.object?.type === 'Identifier') {
                writtenLists.add(n.target.object.name);
            }
            if (n.type === 'Identifier') {
                referencedIds.add(n.name);
            }
            if (n.type === 'FunctionCall') {
                for (const a of (n.args || [])) walk(a.value ?? a);
                return;
            }
            for (const k of Object.keys(n)) {
                if (k === '_sourceFile') continue;
                const v = n[k];
                if (v && typeof v === 'object') walk(v);
            }
        };
        walk(kernelBody);
        walk(dimXExpr);
        if (dimYExpr) walk(dimYExpr);

        const outBufferName = [...writtenLists][0] || null;
        if (!outBufferName) return null;

        const loopVars = new Set([outerVar, innerVar].filter(Boolean));
        const uniforms = []; // { name, wgslType, horizonType }
        const env = new Map();
        const outListType = varTypeLookup(outBufferName);
        const outElemType = this._elemTypeFromList(outListType);
        env.set(`__elem_${outBufferName}`, outElemType);

        for (const id of referencedIds) {
            if (loopVars.has(id) || id === outBufferName || this.gpuFunctions.has(id)) continue;
            const hType = varTypeLookup(id);
            if (!hType) continue;
            if (hType.startsWith('[')) continue; // non-output list not supported yet
            const wt = this._wgslType(hType);
            uniforms.push({ name: id, wgslType: wt, horizonType: hType });
            env.set(id, wt);
        }

        if (is2D) {
            env.set(outerVar, 'i32');
            env.set(innerVar, 'i32');
        } else {
            env.set(outerVar, 'i32');
        }

        let wgsl = '';
        // Uniforms packed in 8 x vec4<u32> (= 32 scalar uniforms, zero alignment issues)
        wgsl += `@group(0) @binding(0) var<uniform> _u: array<vec4<u32>, 8>;\n`;
        wgsl += `@group(0) @binding(1) var<storage, read_write> ${outBufferName}: array<${outElemType}>;\n\n`;

        // Emit all @gpu helper functions
        for (const fn of this.gpuFunctions.values()) {
            wgsl += this._emitGpuFunction(fn);
        }

        const wgSize = is2D ? '8, 8, 1' : '64, 1, 1';
        wgsl += `@compute @workgroup_size(${wgSize})\n`;
        wgsl += `fn main(@builtin(global_invocation_id) _gid: vec3<u32>) {\n`;

        // Unpack uniforms
        uniforms.forEach((u, idx) => {
            const vecIdx = Math.floor(idx / 4);
            const lane = idx % 4;
            const raw = `_u[${vecIdx}][${lane}]`;
            if (u.wgslType === 'f32') {
                wgsl += `    let ${u.name}: f32 = bitcast<f32>(${raw});\n`;
            } else if (u.wgslType === 'u32') {
                wgsl += `    let ${u.name}: u32 = ${raw};\n`;
            } else if (u.wgslType === 'bool') {
                wgsl += `    let ${u.name}: bool = (${raw} != 0u);\n`;
            } else {
                wgsl += `    let ${u.name}: i32 = bitcast<i32>(${raw});\n`;
            }
        });

        if (is2D) {
            wgsl += `    let ${innerVar}: i32 = i32(_gid.x);\n`;
            wgsl += `    let ${outerVar}: i32 = i32(_gid.y);\n`;
            const bx = this._emitExpr(dimXExpr, env, 'i32');
            const by = this._emitExpr(dimYExpr, env, 'i32');
            wgsl += `    if (${innerVar} >= ${bx} || ${outerVar} >= ${by}) { return; }\n`;
        } else {
            wgsl += `    let ${outerVar}: i32 = i32(_gid.x);\n`;
            const bx = this._emitExpr(dimXExpr, env, 'i32');
            wgsl += `    if (${outerVar} >= ${bx}) { return; }\n`;
        }

        for (const s of kernelBody) {
            wgsl += this._emitStmt(s, env, '    ');
        }
        wgsl += `}\n`;

        return { wgsl, is2D, dimXExpr, dimYExpr, uniforms, outBufferName, outElemType };
    }
}
