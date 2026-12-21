// Horizon Language — Zero-Dependency VS Code LSP Client Extension
// Spawns `horizon-lang-claude/src/lsp/server.js` over stdio JSON-RPC 2.0 and wires
// Completion, Hover, and Real-Time Semantic Diagnostics into VS Code.

const vscode = require('vscode');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

/** @type {cp.ChildProcess | null} */
let lspProc = null;
let nextReqId = 1;
const pendingRequests = new Map();
let readBuf = Buffer.alloc(0);
/** @type {vscode.DiagnosticCollection | null} */
let diagCollection = null;
/** @type {vscode.OutputChannel | null} */
let outputChan = null;

function findNodeBinary() {
    const cfgNode = vscode.workspace.getConfiguration('horizon').get('nodePath');
    if (cfgNode && fs.existsSync(cfgNode)) return cfgNode;

    const candidates = [
        '/opt/homebrew/bin/node',
        '/usr/local/bin/node',
        '/usr/bin/node',
    ];
    for (const c of candidates) {
        if (fs.existsSync(c)) return c;
    }
    const nvmRoot = path.join(os.homedir(), '.nvm', 'versions', 'node');
    if (fs.existsSync(nvmRoot)) {
        try {
            const versions = fs.readdirSync(nvmRoot).sort().reverse();
            for (const v of versions) {
                const bin = path.join(nvmRoot, v, 'bin', 'node');
                if (fs.existsSync(bin)) return bin;
            }
        } catch { /* ignore */ }
    }
    return 'node';
}

function sendRaw(obj) {
    if (!lspProc || !lspProc.stdin || lspProc.killed) return;
    const json = JSON.stringify(obj);
    const len = Buffer.byteLength(json, 'utf8');
    lspProc.stdin.write(`Content-Length: ${len}\r\n\r\n${json}`);
}

function sendRequest(method, params) {
    const id = nextReqId++;
    return new Promise((resolve) => {
        pendingRequests.set(id, resolve);
        sendRaw({ jsonrpc: '2.0', id, method, params });
        setTimeout(() => {
            if (pendingRequests.has(id)) {
                pendingRequests.delete(id);
                resolve(null);
            }
        }, 4000);
    });
}

function sendNotification(method, params) {
    sendRaw({ jsonrpc: '2.0', method, params });
}

function handleServerMessage(msg) {
    if (msg.id !== undefined && pendingRequests.has(msg.id)) {
        const resolve = pendingRequests.get(msg.id);
        pendingRequests.delete(msg.id);
        resolve(msg.result ?? null);
        return;
    }
    if (msg.method === 'textDocument/publishDiagnostics' && diagCollection && msg.params) {
        const uri = vscode.Uri.parse(msg.params.uri);
        const vsDiags = (msg.params.diagnostics || []).map(d => {
            const range = new vscode.Range(
                d.range.start.line,
                d.range.start.character,
                d.range.end.line,
                d.range.end.character
            );
            const sev = d.severity === 1
                ? vscode.DiagnosticSeverity.Error
                : d.severity === 2
                    ? vscode.DiagnosticSeverity.Warning
                    : vscode.DiagnosticSeverity.Information;
            const diag = new vscode.Diagnostic(range, d.message, sev);
            diag.source = d.source || 'horizon';
            return diag;
        });
        diagCollection.set(uri, vsDiags);
    }
}

function startLsp(context) {
    // Resolve `src/lsp/server.js` relative to the real path of this extension (follows symlinks!)
    const realExtDir = fs.realpathSync(context.extensionPath);
    const serverPath = path.resolve(realExtDir, '..', '..', 'src', 'lsp', 'server.js');
    if (!fs.existsSync(serverPath)) {
        outputChan?.appendLine(`[horizon-lsp] Server not found at: ${serverPath}`);
        return false;
    }

    const nodeBin = findNodeBinary();
    const args = [serverPath];
    const cfg = vscode.workspace.getConfiguration('horizon');
    const manifestSingle = cfg.get('pluginManifest');
    const manifestList = cfg.get('pluginManifests') || [];
    if (typeof manifestSingle === 'string' && manifestSingle.length > 0) {
        args.push('--plugin', manifestSingle);
    }
    for (const m of manifestList) {
        if (typeof m === 'string' && m.length > 0) args.push('--plugin', m);
    }

    outputChan?.appendLine(`[horizon-lsp] Starting: ${nodeBin} ${args.join(' ')}`);
    lspProc = cp.spawn(nodeBin, args, { stdio: ['pipe', 'pipe', 'pipe'] });

    lspProc.stdout.on('data', chunk => {
        readBuf = Buffer.concat([readBuf, chunk]);
        while (true) {
            const headerEnd = readBuf.indexOf('\r\n\r\n');
            if (headerEnd === -1) break;
            const headerStr = readBuf.slice(0, headerEnd).toString('ascii');
            const m = headerStr.match(/Content-Length:\s*(\d+)/i);
            if (!m) {
                readBuf = readBuf.slice(headerEnd + 4);
                continue;
            }
            const contentLen = parseInt(m[1], 10);
            const totalLen = headerEnd + 4 + contentLen;
            if (readBuf.length < totalLen) break;
            const bodyStr = readBuf.slice(headerEnd + 4, totalLen).toString('utf8');
            readBuf = readBuf.slice(totalLen);
            try {
                handleServerMessage(JSON.parse(bodyStr));
            } catch (err) {
                outputChan?.appendLine(`[horizon-lsp] JSON error: ${err.message}`);
            }
        }
    });

    lspProc.stderr.on('data', chunk => {
        outputChan?.appendLine(chunk.toString('utf8').trimEnd());
    });

    lspProc.on('exit', code => {
        outputChan?.appendLine(`[horizon-lsp] Exited with code ${code}`);
        lspProc = null;
    });

    const pluginManifests = [
        ...(typeof manifestSingle === 'string' && manifestSingle ? [manifestSingle] : []),
        ...manifestList,
    ];
    sendRequest('initialize', {
        processId: process.pid,
        rootUri: vscode.workspace.workspaceFolders?.[0]?.uri.toString() ?? null,
        capabilities: {},
        initializationOptions: { pluginManifests },
    }).then(() => {
        sendNotification('initialized', {});
        // Sync any already-open Horizon documents
        for (const doc of vscode.workspace.textDocuments) {
            if (doc.languageId === 'horizon') {
                sendNotification('textDocument/didOpen', {
                    textDocument: {
                        uri: doc.uri.toString(),
                        languageId: 'horizon',
                        version: doc.version,
                        text: doc.getText(),
                    },
                });
            }
        }
    });

    return true;
}

function mapCompletionKind(lspKind) {
    switch (lspKind) {
        case 2: return vscode.CompletionItemKind.Method;
        case 5: return vscode.CompletionItemKind.Field;
        case 6: return vscode.CompletionItemKind.Variable;
        case 7: return vscode.CompletionItemKind.Class;
        case 9: return vscode.CompletionItemKind.Module;
        case 10: return vscode.CompletionItemKind.Property;
        case 12: return vscode.CompletionItemKind.Value;
        case 14: return vscode.CompletionItemKind.Keyword;
        case 15: return vscode.CompletionItemKind.Snippet;
        case 22: return vscode.CompletionItemKind.Struct;
        default: return vscode.CompletionItemKind.Text;
    }
}

function activate(context) {
    outputChan = vscode.window.createOutputChannel('Horizon Language Server');
    diagCollection = vscode.languages.createDiagnosticCollection('horizon');
    context.subscriptions.push(outputChan, diagCollection);

    startLsp(context);

    context.subscriptions.push(
        vscode.workspace.onDidOpenTextDocument(doc => {
            if (doc.languageId !== 'horizon') return;
            sendNotification('textDocument/didOpen', {
                textDocument: {
                    uri: doc.uri.toString(),
                    languageId: 'horizon',
                    version: doc.version,
                    text: doc.getText(),
                },
            });
        }),
        vscode.workspace.onDidChangeTextDocument(e => {
            if (e.document.languageId !== 'horizon') return;
            sendNotification('textDocument/didChange', {
                textDocument: { uri: e.document.uri.toString(), version: e.document.version },
                contentChanges: [{ text: e.document.getText() }],
            });
        }),
        vscode.workspace.onDidCloseTextDocument(doc => {
            if (doc.languageId !== 'horizon') return;
            sendNotification('textDocument/didClose', {
                textDocument: { uri: doc.uri.toString() },
            });
        })
    );

    const completionProvider = vscode.languages.registerCompletionItemProvider(
        { language: 'horizon' },
        {
            async provideCompletionItems(document, position) {
                const res = await sendRequest('textDocument/completion', {
                    textDocument: { uri: document.uri.toString() },
                    position: { line: position.line, character: position.character },
                });
                const items = Array.isArray(res) ? res : (res?.items || []);
                return items.map(it => {
                    const ci = new vscode.CompletionItem(it.label, mapCompletionKind(it.kind));
                    if (it.detail) ci.detail = it.detail;
                    if (it.documentation?.value) {
                        ci.documentation = new vscode.MarkdownString(it.documentation.value);
                    }
                    if (it.insertText) {
                        ci.insertText = it.insertTextFormat === 2
                            ? new vscode.SnippetString(it.insertText)
                            : it.insertText;
                    }
                    return ci;
                });
            },
        },
        '.', '"', '<'
    );

    const hoverProvider = vscode.languages.registerHoverProvider(
        { language: 'horizon' },
        {
            async provideHover(document, position) {
                const res = await sendRequest('textDocument/hover', {
                    textDocument: { uri: document.uri.toString() },
                    position: { line: position.line, character: position.character },
                });
                if (!res?.contents?.value) return null;
                return new vscode.Hover(new vscode.MarkdownString(res.contents.value));
            },
        }
    );

    context.subscriptions.push(completionProvider, hoverProvider);
}

function deactivate() {
    if (lspProc && !lspProc.killed) {
        sendNotification('exit', {});
        lspProc.kill();
        lspProc = null;
    }
}

module.exports = { activate, deactivate };
