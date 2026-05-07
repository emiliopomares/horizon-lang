import re

path = 'src/runtime/cpp/horizon_runtime.hpp'
with open(path, 'r') as f:
    content = f.read()

# 1. Extract the misplaced namespaces
pattern = r'\n\s+namespace System \{\s+struct Signal \{\};.*?\}\s+\}\s+namespace IO'
# Wait! I need to be careful with the greedy match.
# The previous regex was: r'namespace System \{\s+struct Signal \{\};.*?\}\s+\}'

# Let's try to just find the block I added
namespaces_to_move = r"""
        namespace Vision {
            struct Image {
                int32_t width = 0;
                int32_t height = 0;
                std::vector<uint8_t> data;
            };
        }

        namespace Devices {
            inline std::vector<std::string> FindDevices() {
                return {"webcam_0", "webcam_1"};
            }

            class Camera : public Distributed::BaseUnit {
            public:
                Dataflow::Outlet<Vision::Image> stream;
                
                Camera() : BaseUnit() {
                    _is_singleton = true;
                }
            };

            inline Camera* GetCamera(std::string id) {
                return new Camera();
            }
        }

        namespace UI {
            class Window : public Distributed::BaseUnit {
            public:
                Dataflow::Inlet<Vision::Image> input;
                
                Window() : BaseUnit() {
                    _is_singleton = true;
                    input.onUpdate = [](Vision::Image img) {
                        // In a real implementation, this would update an SDL/GLFW texture
                    };
                }
                
                Window(std::string title) : Window() {
                    // Set title...
                }
            };
        }"""

# Remove it from the top
content = content.replace(namespaces_to_move, "")

# Ensure Signal {} is at the top of System
content = content.replace("namespace System {\n        struct Signal {};", "namespace System {\n        struct Signal {};\n")

# Find a place AFTER BaseUnit (defined at ~426)
# I'll put it before the end of namespace Horizon
pattern = r'\}\s+// end of namespace Horizon' # I'll check if this exists
# Actually, I'll just append it before the last closing brace of namespace Horizon

lines = content.splitlines()
last_horizon_brace = -1
for i in range(len(lines)-1, -1, -1):
    if lines[i].strip() == "}":
        last_horizon_brace = i
        break

if last_horizon_brace != -1:
    lines.insert(last_horizon_brace, "\n    namespace System {" + namespaces_to_move + "\n    }\n")

content = "\n".join(lines)

with open(path, 'w') as f:
    f.write(content)
print("Success")
