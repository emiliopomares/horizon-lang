#!/usr/bin/env node
/**
 * Horizon automatic semantic beta version bumper.
 *
 * Rules:
 *   - Format in package.json: "<major>.<minor>.<patch>-alpha" (e.g. "0.1.0-alpha", "0.1.1-alpha", "0.2.0-alpha")
 *   - Display format:
 *       patch == 0 -> "v0.1 alpha", "v0.2 alpha"
 *       patch  > 0 -> "v0.1.1 alpha", "v0.2.3 alpha"
 *   - Mode:
 *       --minor : minor += 1, patch = 0  (new feature)
 *       --patch : patch += 1             (tweak / fix)
 *       --auto  : inspect git commit messages since previous commit (or --base <sha>);
 *                 if any commit starts with "feat:" / "feat(" or has "BREAKING CHANGE", bump minor;
 *                 otherwise bump patch.
 *       --dry-run : print result without modifying package.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgPath = path.resolve(__dirname, '..', 'package.json');

export function parseVersion(v) {
    const m = String(v).trim().match(/^(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/);
    if (!m) throw new Error(`Invalid version format in package.json: "${v}"`);
    return {
        major: Number(m[1]),
        minor: Number(m[2]),
        patch: Number(m[3]),
        prerelease: m[4] || 'alpha',
    };
}

export function formatSemver({ major, minor, patch, prerelease }) {
    return prerelease ? `${major}.${minor}.${patch}-${prerelease}` : `${major}.${minor}.${patch}`;
}

export function formatDisplay({ major, minor, patch, prerelease }) {
    const num = patch === 0 ? `${major}.${minor}` : `${major}.${minor}.${patch}`;
    return prerelease ? `v${num} ${prerelease}` : `v${num}`;
}

function detectBumpKind(baseSha) {
    let range = 'HEAD~1..HEAD';
    if (baseSha && !/^0+$/.test(baseSha)) {
        range = `${baseSha}..HEAD`;
    }
    let log = '';
    try {
        log = execSync(`git log ${range} --pretty=format:%s%n%b`, { encoding: 'utf8' });
    } catch (_) {
        log = execSync('git log -1 --pretty=format:%s%n%b', { encoding: 'utf8' });
    }
    const lines = log.split(/\r?\n/);
    const isFeature = lines.some(l => /^feat(\(.+\))?!?:/i.test(l.trim()) || /BREAKING CHANGE/i.test(l));
    return isFeature ? 'minor' : 'patch';
}

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const baseIdx = args.indexOf('--base');
const baseSha = baseIdx >= 0 ? args[baseIdx + 1] : null;

let kind = 'patch';
if (args.includes('--minor')) kind = 'minor';
else if (args.includes('--patch')) kind = 'patch';
else if (args.includes('--auto')) kind = detectBumpKind(baseSha);

const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const parsed = parseVersion(pkg.version);

if (kind === 'minor') {
    parsed.minor += 1;
    parsed.patch = 0;
} else {
    parsed.patch += 1;
}

const nextVersion = formatSemver(parsed);
const nextDisplay = formatDisplay(parsed);

if (!dryRun) {
    pkg.version = nextVersion;
    fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
}

// Emit machine-friendly lines for GitHub Actions + human summary
if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `version=${nextVersion}\ndisplay=${nextDisplay}\nkind=${kind}\n`);
}
console.log(`${kind}: ${nextVersion} (${nextDisplay})${dryRun ? ' [dry-run]' : ''}`);
