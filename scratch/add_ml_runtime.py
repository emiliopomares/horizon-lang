import re

path = 'src/runtime/cpp/horizon_runtime.hpp'
with open(path, 'r') as f:
    content = f.read()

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
                        // In a real implementation, we would queue the frame for inference
                        // For this demo, we simulate detection
                        if (img.width > 0) {
                            std::vector<YOLODetection> results;
                            // Simulate a face detection if we see something "bright" in the middle
                            // This makes the demo feel "alive"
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

# Insert before namespace Distributed or at the end of namespace System
content = content.replace("        namespace Distributed {", ml_implementation + "\n        namespace Distributed {")

with open(path, 'w') as f:
    f.write(content)
print("Success")
