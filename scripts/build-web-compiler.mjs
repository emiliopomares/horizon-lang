#!/usr/bin/env node
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import * as esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

function collectStdlibFiles(dir, relPrefix = 'lib', out = {}) {
    if (!fs.existsSync(dir)) return out;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        const rel = `${relPrefix}/${entry.name}`;
        if (entry.isDirectory()) {
            collectStdlibFiles(full, rel, out);
        } else if (entry.name.endsWith('.hz')) {
            out[rel] = fs.readFileSync(full, 'utf8');
        }
    }
    return out;
}

const stdlibFiles = collectStdlibFiles(path.join(projectRoot, 'lib'));
console.log(`[build-web-compiler] Embedded ${Object.keys(stdlibFiles).length} stdlib .hz files into VFS`);

const vfsAndNodeShimsPlugin = {
    name: 'horizon-browser-shims',
    setup(build) {
        // Virtual stdlib VFS module
        build.onResolve({ filter: /^virtual:horizon-stdlib-vfs$/ }, () => ({
            path: 'virtual:horizon-stdlib-vfs',
            namespace: 'horizon-vfs',
        }));
        build.onLoad({ filter: /.*/, namespace: 'horizon-vfs' }, () => ({
            contents: `export const STDLIB_FILES = ${JSON.stringify(stdlibFiles)};`,
            loader: 'js',
        }));

        // Browser shims for Node built-ins referenced by SemanticAnalyzer / WasmEmitter / binaryen
        const shims = new Set(['fs', 'path', 'url', 'module', 'crypto', 'os', 'child_process', 'node:fs', 'node:path', 'node:url']);
        build.onResolve({ filter: /^(node:)?(fs|path|url|module|crypto|os|child_process)$/ }, (args) => {
            const clean = args.path.replace(/^node:/, '');
            if (shims.has(clean)) {
                return { path: clean, namespace: 'node-shim' };
            }
            return null;
        });

        build.onLoad({ filter: /.*/, namespace: 'node-shim' }, (args) => {
            if (args.path === 'fs') {
                return {
                    contents: `
import { STDLIB_FILES } from 'virtual:horizon-stdlib-vfs';
function norm(p) { return String(p || '').replace(/\\\\/g, '/').replace(/^\\/+/, '').replace(/\\/+/g, '/'); }
export function existsSync(p) {
    const n = norm(p);
    if (Object.prototype.hasOwnProperty.call(STDLIB_FILES, n)) return true;
    const pref = n.replace(/\\/$/, '') + '/';
    for (const k of Object.keys(STDLIB_FILES)) if (k.startsWith(pref)) return true;
    return false;
}
export function readFileSync(p) {
    const n = norm(p);
    if (Object.prototype.hasOwnProperty.call(STDLIB_FILES, n)) return STDLIB_FILES[n];
    throw new Error('ENOENT in browser VFS: ' + p);
}
export function lstatSync(p) {
    const n = norm(p);
    const isFile = Object.prototype.hasOwnProperty.call(STDLIB_FILES, n);
    return { isDirectory: () => !isFile, isFile: () => isFile };
}
export default { existsSync, readFileSync, lstatSync };
`,
                    loader: 'js',
                };
            }
            if (args.path === 'path') {
                return {
                    contents: `
function norm(p) {
    const parts = String(p || '').replace(/\\\\/g, '/').split('/');
    const out = [];
    for (const part of parts) {
        if (!part || part === '.') continue;
        if (part === '..') out.pop();
        else out.push(part);
    }
    return '/' + out.join('/');
}
export function join(...args) { return norm(args.filter(Boolean).join('/')); }
export function resolve(...args) { return norm(args.filter(Boolean).join('/')); }
export function dirname(p) {
    const n = norm(p);
    const i = n.lastIndexOf('/');
    return i <= 0 ? '/' : n.slice(0, i);
}
export function basename(p) {
    const n = norm(p);
    const i = n.lastIndexOf('/');
    return i < 0 ? n : n.slice(i + 1);
}
export default { join, resolve, dirname, basename };
`,
                    loader: 'js',
                };
            }
            if (args.path === 'url') {
                return {
                    contents: `
export function fileURLToPath(u) {
    return '/src/compiler/SemanticAnalyzer.js';
}
export default { fileURLToPath };
`,
                    loader: 'js',
                };
            }
            if (args.path === 'module') {
                return {
                    contents: `
export function createRequire() {
    return (mod) => {
        if (mod === 'url' || mod === 'node:url') return { fileURLToPath: () => '/worker.js' };
        if (mod === 'path' || mod === 'node:path') return { dirname: () => '/', join: (...a) => a.join('/'), resolve: (...a) => a.join('/'), normalize: (p) => p };
        return {};
    };
}
export default { createRequire };
`,
                    loader: 'js',
                };
            }
            return { contents: 'export default {};', loader: 'js' };
        });
    },
};

const outFile = path.join(projectRoot, 'website', 'compiler-worker.bundle.js');

await esbuild.build({
    entryPoints: [path.join(projectRoot, 'website', 'compiler-worker.entry.js')],
    bundle: true,
    minify: true,
    format: 'esm',
    platform: 'browser',
    target: ['es2022'],
    outfile: outFile,
    define: {
        'process.env.NODE_ENV': '"production"',
        'process.platform': '"browser"',
    },
    plugins: [vfsAndNodeShimsPlugin],
    logLevel: 'info',
});

const raw = fs.readFileSync(outFile);
const gz = zlib.gzipSync(raw, { level: 9 });
fs.writeFileSync(`${outFile}.gz`, gz);
console.log(`[build-web-compiler] Built ${path.relative(projectRoot, outFile)}: ${(raw.length / 1024 / 1024).toFixed(2)} MB raw | ${(gz.length / 1024 / 1024).toFixed(2)} MB gzip`);
