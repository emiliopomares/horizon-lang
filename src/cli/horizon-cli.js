#!/usr/bin/env node

/**
 * Horizon CLI Runtime Tool
 * 
 * Loads and executes compiled Horizon programs (.hzc files).
 * Also communicates with the Horizon broker for process management.
 * 
 * Usage:
 *   horizon-cli run <program.hzc>           — Execute a compiled Horizon program
 *   horizon-cli info <program.hzc>          — Show metadata about a .hzc file
 *   horizon-cli list-processes              — Query broker for running processes
 *   horizon-cli inspect <process-id>        — Show details of a running process
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { NodeWasmRuntime } from '../runtime/wasm/node_runtime.js';
import { loadPluginsFromArgs } from '../plugins/loader.js';
import { pluginRegistry } from '../plugins/registry.js';

function main() {
    const args = process.argv.slice(2);

    const __filename = fileURLToPath(import.meta.url);
    const projectRoot = path.resolve(path.dirname(__filename), '..', '..');

    // Load and register runtime plugins
    const plugins = loadPluginsFromArgs(args, projectRoot);
    for (const plugin of plugins) {
        pluginRegistry.register(plugin);
    }

    if (args.length === 0) {
        printUsage();
        process.exit(1);
    }

    const command = args[0];

    switch (command) {
        case 'run':
            if (!args[1]) {
                console.error('Error: No .hzc file specified.');
                process.exit(1);
            }
            runProgram(args[1]);
            break;

        case 'info':
            if (!args[1]) {
                console.error('Error: No .hzc file specified.');
                process.exit(1);
            }
            showInfo(args[1]);
            break;

        case 'list-processes':
            listProcesses();
            break;

        case 'inspect':
            if (!args[1]) {
                console.error('Error: No process ID specified.');
                process.exit(1);
            }
            inspectProcess(args[1]);
            break;

        default:
            console.error(`Unknown command: ${command}`);
            printUsage();
            process.exit(1);
    }
}

function printUsage() {
    console.log(`
🌅 Horizon CLI Runtime v0.1.0

Usage:
  horizon-cli run <program.hzc>        Execute a compiled Horizon program
  horizon-cli info <program.hzc>       Show metadata about a .hzc file
  horizon-cli list-processes           List running Horizon processes
  horizon-cli inspect <process-id>     Inspect a running process

Options:
  --plugin <path>                      Path to dynamic plugin manifest.json
  --load-plugin <name>                  Force load a discovered plugin (even if loadByDefault is false)
  --exclude-plugin <name>               Exclude a plugin from being loaded

Examples:
  horizon-cli run hello.hzc
  horizon-cli info hello.hzc
  horizon-cli list-processes
`);
}

async function runProgram(filePath) {
    if (!fs.existsSync(filePath)) {
        // Try adding .hzc extension
        if (fs.existsSync(filePath + '.hzc')) {
            filePath = filePath + '.hzc';
        } else {
            console.error(`Error: File not found: ${filePath}`);
            process.exit(1);
        }
    }

    const ext = path.extname(filePath);
    if (ext !== '.hzc' && ext !== '.wasm') {
        console.error(`Error: Expected .hzc file, got ${ext}`);
        process.exit(1);
    }

    console.log(`[horizon-cli] Loading ${filePath}...`);
    const wasmBytes = fs.readFileSync(filePath);

    const runtime = new NodeWasmRuntime();
    try {
        await runtime.run(wasmBytes);
    } catch (e) {
        console.error(`[horizon-cli] Runtime error: ${e.message}`);
        process.exit(1);
    }
}

function showInfo(filePath) {
    if (!fs.existsSync(filePath)) {
        console.error(`Error: File not found: ${filePath}`);
        process.exit(1);
    }

    const bytes = fs.readFileSync(filePath);
    const size = bytes.length;

    // Check WASM magic number
    const magic = bytes.slice(0, 4);
    const isWasm = magic[0] === 0x00 && magic[1] === 0x61 &&
                   magic[2] === 0x73 && magic[3] === 0x6d;

    console.log(`📦 Horizon Compiled Program: ${filePath}`);
    console.log(`   Format:  ${isWasm ? 'WebAssembly' : 'Unknown'}`);
    console.log(`   Size:    ${size} bytes`);
    console.log(`   Version: ${isWasm ? `${bytes[4]}.${bytes[5]}.${bytes[6]}.${bytes[7]}` : 'N/A'}`);
}

function listProcesses() {
    // TODO: Connect to horizon broker via UDP/Unix socket
    console.log('[horizon-cli] Connecting to Horizon broker...');
    console.log('[horizon-cli] No broker connection available (not yet implemented)');
    console.log('');
    console.log('Running Horizon processes: (none detected)');
}

function inspectProcess(processId) {
    // TODO: Query broker for process details
    console.log(`[horizon-cli] Inspecting process: ${processId}`);
    console.log('[horizon-cli] Broker connection not yet implemented');
}

main();
