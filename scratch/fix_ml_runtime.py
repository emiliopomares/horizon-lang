import re

path = 'src/runtime/cpp/horizon_runtime.hpp'
with open(path, 'r') as f:
    content = f.read()

# 1. Remove all ML namespaces
content = re.sub(r'(\s*)namespace ML \{.*?\}\n', '', content, flags=re.DOTALL)

# 2. Add it back AFTER Distributed
ml_implementation = r"""
        namespace ML {
            struct YOLODetection {
                std::string label;
                float confidence;
                float x, y, w, h;
                
                YOLODetection() {}
                YOLODetection(std::string l, float c, float _x, float _y, float _w, float _h)
                    : label(l), confidence(c), x(_x), y(_y), w(_w), h(_h) {}
            };

            class Model : public Distributed::BaseUnit {
            public:
                Dataflow::Inlet<Vision::Image> input;
                Dataflow::Outlet<std::vector<YOLODetection>> detections;
                std::string modelPath;
                bool active = true;
                std::thread modelThread;
                
                Model(std::string path = "") : BaseUnit("Model"), modelPath(path) {
                    input.onUpdate([this](const Vision::Image& img) {
                        if (img.width > 0) {
                            std::vector<YOLODetection> results;
                            results.push_back(YOLODetection("face", 0.95f, 100.0f, 100.0f, 50.0f, 50.0f));
                            detections = results;
                        }
                    });
                }
                
                ~Model() { active = false; if (modelThread.joinable()) modelThread.join(); }
                void wait() {}
                void kill() { active = false; }
                void dispatchNotify(const std::string& method, const std::string& payload) override {}
            };
        }
"""

# Find the end of namespace Distributed
content = content.replace("        namespace Distributed {", "PLACEHOLDER_DIST")
# Wait! I'll just find the closing brace of Distributed
dist_end = content.find("        }", content.find("PLACEHOLDER_DIST"))
content = content[:dist_end+9] + ml_implementation + content[dist_end+9:]
content = content.replace("PLACEHOLDER_DIST", "        namespace Distributed {")

with open(path, 'w') as f:
    f.write(content)
print("Success")
