import re

path = 'src/runtime/cpp/horizon_runtime.hpp'
with open(path, 'r') as f:
    content = f.read()

# 1. Replace Registry class with declarations only
registry_decl = """            class Registry {
            public:
                std::mutex mtx;
                std::unordered_map<std::string, BaseUnit*> localInstances;
                std::unordered_map<std::string, std::vector<BaseUnit*>> localInstancesByType;

                static Registry& get() {
                    static Registry instance;
                    return instance;
                }

                void registerInstance(BaseUnit* unit);
                void unregisterInstance(BaseUnit* unit);
            };"""

pattern_reg = r'class Registry\s+\{.*?unregisterInstance\(BaseUnit\* unit\)\s+\{.*?\}\s+\};'
content = re.sub(pattern_reg, registry_decl, content, flags=re.DOTALL)

# 2. Add implementations after Node class
registry_impl = """
            inline void Registry::registerInstance(BaseUnit* unit) {
                std::lock_guard<std::mutex> lock(mtx);
                localInstances[unit->uuid] = unit;
                localInstancesByType[unit->unitName].push_back(unit);
                
                std::string fqn = Node::get().productId + "." + unit->unitName;
                std::string fqnHash = UUID::from_hash(hash_str(fqn));
                localInstancesByType[fqnHash].push_back(unit);
            }

            inline void Registry::unregisterInstance(BaseUnit* unit) {
                std::lock_guard<std::mutex> lock(mtx);
                localInstances.erase(unit->uuid);
                auto& vec = localInstancesByType[unit->unitName];
                vec.erase(std::remove(vec.begin(), vec.end(), unit), vec.end());

                std::string fqn = Node::get().productId + "." + unit->unitName;
                std::string fqnHash = UUID::from_hash(hash_str(fqn));
                auto& vecFqn = localInstancesByType[fqnHash];
                vecFqn.erase(std::remove(vecFqn.begin(), vecFqn.end(), unit), vecFqn.end());
            }
"""

# Find end of Node class
pattern_node_end = r'class Node\s+\{.*?~Node\(\)\s+\{.*?\}\s+\};'
match = re.search(pattern_node_end, content, re.DOTALL)
if match:
    content = content[:match.end()] + registry_impl + content[match.end():]
else:
    print("Could not find Node class end")

with open(path, 'w') as f:
    f.write(content)
print("Success")
