const { spawn, execSync } = require('child_process');
const path = require('path');

async function runTest(name, configs) {
    console.log(`\n[Test Runner] Starting test: ${name}`);
    
    // 1. Build all fixtures
    for (const config of configs) {
        const cmd = `node src/index.js build ${config.fixture} -o ${config.output}`;
        console.log(`[Build] ${cmd}`);
        execSync(cmd);
    }

    const processes = [];
    let combinedOutput = '';
    let success = false;

    // 2. Launch processes in order
    for (const config of configs) {
        if (config.delay) {
            console.log(`[Runner] Waiting ${config.delay}ms...`);
            await new Promise(resolve => setTimeout(resolve, config.delay));
        }

        console.log(`[Spawn] ${config.output}`);
        const proc = spawn(`./${config.output}`);
        
        proc.stdout.on('data', (data) => {
            const out = data.toString();
            combinedOutput += out;
            process.stdout.write(`[${config.output}] ${out}`);
            
            if (config.expect && out.includes(config.expect)) {
                console.log(`[Runner] Found expected output in ${config.output}: "${config.expect}"`);
            }
        });

        proc.stderr.on('data', (data) => {
            console.error(`[${config.output} ERR] ${data}`);
        });

        processes.push(proc);
    }

    // 3. Monitor for success pattern
    const timeout = setTimeout(() => {
        console.log('[Runner] Test timed out!');
        cleanup();
    }, 10000);

    function cleanup() {
        clearTimeout(timeout);
        for (const proc of processes) {
            try {
                proc.kill();
            } catch (e) {}
        }
    }

    // Wait for the final expectation
    const finalExpect = configs.find(c => c.finalExpect)?.finalExpect;
    if (!finalExpect) {
        console.error('[Runner] No finalExpect defined for this test!');
        cleanup();
        return false;
    }

    return new Promise((resolve) => {
        const interval = setInterval(() => {
            if (combinedOutput.includes(finalExpect)) {
                console.log(`[Runner] SUCCESS: Found final expectation "${finalExpect}"`);
                success = true;
                clearInterval(interval);
                cleanup();
                resolve(true);
            }
            
            // Check if all processes have exited (and we haven't found the expect yet)
            const allExited = processes.every(p => p.killed || p.exitCode !== null);
            if (allExited && !success) {
                console.log('[Runner] FAILURE: All processes exited without finding expectation');
                clearInterval(interval);
                cleanup();
                resolve(false);
            }
        }, 500);
    });
}

async function main() {
    try {
        const results = [];
        
        // Test 1: Discovery and Signaling
        const discoveryPassed = await runTest('Discovery & Signaling', [
            { 
                fixture: 'tests/fixtures/discovery_server.hz', 
                output: 'out_server', 
                expect: 'Server started' 
            },
            { 
                fixture: 'tests/fixtures/discovery_client.hz', 
                output: 'out_client', 
                delay: 2000,
                finalExpect: 'Received msg: I see you' 
            }
        ]);
        results.push({ name: 'Discovery & Signaling', passed: discoveryPassed });

        // Test 2: Asynchronous Timing
        const asyncPassed = await runTest('Asynchronous Signaling', [
            { 
                fixture: 'tests/fixtures/async_signal_test.hz', 
                output: 'async_test', 
                finalExpect: 'Sender: Signal sent! I should see this immediately.' 
            }
        ]);
        results.push({ name: 'Asynchronous Signaling', passed: asyncPassed });

        // Test 3: Asynchronous Lifecycle
        const lifecyclePassed = await runTest('Asynchronous Lifecycle', [
            { 
                fixture: 'tests/fixtures/async_lifecycle.hz', 
                output: 'lifecycle_test', 
                finalExpect: 'prints after two seconds' 
            }
        ]);
        results.push({ name: 'Asynchronous Lifecycle', passed: lifecyclePassed });

        console.log('\n' + '='.repeat(40));
        console.log('SUMMARY:');
        for (const r of results) {
            console.log(`${r.passed ? '✅' : '❌'} ${r.name}`);
        }
        console.log('='.repeat(40));

        if (results.some(r => !r.passed)) process.exit(1);
    } catch (e) {
        console.error('Test runner failed:', e);
        process.exit(1);
    }
}

main();
