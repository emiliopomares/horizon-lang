/**
 * Horizon Module Registry
 * 
 * Central registry for all system (implicit) modules.
 * Each module definition describes its namespace hierarchy and what
 * symbols it exposes. Emitters query this registry to decide whether
 * a name should be resolved as a namespace (::) vs an instance member (->).
 *
 * To add a new system module:
 *   1. Create a file in src/modules/system/  (e.g. myModule.js)
 *   2. Export a module definition object (see existing modules for shape)
 *   3. Import and register it below
 */

import { IOModule }     from './system/io.js';
import { AsyncModule }  from './system/async.js';
import { RandomModule } from './system/random.js';
import { IdModule }     from './system/id.js';

// ─── Internal store ─────────────────────────────────────────────────

const _modules = new Map();

function register(mod) {
    _modules.set(mod.name, mod);

    // Also register all short aliases so `IO` resolves to `Horizon.System.IO`
    if (mod.aliases) {
        for (const alias of mod.aliases) {
            _modules.set(alias, mod);
        }
    }
}

// Register built-in system modules
register(IOModule);
register(AsyncModule);
register(RandomModule);
register(IdModule);

// ─── Public API ─────────────────────────────────────────────────────

/**
 * Look up a module by its fully-qualified name OR short alias.
 * Returns the module definition or undefined.
 */
function getModule(name) {
    return _modules.get(name);
}

/**
 * Check whether `name` is a known system namespace path.
 * Handles partial paths like "IO", "IO.Console", "Horizon.System.IO", etc.
 * Returns true if it matches any registered module or any namespace
 * prefix of a registered module.
 */
function isSystemNamespace(dottedPath) {
    // Direct match
    if (_modules.has(dottedPath)) return true;

    // Check if any module's namespace tree contains this as a prefix
    for (const mod of _modules.values()) {
        if (mod.namespacePrefixes && mod.namespacePrefixes.includes(dottedPath)) {
            return true;
        }
    }
    return false;
}

/**
 * Given a resolved C++ namespace string (e.g. "Horizon::System::IO::Console"),
 * check if it's a known system namespace that should use :: not ->.
 */
function isCppNamespace(cppPath) {
    for (const mod of _modules.values()) {
        if (mod.cppNamespaces && mod.cppNamespaces.includes(cppPath)) {
            return true;
        }
    }
    return false;
}

/**
 * Return the full C++ namespace for a short alias.
 * e.g. "IO" -> "Horizon::System::IO"
 */
function resolveCppNamespace(shortName) {
    const mod = _modules.get(shortName);
    if (mod && mod.cppRoot) {
        return mod.cppRoot;
    }
    return null;
}

/**
 * Return all registered module definitions.
 */
function allModules() {
    // Deduplicate (aliases point to the same object)
    return [...new Set(_modules.values())];
}

export {
    register,
    getModule,
    isSystemNamespace,
    isCppNamespace,
    resolveCppNamespace,
    allModules,
};
