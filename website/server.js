import http from 'http';
import fs from 'fs';
import path from 'path';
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

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = process.env.PORT || 8080;

// Helper to compile a string of Horizon code into WebAssembly bytes
function compileHorizonToWasm(rawCode) {
    const fileToSource = new Map();
    const syntheticPath = 'playground.hz';
    
    fileToSource.set(syntheticPath, rawCode);
    const input = preprocess(rawCode);
    const chars = new antlr4.InputStream(input);
    const lexer = new HorizonLexer(chars);
    const tokens = new antlr4.CommonTokenStream(lexer);
    const parser = new HorizonParser(tokens);

    parser.removeErrorListeners();
    const errorListener = new HorizonErrorListener(syntheticPath, input);
    parser.addErrorListener(errorListener);

    const tree = parser.program();

    if (errorListener.hasErrors()) {
        throw new Error(errorListener.formatErrors());
    }

    const builder = new ASTBuilder();
    const ast = builder.visit(tree);

    // Tag source file for reference
    for (const stmt of ast.statements) {
        stmt._sourceFile = syntheticPath;
    }

    const analyzer = new SemanticAnalyzer();
    analyzer.analyze(ast, fileToSource);

    const emitter = new WasmEmitter();
    return emitter.emit(ast);
}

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
    // ─── API Routes ──────────────────────────────────────────────────
    if (req.method === 'POST' && req.url === '/api/compile') {
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => {
            try {
                const { code } = JSON.parse(body);
                if (!code) {
                    res.writeHead(400, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ error: 'Code is required' }));
                    return;
                }

                const wasmBytes = compileHorizonToWasm(code);
                
                // Convert bytes to hex string for easy, safe JSON transport
                const wasmHex = Buffer.from(wasmBytes).toString('hex');
                
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ success: true, wasm: wasmHex }));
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

    // ─── Static File Server ──────────────────────────────────────────
    let filePath = req.url === '/' || req.url === '' 
        ? path.join(__dirname, 'index.html')
        : path.join(__dirname, req.url);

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

    fs.readFile(filePath, (err, content) => {
        if (err) {
            res.writeHead(500, { 'Content-Type': 'text/plain' });
            res.end('500 Internal Server Error');
        } else {
            res.writeHead(200, { 
                'Content-Type': mime,
                'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate'
            });
            res.end(content);
        }
    });
});

server.listen(PORT, () => {
    console.log(`\n🌅 Horizon Web Server is running locally!`);
    console.log(`👉 Open http://localhost:${PORT} in your web browser.\n`);
});
