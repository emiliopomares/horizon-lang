import re

path = 'src/runtime/cpp/horizon_runtime.hpp'
with open(path, 'r') as f:
    content = f.read()

# Rename class Window to class AppWindow to avoid conflict with X11 Window
content = content.replace("class Window : public Distributed::BaseUnit", "class AppWindow : public Distributed::BaseUnit")
content = content.replace("Window(std::string title = \"Horizon View\")", "AppWindow(std::string title = \"Horizon View\")")
# Fix X11 Window conflict in logic
content = content.replace("::Window window;", "::Window x11_window;")
content = content.replace("window = XCreateSimpleWindow", "x11_window = XCreateSimpleWindow")
content = content.replace("XStoreName(display, window", "XStoreName(display, x11_window")
content = content.replace("XMapWindow(display, window", "XMapWindow(display, x11_window")
content = content.replace("XPutImage(display, window", "XPutImage(display, x11_window")

with open(path, 'w') as f:
    f.write(content)
print("Success")
