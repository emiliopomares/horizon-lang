import sys

path = 'src/runtime/cpp/horizon_runtime.hpp'
with open(path, 'r') as f:
    content = f.read()

# Find the mess and fix it
old_block = """                void sendSignal(const std::vector<TargetLocator>& locators, const std::string& method, const std::string& payload) {
                    for (const auto& loc : locators) {
                        sendSignal(loc, method, payload);
                    }
                }

                std::vector<TargetLocator> findInstances(const std::string& unitName, std::function<bool(BaseUnit*)> filter = nullptr) {
                    std::vector<TargetLocator> results;
                    std::lock_guard<std::mutex> lock(Registry::get().mtx);
                    auto it = Registry::get().localInstancesByType.find(unitName);
                    if (it != Registry::get().localInstancesByType.end()) {
                        for (auto* inst : it->second) {
                            if (!filter || filter(inst)) {
                                results.push_back(TargetLocator::Instance(inst->uuid));
                            }\
                        }\
                    }\
                    if (results.empty()) {\
                        results.push_back(TargetLocator::Broadcast(unitName));\
                    }\
                    return results;\
                }
                }"""

new_block = """                void sendSignal(const std::vector<TargetLocator>& locators, const std::string& method, const std::string& payload) {
                    for (const auto& loc : locators) {
                        sendSignal(loc, method, payload);
                    }
                }

                std::vector<TargetLocator> findInstances(const std::string& unitName, std::function<bool(BaseUnit*)> filter = nullptr) {
                    std::vector<TargetLocator> results;
                    std::lock_guard<std::mutex> lock(Registry::get().mtx);
                    auto it = Registry::get().localInstancesByType.find(unitName);
                    if (it != Registry::get().localInstancesByType.end()) {
                        for (auto* inst : it->second) {
                            if (!filter || filter(inst)) {
                                results.push_back(TargetLocator::Instance(inst->uuid));
                            }
                        }
                    }
                    if (results.empty()) {
                        results.push_back(TargetLocator::Broadcast(unitName));
                    }
                    return results;
                }"""

# Actually, the old_block might have those backslashes from my sed command?
# Let's check the view_file again.
# 647:                     return results;
# 648:                 }
# 649:                 }

# Wait! The view_file output showed:
# 646:                     return results;
# 647:                 }
# 648:                 }

if old_block in content:
    content = content.replace(old_block, new_block)
    with open(path, 'w') as f:
        f.write(content)
    print("Success")
else:
    # Try a more robust search
    print("Block not found exactly, trying search...")
    import re
    pattern = r'void sendSignal\(const std::vector<TargetLocator>& locators.*?findInstances.*?\}\n\s+\}'
    match = re.search(pattern, content, re.DOTALL)
    if match:
        content = content[:match.start()] + new_block + content[match.end():]
        with open(path, 'w') as f:
            f.write(content)
        print("Success with regex")
    else:
        print("Failed to find block")
