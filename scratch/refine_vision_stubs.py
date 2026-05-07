import re

path = 'src/runtime/cpp/horizon_runtime.hpp'
with open(path, 'r') as f:
    content = f.read()

# Improved Vision, Devices, and UI stubs with proper BaseUnit inheritance
new_namespaces = r"""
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
                bool _is_singleton = false;
                
                Camera() : BaseUnit("Camera") {
                }
                
                void wait() {}
                void kill() {}
                void dispatchNotify(const std::string& method, const std::string& payload) override {}
            };

            inline Camera* GetCamera(std::string id) {
                auto c = new Camera();
                c->unitName = "Camera:" + id;
                return c;
            }
        }

        namespace UI {
            class Window : public Distributed::BaseUnit {
            public:
                Dataflow::Inlet<Vision::Image> input;
                bool _is_singleton = false;
                
                Window(std::string title = "Window") : BaseUnit("Window") {
                    input.onUpdate([title](const Vision::Image& img) {
                        // Dummy: In real app, this would refresh texture
                    });
                }
                
                void wait() {}
                void kill() {}
                void dispatchNotify(const std::string& method, const std::string& payload) override {}
            };
        }"""

# Replace the previous stubs
# We need to find where they were inserted. They were at the end of Horizon namespace.
pattern = r'\s+namespace System \{\s+namespace Vision \{.*?\}\s+namespace UI \{.*?\}\s+\}'
content = re.sub(pattern, "\n    namespace System {" + new_namespaces + "\n    }", content, flags=re.DOTALL)

with open(path, 'w') as f:
    f.write(content)
print("Success")
