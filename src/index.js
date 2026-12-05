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
import { loadPluginsFromArgs } from './plugins/loader.js';
import { pluginRegistry } from './plugins/registry.js';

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

        default:
            console.error(`Unknown command: ${command}`);
            printUsage();
            process.exit(1);
    }
}

function printUsage() {
    console.log(`
🌅 Horizon Language Compiler v0.2.0

Usage:
  hzc run <file.hz|file.hzc>            Compile & run a Horizon file (or run .hzc bytecode)
  hzc build <file.hz> [-o output]       Compile to native C++ binary (default) or WASM
  hzc compile-wasm <file.hz> [-o out]   Compile to WASM bytecode (.hzc)

Options:
  --target <target>                     Compilation target:
                                          - cpp (default)
                                          - wasm, bytecode
  --plugin <path>                       Path to dynamic plugin manifest.json
  --load-plugin <name>                  Force load a discovered plugin (even if loadByDefault is false)
  --exclude-plugin <name>               Exclude a plugin from being loaded

Examples:
  hzc run hello.hz
  hzc build hello.hz -o hello
  hzc build hello.hz --target wasm -o hello.hzc
  hzc compile-wasm hello.hz -o hello.hzc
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

function loadAst(filePath, loadedFiles = new Set(), statements = []) {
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
    parser.addErrorListener(errorListener);

    const tree = parser.program();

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
                let importPath = path.join(baseDir, modNameStr);
                let found = fs.existsSync(importPath) || fs.existsSync(importPath + '.hz');
                
                const __filename = fileURLToPath(import.meta.url);
                const projectRoot = path.resolve(path.dirname(__filename), '..');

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
                        const impPath = path.join(projectRoot, 'lib', libRelativePath, imp.name);
                        const resolvedImpPath = fs.existsSync(impPath) ? impPath : (fs.existsSync(impPath + '.hz') ? impPath + '.hz' : null);
                        if (resolvedImpPath && !fs.lstatSync(resolvedImpPath).isDirectory()) {
                            stmt._hzNamespaceImports = stmt._hzNamespaceImports || [];
                            stmt._hzNamespaceImports.push({
                                alias: imp.alias || imp.name,
                                name: imp.name,
                                filePath: path.resolve(resolvedImpPath)
                            });
                            loadAst(resolvedImpPath, loadedFiles, statements);
                            anyFound = true;
                        }
                    }
                    if (!anyFound && isDir) {
                        const modHz = path.join(importPath, 'mod.hz');
                        if (fs.existsSync(modHz)) loadAst(modHz, loadedFiles, statements);
                    }
                } else if (found && !isDir) {
                    stmt._hzLoadedFile = path.resolve(fs.existsSync(importPath) ? importPath : importPath + '.hz');
                    loadAst(importPath, loadedFiles, statements);
                }
            }
        }
        // Add all statements (including imports so analyzer can use them)
        statements.push(stmt);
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
        let compiler = process.env.HZ_CXX || (isMac ? 'clang++' : 'g++');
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
            } else {
                platformFlags = '';
                platformLibs = '-lpthread';
            }
        } else if (isWin) {
            platformFlags = '';
            platformLibs = '-lws2_32 -lpthread';
        }

        console.log(`[hzc] Compiling with ${compiler}...`);
        let includeFlags = '';
        let linkFlags = '';
        for (const plugin of (emitter.usedPlugins || [])) {
            if (plugin.cpp) {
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
        }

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
        await runtime.run(wasmBytes);
    } catch (e) {
        console.error(`Runtime error:`, e.stack || e);
        process.exit(1);
    }
}

main();
