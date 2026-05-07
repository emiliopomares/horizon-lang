import re

path = 'src/runtime/cpp/horizon_runtime.hpp'
with open(path, 'r') as f:
    content = f.read()

# Add _start_behavior to BaseUnit
content = content.replace("virtual void dispatchNotify(const std::string& method, const std::string& payload) = 0;", "virtual void dispatchNotify(const std::string& method, const std::string& payload) = 0;\n            virtual BaseUnit* _start_behavior() { return this; }")

with open(path, 'w') as f:
    f.write(content)
print("Success")
