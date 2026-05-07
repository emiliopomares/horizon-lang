import re

path = 'src/runtime/cpp/horizon_runtime.hpp'
with open(path, 'r') as f:
    content = f.read()

# 1. Remove the misplaced Signal struct
content = re.sub(r'struct Signal \{\};', '', content)

# 2. Insert Signal struct at the beginning of Horizon::System
pattern = r'namespace System \{'
content = re.sub(pattern, 'namespace System {\n        struct Signal {};', content, count=1)

with open(path, 'w') as f:
    f.write(content)
print("Success")
