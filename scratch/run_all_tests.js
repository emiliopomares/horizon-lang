import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';

const fixturesDir = 'tests/fixtures';
const files = fs.readdirSync(fixturesDir).filter(f => f.endsWith('.hz'));

console.log(`🌅 Horizon Test Runner`);
console.log(`Found ${files.length} test fixtures.\n`);

let passed = 0;
let failed = 0;
const failures = [];

for (const file of files) {
    const filePath = path.join(fixturesDir, file);
    process.stdout.write(`Testing ${file}... `);
    
    try {
        // Build and Compile
        execSync(`node src/index.js build ${filePath} -o out_test`, { stdio: 'pipe' });
        
        // Run (if possible, some might need networking but we try)
        execSync(`./out_test`, { stdio: 'pipe', timeout: 5000 });
        
        console.log('✅ PASS');
        passed++;
    } catch (e) {
        console.log('❌ FAIL');
        failed++;
        failures.push({ file, error: e.message, stdout: e.stdout?.toString(), stderr: e.stderr?.toString() });
    }
}

console.log(`\nResults: ${passed} passed, ${failed} failed.`);
if (failures.length > 0) {
    console.log('\nFailures Summary:');
    failures.forEach(f => {
        console.log(`\n- ${f.file} FAILED:`);
        if (f.stderr) console.log(`  STDERR: ${f.stderr.substring(0, 500)}...`);
        else if (f.error) console.log(`  ERROR: ${f.error}`);
    });
}

if (failed > 0) process.exit(1);
