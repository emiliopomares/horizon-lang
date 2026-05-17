#!/usr/bin/env node

/**
 * Horizon Language Compiler CLI
 * 
 * Usage:
 *   hzc run <file.hz>                  — Interpret a .hz file (Node.js)
 *   hzc build <file.hz> [-o output]    — Transpile to C++
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';
import antlr4 from 'antlr4';
import HorizonLexer from './parser/HorizonLexer.js';
import HorizonParser from './parser/HorizonParser.js';
import { HorizonErrorListener } from './compiler/errors.js';
import { ASTBuilder } from './compiler/ASTBuilder.js';
import { NodeInterpreter } from './targets/node/NodeInterpreter.js';
import { CppEmitter } from './targets/cpp/CppEmitter.js';
import { preprocess } from './compiler/preprocessor.js';
import { SemanticAnalyzer } from './compiler/SemanticAnalyzer.js';

function main() {
    const args = process.argv.slice(2);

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

    switch (command) {
        case 'run':
            if (!args[1]) {
                console.error('Error: No input file specified.');
                process.exit(1);
            }
            runFile(args[1], metaOverrides);
            break;

        case 'build':
        case '-c':
            if (!args[1]) {
                console.error('Error: No input file specified.');
                process.exit(1);
            }
            const outputFlag = args.indexOf('-o');
            const output = outputFlag !== -1 ? args[outputFlag + 1] : null;
            buildFile(args[1], output, metaOverrides);
            break;

        default:
            console.error(`Unknown command: ${command}`);
            printUsage();
            process.exit(1);
    }
}

function printUsage() {
    console.log(`
🌅 Horizon Language Compiler v0.1.0

Usage:
  hzc run <file.hz>                Interpret a Horizon file
  hzc build <file.hz> [-o output]  Transpile to C++

Examples:
  hzc run hello.hz
  hzc build hello.hz -o hello.cpp
`);
}

const fileToSource = new Map();

async function runFile(filePath, metaOverrides = {}) {
    const ast = loadAst(filePath);
    // Overwrite metadata from CLI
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

    const interpreter = new NodeInterpreter();
    try {
        await interpreter.run(ast);
    } catch (e) {
        console.error('Runtime error:', e.message);
        process.exit(1);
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
                        if (fs.existsSync(impPath) || fs.existsSync(impPath + '.hz')) {
                            loadAst(impPath, loadedFiles, statements);
                            anyFound = true;
                        }
                    }
                    if (!anyFound && isDir) {
                        const modHz = path.join(importPath, 'mod.hz');
                        if (fs.existsSync(modHz)) loadAst(modHz, loadedFiles, statements);
                    }
                } else if (found && !isDir) {
                    loadAst(importPath, loadedFiles, statements);
                }
            }
        }
        // Add all statements (including imports so analyzer can use them)
        statements.push(stmt);
    }

    return { type: 'Program', statements, metadata: ast.metadata };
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

    const cppOutputPath = outputPath ? (outputPath.endsWith('.cpp') ? outputPath : `${outputPath}.cpp`) : 'out.cpp';
    const binaryOutputPath = outputPath ? (outputPath.endsWith('.cpp') ? outputPath.slice(0, -4) : outputPath) : 'out';

    fs.writeFileSync(cppOutputPath, cppCode);
    console.log(`[hzc] Generated C++ source -> ${cppOutputPath}`);

    // Determine runtime include path
    const __filename = fileURLToPath(import.meta.url);
    const projectRoot = path.resolve(path.dirname(__filename), '..');
    const runtimePath = path.join(projectRoot, 'src', 'runtime', 'cpp');

    try {
        console.log(`[hzc] Compiling with g++...`);
        const onnxInclude = path.join(projectRoot, 'third_party', 'onnxruntime', 'include');
        const onnxLib = path.join(projectRoot, 'third_party', 'onnxruntime', 'lib');
        let macFlags = '';
        if (process.platform === 'darwin') {
            macFlags = ' -I/opt/X11/include -L/opt/X11/lib -x objective-c++ -framework AVFoundation -framework CoreMedia -framework CoreVideo -framework Foundation';
        }
        execSync(`g++ -std=c++20 -O3 -I "${runtimePath}" -I "${onnxInclude}"${macFlags} "${cppOutputPath}" -o "${binaryOutputPath}" -L "${onnxLib}" -lonnxruntime -lX11 -lpthread -Wl,-rpath,"${onnxLib}"`, { stdio: 'inherit' });
        console.log(`[hzc] Build successful -> ${binaryOutputPath}`);
    } catch (e) {
        console.error(`[hzc] GCC Compilation failed!`);
        process.exit(1);
    }
}

main();
