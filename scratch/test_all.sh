#!/bin/bash

FIXTURES=(
    "tests/fixtures/piping_test.hz"
    "tests/fixtures/collections.hz"
    "tests/fixtures/inheritance.hz"
    "tests/fixtures/flow_control.hz"
    "tests/fixtures/parallel_for.hz"
    "tests/fixtures/state_scoping.hz"
    "tests/fixtures/channels.hz"
    "tests/fixtures/visibility.hz"
    "tests/fixtures/async_lifecycle.hz"
    "tests/fixtures/unit_basics.hz"
)

SUCCESS=0
FAILED=0

for f in "${FIXTURES[@]}"; do
    echo "Running $f..."
    node src/index.js build "$f" -o temp_test > /dev/null 2>&1
    if [ $? -eq 0 ]; then
        ./temp_test > /dev/null 2>&1
        if [ $? -eq 0 ]; then
            echo "  [PASS] $f"
            SUCCESS=$((SUCCESS+1))
        else
            echo "  [FAIL] $f (Runtime error)"
            FAILED=$((FAILED+1))
        fi
        rm temp_test temp_test.cpp
    else
        echo "  [FAIL] $f (Build error)"
        FAILED=$((FAILED+1))
    fi
done

echo "Summary: $SUCCESS passed, $FAILED failed."
