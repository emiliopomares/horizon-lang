import antlr4 from 'antlr4';
import HorizonLexer from '../src/parser/HorizonLexer.js';
import HorizonParser from '../src/parser/HorizonParser.js';
import { ASTBuilder } from '../src/compiler/ASTBuilder.js';
import { SemanticAnalyzer } from '../src/compiler/SemanticAnalyzer.js';
import { WasmEmitter } from '../src/targets/wasm/WasmEmitter.js';
import { preprocess } from '../src/compiler/preprocessor.js';
import { HorizonErrorListener } from '../src/compiler/errors.js';
import { STDLIB_FILES } from 'virtual:horizon-stdlib-vfs';

const IMPORTED_DECLARATION_TYPES = new Set([
    'ImportDeclaration',
    'ModuleDeclaration',
    'FunctionDeclaration',
    'StructDeclaration',
    'ClassDeclaration',
    'UnitDeclaration',
    'InterfaceDeclaration',
    'EnumDeclaration',
]);

const stdlibAstCache = new Map();
const wasmCompileCache = new Map();
const MAX_WASM_CACHE = 32;

function normalizeVfsPath(p) {
    return String(p).replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+/g, '/');
}

function vfsHasFile(relPath) {
    return Object.prototype.hasOwnProperty.call(STDLIB_FILES, normalizeVfsPath(relPath));
}

function vfsIsDir(relPath) {
    const prefix = normalizeVfsPath(relPath).replace(/\/$/, '') + '/';
    for (const k of Object.keys(STDLIB_FILES)) {
        if (k.startsWith(prefix)) return true;
    }
    return false;
}

function parseSource(rawCode, virtualPath, fileToSource, useCache = false) {
    fileToSource.set(virtualPath, rawCode);
    if (useCache && stdlibAstCache.has(virtualPath)) {
        return stdlibAstCache.get(virtualPath);
    }

    const input = preprocess(rawCode);
    const chars = new antlr4.InputStream(input);
    const lexer = new HorizonLexer(chars);
    const tokens = new antlr4.CommonTokenStream(lexer);
    const parser = new HorizonParser(tokens);
    parser.removeErrorListeners();
    const errorListener = new HorizonErrorListener(virtualPath, input);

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

    const ast = new ASTBuilder().visit(tree);
    if (useCache) stdlibAstCache.set(virtualPath, ast);
    return ast;
}

function resolveStdlibImport(baseDir, modNameStr, stmt, fileToSource, loadedFiles, statements) {
    const libRel = modNameStr.replace(/\./g, '/');
    const candidates = [
        baseDir ? `${baseDir}/${modNameStr}` : null,
        `lib/${libRel}`,
    ].filter(Boolean);

    let foundPath = null;
    let isDir = false;
    for (const c of candidates) {
        if (vfsHasFile(c)) { foundPath = normalizeVfsPath(c); isDir = false; break; }
        if (vfsHasFile(`${c}.hz`)) { foundPath = normalizeVfsPath(`${c}.hz`); isDir = false; break; }
        if (vfsIsDir(c)) { foundPath = normalizeVfsPath(c); isDir = true; break; }
    }

    if ((!foundPath || isDir) && stmt.imports && stmt.imports.length > 0) {
        let anyFound = false;
        for (const imp of stmt.imports) {
            const impRel = `lib/${libRel}/${imp.name}`;
            const resolved = vfsHasFile(impRel) ? normalizeVfsPath(impRel)
                : (vfsHasFile(`${impRel}.hz`) ? normalizeVfsPath(`${impRel}.hz`) : null);
            if (resolved) {
                stmt._hzNamespaceImports = stmt._hzNamespaceImports || [];
                stmt._hzNamespaceImports.push({
                    alias: imp.alias || imp.name,
                    name: imp.name,
                    filePath: '/' + resolved,
                });
                loadAstWithStdlib(STDLIB_FILES[resolved], '/' + resolved, fileToSource, loadedFiles, statements, true);
                anyFound = true;
            }
        }
        if (!anyFound && isDir && vfsHasFile(`${foundPath}/mod.hz`)) {
            const modFile = normalizeVfsPath(`${foundPath}/mod.hz`);
            loadAstWithStdlib(STDLIB_FILES[modFile], '/' + modFile, fileToSource, loadedFiles, statements, true);
        }
    } else if (foundPath && !isDir) {
        loadAstWithStdlib(STDLIB_FILES[foundPath], '/' + foundPath, fileToSource, loadedFiles, statements, true);
    }
}

function extractModName(stmt) {
    if (typeof stmt.moduleName === 'string') return stmt.moduleName;
    if (stmt.moduleName?.type === 'Identifier') return stmt.moduleName.name;
    if (stmt.moduleName?.type === 'MemberAccess') {
        let curr = stmt.moduleName;
        const parts = [];
        while (curr && curr.type === 'MemberAccess') {
            parts.push(curr.member);
            curr = curr.object;
        }
        if (curr && curr.type === 'Identifier') parts.push(curr.name);
        return parts.reverse().join('.');
    }
    return '';
}

function loadAstWithStdlib(rawCode, virtualPath, fileToSource, loadedFiles, statements, isImported) {
    if (loadedFiles.has(virtualPath)) return;
    loadedFiles.add(virtualPath);

    const ast = parseSource(rawCode, virtualPath, fileToSource, isImported);
    const norm = normalizeVfsPath(virtualPath);
    const lastSlash = norm.lastIndexOf('/');
    const baseDir = lastSlash >= 0 ? norm.slice(0, lastSlash) : '';

    for (const stmt of ast.statements) {
        stmt._sourceFile = virtualPath;
        if (stmt.type === 'ImportDeclaration') {
            const modNameStr = extractModName(stmt);
            stmt.resolvedModuleName = modNameStr;
            resolveStdlibImport(baseDir, modNameStr, stmt, fileToSource, loadedFiles, statements);
        }
        if (isImported && !IMPORTED_DECLARATION_TYPES.has(stmt.type)) continue;
        statements.push(stmt);
    }
}

function compileInWorker(rawCode, report) {
    const normalized = String(rawCode).replace(/\r\n/g, '\n');
    const cached = wasmCompileCache.get(normalized);
    if (cached) {
        report(100, 'Loaded from local cache');
        return { ...cached, cached: true };
    }

    const fileToSource = new Map();
    const syntheticPath = '/playground.hz';
    fileToSource.set(syntheticPath, normalized);

    report(8, 'Preprocessing & lexing (local)...');
    const input = preprocess(normalized);
    const chars = new antlr4.InputStream(input);
    const lexer = new HorizonLexer(chars);
    const tokens = new antlr4.CommonTokenStream(lexer);
    tokens.fill();

    report(18, 'Parsing syntax (local SLL)...');
    const parser = new HorizonParser(tokens);
    parser.removeErrorListeners();
    const errorListener = new HorizonErrorListener(syntheticPath, input);

    let tree;
    parser._interp.predictionMode = antlr4.atn.PredictionMode.SLL;
    parser._errHandler = new antlr4.error.BailErrorStrategy();
    try {
        tree = parser.program();
    } catch (_) {
        report(28, 'Parsing syntax (local LL)...');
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

    report(44, 'Building AST & resolving stdlib...');
    const rootAst = new ASTBuilder().visit(tree);
    const loadedFiles = new Set([syntheticPath]);
    const statements = [];
    for (const stmt of rootAst.statements) {
        stmt._sourceFile = syntheticPath;
        if (stmt.type === 'ImportDeclaration') {
            const modNameStr = extractModName(stmt);
            stmt.resolvedModuleName = modNameStr;
            resolveStdlibImport('', modNameStr, stmt, fileToSource, loadedFiles, statements);
        }
        statements.push(stmt);
    }

    report(62, 'Semantic analysis & type checking...');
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

    report(78, 'Emitting WebAssembly (.hzc)...');
    const emitter = new WasmEmitter({ fastMode: true });
    const wasmBytes = emitter.emit(ast);

    report(93, 'Validating WASM module...');
    const mod = new WebAssembly.Module(wasmBytes);
    const imports = [...new Set(WebAssembly.Module.imports(mod).map(i => i.module))];

    const bytesCopy = new Uint8Array(wasmBytes);
    const result = { wasmBytes: bytesCopy, imports };
    if (wasmCompileCache.size >= MAX_WASM_CACHE) {
        const firstKey = wasmCompileCache.keys().next().value;
        wasmCompileCache.delete(firstKey);
    }
    wasmCompileCache.set(normalized, result);
    report(100, 'Compiled locally!');
    return { ...result, cached: false };
}

self.onmessage = (event) => {
    const msg = event.data || {};
    if (msg.type === 'warmup') {
        try {
            compileInWorker('from Horizon.System.IO import Console\nConsole.log("ok")\n', () => {});
            self.postMessage({ type: 'ready' });
        } catch (err) {
            self.postMessage({ type: 'ready', warn: err.message });
        }
        return;
    }

    if (msg.type === 'compile') {
        const { id, code } = msg;
        try {
            const { wasmBytes, imports, cached } = compileInWorker(code, (percent, stage) => {
                self.postMessage({ id, type: 'progress', percent, stage });
            });
            // Send a fresh copy so the cache retains its own buffer
            const transferable = new Uint8Array(wasmBytes);
            self.postMessage(
                {
                    id,
                    type: 'result',
                    success: true,
                    wasm: transferable,
                    size: transferable.byteLength,
                    imports,
                    cached: Boolean(cached),
                },
                [transferable.buffer]
            );
        } catch (err) {
            self.postMessage({
                id,
                type: 'error',
                success: false,
                error: err?.message || String(err),
            });
        }
    }
};

self.postMessage({ type: 'loaded' });
