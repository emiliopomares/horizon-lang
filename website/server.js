import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

// Import Compiler Modules
import antlr4 from 'antlr4';
import HorizonLexer from '../src/parser/HorizonLexer.js';
import HorizonParser from '../src/parser/HorizonParser.js';
import { HorizonErrorListener } from '../src/compiler/errors.js';
import { ASTBuilder } from '../src/compiler/ASTBuilder.js';
import { SemanticAnalyzer } from '../src/compiler/SemanticAnalyzer.js';
import { WasmEmitter } from '../src/targets/wasm/WasmEmitter.js';
import { preprocess } from '../src/compiler/preprocessor.js';
import { resolvePackageModulePath } from '../src/pkg/manager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

// Compute a deterministic short build tag from core web/compiler files (changes on every deploy)
function computeBuildId() {
    const h = crypto.createHash('sha256');
    for (const rel of ['src/targets/wasm/WasmEmitter.js', 'website/playground.js', 'website/server.js', 'website/index.html']) {
        try {
            h.update(fs.readFileSync(path.join(projectRoot, rel)));
        } catch (_) {}
    }
    return h.digest('hex').slice(0, 4);
}
const BUILD_ID = computeBuildId();
const PORT = process.env.PORT || 8080;
const HOST = process.env.HOST || '0.0.0.0';
const MAX_COMPILE_BODY_BYTES = 256 * 1024; // 256 KB max source payload
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = Number(process.env.COMPILE_RATE_LIMIT || 30);
const compileHitsByIp = new Map(); // ip -> number[] timestamps

function getClientIp(req) {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.length > 0) {
        return xff.split(',')[0].trim();
    }
    return req.socket?.remoteAddress || 'unknown';
}

function checkCompileRateLimit(ip) {
    const now = Date.now();
    const cutoff = now - RATE_LIMIT_WINDOW_MS;
    let list = compileHitsByIp.get(ip) || [];
    list = list.filter(ts => ts > cutoff);
    if (list.length >= RATE_LIMIT_MAX) {
        const retryAfterSec = Math.max(1, Math.ceil((list[0] + RATE_LIMIT_WINDOW_MS - now) / 1000));
        compileHitsByIp.set(ip, list);
        return { allowed: false, retryAfterSec };
    }
    list.push(now);
    compileHitsByIp.set(ip, list);
    if (compileHitsByIp.size > 2000) {
        for (const [k, v] of compileHitsByIp) {
            if (!v.length || v[v.length - 1] <= cutoff) compileHitsByIp.delete(k);
        }
    }
    return { allowed: true, retryAfterSec: 0 };
}

const IMPORTED_DECLARATION_TYPES = new Set([
    'ImportDeclaration',
    'ModuleDeclaration',
    'FunctionDeclaration',
    'StructDeclaration',
    'ClassDeclaration',
    'UnitDeclaration',
    'InterfaceDeclaration',
    'EnumDeclaration'
]);

// In-memory caches to make Playground compilations snappy
const stdlibAstCache = new Map(); // absPath -> { mtimeMs, ast }
const wasmCompileCache = new Map(); // sha256 -> { wasmBytes, imports }
const MAX_WASM_CACHE = 64;

function parseSource(rawCode, virtualPath, fileToSource, useCache = false) {
    fileToSource.set(virtualPath, rawCode);
    if (useCache) {
        try {
            const mtimeMs = fs.statSync(virtualPath).mtimeMs;
            const cached = stdlibAstCache.get(virtualPath);
            if (cached && cached.mtimeMs === mtimeMs) {
                return cached.ast;
            }
        } catch (_) {}
    }
    const input = preprocess(rawCode);
    const chars = new antlr4.InputStream(input);
    const lexer = new HorizonLexer(chars);
    const tokens = new antlr4.CommonTokenStream(lexer);
    const parser = new HorizonParser(tokens);

    parser.removeErrorListeners();
    const errorListener = new HorizonErrorListener(virtualPath, input);

    // Two-stage ANTLR4 parsing: try fast SLL first (6-38ms on warm DFA), fall back to full LL on ambiguity/error
    let tree;
    parser._interp.predictionMode = antlr4.atn.PredictionMode.SLL;
    parser._errHandler = new antlr4.error.BailErrorStrategy();
    try {
        tree = parser.program();
    } catch (_) {
        tokens.seek(0);
        parser.reset();
        parser.removeErrorListeners();
        parser.addErrorListener(errorListener);
        parser._errHandler = new antlr4.error.DefaultErrorStrategy();
        parser._interp.predictionMode = antlr4.atn.PredictionMode.LL;
        tree = parser.program();
    }
    if (errorListener.hasErrors()) {
        throw new Error(errorListener.formatErrors());
    }

    const builder = new ASTBuilder();
    const ast = builder.visit(tree);
    if (useCache) {
        try {
            const mtimeMs = fs.statSync(virtualPath).mtimeMs;
            stdlibAstCache.set(virtualPath, { mtimeMs, ast });
        } catch (_) {}
    }
    return ast;
}

function loadAstWithStdlib(rawCode, virtualPath, fileToSource, loadedFiles = new Set(), statements = [], isImported = false) {
    const absPath = path.resolve(virtualPath);
    if (loadedFiles.has(absPath)) return;
    loadedFiles.add(absPath);

    const ast = parseSource(rawCode, absPath, fileToSource, isImported);
    const baseDir = path.dirname(absPath);

    for (const stmt of ast.statements) {
        stmt._sourceFile = absPath;
        if (stmt.type === 'ImportDeclaration') {
            let modNameStr = '';
            if (typeof stmt.moduleName === 'string') {
                modNameStr = stmt.moduleName;
            } else if (stmt.moduleName.type === 'Identifier') {
                modNameStr = stmt.moduleName.name;
            } else if (stmt.moduleName.type === 'MemberAccess') {
                let curr = stmt.moduleName;
                const parts = [];
                while (curr && curr.type === 'MemberAccess') {
                    parts.push(curr.member);
                    curr = curr.object;
                }
                if (curr && curr.type === 'Identifier') parts.push(curr.name);
                modNameStr = parts.reverse().join('.');
            }
            stmt.resolvedModuleName = modNameStr;

            // 0. Check relative to importing file's directory (e.g. stdlib intra-folder imports)
            let importPath = path.join(baseDir, modNameStr);
            let found = fs.existsSync(importPath) || fs.existsSync(importPath + '.hz');

            // 1. Check installed project packages (.horizon/packages/)
            if (!found) {
                const pkgPath = resolvePackageModulePath(baseDir, modNameStr);
                if (pkgPath) {
                    importPath = pkgPath;
                    found = true;
                }
            }

            // 2. Fallback to stdlib (lib/)
            if (!found) {
                const libRelativePath = modNameStr.replace(/\./g, '/');
                importPath = path.join(projectRoot, 'lib', libRelativePath);
                found = fs.existsSync(importPath) || fs.existsSync(importPath + '.hz');
            }

            let isDir = false;
            if (found) {
                const actualPath = fs.existsSync(importPath) ? importPath : importPath + '.hz';
                isDir = fs.lstatSync(actualPath).isDirectory();
            }

            if ((!found || isDir) && stmt.imports && stmt.imports.length > 0) {
                const libRelativePath = modNameStr.replace(/\./g, '/');
                let anyFound = false;
                for (const imp of stmt.imports) {
                    const pkgImp = resolvePackageModulePath(baseDir, `${modNameStr}.${imp.name}`);
                    const impPath = pkgImp || path.join(projectRoot, 'lib', libRelativePath, imp.name);
                    const resolvedImpPath = fs.existsSync(impPath) ? impPath : (fs.existsSync(impPath + '.hz') ? impPath + '.hz' : null);
                    if (resolvedImpPath && !fs.lstatSync(resolvedImpPath).isDirectory()) {
                        stmt._hzNamespaceImports = stmt._hzNamespaceImports || [];
                        stmt._hzNamespaceImports.push({
                            alias: imp.alias || imp.name,
                            name: imp.name,
                            filePath: path.resolve(resolvedImpPath)
                        });
                        const impRaw = fs.readFileSync(resolvedImpPath, 'utf8');
                        loadAstWithStdlib(impRaw, resolvedImpPath, fileToSource, loadedFiles, statements, true);
                        anyFound = true;
                    }
                }
                if (!anyFound && isDir) {
                    const modHz = path.join(importPath, 'mod.hz');
                    if (fs.existsSync(modHz)) {
                        const impRaw = fs.readFileSync(modHz, 'utf8');
                        loadAstWithStdlib(impRaw, modHz, fileToSource, loadedFiles, statements, true);
                    }
                }
            } else if (found && !isDir) {
                const actualPath = fs.existsSync(importPath) ? importPath : importPath + '.hz';
                const impRaw = fs.readFileSync(actualPath, 'utf8');
                loadAstWithStdlib(impRaw, actualPath, fileToSource, loadedFiles, statements, true);
            }
        }

        if (isImported && !IMPORTED_DECLARATION_TYPES.has(stmt.type)) {
            continue;
        }
        statements.push(stmt);
    }
}

// Helper to compile a string of Horizon code into WebAssembly bytes (with full stdlib resolution + memory/disk cache)
const PREBUILT_CACHE_DIR = path.join(__dirname, 'prebuilt-cache');
const yieldToEventLoop = () => new Promise(resolve => setImmediate(resolve));

async function compileHorizonToWasmAsync(rawCode, onProgress = null) {
    const report = async (percent, stage) => {
        if (!onProgress) return;
        onProgress(percent, stage);
        await yieldToEventLoop();
    };

    const normalized = String(rawCode).replace(/\r\n/g, '\n');
    const hash = crypto.createHash('sha256').update(normalized).digest('hex');
    const cached = wasmCompileCache.get(hash);
    if (cached) {
        await report(100, 'Loaded from cache');
        return { ...cached, cached: true };
    }

    // Fast path: check pre-compiled disk cache for curated demos (< 1ms, 0 MB ANTLR heap!)
    const diskCachePath = path.join(PREBUILT_CACHE_DIR, `${hash}.json`);
    if (fs.existsSync(diskCachePath)) {
        try {
            const diskEntry = JSON.parse(fs.readFileSync(diskCachePath, 'utf8'));
            const result = {
                wasmBytes: Buffer.from(diskEntry.wasmHex, 'hex'),
                imports: diskEntry.imports || [],
            };
            wasmCompileCache.set(hash, result);
            await report(100, 'Loaded from cache');
            return { ...result, cached: true };
        } catch (_) {}
    }

    const fileToSource = new Map();
    const syntheticPath = path.resolve(path.join(projectRoot, 'playground.hz'));
    fileToSource.set(syntheticPath, normalized);

    await report(8, 'Preprocessing & lexing...');
    const input = preprocess(normalized);
    const chars = new antlr4.InputStream(input);
    const lexer = new HorizonLexer(chars);
    const tokens = new antlr4.CommonTokenStream(lexer);
    tokens.fill();

    await report(18, 'Parsing syntax...');
    const parser = new HorizonParser(tokens);
    parser.removeErrorListeners();
    const errorListener = new HorizonErrorListener(syntheticPath, input);

    let tree;
    parser._interp.predictionMode = antlr4.atn.PredictionMode.SLL;
    parser._errHandler = new antlr4.error.BailErrorStrategy();
    try {
        tree = parser.program();
    } catch (_) {
        await report(28, 'Parsing syntax...');
        tokens.seek(0);
        parser.reset();
        parser.removeErrorListeners();
        parser.addErrorListener(errorListener);
        parser._errHandler = new antlr4.error.DefaultErrorStrategy();
        parser._interp.predictionMode = antlr4.atn.PredictionMode.LL;
        tree = parser.program();
    }
    if (errorListener.hasErrors()) {
        throw new Error(errorListener.formatErrors());
    }

    await report(44, 'Building AST & resolving stdlib...');
    const builder = new ASTBuilder();
    const rootAst = builder.visit(tree);
    const loadedFiles = new Set([syntheticPath]);
    const statements = [];
    const baseDir = path.dirname(syntheticPath);
    for (const stmt of rootAst.statements) {
        stmt._sourceFile = syntheticPath;
        if (stmt.type === 'ImportDeclaration') {
            let modNameStr = '';
            if (typeof stmt.moduleName === 'string') {
                modNameStr = stmt.moduleName;
            } else if (stmt.moduleName.type === 'Identifier') {
                modNameStr = stmt.moduleName.name;
            } else if (stmt.moduleName.type === 'MemberAccess') {
                let curr = stmt.moduleName;
                const parts = [];
                while (curr && curr.type === 'MemberAccess') {
                    parts.push(curr.member);
                    curr = curr.object;
                }
                if (curr && curr.type === 'Identifier') parts.push(curr.name);
                modNameStr = parts.reverse().join('.');
            }
            stmt.resolvedModuleName = modNameStr;

            let importPath = path.join(baseDir, modNameStr);
            let found = fs.existsSync(importPath) || fs.existsSync(importPath + '.hz');
            if (!found) {
                const pkgPath = resolvePackageModulePath(baseDir, modNameStr);
                if (pkgPath) {
                    importPath = pkgPath;
                    found = true;
                }
            }
            if (!found) {
                const libRelativePath = modNameStr.replace(/\./g, '/');
                importPath = path.join(projectRoot, 'lib', libRelativePath);
                found = fs.existsSync(importPath) || fs.existsSync(importPath + '.hz');
            }
            let isDir = false;
            if (found) {
                const actualPath = fs.existsSync(importPath) ? importPath : importPath + '.hz';
                isDir = fs.lstatSync(actualPath).isDirectory();
            }
            if ((!found || isDir) && stmt.imports && stmt.imports.length > 0) {
                const libRelativePath = modNameStr.replace(/\./g, '/');
                let anyFound = false;
                for (const imp of stmt.imports) {
                    const pkgImp = resolvePackageModulePath(baseDir, `${modNameStr}.${imp.name}`);
                    const impPath = pkgImp || path.join(projectRoot, 'lib', libRelativePath, imp.name);
                    const resolvedImpPath = fs.existsSync(impPath) ? impPath : (fs.existsSync(impPath + '.hz') ? impPath + '.hz' : null);
                    if (resolvedImpPath && !fs.lstatSync(resolvedImpPath).isDirectory()) {
                        stmt._hzNamespaceImports = stmt._hzNamespaceImports || [];
                        stmt._hzNamespaceImports.push({
                            alias: imp.alias || imp.name,
                            name: imp.name,
                            filePath: path.resolve(resolvedImpPath)
                        });
                        const impRaw = fs.readFileSync(resolvedImpPath, 'utf8');
                        loadAstWithStdlib(impRaw, resolvedImpPath, fileToSource, loadedFiles, statements, true);
                        anyFound = true;
                    }
                }
                if (!anyFound && isDir) {
                    const modHz = path.join(importPath, 'mod.hz');
                    if (fs.existsSync(modHz)) {
                        const impRaw = fs.readFileSync(modHz, 'utf8');
                        loadAstWithStdlib(impRaw, modHz, fileToSource, loadedFiles, statements, true);
                    }
                }
            } else if (found && !isDir) {
                const actualPath = fs.existsSync(importPath) ? importPath : importPath + '.hz';
                const impRaw = fs.readFileSync(actualPath, 'utf8');
                loadAstWithStdlib(impRaw, actualPath, fileToSource, loadedFiles, statements, true);
            }
        }
        statements.push(stmt);
    }

    await report(60, 'Semantic analysis & type checking...');
    const ast = { type: 'Program', statements };
    const analyzer = new SemanticAnalyzer();
    try {
        analyzer.analyze(ast, fileToSource);
    } catch (e) {
        if (e && typeof e.prettyPrint === 'function') {
            throw new Error(e.prettyPrint());
        }
        throw e;
    }

    await report(76, 'Emitting WebAssembly (.hzc)...');
    const emitter = new WasmEmitter({ fastMode: true });
    const wasmBytes = emitter.emit(ast);

    await report(92, 'Validating WASM module...');
    const mod = new WebAssembly.Module(wasmBytes);
    const imports = [...new Set(WebAssembly.Module.imports(mod).map(i => i.module))];

    const result = { wasmBytes, imports };
    if (wasmCompileCache.size >= MAX_WASM_CACHE) {
        const firstKey = wasmCompileCache.keys().next().value;
        wasmCompileCache.delete(firstKey);
    }
    wasmCompileCache.set(hash, result);
    await report(100, 'Ready');
    return { ...result, cached: false };
}

function compileHorizonToWasm(rawCode) {
    const normalized = String(rawCode).replace(/\r\n/g, '\n');
    const hash = crypto.createHash('sha256').update(normalized).digest('hex');
    const cached = wasmCompileCache.get(hash);
    if (cached) return cached;

    // Fast path: check pre-compiled disk cache for curated demos (< 1ms, 0 MB ANTLR heap!)
    const diskCachePath = path.join(PREBUILT_CACHE_DIR, `${hash}.json`);
    if (fs.existsSync(diskCachePath)) {
        try {
            const diskEntry = JSON.parse(fs.readFileSync(diskCachePath, 'utf8'));
            const result = {
                wasmBytes: Buffer.from(diskEntry.wasmHex, 'hex'),
                imports: diskEntry.imports || [],
            };
            wasmCompileCache.set(hash, result);
            return result;
        } catch (_) {}
    }

    const fileToSource = new Map();
    const syntheticPath = path.join(projectRoot, 'playground.hz');
    const statements = [];

    loadAstWithStdlib(normalized, syntheticPath, fileToSource, new Set(), statements, false);

    const ast = { type: 'Program', statements };
    const analyzer = new SemanticAnalyzer();
    try {
        analyzer.analyze(ast, fileToSource);
    } catch (e) {
        if (e && typeof e.prettyPrint === 'function') {
            throw new Error(e.prettyPrint());
        }
        throw e;
    }

    const emitter = new WasmEmitter({ fastMode: true });
    const wasmBytes = emitter.emit(ast);
    const mod = new WebAssembly.Module(wasmBytes);
    const imports = [...new Set(WebAssembly.Module.imports(mod).map(i => i.module))];

    const result = { wasmBytes, imports };
    if (wasmCompileCache.size >= MAX_WASM_CACHE) {
        const firstKey = wasmCompileCache.keys().next().value;
        wasmCompileCache.delete(firstKey);
    }
    wasmCompileCache.set(hash, result);
    return result;
}

const CURATED_REPO_EXAMPLES = [
    { id: 'web:invaders_hurdle', label: 'Invaders Hurdle! (HSM + inherit + InputMapper)', file: 'website/demos/invaders_hurdle.hz' },
    { id: 'web:pathtracer_gpu',  label: 'Path Tracer 3D (WebGPU @gpu WGSL + DoF Bokeh)', file: 'website/demos/pathtracer_web.hz' },
    { id: 'web:easing_piping',   label: 'Easing & Signal Piping (-> Ramp / In / Out / Bounce)', file: 'website/demos/easing_piping_web.hz' },
    { id: 'web:yoi_synth',       label: 'YOI! Dubstep Synth (Web Audio API + Oscilloscope)', file: 'website/demos/yoi_web.hz' },
    { id: 'web:mandelbrot',      label: 'Mandelbrot Fractal (640x480 — 1 CPU / ALL CPU / @gpu WebGPU)', file: 'website/demos/mandelbrot_web.hz' },
    { id: 'web:gamepad',         label: 'Gamepad Tester & Visualizer (Browser Gamepad API)', file: 'website/demos/gamepad_web.hz' },
    { id: 'web:piping_circuit',  label: 'Piping Circuit & Light Bulbs (-> Switch, FanOut & AND)', file: 'website/demos/piping_web.hz' },
];

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
    const reqUrl = (req.url || '/').split('?')[0];

    // Standard security headers
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

    // ─── API Routes ──────────────────────────────────────────────────
    if (req.method === 'POST' && reqUrl === '/api/compile') {
        const ip = getClientIp(req);
        const rl = checkCompileRateLimit(ip);
        if (!rl.allowed) {
            res.writeHead(429, {
                'Content-Type': 'application/json',
                'Retry-After': String(rl.retryAfterSec),
            });
            res.end(JSON.stringify({
                success: false,
                error: `Rate limit exceeded. Try again in ${rl.retryAfterSec}s.`,
            }));
            return;
        }

        let body = '';
        let byteLen = 0;
        let tooLarge = false;
        req.on('data', chunk => {
            byteLen += chunk.length;
            if (byteLen > MAX_COMPILE_BODY_BYTES) {
                tooLarge = true;
                res.writeHead(413, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({
                    success: false,
                    error: `Source payload exceeds maximum limit (${MAX_COMPILE_BODY_BYTES / 1024} KB).`,
                }));
                req.destroy();
                return;
            }
            body += chunk;
        });
        req.on('end', async () => {
            if (tooLarge) return;
            const wantsStream = String(req.headers.accept || '').includes('text/event-stream');
            let parsedBody;
            try {
                parsedBody = JSON.parse(body);
            } catch (_) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ success: false, error: 'Invalid JSON request body' }));
                return;
            }
            const { code } = parsedBody || {};
            if (!code || typeof code !== 'string') {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ success: false, error: 'Code is required' }));
                return;
            }

            if (wantsStream) {
                res.writeHead(200, {
                    'Content-Type': 'text/event-stream; charset=utf-8',
                    'Cache-Control': 'no-cache, no-transform',
                    'Connection': 'keep-alive',
                    'X-Accel-Buffering': 'no',
                });
                const sendEvent = (obj) => {
                    if (!res.writableEnded) {
                        res.write(`data: ${JSON.stringify(obj)}\n\n`);
                    }
                };
                try {
                    const { wasmBytes, imports, cached } = await compileHorizonToWasmAsync(code, (percent, stage) => {
                        sendEvent({ type: 'progress', percent, stage });
                    });
                    const wasmHex = Buffer.from(wasmBytes).toString('hex');
                    sendEvent({
                        type: 'result',
                        success: true,
                        wasm: wasmHex,
                        size: wasmBytes.length,
                        imports,
                        cached: Boolean(cached),
                    });
                } catch (err) {
                    sendEvent({
                        type: 'error',
                        success: false,
                        error: err.message || 'Compilation failed with unknown error',
                    });
                } finally {
                    if (!res.writableEnded) res.end();
                }
                return;
            }

            try {
                const { wasmBytes, imports } = compileHorizonToWasm(code);
                const wasmHex = Buffer.from(wasmBytes).toString('hex');

                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({
                    success: true,
                    wasm: wasmHex,
                    size: wasmBytes.length,
                    imports,
                }));
            } catch (err) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({
                    success: false,
                    error: err.message || 'Compilation failed with unknown error'
                }));
            }
        });
        return;
    }

    if (req.method === 'GET' && reqUrl.startsWith('/api/prebuilt/')) {
        const hash = reqUrl.slice('/api/prebuilt/'.length);
        if (!/^[a-f0-9]{64}$/.test(hash)) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Not found' }));
            return;
        }
        const diskCachePath = path.join(PREBUILT_CACHE_DIR, `${hash}.json`);
        if (!fs.existsSync(diskCachePath)) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Not found' }));
            return;
        }
        fs.readFile(diskCachePath, (err, content) => {
            if (err) {
                res.writeHead(404, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Not found' }));
                return;
            }
            res.writeHead(200, {
                'Content-Type': 'application/json',
                'Cache-Control': 'no-cache',
            });
            res.end(content);
        });
        return;
    }

    if (req.method === 'GET' && reqUrl === '/api/version') {
        try {
            const pkg = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'));
            const raw = String(pkg.version || '0.1.0-alpha');
            const m = raw.match(/^(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/);
            const base = m
                ? `v${Number(m[3]) === 0 ? `${m[1]}.${m[2]}` : `${m[1]}.${m[2]}.${m[3]}`}${m[4] ? ` ${m[4]}` : ''}`
                : `v${raw}`;
            const display = `${base} · #${BUILD_ID}`;
            res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' });
            res.end(JSON.stringify({ version: raw, build: BUILD_ID, display }));
        } catch (err) {
            res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' });
            res.end(JSON.stringify({ version: '0.1.0-alpha', build: BUILD_ID, display: `v0.1 alpha · #${BUILD_ID}` }));
        }
        return;
    }

    if (req.method === 'GET' && reqUrl === '/api/examples') {
        const list = CURATED_REPO_EXAMPLES.filter(e => fs.existsSync(path.join(projectRoot, e.file)))
            .map(e => ({ id: e.id, label: e.label, file: e.file }));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ examples: list }));
        return;
    }

    if (req.method === 'GET' && reqUrl.startsWith('/api/examples/')) {
        const id = decodeURIComponent(reqUrl.slice('/api/examples/'.length));
        const entry = CURATED_REPO_EXAMPLES.find(e => e.id === id);
        if (!entry) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Example not found' }));
            return;
        }
        const fullPath = path.join(projectRoot, entry.file);
        const code = fs.readFileSync(fullPath, 'utf8');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: entry.id, label: entry.label, file: entry.file, code }));
        return;
    }

    // ─── Static File Server ──────────────────────────────────────────
    let filePath = reqUrl === '/' || reqUrl === ''
        ? path.join(__dirname, 'index.html')
        : path.join(__dirname, reqUrl);

    // Guard against directory traversal
    const relative = path.relative(__dirname, filePath);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('403 Forbidden');
        return;
    }

    // If file doesn't exist, serve index.html (fallback for SPA routing)
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(__dirname, 'index.html');
    }

    const ext = path.extname(filePath);
    const mime = MIME_TYPES[ext] || 'application/octet-stream';
    const isCompilerBundle = path.basename(filePath) === 'compiler-worker.bundle.js';
    const acceptsGzip = String(req.headers['accept-encoding'] || '').includes('gzip');
    const gzPath = `${filePath}.gz`;

    if (isCompilerBundle && acceptsGzip && fs.existsSync(gzPath)) {
        fs.readFile(gzPath, (err, content) => {
            if (err) {
                res.writeHead(500, { 'Content-Type': 'text/plain' });
                res.end('500 Internal Server Error');
                return;
            }
            res.writeHead(200, {
                'Content-Type': mime,
                'Content-Encoding': 'gzip',
                'Vary': 'Accept-Encoding',
                'Cache-Control': 'public, max-age=86400',
                'Content-Length': content.length,
            });
            res.end(content);
        });
        return;
    }

    fs.readFile(filePath, (err, content) => {
        if (err) {
            res.writeHead(500, { 'Content-Type': 'text/plain' });
            res.end('500 Internal Server Error');
        } else {
            res.writeHead(200, {
                'Content-Type': mime,
                'Cache-Control': isCompilerBundle
                    ? 'public, max-age=86400'
                    : 'no-store, no-cache, must-revalidate, proxy-revalidate'
            });
            res.end(content);
        }
    });
});

server.listen(PORT, HOST, () => {
    console.log(`\n🌅 Horizon Web Server is running on http://${HOST}:${PORT}`);
    console.log(`👉 Open http://localhost:${PORT} in your web browser.\n`);

    // Primary compilation now runs in the browser Web Worker (compiler-worker.bundle.js),
    // so backend DFA warmup is opt-in (BACKEND_WARMUP=1) to keep Droplet RAM/CPU minimal.
    if (process.env.BACKEND_WARMUP === '1') {
        setTimeout(() => {
            const warmupFiles = [
                'website/demos/pathtracer_web.hz',
                'website/demos/yoi_web.hz',
            ];
            const t0 = Date.now();
            for (const rel of warmupFiles) {
                try {
                    const abs = path.join(projectRoot, rel);
                    if (!fs.existsSync(abs)) continue;
                    const raw = fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n');
                    loadAstWithStdlib(raw, abs, new Map(), new Set(), [], false);
                } catch (_) {}
            }
            console.log(`⚡ Compiler DFA & stdlib AST cache warmed in ${Date.now() - t0} ms`);
        }, 1200);
    }
});
