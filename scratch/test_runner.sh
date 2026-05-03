#!/bin/bash

TESTS=(
    "unit_basics.hz"
    "state_machine_basics.hz"
    "hsm_transitions.hz"
    "parallel_behaviors.hz"
    "collections.hz"
    "dataflow_push.hz"
    "dataflow_pull.hz"
    "user_imports.hz"
    "meta_identity.hz"
)

FAILED=()

for test in "${TESTS[@]}"; do
    echo "Running $test..."
    node src/index.js build "tests/fixtures/$test" > /dev/null 2>&1
    if [ $? -eq 0 ]; then
        echo "  [BUILD OK]"
        # For non-interactive tests, we could run them, but many have loops or IO.
        # We'll just verify build for now as a smoke test.
    else
        echo "  [BUILD FAILED]"
        FAILED+=("$test")
    fi
done

if [ ${#FAILED[@]} -eq 0 ]; then
    echo "All tests passed (Build validation)."
else
    echo "Some tests failed: ${FAILED[*]}"
    exit 1
fi
