import sys
import re

path = 'src/runtime/cpp/horizon_runtime.hpp'
with open(path, 'r') as f:
    content = f.read()

# 1. Add sendSignal(BaseUnit*)
pattern_ss = r'void sendSignal\(const TargetLocator& locator'
if re.search(pattern_ss, content):
    content = re.sub(pattern_ss, 'void sendSignal(BaseUnit* inst, const std::string& method, const std::string& payload) {\n                    if (!inst) return;\n                    sendSignal(TargetLocator::Instance(inst->uuid), method, payload);\n                }\n\n                void sendSignal(const TargetLocator& locator', content)

# 2. Fix findInstances and braces (just in case)
# ... actually let's just make sure it's clean.

with open(path, 'w') as f:
    f.write(content)
print("Success")
