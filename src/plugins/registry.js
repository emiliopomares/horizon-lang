/**
 * Horizon Plugin Registry
 * 
 * Manages the loaded plugins and registers/merges their metadata
 * into the compiler emitter, the WASM import contract, the semantic analyzer,
 * and the host runtime.
 */

import fs from 'fs';
import { register as registerModule } from '../modules/registry.js';
import { registerPluginImports } from '../runtime/wasm/imports.js';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);

class PluginRegistry {
    constructor() {
        this.plugins = [];
        this.callMappings = new Map();
        this.hostImplementations = {};
        this._hostLoaded = new Set();
    }

    /**
     * Register a loaded plugin descriptor.
     */
    register(plugin) {
        this.plugins.push(plugin);

        // 1. Register with the Compiler's Semantic Analyzer Module Registry
        const semanticModule = this._buildSemanticModule(plugin);
        registerModule(semanticModule);

        // Also register parent module name if dotted (e.g. "Iris" for "Iris.Display")
        if (plugin.horizonModule && plugin.horizonModule.includes('.')) {
            const parts = plugin.horizonModule.split('.');
            const parentName = parts[0];
            registerModule({
                name: parentName,
                aliases: [],
                namespacePrefixes: [parentName],
                symbols: {}
            });
        }

        // 2. Register with the WASM Import Contract
        const wasmImports = this._buildWasmImports(plugin);
        registerPluginImports(wasmImports);

        // 3. Add to compiler call mappings
        for (const [key, val] of Object.entries(plugin.callMappings)) {
            this.callMappings.set(key, val);
        }

        // 4. Defer loading the WASM host bridge / FFI dylib until getHostImplementations()
        //    is actually called (avoids loading foreign-OS .so/.dylib/.dll files during C++ builds).
        console.log(`[plugin-registry] Registered plugin: ${plugin.name} (namespace: ${plugin.namespace})`);
    }

    /**
     * Get all registered call mappings.
     */
    getCallMapping(calleeName) {
        return this.callMappings.get(calleeName) || null;
    }

    /**
     * Ensure host implementations are loaded for all registered plugins (lazy).
     */
    _ensureHostImplementations() {
        for (const plugin of this.plugins) {
            if (!this._hostLoaded.has(plugin.namespace)) {
                this._hostLoaded.add(plugin.namespace);
                this.hostImplementations[plugin.namespace] = this._loadHostImplementation(plugin);
            }
        }
    }

    /**
     * Get the host implementations for the WASM runtime importObject.
     */
    getHostImplementations(runtimeInstance) {
        this._ensureHostImplementations();
        const result = {};
        for (const [namespace, impl] of Object.entries(this.hostImplementations)) {
            // Bind the runtimeInstance (self/NodeWasmRuntime) to the host implementation functions
            // so they can access the WASM memory buffer.
            result[namespace] = {};
            for (const [funcName, func] of Object.entries(impl)) {
                if (typeof func === 'function') {
                    result[namespace][funcName] = func.bind(runtimeInstance);
                }
            }
        }
        return result;
    }

    /**
     * Build the module definition structure for semantic analysis.
     */
    _buildSemanticModule(plugin) {
        const symbols = {};
        for (const [name, sym] of Object.entries(plugin.symbols)) {
            if (sym.kind === 'function') {
                symbols[name] = {
                    kind: 'function',
                    signature: sym.signature,
                };
            } else if (sym.kind === 'constant') {
                symbols[name] = {
                    kind: 'constant',
                    type: sym.type,
                };
            } else if (sym.type === 'Unit' || sym.type === 'Struct') {
                symbols[name] = sym;
            }
        }

        const cppRoot = plugin.horizonModule.replace(/\./g, '::');
        return {
            name: plugin.horizonModule,
            aliases: plugin.aliases,
            namespacePrefixes: [plugin.horizonModule, ...plugin.aliases],
            cppNamespaces: [cppRoot],
            cppRoot,
            symbols
        };
    }

    /**
     * Build the WASM_IMPORTS structures for imports.js.
     */
    _buildWasmImports(plugin) {
        const imports = {};
        for (const [name, sym] of Object.entries(plugin.symbols)) {
            if (sym.kind === 'function') {
                // Parse standard WASM parameter types from manifest signature or symbols
                imports[name] = {
                    params: sym.params || [],
                    result: sym.result || null,
                    desc: sym.desc || `Plugin function ${name}`,
                };
            }
        }
        return {
            [plugin.namespace]: imports
        };
    }

    /**
     * Load the host implementation for the runtime.
     * This will load the custom JS bridge file if specified,
     * which in turn can load the native dylib via FFI.
     */
    _loadHostImplementation(plugin) {
        // If a custom host bridge JS file is provided, load and use it.
        if (plugin.hostBridgePath && fs.existsSync(plugin.hostBridgePath)) {
            try {
                // Dynamically import the JS bridge module.
                // We use require() or dynamic import() - since this runs in ES module context, dynamic import is preferred.
                // But dynamic import is asynchronous. Since host loading happens synchronously during initialization,
                // we can read it or use a require wrapper if it's CJS, or load it asynchronously.
                // To keep register() synchronous, we use a CJS require or require-like loader for the bridge.
                const bridge = require(plugin.hostBridgePath);
                
                // If the bridge is a factory function, invoke it with the plugin descriptor
                if (typeof bridge === 'function') {
                    return bridge(plugin);
                }
                // If the bridge provides a default factory or direct functions, use them.
                if (typeof bridge.default === 'function') {
                    return bridge.default(plugin);
                }
                if (bridge.default) {
                    return bridge.default;
                }
                return bridge;
            } catch (e) {
                console.error(`[plugin] Error loading host bridge JS for ${plugin.name}: ${e.message}`, e);
            }
        }

        // Fallback: If no host bridge exists, but a native library exists,
        // we can try auto-generating FFI bindings if we have an FFI loader.
        // We'll define a standard auto-FFI loader in the implementation.
        return this._autoGenerateFFIBindings(plugin);
    }

    /**
     * Auto-generate JS wrapper functions that call the native library via FFI.
     */
    _autoGenerateFFIBindings(plugin) {
        if (!plugin.libraryPath) {
            console.warn(`[plugin] No library path or host bridge for ${plugin.name}. Using no-op stubs.`);
            const stubs = {};
            for (const [name, sym] of Object.entries(plugin.symbols)) {
                if (sym.kind === 'function') {
                    stubs[name] = () => {
                        console.warn(`[plugin] Call to stubbed function: ${plugin.namespace}.${name}`);
                        return 0;
                    };
                }
            }
            return stubs;
        }

        try {
            // Check if koffi is installed. If so, use it to load the library.
            const koffi = require('koffi');
            const lib = koffi.load(plugin.libraryPath);
            const bindings = {};

            for (const [name, sym] of Object.entries(plugin.symbols)) {
                if (sym.kind !== 'function') continue;

                // Map WASM type string to Koffi type string
                const mapType = (t) => {
                    switch (t) {
                        case 'i32': return 'int32';
                        case 'i64': return 'int64';
                        case 'f32': return 'float';
                        case 'f64': return 'double';
                        default: return 'int32';
                    }
                };

                const retType = sym.result && sym.result.length > 0 ? mapType(sym.result[0]) : 'void';
                const paramTypes = (sym.params || []).map(mapType);

                // Declare the native function
                const nativeName = sym.nativeName || name;
                const nativeFunc = lib.func(nativeName, retType, paramTypes);

                // Create wrapper function that maps WASM memory parameters if necessary
                bindings[name] = function(...args) {
                    // Note: 'this' here refers to the NodeWasmRuntime instance.
                    // If the plugin needs to read strings from memory, it's handled here.
                    // For simple numeric args, pass directly.
                    return nativeFunc(...args);
                };
            }

            return bindings;
        } catch (e) {
            console.warn(`[plugin-registry] FFI loading failed for ${plugin.name}: ${e.message}. Using stub implementations.`);
            const stubs = {};
            for (const [name, sym] of Object.entries(plugin.symbols)) {
                if (sym.kind === 'function') {
                    stubs[name] = () => {
                        console.warn(`[plugin] Stub function called (FFI failed to load): ${plugin.namespace}.${name}`);
                        return 0;
                    };
                }
            }
            return stubs;
        }
    }
}

export const pluginRegistry = new PluginRegistry();
