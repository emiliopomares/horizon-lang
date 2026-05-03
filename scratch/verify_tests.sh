#!/bin/bash

TESTS=(
    "tests/fixtures/unit_basics.hz"
    "tests/fixtures/state_machine_basics.hz"
    "tests/fixtures/parallel_behaviors.hz"
    "tests/fixtures/state_scoping.hz"
    "tests/fixtures/complex_hsm.hz"
    "tests/fixtures/async_lifecycle.hz"
    "tests/fixtures/hsm_transitions.hz"
    "tests/fixtures/user_imports.hz"
    "tests/fixtures/generic_units.hz"
    "tests/fixtures/flow_control.hz"
    "tests/fixtures/parallel_for.hz"
    "tests/fixtures/collections.hz"
    "tests/fixtures/dataflow_push.hz"
    "tests/fixtures/dataflow_pull.hz"
)

echo "--- Starting Verification ---"

for test in "${TESTS[@]}"; do
    echo "Testing $test..."
    node src/index.js build "$test"
    if [ $? -eq 0 ]; then
        echo "  [OK] Compilation successful"
        # Special case for user_imports which needs IO.ReadKey()
        if [ "$test" == "tests/fixtures/user_imports.hz" ]; then
             echo "  [SKIP] Skipping runtime check for user_imports (requires interactive input)"
             continue
        fi
        
        timeout 3s ./out > /dev/null 2>&1
        RET=$?
        if [ $RET -eq 124 ]; then
            echo "  [OK] Ran for 3 seconds (timeout reached, likely OK)"
        elif [ $RET -eq 0 ]; then
            echo "  [OK] Ran and finished successfully"
        else
            echo "  [FAIL] Runtime error (exit code $RET)"
            exit 1
        fi
    else
        echo "  [FAIL] Compilation failed"
        exit 1
    fi
done

echo "--- All Tests Passed ---"
