/**
 * Horizon Module Registry
 * 
 * Central registry for all system (implicit) modules.
 */

import { IOModule }      from './system/io.js';
import { AsyncModule }   from './system/async.js';
import { RandomModule }  from './system/random.js';
import { IdModule }      from './system/id.js';
import { RuntimeModule } from './system/runtime.js';
import { DevicesModule } from './system/devices.js';
import { TimeModule }    from './system/time.js';
import { MathModule, LinalgModule } from './system/math.js';
import { UIModule }      from './ui.js';
import { module as MLModule } from './system/ml.js';
import { ImageModule } from './image.js';
import { UI2DModule } from './system/ui2d.js';

// ─── Internal store ─────────────────────────────────────────────────

const _modules = new Map();

function register(mod) {
    _modules.set(mod.name, mod);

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
register(RuntimeModule);
register(DevicesModule);
register(TimeModule);
register(MathModule);
register(LinalgModule);
register(UIModule);
register(MLModule);
register(ImageModule);
register(UI2DModule);


// ─── Public API ─────────────────────────────────────────────────────

function getModule(name) {
    return _modules.get(name);
}

function isSystemNamespace(dottedPath) {
    if (_modules.has(dottedPath)) return true;
    for (const mod of _modules.values()) {
        if (mod.namespacePrefixes && mod.namespacePrefixes.includes(dottedPath)) {
            return true;
        }
    }
    return false;
}

function isCppNamespace(cppPath) {
    for (const mod of _modules.values()) {
        if (mod.cppNamespaces && mod.cppNamespaces.includes(cppPath)) {
            return true;
        }
    }
    return false;
}

function resolveCppNamespace(shortName) {
    const mod = _modules.get(shortName);
    if (mod && mod.cppRoot) {
        return mod.cppRoot;
    }
    return null;
}

function allModules() {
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
