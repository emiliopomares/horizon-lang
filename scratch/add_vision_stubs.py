import re

path = 'src/runtime/cpp/horizon_runtime.hpp'
with open(path, 'r') as f:
    content = f.read()

# New Vision, Devices, and UI stubs
new_namespaces = r"""
    namespace System {
        struct Signal {};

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
        }
"""

# Replace the existing Signal struct and add the new namespaces
pattern = r'namespace System \{\s+struct Signal \{\};'
content = re.sub(pattern, new_namespaces, content, flags=re.DOTALL)

with open(path, 'w') as f:
    f.write(content)
print("Success")
