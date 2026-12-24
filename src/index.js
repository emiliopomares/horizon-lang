#!/usr/bin/env node

/**
 * Horizon Language Compiler CLI
 * 
 * Usage:
 *   hzc run <file.hz>                  — Interpret a .hz file (Node.js)
 *   hzc build <file.hz> [-o output]    — Transpile to C++
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';
import antlr4 from 'antlr4';
import HorizonLexer from './parser/HorizonLexer.js';
import HorizonParser from './parser/HorizonParser.js';
import { HorizonErrorListener } from './compiler/errors.js';
import { ASTBuilder } from './compiler/ASTBuilder.js';
import { CppEmitter } from './targets/cpp/CppEmitter.js';
import { WasmEmitter } from './targets/wasm/WasmEmitter.js';
import { NodeWasmRuntime } from './runtime/wasm/node_runtime.js';
import { preprocess } from './compiler/preprocessor.js';
import { SemanticAnalyzer } from './compiler/SemanticAnalyzer.js';
import { runPkgCommand, resolvePackageModulePath } from './pkg/manager.js';
import { loadPluginsFromArgs } from './plugins/loader.js';
import { pluginRegistry } from './plugins/registry.js';
import { startNodeDaemon } from './distributed/node_daemon.js';
import { validateLowspec, formatDiagnostic } from './compiler/LowspecValidator.js';

function main() {
    const args = process.argv.slice(2);

    const __filename = fileURLToPath(import.meta.url);
    const projectRoot = path.resolve(path.dirname(__filename), '..');

    // Load and register compiler plugins
    const plugins = loadPluginsFromArgs(args, projectRoot);
    for (const plugin of plugins) {
        pluginRegistry.register(plugin);
    }

    if (args.length === 0) {
        printUsage();
        process.exit(1);
    }

    const command = args[0];
    const metaOverrides = {};

    // Parse metadata overrides: --meta.appid=com.test
    for (const arg of args) {
        if (arg.startsWith('--meta.')) {
            const parts = arg.substring(7).split('=');
            if (parts.length === 2) {
                metaOverrides[parts[0]] = parts[1];
            }
        }
    }

    // Parse --target flag (can be --target=wasm or --target wasm)
    let target = null;
    const targetFlagIndex = args.indexOf('--target');
    if (targetFlagIndex !== -1 && targetFlagIndex + 1 < args.length) {
        target = args[targetFlagIndex + 1];
    } else {
        const targetArg = args.find(arg => arg.startsWith('--target='));
        if (targetArg) {
            target = targetArg.substring(9);
        }
    }

    switch (command) {
        case 'run':
            if (!args[1]) {
                console.error('Error: No input file specified.');
                process.exit(1);
            }
            if (args[1].endsWith('.hzc')) {
                runWasm(args[1]);
            } else if (target === 'wasm' || target === 'bytecode') {
                runHzInWasm(args[1], metaOverrides);
            } else {
                runFile(args[1], metaOverrides);
            }
            break;

        case 'build':
        case '-c': {
            if (!args[1]) {
                console.error('Error: No input file specified.');
                process.exit(1);
            }
            const outputFlag = args.indexOf('-o');
            const output = outputFlag !== -1 ? args[outputFlag + 1] : null;
            
            if (target === 'wasm' || target === 'bytecode') {
                buildWasm(args[1], output, metaOverrides);
            } else {
                buildFile(args[1], output, metaOverrides);
            }
            break;
        }

        case 'compile-wasm':
        case 'wasm':
            if (!args[1]) {
                console.error('Error: No input file specified.');
                process.exit(1);
            }
            const wasmOutputFlag = args.indexOf('-o');
            const wasmOutput = wasmOutputFlag !== -1 ? args[wasmOutputFlag + 1] : null;
            buildWasm(args[1], wasmOutput, metaOverrides);
            break;

        case 'emit-cpp': {
            if (!args[1]) {
                console.error('Error: No input file specified.');
                process.exit(1);
            }
            const outIdx = args.indexOf('-o');
            const outFile = outIdx !== -1 ? args[outIdx + 1] : null;
            emitCppOnly(args[1], outFile, metaOverrides);
            break;
        }

        case 'emit-c':
            emitCCommand(args.slice(1), metaOverrides).catch((e) => {
                console.error(`[hzc] emit-c failed: ${e && e.stack ? e.stack : e}`);
                process.exit(2);
            });
            break;

        case 'build-hzp': {
            const hzpOpts = parseBuildHzpArgs(args.slice(1));
            if (!hzpOpts.filePath) {
                console.error('Error: No input file specified.');
                process.exit(1);
            }
            buildHzp(hzpOpts.filePath, {
                outputPath: hzpOpts.outputPath,
                resourcesDir: hzpOpts.resourcesDir,
                mount: hzpOpts.mount,
                metaOverrides,
            });
            break;
        }

        case 'pkg':
            runPkgCommand(args.slice(1));
            break;

        case 'node': {
            let port = 43001;
            let name = os.hostname();
            const rest = args.slice(1);
            for (let i = 0; i < rest.length; i++) {
                const a = rest[i];
                if (a === '--port' && i + 1 < rest.length) {
                    const parsed = parseInt(rest[++i], 10);
                    if (!Number.isNaN(parsed) && parsed > 0 && parsed <= 65535) port = parsed;
                } else if (a.startsWith('--port=')) {
                    const parsed = parseInt(a.slice(7), 10);
                    if (!Number.isNaN(parsed) && parsed > 0 && parsed <= 65535) port = parsed;
                } else if (a === '--name' && i + 1 < rest.length) {
                    name = rest[++i];
                } else if (a.startsWith('--name=')) {
                    name = a.slice(7);
                }
            }
            startNodeDaemon({ port, name });
            break;
        }

        default:
            console.error(`Unknown command: ${command}`);
            printUsage();
            process.exit(1);
    }
}

function parseBuildHzpArgs(restArgs) {
    let filePath = null;
    let outputPath = null;
    let resourcesDir = null;
    let mount = 'Resources/Plugindata';
    const valueFlags = new Set(['-o', '--output', '--resources', '--mount', '--target', '--plugin', '--load-plugin', '--exclude-plugin']);

    for (let i = 0; i < restArgs.length; i++) {
        const arg = restArgs[i];
        if (arg === '-o' || arg === '--output') {
            outputPath = restArgs[++i] || null;
        } else if (arg.startsWith('-o=')) {
            outputPath = arg.slice(3);
        } else if (arg.startsWith('--output=')) {
            outputPath = arg.slice(9);
        } else if (arg === '--resources') {
            resourcesDir = restArgs[++i] || null;
        } else if (arg.startsWith('--resources=')) {
            resourcesDir = arg.slice(12);
        } else if (arg === '--mount') {
            mount = restArgs[++i] || mount;
        } else if (arg.startsWith('--mount=')) {
            mount = arg.slice(8) || mount;
        } else if (valueFlags.has(arg)) {
            i++;
        } else if (arg.startsWith('-')) {
            continue;
        } else if (!filePath) {
            filePath = arg;
        }
    }

    return { filePath, outputPath, resourcesDir, mount };
}

function printUsage() {
    console.log(`
🌅 Horizon Language Compiler v0.2.0

Usage:
  hzc run <file.hz|file.hzc>            Compile & run a Horizon file (or run .hzc bytecode)
  hzc build <file.hz> [-o output]       Compile to native C++ binary (default) or WASM
  hzc emit-c --profile=lowspec <file.hz> -o out.c --plugin manifest.json [--header-out out.h] [--check]
                                          Lower a lowspec-profile unit to freestanding C99
                                          (--check validates only: prints file:line:col CODE message, exit 1 on errors)
  hzc build-hzp <file.hz> [options]     Compile & package a Horizon plugin (.hzp)
  hzc compile-wasm <file.hz> [-o out]   Compile to WASM bytecode (.hzc)
  hzc node [--port <N>] [--name <id>]   Start a Horizon distributed dfor LAN worker daemon

Options:
  --target <target>                     Compilation target:
                                          - cpp (default)
                                          - wasm, bytecode
  --resources <dir>                     Directory of resource assets for build-hzp
  --mount <virtualPath>                 VFS mount point for build-hzp (default: Resources/Plugindata)
  --plugin <path>                       Path to dynamic plugin manifest.json
  --load-plugin <name>                  Force load a discovered plugin (even if loadByDefault is false)
  --exclude-plugin <name>               Exclude a plugin from being loaded
  --port <port>                         TCP port for hzc node daemon (default: 43001)
  --name <label>                        Display name for hzc node daemon (default: hostname)

Examples:
  hzc run hello.hz
  hzc build hello.hz -o hello
  hzc build-hzp plugin.hz --resources assets -o build/plugin.hzp
  hzc build hello.hz --target wasm -o hello.hzc
  hzc compile-wasm hello.hz -o hello.hzc
  hzc node --port 43001 --name WorkerA
`);
}

const fileToSource = new Map();

async function runHzInWasm(filePath, metaOverrides = {}) {
    const ast = loadAst(filePath);
    if (ast.metadata) {
        Object.assign(ast.metadata.entries, metaOverrides);
    } else if (Object.keys(metaOverrides).length > 0) {
        ast.metadata = { type: 'MetaDeclaration', entries: metaOverrides };
    }
    const analyzer = new SemanticAnalyzer();
    try {
        analyzer.analyze(ast, fileToSource);
    } catch (e) {
        if (e.prettyPrint) console.error(e.prettyPrint());
        else console.error('Semantic Error:', e.message);
        process.exit(1);
    }
    const emitter = new WasmEmitter();
    const wasmBytes = emitter.emit(ast);
    const runtime = new NodeWasmRuntime();
    await runtime.run(Buffer.from(wasmBytes));
}

const isWin = process.platform === 'win32';
const isMac = process.platform === 'darwin';
const isLinux = process.platform === 'linux';

function runFile(filePath, metaOverrides = {}) {
    const tmpBase = path.join(os.tmpdir(), `hzc_run_${process.pid}_${Date.now()}`) + (isWin ? '.exe' : '');
    try {
        buildFile(filePath, tmpBase, metaOverrides);
        execSync(`"${tmpBase}"`, { stdio: 'inherit' });
    } finally {
        try { if (fs.existsSync(tmpBase)) fs.unlinkSync(tmpBase); } catch (_) {}
        try { if (fs.existsSync(`${tmpBase}.cpp`)) fs.unlinkSync(`${tmpBase}.cpp`); } catch (_) {}
    }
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

function loadAst(filePath, loadedFiles = new Set(), statements = [], isImported = false) {
    if (!fs.existsSync(filePath)) {
        if (fs.existsSync(filePath + '.hz')) filePath += '.hz';
        else throw new Error(`File not found: ${filePath}`);
    }
    
    // Use absolute paths for deduplication
    const absPath = path.resolve(filePath);
    if (loadedFiles.has(absPath)) return;
    loadedFiles.add(absPath);

    const raw = fs.readFileSync(absPath, 'utf8');
    fileToSource.set(absPath, raw);
    const input = preprocess(raw);
    const chars = new antlr4.InputStream(input);
    const lexer = new HorizonLexer(chars);
    const tokens = new antlr4.CommonTokenStream(lexer);
    const parser = new HorizonParser(tokens);

    parser.removeErrorListeners();
    const errorListener = new HorizonErrorListener(absPath, input);

    // Two-stage ANTLR4 parsing: try fast SLL first, fall back to full LL on ambiguity/syntax error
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
        console.error(`Compilation failed with syntax errors in ${filePath}:`);
        console.error(errorListener.formatErrors());
        process.exit(1);
    }

    const builder = new ASTBuilder();
    const ast = builder.visit(tree);
    
    const baseDir = path.dirname(absPath);

    for (const stmt of ast.statements) {
        stmt._sourceFile = absPath; // tag source file
        if (stmt.type === 'ImportDeclaration') {
            let modNameStr = '';
            if (typeof stmt.moduleName === 'string') {
                modNameStr = stmt.moduleName;
            } else if (stmt.moduleName.type === 'Identifier') {
                modNameStr = stmt.moduleName.name;
            } else if (stmt.moduleName.type === 'MemberAccess') {
                // For Horizon.System, it's a MemberAccess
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

            if (true) {
                // Try local first
                const localRelPath = modNameStr.replace(/\./g, '/');
                let importPath = path.join(baseDir, localRelPath);
                let found = fs.existsSync(importPath) || fs.existsSync(importPath + '.hz');
                
                const __filename = fileURLToPath(import.meta.url);
                const projectRoot = path.resolve(path.dirname(__filename), '..');

                // 2. Check installed project packages (.horizon/packages/)
                if (!found) {
                    const pkgPath = resolvePackageModulePath(baseDir, modNameStr);
                    if (pkgPath) {
                        importPath = pkgPath;
                        found = true;
                    }
                }

                // 3. Fallback to stdlib (lib/)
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
                            loadAst(resolvedImpPath, loadedFiles, statements, true);
                            anyFound = true;
                        }
                    }
                    if (!anyFound && isDir) {
                        const modHz = path.join(importPath, 'mod.hz');
                        if (fs.existsSync(modHz)) loadAst(modHz, loadedFiles, statements, true);
                    }
                } else if (found && !isDir) {
                    stmt._hzLoadedFile = path.resolve(fs.existsSync(importPath) ? importPath : importPath + '.hz');
                    loadAst(importPath, loadedFiles, statements, true);
                }
            }
        }
        // Add declarations (omit top-level executable statements when imported as a module)
        if (!isImported || IMPORTED_DECLARATION_TYPES.has(stmt.type)) {
            statements.push(stmt);
        }
    }

    return { type: 'Program', statements, metadata: ast.metadata, catchClauses: ast.catchClauses || [] };
}

function buildFile(filePath, outputPath, metaOverrides = {}) {
    const ast = loadAst(filePath);

    const analyzer = new SemanticAnalyzer();
    try {
        analyzer.analyze(ast, fileToSource);
    } catch (e) {
        if (e.prettyPrint) console.error(e.prettyPrint());
        else console.error('Semantic Error:', e.message);
        process.exit(1);
    }

    const emitter = new CppEmitter(metaOverrides);
    const cppCode = emitter.emit(ast);

    const defaultBase = path.join('build', path.basename(filePath, path.extname(filePath)));
    const cppOutputPath = outputPath ? (outputPath.endsWith('.cpp') ? outputPath : `${outputPath}.cpp`) : `${defaultBase}.cpp`;
    let binaryOutputPath = outputPath ? (outputPath.endsWith('.cpp') ? outputPath.slice(0, -4) : outputPath) : defaultBase;
    if (isWin && !binaryOutputPath.endsWith('.exe')) {
        binaryOutputPath += '.exe';
    }

    fs.mkdirSync(path.dirname(path.resolve(cppOutputPath)), { recursive: true });
    fs.writeFileSync(cppOutputPath, cppCode);
    console.log(`[hzc] Generated C++ source -> ${cppOutputPath}`);

    // Determine runtime include path
    const __filename = fileURLToPath(import.meta.url);
    const projectRoot = path.resolve(path.dirname(__filename), '..');
    const runtimePath = path.join(projectRoot, 'src', 'runtime', 'cpp');

    try {
        const compiler = process.env.HZ_CXX || (isMac ? 'clang++' : 'g++');
        let { platformFlags, platformLibs } = getPlatformCompileFlags(cppCode);
        if (isLinux && cppCode.includes('horizon_external.hpp')) {
            platformFlags += ' -rdynamic';
        }

        console.log(`[hzc] Compiling with ${compiler}...`);
        const { includeFlags, linkFlags } = collectPluginCompilerFlags(emitter.usedPlugins, projectRoot);

        const extraFlags = platformFlags ? ` ${platformFlags}` : '';
        const extraLibs = platformLibs ? ` ${platformLibs}` : '';
        const cmd = `${compiler} -std=c++20 -O3 -I"${projectRoot}" -I"${runtimePath}"${includeFlags}${extraFlags} "${cppOutputPath}" -o "${binaryOutputPath}"${linkFlags}${extraLibs}`;
        console.log(`[hzc] Running: ${cmd}`);
        execSync(cmd, { stdio: 'inherit' });
        console.log(`[hzc] Build successful -> ${binaryOutputPath}`);
    } catch (e) {
        console.error(`[hzc] C++ compilation failed!`);
        process.exit(1);
    }
}

function emitCppOnly(filePath, outputPath, metaOverrides = {}) {
    const ast = loadAst(filePath);

    const analyzer = new SemanticAnalyzer();
    try {
        analyzer.analyze(ast, fileToSource);
    } catch (e) {
        if (e.prettyPrint) console.error(e.prettyPrint());
        else console.error('Semantic Error:', e.message);
        process.exit(1);
    }

    const emitter = new CppEmitter(metaOverrides, { isPlugin: true });
    const cppCode = emitter.emit(ast);
    const outPath = outputPath || path.join('build', `${path.basename(filePath, path.extname(filePath))}.cpp`);
    fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    fs.writeFileSync(outPath, cppCode);
    const units = ast.statements
        .filter(s => s.type === 'UnitDeclaration')
        .map(s => s.name);
    console.log(`[hzc] Emitted C++ -> ${outPath} (units: ${units.join(', ')})`);
}

function parseEmitCArgs(restArgs) {
    const opts = { filePath: null, outputPath: null, headerOut: null, profile: null, check: false, manifests: [] };
    for (let i = 0; i < restArgs.length; i++) {
        const arg = restArgs[i];
        if (arg === '-o' || arg === '--output') opts.outputPath = restArgs[++i] || null;
        else if (arg.startsWith('--output=')) opts.outputPath = arg.slice(9);
        else if (arg === '--header-out') opts.headerOut = restArgs[++i] || null;
        else if (arg.startsWith('--header-out=')) opts.headerOut = arg.slice(13);
        else if (arg === '--profile') opts.profile = restArgs[++i] || null;
        else if (arg.startsWith('--profile=')) opts.profile = arg.slice(10);
        else if (arg === '--check') opts.check = true;
        else if (arg === '--plugin' || arg === '--load-plugin' || arg === '--exclude-plugin') {
            const v = restArgs[++i];
            if (arg === '--plugin' && v) opts.manifests.push(v);
        } else if (arg.startsWith('--plugin=')) opts.manifests.push(arg.slice(9));
        else if (arg === '--target') i++;
        else if (arg.startsWith('-')) continue;
        else if (!opts.filePath) opts.filePath = arg;
    }
    return opts;
}

/** Merges the `symbols` and `types` tables of the given plugin manifests (file or directory paths). */
function loadMergedManifest(manifestPaths) {
    const merged = { symbols: {}, types: {} };
    for (const mp of manifestPaths) {
        const file = fs.existsSync(mp) && fs.statSync(mp).isDirectory() ? path.join(mp, 'manifest.json') : mp;
        const json = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (!merged.name) { merged.name = json.name; merged.namespace = json.namespace; }
        Object.assign(merged.symbols, json.symbols || {});
        Object.assign(merged.types, json.types || {}, (json.cpp && json.cpp.types) || {});
    }
    return merged;
}

async function emitCCommand(restArgs, metaOverrides = {}) {
    const opts = parseEmitCArgs(restArgs);
    if (!opts.filePath) {
        console.error('Error: No input file specified.');
        process.exit(1);
    }
    if (opts.profile !== 'lowspec') {
        console.error(`Error: emit-c requires --profile=lowspec (got '${opts.profile || 'none'}').`);
        process.exit(1);
    }

    let manifest;
    try {
        manifest = loadMergedManifest(opts.manifests);
    } catch (e) {
        console.error(`Error: cannot read plugin manifest: ${e.message}`);
        process.exit(1);
    }

    const ast = loadAst(opts.filePath);
    const analyzer = new SemanticAnalyzer();
    try {
        analyzer.analyze(ast, fileToSource);
    } catch (e) {
        if (e.prettyPrint) console.error(e.prettyPrint());
        else console.error('Semantic Error:', e.message);
        process.exit(1);
    }

    const { errors, warnings } = validateLowspec(ast, { manifest });
    const lines = [
        ...errors.map(d => formatDiagnostic(d, opts.filePath)),
        ...warnings.map(d => formatDiagnostic(d, opts.filePath)),
    ];
    if (opts.check) {
        for (const l of lines) console.log(l);
        process.exit(errors.length > 0 ? 1 : 0);
    }
    for (const l of lines) console.error(l);
    if (errors.length > 0) process.exit(1);

    let emitC;
    try {
        ({ emitC } = await import('./targets/c/CEmitter.js'));
    } catch (e) {
        if (e && (e.code === 'ERR_MODULE_NOT_FOUND' || e.code === 'MODULE_NOT_FOUND') && /CEmitter/.test(String(e.message))) {
            console.error('[hzc] The C emitter (src/targets/c/CEmitter.js) is not available in this checkout.');
            process.exit(2);
        }
        throw e;
    }
    if (typeof emitC !== 'function') {
        console.error('[hzc] src/targets/c/CEmitter.js does not export emitC(program, { manifest, profile }).');
        process.exit(2);
    }

    const result = emitC(ast, { manifest, profile: 'lowspec', headerOut: opts.headerOut, metaOverrides });
    const source = typeof result === 'string' ? result : result.source;
    const header = typeof result === 'string' ? null : result.header;
    const outPath = opts.outputPath || path.join('build', `${path.basename(opts.filePath, path.extname(opts.filePath))}.c`);
    fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    fs.writeFileSync(outPath, source);
    if (opts.headerOut && header) {
        fs.mkdirSync(path.dirname(path.resolve(opts.headerOut)), { recursive: true });
        fs.writeFileSync(opts.headerOut, header);
    }
    const units = ast.statements.filter(st => st.type === 'UnitDeclaration').map(st => st.name);
    console.log(`[hzc] Emitted C (lowspec) -> ${outPath} (units: ${units.join(', ')}; ${warnings.length} warning(s))`);
}

function getPlatformCompileFlags(cppCode = '') {
    let platformFlags = '';
    let platformLibs = '-lpthread';

    if (isLinux) {
        platformFlags = '-DHORIZON_HAS_X11';
        platformLibs = '-lX11 -lpthread';
    } else if (isMac) {
        const hasXQuartz = fs.existsSync('/opt/X11/include/X11/Xlib.h');
        if (hasXQuartz) {
            platformFlags = '-DHORIZON_HAS_X11 -I/opt/X11/include';
            platformLibs = '-L/opt/X11/lib -lX11 -lpthread';
        }
        if (cppCode.includes('horizon_gpu.hpp')) {
            platformLibs += ' -lobjc';
        }
    } else if (isWin) {
        platformFlags = '';
        platformLibs = '-lgdi32 -luser32 -lws2_32 -lpthread';
    }
    return { platformFlags, platformLibs };
}

function collectPluginCompilerFlags(usedPlugins, projectRoot) {
    let includeFlags = '';
    let linkFlags = '';
    for (const plugin of (usedPlugins || [])) {
        if (!plugin.cpp) continue;
        if (plugin.cpp.includePaths) {
            for (const p of plugin.cpp.includePaths) {
                const resolvedPath = p.replace(/{projectRoot}/g, projectRoot);
                includeFlags += ` -I"${resolvedPath}"`;
            }
        }
        if (plugin.cpp.linkFlags) {
            let resolvedLink = plugin.cpp.linkFlags.replace(/{projectRoot}/g, projectRoot);
            if (isWin) {
                resolvedLink = resolvedLink.replace(/-Wl,-rpath,(?:"[^"]*"|'[^']*'|\S+)/g, '').replace(/\s+/g, ' ').trim();
            }
            if (resolvedLink) {
                linkFlags += ` ${resolvedLink}`;
            }
        }
    }
    return { includeFlags, linkFlags };
}

function collectResourceEntries(resourcesDir) {
    if (!resourcesDir) return [];
    const absRoot = path.resolve(resourcesDir);
    if (!fs.existsSync(absRoot) || !fs.statSync(absRoot).isDirectory()) {
        console.error(`Error: Resources directory not found: ${resourcesDir}`);
        process.exit(1);
    }
    const entries = [];
    const walk = (dir) => {
        const items = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
        for (const item of items) {
            const fullPath = path.join(dir, item.name);
            if (item.isDirectory()) {
                walk(fullPath);
            } else if (item.isFile()) {
                const relPosix = path.relative(absRoot, fullPath).split(path.sep).join('/');
                entries.push({ archivePath: `resources/${relPosix}`, data: fs.readFileSync(fullPath) });
            }
        }
    };
    walk(absRoot);
    return entries;
}

function packHzpArchive(entries) {
    const chunks = [Buffer.from('HZP1', 'ascii')];
    const countBuf = Buffer.alloc(4);
    countBuf.writeUInt32LE(entries.length, 0);
    chunks.push(countBuf);

    for (const entry of entries) {
        const pathBuf = Buffer.from(entry.archivePath, 'utf8');
        const pathLenBuf = Buffer.alloc(4);
        pathLenBuf.writeUInt32LE(pathBuf.length, 0);
        const dataLenBuf = Buffer.alloc(8);
        dataLenBuf.writeBigUInt64LE(BigInt(entry.data.length), 0);
        chunks.push(pathLenBuf, pathBuf, dataLenBuf, entry.data);
    }

    return Buffer.concat(chunks);
}

function buildHzp(filePath, { outputPath = null, resourcesDir = null, mount = 'Resources/Plugindata', metaOverrides = {} } = {}) {
    const ast = loadAst(filePath);

    const analyzer = new SemanticAnalyzer();
    try {
        analyzer.analyze(ast, fileToSource);
    } catch (e) {
        if (e.prettyPrint) console.error(e.prettyPrint());
        else console.error('Semantic Error:', e.message);
        process.exit(1);
    }

    const emitter = new CppEmitter(metaOverrides, { isPlugin: true });
    const cppCode = emitter.emit(ast);

    const __filename = fileURLToPath(import.meta.url);
    const projectRoot = path.resolve(path.dirname(__filename), '..');
    const runtimePath = path.join(projectRoot, 'src', 'runtime', 'cpp');

    const ext = isWin ? '.dll' : (isMac ? '.dylib' : '.so');
    let archName = process.arch;
    if (isLinux) {
        archName = process.arch === 'x64' ? 'x86_64' : (process.arch === 'arm64' ? 'aarch64' : process.arch);
    } else if (isMac) {
        archName = process.arch === 'x64' ? 'x86_64' : process.arch;
    }
    const platformId = `${process.platform}-${archName}`;
    const platformKey = `${platformId}${ext}`;

    const baseName = path.basename(filePath, path.extname(filePath));
    const outPath = outputPath || path.join('build', `${baseName}.hzp`);

    const stamp = `${process.pid}_${Date.now()}`;
    const tmpCppPath = path.join(os.tmpdir(), `hzc_hzp_${stamp}.cpp`);
    const tmpLibPath = path.join(os.tmpdir(), `hzc_hzp_${stamp}${ext}`);

    try {
        fs.writeFileSync(tmpCppPath, cppCode);

        const compiler = process.env.HZ_CXX || (isMac ? 'clang++' : 'g++');
        const { platformFlags, platformLibs } = getPlatformCompileFlags(cppCode);
        const sharedFlags = isMac
            ? '-shared -fPIC -undefined dynamic_lookup'
            : (isWin ? '-shared' : '-shared -fPIC');
        const { includeFlags, linkFlags } = collectPluginCompilerFlags(emitter.usedPlugins, projectRoot);
        const extraFlags = platformFlags ? ` ${platformFlags}` : '';
        const extraLibs = platformLibs ? ` ${platformLibs}` : '';

        const cmd = `${compiler} ${sharedFlags} -std=c++20 -O3 -I"${projectRoot}" -I"${runtimePath}"${includeFlags}${extraFlags} "${tmpCppPath}" -o "${tmpLibPath}"${linkFlags}${extraLibs}`;
        console.log(`[hzc] Compiling plugin with ${compiler}...`);
        execSync(cmd, { stdio: 'inherit' });

        const units = ast.statements
            .filter(s => s.type === 'UnitDeclaration' && (!s.genericParams || s.genericParams.length === 0))
            .map(s => s.name);

        const manifest = {
            name: baseName,
            version: '1.0.0',
            mount,
            platform: platformId,
            units,
        };

        const resourceEntries = collectResourceEntries(resourcesDir);
        const entries = [
            { archivePath: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') },
            { archivePath: `code/${platformKey}`, data: fs.readFileSync(tmpLibPath) },
            ...resourceEntries,
        ];

        fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
        fs.writeFileSync(outPath, packHzpArchive(entries));
        console.log(`[hzc] Built HZP package -> ${outPath} (${resourceEntries.length} resources)`);
    } catch (e) {
        console.error(`[hzc] HZP plugin build failed!`);
        process.exit(1);
    } finally {
        try { if (fs.existsSync(tmpCppPath)) fs.unlinkSync(tmpCppPath); } catch (_) {}
        try { if (fs.existsSync(tmpLibPath)) fs.unlinkSync(tmpLibPath); } catch (_) {}
    }
}

function buildWasm(filePath, outputPath, metaOverrides = {}) {
    const ast = loadAst(filePath);

    const analyzer = new SemanticAnalyzer();
    try {
        analyzer.analyze(ast, fileToSource);
    } catch (e) {
        if (e.prettyPrint) console.error(e.prettyPrint());
        else console.error('Semantic Error:', e.message);
        process.exit(1);
    }

    const defaultHzc = path.join('build', `${path.basename(filePath, path.extname(filePath))}.hzc`);
    const hzcOutputPath = outputPath
        ? (outputPath.endsWith('.hzc') ? outputPath : `${outputPath}.hzc`)
        : defaultHzc;

    const emitter = new WasmEmitter();
    let wasmBytes;
    try {
        wasmBytes = emitter.emit(ast);
    } catch (e) {
        console.error(`[hzc] WASM compilation failed:`, e.stack || e);
        process.exit(1);
    }

    fs.mkdirSync(path.dirname(path.resolve(hzcOutputPath)), { recursive: true });
    fs.writeFileSync(hzcOutputPath, Buffer.from(wasmBytes));
    console.log(`[hzc] Generated WASM bytecode -> ${hzcOutputPath} (${wasmBytes.length} bytes)`);
}

async function runWasm(filePath) {
    if (!fs.existsSync(filePath)) {
        if (fs.existsSync(filePath + '.hzc')) filePath += '.hzc';
        else {
            console.error(`Error: File not found: ${filePath}`);
            process.exit(1);
        }
    }
    const wasmBytes = fs.readFileSync(filePath);
    const runtime = new NodeWasmRuntime();
    try {
        await runtime.run(wasmBytes, { title: path.basename(filePath) });
    } catch (e) {
        console.error(`Runtime error:`, e.stack || e);
        process.exit(1);
    }
}

main();
