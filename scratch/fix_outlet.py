import re

path = 'src/runtime/cpp/horizon_runtime.hpp'
with open(path, 'r') as f:
    content = f.read()

# Add onUpdate to Outlet as a convenience
outlet_onupdate = """
                void onUpdate(std::function<void(const T&)> handler) {
                    auto in = new Inlet<T>();
                    in->onUpdate(handler);
                    this->connect(in);
                }
"""
content = content.replace("void connect(Inlet<T>* inlet) { if (inlet) connect(*inlet); }", "void connect(Inlet<T>* inlet) { if (inlet) connect(*inlet); }\n" + outlet_onupdate)

with open(path, 'w') as f:
    f.write(content)
print("Success")
