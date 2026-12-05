import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';

const MANIFEST_NAME = 'horizon.json';
const LOCK_NAME = 'horizon.lock';
const PACKAGES_DIR = path.join('.horizon', 'packages');

function readJson(filePath) {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function writeJson(filePath, obj) {
    fs.writeFileSync(filePath, JSON.stringify(obj, null, 2) + '\n', 'utf8');
}

function copyDirRecursive(src, dest) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
        if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === '.horizon' || entry.name === 'build') {
            continue;
        }
        const srcPath = path.join(src, entry.name);
        const destPath = path.join(dest, entry.name);
        if (entry.isDirectory()) {
            copyDirRecursive(srcPath, destPath);
        } else {
            fs.copyFileSync(srcPath, destPath);
        }
    }
}

function parsePackageSpec(spec) {
    if (spec.startsWith('path:')) {
        const rawPath = spec.slice(5);
        const absPath = path.resolve(rawPath);
        let name = path.basename(absPath);
        const manifestPath = path.join(absPath, MANIFEST_NAME);
        if (fs.existsSync(manifestPath)) {
            const m = readJson(manifestPath);
            if (m.name) name = m.name;
        }
        return { kind: 'path', name, source: absPath, rawSpec: spec };
    }

    if (spec.startsWith('github:')) {
        const body = spec.slice(7);
        const [repoPart, ref = ''] = body.split('@');
        const parts = repoPart.split('/').filter(Boolean);
        if (parts.length < 2) {
            throw new Error(`Invalid github package spec '${spec}'. Expected github:<owner>/<repo>[@ref]`);
        }
        const name = parts[1].replace(/\.git$/, '');
        const url = `https://github.com/${parts[0]}/${name}.git`;
        return { kind: 'git', name, url, ref, rawSpec: spec };
    }

    if (spec.startsWith('git:')) {
        const body = spec.slice(4);
        const atIdx = body.lastIndexOf('@');
        const hasRef = atIdx > body.indexOf('://') + 3 && !body.slice(atIdx + 1).includes('/');
        const url = hasRef ? body.slice(0, atIdx) : body;
        const ref = hasRef ? body.slice(atIdx + 1) : '';
        const name = path.basename(url).replace(/\.git$/, '');
        return { kind: 'git', name, url, ref, rawSpec: spec };
    }

    // Bare path if it exists locally
    if (fs.existsSync(spec)) {
        return parsePackageSpec(`path:${spec}`);
    }

    throw new Error(`Unsupported package spec '${spec}'. Use path:<dir>, github:<owner>/<repo>[@ref], or git:<url>[@ref].`);
}

function installSinglePackage(cwd, spec, explicitName = null) {
    const parsed = parsePackageSpec(spec);
    const pkgName = explicitName || parsed.name;
    const pkgsRoot = path.join(cwd, PACKAGES_DIR);
    fs.mkdirSync(pkgsRoot, { recursive: true });
    const destDir = path.join(pkgsRoot, pkgName);

    if (fs.existsSync(destDir)) {
        fs.rmSync(destDir, { recursive: true, force: true });
    }

    if (parsed.kind === 'path') {
        if (!fs.existsSync(parsed.source)) {
            throw new Error(`Local package path not found: ${parsed.source}`);
        }
        copyDirRecursive(parsed.source, destDir);
    } else if (parsed.kind === 'git') {
        const branchFlag = parsed.ref ? `--branch "${parsed.ref}"` : '';
        execSync(`git clone --depth 1 ${branchFlag} "${parsed.url}" "${destDir}"`, { stdio: 'inherit' });
        const gitDir = path.join(destDir, '.git');
        if (fs.existsSync(gitDir)) {
            fs.rmSync(gitDir, { recursive: true, force: true });
        }
    }

    let meta = { name: pkgName, version: '0.1.0', namespace: pkgName, srcDir: 'src' };
    const installedManifest = path.join(destDir, MANIFEST_NAME);
    if (fs.existsSync(installedManifest)) {
        meta = { ...meta, ...readJson(installedManifest) };
    }

    return { name: pkgName, spec: parsed.rawSpec, version: meta.version || '0.1.0', namespace: meta.namespace || pkgName, srcDir: meta.srcDir || 'src' };
}

function updateLockfile(cwd, entry) {
    const lockPath = path.join(cwd, LOCK_NAME);
    const lock = fs.existsSync(lockPath) ? readJson(lockPath) : { lockfileVersion: 1, packages: {} };
    lock.packages = lock.packages || {};
    lock.packages[entry.name] = {
        spec: entry.spec,
        version: entry.version,
        namespace: entry.namespace
    };
    writeJson(lockPath, lock);
}

export function runPkgCommand(subArgs, cwd = process.cwd()) {
    const sub = subArgs[0];
    if (!sub || sub === 'help' || sub === '--help') {
        console.log('Usage: hzc pkg <init|add|install|list|remove> [args]');
        console.log('  hzc pkg init [name]          Create horizon.json in current directory');
        console.log('  hzc pkg add <spec>           Install package (path:<dir> | github:<user>/<repo>[@ref] | git:<url>[@ref])');
        console.log('  hzc pkg install              Install all dependencies listed in horizon.json');
        console.log('  hzc pkg list                 List installed packages in .horizon/packages');
        console.log('  hzc pkg remove <name>        Remove package from project and horizon.json');
        return;
    }

    const manifestPath = path.join(cwd, MANIFEST_NAME);

    if (sub === 'init') {
        if (fs.existsSync(manifestPath)) {
            console.log(`[hzc pkg] ${MANIFEST_NAME} already exists.`);
            return;
        }
        const name = subArgs[1] || path.basename(cwd);
        const ns = name.replace(/[^a-zA-Z0-9]+/g, ' ').trim().split(/\s+/).map(w => w[0].toUpperCase() + w.slice(1)).join('');
        writeJson(manifestPath, {
            name,
            version: '0.1.0',
            namespace: ns || 'App',
            srcDir: 'src',
            dependencies: {}
        });
        console.log(`[hzc pkg] Created ${MANIFEST_NAME} (${name})`);
        return;
    }

    if (sub === 'add') {
        const spec = subArgs[1];
        if (!spec) {
            console.error('Error: Missing package spec. Example: hzc pkg add github:user/repo@main');
            process.exit(1);
        }
        const entry = installSinglePackage(cwd, spec);
        const manifest = fs.existsSync(manifestPath)
            ? readJson(manifestPath)
            : { name: path.basename(cwd), version: '0.1.0', dependencies: {} };
        manifest.dependencies = manifest.dependencies || {};
        manifest.dependencies[entry.name] = entry.spec;
        writeJson(manifestPath, manifest);
        updateLockfile(cwd, entry);
        console.log(`[hzc pkg] Added ${entry.name}@${entry.version} (namespace: ${entry.namespace})`);
        return;
    }

    if (sub === 'install') {
        if (!fs.existsSync(manifestPath)) {
            console.error(`Error: ${MANIFEST_NAME} not found in ${cwd}`);
            process.exit(1);
        }
        const manifest = readJson(manifestPath);
        const deps = manifest.dependencies || {};
        const names = Object.keys(deps);
        if (names.length === 0) {
            console.log('[hzc pkg] No dependencies to install.');
            return;
        }
        for (const name of names) {
            const entry = installSinglePackage(cwd, deps[name], name);
            updateLockfile(cwd, entry);
            console.log(`[hzc pkg] Installed ${entry.name}@${entry.version} (namespace: ${entry.namespace})`);
        }
        return;
    }

    if (sub === 'list') {
        const pkgsRoot = path.join(cwd, PACKAGES_DIR);
        if (!fs.existsSync(pkgsRoot)) {
            console.log('[hzc pkg] No packages installed.');
            return;
        }
        const entries = fs.readdirSync(pkgsRoot, { withFileTypes: true }).filter(e => e.isDirectory());
        if (entries.length === 0) {
            console.log('[hzc pkg] No packages installed.');
            return;
        }
        for (const e of entries) {
            const mp = path.join(pkgsRoot, e.name, MANIFEST_NAME);
            const meta = fs.existsSync(mp) ? readJson(mp) : { version: '0.1.0', namespace: e.name };
            console.log(`- ${e.name}@${meta.version || '0.1.0'}  (namespace: ${meta.namespace || e.name})`);
        }
        return;
    }

    if (sub === 'remove') {
        const name = subArgs[1];
        if (!name) {
            console.error('Error: Specify package name to remove.');
            process.exit(1);
        }
        const destDir = path.join(cwd, PACKAGES_DIR, name);
        if (fs.existsSync(destDir)) {
            fs.rmSync(destDir, { recursive: true, force: true });
        }
        if (fs.existsSync(manifestPath)) {
            const manifest = readJson(manifestPath);
            if (manifest.dependencies && manifest.dependencies[name]) {
                delete manifest.dependencies[name];
                writeJson(manifestPath, manifest);
            }
        }
        console.log(`[hzc pkg] Removed ${name}`);
        return;
    }

    console.error(`Unknown pkg subcommand '${sub}'. Run 'hzc pkg help'.`);
    process.exit(1);
}

/**
 * Resolves a dotted module name (e.g. "MiniPkg.Stats") against any installed
 * packages found in `.horizon/packages/` walking upward from `startDir`.
 * Returns an absolute file or directory path if found, otherwise null.
 */
export function resolvePackageModulePath(startDir, modNameStr) {
    let cur = path.resolve(startDir);
    const modParts = modNameStr.split('.');

    while (true) {
        const pkgsRoot = path.join(cur, PACKAGES_DIR);
        if (fs.existsSync(pkgsRoot) && fs.lstatSync(pkgsRoot).isDirectory()) {
            const entries = fs.readdirSync(pkgsRoot, { withFileTypes: true }).filter(e => e.isDirectory());
            for (const entry of entries) {
                const pkgDir = path.join(pkgsRoot, entry.name);
                const mp = path.join(pkgDir, MANIFEST_NAME);
                const meta = fs.existsSync(mp) ? readJson(mp) : {};
                const ns = meta.namespace || entry.name;
                const srcBase = meta.srcDir ? path.join(pkgDir, meta.srcDir) : pkgDir;
                const searchRoot = fs.existsSync(srcBase) ? srcBase : pkgDir;

                // Match 1: module starts with package namespace (e.g. "MiniPkg.Stats" -> <src>/Stats.hz)
                if (modParts[0] === ns) {
                    const rel = modParts.slice(1).join('/');
                    if (rel) {
                        const cand = path.join(searchRoot, rel);
                        if (fs.existsSync(cand) || fs.existsSync(cand + '.hz')) return cand;
                    } else {
                        return searchRoot;
                    }
                }
                // Match 2: full dotted path directly inside package src (e.g. <src>/MiniPkg/Stats.hz)
                const directCand = path.join(searchRoot, modParts.join('/'));
                if (fs.existsSync(directCand) || fs.existsSync(directCand + '.hz')) return directCand;
            }
        }
        const parent = path.dirname(cur);
        if (parent === cur) break;
        cur = parent;
    }
    return null;
}
