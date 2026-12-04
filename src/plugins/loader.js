/**
 * Horizon Plugin Loader
 * 
 * Discovers and loads plugin manifests from the filesystem.
 * A plugin consists of:
 *   - manifest.json — declares WASM import signatures, call mappings, and module info
 *   - A native library (.so / .dylib / .dll) — compiled C/C++ with exported symbols
 *   - Optionally, a host.js — JS bridge for complex memory operations or fallback
 * 
 * The manifest is the single source of truth used by both the compiler (compile-time)
 * and the CLI runtime (run-time).
 * 
 * Usage:
 *   const plugins = loadPlugins(['plugins/my-plugin', '--plugin', 'path/to/manifest.json']);
 *   // or
 *   const plugins = discoverPlugins('plugins/');
 */

import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

/**
 * Load a single plugin from a manifest.json path or a plugin directory.
 * Returns a validated plugin descriptor.
 */
export function loadPlugin(pluginPath) {
    let manifestPath;
    let pluginDir;

    if (fs.statSync(pluginPath).isDirectory()) {
        pluginDir = pluginPath;
        manifestPath = path.join(pluginPath, 'manifest.json');
    } else {
        manifestPath = pluginPath;
        pluginDir = path.dirname(pluginPath);
    }

    if (!fs.existsSync(manifestPath)) {
        throw new Error(`Plugin manifest not found: ${manifestPath}`);
    }

    const raw = fs.readFileSync(manifestPath, 'utf8');
    let manifest;
    try {
        manifest = JSON.parse(raw);
    } catch (e) {
        throw new Error(`Invalid plugin manifest JSON in ${manifestPath}: ${e.message}`);
    }

    // Validate required fields
    if (!manifest.name) throw new Error(`Plugin manifest missing 'name': ${manifestPath}`);
    if (!manifest.namespace) throw new Error(`Plugin manifest missing 'namespace': ${manifestPath}`);
    if (!manifest.symbols) throw new Error(`Plugin manifest missing 'symbols': ${manifestPath}`);

    // Resolve library path if specified
    let libraryPath = null;
    if (manifest.library) {
        libraryPath = path.resolve(pluginDir, manifest.library);
        if (!fs.existsSync(libraryPath)) {
            console.warn(`[plugin] Native library not found: ${libraryPath} (will use JS bridge if available)`);
            libraryPath = null;
        }
    }

    // Resolve JS host bridge if specified or exists by convention
    let hostBridgePath = null;
    if (manifest.hostBridge) {
        hostBridgePath = path.resolve(pluginDir, manifest.hostBridge);
    } else {
        // Convention: look for host.js in plugin directory
        const defaultHost = path.join(pluginDir, 'host.js');
        if (fs.existsSync(defaultHost)) {
            hostBridgePath = defaultHost;
        }
    }

    // Build call mappings — generate defaults from symbols if not explicitly provided
    let callMappings = manifest.callMappings || {};
    if (Object.keys(callMappings).length === 0 && manifest.horizonModule) {
        // Auto-generate: "ModuleName.funcName" -> "namespace.funcName"
        const moduleName = manifest.horizonModule;
        const aliases = manifest.aliases || [];
        for (const [funcName] of Object.entries(manifest.symbols)) {
            callMappings[`${moduleName}.${funcName}`] = `${manifest.namespace}.${funcName}`;
            for (const alias of aliases) {
                callMappings[`${alias}.${funcName}`] = `${manifest.namespace}.${funcName}`;
            }
        }
    }

    return {
        name: manifest.name,
        namespace: manifest.namespace,
        horizonModule: manifest.horizonModule || manifest.name,
        aliases: manifest.aliases || [],
        symbols: manifest.symbols,
        callMappings,
        libraryPath,
        hostBridgePath,
        pluginDir,
        manifestPath,
        cpp: manifest.cpp || null,
        // Native function signature overrides for FFI (optional)
        nativeSignatures: manifest.nativeSignatures || null,
        loadByDefault: manifest.loadByDefault !== false, // Defaults to true
    };
}

/**
 * Discover all plugins in a directory (each subdirectory with a manifest.json).
 */
export function discoverPlugins(pluginsDir) {
    if (!fs.existsSync(pluginsDir)) return [];

    const plugins = [];
    const entries = fs.readdirSync(pluginsDir);

    for (const entry of entries) {
        const fullPath = path.join(pluginsDir, entry);
        if (fs.statSync(fullPath).isDirectory()) {
            const manifestPath = path.join(fullPath, 'manifest.json');
            if (fs.existsSync(manifestPath)) {
                try {
                    plugins.push(loadPlugin(fullPath));
                } catch (e) {
                    console.warn(`[plugin] Failed to load plugin ${entry}: ${e.message}`);
                }
            }
        }
    }

    return plugins;
}

/**
 * Parse --plugin, --load-plugin, and --exclude-plugin flags from CLI args
 * and load/exclude the corresponding plugins.
 * Also auto-discovers plugins from ./plugins/ directory.
 * 
 * @param {string[]} args - CLI arguments
 * @param {string} projectRoot - Project root for auto-discovery
 * @returns {object[]} Array of loaded plugin descriptors
 */
export function loadPluginsFromArgs(args, projectRoot) {
    const plugins = [];
    const seen = new Set();
    const excludedPluginNames = new Set();
    const explicitlyLoadedPluginNames = new Set();

    // Parse all plugin control flags
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--exclude-plugin' && i + 1 < args.length) {
            excludedPluginNames.add(args[i + 1]);
            i++;
        } else if (args[i].startsWith('--exclude-plugin=')) {
            excludedPluginNames.add(args[i].substring(17));
        }

        if (args[i] === '--load-plugin' && i + 1 < args.length) {
            explicitlyLoadedPluginNames.add(args[i + 1]);
            i++;
        } else if (args[i].startsWith('--load-plugin=')) {
            explicitlyLoadedPluginNames.add(args[i].substring(14));
        }
    }

    // Helper to check if a plugin should be loaded
    const shouldLoad = (plugin) => {
        if (excludedPluginNames.has(plugin.name) || excludedPluginNames.has(plugin.namespace)) {
            return false;
        }
        if (plugin.loadByDefault) {
            return true;
        }
        if (explicitlyLoadedPluginNames.has(plugin.name) || explicitlyLoadedPluginNames.has(plugin.namespace)) {
            return true;
        }
        return false;
    };

    // Parse explicit --plugin flags
    for (let i = 0; i < args.length; i++) {
        let pluginPath = null;

        if (args[i] === '--plugin' && i + 1 < args.length) {
            pluginPath = args[i + 1];
            i++; // skip next arg
        } else if (args[i].startsWith('--plugin=')) {
            pluginPath = args[i].substring(9);
        }

        if (pluginPath) {
            const resolved = path.resolve(pluginPath);
            if (!seen.has(resolved)) {
                seen.add(resolved);
                try {
                    const plugin = loadPlugin(resolved);
                    if (shouldLoad(plugin)) {
                        plugins.push(plugin);
                    }
                } catch (e) {
                    console.error(`[plugin] Error loading plugin ${pluginPath}: ${e.message}`);
                }
            }
        }
    }

    // Auto-discover plugins from ./plugins/ directory
    if (projectRoot) {
        const pluginsDir = path.join(projectRoot, 'plugins');
        if (fs.existsSync(pluginsDir)) {
            for (const plugin of discoverPlugins(pluginsDir)) {
                if (!seen.has(plugin.manifestPath)) {
                    seen.add(plugin.manifestPath);
                    if (shouldLoad(plugin)) {
                        plugins.push(plugin);
                    }
                }
            }
        }
    }

    return plugins;
}
