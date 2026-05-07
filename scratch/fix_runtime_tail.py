import re

path = 'src/runtime/cpp/horizon_runtime.hpp'
with open(path, 'r') as f:
    content = f.read()

# Correct the ending of the file
# We need to close UI, then System, then Horizon.
pattern = r'namespace UI \{.*?\}\s+\};\s+\}\s+\}\s+\}'
# Actually, I'll just find the last Window class and rewrite the tail.

tail_pattern = r'class Window : public Distributed::BaseUnit \{.*?\};\s+.*?\}\s+.*'
new_tail = r"""class Window : public Distributed::BaseUnit {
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
        }
    }
}
"""

content = re.sub(r'class Window : public Distributed::BaseUnit \{.*$', new_tail, content, flags=re.DOTALL)

with open(path, 'w') as f:
    f.write(content)
print("Success")
