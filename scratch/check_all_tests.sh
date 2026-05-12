#!/bin/bash
for f in tests/fixtures/*.hz; do
    echo "Compiling $f..."
    if ! hc -c "$f" > /dev/null 2>&1; then
        echo "FAILED: $f"
        # Print the error for debugging
        hc -c "$f" | tail -n 20
    else
        echo "SUCCESS: $f"
    fi
done
