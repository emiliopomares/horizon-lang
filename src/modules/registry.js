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
import { GamepadModule } from './system/gamepad.js';
import { TimeModule }    from './system/time.js';
import { MathModule, LinalgModule } from './system/math.js';
import { UIModule }      from './ui.js';
import { module as MLModule } from './system/ml.js';
import { ImageModule } from './image.js';
import { UI2DModule } from './system/ui2d.js';
import { EnvModule } from './system/env.js';
import { InfoModule } from './system/info.js';
import { LLMModule } from './llm.js';
import { ui3dModule } from './ui3d.js';
import { AudioOutModule } from './system/audio.js';
import { ExternalModuleDef } from './system/external.js';
import { GPUModule } from './system/gpu.js';
import { ClusterModule } from './system/cluster.js';

// ─── Internal store ─────────────────────────────────────────────────

const _modules = new Map();

function register(mod) {
    let target = mod;
    const existing = _modules.get(mod.name);
    if (existing) {
        existing.symbols = { ...existing.symbols, ...mod.symbols };
        if (mod.aliases) {
            existing.aliases = [...new Set([...(existing.aliases || []), ...mod.aliases])];
        }
        if (mod.namespacePrefixes) {
            existing.namespacePrefixes = [...new Set([...(existing.namespacePrefixes || []), ...mod.namespacePrefixes])];
        }
        for (const [key, val] of Object.entries(mod)) {
            if (key !== 'symbols' && key !== 'aliases' && key !== 'namespacePrefixes') {
                existing[key] = val;
            }
        }
        target = existing;
    } else {
        _modules.set(mod.name, mod);
    }

    if (mod.aliases) {
        for (const alias of mod.aliases) {
            _modules.set(alias, target);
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
register(GamepadModule);
register(TimeModule);
register(MathModule);
register(LinalgModule);
register(UIModule);
register(MLModule);
register(ImageModule);
register(UI2DModule);
register(EnvModule);
register(InfoModule);
register(LLMModule);
register(ui3dModule);
register(AudioOutModule);
register(ExternalModuleDef);
register(GPUModule);
register(ClusterModule);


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
        const cppRoot = mod.cppRoot || mod.cppNamespace;
        if (cppRoot) {
            if (cppPath === cppRoot) return true;
            if (mod.symbols && cppPath.startsWith(`${cppRoot}::`)) {
                const tail = cppPath.slice(cppRoot.length + 2);
                for (const [key, sym] of Object.entries(mod.symbols)) {
                    if (sym && sym.type === 'Namespace' && (sym.cppName || key) === tail) {
                        return true;
                    }
                }
            }
        }
    }
    return false;
}

function resolveCppNamespace(shortName) {
    const mod = _modules.get(shortName);
    if (mod && (mod.cppRoot || mod.cppNamespace)) {
        const cppRoot = mod.cppRoot || mod.cppNamespace;
        const nsSym = mod.symbols?.[shortName];
        if (nsSym && nsSym.type === 'Namespace') {
            return `${cppRoot}::${nsSym.cppName || shortName}`;
        }
        return cppRoot;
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
