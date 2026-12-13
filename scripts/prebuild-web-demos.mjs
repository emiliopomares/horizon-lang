#!/usr/bin/env node
/**
 * Pre-compiles all curated web demos into website/prebuilt-cache/<sha256>.json
 * so clicking "Run Code" on any curated demo responds in < 2ms with zero ANTLR heap spike.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const cacheDir = path.join(root, 'website', 'prebuilt-cache');

const DEMOS = [
    'website/demos/invaders_hurdle.hz',
    'website/demos/pathtracer_web.hz',
    'website/demos/easing_piping_web.hz',
    'website/demos/yoi_web.hz',
    'website/demos/mandelbrot_web.hz',
    'website/demos/gamepad_web.hz',
    'website/demos/piping_web.hz',
];

fs.mkdirSync(cacheDir, { recursive: true });
for (const f of fs.readdirSync(cacheDir)) {
    if (f.endsWith('.json')) fs.unlinkSync(path.join(cacheDir, f));
}

for (const rel of DEMOS) {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) continue;
    const raw = fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n');
    const hash = crypto.createHash('sha256').update(raw).digest('hex');
    const tmpBase = `/tmp/hz_prebuild_${hash.slice(0, 12)}`;
    execFileSync(process.execPath, [path.join(root, 'src', 'index.js'), 'compile-wasm', abs, '-o', tmpBase], {
        stdio: 'pipe',
    });
    const wasmPath = `${tmpBase}.hzc`;
    const wasmBytes = fs.readFileSync(wasmPath);
    fs.unlinkSync(wasmPath);

    const mod = new WebAssembly.Module(wasmBytes);
    const imports = [...new Set(WebAssembly.Module.imports(mod).map(i => i.module))];
    const outPath = path.join(cacheDir, `${hash}.json`);
    fs.writeFileSync(outPath, JSON.stringify({
        demo: rel,
        size: wasmBytes.length,
        imports,
        wasmHex: wasmBytes.toString('hex'),
    }));
    console.log(`[prebuilt] ${rel} -> ${hash.slice(0, 12)}.json (${(wasmBytes.length / 1024).toFixed(1)} KB)`);
}
