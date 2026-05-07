path = 'src/runtime/cpp/horizon_runtime.hpp'
with open(path, 'r') as f:
    content = f.read()

open_braces = content.count('{')
close_braces = content.count('}')

print(f"Open: {open_braces}, Close: {close_braces}")

if open_braces > close_braces:
    missing = open_braces - close_braces
    print(f"Adding {missing} closing braces")
    content = content.rstrip() + "\n" + ("}" * missing) + "\n"
    with open(path, 'w') as f:
        f.write(content)
    print("Fixed")
