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
import { execSync } from 'child_process';
import antlr4 from 'antlr4';
import HorizonLexer from './parser/HorizonLexer.js';
import HorizonParser from './parser/HorizonParser.js';
import { HorizonErrorListener } from './compiler/errors.js';
import { ASTBuilder } from './compiler/ASTBuilder.js';
import { NodeInterpreter } from './targets/node/NodeInterpreter.js';
import { CppEmitter } from './targets/cpp/CppEmitter.js';

function main() {
    const args = process.argv.slice(2);

    if (args.length === 0) {
        printUsage();
        process.exit(1);
    }

    const command = args[0];

    switch (command) {
        case 'run':
            if (!args[1]) {
                console.error('Error: No input file specified.');
                process.exit(1);
            }
            runFile(args[1]);
            break;

        case 'build':
        case '-c':
            if (!args[1]) {
                console.error('Error: No input file specified.');
                process.exit(1);
            }
            const outputFlag = args.indexOf('-o');
            const output = outputFlag !== -1 ? args[outputFlag + 1] : null;
            buildFile(args[1], output);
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

async function runFile(filePath) {
    const input = fs.readFileSync(filePath, 'utf8');
    const chars = new antlr4.InputStream(input);
    const lexer = new HorizonLexer(chars);
    const tokens = new antlr4.CommonTokenStream(lexer);
    const parser = new HorizonParser(tokens);

    parser.removeErrorListeners();
    const errorListener = new HorizonErrorListener();
    parser.addErrorListener(errorListener);

    const tree = parser.program();

    if (errorListener.hasErrors()) {
        console.error('Compilation failed with syntax errors:');
        console.error(errorListener.formatErrors());
        process.exit(1);
    }

    const builder = new ASTBuilder();
    const ast = builder.visit(tree);

    const interpreter = new NodeInterpreter();
    try {
        await interpreter.run(ast);
    } catch (e) {
        console.error('Runtime error:', e.message);
        process.exit(1);
    }
}

function buildFile(filePath, outputPath) {
    const input = fs.readFileSync(filePath, 'utf8');
    const chars = new antlr4.InputStream(input);
    const lexer = new HorizonLexer(chars);
    const tokens = new antlr4.CommonTokenStream(lexer);
    const parser = new HorizonParser(tokens);

    parser.removeErrorListeners();
    const errorListener = new HorizonErrorListener();
    parser.addErrorListener(errorListener);

    const tree = parser.program();

    if (errorListener.hasErrors()) {
        console.error('Compilation failed with syntax errors:');
        console.error(errorListener.formatErrors());
        process.exit(1);
    }

    const builder = new ASTBuilder();
    const ast = builder.visit(tree);

    const emitter = new CppEmitter();
    const cppCode = emitter.emit(ast);

    const cppOutputPath = outputPath ? `${outputPath}.cpp` : 'out.cpp';
    const binaryOutputPath = outputPath || 'out';

    fs.writeFileSync(cppOutputPath, cppCode);
    console.log(`[hzc] Generated C++ source -> ${cppOutputPath}`);

    try {
        console.log(`[hzc] Compiling with g++...`);
        execSync(`g++ -std=c++20 ${cppOutputPath} -o ${binaryOutputPath}`, { stdio: 'inherit' });
        console.log(`[hzc] Build successful -> ${binaryOutputPath}`);
    } catch (e) {
        console.error(`[hzc] GCC Compilation failed!`);
        process.exit(1);
    }
}

main();
