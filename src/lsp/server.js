#!/usr/bin/env node
/**
 * Horizon Language Server (LSP 3.17 over stdio, zero external dependencies).
 *
 * Provides:
 * - Member & chained completions (e.g. StageManager., ctx., ctx.video., local typed vars)
 * - Generic node type completions (ctx.video.findNode<...>)
 * - Import completions (from Serpent import ...)
 * - Serpent project-aware string completions (Stage names from .sgame, Stream nodes from .sgraph, Reusables from .sreuse)
 * - Hover documentation & signatures
 * - Real-time syntax & semantic diagnostics via Horizon's Lexer/Parser/SemanticAnalyzer
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import antlr4 from 'antlr4';
import HorizonLexer from '../parser/HorizonLexer.js';
import HorizonParser from '../parser/HorizonParser.js';
import { ASTBuilder } from '../compiler/ASTBuilder.js';
import { preprocess } from '../compiler/preprocessor.js';
import { SemanticAnalyzer } from '../compiler/SemanticAnalyzer.js';
import { loadPluginsFromArgs } from '../plugins/loader.js';
import { pluginRegistry } from '../plugins/registry.js';

const __filename = fileURLToPath(import.meta.url);
const HORIZON_ROOT = path.resolve(path.dirname(__filename), '..', '..');

// Redirect any stray compiler console.log to stderr so stdout stays 100% clean JSON-RPC
console.log = (...args) => console.error('[horizon-lsp]', ...args);

// ============================================================================
// Plugin Manifest Store
// ============================================================================

const loadedManifestPaths = new Set();
/** @type {Map<string, { name: string, horizonModule: string, symbols: Record<string, any> }>} */
const pluginModules = new Map();
/** @type {Map<string, any>} */
const allTypeSymbols = new Map();

function loadPluginManifestFile(manifestPath) {
    if (!manifestPath) return;
    const resolved = path.resolve(manifestPath);
    if (loadedManifestPaths.has(resolved) || !fs.existsSync(resolved)) return;
    try {
        const raw = fs.readFileSync(resolved, 'utf8');
        const manifest = JSON.parse(raw);
        loadedManifestPaths.add(resolved);

        const modName = manifest.horizonModule || manifest.name || 'Plugin';
        pluginModules.set(modName, {
            name: manifest.name || modName,
            horizonModule: modName,
            symbols: manifest.symbols || {},
        });
        for (const [symName, symDef] of Object.entries(manifest.symbols || {})) {
            allTypeSymbols.set(symName, symDef);
        }

        // Also register with Horizon's compiler pluginRegistry for SemanticAnalyzer
        try {
            const loaded = loadPluginsFromArgs(['--plugin', resolved], HORIZON_ROOT);
            for (const p of loaded) pluginRegistry.register(p);
        } catch (err) {
            console.error('[horizon-lsp] pluginRegistry register warning:', err.message);
        }
    } catch (err) {
        console.error('[horizon-lsp] Failed to load plugin manifest:', resolved, err.message);
    }
}

// Load CLI --plugin arguments and auto-discover sibling SerpentEngine manifest if present
{
    const args = process.argv.slice(2);
    for (let i = 0; i < args.length; i++) {
        if ((args[i] === '--plugin' || args[i] === '--load-plugin') && i + 1 < args.length) {
            loadPluginManifestFile(args[++i]);
        }
    }
    const siblingCandidates = [
        path.resolve(HORIZON_ROOT, '..', 'SerpentEngine', 'editor', 'serpent_horizon_plugin', 'manifest.json'),
        path.resolve(HORIZON_ROOT, '..', 'serpent-engine', 'editor', 'serpent_horizon_plugin', 'manifest.json'),
    ];
    for (const cand of siblingCandidates) {
        if (fs.existsSync(cand)) loadPluginManifestFile(cand);
    }
}

// ============================================================================
// Method Parameter Hints & Docs (enriches manifest.json entries for IntelliSense)
// ============================================================================

const METHOD_DOCS = {
    'StageManager.replace': { sig: '(stageName: string) -> StageTask', doc: 'Async: carga la Stage destino y reemplaza la Stage actual al estar lista. Usar con `.=`.' },
    'StageManager.load':    { sig: '(stageName: string) -> StageTask', doc: 'Async: monta otra Stage en paralelo (co-residente). Usar con `.=`.' },
    'StageManager.add':     { sig: '(stageName: string) -> StageTask', doc: 'Async: streaming aditivo de una Stage del mismo tipo dentro de la actual. Usar con `.=`.' },
    'StageManager.unload':  { sig: '(stageName: string) -> StageTask', doc: 'Async: descarga una Stage montada con `load` o añadida con `add`. Usar con `.=`.' },
    'StageManager.preload': { sig: '(stageName: string) -> StageTask', doc: 'Precarga/compila una Stage en segundo plano sin activarla aún. Expone `.isReady()` y `.progress()`.' },
    'StageTask.isReady':    { sig: '() -> bool', doc: 'Devuelve `true` cuando la operación asíncrona de Stage ha finalizado.' },
    'StageTask.progress':   { sig: '() -> float32', doc: 'Progreso de la operación en `[0.0 .. 1.0]`.' },
    'StageTask.get':        { sig: '() -> void', doc: 'Espera cooperativamente frame a frame hasta completar (usado por `.=`).' },
    'SerpentContext.waitForNextFrame': { sig: '() -> float32', doc: 'Cede el control hasta el siguiente frame y devuelve `dt` en segundos.' },
    'SerpentContext.waitSeconds':      { sig: '(seconds: float32) -> WaitTask', doc: 'Async: espera `seconds` segundos de forma cooperativa. Usar con `.= ctx.waitSeconds(5.0)`.' },
    'SerpentContext.log':              { sig: '(message: string) -> void', doc: 'Escribe un mensaje INFO en el panel de Logs del editor.' },
    'SerpentContext.warn':             { sig: '(message: string) -> void', doc: 'Escribe un aviso WARN en el panel de Logs del editor.' },
    'SerpentContext.spawn':            { sig: '(reusableName: string, x: float32, y: float32, z?: float32) -> void', doc: 'Instancia un Reusable (`.sreuse`) en la Stage actual.' },
    'SerpentContext.setOpacity':       { sig: '(primName: string, opacity: float32) -> void', doc: 'Cambia la opacidad `[0..1]` de una primitiva por nombre.' },
    'SerpentContext.getOpacity':       { sig: '(primName: string) -> float32', doc: 'Lee la opacidad `[0..1]` de una primitiva por nombre.' },
    'SerpentContext.setPosition':      { sig: '(primName: string, x: float32, y: float32) -> void', doc: 'Mueve una primitiva 2D/UI por nombre.' },
    'SerpentContext.setVisible':       { sig: '(primName: string, visible: bool) -> void', doc: 'Muestra u oculta una primitiva por nombre.' },
    'SerpentContext.setText':          { sig: '(primName: string, text: string) -> void', doc: 'Actualiza el texto de un Label/Button/Text por nombre.' },
    'VideoControl.findNode':           { sig: '<NodeType>(nodeName: string) -> NodeType', doc: 'Busca un nodo tipado en el Video Stream Graph (p. ej. `ViewXFade`, `Multiply`, `LinearRamp`).' },
    'VideoControl.addNode':            { sig: '(kindOrTemplate: string, title: string) -> bool', doc: 'Añade un nodo en runtime al Video Stream Graph (p. ej. `"Color Adjust"`, `"Linear Ramp"`, `"Multiply"`).' },
    'VideoControl.removeNode':         { sig: '(nodeName: string) -> bool', doc: 'Elimina un nodo y sus conexiones del Video Stream Graph en runtime.' },
    'VideoControl.connect':            { sig: '(fromNode: string, fromPort: string, toNode: string, toPort: string) -> bool', doc: 'Conecta `fromNode.fromPort` → `toNode.toPort` en el Video Stream Graph en runtime.' },
    'VideoControl.disconnect':         { sig: '(fromNode: string, toNode: string) -> bool', doc: 'Desconecta cualquier cable entre `fromNode` y `toNode` en el Video Stream Graph.' },
    'VideoControl.disconnectAll':      { sig: '(nodeName: string) -> bool', doc: 'Desconecta todas las entradas y salidas de `nodeName` en el Video Stream Graph.' },
    'AudioControl.findNode':           { sig: '<NodeType>(nodeName: string) -> NodeType', doc: 'Busca un nodo tipado en el Audio Stream Graph (p. ej. `VolumeNode`, `ReverbNode`).' },
    'AudioControl.playNote':           { sig: '(patch: string, midiNote: int32, volume: float32) -> void', doc: 'Dispara una nota FM en el sintetizador (p. ej. `"fm_lead"`, `"fm_bell"`, `"fm_perc"`).' },
    'AudioControl.addNode':            { sig: '(kindOrTemplate: string, title: string) -> bool', doc: 'Añade un nodo en runtime al Audio Stream Graph (p. ej. `"Reverb"`, `"Volume"`).' },
    'AudioControl.removeNode':         { sig: '(nodeName: string) -> bool', doc: 'Elimina un nodo y sus conexiones del Audio Stream Graph en runtime.' },
    'AudioControl.connect':            { sig: '(fromNode: string, fromPort: string, toNode: string, toPort: string) -> bool', doc: 'Conecta `fromNode.fromPort` → `toNode.toPort` en el Audio Stream Graph en runtime.' },
    'AudioControl.disconnect':         { sig: '(fromNode: string, toNode: string) -> bool', doc: 'Desconecta cualquier cable entre `fromNode` y `toNode` en el Audio Stream Graph.' },
    'AudioControl.disconnectAll':      { sig: '(nodeName: string) -> bool', doc: 'Desconecta todas las entradas y salidas de `nodeName` en el Audio Stream Graph.' },
    'InputControl.findNode':           { sig: '<NodeType>(nodeName: string) -> NodeType', doc: 'Busca un nodo tipado en el Input Stream Graph (p. ej. `InputSwitch`).' },
    'InputControl.addNode':            { sig: '(kindOrTemplate: string, title: string) -> bool', doc: 'Añade un nodo en runtime al Input Stream Graph (p. ej. `"Input Switch"`).' },
    'InputControl.removeNode':         { sig: '(nodeName: string) -> bool', doc: 'Elimina un nodo y sus conexiones del Input Stream Graph en runtime.' },
    'InputControl.connect':            { sig: '(fromNode: string, fromPort: string, toNode: string, toPort: string) -> bool', doc: 'Conecta `fromNode.fromPort` → `toNode.toPort` en el Input Stream Graph en runtime.' },
    'InputControl.disconnect':         { sig: '(fromNode: string, toNode: string) -> bool', doc: 'Desconecta cualquier cable entre `fromNode` y `toNode` en el Input Stream Graph.' },
    'InputControl.disconnectAll':      { sig: '(nodeName: string) -> bool', doc: 'Desconecta todas las entradas y salidas de `nodeName` en el Input Stream Graph.' },
    'LinearRamp.value':                { sig: ': float32', doc: 'Lee el valor interpolado actual o asigna un valor inmediato (snap sin rampa).' },
    'LinearRamp.target':               { sig: ': float32', doc: 'Valor objetivo al que se desliza suavemente el `Linear Ramp`.' },
    'LinearRamp.duration':             { sig: ': float32', doc: 'Duración de la rampa en segundos.' },
    'InputControl.channel':            { sig: '(channelName: string) -> InputChannelHandle', doc: 'Obtiene un handle a un canal de entrada del Input Graph.' },
    'InputControl.axis':               { sig: '(axisName: string) -> float32', doc: 'Lee un eje (`"Horizontal"`, `"Vertical"`, etc.) en `[-1..1]`.' },
    'InputControl.rawButton':          { sig: '(buttonName: string) -> bool', doc: 'Devuelve `true` si la tecla/botón está pulsada (p. ej. `"Space"`, `"W"`, `"Enter"`).' },
    'InputControl.action':             { sig: '(actionName: string) -> bool', doc: 'Devuelve `true` si la acción mapeada está activa.' },
    'Canvas2D.begin':                  { sig: '(width: int32, height: int32) -> void', doc: 'Inicia un frame en el framebuffer pixel-perfect 2D.' },
    'Canvas2D.clear':                  { sig: '(rgba: uint32) -> void', doc: 'Limpia el framebuffer con un color `0xRRGGBBAA`.' },
    'Canvas2D.fillRect':               { sig: '(x: int32, y: int32, w: int32, h: int32, rgba: uint32) -> void', doc: 'Dibuja un rectángulo relleno en píxeles.' },
    'Canvas2D.drawText':               { sig: '(x: int32, y: int32, text: string, rgba: uint32, scale: int32) -> void', doc: 'Dibuja texto bitmap 5x7 en el framebuffer.' },
    'Canvas2D.present':                { sig: '() -> void', doc: 'Publica el framebuffer al Video Out de la Stage.' },
};

const VIDEO_NODE_TYPES = [
    'ViewXFade', 'VideoXFade', 'VideoSwitch', 'Multiply', 'Overlay',
    'PositionNode', 'OffsetNode', 'ScaleNode', 'PixelScaler', 'DotMatrix',
    'ColorAdjust', 'LinearRamp', 'StreamNodeHandle',
];
const AUDIO_NODE_TYPES = ['VolumeNode', 'ReverbNode', 'PitchSpeedNode', 'AudioSwitch', 'AudioXFade', 'StreamNodeHandle'];
const INPUT_NODE_TYPES = ['InputSwitch', 'StreamNodeHandle'];

// ============================================================================
// Serpent Project Discovery (Stages, Stream Nodes, Reusables)
// ============================================================================

function uriToFsPath(uri) {
    if (!uri) return null;
    if (uri.startsWith('file://')) {
        try {
            return fileURLToPath(uri);
        } catch {
            return decodeURIComponent(uri.replace(/^file:\/\//, ''));
        }
    }
    return uri;
}

function findSerpentProjectRoot(filePath) {
    if (!filePath) return null;
    let dir = path.dirname(filePath);
    for (let depth = 0; depth < 8; depth++) {
        try {
            const entries = fs.readdirSync(dir);
            if (entries.some(e => e.endsWith('.spt'))) {
                // Also load any project-local .vscode/settings.json manifest reference
                const vsSettings = path.join(dir, '.vscode', 'settings.json');
                if (fs.existsSync(vsSettings)) {
                    try {
                        const cfg = JSON.parse(fs.readFileSync(vsSettings, 'utf8'));
                        if (typeof cfg['horizon.pluginManifest'] === 'string') {
                            loadPluginManifestFile(cfg['horizon.pluginManifest']);
                        }
                        if (Array.isArray(cfg['horizon.pluginManifests'])) {
                            for (const m of cfg['horizon.pluginManifests']) loadPluginManifestFile(m);
                        }
                    } catch { /* ignore */ }
                }
                return dir;
            }
        } catch {
            break;
        }
        const parent = path.dirname(dir);
        if (parent === dir) break;
        dir = parent;
    }
    return null;
}

function collectProjectStages(projectRoot) {
    const names = new Set();
    if (!projectRoot) return [];
    const scanDir = (d, depth = 0) => {
        if (depth > 3) return;
        let entries;
        try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
            if (e.name.startsWith('.')) continue;
            const full = path.join(d, e.name);
            if (e.isDirectory()) {
                scanDir(full, depth + 1);
            } else if (e.name.endsWith('.sgame')) {
                try {
                    const txt = fs.readFileSync(full, 'utf8');
                    const re = /^\s*stage\s+\d+\s+(ui|2d|3d|realm|composite|audio)\s+"([^"]+)"/gm;
                    let m;
                    while ((m = re.exec(txt)) !== null) {
                        names.add(m[2]);
                    }
                } catch { /* ignore */ }
            }
        }
    };
    scanDir(projectRoot);
    return [...names].sort();
}

function collectProjectReusables(projectRoot) {
    const names = new Set();
    if (!projectRoot) return [];
    const rDir = path.join(projectRoot, 'reusables');
    try {
        for (const f of fs.readdirSync(rDir)) {
            if (!f.endsWith('.sreuse')) continue;
            const txt = fs.readFileSync(path.join(rDir, f), 'utf8');
            const m = txt.match(/^\s*name\s+"([^"]+)"/m);
            names.add(m ? m[1] : f.replace(/\.sreuse$/, ''));
        }
    } catch { /* ignore */ }
    return [...names].sort();
}

function collectProjectStreamNodes(projectRoot, domain) {
    const names = new Set();
    if (!projectRoot) return [];
    const suffix = `_${domain}.sgraph`;
    const gDir = path.join(projectRoot, 'graphs');
    try {
        for (const f of fs.readdirSync(gDir)) {
            if (!f.endsWith('.sgraph')) continue;
            if (domain && !f.endsWith(suffix) && !f.startsWith(domain)) continue;
            const txt = fs.readFileSync(path.join(gDir, f), 'utf8');
            const re = /^\s*node\s+\d+\s+\S+\s+"([^"]+)"/gm;
            let m;
            while ((m = re.exec(txt)) !== null) {
                names.add(m[1]);
            }
        }
    } catch { /* ignore */ }
    return [...names].sort();
}

// ============================================================================
// Type Resolution & Completion Engine
// ============================================================================

function collectLocalVarTypes(text) {
    /** @type {Map<string, string>} */
    const vars = new Map();
    // 1. Function parameters & typed declarations: `name: Type`
    const typedRe = /\b([A-Za-z_]\w*)\s*:\s*([A-Za-z_]\w*)/g;
    let m;
    while ((m = typedRe.exec(text)) !== null) {
        const [, varName, typeName] = m;
        if (allTypeSymbols.has(typeName) || ['int32', 'float32', 'bool', 'string', 'void'].includes(typeName)) {
            vars.set(varName, typeName);
        }
    }
    // 2. Simple inferred assignments: `foo = ctx.video.findNode<ViewXFade>(...)` or `t = StageManager.preload(...)`
    const assignRe = /\b([A-Za-z_]\w*)\s*=\s*([^\n;]+)/g;
    while ((m = assignRe.exec(text)) !== null) {
        const [, varName, rhs] = m;
        if (vars.has(varName)) continue;
        const genericMatch = rhs.match(/findNode<\s*([A-Za-z_]\w*)\s*>/);
        if (genericMatch && allTypeSymbols.has(genericMatch[1])) {
            vars.set(varName, genericMatch[1]);
            continue;
        }
        const callMatch = rhs.match(/^([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s*\(/);
        if (callMatch) {
            const ret = resolveChainType(callMatch[1], vars);
            if (ret) vars.set(varName, ret);
        }
    }
    return vars;
}

function resolveChainType(chainExpr, localVars) {
    const parts = chainExpr.split('.').map(s => s.trim()).filter(Boolean);
    if (parts.length === 0) return null;

    let curType = null;
    const first = parts[0];
    if (localVars.has(first)) {
        curType = localVars.get(first);
    } else if (allTypeSymbols.has(first)) {
        curType = first;
    } else {
        return null;
    }

    for (let i = 1; i < parts.length; i++) {
        const sym = allTypeSymbols.get(curType);
        if (!sym) return null;
        // Strip call parens / generic args if any
        const part = parts[i];
        const genericMatch = part.match(/^([A-Za-z_]\w*)\s*<\s*([A-Za-z_]\w*)\s*>/);
        const memberName = genericMatch ? genericMatch[1] : part.replace(/\(.*\)$/, '');

        if (sym.properties && sym.properties[memberName]) {
            curType = sym.properties[memberName].type;
        } else if (sym.methods && sym.methods[memberName]) {
            const ret = sym.methods[memberName].returnType;
            curType = (ret === 'T' && genericMatch) ? genericMatch[2] : ret;
        } else {
            return null;
        }
    }
    return curType;
}

// LSP CompletionItemKind constants
const CompletionKind = {
    Method: 2,
    Field: 5,
    Variable: 6,
    Class: 7,
    Module: 9,
    Property: 10,
    Value: 12,
    Keyword: 14,
    Snippet: 15,
    Struct: 22,
};

function getMemberCompletions(typeName) {
    const sym = allTypeSymbols.get(typeName);
    if (!sym) return [];
    const items = [];

    if (sym.properties) {
        for (const [propName, propDef] of Object.entries(sym.properties)) {
            items.push({
                label: propName,
                kind: CompletionKind.Property,
                detail: `${propDef.type}  (${typeName}.${propName})`,
                insertText: propName,
            });
        }
    }

    if (sym.methods) {
        for (const [methName, methDef] of Object.entries(sym.methods)) {
            const docKey = `${typeName}.${methName}`;
            const info = METHOD_DOCS[docKey];
            const detail = info ? info.sig : `() -> ${methDef.returnType || 'void'}`;
            const isFindNode = methName === 'findNode';
            const hasArgs = info && !info.sig.startsWith('()');
            items.push({
                label: methName,
                kind: CompletionKind.Method,
                detail,
                documentation: info ? { kind: 'markdown', value: info.doc } : undefined,
                insertText: isFindNode ? 'findNode<$1>("$2")' : (hasArgs ? `${methName}($1)` : `${methName}()`),
                insertTextFormat: 2, // Snippet
            });
        }
    }

    return items;
}

function computeCompletions(uri, text, position) {
    const lines = text.split(/\r?\n/);
    const line = lines[position.line] || '';
    const prefix = line.slice(0, position.character);
    const fsPath = uriToFsPath(uri);
    const projectRoot = findSerpentProjectRoot(fsPath);
    const localVars = collectLocalVarTypes(text);

    // 1. Import completions: `from Serpent import ...`
    const importMatch = prefix.match(/^\s*from\s+([A-Za-z_][\w.]*)\s+import\s+([A-Za-z_]\w*)?$/);
    if (importMatch) {
        const modName = importMatch[1];
        const mod = pluginModules.get(modName);
        if (mod) {
            return Object.entries(mod.symbols).map(([symName, symDef]) => ({
                label: symName,
                kind: symDef.type === 'Struct' ? CompletionKind.Struct : CompletionKind.Class,
                detail: `from ${modName}`,
                insertText: symName,
            }));
        }
        return [];
    }

    // 2. Generic node type completions: `ctx.video.findNode<`
    const genericMatch = prefix.match(/(video|audio|input)\.findNode<\s*([A-Za-z_]\w*)?$/);
    if (genericMatch) {
        const dom = genericMatch[1];
        const list = dom === 'video' ? VIDEO_NODE_TYPES : dom === 'audio' ? AUDIO_NODE_TYPES : INPUT_NODE_TYPES;
        return list.map(t => ({
            label: t,
            kind: CompletionKind.Struct,
            detail: `Serpent ${dom} stream node`,
            insertText: t,
        }));
    }

    // 3. Project-aware string completions inside `StageManager.<op>("...`
    const stageStrMatch = prefix.match(/StageManager\.(replace|load|add|unload|preload)\s*\(\s*"([^"]*)$/);
    if (stageStrMatch && projectRoot) {
        return collectProjectStages(projectRoot).map(stName => ({
            label: stName,
            kind: CompletionKind.Value,
            detail: 'Serpent Stage',
            insertText: stName,
        }));
    }

    // 4. Project-aware string completions inside `ctx.spawn("...`
    if (/\.spawn\s*\(\s*"([^"]*)$/.test(prefix) && projectRoot) {
        return collectProjectReusables(projectRoot).map(rName => ({
            label: rName,
            kind: CompletionKind.Value,
            detail: 'Serpent Reusable (.sreuse)',
            insertText: rName,
        }));
    }

    // 5. Project-aware string completions inside `findNode<...>("...`
    const nodeStrMatch = prefix.match(/(video|audio|input)\.findNode(?:<[^>]+>)?\s*\(\s*"([^"]*)$/);
    if (nodeStrMatch && projectRoot) {
        const dom = nodeStrMatch[1];
        return collectProjectStreamNodes(projectRoot, dom).map(nName => ({
            label: nName,
            kind: CompletionKind.Value,
            detail: `Serpent ${dom} graph node`,
            insertText: nName,
        }));
    }

    // 6. Member completions after `.`: e.g. `StageManager.`, `ctx.video.`, `task.`
    const dotMatch = prefix.match(/([A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*(?:<[^>]+>)?(?:\([^)]*\))?)*)\s*\.\s*([A-Za-z_]\w*)?$/);
    if (dotMatch) {
        const exprChain = dotMatch[1].replace(/\s+/g, '');
        const resolvedType = resolveChainType(exprChain, localVars);
        if (resolvedType) {
            return getMemberCompletions(resolvedType);
        }
    }

    // 7. General top-level / identifier completions
    const items = [];
    for (const [symName, symDef] of allTypeSymbols.entries()) {
        items.push({
            label: symName,
            kind: symDef.type === 'Struct' ? CompletionKind.Struct : CompletionKind.Class,
            detail: 'Serpent symbol',
            insertText: symName,
        });
    }
    for (const [varName, typeName] of localVars.entries()) {
        items.push({
            label: varName,
            kind: CompletionKind.Variable,
            detail: typeName,
            insertText: varName,
        });
    }
    const keywords = ['unit', 'from', 'import', 'while', 'if', 'else', 'return', 'true', 'false', 'inherit', 'state', 'goto'];
    for (const kw of keywords) {
        items.push({ label: kw, kind: CompletionKind.Keyword, insertText: kw });
    }
    return items;
}

function computeHover(uri, text, position) {
    const lines = text.split(/\r?\n/);
    const line = lines[position.line] || '';
    const ch = position.character;

    // Extract word under cursor
    let start = ch;
    while (start > 0 && /[A-Za-z0-9_]/.test(line[start - 1])) start--;
    let end = ch;
    while (end < line.length && /[A-Za-z0-9_]/.test(line[end])) end++;
    const word = line.slice(start, end);
    if (!word) return null;

    const localVars = collectLocalVarTypes(text);

    // Check if preceded by `<expr>.`
    const before = line.slice(0, start);
    const dotMatch = before.match(/([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\.\s*$/);
    if (dotMatch) {
        const ownerType = resolveChainType(dotMatch[1], localVars);
        if (ownerType) {
            const sym = allTypeSymbols.get(ownerType);
            const docKey = `${ownerType}.${word}`;
            const info = METHOD_DOCS[docKey];
            if (info) {
                return {
                    contents: {
                        kind: 'markdown',
                        value: `\`\`\`horizon\n${ownerType}.${word}${info.sig}\n\`\`\`\n${info.doc}`,
                    },
                };
            }
            if (sym?.properties?.[word]) {
                return {
                    contents: {
                        kind: 'markdown',
                        value: `\`\`\`horizon\n${ownerType}.${word}: ${sym.properties[word].type}\n\`\`\``,
                    },
                };
            }
            if (sym?.methods?.[word]) {
                return {
                    contents: {
                        kind: 'markdown',
                        value: `\`\`\`horizon\n${ownerType}.${word}() -> ${sym.methods[word].returnType || 'void'}\n\`\`\``,
                    },
                };
            }
        }
    }

    if (allTypeSymbols.has(word)) {
        const sym = allTypeSymbols.get(word);
        const members = [
            ...Object.keys(sym.properties || {}),
            ...Object.keys(sym.methods || {}).map(m => `${m}()`),
        ].slice(0, 12);
        return {
            contents: {
                kind: 'markdown',
                value: `\`\`\`horizon\nstruct ${word}\n\`\`\`\nMiembros: \`${members.join('`, `')}\``,
            },
        };
    }

    if (localVars.has(word)) {
        return {
            contents: {
                kind: 'markdown',
                value: `\`\`\`horizon\n${word}: ${localVars.get(word)}\n\`\`\``,
            },
        };
    }

    return null;
}

// ============================================================================
// Real-Time Diagnostics (Horizon Lexer + Parser + SemanticAnalyzer)
// ============================================================================

function computeDiagnostics(uri, text) {
    const diagnostics = [];
    const fsPath = uriToFsPath(uri) || 'buffer.hz';
    findSerpentProjectRoot(fsPath); // ensures project manifest is loaded

    try {
        const preprocessed = preprocess(text);
        const chars = new antlr4.InputStream(preprocessed);
        const lexer = new HorizonLexer(chars);
        const tokens = new antlr4.CommonTokenStream(lexer);
        const parser = new HorizonParser(tokens);

        const syntaxErrors = [];
        const errListener = {
            syntaxError(_recognizer, _offendingSymbol, line, column, msg) {
                syntaxErrors.push({ line: Math.max(0, (line || 1) - 1), col: Math.max(0, column || 0), msg });
            },
            reportAmbiguity() {},
            reportAttemptingFullContext() {},
            reportContextSensitivity() {},
        };
        lexer.removeErrorListeners();
        lexer.addErrorListener(errListener);
        parser.removeErrorListeners();
        parser.addErrorListener(errListener);

        const tree = parser.program();
        for (const se of syntaxErrors) {
            diagnostics.push({
                range: { start: { line: se.line, character: se.col }, end: { line: se.line, character: se.col + 1 } },
                severity: 1, // Error
                source: 'horizon',
                message: se.msg,
            });
        }

        if (syntaxErrors.length === 0) {
            const builder = new ASTBuilder(fsPath);
            const ast = builder.visit(tree);
            const analyzer = new SemanticAnalyzer();
            const fileMap = new Map([[fsPath, text]]);
            try {
                analyzer.analyze(ast, fileMap);
            } catch (semErr) {
                const line = Math.max(0, (semErr.line || semErr.loc?.line || 1) - 1);
                const col = Math.max(0, semErr.column || semErr.loc?.column || 0);
                diagnostics.push({
                    range: { start: { line, character: col }, end: { line, character: col + 12 } },
                    severity: 1,
                    source: 'horizon',
                    message: semErr.message || String(semErr),
                });
            }
        }
    } catch (err) {
        const line = Math.max(0, (err.line || 1) - 1);
        const col = Math.max(0, err.column || 0);
        diagnostics.push({
            range: { start: { line, character: col }, end: { line, character: col + 1 } },
            severity: 1,
            source: 'horizon',
            message: err.message || String(err),
        });
    }

    return diagnostics;
}

// ============================================================================
// JSON-RPC 2.0 Transport over stdio
// ============================================================================

/** @type {Map<string, string>} */
const openDocuments = new Map();

function sendMessage(msg) {
    const json = JSON.stringify(msg);
    const byteLen = Buffer.byteLength(json, 'utf8');
    process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${json}`);
}

function sendResponse(id, result) {
    sendMessage({ jsonrpc: '2.0', id, result });
}

function sendNotification(method, params) {
    sendMessage({ jsonrpc: '2.0', method, params });
}

function publishDiagnosticsFor(uri, text) {
    const diagnostics = computeDiagnostics(uri, text);
    sendNotification('textDocument/publishDiagnostics', { uri, diagnostics });
}

function handleMessage(msg) {
    const { id, method, params } = msg;

    if (method === 'initialize') {
        if (params?.initializationOptions?.pluginManifests) {
            for (const p of params.initializationOptions.pluginManifests) loadPluginManifestFile(p);
        }
        sendResponse(id, {
            capabilities: {
                textDocumentSync: 1, // Full
                completionProvider: {
                    resolveProvider: false,
                    triggerCharacters: ['.', '"', '<'],
                },
                hoverProvider: true,
            },
            serverInfo: {
                name: 'horizon-lsp',
                version: '0.3.0',
            },
        });
        return;
    }

    if (method === 'shutdown') {
        sendResponse(id, null);
        return;
    }

    if (method === 'exit') {
        process.exit(0);
    }

    if (method === 'textDocument/didOpen') {
        const { uri, text } = params.textDocument;
        openDocuments.set(uri, text);
        publishDiagnosticsFor(uri, text);
        return;
    }

    if (method === 'textDocument/didChange') {
        const uri = params.textDocument.uri;
        const changes = params.contentChanges || [];
        if (changes.length > 0) {
            const text = changes[changes.length - 1].text;
            openDocuments.set(uri, text);
            publishDiagnosticsFor(uri, text);
        }
        return;
    }

    if (method === 'textDocument/didClose') {
        const uri = params.textDocument.uri;
        openDocuments.delete(uri);
        sendNotification('textDocument/publishDiagnostics', { uri, diagnostics: [] });
        return;
    }

    if (method === 'textDocument/completion') {
        const uri = params.textDocument.uri;
        const text = openDocuments.get(uri) || '';
        const items = computeCompletions(uri, text, params.position);
        sendResponse(id, { isIncomplete: false, items });
        return;
    }

    if (method === 'textDocument/hover') {
        const uri = params.textDocument.uri;
        const text = openDocuments.get(uri) || '';
        const hover = computeHover(uri, text, params.position);
        sendResponse(id, hover);
        return;
    }

    if (id !== undefined) {
        sendResponse(id, null);
    }
}

let rawBuffer = Buffer.alloc(0);
process.stdin.on('data', chunk => {
    rawBuffer = Buffer.concat([rawBuffer, chunk]);
    while (true) {
        const headerEnd = rawBuffer.indexOf('\r\n\r\n');
        if (headerEnd === -1) break;
        const headerStr = rawBuffer.slice(0, headerEnd).toString('ascii');
        const m = headerStr.match(/Content-Length:\s*(\d+)/i);
        if (!m) {
            rawBuffer = rawBuffer.slice(headerEnd + 4);
            continue;
        }
        const contentLen = parseInt(m[1], 10);
        const totalLen = headerEnd + 4 + contentLen;
        if (rawBuffer.length < totalLen) break;
        const bodyStr = rawBuffer.slice(headerEnd + 4, totalLen).toString('utf8');
        rawBuffer = rawBuffer.slice(totalLen);
        try {
            handleMessage(JSON.parse(bodyStr));
        } catch (err) {
            console.error('[horizon-lsp] parse error:', err.message);
        }
    }
});
